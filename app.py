"""
별별딜리버리 DEX (Byeolbyeol Delivery DEX) — Flask backend
=========================================================
- 정적 UI 제공(`/`), 로고/파비콘 제공
- 원클릭 배포 페이지(`GET /deploy`) — 컴파일된 ABI·bytecode 번들(`/static/contracts_bundle.json`)로
  MetaMask(모바일 앱 브라우저 포함)에서 BBDL 코인·스테이킹 풀을 버튼 클릭으로 배포
- 프론트엔드 설정 API(`/api/config`)
- 읽기 전용 온체인 통계 API(`/api/stats`) — BBDL totalSupply / 스테이킹 풀 상태
- CoinMarketCap 거래소 등록 대비 요약 API(`/api/cmc/summary`)
- 보안 HTTP 헤더(CSP, nosniff, X-Frame-Options, Referrer-Policy 등)

환경변수(컨트랙트 배포 후 Render Environment에 설정):
  BBDL_TOKEN_ADDRESS              BSC 메인넷(56) BBDL 토큰 주소
  BBDL_TESTNET_TOKEN_ADDRESS      BSC 테스트넷(97) BBDL 토큰 주소
  BBDL_STAKING_POOL_ADDRESS       BSC 메인넷 스테이킹 풀 주소
  BBDL_TESTNET_STAKING_POOL_ADDRESS  테스트넷 스테이킹 풀 주소
  BBDL_ROUTER_ADDRESS             (선택) 메인넷 라우터 주소 (기본 PancakeSwap V2)
  BBDL_TESTNET_ROUTER_ADDRESS     (선택) 테스트넷 라우터 주소
  BBDL_PAIR_ADDRESS               (CMC 요약) BBDL/WBNB 등 PancakeSwap V2 페어 주소
  BBDL_CMC_BASE_SYMBOL            (선택) 기본 "BBDL"
  BBDL_PAIR_QUOTE_SYMBOL          (선택) 페어의 상대 토큰 심볼(온체인 symbol() 조회 실패 시 사용)
  BSC_RPC_URL                     (선택) 메인넷 JSON-RPC (기본 bsc-dataseed.binance.org)
  BSC_TESTNET_RPC_URL             (선택) 테스트넷 JSON-RPC
  BSC_LOGS_RPC_URL                (선택) 24h 거래량 로그 조회용 RPC (기본 bsc-rpc.publicnode.com)

컨트랙트가 아직 연결되지 않았으면 어떤 API도 가짜 온체인 숫자를 반환하지 않고
설정 안내(notice)와 빈 목록을 반환합니다.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal, getcontext

from flask import Flask, jsonify, make_response, render_template, request, send_from_directory

getcontext().prec = 50

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
APP_NAME = "별별딜리버리 DEX"
APP_NAME_EN = "Byeolbyeol Delivery DEX"
APP_SLUG = "byulbyul-dex"
APP_VERSION = "1.2.0"

# ---------------------------------------------------------------------------
# 체인 / 기본 설정
# ---------------------------------------------------------------------------
CHAINS = {
    "56": {
        "chain_id": 56,
        "name": "BNB Smart Chain",
        "label": "BSC 메인넷",
        "short": "BSC 56",
        "native_symbol": "BNB",
        "native_decimals": 18,
        "explorer": "https://bscscan.com",
        "rpc_default": "https://bsc-dataseed.binance.org",
        "router_default": "0x10ED43C718714eb63d5aA57B78B54704E256024E",  # PancakeSwap V2 Router
        "router_label": "PancakeSwap V2 Router",
        "tokens": [
            {"symbol": "WBNB", "name": "Wrapped BNB", "address": "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", "decimals": 18},
            {"symbol": "USDT", "name": "Binance-Peg BSC-USD", "address": "0x55d398326f99059fF775485246999027B3197955", "decimals": 18},
            {"symbol": "USDC", "name": "Binance-Peg USD Coin", "address": "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", "decimals": 18},
        ],
        "demo_usd_prices": {"BNB": 600, "WBNB": 600, "USDT": 1, "USDC": 1, "BBDL": 0.00001},
        "env_token": "BBDL_TOKEN_ADDRESS",
        "env_pool": "BBDL_STAKING_POOL_ADDRESS",
        "env_router": "BBDL_ROUTER_ADDRESS",
        "env_rpc": "BSC_RPC_URL",
        "env_pi": "BBDL_PI_TOKEN_ADDRESS",
    },
    "97": {
        "chain_id": 97,
        "name": "BNB Smart Chain Testnet",
        "label": "BSC 테스트넷 (Chapel)",
        "short": "Testnet 97",
        "native_symbol": "tBNB",
        "native_decimals": 18,
        "explorer": "https://testnet.bscscan.com",
        "rpc_default": "https://data-seed-prebsc-1-s1.binance.org:8545",
        "router_default": "0xD99D1c33F9fC3444f8101754aBC46c52416550D1",  # PancakeSwap testnet router
        "router_label": "PancakeSwap V2 Router (Testnet)",
        "tokens": [
            {"symbol": "WBNB", "name": "Wrapped tBNB", "address": "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd", "decimals": 18},
        ],
        "demo_usd_prices": {"BNB": 600, "WBNB": 600, "BBDL": 0.00001},
        "env_token": "BBDL_TESTNET_TOKEN_ADDRESS",
        "env_pool": "BBDL_TESTNET_STAKING_POOL_ADDRESS",
        "env_router": "BBDL_TESTNET_ROUTER_ADDRESS",
        "env_rpc": "BSC_TESTNET_RPC_URL",
        "env_pi": "BBDL_TESTNET_PI_TOKEN_ADDRESS",
    },
}

# 절대 가짜 수치를 만들지 않기 위한 고정 상수(프론트 데모 프리뷰 전용 아님, 참고용)
DEADLINE_MINUTES = 20
SLIPPAGE_MIN_PCT = 0.1
SLIPPAGE_MAX_PCT = 5.0
SLIPPAGE_DEFAULT_PCT = 0.5
SLIPPAGE_PRESETS = [0.1, 0.5, 1.0, 2.0]

# 함수 셀렉터 (keccak256 시그니처 앞 4바이트)
SEL_TOTAL_SUPPLY = "0x18160ddd"
SEL_MAX_SUPPLY = "0x32cb6b0c"
SEL_DECIMALS = "0x313ce567"
SEL_SYMBOL = "0x95d89b41"
SEL_NAME = "0x06fdde03"
SEL_BALANCE_OF = "0x70a08231"
SEL_STAKING_TOKEN = "0x72f702f3"
SEL_REWARD_TOKEN = "0xf7c618c1"
SEL_REWARD_RATE = "0x7b0a47ee"
SEL_PERIOD_FINISH = "0xebe2b12b"
SEL_REWARDS_DURATION = "0x386a9525"
SEL_REMAINING_REWARDS = "0x22a5f97c"
SEL_GET_RESERVES = "0x0902f1ac"
SEL_TOKEN0 = "0x0dfe1681"
SEL_TOKEN1 = "0xd21220a7"
TOPIC_SWAP = "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822"

ADDR_RE = re.compile(r"^0x[0-9a-fA-F]{40}$")

app = Flask(__name__, static_folder="static", template_folder="templates")
app.config["JSON_AS_ASCII"] = False

# ---------------------------------------------------------------------------
# 보안 HTTP 헤더
# ---------------------------------------------------------------------------
CSP = (
    "default-src 'self'; "
    "script-src 'self' https://cdn.jsdelivr.net; "
    "style-src 'self'; "
    "img-src 'self' data:; "
    "font-src 'self'; "
    "connect-src 'self'; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "form-action 'self'; "
    "frame-ancestors 'none'"
)


@app.after_request
def add_security_headers(resp):
    resp.headers["Content-Security-Policy"] = CSP
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    resp.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
    resp.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    resp.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    resp.headers["X-Permitted-Cross-Domain-Policies"] = "none"
    return resp


# ---------------------------------------------------------------------------
# 환경변수 / 설정 helpers
# ---------------------------------------------------------------------------
def _env_addr(name: str) -> str:
    val = (os.environ.get(name) or "").strip()
    return val if ADDR_RE.match(val) else ""


def _chain_conf(chain_key: str) -> dict:
    c = CHAINS[chain_key]
    env_addr = lambda env_name, default="": _env_addr(env_name) or default
    token = env_addr(c["env_token"])
    pool = env_addr(c["env_pool"])
    router = env_addr(c["env_router"], c["router_default"])
    rpc_url = (os.environ.get(c["env_rpc"]) or "").strip() or c["rpc_default"]
    pi = env_addr(c.get("env_pi", ""))
    return {"token": token, "pool": pool, "router": router, "rpc_url": rpc_url, "pi": pi}


def _chain_payload(chain_key: str) -> dict:
    c = CHAINS[chain_key]
    cc = _chain_conf(chain_key)
    tokens = [
        {
            "symbol": c["native_symbol"],
            "name": f"{c['native_symbol']} (네이티브)",
            "address": "",
            "decimals": c["native_decimals"],
            "native": True,
        },
        {
            "symbol": "BBDL",
            "name": "Byeolbyeol Delivery",
            "address": cc["token"],
            "decimals": 18,
            "isBbdl": True,
        },
    ]
    # PI (Pi Network · Wrapped BEP-20): Pi Network는 자체 메인넷이므로 BSC에는 공식 네이티브
    # 컨트랙트가 없습니다. 임의의 가짜 주소를 하드코딩하지 않고, 미연결(contract: null) 상태로
    # 두어 사용자가 검증된 Wrapped PI BEP-20 컨트랙트 주소를 직접 확인·연결하도록 합니다.
    tokens.append(
        {
            "symbol": "PI",
            "name": "Pi Network (Wrapped BEP-20)",
            "address": cc["pi"],
            "contract": cc["pi"] or None,
            "decimals": 18,
            "native": False,
            "isBbdl": False,
            "isPi": True,
            "note": "Pi Network는 자체 메인넷이므로 BNB Smart Chain에는 공식 네이티브 PI 컨트랙트가 없습니다. 시중에 가짜 스캠 토큰이 많으니 BSC용 검증된 Wrapped PI BEP-20 컨트랙트 주소를 직접 확인해 연결하세요.",
        }
    )
    for t in c["tokens"]:
        if t["address"].lower() == cc["token"].lower():
            continue
        if cc["pi"] and t["address"].lower() == cc["pi"].lower():
            continue
        tokens.append({**t, "native": False, "isBbdl": False})
    # WBNB는 네이티브 래핑용으로 스왑 경로에 필요하므로 숨기지 않음
    return {
        "chain_id": c["chain_id"],
        "name": c["name"],
        "label": c["label"],
        "short": c["short"],
        "native_symbol": c["native_symbol"],
        "native_decimals": c["native_decimals"],
        "explorer": c["explorer"],
        "router": cc["router"],
        "router_label": c["router_label"],
        "bbdl_token": cc["token"],
        "pi_contract": cc["pi"] or None,
        "staking_pool": cc["pool"],
        "weth": c["tokens"][0]["address"],
        "tokens": tokens,
        "demo_usd_prices": c["demo_usd_prices"],
        "configured": {"bbdl_token": bool(cc["token"]), "staking_pool": bool(cc["pool"])},
    }


# ---------------------------------------------------------------------------
# JSON-RPC helpers (표준 라이브러리만 사용)
# ---------------------------------------------------------------------------
class RpcError(Exception):
    pass


def _rpc(url: str, method: str, params: list, timeout: float = 8.0):
    payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json", "User-Agent": f"{APP_SLUG}/{APP_VERSION}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
    except Exception as exc:  # noqa: BLE001
        raise RpcError(f"rpc request failed: {exc}") from exc
    if isinstance(data, dict) and data.get("error"):
        raise RpcError(str(data["error"].get("message") or data["error"]))
    return data.get("result")


def _eth_call(url: str, to: str, data: str, timeout: float = 8.0) -> str:
    res = _rpc(url, "eth_call", [{"to": to, "data": data}, "latest"], timeout=timeout)
    if not isinstance(res, str) or not res.startswith("0x"):
        raise RpcError("invalid eth_call result")
    return res


def _decode_uint(hexstr: str) -> int:
    if not hexstr or hexstr == "0x":
        return 0
    return int(hexstr, 16)


def _decode_address(hexstr: str) -> str:
    raw = hexstr[2:] if hexstr.startswith("0x") else hexstr
    if len(raw) < 64:
        raise RpcError("invalid address result")
    return "0x" + raw[-40:]


def _decode_string(hexstr: str) -> str:
    raw = hexstr[2:] if hexstr.startswith("0x") else hexstr
    if len(raw) == 64:
        # bytes32 스타일 symbol/name 대응
        try:
            return bytes.fromhex(raw).rstrip(b"\x00").decode("utf-8", "replace")
        except Exception:  # noqa: BLE001
            return ""
    try:
        offset = int(raw[:64], 16) * 2
        length = int(raw[offset : offset + 64], 16)
        data = raw[offset + 64 : offset + 64 + length * 2]
        return bytes.fromhex(data).decode("utf-8", "replace")
    except Exception:  # noqa: BLE001
        return ""


def _addr_arg(address: str) -> str:
    return address.lower().replace("0x", "").rjust(64, "0")


def _call_uint(url: str, to: str, data: str, timeout: float = 8.0) -> int:
    return _decode_uint(_eth_call(url, to, data, timeout=timeout))


# ---------------------------------------------------------------------------
# 캐시 (간단한 인메모리 TTL 캐시)
# ---------------------------------------------------------------------------
_cache_lock = threading.Lock()
_cache: dict = {}


def _cache_get(key):
    now = time.time()
    with _cache_lock:
        item = _cache.get(key)
        if item and item[0] > now:
            return item[1]
    return None


def _cache_set(key, value, ttl: float):
    with _cache_lock:
        _cache[key] = (time.time() + ttl, value)


# ---------------------------------------------------------------------------
# 라우트: 페이지 / 정적 파일
# ---------------------------------------------------------------------------
@app.get("/")
def index():
    resp = make_response(render_template("index.html", app_name=APP_NAME, app_name_en=APP_NAME_EN, version=APP_VERSION))
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/bbdl-logo.png")
def bbdl_logo():
    resp = make_response(send_from_directory(os.path.join(BASE_DIR, "static"), "bbdl-logo.png", mimetype="image/png"))
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp


@app.get("/favicon.ico")
def favicon():
    resp = make_response(send_from_directory(os.path.join(BASE_DIR, "static"), "bbdl-logo.png", mimetype="image/png"))
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp


@app.get("/healthz")
def healthz():
    return jsonify({"status": "ok", "service": APP_SLUG, "version": APP_VERSION})


@app.get("/privacy")
def privacy():
    """구글 플레이스토어 심사용 개인정보처리방침 페이지"""
    resp = make_response(render_template("privacy.html", app_name=APP_NAME, app_name_en=APP_NAME_EN, version=APP_VERSION))
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/deploy")
def deploy():
    """BBDL 원클릭 배포 페이지 (스마트폰 MetaMask 앱 브라우저에서 버튼 클릭으로 배포)"""
    resp = make_response(render_template("deploy.html", app_name=APP_NAME, app_name_en=APP_NAME_EN, version=APP_VERSION))
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/manifest.json")
def manifest():
    """PWA 웹 앱 매니페스트"""
    resp = make_response(
        send_from_directory(os.path.join(BASE_DIR, "static"), "manifest.json", mimetype="application/manifest+json")
    )
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/sw.js")
def service_worker():
    """PWA 서비스 워커 (루트 범위)"""
    resp = make_response(send_from_directory(os.path.join(BASE_DIR, "static"), "sw.js", mimetype="text/javascript"))
    resp.headers["Cache-Control"] = "no-cache"
    resp.headers["Service-Worker-Allowed"] = "/"
    return resp


@app.get("/.well-known/assetlinks.json")
def assetlinks():
    """Google Play TWA Digital Asset Links (앱 링크 검증)"""
    resp = make_response(send_from_directory(BASE_DIR, "assetlinks.json", mimetype="application/json"))
    resp.headers["Cache-Control"] = "no-cache"
    return resp


# ---------------------------------------------------------------------------
# 라우트: 설정
# ---------------------------------------------------------------------------
@app.get("/api/config")
def api_config():
    payload = {
        "name": APP_NAME,
        "name_en": APP_NAME_EN,
        "slug": APP_SLUG,
        "version": APP_VERSION,
        "deadline_minutes": DEADLINE_MINUTES,
        "slippage": {
            "min": SLIPPAGE_MIN_PCT,
            "max": SLIPPAGE_MAX_PCT,
            "default": SLIPPAGE_DEFAULT_PCT,
            "presets": SLIPPAGE_PRESETS,
        },
        "chains": {k: _chain_payload(k) for k in CHAINS},
        "demo_preview_note": "시뮬레이션 미리보기는 고정 예시 가격으로 계산한 화면용 예시이며 실제 시세·견적이 아닙니다.",
    }
    resp = make_response(jsonify(payload))
    resp.headers["Cache-Control"] = "no-store"
    return resp


# ---------------------------------------------------------------------------
# 라우트: 읽기 전용 온체인 통계
# ---------------------------------------------------------------------------
@app.get("/api/stats")
def api_stats():
    chain_key = (request.args.get("chain") or "56").strip()
    if chain_key not in CHAINS:
        return jsonify({"error": "unsupported chain", "supported": list(CHAINS.keys())}), 400
    c = CHAINS[chain_key]
    cc = _chain_conf(chain_key)
    cache_key = ("stats", chain_key, cc["token"], cc["pool"], cc["rpc_url"])
    cached = _cache_get(cache_key)
    if cached is not None:
        resp = make_response(jsonify(cached))
        resp.headers["Cache-Control"] = "public, max-age=30"
        return resp

    result = {
        "chain_id": c["chain_id"],
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "bbdl": {"address": cc["token"], "configured": bool(cc["token"])},
        "staking": {"address": cc["pool"], "configured": bool(cc["pool"])},
    }
    if not cc["token"]:
        result["bbdl"]["notice"] = "BBDL_TOKEN_ADDRESS not configured yet. 컨트랙트 배포 후 주소를 연결하세요."
    if not cc["pool"]:
        result["staking"]["notice"] = "BBDL_STAKING_POOL_ADDRESS not configured yet. 스테이킹 풀 배포 후 주소를 연결하세요."

    try:
        if cc["token"]:
            total_supply = _call_uint(cc["rpc_url"], cc["token"], SEL_TOTAL_SUPPLY)
            bbdl = result["bbdl"]
            bbdl["total_supply_raw"] = str(total_supply)
            bbdl["total_supply"] = str(Decimal(total_supply) / Decimal(10**18))
            try:
                max_supply = _call_uint(cc["rpc_url"], cc["token"], SEL_MAX_SUPPLY)
                bbdl["max_supply_raw"] = str(max_supply)
                bbdl["max_supply"] = str(Decimal(max_supply) / Decimal(10**18))
                bbdl["burned"] = str(Decimal(max_supply - total_supply) / Decimal(10**18))
            except RpcError:
                bbdl["max_supply"] = None
                bbdl["burned"] = None
            try:
                bbdl["symbol"] = _decode_string(_eth_call(cc["rpc_url"], cc["token"], SEL_SYMBOL)) or "BBDL"
            except RpcError:
                bbdl["symbol"] = "BBDL"
            bbdl["decimals"] = 18
        if cc["pool"]:
            pool = result["staking"]
            st_addr = _decode_address(_eth_call(cc["rpc_url"], cc["pool"], SEL_STAKING_TOKEN))
            rw_addr = _decode_address(_eth_call(cc["rpc_url"], cc["pool"], SEL_REWARD_TOKEN))
            st_symbol = ""
            st_decimals = 18
            try:
                st_symbol = _decode_string(_eth_call(cc["rpc_url"], st_addr, SEL_SYMBOL))
            except RpcError:
                st_symbol = ""
            try:
                st_decimals = _call_uint(cc["rpc_url"], st_addr, SEL_DECIMALS)
            except RpcError:
                st_decimals = 18
            pool_total = _call_uint(cc["rpc_url"], cc["pool"], SEL_TOTAL_SUPPLY)
            reward_rate = _call_uint(cc["rpc_url"], cc["pool"], SEL_REWARD_RATE)
            period_finish = _call_uint(cc["rpc_url"], cc["pool"], SEL_PERIOD_FINISH)
            rewards_duration = _call_uint(cc["rpc_url"], cc["pool"], SEL_REWARDS_DURATION)
            remaining = None
            try:
                remaining = _call_uint(cc["rpc_url"], cc["pool"], SEL_REMAINING_REWARDS)
            except RpcError:
                remaining = None
            reward_balance = _call_uint(
                cc["rpc_url"], rw_addr, SEL_BALANCE_OF + _addr_arg(cc["pool"])
            )
            pool.update(
                {
                    "staking_token": {
                        "address": st_addr,
                        "symbol": st_symbol or "STAKE",
                        "decimals": st_decimals,
                    },
                    "reward_token": {"address": rw_addr, "symbol": "BBDL", "decimals": 18},
                    "total_staked_raw": str(pool_total),
                    "total_staked": str(Decimal(pool_total) / Decimal(10**st_decimals)),
                    "reward_rate_raw": str(reward_rate),
                    "reward_rate_per_day": str(Decimal(reward_rate) * 86400 / Decimal(10**18)),
                    "period_finish": period_finish,
                    "rewards_duration": rewards_duration,
                    "remaining_scheduled_rewards": (
                        str(Decimal(remaining) / Decimal(10**18)) if remaining is not None else None
                    ),
                    "reward_balance": str(Decimal(reward_balance) / Decimal(10**18)),
                }
            )
    except RpcError as exc:
        result["error"] = f"on-chain lookup failed: {exc}"
        resp = make_response(jsonify(result), 503)
        resp.headers["Cache-Control"] = "no-store"
        return resp

    _cache_set(cache_key, result, 30)
    resp = make_response(jsonify(result))
    resp.headers["Cache-Control"] = "public, max-age=30"
    return resp


# ---------------------------------------------------------------------------
# 커스텀 BEP-20 토큰 조회 (프론트 "코인 등록" 모달용)
# ---------------------------------------------------------------------------
@app.get("/api/token-info")
def api_token_info():
    chain_key = (request.args.get("chain") or "56").strip()
    if chain_key not in CHAINS:
        return jsonify({"ok": False, "error": "unsupported chain", "supported": list(CHAINS.keys())}), 400
    address = (request.args.get("address") or "").strip()
    if not ADDR_RE.match(address) or address.lower() == "0x" + "0" * 40:
        return jsonify({"ok": False, "error": "0x로 시작하는 42자리 BEP-20 컨트랙트 주소를 입력하세요."}), 400

    cc = _chain_conf(chain_key)
    cache_key = ("token_info", chain_key, address.lower(), cc["rpc_url"])
    cached = _cache_get(cache_key)
    if cached is not None:
        return jsonify(cached), 200

    try:
        code = _rpc(cc["rpc_url"], "eth_getCode", [address, "latest"], timeout=8)
    except RpcError as exc:
        return jsonify({"ok": False, "error": f"on-chain lookup failed: {exc}"}), 503
    if not isinstance(code, str) or code in ("0x", "0x0", ""):
        return jsonify({
            "ok": False,
            "error": "이 주소에는 컨트랙트 코드가 없습니다. BEP-20 토큰 컨트랙트 주소(0x...)인지 확인하세요.",
        }), 400

    try:
        name = _decode_string(_eth_call(cc["rpc_url"], address, SEL_NAME)).strip()
        symbol = _decode_string(_eth_call(cc["rpc_url"], address, SEL_SYMBOL)).strip()
        decimals = _call_uint(cc["rpc_url"], address, SEL_DECIMALS)
    except RpcError:
        return jsonify({
            "ok": False,
            "error": "BEP-20 메타데이터(name/symbol/decimals)를 읽을 수 없습니다. BEP-20 토큰 컨트랙트가 아닐 수 있습니다.",
        }), 400
    if not symbol or decimals > 36:
        return jsonify({
            "ok": False,
            "error": "토큰 심볼(symbol) 또는 소수점(decimals)이 올바르지 않습니다. BEP-20 토큰 컨트랙트인지 확인하세요.",
        }), 400

    payload = {
        "ok": True,
        "chain_id": CHAINS[chain_key]["chain_id"],
        "address": address,
        "name": name or symbol,
        "symbol": symbol,
        "decimals": decimals,
        "code_present": True,
        "explorer_url": f"{CHAINS[chain_key]['explorer']}/token/{address}",
        "source": "on-chain eth_getCode + name()/symbol()/decimals()",
    }
    _cache_set(cache_key, payload, 300)
    resp = make_response(jsonify(payload))
    resp.headers["Cache-Control"] = "no-store"
    return resp


# ---------------------------------------------------------------------------
# CMC 거래소 요약 API
# ---------------------------------------------------------------------------
def _block_at_or_before(url: str, target_ts: int) -> int:
    latest = _rpc(url, "eth_getBlockByNumber", ["latest", False], timeout=10)
    latest_num = int(latest["number"], 16)
    latest_ts = int(latest["timestamp"], 16)
    if latest_ts <= target_ts:
        return latest_num
    sample_num = max(1, latest_num - 50000)
    sample = _rpc(url, "eth_getBlockByNumber", [hex(sample_num), False], timeout=10)
    sample_ts = int(sample["timestamp"], 16)
    span_blocks = latest_num - sample_num
    avg = (latest_ts - sample_ts) / span_blocks if span_blocks > 0 and latest_ts > sample_ts else 0.75
    avg = max(0.1, avg)
    est = latest_num - int((latest_ts - target_ts) / avg)
    est = max(0, min(latest_num, est))
    lo, hi = 0, latest_num
    # 추정 지점 주변을 먼저 확인해 호출 수를 줄임
    probe = est
    for _ in range(4):
        blk = _rpc(url, "eth_getBlockByNumber", [hex(probe), False], timeout=10)
        ts = int(blk["timestamp"], 16)
        if ts <= target_ts:
            lo = probe
            break
        hi = probe
        probe = max(0, probe - max(1, int((ts - target_ts) / avg)))
    else:
        lo = 0
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        blk = _rpc(url, "eth_getBlockByNumber", [hex(mid), False], timeout=10)
        ts = int(blk["timestamp"], 16)
        if ts <= target_ts:
            lo = mid
        else:
            hi = mid
    return lo


def _pair_volume_24h(logs_url: str, pair: str, base_is_token0: bool, base_dec: int, quote_dec: int):
    """Pair Swap 이벤트 로그로 최근 24시간 base/quote 거래량(토큰 단위)을 합산합니다."""
    latest = _rpc(logs_url, "eth_getBlockByNumber", ["latest", False], timeout=10)
    latest_num = int(latest["number"], 16)
    latest_ts = int(latest["timestamp"], 16)
    from_block = _block_at_or_before(logs_url, latest_ts - 86400)
    chunk = 5000
    ranges = []
    start = from_block
    while start <= latest_num:
        end = min(latest_num, start + chunk - 1)
        ranges.append((start, end))
        start = end + 1
    partial = False
    if len(ranges) > 40:
        ranges = ranges[-40:]
        partial = True

    def fetch(rng):
        a, b = rng
        try:
            return _rpc(
                logs_url,
                "eth_getLogs",
                [{"fromBlock": hex(a), "toBlock": hex(b), "address": pair, "topics": [TOPIC_SWAP]}],
                timeout=20,
            ) or []
        except RpcError:
            return None

    logs = []
    failed = 0
    with ThreadPoolExecutor(max_workers=6) as ex:
        for res in ex.map(fetch, ranges):
            if res is None:
                failed += 1
            else:
                logs.extend(res)

    base_sum = 0
    quote_sum = 0
    for log in logs:
        data = (log.get("data") or "")[2:]
        if len(data) < 64 * 4:
            continue
        try:
            a0_in = int(data[0:64], 16)
            a1_in = int(data[64:128], 16)
            a0_out = int(data[128:192], 16)
            a1_out = int(data[192:256], 16)
        except ValueError:
            continue
        if base_is_token0:
            base_sum += a0_in + a0_out
            quote_sum += a1_in + a1_out
        else:
            base_sum += a1_in + a1_out
            quote_sum += a0_in + a0_out

    base_vol = Decimal(base_sum) / Decimal(10**base_dec)
    quote_vol = Decimal(quote_sum) / Decimal(10**quote_dec)
    note = None
    if failed:
        note = f"{failed} block chunk(s) failed; volume may be partial"
    if partial:
        note = (note + "; " if note else "") + "24h range truncated to last 40 chunks"
    return base_vol, quote_vol, note


def _empty_cmc_summary(notice: str, configured: bool = False, status: str = "not_configured"):
    return {
        "name": APP_NAME,
        "slug": APP_SLUG,
        "type": "spot",
        "status": status,
        "configured": configured,
        "trading_pairs": [],
        "last_price": {},
        "base_volume": {},
        "quote_volume": {},
        "pairs": [],
        "notice": notice,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


def _build_cmc_summary():
    token = _env_addr("BBDL_TOKEN_ADDRESS")
    pair = _env_addr("BBDL_PAIR_ADDRESS")
    if not token or not pair:
        missing = []
        if not token:
            missing.append("BBDL_TOKEN_ADDRESS")
        if not pair:
            missing.append("BBDL_PAIR_ADDRESS")
        return _empty_cmc_summary(
            "Exchange pair is not configured yet. Set " + ", ".join(missing) + " after deploying contracts and creating the PancakeSwap V2 pair."
        ), 200

    rpc_url = (os.environ.get("BSC_RPC_URL") or "").strip() or CHAINS["56"]["rpc_default"]
    logs_url = (os.environ.get("BSC_LOGS_RPC_URL") or "").strip() or "https://bsc-rpc.publicnode.com"
    cache_key = ("cmc", token, pair, rpc_url, logs_url)
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached, 200

    try:
        token0 = _decode_address(_eth_call(rpc_url, pair, SEL_TOKEN0))
        token1 = _decode_address(_eth_call(rpc_url, pair, SEL_TOKEN1))
        base_is_token0 = token0.lower() == token.lower()
        if not base_is_token0 and token1.lower() != token.lower():
            return _empty_cmc_summary(
                "BBDL_TOKEN_ADDRESS does not match either token0 or token1 of BBDL_PAIR_ADDRESS.",
                configured=True,
                status="invalid_pair",
            ), 200
        quote_addr = token1 if base_is_token0 else token0
        reserves_hex = _eth_call(rpc_url, pair, SEL_GET_RESERVES)
        raw = reserves_hex[2:]
        r0 = int(raw[0:64], 16)
        r1 = int(raw[64:128], 16)
        base_dec = 18
        quote_dec = 18
        try:
            base_dec = _call_uint(rpc_url, token, SEL_DECIMALS)
        except RpcError:
            base_dec = 18
        try:
            quote_dec = _call_uint(rpc_url, quote_addr, SEL_DECIMALS)
        except RpcError:
            quote_dec = 18
        base_symbol = (os.environ.get("BBDL_CMC_BASE_SYMBOL") or "BBDL").strip().upper()
        quote_symbol = ""
        try:
            quote_symbol = _decode_string(_eth_call(rpc_url, quote_addr, SEL_SYMBOL))
        except RpcError:
            quote_symbol = ""
        quote_symbol = (quote_symbol or os.environ.get("BBDL_PAIR_QUOTE_SYMBOL") or "WBNB").strip().upper()
        pair_name = f"{base_symbol}_{quote_symbol}"

        base_reserve_raw, quote_reserve_raw = (r0, r1) if base_is_token0 else (r1, r0)
        if base_reserve_raw == 0:
            return _empty_cmc_summary(
                "Liquidity pair has zero base reserve; no price available yet.",
                configured=True,
                status="no_liquidity",
            ), 200
        base_reserve = Decimal(base_reserve_raw) / Decimal(10**base_dec)
        quote_reserve = Decimal(quote_reserve_raw) / Decimal(10**quote_dec)
        last_price = quote_reserve / base_reserve

        base_vol, quote_vol, vol_note = _pair_volume_24h(
            logs_url, pair, base_is_token0, base_dec, quote_dec
        )

        payload = {
            "name": APP_NAME,
            "slug": APP_SLUG,
            "type": "spot",
            "status": "ok",
            "configured": True,
            "trading_pairs": [pair_name],
            "last_price": {pair_name: float(last_price)},
            "base_volume": {pair_name: float(base_vol)},
            "quote_volume": {pair_name: float(quote_vol)},
            "pairs": [
                {
                    "trading_pairs": pair_name,
                    "base_currency": base_symbol,
                    "quote_currency": quote_symbol,
                    "last_price": float(last_price),
                    "base_volume": float(base_vol),
                    "quote_volume": float(quote_vol),
                    "type": "spot",
                }
            ],
            "base_symbol": base_symbol,
            "quote_symbol": quote_symbol,
            "pair_address": pair,
            "base_reserve": str(base_reserve),
            "quote_reserve": str(quote_reserve),
            "source": "on-chain PancakeSwap V2 pair reserves + Swap event logs (24h)",
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        if vol_note:
            payload["volume_note"] = vol_note
    except RpcError as exc:
        payload = _empty_cmc_summary(f"on-chain lookup failed: {exc}", configured=True, status="error")
        return payload, 503

    _cache_set(cache_key, payload, 120)
    return payload, 200


@app.get("/api/cmc/summary")
def api_cmc_summary():
    payload, status = _build_cmc_summary()
    resp = make_response(jsonify(payload), status)
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Cache-Control"] = "public, max-age=60"
    return resp


@app.errorhandler(404)
def not_found(_err):
    if request.path.startswith("/api/"):
        return jsonify({"error": "not found"}), 404
    return render_template("index.html", app_name=APP_NAME, app_name_en=APP_NAME_EN, version=APP_VERSION), 404


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    app.run(host="0.0.0.0", port=port, debug=False)
