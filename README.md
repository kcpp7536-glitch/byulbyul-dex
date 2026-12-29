# 별별딜리버리 DEX (Byeolbyeol Delivery DEX)

BBDL(Byeolbyeol Delivery) 생태계를 위한 **심플하고 고급스러운 다크 핀테크 테마 DEX** 웹앱입니다.
Flask + ethers.js v6 + OpenZeppelin 5.0.2 / PancakeSwap V2(Uniswap V2) Router 표준 ABI로 구성했으며,
**GitHub + Render 무료 플랜**으로 배포할 수 있습니다.

- 라이브: https://byulbyul-dex.onrender.com
- GitHub: https://github.com/kcpp7536-glitch/byulbyul-dex
- 로고: https://byulbyul-dex.onrender.com/bbdl-logo.png

---

## 1. 주요 기능

| 구분 | 내용 |
| --- | --- |
| **전자지갑 로그인** | MetaMask 등 EIP-1193 / EIP-6963 지갑 연결, 주소 축약 표시, 연결 해제, BSC 메인넷(56)/테스트넷(97) 표시·전환(wallet_switchEthereumChain + 미등록 시 wallet_addEthereumChain), ethers.js v6 CDN으로 BNB·BBDL·토큰 실시간 잔액 조회 |
| **스왑(Swap)** | `getAmountsOut` 온체인 견적, Approve(정확한 수량만) + `swapExactTokensForTokens` / `swapExactETHForTokens` / `swapExactTokensForETH`. 슬리피지 0.1%~5%, deadline 20분 |
| **유동성(Liquidity)** | `addLiquidityETH`(BBDL+BNB) / `addLiquidity`(BBDL+USDT·USDC). 최소 예치량 자동 계산, LP 비영구 손실 경고 |
| **스테이킹(Staking)** | `BBDLStakingPool` ABI 연동: `stake`, `withdraw`, `claimReward`, `exit`, `emergencyWithdraw`. 예치·보상 실시간 조회(`earned`, `totalSupply`, `rewardRate`, `periodFinish`), Pausable 상태 표시 |
| **커스텀 코인 등록 (+ Add Token)** | 스왑·유동성·스테이킹 탭의 **+ 코인 등록** 버튼으로 BEP-20 컨트랙트 주소를 입력 → 온체인 `name()`·`symbol()`·`decimals()`와 현재 지갑 `balanceOf()` 조회·검증 후 브라우저 `localStorage`에 추가/삭제. 잘못된 주소·컨트랙트 코드 없음·BEP-20 메타데이터 없음은 거부하며, 동일 심볼(스캠 의심) 경고와 확인 체크박스를 표시 |
| **PI (Pi Network · Wrapped BEP-20)** | 기본 토큰 목록에 PI 항목 포함. **Pi Network는 자체 메인넷이므로 BSC에 공식 네이티브 PI 컨트랙트가 없으며, 임의의 가짜 주소를 하드코딩하지 않습니다** (`contract: null`). PI 선택 시 “BSC용 검증된 Wrapped PI 컨트랙트 주소를 입력해 연결하세요” 안내와 인라인 주소 입력창이 뜨고, 온체인 조회·확인 후 연결하면 일반 BEP-20처럼 스왑·유동성 페어에 사용 가능 |
| **코인 소각(Burn)** | `ByeolbyeolDeliveryToken.burn(amount)` 직접 호출, 실시간 `totalSupply()`·`MAX_SUPPLY()` 조회, 누적 소각량 계산, 소각 내역 안내(BscScan 링크 + 이 브라우저 실행 기록) |
| **보안** | 서버 보안 헤더(CSP 등), 트랜잭션 확인 모달(주소·슬리피지·최소 수령량·마감·피싱 경고), 정확한 수량 approve, 재확인 견적, 컨트랙트 ReentrancyGuard·SafeERC20·Pausable·오버플로/제로주소 방어 |
| **CMC 대비** | `GET /api/cmc/summary` 요약 API(`trading_pairs`, `last_price`, `base_volume`, `quote_volume`, `type: "spot"`), `docs/CMC_EXCHANGE_GUIDE.md` 등록 가이드·체크리스트 |
| **원클릭 배포 `/deploy`** | 스마트폰 MetaMask 앱 내장 브라우저에서 버튼 클릭만으로 **BBDL 코인(1,000억 개)** → **스테이킹 풀** 순서로 배포. 컴파일된 ABI·바이트코드(`static/contracts_bundle.json`, Solidity 0.8.20 · OpenZeppelin 5.0.2)를 내장해 Remix 없이 배포하며, 주소·BscScan 링크·localStorage 저장·"토큰+풀 주소 한 번에 복사" 제공 |
| **정직한 미연결 모드** | 컨트랙트 미배포 시 가짜 잔액/체결 없이 "컨트랙트 배포 후 주소 연결 필요" 안내 + 고정 예시 가격 기반 **시뮬레이션 미리보기**만 제공 |

