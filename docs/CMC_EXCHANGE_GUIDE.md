# 별별딜리버리 DEX — 코인마켓캡(CMC) 거래소 등록 가이드

- **작성일**: 2026-12-30
- **대상 서비스**: 별별딜리버리 DEX (`Byeolbyeol Delivery DEX`) — https://byulbyul-dex.onrender.com
- **관련 저장소**: GitHub `kcpp7536-glitch/byulbyul-dex`
- **공식 기준 출처**: CoinMarketCap *Listings Criteria* (2026-10-19 업데이트) — <https://support.coinmarketcap.com/hc/en-us/articles/360043659351-Listings-Criteria>

> **꼭 읽어주세요**
> - CMC는 **온라인 신청 폼(`coinmarketcap.com/request/`)만이 유일한 공식 접수 경로**라고 안내합니다. 이메일·SNS·텔레그램으로 별도 연락하지 마세요.
> - 신청 폼에서 **요청 유형을 잘못 선택하면 검토 없이 폐기**됩니다. (새 거래소 = `Add new exchange` 계열 옵션, 새 코인 = `[New Listing] Add cryptoasset` — 제출 시점의 실제 폼 문구를 다시 확인)
> - CMC는 요건을 충족해도 등록을 **보장하지 않습니다**. \"상장 보장\"·\"검토 대행\"을 미끼로 돈을 요구하는 제3자는 사기입니다. CMC Priority(CMCP)는 폼 안에서 선택하는 공식 유료 서비스이며, 저희는 무료(FREE TIER) 경로만 안내합니다.
> - 거래소(DEX) 등록과 **BBDL 토큰(코인) 등록은 서로 다른 신청**입니다. BBDL 토큰 신청 입력값 초안은 기존 `bbdl-token-kit/cmc/cmc-listing-kit.md`를 참고하세요.

---

## 1. 지금 상태 (2026-12-30 기준)

| 항목 | 상태 | 비고 |
| --- | --- | --- |
| 공식 웹사이트(거래 UI) | ✅ 라이브 | https://byulbyul-dex.onrender.com (GitHub + Render 무료 플랜) |
| 로고 공개 URL | ✅ 200 OK | https://byulbyul-dex.onrender.com/bbdl-logo.png (200×200 RGBA PNG) |
| Summary API | ✅ 엔드포인트 준비됨 | `GET /api/cmc/summary` — **컨트랙트·페어 미연결 시 빈 목록 + 설정 안내** 반환 |
| BBDL 토큰·스테이킹 풀 컨트랙트 | ⬜ 미배포 | `contracts/`에 소스 준비 완료. 대표님 지갑 서명·가스비(BNB) 필요 |
| PancakeSwap V2 유동성 페어 | ⬜ 미생성 | 토큰 배포·검증 후 유동성 공급 필요 |
| 60일 이상 운영 요건 | ⬜ 운영 기간 산정 전 | 서비스 공개 오픈일을 기록해 두세요 (아래 5장 운영 일지) |
| 공식 도메인 이메일 | ⬜ 미확보 | 현재 신청에 쓰는 메일이 `@gmail.com` 등 무료 메일이면 **도메인 이메일보다 우선순위가 낮아질 수 있음** |

**정직한 안내**: 오늘 당장 CMC에 \"거래소 등록\"을 제출할 수는 있지만, 컨트랙트 미배포·페어 없음·운영 60일 미충족 상태에서는 트래킹 상장(Listed)이 어렵습니다. CMC도 이 상태를 **미검증/프리뷰(untracked)** 또는 반려로 처리할 가능성이 큽니다. 이 가이드는 ① 지금 바로 갖춰 둘 수 있는 것(웹사이트·로고·Summary API·체크리스트)과 ② 컨트랙트 배포 후 60일 운영을 거쳐 신청하는 순서를 나눠 안내합니다.

---

## 2. CMC 거래소 트래킹 상장 가이드라인 (2026-10-19 기준)

CMC *Listings Criteria* — Section B(2) Exchanges 요약입니다. (원문은 위 출처 링크에서 제출 직전에 다시 확인하세요.)

