// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// Remix IDE 호환을 위해 OpenZeppelin 5.0.2 버전을 명시한 import 경로를 사용합니다.
// (Hardhat/Foundry 등 로컬 환경에서는 "@openzeppelin/contracts@5.0.2/..." → "@openzeppelin/contracts/..."로 변경)
import "@openzeppelin/contracts@5.0.2/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts@5.0.2/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts@5.0.2/access/Ownable.sol";
import "@openzeppelin/contracts@5.0.2/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts@5.0.2/utils/Pausable.sol";
import "@openzeppelin/contracts@5.0.2/utils/math/Math.sol";

/**
 * @title BBDLStakingPoolPausable
 * @notice BBDLStakingPool과 동일한 보상 계산(Synthetix StakingRewards 방식)에
 *         owner 긴급 정지(Pausable)를 더한 보안 강화 버전입니다.
 *
 *  - 상속: Ownable, ReentrancyGuard, Pausable + SafeERC20
 *  - 긴급 정지(pause) 시: stake / fundRewards / claimReward 가 중지됩니다.
 *  - 정지 중에도 사용자 자금 보호를 위해 withdraw / exit / emergencyWithdraw 는
 *    항상 호출 가능합니다. (원금은 언제든 회수 가능)
 *  - 0.8.20 checked arithmetic + Math.mulDiv(512비트)로 오버플로 방지
 *  - 제로 주소 입력 차단, stakingToken == rewardToken 차단
 *
 *  사용자: stake, withdraw, claimReward, exit, emergencyWithdraw
 *  owner : pause, unpause, fundRewards, setStakingToken, recoverERC20
 *
 *  주의: 감사(audit)를 받지 않은 예시 구현입니다. 실제 자금 운용 전 테스트넷 검증과
 *  제3자 보안 감사를 반드시 거치세요. (docs/SECURITY_REVIEW.md 참고)
 */