---

## 2. 폴더 구조

```
byulbyul-dex/
├── app.py                              # Flask 서버 (페이지, 보안 헤더, /api/config, /api/stats, /api/cmc/summary)
├── assetlinks.json                     # TWA Digital Asset Links (/.well-known/assetlinks.json)
├── requirements.txt                    # flask, gunicorn
├── README.md
├── templates/
│   ├── index.html                      # DEX UI (스왑·유동성·스테이킹·소각·지갑·모달)
│   ├── deploy.html                     # BBDL 원클릭 배포 페이지 (/deploy)
│   └── privacy.html                    # 개인정보처리방침 (/privacy)
├── static/
│   ├── app.css                         # 다크 럭셔리 테마 (차콜/블랙 + 골드/에메랄드)
│   ├── app.js                          # ethers.js v6 로직 (지갑·견적·트랜잭션·모달·SW 등록)
│   ├── deploy.css                      # /deploy 페이지 전용 스타일 (app.css 변수 재사용)
│   ├── deploy.js                       # /deploy 로직 (지갑 연결·네트워크 전환·1단계/2단계 배포·복사)
│   ├── contracts_bundle.json           # 컴파일된 ABI + bytecode 번들 (토큰·스테이킹 풀)
│   ├── privacy.css                     # 개인정보처리방침 페이지 스타일
│   ├── manifest.json                   # PWA 웹 앱 매니페스트 (/manifest.json)
│   ├── sw.js                           # PWA 서비스 워커 (/sw.js, 네트워크 우선)
│   ├── icon-192.png                    # PWA/앱 아이콘 192×192
│   ├── icon-512.png                    # PWA/앱 아이콘 512×512
│   ├── bbdl-logo.png                   # CMC 제출용 200×200 로고 (헤더·파비콘·토큰 아이콘)
│   └── brand-logo.png                  # 별별딜리버리 브랜드 로고 512×512 (히어로·about)
├── contracts/
│   ├── ByeolbyeolDeliveryToken.sol     # BBDL BEP-20 (고정 발행, burn/burnFrom)
│   ├── BBDLStakingPool.sol             # 단일 자산 스테이킹 풀 (BBDL 보상)
│   └── BBDLStakingPoolPausable.sol     # + Pausable 긴급 정지 강화 버전 (배포 권장)
└── docs/
    ├── CMC_EXCHANGE_GUIDE.md           # CMC 거래소 등록 기준·Summary API·체크리스트·60일 로드맵
    └── SECURITY_REVIEW.md              # 위협 모델·컨트랙트/웹 보안 점검·잔여 위험
```

---

## 3. 로컬 실행

```bash
cd exports/byulbyul-dex
python3 -m pip install -r requirements.txt
python3 app.py            # http://127.0.0.1:5000
# 또는
gunicorn app:app
```

