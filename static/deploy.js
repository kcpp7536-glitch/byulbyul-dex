/* ============================================================
   별별딜리버리 DEX — 원클릭 배포 페이지 (/deploy)
   - static/contracts_bundle.json (컴파일된 ABI + bytecode) 로드
   - EIP-1193 (MetaMask 모바일 앱 브라우저 / 확장) 지갑 연결
   - 1단계: ByeolbyeolDeliveryToken() 배포 (인자 없음, 1,000억 BBDL 전량 발행)
   - 2단계: BBDLStakingPool(stakingToken, rewardToken) 배포
   CSP: 인라인 스크립트/스타일 없음. ethers.js v6는 CDN(jsdelivr)에서 로드.
   ============================================================ */
(function () {
  "use strict";

  const VERSION = "1.0.0";
  const BUNDLE_URL = "/static/contracts_bundle.json";
  const HISTORY_KEY = "bbdl_deploy_history_v1";
  const GAS_WARN_LOW = "0.005"; // BNB — 이보다 적으면 가스비 부족 경고

  const CHAINS = {
    56: {
      id: 56,
      name: "BNB Smart Chain 메인넷",
      short: "BSC 56",
      nativeSymbol: "BNB",
      explorer: "https://bscscan.com",
      isTestnet: false,
      addParams: {
        chainId: "0x38",
        chainName: "BNB Smart Chain Mainnet",
        nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
        rpcUrls: ["https://bsc-dataseed.binance.org"],
        blockExplorerUrls: ["https://bscscan.com"],
      },
    },
    97: {
      id: 97,
      name: "BNB Smart Chain 테스트넷 (Chapel)",
      short: "Testnet 97",
      nativeSymbol: "tBNB",
      explorer: "https://testnet.bscscan.com",
      isTestnet: true,
      addParams: {
        chainId: "0x61",
        chainName: "BNB Smart Chain Testnet",
        nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
        rpcUrls: ["https://data-seed-prebsc-1-s1.binance.org:8545"],
        blockExplorerUrls: ["https://testnet.bscscan.com"],
      },
    },
  };

  const TESTNET_WBNB = "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd";

  // 번들 / 지갑 상태
  let bundle = null;

  const state = {
    ready: false,
    bundleLoaded: false,
    bundleError: "",
    injected: null,
    attached: false,
    ethersProvider: null,
    signer: null,
    address: "",
    chainId: 0,
    balance: null, // BigInt (wei) or null
    busy: null, // "token" | "pool" | null
    tokenAddress: "",
    poolAddress: "",
    tokenFailed: false,
    poolFailed: false,
    errors: [],
    lastAppliedChain: null,
  };

  let estimateSeq = 0;

  // ------------------------------------------------------------------
  // 작은 유틸
  // ------------------------------------------------------------------
  function $(id) {
    return document.getElementById(id);
  }

  function hasEthers() {
    return typeof window.ethers !== "undefined" && !!window.ethers.ContractFactory;
  }

  function isSupportedChain(chainId) {
    return chainId === 56 || chainId === 97;
  }

  function isZeroAddress(addr) {
    return /^0x0{40}$/i.test(String(addr || "").trim());
  }

  function isValidAddress(addr) {
    if (!hasEthers()) return /^0x[0-9a-fA-F]{40}$/.test(String(addr || "").trim());
    try {
      return window.ethers.isAddress(String(addr || "").trim());
    } catch (_e) {
      return false;
    }
  }

  function toChecksum(addr) {
    if (!hasEthers()) return addr;
    return window.ethers.getAddress(String(addr).trim());
  }

  function shortAddr(addr) {
    const s = String(addr || "");
    return s.length > 12 ? s.slice(0, 6) + "…" + s.slice(-4) : s;
  }

  function shortHash(h) {
    const s = String(h || "");
    return s.length > 16 ? s.slice(0, 10) + "…" + s.slice(-6) : s;
  }

  function explorerAddress(chainId, kind, addr) {
    const c = CHAINS[chainId];
    if (!c || !addr) return "#";
    return kind === "token" ? c.explorer + "/token/" + addr : c.explorer + "/address/" + addr;
  }

  function explorerTx(chainId, txHash) {
    const c = CHAINS[chainId];
    if (!c || !txHash) return "";
    return c.explorer + "/tx/" + txHash;
  }

  function formatAmount(wei, decimals) {
    try {
      const s = window.ethers.formatUnits(wei, decimals === undefined ? 18 : decimals);
      const n = Number(s);
      if (!isFinite(n)) return s;
      if (n === 0) return "0";
      if (n < 0.0001) return n.toFixed(8);
      return n.toLocaleString("en-US", { maximumFractionDigits: 5 });
    } catch (_e) {
      return "—";
    }
  }

  function formatTime(ts) {
    if (!ts) return "";
    try {
      return new Date(ts).toLocaleString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    } catch (_e) {
      return "";
    }
  }

  // ------------------------------------------------------------------
  // localStorage 기록
  // ------------------------------------------------------------------
  function readHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      const data = raw ? JSON.parse(raw) : {};
      return data && typeof data === "object" ? data : {};
    } catch (_e) {
      return {};
    }
  }

  function writeHistory(data) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(data));
    } catch (_e) {
      /* 저장 불가(시크릿 모드 등) — 화면 표시는 계속 진행 */
    }
  }

  function saveTokenDeploy(chainId, token, txHash) {
    const all = readHistory();
    const key = String(chainId);
    const prev = all[key] && typeof all[key] === "object" ? all[key] : {};
    all[key] = Object.assign({}, prev, {
      chainId: chainId,
      token: token,
      tokenTx: txHash || "",
      tokenAt: Date.now(),
    });
    writeHistory(all);
    renderHistory();
  }

  function savePoolDeploy(chainId, pool, txHash, stakingToken) {
    const all = readHistory();
    const key = String(chainId);
    const prev = all[key] && typeof all[key] === "object" ? all[key] : {};
    all[key] = Object.assign({}, prev, {
      chainId: chainId,
      pool: pool,
      poolTx: txHash || "",
      poolAt: Date.now(),
      stakingToken: stakingToken || "",
    });
    writeHistory(all);
    renderHistory();
  }

  // ------------------------------------------------------------------
  // 토스트 / 배너
  // ------------------------------------------------------------------
  function toast(title, message, kind, link) {
    const box = $("toast-container");
    if (!box) return;
    const item = document.createElement("div");
    item.className = "toast" + (kind ? " is-" + kind : "");
    const strong = document.createElement("strong");
    strong.textContent = title;
    item.appendChild(strong);
    if (message) {
      const span = document.createElement("span");
      span.textContent = message;
      item.appendChild(span);
    }
    if (link && link.href) {
      item.appendChild(document.createElement("br"));
      const a = document.createElement("a");
      a.href = link.href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = link.text || link.href;
      item.appendChild(a);
    }
    box.appendChild(item);
    setTimeout(function () {
      if (item.parentNode) item.parentNode.removeChild(item);
    }, 6000);
  }

  function showBanner(message) {
    const b = $("error-banner");
    if (!b) return;
    b.textContent = message;
    b.hidden = false;
  }

  function hideBanner() {
    const b = $("error-banner");
    if (b) b.hidden = true;
  }

  // ------------------------------------------------------------------
  // 컨트랙트 번들 로드
  // ------------------------------------------------------------------
  function validateBundle(data) {
    if (!data || data.schema !== "bbdl-deploy-bundle/1") throw new Error("번들 스키마가 올바르지 않습니다.");
    const c = data.contracts || {};
    ["ByeolbyeolDeliveryToken", "BBDLStakingPool"].forEach(function (name) {
      const art = c[name];
      if (!art || !Array.isArray(art.abi) || art.abi.length < 5) throw new Error(name + " ABI가 없습니다.");
      if (typeof art.bytecode !== "string" || !/^0x[0-9a-fA-F]+$/.test(art.bytecode) || art.bytecode.length < 100) {
        throw new Error(name + " bytecode가 없습니다.");
      }
    });
    return data;
  }

  async function loadBundle() {
    const alert = $("bundle-alert");
    const badge = $("bundle-badge");
    try {
      const res = await fetch(BUNDLE_URL, { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = validateBundle(await res.json());
      bundle = data;
      state.bundleLoaded = true;
      state.bundleError = "";
      if (alert) alert.hidden = true;
      if (badge) {
        badge.textContent = "번들 로드 완료";
        badge.className = "badge badge-green";
      }
      return true;
    } catch (err) {
      state.bundleLoaded = false;
      state.bundleError = String((err && err.message) || err);
      if (alert) {
        alert.hidden = false;
        alert.className = "alert alert-danger";
        alert.textContent = "컨트랙트 번들을 불러오지 못했습니다 (" + state.bundleError + "). 페이지를 새로고침해 주세요.";
      }
      if (badge) {
        badge.textContent = "번들 오류";
        badge.className = "badge badge-red";
      }
      return false;
    }
  }

  // ------------------------------------------------------------------
  // 지갑 (EIP-1193)
  // ------------------------------------------------------------------
  function getInjected() {
    const eth = window.ethereum;
    if (!eth) return null;
    if (Array.isArray(eth.providers)) {
      const mm = eth.providers.find(function (p) {
        return p && p.isMetaMask;
      });
      return mm || eth.providers[0] || null;
    }
    if (typeof eth.request === "function") return eth;
    return null;
  }

  function attachProvider(injected) {
    if (!injected || state.attached || state.injected === injected) return;
    state.injected = injected;
    state.attached = true;
    try {
      if (typeof injected.on === "function") {
        injected.on("accountsChanged", function () {
          refreshWallet();
        });
        injected.on("chainChanged", function () {
          refreshWallet();
        });
        injected.on("disconnect", function () {
          refreshWallet();
        });
      }
    } catch (_e) {
      /* 일부 모바일 지갑은 이벤트 리스너를 지원하지 않음 */
    }
  }

  function renderWalletNote(show) {
    const note = $("wallet-note");
    if (!note) return;
    if (!show) {
      note.hidden = true;
      return;
    }
    note.hidden = false;
    note.textContent = "";
    const p1 = document.createElement("div");
    p1.textContent =
      "MetaMask가 감지되지 않았습니다. ① 스마트폰: MetaMask 앱을 열고 오른쪽 위 브라우저(탐색) 아이콘 → 주소창에 " +
      location.origin +
      "/deploy 입력 후 이 페이지를 여세요. ② PC: Chrome/Edge에 MetaMask 확장을 설치하고 새로고침하세요. ③ Chrome 번역으로 페이지가 다시 그려지면 지갑 연결이 끊길 수 있으니 번역은 끄세요.";
    note.appendChild(p1);
  }

  function renderDisconnected(noteText) {
    state.address = "";
    state.chainId = 0;
    state.balance = null;
    state.signer = null;
    state.ethersProvider = null;

    const addrEl = $("wallet-address");
    if (addrEl) {
      addrEl.textContent = noteText || "미연결";
      addrEl.className = "mono is-off";
    }
    const netEl = $("wallet-network");
    if (netEl) {
      netEl.textContent = "—";
      netEl.className = "is-off";
    }
    const balEl = $("wallet-balance");
    if (balEl) {
      balEl.textContent = "—";
      balEl.className = "is-off";
    }
    const gw = $("gas-warning");
    if (gw) gw.hidden = true;

    setNetworkBadge(null);
    updateConnectButton();
    updatePoolNote();
    updateButtons();
    updateGasEstimates();
  }

  function setNetworkBadge(chainId) {
    const badge = $("network-badge");
    const dot = $("network-dot");
    const text = $("network-badge-text");
    if (!badge || !dot || !text) return;
    badge.className = "pill pill-network";
    if (chainId === 56) {
      badge.classList.add("is-mainnet");
      dot.className = "dot is-on";
      text.textContent = "BSC 메인넷 56";
    } else if (chainId === 97) {
      badge.classList.add("is-testnet");
      dot.className = "dot is-warn";
      text.textContent = "테스트넷 97";
    } else if (chainId) {
      badge.classList.add("is-unknown");
      dot.className = "dot is-off";
      text.textContent = "미지원 네트워크 " + chainId;
    } else {
      badge.classList.add("is-unknown");
      dot.className = "dot is-off";
      text.textContent = "지갑 미연결";
    }
  }

  function updateConnectButton() {
    const btn = $("wallet-connect-btn");
    if (!btn) return;
    btn.classList.toggle("is-connected", !!state.address);
    btn.textContent = state.address ? "🦊 지갑 연결됨 · 다시 연결" : "🦊 MetaMask 지갑 연결";
  }

  async function refreshWallet() {
    const injected = getInjected();
    if (!injected) {
      renderDisconnected("MetaMask 없음");
      renderWalletNote(true);
      return;
    }
    attachProvider(injected);
    renderWalletNote(false);

    let accounts = [];
    try {
      accounts = await injected.request({ method: "eth_accounts" });
    } catch (_e) {
      accounts = [];
    }
    if (!Array.isArray(accounts) || accounts.length === 0) {
      renderDisconnected();
      return;
    }

    let chainId = 0;
    try {
      const chainHex = await injected.request({ method: "eth_chainId" });
      chainId = parseInt(chainHex, 16) || 0;
    } catch (_e) {
      chainId = 0;
    }

    state.address = accounts[0];
    state.chainId = chainId;
    state.balance = null;
    state.signer = null;
    state.ethersProvider = null;

    const addrEl = $("wallet-address");
    if (addrEl) {
      addrEl.textContent = state.address;
      addrEl.className = "mono is-good";
      addrEl.setAttribute("title", state.address);
    }

    const netEl = $("wallet-network");
    const balEl = $("wallet-balance");
    const gw = $("gas-warning");

    if (!isSupportedChain(chainId)) {
      if (netEl) {
        netEl.textContent = "지원하지 않는 네트워크 (chainId " + (chainId || "?") + ") — 위 버튼으로 BSC 56 또는 테스트넷 97로 전환하세요";
        netEl.className = "is-warn";
      }
      if (balEl) {
        balEl.textContent = "—";
        balEl.className = "is-off";
      }
      if (gw) gw.hidden = true;
      setNetworkBadge(chainId);
      updateConnectButton();
      applyChainState();
      updatePoolNote();
      updateButtons();
      updateGasEstimates();
      return;
    }

    const chain = CHAINS[chainId];
    if (netEl) {
      netEl.textContent = chain.name + " (chainId " + chainId + ")";
      netEl.className = "is-good";
    }

    if (hasEthers()) {
      try {
        const ep = new window.ethers.BrowserProvider(injected, "any");
        const bal = await ep.getBalance(state.address);
        state.ethersProvider = ep;
        state.signer = await ep.getSigner();
        state.balance = bal;
      } catch (err) {
        state.balance = null;
        state.signer = null;
        state.ethersProvider = null;
        state.errors.push("balance: " + String((err && err.message) || err));
      }
    }

    if (balEl) {
      if (state.balance !== null) {
        balEl.textContent = formatAmount(state.balance, 18) + " " + chain.nativeSymbol;
        balEl.className = "is-good";
      } else {
        balEl.textContent = "조회 실패 — 지갑 연결을 다시 시도하세요";
        balEl.className = "is-warn";
      }
    }

    // 가스비 부족 경고 (0.005 BNB / tBNB 미만)
    if (gw) {
      if (state.balance !== null && hasEthers() && state.balance < window.ethers.parseEther(GAS_WARN_LOW)) {
        gw.hidden = false;
        gw.textContent =
          "⚠️ " +
          chain.nativeSymbol +
          " 잔액이 " +
          GAS_WARN_LOW +
          " " +
          chain.nativeSymbol +
          " 미만입니다 — 가스비가 부족할 수 있습니다. 컨트랙트 2개 배포에는 가스 설정에 따라 보통 0.003~0.02 " +
          chain.nativeSymbol +
          " 정도가 필요합니다. " +
          (chain.isTestnet
            ? "테스트넷 tBNB는 BNB Chain 공식 파우셋(faucet.bnbchain.org)에서 무료로 받을 수 있습니다."
            : "BNB를 충전하거나, 먼저 테스트넷(97)에서 시험해 보세요.");
      } else {
        gw.hidden = true;
      }
    }

    setNetworkBadge(chainId);
    updateConnectButton();
    applyChainState();
    updatePoolNote();
    updateButtons();
    updateGasEstimates();
  }

  async function onConnectClick() {
    if (!state.bundleLoaded) {
      toast("번들 로드 대기", "컨트랙트 번들을 불러온 뒤 다시 시도해 주세요.", "error");
      return;
    }
    const injected = getInjected();
    if (!injected) {
      renderWalletNote(true);
      toast("MetaMask 미감지", "MetaMask 앱의 내장 브라우저에서 열거나 확장을 설치하세요.", "error");
      return;
    }
    const btn = $("wallet-connect-btn");
    if (btn) btn.disabled = true;
    try {
      await injected.request({ method: "eth_requestAccounts" });
      toast("지갑 연결됨", "MetaMask 승인이 완료되었습니다.", "success");
    } catch (err) {
      handleActionError(err, "지갑 연결");
    } finally {
      if (btn) btn.disabled = false;
      await refreshWallet();
    }
  }

  async function onSwitchChain(target) {
    const chainId = Number(target);
    if (!CHAINS[chainId]) return;
    const injected = getInjected();
    if (!injected) {
      renderWalletNote(true);
      toast("MetaMask 미감지", "MetaMask에서 이 페이지를 먼저 열어 주세요.", "error");
      return;
    }
    try {
      await injected.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x" + chainId.toString(16) }] });
    } catch (err) {
      const code = err && (err.code !== undefined ? err.code : err && err.data && err.data.originalError && err.data.originalError.code);
      const msg = String((err && err.message) || "");
      if (code === 4902 || code === -32603 || /unrecognized|not added|add.*chain/i.test(msg)) {
        try {
          await injected.request({ method: "wallet_addEthereumChain", params: [CHAINS[chainId].addParams] });
        } catch (err2) {
          handleActionError(err2, "네트워크 추가");
          return;
        }
      } else {
        handleActionError(err, "네트워크 전환");
        return;
      }
    }
    await refreshWallet();
  }

  // ------------------------------------------------------------------
  // 에러 처리
  // ------------------------------------------------------------------
  function isUserRejection(err) {
    if (!err) return false;
    const code = err.code !== undefined ? err.code : err.info && err.info.error && err.info.error.code;
    const msg = String(err.shortMessage || err.message || "");
    return code === 4001 || code === "ACTION_REJECTED" || /user rejected|user denied|rejected the request/i.test(msg);
  }

  function isInsufficientFunds(err) {
    if (!err) return false;
    const code = err.code !== undefined ? err.code : err.info && err.info.error && err.info.error.code;
    const msg = String(err.shortMessage || err.message || "");
    return code === "INSUFFICIENT_FUNDS" || /insufficient funds/i.test(msg);
  }

  function describeError(err) {
    if (isUserRejection(err)) return "MetaMask에서 서명을 취소했습니다. 다시 시도하려면 버튼을 눌러 주세요.";
    if (isInsufficientFunds(err)) return "가스비(" + (CHAINS[state.chainId] ? CHAINS[state.chainId].nativeSymbol : "BNB") + ")가 부족합니다. 지갑에 충전한 뒤 다시 시도하세요.";
    if (!err) return "알 수 없는 오류가 발생했습니다.";
    const base = err.shortMessage || err.reason || err.message || String(err);
    const infoMsg = err.info && err.info.error && err.info.error.message ? " (" + err.info.error.message + ")" : "";
    return String(base) + infoMsg;
  }

  function handleActionError(err, label) {
    const msg = describeError(err);
    state.errors.push(label + ": " + String((err && err.message) || err));
    toast(label + " 실패", msg, "error");
    if (!isUserRejection(err)) showBanner(label + " 실패 — " + msg);
  }

  // ------------------------------------------------------------------
  // 1단계 / 2단계 UI 결과 표시
  // ------------------------------------------------------------------
  function setProgress(which, message, opts) {
    const box = $(which + "-progress");
    if (!box) return;
    opts = opts || {};
    box.hidden = false;
    box.className = "deploy-progress" + (opts.kind ? " is-" + opts.kind : "");
    box.textContent = "";
    const span = document.createElement("span");
    span.textContent = message;
    box.appendChild(span);
    if (opts.link) {
      box.appendChild(document.createTextNode(" "));
      const a = document.createElement("a");
      a.href = opts.link;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = opts.linkText || "BscScan에서 보기 ↗";
      box.appendChild(a);
    }
  }

  function hideProgress(which) {
    const box = $(which + "-progress");
    if (box) {
      box.hidden = true;
      box.textContent = "";
    }
  }

  function setStepBadge(which, text, cls) {
    const b = $(which + "-badge");
    if (!b) return;
    b.textContent = text;
    b.className = "badge " + cls;
  }

  function showTokenResult(addr, txHash) {
    state.tokenAddress = addr;
    state.tokenFailed = false;
    const out = $("token-address-out");
    if (out) out.textContent = addr;
    const link = $("token-explorer-link");
    if (link) link.href = explorerAddress(state.chainId, "token", addr);
    const res = $("token-result");
    if (res) res.hidden = false;
    setStepBadge("token", "배포 완료", "badge-green");
    if (txHash) {
      setProgress("token", "✅ BBDL 토큰 배포가 완료되었습니다.", { kind: "done", link: explorerTx(state.chainId, txHash), linkText: "배포 트랜잭션 보기 ↗" });
    }
  }

  function hideTokenResult(keepProgress) {
    state.tokenAddress = "";
    const res = $("token-result");
    if (res) res.hidden = true;
    if (!keepProgress) {
      setStepBadge("token", "대기", "badge-muted");
      hideProgress("token");
    }
  }

  function showPoolResult(addr, txHash) {
    state.poolAddress = addr;
    state.poolFailed = false;
    const out = $("pool-address-out");
    if (out) out.textContent = addr;
    const link = $("pool-explorer-link");
    if (link) link.href = explorerAddress(state.chainId, "pool", addr);
    const res = $("pool-result");
    if (res) res.hidden = false;
    setStepBadge("pool", "배포 완료", "badge-green");
    if (txHash) {
      setProgress("pool", "✅ 스테이킹 풀 배포가 완료되었습니다.", { kind: "done", link: explorerTx(state.chainId, txHash), linkText: "배포 트랜잭션 보기 ↗" });
    }
  }

  function hidePoolResult(keepProgress) {
    state.poolAddress = "";
    const res = $("pool-result");
    if (res) res.hidden = true;
    if (!keepProgress) {
      setStepBadge("pool", "대기", "badge-muted");
      hideProgress("pool");
    }
  }

  // 현재 체인의 저장 기록을 폼에 반영 (체인이 바뀌면 그 체인 기록으로 교체)
  function applyChainState() {
    const chainId = state.chainId;
    const supported = isSupportedChain(chainId);
    const all = readHistory();
    const entry = supported ? all[String(chainId)] || {} : {};
    const chainChanged = state.lastAppliedChain !== chainId;
    const input = $("pool-token-input");
    if (chainChanged) {
      state.tokenFailed = false;
      state.poolFailed = false;
    }

    if (supported && entry.token && isValidAddress(entry.token)) {
      showTokenResult(entry.token, entry.tokenTx || "");
      if (input && (chainChanged || !input.value.trim() || !input.dataset.touched)) {
        input.value = entry.token;
        delete input.dataset.touched;
      }
    } else {
      hideTokenResult(state.tokenFailed);
      if (input && chainChanged && !input.dataset.touched) input.value = "";
    }

    if (supported && entry.pool && isValidAddress(entry.pool)) {
      showPoolResult(entry.pool, entry.poolTx || "");
    } else {
      hidePoolResult(state.poolFailed);
    }

    state.lastAppliedChain = chainId;
  }

  // ------------------------------------------------------------------
  // 2단계 입력값
  // ------------------------------------------------------------------
  function getStakeSelection() {
    const sel = $("pool-stake-select");
    const val = sel ? sel.value : "";
    if (val === "custom") {
      const inp = $("pool-stake-custom-input");
      return inp ? inp.value.trim() : "";
    }
    return val;
  }

  function validatePoolInputs() {
    const tokenRaw = ($("pool-token-input") && $("pool-token-input").value.trim()) || "";
    const stakeRaw = getStakeSelection();
    if (!tokenRaw) return { ok: false, reason: "BBDL 토큰 주소를 입력하세요 (1단계 배포 후 자동 입력됩니다)." };
    if (!isValidAddress(tokenRaw) || isZeroAddress(tokenRaw)) {
      return { ok: false, reason: "BBDL 토큰 주소 형식이 올바르지 않습니다 (0x + 40자리 hex)." };
    }
    if (!stakeRaw) return { ok: false, reason: "예치 코인(stakingToken) 주소를 입력하세요." };
    if (!isValidAddress(stakeRaw) || isZeroAddress(stakeRaw)) {
      return { ok: false, reason: "예치 코인 주소 형식이 올바르지 않습니다 (0x + 40자리 hex)." };
    }
    if (tokenRaw.toLowerCase() === stakeRaw.toLowerCase()) {
      return { ok: false, reason: "예치 코인과 BBDL(보상 토큰)은 같은 주소일 수 없습니다." };
    }
    return { ok: true, token: toChecksum(tokenRaw), stake: toChecksum(stakeRaw) };
  }

  function updatePoolNote() {
    const note = $("pool-stake-note");
    if (!note) return;
    const sel = $("pool-stake-select");
    const customBlock = $("pool-stake-custom-block");
    if (customBlock && sel) customBlock.hidden = sel.value !== "custom";
    if (state.chainId === 97) {
      note.textContent =
        "⚠️ 테스트넷(97)에서는 BSC-USD/USDT·WBNB 목록이 메인넷 주소라 컨트랙트가 없습니다. '직접 입력'을 골라 테스트넷 WBNB (" +
        TESTNET_WBNB +
        ") 또는 테스트용 BEP-20 토큰 주소를 입력하세요.";
      note.className = "hint is-warn-text";
    } else if (state.chainId === 56) {
      note.textContent = "기본값은 BSC-USD/USDT이며, WBNB 또는 '직접 입력'으로 다른 BEP-20 토큰을 예치 코인으로 지정할 수 있습니다. 예치 코인은 배포 시 고정됩니다.";
      note.className = "hint";
    } else {
      note.textContent = "지갑을 BSC 메인넷(56) 또는 테스트넷(97)에 연결하면 네트워크에 맞는 안내가 표시됩니다.";
      note.className = "hint";
    }
  }

  function updatePoolValidationHint() {
    const hint = $("pool-input-hint");
    if (!hint) return;
    const v = validatePoolInputs();
    const show = state.address && isSupportedChain(state.chainId) && !v.ok;
    if (show) {
      hint.hidden = false;
      hint.textContent = v.reason;
    } else {
      hint.hidden = true;
      hint.textContent = "";
    }
  }

  function updateButtons() {
    const baseReady = !!(state.ready && state.bundleLoaded && hasEthers() && state.address && isSupportedChain(state.chainId) && state.signer);
    const busy = !!state.busy;

    const tokenBtn = $("deploy-token-btn");
    if (tokenBtn) {
      tokenBtn.disabled = !baseReady || busy;
      if (!busy) tokenBtn.textContent = "🪙 BBDL 코인 (1,000억 개) 배포하기";
    }

    const poolBtn = $("deploy-pool-btn");
    if (poolBtn) {
      const v = validatePoolInputs();
      poolBtn.disabled = !baseReady || busy || !v.ok;
      if (!busy) poolBtn.textContent = "🏦 스테이킹 풀 배포하기";
    }

    updatePoolValidationHint();
  }

  // ------------------------------------------------------------------
  // 가스비 추정
  // ------------------------------------------------------------------
  async function estimateDeployCost(art, args) {
    if (!state.ethersProvider || !state.address || !hasEthers()) return null;
    try {
      const factory = new window.ethers.ContractFactory(art.abi, art.bytecode, state.signer);
      const txReq = await factory.getDeployTransaction.apply(factory, args);
      const gas = await state.ethersProvider.estimateGas({ from: state.address, data: txReq.data });
      const fee = await state.ethersProvider.getFeeData();
      const perGas = fee.maxFeePerGas !== null && fee.maxFeePerGas !== undefined ? fee.maxFeePerGas : fee.gasPrice;
      if (perGas === null || perGas === undefined) return null;
      return gas * perGas;
    } catch (_e) {
      return null;
    }
  }

  async function updateGasEstimates() {
    const seq = ++estimateSeq;
    const th = $("token-gas-hint");
    const ph = $("pool-gas-hint");
    if (th) th.hidden = true;
    if (ph) ph.hidden = true;
    if (!state.ready || !bundle || !state.ethersProvider || !state.address || !isSupportedChain(state.chainId)) return;
    const meta = CHAINS[state.chainId];

    try {
      const cost = await estimateDeployCost(bundle.contracts.ByeolbyeolDeliveryToken, []);
      if (seq !== estimateSeq) return;
      if (cost !== null && th) {
        th.hidden = false;
        th.textContent = "예상 가스비(추정) ≈ " + formatAmount(cost, 18) + " " + meta.nativeSymbol + " — 실제 금액은 MetaMask 승인 화면에서 확인하세요.";
      }
    } catch (_e) {
      /* 추정 실패는 무시 (배포 가능) */
    }

    const v = validatePoolInputs();
    if (v.ok) {
      try {
        const cost2 = await estimateDeployCost(bundle.contracts.BBDLStakingPool, [v.stake, v.token]);
        if (seq !== estimateSeq) return;
        if (cost2 !== null && ph) {
          ph.hidden = false;
          ph.textContent = "예상 가스비(추정) ≈ " + formatAmount(cost2, 18) + " " + meta.nativeSymbol + " — 실제 금액은 MetaMask 승인 화면에서 확인하세요.";
        }
      } catch (_e) {
        /* 무시 */
      }
    }
  }

  // ------------------------------------------------------------------
  // 1단계: BBDL 코인 배포
  // ------------------------------------------------------------------
  async function deployToken() {
    if (state.busy) return;
    if (!state.ready || !state.bundleLoaded || !bundle) {
      toast("준비 안 됨", "컨트랙트 번들을 불러오지 못했습니다. 새로고침해 주세요.", "error");
      return;
    }
    if (!state.signer || !isSupportedChain(state.chainId)) {
      toast("지갑을 먼저 연결하세요", "MetaMask 지갑 연결 후 BSC 메인넷(56) 또는 테스트넷(97)으로 전환하세요.", "error");
      return;
    }

    const art = bundle.contracts.ByeolbyeolDeliveryToken;
    const chainId = state.chainId;
    state.busy = "token";
    state.tokenFailed = false;
    hideBanner();
    updateButtons();
    const btn = $("deploy-token-btn");
    if (btn) btn.textContent = "⏳ MetaMask 승인 대기 중…";

    try {
      setProgress("token", "🦊 MetaMask에서 BBDL 코인 배포 트랜잭션을 확인·승인해 주세요…");
      const factory = new window.ethers.ContractFactory(art.abi, art.bytecode, state.signer);
      const contract = await factory.deploy();
      const tx = contract.deploymentTransaction ? contract.deploymentTransaction() : null;
      const txHash = tx ? tx.hash : "";
      setProgress("token", "⏳ 트랜잭션 전송 완료 (" + shortHash(txHash) + ") — 블록 확정 대기 중…", {
        link: explorerTx(chainId, txHash),
        linkText: "트랜잭션 보기 ↗",
      });

      const receipt = await contract.waitForDeployment();
      if (receipt && typeof receipt.status === "number" && receipt.status === 0) {
        throw new Error("배포 트랜잭션이 실패했습니다 (reverted).");
      }
      const tokenAddress = await contract.getAddress();
      if (!isValidAddress(tokenAddress)) throw new Error("배포된 컨트랙트 주소를 읽지 못했습니다.");

      saveTokenDeploy(chainId, tokenAddress, txHash);
      showTokenResult(tokenAddress, txHash);
      const input = $("pool-token-input");
      if (input) {
        input.value = tokenAddress;
        delete input.dataset.touched;
      }
      toast("BBDL 코인 배포 완료", shortAddr(tokenAddress), "success", { href: explorerAddress(chainId, "token", tokenAddress), text: "BscScan에서 보기 ↗" });
    } catch (err) {
      showTokenFailure(err);
    } finally {
      state.busy = null;
      updateButtons();
      renderHistory();
      try {
        await refreshWallet();
      } catch (_e) {
        /* 무시 */
      }
    }
  }

  function showTokenFailure(err) {
    const msg = describeError(err);
    state.tokenFailed = true;
    state.errors.push("deployToken: " + String((err && err.message) || err));
    setProgress("token", "❌ " + msg, { kind: "error" });
    setStepBadge("token", "실패", "badge-red");
    if (!isUserRejection(err)) showBanner("BBDL 코인 배포 실패 — " + msg);
    toast("배포 실패", msg, "error");
  }

  // ------------------------------------------------------------------
  // 2단계: 스테이킹 풀 배포
  // ------------------------------------------------------------------
  async function deployPool() {
    if (state.busy) return;
    if (!state.ready || !state.bundleLoaded || !bundle) {
      toast("준비 안 됨", "컨트랙트 번들을 불러오지 못했습니다. 새로고침해 주세요.", "error");
      return;
    }
    if (!state.signer || !isSupportedChain(state.chainId)) {
      toast("지갑을 먼저 연결하세요", "MetaMask 지갑 연결 후 BSC 메인넷(56) 또는 테스트넷(97)으로 전환하세요.", "error");
      return;
    }
    const v = validatePoolInputs();
    if (!v.ok) {
      toast("입력값 확인", v.reason, "error");
      return;
    }

    const art = bundle.contracts.BBDLStakingPool;
    const chainId = state.chainId;
    state.busy = "pool";
    state.poolFailed = false;
    hideBanner();
    updateButtons();
    const btn = $("deploy-pool-btn");
    if (btn) btn.textContent = "⏳ MetaMask 승인 대기 중…";

    try {
      setProgress("pool", "🦊 MetaMask에서 스테이킹 풀 배포 트랜잭션을 확인·승인해 주세요…");
      const factory = new window.ethers.ContractFactory(art.abi, art.bytecode, state.signer);
      const contract = await factory.deploy(v.stake, v.token);
      const tx = contract.deploymentTransaction ? contract.deploymentTransaction() : null;
      const txHash = tx ? tx.hash : "";
      setProgress("pool", "⏳ 트랜잭션 전송 완료 (" + shortHash(txHash) + ") — 블록 확정 대기 중…", {
        link: explorerTx(chainId, txHash),
        linkText: "트랜잭션 보기 ↗",
      });

      const receipt = await contract.waitForDeployment();
      if (receipt && typeof receipt.status === "number" && receipt.status === 0) {
        throw new Error("배포 트랜잭션이 실패했습니다 (reverted).");
      }
      const poolAddress = await contract.getAddress();
      if (!isValidAddress(poolAddress)) throw new Error("배포된 컨트랙트 주소를 읽지 못했습니다.");

      savePoolDeploy(chainId, poolAddress, txHash, v.stake);
      showPoolResult(poolAddress, txHash);
      toast("스테이킹 풀 배포 완료", shortAddr(poolAddress), "success", { href: explorerAddress(chainId, "pool", poolAddress), text: "BscScan에서 보기 ↗" });
    } catch (err) {
      showPoolFailure(err);
    } finally {
      state.busy = null;
      updateButtons();
      renderHistory();
      try {
        await refreshWallet();
      } catch (_e) {
        /* 무시 */
      }
    }
  }

  function showPoolFailure(err) {
    const msg = describeError(err);
    state.poolFailed = true;
    state.errors.push("deployPool: " + String((err && err.message) || err));
    setProgress("pool", "❌ " + msg, { kind: "error" });
    setStepBadge("pool", "실패", "badge-red");
    if (!isUserRejection(err)) showBanner("스테이킹 풀 배포 실패 — " + msg);
    toast("배포 실패", msg, "error");
  }

  // ------------------------------------------------------------------
  // 복사
  // ------------------------------------------------------------------
  async function copyText(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_e) {
      /* 폴백 시도 */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.className = "clip-helper";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (_e) {
      return false;
    }
  }

  function selectNode(node) {
    try {
      const range = document.createRange();
      range.selectNodeContents(node);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (_e) {
      /* 무시 */
    }
  }

  function flashButton(btn, ok) {
    if (!btn) return;
    const original = btn.dataset.label || btn.textContent;
    btn.dataset.label = original;
    btn.textContent = ok ? "✅ 복사됨" : "복사 실패 — 길게 눌러 복사";
    setTimeout(function () {
      btn.textContent = original;
    }, 1800);
  }

  async function onCopy(btn, text, sourceNode, label) {
    if (!text) {
      toast("복사할 내용 없음", "아직 배포된 주소가 없습니다.", "error");
      return;
    }
    const ok = await copyText(text);
    flashButton(btn, ok);
    if (ok) {
      toast("복사 완료", label + "이(가) 클립보드에 복사되었습니다.", "success");
    } else {
      if (sourceNode) selectNode(sourceNode);
      toast("클립보드 복사 불가", "표시된 주소를 길게 눌러 직접 복사해 주세요.", "error");
    }
  }

  function buildShareText() {
    const tokenAddr = state.tokenAddress;
    const poolAddr = state.poolAddress;
    if (!tokenAddr || !poolAddr) return "";
    return "BBDL 토큰: " + tokenAddr + "\n스테이킹 풀: " + poolAddr;
  }

  // ------------------------------------------------------------------
  // 배포 기록 목록
  // ------------------------------------------------------------------
  function renderHistory() {
    const list = $("history-list");
    const empty = $("history-empty");
    if (!list) return;
    const all = readHistory();
    const entries = Object.keys(all)
      .map(function (k) {
        return all[k];
      })
      .filter(function (e) {
        return e && (e.token || e.pool);
      })
      .sort(function (a, b) {
        return (b.poolAt || b.tokenAt || 0) - (a.poolAt || a.tokenAt || 0);
      });

    list.textContent = "";
    if (empty) empty.hidden = entries.length > 0;
    list.hidden = entries.length === 0;
    const clearBtn = $("history-clear-btn");
    if (clearBtn) clearBtn.hidden = entries.length === 0;

    entries.forEach(function (e) {
      const chain = CHAINS[e.chainId] || null;
      const chainName = chain ? chain.name : "chainId " + e.chainId;
      const explorer = chain ? chain.explorer : "";

      const item = document.createElement("li");
      item.className = "history-entry";

      const head = document.createElement("div");
      head.className = "he-head";
      const title = document.createElement("strong");
      title.textContent = chainName + " · " + e.chainId;
      const when = document.createElement("span");
      when.textContent = formatTime(e.poolAt || e.tokenAt);
      head.appendChild(title);
      head.appendChild(when);
      item.appendChild(head);

      if (e.token) {
        const line = document.createElement("div");
        line.className = "he-line";
        const b = document.createElement("b");
        b.textContent = "BBDL 토큰";
        line.appendChild(b);
        const code = document.createElement("span");
        code.className = "mono";
        code.textContent = e.token;
        line.appendChild(code);
        if (explorer) {
          line.appendChild(document.createTextNode(" "));
          const a = document.createElement("a");
          a.href = explorer + "/token/" + e.token;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = "BscScan ↗";
          line.appendChild(a);
        }
        item.appendChild(line);
      }
      if (e.pool) {
        const line = document.createElement("div");
        line.className = "he-line";
        const b = document.createElement("b");
        b.textContent = "스테이킹 풀";
        line.appendChild(b);
        const code = document.createElement("span");
        code.className = "mono";
        code.textContent = e.pool;
        line.appendChild(code);
        if (explorer) {
          line.appendChild(document.createTextNode(" "));
          const a = document.createElement("a");
          a.href = explorer + "/address/" + e.pool;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = "BscScan ↗";
          line.appendChild(a);
        }
        item.appendChild(line);
      }
      list.appendChild(item);
    });
  }

  function clearHistory() {
    try {
      localStorage.removeItem(HISTORY_KEY);
    } catch (_e) {
      /* 무시 */
    }
    const input = $("pool-token-input");
    if (input) {
      input.value = "";
      delete input.dataset.touched;
    }
    applyChainState();
    renderHistory();
    updateButtons();
    toast("기록 삭제됨", "이 브라우저에 저장된 배포 기록을 지웠습니다. 이미 배포된 컨트랙트는 그대로 유지됩니다.", "success");
  }

  // ------------------------------------------------------------------
  // 번들 정합성 검증 (라이브 점검 · 디버그용)
  // ------------------------------------------------------------------
  function verifyBundle() {
    if (!bundle) return { ok: false, reason: "bundle not loaded" };
    if (!hasEthers()) return { ok: false, reason: "ethers not loaded", bundleLoaded: true };
    const E = window.ethers;
    const out = { ok: true, ethersVersion: E.version, contracts: {} };
    const selectorExpect = {
      ByeolbyeolDeliveryToken: { symbol: "0x95d89b41", name: "0x06fdde03", decimals: "0x313ce567", totalSupply: "0x18160ddd", MAX_SUPPLY: "0x32cb6b0c", balanceOf: "0x70a08231" },
      BBDLStakingPool: { stakingToken: "0x72f702f3", rewardToken: "0xf7c618c1", stake: null, withdraw: null, claimReward: null, exit: null },
    };
    ["ByeolbyeolDeliveryToken", "BBDLStakingPool"].forEach(function (name) {
      const art = bundle.contracts[name];
      const f = new E.ContractFactory(art.abi, art.bytecode);
      const iface = new E.Interface(art.abi);
      const checks = {
        bytecodeMatch: f.bytecode === art.bytecode,
        bytecodeBytes: E.getBytes(art.bytecode).length,
        abiEntries: art.abi.length,
        functionCount: iface.fragments.filter(function (fr) {
          return fr.type === "function";
        }).length,
        selectors: {},
      };
      const expect = selectorExpect[name] || {};
      Object.keys(expect).forEach(function (fn) {
        let got = null;
        try {
          got = iface.getFunction(fn).selector;
        } catch (_e) {
          got = null;
        }
        checks.selectors[fn] = got;
        if (expect[fn] && got !== expect[fn]) out.ok = false;
        if (got === null) out.ok = false;
      });
      if (!checks.bytecodeMatch) out.ok = false;
      out.contracts[name] = checks;
    });
    return out;
  }

  // ------------------------------------------------------------------
  // 초기화 / 이벤트
  // ------------------------------------------------------------------
  function wireEvents() {
    const connectBtn = $("wallet-connect-btn");
    if (connectBtn) connectBtn.addEventListener("click", onConnectClick);

    ["network-switch-56", "network-switch-97"].forEach(function (id) {
      const b = $(id);
      if (b) {
        b.addEventListener("click", function () {
          onSwitchChain(b.dataset.chain);
        });
      }
    });

    const tokenBtn = $("deploy-token-btn");
    if (tokenBtn) tokenBtn.addEventListener("click", deployToken);

    const poolBtn = $("deploy-pool-btn");
    if (poolBtn) poolBtn.addEventListener("click", deployPool);

    const tokenCopy = $("token-copy-btn");
    if (tokenCopy) {
      tokenCopy.addEventListener("click", function () {
        onCopy(tokenCopy, state.tokenAddress, $("token-address-out"), "BBDL 토큰 주소");
      });
    }
    const poolCopy = $("pool-copy-btn");
    if (poolCopy) {
      poolCopy.addEventListener("click", function () {
        onCopy(poolCopy, state.poolAddress, $("pool-address-out"), "스테이킹 풀 주소");
      });
    }
    const copyBoth = $("copy-both-btn");
    if (copyBoth) {
      copyBoth.addEventListener("click", function () {
        onCopy(copyBoth, buildShareText(), null, "토큰+풀 주소");
      });
    }

    const tokenInput = $("pool-token-input");
    if (tokenInput) {
      tokenInput.addEventListener("input", function () {
        tokenInput.dataset.touched = "1";
        updateButtons();
        updateGasEstimates();
      });
    }
    const stakeSelect = $("pool-stake-select");
    if (stakeSelect) {
      stakeSelect.addEventListener("change", function () {
        updatePoolNote();
        updateButtons();
        updateGasEstimates();
      });
    }
    const historyClear = $("history-clear-btn");
    if (historyClear) {
      historyClear.addEventListener("click", function () {
        if (!window.confirm("이 브라우저에 저장된 배포 기록을 지울까요? (이미 배포된 컨트랙트는 그대로 유지됩니다)")) return;
        clearHistory();
      });
    }

    const stakeCustom = $("pool-stake-custom-input");
    if (stakeCustom) {
      stakeCustom.addEventListener("input", function () {
        updateButtons();
        updateGasEstimates();
      });
    }
  }

  function detectProvider() {
    if (getInjected()) {
      attachProvider(getInjected());
      renderWalletNote(false);
      return;
    }
    renderWalletNote(true);
    // MetaMask 모바일 등은 페이지 로드 후에 provider를 주입할 수 있음
    window.addEventListener(
      "ethereum#initialized",
      function () {
        refreshWallet();
      },
      { once: true }
    );
    let tries = 0;
    const timer = setInterval(function () {
      tries += 1;
      if (getInjected() || tries >= 10) {
        clearInterval(timer);
        if (getInjected()) refreshWallet();
      }
    }, 300);
  }

  function markReady() {
    const okEthers = hasEthers();
    const okBundle = state.bundleLoaded;
    state.ready = !!(okEthers && okBundle);
    if (state.ready) {
      document.documentElement.dataset.deployReady = "1";
    }
    if (!okEthers) {
      const b = $("error-banner");
      if (b) {
        b.hidden = false;
        b.textContent = "ethers.js 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 페이지를 새로고침해 주세요.";
      }
    }
    updateButtons();
  }

  async function init() {
    wireEvents();
    renderHistory();
    updatePoolNote();

    if (!hasEthers()) {
      await new Promise(function (resolve) {
        setTimeout(resolve, 2500);
      });
    }
    await loadBundle();
    markReady();
    detectProvider();
    await refreshWallet();
    updatePoolNote();
    updateButtons();
    updateGasEstimates();
  }

  // ------------------------------------------------------------------
  // 전역 디버그/검증 핸들 (라이브 점검용)
  // ------------------------------------------------------------------
  window.addEventListener("error", function (ev) {
    state.errors.push(String((ev && ev.message) || "error"));
  });
  window.addEventListener("unhandledrejection", function (ev) {
    const r = ev && ev.reason;
    state.errors.push(String((r && (r.shortMessage || r.message)) || r || "unhandledrejection"));
  });

  window.BBDLDeploy = {
    version: VERSION,
    getState: function () {
      return {
        ready: state.ready,
        bundleLoaded: state.bundleLoaded,
        bundleError: state.bundleError,
        ethersLoaded: hasEthers(),
        ethersVersion: hasEthers() ? window.ethers.version : null,
        hasProvider: !!getInjected(),
        address: state.address,
        chainId: state.chainId,
        balance: state.balance !== null ? state.balance.toString() : null,
        busy: state.busy,
        tokenFailed: state.tokenFailed,
        poolFailed: state.poolFailed,
        tokenAddress: state.tokenAddress,
        poolAddress: state.poolAddress,
        errors: state.errors.slice(),
        shareText: buildShareText(),
        history: readHistory(),
      };
    },
    getBundle: function () {
      return bundle;
    },
    verifyBundle: verifyBundle,
    validatePoolInputs: validatePoolInputs,
    buildShareText: buildShareText,
    refresh: refreshWallet,
    _state: state,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