1. **기능하는 웹사이트 + API 데이터와 일치하는 거래량**이 있어야 합니다.
2. **Summary API 엔드포인트**를 공개해야 하며, 각 자산의 **최근 가격(last price)** 과 **24시간 거래량(24h volume)** 을 제공해야 합니다. 시장 유형을 구분할 수 있도록 **`type` 변수**(예: `spot`, 파생상품은 perpetual/options/futures 등)를 포함해야 합니다.
3. **최소 60일 이상 운영**해야 합니다. 같은 이름의 계열(affiliated) 거래소/프로젝트의 운영 기간도 합산될 수 있다고 CMC는 안내하지만, 인정 여부는 CMC 판단입니다.
4. 트레이더가 **호가창(orderbook)에 매수·매도 주문**을 낼 수 있어야 합니다. **호가창 데이터가 없는 DEX는 사안별(case-by-case) 검토** 대상입니다. → 별별딜리버리 DEX는 AMM(PancakeSwap V2) 방식이라 전통적 호가창이 없으므로, CMC 심사 시 DEX 예외 검토를 받거나 CMC **DEXScan**(온체인 페어 자동 추적) 쪽으로 먼저 노출되는 경로를 병행하는 것이 현실적입니다.
5. **로그인 없이** 모든 마켓 페어/호가를 열람할 수 있어야 합니다. → 별별딜리버리 DEX는 지갑 연결 전에도 전체 UI·페어·컨트랙트 상태를 볼 수 있으며, 로그인(이메일/비밀번호) 자체가 없습니다.
6. 각 자산을 **명확히 식별할 수 있는 직접 URL**(전체 자산명/로고 포함)을 제공하고, 가능하면 **시스템 상태(System Status) 페이지**를 두는 것이 권장됩니다. → 현재 `/api/cmc/summary`, `/healthz`, `/bbdl-logo.png`로 상태·데이터를 확인할 수 있으며, 자산 상세 페이지는 2단계(컨트랙트 배포 후)에 추가하는 것을 권장합니다.
7. CMC가 문의할 수 있는 **거래소 측 담당자/연락 창구**를 제공해야 합니다.
8. **거래소와 같은 도메인의 이메일**로 보낸 신청이 우선 처리됩니다. → 현재 사용 중인 Gmail 주소는 불리할 수 있으므로, 도메인(예: `contact@byulbyeol...`)을 확보하면 메일·웹사이트를 함께 연결하는 것을 권장합니다. (Render 무료 서브도메인은 소유 도메인이 아니므로, 별도 도메인 구매·연결은 비용이 발생하는 선택 사항입니다.)

**FREE TIER 현실**: CMC는 무료 티어 검토 기간이 **일(days)에서 월/년 단위까지** 가변적이며 보장되지 않는다고 명시합니다. 트래킹 상장 전에도 **DEXScan**은 온체인 페어를 자동 추적하므로, PancakeSwap V2에 유동성 페어가 생기면 CMC DEXScan/코인 페이지에 자동 노출·검증 신청이 가능해집니다.

**코인(자산) 트래킹 상장 기준(Section B(1)) 요약** — BBDL에도 적용됩니다:
- 기능하는 웹사이트와 블록 익스플로러(BscScan)
- CMC 트래킹 상태인 거래소 1곳 이상에서 **실질 거래량(material volume)** 으로 활발히 공개 거래 (PancakeSwap은 CMC가 추적하는 DEX)
- 담당자 연락 창구

---

## 3. `/api/cmc/summary` — 거래소 요약 API

- **URL**: `https://byulbyul-dex.onrender.com/api/cmc/summary`
- **메서드**: `GET` · 인증/API 키 불필요 · CORS `Access-Control-Allow-Origin: *`
- **캐시**: 60초(HTTP), 서버 내부 120초

### 3-1. 컨트랙트·페어 미연결 상태(현재) 응답 — HTTP 200

```json
{
  "name": "별별딜리버리 DEX",
  "slug": "byulbyul-dex",
  "type": "spot",
  "status": "not_configured",
  "configured": false,
  "trading_pairs": [],
  "last_price": {},
  "base_volume": {},
  "quote_volume": {},
  "pairs": [],
  "notice": "Exchange pair is not configured yet. Set BBDL_TOKEN_ADDRESS, BBDL_PAIR_ADDRESS after deploying contracts and creating the PancakeSwap V2 pair.",
  "updated_at": "2026-12-30T...Z"
}
```

> **가짜 데이터 금지 원칙**: 컨트랙트가 없으면 `trading_pairs`는 반드시 빈 목록이며, 임시 가격·거래량 숫자를 채워 넣지 않습니다. CMC에는 \"웹사이트는 준비됐고 컨트랙트 배포 후 API가 채워진다\"는 사실을 그대로 전달하세요.

### 3-2. 연결 후 응답 예시