contract BBDLStakingPoolPausable is Ownable, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    /// @dev rewardPerTokenStored 정밀도 (1e18 = 1.0)
    uint256 private constant REWARD_PRECISION = 1e18;

    uint256 public constant MIN_REWARDS_DURATION = 1 hours;
    uint256 public constant MAX_REWARDS_DURATION = 1825 days; // 5년

    /// @notice 보상 토큰 (BBDL). 배포 후 변경 불가.
    IERC20 public immutable rewardToken;

    /// @notice 예치(스테이킹) 대상 토큰 (예: USDT, WBNB)
    IERC20 public stakingToken;

    uint256 public rewardRate;
    uint256 public rewardsDuration;
    uint256 public periodFinish;
    uint256 public lastUpdateTime;
    uint256 public rewardPerTokenStored;
    uint256 public totalSupply;

    mapping(address => uint256) public balanceOf;
    mapping(address => uint256) public userRewardPerTokenPaid;
    mapping(address => uint256) public rewards;

    event Staked(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event RewardPaid(address indexed user, uint256 reward);
    event EmergencyWithdrawn(address indexed user, uint256 amount);
    event RewardsFunded(uint256 amount, uint256 duration, uint256 rewardRate, uint256 periodFinish);
    event StakingTokenUpdated(address indexed previousToken, address indexed newToken);
    event Recovered(address indexed token, address indexed to, uint256 amount);

    modifier updateReward(address account) {
        rewardPerTokenStored = rewardPerToken();
        lastUpdateTime = lastTimeRewardApplicable();
        if (account != address(0)) {
            rewards[account] = earned(account);
            userRewardPerTokenPaid[account] = rewardPerTokenStored;
        }
        _;
    }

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

    function lastTimeRewardApplicable() public view returns (uint256) {
        return block.timestamp < periodFinish ? block.timestamp : periodFinish;
    }

    function rewardPerToken() public view returns (uint256) {
        if (totalSupply == 0) {
            return rewardPerTokenStored;
        }
        uint256 timeDelta = lastTimeRewardApplicable() - lastUpdateTime;
        return rewardPerTokenStored + Math.mulDiv(timeDelta, rewardRate * REWARD_PRECISION, totalSupply);
    }

    function earned(address account) public view returns (uint256) {
        uint256 delta = rewardPerToken() - userRewardPerTokenPaid[account];
        return Math.mulDiv(balanceOf[account], delta, REWARD_PRECISION) + rewards[account];
    }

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

    /// @notice stakingToken을 예치합니다. (긴급 정지 중에는 비활성)
    function stake(uint256 amount) external nonReentrant whenNotPaused updateReward(msg.sender) {
        require(amount > 0, "BBDLStakingPool: amount must be greater than zero");

        totalSupply += amount;
        balanceOf[msg.sender] += amount;
        stakingToken.safeTransferFrom(msg.sender, address(this), amount);

        emit Staked(msg.sender, amount);
    }

    /// @notice 예치 원금을 출금합니다. 정지 여부와 무관하게 항상 가능합니다.
    function withdraw(uint256 amount) public nonReentrant updateReward(msg.sender) {
        require(amount > 0, "BBDLStakingPool: amount must be greater than zero");
        require(balanceOf[msg.sender] >= amount, "BBDLStakingPool: insufficient staked balance");

        totalSupply -= amount;
        balanceOf[msg.sender] -= amount;
        stakingToken.safeTransfer(msg.sender, amount);

        emit Withdrawn(msg.sender, amount);
    }

    /// @notice 누적된 BBDL 보상을 수령합니다. (긴급 정지 중에는 비활성)
    function claimReward() public nonReentrant whenNotPaused updateReward(msg.sender) {
        _payReward(msg.sender);
    }

    /**
     * @notice 원금 전액 출금 + 보상 수령.
     * @dev 정지 중에도 원금은 회수할 수 있어야 하므로 exit 자체는 막지 않습니다.
     *      정지 중에는 보상 지급만 건너뛰고(누적 보상은 유지) 원금을 돌려줍니다.
     */
    function exit() external nonReentrant updateReward(msg.sender) {
        uint256 amount = balanceOf[msg.sender];
        if (amount > 0) {
            totalSupply -= amount;
            balanceOf[msg.sender] = 0;
            stakingToken.safeTransfer(msg.sender, amount);
            emit Withdrawn(msg.sender, amount);
        }
        if (!paused()) {
            _payReward(msg.sender);
        }
    }

    /// @notice 응급 출금: 미수령 보상을 포기하고 원금 전액만 출금합니다. (정지 중에도 가능)
    function emergencyWithdraw() external nonReentrant updateReward(msg.sender) {
        uint256 amount = balanceOf[msg.sender];
        require(amount > 0, "BBDLStakingPool: nothing to withdraw");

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

    /// @notice 컨트랙트를 긴급 정지합니다. (신규 예치·보상 수령 중단, 출금은 유지)
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice 긴급 정지를 해제합니다.
    function unpause() external onlyOwner {
        _unpause();
    }

    function fundRewards(uint256 rewardAmount, uint256 duration)
        external
        onlyOwner
        nonReentrant
        whenNotPaused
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

        rewardToken.safeTransferFrom(msg.sender, address(this), rewardAmount);

        uint256 totalReward = rewardAmount + leftover;
        uint256 newRewardRate = totalReward / duration;
        require(newRewardRate > 0, "BBDLStakingPool: reward rate is zero");

        rewardRate = newRewardRate;
        rewardsDuration = duration;
        lastUpdateTime = block.timestamp;
        periodFinish = block.timestamp + duration;

        require(
            rewardToken.balanceOf(address(this)) >= newRewardRate * duration,
            "BBDLStakingPool: insufficient reward token balance"
        );

        emit RewardsFunded(rewardAmount, duration, newRewardRate, periodFinish);
    }

    function setStakingToken(address newStakingToken) external onlyOwner {
        require(newStakingToken != address(0), "BBDLStakingPool: staking token is zero address");
        require(newStakingToken != address(rewardToken), "BBDLStakingPool: staking token is reward token");
        require(totalSupply == 0, "BBDLStakingPool: active stakes exist");

        address previous = address(stakingToken);
        stakingToken = IERC20(newStakingToken);

        emit StakingTokenUpdated(previous, newStakingToken);
    }

    function recoverERC20(address tokenAddress, uint256 tokenAmount) external onlyOwner nonReentrant {
        require(tokenAddress != address(0), "BBDLStakingPool: token is zero address");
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
