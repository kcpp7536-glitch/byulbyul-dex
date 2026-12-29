# 별별딜리버리 DEX — 보안 점검 문서 (Security Review)

- 작성일: 2026-12-30
- 범위: `exports/byulbyul-dex/` — Flask 서버, 프론트엔드, 스마트 컨트랙트(`ByeolbyeolDeliveryToken.sol`, `BBDLStakingPool.sol`, `BBDLStakingPoolPausable.sol`)
- **면책**: 이 문서는 제3자 보안 감사(audit) 보고서가 아닌 **자체 점검 체크리스트**입니다. 실제 자금을 예치·유동성 공급하기 전에 BSC 테스트넷(97) 검증과 제3자 감사를 거치세요.

---

## 1. 위협 모델 요약

| 위협 | 대상 | 대응 |
| --- | --- | --- |
| 재진입(Reentrancy)으로 원금·보상 이중 출금 | 스테이킹 풀 | `ReentrancyGuard` + 상태변경 후 외부 전송(Checks-Effects-Interactions) + `SafeERC20` |
| 악성/비표준 토큰의 전송 실패·재진입 | 스테이킹 풀 | OpenZeppelin `SafeERC20` |
| 보상 계산 오버플로 | 스테이킹 풀 | Solidity 0.8.20 checked arithmetic + `Math.mulDiv`(512비트 중간값) |
| 제로 주소 입력·동일 토큰 설정 | 컨트랙트 | constructor / `setStakingToken` / `recoverERC20`에서 `require` |
| owner의 사용자 원금·보상 재원 탈취 | 스테이킹 풀 | `recoverERC20`은 `stakingToken`·`rewardToken` 회수 불가. `setStakingToken`은 `totalSupply == 0`일 때만 |
| 긴급 상황(버그·외부 공격) 중 신규 예치·보상 지급 | 스테이킹 풀 | `BBDLStakingPoolPausable`: `pause()/unpause()` (onlyOwner). 정지 중에도 `withdraw`·`exit`·`emergencyWithdraw`는 가능해 사용자 원금 회수 보장 |
| 무한 토큰 승인(approve) 악용 | 프론트/지갑 | 필요한 **정확한 수량만 approve** (approve → 사용 전 allowance 확인). 무한 승인 없음 |
| 슬리피지 과다·MEV/프론트런 | 스왑/유동성 | 슬리피지 0.1%~5%만 허용(서버 설정 + 입력 검증), `amountOutMin`/`amountAMin`·`amountBMin` 계산해 전달 |
| 지연 실행으로 인한 가격 변동 | 스왑/유동성 | 트랜잭션 `deadline = 서명 시점 + 20분` 고정 |
| 피싱 사이트·가짜 컨트랙트 | 사용자 | 트랜잭션 확인 모달에 전체 컨트랙트 주소·금액·최소 수령량·슬리피지·마감·공식 도메인 경고 표시. `approve` 대상·라우터 주소 확인 |
| XSS / 인젝션 | 웹 | CSP(`script-src 'self' https://cdn.jsdelivr.net`), 인라인 스크립트/스타일 없음, DOM 삽입은 `textContent` 위주 |
| 클릭재킹 | 웹 | `X-Frame-Options: DENY`, CSP `frame-ancestors 'none'` |
| MIME 스니핑 | 웹 | `X-Content-Type-Options: nosniff` |
| 리퍼러 정보 누출 | 웹 | `Referrer-Policy: strict-origin-when-cross-origin` |
| 불필요한 브라우저 권한 | 웹 | `Permissions-Policy`로 camera/microphone/geolocation/payment/usb 차단 |
| 악성/가짜 커스텀 토큰 등록 | 프론트/API | `/api/token-info`가 주소 형식(0x+40hex)을 검증하고 `eth_getCode`로 컨트랙트 존재를 확인한 뒤에만 `name()`·`symbol()`·`decimals()`를 조회. 지갑 연결 시 `balanceOf()`까지 성공해야 등록 가능. 동일 심볼의 다른 토큰·기존 주소 중복은 경고/차단, 스캠 확인 체크박스 필수. 등록은 localStorage에만 저장되며 정품 보증이 아님을 명시 |
| PI 가짜 컨트랙트 오인 | 프론트/설정 | Pi Network는 자체 메인넷이라 BSC에 공식 네이티브 PI 컨트랙트가 없음. **가짜 주소를 하드코딩하지 않고** `contract: null`로 두며, 사용자가 입력한 주소를 온체인 조회·심볼 확인·확인 체크박스 후에만 연결. 운영자 검증 전에는 env로도 비워 둠 |
| 가짜 온체인 데이터로 사용자 속이기 | API/UI | 컨트랙트 미연결 시 `/api/cmc/summary` 빈 목록 + notice, `/api/stats` notice, UI는 "시뮬레이션 미리보기(예시)"로 명확히 구분. 가짜 잔액·체결 없음 |
| 서버 개인키·시드 탈취 | 서버 | 서버에는 개인키·니모닉·지갑 비밀번호를 저장/요청하지 않음. 모든 서명은 사용자 지갑에서 발생 |
| CMC API 오남용/과부하 | API | 120초 서버 캐시, 60초 HTTP 캐시, 로그 조회 상한(40청크×5,000블록), 타임아웃 설정 |
| 운영자 권한 오용(토큰) | BBDL 토큰 | 배포 후 mint/blacklist/freeze/관리자 잔액 차감 함수 없음. `burn`/`burnFrom`만 총발행량 감소 |