```json
{
  "name": "별별딜리버리 DEX",
  "slug": "byulbyul-dex",
  "type": "spot",
  "status": "ok",
  "configured": true,
  "trading_pairs": ["BBDL_WBNB"],
  "last_price": {"BBDL_WBNB": 0.00000001},
  "base_volume": {"BBDL_WBNB": 123456.0},
  "quote_volume": {"BBDL_WBNB": 0.00123456},
  "base_symbol": "BBDL",
  "quote_symbol": "WBNB",
  "pair_address": "0x...",
  "base_reserve": "...",
  "quote_reserve": "...",
  "pairs": [
    {
      "trading_pairs": "BBDL_WBNB",
      "base_currency": "BBDL",
      "quote_currency": "WBNB",
      "last_price": 0.00000001,
      "base_volume": 123456.0,
      "quote_volume": 0.00123456,
      "type": "spot"
    }
  ],
  "source": "on-chain PancakeSwap V2 pair reserves + Swap event logs (24h)",
  "updated_at": "..."
}
```

- `trading_pairs` / `last_price` / `base_volume` / `quote_volume` 는 **페어명을 키로 하는 구조**이며, `pairs`는 CMC 온보딩 담당자가 페어별 플랫 오브젝트를 선호할 때 바로 쓸 수 있도록 같은 데이터를 배열로도 제공합니다.
- `last_price` = PancakeSwap V2 페어 `getReserves()`의 `quote_reserve ÷ base_reserve` (토큰 소수점 보정).
- `base_volume` / `quote_volume` = 같은 페어의 `Swap` 이벤트 로그를 최근 24시간 블록 범위에서 합산(병렬 조회, 최대 40청크·청크당 5,000블록). RPC가 일부 실패하면 응답에 `volume_note`가 붙고 0으로 채워질 수 있습니다.
- AMM 특성상 **호가창(lowest_ask/highest_bid)은 실제 주문 데이터가 아니므로 만들지 않았습니다.** CMC가 호가창 엔드포인트를 요구하면 \"AMM DEX, orderbook 없음 — DEXScan/온체인 페어 데이터로 검토 요청\"으로 회신하는 것이 정직합니다.

### 3-3. 연결 방법 (Render Environment Variables)

Render 대시보드 → 서비스 `byulbyul-dex` → **Environment**에 아래를 설정하고 재배포(또는 재시작)합니다.

| 변수 | 필수 | 설명 |
| --- | --- | --- |
| `BBDL_TOKEN_ADDRESS` | Summary/소각/잔액에 필요 | BSC 메인넷(56) BBDL 토큰 주소 |
| `BBDL_PAIR_ADDRESS` | Summary에 필요 | PancakeSwap V2 **BBDL/WBNB** (또는 BBDL/USDT) 페어 주소 |
| `BBDL_STAKING_POOL_ADDRESS` | 스테이킹에 필요 | 배포한 `BBDLStakingPool`(또는 `Pausable` 버전) 주소 |
| `BBDL_TESTNET_TOKEN_ADDRESS` | 테스트넷 선택 | BSC 테스트넷(97) BBDL 주소 |
| `BBDL_TESTNET_STAKING_POOL_ADDRESS` | 테스트넷 선택 | 테스트넷 스테이킹 풀 주소 |
| `BBDL_CMC_BASE_SYMBOL` | 선택(기본 `BBDL`) | 페어 기본 자산 심볼 |
| `BBDL_PAIR_QUOTE_SYMBOL` | 선택(기본 온체인 심볼, 실패 시 `WBNB`) | 페어 상대 자산 심볼 |
| `BBDL_PI_TOKEN_ADDRESS` | 선택(기본 없음) | 운영자가 공식 채널에서 검증한 BSC용 Wrapped PI BEP-20 주소. 비워 두면 UI에서 사용자가 직접 조회·연결 |
| `BSC_RPC_URL` | 선택 | 메인넷 RPC (기본 `https://bsc-dataseed.binance.org`) |
| `BSC_LOGS_RPC_URL` | 선택 | 24h 로그 조회용 RPC (기본 `https://bsc-rpc.publicnode.com` — `eth_getLogs` 지원) |
| `BSC_TESTNET_RPC_URL` | 선택 | 테스트넷 RPC |

> Render 무료 인스턴스는 유휴 시 스핀다운되어 첫 요청이 수십 초 걸릴 수 있습니다. CMC 검토 봇/담당자가 처음 호출할 때 타임아웃이 나지 않도록, 제출 직전에 브라우저/curl로 한 번 깨워 두세요.