### 로컬 검증

```bash
python3 -m py_compile app.py
python3 - <<'EOF'
from app import app
c = app.test_client()
for path in ['/', '/api/config', '/api/cmc/summary', '/api/stats', '/bbdl-logo.png', '/favicon.ico', '/healthz']:
    r = c.get(path)
    print(path, r.status_code, r.headers.get('Content-Type'), 'CSP' in str(r.headers))
EOF
```

---

## 4. 환경변수 (컨트랙트 배포 후 Render Environment에 설정)

> 아무것도 설정하지 않아도 사이트는 정상 동작하며, **가짜 숫자 없이** 설정 안내만 표시합니다.

| 변수 | 설명 |
| --- | --- |
| `BBDL_TOKEN_ADDRESS` | BSC 메인넷(56) BBDL 토큰 주소 |
| `BBDL_TESTNET_TOKEN_ADDRESS` | BSC 테스트넷(97) BBDL 토큰 주소 |
| `BBDL_STAKING_POOL_ADDRESS` | 메인넷 스테이킹 풀 주소 |
| `BBDL_TESTNET_STAKING_POOL_ADDRESS` | 테스트넷 스테이킹 풀 주소 |
| `BBDL_ROUTER_ADDRESS` | (선택) 메인넷 라우터. 기본 PancakeSwap V2 `0x10ED43C718714eb63d5aA57B78B54704E256024E` |
| `BBDL_TESTNET_ROUTER_ADDRESS` | (선택) 테스트넷 라우터. 기본 `0xD99D1c33F9fC3444f8101754aBC46c52416550D1` |
| `BBDL_PAIR_ADDRESS` | (CMC Summary) BBDL/WBNB 등 PancakeSwap V2 페어 주소 |
| `BBDL_CMC_BASE_SYMBOL` | (선택) 기본 `BBDL` |
| `BBDL_PAIR_QUOTE_SYMBOL` | (선택) 페어 상대 심볼(온체인 symbol 조회 실패 시 사용) |
| `BBDL_PI_TOKEN_ADDRESS` | (선택) 운영자가 검증한 BSC 메인넷 Wrapped PI BEP-20 주소. **기본값 없음(가짜 주소 하드코딩 금지)** — 비워 두면 사용자가 UI에서 직접 조회·연결 |
| `BBDL_TESTNET_PI_TOKEN_ADDRESS` | (선택) 테스트넷 Wrapped PI 주소 |
| `BSC_RPC_URL` | (선택) 메인넷 RPC. 기본 `https://bsc-dataseed.binance.org` |
| `BSC_TESTNET_RPC_URL` | (선택) 테스트넷 RPC |
| `BSC_LOGS_RPC_URL` | (선택) 24h 로그용 RPC. 기본 `https://bsc-rpc.publicnode.com` |

주소는 `0x` + 40자리 hex 형식만 인식하며, 형식이 틀리면 미설정으로 처리합니다.

---

## 5. API 엔드포인트