---

## 2. 스마트 컨트랙트 점검 상세

### 2-1. `ByeolbyeolDeliveryToken.sol` (BEP-20, OpenZeppelin 5.0.2)

- ERC20 + ERC20Burnable + Ownable.
- 총발행량 `100,000,000,000 * 10^18`을 배포 시 1회 발행, **추가 발행(mint) 함수 없음**.
- 관리자 전용 권한 없음(동결·블랙리스트·강제 전송 없음). Ownable은 표준/확장용으로만 상속.
- `burn(uint256)` / `burnFrom(address,uint256)` 표준 소각 → `totalSupply()` 즉시 감소.
- `decimals = 18`, `MAX_SUPPLY` 상수.
- **의도적으로 토큰에 Pausable을 넣지 않음**: ERC-20 전송 전체를 멈추면 사용자가 자기 자산을 이동·소각하지 못하게 되어 탈중앙성·자산 통제권 침해가 커집니다. 긴급 정지는 스테이킹 풀 수준에만 적용합니다.

### 2-2. `BBDLStakingPool.sol` (원본)

- `Ownable`, `ReentrancyGuard`, `SafeERC20`, `Math.mulDiv`.
- `stake` / `withdraw` / `claimReward` / `exit` / `emergencyWithdraw` 모두 `nonReentrant` + `updateReward`.
- `fundRewards`: 재원 전송 후 `rewardRate`, `periodFinish` 설정, 컨트랙트 잔액이 전체 기간 보상을 감당하는지 검증. 기간 1시간~1,825일 제한.
- `recoverERC20`: `stakingToken`·`rewardToken` 회수 불가.
- `setStakingToken`: `totalSupply == 0`일 때만 변경 가능(예치 중 변경 불가).
- `emergencyWithdraw`: 미수령 보상 0으로 정리 후 원금 전액 반환.

### 2-3. `BBDLStakingPoolPausable.sol` (보안 강화판 — 배포 권장)

- 위 원본 기능 + OpenZeppelin `Pausable`.
- `pause()/unpause()`: `onlyOwner`.
- `stake`, `fundRewards`, `claimReward`: `whenNotPaused`.
- `withdraw`, `emergencyWithdraw`, `exit`: **정지 중에도 호출 가능**(exit는 정지 중 보상 지급만 보류하고 원금 반환, 누적 보상은 유지).
- `recoverERC20`에 제로 주소 검사 추가.
- **owner 리스크**: owner는 `pause`로 신규 예치·보상 수령을 막을 수 있고 `fundRewards`로 보상 스케줄을 바꿀 수 있으나, 사용자 원금·기존 보상 재원(BBDL)을 `recoverERC20`으로 빼갈 수 없게 제한했습니다. 실서비스에서는 owner를 멀티시그(예: Safe)로 두는 것을 권장합니다.

