// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// Remix IDE에서는 아래처럼 버전이 명시된 @openzeppelin/contracts@5.0.2 경로를 그대로 사용하면
// unpkg에서 OpenZeppelin 5.0.2 소스를 자동으로 불러옵니다.
// (Hardhat/Foundry 등 로컬 개발 환경에서는 "@openzeppelin/contracts@5.0.2/..." → "@openzeppelin/contracts/..."로
//  바꾸고 package.json에 @openzeppelin/contracts 5.0.2를 설치하세요.)
import "@openzeppelin/contracts@5.0.2/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts@5.0.2/token/ERC20/extensions/ERC20Burnable.sol";
import "@openzeppelin/contracts@5.0.2/access/Ownable.sol";

/**
 * @title Byeolbyeol Delivery (BBDL)
 * @notice BNB 스마트체인(BEP-20) 기반 별별딜리버리 생태계 토큰
 *
 *  - 이름(Name)      : Byeolbyeol Delivery
 *  - 심볼(Symbol)    : BBDL
 *  - 소수점(Decimals): 18 (OpenZeppelin ERC20 기본값)
 *  - 총 발행량       : 100,000,000,000 BBDL (1,000억 개) — 배포 시 전량 발행, 추가 발행(민팅) 불가
 *  - 소각(Burn)      : ERC20Burnable 표준 burn(amount), burnFrom(account, amount) 지원
 *
 *  배포 후에는 owner도 새 토큰을 민팅하거나 다른 홀더의 잔액을 동결/차감할 수 있는
 *  관리자 함수가 없습니다. (Ownable은 표준 규격 및 추후 거버넌스 확장을 위한 상속이며,
 *  현재 이 컨트랙트에서 owner 전용 권한은 존재하지 않습니다.)
 */
contract ByeolbyeolDeliveryToken is ERC20, ERC20Burnable, Ownable {
    /// @notice 총 발행량 상한(고정): 100,000,000,000 BBDL * 10^18
    uint256 public constant MAX_SUPPLY = 100_000_000_000 * 10 ** 18;

    /// @notice 배포 시 최초 발행 이벤트
    event InitialSupplyMinted(address indexed to, uint256 amount);

    /**
     * @notice 배포자의 주소(msg.sender)로 총 발행량 전량을 1회 발행합니다.
     * @dev 이후 추가 민팅 함수는 제공되지 않으므로 totalSupply()는 배포 시점 값에서
     *      소각(burn/burnFrom)할 때마다 줄어들기만 합니다.
     */
    constructor() ERC20("Byeolbyeol Delivery", "BBDL") Ownable(msg.sender) {
        _mint(msg.sender, 100_000_000_000 * 10 ** decimals());
        emit InitialSupplyMinted(msg.sender, MAX_SUPPLY);
    }
}
