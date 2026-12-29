/* ============================================================
   별별딜리버리 DEX — frontend logic (ethers.js v6)
   - MetaMask / EIP-1193 / EIP-6963 wallet connect
   - BSC mainnet (56) / testnet (97) network switch & balances
   - Swap / Liquidity (Uniswap V2 / PancakeSwap V2 Router ABI)
   - Staking (BBDLStakingPool ABI)
   - Burn (ByeolbyeolDeliveryToken.burn)
   - Transaction confirmation modal with slippage/min-received/address checks
   - Honest simulation preview when contracts are not configured
   ============================================================ */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var OFFICIAL_HOST = 'byulbyul-dex.onrender.com';
  var DEADLINE_SECONDS = 20 * 60; // 20분 고정
  var BURN_HISTORY_KEY = 'bbdl_burn_history_v1';
  var DISCONNECT_KEY = 'bbdl_dex_disconnected';
  var CUSTOM_TOKENS_KEY = 'bbdl_custom_tokens_v1';
  var PI_TOKENS_KEY = 'bbdl_pi_tokens_v1';

  var ERC20_ABI = [
    'function name() view returns (string)',
    'function symbol() view returns (string)',
    'function decimals() view returns (uint8)',
    'function totalSupply() view returns (uint256)',
    'function MAX_SUPPLY() view returns (uint256)',
    'function balanceOf(address) view returns (uint256)',
    'function allowance(address owner, address spender) view returns (uint256)',
    'function approve(address spender, uint256 amount) returns (bool)',
    'function burn(uint256 amount)',
    'function burnFrom(address account, uint256 amount)'
  ];

  var ROUTER_ABI = [
    'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)',
    'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
    'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
    'function addLiquidity(address tokenA, address tokenB, uint256 amountADesired, uint256 amountBDesired, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline) returns (uint256 amountA, uint256 amountB, uint256 liquidity)',
    'function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) payable returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)'
  ];

  var POOL_ABI = [
    'function stakingToken() view returns (address)',
    'function rewardToken() view returns (address)',
    'function rewardRate() view returns (uint256)',
    'function rewardsDuration() view returns (uint256)',
    'function periodFinish() view returns (uint256)',
    'function totalSupply() view returns (uint256)',
    'function balanceOf(address) view returns (uint256)',
    'function earned(address) view returns (uint256)',
    'function rewards(address) view returns (uint256)',
    'function paused() view returns (bool)',
    'function stake(uint256 amount)',
    'function withdraw(uint256 amount)',
    'function claimReward()',
    'function exit()',
    'function emergencyWithdraw()'
  ];

  var state = {
    config: null,
    chainKey: '56',
    stats: null,
    statsChainKey: null,
    providers: [],
    rawProvider: null,
    provider: null,
    signer: null,
    account: null,
    chainId: null,
    connected: false,
    walletName: '',
    balances: { native: null, bbdl: null, erc20: {} },
    staking: null,
    burn: { totalSupply: null, maxSupply: null, error: null },
    slippagePct: 0.5,
    swapQuote: null,
    swapQuoteSeq: 0,
    swapQuoteTimer: null,
    liqQuoteId: '',
    txReview: null,
    busy: false,
    activeTab: 'swap',
    tokenModalPreview: null,
    piPending: { 'pi-swap': null, 'pi-liq': null }
  };

  // ---------------------------------------------------------------------------
  // Small utilities
  // ---------------------------------------------------------------------------
  function showError(msg) {
    var el = $('error-banner');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    document.documentElement.dataset.lastError = msg;
  }

  window.addEventListener('error', function (ev) {
    if (ev && ev.message) showError('스크립트 오류: ' + ev.message);
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev && ev.reason;
    var msg = reason && (reason.shortMessage || reason.message || String(reason));
    if (msg) document.documentElement.dataset.lastError = String(msg);
  });

  function clearError() {
    var el = $('error-banner');
    if (el) { el.hidden = true; el.textContent = ''; }
  }

  function showGlobalAlert(msg) {
    var el = $('global-alert');
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ''; return; }
    el.textContent = msg;
    el.hidden = false;
  }

  function toast(type, title, message, link) {
    var container = $('toast-container');
    if (!container) return;
    var el = document.createElement('div');
    el.className = 'toast is-' + type;
    var strong = document.createElement('strong');
    strong.textContent = title;
    el.appendChild(strong);
    if (message) {
      var span = document.createElement('span');
      span.textContent = message;
      el.appendChild(span);
    }
    if (link && link.url) {
      var br = document.createElement('br');
      el.appendChild(br);
      var a = document.createElement('a');
      a.href = link.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = link.text || '트랜잭션 보기 ↗';
      el.appendChild(a);
    }
    container.appendChild(el);
    setTimeout(function () { el.remove(); }, type === 'error' ? 10000 : 7000);
  }

  function shortAddr(addr) {
    if (!addr) return '';
    return addr.slice(0, 6) + '…' + addr.slice(-4);
  }

  function shortHash(hash) {
    if (!hash) return '';
    return hash.slice(0, 10) + '…' + hash.slice(-6);
  }

  function getChain(chainKey) {
    if (!state.config) return null;
    return state.config.chains[String(chainKey || state.chainKey)] || null;
  }

  function isSupportedChain(chainId) {
    var id = chainId === undefined ? state.chainId : chainId;
    return id === 56 || id === 97;
  }

  function explorerBase(chainId) {
    if (!state.config) return '';
    var c = state.config.chains[String(chainId || state.chainKey)];
    return c ? c.explorer : '';
  }

  function formatTokenAmount(value, decimals, maxFrac) {
    if (value === null || value === undefined) return '—';
    var mf = maxFrac === undefined ? 6 : maxFrac;
    var s;
    try { s = ethers.formatUnits(value, decimals); } catch (e) { return '—'; }
    var neg = s.indexOf('-') === 0;
    if (neg) s = s.slice(1);
    var parts = s.split('.');
    var intPart = parts[0] || '0';
    var frac = (parts[1] || '').slice(0, mf).replace(/0+$/, '');
    var intFmt;
    try { intFmt = BigInt(intPart).toLocaleString('en-US'); } catch (e) { intFmt = intPart; }
    return (neg ? '-' : '') + (frac ? intFmt + '.' + frac : intFmt);
  }

  function formatDecimalString(str, maxFrac) {
    if (str === null || str === undefined) return '—';
    var mf = maxFrac === undefined ? 6 : maxFrac;
    var s = String(str);
    if (s.indexOf('e') >= 0 || s.indexOf('E') >= 0 || s === 'NaN' || s === 'Infinity') {
      var n = Number(s);
      return isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: mf }) : '—';
    }
    var neg = s.indexOf('-') === 0;
    if (neg) s = s.slice(1);
    var parts = s.split('.');
    var intPart = parts[0] || '0';
    var frac = (parts[1] || '').slice(0, mf).replace(/0+$/, '');
    var intFmt;
    try { intFmt = BigInt(intPart).toLocaleString('en-US'); } catch (e) { intFmt = intPart; }
    return (neg ? '-' : '') + (frac ? intFmt + '.' + frac : intFmt);
  }

  function formatSmallNumber(n) {
    if (!isFinite(n)) return '—';
    if (n === 0) return '0';
    var abs = Math.abs(n);
    if (abs >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
    if (abs >= 0.0001) return n.toLocaleString('en-US', { maximumSignificantDigits: 6 });
    return n.toFixed(Math.min(18, Math.ceil(-Math.log10(abs)) + 2)).replace(/0+$/, '');
  }

  function formatRate(n) {
    if (!isFinite(n) || n <= 0) return '—';
    if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 6 });
    if (n >= 0.000001) return n.toLocaleString('en-US', { maximumSignificantDigits: 6 });
    var digits = Math.min(18, Math.ceil(-Math.log10(n)) + 2);
    return n.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
  }

  function formatEpoch(ts) {
    if (!ts) return '미설정';
    var d = new Date(Number(ts) * 1000);
    if (isNaN(d.getTime()) || Number(ts) < 1000000) return '미설정';
    return d.toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function formatLocalTime(ms) {
    return new Date(ms).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function bigintToInput(value, decimals) {
    var s = ethers.formatUnits(value, decimals === undefined ? 18 : decimals);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s || '0';
  }

  function parseAmount(input, decimals) {
    var s = String(input || '').trim().replace(/,/g, '');
    if (!s || s === '.' || !/^\d*\.?\d*$/.test(s)) return null;
    try {
      var v = ethers.parseUnits(s, decimals === undefined ? 18 : decimals);
      return v > 0n ? v : null;
    } catch (e) { return null; }
  }

  function applySlippage(amount, pct) {
    var bps = BigInt(Math.round(pct * 100)); // 0.5% → 50bp
    var factor = 10000n - bps;
    if (factor < 0n) return 0n;
    return (amount * factor) / 10000n;
  }

  function errText(err) {
    if (!err) return '알 수 없는 오류';
    return err.shortMessage || err.reason || err.message || String(err);
  }

  function isUserRejection(err) {
    if (!err) return false;
    var code = err.code;
    if (code === 4001 || code === 'ACTION_REJECTED') return true;
    if (err.info && err.info.error && err.info.error.code === 4001) return true;
    if (err.error && err.error.code === 4001) return true;
    var msg = errText(err).toLowerCase();
    return msg.indexOf('user rejected') >= 0 || msg.indexOf('user denied') >= 0;
  }

  function handleError(err, context) {
    if (isUserRejection(err)) {
      toast('info', '취소됨', (context || '요청') + '을(를) 사용자가 취소했습니다.');
      return;
    }
    var msg = errText(err);
    toast('error', (context || '오류') + ' 실패', msg);
  }

  function fetchJson(url) {
    return fetch(url, { headers: { Accept: 'application/json' } }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          var err = new Error((data && (data.notice || data.error)) || ('HTTP ' + res.status));
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  function isWrongNetwork() {
    return state.connected && !isSupportedChain();
  }

  function isOnchainConnected() {
    return state.connected && isSupportedChain() && !!state.provider;
  }

  // ---------------------------------------------------------------------------
  // Tabs / slippage
  // ---------------------------------------------------------------------------
  function activateTab(tab) {
    state.activeTab = tab;
    var tabs = document.querySelectorAll('.tab');
    tabs.forEach(function (btn) {
      var active = btn.dataset.tab === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    ['swap', 'liquidity', 'staking', 'burn'].forEach(function (t) {
      var p = $('panel-' + t);
      if (p) p.hidden = t !== tab;
    });
    if (tab === 'swap') updateSwapQuote();
  }

  function setupTabs() {
    document.querySelectorAll('.tab').forEach(function (btn) {
      btn.addEventListener('click', function () { activateTab(btn.dataset.tab); });
    });
  }

  function renderSlippageButtons() {
    var host = $('slippage-presets');
    host.textContent = '';
    state.config.slippage.presets.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'slippage-btn' + (Math.abs(p - state.slippagePct) < 0.0001 ? ' is-active' : '');
      b.textContent = p + '%';
      b.dataset.pct = String(p);
      b.addEventListener('click', function () { setSlippage(p, true); });
      host.appendChild(b);
    });
  }

  function setSlippage(pct, updateInput) {
    var min = state.config.slippage.min;
    var max = state.config.slippage.max;
    if (!isFinite(pct) || pct < min || pct > max) {
      toast('error', '슬리피지 한도 오류', '슬리피지는 ' + min + '% ~ ' + max + '% 사이여야 합니다.');
      return false;
    }
    state.slippagePct = Math.round(pct * 100) / 100;
    if (updateInput) $('slippage-custom').value = String(state.slippagePct);
    renderSlippageButtons();
    updateSwapQuote();
    renderLiquidityUI();
    return true;
  }

  function setupSlippage() {
    state.slippagePct = state.config.slippage.default;
    $('slippage-custom').value = String(state.slippagePct);
    renderSlippageButtons();
    $('slippage-custom').addEventListener('change', function () {
      var v = parseFloat($('slippage-custom').value);
      if (!setSlippage(v, false)) $('slippage-custom').value = String(state.slippagePct);
    });
  }

  // ---------------------------------------------------------------------------
  // Wallet (EIP-6963 / EIP-1193)
  // ---------------------------------------------------------------------------
  function discoverWallets() {
    window.addEventListener('eip6963:announceProvider', function (event) {
      var detail = event.detail;
      if (!detail || !detail.info || !detail.provider) return;
      if (state.providers.some(function (p) { return p.info.uuid === detail.info.uuid; })) return;
      state.providers.push(detail);
      renderWalletProviderList();
    });
    try { window.dispatchEvent(new Event('eip6963:requestProvider')); } catch (e) { /* ignore */ }
  }

  function renderWalletProviderList() {
    var list = $('wallet-provider-list');
    if (!list) return;
    list.textContent = '';
    var lead = $('wallet-modal-lead');
    if (state.providers.length === 0) {
      lead.textContent = '감지된 전자지갑이 없습니다. MetaMask 등 브라우저 지갑 확장 프로그램을 설치한 뒤 새로고침하세요.';
      var a = document.createElement('a');
      a.href = 'https://metamask.io/download/';
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'provider-btn';
      a.textContent = 'MetaMask 설치 페이지 열기 ↗';
      list.appendChild(a);
      return;
    }
    lead.textContent = '사용할 지갑을 선택하세요. 연결하면 주소와 네트워크만 표시됩니다.';
    state.providers.forEach(function (entry) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'provider-btn';
      var left = document.createElement('span');
      var img = document.createElement('img');
      if (entry.info.icon) {
        img.src = entry.info.icon;
        img.alt = '';
        img.width = 22;
        img.height = 22;
        img.className = 'provider-icon';
        left.appendChild(img);
      }
      var nameSpan = document.createElement('span');
      nameSpan.textContent = ' ' + (entry.info.name || 'Injected Wallet');
      left.appendChild(nameSpan);
      b.appendChild(left);
      var rdns = document.createElement('small');
      rdns.textContent = entry.info.rdns || '';
      b.appendChild(rdns);
      b.addEventListener('click', function () {
        connectWithProvider(entry.provider, entry.info);
      });
      list.appendChild(b);
    });
  }

  function openWalletModal() {
    renderWalletProviderList();
    $('wallet-modal').hidden = false;
  }

  function closeWalletModal() {
    $('wallet-modal').hidden = true;
  }

  function connectWallet() {
    if (state.connected) {
      toast('info', '이미 연결됨', '지갑 ' + shortAddr(state.account) + ' 이(가) 연결되어 있습니다.');
      return;
    }
    if (state.providers.length === 1) {
      return connectWithProvider(state.providers[0].provider, state.providers[0].info);
    }
    if (state.providers.length > 1) {
      openWalletModal();
      return;
    }
    if (window.ethereum) {
      return connectWithProvider(window.ethereum, { name: window.ethereum.isMetaMask ? 'MetaMask' : 'Injected Wallet', rdns: 'injected' });
    }
    openWalletModal();
  }

  async function connectWithProvider(rawProvider, info) {
    if (!rawProvider || typeof rawProvider.request !== 'function') {
      toast('error', '지갑 연결 실패', '이 지갑은 EIP-1193 요청을 지원하지 않습니다.');
      return;
    }
    try {
      var accounts = await rawProvider.request({ method: 'eth_requestAccounts' });
      if (!accounts || !accounts.length) throw new Error('지갑에 연결된 계정이 없습니다.');
      if (state.rawProvider && state.rawProvider !== rawProvider) detachProviderListeners(state.rawProvider);
      state.rawProvider = rawProvider;
      state.provider = new ethers.BrowserProvider(rawProvider);
      state.signer = await state.provider.getSigner();
      state.account = ethers.getAddress(accounts[0]);
      var net = await state.provider.getNetwork();
      state.chainId = Number(net.chainId);
      state.connected = true;
      state.walletName = (info && info.name) || 'Injected Wallet';
      try { localStorage.removeItem(DISCONNECT_KEY); } catch (e) { /* ignore */ }
      attachProviderListeners(rawProvider);
      closeWalletModal();
      clearError();
      syncChainKey();
      populateTokenSelects();
      if (state.chainKey !== state.statsChainKey) await fetchServerStats();
      renderAll();
      await refreshAllOnChain();
      toast('success', '지갑 연결됨', shortAddr(state.account) + ' · ' + chainLabel(state.chainId));
    } catch (err) {
      handleError(err, '지갑 연결');
    }
  }

  function attachProviderListeners(rawProvider) {
    if (!rawProvider || typeof rawProvider.on !== 'function') return;
    detachProviderListeners(rawProvider);
    rawProvider.on('accountsChanged', onAccountsChanged);
    rawProvider.on('chainChanged', onChainChanged);
  }

  function detachProviderListeners(rawProvider) {
    if (!rawProvider || typeof rawProvider.removeListener !== 'function') return;
    try {
      rawProvider.removeListener('accountsChanged', onAccountsChanged);
      rawProvider.removeListener('chainChanged', onChainChanged);
    } catch (e) { /* ignore */ }
  }

  async function onAccountsChanged(accounts) {
    if (!accounts || !accounts.length) {
      disconnectWallet(true);
      return;
    }
    try {
      state.account = ethers.getAddress(accounts[0]);
      state.signer = await state.provider.getSigner();
      renderAll();
      await refreshAllOnChain();
    } catch (err) { handleError(err, '계정 변경'); }
  }

  async function onChainChanged(chainIdHex) {
    try {
      var id = parseInt(String(chainIdHex), 16);
      state.chainId = id;
      state.provider = new ethers.BrowserProvider(state.rawProvider);
      state.signer = await state.provider.getSigner();
      syncChainKey();
      if (state.chainKey !== state.statsChainKey) await fetchServerStats();
      populateTokenSelects();
      renderAll();
      await refreshAllOnChain();
    } catch (err) { handleError(err, '네트워크 변경'); }
  }

  function disconnectWallet(silent) {
    if (state.rawProvider) detachProviderListeners(state.rawProvider);
    state.rawProvider = null;
    state.provider = null;
    state.signer = null;
    state.account = null;
    state.chainId = null;
    state.connected = false;
    state.walletName = '';
    state.balances = { native: null, bbdl: null, erc20: {} };
    state.staking = null;
    state.swapQuote = null;
    state.txReview = null;
    state.chainKey = '56';
    try { localStorage.setItem(DISCONNECT_KEY, '1'); } catch (e) { /* ignore */ }
    closeTxModal();
    populateTokenSelects();
    refreshAll();
    if (!silent) toast('info', '연결 해제됨', '이 사이트에서 지갑 연결을 해제했습니다.');
  }

  async function tryAutoConnect() {
    if (state.connected) return;
    try {
      if (localStorage.getItem(DISCONNECT_KEY) === '1') return;
    } catch (e) { /* ignore */ }
    var entry = state.providers[0];
    var raw = (entry && entry.provider) || window.ethereum;
    if (!raw) return;
    try {
      var accounts = await raw.request({ method: 'eth_accounts' });
      if (accounts && accounts.length) {
        await connectWithProvider(raw, (entry && entry.info) || { name: raw.isMetaMask ? 'MetaMask' : 'Injected Wallet' });
      }
    } catch (e) { /* auto-connect is silent */ }
  }

  async function switchNetwork(target) {
    var targetKey = String(target);
    if (!state.rawProvider) {
      toast('info', '지갑 연결 필요', '네트워크를 전환하려면 먼저 지갑을 연결하세요.');
      connectWallet();
      return;
    }
    var hex = '0x' + Number(target).toString(16);
    try {
      await state.rawProvider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
    } catch (err) {
      var code = err && (err.code || (err.data && err.data.originalError && err.data.originalError.code));
      if (code === 4902 || code === -32603) {
        var c = getChain(targetKey);
        var rpcUrl = target === 56 ? 'https://bsc-dataseed.binance.org' : 'https://data-seed-prebsc-1-s1.binance.org:8545';
        try {
          await state.rawProvider.request({
            method: 'wallet_addEthereumChain',
            params: [{
              chainId: hex,
              chainName: c.name,
              nativeCurrency: { name: c.native_symbol, symbol: c.native_symbol, decimals: 18 },
              rpcUrls: [rpcUrl],
              blockExplorerUrls: [c.explorer]
            }]
          });
        } catch (addErr) { handleError(addErr, '네트워크 추가'); return; }
      } else if (isUserRejection(err)) {
        toast('info', '취소됨', '네트워크 전환을 취소했습니다.');
        return;
      } else {
        handleError(err, '네트워크 전환');
        return;
      }
    }
    // chainChanged 이벤트가 없더라도 상태를 맞추기 위해 잠시 후 확인
    setTimeout(async function () {
      if (!state.rawProvider) return;
      try {
        var idHex = await state.rawProvider.request({ method: 'eth_chainId' });
        var id = parseInt(String(idHex), 16);
        if (id !== state.chainId) await onChainChanged(idHex);
      } catch (e) { /* ignore */ }
    }, 500);
  }

  function chainLabel(chainId) {
    if (chainId === 56) return 'BSC 메인넷 · 56';
    if (chainId === 97) return 'BSC 테스트넷 · 97';
    if (chainId === undefined || chainId === null) return '미연결';
    return '지원하지 않는 네트워크 · ' + chainId;
  }

  function syncChainKey() {
    if (state.connected && (state.chainId === 56 || state.chainId === 97)) {
      state.chainKey = String(state.chainId);
    }
  }

  // ---------------------------------------------------------------------------
  // Token helpers
  // ---------------------------------------------------------------------------
  function readStore(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var val = JSON.parse(raw);
      return val && typeof val === 'object' ? val : fallback;
    } catch (e) { return fallback; }
  }

  function writeStore(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
  }

  function getCustomTokens(chainKey) {
    var key = String(chainKey || state.chainKey);
    var all = readStore(CUSTOM_TOKENS_KEY, {});
    var arr = Array.isArray(all[key]) ? all[key] : [];
    return arr.filter(function (t) {
      return t && typeof t.address === 'string' && /^0x[0-9a-fA-F]{40}$/.test(t.address) && typeof t.symbol === 'string' && t.symbol;
    });
  }

  function saveCustomTokens(chainKey, arr) {
    var key = String(chainKey || state.chainKey);
    var all = readStore(CUSTOM_TOKENS_KEY, {});
    all[key] = arr;
    writeStore(CUSTOM_TOKENS_KEY, all);
  }

  function getPiRecord(chainKey) {
    var key = String(chainKey || state.chainKey);
    var all = readStore(PI_TOKENS_KEY, {});
    var r = all[key];
    if (r && typeof r.address === 'string' && /^0x[0-9a-fA-F]{40}$/.test(r.address) && r.symbol) return r;
    return null;
  }

  function savePiRecord(chainKey, rec) {
    var key = String(chainKey || state.chainKey);
    var all = readStore(PI_TOKENS_KEY, {});
    all[key] = { address: rec.address, name: rec.name, symbol: rec.symbol, decimals: Number(rec.decimals) || 18 };
    writeStore(PI_TOKENS_KEY, all);
  }

  function unlinkPiRecord(chainKey) {
    var key = String(chainKey || state.chainKey);
    var all = readStore(PI_TOKENS_KEY, {});
    delete all[key];
    writeStore(PI_TOKENS_KEY, all);
  }

  function tokenId(token) {
    if (token.native) return 'native';
    if (token.isBbdl) return 'bbdl';
    if (token.isPi) return 'pi';
    return 'erc20:' + (token.address || '').toLowerCase();
  }

  function getTokens(chainKey) {
    var key = String(chainKey || state.chainKey);
    var c = getChain(key);
    if (!c) return [];
    var list = [];
    (c.tokens || []).forEach(function (t) {
      var copy = Object.assign({}, t);
      if (copy.isPi) {
        var rec = getPiRecord(key);
        if (rec) {
          copy.address = rec.address;
          copy.contract = rec.address;
          copy.name = rec.name || copy.name;
          copy.decimals = Number(rec.decimals) || 18;
          copy.connected = true;
        } else if (copy.address) {
          copy.connected = true;
        } else {
          copy.address = '';
          copy.contract = null;
          copy.connected = false;
        }
      }
      copy.id = tokenId(copy);
      list.push(copy);
    });
    var known = {};
    list.forEach(function (t) { if (t.address) known[t.address.toLowerCase()] = true; });
    getCustomTokens(key).forEach(function (ct) {
      var lower = ct.address.toLowerCase();
      if (known[lower]) return;
      known[lower] = true;
      list.push({
        id: 'erc20:' + lower,
        symbol: ct.symbol,
        name: ct.name || ct.symbol,
        address: ct.address,
        decimals: Number(ct.decimals),
        native: false,
        isBbdl: false,
        isPi: false,
        custom: true
      });
    });
    return list;
  }

  function tokenById(id, chainKey) {
    var list = getTokens(chainKey);
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function nativeToken(chainKey) {
    return getTokens(chainKey).filter(function (t) { return t.native; })[0];
  }

  function bbdlToken(chainKey) {
    return getTokens(chainKey).filter(function (t) { return t.isBbdl; })[0];
  }

  function tokenBalance(token) {
    if (!token || !isOnchainConnected()) return null;
    if (token.native) return state.balances.native;
    if (token.isBbdl) return state.balances.bbdl;
    if (!token.address) return null;
    var b = state.balances.erc20[token.id];
    return b === undefined ? null : b;
  }

  function tokenLabel(token) {
    if (!token) return '—';
    if (token.isBbdl && !token.address) return 'BBDL (미연결)';
    if (token.isPi && !token.address) return 'PI (주소 연결 필요)';
    if (token.custom) return token.symbol + ' (등록)';
    return token.symbol;
  }

  function populateSelect(sel, tokens, preserveValue) {
    var prev = preserveValue !== undefined ? preserveValue : sel.value;
    sel.textContent = '';
    tokens.forEach(function (t) {
      var opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = tokenLabel(t);
      sel.appendChild(opt);
    });
    if (prev && tokens.some(function (t) { return t.id === prev; })) sel.value = prev;
  }

  function populateTokenSelects() {
    var c = getChain();
    if (!c) return;
    var nt = nativeToken();
    var tokens = getTokens();
    var prevFrom = $('swap-from-token').value;
    var prevTo = $('swap-to-token').value;
    populateSelect($('swap-from-token'), tokens, prevFrom);
    populateSelect($('swap-to-token'), tokens, prevTo);
    if (!$('swap-from-token').value) $('swap-from-token').value = 'native';
    if (!$('swap-to-token').value) $('swap-to-token').value = 'bbdl';
    if ($('swap-from-token').value === $('swap-to-token').value) {
      $('swap-from-token').value = 'native';
      $('swap-to-token').value = 'bbdl';
      if ($('swap-from-token').value === $('swap-to-token').value) {
        $('swap-to-token').value = firstOtherOption($('swap-to-token'), 'native');
      }
    }
    // 유동성 페어: 네이티브 + (BBDL 제외) ERC20 토큰 · PI(주소 미연결 포함) · 등록 코인
    var liqTokens = [nt].concat(tokens.filter(function (t) {
      return !t.native && !t.isBbdl && t.symbol !== 'WBNB' && (t.address || t.isPi);
    }));
    var prevLiq = state.liqQuoteId || $('liq-quote-token').value;
    populateSelect($('liq-quote-token'), liqTokens, prevLiq);
    if (!$('liq-quote-token').value) $('liq-quote-token').value = liqTokens[0].id;
    state.liqQuoteId = $('liq-quote-token').value;
  }

  function getSwapTokens() {
    var from = tokenById($('swap-from-token').value);
    var to = tokenById($('swap-to-token').value);
    return { from: from, to: to };
  }

  function getLiqQuoteToken() {
    var id = $('liq-quote-token').value || state.liqQuoteId;
    return tokenById(id);
  }

  function assetAddress(token) {
    if (!token) return '';
    if (token.native) return getChain().weth;
    return token.address || '';
  }

  function demoPrice(token, chainKey) {
    var c = getChain(chainKey);
    if (!c || !token) return null;
    if (token.custom || token.isPi) return null;
    var prices = c.demo_usd_prices || {};
    if (prices[token.symbol] !== undefined) return Number(prices[token.symbol]);
    if (token.native && prices.BNB !== undefined) return Number(prices.BNB);
    if (token.isBbdl && prices.BBDL !== undefined) return Number(prices.BBDL);
    return null;
  }

  // ---------------------------------------------------------------------------
  // 커스텀 코인 등록 (+ Add Token) / PI Wrapped BEP-20 연결
  // ---------------------------------------------------------------------------
  function normalizeTokenAddress(raw) {
    var input = String(raw || '').trim();
    if (!input) throw new Error('컨트랙트 주소를 입력하세요.');
    if (!/^0x[0-9a-fA-F]{40}$/.test(input)) throw new Error('0x로 시작하는 42자리 BEP-20 컨트랙트 주소를 입력하세요.');
    if (/^0x0{40}$/i.test(input)) throw new Error('제로 주소(0x000…0000)는 토큰 컨트랙트가 아닙니다.');
    if (!ethers.isAddress(input)) throw new Error('주소 체크섬이 올바르지 않습니다. 주소를 다시 확인하거나 모두 소문자로 입력하세요.');
    return ethers.getAddress(input);
  }

  async function lookupTokenDetails(rawAddress) {
    var address = normalizeTokenAddress(rawAddress);
    var data;
    try {
      data = await fetchJson('/api/token-info?chain=' + encodeURIComponent(state.chainKey) + '&address=' + encodeURIComponent(address));
    } catch (err) {
      if (err.data && err.data.error) throw new Error(err.data.error);
      throw err;
    }
    if (!data || !data.ok) throw new Error((data && data.error) || '토큰 정보를 조회하지 못했습니다.');
    var symbol = String(data.symbol || '').trim();
    var name = String(data.name || symbol).trim();
    var decimals = Number(data.decimals);
    if (!symbol || !isFinite(decimals) || decimals < 0 || decimals > 36) {
      throw new Error('토큰 메타데이터(name/symbol/decimals)가 올바르지 않습니다.');
    }
    var balanceRaw = null;
    var balanceFormatted = null;
    var balanceNote = '';
    if (isOnchainConnected()) {
      try {
        var token = new ethers.Contract(address, ERC20_ABI, state.provider);
        balanceRaw = await token.balanceOf(state.account);
        balanceFormatted = formatTokenAmount(balanceRaw, decimals, 6) + ' ' + symbol;
      } catch (err) {
        throw new Error('지갑 balanceOf 조회에 실패했습니다. BEP-20 토큰 컨트랙트가 아닐 수 있습니다.');
      }
    } else {
      balanceNote = '— (지갑 연결 후 지갑 잔액 조회)';
    }
    return {
      address: address,
      name: name,
      symbol: symbol,
      decimals: decimals,
      balanceRaw: balanceRaw,
      balanceFormatted: balanceFormatted,
      balanceNote: balanceNote,
      explorer_url: data.explorer_url || ''
    };
  }

  function updateTokenModalChain() {
    var c = getChain();
    $('token-modal-chain').textContent = c ? (c.label + ' · ' + c.chain_id) : ('Chain ' + state.chainKey);
  }

  function resetTokenModalPreview() {
    state.tokenModalPreview = null;
    $('token-preview').hidden = true;
    $('token-modal-error').hidden = true;
    $('token-modal-error').textContent = '';
    $('token-preview-warning').hidden = true;
    $('token-preview-warning').textContent = '';
    $('token-scam-check').checked = false;
    $('token-add-btn').disabled = true;
    $('token-add-btn').textContent = '내 토큰 목록에 추가';
  }

  function openTokenModal() {
    resetTokenModalPreview();
    $('token-address-input').value = '';
    updateTokenModalChain();
    renderCustomTokenList();
    $('token-modal').hidden = false;
  }

  function closeTokenModal() {
    $('token-modal').hidden = true;
    state.tokenModalPreview = null;
  }

  function renderCustomTokenList() {
    var list = $('custom-token-list');
    var empty = $('custom-token-empty');
    list.textContent = '';
    var items = [];
    var piRec = getPiRecord(state.chainKey);
    if (piRec) {
      items.push({
        kind: 'pi',
        symbol: piRec.symbol,
        name: piRec.name,
        address: piRec.address,
        decimals: piRec.decimals
      });
    }
    getCustomTokens(state.chainKey).forEach(function (ct) {
      items.push({ kind: 'custom', symbol: ct.symbol, name: ct.name, address: ct.address, decimals: ct.decimals });
    });
    if (!items.length) {
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    items.forEach(function (it) {
      var li = document.createElement('li');
      li.className = 'custom-token-item';
      var meta = document.createElement('div');
      meta.className = 'tok-meta';
      var nameEl = document.createElement('span');
      nameEl.className = 'tok-name';
      nameEl.textContent = (it.kind === 'pi' ? 'PI · ' : '') + it.symbol + ' — ' + it.name;
      meta.appendChild(nameEl);
      var addrEl = document.createElement('span');
      addrEl.className = 'hint mono';
      addrEl.textContent = it.address;
      meta.appendChild(addrEl);
      if (isOnchainConnected()) {
        var tokObj = { id: it.kind === 'pi' ? 'pi' : ('erc20:' + it.address.toLowerCase()), address: it.address, decimals: it.decimals, symbol: it.symbol, isPi: it.kind === 'pi' };
        var bal = tokenBalance(tokObj);
        var balEl = document.createElement('span');
        balEl.className = 'hint';
        balEl.textContent = bal === null ? '잔액 —' : '잔액 ' + formatTokenAmount(bal, it.decimals, 5) + ' ' + it.symbol;
        meta.appendChild(balEl);
      }
      li.appendChild(meta);
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-danger-soft btn-sm';
      btn.textContent = it.kind === 'pi' ? 'PI 연결 해제' : '삭제';
      btn.addEventListener('click', function () {
        if (it.kind === 'pi') removePiLink(); else removeCustomToken(it.address);
      });
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  function updateTokenAddButton() {
    var btn = $('token-add-btn');
    var p = state.tokenModalPreview;
    if (!p) {
      btn.disabled = true;
      btn.textContent = '내 토큰 목록에 추가';
      return;
    }
    if (p.isDuplicate) {
      btn.disabled = true;
      btn.textContent = '이미 목록에 있는 토큰입니다';
      return;
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(p.address)) {
      btn.disabled = true;
      btn.textContent = '주소 확인 필요';
      return;
    }
    btn.disabled = !$('token-scam-check').checked;
    btn.textContent = btn.disabled ? '스캠 확인 체크 후 추가' : (p.symbol + ' 등록하기');
  }

  async function runTokenModalLookup() {
    resetTokenModalPreview();
    var errEl = $('token-modal-error');
    var btn = $('token-lookup-btn');
    btn.disabled = true;
    btn.textContent = '조회 중…';
    try {
      var res = await lookupTokenDetails($('token-address-input').value);
      var all = getTokens();
      var sameAddr = all.filter(function (t) { return t.address && t.address.toLowerCase() === res.address.toLowerCase(); });
      var sameSymbol = all.filter(function (t) { return t.address && t.symbol.toLowerCase() === res.symbol.toLowerCase() && t.address.toLowerCase() !== res.address.toLowerCase(); });
      res.isDuplicate = sameAddr.length > 0;
      var warnings = [];
      if (res.isDuplicate) warnings.push('이미 목록에 있는 토큰 주소입니다 (' + sameAddr[0].symbol + ').');
      if (sameSymbol.length) warnings.push('같은 심볼(' + res.symbol + ')의 다른 토큰이 이미 목록에 있습니다 (' + shortAddr(sameSymbol[0].address) + '). 가짜(스캠) 토큰일 수 있으니 컨트랙트 주소를 반드시 대조하세요.');
      if (/^pi$/i.test(res.symbol) || res.isPi) warnings.push('PI 항목은 기본 목록의 PI에서 주소를 연결하는 것을 권장합니다. 온체인 이름·심볼은 누구나 똑같이 만들 수 있습니다.');
      state.tokenModalPreview = res;
      $('token-preview-name').textContent = res.name;
      $('token-preview-symbol').textContent = res.symbol;
      $('token-preview-decimals').textContent = String(res.decimals);
      $('token-preview-address').textContent = res.address;
      $('token-preview-balance').textContent = res.balanceFormatted !== null ? res.balanceFormatted : res.balanceNote;
      var warnEl = $('token-preview-warning');
      if (warnings.length) {
        warnEl.textContent = warnings.join(' ');
        warnEl.hidden = false;
      } else {
        warnEl.hidden = true;
      }
      $('token-preview').hidden = false;
      updateTokenAddButton();
    } catch (err) {
      errEl.textContent = errText(err);
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = '온체인 조회';
    }
  }

  async function addPreviewToken() {
    var p = state.tokenModalPreview;
    if (!p || p.isDuplicate || !$('token-scam-check').checked) return;
    var arr = getCustomTokens(state.chainKey);
    if (arr.some(function (t) { return t.address.toLowerCase() === p.address.toLowerCase(); })) {
      toast('info', '이미 등록됨', '이 토큰은 이미 내 목록에 있습니다.');
      return;
    }
    arr.push({ address: p.address, name: p.name, symbol: p.symbol, decimals: p.decimals });
    saveCustomTokens(state.chainKey, arr);
    toast('success', '코인 등록 완료', p.symbol + ' (' + shortAddr(p.address) + ')이(가) 내 토큰 목록에 추가되었습니다. 스왑·유동성 선택 목록에서 사용할 수 있습니다.');
    $('token-address-input').value = '';
    resetTokenModalPreview();
    renderCustomTokenList();
    populateTokenSelects();
    await refreshAllOnChain();
  }

  async function removeCustomToken(address) {
    var arr = getCustomTokens(state.chainKey).filter(function (t) { return t.address.toLowerCase() !== address.toLowerCase(); });
    saveCustomTokens(state.chainKey, arr);
    toast('info', '토큰 삭제됨', shortAddr(address) + '을(를) 내 토큰 목록에서 제거했습니다.');
    renderCustomTokenList();
    populateTokenSelects();
    await refreshAllOnChain();
  }

  async function removePiLink() {
    unlinkPiRecord(state.chainKey);
    toast('info', 'PI 연결 해제됨', '저장된 Wrapped PI 컨트랙트 주소를 내 목록에서 제거했습니다.');
    renderCustomTokenList();
    populateTokenSelects();
    await refreshAllOnChain();
  }

  function setPiBoxVisible(prefix, show) {
    var el = $(prefix + '-box');
    if (!el) return;
    if (!show) {
      el.hidden = true;
      resetPiPreview(prefix);
    } else {
      el.hidden = false;
    }
  }

  function resetPiPreview(prefix) {
    state.piPending[prefix] = null;
    var errEl = $(prefix + '-error');
    if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
    var prev = $(prefix + '-preview');
    if (prev) prev.hidden = true;
    var chk = $(prefix + '-confirm-check');
    if (chk) chk.checked = false;
    var btn = $(prefix + '-connect-btn');
    if (btn) btn.disabled = true;
  }

  async function lookupPiFor(prefix) {
    resetPiPreview(prefix);
    var errEl = $(prefix + '-error');
    var btn = $(prefix + '-lookup-btn');
    btn.disabled = true;
    btn.textContent = '조회 중…';
    try {
      var res = await lookupTokenDetails($(prefix + '-address').value);
      if (!/pi/i.test(res.symbol)) {
        throw new Error('입력한 컨트랙트의 심볼(' + res.symbol + ')이 PI와 일치하지 않습니다. 다른 토큰 주소일 수 있으니 주소를 다시 확인하세요.');
      }
      state.piPending[prefix] = res;
      $(prefix + '-name').textContent = res.name;
      $(prefix + '-symbol').textContent = res.symbol;
      $(prefix + '-decimals').textContent = String(res.decimals);
      $(prefix + '-addr').textContent = res.address;
      $(prefix + '-balance').textContent = res.balanceFormatted !== null ? res.balanceFormatted : res.balanceNote;
      $(prefix + '-symbol-note').textContent = '온체인 심볼이 PI 계열로 표시되어도 정품 Wrapped PI인지 보증하지 않습니다. 공식 채널에서 안내한 BSC 컨트랙트 주소인지 반드시 대조하세요.';
      $(prefix + '-preview').hidden = false;
    } catch (err) {
      errEl.textContent = errText(err);
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = '온체인 조회';
    }
  }

  async function connectPiFor(prefix) {
    var res = state.piPending[prefix];
    var chk = $(prefix + '-confirm-check');
    if (!res || !chk || !chk.checked) return;
    savePiRecord(state.chainKey, res);
    toast('success', 'PI 컨트랙트 연결됨', res.symbol + ' · ' + shortAddr(res.address) + ' — 이제 스왑·유동성에서 일반 BEP-20 토큰처럼 사용할 수 있습니다.');
    resetPiPreview(prefix);
    populateTokenSelects();
    await refreshAllOnChain();
  }

  // ---------------------------------------------------------------------------
  // Server stats (read-only RPC proxy)
  // ---------------------------------------------------------------------------
  async function fetchServerStats() {
    var key = state.chainKey;
    try {
      var data = await fetchJson('/api/stats?chain=' + encodeURIComponent(key));
      state.stats = data;
      state.statsChainKey = key;
    } catch (err) {
      state.stats = (err.data && typeof err.data === 'object') ? err.data : null;
      state.statsChainKey = key;
    }
  }

  // ---------------------------------------------------------------------------
  // On-chain reads
  // ---------------------------------------------------------------------------
  async function fetchBalances() {
    if (!isOnchainConnected()) {
      state.balances = { native: null, bbdl: null, erc20: {} };
      return;
    }
    var c = getChain();
    var balances = { native: null, bbdl: null, erc20: {} };
    try {
      balances.native = await state.provider.getBalance(state.account);
    } catch (e) { balances.native = null; }
    var erc20Tokens = getTokens().filter(function (t) { return !t.native && t.address && !t.isBbdl; });
    await Promise.all(erc20Tokens.map(async function (t) {
      try {
        var contract = new ethers.Contract(t.address, ERC20_ABI, state.provider);
        var bal = await contract.balanceOf(state.account);
        balances.erc20[t.id] = bal;
      } catch (e) {
        balances.erc20[t.id] = null;
      }
    }));
    if (c.bbdl_token) {
      try {
        var token = new ethers.Contract(c.bbdl_token, ERC20_ABI, state.provider);
        balances.bbdl = await token.balanceOf(state.account);
      } catch (e) { balances.bbdl = null; }
    }
    state.balances = balances;
  }

  async function fetchStakingSnapshot() {
    var c = getChain();
    if (!c.staking_pool || !isOnchainConnected()) {
      state.staking = null;
      return;
    }
    try {
      var pool = new ethers.Contract(c.staking_pool, POOL_ABI, state.provider);
      var res = await Promise.all([
        pool.stakingToken(),
        pool.rewardToken(),
        pool.rewardRate(),
        pool.periodFinish(),
        pool.rewardsDuration(),
        pool.totalSupply(),
        pool.balanceOf(state.account),
        pool.earned(state.account)
      ]);
      var paused = null;
      try { paused = await pool.paused(); } catch (e) { paused = null; }
      var stAddr = res[0];
      var rwAddr = res[1];
      var stToken = new ethers.Contract(stAddr, ERC20_ABI, state.provider);
      var stSym = 'STAKE';
      var stDec = 18;
      var walletBal = null;
      var allowance = null;
      try { stSym = await stToken.symbol(); } catch (e) { stSym = 'STAKE'; }
      try { stDec = Number(await stToken.decimals()); } catch (e) { stDec = 18; }
      try { walletBal = await stToken.balanceOf(state.account); } catch (e) { walletBal = null; }
      try { allowance = await stToken.allowance(state.account, c.staking_pool); } catch (e) { allowance = null; }
      var poolRewardBal = null;
      try {
        var rwToken = new ethers.Contract(rwAddr, ERC20_ABI, state.provider);
        poolRewardBal = await rwToken.balanceOf(c.staking_pool);
      } catch (e) { poolRewardBal = null; }
      state.staking = {
        pool: pool,
        stakingTokenAddr: stAddr,
        rewardTokenAddr: rwAddr,
        rewardRate: res[2],
        periodFinish: res[3],
        rewardsDuration: res[4],
        totalStaked: res[5],
        myStaked: res[6],
        myEarned: res[7],
        paused: paused,
        stakedSymbol: stSym,
        stakedDecimals: stDec,
        walletBalance: walletBal,
        allowance: allowance,
        poolRewardBalance: poolRewardBal,
        error: null
      };
    } catch (err) {
      state.staking = { error: errText(err) };
    }
  }

  async function fetchBurnSupply() {
    state.burn = { totalSupply: null, maxSupply: null, error: null };
    var c = getChain();
    if (!c.bbdl_token) return;
    if (isOnchainConnected()) {
      try {
        var token = new ethers.Contract(c.bbdl_token, ERC20_ABI, state.provider);
        var ts = await token.totalSupply();
        var ms = null;
        try { ms = await token.MAX_SUPPLY(); } catch (e) { ms = null; }
        state.burn.totalSupply = ts;
        state.burn.maxSupply = ms;
        return;
      } catch (err) {
        state.burn.error = errText(err);
      }
    }
    if (state.stats && String(state.stats.chain_id) === String(state.chainKey) && state.stats.bbdl && state.stats.bbdl.total_supply_raw) {
      try {
        state.burn.totalSupply = BigInt(state.stats.bbdl.total_supply_raw);
        state.burn.maxSupply = state.stats.bbdl.max_supply_raw ? BigInt(state.stats.bbdl.max_supply_raw) : null;
        state.burn.error = null;
      } catch (e) { /* ignore */ }
    }
  }

  async function refreshAllOnChain() {
    if (isOnchainConnected()) {
      await Promise.all([fetchBalances(), fetchStakingSnapshot(), fetchBurnSupply()]);
    } else {
      state.balances = { native: null, bbdl: null, erc20: {} };
      state.staking = null;
      await fetchBurnSupply();
    }
    renderAll();
  }

  async function refreshAll() {
    syncChainKey();
    if (state.chainKey !== state.statsChainKey) await fetchServerStats();
    await refreshAllOnChain();
  }

  // ---------------------------------------------------------------------------
  // Rendering — header / wallet / contracts
  // ---------------------------------------------------------------------------
  function renderAll() {
    renderHeaderAndWallet();
    renderContractStatus();
    renderModeBadges();
    renderSwapBalances();
    renderLiquidityUI();
    renderStakingUI();
    renderBurnUI();
    updateSwapQuote();
    if (!$('token-modal').hidden) {
      updateTokenModalChain();
      renderCustomTokenList();
    }
  }

  function renderHeaderAndWallet() {
    var key = state.chainKey;
    var c = getChain(key);
    var pill = $('network-pill');
    var pillText = $('network-pill-text');
    var pillDot = $('network-dot');
    pill.classList.remove('is-mainnet', 'is-testnet', 'is-unknown');
    pillDot.classList.remove('is-on', 'is-warn', 'is-off');

    if (state.connected && !isSupportedChain()) {
      pillText.textContent = chainLabel(state.chainId);
      pill.classList.add('is-unknown');
      pillDot.classList.add('is-warn');
      showGlobalAlert('현재 지갑 네트워크(Chain ID ' + state.chainId + ')는 지원하지 않습니다. BSC 메인넷(56) 또는 BSC 테스트넷(97)으로 전환한 뒤 이용하세요.');
    } else if (state.connected) {
      pillText.textContent = chainLabel(state.chainId);
      pill.classList.add(state.chainId === 56 ? 'is-mainnet' : 'is-testnet');
      pillDot.classList.add('is-on');
      showGlobalAlert('');
    } else {
      pillText.textContent = '미연결 · ' + (c ? c.short : 'BSC');
      pillDot.classList.add('is-off');
      showGlobalAlert('');
    }

    if (!isWrongNetwork() && !c.bbdl_token) {
      showGlobalAlert('컨트랙트 배포 후 주소 연결 필요 — 현재는 UI 시뮬레이션 미리보기만 제공되며 실제 온체인 거래·잔액 표시는 활성화되지 않습니다. (BBDL_TOKEN_ADDRESS 미설정)');
    }

    var walletBtn = $('wallet-btn');
    walletBtn.classList.toggle('is-connected', state.connected);
    walletBtn.textContent = state.connected ? shortAddr(state.account) : '지갑 연결';

    var wDot = $('wallet-dot');
    wDot.classList.remove('is-on', 'is-warn', 'is-off');
    if (state.connected && !isSupportedChain()) {
      $('wallet-status-text').textContent = '지원하지 않는 네트워크에 연결됨';
      wDot.classList.add('is-warn');
    } else if (state.connected) {
      $('wallet-status-text').textContent = (state.walletName || '지갑') + ' 연결됨';
      wDot.classList.add('is-on');
    } else {
      $('wallet-status-text').textContent = '지갑이 연결되지 않았습니다';
      wDot.classList.add('is-off');
    }

    $('addr-row').hidden = !state.connected;
    $('wallet-addr').textContent = state.connected ? state.account : '0x0000…0000';

    var nativeLabel = (c ? c.native_symbol : 'BNB') + ' 잔액';
    $('native-balance-label').textContent = nativeLabel;
    if (isOnchainConnected()) {
      $('native-balance').textContent = state.balances.native !== null ? formatTokenAmount(state.balances.native, 18, 5) + ' ' + c.native_symbol : '—';
      if (!c.bbdl_token) $('bbdl-balance').textContent = '미연결';
      else $('bbdl-balance').textContent = state.balances.bbdl !== null ? formatTokenAmount(state.balances.bbdl, 18, 4) + ' BBDL' : '—';
    } else if (state.connected) {
      $('native-balance').textContent = '—';
      $('bbdl-balance').textContent = '—';
    } else {
      $('native-balance').textContent = '—';
      $('bbdl-balance').textContent = '—';
    }

    $('switch-56').classList.toggle('is-active', state.connected && state.chainId === 56);
    $('switch-97').classList.toggle('is-active', state.connected && state.chainId === 97);

    var hint = $('wallet-hint');
    if (!state.connected) {
      hint.textContent = 'MetaMask 등 EIP-1193 / EIP-6963 전자지갑 확장 프로그램으로 연결합니다. 서버는 개인키를 보관하지 않습니다.';
    } else if (!isSupportedChain()) {
      hint.textContent = '지원 네트워크가 아닙니다. 위 전환 버튼으로 BSC 메인넷(56) 또는 테스트넷(97)으로 전환하세요.';
    } else {
      hint.textContent = '연결된 주소: ' + state.account + ' · 네트워크: ' + chainLabel(state.chainId);
    }
  }

  function renderContractStatus() {
    var c = getChain();
    var links = $('contract-links');
    links.textContent = '';
    links.hidden = true;
    var anyLink = false;

    function setBadge(el, ok, okText) {
      el.className = 'badge ' + (ok ? 'badge-green' : 'badge-muted');
      el.textContent = ok ? okText : '미연결';
    }
    setBadge($('status-token'), !!c.bbdl_token, '연결됨');
    setBadge($('status-pool'), !!c.staking_pool, '연결됨');
    setBadge($('status-router'), !!c.router, '설정됨');

    function addLink(label, addr, kind) {
      if (!addr) return;
      anyLink = true;
      var a = document.createElement('a');
      a.href = c.explorer + (kind === 'token' ? '/token/' : '/address/') + addr;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = label + ': ' + shortAddr(addr) + ' ↗';
      a.title = addr;
      links.appendChild(a);
    }
    addLink('BBDL 토큰', c.bbdl_token, 'token');
    addLink('스테이킹 풀', c.staking_pool, 'address');
    if (c.router) {
      anyLink = true;
      var r = document.createElement('a');
      r.href = c.explorer + '/address/' + c.router;
      r.target = '_blank';
      r.rel = 'noopener noreferrer';
      r.textContent = c.router_label + ': ' + shortAddr(c.router) + ' ↗';
      r.title = c.router;
      links.appendChild(r);
    }
    links.hidden = !anyLink;

    var note = $('contract-note');
    if (c.bbdl_token && c.staking_pool) {
      note.textContent = '모든 컨트랙트 주소가 연결되어 실제 온체인 모드로 동작합니다.';
    } else if (c.bbdl_token) {
      note.textContent = 'BBDL 토큰은 연결되었지만 스테이킹 풀 주소는 아직 연결되지 않았습니다.';
    } else {
      note.textContent = '컨트랙트 배포 후 주소 연결 필요 — 미연결 상태에서는 UI 시뮬레이션 미리보기만 제공되며 실제 거래·잔액으로 표시하지 않습니다.';
    }
  }

  function renderModeBadges() {
    var c = getChain();
    function set(el, ok, onchainText) {
      if (ok) {
        el.className = 'badge badge-green';
        el.textContent = isOnchainConnected() ? onchainText : (onchainText + ' · 지갑 연결 후 활성');
      } else {
        el.className = 'badge badge-muted';
        el.textContent = '미연결 · 시뮬레이션';
      }
    }
    set($('swap-mode-badge'), !!(c.bbdl_token && c.router), '온체인 모드');
    set($('liq-mode-badge'), !!(c.bbdl_token && c.router), '온체인 모드');
    set($('staking-mode-badge'), !!c.staking_pool, '온체인 모드');
    set($('burn-mode-badge'), !!c.bbdl_token, '온체인 모드');
  }

  // ---------------------------------------------------------------------------
  // Swap
  // ---------------------------------------------------------------------------
  function renderSwapBalances() {
    var t = getSwapTokens();
    if (!t.from || !t.to) return;
    function balText(token) {
      if (token.isPi && !token.address) return 'PI 주소 미연결';
      if (!isOnchainConnected()) return '잔액 — (지갑 연결 필요)';
      if (token.isBbdl && !token.address) return 'BBDL 미연결';
      var b = tokenBalance(token);
      if (b === null) return '잔액 —';
      return '잔액 ' + formatTokenAmount(b, token.decimals, 5) + ' ' + token.symbol;
    }
    $('swap-from-balance').textContent = balText(t.from);
    $('swap-to-balance').textContent = balText(t.to);
  }

  function scheduleSwapQuote() {
    if (state.swapQuoteTimer) clearTimeout(state.swapQuoteTimer);
    state.swapQuoteTimer = setTimeout(function () { updateSwapQuote(); }, 220);
  }

  function setSwapQuoteUI(mode, rateText, minText) {
    var rateEl = $('swap-rate');
    var minEl = $('swap-min-received');
    rateEl.textContent = rateText || '—';
    minEl.textContent = minText || '—';
    $('swap-deadline-label').textContent = '서명 시점부터 20분';
  }

  async function updateSwapQuote() {
    var seq = ++state.swapQuoteSeq;
    state.swapQuote = null;
    var t = getSwapTokens();
    var c = getChain();
    var amountInput = $('swap-from-amount').value;
    if (!t.from || !t.to || !c) return;

    var piMissing = (t.from.isPi && !t.from.address) || (t.to.isPi && !t.to.address);
    setPiBoxVisible('pi-swap', piMissing);
    if (piMissing) {
      $('swap-to-amount').value = '';
      setSwapQuoteUI('none', 'PI 컨트랙트 주소를 먼저 연결하세요', '—');
      updateSwapButton();
      return;
    }

    if (t.from.id === t.to.id) {
      $('swap-to-amount').value = '';
      setSwapQuoteUI('none', '—', '—');
      updateSwapButton();
      return;
    }
    var amount = parseAmount(amountInput, t.from.decimals);
    if (!amount) {
      $('swap-to-amount').value = '';
      setSwapQuoteUI('none', '—', '—');
      updateSwapButton();
      return;
    }

    var canOnchain = isOnchainConnected() && !!c.bbdl_token && !!c.router &&
      !!assetAddress(t.from) && !!assetAddress(t.to) &&
      (!t.from.isBbdl || !!t.from.address) && (!t.to.isBbdl || !!t.to.address);

    if (!canOnchain) {
      // 시뮬레이션 미리보기 (실제 온체인 견적 아님)
      var pIn = demoPrice(t.from);
      var pOut = demoPrice(t.to);
      if (pIn === null || pOut === null || pOut === 0) {
        $('swap-to-amount').value = '';
        setSwapQuoteUI('demo', '예시 가격 없음', '—');
        updateSwapButton();
        return;
      }
      var inNum = Number(ethers.formatUnits(amount, t.from.decimals));
      var outNum = inNum * pIn / pOut;
      var minNum = outNum * (1 - state.slippagePct / 100);
      $('swap-to-amount').value = formatSmallNumber(outNum);
      var rate = pIn / pOut;
      setSwapQuoteUI('demo',
        '1 ' + t.from.symbol + ' ≈ ' + formatSmallNumber(rate) + ' ' + t.to.symbol + ' (예시)',
        formatSmallNumber(minNum) + ' ' + t.to.symbol + ' (예시)');
      state.swapQuote = { mode: 'demo', amountIn: amount, from: t.from, to: t.to };
      updateSwapButton();
      return;
    }

    // 온체인 견적
    $('swap-to-amount').value = '조회 중…';
    $('swap-rate').textContent = '견적 조회 중…';
    $('swap-min-received').textContent = '—';
    updateSwapButton();
    try {
      var fromAddr = assetAddress(t.from);
      var toAddr = assetAddress(t.to);
      var path = [fromAddr, toAddr];
      var router = new ethers.Contract(c.router, ROUTER_ABI, state.provider);
      var amounts = await router.getAmountsOut(amount, path);
      if (seq !== state.swapQuoteSeq) return;
      var amountOut = amounts[amounts.length - 1];
      if (amountOut <= 0n) throw new Error('견적 수량이 0입니다. 유동성 풀을 확인하세요.');
      var minOut = applySlippage(amountOut, state.slippagePct);
      var inNum2 = Number(ethers.formatUnits(amount, t.from.decimals));
      var outNum2 = Number(ethers.formatUnits(amountOut, t.to.decimals));
      var rate2 = inNum2 > 0 ? outNum2 / inNum2 : 0;
      $('swap-to-amount').value = formatTokenAmount(amountOut, t.to.decimals, 8);
      setSwapQuoteUI('onchain',
        '1 ' + t.from.symbol + ' ≈ ' + formatRate(rate2) + ' ' + t.to.symbol,
        formatTokenAmount(minOut, t.to.decimals, 8) + ' ' + t.to.symbol + ' (슬리피지 ' + state.slippagePct + '%)');
      state.swapQuote = {
        mode: 'onchain',
        amountIn: amount,
        amountOut: amountOut,
        minOut: minOut,
        path: path,
        from: t.from,
        to: t.to,
        chainKey: state.chainKey
      };
    } catch (err) {
      if (seq !== state.swapQuoteSeq) return;
      $('swap-to-amount').value = '';
      state.swapQuote = { mode: 'error', error: errText(err), from: t.from, to: t.to };
      setSwapQuoteUI('error', '견적 조회 실패', errText(err));
    }
    updateSwapButton();
  }

  function updateSwapButton() {
    var btn = $('swap-submit');
    var hint = $('swap-hint');
    var t = getSwapTokens();
    var c = getChain();
    if (!t.from || !t.to || !c) return;

    if (isWrongNetwork()) {
      btn.disabled = false;
      btn.textContent = 'BSC 네트워크로 전환';
      hint.textContent = '지원하지 않는 네트워크입니다. BSC 메인넷(56)으로 전환하세요.';
      return;
    }
    if ((t.from.isPi && !t.from.address) || (t.to.isPi && !t.to.address)) {
      btn.disabled = true;
      btn.textContent = 'PI 컨트랙트 주소 연결 필요';
      hint.textContent = 'BSC용 검증된 Wrapped PI BEP-20 컨트랙트 주소를 입력해 연결하세요.';
      return;
    }
    if (!state.connected) {
      btn.disabled = false;
      btn.textContent = '지갑 연결하고 스왑';
      hint.textContent = 'MetaMask 등 전자지갑을 연결하면 온체인 견적과 스왑이 활성화됩니다.';
      return;
    }
    if (!c.bbdl_token || !c.router) {
      btn.disabled = true;
      btn.textContent = '컨트랙트 배포 후 주소 연결 필요';
      hint.textContent = '현재는 시뮬레이션 미리보기만 표시됩니다. 컨트랙트 배포 후 BBDL_TOKEN_ADDRESS를 설정하세요.';
      return;
    }
    var amount = parseAmount($('swap-from-amount').value, t.from.decimals);
    if (!amount) {
      btn.disabled = true;
      btn.textContent = '수량을 입력하세요';
      hint.textContent = '보내는 수량을 입력하면 온체인 견적을 조회합니다.';
      return;
    }
    var bal = tokenBalance(t.from);
    if (bal !== null && amount > bal) {
      btn.disabled = true;
      btn.textContent = '잔액 부족';
      hint.textContent = t.from.symbol + ' 잔액이 부족합니다.';
      return;
    }
    if (!state.swapQuote || state.swapQuote.mode !== 'onchain') {
      if (state.swapQuote && state.swapQuote.mode === 'error') {
        btn.disabled = true;
        btn.textContent = '견적 없음 — 유동성 확인 필요';
        hint.textContent = '온체인 견적 조회에 실패했습니다: ' + state.swapQuote.error;
      } else {
        btn.disabled = true;
        btn.textContent = '견적 조회 중…';
        hint.textContent = 'PancakeSwap V2 Router에서 견적을 불러오는 중입니다.';
      }
      return;
    }
    btn.disabled = false;
    btn.textContent = '스왑 ' + t.from.symbol + ' → ' + t.to.symbol;
    hint.textContent = '버튼을 누르면 슬리피지·최소 수령액·컨트랙트 주소를 확인하는 모달이 열립니다.';
  }

  function handleSwapFlip() {
    var fromSel = $('swap-from-token');
    var toSel = $('swap-to-token');
    var tmp = fromSel.value;
    fromSel.value = toSel.value;
    toSel.value = tmp;
    var outVal = $('swap-to-amount').value;
    if (outVal && outVal !== '조회 중…' && !isNaN(Number(outVal.replace(/,/g, '')))) {
      $('swap-from-amount').value = outVal;
    }
    renderSwapBalances();
    updateSwapQuote();
  }

  function firstOtherOption(sel, avoidValue) {
    for (var i = 0; i < sel.options.length; i++) {
      if (sel.options[i].value !== avoidValue) return sel.options[i].value;
    }
    return avoidValue;
  }

  function ensureDistinctTokenSelects(changedId) {
    var fromSel = $('swap-from-token');
    var toSel = $('swap-to-token');
    if (fromSel.value !== toSel.value) return;
    if (changedId === 'swap-from-token') {
      var candidate = fromSel.value === 'native' ? 'bbdl' : 'native';
      toSel.value = candidate;
      if (toSel.value === fromSel.value) toSel.value = firstOtherOption(toSel, fromSel.value);
    } else {
      var candidate2 = toSel.value === 'native' ? 'bbdl' : 'native';
      fromSel.value = candidate2;
      if (fromSel.value === toSel.value) fromSel.value = firstOtherOption(fromSel, toSel.value);
    }
  }

  async function openSwapReview() {
    if (!isOnchainConnected() || !state.swapQuote || state.swapQuote.mode !== 'onchain') return;
    var q = state.swapQuote;
    var c = getChain();
    try {
      // 실행 직전 견적 재확인
      var router = new ethers.Contract(c.router, ROUTER_ABI, state.provider);
      var amounts = await router.getAmountsOut(q.amountIn, q.path);
      var amountOut = amounts[amounts.length - 1];
      var minOut = applySlippage(amountOut, state.slippagePct);
      q.amountOut = amountOut;
      q.minOut = minOut;
      var deadlineMs = Date.now() + DEADLINE_SECONDS * 1000;
      var rows = [
        ['작업', '스왑 ' + q.from.symbol + ' → ' + q.to.symbol],
        ['네트워크', c.name + ' (Chain ID ' + state.chainId + ')'],
        ['지갑', state.account],
        ['보내는 수량', formatTokenAmount(q.amountIn, q.from.decimals, 8) + ' ' + q.from.symbol],
        ['예상 수령량', formatTokenAmount(amountOut, q.to.decimals, 8) + ' ' + q.to.symbol],
        ['최소 수령량', formatTokenAmount(minOut, q.to.decimals, 8) + ' ' + q.to.symbol + ' (슬리피지 ' + state.slippagePct + '%)'],
        ['슬리피지 한도', state.slippagePct + '% (허용 범위 0.1% ~ 5%)'],
        ['트랜잭션 마감 (deadline)', formatLocalTime(deadlineMs) + ' (약 20분 후)'],
        ['라우터 컨트랙트', c.router],
        ['승인 대상 토큰', q.from.native ? '없음 (네이티브 ' + c.native_symbol + ')' : (q.from.address || '—')]
      ];
      openTxModal({
        title: '스왑 트랜잭션 확인',
        lead: '아래 내용을 확인한 뒤 지갑으로 서명하세요. 승인(Approve)이 필요하면 정확한 수량만 승인합니다.',
        rows: rows,
        warning: '공식 도메인(' + OFFICIAL_HOST + ')인지 확인하세요. 무한 승인(Approve Max) 요청이 아닌지 MetaMask 화면에서도 확인하고, 최소 수령량·슬리피지·컨트랙트 주소를 다시 점검하세요.',
        confirmLabel: '스왑 서명하기',
        onConfirm: function () { return executeSwap(q); }
      });
    } catch (err) {
      handleError(err, '스왑 견적 확인');
    }
  }

  async function ensureAllowance(tokenAddr, symbol, owner, spender, amount, signer) {
    var token = new ethers.Contract(tokenAddr, ERC20_ABI, signer);
    var allowance = await token.allowance(owner, spender);
    if (allowance < amount) {
      toast('info', '토큰 승인 필요', symbol + ' ' + formatTokenAmount(amount, 18, 6) + ' 정확한 수량 승인을 MetaMask에서 확인하세요.');
      var approveTx = await token.approve(spender, amount);
      toast('info', '승인 트랜잭션 전송됨', '해시 ' + shortHash(approveTx.hash) + ' · 확인 대기 중…');
      var receipt = await approveTx.wait(1);
      if (!receipt || receipt.status !== 1) throw new Error('approve 트랜잭션이 실패했습니다.');
    } else {
      var approveTxOld = null;
    }
  }

  async function executeSwap(q) {
    var c = getChain();
    var signer = await state.provider.getSigner();
    var router = new ethers.Contract(c.router, ROUTER_ABI, signer);
    var deadline = Math.floor(Date.now() / 1000) + DEADLINE_SECONDS;
    var tx;
    var balBefore = tokenBalance(q.to);
    if (!q.from.native) {
      await ensureAllowance(q.from.address, q.from.symbol, state.account, c.router, q.amountIn, signer);
    }
    if (q.from.native) {
      tx = await router.swapExactETHForTokens(q.minOut, q.path, state.account, deadline, { value: q.amountIn });
    } else if (q.to.native) {
      tx = await router.swapExactTokensForETH(q.amountIn, q.minOut, q.path, state.account, deadline);
    } else {
      tx = await router.swapExactTokensForTokens(q.amountIn, q.minOut, q.path, state.account, deadline);
    }
    toast('info', '스왑 트랜잭션 전송됨', '해시 ' + shortHash(tx.hash) + ' · 블록 확인 대기 중…');
    var receipt = await tx.wait(1);
    if (!receipt || receipt.status !== 1) throw new Error('스왑 트랜잭션이 리버트되었습니다.');
    toast('success', '스왑 완료', q.from.symbol + ' → ' + q.to.symbol + ' 스왑이 온체인에서 확인되었습니다.', {
      url: explorerBase(q.chainKey) + '/tx/' + tx.hash,
      text: 'BscScan에서 트랜잭션 보기 ↗'
    });
    $('swap-from-amount').value = '';
    await refreshAll();
  }

  // ---------------------------------------------------------------------------
  // Liquidity
  // ---------------------------------------------------------------------------
  function renderLiquidityUI() {
    var c = getChain();
    var bbdl = bbdlToken();
    var quote = getLiqQuoteToken();
    if (!c || !bbdl || !quote) return;
    var piMissing = quote.isPi && !quote.address;
    setPiBoxVisible('pi-liq', piMissing);
    var qSym = quote.symbol;
    $('liq-quote-label').textContent = qSym + ' 예치 수량';
    $('liq-quote-symbol').textContent = qSym;

    function balLabel(token) {
      if (token.isPi && !token.address) return 'PI 주소 미연결';
      if (!isOnchainConnected()) return '잔액 — (지갑 연결 필요)';
      if (token.isBbdl && !token.address) return 'BBDL 미연결';
      var b = tokenBalance(token);
      if (b === null) return '잔액 —';
      return '잔액 ' + formatTokenAmount(b, token.decimals, 5) + ' ' + token.symbol;
    }
    $('liq-bbdl-balance').textContent = balLabel(bbdl);
    $('liq-quote-balance').textContent = balLabel(quote);

    var amountA = parseAmount($('liq-bbdl-amount').value, 18);
    var amountB = parseAmount($('liq-quote-amount').value, quote.decimals);
    var method = quote.native ? 'addLiquidityETH' : 'addLiquidity';

    if (amountA && amountB) {
      var minA = applySlippage(amountA, state.slippagePct);
      var minB = applySlippage(amountB, state.slippagePct);
      var suffix = isOnchainConnected() ? '' : ' (예시)';
      $('liq-min-amounts').textContent = formatTokenAmount(minA, 18, 6) + ' BBDL / ' + formatTokenAmount(minB, quote.decimals, 6) + ' ' + qSym + suffix;
      $('liq-method').textContent = method + (quote.native ? ' (PancakeSwap V2 Router)' : ' (PancakeSwap V2 Router)');
    } else {
      $('liq-min-amounts').textContent = '—';
      $('liq-method').textContent = method;
    }

    var notice = $('liq-notice');
    if (piMissing) {
      notice.hidden = true;
      notice.textContent = '';
    } else if (!c.bbdl_token || !c.router) {
      notice.hidden = false;
      notice.textContent = '컨트랙트 배포 후 주소 연결 필요 — BBDL 토큰·라우터 주소가 연결되면 실제 addLiquidityETH / addLiquidity 트랜잭션이 활성화됩니다. 현재 입력값은 화면 확인용입니다.';
    } else if (quote.isBbdl) {
      notice.hidden = false;
      notice.textContent = 'BBDL과 다른 토큰을 선택하세요.';
    } else {
      notice.hidden = true;
      notice.textContent = '';
    }

    var btn = $('liq-submit');
    if (isWrongNetwork()) {
      btn.disabled = false; btn.textContent = 'BSC 네트워크로 전환';
    } else if (!state.connected) {
      btn.disabled = false; btn.textContent = '지갑 연결하고 유동성 공급';
    } else if (piMissing) {
      btn.disabled = true; btn.textContent = 'PI 컨트랙트 주소 연결 필요';
    } else if (!c.bbdl_token || !c.router) {
      btn.disabled = true; btn.textContent = '컨트랙트 배포 후 주소 연결 필요';
    } else if (!bbdl.address) {
      btn.disabled = true; btn.textContent = 'BBDL 토큰 미연결';
    } else if (!amountA || !amountB) {
      btn.disabled = true; btn.textContent = '두 수량을 모두 입력하세요';
    } else {
      var balA = tokenBalance(bbdl);
      var balB = tokenBalance(quote);
      if ((balA !== null && amountA > balA) || (balB !== null && amountB > balB)) {
        btn.disabled = true; btn.textContent = '잔액 부족';
      } else {
        btn.disabled = false; btn.textContent = '유동성 공급 ' + method;
      }
    }
  }

  async function openLiquidityReview() {
    if (!isOnchainConnected()) return;
    var c = getChain();
    var bbdl = bbdlToken();
    var quote = getLiqQuoteToken();
    var amountA = parseAmount($('liq-bbdl-amount').value, 18);
    var amountB = parseAmount($('liq-quote-amount').value, quote.decimals);
    if (!amountA || !amountB || !bbdl.address || !c.router) return;
    var minA = applySlippage(amountA, state.slippagePct);
    var minB = applySlippage(amountB, state.slippagePct);
    var deadlineMs = Date.now() + DEADLINE_SECONDS * 1000;
    var method = quote.native ? 'addLiquidityETH' : 'addLiquidity';
    var rows = [
      ['작업', '유동성 공급 (BBDL / ' + quote.symbol + ')'],
      ['실행 함수', method],
      ['네트워크', c.name + ' (Chain ID ' + state.chainId + ')'],
      ['지갑', state.account],
      ['BBDL 예치', formatTokenAmount(amountA, 18, 8) + ' BBDL (최소 ' + formatTokenAmount(minA, 18, 8) + ')'],
      [quote.symbol + ' 예치', formatTokenAmount(amountB, quote.decimals, 8) + ' ' + quote.symbol + ' (최소 ' + formatTokenAmount(minB, quote.decimals, 8) + ')'],
      ['슬리피지 한도', state.slippagePct + '%'],
      ['트랜잭션 마감 (deadline)', formatLocalTime(deadlineMs) + ' (약 20분 후)'],
      ['라우터 컨트랙트', c.router],
      ['승인 대상 토큰', 'BBDL ' + bbdl.address + (quote.native ? '' : ' / ' + quote.symbol + ' ' + quote.address)]
    ];
    // 시장 비율 미리보기 (풀 예약 비율은 온체인에서만 확정)
    openTxModal({
      title: '유동성 공급 트랜잭션 확인',
      lead: method + ' 호출로 유동성을 공급하고 LP 토큰을 받습니다.',
      rows: rows,
      warning: '유동성 공급은 비영구 손실 위험이 있으며, LP 토큰은 별도 락업을 권장합니다. BBDL과 상대 토큰의 비율이 시장 가격과 크게 다르면 손실이 발생할 수 있습니다. 공식 도메인(' + OFFICIAL_HOST + ')인지 확인하세요.',
      confirmLabel: '유동성 공급 서명하기',
      onConfirm: async function () {
        var signer = await state.provider.getSigner();
        var router = new ethers.Contract(c.router, ROUTER_ABI, signer);
        await ensureAllowance(bbdl.address, 'BBDL', state.account, c.router, amountA, signer);
        var tx;
        if (quote.native) {
          tx = await router.addLiquidityETH(bbdl.address, amountA, minA, minB, state.account, Math.floor(Date.now() / 1000) + DEADLINE_SECONDS, { value: amountB });
        } else {
          await ensureAllowance(quote.address, quote.symbol, state.account, c.router, amountB, signer);
          tx = await router.addLiquidity(bbdl.address, quote.address, amountA, amountB, minA, minB, state.account, Math.floor(Date.now() / 1000) + DEADLINE_SECONDS);
        }
        toast('info', '유동성 공급 트랜잭션 전송됨', '해시 ' + shortHash(tx.hash) + ' · 블록 확인 대기 중…');
        var receipt = await tx.wait(1);
        if (!receipt || receipt.status !== 1) throw new Error('유동성 공급 트랜잭션이 리버트되었습니다.');
        toast('success', '유동성 공급 완료', 'BBDL / ' + quote.symbol + ' 유동성이 추가되었습니다.', {
          url: explorerBase(state.chainKey) + '/tx/' + tx.hash,
          text: 'BscScan에서 트랜잭션 보기 ↗'
        });
        await refreshAll();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Staking
  // ---------------------------------------------------------------------------
  function renderStakingUI() {
    var c = getChain();
    var configured = !!c.staking_pool;
    var s = state.staking; // connected on-chain snapshot (or {error})
    var ss = (state.stats && state.stats.staking && state.stats.staking.configured) ? state.stats.staking : null;
    var notice = $('staking-notice');
    var messages = [];

    if (!configured) {
      $('staking-stat-token').textContent = '—';
      $('staking-stat-total').textContent = '—';
      $('staking-stat-rate').textContent = '—';
      $('staking-stat-mine').textContent = '—';
      $('staking-stat-earned').textContent = '—';
      $('staking-stat-period').textContent = '—';
      messages.push('스테이킹 풀 컨트랙트가 아직 연결되지 않았습니다. BBDLStakingPool 배포 후 BBDL_STAKING_POOL_ADDRESS를 설정하면 예치·출금·보상 수령이 활성화됩니다. 아래 입력값은 UI 프리뷰입니다.');
    } else if (s && s.error) {
      messages.push('스테이킹 풀 온체인 조회 실패: ' + s.error);
    } else if (isOnchainConnected() && s) {
      $('staking-stat-token').textContent = s.stakedSymbol + ' (' + shortAddr(s.stakingTokenAddr) + ')';
      $('staking-stat-total').textContent = formatTokenAmount(s.totalStaked, s.stakedDecimals, 4) + ' ' + s.stakedSymbol;
      $('staking-stat-rate').textContent = formatTokenAmount(s.rewardRate * 86400n, 18, 4) + ' BBDL';
      $('staking-stat-mine').textContent = formatTokenAmount(s.myStaked, s.stakedDecimals, 4) + ' ' + s.stakedSymbol;
      $('staking-stat-earned').textContent = formatTokenAmount(s.myEarned, 18, 4) + ' BBDL';
      $('staking-stat-period').textContent = formatEpoch(s.periodFinish);
      if (s.paused === true) messages.push('관리자에 의해 스테이킹 풀이 일시 정지되었습니다. 신규 예치·보상 수령은 중지되지만 출금·긴급 출금은 가능합니다.');
      var nowTs = Math.floor(Date.now() / 1000);
      if (s.periodFinish && Number(s.periodFinish) < nowTs) messages.push('보상 기간이 종료되었습니다. 남은 보상은 없으며 원금 출금과 기존 보상 수령은 계속 가능합니다.');
    } else if (ss) {
      $('staking-stat-token').textContent = (ss.staking_token ? ss.staking_token.symbol : '—') + (ss.staking_token ? ' (' + shortAddr(ss.staking_token.address) + ')' : '');
      $('staking-stat-total').textContent = formatDecimalString(ss.total_staked, 4) + ' ' + (ss.staking_token ? ss.staking_token.symbol : '');
      $('staking-stat-rate').textContent = formatDecimalString(ss.reward_rate_per_day, 4) + ' BBDL';
      $('staking-stat-mine').textContent = '— (지갑 연결 필요)';
      $('staking-stat-earned').textContent = '— (지갑 연결 필요)';
      $('staking-stat-period').textContent = formatEpoch(ss.period_finish);
      if (!state.connected) messages.push('지갑을 연결하면 내 예치량과 수령 가능 보상을 온체인에서 실시간으로 조회합니다.');
    } else if (state.stats && state.stats.error) {
      messages.push('스테이킹 풀 조회 실패: ' + state.stats.error);
    } else {
      messages.push('스테이킹 풀 정보를 불러오는 중입니다.');
    }
    if (isWrongNetwork()) messages.push('지원하지 않는 네트워크입니다. BSC 메인넷(56) 또는 테스트넷(97)으로 전환하세요.');

    if (messages.length) {
      notice.hidden = false;
      notice.textContent = messages.join(' ');
    } else {
      notice.hidden = true;
      notice.textContent = '';
    }

    var badge = $('staking-mode-badge');
    if (!configured) {
      badge.className = 'badge badge-muted'; badge.textContent = '미연결 · 프리뷰';
    } else if (isOnchainConnected() && s && s.paused === true) {
      badge.className = 'badge badge-red'; badge.textContent = '긴급 정지됨 (Pausable)';
    } else {
      badge.className = 'badge badge-green';
      badge.textContent = isOnchainConnected() ? '온체인 모드' : '온체인 모드 · 지갑 연결 후 활성';
    }

    updateStakingButtons();
  }

  function updateStakingButtons() {
    var c = getChain();
    var configured = !!c.staking_pool;
    var s = isOnchainConnected() && state.staking && !state.staking.error ? state.staking : null;
    var stakeBtn = $('stake-submit');
    var withdrawBtn = $('withdraw-submit');
    var claimBtn = $('claim-submit');
    var exitBtn = $('exit-submit');
    var emergencyBtn = $('emergency-submit');
    var all = [stakeBtn, withdrawBtn, claimBtn, exitBtn, emergencyBtn];

    if (!configured) {
      all.forEach(function (b) { b.disabled = true; });
      stakeBtn.textContent = '승인 후 예치 (미연결)';
      withdrawBtn.textContent = '출금 (미연결)';
      claimBtn.innerHTML = '보상 수령 <span class="hint">claimReward()</span>';
      exitBtn.innerHTML = '원금+보상 출금 <span class="hint">exit()</span>';
      emergencyBtn.innerHTML = '긴급 출금 <span class="hint">emergencyWithdraw() · 보상 포기</span>';
      return;
    }
    if (isWrongNetwork()) {
      all.forEach(function (b) { b.disabled = false; b.textContent = 'BSC로 전환'; });
      claimBtn.innerHTML = '보상 수령 <span class="hint">claimReward()</span>';
      exitBtn.innerHTML = '원금+보상 출금 <span class="hint">exit()</span>';
      emergencyBtn.innerHTML = '긴급 출금 <span class="hint">emergencyWithdraw() · 보상 포기</span>';
      return;
    }
    if (!state.connected) {
      all.forEach(function (b) { b.disabled = false; });
      stakeBtn.textContent = '지갑 연결하고 예치';
      withdrawBtn.textContent = '지갑 연결하고 출금';
      claimBtn.innerHTML = '지갑 연결하고 보상 수령';
      exitBtn.innerHTML = '지갑 연결하고 원금+보상 출금';
      emergencyBtn.innerHTML = '지갑 연결하고 긴급 출금';
      return;
    }
    if (!s) {
      all.forEach(function (b) { b.disabled = true; });
      stakeBtn.textContent = '스테이킹 정보 조회 중…';
      return;
    }

    var paused = s.paused === true;
    var stakeAmt = parseAmount($('stake-amount').value, s.stakedDecimals);
    if (paused) {
      stakeBtn.disabled = true; stakeBtn.textContent = '긴급 정지 중 (예치 중지)';
    } else if (!stakeAmt) {
      stakeBtn.disabled = true; stakeBtn.textContent = '예치할 수량을 입력하세요';
    } else if (s.walletBalance !== null && stakeAmt > s.walletBalance) {
      stakeBtn.disabled = true; stakeBtn.textContent = '잔액 부족';
    } else if (s.allowance !== null && s.allowance < stakeAmt) {
      stakeBtn.disabled = false; stakeBtn.textContent = '승인 후 예치 (' + s.stakedSymbol + ')';
    } else {
      stakeBtn.disabled = false; stakeBtn.textContent = '예치 (' + s.stakedSymbol + ')';
    }

    var wdAmt = parseAmount($('withdraw-amount').value, s.stakedDecimals);
    if (!wdAmt) {
      withdrawBtn.disabled = true; withdrawBtn.textContent = '출금할 수량을 입력하세요';
    } else if (wdAmt > s.myStaked) {
      withdrawBtn.disabled = true; withdrawBtn.textContent = '예치 잔액 부족';
    } else {
      withdrawBtn.disabled = false; withdrawBtn.textContent = '출금 (' + formatTokenAmount(wdAmt, s.stakedDecimals, 4) + ' ' + s.stakedSymbol + ')';
    }

    claimBtn.disabled = paused || s.myEarned <= 0n;
    claimBtn.innerHTML = '보상 수령 <span class="hint">claimReward()</span>' + (s.myEarned > 0n ? ' · ' + formatTokenAmount(s.myEarned, 18, 4) + ' BBDL' : '');
    exitBtn.disabled = s.myStaked <= 0n && s.myEarned <= 0n;
    exitBtn.innerHTML = '원금+보상 출금 <span class="hint">exit()</span>';
    emergencyBtn.disabled = s.myStaked <= 0n;
    emergencyBtn.innerHTML = '긴급 출금 <span class="hint">emergencyWithdraw() · 보상 포기</span>';
  }

  function stakeReviewAction(kind) {
    if (isWrongNetwork()) { switchNetwork(56); return; }
    if (!state.connected) { connectWallet(); return; }
    var c = getChain();
    if (!c.staking_pool || !state.staking || state.staking.error) return;
    var s = state.staking;
    var baseRows = [
      ['네트워크', c.name + ' (Chain ID ' + state.chainId + ')'],
      ['지갑', state.account],
      ['스테이킹 풀 컨트랙트', c.staking_pool]
    ];
    var deadlineMs = Date.now() + DEADLINE_SECONDS * 1000;

    if (kind === 'stake') {
      var amt = parseAmount($('stake-amount').value, s.stakedDecimals);
      if (!amt) return;
      var needApprove = s.allowance !== null && s.allowance < amt;
      openTxModal({
        title: '스테이킹 예치 확인',
        lead: needApprove ? '스테이킹 토큰 승인 후 stake(amount)를 호출합니다. (MetaMask 서명 2회)' : 'stake(amount)를 호출해 예치합니다.',
        rows: baseRows.concat([
          ['예치 자산', s.stakedSymbol + ' (' + s.stakingTokenAddr + ')'],
          ['예치 수량', formatTokenAmount(amt, s.stakedDecimals, 8) + ' ' + s.stakedSymbol],
          ['보상 토큰', 'BBDL (' + s.rewardTokenAddr + ')'],
          ['예상 일일 보상', formatTokenAmount(s.rewardRate * 86400n, 18, 4) + ' BBDL (풀 전체 기준)']
        ]),
        warning: '예치 자산은 BBDLStakingPool 컨트랙트에 잠깁니다. 이 컨트랙트는 제3자 감사를 받지 않았으므로 감당 가능한 금액만 예치하세요.',
        confirmLabel: needApprove ? '승인 + 예치 서명하기' : '예치 서명하기',
        onConfirm: async function () {
          var signer = await state.provider.getSigner();
          await ensureAllowance(s.stakingTokenAddr, s.stakedSymbol, state.account, c.staking_pool, amt, signer);
          var pool = new ethers.Contract(c.staking_pool, POOL_ABI, signer);
          var tx = await pool.stake(amt);
          toast('info', '예치 트랜잭션 전송됨', '해시 ' + shortHash(tx.hash) + ' · 블록 확인 대기 중…');
          var receipt = await tx.wait(1);
          if (!receipt || receipt.status !== 1) throw new Error('예치 트랜잭션이 리버트되었습니다.');
          toast('success', '예치 완료', formatTokenAmount(amt, s.stakedDecimals, 6) + ' ' + s.stakedSymbol + '을(를) 예치했습니다.', {
            url: explorerBase(state.chainKey) + '/tx/' + tx.hash, text: 'BscScan에서 트랜잭션 보기 ↗'
          });
          $('stake-amount').value = '';
          await refreshAll();
        }
      });
    } else if (kind === 'withdraw') {
      var wAmt = parseAmount($('withdraw-amount').value, s.stakedDecimals);
      if (!wAmt) return;
      openTxModal({
        title: '스테이킹 출금 확인',
        lead: 'withdraw(amount)를 호출해 예치 원금을 출금합니다. 미수령 보상은 그대로 유지됩니다.',
        rows: baseRows.concat([
          ['출금 수량', formatTokenAmount(wAmt, s.stakedDecimals, 8) + ' ' + s.stakedSymbol],
          ['내 남은 예치량', formatTokenAmount(s.myStaked - wAmt, s.stakedDecimals, 8) + ' ' + s.stakedSymbol]
        ]),
        warning: '출금 후에도 누적된 BBDL 보상은 claimReward()로 수령할 수 있습니다.',
        confirmLabel: '출금 서명하기',
        onConfirm: async function () {
          var signer = await state.provider.getSigner();
          var pool = new ethers.Contract(c.staking_pool, POOL_ABI, signer);
          var tx = await pool.withdraw(wAmt);
          toast('info', '출금 트랜잭션 전송됨', '해시 ' + shortHash(tx.hash) + ' · 블록 확인 대기 중…');
          var receipt = await tx.wait(1);
          if (!receipt || receipt.status !== 1) throw new Error('출금 트랜잭션이 리버트되었습니다.');
          toast('success', '출금 완료', formatTokenAmount(wAmt, s.stakedDecimals, 6) + ' ' + s.stakedSymbol + '이(가) 지갑으로 돌아왔습니다.', {
            url: explorerBase(state.chainKey) + '/tx/' + tx.hash, text: 'BscScan에서 트랜잭션 보기 ↗'
          });
          $('withdraw-amount').value = '';
          await refreshAll();
        }
      });
    } else if (kind === 'claim') {
      openTxModal({
        title: '보상 수령 확인',
        lead: 'claimReward()를 호출해 누적된 BBDL 보상을 수령합니다.',
        rows: baseRows.concat([
          ['수령 가능 보상', formatTokenAmount(s.myEarned, 18, 8) + ' BBDL'],
          ['보상 토큰', 'BBDL (' + s.rewardTokenAddr + ')']
        ]),
        warning: '보상은 트랜잭션이 블록에 포함되는 시점의 earned(지갑) 값으로 지급됩니다. 공식 도메인인지 확인하세요.',
        confirmLabel: '보상 수령 서명하기',
        onConfirm: async function () {
          var signer = await state.provider.getSigner();
          var pool = new ethers.Contract(c.staking_pool, POOL_ABI, signer);
          var tx = await pool.claimReward();
          toast('info', '보상 수령 트랜잭션 전송됨', '해시 ' + shortHash(tx.hash) + ' · 블록 확인 대기 중…');
          var receipt = await tx.wait(1);
          if (!receipt || receipt.status !== 1) throw new Error('보상 수령 트랜잭션이 리버트되었습니다.');
          toast('success', '보상 수령 완료', 'BBDL 보상이 지갑으로 지급되었습니다.', {
            url: explorerBase(state.chainKey) + '/tx/' + tx.hash, text: 'BscScan에서 트랜잭션 보기 ↗'
          });
          await refreshAll();
        }
      });
    } else if (kind === 'exit') {
      openTxModal({
        title: '원금 + 보상 출금 확인',
        lead: 'exit()를 호출해 예치 원금 전액과 누적 보상을 함께 출금합니다.',
        rows: baseRows.concat([
          ['출금 원금', formatTokenAmount(s.myStaked, s.stakedDecimals, 8) + ' ' + s.stakedSymbol],
          ['수령 보상', formatTokenAmount(s.myEarned, 18, 8) + ' BBDL']
        ]),
        warning: '예치 전액이 출금됩니다. 계속 스테이킹하려면 예치를 다시 진행해야 합니다.',
        confirmLabel: 'exit() 서명하기',
        onConfirm: async function () {
          var signer = await state.provider.getSigner();
          var pool = new ethers.Contract(c.staking_pool, POOL_ABI, signer);
          var tx = await pool.exit();
          toast('info', 'exit 트랜잭션 전송됨', '해시 ' + shortHash(tx.hash) + ' · 블록 확인 대기 중…');
          var receipt = await tx.wait(1);
          if (!receipt || receipt.status !== 1) throw new Error('exit 트랜잭션이 리버트되었습니다.');
          toast('success', '출금 완료', '원금과 보상이 모두 지갑으로 지급되었습니다.', {
            url: explorerBase(state.chainKey) + '/tx/' + tx.hash, text: 'BscScan에서 트랜잭션 보기 ↗'
          });
          await refreshAll();
        }
      });
    } else if (kind === 'emergency') {
      openTxModal({
        title: '긴급 출금 확인',
        lead: 'emergencyWithdraw()를 호출해 미수령 보상을 모두 포기하고 원금 전액만 출금합니다.',
        rows: baseRows.concat([
          ['출금 원금', formatTokenAmount(s.myStaked, s.stakedDecimals, 8) + ' ' + s.stakedSymbol],
          ['포기되는 보상', formatTokenAmount(s.myEarned, 18, 8) + ' BBDL']
        ]),
        warning: '긴급 출금은 수령하지 않은 보상을 0으로 정리하며 다시 청구할 수 없습니다. 이 작업은 되돌릴 수 없습니다.',
        confirmLabel: '긴급 출금 서명하기',
        onConfirm: async function () {
          var signer = await state.provider.getSigner();
          var pool = new ethers.Contract(c.staking_pool, POOL_ABI, signer);
          var tx = await pool.emergencyWithdraw();
          toast('info', '긴급 출금 트랜잭션 전송됨', '해시 ' + shortHash(tx.hash) + ' · 블록 확인 대기 중…');
          var receipt = await tx.wait(1);
          if (!receipt || receipt.status !== 1) throw new Error('긴급 출금 트랜잭션이 리버트되었습니다.');
          toast('success', '긴급 출금 완료', '예치 원금이 지갑으로 돌아왔습니다.', {
            url: explorerBase(state.chainKey) + '/tx/' + tx.hash, text: 'BscScan에서 트랜잭션 보기 ↗'
          });
          await refreshAll();
        }
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Burn
  // ---------------------------------------------------------------------------
  function loadBurnHistory() {
    try {
      var raw = localStorage.getItem(BURN_HISTORY_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function saveBurnRecord(rec) {
    try {
      var arr = loadBurnHistory();
      arr.unshift(rec);
      localStorage.setItem(BURN_HISTORY_KEY, JSON.stringify(arr.slice(0, 30)));
    } catch (e) { /* ignore */ }
  }

  function renderBurnHistory() {
    var list = $('burn-history');
    var empty = $('burn-history-empty');
    list.textContent = '';
    var chainId = state.connected && isSupportedChain() ? state.chainId : Number(state.chainKey);
    var arr = loadBurnHistory().filter(function (r) { return String(r.chainId) === String(chainId); });
    if (!arr.length) {
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    arr.forEach(function (r) {
      var li = document.createElement('li');
      li.className = 'history-item';
      var left = document.createElement('span');
      left.textContent = formatDecimalString(r.amount, 6) + ' BBDL · ' + new Date(r.ts).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
      li.appendChild(left);
      var a = document.createElement('a');
      a.href = explorerBase(r.chainId) + '/tx/' + r.hash;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = shortHash(r.hash) + ' ↗';
      li.appendChild(a);
      list.appendChild(li);
    });
  }

  function renderBurnUI() {
    var c = getChain();
    var configured = !!c.bbdl_token;
    var notice = $('burn-notice');
    var messages = [];

    $('burn-total-supply').textContent = state.burn.totalSupply !== null && state.burn.totalSupply !== undefined
      ? formatTokenAmount(state.burn.totalSupply, 18, 2) + ' BBDL' : '—';
    $('burn-max-supply').textContent = state.burn.maxSupply !== null && state.burn.maxSupply !== undefined
      ? formatTokenAmount(state.burn.maxSupply, 18, 0) + ' BBDL' : '—';
    if (state.burn.totalSupply !== null && state.burn.maxSupply !== null) {
      var burned = state.burn.maxSupply - state.burn.totalSupply;
      $('burn-burned').textContent = (burned >= 0n ? formatTokenAmount(burned, 18, 2) : '—') + ' BBDL';
    } else {
      $('burn-burned').textContent = '—';
    }
    var bbdlBal = isOnchainConnected() ? tokenBalance(bbdlToken()) : null;
    $('burn-wallet-balance').textContent = isOnchainConnected() && bbdlBal !== null ? formatTokenAmount(bbdlBal, 18, 4) + ' BBDL' : '—';

    if (!configured) {
      messages.push('BBDL 토큰 컨트랙트가 아직 연결되지 않았습니다. 컨트랙트 배포 후 BBDL_TOKEN_ADDRESS를 설정하면 실시간 totalSupply 조회와 burn(amount) 소각이 활성화됩니다.');
    } else if (state.burn.error) {
      messages.push('온체인 totalSupply 조회 실패: ' + state.burn.error);
    } else if (!isOnchainConnected()) {
      messages.push('지갑을 연결하면 BBDL 잔액과 totalSupply를 온체인에서 직접 조회합니다.');
    }
    if (isWrongNetwork()) messages.push('지원하지 않는 네트워크입니다. BSC 메인넷(56) 또는 테스트넷(97)으로 전환하세요.');
    if (messages.length) {
      notice.hidden = false;
      notice.textContent = messages.join(' ');
    } else {
      notice.hidden = true;
      notice.textContent = '';
    }

    var badge = $('burn-mode-badge');
    if (!configured) {
      badge.className = 'badge badge-muted'; badge.textContent = '미연결 · 프리뷰';
    } else {
      badge.className = 'badge badge-green';
      badge.textContent = isOnchainConnected() ? '온체인 모드' : '온체인 모드 · 지갑 연결 후 활성';
    }

    var link = $('burnscan-link');
    if (configured) {
      link.hidden = false;
      link.href = c.explorer + '/token/' + c.bbdl_token;
      link.textContent = 'BscScan에서 BBDL 토큰·소각 내역 보기 ↗';
    } else {
      link.hidden = true;
      link.removeAttribute('href');
    }
    renderBurnHistory();
    updateBurnButton();
  }

  function updateBurnButton() {
    var c = getChain();
    var btn = $('burn-submit');
    if (isWrongNetwork()) {
      btn.disabled = false; btn.textContent = 'BSC 네트워크로 전환'; return;
    }
    if (!state.connected) {
      btn.disabled = false; btn.textContent = '지갑 연결하고 소각'; return;
    }
    if (!c.bbdl_token) {
      btn.disabled = true; btn.textContent = '컨트랙트 배포 후 주소 연결 필요'; return;
    }
    var amt = parseAmount($('burn-amount').value, 18);
    if (!amt) {
      btn.disabled = true; btn.textContent = '소각할 BBDL 수량을 입력하세요'; return;
    }
    var bal = tokenBalance(bbdlToken());
    if (bal !== null && amt > bal) {
      btn.disabled = true; btn.textContent = 'BBDL 잔액 부족'; return;
    }
    btn.disabled = false;
    btn.textContent = 'BBDL ' + formatTokenAmount(amt, 18, 6) + ' 소각';
  }

  function openBurnReview() {
    if (!isOnchainConnected()) return;
    var c = getChain();
    var amt = parseAmount($('burn-amount').value, 18);
    if (!amt || !c.bbdl_token) return;
    var after = state.burn.totalSupply !== null && state.burn.totalSupply !== undefined && state.burn.totalSupply >= amt
      ? formatTokenAmount(state.burn.totalSupply - amt, 18, 2) + ' BBDL' : '—';
    openTxModal({
      title: 'BBDL 소각 트랜잭션 확인',
      lead: 'burn(amount)를 호출해 보유한 BBDL을 영구 소각합니다.',
      rows: [
        ['작업', 'BBDL 소각 (burn)'],
        ['네트워크', c.name + ' (Chain ID ' + state.chainId + ')'],
        ['지갑', state.account],
        ['BBDL 토큰 컨트랙트', c.bbdl_token],
        ['소각 수량', formatTokenAmount(amt, 18, 8) + ' BBDL'],
        ['소각 후 예상 totalSupply', after],
        ['현재 totalSupply', state.burn.totalSupply !== null && state.burn.totalSupply !== undefined ? formatTokenAmount(state.burn.totalSupply, 18, 2) + ' BBDL' : '—']
      ],
      warning: '소각한 BBDL은 영구적으로 회수 불가능하며 totalSupply가 즉시 감소합니다. 이 작업은 되돌릴 수 없습니다. 공식 도메인(' + OFFICIAL_HOST + ')인지 확인하세요.',
      confirmLabel: '소각 서명하기',
      onConfirm: async function () {
        var signer = await state.provider.getSigner();
        var token = new ethers.Contract(c.bbdl_token, ERC20_ABI, signer);
        var tx = await token.burn(amt);
        toast('info', '소각 트랜잭션 전송됨', '해시 ' + shortHash(tx.hash) + ' · 블록 확인 대기 중…');
        var receipt = await tx.wait(1);
        if (!receipt || receipt.status !== 1) throw new Error('소각 트랜잭션이 리버트되었습니다.');
        saveBurnRecord({
          hash: tx.hash,
          amount: ethers.formatUnits(amt, 18),
          chainId: state.chainId,
          ts: Date.now()
        });
        toast('success', 'BBDL 소각 완료', formatTokenAmount(amt, 18, 6) + ' BBDL이 영구 소각되었습니다.', {
          url: explorerBase(state.chainKey) + '/tx/' + tx.hash, text: 'BscScan에서 트랜잭션 보기 ↗'
        });
        $('burn-amount').value = '';
        await refreshAll();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Transaction review modal
  // ---------------------------------------------------------------------------
  function openTxModal(opts) {
    state.txReview = opts;
    $('tx-modal-title').textContent = opts.title || '트랜잭션 확인';
    $('tx-modal-lead').textContent = opts.lead || '';
    $('tx-modal-badge').textContent = opts.badge || '온체인 실행';
    var rowsHost = $('tx-modal-rows');
    rowsHost.textContent = '';
    (opts.rows || []).forEach(function (row) {
      var div = document.createElement('div');
      div.className = 'tx-row';
      var dt = document.createElement('dt');
      dt.textContent = row[0];
      var dd = document.createElement('dd');
      dd.textContent = row[1];
      div.appendChild(dt);
      div.appendChild(dd);
      rowsHost.appendChild(div);
    });
    $('tx-modal-warning').textContent = opts.warning || '';
    $('tx-confirm-check').checked = false;
    var confirmBtn = $('tx-confirm-btn');
    confirmBtn.disabled = true;
    confirmBtn.textContent = opts.confirmLabel || '지갑으로 서명';
    $('tx-modal').hidden = false;
  }

  function closeTxModal() {
    var modal = $('tx-modal');
    if (modal) modal.hidden = true;
    state.txReview = null;
  }

  async function confirmTxModal() {
    if (!state.txReview || state.busy) return;
    if (!$('tx-confirm-check').checked) return;
    var action = state.txReview.onConfirm;
    closeTxModal();
    state.busy = true;
    renderAll();
    try {
      await action();
    } catch (err) {
      handleError(err, '트랜잭션');
    } finally {
      state.busy = false;
      renderAll();
    }
  }

  // ---------------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------------
  function wireEvents() {
    $('wallet-btn').addEventListener('click', connectWallet);
    $('disconnect-btn').addEventListener('click', function () { disconnectWallet(false); });
    $('wallet-modal-close').addEventListener('click', closeWalletModal);
    $('wallet-modal').addEventListener('click', function (e) { if (e.target === $('wallet-modal')) closeWalletModal(); });

    $('network-pill').addEventListener('click', function () {
      if (!state.connected) { connectWallet(); return; }
      if (!isSupportedChain()) { switchNetwork(56); return; }
      switchNetwork(state.chainId === 56 ? 97 : 56);
    });
    $('switch-56').addEventListener('click', function () { switchNetwork(56); });
    $('switch-97').addEventListener('click', function () { switchNetwork(97); });

    // Swap
    $('swap-from-amount').addEventListener('input', scheduleSwapQuote);
    $('swap-from-token').addEventListener('change', function () {
      ensureDistinctTokenSelects('swap-from-token');
      renderSwapBalances();
      updateSwapQuote();
    });
    $('swap-to-token').addEventListener('change', function () {
      ensureDistinctTokenSelects('swap-to-token');
      renderSwapBalances();
      updateSwapQuote();
    });
    $('swap-flip').addEventListener('click', handleSwapFlip);
    $('swap-from-max').addEventListener('click', function () {
      var t = getSwapTokens();
      if (!isOnchainConnected() || !t.from) return;
      var b = tokenBalance(t.from);
      if (b === null) { toast('info', '잔액 없음', '먼저 지갑을 연결하세요.'); return; }
      $('swap-from-amount').value = bigintToInput(b, t.from.decimals);
      updateSwapQuote();
    });
    $('swap-submit').addEventListener('click', function () {
      if (isWrongNetwork()) { switchNetwork(56); return; }
      if (!state.connected) { connectWallet(); return; }
      openSwapReview();
    });

    // Liquidity
    $('liq-quote-token').addEventListener('change', function () {
      state.liqQuoteId = $('liq-quote-token').value;
      renderLiquidityUI();
    });
    ['liq-bbdl-amount', 'liq-quote-amount'].forEach(function (id) {
      $(id).addEventListener('input', renderLiquidityUI);
    });
    $('liq-bbdl-max').addEventListener('click', function () {
      if (!isOnchainConnected()) { connectWallet(); return; }
      var b = tokenBalance(bbdlToken());
      if (b !== null) { $('liq-bbdl-amount').value = bigintToInput(b, 18); renderLiquidityUI(); }
    });
    $('liq-quote-max').addEventListener('click', function () {
      if (!isOnchainConnected()) { connectWallet(); return; }
      var q = getLiqQuoteToken();
      var b = tokenBalance(q);
      if (b !== null) { $('liq-quote-amount').value = bigintToInput(b, q.decimals); renderLiquidityUI(); }
    });
    $('liq-submit').addEventListener('click', function () {
      if (isWrongNetwork()) { switchNetwork(56); return; }
      if (!state.connected) { connectWallet(); return; }
      openLiquidityReview();
    });

    // Staking
    $('stake-amount').addEventListener('input', updateStakingButtons);
    $('withdraw-amount').addEventListener('input', updateStakingButtons);
    $('stake-max').addEventListener('click', function () {
      if (!isOnchainConnected() || !state.staking || state.staking.error) return;
      if (state.staking.walletBalance === null) return;
      $('stake-amount').value = bigintToInput(state.staking.walletBalance, state.staking.stakedDecimals);
      updateStakingButtons();
    });
    $('withdraw-max').addEventListener('click', function () {
      if (!isOnchainConnected() || !state.staking || state.staking.error) return;
      $('withdraw-amount').value = bigintToInput(state.staking.myStaked, state.staking.stakedDecimals);
      updateStakingButtons();
    });
    $('stake-submit').addEventListener('click', function () { stakeReviewAction('stake'); });
    $('withdraw-submit').addEventListener('click', function () { stakeReviewAction('withdraw'); });
    $('claim-submit').addEventListener('click', function () { stakeReviewAction('claim'); });
    $('exit-submit').addEventListener('click', function () { stakeReviewAction('exit'); });
    $('emergency-submit').addEventListener('click', function () { stakeReviewAction('emergency'); });

    // Burn
    $('burn-amount').addEventListener('input', updateBurnButton);
    $('burn-max').addEventListener('click', function () {
      if (!isOnchainConnected()) { connectWallet(); return; }
      var b = tokenBalance(bbdlToken());
      if (b !== null) { $('burn-amount').value = bigintToInput(b, 18); updateBurnButton(); }
    });
    $('burn-submit').addEventListener('click', function () {
      if (isWrongNetwork()) { switchNetwork(56); return; }
      if (!state.connected) { connectWallet(); return; }
      openBurnReview();
    });

    // 코인 등록 (+ Add Token) 모달
    ['swap-add-token-btn', 'liq-add-token-btn', 'staking-add-token-btn'].forEach(function (id) {
      $(id).addEventListener('click', openTokenModal);
    });
    $('token-modal-close').addEventListener('click', closeTokenModal);
    $('token-modal').addEventListener('click', function (e) { if (e.target === $('token-modal')) closeTokenModal(); });
    $('token-lookup-btn').addEventListener('click', runTokenModalLookup);
    $('token-address-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); runTokenModalLookup(); }
    });
    $('token-scam-check').addEventListener('change', updateTokenAddButton);
    $('token-add-btn').addEventListener('click', addPreviewToken);

    // PI (Wrapped BEP-20) 인라인 주소 연결
    ['pi-swap', 'pi-liq'].forEach(function (prefix) {
      $(prefix + '-lookup-btn').addEventListener('click', function () { lookupPiFor(prefix); });
      $(prefix + '-address').addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); lookupPiFor(prefix); }
      });
      $(prefix + '-confirm-check').addEventListener('change', function () {
        $(prefix + '-connect-btn').disabled = !$(prefix + '-confirm-check').checked;
      });
      $(prefix + '-connect-btn').addEventListener('click', function () { connectPiFor(prefix); });
    });

    // Tx modal
    $('tx-confirm-check').addEventListener('change', function () {
      $('tx-confirm-btn').disabled = !$('tx-confirm-check').checked || state.busy;
    });
    $('tx-cancel-btn').addEventListener('click', closeTxModal);
    $('tx-confirm-btn').addEventListener('click', confirmTxModal);
    $('tx-modal').addEventListener('click', function (e) { if (e.target === $('tx-modal')) closeTxModal(); });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (!$('token-modal').hidden) closeTokenModal();
      else if (!$('tx-modal').hidden) closeTxModal();
      else if (!$('wallet-modal').hidden) closeWalletModal();
    });
  }

  // ---------------------------------------------------------------------------
  // PWA Service Worker 등록 (CSP상 인라인 스크립트를 쓸 수 없어 여기서 등록)
  // ---------------------------------------------------------------------------
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (!window.isSecureContext) return;
    try {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () {
        /* 서비스 워커는 오프라인 보조 기능이므로 실패해도 앱 동작에는 영향 없음 */
      });
    } catch (_err) {
      /* noop */
    }
  }

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------
  async function init() {
    registerServiceWorker();
    try {
      state.config = await fetchJson('/api/config');
    } catch (err) {
      showError('설정을 불러오지 못했습니다: ' + errText(err));
      return;
    }
    if (!window.ethers) {
      showError('ethers.js 라이브러리를 불러오지 못했습니다. 네트워크 연결을 확인한 뒤 새로고침하세요.');
      return;
    }
    state.slippagePct = state.config.slippage.default;
    setupTabs();
    setupSlippage();
    wireEvents();
    populateTokenSelects();
    discoverWallets();
    renderSlippageButtons();
    await fetchServerStats();
    await refreshAll();
    document.documentElement.dataset.appReady = '1';

    setTimeout(tryAutoConnect, 200);
    setTimeout(function () { tryAutoConnect(); }, 1200);

    // 주기적 새로고침 (20초)
    setInterval(function () {
      if (document.hidden) return;
      fetchServerStats().then(function () {
        if (isOnchainConnected()) {
          return Promise.all([fetchBalances(), fetchStakingSnapshot(), fetchBurnSupply()]).then(function () {
            renderHeaderAndWallet();
            renderSwapBalances();
            renderStakingUI();
            renderBurnUI();
            updateStakingButtons();
            updateBurnButton();
          });
        }
        renderStakingUI();
        renderBurnUI();
      });
    }, 20000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