### 2-4. 컴파일·검증 설정

- Solidity `0.8.20+commit.a1b79de6`, EVM Version `paris`, Optimization Enabled, runs `200`.
- OpenZeppelin `@openzeppelin/contracts@5.0.2` (Remix 자동 import 경로). Hardhat/Foundry 사용 시 경로를 `@openzeppelin/contracts/...`로 변경.
- BscScan 소스 검증 시 컴파일 설정을 위와 동일하게 맞춰야 합니다.

### 2-5. 테스트넷 배포 전 체크리스트

- [ ] BSC 테스트넷(97)에 토큰 → 스테이킹 풀 → `approve` → `fundRewards` → `stake` → `claimReward` → `withdraw` → `emergencyWithdraw` → `burn` 순서로 전 과정 실행
- [ ] `pause()` 상태에서 `withdraw`/`emergencyWithdraw` 정상 동작, `stake`/`claimReward` revert 확인
- [ ] 잘못된 입력(0 수량, 제로 주소, 동일 토큰, 기간 경계값) revert 확인
- [ ] 메인넷 배포 전 테스트넷 tx 해시·스크린샷 기록
- [ ] 최소 소량 자금으로 1주일 모니터링 후 규모 확대
- [ ] 제3자 감사(가능하면) — 최소한 커뮤니티 리뷰

---

## 3. 프론트엔드·백엔드 보안 점검

### 3-1. HTTP 보안 헤더 (`app.py` `@app.after_request`)