---

## 4. 신청 전 체크리스트 (FREE TIER)

### A. 거래소(DEX) 트래킹 상장 신청용

- [ ] 웹사이트 라이브: https://byulbyul-dex.onrender.com (HTTPS, 모바일·PC 반응형)
- [ ] 로그인 없이 모든 페어·컨트랙트 상태 열람 가능 (현재 충족)
- [ ] 로고 URL 200 OK: https://byulbyul-dex.onrender.com/bbdl-logo.png (200×200 RGBA PNG)
- [ ] Summary API 200 OK + `type: "spot"` 포함: https://byulbyul-dex.onrender.com/api/cmc/summary
- [ ] `BBDL_TOKEN_ADDRESS`·`BBDL_PAIR_ADDRESS`·`BBDL_STAKING_POOL_ADDRESS` 설정 후 API에 실제 페어·가격·24h 거래량이 채워지는지 확인
- [ ] `BBDL_TOKEN_ADDRESS`는 BscScan에서 **소스 검증(Verify & Publish)** 완료 (컴파일러 0.8.20, EVM `paris`, optimizer 200)
- [ ] BBDL 스테이킹 풀 배포 + `fundRewards`로 보상 재원 예치 + BscScan 검증
- [ ] PancakeSwap V2에 **BBDL/BNB(또는 BBDL/USDT) 유동성 공급** → 페어 주소 확보 → `BBDL_PAIR_ADDRESS` 설정
- [ ] LP 토큰 락업(또는 소각) 증빙 링크 확보
- [ ] 자산 상세 직접 URL(컨트랙트 주소·로고·BscScan 링크가 보이는 페이지) — 2단계 권장
- [ ] 시스템 상태 페이지(`/healthz` JSON, `/api/cmc/summary`) 링크 명시
- [ ] 담당자 연락처(대표 이름·이메일·텔레그램 등) 기재
- [ ] **운영 60일 이상**: 서비스 공개 오픈일·주요 배포/거래 기록 일지 보관 (아래 5장)
- [ ] (권장) 거래소 도메인 이메일 확보 — 예: `contact@<도메인>` (Gmail보다 우선 처리)
- [ ] (권장) X(트위터)·텔레그램/디스코드 공식 채널을 웹사이트·CMC 폼에 상호 링크
- [ ] (권장) 제3자 스마트 컨트랙트 보안 감사 또는 최소한 테스트넷 검증 로그 공개
- [ ] (법률) 국내 가상자산 발행·거래·중개 관련 특금법(VASP 신고)·이용자 보호법 검토 — 변호사·세무사 상담 권장

### B. BBDL 토큰(코인) 상장 신청용 — `bbdl-token-kit/cmc/cmc-listing-kit.md`와 함께

- [ ] `[New Listing] Add cryptoasset` 선택 (다른 옵션 금지)
- [ ] BscScan 검증된 BBDL 토큰 주소 · Block Explorer URL
- [ ] 로고 URL: https://byulbyul-dex.onrender.com/bbdl-logo.png
- [ ] Website 1: https://byulbyul-dex.onrender.com
- [ ] 총발행량/유통량 API: 기존 `byulbyul-quick.onrender.com/api/total-supply`·`/api/circulating-supply` (503 설정 대기 → 컨트랙트 배포 후 env 설정) 또는 이 DEX 서버에 동일 엔드포인트 추가
- [ ] 유통량·Rich list·reserve 주소 3곳 수치 일치
- [ ] PancakeSwap 페어 URL/DexScan 링크 (유동성 공급 후)
- [ ] X/텔레그램/디스코드 링크

---

## 5. 60일 운영 및 신청 순서 (권장 로드맵)

