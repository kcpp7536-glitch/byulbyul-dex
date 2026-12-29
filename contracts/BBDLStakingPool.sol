// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// Remix IDE 호환을 위해 OpenZeppelin 5.0.2 버전을 명시한 import 경로를 사용합니다.
// (Hardhat/Foundry 등 로컬 환경에서는 "@openzeppelin/contracts@5.0.2/..." → "@openzeppelin/contracts/..."로 변경)
import "@openzeppelin/contracts@5.0.2/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts@5.0.2/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts@5.0.2/access/Ownable.sol";
import "@openzeppelin/contracts@5.0.2/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts@5.0.2/utils/math/Math.sol";

/**
 * @title BBDLStakingPool
 * @notice 다른 BEP-20 토큰(예: USDT, WBNB)을 예치하면 BBDL(Byeolbyeol Delivery)을
 *         보상으로 지급하는 단일 자산 스테이킹 풀.
 *
 *  - 예치 자산(stakingToken) : owner가 지정한 BEP-20 토큰 (예: USDT / WBNB)
 *  - 보상 자산(rewardToken)  : BBDL 토큰 (배포 시 고정, 변경 불가)
 *  - 보상 계산               : Synthetix StakingRewards 방식의 `rewardPerTokenStored` 누적 보상 패턴
 *                              (초당 보상률 rewardRate × 경과 시간을 예치량 비율로 분배)
 *
 *  사용자 주요 함수
 *   - stake(amount)          : stakingToken 예치
 *   - withdraw(amount)       : 예치 원금 일부/전체 출금 (보상은 그대로 누적)
 *   - claimReward()          : 누적된 BBDL 보상 수령
 *   - exit()                 : 원금 전액 출금 + 보상 수령 (편의 함수)
 *   - emergencyWithdraw()    : 보상을 포기하고 원금 전액만 즉시 출금
 *
 *  owner 주요 함수
 *   - setStakingToken(addr)  : 예치 자산 변경 (예치된 원금이 0일 때만 가능)
 *   - fundRewards(amount, duration) : BBDL 보상 재원을 예치하고 보상 기간/초당 보상률 설정
 *   - recoverERC20(token, amount)   : 잘못 들어온 제3의 토큰 회수
 *                                     (stakingToken과 rewardToken(BBDL)은 회수 불가)
 *
 *  주의: 이 컨트랙트는 감사(audit)를 받지 않은 예시 구현입니다. 실제 자금을 예치하기 전에
 *  반드시 테스트넷 검증과 제3자 보안 감사를 거치세요.
 */