| 경로 | 설명 |
| --- | --- |
| `GET /` | DEX 웹 UI |
| `GET /deploy` | BBDL 원클릭 배포 페이지 (MetaMask 모바일 앱 브라우저용, `/static/contracts_bundle.json` 사용) |
| `GET /static/contracts_bundle.json` | 컴파일된 `ByeolbyeolDeliveryToken`·`BBDLStakingPool` ABI와 bytecode 번들 (Solidity 0.8.20, optimizer 200, paris, OZ 5.0.2) |
| `GET /privacy` | 구글 플레이스토어 심사용 개인정보처리방침 (탈중앙화 지갑 특성상 서버가 비밀키·시드구문을 수집·저장하지 않음 명시) |
| `GET /manifest.json` | PWA 매니페스트 (`별별딜리버리 DEX`, `display: standalone`, `theme_color/background_color: #0b0e14`, 아이콘 192/512) |
| `GET /sw.js` | PWA 서비스 워커 (네트워크 우선, 오프라인 폴백, `/api/*` 미캐시) |
| `GET /.well-known/assetlinks.json` | Google Play TWA Digital Asset Links (`kr.byulbyul.dex`, 서명 인증서 SHA-256 지문) |
| `GET /bbdl-logo.png`, `/favicon.ico` | 200×200 로고 (image/png) |
| `GET /static/icon-192.png`, `/static/icon-512.png` | PWA/앱 아이콘 (192×192, 512×512 PNG) |
| `GET /healthz` | `{"status":"ok","service":"byulbyul-dex","version":"1.2.0"}` |
| `GET /api/config` | 체인·토큰·라우터·슬리피지 범위·deadline(20분)·데모 프리뷰 안내 |
| `GET /api/token-info?chain=56&address=0x...` | 커스텀 코인 등록용: `eth_getCode`로 컨트랙트 존재 확인 후 `name()`·`symbol()`·`decimals()` 조회. EOA·비컨트랙트·비 BEP-20은 400, RPC 오류는 503 |
| `GET /api/stats?chain=56` | 읽기 전용 온체인 통계: BBDL totalSupply/MAX_SUPPLY/소각량, 스테이킹 풀 예치 자산·총예치·보상률·기간·보상 잔액. 미연결 시 notice |
| `GET /api/cmc/summary` | CMC 거래소 요약 API. 미연결 시 `trading_pairs: []` + notice (HTTP 200), 연결 시 페어 가격·24h 거래량 |

### `/api/cmc/summary` 예시 (미연결)

```json
{
  "name": "별별딜리버리 DEX",
  "type": "spot",
  "status": "not_configured",
  "trading_pairs": [],
  "last_price": {},
  "base_volume": {},
  "quote_volume": {},
  "pairs": [],
  "notice": "Exchange pair is not configured yet. Set BBDL_TOKEN_ADDRESS, BBDL_PAIR_ADDRESS after deploying contracts and creating the PancakeSwap V2 pair."
}
```

자세한 형식·연결 방법은 [`docs/CMC_EXCHANGE_GUIDE.md`](docs/CMC_EXCHANGE_GUIDE.md) 참고.

---

### 원클릭 배포 페이지 (`/deploy`)

스마트폰 **MetaMask 앱 → 오른쪽 위 브라우저(탐색) 아이콘 → `https://byulbyul-dex.onrender.com/deploy`** 에서 버튼만 눌러 배포합니다. (PC에서는 MetaMask 확장 설치 후 접속)

| 단계 | 내용 |
| --- | --- |
| **0. 지갑 연결 & 네트워크** | `MetaMask 지갑 연결`(EIP-1193 `eth_requestAccounts`), 연결 주소·BNB 잔액 표시, **BSC 메인넷(56)** / **테스트넷(97)** 전환 버튼(`wallet_switchEthereumChain`, 미등록 시 `wallet_addEthereumChain`), 잔액 0.005 BNB 미만이면 가스비 부족 경고, 배포 전 예상 가스비(추정) 표시 |
| **1. BBDL 코인 배포** | `🪙 BBDL 코인 (1,000억 개) 배포하기` → `ContractFactory(tokenAbi, tokenBytecode, signer).deploy()` → `waitForDeployment()` → 주소 표시·복사·BscScan 링크·`localStorage` 저장. 생성자 인자 없음(배포지갑으로 1,000억 BBDL 전량 발행) |
| **2. 스테이킹 풀 배포** | 1단계 BBDL 주소 자동 입력(수정 가능), 예치 코인 선택 — **BSC-USD/USDT** `0x55d398326f99059fF775485246999027B3197955`(기본) · **WBNB** `0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c` · 직접 입력. `🏦 스테이킹 풀 배포하기` → `deploy(stakingToken, rewardToken)` → 주소 표시·**📨 토큰+풀 주소 한 번에 복사**(`BBDL 토큰: 0x...\n스테이킹 풀: 0x...`) |