| 단계 | 시점 | 할 일 | 증빙 |
| --- | --- | --- | --- |
| 0 | 지금 | 웹사이트(GitHub+Render) 공개, 로고·Summary API URL 확보, 공개 오픈일 기록 | 이 문서, 라이브 URL, 스크린샷 |
| 1 | 테스트넷 | BSC Testnet(97)에 BBDL·스테이킹 풀 배포, 웹앱에서 스왑·유동성·스테이킹·소각 E2E 테스트 | tx 해시, 스크린샷 |
| 2 | 메인넷 | BBDL 토큰 배포 → BscScan 검증 → 스테이킹 풀 배포·`fundRewards` → PancakeSwap V2 유동성 공급 + LP 락업 → Render env 설정 | BscScan 링크, 페어 주소 |
| 3 | 운영 1~60일 | 실제 스왑·유동성·스테이킹·소각 활동 및 공지 기록, `/api/cmc/summary`가 실제 데이터를 반환하는지 주기 점검 | 일자별 기록(가격·24h 거래량·tx 수) |
| 4 | 60일 충족 후 | CMC 신청 폼에서 **거래소 추가(Add new exchange)** 경로로 제출. DEX/AMM 특성(호가창 없음)을 명시하고 Summary API·BscScan·PancakeSwap 페어·DEXScan 링크 첨부 | 제출 본문 사본 |
| 5 | 병행 | CMC **DEXScan** 자동 추적/검증(Listing Verification) 확인 및 BBDL 자산 페이지 업데이트 요청 | CMC DEXScan URL |

**운영 일지 템플릿** (매주 기록 권장):

| 날짜 | 오픈/가동 일수 | 페어 | last_price | 24h base_volume | 24h quote_volume | tx 수 | 비고 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-30 | 0일 | BBDL/WBNB | (미연결) | — | — | 0 | 웹사이트 공개 |

**운영 일수 산정 팁**: CMC는 \"같은 이름의 계열 거래소/프로젝트 운영 기간\"을 합산할 수 있다고 안내합니다. 별별딜리버리 퀵서비스(배달대행)의 실제 운영 실적·사업자 증빙을 함께 제출하면 평가에 도움이 될 수 있으나, 인정 여부는 CMC 재량임을 전제로 하세요.

---

## 6. CMC 신청 폼 작성 팁 (Section A 기준)

- 온라인 폼 **한 번에** 완결성 있게 제출하세요. 조각내어 여러 번 제출하거나 중복 제출하면 대기열이 밀립니다.
- 주장은 **수치와 독립 검증 가능한 링크**로 뒷받침하고, 과장·모호한 표현을 피하세요. 허위·오해 소지가 있는 제출은 심사 대상에서 제외될 수 있습니다.
- 모든 문의는 공식 폼/CMC가 안내한 채널로만 하세요. `team@coinmarketcap.com` 등 사칭 피싱 메일이 알려져 있으니 주의하세요.
- `CMC Priority`는 폼 안의 공식 유료 옵션이므로, 무료 경로만 원하면 선택하지 마세요.

---

## 7. 자주 묻는 질문

**Q. 지금 바로 신청해도 되나요?**
A. 폼은 열려 있지만 컨트랙트·페어·60일 운영이 없으면 트래킹 상장 가능성은 낮습니다. 최소한 1·2단계(테스트넷·메인넷 배포)를 마친 뒤 Summary API에 실제 데이터가 나오는 상태에서 신청하는 것이 좋습니다.

**Q. DEX인데 호가창이 없어요.**
A. CMC 기준상 DEX는 사안별 검토 대상입니다. AMM 페어 예약(reserves) 기반 가격·거래량을 Summary API로 제공하고, PancakeSwap 페어·CMC DEXScan 링크·온체인 tx 증빙을 함께 제출하세요.

**Q. 도메인 이메일이 없는데 꼭 사야 하나요?**
A. 필수는 아니지만 \"거래소와 같은 도메인의 이메일 요청을 우선 처리\"한다고 CMC가 명시합니다. 도메인·메일 비용이 부담되면 우선 무료 Gmail로 제출하되, 웹사이트·BscScan·사업자 증빙을 충실히 준비하세요.

**Q. 유료 상장 대행을 권유받았어요.**
A. CMC는 공식 폼 외의 연락을 인정하지 않으며, 상장 보장을 미끼로 한 제3자 요구는 사기로 의심하세요.

---

## 8. 참고 링크

- CMC Listing Criteria: <https://support.coinmarketcap.com/hc/en-us/articles/360043659351-Listings-Criteria>
- CMC 신청 폼: <https://coinmarketcap.com/request/>
- CMC 공급량 정의: <https://support.coinmarketcap.com/hc/en-us/articles/360043396252-Supply-Circulating-Total-Max>
- CMC DEXScan: <https://coinmarketcap.com/dexscan/>
- BscScan 소스 검증: <https://docs.bscscan.com/contract-verification>
- PancakeSwap V2 유동성: <https://docs.pancakeswap.finance/products/pancakeswap-exchange/liquidity-pool>
- BBDL 토큰·CMC 키트: `../bbdl-token-kit/README_DEPLOY.md`, `../bbdl-token-kit/cmc/cmc-listing-kit.md`