contract BBDLStakingPool is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @dev rewardPerTokenStored 정밀도 (1e18 = 1.0)
    uint256 private constant REWARD_PRECISION = 1e18;

    /// @notice 보상 기간의 최소/최대 길이
    uint256 public constant MIN_REWARDS_DURATION = 1 hours;
    uint256 public constant MAX_REWARDS_DURATION = 1825 days; // 5년

    /// @notice 보상 토큰 (BBDL). 배포 후 변경 불가.
    IERC20 public immutable rewardToken;

    /// @notice 예치(스테이킹) 대상 토큰 (예: USDT, WBNB)
    IERC20 public stakingToken;

    /// @notice 초당 보상 지급량 (BBDL의 최소 단위 wei 기준, 소수점 18자리 포함)
    uint256 public rewardRate;

    /// @notice 현재 보상 분배 기간(초)
    uint256 public rewardsDuration;

    /// @notice 현재 보상 분배가 종료되는 시각(UNIX timestamp)
    uint256 public periodFinish;

    /// @notice 마지막으로 보상 계산을 갱신한 시각
    uint256 public lastUpdateTime;

    /// @notice 예치 1개(1e18 단위)당 누적 보상 (1e18 스케일)
    uint256 public rewardPerTokenStored;

    /// @notice 총 예치량
    uint256 public totalSupply;

    /// @notice 사용자별 예치량
    mapping(address => uint256) public balanceOf;

    /// @notice 사용자별 보상 계산 시점의 rewardPerTokenStored 스냅샷
    mapping(address => uint256) public userRewardPerTokenPaid;

    /// @notice 아직 수령하지 않은 사용자별 보상 (BBDL wei)
    mapping(address => uint256) public rewards;

    event Staked(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event RewardPaid(address indexed user, uint256 reward);
    event EmergencyWithdrawn(address indexed user, uint256 amount);
    event RewardsFunded(uint256 amount, uint256 duration, uint256 rewardRate, uint256 periodFinish);
    event StakingTokenUpdated(address indexed previousToken, address indexed newToken);
    event Recovered(address indexed token, address indexed to, uint256 amount);

    /**
     * @dev 모든 상태 변경 함수 앞에서 누적 보상(rewardPerTokenStored)과
     *      해당 계정의 미수령 보상을 먼저 최신화합니다.
     */
    modifier updateReward(address account) {
        rewardPerTokenStored = rewardPerToken();
        lastUpdateTime = lastTimeRewardApplicable();
        if (account != address(0)) {
            rewards[account] = earned(account);
            userRewardPerTokenPaid[account] = rewardPerTokenStored;
        }
        _;
    }

    /**
     * @param stakingToken_ 예치받을 BEP-20 토큰 주소 (예: USDT / WBNB)
     * @param rewardToken_  보상으로 지급할 BBDL 토큰 주소
     * @dev 배포자가 owner가 됩니다. 배포 직후 `fundRewards`로 보상 재원을 채워야 보상이 발생합니다.
     */
    constructor(address stakingToken_, address rewardToken_) Ownable(msg.sender) {
        require(stakingToken_ != address(0), "BBDLStakingPool: staking token is zero address");
        require(rewardToken_ != address(0), "BBDLStakingPool: reward token is zero address");
        require(stakingToken_ != rewardToken_, "BBDLStakingPool: staking and reward token are identical");

        stakingToken = IERC20(stakingToken_);
        rewardToken = IERC20(rewardToken_);
    }

    // ------------------------------------------------------------------
    // 조회 함수
    // ------------------------------------------------------------------

    /// @notice 보상 계산에 사용할 마지막 시각 (보상 기간 종료 후에는 periodFinish로 고정)
    function lastTimeRewardApplicable() public view returns (uint256) {
        return block.timestamp < periodFinish ? block.timestamp : periodFinish;
    }

    /// @notice 현재 시점까지 예치 1 BBDL 단위당 누적 보상 (1e18 스케일)
    function rewardPerToken() public view returns (uint256) {
        if (totalSupply == 0) {
            return rewardPerTokenStored;
        }
        uint256 timeDelta = lastTimeRewardApplicable() - lastUpdateTime;
        // Math.mulDiv로 512비트 중간값을 사용해 오버플로를 방지하면서 정밀도를 유지합니다.
        return rewardPerTokenStored + Math.mulDiv(timeDelta, rewardRate * REWARD_PRECISION, totalSupply);
    }

    /// @notice 계정이 지금까지 받을 수 있는 보상(BBDL wei, 미수령분 포함)
    function earned(address account) public view returns (uint256) {
        uint256 delta = rewardPerToken() - userRewardPerTokenPaid[account];
        return Math.mulDiv(balanceOf[account], delta, REWARD_PRECISION) + rewards[account];
    }

    /// @notice 현재 보상 기간에 앞으로 분배될 예정인 보상 잔량 (BBDL wei)
    function remainingScheduledRewards() external view returns (uint256) {
        uint256 applicable = lastTimeRewardApplicable();
        if (applicable >= periodFinish) {
            return 0;
        }
        return (periodFinish - applicable) * rewardRate;
    }

    // ------------------------------------------------------------------
    // 사용자 함수
    // ------------------------------------------------------------------

    /**
     * @notice stakingToken을 예치하고 보상 적립을 시작합니다.
     * @param amount 예치할 stakingToken 수량 (토큰 최소 단위)
     * @dev 호출 전에 stakingToken을 이 컨트랙트로 approve 해 두어야 합니다.
     */
    function stake(uint256 amount) external nonReentrant updateReward(msg.sender) {
        require(amount > 0, "BBDLStakingPool: amount must be greater than zero");

        totalSupply += amount;
        balanceOf[msg.sender] += amount;
        stakingToken.safeTransferFrom(msg.sender, address(this), amount);

        emit Staked(msg.sender, amount);
    }

    /**
     * @notice 예치한 원금을 출금합니다. (수령하지 않은 보상은 계속 누적되어 남아 있습니다)
     * @param amount 출금할 stakingToken 수량
     */
    function withdraw(uint256 amount) public nonReentrant updateReward(msg.sender) {
        require(amount > 0, "BBDLStakingPool: amount must be greater than zero");
        require(balanceOf[msg.sender] >= amount, "BBDLStakingPool: insufficient staked balance");

        totalSupply -= amount;
        balanceOf[msg.sender] -= amount;
        stakingToken.safeTransfer(msg.sender, amount);

        emit Withdrawn(msg.sender, amount);
    }

    /// @notice 지금까지 누적된 BBDL 보상을 수령합니다.
    function claimReward() public nonReentrant updateReward(msg.sender) {
        _payReward(msg.sender);
    }

    /// @notice 예치 원금 전액을 출금하고 보상도 함께 수령합니다.
    function exit() external nonReentrant updateReward(msg.sender) {
        uint256 amount = balanceOf[msg.sender];
        if (amount > 0) {
            totalSupply -= amount;
            balanceOf[msg.sender] = 0;
            stakingToken.safeTransfer(msg.sender, amount);
            emit Withdrawn(msg.sender, amount);
        }
        _payReward(msg.sender);
    }

    /**
     * @notice 응급 출금: 수령하지 않은 보상을 모두 포기하고 예치 원금 전액만 출금합니다.
     * @dev 보상 회계에서도 해당 사용자의 미수령 보상을 0으로 정리하므로,
     *      이후 과거 보상을 다시 청구할 수 없습니다. 원금은 100% 안전하게 돌려받습니다.
     */
    function emergencyWithdraw() external nonReentrant updateReward(msg.sender) {
        uint256 amount = balanceOf[msg.sender];
        require(amount > 0, "BBDLStakingPool: nothing to withdraw");

        // 미수령 보상 포기 처리
        rewards[msg.sender] = 0;
        userRewardPerTokenPaid[msg.sender] = rewardPerTokenStored;

        totalSupply -= amount;
        balanceOf[msg.sender] = 0;
        stakingToken.safeTransfer(msg.sender, amount);

        emit EmergencyWithdrawn(msg.sender, amount);
    }

    // ------------------------------------------------------------------
    // owner 함수
    // ------------------------------------------------------------------

    /**
     * @notice 보상 재원(BBDL)을 예치하고 보상 기간과 초당 보상률(rewardRate)을 설정합니다.
     * @param rewardAmount 새로 예치할 BBDL 보상 수량 (wei, 18자리 소수점 포함)
     * @param duration     보상 분배 기간(초). MIN_REWARDS_DURATION ~ MAX_REWARDS_DURATION
     *
     * 동작:
     *  1) 진행 중인 보상 기간이 남아 있으면 남은 보상(leftover)을 새 보상에 합산합니다.
     *  2) rewardRate = (새 보상 + 남은 보상) / duration (초당 지급량, 내림)
     *  3) owner → 이 컨트랙트로 rewardAmount 만큼 BBDL을 전송합니다(사전 approve 필요).
     *  4) 컨트랙트가 전체 보상 기간치를 지급할 수 있는지 잔액을 검증합니다.
     */
    function fundRewards(uint256 rewardAmount, uint256 duration)
        external
        onlyOwner
        nonReentrant
        updateReward(address(0))
    {
        require(rewardAmount > 0, "BBDLStakingPool: reward amount must be greater than zero");
        require(
            duration >= MIN_REWARDS_DURATION && duration <= MAX_REWARDS_DURATION,
            "BBDLStakingPool: invalid rewards duration"
        );

        uint256 leftover = 0;
        if (block.timestamp < periodFinish) {
            leftover = (periodFinish - block.timestamp) * rewardRate;
        }

        // 보상 재원을 컨트랙트로 예치 (owner가 사전에 approve 해야 함)
        rewardToken.safeTransferFrom(msg.sender, address(this), rewardAmount);

        uint256 totalReward = rewardAmount + leftover;
        uint256 newRewardRate = totalReward / duration;
        require(newRewardRate > 0, "BBDLStakingPool: reward rate is zero");

        rewardRate = newRewardRate;
        rewardsDuration = duration;
        lastUpdateTime = block.timestamp;
        periodFinish = block.timestamp + duration;

        // 전체 보상 기간치를 지급할 잔액이 컨트랙트에 있는지 확인 (내림 처리로 약간의 여유는 남습니다)
        require(
            rewardToken.balanceOf(address(this)) >= newRewardRate * duration,
            "BBDLStakingPool: insufficient reward token balance"
        );

        emit RewardsFunded(rewardAmount, duration, newRewardRate, periodFinish);
    }

    /**
     * @notice 예치(스테이킹) 대상 토큰 주소를 변경합니다.
     * @dev 원금이 예치되어 있는 동안에는 변경할 수 없습니다(totalSupply == 0일 때만 허용).
     *      BBDL 보상은 그대로 유지되며, 변경 이후부터 새 토큰이 예치 대상이 됩니다.
     */
    function setStakingToken(address newStakingToken) external onlyOwner {
        require(newStakingToken != address(0), "BBDLStakingPool: staking token is zero address");
        require(newStakingToken != address(rewardToken), "BBDLStakingPool: staking token is reward token");
        require(totalSupply == 0, "BBDLStakingPool: active stakes exist");

        address previous = address(stakingToken);
        stakingToken = IERC20(newStakingToken);

        emit StakingTokenUpdated(previous, newStakingToken);
    }

    /**
     * @notice 이 컨트랙트에 잘못 전송된 제3의 토큰을 owner가 회수합니다.
     * @dev stakingToken(사용자 원금)과 rewardToken(BBDL 보상 재원)은 회수할 수 없습니다.
     */
    function recoverERC20(address tokenAddress, uint256 tokenAmount) external onlyOwner nonReentrant {
        require(tokenAddress != address(stakingToken), "BBDLStakingPool: cannot recover staking token");
        require(tokenAddress != address(rewardToken), "BBDLStakingPool: cannot recover reward token");
        require(tokenAmount > 0, "BBDLStakingPool: amount must be greater than zero");

        IERC20(tokenAddress).safeTransfer(owner(), tokenAmount);

        emit Recovered(tokenAddress, owner(), tokenAmount);
    }

    // ------------------------------------------------------------------
    // 내부 함수
    // ------------------------------------------------------------------

    function _payReward(address account) internal {
        uint256 reward = rewards[account];
        if (reward > 0) {
            rewards[account] = 0;
            rewardToken.safeTransfer(account, reward);
            emit RewardPaid(account, reward);
        }
    }
}