| 헤더 | 값 |
| --- | --- |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` (HTTPS 배포 시) |
| `X-Permitted-Cross-Domain-Policies` | `none` |

- 인라인 스크립트·인라인 스타일·인라인 이벤트 핸들러 없음(`templates/index.html`).
- 외부 스크립트는 ethers.js v6 CDN 1개만 허용(`cdn.jsdelivr.net`, `crossorigin="anonymous"`).
- `connect-src 'self'` — 프론트엔드는 외부 RPC로 직접 요청하지 않고, 읽기 전용 온체인 조회는 서버(`/api/stats`)를 경유합니다. 지갑 읽기/쓰기는 EIP-1193 provider 경유이므로 CSP 네트워크 연결에 해당하지 않습니다.

### 3-2. 트랜잭션 안전장치

- **슬리피지**: 0.1% / 0.5% / 1% / 2% 프리셋 + 직접 입력. `0.1% ~ 5%` 범위 밖이면 거부. `amountOutMin = amountOut × (10000 − slippage_bps) / 10000`.
- **deadline**: 스왑·유동성 모두 `Math.floor(Date.now()/1000) + 1200` (20분). 모달에 실제 마감 시각 표시.
- **확인 모달**: 실행 전 ①작업 ②네트워크/체인ID ③지갑 ④수량 ⑤예상/최소 수령량 ⑥슬리피지 ⑦마감 시각 ⑧라우터 컨트랙트 전체 주소 ⑨승인 대상 토큰 전체 주소(또는 스테이킹 풀·BBDL 토큰 주소) ⑩공식 도메인·피싱 경고를 표시. 체크박스 확인 후에만 서명 버튼 활성화.
- **최소 승인**: ERC-20은 무한 approve 없이 **정확한 수량만** approve 후 swap/addLiquidity/stake 실행. 이미 충분한 allowance가 있으면 approve 생략.
- **견적 재확인**: 스왑 모달을 열 때 `getAmountsOut`을 다시 호출해 최소 수령량을 재계산.
- **긴급 출금 경고**: `emergencyWithdraw`는 포기되는 보상 수량을 모달에 명시하고 되돌릴 수 없음을 경고.
- **소각 경고**: `burn`은 영구 소각·totalSupply 즉시 감소를 모달에 명시.

### 3-3. 데이터 정직성

- 컨트랙트 미연결 시:
  - `/api/cmc/summary` → `trading_pairs: []`, `notice` (200)
  - `/api/stats` → `configured: false`, `notice` (컨트랙트별)
  - UI 스왑/유동성 → "시뮬레이션 미리보기(예시 가격)" 배지·문구, 실제 온체인 견적/체결 없음. 버튼 비활성화 + "컨트랙트 배포 후 주소 연결 필요"
  - BBDL 잔액·총발행량 → "—" 또는 "미연결" (0이나 가짜 숫자 아님)
- 연결 후 RPC 조회 실패 시 503/오류 표시, 임의 기본값으로 대체하지 않음.

### 3-4. 기타

- 서버는 상태를 저장하지 않으며(인메모리 TTL 캐시만), DB·세션·쿠키 없음.
- 소각 로컬 기록은 브라우저 `localStorage`에만 저장(서버 전송 없음).
- 외부 링크는 `target="_blank" rel="noopener noreferrer"` 사용.
- 동적 DOM 값은 `textContent`로 삽입(XSS 방지). `innerHTML`은 고정 문구 + 숫자 포맷 문자열에만 사용.
- API CORS: `/api/cmc/summary`만 `Access-Control-Allow-Origin: *` (공개 데이터). 나머지는 동일 출처.

---

## 4. 알려진 제한·잔여 위험

1. **감사 미완료**: 컨트랙트·웹앱 모두 제3자 감사를 받지 않았습니다.
2. **owner 중앙화**: 스테이킹 풀 owner는 pause/fundRewards/owner 변경 권한을 가집니다. 멀티시그 권장.
3. **가격 임팩트 미표시**: 스왑 UI는 라우터 견적을 표시하지만 풀 규모 대비 가격 임팩트(%)를 별도 계산·경고하지 않습니다. 고액 거래 전 PancakeSwap 등에서 풀 유동성 확인 필요.
4. **실제 슬리피지와 MEV**: amountOutMin은 보호하지만 블록 내 샌드위치 공격을 완전히 막지는 못합니다.
5. **RPC 의존**: `/api/stats`·`/api/cmc/summary`는 공개 RPC와 `BSC_LOGS_RPC_URL`(기본 publicnode)에 의존합니다. RPC 장애·레이트리밋 시 오류/부분 거래량이 반환될 수 있습니다.
6. **CMC 24h 거래량 한계**: 최근 24시간 Swap 로그를 5,000블록 청크로 조회하며, 최대 40청크(테스트넷 등 블록 타임이 길면 충분, 메인넷 0.75초 블록 기준 약 115,000블록 ≈ 23청크)로 제한합니다. 청크 실패 시 `volume_note`가 붙고 과소 집계될 수 있습니다.
7. **Render 무료 인스턴스**: 유휴 시 스핀다운 → 첫 요청 지연(수십 초). CMC/사용자 타임아웃 가능.
8. **도메인 피싱**: `byulbyul-dex.onrender.com` 외 유사 도메인 주의. 별도 커스텀 도메인 없이는 사용자가 주소를 혼동할 수 있습니다.
9. **법률·규제**: 가상자산 발행·거래·중개 관련 국내법(특금법 VASP 신고, 이용자 보호법) 검토 필요.

---

## 5. 사고 대응 (요약)

- 스테이킹 풀 이상 징후: owner 지갑으로 `pause()` → 원인 분석 → 필요 시 `unpause()`. (원금 출금은 정지 중에도 가능)
- 프론트/도메인 침해 의심: Render 환경변수·GitHub 저장소 권한 즉시 점검, 도메인 경고 공지.
- 지갑 피싱 신고: 커뮤니티 공지 + BscScan/지갑사 신고.
- 비상 연락: 별별딜리버리 대표(전현철) — 별도 보안 연락처 문서에 관리.
