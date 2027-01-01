/* 화면들 */
(function (w) {
  'use strict';

  var V = {};
  var scoreTab = 'ndx';        /* 점수 상세에서 보고 있는 갈래 */
  var crashScale = 'peak';     /* 폭락 상세 차트 눈금 */
  var analogHorizon = 30;      /* 산점도 세로축: 30/90/180 */
  var analogFilter = 'all';    /* 사례 필터 */
  var analogFocus = null;      /* 다른 화면에서 '닮은 날'로 넘어올 때 기준 낙폭 */
  var analogFocusNote = '';
  var journalEditId = null;    /* 매매일지 수정 중인 기록 */
  var journalUnlock = false;   /* 이번 수정에서만 예측 잠금을 푼 상태 */
  var journalHistId = null;    /* 이력 패널을 열어 본 기록 */
  var homeLoadingGauge = false; /* 홈이 프리마켓 값 때문에 매수 지표 자료를 받는 중인지 */
  var journalFocus = null;     /* 일지에서 방금 누른 매매 — 줄을 강조한다 */
  var verifyTradeFocus = null; /* 검증 섹션에서 강조할 매매(일지 ↔ 검증 연결) */
  var journalOnlyBad = false;  /* 원칙 위반 매매만 보기 */
  var journalForeFilter = 'all';  /* 예측 채점 현황 필터 — 'all' | 'wait' | 'done' */
  var journalMarket = 'us';    /* 판단일지 '매매 기록 추가'의 시장 탭 — 미국(달러)/국내(원). 저장 시 기록의 market 이 된다 */
  /* 2026-12-08 — 새 판단 입력은 실전 탭 ③(오늘 판단 남기기)에서 남긴다. 판단일지의 입력 폼은
     수정하거나 수량·체결가까지 적는 매매 기록을 추가할 때만 연다(중복 섹션 정리). */
  var journalNewTrade = false;
  /* 담기 단계의 임시 목록 — 화면 상태로만 둔다(새 저장 키 없음). 판단 저장을 누르기 전에는 아무것도 저장되지 않는다. */
  var journalCart = [];
  var journalCartFor = null;   /* 이 목록이 어느 판단(수정 중 id)의 것인지 — null 이면 새 판단 */
  var verifyOnlyBad = false;

  /* 지금 화면에 붙어 있는 #view 노드 — 라우터가 화면을 다시 그리면 노드가 바뀌므로
     콜백(모달 확인, 비동기 응답) 안에서는 잡아 둔 view 대신 이걸 쓴다. */
  function liveView() { return document.getElementById('view'); }

  /* ------------------------------------------------------------ 산점도 기준 (확정 종가 / 실시간) */
  var AVG_BAND = 3;       /* 기준 낙폭 ±%p — 평균선을 내는 구간 */
  var AVG_MIN_N = 5;      /* 표본이 이보다 적으면 평균을 긋지 않는다 */
  var AVG_COLOR = '#3fd0c0';

  /* 매수 지표 화면과 같은 설정(localStorage 'basis')을 따른다 */
  function basisMode() {
    try { if (w.Basis && Basis.get) return Basis.get(); } catch (e) {}
    return S.get('basis', 'close') === 'live' ? 'live' : 'close';
  }
  function setBasisMode(v) {
    var want = v === 'live' ? 'live' : 'close';
    try { if (w.Basis && Basis.set) { Basis.set(want); return; } } catch (e) {}
    S.set('basis', want);
  }

  /* live.json 의 ^NDX 현재 값 — 없으면 null(값을 지어내지 않는다) */
  function ndxLive() {
    var L = (w.Live && Live.data) ? Live.data() : (Data.live || null);
    var s = L && L.symbols ? L.symbols['^NDX'] : null;
    var price = null, at = null, sess = null;
    if (s) {
      price = (s.sessionPrice !== null && s.sessionPrice !== undefined) ? s.sessionPrice : s.last;
      at = s.sessionTimeEt || s.lastTimeEt || s.lastTime || null;
      sess = s.sessionLabel || s.session || null;
    }
    if (price === null || price === undefined) {
      var q = null;
      try { q = (w.Basis && Basis.quote) ? Basis.quote('^NDX') : null; } catch (e) { q = null; }
      if (q && q.price !== null && q.price !== undefined) { price = q.price; at = q.at; sess = q.session; }
    }
    var peak = (Data.analog && Data.analog.now ? Data.analog.now.peak_close : null) ||
      (Data.crashes && Data.crashes.now ? Data.crashes.now.peak_close : null);
    if (price === null || price === undefined || !peak) return null;
    return {
      price: Number(price), dd: (Number(price) / peak - 1) * 100,
      at: at, session: sess, peak: peak, updatedAtKst: (L && L.updatedAtKst) || null
    };
  }

  function idxNum(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  var HOLD_KEY = 'holdings';
  var SET_KEY = 'settings';
  var JOURNAL_KEY = 'journal';
  var VERIFY_KEY = 'verify';
  var PRIN_KEY = 'principles';

  /* 개인 화면 잠금(2026-12-06 무아 님) — 로그인한 본인에게만 개인 데이터를 그린다.
     로그인 서버(auth-config)가 비어 있으면 로그인 자체가 불가능하므로 예전처럼 연다.
     저장값은 건드리지 않는다 — 로그아웃해도 지우지 않고 화면에서만 거둔다. */
  function authConfigured() { return !!(w.Auth && w.Auth.configured && w.Auth.configured()); }
  function signedIn() { return !authConfigured() || !!(w.Auth && w.Auth.signedIn && w.Auth.signedIn()); }
  function loginGateHtml(msg) {
    return (w.Auth && w.Auth.gate) ? w.Auth.gate(msg) : '<p class="note">로그인이 필요합니다.</p>';
  }

  /* ------------------------------------------------------------ 저장소 */
  function holdings() { return S.get(HOLD_KEY, []); }
  function settings() { return S.get(SET_KEY, { total: 0, band: 5 }); }

  /* ------------------------------------------------------------ 시장별 저장소 (미국장·국장) */
  var MKT_LABEL = { us: '미국장', kr: '국장' };
  var MKT_CUR = { us: 'USD', kr: 'KRW' };
  var MKT_UNIT = { us: '달러', kr: '원' };
  var REB_TAB = 'rebal.market';
  var MKT_OK = { us: 1, kr: 1 };

  function rebMarket() { var m = S.get(REB_TAB, 'us'); return MKT_OK[m] ? m : 'us'; }
  function mktHoldKey(m) { return 'holdings.' + (m === 'kr' ? 'kr' : 'us'); }
  function mktSetKey(m) { return 'settings.' + (m === 'kr' ? 'kr' : 'us'); }

  /* 예전 한 벌 키(stockrebal.holdings·settings)를 미국장 자리로 한 번만 옮긴다.
     원래 키는 지우지 않는다 — 홈 시세 표·매매일지·도구 탭이 아직 그 키를 읽는다. */
  function migrateMkt() {
    if (S.get('rebal.split', 0)) return;
    if (S.get('holdings.us', null) === null) {
      var old = S.get(HOLD_KEY, null);
      S.set('holdings.us', Object.prototype.toString.call(old) === '[object Array]' ? old : []);
    }
    if (S.get('holdings.kr', null) === null) S.set('holdings.kr', []);
    if (S.get('settings.us', null) === null) {
      var os = S.get(SET_KEY, null);
      S.set('settings.us', (os && typeof os === 'object') ? os : { total: 0, band: 5 });
    }
    if (S.get('settings.kr', null) === null) S.set('settings.kr', { total: 0, band: 5 });
    S.set('rebal.split', 1);
  }

  function mktHoldings(m) {
    migrateMkt();
    var v = S.get(mktHoldKey(m), []);
    return Object.prototype.toString.call(v) === '[object Array]' ? v : [];
  }
  function mktSettings(m) {
    migrateMkt();
    var v = S.get(mktSetKey(m), null);
    if (!v || typeof v !== 'object') v = { total: 0, band: 5 };
    return {
      total: Number(v.total) || 0,
      band: (v.band === undefined || v.band === null || isNaN(v.band)) ? 5 : Number(v.band)
    };
  }
  function saveMktHoldings(m, rows) {
    S.set(mktHoldKey(m), rows);
    if (m !== 'kr') S.set(HOLD_KEY, rows);   /* 예전 키를 읽는 화면과 같은 내용으로 */
  }
  function saveMktSettings(m, st) {
    S.set(mktSetKey(m), st);
    if (m !== 'kr') S.set(SET_KEY, st);
  }
  function marketCalc(m) {
    var st = mktSettings(m);
    return calcHoldings(mktHoldings(m), { total: st.total, band: st.band });
  }
  function isKrSym(sym) { return /^\d{6}$/.test(String(sym || '').trim()); }

  /* 관심 목록 — 증시 탭과 같은 키(watch.us·watch.kr). 라이브러리에 watchAll 이 없어도 동작하게. */
  function watchSymbols() {
    if (w.Mkt && Mkt.watch) {
      var out = [];
      ['us', 'kr'].forEach(function (m) {
        (Mkt.watch(m) || []).forEach(function (x) {
          var s = String((x && x.sym) || x || '').toUpperCase();
          if (s && out.indexOf(s) < 0) out.push(s);
        });
      });
      return out;
    }
    return S.get('watch', []);
  }

  /* ------------------------------------------------------------ 환율 (원/달러) */
  /* 순서: 직접 넣은 값 → data/live.json 의 fx.usdkrw → 마지막으로 받은 값.
     값이 없으면 없는 대로 적고, 원 환산을 하지 않는다(지어내지 않는다). */
  function fxLiveNow() {
    var L = (w.Live && Live.data) ? Live.data() : ((w.Data && Data.live) || null);
    if (L && L.fx && L.fx.usdkrw > 0) {
      return { usdkrw: Number(L.fx.usdkrw), at: L.fx.time || L.updatedAt || null,
        src: L.fx.source || 'data/live.json' };
    }
    if (w.Mkt && Mkt.fx && Mkt.fx() > 0) return { usdkrw: Number(Mkt.fx()), at: null, src: 'data/market.json' };
    return null;
  }
  function stampOf(iso) {
    if (!iso) return '';
    var t = Date.parse(iso);
    if (isNaN(t)) return String(iso);
    var d = new Date(t);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fxNow() {
    var saved = S.get('fx', null);
    if (saved && saved.usdkrw > 0) {
      return { usdkrw: Number(saved.usdkrw), at: saved.at || null, src: '직접 입력', manual: true };
    }
    var live = fxLiveNow();
    if (live) {
      S.set('fx.last', { usdkrw: live.usdkrw, at: live.at });
      return live;
    }
    var last = S.get('fx.last', null);
    if (last && last.usdkrw > 0) {
      return { usdkrw: Number(last.usdkrw), at: last.at || null, src: '마지막으로 받은 값', stale: true };
    }
    return null;
  }

  /* ------------------------------------------------------------ live.json 한 종목 */
  /* 국장은 6자리 코드로도 찾는다(live.json 은 005930.KS 형식으로 담는다). */
  function liveDocNow() {
    return (w.Live && Live.data) ? Live.data() : ((w.Data && Data.live) || null);
  }
  function liveSymEntry(sym) {
    var L = liveDocNow();
    if (!L || !L.symbols) return null;
    var s = String(sym || '').trim().toUpperCase();
    return L.symbols[s] || L.symbols[s + '.KS'] || L.symbols[s + '.KQ'] || null;
  }
  function krLiveInfo(code, suf) {
    var L = liveDocNow();
    if (!L || !L.symbols) return null;
    var e = (suf && L.symbols[code + '.' + suf]) || L.symbols[code + '.KS'] || L.symbols[code + '.KQ'] || L.symbols[code];
    if (!e || e.last === null || e.last === undefined) return null;
    var px = (e.sessionPrice !== null && e.sessionPrice !== undefined) ? e.sessionPrice : e.last;
    return {
      price: px, name: e.name || e.nameKo || '', code: code,
      chg: (e.session === 'regular' && e.sessionChangePct !== null && e.sessionChangePct !== undefined)
        ? e.sessionChangePct : e.changePct,
      at: e.sessionKst || e.lastTimeKst || e.regularCloseKst || null,
      src: e.session === 'regular' ? '국장 정규장' : '마지막 국장 종가',
      live: true
    };
  }

  /* 국장 6자리 코드 → 시세. live.json → 증시 스냅샷 → 브라우저 직접(대개 차단). */
  function krQuote(code, suf) {
    var raw = String(code || '').trim().toUpperCase();
    var m = /^(\d{6})(?:\.(KS|KQ))?$/.exec(raw);
    if (!m) return Promise.resolve(null);
    var c = m[1], s = m[2] || suf || '';
    var live = krLiveInfo(c, s);
    if (live) return Promise.resolve(live);
    function fromSnap() {
      if (!(w.Mkt && Mkt.quote)) return null;
      var q = Mkt.quote(c);
      if (!q || q.regPrice === null || q.regPrice === undefined) return null;
      return { price: q.regPrice, name: q.name || '', code: c, at: (w.Mkt.snap && w.Mkt.snap.generatedAt) || null,
        src: '증시 스냅샷(지연)' };
    }
    var ready = (w.Mkt && Mkt.ready) ? Promise.resolve(true)
      : ((w.Mkt && Mkt.load) ? Mkt.load().catch(function () { return null; }) : Promise.resolve(null));
    return ready.then(fromSnap).then(function (r) {
      if (r) return r;
      return krDirect(c, s);
    });
  }
  function krDirect(code, suf) {
    var order = (suf === 'KQ') ? ['KQ', 'KS'] : ['KS', 'KQ'];
    function one(i) {
      if (i >= order.length) return Promise.resolve(null);
      var sym = code + '.' + order[i];
      return fetch('https://query1.finance.yahoo.com/v8/finance/chart/' + sym + '?range=1d&interval=1d')
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (js) {
          var meta = ((js.chart || {}).result || [{}])[0].meta || {};
          if (!meta.regularMarketPrice) throw new Error('값 없음');
          return { price: meta.regularMarketPrice, name: meta.shortName || '', code: code,
            at: new Date().toISOString(), src: '야후 직접 조회', live: false };
        })
        .catch(function () { return one(i + 1); });
    }
    return one(0);
  }

  function defaultPrinciples() {
    return [
      { id: 'p1', text: '계획한 분할 회차인가' },
      { id: 'p2', text: '손실선을 정했는가' },
      { id: 'p3', text: '특이점 점수와 내 자리가 근거에 적혀 있는가' }
    ];
  }
  function principles() {
    var p = S.get(PRIN_KEY, null);
    if (!p || !p.length) { p = defaultPrinciples(); S.set(PRIN_KEY, p); }
    return p;
  }
  function journal() { return S.get(JOURNAL_KEY, []); }

  /* ------------------------------------------------------------ LIFE PUNCH CARD · 평생 20번의 기회
   * 기록 탭 맨 위(2026-12-05 무아 님 — 기록을 쓰면서 판단하는 그 자리).
   * 제목은 무아 님이 준 문구 그대로 LIFE PUNCH CARD · LIMITED MAJOR DECISIONS IN LIFE.
   * · 칸 수는 매매일지에서 매번 다시 센다. 별도 카운터를 저장하지 않는다.
   * · 한 칸 = 한 종목(하나의 판단). 원칙을 모두 통과한 매수로 처음 담은 종목이 1칸을 갖고,
   *   같은 종목을 며칠에 걸쳐 나눠 사도 같은 칸에 머문다. 매도·미통과만 있는 종목은 세지 않는다.
   *   (principles.pass 는 checked === total && total > 0 일 때만 true 다)
   * · 기록이 없어도 카드는 늘 그린다(2026-12-06 무아 님 — "거래가 없으면 왜 안 보이겠어?").
   *   빈 상태 = 20칸 모두 눌린 자국, 남은 기회 20/20. 로그인·비로그인 구분 없이 같은 화면.
   * · 20칸이 다 차면 그대로 잠긴다(0/20·호박색). 칸을 되돌리는 버튼·초기화는 두지 않는다.
   * · 기록을 지우거나 고치면 저장된 값이 없으니 다음에 이 화면을 그릴 때 그대로 줄어든다.
   * · 매매 금액·수량·종목명은 적지 않는다. 칸과 남은 기회만 보인다.
   */
  var PUNCH_MAX = 20;
  /* 펀치카드는 **한 칸 = 한 판단** 이다(2026-12-06 무아 님 확정).
     기록 탭 '거래 추가'에서 한 번 저장한 것이 판단 한 건 — 그 판단에 종목이 몇 개 들었든 한 칸이다.
     같은 판단으로 저장된 기록들은 grp(판단 묶음 ID) 하나를 같이 갖고, 칸은 그 묶음을 한 번만 센다.
     grp 가 없는 예전 기록은 각각 1판단으로 본다(자동 이관 없음).
     원칙을 모두 통과한 '매수' 판단만 칸을 갖고, 매도·미통과 판단은 세지 않는다.
     칸 날짜는 그 판단의 거래일, 번호는 판단 순서(오래된 순). 새 저장 키는 두지 않고 grp 필드만 쓴다. */
  function punchGroups() {
    var byKey = {}, order = [];
    journal().forEach(function (r, i) {
      if (!r || r.side !== '매수' || !r.principles || r.principles.pass !== true) return;
      /* 판단 묶음이 있으면 그 묶음으로, 없으면 기록 하나가 판단 하나 */
      var k = r.grp ? ('G:' + r.grp) : ('R:' + String(r.id || ('i' + i)));
      var nm = String(r.name || r.sym || '').trim();
      if (!byKey[k]) {
        byKey[k] = { r: r, i: i, n: 1, syms: nm ? [nm] : [] };
        order.push(k);
      } else {
        byKey[k].n++;
        if (nm && byKey[k].syms.indexOf(nm) < 0) byKey[k].syms.push(nm);
      }
    });
    var groups = order.map(function (k) { return byKey[k]; });
    groups.sort(function (a, b) {
      var da = String(a.r.date || ''), db = String(b.r.date || '');
      if (da !== db) return da < db ? -1 : 1;
      return a.i - b.i;
    });
    return groups.slice(0, PUNCH_MAX);
  }
  /* 기록의 매수일 — 칸에 그대로 쓴다(MM.DD). 새로 저장하지 않고 그날 기록의 날짜를 읽기만 한다. */
  function punchDay(r) {
    var d = String((r && r.date) || '');
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(5).replace('-', '.') : '';
  }
  function punchHtml() {
    var groups = punchGroups(), used = groups.length, left = PUNCH_MAX - used, full = used >= PUNCH_MAX;
    /* 원칙 id → 이름. 기록당 체크한 원칙 이름을 팝업에 그대로 적는다(지운 원칙은 빠진다). */
    var prName = {};
    principles().forEach(function (p) { prName[p.id] = p.text; });
    var cells = '';
    for (var i = 0; i < PUNCH_MAX; i++) {
      if (i < used) {
        var g = groups[i], buy = g.r, d = String(buy.date || ''), dd = punchDay(buy),
          ids = (buy.principles && buy.principles.checkedList) || [],
          names = ids.map(function (pid) { return prName[pid]; }).filter(Boolean);
        cells += '<button class="pu-cell on" type="button" data-pu-jid="' + esc(String(buy.id || '')) + '"' +
          ' data-pu-day="' + esc(d ? F.day(d) : '') + '"' +
          ' data-pu-pr="' + esc(names.join('|')) + '"' +
          ' data-pu-syms="' + esc(g.syms.join('|')) + '"' +
          ' data-pu-n="' + g.syms.length + '"' +
          ' aria-label="' + esc((d ? F.day(d) + ' ' : '') + '매수 판단 · 칸 ' + (i + 1) + (g.syms.length > 1 ? ' · ' + g.syms.length + '종목' : '')) + '">' +
          '<i>' + (i + 1) + '</i>' + (dd ? '<em>' + dd + '</em>' : '') + '</button>';
      } else {
        cells += '<span class="pu-cell" aria-hidden="true"></span>';
      }
    }
    return '<article class="panel punch-card' + (full ? ' full' : '') + (used ? '' : ' pu-blank') + '">' +
      '<div class="punch-card-h">' +
        '<div class="pu-ttl"><h2>LIFE PUNCH CARD</h2>' +
          '<span class="pu-sub">LIMITED MAJOR DECISIONS IN LIFE</span></div>' +
        '<span class="badge ' + (full ? 'red' : 'good') + '">남은 기회 ' + left + '/' + PUNCH_MAX + '</span>' +
        '<span class="spacer"></span><span class="note">워런 버핏의 펀치카드</span></div>' +
      '<div class="pu-grid" role="group" aria-label="20칸 중 ' + used + '칸 사용, 남은 기회 ' + left + '/' + PUNCH_MAX + '">' + cells + '</div>' +
      '<p class="pu-note">' + (full
        ? '20칸을 모두 썼습니다 — 남은 기회 <b>0/' + PUNCH_MAX + '</b>. 카드는 이대로 잠깁니다. 새 매수 기록을 남겨도 칸은 늘지 않습니다.'
        : (used ? '' : '<span class="pu-blank-l">아직 뚫린 칸이 없습니다.</span> ') +
          '원칙을 통과한 <b>매수 판단</b> 한 번이 한 칸입니다. 한 판단에 담은 종목은 몇 개든 한 칸이고, 매도·미통과는 세지 않습니다.') + '</p>' +
      '</article>';
  }
  /* 펀치카드 팝업 — 뚫린 칸의 판단 내역(매수일·체크한 원칙·기록 열기).
     데스크탑은 마우스를 올리면 뜽고 칸을 누르면 기록으로 간다. 손가락 기기는 탭하면 팝업부터 뜽고,
     팝업 안의 '기록 열기'를 누를 때 옮긴다(탭 한 번에 바로 옮기지 않는다). 금액·수량·종목명은 적지 않는다. */
  function bindPunchTip(view) {
    var card = view.querySelector('.punch-card');
    if (!card) return;
    var tip = document.createElement('div');
    tip.className = 'pu-tip';
    tip.hidden = true;
    card.appendChild(tip);
    var cur = null;
    var touch = false;
    try { touch = !!(w.matchMedia && w.matchMedia('(hover: none)').matches); } catch (e) { touch = false; }

    function hide() { tip.hidden = true; cur = null; }

    function place(cell) {
      var cw = card.clientWidth, ch = card.clientHeight;
      var cr = card.getBoundingClientRect(), r = cell.getBoundingClientRect();
      var tw = tip.offsetWidth, th = tip.offsetHeight;
      var cTop = r.top - cr.top, cBottom = r.bottom - cr.top, cLeft = r.left - cr.left, cRight = r.right - cr.left;
      var left = cLeft + r.width / 2 - tw / 2;
      left = Math.max(8, Math.min(left, cw - tw - 8));
      var top = cTop - th - 8, up = true;
      if (top < 4) { top = cBottom + 8; up = false; }
      /* 위·아래 어느 쪽이든 칸을 가리거나 카드 밖으로 나가면 칸 옆에 세운다 —
         팝업이 방금 올린 칸을 덮어 클릭을 막는 일을 없앤다(2026-12-06). */
      var covers = (top < cBottom - 1) && (top + th > cTop + 1);
      if (covers || top + th > ch - 4) {
        var right = cRight + 10;
        if (right + tw <= cw - 4) left = right;
        else left = Math.max(8, cLeft - tw - 10);
        top = Math.max(4, Math.min(cTop + r.height / 2 - th / 2, ch - th - 4));
        tip.setAttribute('data-side', 'side');
      } else {
        tip.setAttribute('data-side', up ? 'up' : 'down');
      }
      tip.style.left = Math.round(left) + 'px';
      tip.style.top = Math.round(top) + 'px';
    }

    function fill(cell) {
      var day = cell.getAttribute('data-pu-day') || '';
      var id = cell.getAttribute('data-pu-jid') || '';
      var prs = String(cell.getAttribute('data-pu-pr') || '').split('|').filter(Boolean);
      var syms = String(cell.getAttribute('data-pu-syms') || '').split('|').filter(Boolean);
      tip.innerHTML =
        '<div class="pu-tip-d"><b>' + esc(day || '날짜 없음') + '</b> 매수 · 원칙 통과' +
          (syms.length > 1 ? ' · ' + syms.length + '종목' : '') + '</div>' +
        (syms.length ? '<div class="pu-tip-s">' + syms.map(function (s) { return esc(s); }).join(' · ') + '</div>' : '') +
        (prs.length
          ? '<ul class="pu-tip-pr">' + prs.map(function (t) { return '<li>✓ ' + esc(t) + '</li>'; }).join('') + '</ul>'
          : '<div class="pu-tip-empty">체크한 원칙 이름이 남아 있지 않습니다.</div>') +
        '<button type="button" class="pu-tip-open" data-pu-open="' + esc(id) + '">기록 열기 →</button>';
      tip.hidden = false;
      place(cell);
    }

    /* 그 기록 줄로 — 같은 화면 안에서 강조·스크롤한다. */
    function openRecord(id) {
      if (!id) return;
      var jump = view.querySelector('[data-vjump="' + id + '"]');
      var row = jump ? jump.closest('tr') : null;
      if (!row && journalOnlyBad) {          /* '원칙 위반 보기' 중이면 통과 기록이 목록에 없다 — 필터를 푼다 */
        journalOnlyBad = false;
        journalFocus = id;
        V.journal(liveView());
        return;
      }
      if (!row) { toast('그 기록을 목록에서 찾지 못했습니다.'); return; }
      var prev = view.querySelector('tr.focus');
      if (prev) prev.classList.remove('focus');
      row.classList.add('focus');
      /* 판단 묶음 줄이면 담은 종목을 펼쳐서 보여 준다 */
      var unitKey = row.getAttribute('data-junit');
      if (unitKey) {
        els('tr[data-jsub="' + unitKey + '"]', view).forEach(function (x) { x.removeAttribute('hidden'); });
        var ex = view.querySelector('[data-jexpand="' + unitKey + '"]');
        if (ex) ex.textContent = '접기 ▴';
      }
      /* 같은 판단으로 저장한 줄을 함께 표시한다 */
      var g = row.getAttribute('data-jgrp');
      if (g) els('tr[data-jgrp="' + g + '"]', view).forEach(function (x) { x.classList.add('focus'); });
      row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }

    card.addEventListener('mouseover', function (e) {
      if (touch) return;
      var cell = e.target.closest ? e.target.closest('[data-pu-jid]') : null;
      if (!cell || cell === cur) return;
      cur = cell;
      fill(cell);
    });
    card.addEventListener('mouseout', function (e) {
      if (touch) return;
      var cell = e.target.closest ? e.target.closest('[data-pu-jid]') : null;
      if (!cell) return;
      var to = e.relatedTarget;
      if (to && (tip.contains(to) || cell.contains(to))) return;
      hide();
    });
    card.addEventListener('focusin', function (e) {
      var cell = e.target.closest ? e.target.closest('[data-pu-jid]') : null;
      if (cell) { cur = cell; fill(cell); }
    });
    card.addEventListener('focusout', function (e) {
      var to = e.relatedTarget;
      if (to && tip.contains(to)) return;
      if (e.target.closest && e.target.closest('[data-pu-jid]')) hide();
    });
    card.addEventListener('click', function (e) {
      var openBtn = e.target.closest ? e.target.closest('[data-pu-open]') : null;
      if (openBtn) { var oid = openBtn.getAttribute('data-pu-open'); hide(); openRecord(oid); return; }
      var cell = e.target.closest ? e.target.closest('[data-pu-jid]') : null;
      if (!cell) { if (!tip.hidden && !tip.contains(e.target)) hide(); return; }
      if (touch) {
        if (cur === cell && !tip.hidden) { hide(); return; }
        cur = cell;
        fill(cell);
        return;                        /* 손가락: 첫 탭은 팝업만 */
      }
      openRecord(cell.getAttribute('data-pu-jid'));
    });
  }

  function verifyList() { return S.get(VERIFY_KEY, []); }

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  /* 지운 기록은 행에서만 빠지고 '흔적'으로 따로 남긴다(원래 값·삭제 시각). */
  var JTRASH_KEY = 'journal.trash';
  function journalTrash() {
    var v = S.get(JTRASH_KEY, []);
    return Object.prototype.toString.call(v) === '[object Array]' ? v : [];
  }

  var EVIDENCES = ['공시·실적', '뉴스', '루머(카더라)', '내 추측'];
  var EV_CLS = { '공시·실적': 'good', '뉴스': 'blue', '루머(카더라)': 'amber', '내 추측': 'purple' };
  function evOf(r) { return (r && r.evidence && EVIDENCES.indexOf(r.evidence) >= 0) ? r.evidence : ''; }
  function evBadge(r) {
    var e = evOf(r);
    if (!e) return '<span class="badge grey j-ev-b">미지정</span>';
    return '<span class="badge ' + (EV_CLS[e] || 'grey') + ' j-ev-b">' + esc(e) + '</span>';
  }

  /* 예측 — 저장할 때 등록 시각·채점 규칙과 함께 잠근다. 풀면 그 사실이 이력에 남는다. */
  var FORE_RULE = {
    horizon: 30, basis: 'NDX',
    text: '30거래일 뒤 ^NDX 수익률 — 매수는 +면 적중, 매도는 −면 적중, 관망은 |수익률| 3% 안이면 적중'
  };
  function foreOf(r) { return (r && r.fore && r.fore.call) ? r.fore : null; }
  function foreText(f) { return f ? (f.call + (f.note ? ' · ' + f.note : '')) : ''; }
  function foreResult(r) {
    var f = foreOf(r);
    if (!f) return null;
    var n = (f.rule && f.rule.horizon) || 30;
    var fr = Data.indexForward(r.date, n);
    var ret = fr ? fr.ret : null;
    return { f: f, ret: ret, grade: gradeOf(f.call, ret), horizon: n, to: fr ? fr.to : null };
  }

  /* 기록 저장 시점의 시장 스냅샷 — 점수·지수 종가·환율을 data/*.json에서 읽어 박아 둔다(이후 고치지 않는다).
     없는 값은 null로 둔다 — 화면에서는 '기록 없음'으로 적고 지어내지 않는다. */
  function marketSnapshot() {
    var L = liveDocNow();
    var sc = (w.Data && Data.scores) ? Data.scores : null;
    var tNdx = sc && sc.targets ? sc.targets.ndx : null;
    var tSox = sc && sc.targets ? sc.targets.sox : null;
    var ndxLive = (L && L.symbols && L.symbols['^NDX']) ? L.symbols['^NDX'] : null;
    var ndxClose = null;
    if (ndxLive) ndxClose = (ndxLive.regularClose !== null && ndxLive.regularClose !== undefined) ? ndxLive.regularClose : ndxLive.last;
    var k = (L && L.kr && L.kr.indexes && L.kr.indexes.KOSPI) ? L.kr.indexes.KOSPI : null;
    var f = fxNow();
    function num(x) { return (x === null || x === undefined || isNaN(x)) ? null : Number(x); }
    return {
      at: new Date().toISOString(),
      scoreAsOf: (sc && sc.as_of) || null,
      tqqqScore: num(tNdx ? tNdx.score : null),
      soxlScore: num(tSox ? tSox.score : null),
      ndxClose: num(ndxClose),
      ndxAsOf: ndxLive ? (ndxLive.regularCloseDate || ndxLive.lastTime || null) : null,
      kospi: num(k ? k.last : null),
      kospiAsOf: k ? (k.regularCloseKst || k.lastTimeKst || null) : null,
      fx: f ? num(f.usdkrw) : null,
      fxSrc: f ? (f.manual ? '직접 입력' : (f.src || 'data/live.json')) : null,
      fxAt: f ? (f.at || null) : null
    };
  }
  /* 스냅샷 한 줄 — 없는 항목은 빼고, 하나도 없으면 '기록 없음' */
  function fmt2(v) {
    return Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function snapMarketText(sm, long) {
    if (!sm) return '기록 없음';
    var out = [];
    if (sm.tqqqScore !== null && sm.tqqqScore !== undefined) out.push('TQQQ ' + F.num(sm.tqqqScore) + (long && sm.scoreAsOf ? '(' + F.day(sm.scoreAsOf) + ')' : ''));
    if (sm.soxlScore !== null && sm.soxlScore !== undefined) out.push('SOXL ' + F.num(sm.soxlScore) + (long && sm.scoreAsOf ? '(' + F.day(sm.scoreAsOf) + ')' : ''));
    if (sm.ndxClose !== null && sm.ndxClose !== undefined) out.push('NDX ' + fmt2(sm.ndxClose) + (long && sm.ndxAsOf ? '(' + F.day(sm.ndxAsOf) + ')' : ''));
    if (sm.kospi !== null && sm.kospi !== undefined) out.push('KOSPI ' + fmt2(sm.kospi) + (long && sm.kospiAsOf ? '(' + esc(sm.kospiAsOf) + ')' : ''));
    if (sm.fx !== null && sm.fx !== undefined) out.push('환율 ' + F.int(sm.fx) + '원');
    return out.length ? out.join(' · ') : '기록 없음';
  }

  var GRADE_TEXT = { ok: '○ 적중', no: '✕ 빗나감', wait: '대기 중', flat: '– 보합' };
  /* 증권사 선택지 — 기록 입력의 '선택' 칸에만 쓰는 후보 목록(별도 관리 화면은 두지 않는다).
     목록에 없으면 직접 입력해도 된다. 계좌는 자유 텍스트(별칭·뒷자리). */
  var BROKERS = ['토스증권', '키움증권', '미래에셋증권', '한국투자증권', '삼성증권', 'NH투자증권',
    'KB증권', '신한투자증권', '하나증권', '대신증권', '카카오페이증권', '유안타증권', '메리츠증권',
    '한화투자증권', '교보증권', 'IBK투자증권', '현대차증권', 'DB금융투자', '부국증권', '상상인증권',
    '찰스슈왑', '인터랙티브 브로커스', '피델리티', '해외 직접 계좌'];
  function brokerOptions() {
    return BROKERS.map(function (b) { return '<option value="' + esc(b) + '"></option>'; }).join('');
  }
  /* 지난 기록에서 쓴 증권사·계좌를 후보로 쌓는다(저장 목록이 아니라 기록에서 뽑는다). */
  function usedBrokers() {
    var out = [];
    journal().forEach(function (r) {
      if (r.broker && out.indexOf(r.broker) < 0) out.push(r.broker);
      if (r.account && out.indexOf(r.account) < 0) out.push(r.account);
    });
    return out;
  }

  /* 매수·매도 배지 — 2027-01-01 색 통일: 매수=초록(--green) · 매도=빨강(--red) · 그 밖(관망 등)=회색. */
  function sideBadge(side) {
    if (side !== '매수' && side !== '매도') return '<span class="badge grey">' + esc(side) + '</span>';
    var buy = side === '매수';
    return '<span class="badge" style="color:var(--' + (buy ? 'green' : 'red') + ');border-color:' +
      (buy ? '#2d5b4b' : '#66333f') + ';background:' + (buy ? '#153329' : '#3a1e26') + '">' + esc(side) + '</span>';
  }

  var CALLS = ['매수', '관망', '매도'];

  /* 채점: 30거래일 뒤 지수 수익률. 매수>0, 매도<0, 관망=|수익률|<3%
     등락률이 정확히 0.00%면 매수·매도는 '보합' — 적중·오답 어느 쪽으로도 세지 않는다. */
  function gradeOf(call, ret) {
    if (ret === null || ret === undefined) return 'wait';
    if ((call === '매수' || call === '매도') && ret === 0) return 'flat';
    if (call === '매수') return ret > 0 ? 'ok' : 'no';
    if (call === '매도') return ret < 0 ? 'ok' : 'no';
    return Math.abs(ret) < 3 ? 'ok' : 'no';
  }

  /* 예측 마감 — 기록일(또는 그 전 마지막 거래일)부터 30거래일 뒤 ^NDX 종가.
     종가 줄은 Data.gradeIndex(scores.json 5년 + candles-index.json 최근 1년 ^NDX)를 쓴다.
     그 날짜가 아직 줄에 없으면 to=null, left=남은 거래일. */
  function gradeSeries() {
    if (w.Data && Data.gradeIndex) return Data.gradeIndex;
    return (w.Data && Data.scores && Data.scores.index) ? Data.scores.index : [];
  }
  function gradeSlot(date, horizon) {
    var s = gradeSeries();
    if (!s || !s.length || !date) return null;
    var i0 = -1;
    for (var i = 0; i < s.length; i++) { if (s[i][0] <= date) i0 = i; else break; }
    if (i0 < 0) return null;
    var n = horizon || 30, i1 = i0 + n, last = s.length - 1;
    var out = { i0: i0, i1: i1, last: last, startDate: s[i0][0], startClose: s[i0][1], to: null, close: null, left: 0 };
    if (i1 <= last) { out.to = s[i1][0]; out.close = s[i1][1]; }
    else out.left = i1 - last;
    return out;
  }
  /* 미국 동부 서머타임 — 3월 둘째 일요일 ~ 11월 첫째 일요일. 그 달의 ^NDX 종가(NY 날짜) 마감 시각을 KST 로 옮긴다. */
  function nthSundayUtc(y, monthIndex, nth) {
    var first = new Date(Date.UTC(y, monthIndex, 1)).getUTCDay();
    var day = 1 + ((7 - first) % 7) + (nth - 1) * 7;
    return Date.UTC(y, monthIndex, day);
  }
  function isUsDst(dateStr) {
    var p = String(dateStr).split('-');
    if (p.length < 3) return false;
    var y = Number(p[0]), t = Date.UTC(y, Number(p[1]) - 1, Number(p[2]));
    return t >= nthSundayUtc(y, 2, 2) && t < nthSundayUtc(y, 10, 1);
  }
  /* '2026-12-24 (목) 06:00 KST' — ^NDX 종가의 미국 날짜(to) 16:00 마감은 한국 시간으로는 다음 날 아침이라
     한국 날짜·시각으로 적는다. (종가는 그 하루 전 미국 날짜의 정규장 종가) */
  function deadlineLabel(to) {
    if (!to) return '';
    var p = String(to).split('-');
    if (p.length < 3) return to;
    var next = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + 1));
    var np = function (n) { return (n < 10 ? '0' : '') + n; };
    var kstDate = next.getUTCFullYear() + '-' + np(next.getUTCMonth() + 1) + '-' + np(next.getUTCDate());
    var wd = ['일', '월', '화', '수', '목', '금', '토'][next.getUTCDay()];
    var kst = isUsDst(to) ? '05:00' : '06:00';
    return kstDate + ' (' + wd + ') ' + kst + ' KST';
  }
  /* 기록일(입력 날짜) 기준 마감 안내 — 예측 입력 칸 아래에 붙인다 */
  function foreDeadlineText(date) {
    var sl = gradeSlot(date, FORE_RULE.horizon);
    if (!sl) return '마감 시각을 계산할 거래일 자료가 없습니다.';
    if (sl.to) return '이 날짜 예측의 마감: ' + deadlineLabel(sl.to) + ' — 그날 ^NDX 정규장 마감 종가로 채점합니다.';
    return '이 날짜 예측의 마감: 기록일(' + sl.startDate + ')부터 30거래일 뒤 — 거래일 달력에 아직 없어 남은 거래일 ' + sl.left + '일로 표시합니다.';
  }
  function gradeBadge(call, ret) {
    var g = gradeOf(call, ret);
    var cls = g === 'ok' ? 'good' : g === 'no' ? 'red' : 'grey';
    return '<span class="badge ' + cls + '">' + GRADE_TEXT[g] + '</span>';
  }
  function verifyRows() {
    return verifyList().map(function (r) {
      var f = Data.indexForward(r.date, 30);
      var ret = f ? f.ret : null;
      return { r: r, f: f, ret: ret, grade: gradeOf(r.call, ret) };
    }).sort(function (a, b) { return a.r.date < b.r.date ? 1 : -1; });
  }

  /* 예측 선기록 채점 현황 (2026-12-27) — 잠긴 예측의 마감 시각·대기/채점 완료 필터·자동 채점 요약을 판 하나에.
     기존 기록 구조(rec.fore = { call, note, at, rule, locked })를 그대로 읽기만 한다 — 새 저장 키 없음. */
  function foreRows(list) {
    var out = [];
    (list || []).forEach(function (r) {
      var f = foreOf(r);
      if (!f) return;
      var n = (f.rule && f.rule.horizon) || 30;
      var fr = foreResult(r);
      var sl = gradeSlot(r.date, n);
      out.push({ r: r, f: f, fr: fr, n: n, slot: sl, grade: fr ? fr.grade : 'wait' });
    });
    out.sort(function (a, b) {
      var aw = a.grade === 'wait' ? 0 : 1, bw = b.grade === 'wait' ? 0 : 1;
      if (aw !== bw) return aw - bw;
      return a.r.date < b.r.date ? 1 : (a.r.date > b.r.date ? -1 : 0);
    });
    return out;
  }
  function forePanelHtml(list) {
    var rows = foreRows(list);
    var cnt = { all: rows.length, wait: 0, done: 0, ok: 0, no: 0, flat: 0 };
    rows.forEach(function (x) {
      if (x.grade === 'wait') cnt.wait++;
      else {
        cnt.done++;
        if (x.grade === 'ok') cnt.ok++; else if (x.grade === 'no') cnt.no++; else cnt.flat++;
      }
    });
    var rate = (cnt.ok + cnt.no) > 0 ? Math.round(cnt.ok / (cnt.ok + cnt.no) * 100) : null;
    var series = gradeSeries();
    var lastDate = series.length ? series[series.length - 1][0] : null;
    var head = '<div class="panel-h"><h2>예측 채점</h2>' +
      '<span class="note">기록일부터 30거래일 뒤 ^NDX 정규장 마감(미국 16:00 ET) 종가로 자동 채점 — 매수·매도는 방향, 관망은 |등락| 3% 안이면 적중</span></div>';
    var footNote = '<p class="note jg-foot">마감 시각은 미국장 16:00 마감을 한국 시간으로 옮겨 적습니다(서머타임 05:00 · 그 밖 06:00 KST, 다음 날 아침) — 한국 날짜로 적고, 종가는 그 하루 전 미국 날짜의 정규장 종가입니다. ' +
      '보합은 등락률 0.00%인 매수·매도 예측으로 적중·오답 어느 쪽으로도 세지 않습니다. ' +
      '채점에 쓰는 ^NDX 종가는 ' + (lastDate ? '<b>' + F.day(lastDate) + '</b>' : '—') + '까지 반영됐습니다.</p>';
    if (!rows.length) {
      return '<article class="panel jg" id="jGrade">' + head +
        '<div class="empty" style="padding:14px 10px">아직 예측을 적은 기록이 없습니다 — <b>매매 기록 추가</b>에서 ‘예측(한 줄)’을 적으면 저장할 때 잠기고, 30거래일 뒤에 여기서 채점됩니다.</div>' +
        footNote + '</article>';
    }
    var shown = rows.filter(function (x) {
      if (journalForeFilter === 'wait') return x.grade === 'wait';
      if (journalForeFilter === 'done') return x.grade !== 'wait';
      return true;
    });
    function chip(key, label, n) {
      return '<button class="chip' + (journalForeFilter === key ? ' on' : '') + '" type="button" data-forefilter="' + key + '">' +
        label + ' <b>' + n + '</b></button>';
    }
    var items = shown.map(function (x) {
      var r = x.r, f = x.f, fr = x.fr, sl = x.slot;
      var cls = x.grade === 'ok' ? 'good' : x.grade === 'no' ? 'red' : 'grey';
      var nm = r.name || rebNameOf({ sym: r.sym, name: '' }) || r.sym;
      var resTxt;
      if (x.grade === 'wait') {
        if (sl && sl.to) {
          resTxt = '기록일 종가 <span class="mono">' + fmt2(sl.startClose) + '</span> · 마감 <b>' + esc(deadlineLabel(sl.to)) + '</b>';
        } else if (sl) {
          resTxt = '기록일 종가 <span class="mono">' + fmt2(sl.startClose) + '</span> · 30거래일 뒤 마감 — 남은 거래일 <b>' + sl.left + '일</b>';
        } else {
          resTxt = '<span class="dim">마감일을 계산할 거래일 자료가 없습니다.</span>';
        }
      } else if (sl && sl.close !== null) {
        var ret = fr ? fr.ret : null;
        var tone = ret > 0 ? 'pos' : ret < 0 ? 'neg' : 'dim';
        resTxt = '^NDX <span class="mono">' + fmt2(sl.startClose) + '</span> → <span class="mono">' + fmt2(sl.close) + '</span> ' +
          '<b class="' + tone + '">' + F.pct(ret, 2) + '</b> · 마감 ' + esc(deadlineLabel(sl.to));
      } else {
        resTxt = '<span class="dim">채점 결과를 거래일 자료에서 찾지 못했습니다.</span>';
      }
      return '<li class="jg-item">' +
        '<div class="jg-top">' +
          sideBadge(f.call) +
          '<b class="jg-nm">' + esc(nm) + ' <span class="mono jg-sym">' + esc(r.sym) + '</span></b>' +
          '<span class="jg-dt mono">' + F.day(r.date) + '</span>' +
          '<span class="spacer"></span>' +
          '<span class="badge ' + cls + '">' + GRADE_TEXT[x.grade] + '</span>' +
          '<button class="linkbtn" type="button" data-hist="' + esc(r.id) + '">이력' + ((r.history && r.history.length) ? ' ' + r.history.length : '') + '</button>' +
        '</div>' +
        (f.note ? '<div class="jg-note">' + esc(f.note) + '</div>' : '') +
        '<div class="jg-res">' + resTxt + '</div>' +
      '</li>';
    }).join('');
    var empty = journalForeFilter === 'wait' ? '대기 중인 예측이 없습니다.' : '채점이 끝난 예측이 없습니다 — 30거래일이 지나면 자동으로 채점됩니다.';
    return '<article class="panel jg" id="jGrade">' + head +
      '<div class="jg-sum">' +
        '<span class="jg-rate">적중률 <b>' + (rate === null ? '—' : rate + '%') + '</b></span>' +
        '<span class="badge good">' + GRADE_TEXT.ok + ' ' + cnt.ok + '</span>' +
        '<span class="badge red">' + GRADE_TEXT.no + ' ' + cnt.no + '</span>' +
        '<span class="badge grey">' + GRADE_TEXT.flat + ' ' + cnt.flat + '</span>' +
        '<span class="badge grey">' + GRADE_TEXT.wait + ' ' + cnt.wait + '</span>' +
      '</div>' +
      '<div class="jg-filter">' + chip('all', '전체', cnt.all) + chip('wait', '대기 중', cnt.wait) + chip('done', '채점 완료', cnt.done) + '</div>' +
      '<ul class="jg-list">' + (items || '<li class="empty" style="padding:12px 6px">' + empty + '</li>') + '</ul>' +
      footNote + '</article>';
  }

  /* ------------------------------------------------------------ 보유·리밸런싱 계산 */
  function calcHoldings(rows, opts) {
    opts = opts || {};
    var band = opts.band === undefined ? 5 : opts.band;
    var list = (rows || []).map(function (r) {
      var price = Number(r.price) || 0;
      var qty = Number(r.qty) || 0;
      var avg = Number(r.avg) || 0;
      var value = price * qty;
      return {
        id: r.id, sym: r.sym, qty: qty, avg: avg, price: price, target: Number(r.target) || 0,
        value: value, cost: avg * qty, pl: value - avg * qty,
        plPct: avg > 0 ? (price / avg - 1) * 100 : null
      };
    });
    var totalValue = list.reduce(function (a, r) { return a + r.value; }, 0);
    var totalCost = list.reduce(function (a, r) { return a + r.cost; }, 0);
    var base = (opts.total && opts.total > 0) ? opts.total : totalValue;
    var targetSum = 0, buy = 0, sell = 0, out = 0, topRow = null;
    list.forEach(function (r) {
      /* 비중은 '총 투자금'(비우면 평가금액 합계) 대비 — 목표 금액과 같은 기준이어야
         밴드 이탈과 매수·매도 방향이 서로 어긋나지 않는다. */
      r.weight = base > 0 ? r.value / base * 100 : 0;
      r.targetValue = r.target / 100 * base;
      r.diffValue = r.targetValue - r.value;
      r.drift = r.weight - r.target;
      r.isOut = Math.abs(r.drift) > band;
      r.qtyDelta = r.isOut && r.price > 0 ? Math.floor(r.diffValue / r.price) : 0;
      targetSum += r.target;
      if (r.isOut) {
        out++;
        if (r.diffValue > 0) buy += r.diffValue; else sell += -r.diffValue;
      }
      if (!topRow || r.value > topRow.value) topRow = r;
    });
    return {
      rows: list, totalValue: totalValue, totalCost: totalCost, pl: totalValue - totalCost,
      plPct: totalCost > 0 ? (totalValue / totalCost - 1) * 100 : null,
      base: base, band: band, targetSum: targetSum || 0, buy: buy, sell: sell, out: out, topRow: topRow
    };
  }

  /* 홈이 쓰는 두 시장 합계 — 미국장은 환율로 원화에 환산해 더한다.
     환율이 없으면 미국장은 환산하지 않고, 그 사실을 krwOnly 로 돌려준다(합계를 지어내지 않는다). */
  function portfolioState() {
    migrateMkt();
    var us = marketCalc('us'), kr = marketCalc('kr');
    if (!us.rows.length && !kr.rows.length) return null;
    var fx = fxNow();
    var rate = fx ? fx.usdkrw : null;
    var rows = [];
    us.rows.forEach(function (r) {
      var c = {}; for (var k in r) c[k] = r[k];
      c.mkt = 'us'; c.cur = 'USD'; c.krw = rate ? r.value * rate : null;
      rows.push(c);
    });
    kr.rows.forEach(function (r) {
      var c = {}; for (var k in r) c[k] = r[k];
      c.mkt = 'kr'; c.cur = 'KRW'; c.krw = r.value;
      rows.push(c);
    });
    var usKrw = rate ? us.totalValue * rate : null;
    var usCostKrw = rate ? us.totalCost * rate : null;
    var totalValue = kr.totalValue + (usKrw || 0);
    var totalCost = kr.totalCost + (usCostKrw || 0);
    var topRow = null;
    rows.forEach(function (r) {
      if (r.krw === null) return;
      if (!topRow || r.krw > topRow.krw) topRow = r;
    });
    return {
      rows: rows, us: us, kr: kr, fx: fx, rate: rate,
      usKrw: usKrw, krKrw: kr.totalValue,
      totalValue: totalValue, totalCost: totalCost, pl: totalValue - totalCost,
      plPct: totalCost > 0 ? (totalValue / totalCost - 1) * 100 : null,
      krwOnly: usKrw === null && us.rows.length > 0,
      out: us.out + kr.out, band: us.band, bands: { us: us.band, kr: kr.band },
      targetSum: us.targetSum + kr.targetSum, topRow: topRow
    };
  }

  /* ------------------------------------------------------------ 홈 (오늘 대시보드)
   * 2026-12-07 — 열한 블록을 네 칸으로 줄였다: ① 오늘 두 점수 ② 리밸런싱 할 일
   * ③ 최근 기록 3건 ④ 카페 브리핑 링크. 뺀 것: 매수 지표 카드 2개·내 종목 시세·
   * 아침 메일·주간 요약 메일·읽을거리·내 자리·최근 판단(검증).
   * 2026-12-08 원강 님 — 홈은 이 화면 그대로 되돌리고, 맨 위 #homeBoard 자리에
   * home-v2.js 가 ① 시장 전광판을 얹는다. 머니팔자 배너는 홈에서 뺐다.
   * 값은 기존 data/*.json 과 이 브라우저 저장값으로 계산한 것만 쓴다(지어내지 않는다). */
  V.home = function (view) {
    var t = Data.scores.targets, now = Data.now();
    var closest = Data.closestCase();
    var locked = !signedIn();          /* 로그아웃 — 개인 수치·판단·할 일은 그리지 않는다 */
    var ver = locked ? [] : verifyRows();
    var pf = locked ? null : portfolioState();
    var asOf = Data.asOf();
    var badCount = locked ? 0 : journal().filter(function (r) { return r.principles && r.principles.pass === false; }).length;

    /* 기준 — 정규장(디폴트) / 프리마켓(프리마켓 시간에만). 원본 MarketScreen 의 두 탭과 같은 구분이고,
       고른 기준은 홈·매수 지표가 함께 쓴다(Basis 한 곳에 저장).
       무아 님 지시(2026-12-11): 프리마켓이 아니면 '프리마켓'은 그리지 않고 기준도 정규장으로 고정한다. */
    var preNow = !!(w.Basis && Basis.preMarket && Basis.preMarket());
    var basis = w.Basis ? Basis.get() : 'close';
    if (basis === 'live' && !preNow) {
      try { if (w.Basis && Basis.set) Basis.set('close'); } catch (e) {}
      basis = 'close';
    }
    var liveNote = w.Basis ? Basis.status() : null;
    /* 장중(정규장)에는 큰 점수도 지금 체결가로 낸다 — 매수 지표와 같은 규칙(무아 님 2026-12-11) */
    var sessNow = (w.Basis && Basis.marketClock) ? Basis.marketClock().session : null;
    var regularNow = sessNow === 'regular';

    /* 장중·프리마켓인데 매수 지표 자료를 아직 안 받았으면 받아서 다시 그린다(닫힌 장에서는 안 받는다) */
    if ((basis === 'live' || regularNow) && w.Basis && liveNote && liveNote.hasLive && !Data.gauge && Data.loadGauge && !homeLoadingGauge) {
      homeLoadingGauge = true;
      Data.loadGauge().then(function () { homeLoadingGauge = false; V.home(liveView()); })
        .catch(function () { homeLoadingGauge = false; });
    }

    function liveRows(key) {
      if (!w.Basis || !w.GaugeMath) return null;
      /* 정규장 기준이라도 장중에는 지금 체결가로 낸 점수를 쓴다(매수 지표와 같은 규칙) */
      var l = Basis.currentPair ? Basis.currentPair(key) : (basis === 'live' ? Basis.valuesFor(key) : null);
      if (!l || !l.values) return null;
      return GaugeMath.scoreOf(l.values, key);
    }

    function card(key, cls) {
      var s = t[key];
      var SHORT = { dd: '고점 대비 낙폭', wrsi: '주간 RSI', vixr: 'VIX/50일', gap: '200일선 이격', drsi: '일간 RSI', vixp: '공포 백분위' };
      var lr = liveRows(key);
      var score = lr ? lr.score : s.score;
      var verdict = lr && w.GaugeMath ? GaugeMath.verdictOf(score) : s.verdict;
      /* 반도체만 2단계 브레이크 — 90점을 넘어도 업황 자리가 아니면 '매수' 대신 '경보'(매수 지표와 같은 판정) */
      var br = (w.Data && Data.brake) ? Data.brake(key) : null;
      var warn = !!(br && score >= 90 && !br.pass);
      if (warn) verdict = { label: '90점 돌파 · 경보', sub: '업황·금리 확인 전에는 매수가 아닙니다' };
      var rows = lr ? lr.rows : s.rows;
      var bars = rows.map(function (r) {
        var c = (r.converted === null || r.converted === undefined) ? 0 : r.converted;
        return '<li><span>' + esc(SHORT[r.key] || r.name) + '</span>' +
          '<span class="track"><i class="' + (c >= 90 ? 'hi' : '') + '" style="width:' + Math.max(0, Math.min(100, c)) + '%"></i></span>' +
          '<b>' + (r.converted === null || r.converted === undefined ? '—' : F.num(r.converted)) + '</b></li>';
      }).join('');
      /* 2단계 브레이크 한 줄 — 매수 지표 카드와 같은 값·같은 자료(data/crashes_sox.json) */
      var brakeLine = '';
      if (br) {
        var sn = (w.Data && Data.nowFor) ? Data.nowFor(key) : null;
        brakeLine = '<p class="note" style="margin:6px 0 0">' +
          '<b>2단계 · 업황·금리</b> ' + (br.pass ? '<span class="badge good">조건 충족</span>' : '<span class="badge amber">경보 유지</span>') +
          '<br>SOX 고점 대비 ' + F.pct(br.dd, 1) + ' (' + (br.band ? '바닥권 −35~−53%' : '바닥권 아님') + ')' +
          ' · 경과 ' + F.num(br.months, 1) + '개월 (' + (br.dur_ok ? '8~14개월 구간' : '8~14개월 전') + ')' +
          (sn ? ' · 고점 ' + F.day(sn.peak_date) + ' → 저점 ' + F.day(sn.trough) : '') + '</p>';
      }
      return '<article class="score-card ' + cls + '">' +
        '<header><span class="sym">' + esc(s.symbol) + '</span><span class="ttl">' + esc(s.label) + '</span>' +
          (lr ? '<span class="badge live" style="margin-left:auto">' + (basis === 'live' ? '프리마켓(추정)' : '정규장 실시간') + '</span>' : '') +
          (warn ? '<span class="badge amber" style="margin-left:auto">경보</span>' : '') + '</header>' +
        '<div class="score-big">' + F.num(score) + '<small>/ 100</small></div>' +
        '<div class="verdict"><b>' + esc(verdict.label) + '</b><span>' + esc(verdict.sub) + '</span></div>' +
        '<div class="meter"><i style="width:' + score + '%"></i></div>' +
        '<ul class="bars">' + bars + '</ul>' +
        brakeLine +
        '<a class="btn ghost sm" href="#/gauge">지표 자세히 →</a>' +
        '</article>';
    }

    var matched = '';
    if (closest) {
      var m = closest.now_match;
      matched = '가장 닮은 사례 <b>' + esc(closest.short + ' ' + closest.name) + '</b>의 ' + F.day(m.date) +
        ' (고점 +' + m.day + '거래일, 낙폭 ' + F.pct(m.dd, 1) + ', 거리 ' + F.num(m.distance, 2) + ') → 그 뒤 30거래일 ' +
        '<b class="' + (m.fwd30 === null ? '' : (m.fwd30 < 0 ? 'neg' : 'pos')) + '">' + F.pct(m.fwd30, 1) + '</b>';
    }

    /* ② 내 자리 — 시장 자리 + 내 계좌 (미국장은 환율로 원화 환산) */
    var myPos;
    if (locked) {
      myPos = loginGateHtml('로그인하면 내 계좌·최근 판단·오늘 할 일이 보입니다.');
    } else if (!pf) {
      myPos = '<p class="big-line dim">보유를 먼저 넣어 주세요</p>' +
        '<p class="sub-line">리밸런싱의 미국장(달러)·국장(원) 탭에 티커·수량·평균단가를 넣으면 비중과 밴드 이탈을 여기서 계산합니다. ' +
        '<a href="#/rebalance">보유 넣기 →</a></p>';
    } else {
      var usd = function (v) { return '$' + Math.round(Number(v) || 0).toLocaleString('ko-KR'); };
      var parts = [];
      parts.push('미국장 ' + usd(pf.us.totalValue) + (pf.rate ? ' (약 ' + F.int(pf.usKrw) + '원)' : ' (환율 값 없음)'));
      parts.push('국장 ' + F.int(pf.krKrw) + '원');
      if (pf.topRow) parts.push('최대 비중 ' + (pf.topRow.mkt === 'kr' ? '[국장] ' : '[미국장] ') + esc(pf.topRow.sym || '이름 없음') + ' ' + F.num(pf.topRow.weight, 1) + '%');
      parts.push('밴드 이탈 ' + pf.out + '종목');
      myPos = (pf.krwOnly
          ? '<p class="big-line">국장 ' + F.int(pf.krKrw) + '원 <span class="dim">· 미국장은 환율 값이 없어 환산 전</span></p>'
          : '<p class="big-line">총 ' + F.won(pf.totalValue) + '원 · 평가손익 ' +
            '<span class="' + (pf.pl >= 0 ? 'pos' : 'neg') + '">' + (pf.pl >= 0 ? '+' : '') + F.int(pf.pl) + '원' +
            (pf.plPct === null ? '' : ' (' + F.pct(pf.plPct, 1) + ')') + '</span></p>') +
        '<p class="sub-line">' + parts.join(' · ') +
          '<br><span class="dim">' + (pf.rate ? '환율 ' + F.int(pf.rate) + '원/달러로 환산 · 국장은 원금액' : '환율 값 없음 — 미국장 원 환산 전') +
          '</span> · <a href="#/rebalance">표 보기 →</a></p>';
    }

    /* ③ 최근 판단 */
    var recent = ver.slice(0, 3);
    var verHtml;
    if (locked) {
      verHtml = '<p class="sub-line dim">로그인하면 최근 판단이 보입니다.</p>';
    } else if (!recent.length) {
      verHtml = '<p class="sub-line dim">아직 남긴 판단이 없습니다. <a href="#/board">첫 판단 남기기 →</a></p>';
    } else {
      verHtml = '<ul class="list">' + recent.map(function (v) {
        return '<li>' + F.day(v.r.date) + ' · <b>' + esc(v.r.call) + '</b> · ' +
          (v.ret === null ? '30거래일 뒤 자료 없음' : '30거래일 뒤 ' + F.pct(v.ret, 1)) + ' · ' +
          gradeBadge(v.r.call, v.ret) + '</li>';
      }).join('') + '</ul>';
    }

    /* ④ 오늘 할 일 */
    var todo;
    if (locked) {
      todo = '<p class="sub-line dim">로그인하면 오늘 할 일이 보입니다.</p>';
    } else if (!pf) {
      todo = '<p class="big-line dim">보유를 먼저 넣어 주세요</p><p class="sub-line">넣는 순간 오늘 손댈 종목을 한 줄로 알려 드립니다. <a href="#/rebalance">보유 넣기 →</a></p>';
    } else if (!pf.totalValue) {
      todo = '<p class="big-line dim">현재가·수량이 비어 있습니다</p><p class="sub-line">리밸런싱 표에서 현재가와 수량을 채워 주세요. <a href="#/rebalance">표 열기 →</a></p>';
    } else {
      var hits = pf.rows.filter(function (r) { return r.isOut && Math.abs(r.drift) > 0; }).sort(function (a, b) { return Math.abs(b.drift) - Math.abs(a.drift); });
      var bandTxt = pf.bands.us === pf.bands.kr
        ? '밴드 ±' + F.num(pf.bands.us) + '%p'
        : '밴드 미국 ±' + F.num(pf.bands.us) + ' · 국장 ±' + F.num(pf.bands.kr) + '%p';
      if (!hits.length) {
        todo = '<p class="big-line todo-ok">오늘은 없음 — 모든 종목이 밴드 안입니다</p>' +
          '<p class="sub-line">' + bandTxt + ' · 다음 확인은 다음 거래일. <a href="#/rebalance">표 보기 →</a></p>';
      } else {
        var h = hits[0];
        var hcur = h.cur === 'KRW' ? 'KRW' : 'USD';
        var amtTxt = function (v) {
          return hcur === 'KRW' ? F.int(Math.abs(v)) + '원' : '$' + Math.round(Math.abs(v)).toLocaleString('ko-KR');
        };
        var way;
        if ((h.sym || '').trim().toUpperCase() === 'CASH') {
          way = amtTxt(h.diffValue) + ' ' + (h.diffValue > 0 ? '늘리는 쪽' : '줄이는 쪽');
        } else if (h.qtyDelta < 0) {
          way = Math.abs(h.qtyDelta) + '주 매도 쪽';
        } else if (h.qtyDelta > 0) {
          way = h.qtyDelta + '주 매수 쪽';
        } else {
          way = '금액 조정';
        }
        todo = '<p class="big-line todo-bad">' + (h.mkt === 'kr' ? '[국장] ' : '[미국장] ') +
          esc(h.sym || '이름 없음') + ' ' + F.signed(h.drift, 1) + '%p 이탈 — ' + way + '</p>' +
          '<p class="sub-line">' + bandTxt + ' · 이탈 ' + pf.out + '종목 · <a href="#/rebalance">수량 보기 →</a></p>';
      }
    }

    var cases = Data.crashes.cases;
    var caseCards = cases.map(function (c) {
      var m2 = c.now_match;
      return '<a class="case-card" href="#/gauge/crash/' + c.id + '" style="border-left-color:' + c.color + '">' +
        '<div class="top"><span class="nm">' + esc(c.short) + '</span><span class="dd">' + F.pct(c.dd, 1) + '</span></div>' +
        '<div class="meta">' + esc(c.name) + ' · 저점까지 ' + F.int(c.days_to_trough) + '거래일</div>' +
        (m2 ? '<div class="meta">닮은 날 ' + F.day(m2.date) + ' (고점 +' + m2.day + '일, 거리 ' + F.num(m2.distance, 2) + ') → 30일 ' + F.pct(m2.fwd30, 1) + '</div>' : '') +
        '</a>';
    }).join('');

    var readCards = Data.readings.articles.map(function (a) {
      return '<a class="read-card" href="#/read/' + a.id + '">' +
        '<span class="tag">' + esc(a.tag) + '</span>' +
        '<h3>' + esc(a.title) + '</h3><p>' + esc(a.summary) + '</p></a>';
    });
    /* 2026-12-04 지시 — 홈은 읽을거리 한 장만 보이고 나머지는 접어 둔다. */
    var readsFirst = readCards[0] || '';
    var readsRest = readCards.slice(1).join('');

    view.innerHTML =
      installBar() +

      /* ① 시장 전광판 — home-v2.js 가 이 자리에 채운다(2026-12-08 원강 님). 원래 홈 내용은 그 아래 그대로. */
      '<div id="homeBoard"></div>' +

      '<section class="hero">' +
        '<div class="row" style="margin-bottom:8px"><h1>오늘</h1>' +
          '<span class="badge live">지연 데이터 · 점수 ' + F.day(asOf) + ' · 지수 ' + F.day(now.as_of) + ' 종가</span>' +
          '<span class="badge">^NDX ' + F.int(now.close) + '</span>' +
        '</div>' +
        '<p>여섯 지표로 오늘의 자리를 재고, 계획한 비중으로 다시 맞춥니다.</p>' +
        (basis === 'live' && !(liveNote && liveNote.hasLive)
          ? '<p class="note" style="color:var(--amber)">data/live.json 에 실시간 값이 없어 위 두 점수는 마지막 확정 종가 그대로입니다. 값이 들어오면 이 자리에서 다시 계산됩니다.</p>'
          : '') +
        '<div class="row" style="margin-top:10px">' +
          '<button class="btn" type="button" id="shareCard">오늘 자리 카드로 저장</button>' +
          '<a class="btn ghost" href="#/board">판단 남기기</a>' +
          (badCount ? '<a class="badge red" href="#/journal">원칙 미통과 매매 ' + badCount + '건</a>' : '') +
        '</div>' +
      '</section>' +

      /* 매수 지표 제목 옆에 기준 토글 — 따로 한 줄을 차지하지 않게(2026-12-04 지시) */
      '<div class="row" style="justify-content:space-between;align-items:center;margin:18px 0 8px">' +
        '<h2 style="margin:0;font-size:17px">매수 지표</h2>' +
        '<span class="row" style="align-items:center;gap:8px">' +
          '<span class="g-radios" id="homeBasis" role="radiogroup" aria-label="시세 기준">' +
            '<button type="button" role="radio" aria-checked="' + (basis === 'close' ? 'true' : 'false') + '" tabindex="' + (basis === 'close' ? '0' : '-1') +
              '" class="g-rad' + (basis === 'close' ? ' on' : '') + '" data-basis="close"><i class="g-rad-dot" aria-hidden="true"></i><span class="g-rad-tx">정규장</span></button>' +
            (preNow ? '<button type="button" role="radio" aria-checked="' + (basis === 'live' ? 'true' : 'false') + '" tabindex="' + (basis === 'live' ? '0' : '-1') +
              '" class="g-rad' + (basis === 'live' ? ' on' : '') + '" data-basis="live"><i class="g-rad-dot" aria-hidden="true"></i><span class="g-rad-tx">프리마켓</span></button>' : '') +
          '</span>' +
          '<span class="badge ' + ((basis === 'live' || regularNow) && liveNote && liveNote.hasLive ? 'live' : 'grey') + '">' +
            (basis === 'live'
              ? (liveNote && liveNote.hasLive ? (liveNote.label || '실시간(추정)') : '실시간 값 없음 — 확정 종가')
              : (regularNow && liveNote && liveNote.hasLive ? '실시간 · ' + (liveNote.hhmm || '') + ' ET' : '확정(종가) · ' + F.day(asOf))) +
          '</span>' +
          '<button class="btn ghost sm" type="button" id="homeRefresh" aria-label="실시간 시세를 다시 불러옵니다">' +
            '<span class="g-lr-ic" aria-hidden="true">↻</span><span class="g-lr-tx">실시간 새로고침</span>' +
          '</button>' +
        '</span>' +
      '</div>' +
      '<div class="score-grid">' + card('ndx', '') + card('sox', 'sox') + '</div>' +

      liveNoteLine() +
      priceStrip(basis, t) +

      '<div class="daily">' +
        '<div class="block">' +
          '<div class="lab"><b>② 내 자리</b>고점 대비 낙폭</div>' +
          '<div>' +
            '<p class="big-line">' + F.pct(now.dd, 1) + ' <span class="dim">· 고점 ' + F.day(now.peak_date) + ' 이후 ' + now.offset + '거래일</span></p>' +
            '<p class="sub-line">' + (matched || '닮은 사례를 계산하지 못했습니다.') + '</p>' +
            '<div style="margin-top:8px">' + myPos + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="block">' +
          '<div class="lab"><b>③ 어제까지 남긴 판단</b>최근 3건 · 채점</div>' +
          '<div>' + verHtml + '</div>' +
        '</div>' +
        '<div class="block">' +
          '<div class="lab"><b>④ 오늘 할 일</b>리밸런싱 밴드</div>' +
          '<div>' + todo + '</div>' +
        '</div>' +
      '</div>' +

      '<section class="panel">' +
        '<div class="panel-h"><h2>읽을거리</h2><span class="spacer"></span><a class="linkbtn" href="#/readings">전체 보기 →</a></div>' +
        '<div class="read-grid">' + readsFirst + '</div>' +
        (readsRest
          ? '<details class="read-fold"><summary>더 보기 (' + (readCards.length - 1) + ')</summary>' +
              '<div class="read-grid" style="margin-top:12px">' + readsRest + '</div></details>'
          : '') +
      '</section>' +

      '<section class="panel">' +
        '<div class="panel-h"><h2>아침 메일</h2><span class="badge grey">발송은 2차</span></div>' +
        '<p class="note" style="margin-bottom:10px">매일 아침 이 화면의 네 칸을 그대로 메일로 보낼 예정입니다. 지금은 무엇을 보낼지 미리보기만 됩니다.</p>' +
        '<div class="row">' +
          '<button class="btn" type="button" id="mailPreviewBtn">메일 미리보기</button>' +
          '<button class="btn ghost" type="button" id="mailSendBtn">메일 보내기</button>' +
        '</div>' +
        '<div id="mailPreview" style="margin-top:12px"></div>' +
      '</section>' +

      '<section class="panel">' +
        '<div class="panel-h"><h2>주간 요약 메일</h2></div>' +
        '<p class="note" style="margin-bottom:10px">점수·폭락 사례·판단 채점을 한 통으로. 1차 판은 신청 폼만 있고 실제 발송은 준비 중입니다.</p>' +
        '<form id="subForm" class="row" novalidate>' +
          '<input type="email" id="subMail" placeholder="메일 주소" aria-label="메일 주소" ' +
            'style="flex:1;min-width:200px;background:var(--sunken);border:1px solid var(--line2);border-radius:9px;color:var(--tx);padding:9px 11px;font:inherit">' +
          '<button class="btn primary" type="submit">구독 신청</button>' +
        '</form>' +
        '<p class="note">신청 내용은 이 브라우저에만 남습니다(서버로 보내지 않습니다).</p>' +
      '</section>';
      /* 머니팔자 배너는 홈에서 뺐다(2026-12-08 원강 님) — 그 자리에 남는 것은 없다. */

    el('#shareCard', view).addEventListener('click', function () { shareCard(); });

    /* 정규장 / 프리마켓 — 고른 기준을 저장하고 이 화면을 다시 그린다(매수 지표와 같은 값·같은 동그라미).
       프리마켓을 누르면 live.json 을 새로 받아 온다 — 새로고침 단추를 따로 두지 않는다(2026-12-04 지시).
       프리마켓 시간이 아니면 '프리마켓' 단추 자체가 없다(2026-12-11). 화살표 키는 초점을 올기고 누른다. */
    var homeRads = els('#homeBasis [role="radio"]', view);
    homeRads.forEach(function (b, i) {
      b.addEventListener('keydown', function (e) {
        var k = e.key, j = -1;
        if (k === 'ArrowRight' || k === 'ArrowDown') j = (i + 1) % homeRads.length;
        else if (k === 'ArrowLeft' || k === 'ArrowUp') j = (i - 1 + homeRads.length) % homeRads.length;
        else if (k === 'Home') j = 0;
        else if (k === 'End') j = homeRads.length - 1;
        if (j < 0) return;
        e.preventDefault();
        var nb = homeRads[j];
        if (nb) { nb.focus(); nb.click(); }
      });
    });
    els('#homeBasis [data-basis]', view).forEach(function (b) {
      b.addEventListener('click', function () {
        if (!w.Basis) return;
        var want = b.getAttribute('data-basis');
        if (want === 'live') {
          if (Basis.preMarket && !Basis.preMarket()) return;
          b.disabled = true;
          var tx = b.querySelector('.g-rad-tx') || b;
          var t0 = tx.textContent;
          tx.textContent = '불러오는 중…';
          Basis.load(true).then(function () {
            Basis.set('live');
            V.home(liveView());
            var now = el('#homeBasis [data-basis="live"]', view);
            if (now) now.focus();
          }).catch(function () {
            b.disabled = false; tx.textContent = t0;
            toast('실시간 값을 다시 읽지 못했습니다.');
          });
          return;
        }
        Basis.set('close');
        V.home(liveView());
        var nc = el('#homeBasis [data-basis="close"]', view);
        if (nc) nc.focus();
      });
    });

    /* 실시간 새로고침 — live.json 을 다시 읽어 값·기준 시각을 갱신한다(원본 HomeScreen 141행) */
    var rf = el('#homeRefresh', view);
    if (rf) rf.addEventListener('click', function () {
      if (!w.Basis) return;
      var tx = rf.querySelector('.g-lr-tx');
      rf.disabled = true;
      if (tx) tx.textContent = '불러오는 중…';
      Basis.load(true).then(function () {
        V.home(liveView());
        toast(Basis.status().hasLive ? '실시간 값을 다시 읽었습니다.' : 'live.json 이 없어 확정 종가로 남습니다.');
      }).catch(function () {
        rf.disabled = false;
        if (tx) tx.textContent = '실시간 새로고침';
        toast('실시간 값을 다시 읽지 못했습니다.');
      });
    });

    /* 관심 종목 추가/삭제 */
    var wf = el('#watchForm', view);
    if (wf) wf.addEventListener('submit', function (e) {
      e.preventDefault();
      var inp = el('#watchSym', view);
      var sym = (inp.value || '').trim().toUpperCase();
      if (!sym || !/^[A-Z0-9.\-]{1,12}$/.test(sym)) { toast('티커를 영문·숫자로 적어 주세요(국장은 6자리 코드).'); return; }
      /* 증시 탭과 같은 목록(watch.us·watch.kr)에 담는다 — 두 벌로 나뉘지 않게. */
      var added = w.Mkt ? Mkt.addWatch(Mkt.marketOf(sym), sym, sym) : false;
      if (!added) { var list = S.get('watch', []); if (list.indexOf(sym) < 0) { list.push(sym); S.set('watch', list); } }
      inp.value = '';
      V.home(liveView());
    });
    els('[data-unwatch]', view).forEach(function (b) {
      b.addEventListener('click', function (e) {
        /* × 는 관심 해제만 한다 — 줄 클릭(종목 상세)으로 번지지 않게 막는다. */
        e.preventDefault();
        e.stopPropagation();
        var sym = b.getAttribute('data-unwatch');
        if (w.Mkt) Mkt.removeWatch(Mkt.marketOf(sym), sym);
        else S.set('watch', S.get('watch', []).filter(function (x) { return x !== sym; }));
        V.home(liveView());
      });
    });

    /* '내 종목 시세' 줄 — 누르면 그 종목 상세(증시 탭)가 열린다.
       2026-12-05 지적: 표에 줄 클릭이 아예 없어 노트북에서 종목을 눌러도 아무 일도 없었다. */
    els('.ps-row[data-stock]', view).forEach(function (tr) {
      tr.addEventListener('click', function () {
        var sym = tr.getAttribute('data-stock');
        if (!sym) return;
        location.hash = '#/market/stock/' + encodeURIComponent(sym);
      });
    });

    el('#subForm', view).addEventListener('submit', function (e) {
      e.preventDefault();
      var mail = el('#subMail', view).value.trim();
      if (!mail || mail.indexOf('@') < 1) { toast('메일 주소를 확인해 주세요.'); return; }
      var subs = S.get('subscribers', []);
      subs.push({ mail: mail, at: new Date().toISOString() });
      S.set('subscribers', subs);
      el('#subMail', view).value = '';
      toast('준비 중입니다 — 메일 발송은 다음 판에서 붙입니다.');
    });

    el('#mailPreviewBtn', view).addEventListener('click', function () {
      var box = el('#mailPreview', view);
      box.innerHTML = mailPreviewHtml(pf, now, closest, ver);
      toast('미리보기입니다. 실제 발송은 2차 판입니다.');
    });

    el('#mailSendBtn', view).addEventListener('click', function () {
      var subs = S.get('subscribers', []);
      el('#mailPreview', view).innerHTML = '<div class="notice">아침 메일 발송은 2차 판입니다 — 발송 서버와 주소 확인이 먼저 필요합니다.' +
        (subs.length ? ' 지금 신청된 주소는 이 브라우저에 ' + subs.length + '건 남아 있습니다.' : '') + '</div>';
      toast('발송 기능은 2차 판으로 미뤘습니다.');
    });
  };

  /* ------------------------------------------------ 홈: 홈 화면에 추가(설치) 띠
   * 2026-12-03 — 폰에서는 첫 화면 아래 버튼 줄로 밀려 잘 안 보였고, PC에서는 머리말 구석에만 있어 눈에 안 띄었다.
   * 홈을 열자마자 보이는 맨 위에 띠 하나로 올린다. 띠 어디를 눌러도 install.js 가 설치 창(안드로이드·PC)
   * 또는 3단계 안내(아이폰)를 띄운다 — 동작은 install.js 그대로, 여기서는 버튼 하나만 그린다.
   * 이미 홈 화면에서 앱처럼 열렸으면(standalone) install.js 가 html.app-installed 를 붙여 이 띠를 통째로 숨긴다. */
  function installBar() {
    return '<button class="inst-bar" type="button" data-install-entry data-install-open ' +
        'aria-label="홈 화면에 추가 — 앱처럼 주소창 없이 열기">' +
        '<span class="ib-icon" aria-hidden="true">📲</span>' +
        '<span class="ib-copy"><b>홈 화면에 추가</b>' +
          '<span class="ib-sub">앱처럼 주소창 없이 열립니다</span></span>' +
        '<span class="ib-go" aria-hidden="true">추가하기</span>' +
      '</button>';
  }

  /* ------------------------------------------------ 홈: 시세 상태 줄(원본 HomeScreen 90~150행) */
  function liveNoteLine() {
    var live = w.Basis ? Basis.status() : { hasLive: false };
    var at = live.hasLive ? (live.hhmm || '') : F.day(Data.asOf());
    var sess = live.hasLive ? (live.session || '프리마켓') : '정규장';
    return '<p class="note" style="margin:-4px 0 10px">시세 갱신 <b>' + (at || '—') + '</b> KST · ' + esc(sess) +
      ' · 5분 자동' + (live.hasLive ? '' : ' · 마지막 확정 봉 기준') + '</p>';
  }

  /* ------------------------------------------------ 홈: 내 종목 시세 }/>
  /* 보유 + 관심 종목 가격을 고른 기준으로 보여 준다. 색은 앱 규칙(2027-01-01 통일) — 가격은 흰색, 등락은 상승 초록·하락 빨강·보합 흰색. */
  function priceStrip(basis, t) {
    /* 장중 정규장 기준도 지금 체결가로 보여 준다(매수 지표·위 카드와 같은 규칙) */
    var regNow = !!(w.Basis && Basis.marketClock && Basis.marketClock().session === 'regular');
    var showLive = basis === 'live' || regNow;
    /* 로그아웃 — 보유·관심 종목(개인 목록)은 그리지 않는다 */
    if (!signedIn()) {
      return '<section class="panel tight" style="margin-bottom:12px">' +
        '<div class="panel-h"><h2>내 종목 시세</h2></div>' +
        '<p class="note" style="margin:0">로그인하면 보유·관심 종목 가격이 보입니다.</p></section>';
    }
    var syms = [];
    function add(s, mkt) {
      s = String(s || '').trim().toUpperCase();
      if (!s || s === 'CASH') return;
      if (syms.some(function (x) { return x.sym === s; })) return;
      syms.push({ sym: s, mkt: mkt || (/^\d{6}$/.test(s) ? 'kr' : 'us') });
    }
    mktHoldings('us').forEach(function (r) { add(r.sym, 'us'); });
    mktHoldings('kr').forEach(function (r) { add(r.sym, 'kr'); });
    var watch = watchSymbols();
    watch.forEach(function (s) { add(s); });

    if (!syms.length) {
      return '<section class="panel tight" style="margin-bottom:12px">' +
        '<div class="panel-h"><h2>내 종목 시세</h2><span class="note">보유·관심 종목 가격</span></div>' +
        '<p class="note">종목을 추가하면 가격이 표시됩니다. <a href="#/rebalance">리밸런싱에서 보유 넣기 →</a></p>' +
        '<form id="watchForm" class="row" style="margin-top:8px">' +
          '<input id="watchSym" placeholder="관심 티커 (예: NVDA, 005930)" aria-label="관심 티커" ' +
            'style="flex:1;min-width:160px;background:var(--sunken,#0d1428);border:1px solid var(--line2);border-radius:9px;color:var(--tx);padding:8px 10px;font:inherit">' +
          '<button class="btn sm" type="submit">추가</button>' +
        '</form></section>';
    }

    function snapClose(sym) {
      if (sym === 'TQQQ') return t.ndx.detail.close;
      if (sym === 'SOXL') return t.sox.detail.close;
      return null;
    }

    var rows = syms.map(function (x) {
      var sym = x.sym, kr = x.mkt === 'kr';
      var px = null, chg = null, tag = '값 없음', name = '';
      if (kr) {
        var kl = krLiveInfo(sym);
        var mq = (w.Mkt && Mkt.ready) ? Mkt.quote(sym) : null;
        if (kl) {
          px = kl.price; chg = kl.chg; name = kl.name || '';
          tag = kl.src + (kl.at ? ' ' + kl.at : '');
        } else if (mq) {
          px = mq.regPrice; chg = mq.regChg; name = mq.name || '';
          tag = '증시 스냅샷 ' + (w.Mkt.time ? Mkt.time(mq.snapAt) : '');
        } else {
          tag = '값 없음(국장)';
        }
      } else {
        var q = w.Basis ? Basis.quote(sym) : null;
        var closePx = (q && (q.close || q.prevClose)) || snapClose(sym);
        var useLive = showLive && q;
        px = useLive ? q.price : closePx;
        chg = useLive ? q.changePct : null;
        tag = useLive
          ? ((q.session || '최근 체결') + ' ' + (q.hhmm || ''))
          : (closePx ? '종가' : '값 없음');
        var le = liveSymEntry(sym);
        name = (le && le.name) || '';
      }
      var color = 'var(--tx2)';
      if (chg !== null && chg !== undefined) {
        color = chg > 0 ? 'var(--green)' : chg < 0 ? 'var(--red)' : 'var(--tx)';
      }
      var pxTxt = px === null || px === undefined ? '—'
        : (kr ? Math.round(px).toLocaleString('ko-KR') + '원'
          : '$' + (px >= 1000 ? px.toFixed(0) : px.toFixed(2)));
      return '<tr class="ps-row" data-stock="' + esc(sym) + '" title="' + esc((name || sym) + ' 상세 보기') + '">' +
        '<td><b>' + esc(sym) + '</b>' + (kr ? ' <span class="dim small">국장</span>' : '') +
          (watch.indexOf(sym) >= 0 || watch.indexOf(sym + '.KS') >= 0
            ? ' <button class="linkbtn del" type="button" data-unwatch="' + esc(sym) + '" aria-label="관심 종목에서 지우기">×</button>' : '') +
          (name ? '<div class="dim small" style="font-weight:400">' + esc(name) + '</div>' : '') + '</td>' +
        '<td class="mono" style="color:' + (px ? 'var(--tx)' : 'var(--dim)') + '">' + pxTxt + '</td>' +
        '<td class="mono" style="color:' + color + '">' + (chg === null || chg === undefined ? '—' : F.signed(chg, 2) + '%') + '</td>' +
        '<td class="dim small">' + esc(tag) + '</td></tr>';
    }).join('');

    return '<section class="panel tight" style="margin-bottom:12px">' +
      '<div class="panel-h"><h2>내 종목 시세</h2><span class="note">' +
        (basis === 'live' ? '프리마켓(최근 체결) 기준' : '정규장 종가 기준') + ' · 5분 갱신</span></div>' +
      '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>종목</th><th>가격</th><th>등락</th><th>기준</th></tr></thead><tbody>' +
        rows + '</tbody></table></div>' +
      '<p class="note">가격은 흰색, 등락은 오르면 초록·내리면 빨강으로 표시합니다(국장·미장 같음). ' +
        '값이 없는 종목은 ‘—’로 두고 지어내지 않습니다.</p>' +
      '<form id="watchForm" class="row" style="margin-top:8px">' +
        '<input id="watchSym" placeholder="관심 티커 추가 (예: NVDA, 005930)" aria-label="관심 티커" ' +
          'style="flex:1;min-width:160px;background:var(--sunken,#0d1428);border:1px solid var(--line2);border-radius:9px;color:var(--tx);padding:8px 10px;font:inherit">' +
        '<button class="btn sm" type="submit">추가</button>' +
      '</form></section>';
  }

  /* 아침 메일 미리보기 — 오늘 화면의 네 칸을 메일 모양으로 */
  function mailPreviewHtml(pf, now, closest, ver) {
    var t = Data.scores.targets;
    var lines = '<p style="margin:0 0 4px;color:#9aa5b6;font-size:12px">스톡 리밸런싱 · Stock Rebalancing · ' + F.day(F.today()) + ' 아침</p>';
    var out = '<div style="border:1px solid var(--line2);border-radius:12px;overflow:hidden;background:var(--sunken)">' +
      '<div style="padding:14px 16px;background:#2b3342;border-bottom:1px solid var(--line)">' + lines +
        '<b style="font-size:15px">오늘의 네 칸</b></div><div style="padding:14px 16px">';
    out += '<p style="margin:0 0 6px"><b>① 두 점수</b> — TQQQ ' + F.num(t.ndx.score) + ' (' + esc(t.ndx.verdict.label) + ') · SOXL ' +
      F.num(t.sox.score) + ' (' + esc(t.sox.verdict.label) + ')</p>';
    out += '<p style="margin:0 0 6px"><b>② 내 자리</b> — 고점 대비 ' + F.pct(now.dd, 1) + ', 고점 ' + F.day(now.peak_date) + ' 이후 ' + now.offset + '거래일. ' +
      (closest ? '가장 닮은 날 ' + esc(closest.short) + ' ' + F.day(closest.now_match.date) + ' → 그 뒤 30거래일 ' + F.pct(closest.now_match.fwd30, 1) + '.' : '') + '</p>';
    if (pf) {
      out += '<p style="margin:0 0 6px"><b>내 계좌</b> — 총 ' + F.int(pf.totalValue) + '원' +
        (pf.rate ? ' (환율 ' + F.int(pf.rate) + '원 기준, 미국장 환산)' : ' (환율 값 없음 — 국장만)') +
        ', 평가손익 ' + F.signed(pf.pl, 0) + '원, 밴드 이탈 ' + pf.out + '종목.</p>';
    } else {
      out += '<p style="margin:0 0 6px"><b>내 계좌</b> — 보유 입력이 없습니다.</p>';
    }
    out += '<p style="margin:0 0 6px"><b>③ 어제까지 남긴 판단</b> — ' +
      (ver.length ? ver.slice(0, 3).map(function (v) {
        return F.day(v.r.date) + ' ' + esc(v.r.call) + ' ' + (v.ret === null ? '대기' : GRADE_TEXT[v.grade]);
      }).join(' · ') : '없음') + '</p>';
    out += '<p style="margin:0 0 0"><b>④ 오늘 할 일</b> — ' + (pf ? (pf.out ? pf.out + '종목 밴드 이탈, 표에서 수량 확인' : '오늘은 없음') : '보유를 먼저 넣어 주세요') + '</p>';
    out += '</div><div style="padding:10px 16px;border-top:1px solid var(--line);color:#9aa5b6;font-size:11px">' +
      '정보 제공·복기 목적. 매수·매도 추천이 아닙니다. 기준일 ' + F.day(Data.asOf()) + ' 종가 · 글 Verdictjang</div></div>';
    return out;
  }

  /* ------------------------------------------------------------ 공유 카드 (canvas → PNG) */
  function roundRect(x, c, rx, ry, wd, ht, r) {
    c.beginPath();
    c.moveTo(rx + r, ry);
    c.lineTo(rx + wd - r, ry);
    c.quadraticCurveTo(rx + wd, ry, rx + wd, ry + r);
    c.lineTo(rx + wd, ry + ht - r);
    c.quadraticCurveTo(rx + wd, ry + ht, rx + wd - r, ry + ht);
    c.lineTo(rx + r, ry + ht);
    c.quadraticCurveTo(rx, ry + ht, rx, ry + ht - r);
    c.lineTo(rx, ry + r);
    c.quadraticCurveTo(rx, ry, rx + r, ry);
    c.closePath();
  }

  function shareCard() {
    var W = 1200, H = 630;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var c = cv.getContext('2d');
    var t = Data.scores.targets, now = Data.now(), closest = Data.closestCase();
    var KR = '"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif';

    var g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#2b3342'); g.addColorStop(0.55, '#1b202a'); g.addColorStop(1, '#212a37');
    c.fillStyle = g; c.fillRect(0, 0, W, H);

    c.strokeStyle = '#3a4351'; c.lineWidth = 2;
    c.strokeRect(28, 28, W - 56, H - 56);

    c.fillStyle = '#e8ecf4';
    c.font = '700 40px ' + KR;
    c.fillText('스톡 리밸런싱', 72, 108);
    c.fillStyle = '#949fb1';
    c.font = '600 20px ' + KR;
    c.fillText('STOCK REBALANCING', 74, 140);

    c.textAlign = 'right';
    c.fillStyle = '#b3bdcb';
    c.font = '500 20px ' + KR;
    c.fillText(F.day(F.today()), W - 76, 108);
    c.fillStyle = '#949fb1';
    c.font = '400 15px ' + KR;
    c.fillText('기준일 ' + F.day(Data.asOf()) + ' 종가 · 지연 데이터', W - 76, 138);
    c.textAlign = 'left';

    function panel(x, y, wd, ht, key, color) {
      c.fillStyle = 'rgba(37,44,58,.8)';
      roundRect(c, c, x, y, wd, ht, 18); c.fill();
      c.strokeStyle = '#4c5668'; c.lineWidth = 1.5;
      roundRect(c, c, x, y, wd, ht, 18); c.stroke();
      c.fillStyle = color;
      roundRect(c, c, x, y + 22, 5, ht - 44, 3); c.fill();

      var s = t[key];
      c.fillStyle = '#b3bdcb';
      c.font = '600 22px ' + KR;
      c.fillText(s.symbol + ' · ' + s.label, x + 30, y + 44);
      c.fillStyle = '#e8ecf4';
      c.font = '800 78px ' + KR;
      var numText = F.num(s.score);
      c.fillText(numText, x + 28, y + 132);
      var numW = c.measureText(numText).width;
      c.fillStyle = '#949fb1';
      c.font = '500 22px ' + KR;
      c.fillText('/ 100', x + 28 + numW + 14, y + 132);
      c.fillStyle = color;
      c.font = '700 24px ' + KR;
      c.fillText(s.verdict.label, x + 30, y + 172);
      c.fillStyle = '#9aa5b6';
      c.font = '400 17px ' + KR;
      c.fillText(s.verdict.sub, x + 30, y + 200);
    }
    panel(72, 180, 500, 220, 'ndx', '#6a9ae0');
    panel(628, 180, 500, 220, 'sox', '#43b795');

    c.fillStyle = '#e8ecf4';
    c.font = '700 27px ' + KR;
    c.fillText('고점 대비 ' + F.pct(now.dd, 1) + '  ·  고점 ' + F.day(now.peak_date) + ' 이후 ' + now.offset + '거래일', 74, 462);

    if (closest) {
      var m = closest.now_match;
      c.fillStyle = '#9aa5b6';
      c.font = '400 19px ' + KR;
      c.fillText('가장 닮은 사례  ' + closest.short + ' ' + F.day(m.date) + ' (고점 +' + m.day + '거래일)  →  그 뒤 30거래일 ' + F.pct(m.fwd30, 1), 74, 498);
    }

    c.fillStyle = '#7c8798';
    c.font = '400 15px ' + KR;
    c.fillText('정보 제공·복기 목적. 매수·매도 추천이 아닙니다.  여섯 지표는 원본 앱(v2.7.0) 식 그대로 계산했습니다.', 74, 566);

    try {
      var a = document.createElement('a');
      a.href = cv.toDataURL('image/png');
      a.download = '오늘자리-' + F.today() + '.png';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast('공유 카드를 저장했습니다 — 오늘자리-' + F.today() + '.png');
    } catch (e) {
      toast('카드를 만들지 못했습니다(브라우저 제한).');
    }
  }

  /* ------------------------------------------------------------ 점수 상세 */
  /* 반도체 2단계 브레이크 — 점수 상세(#/score/sox)에서도 매수 지표와 같은 값·같은 판정을 보여 준다.
     값은 data/crashes_sox.json(실제 ^SOX 일봉 계산). 형식은 이 화면의 다른 패널과 같은 panel·kv·tbl. */
  function soxBrakePanel() {
    var b = (w.Data && Data.brake) ? Data.brake('sox') : null;
    if (!b) return '';
    var n = Data.nowFor('sox');
    var bt = Data.backtest('sox');
    function row(name, cell) {
      return '<tr><td>' + name + '</td>' +
        '<td class="mono">' + cell.n + (cell.done !== null && cell.done !== undefined && cell.done !== cell.n ? '<div class="dim small">완결 ' + cell.done + '</div>' : '') + '</td>' +
        '<td class="mono ' + (cell.mean === null ? 'dim' : (cell.mean < 0 ? 'neg' : 'pos')) + '">' + (cell.mean === null ? '—' : F.pct(cell.mean, 2)) + '</td>' +
        '<td class="mono">' + (cell.win === null ? '—' : F.num(cell.win, 1) + '%') + '</td></tr>';
    }
    var A = bt.filterA['213'], B = bt.filterB['213'], P = bt.plain['213'];
    return '<div class="panel">' +
      '<div class="panel-h"><h2>2단계 · 업황·금리 브레이크</h2>' +
        '<span class="badge ' + (b.pass ? 'good' : 'amber') + '">' + (b.pass ? '조건 충족' : '경보 유지') + '</span></div>' +
      '<dl class="kv">' +
        '<div><dt>① SOX 고점 대비 낙폭</dt><dd class="neg">' + F.pct(b.dd, 1) + ' <small>' + (b.band ? '바닥권 −35~−53%' : '바닥권 아님') + '</small></dd></div>' +
        '<div><dt>② 하락 경과</dt><dd>' + F.num(b.months, 1) + '개월 <small>' + (b.dur_ok ? '8~14개월 구간' : '보고서 기준 8~14개월 전') + '</small></dd></div>' +
        '<div><dt>SOX 고점 → 지금</dt><dd>' + F.day(n.peak_date) + ' ' + F.fixed(n.peak_close, 2) + ' → ' + F.fixed(n.close, 2) + '</dd></div>' +
        '<div><dt>SOX 저점</dt><dd>' + F.day(n.trough) + ' ' + F.fixed(n.trough_close, 2) + ' <small>' + F.pct(n.dd_trough, 1) + '</small></dd></div>' +
      '</dl>' +
      '<p class="note">③ 반도체 90점은 매수 신호가 아닌 경보입니다 — +21거래일 평균 +8.68% · 승률 59.1%(전체 거래일 58.9%와 유사). 금리 방향과 업황을 함께 보세요. ' +
        '점수는 원강 님 앱 계산식 그대로이고, 이 브레이크는 그 위에 얹어 90점을 넘어도 판정을 경보로 내립니다.</p>' +
      '<div class="tbl-wrap" style="margin-top:8px"><table class="tbl wrap1" style="table-layout:fixed;width:100%"><colgroup><col style="width:40%"><col style="width:20%"><col style="width:22%"><col style="width:18%"></colgroup><thead><tr><th>구간</th><th>건수</th><th>+21일 평균</th><th>승률</th></tr></thead><tbody>' +
        row('90점 단독 <span class="dim small">— 보고서(2026-11-20)</span>', { n: 24, done: 22, mean: 8.68, win: 59.1 }) +
        row('90점 단독 <span class="dim small">— 이 사이트 재계산</span>', P) +
        row('필터 A · 90점 + SOX −35% 이상 하락', A) +
        row('필터 B · 필터 A + 하락 6개월 이상', B) +
        row('전체 거래일 <span class="dim small">— 아무 날이나 산 경우</span>', { n: bt.all_days.n, done: bt.all_days.n, mean: bt.all_days.mean, win: bt.all_days.win }) +
      '</tbody></table></div>' +
      '<p class="note">필터 A는 ' + A.n + '건(완결 ' + A.done + '건)만 남아 <b>참고용</b>입니다. 그래도 +21거래일 평균 ' + F.pct(P.mean, 2) + ' → ' + F.pct(A.mean, 2) + ', 승률 ' + F.num(P.win, 1) + '% → ' + F.num(A.win, 1) + '%로 방향은 개선됩니다. ' +
        '자세한 계산식·걸러진 날은 <a href="#/gauge">매수 지표 → 반도체 SOXL</a>에 있습니다.</p>' +
      '</div>';
  }

  V.score = function (view, arg) {
    if (arg === 'ndx' || arg === 'sox') scoreTab = arg;
    var s = Data.scores.targets[scoreTab];
    var weights = s.rows.reduce(function (a, r) { return a + r.weight; }, 0);
    var contrib = s.rows.reduce(function (a, r) { return a + r.contribution; }, 0);
    var d = s.detail;

    var ladder = [
      { lv: 90, t: '90 이상', a: '계획의 50% 투입', sub: '1년에 한 번 수준으로 오는 자리입니다' },
      { lv: 80, t: '80 ~ 90', a: '계획의 25% 투입', sub: '1차 진입 자리입니다' },
      { lv: 70, t: '70 ~ 80', a: '계획의 25% 투입', sub: '바닥의 시작 구간입니다' },
      { lv: 50, t: '50 ~ 70', a: '관망', sub: '조정은 맞지만 아직 아닙니다' },
      { lv: 0, t: '50 미만', a: '신규 매수 아님', sub: '아직 바닥 자리가 아닙니다' }
    ];
    var ladderHtml = ladder.map(function (x) {
      var on = s.verdict.level === x.lv;
      return '<div class="row" style="gap:10px;padding:7px 10px;border-radius:9px;' +
        (on ? 'background:#2c3a52;border:1px solid #4a6b96' : 'border:1px solid transparent') + '">' +
        '<span class="badge ' + (on ? 'blue' : 'grey') + '" style="min-width:78px;justify-content:center">' + x.t + '</span>' +
        '<b style="font-size:13.5px">' + x.a + '</b><span class="dim small">' + x.sub + '</span></div>';
    }).join('');

    var rows = s.rows.map(function (r) {
      return '<tr><td>' + esc(r.name) + '</td>' +
        '<td class="mono">' + esc(r.raw_display) + esc(r.unit) + '</td>' +
        '<td class="mono">' + F.num(r.converted) + '</td>' +
        '<td class="mono dim">' + F.fixed(r.weight, 2) + '</td>' +
        '<td class="mono">' + F.fixed(r.contribution, 2) + '</td></tr>';
    }).join('');

    var maxDiff = 0;
    var ver = (Data.scores.verify_app_vs_calc || []).map(function (c2) {
      var d1 = Math.abs((c2.app[0] || 0) - (c2.calc[0] || 0));
      var d2 = Math.abs((c2.app[1] || 0) - (c2.calc[1] || 0));
      var diff = Math.max(d1, d2);
      maxDiff = Math.max(maxDiff, diff);
      var cls = diff <= 0.05 ? 'good' : diff <= 0.3 ? 'blue' : 'red';
      var label = diff <= 0.05 ? '일치' : diff <= 0.3 ? '근사 (±' + F.num(diff, 1) + ')' : '다름 (' + F.num(diff, 1) + ')';
      return '<tr><td class="mono">' + F.day(c2.date) + '</td><td class="mono">' + F.num(c2.app[0]) + ' / ' + F.num(c2.app[1]) +
        '</td><td class="mono">' + F.num(c2.calc[0]) + ' / ' + F.num(c2.calc[1]) + '</td><td>' +
        '<span class="badge ' + cls + '">' + label + '</span></td></tr>';
    }).join('');

    view.innerHTML =
      '<section class="hero"><div class="crumb"><a href="#/">홈</a> / 점수 상세</div>' +
        '<h1>' + esc(s.label) + ' <span class="dim" style="font-size:14px">' + esc(s.symbol) + '</span></h1>' +
        '<p>기준일 ' + F.day(s.as_of) + ' 종가 · 여섯 지표를 0~100으로 환산해 가중 평균</p></section>' +

      '<div class="panel">' +
        '<div class="row" style="justify-content:space-between;align-items:flex-start">' +
          '<div><div class="score-big">' + F.num(s.score) + '<small>/ 100</small></div>' +
            '<div class="verdict"><b>' + esc(s.verdict.label) + '</b><span>' + esc(s.verdict.sub) + '</span></div></div>' +
          '<div class="tabs">' +
            '<button class="chip ' + (scoreTab === 'ndx' ? 'on' : '') + '" data-tab="ndx">TQQQ · 나스닥</button>' +
            '<button class="chip ' + (scoreTab === 'sox' ? 'on' : '') + '" data-tab="sox">SOXL · 반도체</button>' +
          '</div>' +
        '</div>' +
        '<div style="margin-top:14px">' + ladderHtml + '</div>' +
      '</div>' +

      (scoreTab === 'sox' ? soxBrakePanel() : '') +

      '<div class="panel">' +
        '<div class="panel-h"><h2>지표 여섯</h2><span class="note">값 → 변환값(0~100) → 기여도(변환값 × 가중치)</span></div>' +
        '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
          '<th>지표</th><th>값</th><th>변환값</th><th>가중치</th><th>기여도</th>' +
        '</tr></thead><tbody>' + rows +
        '<tr class="sum"><td>합</td><td>—</td><td>—</td><td class="mono">' + F.fixed(weights, 2) + '</td><td class="mono">' + F.fixed(contrib, 2) + '</td></tr>' +
        '</tbody></table></div>' +
        '<p class="note">기여도 합 ÷ 가중치 합 = ' + F.fixed(contrib, 2) + ' ÷ ' + F.fixed(weights, 2) + ' = ' + F.fixed(contrib / weights, 2) +
          ' → 소수 1자리 반올림 <b>' + F.num(s.score) + '</b>. 값이 없는 지표는 빼고 남은 가중치 합으로 나눕니다. 0~100을 벗어난 값은 잘라 냅니다.</p>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>계산에 쓴 자료</h2></div>' +
        '<dl class="kv">' +
          '<div><dt>종가</dt><dd>' + F.fixed(d.close, 2) + '</dd></div>' +
          '<div><dt>5년 최고 종가</dt><dd>' + F.fixed(d.peak, 2) + ' <small>' + F.day(d.peak_date) + '</small></dd></div>' +
          '<div><dt>200일선</dt><dd>' + F.fixed(d.ma200, 2) + '</dd></div>' +
          '<div><dt>VIX</dt><dd>' + F.fixed(d.vix, 2) + '</dd></div>' +
          '<div><dt>VIX 50일 평균</dt><dd>' + F.fixed(d.ma50_vix, 2) + '</dd></div>' +
          '<div><dt>VIX 백분위 표본</dt><dd>' + d.vix_samples + ' <small>거래일</small></dd></div>' +
        '</dl>' +
        '<p class="note">TQQQ·SOXL·VIX 일봉(2026-11-20까지)에서 계산했습니다. 낙폭의 최고점 창은 5년(1260거래일), 200일선은 200거래일 평균, RSI는 와일더 14입니다.</p>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>점수 이력</h2>' +
          '<div class="tabs" style="margin-left:auto">' +
            '<button class="chip on" data-hist="daily">일별(최근 400거래일)</button>' +
            '<button class="chip" data-hist="weekly">주별(전체)</button>' +
          '</div></div>' +
        '<div class="legend"><span><i style="background:#6a9ae0"></i>TQQQ · 나스닥</span><span><i style="background:#43b795"></i>SOXL · 반도체</span></div>' +
        '<div class="chart-box" id="histChart"></div>' +
        '<p class="note" id="histNote"></p>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>원본 앱 값과 대조</h2><span class="note">원본 앱이 남긴 점수(gauge_scores.json)와 이 사이트 계산값</span></div>' +
        '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>날짜</th><th>원본 앱 (TQQQ / SOXL)</th><th>이 사이트 계산</th><th>판정</th></tr></thead>' +
        '<tbody>' + ver + '</tbody></table></div>' +
        '<p class="note">가장 큰 차이 ' + F.num(maxDiff, 2) + '점. 원본 앱이 저장해 둔 점수와 같은 식·같은 일봉으로 다시 계산한 값입니다. ' +
          '주간 RSI의 마지막 주 처리와 VIX 창의 미세한 차이로 0.1~0.2점 어긋날 수 있어 ±0.3점 안은 <b>근사</b>로 표시했습니다.</p>' +
      '</div>';

    on(view, 'click', '[data-tab]', function (e, t) {
      scoreTab = t.getAttribute('data-tab');
      V.score(liveView(), scoreTab);
    });

    var histMode = 'daily';
    function drawHist() {
      var src = histMode === 'daily' ? Data.scores.history.daily : Data.scores.history.weekly;
      var ndx = [], sox = [];
      src.forEach(function (r, i) { ndx.push([i, r[1]]); sox.push([i, r[2]]); });
      var ticks = [];
      var n = src.length;
      [0, Math.floor(n / 4), Math.floor(n / 2), Math.floor(3 * n / 4), n - 1].forEach(function (i) {
        if (i >= 0 && i < n) ticks.push({ x: i, label: F.day(src[i][0]).slice(2) });
      });
      Charts.line(el('#histChart', view), {
        height: 240,
        series: [
          { name: 'TQQQ', color: '#6a9ae0', points: ndx, width: 1.7 },
          { name: 'SOXL', color: '#43b795', points: sox, width: 1.7 }
        ],
        xMin: 0, xMax: n - 1, yMin: 0, yMax: 100,
        yTicks: [0, 25, 50, 70, 80, 90, 100],
        xTicks: ticks,
        hlines: [
          { y: 90, color: '#3f8168', label: '90', dash: '4 4' },
          { y: 70, color: '#525c6e' },
          { y: 50, color: '#525c6e' }
        ],
        markers: [
          { x: n - 1, y: src[n - 1][1], color: '#6a9ae0', r: 3 },
          { x: n - 1, y: src[n - 1][2], color: '#43b795', r: 3 }
        ]
      });
      if (w.ChartFS) w.ChartFS.attach(el('#histChart', view), {
        id: 'hist|' + histMode,
        title: '점수 이력 · ' + (histMode === 'daily' ? '일별(최근 400거래일)' : '주별(전체)'),
        short: '점수 이력 · ' + (histMode === 'daily' ? '일별' : '주별')
      });
      el('#histNote', view).textContent = histMode === 'daily'
        ? '최근 400거래일 일별 점수. 마지막 점 ' + F.day(src[n - 1][0]) + ' — TQQQ ' + F.num(src[n - 1][1]) + ', SOXL ' + F.num(src[n - 1][2])
        : '전체 기간(2011~) 주별 최고 점수. 주마다 그 주의 가장 높은 값 하나.';
      els(view, '[data-hist]').forEach(function (b) {
        b.classList.toggle('on', b.getAttribute('data-hist') === histMode);
      });
    }
    on(view, 'click', '[data-hist]', function (e, t) {
      histMode = t.getAttribute('data-hist');
      drawHist();
    });
    drawHist();
  };

  /* ------------------------------------------------------------ 폭락 사례 목록 */
  /* 나열은 시간 순 하나(고점 날짜 오래된 것 → 최신). 정렬 토글은 두지 않는다(무아 님 2026-11-28). */
  V.crash = function (view) {
    var now = Data.now();
    var cases = Data.crashes.cases.slice().sort(function (a, b) { return a.peak < b.peak ? -1 : (a.peak > b.peak ? 1 : 0); });

    var rows = cases.map(function (c) {
      var m = c.now_match;
      return '<tr data-case="' + c.id + '" style="cursor:pointer">' +
        '<td><b style="color:' + c.color + '">■</b> ' + esc(c.name) + '<div class="dim small">' + esc(c.tag) + ' · ' + esc(c.index) + '</div></td>' +
        '<td class="mono">' + F.day(c.peak) + '<div class="dim small">' + F.fixed(c.peak_close, 2) + '</div></td>' +
        '<td class="mono">' + F.day(c.trough) + '<div class="dim small">' + F.fixed(c.trough_close, 2) + '</div></td>' +
        '<td class="mono neg">' + F.pct(c.dd, 1) + '</td>' +
        '<td class="mono">' + F.int(c.days_to_trough) + '</td>' +
        '<td class="mono">' + F.int(c.days_to_recovery) + '</td>' +
        '<td class="mono">' + (m ? esc(c.name) + ' · ' + F.day(m.date) + '<div class="dim small">고점 +' + m.day + '일 · 낙폭 ' + F.pct(m.dd, 1) + '</div>' : '—') + '</td>' +
        '<td class="mono">' + (m ? F.num(m.distance, 2) : '—') + '</td>' +
        '<td class="mono ' + (m && m.fwd30 !== null && m.fwd30 < 0 ? 'neg' : 'pos') + '">' + (m ? F.pct(m.fwd30, 1) : '—') + '</td>' +
        '</tr>';
    }).join('');

    view.innerHTML =
      '<section class="hero"><div class="crumb"><a href="#/">홈</a> / 폭락 사례</div>' +
        '<h1>폭락 6사례</h1>' +
        '<p>고점 종가를 0%로 두고 다시 계산한 경로. 지금 지표와 가장 닮은 날을 사례마다 하나씩 뽑았습니다.</p></section>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>지금 위치</h2><span class="note">' + esc(now.source) + ' · ' + F.day(now.as_of) + '</span></div>' +
        '<dl class="kv">' +
          '<div><dt>지수 종가</dt><dd>' + F.fixed(now.close, 2) + '</dd></div>' +
          '<div><dt>고점 대비 낙폭</dt><dd class="neg">' + F.pct(now.dd, 2) + '</dd></div>' +
          '<div><dt>고점 · 경과</dt><dd>' + F.day(now.peak_date) + ' <small>' + now.offset + '거래일</small></dd></div>' +
          '<div><dt>200일선 이격</dt><dd>' + F.pct(now.gap, 2) + '</dd></div>' +
          '<div><dt>일간 RSI(14)</dt><dd>' + F.num(now.rsi) + '</dd></div>' +
          '<div><dt>VIX / 50일 평균</dt><dd>' + F.fixed(now.vix, 2) + ' <small>' + F.num(now.vix_ratio, 2) + '배 · 1년 ' + F.num(now.vix_pct, 1) + '%</small></dd></div>' +
        '</dl>' +
        '<p class="note">' + esc(now.window_note) + '</p>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>사례 표</h2><span class="note">고점 날짜 시간 순</span></div>' +
        '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
          '<th>사례</th><th>고점</th><th>저점</th><th>낙폭</th><th>저점까지</th><th>회복까지</th>' +
          '<th>그 사례와 닮은 날</th><th>거리</th><th>그 뒤 30일</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<p class="note">각 사례 안에서 현재와 지표가 가장 가까운 하루를 골랐습니다. 거리 = 네 지표(낙폭·200일선·RSI·VIX)의 차이를 각 10눈금으로 나눈 평균. 작을수록 닮았습니다. VIX가 없던 1929·1987은 세 지표로만 계산합니다. 표의 줄을 누르면 사례로 들어갑니다.</p>' +
      '</div>' +

      '<div class="case-grid">' + cases.map(function (c) {
        return '<a class="case-card" href="#/crash/' + c.id + '" style="border-left-color:' + c.color + '">' +
          '<div class="top"><span class="nm">' + esc(c.short) + '</span><span class="dd">' + F.pct(c.dd, 1) + '</span></div>' +
          '<div class="meta">' + esc(c.name) + '</div>' +
          '<div class="meta">' + F.day(c.peak) + ' → ' + F.day(c.trough) + ' · ' + F.int(c.days_to_trough) + '거래일</div>' +
          '</a>';
      }).join('') + '</div>';

    on(view, 'click', 'tr[data-case]', function (e, t) {
      location.hash = '#/crash/' + t.getAttribute('data-case');
    });
  };

  /* ------------------------------------------------------------ 폭락 사례 상세 */
  V.crashDetail = function (view, id) {
    var c = Data.caseById(id);
    if (!c) { view.innerHTML = '<div class="empty">없는 사례입니다. <a href="#/crash">목록으로</a></div>'; return; }
    var cases = Data.crashes.cases;
    var idx = cases.indexOf(c);
    var prev = cases[(idx - 1 + cases.length) % cases.length];
    var next = cases[(idx + 1) % cases.length];
    var m = c.now_match;

    function metric(label, v, unit, digits) {
      return '<div><dt>' + label + '</dt><dd>' + (v === null || v === undefined ? '—' : F.fixed(v, digits === undefined ? 2 : digits)) +
        (v === null || v === undefined ? '' : (unit || '')) + '</dd></div>';
    }

    var pointRows = '';
    if (c.path && c.path.length) {
      var picks = [0, 5, 10, 22, 30, 45, 60, 90, 120, 180, 252];
      pointRows = picks.map(function (d) {
        var p = null;
        for (var i = 0; i < c.path.length; i++) {
          if (Math.abs(c.path[i][0] - d) <= 1.5) { p = c.path[i]; }
        }
        return '<tr><td class="mono">+' + d + '</td><td class="mono">' + (p ? F.pct(p[1], 2) : '—') + '</td></tr>';
      }).join('');
    }

    view.innerHTML =
      '<section class="hero"><div class="crumb"><a href="#/">홈</a> / <a href="#/crash">폭락 사례</a> / ' + esc(c.short) + '</div>' +
        '<h1 style="color:' + c.color + '">' + esc(c.name) + '</h1>' +
        '<p>' + esc(c.tag) + ' · ' + esc(c.index) + ' 기준 · 고점 ' + F.day(c.peak) + ' (' + F.fixed(c.peak_close, 2) + ') → 저점 ' +
          F.day(c.trough) + ' (' + F.fixed(c.trough_close, 2) + ')</p></section>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>경로</h2>' +
          '<div class="tabs" style="margin-left:auto">' +
            '<button class="chip ' + (crashScale === 'peak' ? 'on' : '') + '" data-scale="peak">고점 기준</button>' +
            '<button class="chip ' + (crashScale === 'trough' ? 'on' : '') + '" data-scale="trough">저점 기준</button>' +
          '</div></div>' +
        '<div class="chart-box" id="caseChart"></div>' +
        '<p class="note" id="caseNote"></p>' +
      '</div>' +

      '<div class="grid g2">' +
        '<div class="panel">' +
          '<div class="panel-h"><h2>사례 값</h2></div>' +
          '<dl class="kv">' +
            metric('최대 낙폭', c.dd, '%', 1) +
            metric('저점까지', c.days_to_trough, '거래일', 0) +
            metric('전고점 회복까지', c.days_to_recovery, '거래일', 0) +
            '<div><dt>최악의 하루</dt><dd style="font-size:13px">' + esc(c.worst || '—') + '</dd></div>' +
            '<div><dt>90점 첫 돌파</dt><dd style="font-size:13px">' + esc(c.first90 || '—') + '</dd></div>' +
            metric('고점 당시 점수', c.peak_score, '점', 0) +
            metric('저점 당시 점수', c.trough_score, '점', 0) +
          '</dl>' +
        '</div>' +
        '<div class="panel">' +
          '<div class="panel-h"><h2>고점 당시 지표</h2></div>' +
          '<dl class="kv">' +
            metric('RSI(14)', c.peak_rsi, '', 1) +
            metric('200일선 이격', c.peak_gap, '%', 1) +
            metric('VIX', c.peak_vix, '', 2) +
            metric('20일 실현변동성', c.peak_vol, '%', 1) +
            metric('CAPE', c.peak_cape, '', 2) +
            metric('미 10년 금리', c.peak_10y, '%', 2) +
          '</dl>' +
          '<p class="note">비어 있는 값(—)은 원본에 그 값이 없는 것입니다. 지어내지 않았습니다.</p>' +
        '</div>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>그 사례와 닮은 날</h2>' +
          (m ? '<span class="badge blue">거리 ' + F.num(m.distance, 2) + '</span>' : '') + '</div>' +
        (m ?
          '<p class="sub-line">' + F.day(m.date) + ' (고점 +' + m.day + '거래일) · 낙폭 ' + F.pct(m.dd, 1) +
            ' · 200일선 ' + F.pct(m.gap, 1) + ' · RSI ' + F.num(m.rsi) + ' · VIX ' + F.num(m.vix, 2) + '</p>' +
          '<dl class="kv" style="margin-top:12px">' +
            '<div><dt>그 날 이후 30거래일</dt><dd class="' + (m.fwd30 !== null && m.fwd30 < 0 ? 'neg' : 'pos') + '">' + F.pct(m.fwd30, 1) + '</dd></div>' +
            '<div><dt>90거래일</dt><dd class="' + (m.fwd90 !== null && m.fwd90 < 0 ? 'neg' : 'pos') + '">' + F.pct(m.fwd90, 1) + '</dd></div>' +
            '<div><dt>180거래일</dt><dd class="' + (m.fwd180 !== null && m.fwd180 < 0 ? 'neg' : 'pos') + '">' + F.pct(m.fwd180, 1) + '</dd></div>' +
          '</dl>' +
          '<p class="sub-line" style="margin-top:10px">같은 경과일(지금 = 고점 +' + Data.now().offset + '거래일)에서 이 사례의 낙폭은 ' +
            (c.sameDay === null || c.sameDay === undefined ? '—' : F.pct(c.sameDay, 1)) + ' 입니다.</p>' +
          '<div class="row" style="margin-top:12px"><button class="btn" type="button" id="jumpAnalog">이 날을 과거 대입에서 보기 →</button></div>' +
          '<div class="notice" style="margin-top:10px"><b>닮은 지점은 \'그때 이랬다\'만 알려줍니다.</b> ' +
            '\'그래서 그다음에 왜 그렇게 됐는지\'는 알려주지 않습니다.' +
            (m.metricsUsed < 4 ? '<div class="dim small" style="margin-top:4px">이 사례는 원본 자료에 VIX가 없어 <b>세 지표로만</b> 거리를 쟀습니다.</div>' : '') +
          '</div>' +
          '<p class="note">수익률은 이 사례의 경로(고점 대비 낙폭)에서 같은 날짜의 값을 다시 계산한 것입니다. 경로가 252거래일까지만 있어 180거래일 값이 비는 경우가 있습니다(—).</p>'
          : '<p class="note">닮은 날을 계산하지 못했습니다.</p>') +
      '</div>' +

      '<div class="grid g2">' +
        '<div class="panel"><div class="panel-h"><h2>고점에서 보였던 것</h2></div><ul class="list">' +
          (c.seen || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
        '<div class="panel"><div class="panel-h"><h2>끝까지 보이지 않던 것</h2></div><ul class="list">' +
          (c.unseen || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>고점 이후 낙폭표</h2><span class="note">같은 경로를 날짜별로</span></div>' +
        '<div class="tbl-wrap" style="max-height:320px;overflow-y:auto"><table class="tbl"><thead><tr><th>고점 +경과일</th><th>낙폭</th></tr></thead><tbody>' +
          pointRows + '</tbody></table></div>' +
        (c.ref ? '<p class="note">참고 — 원본 PDF가 지목한 가장 가까운 날: ' + F.day(c.ref.date) + ' (고점 +' + c.ref.d + ', 낙폭 ' + F.pct(c.ref.dd, 1) + ')</p>' : '') +
      '</div>' +

      '<div class="row" style="justify-content:space-between;margin-top:4px">' +
        '<a class="btn ghost" href="#/crash/' + prev.id + '">← ' + esc(prev.short) + '</a>' +
        '<a class="btn ghost" href="#/crash">목록</a>' +
        '<a class="btn ghost" href="#/crash/' + next.id + '">' + esc(next.short) + ' →</a>' +
      '</div>';

    if (m) {
      el('#jumpAnalog', view).addEventListener('click', function () {
        analogFilter = c.id;
        analogFocus = m.dd;
        analogFocusNote = esc(c.short + ' ' + c.name) + ' · ' + F.day(m.date);
        location.hash = '#/journal/verify';
      });
    }

    function drawCase() {
      var host = el('#caseChart', view);
      if (crashScale === 'trough') {
        var pts = (c.troughPath || []).map(function (p) { return [p[0], p[1]]; });
        if (!pts.length) { host.innerHTML = '<div class="empty">저점 기준 경로가 없습니다.</div>'; return; }
        var xr = [pts[0][0], pts[pts.length - 1][0]];
        Charts.line(host, {
          height: 280,
          series: [{ name: '저점 대비', color: c.color, points: pts }],
          xMin: xr[0], xMax: xr[1],
          xTicks: [xr[0], -126, 0, 126, xr[1]].map(function (x) { return { x: x, label: (x > 0 ? '+' : '') + x }; }),
          hlines: [{ y: 0, color: '#5d7096', label: '저점 = 0%', dash: '4 4' }],
          markers: [{ x: 0, y: 0, color: c.color, label: '저점', r: 4 }],
          yDigits: 0
        });
        el('#caseNote', view).textContent = '저점 종가를 0%로 두고 저점 252거래일 전부터 252거래일 뒤까지. 자료: ' +
          (c.troughFrom || '?') + ' ~ ' + (c.troughTo || '?') + '. 세로축은 저점 대비 %입니다.';
      } else {
        var all = (c.prePath || []).concat(c.path || []).map(function (p) { return [p[0], p[1]]; });
        if (!all.length) { host.innerHTML = '<div class="empty">고점 기준 경로가 없습니다.</div>'; return; }
        var minY = Math.min.apply(null, all.map(function (p) { return p[1]; }));
        var ti = 0;
        all.forEach(function (p, i) { if (p[1] < all[ti][1]) ti = i; });
        Charts.line(host, {
          height: 280,
          series: [{ name: '고점 대비', color: c.color, points: all }],
          xMin: all[0][0], xMax: all[all.length - 1][0],
          xTicks: [{ x: -252, label: '-252' }, { x: 0, label: '고점' }, { x: 126, label: '+126' }, { x: all[all.length - 1][0], label: '+' + all[all.length - 1][0] }],
          yMin: Math.min(0, Math.floor(minY / 10) * 10), yMax: 10,
          hlines: [{ y: 0, color: '#5d7096', label: '고점 = 0%' }],
          vlines: [{ x: 0, color: '#5d7096' }],
          markers: [{ x: all[ti][0], y: all[ti][1], color: '#e8ecf4', label: '최저 ' + F.pct(all[ti][1], 1), r: 4 }],
          yDigits: 0
        });
        el('#caseNote', view).textContent = '고점 종가를 0%로 두고 고점 252거래일 전부터 252거래일 뒤까지. 고점 전 자료는 ' +
          (c.preFrom ? c.preFrom + '부터' : '없음') + ' · 야후 일봉 종가.';
      }
    }
    if (w.ChartFS) w.ChartFS.attach(host, {
      id: 'caseChart|' + c.id + '|' + crashScale,
      title: c.name + ' · 경로 · ' + (crashScale === 'trough' ? '저점 기준' : '고점 기준'),
      short: (c.short || c.name) + ' · ' + (crashScale === 'trough' ? '저점' : '고점') + ' 경로'
    });
    on(view, 'click', '[data-scale]', function (e, t) {
      crashScale = t.getAttribute('data-scale');
      els(view, '[data-scale]').forEach(function (b) { b.classList.toggle('on', b === t); });
      drawCase();
    });
    drawCase();
  };

  /* ============================================================ 리밸런싱 (r2 구조 · 원본 Allocation.kt/RebalanceDesk.kt 근거) */

  /* 현금 줄인가 — 표에서 현금은 수량 대신 예수금(금액)을 담는다(원본 Allocation.isCash). */
  function rebIsCash(sym, name) {
    var s = String(sym || '').trim().toUpperCase();
    if (s === 'CASH' || s === '현금') return true;
    return /현금|예수금/.test(String(name || ''));
  }

  /* 기본 제공 프리셋 4세트 — 미국은 원본 RebalanceDesk.defaultPresets() 그대로(현금 포함 100%).
     국내는 같은 비중 구조를 국내 상장 종목으로 옮긴 '초안'이다(원본 앱에는 국내 세트가 없다). */
  function rebDefaults(m) {
    if (m === 'kr') {
      return [
        { name: '기본', cash: 50, items: [['069500', 12.5], ['122630', 12.5], ['133690', 12.5], ['005930', 12.5]] },
        { name: '공격형', cash: 10, items: [['069500', 20], ['122630', 30], ['133690', 20], ['005930', 20]] },
        { name: '균형형', cash: 30, items: [['069500', 30], ['122630', 10], ['133690', 15], ['005930', 15]] },
        { name: '보수형', cash: 50, items: [['069500', 30], ['122630', 0], ['133690', 10], ['005930', 10]] }
      ];
    }
    return [
      { name: '기본', cash: 50, items: [['QQQ', 12.5], ['TQQQ', 12.5], ['QLD', 12.5], ['GOOGL', 12.5]] },
      { name: '공격형', cash: 10, items: [['QQQ', 20], ['TQQQ', 30], ['QLD', 20], ['GOOGL', 20]] },
      { name: '균형형', cash: 30, items: [['QQQ', 30], ['TQQQ', 10], ['QLD', 15], ['GOOGL', 15]] },
      { name: '보수형', cash: 50, items: [['QQQ', 30], ['TQQQ', 0], ['QLD', 10], ['GOOGL', 10]] }
    ];
  }

  /* 표에서 증권사·계좌로 거르는 상태(화면 안에서만 — 합계는 늘 전체 기준). */
  /* 목표 비중 저장 전 상태(r2와 같은 [목표 비중 저장] 의미) — 새 값이 라이브 갱신으로 덮이지 않게 막는다. */
  var rebDirtyNow = false;
  var rebLiveBound = false;
  function bindRebLive() {
    if (rebLiveBound) return;
    rebLiveBound = true;
    document.addEventListener('stockrebal:live', function () {
      if (location.hash.indexOf('#/rebalance') !== 0) return;
      if (document.getElementById('rebModal')) return;
      if (rebDirtyNow) return;
      var v = document.getElementById('view');
      if (v && v.querySelector('#rebBody')) V.rebalance(v);
    });
  }
  var rebBrokerFilter = '';
  /* 상세 팝업 차트 기간 — 목록에는 차트를 넣지 않고 여기서만 바꾼다(기본 1년). */
  /* 상세 팝업 차트 — 무아 님 확인 대기 중인 부분(켜고 끄기 한 곳). */
  var REB_DETAIL_CHART = true;
  var rebChartDays = 365;
  var rebChartSpans = [
    { d: 7, label: '1주' }, { d: 14, label: '2주' }, { d: 30, label: '1개월' },
    { d: 90, label: '3개월' }, { d: 365, label: '1년' }
  ];
  /* 기록 화면으로 넘길 때 채워 둘 값(관심 종목 → 거래 기록 추가). */
  var journalPrefill = null;
  var rebMktAsked = false;
  /* 종목별로 마지막 거래에 적힌 증권사·계좌 — 표에 작게 붙이고 거르는 데 쓴다. */
  function rebSymbolTags() {
    var map = {};
    journal().slice().sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); }).forEach(function (t) {
      if (!t.broker && !t.account) return;
      var k = String(t.sym || '').toUpperCase();
      if (!k) return;
      map[k] = { broker: t.broker || '', account: t.account || '', label: [t.broker, t.account].filter(Boolean).join(' · ') };
    });
    return map;
  }
  function rebPresetKey(m) { return 'rebal.presets.' + (m === 'kr' ? 'kr' : 'us'); }
  function rebHiddenKey(m) { return 'rebal.hidden.' + (m === 'kr' ? 'kr' : 'us'); }
  function rebPNameKey(m) { return 'rebal.pname.' + (m === 'kr' ? 'kr' : 'us'); }

  function rebCustomPresets(m) {
    var v = S.get(rebPresetKey(m), []);
    return Object.prototype.toString.call(v) === '[object Array]' ? v.filter(function (p) { return p && p.name && p.targets; }) : [];
  }
  function rebSaveCustomPresets(m, list) { S.set(rebPresetKey(m), list); }

  /* 화면에 보여 줄 세트 — 기본 제공(숨긴 것 제외) + 내가 저장한 세트. */
  function rebPresetList(m) {
    var hidden = S.get(rebHiddenKey(m), []);
    var out = [];
    rebDefaults(m).forEach(function (p) {
      if (hidden.indexOf(p.name) >= 0) return;
      out.push({ name: p.name, base: true, draft: m === 'kr', cash: p.cash, items: p.items.slice() });
    });
    rebCustomPresets(m).forEach(function (p) {
      var items = [];
      Object.keys(p.targets || {}).forEach(function (k) {
        if (k === '현금') return;
        items.push([k, Number(p.targets[k]) || 0]);
      });
      out.push({ name: p.name, base: false, draft: false, cash: Number(p.targets && p.targets['현금']) || 0, items: items, savedAt: p.savedAt || '' });
    });
    return out;
  }

  /* 프리셋 표의 '종목 합계' — 현금을 뺀 주식 비중 합. */
  function rebPresetSum(p) {
    return (p.items || []).reduce(function (a, x) { return a + (Number(x[1]) || 0); }, 0);
  }

  /* ------------------------------------------------------------ 계산 — 원본 Allocation.compute 규칙
     ① 총액 = 넣은 투자금(비우면 평가금액 합계)
     ② 목표 금액 = 총액 × 목표 비중 ÷ 100 (현금 몫은 종목 합을 뺀 나머지)
     ③ 조정 수량 = 목표 − 현재를 1주 단위 내림, 조정 금액 = 조정 수량 × 현재가
     ④ 밴드 안이면 조정 0(유지)                                             */
  function rebPlan(rows, opts) {
    opts = opts || {};
    var band = (opts.band === undefined || opts.band === null || isNaN(opts.band)) ? 5 : Number(opts.band);
    var list = [];
    var totalValue = 0, totalCost = 0;
    (rows || []).forEach(function (r) {
      var cash = rebIsCash(r.sym, r.name);
      var price = cash ? ((Number(r.price) > 0) ? Number(r.price) : 1) : (Number(r.price) || 0);
      var qty = Number(r.qty) || 0;
      var avg = Number(r.avg) || 0;
      var value = price * qty;
      totalValue += value;
      totalCost += (cash ? qty * price : avg * qty);
      list.push({
        id: String(r.id || ''), sym: String(r.sym || '').trim().toUpperCase(), name: r.name || '',
        cash: cash, qty: qty, avg: avg, price: price,
        targetStored: Number(r.target) || 0,
        target: cash ? 0 : Math.max(0, Number(r.target) || 0),
        value: value, cost: cash ? qty * price : avg * qty
      });
    });
    var base = (opts.total && opts.total > 0) ? Number(opts.total) : totalValue;
    var stockSum = 0, cashValue = 0;
    list.forEach(function (x) {
      if (x.cash) cashValue += x.value; else stockSum += x.target;
    });
    /* 현금 목표는 '남는 비중' — 종목 목표 합이 100을 넘으면 0으로 둔다(원본 규칙). */
    var cashTarget = Math.max(0, 100 - stockSum);

    var buy = 0, sell = 0, out = 0;
    list.forEach(function (x) {
      x.weight = base > 0 ? x.value / base * 100 : 0;
      x.target = x.cash ? cashTarget : x.target;
      x.targetValue = base * x.target / 100;
      x.diffValue = x.targetValue - x.value;
      x.drift = x.weight - x.target;
      x.isOut = !x.cash && base > 0 && Math.abs(x.drift) > band + 1e-9 && x.targetStored >= 0 && x.sym !== '';
      if (x.cash) {
        x.shares = null;
        x.adjust = x.diffValue;
        x.action = x.diffValue > 0.5 ? 'cash-up' : (x.diffValue < -0.5 ? 'cash-down' : 'hold');
      } else if (!x.isOut) {
        x.shares = 0;
        x.adjust = 0;
        x.action = x.price > 0 ? 'hold' : 'noprice';
        if (!x.price) x.action = 'noprice';
      } else {
        if (!x.price) {
          x.shares = null; x.adjust = 0; x.action = 'noprice';
        } else {
          var d = x.diffValue >= 0
            ? Math.floor(x.diffValue / x.price + 1e-9)
            : -Math.floor(-x.diffValue / x.price + 1e-9);
          x.shares = d;
          x.adjust = d * x.price;
          x.action = d > 0 ? 'buy' : (d < 0 ? 'sell' : 'hold');
        }
      }
      if (!x.cash) {
        if (x.adjust > 0) buy += x.adjust;
        else if (x.adjust < 0) sell += -x.adjust;
        if (x.isOut) out++;
      }
    });

    var stockValue = totalValue - cashValue;
    var needCash = Math.max(0, buy - sell - cashValue);
    return {
      rows: list, totalValue: totalValue, totalCost: totalCost, base: base, band: band,
      stockValue: stockValue, cashValue: cashValue,
      stockPct: base > 0 ? stockValue / base * 100 : 0,
      cashPct: base > 0 ? cashValue / base * 100 : 0,
      stockTargetSum: stockSum, cashTarget: cashTarget,
      buy: buy, sell: sell, needCash: needCash,
      cashAfter: cashValue + sell - buy,
      out: out,
      pl: totalValue - totalCost,
      plPct: totalCost > 0 ? (totalValue / totalCost - 1) * 100 : null
    };
  }

  /* ------------------------------------------------------------ 목표와 가장 벌어진 종목 (한 줄) */
  /* 행에 현재가가 비어 있으면 5분 시세에서 읽어만 온다(저장하지 않는다).
     다른 시장 탭을 열기 전에도 두 표를 같이 견줄 수 있게. */
  function rebPricePeek(m, rows) {
    return (rows || []).map(function (r) {
      var c = {};
      for (var k in r) c[k] = r[k];
      if (rebIsCash(c.sym, c.name)) return c;
      if (r.priceSrc === 'manual') return c;
      if (Number(c.price) > 0) return c;
      var sym = String(c.sym || '').trim().toUpperCase();
      if (!sym) return c;
      if (m === 'kr') {
        var li = krLiveInfo(sym.replace(/\.(KS|KQ)$/, ''));
        if (li && li.price > 0) c.price = Math.round(li.price);
      } else {
        var e = liveSymEntry(sym);
        var px = e ? ((e.sessionPrice !== null && e.sessionPrice !== undefined) ? e.sessionPrice : e.last) : null;
        if (px > 0) c.price = Math.round(px * 100) / 100;
      }
      return c;
    });
  }

  /* 미국장·국장 두 표를 합쳐 drift 절댓값이 가장 큰 종목 하나. 있는 값만 쓴다 —
     보유가 없거나 현재가가 비어 계산이 안 되면 값을 지어내지 않고 안내 문장으로 바꾼다. */
  function rebDriftLine(curMkt, curRows, curSt) {
    var all = [], outAll = 0, held = false, maxAbs = 0;
    ['us', 'kr'].forEach(function (m) {
      var rows = (m === curMkt) ? curRows : mktHoldings(m);
      var st = (m === curMkt) ? curSt : mktSettings(m);
      var p = rebPlan(rebPricePeek(m, rows), { total: st.total, band: st.band });
      p.rows.forEach(function (x) {
        if (x.cash) return;
        if (x.qty > 0) held = true;
        if (!(x.price > 0)) return;          /* 현재가가 없으면 비중을 셀 수 없다 */
        if (x.isOut) outAll++;
        maxAbs = Math.max(maxAbs, Math.abs(x.drift));
        all.push({ m: m, name: rebNameOf(x) || x.sym, w: x.weight, t: x.target,
          drift: x.drift, diff: Math.abs(x.diffValue), out: x.isOut });
      });
    });
    if (!held) return '<span class="dim">보유를 넣으면 표시됩니다</span>';
    if (!all.length) return '<span class="dim">현재가를 넣으면 표시됩니다</span>';
    var worst = all[0];
    all.forEach(function (x) {
      var ax = Math.abs(x.drift), wx = Math.abs(worst.drift);
      if (ax > wx + 1e-9 || (Math.abs(ax - wx) <= 1e-9 && x.diff > worst.diff)) worst = x;
    });
    if (outAll === 0) {
      return '<span class="ok">모든 종목이 밴드 안입니다</span> <span class="dim">— 최대 차이 ' +
        F.num(maxAbs, 1) + '%p</span>';
    }
    var extra = outAll - (worst.out ? 1 : 0);
    return '<span class="k">목표와 가장 벌어진 종목</span><span class="dim"> — </span>' +
      '<span class="mkt">' + esc(MKT_LABEL[worst.m]) + '</span>' +
      '<b>' + esc(worst.name) + '</b> ' +
      '현재 <span class="v">' + F.num(worst.w, 1) + '%</span>' +
      ' · 목표 <span class="v">' + F.num(worst.t, 1) + '%</span>' +
      ' · <span class="v ' + (worst.drift > 0 ? 'over' : 'under') + '">' + F.num(Math.abs(worst.drift), 1) + '%p ' + (worst.drift > 0 ? '초과' : '부족') + '</span>' +
      (extra > 0 ? ' <span class="dim">· 외 ' + extra + '종목</span>' : '');
  }

  /* ------------------------------------------------------------ 포트폴리오 카드 (1080×1080 PNG) */
  /* 지금 보고 있는 시장의 표(계산된 plan)를 그대로 그린다. 비중은 그 시장의 총 투자금 기준이라
     미국장·국장을 섞으면 목표 %가 뜻을 잃는다 — 카드에는 어느 시장인지 적는다. */
  function rebPortfolioCard(market, rows, st) {
    var plan = rebPlan(rows, { total: st.total, band: st.band });
    var cur = MKT_CUR[market];
    var list = plan.rows.filter(function (x) { return !x.cash && x.price > 0 && x.value > 0; });
    if (!list.length || !(plan.base > 0)) { toast('보유와 현재가를 먼저 넣어 주세요'); return; }
    list.sort(function (a, b) { return b.weight - a.weight; });
    var top = list.slice(0, 5);

    var W = 1080, H = 1080;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var c = cv.getContext('2d');
    var KR = '"Apple SD Gothic Neo","Pretendard","Malgun Gothic","Noto Sans KR","Noto Sans CJK KR",sans-serif';
    var MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,"Noto Sans Mono CJK KR",monospace';
    var INK = '#e8ecf4', T2 = '#b3bdcb', DIM = '#949fb1', DIM2 = '#818da0';
    /* 2027-01-01 색 통일(윤창 님) — 매수·증가=초록(#43b795) · 매도·감소=빨강(#e2808f) · 기본 숫자=흰색(#e8ecf4).
       FLATBAR 는 보합 막대 전용 회색(흰 목표 눈금이 묻히지 않게), LINK 는 카페 주소 색. */
    var BUY = '#43b795', SELL = '#e2808f', FLAT = '#e8ecf4', FLATBAR = '#5b6a82', LINK = '#6a9ae0';

    function txt(s, x, y, font, color, align) {
      c.font = font; c.fillStyle = color; c.textAlign = align || 'left';
      c.fillText(s, x, y);
    }
    function fit(s, maxW, font) {
      c.font = font;
      if (c.measureText(s).width <= maxW) return s;
      var o = String(s);
      while (o.length > 1 && c.measureText(o + '…').width > maxW) o = o.slice(0, -1);
      return o + '…';
    }
    function bar(x, y, wd, ht, r) { c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + wd - r, y);
      c.quadraticCurveTo(x + wd, y, x + wd, y + r); c.lineTo(x + wd, y + ht - r);
      c.quadraticCurveTo(x + wd, y + ht, x + wd - r, y + ht); c.lineTo(x + r, y + ht);
      c.quadraticCurveTo(x, y + ht, x, y + ht - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);
      c.closePath(); }

    var g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#2b3342'); g.addColorStop(0.55, '#1b202a'); g.addColorStop(1, '#212a37');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.strokeStyle = '#3a4351'; c.lineWidth = 2; c.strokeRect(28, 28, W - 56, H - 56);

    txt('내 포트폴리오', 72, 120, '700 54px ' + KR, INK);
    txt('스톡 리밸런싱 · ' + MKT_LABEL[market] + ' · ' + (cur === 'USD' ? '달러' : '원'), 74, 160, '500 20px ' + KR, DIM);
    txt(F.day(F.today()), 1008, 116, '600 26px ' + MONO, T2, 'right');
    txt('기준일', 1008, 146, '400 15px ' + KR, DIM2, 'right');

    c.strokeStyle = '#3a4351'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(72, 188); c.lineTo(1008, 188); c.stroke();

    txt('현재 비중 상위 ' + top.length + '종목', 72, 232, '600 19px ' + KR, DIM);
    txt('총 투자금 ' + rebMoney(plan.base, cur) + ' · 현금 ' + F.num(plan.cashPct, 1) + '%', 1008, 232, '400 17px ' + KR, DIM2, 'right');

    var scale = 10;
    top.forEach(function (x) { scale = Math.max(scale, x.weight, x.target); });
    scale = Math.max(10, Math.ceil(scale * 1.08 / 5) * 5);

    /* 줄은 제목 260 ~ 구분선 848 사이에 고르게 — 종목이 5개보다 적어도 아래가 비지 않게 */
    var AREA_T = 260, AREA_H = 588;
    var ROW = Math.min(132, AREA_H / top.length);
    var y0 = AREA_T + Math.max(0, (AREA_H - top.length * ROW) / 2);
    var BX = 318, BW = 420, BH = 18;
    top.forEach(function (x, i) {
      var y = y0 + i * ROW + 30;
      txt(fit(x.name, 232, '700 26px ' + KR), 72, y + 6, '700 26px ' + KR, INK);
      txt(x.sym, 72, y + 34, '400 16px ' + MONO, DIM2);

      var by = y - 4;
      c.fillStyle = '#1b2130'; bar(BX, by, BW, BH, 9); c.fill();
      var tone = x.drift > 0.05 ? SELL : (x.drift < -0.05 ? BUY : FLAT);
      var fw = Math.max(4, Math.min(BW, x.weight / scale * BW));
      c.fillStyle = tone === FLAT ? FLATBAR : tone; bar(BX, by, fw, BH, Math.min(9, fw / 2)); c.fill();
      var tx = BX + Math.min(1, Math.max(0, x.target / scale)) * BW;
      c.fillStyle = INK; c.fillRect(tx - 2, by - 7, 4, BH + 14);

      txt(F.signed(x.drift, 1) + '%p', BX + BW + 18, y + 12, '600 20px ' + MONO, tone);

      var vT = F.fixed(x.weight, 1) + '%';
      txt(vT, 1008, y + 10, '700 26px ' + MONO, INK, 'right');
      c.font = '700 26px ' + MONO;
      txt('현재', 1008 - c.measureText(vT).width - 8, y + 8, '400 15px ' + KR, DIM2, 'right');
      var tT = F.fixed(x.target, 1) + '%';
      txt(tT, 1008, y + 44, '500 21px ' + MONO, T2, 'right');
      c.font = '500 21px ' + MONO;
      txt('목표', 1008 - c.measureText(tT).width - 8, y + 42, '400 14px ' + KR, DIM2, 'right');
    });

    var yDiv = 848;
    c.strokeStyle = '#3a4351'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(72, yDiv); c.lineTo(1008, yDiv); c.stroke();

    /* 이탈 종목 수 또는 한 줄 요약 */
    var sy = 884;
    var worstName = '', worstDrift = 0, worstAbs = 0;
    plan.rows.forEach(function (x) {
      if (x.cash || !(x.price > 0)) return;
      if (Math.abs(x.drift) > worstAbs) { worstAbs = Math.abs(x.drift); worstName = rebNameOf(x) || x.sym; worstDrift = x.drift; }
    });
    var s1 = '밴드 ±' + F.num(plan.band) + '%p · ' + (plan.out ? '이탈 ' + plan.out + '종목' : '모든 종목이 밴드 안');
    txt(s1, 72, sy, '600 21px ' + KR, plan.out ? SELL : '#8ce8c7');
    c.font = '600 21px ' + KR;
    var s2 = plan.out
      ? (worstName ? '· 가장 벌어진 ' + worstName + ' ' + F.signed(worstDrift, 1) + '%p' : '')
      : (worstAbs > 0 ? '· 최대 차이 ' + F.num(worstAbs, 1) + '%p' : '');
    if (s2) txt(s2, 72 + c.measureText(s1).width + 12, sy, '400 19px ' + KR, DIM);

    /* 막대 색 뜻 — 매수 필요 / 매도 필요, 눈금 = 목표 */
    var lg = [{ c: BUY, t: '매수 필요' }, { c: SELL, t: '매도 필요' }];
    c.font = '400 15px ' + KR;
    var lw = lg.map(function (it) { return 12 + 6 + c.measureText(it.t).width; });
    var lx = 1008 - (lw[0] + 22 + lw[1] + 22 + 78);
    lg.forEach(function (it, i) {
      c.fillStyle = it.c; c.beginPath(); c.arc(lx + 6, sy - 6, 6, 0, Math.PI * 2); c.fill();
      txt(it.t, lx + 18, sy, '400 15px ' + KR, DIM2);
      lx += lw[i] + 22;
    });
    c.fillStyle = INK; c.fillRect(lx, sy - 15, 3, 16);
    txt('목표', lx + 11, sy, '400 15px ' + KR, DIM2);

    /* 예측 → 실제 — 이 시장 기록 중 가장 최근에 남긴 예측 하나. 없으면 줄을 그리지 않는다. */
    var fl = (function () {
      var cands = journal().filter(function (r) {
        if (!foreOf(r)) return false;
        var mk = (r.market === 'kr' || r.market === '국내' || isKrSym(r.sym)) ? 'kr' : 'us';
        return mk === market;
      }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
      if (!cands.length) return null;
      return { r: cands[0], fr: foreResult(cands[0]) };
    })();
    if (fl) {
      var fy2 = 926;
      txt('예측 → 실제', 72, fy2, '600 15px ' + KR, DIM2);
      c.font = '600 15px ' + KR;
      var fx2 = 72 + c.measureText('예측 → 실제').width + 14;
      var fS = F.day(fl.r.date) + ' ' + fl.r.sym + ' ' + fl.fr.f.call;
      txt(fS, fx2, fy2, '500 18px ' + KR, T2);
      c.font = '500 18px ' + KR;
      var rx2 = fx2 + c.measureText(fS).width + 12;
      var rS = fl.fr.grade === 'wait' ? '→ 30거래일 대기 중' : '→ ' + F.pct(fl.fr.ret, 1) + ' (30거래일)';
      var tone2 = fl.fr.grade === 'wait' ? DIM : (fl.fr.grade === 'ok' ? '#8ce8c7' : SELL);
      txt(rS, rx2, fy2, '500 18px ' + MONO, tone2);
      if (fl.fr.grade !== 'wait') {
        c.font = '500 18px ' + MONO;
        txt(fl.fr.grade === 'ok' ? '· 적중' : '· 빗나감', rx2 + c.measureText(rS).width + 10, fy2, '600 17px ' + KR, tone2);
      }
    }

    /* 맨 아래 — 카페 주소 */
    var fy = 964;
    txt('주식 작업소 · ', 72, fy, '500 21px ' + KR, T2);
    c.font = '500 21px ' + KR;
    txt('cafe.naver.com/stockrebalancing', 72 + c.measureText('주식 작업소 · ').width, fy, '600 21px ' + MONO, LINK);

    var L = liveDocNow();
    var qs = (L && L.updatedAtKst) ? '시세 ' + L.updatedAtKst + ' KST · ' : '';
    txt(qs + '정보 제공·복기 목적, 매수·매도 추천이 아닙니다.', 72, 996, '400 15px ' + KR, '#7c8798');

    var fname = '내포트폴리오-' + MKT_LABEL[market] + '-' + F.today() + '.png';
    try {
      var a = document.createElement('a');
      a.href = cv.toDataURL('image/png');
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast('포트폴리오 카드를 저장했습니다 — ' + fname);
    } catch (e) {
      toast('카드를 만들지 못했습니다(브라우저 제한).');
    }
  }

  /* ------------------------------------------------------------ 표기 */
  function rebMoney(v, cur, short) {
    if (v === null || v === undefined || v === '' || isNaN(v)) return '—';
    var n = Number(v);
    if (cur === 'KRW') {
      if (short) {
        var a = Math.abs(n);
        if (a >= 1e8) return F.num(n / 1e8, 2) + '억';
        if (a >= 1e4) return F.int(n / 1e4) + '만';
      }
      return F.int(n) + '원';
    }
    var d = Math.abs(n) < 100 ? 2 : 0;
    var body = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
    return (n < 0 ? '-$' : '$') + body;
  }
  function rebMoneySigned(v, cur, short) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    var n = Number(v);
    if (Math.abs(n) < 0.5) return rebMoney(0, cur, short);
    return (n > 0 ? '+' : '-') + rebMoney(Math.abs(n), cur, short);
  }
  function rebPriceText(v, cur) {
    if (v === null || v === undefined || v === '' || isNaN(v) || Number(v) <= 0) return '—';
    return cur === 'KRW' ? F.int(v) : F.fixed(v, 2);
  }

  /* 누르면 접히고 펴지는 요약 카드 상태 — 시장별로 따로(기본 접힘). */
  function rebSumCollapsed(m) {
    var v = S.get('rebal.sum', null);
    if (!v || typeof v !== 'object') return true;
    var k = (m === 'kr' ? 'kr' : 'us');
    return v[k] === undefined ? true : !!v[k];
  }
  function rebSetSumCollapsed(m, on) {
    var v = S.get('rebal.sum', null);
    if (!v || typeof v !== 'object') v = {};
    v[m === 'kr' ? 'kr' : 'us'] = !!on;
    S.set('rebal.sum', v);
  }

  /* 종목 이름 — 저장된 이름 → 5분 시세 → 증시 스냅샷 순서(지어내지 않는다). */
  function rebNameOf(r) {
    if (r.name) return r.name;
    var e = r.sym ? liveSymEntry(r.sym) : null;
    if (e && (e.name || e.nameKo)) return e.name || e.nameKo;
    if (w.Mkt && Mkt.quote && r.sym) {
      var q = Mkt.quote(r.sym);
      if (q) return q.name && q.name !== q.sym ? q.name : (q.desc || '');
    }
    return '';
  }

  /* 한글 초성 — '삼성' 대신 'ㅅㅅ'으로도 찾게. */
  var REB_CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  function rebChosung(str) {
    var out = '';
    var t = String(str || '');
    for (var i = 0; i < t.length; i++) {
      var c = t.charCodeAt(i);
      if (c >= 0xAC00 && c <= 0xD7A3) out += REB_CHO.charAt(Math.floor((c - 0xAC00) / 588));
      else out += t.charAt(i);
    }
    return out;
  }
  function rebIsChosung(q) { return /^[ㄱ-ㅎ]+$/.test(String(q || '')); }

  /* 종목 찾기 — 국내는 초성·이름·6자리 코드, 미국은 티커·이름. (원본 Tickers.search 자리) */
  function rebSearch(q, market) {
    var query = String(q || '').trim();
    var pool = (w.Mkt && Mkt.ready) ? Mkt.all(market === 'kr' ? 'kr' : 'us') : [];
    var cashItem = { sym: 'CASH', name: '현금', desc: '예수금' };
    var out = [];
    var seen = {};
    function push(x) {
      var k = String(x.sym).toUpperCase();
      if (seen[k]) return;
      seen[k] = 1;
      out.push(x);
    }
    if (!query) {
      push(cashItem);
      var seed = market === 'kr'
        ? ['005930', '000660', '069500', '122630', '133690', '373220']
        : ['TQQQ', 'SOXL', 'QQQ', 'QLD', 'NVDA', 'GOOGL', 'AAPL'];
      seed.forEach(function (s) {
        for (var i = 0; i < pool.length; i++) {
          if (String(pool[i].sym).toUpperCase() === s) { push(pool[i]); return; }
        }
      });
      return out.slice(0, 9);
    }
    var up = query.toUpperCase().replace(/\s/g, '');
    var cho = rebIsChosung(query) ? query : '';
    var hits = [];
    for (var i = 0; i < pool.length; i++) {
      var x = pool[i];
      var sym = String(x.sym || '').toUpperCase();
      var nm = String(x.name || '');
      var desc = String(x.desc || '');
      var score = 0;
      if (sym === up) score = 100;
      else if (sym.indexOf(up) === 0) score = 82;
      else if (nm.toUpperCase().indexOf(up) === 0) score = 74;
      else if (nm.toUpperCase().indexOf(up) > 0) score = 58;
      else if (desc.toUpperCase().indexOf(up) >= 0) score = 40;
      if (cho) {
        var cs = rebChosung(nm);
        if (cs.indexOf(cho) === 0) score = Math.max(score, 70);
        else if (cs.indexOf(cho) > 0) score = Math.max(score, 50);
      }
      if (!score) continue;
      hits.push({ sym: x.sym, name: nm, desc: desc, score: score + (x.mcap ? Math.min(6, Math.log10(x.mcap + 1) / 2) : 0) });
    }
    hits.sort(function (a, b) { return b.score - a.score; });
    if ('현금'.indexOf(query) >= 0 || '예수금'.indexOf(query) >= 0) push(cashItem);
    hits.slice(0, 8).forEach(push);
    return out.slice(0, 9);
  }

  /* 도넛 — 현재/목표 비중(원본 RebalanceVisual 자리). 조각은 무채색 계열 한 벌. */
  var REB_COLORS = ['#6a9ae0', '#43b795', '#dcb05f', '#a294e0', '#e2808f', '#7fb6c8',
    '#c3b46a', '#8fa8d8', '#b98fb8', '#79a08e', '#d1a07f', '#93a0b3'];
  function rebColor(i) { return REB_COLORS[i % REB_COLORS.length]; }

  function rebDonut(items, size) {
    var total = items.reduce(function (a, x) { return a + Math.max(0, Number(x.value) || 0); }, 0);
    var r = size / 2 - 10, cx = size / 2, cy = size / 2, c = 2 * Math.PI * r;
    var s = ['<svg class="reb-donut" viewBox="0 0 ' + size + ' ' + size + '" width="' + size + '" height="' + size + '" role="img">'];
    s.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="#1b2130" stroke-width="16"/>');
    if (total <= 0) {
      s.push('</svg>');
      return s.join('');
    }
    var off = 0;
    items.forEach(function (x) {
      var v = Math.max(0, Number(x.value) || 0);
      if (v <= 0) return;
      var len = v / total * c;
      s.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="' + x.color +
        '" stroke-width="16" stroke-dasharray="' + len.toFixed(2) + ' ' + (c - len).toFixed(2) +
        '" stroke-dashoffset="' + (-off).toFixed(2) + '" transform="rotate(-90 ' + cx + ' ' + cy + ')"/>');
      off += len;
    });
    s.push('</svg>');
    return s.join('');
  }

  /* 매매 한 건을 보유에 반영 — 기록 저장과 리밸런싱 '종목 거래 추가'가 같은 경로를 탄다.
     과거 기록은 다시 적용하지 않는다(이중 계산 방지). 시장은 티커 형식·종목 마스터로 판별. */
  function tradeMarketOf(sym) {
    var s = String(sym || '').trim().toUpperCase();
    if (/^\d{6}$/.test(s)) return 'kr';
    if (w.Mkt && Mkt.marketOf) { try { return Mkt.marketOf(s) === 'kr' ? 'kr' : 'us'; } catch (e) {} }
    return 'us';
  }
  function applyTradeToHoldings(trade) {
    var sym = String(trade.sym || '').trim().toUpperCase();
    if (!sym) return null;
    var m = (trade.market === 'kr' || trade.market === 'us') ? trade.market : tradeMarketOf(sym);
    var list = mktHoldings(m).slice();
    var i = -1;
    for (var k = 0; k < list.length; k++) if (String(list[k].sym || '').trim().toUpperCase() === sym) i = k;
    if (i < 0) {
      list.push({ id: uid(), sym: sym, name: trade.name || '', qty: 0, avg: 0, price: null, target: 0, priceSrc: 'auto' });
      i = list.length - 1;
    }
    var row = list[i];
    var q0 = Number(row.qty) || 0, a0 = Number(row.avg) || 0;
    var qty = Math.abs(Number(trade.qty) || 0);
    var px = Math.abs(Number(trade.price) || 0);
    if (trade.side === '매수') {
      var q1 = q0 + qty;
      row.avg = q1 > 0 ? (a0 * q0 + px * qty) / q1 : px;
      row.qty = q1;
    } else {
      row.qty = Math.max(0, q0 - qty);
      if (row.qty === 0) row.avg = 0;
    }
    if (!row.price && px > 0) row.price = px;
    if (!row.name && trade.name) row.name = trade.name;
    saveMktHoldings(m, list);
    return { market: m, row: row };
  }
  /* ------------------------------------------------------------ 나만의 맵 (한·미 통합 보유+관심 맵, 2026-12-31)
   *  · 리밸런싱 '보유 히트맵' 카드의 두 번째 탭. 첫 탭 '내 보유'는 기존 히트맵 그대로.
   *  · 새 시세 소스는 없다 — mktHoldings('us'|'kr')·mktSettings, 증시 관심 목록(Mkt.watch),
   *    시세는 liveDocNow()(5분 갱신 + 브라우저 직접 조회)에서 읽는다.
   *  · 선택 종목: S('custommap') → localStorage stockrebal.custommap = [{sym, mkt, name}] 배열.
   *    저장 전(null)이면 '보유 전체'. stockrebal.* 키라서 auth.js 동기화가 그대로 올린다(스키마 변경 없음).
   *  · 넓이: 보유 비중(두 시장 평가금액을 환율로 원화 환산해 합산한 비중) / 동일 비중(관심 종목 포함).
   *    보유 비중에서는 관심(미보유) 종목을 섞지 않는다.
   *  · 색: 오늘 등락률(고정 ±5%, Treemap.colorOf) / 목표 괴리(현재 비중 − 목표 비중, 고정 ±3%p,
   *    목표 미설정·현금·관심 종목은 회색).
   */
  var CM_KEY = 'custommap';
  var CM_UI_KEY = 'rebal.cm';
  var CM_CHG_SCALE = 5;
  var CM_DRIFT_SCALE = 3;

  function cmState() {
    var d = S.get(CM_UI_KEY, null);
    if (!d || typeof d !== 'object') d = {};
    return {
      tab: d.tab === 'custom' ? 'custom' : 'own',
      w: d.w === 'equal' ? 'equal' : 'weight',
      c: d.c === 'drift' ? 'drift' : 'chg',
      v: d.v === 'table' ? 'table' : 'map'
    };
  }
  function cmSaveState(st) { S.set(CM_UI_KEY, { tab: st.tab, w: st.w, c: st.c, v: st.v }); }

  function cmNormSym(sym, mkt) {
    var s = String(sym || '').trim().toUpperCase();
    if (mkt === 'kr' || /^\d{6}(\.(KS|KQ))?$/.test(s)) s = s.replace(/\.(KS|KQ)$/, '');
    return s;
  }
  function cmMktOf(sym) { return /^\d{6}$/.test(String(sym || '')) ? 'kr' : 'us'; }

  /* 저장된 선택 — 아직 저장 안 했으면 null(보유 전체 기본). */
  function cmSelected() {
    var v = S.get(CM_KEY, null);
    if (Object.prototype.toString.call(v) !== '[object Array]') return null;
    var out = [], seen = {};
    v.forEach(function (x) {
      var sym = '', mkt = '', name = '';
      if (typeof x === 'string') { sym = cmNormSym(x); mkt = cmMktOf(sym); }
      else if (x && typeof x === 'object') {
        sym = cmNormSym(x.sym, x.mkt);
        mkt = (x.mkt === 'kr' || x.mkt === 'us') ? x.mkt : cmMktOf(sym);
        name = String(x.name || '');
      }
      if (!sym || sym === 'CASH') return;
      var k = mkt + ':' + sym;
      if (seen[k]) return;
      seen[k] = 1;
      out.push({ sym: sym, mkt: mkt, name: name });
    });
    return out;
  }

  /* 한 종목의 지금 시세 — 등락률은 RebalHeat.quote(5분 시세 문서) 규칙, 없으면 증시 스냅샷 값. */
  function cmQuote(sym, mkt) {
    var L = liveDocNow();
    var q = null;
    try { q = (w.RebalHeat && RebalHeat.quote) ? RebalHeat.quote(sym, mkt, L) : null; } catch (e) {}
    var price = null, name = '', chg = q ? q.chg : null;
    if (mkt === 'kr') {
      var li = krLiveInfo(String(sym).replace(/\.(KS|KQ)$/, ''));
      if (li) { price = li.price; name = li.name || ''; }
    } else {
      var e = liveSymEntry(sym);
      if (e) {
        price = (e.sessionPrice !== null && e.sessionPrice !== undefined) ? e.sessionPrice : e.last;
        name = e.name || e.nameKo || '';
      }
    }
    if (w.Mkt && Mkt.quote) {
      var mq = Mkt.quote(sym);
      if (mq) {
        if ((price === null || price === undefined || !isFinite(price) || price <= 0) && mq.regPrice !== null && mq.regPrice !== undefined) price = mq.regPrice;
        if (!name) name = (mq.name && mq.name !== mq.sym) ? mq.name : (mq.desc || '');
        if (chg === null || chg === undefined || !isFinite(chg)) {
          if (mq.regChg !== null && mq.regChg !== undefined && isFinite(mq.regChg)) chg = Number(mq.regChg);
        }
      }
    }
    return {
      chg: (chg !== null && chg !== undefined && isFinite(chg)) ? Number(chg) : null,
      asOf: q ? q.asOf : null,
      price: (price !== null && price !== undefined && isFinite(price) && Number(price) > 0) ? Number(price) : null,
      name: name
    };
  }

  /* 현재가가 비어 있는 줄은 시세에서 읽어만 온다(저장하지 않는다) — autoFill 과 같은 순서:
     live.json(5분 시세) → 증시 스냅샷(Mkt.quote). 직접 넣은 값(priceSrc='manual')은 그대로. */
  function cmPriceRows(m, rows) {
    return (rows || []).map(function (r) {
      var c = {};
      for (var k in r) c[k] = r[k];
      if (rebIsCash(c.sym, c.name)) return c;
      if (c.priceSrc === 'manual' || Number(c.price) > 0) return c;
      var sym = String(c.sym || '').trim().toUpperCase();
      if (!sym) return c;
      var px = null;
      if (m === 'kr') {
        var li = krLiveInfo(sym.replace(/\.(KS|KQ)$/, ''));
        if (li && li.price > 0) px = Math.round(li.price);
      } else {
        var e = liveSymEntry(sym);
        var lp = e ? ((e.sessionPrice !== null && e.sessionPrice !== undefined) ? e.sessionPrice : e.last) : null;
        if (lp > 0) px = Math.round(lp * 100) / 100;
      }
      if ((px === null || px === undefined || !(px > 0)) && w.Mkt && Mkt.quote) {
        var q = Mkt.quote(sym);
        if (q && q.regPrice !== null && q.regPrice !== undefined && q.regPrice > 0) {
          px = (m === 'kr') ? Math.round(q.regPrice) : Math.round(Number(q.regPrice) * 100) / 100;
        }
      }
      if (px > 0) c.price = px;
      return c;
    });
  }

  /* 두 시장 장부를 원화 기준 한 장부로 — 현재 비중·목표 비중(합산 기준)까지. */
  function cmSnapshot() {
    var usRows = mktHoldings('us'), krRows = mktHoldings('kr');
    var usSt = mktSettings('us'), krSt = mktSettings('kr');
    var usPlan = rebPlan(cmPriceRows('us', usRows), { total: usSt.total, band: usSt.band });
    var krPlan = rebPlan(cmPriceRows('kr', krRows), { total: krSt.total, band: krSt.band });
    var f = fxNow();
    var rate = (f && f.usdkrw > 0) ? Number(f.usdkrw) : null;
    var usBase = usPlan.base || 0, krBase = krPlan.base || 0;
    var usBaseKrw = rate ? usBase * rate : null;
    var combinedOk = (rate !== null) || usBase <= 0;
    var combBase = combinedOk ? ((usBaseKrw || 0) + krBase) : 0;
    var map = {};
    function put(p, mkt) {
      if (p.cash) return;
      var sym = cmNormSym(p.sym, mkt);
      if (!sym) return;
      var kb = mkt === 'us' ? usBaseKrw : krBase;
      var valKrw = mkt === 'us' ? (rate ? p.value * rate : null) : p.value;
      var weight = (combinedOk && combBase > 0 && valKrw !== null) ? valKrw / combBase * 100 : null;
      var hasTarget = !!(combinedOk && combBase > 0 && kb && p.targetStored > 0);
      var tgtPct = hasTarget ? (p.targetStored / 100 * kb) / combBase * 100 : null;
      var k = mkt + ':' + sym;
      map[k] = {
        key: k, sym: sym, mkt: mkt, held: (Number(p.qty) || 0) > 0, qty: Number(p.qty) || 0,
        storedName: p.name || '', weight: weight, targetPct: tgtPct,
        drift: (hasTarget && weight !== null && tgtPct !== null) ? weight - tgtPct : null
      };
    }
    usPlan.rows.forEach(function (p) { put(p, 'us'); });
    krPlan.rows.forEach(function (p) { put(p, 'kr'); });

    /* 현금은 두 시장 예수금을 합쳐 회색 칸 하나로. */
    var usCashKrw = (rate !== null) ? usPlan.cashValue * rate : null;
    var cashKrw = (usCashKrw === null ? 0 : usCashKrw) + krPlan.cashValue;
    var cashWeight = (combinedOk && combBase > 0 && (rate !== null || usPlan.cashValue <= 0)) ? cashKrw / combBase * 100 : null;

    /* 관심 목록(증시 탭과 같은 watch.us·watch.kr) */
    var watch = [], seenW = {}, watchNames = {};
    if (w.Mkt && Mkt.watch) {
      ['us', 'kr'].forEach(function (m) {
        (Mkt.watch(m) || []).forEach(function (x) {
          var sym = cmNormSym(x && x.sym, m);
          if (!sym || sym === 'CASH') return;
          var k = m + ':' + sym;
          if (seenW[k]) return;
          seenW[k] = 1;
          watchNames[k] = (x && x.name && x.name !== sym) ? x.name : '';
          watch.push({ sym: sym, mkt: m, name: watchNames[k] });
        });
      });
    }

    /* 이름·시세 붙이기 */
    Object.keys(map).forEach(function (k) {
      var it = map[k];
      var q = cmQuote(it.sym, it.mkt);
      it.chg = q.chg; it.asOf = q.asOf; it.price = q.price;
      it.name = it.storedName || watchNames[k] || q.name || it.sym;
    });
    var watchOut = [];
    watch.forEach(function (x) {
      var k = x.mkt + ':' + x.sym;
      var h = map[k];
      if (h && h.held) return;   /* 이미 보유 중이면 관심으로 따로 담지 않는다 */
      var q = cmQuote(x.sym, x.mkt);
      watchOut.push({ sym: x.sym, mkt: x.mkt, key: k, name: x.name || (h && h.name) || q.name || x.sym, chg: q.chg, price: q.price });
    });
    var held = [];
    Object.keys(map).forEach(function (k) {
      var it = map[k];
      if (it.held) held.push({ sym: it.sym, mkt: it.mkt, key: k, name: it.name, weight: it.weight });
    });
    held.sort(function (a, b) { return (b.weight === null ? -1 : b.weight) - (a.weight === null ? -1 : a.weight); });

    return { map: map, held: held, watch: watchOut, rate: rate, combinedOk: combinedOk,
      combBase: combBase, cashWeight: cashWeight, cashKrw: cashKrw, usBase: usBase, krBase: krBase };
  }

  /* 상태(넓이·색)와 선택을 합쳐 칸 목록을 만든다. */
  function cmBuild(snap, sel, st) {
    var modeC = st.c === 'drift' ? 'drift' : 'chg';
    var modeW = st.w === 'equal' ? 'equal' : 'weight';
    var fallbackEqual = false;
    if (modeW === 'weight' && !snap.combinedOk) { modeW = 'equal'; fallbackEqual = true; }
    var rawSel = sel === null ? snap.held.map(function (h) { return { sym: h.sym, mkt: h.mkt, name: h.name }; }) : sel;
    var all = [];
    rawSel.forEach(function (x) {
      var k = x.mkt + ':' + x.sym;
      var h = snap.map[k];
      if (h) {
        all.push({ key: k, sym: h.sym, mkt: h.mkt, name: h.name || x.name || h.sym, cash: false, held: h.held,
          weight: h.weight, targetPct: h.targetPct, drift: h.drift, chg: h.chg, price: h.price, asOf: h.asOf });
      } else {
        var q = cmQuote(x.sym, x.mkt);
        all.push({ key: k, sym: x.sym, mkt: x.mkt, name: x.name || q.name || x.sym, cash: false, held: false,
          weight: null, targetPct: null, drift: null, chg: q.chg, price: q.price, asOf: q.asOf });
      }
    });
    /* 현금은 선택 목록에 없는 자동 칸 — 고른 종목이 없으면 현금도 그리지 않고 빈 상태 안내를 보인다. */
    var cashT = (rawSel.length && snap.cashWeight !== null && snap.cashWeight > 0.0001)
      ? { key: 'cash', sym: '현금', mkt: '', name: '현금', cash: true, held: true, weight: snap.cashWeight,
          targetPct: null, drift: null, chg: null, price: null, asOf: null } : null;
    var shown = [], excluded = 0;
    if (modeW === 'weight') {
      all.forEach(function (t) {
        if (t.held && t.weight !== null && t.weight > 0) shown.push(t);
        else if (!t.held) excluded++;
      });
      if (cashT) shown.push(cashT);
      shown.sort(function (a, b) { return (b.weight || 0) - (a.weight || 0); });
    } else {
      var heldPart = all.filter(function (t) { return t.held; });
      heldPart.sort(function (a, b) { return (b.weight === null ? -1 : b.weight) - (a.weight === null ? -1 : a.weight); });
      shown = heldPart;
      if (cashT) shown.push(cashT);
      shown.sort(function (a, b) {
        var aw = (a.weight === null || a.weight === undefined) ? -1 : a.weight;
        var bw = (b.weight === null || b.weight === undefined) ? -1 : b.weight;
        return bw - aw;
      });
      all.forEach(function (t) { if (!t.held) shown.push(t); });
    }
    shown.forEach(function (t) { t.layoutW = (modeW === 'equal') ? 1 : Math.max(0, t.weight || 0); });

    var up = 0, down = 0, flat = 0, over = 0, under = 0, mid = 0;
    shown.forEach(function (t) {
      if (modeC === 'chg') {
        if (t.chg !== null && t.chg !== undefined && isFinite(t.chg) && t.chg > 0) up++;
        else if (t.chg !== null && t.chg !== undefined && isFinite(t.chg) && t.chg < 0) down++;
        else flat++;
      } else {
        if (t.drift !== null && t.drift !== undefined && isFinite(t.drift)) {
          if (t.drift > 0.05) over++; else if (t.drift < -0.05) under++; else mid++;
        } else mid++;
      }
    });

    var emptyMsg = '';
    if (!rawSel.length) emptyMsg = '선택한 종목이 없습니다 — ‘종목 편집’에서 종목을 담아 주세요.';
    else if (!shown.length) {
      if (modeW === 'weight' && excluded > 0) emptyMsg = '선택한 종목 중 보유 종목이 없습니다 — ‘동일 비중’에서 함께 보거나 ‘종목 편집’에서 보유 종목을 담아 주세요.';
      else if (modeW === 'weight') emptyMsg = '비중을 계산할 종목이 없습니다 — 보유 수량·현재가를 넣어 주세요.';
      else emptyMsg = '표시할 종목이 없습니다.';
    }
    return { shown: shown, all: all, modeW: modeW, modeC: modeC, fallbackEqual: fallbackEqual,
      excluded: excluded, emptyMsg: emptyMsg,
      counts: { up: up, down: down, flat: flat, over: over, under: under, mid: mid }, selN: rawSel.length };
  }

  function cmColor(v, scale) {
    if (w.Treemap && Treemap.colorOf) return Treemap.colorOf(v, scale);
    var n = Number(v) || 0;
    return n > 0 ? '#1E7A5C' : (n < 0 ? '#8E2A38' : '#2e3646');
  }
  function cmSizeClass(wd, ht) {
    if (wd >= 150 && ht >= 110) return 'rh-lg';
    if (wd >= 78 && ht >= 62) return 'rh-md';
    if (wd >= 50 && ht >= 40) return 'rh-sm';
    if (wd >= 30 && ht >= 18) return 'rh-xs';
    return 'rh-xxs';
  }
  function cmPct(v) { return (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%'; }
  function cmWt(v) { return Number(v).toFixed(1) + '%'; }
  function cmDriftTxt(v) { return (v > 0 ? '+' : '') + Number(v).toFixed(1) + '%p'; }
  function cmStampText() {
    var L = liveDocNow();
    if (!L) return '시세 기준 시각 없음';
    var dd = L.direct || null;
    var raw = '', tail = '';
    if (dd && dd.ok && dd.atKst) {
      raw = dd.atKst;
      tail = (dd.delayUsMin === 0) ? '네이버 0분 지연' : ('미국 ' + (dd.delayUsMin || 15) + '분 지연');
    } else if (L.updatedAtKst) {
      raw = String(L.updatedAtKst).replace(/^\d{4}-/, '');
      tail = '5분 갱신(지연 시세)';
    } else return '시세 기준 시각 없음';
    var m = /(\d{2})-(\d{2})[ T](\d{2}:\d{2})/.exec(raw);
    return (m ? (m[1] + '.' + m[2] + ' ' + m[3]) : raw) + ' · ' + tail;
  }

  function cmTableHtml(T, modeC) {
    if (!T.shown.length) return '<div class="rh-empty">' + esc(T.emptyMsg) + '</div>';
    var head2 = modeC === 'chg' ? '등락률' : '목표 괴리';
    var rows = T.shown.map(function (t) {
      var nmCell, trCls = '';
      if (t.cash) {
        nmCell = '<span class="cm-nl"><span class="cm-mk ghost">US</span><span class="cm-nm">현금</span></span><span class="cm-code2">예수금</span>';
        trCls = ' class="cm-tr-cash"';
      } else if (t.mkt === 'us') {
        nmCell = '<span class="cm-nl"><span class="cm-mk us">US</span><span class="cm-nm">' + esc(t.sym) + '</span></span>' +
          '<span class="cm-code2">' + esc(t.name || '') + '</span>';
      } else {
        nmCell = '<span class="cm-nl"><span class="cm-mk kr">KR</span><span class="cm-nm">' + esc(t.name || t.sym) + '</span></span>' +
          '<span class="cm-code2">' + esc(t.sym) + '</span>';
      }
      var px = '—';
      if (!t.cash && t.price !== null && t.price !== undefined && isFinite(t.price)) {
        if (t.mkt === 'us') {
          var d = Number(t.price) < 100 ? 2 : 0;
          px = '$' + Number(t.price).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
        } else px = F.int(t.price);
      }
      var chgCell = '<span class="flat">—</span>';
      if (modeC === 'chg') {
        if (!t.cash && t.chg !== null && t.chg !== undefined && isFinite(t.chg)) {
          var cl = t.chg > 0 ? 'pos' : (t.chg < 0 ? 'neg' : 'flat');
          chgCell = '<span class="' + cl + '">' + cmPct(t.chg) + '</span>';
        }
      } else if (!t.cash && t.drift !== null && t.drift !== undefined && isFinite(t.drift)) {
        var cl2 = t.drift > 0.05 ? 'pos' : (t.drift < -0.05 ? 'neg' : 'flat');
        chgCell = '<span class="' + cl2 + '">' + cmDriftTxt(t.drift) + '</span>';
      }
      var wTxt = (t.held && t.weight !== null && t.weight !== undefined && isFinite(t.weight)) ? cmWt(t.weight) : '—';
      return '<tr' + trCls + '><td>' + nmCell + '</td><td class="mono">' + px + '</td><td class="mono">' + chgCell + '</td><td class="mono">' + wTxt + '</td></tr>';
    }).join('');
    return '<div class="tbl-wrap cm-tblwrap"><table class="tbl cm-tbl">' +
      '<colgroup><col style="width:42%"><col style="width:23%"><col style="width:19%"><col style="width:16%"></colgroup>' +
      '<thead><tr><th>종목</th><th>현재가</th><th>' + head2 + '</th><th>비중</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>';
  }

  /* 나만의 맵 칸·범례·표를 그린다 — V.rebalance 의 paint() 끝에서 부른다(탭이 '나만의 맵'일 때). */
  function cmAfter(view) {
    var st = cmState();
    var snap = cmSnapshot();
    var T = cmBuild(snap, cmSelected(), st);
    var mapBox = el('#cmMap', view), tblBox = el('#cmTable', view);
    var legEl = el('#cmLegend', view), stampEl = el('#cmStamp', view), footEl = el('#cmFoot', view);
    var modeW = T.modeW, modeC = T.modeC, c = T.counts;

    if (legEl) {
      if (st.v === 'table') legEl.innerHTML = '';
      else if (modeC === 'chg') {
        legEl.innerHTML = '<span class="cm-lger"><span class="cm-end">-5%</span><span class="cm-bar" id="cmBar"></span><span class="cm-end">+5%</span></span>' +
          '<span class="cm-cnt"><b class="up">상승 ' + c.up + '</b> · 보합 ' + c.flat + ' · <b class="dn">하락 ' + c.down + '</b></span>';
        var bar = el('#cmBar', view);
        if (bar) bar.style.background = 'linear-gradient(90deg,' + [-5, -2.5, 0, 2.5, 5].map(function (v, i) {
          return cmColor(v, CM_CHG_SCALE) + ' ' + (i * 25) + '%';
        }).join(',') + ')';
      } else {
        legEl.innerHTML = '<span class="cm-lger"><span class="cm-end">-3%p</span><span class="cm-bar" id="cmBar"></span><span class="cm-end">+3%p</span></span>' +
          '<span class="cm-cnt"><b class="up">초과 ' + c.over + '</b> · 부족 ' + c.under + ' · 중립 ' + c.mid + '</span>';
        var bar2 = el('#cmBar', view);
        if (bar2) bar2.style.background = 'linear-gradient(90deg,' + [-3, -1.5, 0, 1.5, 3].map(function (v, i) {
          return cmColor(v, CM_DRIFT_SCALE) + ' ' + (i * 25) + '%';
        }).join(',') + ')';
      }
    }
    if (stampEl) stampEl.textContent = (st.v === 'table') ? '' : cmStampText();
    if (footEl) {
      var ft = '보유+관심 종목을 한 맵에 묶고, 로그인 시 Supabase에 동기화됩니다.';
      if (st.v === 'map') {
        ft += modeC === 'chg'
          ? ' 칸 넓이 = ' + (modeW === 'weight' ? '보유 비중' : '동일 비중') + ' · 색 = 오늘 등락률(±5% 고정, 현금·시세 없음은 회색).'
          : ' 색 = 현재 비중 − 목표 비중(%p, ±3%p 고정) · 목표 미설정·현금·관심 종목은 회색.';
      }
      if (T.fallbackEqual) ft += ' 환율 값이 없어 동일 비중으로 표시합니다.';
      if (modeW === 'weight' && T.excluded > 0) ft += ' 관심 종목 ' + T.excluded + '개는 보유 비중에서 제외 — 동일 비중에서 함께 봅니다.';
      footEl.textContent = ft;
    }

    if (st.v === 'table') {
      if (tblBox) tblBox.innerHTML = cmTableHtml(T, modeC);
      return;
    }
    if (!mapBox) return;
    if (!T.shown.length) {
      mapBox.innerHTML = '<div class="rh-empty">' + esc(T.emptyMsg) + '</div>';
      return;
    }
    var W = mapBox.clientWidth || 320, H = mapBox.clientHeight || 300;
    var recs = (w.RebalHeat && RebalHeat.layout) ? RebalHeat.layout(T.shown.map(function (t) {
      return { id: t.key, weight: t.layoutW, data: t };
    }), W, H) : [];
    var html = '';
    recs.forEach(function (r) {
      var t = r.data.data;   /* RebalHeat.layout 은 넘긴 항목({id,weight,data})을 그대로 data 에 담아 돌려준다 */
      var cls = cmSizeClass(r.w, r.h);
      var bg = '';
      if (!t.cash) {
        if (modeC === 'chg') { if (t.chg !== null && t.chg !== undefined && isFinite(t.chg)) bg = cmColor(t.chg, CM_CHG_SCALE); }
        else if (t.drift !== null && t.drift !== undefined && isFinite(t.drift)) bg = cmColor(t.drift, CM_DRIFT_SCALE);
      }
      var style = 'left:' + r.x.toFixed(1) + 'px;top:' + r.y.toFixed(1) + 'px;width:' + r.w.toFixed(1) + 'px;height:' + r.h.toFixed(1) + 'px;' + (bg ? 'background:' + bg + ';' : '');
      var l2 = '', l3 = '', tip = '';
      var nm = esc(t.name || t.sym);
      var noData = false;
      if (t.cash) {
        l2 = esc(cmWt(t.weight));
        tip = '현금 · 비중 ' + cmWt(t.weight);
      } else {
        if (modeC === 'chg') {
          var hasChg = t.chg !== null && t.chg !== undefined && isFinite(t.chg);
          noData = !hasChg;
          l2 = hasChg ? cmPct(t.chg) : '—';
          tip = (t.name || t.sym) + ' (' + t.sym + ', ' + t.mkt.toUpperCase() + ') · ' + (hasChg ? cmPct(t.chg) : '등락률 없음');
        } else {
          var hasDr = t.drift !== null && t.drift !== undefined && isFinite(t.drift);
          noData = !hasDr;
          l2 = hasDr ? cmDriftTxt(t.drift) : '—';
          tip = (t.name || t.sym) + ' (' + t.sym + ') · 목표 괴리 ' + (hasDr ? cmDriftTxt(t.drift) : '목표 미설정 · 중립');
          if (t.targetPct !== null && t.targetPct !== undefined && isFinite(t.targetPct)) tip += ' · 목표 비중(합산) ' + cmWt(t.targetPct);
        }
        if (modeW === 'weight') {
          l3 = (t.weight !== null && t.weight !== undefined && isFinite(t.weight)) ? cmWt(t.weight) : '';
          tip += ' · 비중 ' + (l3 || '—');
        } else if (!t.held) {
          l3 = '관심';
        }
        tip += t.held ? '' : ' · 관심(미보유)';
      }
      html += '<button type="button" class="rh-t ' + cls + (t.cash ? ' cash' : '') + (noData ? ' no-chg' : '') +
        '" data-k="' + esc(t.key) + '" style="' + style + '" title="' + esc(tip) + '" aria-pressed="false">' +
        '<span class="rh-n">' + nm + '</span><span class="rh-c">' + esc(l2) + '</span>' + (l3 ? '<span class="rh-w">' + esc(l3) + '</span>' : '') + '</button>';
    });
    mapBox.innerHTML = html;

    if (!mapBox.__cmBound) {
      mapBox.__cmBound = true;
      mapBox.addEventListener('click', function (e) {
        var t = e.target && e.target.closest ? e.target.closest('.rh-t') : null;
        if (!t || !mapBox.contains(t)) return;
        var wasOn = t.classList.contains('on');
        els('.rh-t', mapBox).forEach(function (b) { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); });
        if (!wasOn) { t.classList.add('on'); t.setAttribute('aria-pressed', 'true'); }
      });
    }
    if (w.ResizeObserver && !mapBox.__cmRo) {
      var lastW = mapBox.clientWidth;
      mapBox.__cmRo = new ResizeObserver(function () {
        if (!document.body.contains(mapBox) || !mapBox.clientWidth) return;
        if (Math.abs(mapBox.clientWidth - lastW) < 2) return;
        lastW = mapBox.clientWidth;
        cmAfter(view);
      });
      mapBox.__cmRo.observe(mapBox);
    }
  }

  /* PNG 저장 — 맵 + 범례 + 기준 시각을 1080px 캔버스에 굽는다(rebPortfolioCard 와 같은 방식). */
  function cmSavePng() {
    var st = cmState(), snap = cmSnapshot();
    var T = cmBuild(snap, cmSelected(), st);
    if (!T.shown.length) { toast('PNG로 저장할 맵이 없습니다 — ' + (T.emptyMsg || '종목을 담아 주세요.')); return; }
    var W = 1080, H = 1020, PAD = 48, MT = 162, MH = 640;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var c = cv.getContext('2d');
    var KR = '"Apple SD Gothic Neo","Pretendard","Malgun Gothic","Noto Sans KR","Noto Sans CJK KR",sans-serif';
    var MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,"Noto Sans Mono CJK KR",monospace';
    var INK = '#e8ecf4', T2 = '#b3bdcb', DIM = '#949fb1', FLAT = '#2e3646';
    function txt(s, x, y, font, color, align) { c.font = font; c.fillStyle = color; c.textAlign = align || 'left'; c.fillText(s, x, y); }
    function fit(s, maxW) {
      var o = String(s); c.font = c.font; if (c.measureText(o).width <= maxW) return o;
      while (o.length > 1 && c.measureText(o + '…').width > maxW) o = o.slice(0, -1);
      return o + '…';
    }
    c.textBaseline = 'alphabetic';
    var g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#2b3342'); g.addColorStop(0.55, '#1b202a'); g.addColorStop(1, '#212a37');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.strokeStyle = '#3a4351'; c.lineWidth = 2; c.strokeRect(24, 24, W - 48, H - 48);
    txt('나만의 맵', PAD, 88, '700 46px ' + KR, INK);
    var sub = '스톡 리밸런싱 · 한·미 통합 · 넓이 ' + (T.modeW === 'weight' ? '보유 비중' : '동일 비중') + ' · 색 ' + (T.modeC === 'chg' ? '오늘 등락률 (±5%)' : '목표 괴리 (±3%p)');
    txt(sub, PAD, 124, '500 19px ' + KR, DIM);
    txt(F.day(F.today()), W - PAD, 96, '600 24px ' + MONO, T2, 'right');
    c.strokeStyle = '#3a4351'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(PAD, 142); c.lineTo(W - PAD, 142); c.stroke();

    var mapW = W - PAD * 2;
    var recs = RebalHeat.layout(T.shown.map(function (t) { return { id: t.key, weight: t.layoutW, data: t }; }), mapW, MH);
    recs.forEach(function (r) {
      var t = r.data.data, x = r.x + PAD, y = r.y + MT;
      var fill = '#262d3b';
      if (!t.cash) {
        if (T.modeC === 'chg') fill = (t.chg !== null && t.chg !== undefined && isFinite(t.chg)) ? cmColor(t.chg, CM_CHG_SCALE) : FLAT;
        else fill = (t.drift !== null && t.drift !== undefined && isFinite(t.drift)) ? cmColor(t.drift, CM_DRIFT_SCALE) : FLAT;
      }
      c.fillStyle = fill; c.fillRect(x, y, r.w, r.h);
      c.strokeStyle = '#1a1f2b'; c.lineWidth = 2; c.strokeRect(x + 1, y + 1, r.w - 2, r.h - 2);
      if (r.w < 30 || r.h < 18) return;
      var lines = [t.name || t.sym];
      if (t.cash) lines.push(cmWt(t.weight));
      else {
        if (T.modeC === 'chg') lines.push((t.chg !== null && t.chg !== undefined && isFinite(t.chg)) ? cmPct(t.chg) : '—');
        else lines.push((t.drift !== null && t.drift !== undefined && isFinite(t.drift)) ? cmDriftTxt(t.drift) : '—');
        if (T.modeW === 'weight' && t.weight !== null && t.weight !== undefined && isFinite(t.weight)) lines.push(cmWt(t.weight));
        else if (T.modeW === 'equal' && !t.held) lines.push('관심');
      }
      var showN = r.h >= 62 ? Math.min(lines.length, 3) : (r.h >= 34 ? Math.min(lines.length, 2) : 1);
      if (r.w < 52 && showN > 1) showN = 1;
      var fs = Math.max(11, Math.min(22, Math.min(r.w / 7.5, (r.h - 10) / (showN * 1.5))));
      var cy = y + r.h / 2 - (showN - 1) * fs * 0.78;
      c.save(); c.beginPath(); c.rect(x + 3, y + 3, r.w - 6, r.h - 6); c.clip();
      c.textAlign = 'center'; c.textBaseline = 'middle';
      for (var i = 0; i < showN; i++) {
        c.font = (i === 0 ? '700 ' + fs + 'px ' + KR : '600 ' + Math.max(10, fs * 0.82) + 'px ' + (i === 1 ? MONO : KR));
        c.fillStyle = i === 0 ? '#eef2f8' : '#dfe6ef';
        c.fillText(fit(lines[i], r.w - 12), x + r.w / 2, cy + i * fs * 1.42);
      }
      c.restore();
    });

    var ly = MT + MH + 36;
    var scale = T.modeC === 'chg' ? CM_CHG_SCALE : CM_DRIFT_SCALE;
    var endL = T.modeC === 'chg' ? '-5%' : '-3%p', endR = T.modeC === 'chg' ? '+5%' : '+3%p';
    txt(endL, PAD, ly, '400 16px ' + MONO, DIM);
    var bx = PAD + 58, bw = 260, bh = 16;
    var lg = c.createLinearGradient(bx, 0, bx + bw, 0);
    [-1, -0.5, 0, 0.5, 1].forEach(function (k, i) { lg.addColorStop((i * 25) / 100, cmColor(k * scale, scale)); });
    c.fillStyle = lg; c.fillRect(bx, ly - bh / 2, bw, bh);
    c.strokeStyle = '#1a1f2b'; c.lineWidth = 1; c.strokeRect(bx, ly - bh / 2, bw, bh);
    txt(endR, bx + bw + 10, ly, '400 16px ' + MONO, DIM);
    var countTxt = T.modeC === 'chg'
      ? ('상승 ' + T.counts.up + ' · 보합 ' + T.counts.flat + ' · 하락 ' + T.counts.down)
      : ('초과 ' + T.counts.over + ' · 부족 ' + T.counts.under + ' · 중립 ' + T.counts.mid);
    txt(countTxt, W - PAD, ly, '600 18px ' + KR, T2, 'right');
    var sy = ly + 46;
    txt(cmStampText(), W - PAD, sy, '500 17px ' + KR, DIM, 'right');
    var footLines = [];
    if (T.fallbackEqual) footLines.push('환율 값이 없어 동일 비중으로 표시합니다.');
    if (T.modeW === 'weight' && T.excluded > 0) footLines.push('관심 종목 ' + T.excluded + '개는 보유 비중에서 제외 — 동일 비중에서 함께 봅니다.');
    footLines.forEach(function (ln, i) { txt(ln, PAD, sy + i * 26, '400 16px ' + KR, DIM); });
    txt('스톡 리밸런싱 · 정보 제공·복기 목적, 매수·매도 추천이 아닙니다.', PAD, H - 44, '400 15px ' + KR, '#7c8798');

    var fname = '나만의맵-' + F.today() + '.png';
    try {
      var a = document.createElement('a');
      a.href = cv.toDataURL('image/png');
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast('나만의 맵을 PNG로 저장했습니다 — ' + fname);
    } catch (e) {
      toast('PNG를 만들지 못했습니다(브라우저 제한).');
    }
  }

  /* ------------------------------------------------------------ 리밸런싱 화면 (구조: 앱 RebalanceScreen ①요약·②상세) */

  V.rebalance = function (view) {
    if (!signedIn()) return V.loginGate(view, 'rebalance');   /* 로그아웃 — 내 계획·집행 기록을 그리지 않는다 */
    var market = rebMarket();
    var cur = MKT_CUR[market];
    var unit = MKT_UNIT[market];
    var st = mktSettings(market);
    var rows = mktHoldings(market).slice();
    var collapsed = rebSumCollapsed(market);
    var plan = null;
    var cmSt = cmState();       /* 나만의 맵 탭 상태(탭·넓이·색·보기) — localStorage stockrebal.rebal.cm */

    function money(v, short) { return rebMoney(v, cur, short); }
    function priceText(v) { return rebPriceText(v, cur); }
    function nameOf(r) { return rebNameOf(r) || String(r.sym || ''); }

    /* 시세 자동 연결 — data/live.json(5분 갱신) → 증시 스냅샷 순서.
       직접 고친 값(priceSrc='manual')은 건드리지 않고 표에 '직접' 표시를 남긴다. */
    function autoFill() {
      var changed = false;
      rows.forEach(function (r) {
        var sym = String(r.sym || '').trim().toUpperCase();
        if (!sym || rebIsCash(sym, r.name)) return;
        if (r.priceSrc === 'manual') return;
        var px = null, nm = '';
        if (market === 'kr') {
          var li = krLiveInfo(sym.replace(/\.(KS|KQ)$/, ''));
          if (li) { px = li.price; nm = li.name || ''; }
        } else {
          var e = liveSymEntry(sym);
          if (e) {
            px = (e.sessionPrice !== null && e.sessionPrice !== undefined) ? e.sessionPrice : e.last;
            nm = e.name || e.nameKo || '';
          }
        }
        if ((px === null || px === undefined) && w.Mkt && Mkt.quote) {
          var q = Mkt.quote(sym);
          if (q && q.regPrice !== null && q.regPrice !== undefined) { px = q.regPrice; nm = nm || (q.name !== q.sym ? q.name : (q.desc || '')); }
        }
        if (px === null || px === undefined || !isFinite(px) || px <= 0) return;
        var v = market === 'kr' ? Math.round(px) : Math.round(px * 100) / 100;
        if (Number(r.price) !== v) { r.price = v; changed = true; }
        if (!r.priceSrc) { r.priceSrc = 'auto'; changed = true; }
        if (nm && !r.name) { r.name = nm; changed = true; }
      });
      if (changed) saveMktHoldings(market, rows);
    }
    autoFill();

    /* 종목 마스터(관심 목록·이름 찾기)는 처음 한 번만 받는다. 받으면 이 화면만 다시 그린다. */
    if (w.Mkt && !Mkt.ready && Mkt.load && !rebMktAsked) {
      rebMktAsked = true;
      Mkt.load().then(function () {
        if (location.hash.indexOf('#/rebalance') === 0) V.rebalance(liveView());
      }).catch(function () {});
    }

    function save() { saveMktHoldings(market, rows); }

    /* ------------------------------------------------ 환율·두 시장 합계 (기존 줄 그대로) */
    function stripHtml() {
      var cUs = marketCalc('us'), cKr = marketCalc('kr');
      var f = fxNow();
      var rate = f ? f.usdkrw : null;
      var usKrw = rate ? cUs.totalValue * rate : null;
      var total = (usKrw || 0) + cKr.totalValue;
      var srcTxt = f
        ? ((f.manual ? '직접 입력' : (f.src || 'data/live.json')) + (f.at ? ' · ' + stampOf(f.at) : ''))
        : '값 없음';
      if (f && f.stale) srcTxt = '마지막으로 받은 값' + (f.at ? ' · ' + stampOf(f.at) : '');
      var note = '';
      if (!f) {
        note = '<p class="note" style="color:var(--amber)">환율 값 없음 — data/live.json 에 환율이 없어 미국장 금액을 원으로 환산하지 못했습니다. 아래 칸에 직접 넣으면 환산해 계산합니다.</p>';
      } else if (f.stale) {
        note = '<p class="note" style="color:var(--amber)">지금 받은 환율 값이 없어 마지막으로 받은 값(' + F.int(f.usdkrw) + '원)을 씁니다.</p>';
      }
      return '<div class="reb-fx">' +
        '<div class="row reb-fx-row">' +
          '<label for="fxRate">환율 1달러 =</label>' +
          '<span class="fx-in"><input id="fxRate" inputmode="decimal" value="' + (rate ? rate : '') + '" aria-label="환율 원/달러"><span class="dim small">원</span></span>' +
          '<span class="dim small" id="fxSrc">' + esc(srcTxt) + '</span>' +
          (f && f.manual ? '<button class="linkbtn" type="button" id="fxAuto">자동 값으로</button>' : '') +
        '</div>' +
        note +
        '<dl class="kv reb-sum">' +
          '<div><dt>미국장 (달러)</dt><dd class="mono">' + rebMoney(cUs.totalValue, 'USD') +
            '<small> ' + (rate ? '≈ ' + F.int(usKrw) + '원' : '환율 값 없음') + '</small></dd></div>' +
          '<div><dt>국장 (원)</dt><dd class="mono">' + rebMoney(cKr.totalValue, 'KRW') + '</dd></div>' +
          '<div class="sum"><dt>두 시장 합계 (원화)</dt><dd class="mono">' +
            (rate ? F.int(total) + '원' : '국장 ' + F.int(cKr.totalValue) + '원 <small>미국장 환산 불가</small>') + '</dd></div>' +
        '</dl>' +
        '</div>';
    }

    /* ------------------------------------------------ 프리셋 가로 칩 */
    function presetBarHtml() {
      var list = rebPresetList(market);
      var chosen = S.get(rebPNameKey(market), '');
      var chips = list.map(function (p, i) {
        var on = chosen === p.name;
        var sum = rebPresetSum(p);
        var tip = (p.items || []).map(function (x) { return x[0] + ' ' + (Math.round(Number(x[1]) * 10) / 10) + '%'; }).join(' · ') +
          ' · 현금 ' + (Math.round((100 - sum) * 10) / 10) + '%';
        return '<span class="reb-pchip' + (on ? ' on' : '') + '" title="' + esc(tip) + '">' +
          '<button class="reb-pchip-btn" type="button" data-preset-act="apply" data-kind="' + (p.base ? 'base' : 'custom') + '" data-idx="' + i + '">' +
            esc(p.name) + (p.draft ? ' <em>초안</em>' : '') +
          '</button>' +
          (p.base
            ? '<button class="reb-pchip-x" type="button" title="숨기기" aria-label="' + esc(p.name) + ' 숨기기" data-preset-act="del" data-kind="base" data-name="' + esc(p.name) + '">×</button>'
            : '<button class="reb-pchip-x" type="button" title="이름 변경" aria-label="' + esc(p.name) + ' 이름 변경" data-preset-act="rename" data-kind="custom" data-idx="' + i + '">✎</button>' +
              '<button class="reb-pchip-x" type="button" title="삭제" aria-label="' + esc(p.name) + ' 삭제" data-preset-act="del" data-kind="custom" data-idx="' + i + '">×</button>') +
          '</span>';
      }).join('');
      return '<div class="reb-preset-bar" id="rebPresetBar" role="group" aria-label="프리셋">' +
        '<span class="reb-preset-lbl">프리셋</span>' +
        '<div class="reb-preset-chips" id="rebPresetBody">' +
          (chips || '<span class="note">저장된 세트가 없습니다</span>') +
        '</div>' +
        '<button class="btn sm ghost" type="button" id="presetSave">+ 현재 세트로 저장</button>' +
      '</div>';
    }

    /* ------------------------------------------------ 표 한 줄 */
    function rowHtml(p, i) {
      var nm = p.cash ? '현금' : nameOf(p);
      var code = p.cash ? '예수금' : p.sym;
      var manual = !p.cash && p.priceSrc === 'manual';
      return '<tr class="reb-tr" data-row="' + esc(p.id) + '">' +
        '<td class="reb-c-name"><span class="reb-nm">' + esc(nm || '—') + '</span>' +
          '<span class="reb-code">' + esc(code) + (manual ? ' · 직접' : '') + '</span>' +
          (!p.cash ? '<button class="reb-rowedit" type="button" data-edit-row="' + esc(p.id) + '">수정</button>' : '') +
          (!p.cash && tagMap[String(p.sym).toUpperCase()] ? '<span class="reb-tag">' + esc(tagMap[String(p.sym).toUpperCase()].label) + '</span>' : '') +
        '</td>' +
        '<td class="mono" data-out="value-' + esc(p.id) + '"></td>' +
        '<td class="mono" data-out="weight-' + esc(p.id) + '"></td>' +
        (p.cash
          ? '<td class="reb-tgt-ro" data-out="target-' + esc(p.id) + '"></td>'
          : '<td class="reb-tgt"><input type="number" step="0.5" min="0" max="100" data-k="target" data-i="' + i + '" value="' + (Number(p.targetStored) || 0).toFixed(1) + '" aria-label="' + esc(nm) + ' 목표 비중"></td>') +
        '<td class="mono" data-out="tv-' + esc(p.id) + '"></td>' +
        '<td class="mono" data-out="adj-' + esc(p.id) + '"></td>' +
        '<td class="reb-c-do" data-out="do-' + esc(p.id) + '"></td>' +
        '<td class="mono" data-out="px-' + esc(p.id) + '"></td>' +
        '<td class="mono" data-out="qty-' + esc(p.id) + '"></td>' +
        '<td class="mono" data-out="diff-' + esc(p.id) + '"></td>' +
        '</tr>';
    }

    var hasCashRow = rows.some(function (r) { return rebIsCash(r.sym, r.name); });
    var tagMap = rebSymbolTags();
    var plan0 = rebPlan(rows, { total: st.total, band: st.band });
    var shownRows = rebBrokerFilter
      ? rows.filter(function (r) { return rebIsCash(r.sym, r.name) || (tagMap[String(r.sym || '').toUpperCase()] && tagMap[String(r.sym || '').toUpperCase()].label === rebBrokerFilter); })
      : rows;
    var bodyRows = shownRows.map(function (r, i) {
      var p = null;
      for (var k = 0; k < plan0.rows.length; k++) {
        if (String(plan0.rows[k].id) === String(r.id)) p = plan0.rows[k];
      }
      var ri = rows.indexOf(r);
      if (ri < 0) ri = i;
      return rowHtml(p || { id: r.id, sym: r.sym, name: r.name, cash: false, qty: 0, avg: 0, price: 0, target: 0, targetStored: 0, value: 0, weight: 0, targetValue: 0, adjust: 0, drift: 0, isOut: false, action: 'hold', shares: 0, priceSrc: r.priceSrc }, ri);
    }).join('');

    var cashRowHtml = hasCashRow ? '' :
      '<tr class="reb-tr reb-tr-cash" data-cash-add="1">' +
        '<td class="reb-c-name"><span class="reb-nm">현금</span><span class="reb-code">자동 · 남는 비중</span></td>' +
        '<td class="mono" data-out="c-value"></td>' +
        '<td class="mono" data-out="c-weight"></td>' +
        '<td class="reb-tgt-ro" data-out="c-target"></td>' +
        '<td class="mono" data-out="c-tv"></td>' +
        '<td class="mono" data-out="c-adj"></td>' +
        '<td class="reb-c-do" data-out="c-do"></td>' +
        '<td class="mono dim">—</td>' +
        '<td class="mono dim">—</td>' +
        '<td class="mono" data-out="c-diff"></td>' +
      '</tr>';

    var quoteLine = (function () {
      var L = liveDocNow();
      var at = L && L.updatedAtKst ? L.updatedAtKst + ' KST' : '';
      var sess = market === 'kr' ? ((L && L.kr && L.kr.sessionLabel) || '') : '';
      return '시세 5분 자동 갱신' + (at ? ' · ' + at : '') + (sess ? ' · ' + sess : '') + ' · 직접 고친 값은 \'직접\' 표시';
    })();

    view.innerHTML =
      '<section class="hero"><div class="crumb"><a href="#/">홈</a> / 리밸런싱</div>' +
        '<h1>리밸런싱</h1>' +
        '<p>미국장은 <b>달러</b>, 국장은 <b>원</b>으로 따로 계산합니다. 목표 비중만 정하면 지금 비중과의 차이, 사고팔 금액·주수를 계산합니다.</p></section>' +

      '<div class="panel tight reb-head">' +
        '<div class="mkt-tabs reb-tabs" role="tablist" aria-label="시장">' +
          '<button class="tab' + (market === 'us' ? ' on' : '') + '" data-rebmkt="us" type="button" role="tab" aria-selected="' + (market === 'us') + '">미국장 · 달러($)</button>' +
          '<button class="tab' + (market === 'kr' ? ' on' : '') + '" data-rebmkt="kr" type="button" role="tab" aria-selected="' + (market === 'kr') + '">국장 · 원화(원)</button>' +
        '</div>' +
        '<div class="reb-drift" id="rebDrift">' + rebDriftLine(market, rows, st) + '</div>' +

        '<div class="reb-sum" id="rebSumCard" role="button" tabindex="0" aria-expanded="' + (!collapsed) + '" aria-controls="rebSumBody">' +
          '<div class="reb-sum-h"><b>리밸런싱 요약</b><span class="reb-sum-tg" id="rebSumTg">' + (collapsed ? '▾' : '▴') + '</span></div>' +
          '<div class="reb-sum-l1"><span id="rebTotal">총 투자금 —</span><span id="rebBandTxt">· 밴드 ±5%p</span><span id="rebOff">· 밴드 안</span></div>' +
          '<div class="reb-sum-l2"><span id="rebCashLine">현금 현재 —</span><span class="reb-sum-m" id="rebCashMoney"></span></div>' +
          '<div class="reb-sum-l2"><span id="rebStockLine">주식 현재 —</span><span class="reb-sum-m" id="rebStockMoney"></span></div>' +
          '<div class="reb-sum-body" id="rebSumBody"' + (collapsed ? ' hidden' : '') + '>' +
            '<div id="rebSumBars"></div>' +
            '<div class="reb-totalrow"><label for="pfTotal">총액 (투자금, ' + unit + ')</label>' +
              '<input id="pfTotal" inputmode="numeric" value="' + (st.total || '') + '" placeholder="비우면 평가금액 합계">' +
              '<span class="note">목표 금액의 기준입니다</span></div>' +
            '<div id="rebSumStrip"></div>' +
          '</div>' +
          (collapsed ? '<div class="reb-sum-foot"><span class="note">눌러서 요약을 펼칩니다</span><button class="linkbtn" type="button" id="rebAddInline">＋ 종목 추가</button></div>' : '') +
        '</div>' +
        '<div id="rebBanner"></div>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>종목별 계산</h2><span class="note" id="quoteLine">' + esc(quoteLine) + '</span></div>' +
        presetBarHtml() +
        '<div class="row reb-tools">' +
          '<button class="btn" type="button" id="rebAdd">＋ 종목 추가</button>' +
          '<button class="btn ghost" type="button" id="fetchPx">시세 자동 조회</button>' +
          '<button class="btn ghost" type="button" id="pasteBtn">체결 붙여넣기</button>' +
          '<button class="btn ghost" type="button" id="fileBtn">잔고 파일 가져오기</button>' +
          '<input type="file" id="fileImp" accept=".csv,.txt,.xlsx" hidden>' +
          '<button class="btn ghost" type="button" id="exampleRows">예시로 채우기</button>' +
          '<button class="btn ghost" type="button" id="rebCard">포트폴리오 카드로 저장</button>' +
          '<button class="btn ghost" type="button" id="rebOrders">주문 목록 복사</button>' +
          '<button class="btn ghost" type="button" id="resetPf">처음 값으로</button>' +
          (function () {
            var tags = [];
            var tm = rebSymbolTags();
            Object.keys(tm).forEach(function (k) { if (tm[k].label && tags.indexOf(tm[k].label) < 0) tags.push(tm[k].label); });
            if (!tags.length) return '';
            return '<label class="reb-filter">증권사·계좌 <select id="rebFilter"><option value="">전체</option>' +
              tags.sort().map(function (t) { return '<option value="' + esc(t) + '"' + (rebBrokerFilter === t ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') +
              '</select></label>';
          })() +
        '</div>' +
        '<div id="rebOrderWrap"></div>' +
        '<div class="reb-bandrow"><span>허용 밴드 ±</span><input id="pfBand" inputmode="decimal" value="' + (st.band === undefined ? 5 : st.band) + '" aria-label="허용 밴드 %p"><span>%p</span>' +
          '<span class="note">목표에서 이만큼 벗어나면 조정 대상 · 밴드 안이면 유지</span></div>' +
        '<div class="tbl-wrap reb-tblwrap">' +
          '<table class="tbl reb-tbl" id="rebTbl">' +
            '<colgroup><col class="c-name"><col class="c-val"><col class="c-w"><col class="c-tgt"><col class="c-tv">' +
              '<col class="c-adj"><col class="c-do"><col class="c-px"><col class="c-qty"><col class="c-diff"></colgroup>' +
            '<thead><tr>' +
              '<th class="reb-c-name">종목</th><th>현재 평가금액</th><th>현재 비중</th><th>목표 비중 %</th><th>목표 금액</th>' +
              '<th>조정 금액</th><th class="reb-c-do">해야 할 일</th><th>현재가</th><th>수량</th><th>비중 차이</th>' +
            '</tr></thead>' +
            '<tbody id="rebBody">' + bodyRows + cashRowHtml + '</tbody>' +
            '<tbody id="rebSumRow"></tbody>' +
          '</table>' +
        '</div>' +
        (rows.length ? '' : '<div class="empty">' + MKT_LABEL[market] + ' 보유가 비어 있습니다. <b>＋ 종목 추가</b>로 담거나 <b>예시로 채우기</b>로 먼저 둘러보세요.</div>') +
        '<div class="reb-foot"><span class="note" id="rebSaveNote"></span>' +
          '<button class="btn sm ghost" type="button" id="rebRevert">되돌리기</button>' +
          '<button class="btn sm ghost" type="button" id="rebSaveSet">현재 세트로 저장</button>' +
          '<button class="btn sm" type="button" id="rebSaveTargets">목표 비중 저장</button></div>' +
        '<p class="note reb-scrollhint">표가 화면보다 넓으면 표 안에서 옆으로 넘겨 보세요 — 첫 열(종목)은 고정입니다.</p>' +
        '<p class="note">행을 누르면 종목 상세(1년 차트 · 보유 입력 · 최근 거래)가 열립니다. ' +
          (market === 'kr' ? '국장 금액은 만·억 단위로 줄여 적었습니다.' : '미국장 금액은 100달러 미만만 센트까지 적습니다.') + '</p>' +
        '<div id="pxNotice"></div>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>현재 비중 vs 목표 비중</h2><span class="note">두 막대는 같은 눈금 — 높이를 그대로 견줍니다</span></div>' +
        '<div class="reb-fig" id="rebBars"></div>' +
        '<div class="reb-legend"><span><i class="sw sw-cur"></i>현재 비중</span><span><i class="sw sw-tgt"></i>목표 비중</span>' +
          '<span class="note">막대 아래 작은 숫자 = 현재 − 목표 (%p)</span></div>' +
        '<div class="grid g2 reb-donuts">' +
          '<div class="reb-donut-card"><h3>현재 비중</h3><div id="rebDonutNow"></div><div class="reb-dl" id="rebDlNow"></div></div>' +
          '<div class="reb-donut-card"><h3>목표 비중</h3><div id="rebDonutTarget"></div><div class="reb-dl" id="rebDlTarget"></div></div>' +
        '</div>' +
        /* 보유 히트맵(내 보유) · 나만의 맵 — 카드 하나에 두 탭 (2026-12-31 시안 1안) */
        '<div class="cm-card" id="cmCard">' +
          '<div class="cm-head">' +
            '<div class="mkt-tabs reb-tabs cm-tabs" role="tablist" aria-label="리밸런싱 맵">' +
              '<button class="tab' + (cmSt.tab === 'own' ? ' on' : '') + '" type="button" role="tab" aria-selected="' + (cmSt.tab === 'own') + '" data-cmtab="own">내 보유</button>' +
              '<button class="tab' + (cmSt.tab === 'custom' ? ' on' : '') + '" type="button" role="tab" aria-selected="' + (cmSt.tab === 'custom') + '" data-cmtab="custom">나만의 맵</button>' +
            '</div>' +
            (cmSt.tab === 'custom' ?
            '<div class="cm-utils">' +
              '<button class="btn sm" type="button" data-cm="edit">종목 편집</button>' +
              '<span class="cm-seg" role="group" aria-label="보기 방식">' +
                '<button class="seg' + (cmSt.v === 'map' ? ' on' : '') + '" type="button" aria-pressed="' + (cmSt.v === 'map') + '" data-cm-v="map">맵 보기</button>' +
                '<button class="seg' + (cmSt.v === 'table' ? ' on' : '') + '" type="button" aria-pressed="' + (cmSt.v === 'table') + '" data-cm-v="table">표 보기</button>' +
              '</span>' +
              '<button class="btn sm ghost cm-png" type="button" data-cm="png">PNG 저장</button>' +
            '</div>' : '') +
          '</div>' +
          '<div class="reb-heat cm-ownpane" id="cmOwn"' + (cmSt.tab === 'own' ? '' : ' hidden') + '>' +
            '<div class="reb-heat-h"><h3>보유 히트맵</h3><span class="note" id="rebHeatNote">칸 넓이 = 현재 비중 · 색 = 최근 등락률</span></div>' +
            '<div class="reb-heat-box" id="rebHeatBox" role="group" aria-label="보유 히트맵 — 칸을 누르면 강조합니다"></div>' +
            '<div class="reb-heat-legend" id="rebHeatLegend"></div>' +
          '</div>' +
          '<div class="cm-pane" id="cmPane"' + (cmSt.tab === 'custom' ? '' : ' hidden') + '>' +
            (cmSt.v === 'map' ?
            '<div class="cm-basis">' +
              '<span class="cm-grp"><span class="cm-lbl">넓이</span>' +
                '<span class="cm-seg" role="group" aria-label="칸 넓이 기준">' +
                  '<button class="seg' + (cmSt.w === 'weight' ? ' on' : '') + '" type="button" aria-pressed="' + (cmSt.w === 'weight') + '" data-cm-w="weight">보유 비중</button>' +
                  '<button class="seg' + (cmSt.w === 'equal' ? ' on' : '') + '" type="button" aria-pressed="' + (cmSt.w === 'equal') + '" data-cm-w="equal">동일 비중</button>' +
                '</span></span>' +
              '<span class="cm-grp"><span class="cm-lbl">색</span>' +
                '<span class="cm-seg" role="group" aria-label="칸 색 기준">' +
                  '<button class="seg' + (cmSt.c === 'chg' ? ' on' : '') + '" type="button" aria-pressed="' + (cmSt.c === 'chg') + '" data-cm-c="chg">오늘 등락률</button>' +
                  '<button class="seg' + (cmSt.c === 'drift' ? ' on' : '') + '" type="button" aria-pressed="' + (cmSt.c === 'drift') + '" data-cm-c="drift">목표 괴리</button>' +
                '</span></span>' +
            '</div>' : '') +
            '<div class="cm-mapbox" id="cmMap" role="group" aria-label="나만의 맵"' + (cmSt.v === 'map' ? '' : ' hidden') + '></div>' +
            '<div class="cm-tablewrap" id="cmTable"' + (cmSt.v === 'table' ? '' : ' hidden') + '></div>' +
            '<div class="cm-legend" id="cmLegend"></div>' +
            '<div class="cm-stamp" id="cmStamp"></div>' +
            '<p class="note cm-foot" id="cmFoot"></p>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>합계</h2><span class="note" id="sumNote"></span></div>' +
        '<dl class="kv reb-kv" id="rebTotals"></dl>' +
        '<p class="note">평가금액 = 현재가 × 수량. 목표 금액 = 총액 × 목표 비중. 조정 수량 = (목표 금액 − 평가금액) ÷ 현재가를 1주 단위로 버림. ' +
          '매수는 매도 대금과 현금으로 충당하며, 모자라면 필요한 현금을 적습니다. 세금·수수료는 넣지 않았습니다.</p>' +
      '</div>';

    /* ------------------------------------------------ 그리기 */
    function setCell(key, html, cls) {
      var n = el('[data-out="' + key + '"]', view);
      if (!n) return;
      n.innerHTML = html;
      if (cls !== undefined) n.className = cls;
    }

    function barsHtml() {
      var items = plan.rows.map(function (p) {
        return { label: p.cash ? '현금' : (p.sym || nameOf(p)), name: nameOf(p), a: p.weight, b: p.target };
      });
      var maxV = 0;
      items.forEach(function (x) { maxV = Math.max(maxV, x.a || 0, x.b || 0); });
      if (maxV <= 0) return '<div class="reb-empty-min">목표 비중을 정하면 여기에 그립니다.</div>';
      var scale = Math.min(100, maxV);
      return '<div class="reb-fig-in">' + items.map(function (x, i) {
        var hA = Math.max(2, (x.a / scale) * 100);
        var hB = Math.max(2, (x.b / scale) * 100);
        var d = x.a - x.b;
        return '<div class="reb-bg">' +
          '<div class="reb-bgp"><i class="cur" style="height:' + hA.toFixed(1) + '%"></i><i class="tgt" style="height:' + hB.toFixed(1) + '%"></i></div>' +
          '<span class="reb-bgl">' + esc(x.label) + '</span>' +
          '<span class="reb-bgd ' + (d > 0.05 ? 'over' : (d < -0.05 ? 'under' : '')) + '">' + (Math.abs(d) < 0.05 ? '0' : F.signed(d, 1)) + '</span>' +
        '</div>';
      }).join('') + '</div>';
    }

    function donutHtml() {
      var nowItems = plan.rows.filter(function (p) { return !p.cash; }).map(function (p, i) {
        return { name: nameOf(p) || p.sym, value: p.value, color: rebColor(i) };
      });
      var cashColor = '#5b6a82';
      nowItems.push({ name: '현금', value: plan.cashValue, color: cashColor });
      var tgtItems = plan.rows.filter(function (p) { return !p.cash; }).map(function (p, i) {
        return { name: nameOf(p) || p.sym, value: p.targetValue, color: rebColor(i) };
      });
      tgtItems.push({ name: '현금', value: plan.base * plan.cashTarget / 100, color: cashColor });
      return { now: nowItems, tgt: tgtItems };
    }

    function paint() {
      plan = rebPlan(rows, { total: st.total, band: st.band });

      var drift = el('#rebDrift', view);
      if (drift) drift.innerHTML = rebDriftLine(market, rows, st);

      el('#rebTotal', view).textContent = '총 투자금 ' + (plan.base > 0 ? money(plan.base) : '—');
      el('#rebBandTxt', view).textContent = '· 밴드 ±' + F.num(plan.band) + '%p';
      var off = el('#rebOff', view);
      off.textContent = plan.out ? '· 밴드 이탈 ' + plan.out + '개' : '· 밴드 안';
      off.className = plan.out ? 'reb-off-out' : '';
      /* 줄이 하나도 없으면 '목표 100%' 같은 빈 계산을 적지 않는다. */
      var anyRow = plan.rows.length > 0;
      el('#rebCashLine', view).innerHTML = anyRow
        ? '현금 현재 <b>' + F.num(plan.cashPct, 1) + '%</b> → 목표 <b>' + F.num(plan.cashTarget, 1) + '%</b>'
        : '현금 현재 — → 목표 —';
      el('#rebCashMoney', view).textContent = anyRow ? money(plan.cashValue) + ' → ' + money(plan.base * plan.cashTarget / 100) : '';
      el('#rebStockLine', view).innerHTML = anyRow
        ? '주식 현재 <b>' + F.num(plan.stockPct, 1) + '%</b> → 목표 <b>' + F.num(plan.stockTargetSum, 1) + '%</b>'
        : '주식 현재 — → 목표 —';
      el('#rebStockMoney', view).textContent = anyRow ? money(plan.stockValue) + ' → ' + money(plan.base * plan.stockTargetSum / 100) : '';

      var bars = el('#rebSumBars', view);
      if (bars) {
        bars.innerHTML =
          barLine('현금', plan.cashPct, plan.cashTarget, '#7f8ea6') +
          barLine('주식', plan.stockPct, plan.stockTargetSum, '#6a9ae0');
      }

      var banner = el('#rebBanner', view);
      var worst = null;
      plan.rows.forEach(function (p) {
        if (!p.isOut) return;
        if (!worst || Math.abs(p.drift) > Math.abs(worst.drift)) worst = p;
      });
      banner.innerHTML = plan.out
        ? '<div class="reb-banner">밴드 ±' + F.num(plan.band) + '%p 를 벗어난 종목 ' + plan.out + '개 · ' +
            esc(nameOf(worst)) + ' ' + F.num(Math.abs(worst.drift), 1) + '%p ' + (worst.drift > 0 ? '초과' : '부족') + '</div>'
        : '';

      plan.rows.forEach(function (p) {
        var id = p.id;
        setCell('value-' + id, money(p.value, true));
        setCell('weight-' + id, (p.value > 0 || p.cash) ? F.num(p.weight, 1) + '%' : '0.0%');
        if (p.cash) setCell('target-' + id, F.num(p.target, 1) + '%');
        setCell('tv-' + id, money(p.targetValue, true));
        setCell('adj-' + id, rebMoneySigned(p.adjust, cur, true), 'mono ' + toneOf(p));
        setCell('do-' + id, doText(p));
        setCell('px-' + id, p.cash ? '-' : (p.price > 0 ? priceText(p.price) : '—'));
        setCell('qty-' + id, p.cash
          ? '-'
          : ((p.price > 0 && p.targetValue > 0 ? '약 ' + F.int(Math.floor(p.targetValue / p.price)) + '주' : '—') +
             (p.qty ? '<span class="reb-sub">보유 ' + F.int(p.qty) + '주</span>' : '')));
        setCell('diff-' + id, F.signed(p.weight - p.target, 1) + '%' + (p.isOut ? ' <span class="reb-badge-out">밴드 이탈</span>' : ''));
      });

      if (!hasCashRow) {
        setCell('c-value', money(plan.cashValue, true));
        setCell('c-weight', F.num(plan.cashPct, 1) + '%');
        setCell('c-target', F.num(plan.cashTarget, 1) + '%');
        setCell('c-tv', money(plan.base * plan.cashTarget / 100, true));
        setCell('c-adj', rebMoneySigned(plan.base * plan.cashTarget / 100 - plan.cashValue, cur, true));
        setCell('c-do', plan.cashTarget > 0 || plan.cashValue > 0 ? '<span class="reb-do-flat">현금으로 두기</span>' : '-');
        setCell('c-diff', F.signed(plan.cashPct - plan.cashTarget, 1) + '%');
      }

      /* 합계 줄 — r2 형식 */
      var sumTgt = plan.stockTargetSum + plan.cashTarget;
      var okAll = Math.abs(sumTgt - 100) < 0.01 && plan.stockTargetSum > 0;
      var sumRow = el('#rebSumRow', view);
      if (sumRow) {
        sumRow.innerHTML = '<tr class="reb-sum-row">' +
          '<td class="reb-c-name"><span class="reb-nm">합계</span></td>' +
          '<td class="mono">' + money(plan.totalValue, true) + '</td>' +
          '<td class="mono">100.0%</td>' +
          '<td class="mono' + (okAll ? '' : ' neg') + '">' + F.num(sumTgt, 1) + '%</td>' +
          '<td class="mono">' + money(plan.base * sumTgt / 100, true) + '</td>' +
          '<td class="mono">' + rebMoneySigned(plan.base * sumTgt / 100 - plan.totalValue, cur, true) + '</td>' +
          '<td class="reb-c-do">' + (okAll
            ? '<span class="reb-do-flat">✓ 종목 ' + F.num(plan.stockTargetSum, 1) + '% + 현금 ' + F.num(plan.cashTarget, 1) + '% = 100%</span>'
            : '<span class="reb-do-warn">⚠ 종목 목표 합계를 100% 이하로 맞춰 주세요</span>') + '</td>' +
          '<td class="mono">-</td><td class="mono">-</td><td class="mono"></td></tr>';
      }
      var note = el('#rebSaveNote', view);
      if (note) note.textContent = rebDirtyNow ? '저장하지 않은 목표 비중이 있습니다.' : '목표 비중은 [목표 비중 저장]을 눌러야 남습니다.';

      var fig = el('#rebBars', view);
      if (fig) fig.innerHTML = barsHtml();
      var dn = donutHtml();
      var dnNow = el('#rebDonutNow', view), dnTgt = el('#rebDonutTarget', view);
      if (dnNow) {
        dnNow.innerHTML = rebDonut(dn.now, 168);
        dnTgt.innerHTML = rebDonut(dn.tgt, 168);
        var li = function (items, pctOf) {
          return items.map(function (x) {
            return '<div class="reb-li"><i class="sw" style="background:' + x.color + '"></i><span>' + esc(x.name) + '</span>' +
              '<span class="v">' + F.num(pctOf(x), 1) + '%</span></div>';
          }).join('');
        };
        var baseV = 0;
        dn.now.forEach(function (x) { baseV += x.value; });
        el('#rebDlNow', view).innerHTML = li(dn.now, function (x) { return baseV > 0 ? x.value / baseV * 100 : 0; });
        var baseT = 0;
        dn.tgt.forEach(function (x) { baseT += x.value; });
        el('#rebDlTarget', view).innerHTML = li(dn.tgt, function (x) { return baseT > 0 ? x.value / baseT * 100 : 0; });
      }

      /* 보유 히트맵 — 표·도넛과 같은 현재 비중(plan.rows)을 그대로 넓이로, 등락률은 data/live.json 에서 */
      if (w.RebalHeat && RebalHeat.draw) {
        var hLive = liveDocNow();
        var hItems = plan.rows.map(function (p) {
          var q = p.cash ? null : RebalHeat.quote(p.sym, market, hLive);
          return { id: p.id, sym: p.cash ? '현금' : p.sym, name: p.cash ? '현금' : nameOf(p), cash: p.cash,
            weight: p.weight, value: p.value, chg: q ? q.chg : null, asOf: q ? q.asOf : null };
        });
        RebalHeat.draw(el('#rebHeatBox', view), el('#rebHeatLegend', view), el('#rebHeatNote', view), hItems,
          { market: market, updatedAtKst: (hLive && hLive.updatedAtKst) || '' });
      }

      /* 나만의 맵 — 두 번째 탭이 열려 있을 때만 그린다(숨긴 칸은 폭이 0) */
      if (cmSt.tab === 'custom') cmAfter(view);

      el('#rebTotals', view).innerHTML =
        '<div><dt>총 평가금액</dt><dd class="mono">' + money(plan.totalValue) + '</dd></div>' +
        '<div><dt>매도 필요</dt><dd class="mono reb-sell">' + money(plan.sell) + '</dd></div>' +
        '<div><dt>매수 필요</dt><dd class="mono reb-buy">' + money(plan.buy) + '</dd></div>' +
        '<div><dt>필요 현금</dt><dd class="mono">' + money(plan.needCash) + '</dd></div>' +
        '<div><dt>조정 후 현금</dt><dd class="mono' + (plan.cashAfter < 0 ? ' neg' : '') + '">' + money(plan.cashAfter) + '</dd></div>' +
        '<div><dt>밴드 이탈</dt><dd>' + plan.out + ' <small>종목</small></dd></div>';
      el('#sumNote', view).textContent = '밴드 ±' + F.num(plan.band) + '%p · 목표 비중 합 ' + F.num(plan.stockTargetSum + plan.cashTarget, 1) + '%' +
        (Math.abs(plan.stockTargetSum - 100) > 0.01 && plan.stockTargetSum > 100 ? ' (종목 합이 100%를 넘습니다)' : '') +
        (plan.base !== plan.totalValue ? ' · 비중은 총 투자금 ' + money(plan.base) + ' 기준' : '');
    }

    function toneOf(p) {
      if (p.cash) return p.adjust > 0.5 ? 'reb-buy' : (p.adjust < -0.5 ? 'reb-sell' : 'dim');
      if (p.action === 'buy') return 'reb-buy';
      if (p.action === 'sell') return 'reb-sell';
      return '';   /* 보합·조정 없음 — 기본 금액 색(흰색 --tx) 그대로 */
    }
    function doText(p) {
      if (p.cash) {
        if (p.adjust > 0.5) return '<span class="reb-do-buy">현금 늘리기</span>';
        if (p.adjust < -0.5) return '<span class="reb-do-sell">현금 줄이기</span>';
        return '<span class="reb-do-flat">현금으로 두기</span>';
      }
      if (p.action === 'noprice') return '<span class="reb-do-warn">현재가 필요</span>';
      if (p.action === 'buy') return '<span class="reb-do-buy">▲ 매수 ' + money(Math.abs(p.adjust), true) + '</span> <span class="reb-sub">' + F.int(Math.abs(p.shares)) + '주</span>';
      if (p.action === 'sell') {
        return '<span class="reb-do-sell">▼ 매도 ' + money(Math.abs(p.adjust), true) + '</span> <span class="reb-sub">' + F.int(Math.abs(p.shares)) + '주</span>' +
          /* 이 매도에 붙는 세금 미리 보기 — 도구 화면에 있던 계산을 이 자리로 옮겼다(2026-12-07) */
          (cur === 'USD' ? ' <button class="reb-taxbtn" type="button" data-tax="' + esc(p.id) + '">세금 계산</button>' : '');
      }
      return '<span class="reb-do-flat">-</span>';
    }

    function barLine(label, nowPct, tgtPct, color) {
      var a = Math.max(0, Math.min(100, nowPct));
      var b = Math.max(0, Math.min(100, tgtPct));
      return '<div class="reb-bar-row"><span class="reb-bar-l">' + label + '</span>' +
        '<span class="reb-bar"><i style="width:' + a.toFixed(1) + '%;background:' + color + '"></i>' +
        '<b class="reb-tick" style="left:' + b.toFixed(1) + '%"></b></span>' +
        '<span class="reb-bar-t">현재 ' + F.num(nowPct, 1) + '% · 목표 ' + F.num(tgtPct, 1) + '%</span></div>';
    }

    /* ------------------------------------------------ 요약 카드 접기/펴기 */
    function toggleSum(force) {
      var body = el('#rebSumBody', view);
      var next = force === undefined ? body.hasAttribute('hidden') : !!force;
      if (next) body.removeAttribute('hidden'); else body.setAttribute('hidden', '');
      var card = el('#rebSumCard', view);
      card.setAttribute('aria-expanded', next ? 'true' : 'false');
      el('#rebSumTg', view).textContent = next ? '▴' : '▾';
      rebSetSumCollapsed(market, !next);
      var foot = el('.reb-sum-foot', view);
      if (foot) foot.hidden = next;
    }
    el('#rebSumCard', view).addEventListener('click', function (e) {
      if (e.target.closest('input,button,textarea,select,label')) return;
      toggleSum();
    });
    el('#rebSumCard', view).addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSum(); }
    });

    /* ------------------------------------------------ 환율 줄 */
    function bindStrip() {
      var box = el('#rebSumStrip', view);
      if (!box) return;
      box.innerHTML = stripHtml();
      var fxIn = el('#fxRate', view);
      if (fxIn) fxIn.addEventListener('change', function () {
        var v = numOrNull(this.value);
        if (v === null || v <= 0) {
          S.del('fx');
          toast('직접 넣은 환율을 지웠습니다. 자동 값으로 돌아갑니다.');
        } else {
          S.set('fx', { usdkrw: v, at: new Date().toISOString(), src: '직접 입력' });
          toast('환율을 ' + F.int(v) + '원으로 저장했습니다.');
        }
        V.rebalance(liveView());
      });
      var auto = el('#fxAuto', view);
      if (auto) auto.addEventListener('click', function () {
        S.del('fx');
        toast('자동 환율 값으로 되돌렸습니다.');
        V.rebalance(liveView());
      });
    }
    bindStrip();

    /* ------------------------------------------------ 탭 전환 */
    els('[data-rebmkt]', view).forEach(function (b) {
      b.addEventListener('click', function () {
        var m = b.getAttribute('data-rebmkt');
        if (m === market) return;
        S.set(REB_TAB, m);
        V.rebalance(liveView());
      });
    });

    /* ------------------------------------------------ 총액·밴드 */
    el('#pfTotal', view).addEventListener('input', function () {
      st.total = numOrNull(this.value) || 0;
      saveMktSettings(market, st);
      paint();
    });
    el('#pfBand', view).addEventListener('input', function () {
      st.band = numOrNull(this.value);
      if (st.band === null || st.band < 0) st.band = 5;
      saveMktSettings(market, st);
      paint();
    });

    var filt = el('#rebFilter', view);
    if (filt) filt.addEventListener('change', function () {
      rebBrokerFilter = this.value;
      V.rebalance(liveView());
    });

    /* ------------------------------------------------ 목표 비중 입력 */
    on(view, 'input', '#rebTbl input[data-k="target"]', function (e, t) {
      var i = Number(t.getAttribute('data-i'));
      var r = rows[i];
      if (!r) return;
      var v = numOrNull(t.value);
      r.target = (v === null || v < 0) ? 0 : Math.min(100, v);
      rebDirtyNow = true;
      paint();
    });
    on(view, 'click', '[data-step]', function (e, t) {
      e.stopPropagation();
      var i = Number(t.getAttribute('data-i'));
      var r = rows[i];
      if (!r) return;
      var d = Number(t.getAttribute('data-step'));
      var v = (Number(r.target) || 0) + d;
      r.target = Math.max(0, Math.min(100, Math.round(v * 10) / 10));
      save();
      var inp = el('#rebTbl input[data-k="target"][data-i="' + i + '"]', view);
      if (inp) inp.value = r.target || '';
      paint();
    });

    /* ------------------------------------------------ 행 클릭 → 종목 상세 */
    on(view, 'click', 'tr[data-row]', function (e, t) {
      if (e.target.closest('input,button,a,select')) return;
      var rid = t.getAttribute('data-row');
      var rr = null;
      for (var z2 = 0; z2 < rows.length; z2++) if (String(rows[z2].id) === String(rid)) rr = rows[z2];
      if (rr) V.symbolSheet(market, String(rr.sym || '').toUpperCase());
    });
    on(view, 'click', '[data-edit-row]', function (e, t) {
      e.stopPropagation();
      openDetail(t.getAttribute('data-edit-row'));
    });
    on(view, 'click', '[data-cash-add]', function (e, t) {
      if (e.target.closest('input,button,a')) return;
      openDetail('__cash');
    });

    /* ------------------------------------------------ 매도 줄 → 세금 계산 (2026-12-07)
     * 도구 화면(#/tools/tax)에 있던 해외(미국) 주식 양도소득세를 이 매도 줄에서 바로 연다.
     * 계산식·숫자·기본공제는 원본 그대로(w.TaxCalc = js/views-tools.js)이고, 여기서는
     * 이 줄의 수량·매도가·평단가를 채워 결과만 보여 준다. */
    function openTax(p) {
      var fx0 = (fxNow() && fxNow().usdkrw) || (w.TaxCalc ? TaxCalc.fxDefault() : null);
      var qty0 = Math.abs(Number(p.shares) || 0) || (Number(p.qty) || 0);
      var box = document.createElement('div');
      box.className = 'modal taxmod';
      box.innerHTML =
        '<div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="tmTitle">' +
          '<h3 id="tmTitle">매도 세금 — ' + esc(nameOf(p) || p.sym) + '</h3>' +
          '<p class="note" style="margin:2px 0 0">해외(미국) 주식 양도소득세 · 세율 22%(소득세 20% + 지방소득세 2%) · 기본공제 연 250만원 · 손익통산은 같은 해 해외주식끼리만</p>' +
          '<div class="tm-grid">' +
            '<div class="field"><label for="tmQty">수량</label><input id="tmQty" inputmode="decimal" value="' + (qty0 ? F.int(qty0) : '') + '"></div>' +
            '<div class="field"><label for="tmPrice">매도가</label><input id="tmPrice" inputmode="decimal" value="' + (p.price > 0 ? F.fixed(p.price, 2) : '') + '"></div>' +
            '<div class="field"><label for="tmAvg">평단가</label><input id="tmAvg" inputmode="decimal" placeholder="모르면 비웁니다" value="' + (Number(p.avg) > 0 ? F.fixed(p.avg, 2) : '') + '"></div>' +
            '<div class="field"><label for="tmFx">원/달러</label><input id="tmFx" inputmode="decimal" value="' + (fx0 || '') + '"></div>' +
            '<div class="field tm-full"><label for="tmAlready">올해 이미 실현한 양도차익 (원)</label>' +
              '<input id="tmAlready" inputmode="numeric" value="" placeholder="비우면 0 — 공제 전액 남음"></div>' +
          '</div>' +
          '<div id="tmOut"></div>' +
          '<div class="modal-actions">' +
            '<button class="btn ghost" type="button" data-tm-close>닫기</button>' +
            '<button class="btn primary" type="button" data-tm-run>계산</button>' +
          '</div>' +
          '<p class="tm-note">계산하지 않는 것 — 수수료, 외국납부세액공제, 취득·양도 시점 환율 차이(지금 환율 하나로 환산), 대주주 여부, 연말 결제일 기준. 참고용이며 세무 신고를 대신하지 않습니다.</p>' +
        '</div>';
      view.appendChild(box);

      function close() { if (box.parentNode) box.parentNode.removeChild(box); document.removeEventListener('keydown', onKey); }
      function onKey(e) { if (e.key === 'Escape') close(); }
      document.addEventListener('keydown', onKey);
      box.addEventListener('click', function (e) { if (e.target === box) close(); });

      function run() {
        var out = el('#tmOut', box);
        var rows1 = [{ sym: p.sym, qty: el('#tmQty', box).value, price: el('#tmPrice', box).value, avg: el('#tmAvg', box).value }];
        var o = TaxCalc.compute(rows1, numOrNull(el('#tmFx', box).value), numOrNull(el('#tmAlready', box).value) || 0);
        if (o.error) { out.innerHTML = '<div class="note">' + esc(o.error) + '</div>'; return; }
        function line(k, v, cls) {
          return '<div class="tm-row"><span>' + k + '</span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + v + '</b></div>';
        }
        out.innerHTML =
          line('매도 대금', TaxCalc.usd(o.sellUsd)) +
          line('양도차익(달러)', TaxCalc.usd(o.gainUsd)) +
          line('양도차익(원)', TaxCalc.won(o.gainKrw) + '원') +
          line('이번 매도로 늘어나는 세금', TaxCalc.won(o.taxKrw) + '원', 'bad') +
          line('세금(달러)', TaxCalc.usd(o.taxUsd)) +
          line('세후 매도 대금', TaxCalc.usd(o.afterTaxUsd), 'px') +
          (o.assumedFullDeduction ? '<p class="tm-note">올해 이미 실현한 양도차익이 비어 0원으로 가정했습니다(기본공제 250만원 전액 남음).</p>' : '') +
          (o.reducesTax ? '<p class="tm-note">이번 매도는 손실이라 오히려 세금이 줄어듭니다(연말 신고 때 반영).</p>' : '') +
          (o.unknown ? '<p class="tm-note">평단가가 없어 차익을 모르는 줄 ' + o.unknown + '개 — 그 줄은 세액 배분에서 빠졌습니다.</p>' : '');
      }

      el('[data-tm-close]', box).addEventListener('click', close);
      el('[data-tm-run]', box).addEventListener('click', run);
      ['#tmQty', '#tmPrice', '#tmAvg', '#tmFx', '#tmAlready'].forEach(function (sel) {
        var inp = el(sel, box);
        if (inp) inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); run(); } });
      });
      run();
      var first = el('#tmQty', box);
      if (first) first.focus();
    }
    on(view, 'click', '[data-tax]', function (e, t) {
      e.stopPropagation();
      var id = t.getAttribute('data-tax'), row = null;
      if (plan) plan.rows.forEach(function (x) { if (String(x.id) === String(id)) row = x; });
      if (row) openTax(row);
    });

    /* ------------------------------------------------ 프리셋 동작 */
    function applyPreset(p) {
      var tmap = {};
      (p.items || []).forEach(function (x) { tmap[String(x[0]).toUpperCase()] = Number(x[1]) || 0; });
      var missing = 0, used = {};
      rows.forEach(function (r) {
        var sym = String(r.sym || '').trim().toUpperCase();
        if (rebIsCash(sym, r.name)) return;
        var v = tmap[sym];
        if (v === undefined) { missing++; r.target = 0; }
        else { r.target = Math.round(v * 10) / 10; used[sym] = 1; }
      });
      var notHeld = Object.keys(tmap).filter(function (k) { return !used[k] && tmap[k] > 0; });
      save();
      S.set(rebPNameKey(market), p.name);
      V.rebalance(liveView());
      var note = p.name + ' 세트를 불러왔습니다 · 종목 합계 ' + F.num(rebPresetSum(p), 1) + '%';
      if (missing) note += ' · 세트에 없는 보유 ' + missing + '개는 목표 0%';
      if (notHeld.length) note += ' · 세트에만 있는 ' + notHeld.length + '종목(' + notHeld.join(', ') + ')은 표에 없습니다';
      toast(note);
    }

    on(view, 'click', '[data-preset-act]', function (e, t) {
      var act = t.getAttribute('data-preset-act');
      var kind = t.getAttribute('data-kind');
      var idx = Number(t.getAttribute('data-idx'));
      var list = rebPresetList(market);
      var p = list[idx];
      if (act === 'apply') {
        if (!p) return;
        applyPreset(p);
        return;
      }
      if (act === 'del') {
        if (kind === 'base') {
          var nm = t.getAttribute('data-name');
          var hid = S.get(rebHiddenKey(market), []);
          if (hid.indexOf(nm) < 0) hid.push(nm);
          S.set(rebHiddenKey(market), hid);
          V.rebalance(liveView());
          toast('기본 세트 ‘' + nm + '’을 숨겼습니다.');
          return;
        }
        if (!p) return;
        confirmBox({ title: '세트를 지울까요?', body: '‘' + p.name + '’ 세트를 지웁니다. 표의 목표 비중은 그대로입니다.', ok: '지운다' }, function () {
          var all = rebCustomPresets(market).filter(function (x) { return x.name !== p.name; });
          rebSaveCustomPresets(market, all);
          if (S.get(rebPNameKey(market), '') === p.name) S.set(rebPNameKey(market), '');
          V.rebalance(liveView());
          toast('세트를 지웠습니다.');
        });
        return;
      }
      if (act === 'rename') {
        if (!p) return;
        rebAsk('세트 이름 변경', p.name, '예: 공격형', function (name) {
          var clean = String(name || '').trim();
          if (!clean) { toast('이름을 넣어 주세요.'); return; }
          if (clean === p.name) return;
          var all = rebCustomPresets(market);
          if (all.some(function (x) { return x.name === clean; })) { toast('같은 이름이 있습니다.'); return; }
          for (var i = 0; i < all.length; i++) if (all[i].name === p.name) all[i].name = clean;
          rebSaveCustomPresets(market, all);
          if (S.get(rebPNameKey(market), '') === p.name) S.set(rebPNameKey(market), clean);
          V.rebalance(liveView());
          toast('이름을 바꿨습니다.');
        });
      }
    });

    el('#presetSave', view).addEventListener('click', function () {
      var sel = S.get(rebPNameKey(market), '');
      rebAsk('현재 세트로 저장', sel ? sel + ' 사본' : '세트1', '예: 공격형', function (name) {
        var clean = String(name || '').trim();
        if (!clean) { toast('이름을 넣어 주세요.'); return; }
        var targets = {};
        rows.forEach(function (r) {
          var sym = String(r.sym || '').trim().toUpperCase();
          if (!sym) return;
          if (rebIsCash(sym, r.name)) return;
          targets[sym] = Number(r.target) || 0;
        });
        targets['현금'] = rebPlan(rows, { total: st.total, band: st.band }).cashTarget;
        var sum = 0;
        Object.keys(targets).forEach(function (k) { sum += targets[k]; });
        if (Math.abs(sum - 100) > 0.05) { toast('세트 합계가 ' + F.num(sum, 1) + '% — 100%로 맞춰 주세요.'); return; }
        var all = rebCustomPresets(market);
        var i = -1;
        for (var k = 0; k < all.length; k++) if (all[k].name === clean) i = k;
        var rec = { name: clean, targets: targets, savedAt: new Date().toISOString() };
        if (i >= 0) all[i] = rec; else all.push(rec);
        rebSaveCustomPresets(market, all);
        S.set(rebPNameKey(market), clean);
        V.rebalance(liveView());
        toast(i >= 0 ? '같은 이름 세트를 덮어썼습니다.' : '세트를 저장했습니다.');
      });
    });

    /* ------------------------------------------------ 종목 추가 (검색해서 담기) */
    function openAdd() {
      var ph = market === 'kr' ? '예: 삼성전자 · 005930 · ㅅㅅ' : '예: TQQQ · 테슬라 · TSLA';
      var body = '<div class="reb-add">' +
        '<label class="reb-lb" for="rebFind">티커 · 종목명 · 코드 (국내는 초성도 됩니다)</label>' +
        '<input id="rebFind" class="reb-find" autocomplete="off" placeholder="' + ph + '">' +
        '<div class="reb-add-list" id="rebFindList"><div class="loading small">종목 목록을 받는 중…</div></div>' +
        '<p class="note">고르면 코드와 종목명이 함께 표에 들어갑니다. 수량·평단은 그 줄을 눌러 넣습니다.</p></div>';
      var wrap = openSheet('종목 추가', body);
      var inp = el('#rebFind', wrap);
      var list = el('#rebFindList', wrap);

      function renderList() {
        var hits = rebSearch(inp.value, market);
        if (!hits.length) {
          list.innerHTML = '<div class="reb-empty-min">검색 결과가 없습니다 — 티커나 6자리 코드를 그대로 넣어 보세요.</div>';
          return;
        }
        list.innerHTML = hits.map(function (h) {
          var sym = String(h.sym).toUpperCase();
          var dup = sym !== 'CASH' && rows.some(function (r) { return String(r.sym || '').toUpperCase() === sym; });
          var nm = h.name || '';
          var sub = h.desc || '';
          return '<button type="button" class="reb-pick' + (dup ? ' dup' : '') + '" data-pick="' + esc(sym) + '" data-nm="' + esc(nm) + '">' +
            '<b>' + esc(sym === 'CASH' ? '현금' : sym) + '</b>' +
            '<span class="reb-pick-n">' + esc(sym === 'CASH' ? '예수금' : (nm || sub)) + '</span>' +
            '<span class="reb-pick-x">' + (dup ? '추가됨' : '＋') + '</span></button>';
        }).join('');
      }
      function ready() { renderList(); }
      if (w.Mkt && !Mkt.ready && Mkt.load) Mkt.load().then(ready).catch(ready); else ready();
      inp.addEventListener('input', renderList);
      setTimeout(function () { try { inp.focus(); } catch (e) {} }, 30);
    }

    on(view, 'click', '[data-pick]', function (e, t) {
      var sym = String(t.getAttribute('data-pick') || '').toUpperCase();
      var nm = t.getAttribute('data-nm') || '';
      if (!sym) return;
      var exists = rows.some(function (r) { return String(r.sym || '').toUpperCase() === sym; });
      if (exists) { toast('이미 표에 있습니다.'); return; }
      var px = null;
      if (sym === 'CASH') {
        rows.push({ id: uid(), sym: 'CASH', name: '현금', qty: 0, avg: 1, price: 1, target: 0, priceSrc: 'auto' });
      } else {
        var lt = market === 'kr' ? krLiveInfo(sym) : liveSymEntry(sym);
        if (lt) px = (lt.sessionPrice !== null && lt.sessionPrice !== undefined) ? lt.sessionPrice : lt.last;
        else if (w.Mkt && Mkt.quote) {
          var q = Mkt.quote(sym);
          if (q && q.regPrice) px = q.regPrice;
        }
        rows.push({
          id: uid(), sym: sym, name: nm || (lt && (lt.name || lt.nameKo)) || '',
          qty: 0, avg: 0, price: px ? (market === 'kr' ? Math.round(px) : Math.round(px * 100) / 100) : null,
          target: 0, priceSrc: 'auto'
        });
      }
      save();
      closeSheet();
      V.rebalance(liveView());
      toast((nm || sym) + '을 표에 넣었습니다 — 줄을 눌러 수량·평단을 넣으세요.');
    });

    el('#rebAdd', view).addEventListener('click', openAdd);
    var inlineAdd = el('#rebAddInline', view);
    if (inlineAdd) inlineAdd.addEventListener('click', openAdd);

    /* ------------------------------------------------ 행 삭제는 상세 팝업 안에서 */
    on(view, 'click', '[data-hold-del]', function (e, t) {
      var id = t.getAttribute('data-hold-del');
      var r = null;
      for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(id)) r = rows[i];
      if (!r) return;
      confirmBox({ title: '이 줄을 지울까요?', body: (nameOf(r) || r.sym) + ' 줄을 표에서 지웁니다. 되돌릴 수 없습니다.', ok: '지운다' }, function () {
        rows = rows.filter(function (x) { return String(x.id) !== String(id); });
        save();
        closeSheet();
        V.rebalance(liveView());
        toast('줄을 지웠습니다.');
      });
    });

    /* ------------------------------------------------ 보유 입력 저장 */
    on(view, 'click', '[data-hold-save]', function (e, t) {
      var id = t.getAttribute('data-hold-save');
      var qtyEl = el('#rebHoldQty', view), avgEl = el('#rebHoldAvg', view), pxEl = el('#rebHoldPx', view);
      var qty = numOrNull(qtyEl ? qtyEl.value : '');
      var avg = numOrNull(avgEl ? avgEl.value : '');
      var px = numOrNull(pxEl ? pxEl.value : '');
      if (id === '__cash') {
        var amount = qty;
        if (amount === null || amount < 0) { toast('예수금을 넣어 주세요.'); return; }
        var cr = null;
        for (var k = 0; k < rows.length; k++) if (rebIsCash(rows[k].sym, rows[k].name)) cr = rows[k];
        if (cr) { cr.qty = amount; cr.price = 1; cr.avg = 1; }
        else rows.push({ id: uid(), sym: 'CASH', name: '현금', qty: amount, avg: 1, price: 1, target: 0 });
        save();
        closeSheet();
        V.rebalance(liveView());
        toast('예수금을 ' + money(amount) + '으로 저장했습니다.');
        return;
      }
      var r = null;
      for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(id)) r = rows[i];
      if (!r) return;
      r.qty = qty === null ? 0 : qty;
      r.avg = avg === null ? 0 : avg;
      if (px !== null && px > 0) { r.price = px; r.priceSrc = 'manual'; }
      save();
      closeSheet();
      V.rebalance(liveView());
      toast((nameOf(r) || r.sym) + ' 보유를 저장했습니다' + (px !== null && px > 0 ? ' (현재가는 직접 값)' : '') + '.');
    });

    on(view, 'click', '[data-autoprice]', function (e, t) {
      var id = t.getAttribute('data-autoprice');
      for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(id)) {
        rows[i].priceSrc = 'auto';
        rows[i].price = null;
      }
      autoFill();
      save();
      closeSheet();
      V.rebalance(liveView());
      toast('5분 자동 시세로 되돌렸습니다.');
    });

    /* ------------------------------------------------ 종목 거래 추가 → 매매 기록 + 보유 갱신 */
    on(view, 'click', '[data-trade-toggle]', function (e, t) {
      var box = el('#rebTradeForm', view);
      if (!box) return;
      box.hidden = !box.hidden;
    });
    on(view, 'click', '[data-trade-save]', function (e, t) {
      var sym = String(t.getAttribute('data-trade-save') || '').toUpperCase();
      var dateEl = el('#rebTradeDate', view), sideEl = el('#rebTradeSide', view);
      var qtyEl = el('#rebTradeQty', view), pxEl = el('#rebTradePrice', view);
      var date = dateEl ? dateEl.value : '';
      var side = sideEl ? sideEl.value : '매수';
      var qty = numOrNull(qtyEl ? qtyEl.value : '');
      var px = numOrNull(pxEl ? pxEl.value : '');
      if (!date || !qty || qty <= 0 || !px || px <= 0) { toast('날짜·수량·단가를 채워 주세요.'); return; }
      var pr = principles();
      var snapRaw = Data.scoreOn(date);
      var arr = journal();
      var bEl = el('#rebTradeBroker', view), aEl = el('#rebTradeAccount', view);
      arr.push({
        id: uid(), date: date, sym: sym, side: side, qty: qty, price: px,
        broker: (bEl ? bEl.value.trim() : ''), account: (aEl ? aEl.value.trim() : ''),
        memo: '리밸런싱 종목 상세에서 추가',
        snap: snapRaw ? { date: snapRaw.date, ndx: snapRaw.ndx, sox: snapRaw.sox, ndxDd: snapRaw.ndxDd, soxDd: snapRaw.soxDd, exact: snapRaw.exact } : null,
        principles: { checked: 0, total: pr.length, pass: false, checkedList: [] }
      });
      S.set(JOURNAL_KEY, arr);
      applyTradeToHoldings({ sym: sym, side: side, qty: qty, price: px });
      closeSheet();
      V.rebalance(liveView());
      toast(side + ' ' + F.int(qty) + '주를 기록하고 보유를 갱신했습니다.');
    });

    /* 재무 항목 — 자료에 있는 것만(시가총액·PER·PBR·PSR·EPS·ROE·마진·부채비율·FCF·배당). */
    on(view, 'click', '[data-fin]', function (e, t) {
      var sym = String(t.getAttribute('data-fin') || '').toUpperCase();
      var box = el('#rebFinBox', view);
      if (!box) return;
      /* 이 사이트에는 아직 재무제표 화면이 없다 — 있는 척하지 않고 안내만 한다(가짜 수치 금지). */
      box.innerHTML = '<div class="reb-note-box"><b>재무제표 화면은 아직 없습니다.</b><br>' +
        '이 사이트의 재무 항목(시가총액·PER·PBR·ROE 등)은 증시 탭의 종목 상세에서 볼 수 있습니다. ' +
        '<a href="#/market/stock/' + encodeURIComponent(sym) + '">증시에서 ' + esc(sym) + ' 보기 →</a></div>';
      box.hidden = false;
      return;
      /* 아래 계산은 그 화면을 만들 때 다시 살린다. */
      var q = (w.Mkt && Mkt.quote) ? Mkt.quote(sym) : null;
      var raw = (q && q.raw) || null;
      if (!raw) {
        box.innerHTML = '<div class="reb-note-box"><b>재무 자료 미연동</b><br>이 종목의 재무 항목이 자료(data/market.json)에 없습니다.</div>';
        box.hidden = false;
        return;
      }
      function num(v, d, unit) {
        if (v === null || v === undefined || isNaN(v)) return '—';
        return Number(v).toLocaleString('ko-KR', { maximumFractionDigits: d === undefined ? 1 : d }) + (unit || '');
      }
      function big(v) {
        if (v === null || v === undefined || isNaN(v)) return '—';
        var n = Number(v);
        if (Math.abs(n) >= 1e12) return F.num(n / 1e12, 2) + '조';
        if (Math.abs(n) >= 1e8) return F.num(n / 1e8, 1) + '억';
        if (Math.abs(n) >= 1e4) return F.num(n / 1e4, 0) + '만';
        return F.int(n);
      }
      var curSym = raw.cur === 'KRW' ? '원' : '$';
      box.innerHTML = '<div class="reb-fin">' +
        '<dl class="kv">' +
          '<div><dt>시가총액</dt><dd>' + big(raw.mcap) + ' ' + curSym + '</dd></div>' +
          '<div><dt>PER</dt><dd>' + num(raw.per, 1) + '</dd></div>' +
          '<div><dt>PBR</dt><dd>' + num(raw.pbr, 2) + '</dd></div>' +
          '<div><dt>PSR</dt><dd>' + num(raw.psr, 2) + '</dd></div>' +
          '<div><dt>EPS</dt><dd>' + num(raw.eps, 2) + '</dd></div>' +
          '<div><dt>ROE</dt><dd>' + num(raw.roe, 1, '%') + '</dd></div>' +
          '<div><dt>매출총이익률</dt><dd>' + num(raw.gm, 1, '%') + '</dd></div>' +
          '<div><dt>순이익률</dt><dd>' + num(raw.nm, 1, '%') + '</dd></div>' +
          '<div><dt>부채비율</dt><dd>' + num(raw.de, 2) + '</dd></div>' +
          '<div><dt>잉여현금흐름</dt><dd>' + big(raw.fcf) + '</dd></div>' +
          '<div><dt>배당수익률</dt><dd>' + (raw.div === null || raw.div === undefined ? '—' : num(raw.div, 2, '%')) + '</dd></div>' +
          '<div><dt>기준</dt><dd>' + F.day((w.Mkt && Mkt.snap && Mkt.snap.asOf) || '') + '</dd></div>' +
        '</dl>' +
        '<p class="note">시세 스냅샷의 밸류에이션 항목입니다. 매출·영업이익 같은 손익계산서 원문은 아직 연동하지 않았습니다(자료 미연동).</p></div>';
      box.hidden = false;
    });

    /* 종목 비교 — 이 사이트에는 비교 화면이 아직 없다. 관심 목록에 담는 실제 동작 + 사실대로 안내. */
    on(view, 'click', '[data-compare]', function (e, t) {
      var sym = String(t.getAttribute('data-compare') || '').toUpperCase();
      var nm = t.getAttribute('data-nm') || sym;
      var box = el('#rebCompareBox', view);
      if (w.Mkt && Mkt.addWatch) {
        Mkt.addWatch(market, sym, nm);
      }
      if (box) {
        box.innerHTML = '<div class="reb-note-box"><b>종목 비교 화면은 아직 없습니다.</b><br>' +
          '대신 <a href="#/market">증시</a> 탭의 <b>보유·관심종목</b>에 담아 두었습니다. 그 표에서 종목을 누르면 상세가 열립니다.</div>';
        box.hidden = false;
      }
      toast('관심 목록에 담았습니다 — 증시 탭에서 봅니다.');
      if (box) {
        box.innerHTML = '<div class="reb-note-box">종목 비교 화면이 아직 없습니다. 증시 자료를 받은 뒤 관심 목록에 담을 수 있습니다.</div>';
        box.hidden = false;
      }
    });

    /* ------------------------------------------------ 상세 팝업 */
    function quoteOf(sym) {
      var px = null, chg = null, at = '', src = '';
      if (market === 'kr') {
        var li = krLiveInfo(String(sym).replace(/\.(KS|KQ)$/, ''));
        if (li) { px = li.price; chg = li.chg; at = li.at || ''; src = li.src || ''; }
      } else {
        var e = liveSymEntry(sym);
        if (e) {
          px = (e.sessionPrice !== null && e.sessionPrice !== undefined) ? e.sessionPrice : e.last;
          chg = (e.session === 'regular' && e.sessionChangePct !== null && e.sessionChangePct !== undefined) ? e.sessionChangePct : e.changePct;
          at = e.sessionTimeEt || e.lastTimeEt || e.lastTime || '';
          src = e.sessionLabel || '';
        }
      }
      if (px === null && w.Mkt && Mkt.quote) {
        var q = Mkt.quote(sym);
        if (q) { px = q.regPrice; chg = q.regChg; at = q.snapAt || ''; src = q.src || ''; }
      }
      return px === null || px === undefined ? null : { price: Number(px), chg: chg, at: at, src: src };
    }

    function spanBtns(sym) {
      return '<div class="reb-spans" role="group" aria-label="차트 기간">' + rebChartSpans.map(function (x) {
        return '<button type="button" class="reb-span' + (rebChartDays === x.d ? ' on' : '') +
          '" data-span="' + x.d + '" data-spansym="' + esc(sym) + '">' + x.label + '</button>';
      }).join('') + '</div>';
    }
    function drawChart(box, sym) {
      if (!box) return;
      box.innerHTML = '<div class="reb-chart-h">' + spanBtns(sym) + '</div><div class="loading small">차트를 그리는 중…</div>';
      var key = String(sym || '').toUpperCase();
      var load = (w.Mkt && Mkt.loadCandles) ? Mkt.loadCandles() : Promise.resolve(null);
      var days = rebChartDays;
      load.then(function (c) {
        var bars = c && c.symbols && (c.symbols[key] || c.symbols[key.replace(/\.(KS|KQ)$/, '')]);
        if (!bars || bars.length < 2) {
          box.innerHTML = '<div class="reb-chart-h">' + spanBtns(sym) + '</div><div class="reb-empty-min">이 종목의 시세 흐름 자료가 없습니다</div>';
          return;
        }
        var cut = bars.slice(-Math.max(2, Math.round(days / 1.45)));
        var pts = cut.map(function (b, i) { return [i, Number(b[4])]; });
        var step = Math.max(1, Math.floor(pts.length / 5));
        var ticks = [];
        for (var i = 0; i < pts.length; i += step) ticks.push({ x: i, label: String(cut[i][0]).slice(2, 7).replace('-', '.') });
        box.innerHTML = '<div class="reb-chart-h">' + spanBtns(sym) + '</div>';
        var drawHost = document.createElement('div');
        box.appendChild(drawHost);
        if (w.Charts && Charts.line) {
          Charts.line(drawHost, { series: [{ name: key, color: '#6a9ae0', width: 1.6, points: pts }], height: 170, xTicks: ticks, yDigits: 0, pad: { l: 54, r: 12, t: 10, b: 22 } });
          var lab = (rebChartSpans.filter(function (x) { return x.d === days; })[0] || {}).label || '1년';
          box.insertAdjacentHTML('beforeend', '<div class="note">최근 ' + lab + ' 종가 흐름 · 기준 ' + F.day((c.asOf || '')) + ' (data/candles.json) · 거래량 막대는 넣지 않았습니다</div>');
        } else {
          drawHost.innerHTML = '<div class="reb-empty-min">차트를 그리지 못했습니다</div>';
        }
      }).catch(function () {
        box.innerHTML = '<div class="reb-chart-h">' + spanBtns(sym) + '</div><div class="reb-empty-min">차트 자료를 불러오지 못했습니다</div>';
      });
    }
    on(view, 'click', '[data-span]', function (e, t) {
      e.preventDefault();
      rebChartDays = Number(t.getAttribute('data-span')) || 365;
      drawChart(el('#rebDetChart', view), t.getAttribute('data-spansym') || '');
    });

    /* 판단 요약 — ① 폭락 대비 위치 ② 매수 지표 ③ 밴드·조정. 자료가 없는 칸은 '자료 미연동'으로 적는다. */
    function crashLine(sym, price, raw) {
      var D = w.Data || {};
      if (sym === 'TQQQ' && D.crashes && D.crashes.now) {
        var n = D.crashes.now;
        var best = (D.crashes.matches || []).slice().sort(function (a, b) {
          return (a.distance === undefined ? 99 : a.distance) - (b.distance === undefined ? 99 : b.distance);
        })[0];
        return {
          text: '나스닥100 고점(' + F.day(n.peak_date || n.peak) + ') 대비 ' + F.pct(n.dd, 1) +
            (best ? ' · ' + best.short + ' 사례와 가장 닮음(고점 후 ' + best.day + '일)' : ''),
          note: 'TQQQ는 나스닥100 폭락 사례로 봅니다 — 지수 기준입니다'
        };
      }
      if (sym === 'SOXL' && D.crashesSox && D.crashesSox.now) {
        var n2 = D.crashesSox.now;
        var best2 = null;
        (D.crashesSox.cases || []).forEach(function (c) {
          if (c.now_match && (!best2 || c.now_match.distance < best2.now_match.distance)) best2 = c;
        });
        return {
          text: 'SOX 고점(' + F.day(n2.peak) + ') 대비 ' + F.pct(n2.dd, 1) +
            (best2 ? ' · ' + best2.short + ' 사례와 가장 닮음(고점 후 ' + best2.now_match.day + '일)' : ''),
          note: 'SOXL은 반도체 SOX 폭락 사례로 봅니다 — 지수 기준입니다'
        };
      }
      var hi = raw && raw.high52;
      if (hi && price > 0) {
        return {
          text: '52주 고점 ' + priceText(hi) + ' 대비 ' + F.pct((price / hi - 1) * 100, 1),
          note: '이 종목은 52주 고점 기준입니다 — 폭락 사례 비교는 나스닥100·SOX만 계산합니다'
        };
      }
      return { text: '자료 미연동', note: '52주 고점 자료가 없습니다' };
    }
    function gaugeLine(sym) {
      var D = w.Data || {};
      var key = sym === 'TQQQ' ? 'ndx' : (sym === 'SOXL' ? 'sox' : '');
      if (!key) return { text: '해당 없음', note: '매수 지표는 TQQQ·SOXL 두 종목만 계산합니다', key: '' };
      var t = D.gauge && D.gauge.targets ? D.gauge.targets[key] : null;
      if (!t) return { text: '계산 중…', note: '매수 지표 자료를 받는 중입니다', key: key };
      var v = t.verdict || {};
      return {
        text: '매수 지표 ' + F.num(t.score, 1) + '점 · ' + (v.label || '') + (v.sub ? ' (' + v.sub + ')' : ''),
        note: '매수 지표 탭과 같은 값입니다', key: key
      };
    }
    function bandLine(p) {
      if (!p) return { text: '계산 전', note: '현재가가 없어 조정 금액을 내지 못했습니다 — 시세 자동 조회를 눌러 주세요' };
      if (p.cash) {
        var d = p.adjust;
        if (Math.abs(d) < 0.5) return { text: '현금은 목표대로', note: '현금 목표 ' + F.num(p.target, 1) + '%' };
        return { text: (d > 0 ? '현금 ' + money(Math.abs(d)) + ' 늘리기' : '현금 ' + money(Math.abs(d)) + ' 줄이기'), note: '현금 목표 ' + F.num(p.target, 1) + '% · 현금은 수량이 없어 금액만 봅니다' };
      }
      if (p.action === 'noprice') return { text: '현재가 필요', note: '현재가가 없어 주수를 낼 수 없습니다' };
      if (!p.isOut) {
        return { text: '밴드 ±' + F.num(plan.band) + '%p 안 — 조정 없음', note: '목표와 ' + F.signed(p.drift, 1) + '%p 차이' };
      }
      if (p.action === 'buy') return { text: '밴드 이탈 — ' + F.int(Math.abs(p.shares)) + '주 매수 (' + money(Math.abs(p.adjust), true) + ')', note: '목표와 ' + F.signed(p.drift, 1) + '%p 차이' };
      if (p.action === 'sell') return { text: '밴드 이탈 — ' + F.int(Math.abs(p.shares)) + '주 매도 (' + money(Math.abs(p.adjust), true) + ')', note: '목표와 ' + F.signed(p.drift, 1) + '%p 차이' };
      return { text: '조정 없음', note: '1주 미만 차이입니다' };
    }
    function judgeRow(label, o, id) {
      return '<div class="reb-judge-row"' + (id ? ' id="' + id + '"' : '') + '>' +
        '<b>' + esc(label) + '</b>' +
        '<span class="reb-judge-t">' + esc(o.text) + '</span>' +
        (o.note ? '<span class="reb-judge-n">' + esc(o.note) + '</span>' : '') +
      '</div>';
    }

    function openDetail(id) {
      var isCash = id === '__cash';
      var r = null;
      for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(id)) r = rows[i];
      if (!isCash && !r) return;
      var p = null;
      if (r) for (var k = 0; k < plan.rows.length; k++) if (String(plan.rows[k].id) === String(id)) p = plan.rows[k];
      var sym = isCash ? 'CASH' : String(r.sym || '').toUpperCase();
      var nm = isCash ? '현금 (예수금)' : (nameOf(r) || sym);
      var q = isCash ? null : quoteOf(sym);
      var price = p ? p.price : null;
      var qty = r ? Number(r.qty) || 0 : 0;
      var avg = r ? Number(r.avg) || 0 : 0;
      var value = p ? p.value : 0;
      var pl = r && !isCash ? value - avg * qty : 0;
      var plPct = (!isCash && avg > 0 && qty > 0 && price > 0) ? (price / avg - 1) * 100 : null;
      var trades = isCash ? [] : journal().filter(function (t) { return String(t.sym).toUpperCase() === sym; })
        .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }).slice(0, 3);
      var manual = r && r.priceSrc === 'manual';
      var raw = (q && (w.Mkt && Mkt.quote) ? (Mkt.quote(sym) || {}).raw : null) || null;

      var judge = isCash ? '' :
        '<div class="reb-judge">' +
          '<h4>우리 사이트 판단 요약</h4>' +
          judgeRow('폭락 대비 위치', crashLine(sym, price, raw)) +
          judgeRow('매수 지표 판단', gaugeLine(sym), 'rebJudgeGauge') +
          judgeRow('밴드·조정', bandLine(p)) +
        '</div>';

      var html = '<div class="reb-det">' +
        '<div class="reb-det-head">' +
          '<div><div class="reb-det-name">' + esc(nm) + '</div>' +
            '<div class="reb-det-sub"><span class="reb-code">' + esc(isCash ? '예수금' : sym) + '</span>' +
              (manual ? ' <span class="badge amber">직접 입력</span>' : (isCash ? '' : ' <span class="badge grey">자동 시세</span>')) + '</div></div>' +
          '<div class="reb-det-px">' +
            (isCash ? '<b>' + money(plan.cashValue) + '</b><div class="note">표에 담긴 예수금</div>'
              : (price > 0 ? '<b>' + priceText(price) + '</b> <span class="' + ((q && q.chg || 0) >= 0 ? 'pos' : 'neg') + '">' +
                  (q && q.chg !== null && q.chg !== undefined ? F.pct(q.chg, 2) : '') + '</span>' +
                  '<div class="note">' + esc(q && q.src ? q.src : '시세') + (q && q.at ? ' · ' + esc(String(q.at)) : '') + '</div>'
                : '<b>—</b><div class="note">값 없음 — 시세 자동 조회를 눌러 주세요</div>')) +
          '</div>' +
        '</div>' +
        (isCash || !REB_DETAIL_CHART ? '' : '<div class="reb-det-chart" id="rebDetChart"></div>') +
        '<div class="reb-hold">' +
          '<div class="reb-hold-h"><b>' + (isCash ? '예수금' : '보유 · 목표') + '</b>' +
            (manual ? '<button class="linkbtn" type="button" data-autoprice="' + esc(id) + '">자동 값으로</button>' : '') + '</div>' +
          '<div class="reb-hold-grid">' +
            '<label><span>' + (isCash ? '예수금 (' + unit + ')' : '수량') + '</span>' +
              '<input id="rebHoldQty" inputmode="decimal" value="' + (qty || '') + '"></label>' +
            '<label' + (isCash ? ' hidden' : '') + '><span>평단 (' + unit + ')</span>' +
              '<input id="rebHoldAvg" inputmode="decimal" value="' + (avg || '') + '"></label>' +
            '<label' + (isCash ? ' hidden' : '') + '><span>현재가 (' + unit + ')</span>' +
              '<input id="rebHoldPx" inputmode="decimal" value="' + (price || '') + '"></label>' +
          '</div>' +
          (isCash ? '' : '<dl class="kv reb-det-kv">' +
            '<div><dt>평가금액</dt><dd>' + money(value) + '</dd></div>' +
            '<div><dt>손익</dt><dd class="' + (pl >= 0 ? 'pos' : 'neg') + '">' + rebMoneySigned(pl, cur) + (plPct === null ? '' : ' <small>' + F.pct(plPct, 1) + '</small>') + '</dd></div>' +
            '<div><dt>현재 비중</dt><dd>' + F.num(p ? p.weight : 0, 1) + '%</dd></div>' +
            '<div><dt>목표 비중</dt><dd>' + F.num(p ? p.target : 0, 1) + '%</dd></div>' +
            '<div><dt>목표 금액</dt><dd>' + money(p ? p.targetValue : 0) + '</dd></div>' +
            '<div><dt>조정 금액</dt><dd class="' + (p && p.adjust > 0 ? 'reb-buy' : (p && p.adjust < 0 ? 'reb-sell' : 'dim')) + '">' + rebMoneySigned(p ? p.adjust : 0, cur) + '</dd></div>' +
          '</dl>') +
          '<div class="row" style="margin-top:8px">' +
            '<button class="btn primary" type="button" data-hold-save="' + esc(id) + '">보유 저장</button>' +
            '<button class="btn ghost" type="button" data-hold-del="' + esc(id) + '">줄 지우기</button>' +
            '<span class="note">현재가를 고치면 ‘직접 입력’으로 남고, 자동 시세로 되돌릴 수 있습니다.</span>' +
          '</div>' +
        '</div>' +
        (isCash ? '' :
          '<div class="reb-det-trades"><h4>최근 거래 3건</h4>' +
            (trades.length
              ? '<table class="tbl reb-tbl-sm"><thead><tr><th>날짜</th><th>구분</th><th>수량</th><th>단가</th><th>증권사 · 계좌</th></tr></thead><tbody>' +
                trades.map(function (t) {
                  return '<tr><td class="mono">' + F.day(t.date) + '</td><td>' + esc(t.side) + '</td>' +
                    '<td class="mono">' + F.int(t.qty) + '</td><td class="mono">' + priceText(t.price) + '</td>' +
                    '<td class="reb-sub-cell">' + esc([t.broker, t.account].filter(Boolean).join(' · ') || '—') + '</td></tr>';
                }).join('') + '</tbody></table>' +
                '<div class="note">전체 기록은 <a href="#/journal">기록</a> 탭에 있습니다.</div>'
              : '<div class="reb-empty-min">이 종목의 거래 기록이 아직 없습니다.</div>') +
          '</div>') +
        (isCash ? '' :
          '<div class="reb-trade" id="rebTradeForm" hidden>' +
            '<div class="reb-trade-grid">' +
              '<label><span>날짜</span><input type="date" id="rebTradeDate" value="' + F.today() + '"></label>' +
              '<label><span>구분</span><select id="rebTradeSide"><option>매수</option><option>매도</option></select></label>' +
              '<label><span>수량</span><input id="rebTradeQty" inputmode="decimal" placeholder="0"></label>' +
              '<label><span>단가 (' + unit + ')</span><input id="rebTradePrice" inputmode="decimal" value="' + (price || '') + '"></label>' +
              '<label><span>증권사 (선택)</span><input id="rebTradeBroker" list="rebBrokerList" placeholder="예: 미래에셋증권"></label>' +
              '<label><span>계좌 (선택)</span><input id="rebTradeAccount" list="rebAccountList" placeholder="예: 미래에셋 주계좌"></label>' +
            '</div>' +
            '<datalist id="rebBrokerList">' + brokerOptions() + '</datalist>' +
            '<datalist id="rebAccountList">' + usedBrokers().map(function (b) { return '<option value="' + esc(b) + '"></option>'; }).join('') + '</datalist>' +
            '<div class="row" style="margin-top:8px"><button class="btn primary" type="button" data-trade-save="' + esc(sym) + '">거래 저장</button>' +
              '<span class="note">저장하면 매매 기록에 남고 보유 수량·평단이 갱신됩니다.</span></div>' +
          '</div>') +
        (isCash ? '' :
          '<div class="reb-acts">' +
            '<button class="btn" type="button" data-trade-toggle="1">종목 거래 추가</button>' +
            '<button class="btn" type="button" data-fin="' + esc(sym) + '">재무제표 보기</button>' +
            '<button class="btn" type="button" data-compare="' + esc(sym) + '" data-nm="' + esc(nm) + '">종목 비교에 넣기</button>' +
          '</div>' +
          '<div id="rebFinBox" hidden></div>' +
          '<div id="rebCompareBox" hidden></div>') +
        judge +
        '</div>';

      var wrap = openSheet(nm, html);
      if (!isCash && REB_DETAIL_CHART) drawChart(el('#rebDetChart', wrap), sym);

      /* 매수 지표 자료는 그 탭을 처음 열 때 받는다 — TQQQ·SOXL 이면 받아서 그 줄만 채운다. */
      if (!isCash && (sym === 'TQQQ' || sym === 'SOXL')) {
        var D = w.Data || {};
        if (!D.gauge && D.loadGauge) {
          var gl = el('#rebJudgeGauge', wrap);
          D.loadGauge().then(function () {
            if (!gl) return;
            var g = gaugeLine(sym);
            gl.innerHTML = '<b>매수 지표 판단</b><span class="reb-judge-t">' + esc(g.text) + '</span>' +
              '<span class="reb-judge-n">' + esc(g.note) + '</span>';
          }).catch(function () {
            if (gl) gl.innerHTML = '<b>매수 지표 판단</b><span class="reb-judge-t">자료 미연동</span><span class="reb-judge-n">매수 지표 자료를 받지 못했습니다</span>';
          });
        }
      }
    }

    /* ------------------------------------------------ 팝업 틀 */
    var escHandler = null;
    function closeSheet() {
      var n = el('#rebModal', view);
      if (n) n.remove();
      if (escHandler) { document.removeEventListener('keydown', escHandler); escHandler = null; }
    }
    function openSheet(title, bodyHtml) {
      closeSheet();
      var wrap = document.createElement('div');
      wrap.className = 'reb-ov';
      wrap.id = 'rebModal';
      wrap.innerHTML = '<div class="reb-sheet" role="dialog" aria-modal="true" aria-labelledby="rebModalTitle">' +
        '<div class="reb-sheet-h"><h3 id="rebModalTitle">' + esc(title) + '</h3>' +
        '<button type="button" class="reb-x" data-close="1" aria-label="닫기">✕</button></div>' +
        '<div class="reb-sheet-b">' + bodyHtml + '</div></div>';
      view.appendChild(wrap);
      wrap.addEventListener('click', function (e) {
        if (e.target === wrap || (e.target.closest && e.target.closest('[data-close]'))) closeSheet();
      });
      escHandler = function (e) { if (e.key === 'Escape') closeSheet(); };
      document.addEventListener('keydown', escHandler);
      var f = wrap.querySelector('input, select, button');
      if (f) { try { f.focus(); } catch (err) {} }
      return wrap;
    }

    /* 이름 입력 팝업 — 확인 창(#modal)은 글자를 못 넣어서 따로 만든다. */
    function rebAsk(title, initial, ph, cb) {
      var body = '<div class="reb-ask"><label class="reb-lb" for="rebAskName">세트 이름</label>' +
        '<input id="rebAskName" value="' + esc(initial || '') + '" placeholder="' + esc(ph || '') + '">' +
        '<div class="row" style="margin-top:10px"><button class="btn ghost" type="button" data-close="1">취소</button>' +
        '<button class="btn primary" type="button" id="rebAskOk">저장</button></div></div>';
      var wrap = openSheet(title, body);
      var inp = el('#rebAskName', wrap);
      el('#rebAskOk', wrap).addEventListener('click', function () {
        var v = inp.value;
        closeSheet();
        cb(v);
      });
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); var v = inp.value; closeSheet(); cb(v); }
      });
    }

    /* ------------------------------------------------ 포트폴리오 카드 */
    el('#rebCard', view).addEventListener('click', function () {
      rebPortfolioCard(market, rows, st);
    });

    /* ------------------------------------------------ 주문 목록 (매도 줄부터) */
    function orderText() {
      var p = plan || rebPlan(rows, { total: st.total, band: st.band });
      var sells = [], buys = [];
      p.rows.forEach(function (x) {
        if (x.cash) return;
        if (!(x.price > 0) || x.shares === null || x.shares === undefined || !x.shares) return;
        var ln = (x.shares < 0 ? '[매도] ' : '[매수] ') + (x.sym || nameOf(x)) + ' ' + F.int(Math.abs(x.shares)) + '주 · 시장가';
        (x.shares < 0 ? sells : buys).push({ ln: ln, amt: Math.abs(x.adjust || 0) });
      });
      if (!sells.length && !buys.length) return null;
      sells.sort(function (a, b) { return b.amt - a.amt; });
      buys.sort(function (a, b) { return b.amt - a.amt; });
      var f = fxNow();
      var head = F.day(F.today()) + ' · ' + MKT_LABEL[market] + ' · 총액 ' + rebMoney(p.base, cur) +
        (f ? ' · 환율 ' + F.int(f.usdkrw) + '원' : ' · 환율 값 없음');
      return head + '\n\n' + sells.concat(buys).map(function (x) { return x.ln; }).join('\n');
    }
    el('#rebOrders', view).addEventListener('click', function () {
      var txt = orderText();
      var wrap = el('#rebOrderWrap', view);
      if (!txt) {
        if (wrap) wrap.innerHTML = '';
        toast('조정할 종목이 없습니다');
        return;
      }
      if (wrap) {
        wrap.innerHTML = '<div class="reb-order"><div class="reb-order-h">주문 목록 — 매도 줄부터 옮겨 적기 좋게 정리했습니다</div>' +
          '<pre id="rebOrderText">' + esc(txt) + '</pre></div>';
      }
      function done() { toast('주문 목록 ' + txt.split('\n').filter(function (l) { return l.indexOf('[') === 0; }).length + '줄을 복사했습니다.'); }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(done).catch(function () { legacyCopy(txt); done(); });
        } else { legacyCopy(txt); done(); }
      } catch (e) { legacyCopy(txt); done(); }
    });
    function legacyCopy(txt) {
      try {
        var ta = document.createElement('textarea');
        ta.value = txt; ta.style.position = 'fixed'; ta.style.top = '-1000px';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
      } catch (e) {}
    }

    /* ------------------------------------------------ 예시·초기화 */
    el('#exampleRows', view).addEventListener('click', function () {
      if (market === 'kr') {
        var a = krLiveInfo('005930'), b = krLiveInfo('000660');
        rows = [
          { id: uid(), sym: '005930', name: a ? a.name : '삼성전자', qty: 100, avg: 150000, price: a ? Math.round(a.price) : null, target: 40, priceSrc: 'auto' },
          { id: uid(), sym: '000660', name: b ? b.name : 'SK하이닉스', qty: 10, avg: 900000, price: b ? Math.round(b.price) : null, target: 40, priceSrc: 'auto' },
          { id: uid(), sym: 'CASH', name: '현금', qty: 2000000, avg: 1, price: 1, target: 0, priceSrc: 'auto' }
        ];
        save();
        V.rebalance(liveView());
        toast('국장 예시 값으로 채웠습니다. 실제 보유로 바꿔 주세요.');
        return;
      }
      rows = [
        { id: uid(), sym: 'TQQQ', name: '나스닥 3배', qty: 100, avg: 60, price: Data.scores.targets.ndx.detail.close, target: 50, priceSrc: 'auto' },
        { id: uid(), sym: 'SOXL', name: '반도체 3배', qty: 100, avg: 90, price: Data.scores.targets.sox.detail.close, target: 30, priceSrc: 'auto' },
        { id: uid(), sym: 'CASH', name: '현금', qty: 2000, avg: 1, price: 1, target: 0, priceSrc: 'auto' }
      ];
      save();
      V.rebalance(liveView());
      toast('미국장 예시 값(달러)으로 채웠습니다. 실제 보유로 바꿔 주세요.');
    });

    el('#resetPf', view).addEventListener('click', function () {
      confirmBox({ title: MKT_LABEL[market] + ' 보유를 모두 지울까요?', body: '이 탭의 종목·수량·평단이 지워집니다. 다른 탭은 그대로입니다. 되돌릴 수 없습니다.', ok: '지운다' }, function () {
        rows = [];
        save();
        V.rebalance(liveView());
        toast(MKT_LABEL[market] + ' 보유를 지웠습니다.');
      });
    });

    /* ------------------------------------------------ 시세 자동 조회 (탭별) */
    el('#fetchPx', view).addEventListener('click', function () {
      var btn = this;
      var notice = el('#pxNotice', view);
      var targets = rows.filter(function (r) {
        var s = String(r.sym || '').trim().toUpperCase();
        if (!s || rebIsCash(s, r.name)) return false;
        return market === 'kr' ? /^(\d{6})(\.(KS|KQ))?$/.test(s) : /^[A-Z][A-Z0-9.\-]{0,7}$/.test(s);
      });
      if (!targets.length) {
        notice.innerHTML = '<div class="notice">' + (market === 'kr'
          ? '국장 탭에서는 6자리 코드(예: 005930)로 적어 주세요. .KS·.KQ 를 붙여도 됩니다.'
          : '미국장 탭에서는 영문 티커(예: TQQQ)로 적어 주세요. 국장 6자리 코드는 국장 탭에서 조회합니다.') + '</div>';
        return;
      }
      btn.disabled = true;
      btn.textContent = '조회 중…';
      var got = {}, miss = [], srcNotes = {};
      var done = 0;

      function finish() {
        btn.disabled = false;
        btn.textContent = '시세 자동 조회';
        var curRows = mktHoldings(market);
        curRows.forEach(function (r) {
          var key = String(r.id || '');
          if (got[key]) {
            r.price = got[key].price;
            r.priceSrc = 'auto';
            if (got[key].name) r.name = got[key].name;
            if (got[key].sym) r.sym = got[key].sym;
          }
        });
        if (location.hash.indexOf('#/rebalance') === 0) {
          saveMktHoldings(market, curRows);
          V.rebalance(liveView());
        }
        var okN = Object.keys(got).length;
        if (miss.length) {
          var box0 = el('#pxNotice', view) || document.getElementById('pxNotice');
          if (box0) box0.innerHTML = '<div class="notice"><b>' + esc(miss.join(', ')) + '</b> — 시세를 찾지 못했습니다. ' +
            'data/live.json(5분 갱신)에도 증시 스냅샷에도 없는 종목입니다. 현재가를 직접 넣어 주세요.</div>';
        }
        if (okN > 0) {
          var srcTxt = Object.keys(srcNotes).map(function (k) { return srcNotes[k]; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(' · ');
          toast(okN + '종목 시세를 채웠습니다' + (srcTxt ? ' (' + srcTxt + ')' : '') + '.');
        } else {
          var box = el('#pxNotice', view) || document.getElementById('pxNotice');
          if (box) box.innerHTML = '<div class="notice"><b>자동 시세를 받지 못했습니다.</b> ' +
            'data/live.json(5분 갱신)과 증시 스냅샷에 그 종목이 없으면 현재가를 직접 넣어 주세요.</div>';
        }
      }
      function step() { done++; if (done >= targets.length) finish(); }

      targets.forEach(function (r) {
        var key = String(r.id || '');
        var sym = String(r.sym || '').trim().toUpperCase();
        if (market === 'kr') {
          krQuote(sym).then(function (q) {
            if (q && q.price) {
              got[key] = { price: Math.round(q.price), name: q.name || '', sym: q.code || sym.replace(/\.(KS|KQ)$/, '') };
              srcNotes[q.src] = q.src + (q.at ? ' ' + q.at : '');
            } else miss.push(sym);
          }).catch(function () { miss.push(sym); }).then(step);
          return;
        }
        var q2 = w.Basis ? Basis.quote(sym) : null;
        if (q2 && q2.price > 0 && (Basis.get() === 'live' || q2.close)) {
          var p = (Basis.get() === 'live' ? q2.price : (q2.close || q2.price));
          got[key] = { price: Math.round(p * 100) / 100, name: (liveSymEntry(sym) || {}).name || '' };
          srcNotes['5분 갱신'] = '5분 갱신';
          step();
          return;
        }
        fetch('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(sym) + '?range=1d&interval=1d')
          .then(function (res) { if (!res.ok) throw new Error(res.status); return res.json(); })
          .then(function (j) {
            var meta = j.chart && j.chart.result && j.chart.result[0] && j.chart.result[0].meta;
            var price = meta && (meta.regularMarketPrice || meta.previousClose);
            if (!price) throw new Error('no price');
            got[key] = { price: Math.round(price * 100) / 100, name: meta.shortName || '' };
            srcNotes['직접 조회'] = '직접 조회';
          })
          .catch(function () { miss.push(sym); })
          .then(step);
      });
    });

    /* ------------------------------------------------ 체결 붙여넣기 */
    function parseLines(text) {
      var out = [];
      String(text || '').split(/\r?\n/).forEach(function (line) {
        var t = line.trim();
        if (!t) return;
        var cells = t.split(/[\t,;|]+|\s{2,}/).map(function (x) { return x.trim(); }).filter(function (x) { return x !== ''; });
        if (cells.length < 3) cells = t.split(/\s+/);
        var sym = '';
        var nums = [];
        cells.forEach(function (c) {
          var clean = c.replace(/[,$₩원]/g, '');
          if (!sym && /^(A?\d{6})(\.(KS|KQ))?$/i.test(c.trim())) { sym = c.trim().toUpperCase().replace(/^A/, ''); return; }
          if (!sym && /^[A-Za-z][A-Za-z.\-]{0,7}$/.test(c.trim())) { sym = c.trim().toUpperCase(); return; }
          if (/^-?\d+(\.\d+)?$/.test(clean)) nums.push(Number(clean));
        });
        if (!sym || nums.length < 2) return;
        var qty = Math.abs(nums[0]);
        var price = Math.abs(nums[1]);
        var avg = nums.length > 2 ? Math.abs(nums[2]) : null;
        if (!qty || !price) return;
        out.push({ sym: sym, qty: qty, price: price, avg: avg });
      });
      return out;
    }

    function applyImported(list) {
      var touched = 0, added = 0;
      list.forEach(function (x) {
        var sym = String(x.sym || '').toUpperCase();
        if (!sym) return;
        var i = -1;
        for (var k = 0; k < rows.length; k++) if (String(rows[k].sym || '').toUpperCase() === sym) i = k;
        if (i < 0) {
          rows.push({ id: uid(), sym: sym, name: x.name || '', qty: x.qty, avg: x.avg || 0, price: x.price || null, target: 0, priceSrc: 'auto' });
          added++;
        } else {
          rows[i].qty = x.qty;
          if (x.avg) rows[i].avg = x.avg;
          if (x.price) { rows[i].price = x.price; rows[i].priceSrc = 'manual'; }
          if (x.name && !rows[i].name) rows[i].name = x.name;
          touched++;
        }
      });
      if (touched || added) { autoFill(); save(); }
      return { touched: touched, added: added };
    }

    el('#pasteBtn', view).addEventListener('click', function () {
      var body = '<div class="reb-paste">' +
        '<p class="note">증권사 체결 화면을 그대로 복사해 붙여넣으세요. 한 줄에 <b>티커(또는 6자리 코드) · 수량 · 단가 [평단]</b> 순서면 읽습니다.</p>' +
        '<textarea id="pasteTxt" rows="6" placeholder="TQQQ 10 48.85 60&#10;005930 5 179500 160000"></textarea>' +
        '<div class="row" style="margin-top:8px"><button class="btn primary" type="button" id="pasteApply">표에 넣기</button>' +
        '<span class="note">이미 있는 종목은 수량·평단을 바꿉니다.</span></div></div>';
      var wrap = openSheet('체결 붙여넣기', body);
      el('#pasteApply', wrap).addEventListener('click', function () {
        var list = parseLines(el('#pasteTxt', wrap).value);
        if (!list.length) { toast('읽을 줄이 없습니다 — 티커 수량 단가 순서로 적어 주세요.'); return; }
        var res = applyImported(list);
        closeSheet();
        V.rebalance(liveView());
        toast(list.length + '줄을 읽었습니다 — 새 줄 ' + res.added + ' · 바꾼 줄 ' + res.touched + '.');
      });
    });

    /* ------------------------------------------------ 잔고 파일 가져오기 (CSV·TXT·XLSX)
       원본 core/BrokerFile.kt 규칙을 브라우저에서 옮겼다: 머리글 줄을 찾아 종목명·코드·수량·평단 칸을 고른다. */
    var REB_HEAD = {
      name: ['종목명', '종목이름', '상품명', '종목'],
      ticker: ['종목코드', '종목번호', '단축코드', '티커', '심볼', '코드'],
      qty: ['보유수량', '잔고수량', '평가수량', '보유량', '수량'],
      avg: ['매수평균가', '매입평균가', '평균단가', '매입단가', '매수가', '평단가', '매입가', '단가']
    };
    function headRole(cell) {
      var c = String(cell || '').replace(/\s/g, '');
      if (!c) return '';
      var keys = ['ticker', 'qty', 'avg', 'name'];
      for (var i = 0; i < keys.length; i++) {
        var list = REB_HEAD[keys[i]];
        for (var k = 0; k < list.length; k++) if (c.indexOf(list[k]) >= 0) return keys[i];
      }
      return '';
    }
    function rowsFromMatrix(matrix) {
      var map = null, headerAt = -1;
      for (var i = 0; i < Math.min(20, matrix.length); i++) {
        var m = {};
        matrix[i].forEach(function (cell, j) {
          var role = headRole(cell);
          if (role && m[role] === undefined) m[role] = j;
        });
        if (m.qty !== undefined && (m.ticker !== undefined || m.name !== undefined)) { map = m; headerAt = i; break; }
      }
      if (!map) return { ok: false, reason: '머리글(종목명·수량·평단)을 찾지 못했습니다', rows: [], skipped: 0 };
      var out = [], skipped = 0;
      for (var r = headerAt + 1; r < matrix.length; r++) {
        var row = matrix[r];
        var ticker = map.ticker !== undefined ? String(row[map.ticker] || '').trim() : '';
        var name = map.name !== undefined ? String(row[map.name] || '').trim() : '';
        var qty = Number(String(row[map.qty] === undefined ? '' : row[map.qty]).replace(/[^0-9.\-]/g, ''));
        var avg = map.avg !== undefined ? Number(String(row[map.avg] === undefined ? '' : row[map.avg]).replace(/[^0-9.\-]/g, '')) : 0;
        if (!qty) { skipped++; continue; }
        if (/합계|총액|소계/.test(name) || /합계|총액|소계/.test(ticker)) { skipped++; continue; }
        var sym = ticker.toUpperCase().replace(/^A/, '');
        if (!/^\d{6}$/.test(sym) && !/^[A-Z][A-Z0-9.\-]{0,7}$/.test(sym)) {
          if (!name) { skipped++; continue; }
          sym = '';
        }
        out.push({ sym: sym, name: name, qty: qty, avg: isFinite(avg) ? Math.abs(avg) : 0 });
      }
      return { ok: true, rows: out, skipped: skipped };
    }
    /* 브라우저에 내장된 압축 해제로 xlsx(압축 파일)를 읽는다 — 외부 라이브러리 없이. */
    function zipEntries(buf) {
      var dv = new DataView(buf);
      var eocd = -1;
      for (var i = buf.byteLength - 22; i >= 0 && i > buf.byteLength - 66036; i--) {
        if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
      }
      if (eocd < 0) throw new Error('압축 파일 끝을 찾지 못했습니다');
      var count = dv.getUint16(eocd + 10, true);
      var off = dv.getUint32(eocd + 16, true);
      var map = {};
      var dec = new TextDecoder('utf-8');
      for (var n = 0; n < count; n++) {
        if (dv.getUint32(off, true) !== 0x02014b50) break;
        var nameLen = dv.getUint16(off + 28, true);
        var extraLen = dv.getUint16(off + 30, true);
        var cmtLen = dv.getUint16(off + 32, true);
        var method = dv.getUint16(off + 10, true);
        var compSize = dv.getUint32(off + 20, true);
        var localOff = dv.getUint32(off + 42, true);
        var name = dec.decode(new Uint8Array(buf, off + 46, nameLen));
        var lNameLen = dv.getUint16(localOff + 26, true);
        var lExtraLen = dv.getUint16(localOff + 28, true);
        map[name] = { method: method, compSize: compSize, dataOff: localOff + 30 + lNameLen + lExtraLen };
        off += 46 + nameLen + extraLen + cmtLen;
      }
      return map;
    }
    function zipText(buf, entry) {
      var bytes = new Uint8Array(buf, entry.dataOff, entry.compSize);
      if (entry.method === 0) return Promise.resolve(new TextDecoder('utf-8').decode(bytes));
      if (typeof DecompressionStream !== 'function') return Promise.reject(new Error('이 브라우저는 압축 해제를 지원하지 않습니다'));
      var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(stream).text();
    }
    function xlsxMatrix(buf) {
      var entries = zipEntries(buf);
      var sharedName = Object.keys(entries).filter(function (k) { return /sharedStrings\.xml$/i.test(k); })[0];
      var sheetName = Object.keys(entries).filter(function (k) { return /xl\/worksheets\/sheet1\.xml$/i.test(k); })[0] ||
        Object.keys(entries).filter(function (k) { return /xl\/worksheets\/.*\.xml$/i.test(k); })[0];
      if (!sheetName) return Promise.reject(new Error('시트를 찾지 못했습니다'));
      var sharedP = sharedName ? zipText(buf, entries[sharedName]) : Promise.resolve('');
      return Promise.all([sharedP, zipText(buf, entries[sheetName])]).then(function (a) {
        var shared = [];
        if (a[0]) {
          var sdoc = new DOMParser().parseFromString(a[0], 'application/xml');
          Array.prototype.forEach.call(sdoc.getElementsByTagName('si'), function (si) {
            var ts = si.getElementsByTagName('t'), s = '';
            for (var i = 0; i < ts.length; i++) s += ts[i].textContent;
            shared.push(s);
          });
        }
        var doc = new DOMParser().parseFromString(a[1], 'application/xml');
        var out = [];
        var rowEls = doc.getElementsByTagName('row');
        for (var r = 0; r < rowEls.length; r++) {
          var cells = [];
          var cEls = rowEls[r].getElementsByTagName('c');
          for (var c = 0; c < cEls.length; c++) {
            var ref = cEls[c].getAttribute('r') || '';
            var letters = (ref.match(/^[A-Z]+/) || [''])[0];
            var col = 0;
            for (var L = 0; L < letters.length; L++) col = col * 26 + (letters.charCodeAt(L) - 64);
            col = col > 0 ? col - 1 : cells.length;
            var t = cEls[c].getAttribute('t');
            var v = cEls[c].getElementsByTagName('v')[0];
            var val = '';
            if (t === 's' && v) val = shared[Number(v.textContent)] || '';
            else if (t === 'inlineStr') { var is = cEls[c].getElementsByTagName('t')[0]; val = is ? is.textContent : ''; }
            else if (v) val = v.textContent;
            cells[col] = val;
          }
          for (var k2 = 0; k2 < cells.length; k2++) if (cells[k2] === undefined) cells[k2] = '';
          out.push(cells);
        }
        return out;
      });
    }
    function decodeText(buf) {
      try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
      catch (e) {
        try { return new TextDecoder('euc-kr').decode(buf); } catch (e2) { return new TextDecoder('utf-8').decode(buf); }
      }
    }
    function textMatrix(text) {
      return String(text).replace(/^\uFEFF/, '').split(/\r?\n/).map(function (line) {
        if (line.indexOf('\t') >= 0) return line.split('\t');
        if (line.indexOf(',') >= 0) return line.split(',');
        if (line.indexOf(';') >= 0) return line.split(';');
        return line.split(/\s{2,}/);
      });
    }

    el('#fileBtn', view).addEventListener('click', function () { el('#fileImp', view).click(); });
    el('#fileImp', view).addEventListener('change', function () {
      var f = this.files && this.files[0];
      if (!f) return;
      var notice = el('#pxNotice', view);
      var isXlsx = /\.xlsx$/i.test(f.name);
      var reader = new FileReader();
      reader.onload = function () {
        var buf = reader.result;
        var p;
        if (isXlsx) {
          p = xlsxMatrix(buf).then(function (m) { return { matrix: m, fmt: '엑셀(.xlsx)' }; });
        } else if (/\.xls$/i.test(f.name)) {
          p = Promise.reject(new Error('예전 엑셀(.xls)은 읽지 못합니다 — .xlsx나 CSV로 저장해 주세요'));
        } else {
          p = Promise.resolve({ matrix: textMatrix(decodeText(buf)), fmt: 'CSV/텍스트' });
        }
        p.then(function (res) {
          var parsed = rowsFromMatrix(res.matrix);
          if (!parsed.ok) {
            if (notice) notice.innerHTML = '<div class="notice"><b>' + esc(parsed.reason) + '</b> 머리글에 종목명·종목코드·보유수량·평단가 칸이 있는 파일인지 확인해 주세요.</div>';
            return;
          }
          var mine = [], other = 0;
          parsed.rows.forEach(function (x) {
            var isKr = /^\d{6}$/.test(x.sym);
            if (x.sym && ((market === 'kr') !== isKr)) { other++; return; }
            if (!x.sym) {
              var hit = rebSearch(x.name, market)[0];
              if (hit && hit.sym !== 'CASH') x.sym = String(hit.sym).toUpperCase();
            }
            if (!x.sym) { other++; return; }
            mine.push(x);
          });
          if (!mine.length) {
            if (notice) notice.innerHTML = '<div class="notice"><b>' + esc(f.name) + '</b> — 이 탭(' + MKT_LABEL[market] + ')에 넣을 줄을 찾지 못했습니다. ' + (other ? '다른 시장 ' + other + '줄은 이 탭에 넣지 않습니다.' : '') + '</div>';
            return;
          }
          var res2 = applyImported(mine);
          V.rebalance(liveView());
          var box = el('#pxNotice', liveView());
          if (box) box.innerHTML = '<div class="notice"><b>' + esc(f.name) + '</b> (' + esc(res.fmt) + ') — ' + mine.length + '줄을 읽었습니다. 새 줄 ' + res2.added + ' · 바꾼 줄 ' + res2.touched +
            (parsed.skipped ? ' · 건너뛴 줄 ' + parsed.skipped : '') + (other ? ' · 다른 시장 ' + other + '줄' : '') + '.</div>';
          toast('잔고 파일에서 ' + mine.length + '줄을 넣었습니다.');
        }).catch(function (err) {
          if (notice) notice.innerHTML = '<div class="notice"><b>파일을 읽지 못했습니다</b> — ' + esc(String(err && err.message || err)) + '</div>';
        });
      };
      reader.onerror = function () {
        if (notice) notice.innerHTML = '<div class="notice"><b>파일을 읽지 못했습니다</b> — 다시 시도해 주세요.</div>';
      };
      reader.readAsArrayBuffer(f);
    });

    el('#rebSaveTargets', view).addEventListener('click', function () {
      save();
      rebDirtyNow = false;
      paint();
      toast('목표 비중을 저장했습니다.');
    });
    el('#rebRevert', view).addEventListener('click', function () {
      rows = mktHoldings(market).slice();
      rebDirtyNow = false;
      V.rebalance(liveView());
      toast('저장된 목표 비중으로 되돌렸습니다.');
    });
    el('#rebSaveSet', view).addEventListener('click', function () {
      el('#presetSave', view).click();
    });

    /* ------------------------------------------------ 나만의 맵 — 탭·기준·보기 전환, 종목 편집, PNG */
    els('[data-cmtab]', view).forEach(function (b) {
      b.addEventListener('click', function () {
        var t = b.getAttribute('data-cmtab') === 'custom' ? 'custom' : 'own';
        if (t === cmSt.tab) return;
        cmSt = { tab: t, w: cmSt.w, c: cmSt.c, v: cmSt.v };
        cmSaveState(cmSt);
        V.rebalance(liveView());
      });
    });
    els('[data-cm-w]', view).forEach(function (b) {
      b.addEventListener('click', function () {
        cmSt.w = b.getAttribute('data-cm-w') === 'equal' ? 'equal' : 'weight';
        cmSaveState(cmSt);
        V.rebalance(liveView());
      });
    });
    els('[data-cm-c]', view).forEach(function (b) {
      b.addEventListener('click', function () {
        cmSt.c = b.getAttribute('data-cm-c') === 'drift' ? 'drift' : 'chg';
        cmSaveState(cmSt);
        V.rebalance(liveView());
      });
    });
    els('[data-cm-v]', view).forEach(function (b) {
      b.addEventListener('click', function () {
        cmSt.v = b.getAttribute('data-cm-v') === 'table' ? 'table' : 'map';
        cmSaveState(cmSt);
        V.rebalance(liveView());
      });
    });
    var cmEditBtn = el('[data-cm="edit"]', view);
    if (cmEditBtn) cmEditBtn.addEventListener('click', openCmEdit);
    var cmPngBtn = el('[data-cm="png"]', view);
    if (cmPngBtn) cmPngBtn.addEventListener('click', function () { cmSavePng(); });

    /* 종목 편집 모달 — 업사이클식 검색 + 보유/관심 담기 + 선택 해제 + N종목 저장 */
    function openCmEdit() {
      var snap = cmSnapshot();
      var cur = cmSelected();
      var chosen = {}, lastRows = {};
      function addIt(sym, mkt, name) { chosen[mkt + ':' + sym] = { sym: sym, mkt: mkt, name: name || '' }; }
      if (cur === null) {
        snap.held.forEach(function (it) { addIt(it.sym, it.mkt, it.name); });
      } else {
        cur.forEach(function (it) {
          var h = snap.map[it.mkt + ':' + it.sym];
          addIt(it.sym, it.mkt, it.name || (h && h.name) || '');
        });
      }
      var svg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle cx="10.8" cy="10.8" r="6"/><path d="M15.4 15.4 20 20"/></svg>';
      var body = '<div class="cm-edit">' +
        '<div class="cm-search">' + svg + '<input type="search" id="cmSearch" placeholder="종목명 또는 티커 검색" aria-label="종목명 또는 티커 검색" autocomplete="off"></div>' +
        '<div class="cm-acts"><span class="badge blue" id="cmCount">선택 0개</span>' +
          '<button class="btn sm" type="button" data-cm-act="held">보유 종목 담기</button>' +
          '<button class="btn sm" type="button" data-cm-act="watch">관심 종목 담기</button>' +
          '<button class="btn sm ghost cm-clr" type="button" data-cm-act="clear">선택 해제</button></div>' +
        '<ul class="cm-list" id="cmList"></ul>' +
        '<div class="cm-savebar"><span class="note">로그인 시 Supabase에 동기화됩니다.</span>' +
          '<button class="btn primary" type="button" id="cmSave">0종목 저장</button></div>' +
        '</div>';
      var wrap = openSheet('나만의 맵 편집', body);
      var listEl = el('#cmList', wrap), inp = el('#cmSearch', wrap);

      function buildRows(q) {
        var query = String(q || '').trim();
        var rows = [], seen = {};
        function push(it) {
          if (!it || !it.sym || it.sym === 'CASH') return;
          var k = it.mkt + ':' + it.sym;
          if (seen[k]) return;
          seen[k] = 1;
          rows.push({ sym: it.sym, mkt: it.mkt, name: it.name || it.sym, held: !!it.held });
        }
        var base = [];
        snap.held.forEach(function (it) { base.push({ sym: it.sym, mkt: it.mkt, name: it.name, held: true }); });
        snap.watch.forEach(function (it) { base.push({ sym: it.sym, mkt: it.mkt, name: it.name, held: false }); });
        Object.keys(chosen).forEach(function (k) {
          var c0 = chosen[k], h = snap.map[k];
          var held0 = !!(h && h.held);
          base.push({ sym: c0.sym, mkt: c0.mkt, name: (h && h.name) || c0.name || c0.sym, held: held0 });
        });
        var up = query.toUpperCase();
        base.forEach(function (it) {
          if (!query) { push(it); return; }
          var hay = (it.sym + ' ' + it.name).toUpperCase();
          if (hay.indexOf(up) >= 0 || rebChosung(it.name).indexOf(query) >= 0) push(it);
        });
        if (query) {
          rebSearch(query, 'us').concat(rebSearch(query, 'kr')).forEach(function (h) {
            var sym = cmNormSym(h.sym, '');
            if (!sym || sym === 'CASH') return;
            var mkt = /^\d{6}$/.test(sym) ? 'kr' : 'us';
            var hh = snap.map[mkt + ':' + sym];
            push({ sym: sym, mkt: mkt, name: (hh && hh.name) || h.name || h.desc || sym, held: !!(hh && hh.held) });
          });
        }
        return rows;
      }
      function paintCount() {
        var n = Object.keys(chosen).length;
        var cEl = el('#cmCount', wrap), sEl = el('#cmSave', wrap);
        if (cEl) cEl.textContent = '선택 ' + n + '개';
        if (sEl) sEl.textContent = n + '종목 저장';
      }
      function paintList() {
        var rows = buildRows(inp.value);
        lastRows = {};
        rows.forEach(function (it) { lastRows[it.mkt + ':' + it.sym] = it; });
        if (!rows.length) {
          listEl.innerHTML = '<li class="cm-empty">검색 결과가 없습니다 — 종목명이나 티커를 그대로 넣어 보세요.</li>';
        } else {
          listEl.innerHTML = rows.map(function (it) {
            var k = it.mkt + ':' + it.sym, on = !!chosen[k];
            return '<li class="cm-row ' + (on ? 'on' : 'off') + '" data-cm-row="' + esc(k) + '" role="checkbox" aria-checked="' + on + '" tabindex="0">' +
              '<span class="cm-ck" aria-hidden="true">✓</span>' +
              '<span class="cm-mk ' + it.mkt + '">' + it.mkt.toUpperCase() + '</span>' +
              '<span class="cm-nm">' + esc(it.name) + '</span>' +
              '<span class="cm-code">' + esc(it.sym) + '</span>' +
              '<span class="cm-own' + (it.held ? ' held' : '') + '">' + (it.held ? '보유' : '관심') + '</span></li>';
          }).join('');
        }
        paintCount();
      }
      function toggle(k) {
        if (chosen[k]) delete chosen[k];
        else if (lastRows[k]) chosen[k] = { sym: lastRows[k].sym, mkt: lastRows[k].mkt, name: lastRows[k].name || '' };
        paintList();
      }
      listEl.addEventListener('click', function (e) {
        var li = e.target && e.target.closest ? e.target.closest('[data-cm-row]') : null;
        if (li && listEl.contains(li)) toggle(li.getAttribute('data-cm-row'));
      });
      listEl.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        var li = e.target && e.target.closest ? e.target.closest('[data-cm-row]') : null;
        if (!li || !listEl.contains(li)) return;
        e.preventDefault();
        toggle(li.getAttribute('data-cm-row'));
      });
      els('[data-cm-act]', wrap).forEach(function (b) {
        b.addEventListener('click', function () {
          var act = b.getAttribute('data-cm-act');
          if (act === 'held') snap.held.forEach(function (it) { chosen[it.mkt + ':' + it.sym] = { sym: it.sym, mkt: it.mkt, name: it.name || '' }; });
          else if (act === 'watch') snap.watch.forEach(function (it) { chosen[it.mkt + ':' + it.sym] = { sym: it.sym, mkt: it.mkt, name: it.name || '' }; });
          else if (act === 'clear') chosen = {};
          paintList();
        });
      });
      inp.addEventListener('input', paintList);
      el('#cmSave', wrap).addEventListener('click', function () {
        var order = [], seen = {};
        function put(k) {
          if (!chosen[k] || seen[k]) return;
          seen[k] = 1;
          order.push({ sym: chosen[k].sym, mkt: chosen[k].mkt, name: chosen[k].name || '' });
        }
        snap.held.forEach(function (it) { put(it.mkt + ':' + it.sym); });
        snap.watch.forEach(function (it) { put(it.mkt + ':' + it.sym); });
        Object.keys(chosen).forEach(put);
        S.set(CM_KEY, order);
        closeSheet();
        V.rebalance(liveView());
        toast(order.length + '종목을 나만의 맵에 저장했습니다.');
      });
      paintList();
    }

    bindRebLive();
    paint();
  };


  /* ------------------------------------------------------------ 기록(매매일지) + 원칙 */

  /* ------------------------------------------------------------ 기록(매매일지) + 원칙 */
  /* ------------------------------------------------------------ 종목 상세 팝업 (r2 구성 · 차트 없음)
     보유수량·평단가·평가금액·손익, 최근 거래 3건, [종목 거래 추가], 맨 아래 판단 요약.
     리밸런싱 표와 증시 보유·관심종목 표가 같은 팝업을 쓴다. */
  V.symbolSheet = function (market, sym, opts) {
    opts = opts || {};
    var m = market === 'kr' ? 'kr' : 'us';
    var cur = MKT_CUR[m];
    var unit = MKT_UNIT[m];
    var code = String(sym || '').toUpperCase();
    var list = mktHoldings(m);
    var holding = null;
    for (var i = 0; i < list.length; i++) if (String(list[i].sym || '').toUpperCase() === code) holding = list[i];
    var st = mktSettings(m);
    var plan = rebPlan(list, { total: st.total, band: st.band });
    var p = null;
    for (var k = 0; k < plan.rows.length; k++) if (String(plan.rows[k].sym) === code) p = plan.rows[k];
    var q = (w.Mkt && Mkt.quote) ? Mkt.quote(code) : null;
    var nm = (q && q.name && q.name !== q.sym ? q.name : (q && q.desc) || '') || (holding && holding.name) || code;
    var price = p && p.price > 0 ? p.price : (q && q.regPrice !== null && q.regPrice !== undefined ? Number(q.regPrice) : null);
    var qty = holding ? Number(holding.qty) || 0 : 0;
    var avg = holding ? Number(holding.avg) || 0 : 0;
    var value = price && qty ? price * qty : 0;
    var pl = value - avg * qty;
    var plPct = avg > 0 && qty > 0 && price ? (price / avg - 1) * 100 : null;
    var trades = journal().filter(function (t) { return String(t.sym).toUpperCase() === code; })
      .sort(function (a, b) {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1;
        return 0;
      }).slice(0, 5);
    function money(v) { return rebMoney(v, cur); }
    function pxText(v) { return rebPriceText(v, cur); }

    var lq = null;
    if (m === 'kr') {
      var li = krLiveInfo(code.replace(/\.(KS|KQ)$/, ''));
      if (li) lq = { price: li.price, chg: li.chg, at: li.at, src: li.src };
    } else {
      var e = liveSymEntry(code);
      if (e) lq = {
        price: (e.sessionPrice !== null && e.sessionPrice !== undefined) ? e.sessionPrice : e.last,
        chg: (e.session === 'regular' && e.sessionChangePct !== null && e.sessionChangePct !== undefined) ? e.sessionChangePct : e.changePct,
        at: e.sessionTimeEt || e.lastTimeEt || '', src: e.sessionLabel || ''
      };
    }
    var showPx = price !== null ? price : (lq ? lq.price : null);
    var chgV = lq && lq.chg !== null && lq.chg !== undefined ? lq.chg : (q && q.regChg);
    var isWatch = !!(w.Mkt && Mkt.inWatch && Mkt.inWatch(m, code));
    var sector = (q && (q.sector || q.industry)) || '';

    function closeIt() {
      var n = document.getElementById('rebModal');
      if (n) n.remove();
      document.removeEventListener('keydown', onEsc);
    }
    function onEsc(e) { if (e.key === 'Escape') closeIt(); }

    var html = '<div class="symdet">' +
      '<div class="symdet-head">' +
        '<div><div class="symdet-name">' + esc(nm) + '</div>' +
          '<div class="symdet-sub"><span class="symdet-code">' + esc(code) + '</span>' +
            ' <span class="ac-badge ' + (m === 'kr' ? 'kr' : 'us') + '">' + (m === 'kr' ? '국내' : '미국') + ' · ' + (cur === 'KRW' ? '원' : '달러') + '</span>' +
            (sector ? ' <span class="note">· ' + esc(NameKo.ind ? NameKo.ind(sector) : sector) + '</span>' : '') +
          '</div></div>' +
        '<div class="symdet-price">' +
          (showPx === null ? '<span class="note">시세 없음</span>'
            : '<b>' + pxText(showPx) + '</b> <span class="' + ((chgV || 0) >= 0 ? 'pos' : 'neg') + '">' +
              (chgV === null || chgV === undefined ? '' : F.pct(chgV, 2)) + '</span>') +
          '<div class="note">' + (liveDocNow() && liveDocNow().updatedAtKst ? '5분 갱신 · ' + liveDocNow().updatedAtKst + ' KST' : '시세 기준 없음') + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="symdet-chart" id="symChart"><div class="loading small">차트를 그리는 중…</div></div>' +
      (holding
        ? '<div class="kpi-list symdet-hold">' +
            '<div class="item"><span class="who">보유 수량</span><span><b>' + F.int(qty) + '주</b></span></div>' +
            '<div class="item"><span class="who">평균단가</span><span>' + (avg > 0 ? pxText(avg) : '—') + '</span></div>' +
            '<div class="item"><span class="who">평가금액</span><span>' + money(value) + '</span></div>' +
            '<div class="item"><span class="who">손익</span><span class="' + (pl >= 0 ? 'pos' : 'neg') + '"><b>' + rebMoneySigned(pl, cur) + '</b>' +
              (plPct === null ? '' : ' ' + F.pct(plPct, 1)) + '</span></div>' +
          '</div>'
        : '<div class="symdet-none">지금 장부에 <b>미보유</b> 종목입니다. 거래를 추가하면 보유·수익률이 자동으로 계산됩니다.</div>') +
      (trades.length
        ? '<div class="symdet-trades"><h4>최근 거래</h4><table class="tbl reb-tbl-sm"><thead><tr>' +
            '<th>날짜</th><th>증권사 · 계좌</th><th>구분</th><th>수량</th><th>단가</th></tr></thead><tbody>' +
            trades.map(function (t) {
              return '<tr><td class="mono">' + F.day(t.date) + '</td>' +
                '<td class="reb-sub-cell">' + esc([t.broker, t.account].filter(Boolean).join(' · ') || '—') + '</td>' +
                '<td>' + esc(t.side) + '</td><td class="mono">' + F.int(t.qty) + '</td><td class="mono">' + pxText(t.price) + '</td></tr>';
            }).join('') + '</tbody></table><div class="note">최근 5건 · 전체는 <a href="#/journal">기록</a> 탭에서</div></div>'
        : '<div class="symdet-none">이 종목의 거래 기록이 아직 없습니다.</div>') +
      '<div class="symdet-actions">' +
        '<button class="btn primary" type="button" data-sym-trade="' + esc(code) + '">이 종목 거래 추가</button>' +
        '<button class="btn" type="button" data-sym-fin="1">재무제표에서 보기</button>' +
        '<button class="btn" type="button" data-sym-compare="1">종목 비교에 넣기</button>' +
        (isWatch ? '<button class="btn ghost" type="button" data-sym-unwatch="' + esc(code) + '">관심종목에서 빼기</button>' : '') +
      '</div>' +
      '<div id="rebFinBox" hidden></div>' +
      '<div id="rebCompareBox" hidden></div>' +
      '</div>';

    var host = document.getElementById('view');
    closeIt();
    var wrap = document.createElement('div');
    wrap.className = 'reb-ov';
    wrap.id = 'rebModal';
    wrap.innerHTML = '<div class="reb-sheet" role="dialog" aria-modal="true" aria-labelledby="rebModalTitle">' +
      '<div class="reb-sheet-h"><h3 id="rebModalTitle">' + esc(nm) + '</h3>' +
      '<button type="button" class="reb-x" data-sheet-close="1" aria-label="닫기">✕</button></div>' +
      '<div class="reb-sheet-b">' + html + '</div></div>';
    host.appendChild(wrap);
    document.addEventListener('keydown', onEsc);
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap || (e.target.closest && e.target.closest('[data-sheet-close]'))) closeIt();
    });

    /* 1년 종가 차트 하나(거래량 없음) */
    (function drawSymChart() {
      var box = wrap.querySelector('#symChart');
      var load = (w.Mkt && Mkt.loadCandles) ? Mkt.loadCandles() : Promise.resolve(null);
      load.then(function (c) {
        var bars = c && c.symbols && (c.symbols[code] || c.symbols[code.replace(/\.(KS|KQ)$/, '')]);
        if (!bars || bars.length < 2) { box.innerHTML = '<div class="chart-empty">이 종목의 시세 흐름이 없습니다</div>'; return; }
        var cut = bars.slice(-252);
        var pts = cut.map(function (b, i2) { return [i2, Number(b[4])]; });
        var step = Math.max(1, Math.floor(pts.length / 5));
        var ticks = [];
        for (var i2 = 0; i2 < pts.length; i2 += step) ticks.push({ x: i2, label: String(cut[i2][0]).slice(2, 7).replace('-', '.') });
        box.innerHTML = '';
        if (w.Charts && Charts.line) {
          Charts.line(box, { series: [{ name: code, color: '#6a9ae0', width: 1.6, points: pts }], height: 170, xTicks: ticks, yDigits: 0, pad: { l: 54, r: 12, t: 10, b: 22 } });
          box.insertAdjacentHTML('beforeend', '<div class="note">최근 1년 종가 흐름 · ' + F.day((c.asOf || '')) + ' (data/candles.json)</div>');
        }
      }).catch(function () { box.innerHTML = '<div class="chart-empty">이 종목의 시세 흐름이 없습니다</div>'; });
    })();

    /* 이 종목 거래 추가 → 기록 화면(값이 채워진 채로) */
    wrap.querySelector('[data-sym-trade]').addEventListener('click', function () {
      closeIt();
      if (V.prefillJournal) V.prefillJournal({ sym: code, name: nm, market: m });
      location.hash = '#/journal';
    });
    wrap.querySelector('[data-sym-fin]').addEventListener('click', function () {
      var box = wrap.querySelector('#rebFinBox');
      box.innerHTML = '<div class="reb-note-box"><b>재무제표 화면은 아직 없습니다.</b><br>시가총액·PER·PBR·ROE 같은 값은 <a href="#/market/stock/' +
        encodeURIComponent(code) + '">증시 종목 상세</a>에서 볼 수 있습니다.</div>';
      box.hidden = false;
    });
    wrap.querySelector('[data-sym-compare]').addEventListener('click', function () {
      var box = wrap.querySelector('#rebCompareBox');
      if (w.Mkt && Mkt.addWatch) Mkt.addWatch(m, code, nm);
      box.innerHTML = '<div class="reb-note-box"><b>종목 비교 화면은 아직 없습니다.</b><br>대신 <a href="#/market">증시</a> 탭의 보유·관심종목에 담아 두었습니다.</div>';
      box.hidden = false;
      toast('관심 목록에 담았습니다 — 증시 탭에서 봅니다.');
    });
    var uw = wrap.querySelector('[data-sym-unwatch]');
    if (uw) uw.addEventListener('click', function () {
      if (w.Mkt && Mkt.removeWatch) Mkt.removeWatch(m, code);
      toast('관심 목록에서 뺐습니다.');
      closeIt();
      window.dispatchEvent(new Event('hashchange'));
    });
    return wrap;
  };

  /* 다른 화면(증시 보유·관심종목)에서 기록 화면으로 넘길 때 값을 채워 두는 입구. */
  V.prefillJournal = function (p) { journalPrefill = p || null; };
  /* ------------------------------------------------ 개인 화면 잠금(로그아웃)
   * 기록·리밸런싱은 로그인한 본인에게만 그린다(2026-12-06 무아 님).
   * 데이터 대신 한 줄 안내와 구글·카카오·네이버 버튼만 두고, 저장값은 지우지 않는다. */
  V.loginGate = function (view, kind) {
    var isReb = kind === 'rebalance';
    var title = isReb ? '리밸런싱' : '판단일지';
    var msg = isReb
      ? '로그인하면 내 리밸런싱 계획과 집행 기록이 보입니다.'
      : '로그인하면 내 판단일지와 펀치카드가 보입니다.';
    view.innerHTML =
      '<section class="hero"><div class="crumb"><a href="#/">홈</a> / ' + title + '</div>' +
        '<h1>' + title + '</h1></section>' +
      '<section class="panel">' + loginGateHtml(msg) + '</section>';
  };

  /* 2026-12-07 — 아래 '검증 기록'(닮은 날·채점·산점도) 섹션은 화면에서 뺐다(매수 지표 자료를
     두 번 그리던 중복). #/verify 는 app.js 가 기록으로 보낸다. */
  V.journal = function (view) {
    if (!signedIn()) return V.loginGate(view, 'journal');   /* 로그아웃 — 매매일지·펀치카드를 그리지 않는다 */    var all = journal();
    var list = all.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    /* 원칙 미통과는 '매수' 판단만 센다 — 실전 탭에서 남긴 관망·매도 기록은 원칙을 묻지 않는다(2026-12-08). */
    var isBadBuy = function (r) { return r && r.side === '매수' && r.principles && r.principles.pass === false; };
    var badCount = all.filter(isBadBuy).length;
    var shown = journalOnlyBad ? list.filter(isBadBuy) : list;
    var editRec = journalEditId ? all.filter(function (r) { return r.id === journalEditId; })[0] : null;
    if (editRec) journalMarket = (editRec.market === 'kr' || editRec.market === '국내') ? 'kr' : 'us';
    /* 수정할 때는 그 판단(같은 grp)의 기록을 장바구니(journalCart)에 담아 둔다 — 묶음이 깨지지 않게.
       grp 가 없던 옛 기록은 그 한 건만. 다른 화면에 다녀와도 담아 둔 줄이 남도록 화면 상태로만 들고 있는다. */
    if (editRec) {
      if (journalCartFor !== editRec.id) {
        var seed = all.filter(function (r) { return editRec.grp ? r.grp === editRec.grp : r.id === editRec.id; });
        journalCart = seed.map(function (r) {
          return { sym: r.sym || '', name: r.name || '', market: (r.market === 'kr' || r.market === '국내') ? 'kr' : 'us',
            qty: r.qty, price: r.price };
        });
        journalCartFor = editRec.id;
      }
    } else if (journalCartFor !== null) {
      /* 수정을 끝내고 새 판단으로 돌아오면 장바구니를 비운다(수정 취소 포함) */
      journalCart = [];
      journalCartFor = null;
    }
    /* 예측·이력 (2026-12-07) — 저장한 판단의 예측은 잠기고, 고치거나 지운 흔적은 남긴다. */
    var histRec = journalHistId ? all.filter(function (r) { return r.id === journalHistId; })[0] : null;
    var trash = journalTrash();
    var editFore = editRec ? foreOf(editRec) : null;
    var foreLocked = !!(editFore && editFore.locked && !journalUnlock);    /* 관심 종목에서 '거래 기록 추가'로 넘어온 값 — 한 번 쓰고 지운다. */
    var pf = journalPrefill;
    journalPrefill = null;
    var pr = principles();
    var checkedCount = pr.length;
    /* 수정할 때 감춘 칸(증권사·계좌·종목명·메모·원칙)에 값이 있으면 '자세히'를 펼친 채로 연다. */
    var editOpen = !!(editRec && (editRec.broker || editRec.account || editRec.name || editRec.memo ||
      (editRec.principles && editRec.principles.checkedList && editRec.principles.checkedList.length)));

    /* 관심 종목에서 넘어온 값은 입력칸 후보로만 둔다 — 담기 전에는 저장되지 않는다 */
    var cartSeed = pf ? { sym: pf.sym || '', name: pf.name || '', market: pf.market === 'kr' ? 'kr' : 'us', qty: '', price: '' } : null;

    /* 금액 표기 — 지금 시장 탭의 통화로. 미국은 $소수 둘째 자리, 국내는 원 정수. */
    function jMoney(v) {
      if (v === '' || v === null || v === undefined || isNaN(v)) return '';
      return journalMarket === 'kr' ? F.int(v) + '원' : '$' + F.fixed(v, 2);
    }
    function cartLineHtml(it, idx) {
      var cur = it.market === 'kr' ? 'kr' : 'us';
      var amt = (it.qty && it.price) ? (cur === 'kr' ? F.int(it.qty * it.price) + '원' : '$' + F.fixed(it.qty * it.price, 2)) : '—';
      var pxTxt = (it.price === '' || it.price === null || it.price === undefined) ? '—'
        : (cur === 'kr' ? F.int(it.price) + '원' : '$' + F.fixed(it.price, 2));
      return '<div class="jcart-line" data-jcart="' + idx + '">' +
        '<span class="badge ' + (cur === 'kr' ? 'amber' : 'blue') + '">' + (cur === 'kr' ? '국내' : '미국') + '</span>' +
        '<b class="jc-nm">' + esc(it.name || it.sym) + '</b>' +
        '<span class="jc-sym mono">' + esc(it.sym) + '</span>' +
        '<span class="jc-qty">' + F.int(it.qty) + '주</span>' +
        '<span class="jc-px">' + pxTxt + '</span>' +
        '<span class="jc-amt">' + amt + '</span>' +
        '<button class="linkbtn" type="button" data-jcart-edit="' + idx + '">고치기</button>' +
        '<button class="linkbtn del" type="button" data-jcart-del="' + idx + '">지운다</button>' +
      '</div>';
    }
    function cartHtml() {
      if (!journalCart.length) return '<div class="empty" style="padding:10px 0">아직 담은 종목이 없습니다. 위에 종목·수량·체결가를 넣고 <b>담기</b>를 누르세요.</div>';
      return journalCart.map(cartLineHtml).join('');
    }
    /* 담기 입력 줄 — [＋ 종목 추가]로 줄을 늘려 여러 종목을 미리 적어 두고 줄마다 담는다.
       줄마다 종목·수량·체결가·담기와 자기 자동완성 후보를 갖는다(같은 Mkt.search). 비워 둔 줄은 담지도 저장하지도 않는다. */
    function entryRowHtml(seq) {
      return '<div class="jentry" data-jrow="' + seq + '">' +
        '<input class="jf-sym" data-jf="sym" placeholder="종목코드 · 종목명 (예: TQQQ, 삼성전자)" aria-label="종목코드 또는 종목명" autocomplete="off">' +
        '<input class="jf-qty" data-jf="qty" inputmode="decimal" placeholder="수량" aria-label="수량">' +
        '<input class="jf-price" data-jf="price" inputmode="decimal" placeholder="체결가(' + (journalMarket === 'kr' ? '원' : '$') + ')" aria-label="체결가">' +
        '<button class="btn sm" type="button" data-jadd="' + seq + '">담기</button>' +
        '<button class="linkbtn del j-del-row" type="button" data-jdelrow="' + seq + '" aria-label="이 줄 지우기" title="이 줄 지우기">×</button>' +
        '<div class="ac jentry-ac" hidden></div>' +
      '</div>';
    }
    var jRowSeq = 1;   /* 줄마다 붙는 번호 — 지웠다 늘려도 겹치지 않게 */
    var stats = { n: list.length, buy: 0, sell: 0, wait: 0, buyAmt: 0, sellAmt: 0, syms: {} };
    list.forEach(function (r) {
      var amt = (r.qty || 0) * (r.price || 0);
      if (r.side === '매수') { stats.buy++; stats.buyAmt += amt; }
      else if (r.side === '매도') { stats.sell++; stats.sellAmt += amt; }
      else { stats.wait++; }   /* 관망 — 실전 탭에서 남긴 판단. 매도로 세지 않는다(2026-12-08) */
      stats.syms[r.sym] = (stats.syms[r.sym] || 0) + 1;
    });
    /* 수정할 때는 접어 둔 칸(메모·예측·근거·원칙)에 값이 있으면 '자세히'를 펼친 채로 연다. */
    var editOpen = !!(editRec && (editRec.memo || editRec.evidence || foreOf(editRec) ||
      (editRec.principles && editRec.principles.checkedList && editRec.principles.checkedList.length)));
    var evCount = { '미지정': 0 };
    EVIDENCES.forEach(function (e) { evCount[e] = 0; });
    list.forEach(function (r) { evCount[evOf(r) || '미지정']++; });

    /* 목록은 판단 1건 = 1줄. 같은 grp 로 저장한 종목은 한 줄로 묶고, 펼치면 종목이 한 줄씩 보인다. */
    var units = [], unitByKey = {};
    shown.forEach(function (r) {
      var k = r.grp ? ('G:' + r.grp) : ('R:' + r.id);
      if (!unitByKey[k]) { unitByKey[k] = { key: k, grp: r.grp || null, rows: [] }; units.push(unitByKey[k]); }
      unitByKey[k].rows.push(r);
    });
    /* 저장 시점 스냅샷 한 줄 — 없는 값은 지어내지 않고 빼고 적는다 */
    function snapMarketLine(r) {
      return r.snapMarket
        ? '<div class="j-snap" title="저장 시점 값 — 이후 고치지 않습니다">저장 시점 ' + esc(snapMarketText(r.snapMarket, false)) + '</div>'
        : '';
    }
    function snapCell(r) {
      var snap = r.snap || Data.scoreOn(r.date);
      return (snap
        ? '<b class="mono">' + F.num(snap.ndx) + '</b> / <b class="mono">' + F.num(snap.sox) + '</b>' +
          '<div class="dim small">낙폭 ' + (snap.ndxDd === null || snap.ndxDd === undefined ? '—' : F.pct(snap.ndxDd, 1)) +
          ' / ' + (snap.soxDd === null || snap.soxDd === undefined ? '—' : F.pct(snap.soxDd, 1)) + '</div>' +
          (snap.exact ? '' : '<div class="dim small">' + F.day(snap.date) + ' 값</div>')
        : '<span class="dim">기록 없음</span>') + snapMarketLine(r);
    }
    function prCell(r) {
      if (!r.principles) return '<span class="badge grey">기록 없음</span>';
      if (r.principles.pass) return '<span class="badge good">원칙 통과</span>';
      /* 실전 탭에서 남긴 관망·매도 판단은 매수 원칙을 묻지 않는다 — 빨간 '미통과'로 보이지 않게 */
      if (r.side !== '매수') return '<span class="badge grey">원칙 해당 없음</span>';
      return '<span class="badge red">미통과 ' + r.principles.checked + '/' + r.principles.total + '</span>';
    }
    /* 예측·이력 한 줄 — 예측이 있거나 고친/지운 흔적이 있으면 목록에 붙인다 */
    function foreLine(r) {
      var recFore = foreOf(r);
      var recFr = recFore ? foreResult(r) : null;
      var histN = (r.history && r.history.length) || 0;
      if (!recFore && !histN) return '';
      var dlTxt = '';
      if (recFore) {
        var hl = (recFore.rule && recFore.rule.horizon) || 30;
        var sl = gradeSlot(r.date, hl);
        if (sl) dlTxt = sl.to ? ' <span class="j-dl">마감 ' + esc(deadlineLabel(sl.to)) + '</span>'
          : ' <span class="j-dl">남은 거래일 ' + sl.left + '일</span>';
      }
      return '<div class="j-fore">' +
        (recFore
          ? '<b>예측</b> ' + esc(foreText(recFore)) + '<span class="j-lock">잠김</span>' +
            (recFr ? (recFr.grade === 'wait'
              ? '<span class="badge grey">' + GRADE_TEXT.wait + '</span>'
              : '<span class="badge ' + (recFr.grade === 'ok' ? 'good' : recFr.grade === 'no' ? 'red' : 'grey') + '">' + GRADE_TEXT[recFr.grade] + '</span>' +
                (recFr.ret === null ? '' : ' <span class="mono j-dim">' + F.pct(recFr.ret, 1) + '</span>')) : '') +
            dlTxt
          : '<b>이력</b> ') +
        '<button class="linkbtn j-tr-link" type="button" data-hist="' + r.id + '">이력' + (histN ? ' ' + histN : '') + ' 보기</button></div>';
    }
    function nameCell(r) {
      var nm = r.name || rebNameOf({ sym: r.sym, name: '' });
      return nm ? esc(nm) : '<span class="dim">—</span>';
    }
    function mktCell(r) {
      return (r.market === 'kr' || r.market === '국내') ? '국내'        : ((r.market === 'us' || r.market === '미국') ? '미국' : (isKrSym(r.sym) ? '국내' : '미국'));
    }
    function moneyCell(r, v) {
      return mktCell(r) === '국내' ? F.int(v) + '원' : '$' + F.fixed(v, 2);
    }
    function actCell(r, extra) {
      return '<td class="nowrap"><button class="linkbtn" data-edit="' + r.id + '" type="button">수정</button>' +
        '<button class="linkbtn del" data-rm="' + r.id + '" type="button">삭제</button>' + (extra || '') + '</td>';
    }
    function recRow(r) {
      var trCls = journalFocus === r.id ? ' class="focus"' : '';
      return '<tr' + (r.grp ? ' data-jgrp="' + esc(r.grp) + '"' : '') + trCls + '>' +
        '<td class="mono j-date">' + F.day(r.date) + '</td>' +
        '<td class="j-dim">' + (r.broker ? esc(r.broker) : '<span class="dim">—</span>') + '</td>' +
        '<td class="j-dim">' + (r.account ? esc(r.account) : '<span class="dim">—</span>') + '</td>' +
        '<td>' + sideBadge(r.side) + '</td>' +
        '<td class="mono">' + esc(r.sym) + '</td>' +
        '<td class="j-name">' + nameCell(r) + '</td>' +
        '<td class="j-dim">' + mktCell(r) + '</td>' +
        '<td class="mono">' + F.int(r.qty) + '</td>' +
        '<td class="mono">' + F.fixed(r.price, 2) + '</td>' +
        '<td class="mono">' + F.int((r.qty || 0) * (r.price || 0)) + '</td>' +        '<td>' + snapCell(r) + '</td>' +
        '<td>' + prCell(r) + '</td>' +
        '<td class="wrap">' + evBadge(r) + (r.memo ? ' ' + esc(r.memo) : '<span class="dim">—</span>') + foreLine(r) + '</td>' +
        actCell(r) +        '</tr>';
    }
    function unitRow(u) {
      var head = u.rows[0];
      if (u.rows.length === 1) return recRow(head);
      var names = u.rows.map(function (r) { return r.name || r.sym; }).filter(Boolean);
      var nameTxt = names.join(' · ');
      var sameCur = u.rows.every(function (r) { return mktCell(r) === mktCell(head); });
      var total = u.rows.reduce(function (a, r) { return a + (r.qty || 0) * (r.price || 0); }, 0);
      return '<tr class="junit" data-junit="' + esc(u.key) + '">' +
        '<td class="mono j-date">' + F.day(head.date) + '</td>' +
        '<td class="j-dim">' + (head.broker ? esc(head.broker) : '<span class="dim">—</span>') + '</td>' +
        '<td class="j-dim">' + (head.account ? esc(head.account) : '<span class="dim">—</span>') + '</td>' +
        '<td>' + sideBadge(head.side) + '</td>' +
        '<td class="mono">' + u.rows.length + '종목</td>' +
        '<td class="j-name">' + esc(nameTxt.length > 60 ? nameTxt.slice(0, 60) + '…' : nameTxt) + '</td>' +
        '<td class="j-dim">' + (sameCur ? mktCell(head) : '섞임') + '</td>' +
        '<td class="mono"><span class="dim">—</span></td>' +
        '<td class="mono"><span class="dim">—</span></td>' +
        '<td class="mono">' + (sameCur ? moneyCell(head, total) : '<span class="dim">—</span>') + '</td>' +
        '<td>' + snapCell(head) + '</td>' +
        '<td>' + prCell(head) + '</td>' +
        '<td class="wrap">' + evBadge(head) + (head.memo ? ' ' + esc(head.memo) : '<span class="dim">—</span>') + foreLine(head) + '</td>' +
        actCell(head, '<button class="linkbtn" type="button" data-jexpand="' + esc(u.key) + '">펼치기 ▾</button>') +
        '</tr>' +
        u.rows.map(function (r) {
          return '<tr class="jsub" data-jsub="' + esc(u.key) + '" hidden>' +
            '<td class="mono j-date"><span class="dim">↳</span></td>' +
            '<td class="j-dim">' + (r.broker ? esc(r.broker) : '<span class="dim">—</span>') + '</td>' +
            '<td class="j-dim">' + (r.account ? esc(r.account) : '<span class="dim">—</span>') + '</td>' +
            '<td><span class="dim">—</span></td>' +
            '<td class="mono">' + esc(r.sym) + '</td>' +
            '<td class="j-name">' + nameCell(r) + '</td>' +
            '<td class="j-dim">' + mktCell(r) + '</td>' +
            '<td class="mono">' + F.int(r.qty) + '</td>' +
            '<td class="mono">' + F.fixed(r.price, 2) + '</td>' +
            '<td class="mono">' + F.int((r.qty || 0) * (r.price || 0)) + '</td>' +
            '<td><span class="dim">—</span></td>' +
            '<td>' + prCell(r) + '</td>' +
            '<td class="wrap">' + (r.memo ? esc(r.memo) : '<span class="dim">—</span>') + '</td>' +
            '<td class="nowrap"></td>' +
            '</tr>';
        }).join('');
    }
    var rowsHtml = units.map(unitRow).join('');

    /* 이력·흔적 — 고친 값과 시각, 지운 기록의 원래 값 */
    function traceFields(fields) {
      return (fields || []).map(function (f) {
        var b = (f.before === '' || f.before === null || f.before === undefined) ? '—' : f.before;
        var a = (f.after === '' || f.after === null || f.after === undefined) ? '—' : f.after;
        return '<div class="j-tr-f"><b>' + esc(f.k) + '</b> <span>' + esc(b) + '</span> → <span class="j-tr-a">' + esc(a) + '</span></div>';
      }).join('');
    }
    var histHtml = '';
    if (histRec) {
      var hf = foreOf(histRec), hfr = hf ? foreResult(histRec) : null;
      var trail = (histRec.history || []).map(function (h) {
        return '<li><b>' + esc(h.kind) + ' ' + stampOf(h.at) + '</b>' +
          (h.kind === '잠금해제' ? ' <span class="j-dim">— 예측 잠금을 풀었습니다</span>' : '') +
          traceFields(h.fields) + '</li>';
      }).join('');
      histHtml = '<div class="panel" id="jHistPanel">' +
        '<div class="panel-h"><h2>기록 이력</h2>' +
          '<span class="note">' + F.day(histRec.date) + ' · ' + esc(histRec.sym) + ' ' + esc(histRec.side) + '</span>' +
          '<span class="spacer"></span><button class="btn sm ghost" type="button" id="jHistClose">닫기</button></div>' +
        '<ul class="j-trace">' +
          '<li><b>등록 ' + stampOf(histRec.createdAt || (hf && hf.at) || '') + '</b> — 원래 값: ' + F.day(histRec.date) + ' · ' +
            esc(histRec.sym) + ' ' + esc(histRec.side) + ' ' + F.int(histRec.qty) + '주 · ' + F.fixed(histRec.price, 2) +
            ' · 근거 ' + esc(evOf(histRec) || '미지정') + '</li>' +
          (histRec.snapMarket
            ? '<li><b>저장 시점 스냅샷 ' + stampOf(histRec.snapMarket.at) + '</b> — ' + esc(snapMarketText(histRec.snapMarket, true)) +
              ' <span class="j-dim">(이후 고치지 않음)</span></li>'
            : '<li><b>저장 시점 스냅샷</b> — <span class="j-dim">기록 없음</span></li>') +
          (hf ? '<li><b>예측 잠금 ' + stampOf(hf.at) + '</b> — ' + esc(foreText(hf)) +
            (hfr ? (hfr.grade === 'wait' ? ' <span class="badge grey">' + GRADE_TEXT.wait + '</span>'
              : '<span class="badge ' + (hfr.grade === 'ok' ? 'good' : hfr.grade === 'no' ? 'red' : 'grey') + '">' + GRADE_TEXT[hfr.grade] + '</span>' +
                (hfr.ret === null ? '' : ' <span class="mono">' + F.pct(hfr.ret, 1) + '</span>')) : '') +
            (hfr && hfr.to ? ' <span class="j-dim">마감 ' + esc(deadlineLabel(hfr.to)) + '</span>' : '') + '</li>' : '') +
          (trail || '<li class="j-dim">아직 고치거나 지운 적이 없습니다.</li>') +
        '</ul>' +
        '<p class="note">예측은 저장할 때 잠깁니다. 잠금을 풀거나 값을 고치면 그 사실과 원래 값이 위에 차례로 쌓입니다 — 나중에 고쳐 적중을 손볼 수 없습니다.</p>' +
      '</div>';
    }
    var trashHtml = trash.length
      ? '<div class="panel">' +
          '<div class="panel-h"><h2>지운 기록 흔적</h2>' +
            '<span class="note">' + trash.length + '건 — 지운 기록도 원래 값과 삭제 시각이 남습니다</span></div>' +
          '<ul class="j-trace">' + trash.slice().reverse().map(function (t) {
            var r = t.rec || {};
            var tf = foreOf(r);
            return '<li><b>삭제 ' + stampOf(t.at) + '</b> — ' + F.day(r.date) + ' · ' + esc(r.sym) + ' ' + esc(r.side) +
              ' ' + F.int(r.qty) + '주 · ' + F.fixed(r.price, 2) +
              (r.memo ? ' · ' + esc(r.memo) : '') +
              (tf ? ' <span class="j-dim">(예측 ' + esc(foreText(tf)) + ')</span>' : '') + '</li>';
          }).join('') + '</ul>' +
          '<p class="note">목록·합계에서는 빠지지만 이 흔적은 남아 있습니다. 지운 기록은 복원하지 않습니다.</p>' +
        '</div>'
      : '';
    var checks = pr.map(function (p, i) {
      var on = editRec && editRec.principles && editRec.principles.checkedList
        ? editRec.principles.checkedList.indexOf(p.id) >= 0 : false;
      return '<label class="chip" style="cursor:pointer;display:flex;align-items:center;gap:8px;padding:8px 12px">' +
        '<input type="checkbox" data-prin="' + p.id + '" ' + (on ? 'checked' : '') + ' style="width:16px;height:16px;accent-color:#6a9ae0">' +
        '<span>' + esc(p.text) + '</span></label>';
    }).join('');

    /* 새 판단 입력 폼은 기본으로 접어 둔다 — 실전 탭 ③(오늘 판단 남기기)과 겹치던 자리(2026-12-08).
       수정(editRec)하거나 '수량·체결가까지 적기'를 눌렀을 때만 연다. */
    var showForm = !!editRec || journalNewTrade;
    function ctaPanel() {
      return '<div class="panel j-cta">' +
        '<div class="panel-h"><h2>오늘 판단은 실전 탭에서</h2><span class="spacer"></span>' +
          '<a class="btn primary sm" href="#/board">실전 탭에서 판단 남기기 →</a></div>' +
        '<p class="note" style="margin:0">실전 탭 ③ <b>오늘 판단 남기기</b>에서 원칙과 메모를 저장하면 이 펀치카드·아래 일지에 바로 붙습니다. ' +
          '여기서는 쌓인 판단을 보고 고치고 지웁니다.</p>' +
        '<div class="row" style="margin-top:9px">' +
          '<button class="btn sm ghost" type="button" id="jNewTrade">+ 매매 기록 추가 (수량·체결가·예측)</button>' +
        '</div>' +
      '</div>';
    }

    view.innerHTML =
      '<section class="hero"><div class="crumb"><a href="#/">홈</a> / 판단일지</div>' +
        '<h1>판단일지</h1>' +
        '<p>실전 탭 ③에서 남긴 오늘의 판단과 예전 매매 기록이 이 한 곳에 쌓입니다 — 판단은 펀치카드 한 칸, ' +
          '수정·삭제·이력은 그대로 남습니다. 새 판단은 <a href="#/board">실전 탭</a>에서 남기고, ' +
          '수량·체결가가 있는 매매는 <b>매매 기록 추가</b>로 적습니다.</p></section>' +

      punchHtml() +
      /* 상단 요약 수치 줄 */
      '<div class="panel tight j-strip">' +
        '<div class="j-strip-in">' +
          '<span><b>' + stats.n + '</b> 건</span>' +
          '<span>매수 <b>' + stats.buy + '</b> · 매도 <b>' + stats.sell + '</b>' +
            (stats.wait ? ' · 관망 <b>' + stats.wait + '</b>' : '') + '</span>' +
          '<span>매수 금액 <b>' + F.int(stats.buyAmt) + '</b>원</span>' +
          '<span>매도 금액 <b>' + F.int(stats.sellAmt) + '</b>원</span>' +
          '<span class="' + (badCount ? 'neg' : 'dim') + '">원칙 미통과 <b>' + badCount + '</b></span>' +
          '<span class="spacer"></span>' +
          '<a class="btn sm ghost" href="#/rebalance">리밸런싱에서 보기 →</a>' +
        '</div>' +
        '<div class="j-strip-in j-evrow">' +
          '<span class="dim">근거 등급</span>' +
          EVIDENCES.map(function (e) {
            return '<span><span class="badge ' + EV_CLS[e] + '">' + esc(e) + '</span> <b>' + evCount[e] + '</b></span>';
          }).join('') +
          '<span class="dim"><span class="badge grey">미지정</span> <b>' + evCount['미지정'] + '</b></span>' +
          '<span class="spacer"></span>' +
          '<span class="note" style="margin:0">등급별 적중률은 예측 채점이 쌓이면 이 자리에 표시합니다 — 지금은 건수만.</span>' +
        '</div>' +
      '</div>' +

      forePanelHtml(list) +

      (showForm ? '' : ctaPanel()) +
      (showForm ?
      '<div class="panel">' +
        '<div class="panel-h"><h2>' + (editRec ? '기록 수정' : '매매 기록 추가') + '</h2>' +
          '<span class="g-seg j-mkt" role="group" aria-label="시장">' +
            '<button type="button" data-jmkt="us" class="' + (journalMarket === 'us' ? 'on' : '') + '">미국 ($)</button>' +
            '<button type="button" data-jmkt="kr" class="' + (journalMarket === 'kr' ? 'on' : '') + '">국내 (원)</button>' +
          '</span>' +
          (editRec ? '<span class="badge amber">수정 중</span>' : '') +          '<span class="note">한 판단에 여러 종목을 담아도 펀치카드는 한 칸입니다</span>' +
          (showForm && !editRec ? '<span class="spacer"></span><button class="btn sm ghost" type="button" id="jCloseNew">닫기</button>' : '') + '</div>' +
        '<form id="jForm" class="form-grid jform">' +
          '<div class="field j-date"><label for="jDate">날짜</label><input type="date" id="jDate" value="' + (editRec ? editRec.date : F.today()) + '" required></div>' +
          '<div class="field j-side"><label for="jSide">구분</label><select id="jSide">' +
            ['매수', '매도'].map(function (x) { return '<option' + (editRec && editRec.side === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="field span6"><label>종목 담기 <span class="note">한 줄에 한 종목 — 줄마다 담기, 마지막에 판단 저장. 담기만 하고 저장하지 않으면 아무것도 남지 않습니다</span></label>' +
            '<div class="jentries" id="jEntries">' + entryRowHtml(0) + '</div>' +
            '<div class="jentry-foot">' +
              '<button class="btn sm ghost" type="button" id="jAddRow">＋ 종목 추가</button>' +
              '<span class="note">줄을 늘려 여러 종목을 적어 두고 하나씩 담습니다. 비워 둔 줄은 무시합니다.</span>' +
            '</div>' +
            '<div class="jcart" id="jCart">' + cartHtml() + '</div>' +
          '</div>' +
          '<div class="field span6"><label for="jForeCall">예측 (한 줄) ' +
            (editFore
              ? (foreLocked ? '<span class="badge amber">잠김</span>' : '<span class="badge blue">잠금 해제됨</span>')
              : '<span class="badge grey">저장하면 잠김</span>') + '</label>' +
            '<div class="row j-fore-in">' +
              '<select id="jForeCall"' + (foreLocked ? ' disabled' : '') + '>' +
                '<option value=""' + (!editFore ? ' selected' : '') + '>예측 안 함</option>' +
                CALLS.map(function (x) { return '<option' + (editFore && editFore.call === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') +
              '</select>' +
              '<input id="jForeNote" placeholder="근거 한 줄 — 예: 30거래일 안에 반등" value="' + (editFore ? esc(editFore.note || '') : '') + '"' + (foreLocked ? ' disabled' : '') + '>' +
              (foreLocked ? '<button class="btn sm ghost" type="button" id="jForeUnlock">잠금 해제하고 고치기</button>' : '') +
            '</div>' +
            '<span class="note">' + (editFore
              ? '등록 ' + stampOf(editFore.at) + ' · 잠김 — 고치려면 잠금을 풀어야 하고, 풀었다는 사실과 바뀐 내용이 이력에 남습니다.'
              : '저장하면 등록 시각과 채점 규칙이 함께 잠깁니다 — ' + FORE_RULE.text) + '</span>' +
            '<span class="note j-fore-dl" id="jForeDeadline">' + esc(foreDeadlineText(editRec ? editRec.date : F.today())) + '</span>' +
          '</div>' +
          '<details class="j-more"' + (editOpen ? ' open' : '') + '><summary><b>자세히</b><span>메모 · 예측 · 근거 등급 · 원칙 ' + pr.length + '개</span></summary>' +
          '<div class="j-more-in">' +
          '<div class="field"><label for="jMemo">한 줄 메모</label><input id="jMemo" placeholder="왜 샀는지 한 줄" value="' + (editRec ? esc(editRec.memo || '') : '') + '"></div>' +
          '<div class="field"><label for="jEvidence">근거 등급</label>' +
            '<div class="row j-ev-in">' +
              '<select id="jEvidence" aria-label="근거 등급">' +
                '<option value=""' + (!(editRec && editRec.evidence) ? ' selected' : '') + '>선택 안 함</option>' +
                EVIDENCES.map(function (x) { return '<option' + (editRec && editRec.evidence === x ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') +
              '</select>' +
              '<span class="note" style="margin:0">고르지 않아도 저장됩니다 — 목록에 배지로 남고, 나중에 등급별 적중률을 이 자리에 냅니다.</span>' +
            '</div>' +
          '</div>' +
          '<div class="field"><label>원칙 체크 (' + pr.length + '개)</label>' +
            '<div class="row" id="prinChecks">' + checks + '</div>' +
            '<span class="note">체크하지 않아도 저장됩니다. 다만 그 기록은 \'원칙 미통과\'로 남고 펀치카드에 남지 않습니다.</span>' +
          '</div>' +
          '</div></details>' +
          '<div class="field span6 jsave-row"><button class="btn primary" type="submit" id="jSaveBtn"' + (journalCart.length ? '' : ' disabled') + '>' +
            (editRec ? '판단 저장 (수정)' : '판단 저장') + '</button>' +
            '<span class="note" id="jSaveNote">' + (journalCart.length ? journalCart.length + '종목을 한 판단으로 저장합니다.' : '담은 종목이 없으면 저장할 수 없습니다.') + '</span></div>' +        '</form>' +
        (editRec ? '<div class="row" style="margin-top:8px"><button class="btn ghost sm" type="button" id="jCancel">수정 취소</button></div>' : '') +
      '</div>' : '') +

      histHtml +

      '<div class="panel">' +
        '<div class="panel-h"><h2>내 원칙</h2><span class="note">저장 전 체크리스트로 씁니다</span>' +
          '<span class="spacer"></span><button class="btn sm" type="button" id="prinAdd">+ 원칙 추가</button></div>' +
        '<div id="prinList">' + pr.map(function (p, i) {
          return '<div class="row" style="margin-bottom:6px">' +
            '<span class="badge grey" style="min-width:26px;justify-content:center">' + (i + 1) + '</span>' +
            '<input data-prin-text="' + p.id + '" value="' + esc(p.text) + '" style="flex:1;background:var(--sunken);border:1px solid var(--line2);border-radius:9px;color:var(--tx);padding:7px 10px;font:inherit">' +
            '<button class="linkbtn del" data-prin-del="' + p.id + '" type="button">지운다</button></div>';
        }).join('') + '</div>' +
        (pr.length ? '' : '<div class="empty">원칙이 없습니다. 추가하면 저장 전 체크리스트가 됩니다.</div>') +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>기록 목록</h2><span class="note">' + shown.length + '건' + (journalOnlyBad ? ' (미통과만)' : '') + '</span>' +
          '<span class="spacer"></span>' +
          '<button class="chip ' + (journalOnlyBad ? 'on' : '') + '" type="button" id="badFilter">원칙 위반 매매만 보기' + (badCount ? ' (' + badCount + ')' : '') + '</button>' +
        '</div>' +
        (shown.length ?
          '<div class="tbl-wrap jtbl-wrap"><table class="tbl jtbl"><thead><tr>' +
            '<th>날짜</th><th>증권사</th><th>계좌</th><th>구분</th><th>종목코드</th><th>종목명</th><th>시장</th>' +
            '<th>수량</th><th>가격</th><th>금액</th><th>그날 점수 (TQQQ / SOXL)</th><th>원칙</th><th>메모</th><th></th>' +
          '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>'
          : '<div class="empty">' + (journalOnlyBad ? '원칙을 통과하지 못한 매매가 없습니다.' : '아직 기록이 없습니다 — 실전 탭에서 오늘 판단을 남기거나 위의 <b>+ 매매 기록 추가</b>로 적어 보세요.') + '</div>') +      '</div>' +

      trashHtml;
    /* 원칙 체크 상태 — 저장할 때 읽는다 */
    function checkedIds() {
      return els(view, '[data-prin]').filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-prin'); });
    }
    /* 담기 단계 — 줄마다 종목·수량·체결가를 넣고 [담기]로 목록에 쌓는다. 저장은 마지막 [판단 저장] 한 번.
       [＋ 종목 추가]로 입력 줄을 늘려 여러 종목을 미리 적어 두고 줄마다 담는다(2026-12-06 무아 님 요청으로 되살림).
       자동완성은 관심종목 입력칸과 같은 Mkt.search 를 그대로 쓴다(새 자료 없음). 줄마다 자기 후보를 띄운다.
       비워 둔 줄은 담지도 저장하지도 않는다 — 저장은 담은 목록(journalCart)만 본다. */
    var jEntries = el('#jEntries', view), jCartBox = el('#jCart', view);
    var jSaveBtn = el('#jSaveBtn', view), jSaveNote = el('#jSaveNote', view);
    var jAddRowBtn = el('#jAddRow', view);

    function rowParts(row) {
      return {
        row: row,
        sym: row.querySelector('[data-jf="sym"]'),
        qty: row.querySelector('[data-jf="qty"]'),
        price: row.querySelector('[data-jf="price"]'),
        ac: row.querySelector('.jentry-ac')
      };    }
    function rowOf(node) { return (node && node.closest) ? node.closest('.jentry[data-jrow]') : null; }
    function entryRows() { return jEntries ? els('.jentry', jEntries) : []; }
    function firstRow() { return entryRows()[0] || null; }

    function entryMarket(sym) {
      return isKrSym(sym) ? 'kr' : (/^[A-Za-z]/.test(sym) ? 'us' : journalMarket);
    }
    function refreshSave() {
      if (!jSaveBtn) return;
      jSaveBtn.disabled = !journalCart.length;
      if (jSaveNote) jSaveNote.textContent = journalCart.length
        ? journalCart.length + '종목을 한 판단으로 저장합니다.'
        : '담은 종목이 없으면 저장할 수 없습니다.';
    }
    function refreshCart() {
      if (jCartBox) jCartBox.innerHTML = cartHtml();
      refreshSave();
    }
    function hideAc(ac) { if (ac) { ac.hidden = true; ac.innerHTML = ''; } }
    function showHitsFor(row) {
      if (!row) return;
      var p = rowParts(row), ac = p.ac;
      if (!ac || !p.sym) return;
      var q = String(p.sym.value || '').trim();
      if (!q || !(w.Mkt && Mkt.search)) { hideAc(ac); return; }
      var hits = Mkt.search(q, journalMarket, 8);
      if (!hits.length) hits = Mkt.search(q, null, 8);      /* 다른 시장 종목도 직접 넣을 수 있게 */
      if (!hits.length) { hideAc(ac); return; }
      ac.innerHTML = hits.map(function (x) {
        return '<button type="button" data-jpick="' + esc(x.sym) + '" data-jpickname="' + esc(x.name || '') + '">' +
          '<span class="nm2">' + esc(x.name || x.sym) + '</span>' +
          '<span class="cd2">' + esc(x.sym) + '</span>' +
          '<span class="m">' + esc(x.exch || (x.market === 'kr' ? '국내' : '미국')) + '</span></button>';
      }).join('');
      ac.hidden = false;
    }
    function autoNameFor(row) {
      if (!row) return;
      var p = rowParts(row);
      var s2 = String(p.sym.value || '').trim().toUpperCase();
      if (!s2 || row.__jpick || !(w.Mkt && Mkt.quote)) return;
      var q = Mkt.quote(s2);      var nm = (q && q.name && q.name !== q.sym ? q.name : (q && q.desc) || '') || ((liveSymEntry(s2) || {}).name || '');
      if (nm) row.__jpick = { sym: Mkt.marketOf && Mkt.marketOf(s2) === 'kr' ? s2.replace(/\.(KS|KQ)$/, '') : s2, name: nm };
    }
    function clearRow(row) {
      var p = rowParts(row);
      if (p.sym) p.sym.value = '';
      if (p.qty) p.qty.value = '';
      if (p.price) p.price.value = '';
      row.__jpick = null;
      hideAc(p.ac);
    }
    function addLineFrom(row) {
      if (!row) return;
      var p = rowParts(row);
      var symRaw = String(p.sym.value || '').trim();
      var qtyRaw = String(p.qty.value || '').trim(), pxRaw = String(p.price.value || '').trim();
      if (!symRaw && !qtyRaw && !pxRaw) return;   /* 비워 둔 줄 — 담기에 영향 없음(알림도 띄우지 않는다) */
      var pick = row.__jpick;
      var sym = (pick && pick.sym) || symRaw.toUpperCase().replace(/\.(KS|KQ)$/, '');
      var qty = numOrNull(p.qty.value), px = numOrNull(p.price.value);
      if (!sym) { toast('종목코드나 종목명을 넣어 주세요.'); return; }
      if (!qty || qty <= 0) { toast('수량을 넣어 주세요.'); return; }
      if (!px || px <= 0) { toast('체결가를 넣어 주세요.'); return; }
      var nm = (pick && pick.sym === sym && pick.name) ? pick.name : '';
      if (!nm && w.Mkt && Mkt.quote) { var q = Mkt.quote(sym); nm = (q && q.name && q.name !== q.sym ? q.name : '') || ''; }
      if (!nm && symRaw && !/^\d{6}$/.test(symRaw) && !/^[A-Za-z.]{1,12}$/.test(symRaw)) nm = symRaw;   /* 이름을 직접 적은 경우 */
      journalCart.push({ sym: sym, name: nm || sym, market: entryMarket(sym), qty: qty, price: px });
      clearRow(row);
      refreshCart();
      if (p.sym) p.sym.focus();
    }

    if (jAddRowBtn) jAddRowBtn.addEventListener('click', function () {
      if (!jEntries) return;
      jEntries.insertAdjacentHTML('beforeend', entryRowHtml(jRowSeq++));
      var rows = entryRows(), last = rows[rows.length - 1];
      if (last) { var p = rowParts(last); if (p.sym) p.sym.focus(); }
    });    if (jEntries) {
      jEntries.addEventListener('input', function (e) {
        var row = rowOf(e.target);
        if (!row || !e.target.matches('[data-jf="sym"]')) return;
        row.__jpick = null;
        showHitsFor(row);
      });
      jEntries.addEventListener('focusin', function (e) {
        var row = rowOf(e.target);
        if (!row || !e.target.matches('[data-jf="sym"]')) return;
        if (String(e.target.value || '').trim()) showHitsFor(row);
      });
      jEntries.addEventListener('focusout', function (e) {
        var row = rowOf(e.target);
        if (!row || !e.target.matches('[data-jf="sym"]')) return;
        setTimeout(function () {
          var p = rowParts(row);
          if (document.activeElement === p.sym || (p.ac && p.ac.contains(document.activeElement))) return;
          hideAc(p.ac);
        }, 160);
      });
      jEntries.addEventListener('change', function (e) {
        var row = rowOf(e.target);
        if (!row || !e.target.matches('[data-jf="sym"]')) return;
        autoNameFor(row);
      });
      jEntries.addEventListener('keydown', function (e) {
        var row = rowOf(e.target);
        if (!row || !e.target.matches('input')) return;
        if (e.key === 'Enter') { e.preventDefault(); addLineFrom(row); }
        else if (e.key === 'Escape') hideAc(rowParts(row).ac);
      });
      jEntries.addEventListener('click', function (e) {
        var row = rowOf(e.target);
        if (!row) return;
        var pickB = e.target.closest('[data-jpick]');
        if (pickB) {
          var p = rowParts(row);
          row.__jpick = { sym: pickB.getAttribute('data-jpick'), name: pickB.getAttribute('data-jpickname') || pickB.getAttribute('data-jpick') };
          p.sym.value = row.__jpick.sym;
          hideAc(p.ac);
          if (p.qty) p.qty.focus();
          return;
        }
        if (e.target.closest('[data-jadd]')) { addLineFrom(row); return; }
        if (e.target.closest('[data-jdelrow]')) {
          if (entryRows().length > 1) {
            var rows = entryRows(), idx = rows.indexOf(row);
            row.parentNode.removeChild(row);
            var next = rows[idx] || rows[idx - 1] || null;
            if (next) { var np = rowParts(next); if (np.sym) np.sym.focus(); }
          }
        }
      });
    }
    if (jCartBox) jCartBox.addEventListener('click', function (e) {
      var del = e.target.closest('[data-jcart-del]');
      if (del) { journalCart.splice(Number(del.getAttribute('data-jcart-del')), 1); refreshCart(); return; }
      var ed = e.target.closest('[data-jcart-edit]');
      if (ed) {
        var it = journalCart.splice(Number(ed.getAttribute('data-jcart-edit')), 1)[0];
        var row = firstRow();
        if (it && row) {
          var p = rowParts(row);
          p.sym.value = it.sym; p.qty.value = it.qty; p.price.value = it.price;
          row.__jpick = { sym: it.sym, name: it.name || '' };
          refreshCart();
          p.qty.focus();
        }
      }
    });
    /* 시장 탭 — 담을 때의 기본 시장·금액 단위. 이미 담은 줄은 각자의 시장 표기를 그대로 둔다. */
    els('[data-jmkt]', view).forEach(function (b) {
      b.addEventListener('click', function () {
        var want = b.getAttribute('data-jmkt');
        if (want === journalMarket) return;
        journalMarket = want;
        els('[data-jmkt]', view).forEach(function (x) { x.classList.toggle('on', x.getAttribute('data-jmkt') === want); });
        els('[data-jf="price"]', view).forEach(function (x) { x.setAttribute('placeholder', '체결가(' + (want === 'kr' ? '원' : '$') + ')'); });
        refreshCart();
        toast(want === 'kr' ? '국내 — 원 단위로 적습니다.' : '미국 — 달러 단위로 적습니다.');
      });
    });
    /* 관심 종목에서 넘어온 값은 입력칸 후보로만 둔다 — 담기 전에는 저장되지 않는다 */
    if (cartSeed && !journalCart.length) {
      var seedRow = firstRow();
      if (seedRow) {
        var sp = rowParts(seedRow);
        if (!String(sp.sym.value || '').trim()) {
          sp.sym.value = cartSeed.sym || '';
          seedRow.__jpick = cartSeed.sym ? { sym: cartSeed.sym, name: cartSeed.name || '' } : null;
        }
      }
    }
    refreshCart();
    /* 종목 자료가 늦게 도착하면 이름을 다시 채운다(코드만 적고 담은 경우) */
    if (w.Mkt && !Mkt.ready && Mkt.load) Mkt.load().then(function () {
      entryRows().forEach(function (r) { if (!r.__jpick) autoNameFor(r); });
    }).catch(function () {});
    el('#jForm', view) && el('#jForm', view).addEventListener('submit', function (e) {
      e.preventDefault();
      var wasEdit = !!editRec;
      var date = el('#jDate', view).value;
      var side = el('#jSide', view).value;
      var ids = checkedIds();
      if (!date) { toast('날짜를 넣어 주세요.'); return; }
      if (!journalCart.length) { toast('담은 종목이 없습니다. 종목을 담은 뒤 판단 저장을 눌러 주세요.'); return; }
      var lines = journalCart.map(function (r) { return { sym: r.sym, name: r.name, market: r.market, qty: r.qty, price: r.price }; });
      var snapRaw = Data.scoreOn(date);      var snap = snapRaw ? { date: snapRaw.date, ndx: snapRaw.ndx, sox: snapRaw.sox, ndxDd: snapRaw.ndxDd, soxDd: snapRaw.soxDd, exact: snapRaw.exact } : null;
      var prObj = { checked: ids.length, total: pr.length, pass: ids.length === pr.length && pr.length > 0, checkedList: ids.slice() };
      var memo = el('#jMemo', view).value.trim();
      /* 예측 — 잠긴 값은 손대지 않고, 풀어서 고쳤으면 이력에 남긴다. 등록 시각은 처음 값 그대로. */
      var prev = editRec;
      var prevFore = prev ? foreOf(prev) : null;
      var prevLocked = !!(prevFore && prevFore.locked && !journalUnlock);
      var nowIso = new Date().toISOString();
      var fCall = prevLocked ? prevFore.call : (el('#jForeCall', view) ? el('#jForeCall', view).value : '');
      var fNote = prevLocked ? (prevFore.note || '') : (el('#jForeNote', view) ? el('#jForeNote', view).value.trim() : '');
      var fore = fCall ? {
        call: fCall, note: fNote,
        at: (prevFore && prevFore.at) || nowIso,
        rule: (prevFore && prevFore.rule) || FORE_RULE,
        locked: true,
        unlockedAt: (prevFore && prevFore.unlockedAt) || (journalUnlock && prevFore ? nowIso : null)
      } : null;
      var evidence = el('#jEvidence', view) ? el('#jEvidence', view).value : '';
      var snapMarket = (prev && prev.snapMarket) || marketSnapshot();      var arr = journal();
      var olds = wasEdit
        ? arr.filter(function (r) { return editRec.grp ? r.grp === editRec.grp : r.id === editRec.id; })
        : [];
      /* 증권사·계좌는 폼에서 묻지 않는다(2026-12-06 무아 님). 새 저장은 빈 값, 수정은 기존 값을 그대로 둔다. */
      var broker = wasEdit && olds[0] ? (olds[0].broker || '') : '';
      var account = wasEdit && olds[0] ? (olds[0].account || '') : '';
      /* 판단 묶음 ID — 한 번 저장한 종목들이 같은 grp 를 갖고, 펀치카드는 이 묶음을 한 번만 센다. */
      var grp = wasEdit && editRec.grp ? editRec.grp : uid();
      if (wasEdit) {
        arr = arr.filter(function (r) { return olds.indexOf(r) < 0; });
        journalEditId = null;
      }
      var changed = [];
      var appliedRows = 0;
      lines.forEach(function (r, i) {
        var rec = {
          id: (olds[i] && olds[i].id) || uid(),
          grp: grp,
          date: date, sym: r.sym, side: side,
          qty: r.qty, price: r.price,
          broker: broker, account: account,
          name: r.name, market: r.market,
          memo: memo, snap: snap,
          /* 예측·근거·스냅샷·이력 — 한 판단(grp)의 모든 줄에 같은 값을 남긴다. */
          createdAt: (olds[i] && olds[i].createdAt) || nowIso,
          evidence: evidence,
          fore: fore,
          snapMarket: (olds[i] && olds[i].snapMarket) || snapMarket,
          history: (olds[i] && olds[i].history) ? olds[i].history.slice() : [],
          principles: { checked: prObj.checked, total: prObj.total, pass: prObj.pass, checkedList: prObj.checkedList.slice() }
        };
        /* 수정 — 바뀐 칸만 골라 이력에 남긴다(값이 같으면 남기지 않는다) */
        if (wasEdit && olds[i]) {
          var prevRow = olds[i], rowChanged = [];
          if (!prevLocked && fore && (!prevFore || prevFore.call !== fore.call || (prevFore.note || '') !== (fore.note || ''))) {
            rowChanged.push({ k: '예측', before: foreText(prevFore) || '—', after: foreText(fore) || '—' });
          }
          [['날짜', 'date'], ['구분', 'side'], ['종목코드', 'sym'], ['종목명', 'name'], ['수량', 'qty'],
           ['가격', 'price'], ['메모', 'memo'], ['근거 등급', 'evidence']].forEach(function (p) {
            var b = prevRow[p[1]], a = rec[p[1]];
            if (String(b === undefined || b === null ? '' : b) !== String(a === undefined || a === null ? '' : a)) {
              rowChanged.push({ k: p[0], before: b, after: a });
            }
          });
          if (rowChanged.length) { rec.history.push({ at: nowIso, kind: '수정', fields: rowChanged }); changed = changed.concat(rowChanged); }
        }
        arr.push(rec);
        /* 새 기록은 보유에도 반영한다(같은 경로: applyTradeToHoldings). 수정은 이미 반영된 기록이라 건드리지 않는다. */
        if (!wasEdit && applyTradeToHoldings({ sym: r.sym, side: side, qty: r.qty, price: r.price, market: r.market, name: r.name })) appliedRows++;
      });
      S.set(JOURNAL_KEY, arr);
      journalCart = [];
      journalCartFor = null;
      journalNewTrade = false;   /* 저장하면 열어 둔 매매 기록 폼을 다시 접는다 */
      /* 수정을 마치면 예측은 다시 잠그고, 그 판단의 이력을 펼쳐 보여 준다. */
      if (wasEdit) {
        journalUnlock = false;
        var sameGrp = arr.filter(function (r) { return r.grp === grp; })[0];
        journalHistId = sameGrp ? sameGrp.id : null;
      }
      V.journal(liveView());      var holdTxt = appliedRows ? ' · 보유 ' + appliedRows + '종목 갱신' : '';
      var manyTxt = lines.length > 1 ? ' (' + lines.length + '종목)' : '';
      var foreTxt = fore ? ' 예측은 잠겼습니다.' : '';
      var histTxt = (wasEdit && changed.length) ? ' 바뀐 값은 이력에 남겼습니다.' : '';
      if (!prObj.pass) {
        /* 매수를 저장할 때만 펀치카드 안내를 한 번 덮붙인다 — 저장은 막지 않고, 이 핸들러가 한 번만 불린다. */
        toast('판단을 저장했습니다' + manyTxt + holdTxt + ' — 원칙 ' + ids.length + '/' + pr.length + '만 체크되어 미통과로 남았습니다.' +
          (side === '매수' ? ' 이 매수는 원칙 미통과라 펀치카드에 남지 않습니다.' : '') + foreTxt + histTxt);      } else {
        toast((wasEdit ? '판단을 고쳤습니다' : '판단을 저장했습니다') + manyTxt + holdTxt + '.' + foreTxt + histTxt);
      }
    });

    if (editRec) {
      el('#jCancel', view).addEventListener('click', function () {
        journalEditId = null;
        journalCart = [];            /* 수정 취소 — 담아 둔 줄도 비운다(저장값은 그대로) */
        journalCartFor = null;
        journalUnlock = false;        V.journal(liveView());
      });
    }

    /* 새 판단은 실전 탭 ③에서 — 이 화면의 입력 폼은 필요할 때만 연다(2026-12-08). */
    var jNewTradeBtn = el('#jNewTrade', view);
    if (jNewTradeBtn) jNewTradeBtn.addEventListener('click', function () {
      journalNewTrade = true;
      V.journal(liveView());
      setTimeout(function () {
        var f = el('#jFirstSym', liveView()) || el('[data-jf="sym"]', liveView());
        if (f) f.focus();
      }, 40);
    });
    var jCloseNewBtn = el('#jCloseNew', view);
    if (jCloseNewBtn) jCloseNewBtn.addEventListener('click', function () {
      journalNewTrade = false;
      journalCart = [];
      journalCartFor = null;
      V.journal(liveView());
    });

    /* 예측 잠금 해제 — 푼 사실 자체를 이력에 남긴다(그 뒤에 고쳐도 흔적이 남는다) */
    var fUnlock = el('#jForeUnlock', view);
    if (fUnlock) fUnlock.addEventListener('click', function () {
      var arr = journal(), rec = null;
      for (var i = 0; i < arr.length; i++) if (arr[i].id === journalEditId) rec = arr[i];
      if (!rec || !rec.fore) return;
      var at = new Date().toISOString();
      rec.history = (rec.history || []).concat([{ at: at, kind: '잠금해제' }]);
      rec.fore = { call: rec.fore.call, note: rec.fore.note, at: rec.fore.at, rule: rec.fore.rule, locked: true, unlockedAt: at };
      S.set(JOURNAL_KEY, arr);
      journalUnlock = true;
      V.journal(liveView());
      toast('예측 잠금을 풀었습니다 — 이 사실이 이력에 남습니다.');
    });

    el('#badFilter', view).addEventListener('click', function () {
      journalOnlyBad = !journalOnlyBad;
      V.journal(liveView(), 'journal');
    });
    /* 예측 채점 필터 — 전체 · 대기 중 · 채점 완료 */
    on(view, 'click', '[data-forefilter]', function (e, t) {
      journalForeFilter = t.getAttribute('data-forefilter') || 'all';
      V.journal(liveView());
    });
    /* 기록 날짜를 바꾸면 예측 마감 시각 안내를 다시 계산한다 */
    var jDateInput = el('#jDate', view);
    if (jDateInput) jDateInput.addEventListener('change', function () {
      var dlEl = el('#jForeDeadline', view);
      if (dlEl) dlEl.textContent = foreDeadlineText(jDateInput.value);
    });
    /* 판단 줄 펼치기 — 담은 종목을 한 줄씩 */
    on(view, 'click', '[data-jexpand]', function (e, t) {
      var key = t.getAttribute('data-jexpand');
      var subs = els('tr[data-jsub="' + key + '"]', view);
      if (!subs.length) return;
      var open = subs[0].hasAttribute('hidden');
      subs.forEach(function (tr) { if (open) tr.removeAttribute('hidden'); else tr.setAttribute('hidden', ''); });
      t.textContent = open ? '접기 ▴' : '펼치기 ▾';
    });    el('#prinAdd', view).addEventListener('click', function () {
      var arr = principles();
      arr.push({ id: 'p' + uid(), text: '새 원칙' });
      S.set(PRIN_KEY, arr);
      V.journal(liveView());
      toast('원칙을 추가했습니다. 문구를 고쳐 주세요.');
    });

    on(view, 'input', '[data-prin-text]', function (e, t) {
      var arr = principles();
      var id = t.getAttribute('data-prin-text');
      for (var i = 0; i < arr.length; i++) if (arr[i].id === id) arr[i].text = t.value;
      S.set(PRIN_KEY, arr);
    });

    on(view, 'click', '[data-prin-del]', function (e, t) {
      var id = t.getAttribute('data-prin-del');
      confirmBox({ title: '이 원칙을 지울까요?', body: '이미 저장한 기록의 체크 결과는 그대로 남습니다.', ok: '지운다' }, function () {
        S.set(PRIN_KEY, principles().filter(function (p) { return p.id !== id; }));
        V.journal(liveView());
        toast('원칙을 지웠습니다.');
      });
    });

    on(view, 'click', '[data-edit]', function (e, t) {
      journalEditId = t.getAttribute('data-edit');
      journalUnlock = false;
      journalNewTrade = false;
      V.journal(liveView());
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    on(view, 'click', '[data-hist]', function (e, t) {
      journalHistId = t.getAttribute('data-hist');
      V.journal(liveView());
      setTimeout(function () {
        var p = document.getElementById('jHistPanel');
        if (p) p.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 60);
    });

    var hClose = el('#jHistClose', view);
    if (hClose) hClose.addEventListener('click', function () {
      journalHistId = null;
      V.journal(liveView());
    });

    on(view, 'click', '[data-rm]', function (e, t) {
      var id = t.getAttribute('data-rm');
      var all2 = journal();
      var rec = all2.filter(function (r) { return r.id === id; })[0];
      var grp = rec && rec.grp;
      var sibs = grp ? all2.filter(function (r) { return r.grp === grp; }) : (rec ? [rec] : []);
      var n = sibs.length || 1;
      confirmBox({
        title: n > 1 ? '이 판단(' + n + '건)을 지울까요?' : '이 기록을 지울까요?',
        body: (n > 1 ? '같은 판단으로 저장한 ' + n + '건이 함께 지워지고 펀치카드 칸도 줄어듭니다. ' : '') +
          '목록에서는 빠지지만 원래 값과 삭제 시각은 \'지운 기록 흔적\'에 남습니다.',
        ok: '지운다'
      }, function () {
        var ids = sibs.length ? sibs.map(function (r) { return r.id; }) : [id];
        /* 지운 판단은 통째로 흔적에 남긴다 — 복원하지는 않는다. */
        var gone = sibs.length ? sibs : (rec ? [rec] : []);
        if (gone.length) {
          var tr = journalTrash(), at = new Date().toISOString();
          gone.forEach(function (r2) {
            var keep = {};
            for (var k in r2) keep[k] = r2[k];
            tr.push({ at: at, rec: keep });
          });
          S.set(JTRASH_KEY, tr);
        }
        S.set(JOURNAL_KEY, journal().filter(function (r) { return ids.indexOf(r.id) < 0; }));
        if (journalEditId && ids.indexOf(journalEditId) >= 0) journalEditId = null;
        if (journalHistId && ids.indexOf(journalHistId) >= 0) journalHistId = null;
        V.journal(liveView());
        toast(n > 1 ? '판단 ' + n + '건을 지웠습니다 — 원래 값과 시각은 흔적에 남았습니다.' : '기록을 지웠습니다 — 원래 값과 시각은 흔적에 남았습니다.');      });
    });

    /* 펀치카드 팝업·이동 — 판단 내역 팝업과 그 기록으로의 이동을 한 벌로 묶는다. */
    bindPunchTip(view);

    /* 다른 화면(검증)에서 넘어온 기록 — 그 줄로 스크롤해 보여 준다(줄은 .focus 로 이미 강조된다). */
    var focusRow = view.querySelector('tr.focus');
    if (focusRow) setTimeout(function () {
      if (document.body.contains(focusRow)) focusRow.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 60);
  };

  /* ------------------------------------------------------------ 검증 기록(과거 대입) */
  V.verify = function (view, opts) {
    opts = opts || {};
    function render() { V.verify(view, opts); }
    var now = Data.now();
    var all = Data.analog.points;
    var cases = Data.crashes.cases;
    var matches = Data.crashes.matches || [];
    var contrast = Data.crashes.contrast;

    /* 기준 낙폭 — 매수 지표·증시와 같은 기준(확정 종가 / 실시간)을 따른다.
       실시간을 골라 두고 live.json 값이 없으면 확정 종가로 두고 화면에 그렇게 밝힌다. */
    var basis = basisMode();
    var lq = ndxLive();
    var base = (basis === 'live' && lq)
      ? { mode: 'live', dd: lq.dd, price: lq.price, at: lq.at, session: lq.session, live: lq, missing: false }
      : { mode: 'close', dd: now.dd, price: now.close, at: now.as_of, session: null, live: lq, missing: basis === 'live' };
    var focusDd = analogFocus === null ? base.dd : analogFocus;

    /* 사례별 가장 가까운 하루 — 원본 Crash.matches */
    var matchRows = matches.map(function (m, i) {
      return '<tr>' +
        '<td class="mono">' + (i + 1) + '</td>' +
        '<td><span style="color:' + m.color + '">■</span> <b>' + esc(m.short) + '</b>' +
          '<div class="dim small">' + esc(m.name) + '</div></td>' +
        '<td class="mono">' + F.day(m.date) + '</td>' +
        '<td class="mono"><b>+' + m.day + '</b><div class="dim small">거래일</div></td>' +
        '<td class="mono">' + F.pct(m.dd, 2) + '</td>' +
        '<td class="mono">' + F.pct(m.gap, 1) + '</td>' +
        '<td class="mono">' + F.num(m.rsi, 1) + '</td>' +
        '<td class="mono">' + (m.vix === null ? '<span class="dim">—</span>' : F.num(m.vix, 2)) + '</td>' +
        '<td class="mono"><b>' + F.num(m.distance, 2) + '</b>' +
          (m.metricsUsed < 4 ? '<div class="dim small">' + m.metricsUsed + '지표</div>' : '') + '</td>' +
        '<td class="mono ' + (m.fwd30 < 0 ? 'neg' : 'pos') + '">' + F.pct(m.fwd30, 1) + '</td>' +
        '<td class="mono">' + F.pct(m.fwd90, 1) + '</td>' +
        '<td class="mono">' + F.pct(m.fwd180, 1) + '</td>' +
        '</tr>';
    }).join('');

    /* 확증편향 방지 짝 (Crash.contrast) */
    var contrastHtml = '';
    /* 그 사례 경로(252거래일)에 있는 가장 먼 지평을 적는다 — 없는 값을 '180거래일 —'로 두지 않는다 */
    function fwdFar(m) {
      if (m.fwd180 !== null && m.fwd180 !== undefined) return '180거래일 ' + F.pct(m.fwd180, 1);
      if (m.fwd90 !== null && m.fwd90 !== undefined) return '90거래일 ' + F.pct(m.fwd90, 1);
      return '30거래일 ' + F.pct(m.fwd30, 1);
    }
    if (contrast) {
      var cd = contrast.deep, cf = contrast.fast;
      contrastHtml =
        '<div class="grid g2">' +
          '<div class="panel tight"><div class="panel-h"><h3 style="margin:0;font-size:14px">깊게 빠진 쪽</h3>' +
            '<span class="badge blue">' + esc(cd.short) + '</span></div>' +
            '<p class="sub-line">' + esc(cd.name) + ' · 최대 ' + F.pct(cd.caseDd, 1) + '</p>' +
            '<p class="sub-line dim small">' + F.day(cd.date) + ' (고점 +' + cd.day + '일) · 거리 ' + F.num(cd.distance, 2) +
            ' → ' + fwdFar(cd) + '</p></div>' +
          '<div class="panel tight"><div class="panel-h"><h3 style="margin:0;font-size:14px">빨리 회복한 쪽</h3>' +
            '<span class="badge good">' + esc(cf.short) + '</span></div>' +
            '<p class="sub-line">' + esc(cf.name) + ' · 저점까지 ' + cf.caseDaysToTrough + ' · 회복 ' + cf.caseDaysToRecovery + '거래일</p>' +
            '<p class="sub-line dim small">' + F.day(cf.date) + ' (고점 +' + cf.day + '일) · 거리 ' + F.num(cf.distance, 2) +
            ' → ' + fwdFar(cf) + '</p></div>' +
        '</div>' +
        '<p class="note">닮은 정도는 ' + F.num(cd.distance, 2) + ' 대 ' + F.num(cf.distance, 2) +
        '입니다. 사례 경로가 252거래일까지만 있어 뒤를 오래 볼 수 있는 쪽과 없는 쪽이 갈리므로, 있는 값 중 가장 먼 지평을 적었습니다. ' +
        '한쪽만 보면 확증편향이 생깁니다.</p>';
    }

    /* 같은 경과일(+N) 비교 */
    var sameRows = cases.map(function (c) {
      return '<tr>' +
        '<td><span style="color:' + c.color + '">■</span> ' + esc(c.short) +
          ' <span class="dim small">' + esc(c.name) + '</span></td>' +
        '<td class="mono">' + (c.sameDay === null || c.sameDay === undefined ? '—' : F.pct(c.sameDay, 1)) + '</td>' +
        '<td class="mono">' + (c.now_match ? '+' + c.now_match.day + '일 · ' + F.pct(c.now_match.dd, 1) : '—') + '</td>' +
        '</tr>';
    }).join('');

    var pts = [];
    all.forEach(function (p) {
      if (analogFilter !== 'all' && p[0] !== analogFilter) return;
      var y = analogHorizon === 30 ? p[3] : analogHorizon === 90 ? p[4] : p[5];
      if (y === null || y === undefined) return;
      pts.push({
        x: p[2], y: y, color: Data.caseColor(p[0]),
        title: Data.caseName(p[0]) + ' · 고점+' + p[1] + '일 · 낙폭 ' + p[2].toFixed(1) + '% · ' + analogHorizon + '일 뒤 ' + y.toFixed(1) + '%'
      });
    });

    /* 기준 ±3%p 구간의 점들 — 사례 필터·지평이 이미 반영된 pts 에서 고른다.
       평균은 실제 점의 세로값에서만 낸다(없는 값을 지어내지 않는다). */
    var bandPts = pts.filter(function (p) { return Math.abs(p.x - focusDd) <= AVG_BAND + 1e-9; });
    var bandN = bandPts.length;
    var bandAvg = null;
    if (bandN) {
      var bsum = 0;
      bandPts.forEach(function (p) { bsum += p.y; });
      bandAvg = bsum / bandN;
    }
    var showAvg = bandAvg !== null && bandN >= AVG_MIN_N;

    /* 기준·평균 뱃지 — 390px 에서도 잘리지 않게 차트 위 줄에 둔다 */
    var baseBadge =
      '<span class="badge ' + (base.mode === 'live' ? 'live' : 'grey') + '" id="scatterBase" title="' +
        esc(base.mode === 'live'
          ? 'live.json ^NDX ' + idxNum(base.price) + ' · ' + (base.session || '') + ' ' + (base.at || '') +
            ' · 고점 ' + idxNum(base.live.peak) + ' 대비'
          : '^NDX 확정 종가 ' + idxNum(base.price) + ' · ' + F.day(now.as_of) + ' 종가 · 고점 ' + idxNum(now.peak_close) + ' 대비') + '">' +
        (base.mode === 'live' ? '실시간' : (base.missing ? '확정 종가 기준' : '확정 종가')) + ' ' + idxNum(base.price) + ' · 낙폭 ' + F.pct(base.dd, 1) + '</span>';
    if (base.missing) baseBadge += '<span class="dim small">실시간 값 없음</span>';
    var avgBadge = showAvg
      ? '<span class="badge" id="scatterAvg" data-n="' + bandN + '" data-avg="' + bandAvg.toFixed(2) +
          '" data-focus="' + focusDd + '" data-band="' + AVG_BAND + '" data-hor="' + analogHorizon + '"' +
          ' style="color:' + AVG_COLOR + ';border-color:#2f6f68;background:#17322f">' +
          '기준 ±' + AVG_BAND + '%p 평균 <b>' + F.pct(bandAvg, 1) + '</b> <span class="dim">(' + bandN + '일)</span></span>'
      : '<span class="badge grey" id="scatterAvg" data-n="' + bandN + '" data-focus="' + focusDd +
          '" data-band="' + AVG_BAND + '" data-hor="' + analogHorizon + '">기준 ±' + AVG_BAND + '%p 표본 부족(' + bandN + ')</span>';

    var allTrades = journal();
    var badTrades = allTrades.filter(function (r) { return r.principles && r.principles.pass === false; });
    var useTrades = verifyOnlyBad ? badTrades : allTrades;

    var trades = useTrades.map(function (r) {
      var ix = Data.indexOn(r.date);
      if (!ix) return null;
      var fw = Data.indexForward(r.date, 30);
      return { r: r, dd: ix.dd, ret: fw ? fw.ret : null, fw: fw };
    }).filter(Boolean);

    var markers = trades.filter(function (t) { return t.ret !== null; }).map(function (t) {
      return { x: t.dd, y: t.ret, color: '#e8ecf4', label: t.r.sym + ' ' + F.day(t.r.date).slice(5), r: 4 };
    });

    var near = Data.analogNear(focusDd, 6);
    var nearRows = near.map(function (p) {
      return '<tr>' +
        '<td><span style="color:' + Data.caseColor(p.id) + '">■</span> ' + esc(Data.caseName(p.id)) + '</td>' +
        '<td class="mono">+' + p.day + '</td>' +
        '<td class="mono">' + F.pct(p.dd, 1) + '</td>' +
        '<td class="mono">' + F.num(p.dist, 1) + '</td>' +
        '<td class="mono ' + (p.fwd30 < 0 ? 'neg' : 'pos') + '">' + F.pct(p.fwd30, 1) + '</td>' +
        '<td class="mono">' + F.pct(p.fwd90, 1) + '</td>' +
        '<td class="mono">' + F.pct(p.fwd180, 1) + '</td>' +
        '</tr>';
    }).join('');

    var tradeMatch = trades.map(function (t) {
      var n = Data.analogNear(t.dd, 1)[0];
      var bad = t.r.principles && t.r.principles.pass === false;
      return '<tr data-trade="' + t.r.id + '"' + (verifyTradeFocus === t.r.id ? ' class="focus"' : '') + '>' +
        '<td class="mono">' + F.day(t.r.date) + '</td>' +
        '<td><b>' + esc(t.r.sym) + '</b> ' + sideBadge(t.r.side) +
          (bad ? ' <span class="badge red">원칙 미통과</span>' : '') + '</td>' +
        '<td class="mono">' + F.pct(t.dd, 1) + '</td>' +
        '<td class="mono">' + (t.ret === null ? '<span class="dim">대기</span>' : F.pct(t.ret, 1)) + '</td>' +
        '<td>' + (n ? esc(Data.caseName(n.id)) + ' <span class="dim small">+' + n.day + '일 · 30일 뒤 ' + F.pct(n.fwd30, 1) + '</span>' : '—') + '</td>' +
        '<td>' + (t.ret === null ? '<span class="badge grey">대기 중</span>' : gradeBadge(t.r.side, t.ret)) +
          ' <button class="linkbtn" type="button" data-back="' + t.r.id + '">일지로</button></td>' +
        '</tr>';
    }).join('');

    var vrows = verifyRows();
    var ok = vrows.filter(function (v) { return v.grade === 'ok'; }).length;
    var no = vrows.filter(function (v) { return v.grade === 'no'; }).length;
    var wait = vrows.filter(function (v) { return v.grade === 'wait'; }).length;
    var rate = (ok + no) > 0 ? (ok / (ok + no) * 100) : null;

    var vHtml = vrows.map(function (v) {
      return '<tr>' +
        '<td class="mono">' + F.day(v.r.date) + '</td>' +
        '<td><span class="badge ' + (v.r.call === '매수' ? 'blue' : v.r.call === '매도' ? 'amber' : 'grey') + '">' + esc(v.r.call) + '</span></td>' +
        '<td class="wrap">' + esc(v.r.note || '—') + '</td>' +
        '<td class="mono">' + (v.ret === null ? '—' : F.pct(v.ret, 1)) + '</td>' +
        '<td>' + (v.f ? '<span class="dim small">' + F.day(v.f.from) + '→' + F.day(v.f.to) + '</span>' : '<span class="dim small">30거래일 뒤 자료 없음</span>') + '</td>' +
        '<td>' + gradeBadge(v.r.call, v.ret) + '</td>' +
        '<td><button class="linkbtn del" data-vdel="' + v.r.id + '" type="button">지운다</button></td>' +
        '</tr>';
    }).join('');

    view.innerHTML =
      (opts.embedded ? '' : '<section class="hero"><div class="crumb"><a href="#/">홈</a> / <a href="#/journal">기록</a> / 검증 기록</div>' +
        '<h1>검증 기록</h1>' +
        '<p><b>나스닥 ^NDX 기준</b>입니다 — 사례마다 지금과 가장 닮은 하루를 찾아 그 뒤를 봅니다. 같은 낙폭으로도, 같은 경과일로도 값이 다르니 두 눈금을 같이 보세요. (반도체 SOX 8사례는 <a href="#/gauge">매수 지표</a>에서 반도체 SOXL을 고르면 나옵니다.)</p>' +
        '<p class="byline">글 · Verdictjang</p></section>') +

      '<div class="panel">' +
        '<div class="panel-h"><h2>사례별 가장 가까운 하루</h2>' +
          '<span class="note">원본 방식 — 네 지표 차이를 각 10눈금으로 나눈 평균이 가장 작은 날</span></div>' +
        '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
          '<th>순위</th><th>사례</th><th>매칭일</th><th>고점 후</th><th>그날 낙폭</th><th>200일선</th><th>RSI</th><th>VIX</th><th>거리</th>' +
          '<th>30일 뒤</th><th>90일 뒤</th><th>180일 뒤</th>' +
        '</tr></thead><tbody>' + matchRows + '</tbody></table></div>' +
        '<div class="notice" style="margin-top:10px">' +
          '<b>닮은 지점은 \'그때 이랬다\'만 알려줍니다.</b> \'그래서 그다음에 왜 그렇게 됐는지\'는 알려주지 않습니다.' +
          '<div class="dim small" style="margin-top:6px">지금: 고점 후 +' + now.offset + '거래일 · 낙폭 ' + F.pct(now.dd, 1) +
          ' · 200일선 ' + F.pct(now.gap, 1) + ' · RSI ' + F.num(now.rsi, 1) + ' · VIX ' + F.num(now.vix, 2) + ' (' + F.day(now.as_of) + ')</div>' +
          '<div class="dim small">1929·1987은 원본 자료에 VIX가 없어 <b>세 지표로만</b> 거리를 쟀습니다(VIX 칸 —, 거리에 \'3지표\' 표시). ' +
          '그래서 이 두 사례의 매칭일은 폭락 도중이 아니라 <b>폭락 뒤 반등 구간</b>(1988-03-25, 1930-05-01)일 수 있습니다 — 위 \'고점 후\'를 꼭 같이 보세요.</div>' +
        '</div>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>확증편향 방지 짝</h2><span class="note">깊게 빠진 쪽과 빨리 회복한 쪽을 함께</span></div>' +
        contrastHtml +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>같은 경과일로 맞추면</h2><span class="note">지금은 고점 후 +' + now.offset + '거래일</span></div>' +
        '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
          '<th>사례</th><th>그 사례의 +' + now.offset + '거래일 낙폭</th><th>그 사례에서 가장 닮은 날</th>' +
        '</tr></thead><tbody>' +
          '<tr><td><b>지금</b> <span class="dim small">^NDX</span></td><td class="mono"><b>' + F.pct(now.dd, 1) + '</b></td><td class="mono dim">—</td></tr>' +
          sameRows +
        '</tbody></table></div>' +
        '<p class="note">경과일이 같아도 낙폭은 사례마다 다릅니다. 원본 방식은 경과일이 아니라 지표 거리로 맞추므로, ' +
          '경과일을 같이 봐야 \'지금이 그때보다 더 빠졌는지\'가 드러납니다.</p>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>과거 대입 산점도</h2>' +
          '<div class="tabs" style="margin-left:auto">' +
            [30, 90, 180].map(function (h) {
              return '<button class="chip ' + (analogHorizon === h ? 'on' : '') + '" data-hor="' + h + '">' + h + '일 뒤</button>';
            }).join('') +
          '</div></div>' +
        '<div class="pill-row" style="margin-bottom:10px">' +
          '<button class="chip ' + (analogFilter === 'all' ? 'on' : '') + '" data-case="all"><span class="dot" style="background:#9aa5b6"></span>전체</button>' +
          cases.map(function (c) {
            return '<button class="chip ' + (analogFilter === c.id ? 'on' : '') + '" data-case="' + c.id + '"><span class="dot" style="background:' + c.color + '"></span>' + esc(c.short) + '</button>';
          }).join('') +
        '</div>' +
        (analogFocus !== null ?
          '<div class="row" style="margin-bottom:8px"><span class="badge blue">닮은 날 기준 낙폭 ' + F.pct(analogFocus, 1) + '</span>' +
          '<span class="dim small">' + (analogFocusNote || '') + '</span>' +
          '<button class="linkbtn" type="button" id="focusReset">지금 낙폭으로 →</button></div>' : '') +
        '<div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:8px">' +
          '<button class="chip ' + (basis === 'close' ? 'on' : '') + '" type="button" data-bs="close">확정 종가</button>' +
          '<button class="chip ' + (basis === 'live' ? 'on' : '') + '" type="button" data-bs="live">실시간</button>' +
          baseBadge + avgBadge +
        '</div>' +
        '<div class="chart-box" id="scatter"></div>' +
        '<p class="note">가로축 고점 대비 낙폭(%), 세로축 ' + analogHorizon + '거래일 뒤 수익률(%). 점 하나가 사례의 하루입니다. ' +
          '흰 세로선이 기준 낙폭(' + F.pct(focusDd, 1) + '), 흰 마름모가 내 기록입니다. ' +
          '청록 가로선은 기준 낙폭 ±' + AVG_BAND + '%p 구간에 있던 과거 날들의 평균 수익률입니다' +
          (showAvg ? ' (' + bandN + '일)' : '') + ' — 구간 점이 ' + AVG_MIN_N + '개 미만이면 긋지 않습니다. ' +
          '기준은 매수 지표의 정규장/프리마켓 토글과 같은 설정입니다 — 실시간 값이 없으면 확정 종가로 둡니다.' +
          (base.mode === 'live' ? ' 지금 기준은 live.json ^NDX ' + idxNum(base.price) + ' · ' + (base.session || '') + ' ' + (base.at || '') + ' 값입니다.' : '') + '</p>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>' + (analogFocus !== null ? '닮은 날' : '낙폭으로 찾은 날') + '</h2><span class="note">산점도 기준 · 낙폭 ' + F.pct(focusDd, 1) + '에 가까운 순</span></div>' +
        '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
          '<th>사례</th><th>고점 +경과일</th><th>낙폭</th><th>낙폭 차이(%p)</th><th>30일 뒤</th><th>90일 뒤</th><th>180일 뒤</th>' +
        '</tr></thead><tbody>' + nearRows + '</tbody></table></div>' +
        '<p class="note">같은 낙폭이라도 그 뒤는 갈렸습니다. 숫자는 그 사례 경로에서 계산한 실제 값입니다.</p>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>내 기록의 닮은 날</h2>' +
          '<span class="spacer"></span>' +
          '<button class="chip ' + (verifyOnlyBad ? 'on' : '') + '" type="button" id="vBadFilter">원칙 위반 매매만 보기' + (badTrades.length ? ' (' + badTrades.length + ')' : '') + '</button>' +
        '</div>' +
        (trades.length ?
          '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
            '<th>내 기록</th><th>종목·구분</th><th>그날 지수 낙폭</th><th>30거래일 뒤</th><th>가장 닮은 날</th><th>채점</th>' +
          '</tr></thead><tbody>' + tradeMatch + '</tbody></table></div>'
          : '<div class="empty">' + (verifyOnlyBad ? '원칙을 통과하지 못한 매매가 없습니다.' : '매매일지에 기록이 있으면 여기에 겹쳐 보여 줍니다.') +
            ' <a href="#/journal">기록 남기기 →</a></div>') +
        '<p class="note">내 기록의 세로값은 ^NDX 30거래일 수익률입니다. 기록 날짜가 자료 범위(2024-11~) 밖이면 표시하지 않습니다.</p>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>판단 남기기</h2><span class="note">30거래일 뒤 자동 채점</span></div>' +
        '<form id="vForm" class="form-grid">' +
          '<div class="field span2"><label for="vDate">날짜</label><input type="date" id="vDate" value="' + F.today() + '" required></div>' +
          '<div class="field"><label for="vCall">판단</label><select id="vCall">' +
            CALLS.map(function (x) { return '<option>' + x + '</option>'; }).join('') + '</select></div>' +
          '<div class="field span3"><label for="vNote">근거 (한 줄)</label><input id="vNote" placeholder="예: 점수 98, VIX 36 — 계획의 25%만"></div>' +
          '<div class="field span2"><label>&nbsp;</label><button class="btn primary" type="submit">남기기</button></div>' +
        '</form>' +
        '<p class="note">채점 규칙 — 30거래일 뒤 ^NDX 수익률로 봅니다. 매수는 +면 ○, 매도는 −면 ○, 관망은 |수익률| 3% 안이면 ○. 30거래일이 아직 지나지 않았으면 대기 중입니다.</p>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-h"><h2>검증 기록</h2>' +
          '<span class="badge good">적중 ' + ok + '</span><span class="badge red">빗나감 ' + no + '</span>' +
          '<span class="badge grey">대기 ' + wait + '</span>' +
          (rate === null ? '' : '<span class="badge blue">적중률 ' + F.num(rate, 0) + '%</span>') + '</div>' +
        (vrows.length ?
          '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
            '<th>날짜</th><th>판단</th><th>근거</th><th>30거래일 수익률</th><th>구간</th><th>채점</th><th></th>' +
          '</tr></thead><tbody>' + vHtml + '</tbody></table></div>'
          : '<div class="empty">아직 남긴 판단이 없습니다.</div>') +
      '</div>';

    Charts.scatter(el('#scatter', view), {
      height: 360,
      points: pts,
      xMin: -95, xMax: 5,
      yMin: -45, yMax: 45,
      yTicks: [-40, -30, -20, -10, 0, 10, 20, 30, 40],
      xTicks: [-90, -80, -70, -60, -50, -40, -30, -20, -10, 0],
      xLabel: '고점 대비 낙폭 (%)',
      yLabel: analogHorizon + '일 뒤 수익률 (%)',
      markers: markers,
      bands: [{ x0: focusDd - AVG_BAND, x1: focusDd + AVG_BAND, color: 'rgba(63,208,192,0.09)' }],
      vlines: [{ x: focusDd, color: '#e8ecf4', label: '기준 ' + F.pct(focusDd, 1), dash: '4 4' }],
      hlines: [{ y: 0, color: '#5f7396' }].concat(showAvg
        ? [{ y: bandAvg, color: AVG_COLOR, width: 1.8, label: '평균 ' + F.pct(bandAvg, 1) + ' (' + bandN + '일)' }]
        : [])
    });
    if (w.ChartFS) w.ChartFS.attach(el('#scatter', view), {
      id: 'scatter|' + analogHorizon,
      title: '낙폭으로 찾은 날 · 산점도 · ' + analogHorizon + '일 뒤',
      short: '닮은 날 산점도 · ' + analogHorizon + '일'
    });

    on(view, 'click', '[data-bs]', function (e, t) {
      var want = t.getAttribute('data-bs');
      if (want === basis) return;
      setBasisMode(want);
      render();
    });

    on(view, 'click', '[data-hor]', function (e, t) {
      analogHorizon = Number(t.getAttribute('data-hor'));
      render();
    });
    on(view, 'click', '[data-case]', function (e, t) {
      analogFilter = t.getAttribute('data-case');
      render();
    });

    var fr = el('#focusReset', view);
    if (fr) fr.addEventListener('click', function () {
      analogFocus = null; analogFocusNote = ''; analogFilter = 'all';
      render();
    });

    el('#vBadFilter', view).addEventListener('click', function () {
      verifyOnlyBad = !verifyOnlyBad;
      render();
    });

    el('#vForm', view).addEventListener('submit', function (e) {
      e.preventDefault();
      var rec = {
        id: uid(),
        date: el('#vDate', view).value,
        call: el('#vCall', view).value,
        note: el('#vNote', view).value.trim()
      };
      if (!rec.date) { toast('날짜를 넣어 주세요.'); return; }
      var arr = verifyList();
      arr.push(rec);
      S.set(VERIFY_KEY, arr);
      render();
      toast('판단을 남겼습니다. 30거래일 뒤에 채점됩니다.');
    });

    on(view, 'click', '[data-vdel]', function (e, t) {
      var id = t.getAttribute('data-vdel');
      confirmBox({ title: '이 판단을 지울까요?', body: '지운 기록은 되돌릴 수 없습니다.', ok: '지운다' }, function () {
        S.set(VERIFY_KEY, verifyList().filter(function (r) { return r.id !== id; }));
        render();
        toast('지웠습니다.');
      });
    });

    /* 검증 → 일지: 그 매매를 일지에서 강조해 보여 준다(두 섹션이 서로 이어짐) */
    on(view, 'click', '[data-back]', function (e, t) {
      journalFocus = t.getAttribute('data-back');
      location.hash = '#/journal';
    });
  };

  /* ------------------------------------------------------------ 글 */
  V.readings = function (view) {
    var arts = Data.readings.articles;
    view.innerHTML =
      '<section class="hero"><div class="crumb"><a href="#/">홈</a> / 글</div>' +
        '<h1>글</h1><p>점수·사례·운용에 대해 남긴 글. 수치는 모두 이 사이트 자료에서 계산했습니다.</p>' +
        '<p class="byline">글 · Verdictjang</p></section>' +
      '<div class="read-grid">' + arts.map(function (a) {
        return '<a class="read-card" href="#/read/' + a.id + '">' +
          '<span class="tag">' + esc(a.tag) + ' · ' + F.day(a.date) + '</span>' +
          '<h3>' + esc(a.title) + '</h3><p>' + esc(a.summary) + '</p></a>';
      }).join('') + '</div>';
  };

  V.article = function (view, id) {
    var a = Data.readings.articles.filter(function (x) { return x.id === id; })[0];
    if (!a) { view.innerHTML = '<div class="empty">없는 글입니다. <a href="#/readings">글 목록으로</a></div>'; return; }
    view.innerHTML =
      '<article>' +
        '<section class="hero"><div class="crumb"><a href="#/">홈</a> / <a href="#/readings">글</a></div>' +
          '<h1>' + esc(a.title) + '</h1>' +
          '<p class="byline">글 · ' + esc(a.author) + ' · ' + F.day(a.date) + ' · ' + esc(a.tag) + '</p></section>' +
        '<div class="panel article-body">' + a.body.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>' +
        '<div class="row"><a class="btn ghost" href="#/readings">← 글 목록</a><a class="btn ghost" href="#/">홈</a></div>' +
      '</article>';
  };

  V.notFound = function (view) {
    view.innerHTML = '<div class="empty" style="padding:60px 10px">' +
      '<p>없는 주소입니다.</p><p><a class="btn ghost" href="#/">홈으로</a></p></div>';
  };

  /* 실전 탭(#/board)이 같은 목록을 읽도록 내보낸다 — 원칙의 정본은 판단일지 한 곳(2026-12-08). */
  V.principles = principles;

  w.Views = V;
})(window);