- 번들 정합성: `static/contracts_bundle.json`의 ABI·bytecode를 로컬 EVM(eth-tester)에서 실제 배포해 `name()=Byeolbyeol Delivery`·`symbol()=BBDL`·`decimals()=18`·`totalSupply()=100,000,000,000e18`·`burn()`·풀 `stakingToken()/rewardToken()`·`fundRewards/stake/claimReward/exit` 동작과 백엔드 함수 셀렉터 일치를 검증했고, ethers v6 `ContractFactory`/`Interface` 셀렉터도 라이브에서 교차 확인합니다.
- 컨트랙트 소스를 바꾼 경우에만 번들을 다시 만들어야 합니다: Solidity 0.8.20 · optimizer 200 · `evmVersion: paris` · OpenZeppelin 5.0.2로 컴파일해 `abi`, `0x`+bytecode를 `static/contracts_bundle.json`의 `contracts.<이름>`에 넣으면 됩니다.
- 배포 후 보상 지급용 BBDL 충전(`approve` → `fundRewards`)과 Render 환경변수(`BBDL_TOKEN_ADDRESS`, `BBDL_STAKING_POOL_ADDRESS` 등) 설정은 별도 단계입니다.
- 배포 기록은 브라우저 `localStorage`(`bbdl_deploy_history_v1`, 체인별)에만 저장되며, 기록 카드의 **🗑 이 브라우저 기록 지우기** 버튼으로 삭제할 수 있습니다(온체인 배포는 유지).
- CSP 준수를 위해 `/deploy` 페이지에는 인라인 `<script>`·`<style>`·`style=`·`on*` 핸들러가 없으며, ethers.js v6만 `cdn.jsdelivr.net`에서 로드합니다.

---

### 커스텀 코인 · PI 연결 메모

- 등록한 커스텀 코인과 연결한 PI 주소는 **브라우저 `localStorage`에만 저장**됩니다(서버·온체인 기록 없음). 다른 기기/브라우저에서는 다시 등록해야 합니다.
- PI는 기본 목록에서 `contract: null`(미연결) 상태이며, 프론트에서 `BBDL /api/token-info`로 온체인 메타데이터를 조회하고 지갑 `balanceOf()`를 확인한 뒤 사용자가 확인 체크박스를 눌러야 연결됩니다. 심볼에 `PI`가 없으면 연결을 거부하고, 심볼이 `PI`/`WPI`여도 정품 보증이 아님을 경고합니다.
- 운영자가 공식 채널에서 검증한 Wrapped PI 주소를 확인한 경우에만 Render 환경변수 `BBDL_PI_TOKEN_ADDRESS`로 미리 채울 수 있습니다.

---

### PWA · Google Play TWA 준비

- `static/manifest.json` → `GET /manifest.json` (`application/manifest+json`): 앱 이름 `별별딜리버리 DEX`, `start_url: /`, `display: standalone`, `theme_color`/`background_color: #0b0e14`, 아이콘 192×192·512×512 (`/static/icon-192.png`, `/static/icon-512.png`, purpose `any`·`maskable`).
- `static/sw.js` → `GET /sw.js` (`text/javascript`, `Service-Worker-Allowed: /`): 네트워크 우선 전략, 오프라인 시 캐시된 앱 셸로 폴백, `POST`·교차 출처·`/api/*`는 캐시하지 않음. 등록은 `static/app.js`에서 수행(CSP `script-src 'self'`로 인라인 스크립트 불가).
- `GET /privacy` → `templates/privacy.html`: 구글 플레이스토어 심사 제출용 개인정보처리방침. 탈중앙화 웹 지갑 연동 특성상 서버가 개인 지갑의 비밀키·시드구문을 수집·저장하지 않음을 명시.
- PWABuilder로 생성한 Google Play용 `.aab`(패키지 ID `kr.byulbyul.dex`, 파일 `downloads/byulbyul-dex-google-play-package/별별딜리버리 DEX.aab`)의 서명 지문(`6E:54:7A:82:86:11:AF:B8:8C:A9:55:65:E6:2E:C7:E4:D9:88:95:00:CA:49:AB:51:EF:28:7D:28:61:75:13:91`)을 담은 `assetlinks.json`을 `GET /.well-known/assetlinks.json`에 게시합니다.
  - 참고: Play App Signing을 사용하면 Google이 서명키를 관리·재서명하므로, Play Console의 앱 서명 키 인증서 SHA-256 지문도 assetlinks.json에 함께 등록해야 합니다.

## 6. 스마트 컨트랙트 배포 순서 (요약)

1. Remix IDE에서 `contracts/ByeolbyeolDeliveryToken.sol` 컴파일·배포 (Solidity 0.8.20, EVM `paris`, optimizer 200 runs) → BscScan 소스 검증.
2. `BBDLStakingPoolPausable.sol`(또는 `BBDLStakingPool.sol`) 배포 — 생성자 인자는 `(stakingToken_, rewardToken_)` 순서(예: WBNB/USDT, BBDL). → 검증.
3. BBDL 토큰에서 풀 주소로 `approve` → 풀에서 `fundRewards(rewardAmount, duration)` 호출.
4. PancakeSwap V2에서 BBDL/BNB(또는 BBDL/USDT) 유동성 공급 → LP 락업 → 페어 주소 확인.
5. Render Environment에 `BBDL_TOKEN_ADDRESS`, `BBDL_STAKING_POOL_ADDRESS`, `BBDL_PAIR_ADDRESS` 등 설정 후 재배포.
6. DEX UI에서 테스트넷(97) 먼저 전체 기능 확인 후 메인넷 소액으로 검증.

자세한 절차는 `../bbdl-token-kit/README_DEPLOY.md`를 참고하세요.

---

## 7. 무료 배포 (GitHub + Render)

1. GitHub 공개 저장소 생성(예: `byulbyul-dex`) 후 이 폴더의 파일을 업로드.
2. Render → **New + → Web Service** → GitHub 저장소 연결.
3. 설정:
   - Name: `byulbyul-dex`
   - Runtime: **Python**
   - Build Command: `pip install -r requirements.txt`
   - Start Command: `gunicorn app:app`
   - Instance Type: **Free ($0 / month)**
4. Create Web Service → 배포 완료 후 `https://<service>.onrender.com` 접속.
5. (선택) Environment에 컨트랙트 주소 설정 시 자동으로 온체인 모드 활성화.

> Render 무료 인스턴스는 유휴 시 스핀다운되어 첫 요청이 수십 초 지연될 수 있습니다.

---

## 8. 보안 요약

- **HTTP 헤더**: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Strict-Transport-Security`.
- **트랜잭션 전 확인 모달**: 작업·네트워크·금액·예상/최소 수령량·슬리피지·마감(20분)·전체 컨트랙트 주소·승인 대상·공식 도메인 경고. 체크박스 확인 필수.
- **슬리피지 0.1%~5% 제한**, deadline 20분 고정, 정확한 수량 approve, 실행 직전 견적 재확인.
- **컨트랙트**: ReentrancyGuard, SafeERC20, Pausable(풀), 제로 주소/오버플로 방어, 제3자 토큰 회수 제한.
- 자세한 내용과 잔여 위험은 [`docs/SECURITY_REVIEW.md`](docs/SECURITY_REVIEW.md).

> ⚠️ 이 프로젝트의 스마트 컨트랙트와 웹앱은 제3자 감사를 받지 않았습니다. 실제 자산 운용 전 테스트넷 검증·감사·법률 검토를 거치세요. 본 서비스의 어떤 내용도 투자 권유가 아닙니다.
