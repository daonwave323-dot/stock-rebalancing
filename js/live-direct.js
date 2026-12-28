/* 시세 직접 조회 — 브라우저가 시세를 직접 받아 화면을 갱신한다.
 *
 * 왜 있나(2026-12-09)
 *  · 지금까지는 GitHub Actions 가 5분마다 data/live.json 을 만들어 커밋했다. 그런데 깃허브가
 *    그 5분 스케줄을 지키지 않고 한 시간에 한 번쯤만 돌려서, 파일이 최대 한 시간씩 낡았다.
 *    (12-09 확인: 최근 실행 243건 모두 성공, 간격 중앙값 58.8분)
 *  · 그래서 화면이 열릴 때·3분마다·탭으로 돌아올 때 브라우저가 직접 시세를 받아 온다.
 *  · data/live.json 은 **폴백으로 그대로 둔다**. 직접 조회가 실패하면 파일 값이 그대로 보인다.
 *
 * 원칙
 *  · 값을 지어내지 않는다. 받은 칸만 바꾸고, 못 받은 칸은 파일 값을 그대로 둔다.
 *  · 지연을 숨기지 않는다. 무료 공개 시세라 미국 주식·지수는 15분, 한국 주식은 20분 지연이다
 *    (코스피·코스닥 지수와 원/달러 환율은 실시간). 화면 띠에 그대로 적는다.
 *  · 점수(여섯 지표)는 다시 계산하지 않는다. 점수는 live.json 이 계산해 둔 값이고, 여기서 바꾸는 것은
 *    '가격'이다. 점수 기준일은 파일에 적힌 그대로다.
 *  · localStorage 키를 새로 만들지 않는다(브라우저에 아무것도 저장하지 않는다).
 *
 * 어디로 물어보나 — CORS(사이트 간 요청) 허용을 실제 응답 헤더로 확인한 곳만 쓴다(2026-12-09)
 *  · TradingView scanner (https://scanner.tradingview.com/global/scan) — POST 하나로 여러 종목.
 *    Access-Control-Allow-Origin 이 요청한 Origin 을 그대로 돌려준다. 키가 필요 없다.  ← 씀
 *  · Yahoo query1/2 — 200 은 오지만 Access-Control-Allow-Origin 헤더가 없다 → 브라우저에서 못 씀.
 *  · 네이버(m.stock.naver.com)·다음(finance.daum.net) — 403 "Invalid CORS request" → 못 씀.
 *  · Stooq CSV — 경로가 404 → 못 씀.
 *  · Frankfurter(api.frankfurter.dev) — 허용되지만 하루 한 번 값이라 환율 예비용으로만 둔다.
 */
(function (w) {
  'use strict';

  var SCAN = 'https://scanner.tradingview.com/global/scan';
  var NAVER_PROXY = 'https://sr-naver-proxy.sibssae101.workers.dev/quote';
  var EVERY_MS = 60 * 1000;       /* 1분 — 네이버 실시간 프록시(캐시 10초) */
  var RETRY_MS = 45 * 1000;       /* 실패하면 45초 뒤 한 번 더(성공하면 원래 간격) */
  var TIMEOUT_MS = 9000;
  var COLS = ['name', 'close', 'change', 'change_abs', 'update_mode', 'current_session',
    'postmarket_close', 'postmarket_change', 'premarket_close', 'premarket_change',
    'volume', 'currency', 'exchange'];

  /* 미국 종목 → 네이버 reutersCode (2026-12-28 64/64 확인) */
  var NAVER_US = {"TSM":"TSM","CRM":"CRM","DIS":"DIS","BA":"BA","JPM":"JPM","XOM":"XOM","LLY":"LLY","UNH":"UNH","SPY":"SPY","VOO":"VOO","VTI":"VTI","IWM":"IWM","DIA":"DIA","QLD":"QLD","TMF":"TMF","GLD":"GLD","SLV":"SLV","USO":"USO","VXX":"VXX","TQQQ":"TQQQ.O","NVDA":"NVDA.O","AMD":"AMD.O","MU":"MU.O","AVGO":"AVGO.O","INTC":"INTC.O","ASML":"ASML.O","AMAT":"AMAT.O","LRCX":"LRCX.O","KLAC":"KLAC.O","ARM":"ARM.O","SMCI":"SMCI.O","MRVL":"MRVL.O","QCOM":"QCOM.O","TSLA":"TSLA.O","AAPL":"AAPL.O","MSFT":"MSFT.O","GOOGL":"GOOGL.O","AMZN":"AMZN.O","META":"META.O","NFLX":"NFLX.O","ADBE":"ADBE.O","PLTR":"PLTR.O","COIN":"COIN.O","MSTR":"MSTR.O","HOOD":"HOOD.O","RKLB":"RKLB.O","ASTS":"ASTS.O","SOFI":"SOFI.O","QQQ":"QQQ.O","SOXX":"SOXX.O","SQQQ":"SQQQ.O","TLT":"TLT.O","SMH":"SMH.O","ANT":"ANT.O","SOXL":"SOXL.K","ORCL":"ORCL.K","IONQ":"IONQ.K","ACHR":"ACHR.K","UBER":"UBER.K","SOXS":"SOXS.K","TECL":"TECL.K","SPXL":"SPXL.K","UPRO":"UPRO.K","ARKK":"ARKK.K"};

  /* 화면이 쓰는 이름 → TradingView 심볼 후보(왼쪽부터 시도, 응답에 있는 것만 쓴다) */
  var MAP = {
    'TQQQ': ['NASDAQ:TQQQ'],
    'SOXL': ['AMEX:SOXL'],
    '^NDX': ['NASDAQ:NDX'],
    '^VIX': ['CBOE:VIX'],
    'QQQ': ['NASDAQ:QQQ'],
    'SPY': ['AMEX:SPY'],
    'DIA': ['AMEX:DIA'],
    'IWM': ['AMEX:IWM'],
    'SOXX': ['NASDAQ:SOXX'],
    'GLD': ['AMEX:GLD'],
    'SLV': ['AMEX:SLV'],
    'KOSPI': ['KRX:KOSPI'],
    'KOSDAQ': ['KRX:KOSDAQ'],
    'USDKRW': ['FX_IDC:USDKRW']
  };

  var DELAY_US = 15;   /* 분 — 미국 주식·지수(무료 값) */
  var DELAY_KR = 20;   /* 분 — 한국 주식(지수는 실시간) */

  var LAST = null;      /* 마지막으로 성공한 직접 조회 {ok, at, atKst, quotes:{}} */
  var BUSY = false;
  var RETRYING = false;
  var TIMER = null;
  var STARTED = false;

  /* ---------------------------------------------------------------- 작은 도구 */

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /* KST 표기 'MM-DD HH:MM' — 서버가 주는 updatedAtKst 와 같은 모양 */
  function kstStamp(ms) {
    var t = new Date(ms + 9 * 3600 * 1000);
    return pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()) + ' ' +
      pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes());
  }

  function iso(ms) { return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z'); }

  function num(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'string') v = v.replace(/,/g, '').trim();
    if (v === '' || isNaN(v)) return null;
    return Number(v);
  }

  function fetchNaver() {
    var doc = (w.Live && w.Live.data) ? w.Live.data() : null;
    var krCodes = [], krMap = {};
    if (doc && doc.kr && doc.kr.symbols) {
      doc.kr.symbols.forEach(function (s) {
        var m = /^(\d{6})\.(KS|KQ)$/.exec(String(s).toUpperCase());
        if (m) { krCodes.push(m[1]); krMap[m[1]] = m[1] + '.' + m[2]; }
      });
    }
    var usCodes = [];
    var symKeys = doc && doc.symbols ? Object.keys(doc.symbols) : [];
    Object.keys(NAVER_US).forEach(function (k) {
      if (!symKeys.length || (doc.symbols && doc.symbols[k])) usCodes.push(NAVER_US[k]);
    });
    var url = NAVER_PROXY + '?idx=KOSPI,KOSDAQ' +
      (krCodes.length ? '&kr=' + krCodes.join(',') : '') +
      (usCodes.length ? '&us=' + usCodes.join(',') : '');
    var ctl = (typeof w.AbortController === 'function') ? new w.AbortController() : null;
    var timer = null;
    var p = w.fetch(url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined });
    if (ctl) timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, TIMEOUT_MS);
    return p.then(function (r) {
      if (timer) clearTimeout(timer);
      if (!r.ok) throw new Error('Naver HTTP ' + r.status);
      return r.json();
    }).then(function (js) {
      if (!js || !js.ok) throw new Error('Naver proxy not ok');
      return { raw: js, krMap: krMap };
    }).catch(function (e) {
      if (timer) clearTimeout(timer);
      return null;
    });
  }

  function parseNaver(res) {
    var quotes = {};
    if (!res || !res.raw) return quotes;
    var js = res.raw, krMap = res.krMap || {};

    (js.idx || []).forEach(function (x) {
      var code = String(x.itemCode || '').toUpperCase();
      if (!code) return;
      var close = num(x.closePrice);
      var diff = num(x.compareToPreviousClosePrice);
      var chg = num(x.fluctuationsRatio);
      if (close === null) return;
      var open = String(x.marketStatus || '').toUpperCase() === 'OPEN';
      quotes[code] = {
        price: close, chgPct: chg, prevClose: diff !== null ? close - diff : null,
        close: close, regChg: chg,
        session: open ? 'regular' : 'closed',
        sessionLabel: open ? '정규장' : '장 마감',
        post: null, pre: null, volume: null,
        source: 'naver', delayMin: 0
      };
    });

    (js.kr || []).forEach(function (x) {
      var code = String(x.itemCode || '');
      var key = krMap[code] || (code + '.KS');
      var close = num(x.closePrice);
      var diff = num(x.compareToPreviousClosePrice);
      var chg = num(x.fluctuationsRatio);
      if (close === null) return;
      var open = String(x.marketStatus || '').toUpperCase() === 'OPEN';
      var om = x.overMarketPriceInfo || {};
      var sess = open ? 'regular' : 'closed';
      var label = open ? '정규장' : '장 마감';
      var price = close, priceChg = chg;
      if (!open && om.overMarketStatus === 'OPEN' && num(om.overPrice) !== null) {
        price = num(om.overPrice);
        priceChg = num(om.fluctuationsRatio) !== null ? num(om.fluctuationsRatio) : chg;
        sess = 'post'; label = '시간외';
      }
      quotes[key] = {
        price: price, chgPct: priceChg, prevClose: diff !== null ? close - diff : null,
        close: close, regChg: chg,
        session: sess, sessionLabel: label, post: num(om.overPrice), pre: null,
        volume: num(x.accumulatedTradingVolume),
        source: 'naver', delayMin: 0
      };
    });

    (js.us || []).forEach(function (x) {
      var key = String(x.symbolCode || '').toUpperCase();
      if (!key) return;
      var close = num(x.closePrice);
      var diff = num(x.compareToPreviousClosePrice);
      var chg = num(x.fluctuationsRatio);
      if (close === null) return;
      var open = String(x.marketStatus || '').toUpperCase() === 'OPEN';
      var om = x.overMarketPriceInfo || {};
      var t = String(om.tradingSessionType || '').toUpperCase();
      var omOpen = String(om.overMarketStatus || '').toUpperCase() === 'OPEN';
      var omPrice = num(om.overPrice);
      var omChg = num(om.fluctuationsRatio);
      var price = close, priceChg = chg, sess = open ? 'regular' : 'closed', label = open ? '정규장' : '장 마감';
      var pre = null, post = null;
      if (!open && omPrice !== null && (omOpen || t === 'PRE_MARKET' || t === 'AFTER_MARKET' || t === 'OVERNIGHT')) {
        price = omPrice;
        priceChg = omChg !== null ? omChg : chg;
        if (t === 'PRE_MARKET') { sess = 'pre'; label = '프리마켓'; pre = omPrice; }
        else if (t === 'OVERNIGHT') { sess = 'post'; label = '주간·야간'; post = omPrice; }
        else { sess = 'post'; label = '애프터마켓'; post = omPrice; }
      }
      quotes[key] = {
        price: price, chgPct: priceChg, prevClose: diff !== null ? close - diff : null,
        close: close, regChg: chg,
        session: sess, sessionLabel: label, post: post, pre: pre,
        volume: num(x.accumulatedTradingVolume),
        source: 'naver', delayMin: 0
      };
    });

    return quotes;
  }

  function httpPost(body) {
    var ctl = (typeof w.AbortController === 'function') ? new w.AbortController() : null;
    var timer = null;
    var p = w.fetch(SCAN, {
      method: 'POST',
      /* text/plain 으로 보낸다 — application/json 은 사전 요청(preflight)을 부르고, TradingView 는
         그 사전 요청에서 content-type 헤더를 허용하지 않아 브라우저가 막는다(2026-12-09 확인).
         text/plain 은 브라우저가 사전 요청 없이 보내는 형식이라 그대로 통과한다. */
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: ctl ? ctl.signal : undefined
    });
    if (ctl) timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, TIMEOUT_MS);
    return p.then(function (r) {
      if (timer) clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).catch(function (e) {
      if (timer) clearTimeout(timer);
      throw e;
    });
  }

  /* ---------------------------------------------------------------- 받아 오기 */

  /* live.json 에 담긴 종목까지 3분 조회에 얹는다 — 국장 개별 종목(005930.KS)과 미국 개별 종목(NVDA).
     파일에 있는 종목만 더한다. 파일에 없는 종목은 모른다(지어내지 않는다). */
  function extraMap() {
    var doc = (w.Live && w.Live.data) ? w.Live.data() : null;
    var out = {};
    if (!doc) return out;
    var kr = (doc.kr && doc.kr.symbols) || [];
    kr.forEach(function (s) {
      var m = /^(\d{6})\.(KS|KQ)$/.exec(String(s).toUpperCase());
      if (m) out[m[1] + '.' + m[2]] = ['KRX:' + m[1]];
    });
    Object.keys(doc.symbols || {}).forEach(function (k) {
      if (MAP[k] || /^\.?(\d{6})\.(KS|KQ)$/i.test(k) || /^\^/.test(k) || k === 'USDKRW') return;
      out[k] = ['NASDAQ:' + k, 'NYSE:' + k, 'AMEX:' + k, 'CBOE:' + k];
    });
    return out;
  }

  function allMap() {
    var m = {}, ex = extraMap();
    Object.keys(MAP).forEach(function (k) { m[k] = MAP[k]; });
    Object.keys(ex).forEach(function (k) { if (!m[k]) m[k] = ex[k]; });
    return m;
  }

  function candidates() {
    var out = [], seen = {};
    Object.keys(allMap()).forEach(function (k) {
      allMap()[k].forEach(function (t) { if (!seen[t]) { seen[t] = 1; out.push(t); } });
    });
    return out;
  }

  function parse(js) {
    var rows = (js && js.data) || [];
    var bySym = {};
    rows.forEach(function (row) {
      var q = {};
      COLS.forEach(function (c, i) { q[c] = row.d[i]; });
      bySym[String(row.s || '').toUpperCase()] = q;
    });

    var now = Date.now();
    var quotes = {};
    var ALL = allMap();
    Object.keys(ALL).forEach(function (key) {
      var got = null, used = null;
      for (var i = 0; i < ALL[key].length && !got; i++) {
        var r = bySym[ALL[key][i].toUpperCase()];
        if (r && num(r.close) !== null) { got = r; used = ALL[key][i]; }
      }
      if (!got) return;
      var close = num(got.close);
      var chg = num(got.change);
      var chgAbs = num(got.change_abs);
      var prev = (chgAbs !== null) ? close - chgAbs : null;
      var sess = String(got.current_session || '');
      var post = num(got.postmarket_close);
      var pre = num(got.premarket_close);
      var price = close, priceChg = chg, session = 'regular', label = '정규장';

      if (sess === 'pre' && pre !== null) {
        price = pre; priceChg = num(got.premarket_change); session = 'pre'; label = '프리마켓';
      } else if (sess === 'post' && post !== null) {
        price = post; priceChg = num(got.postmarket_change); session = 'post'; label = '애프터마켓';
      } else if (sess === 'out_of_session' && post !== null) {
        /* 막 마감한 직후 — 마지막 애프터마켓 체결가를 그대로 보여 준다 */
        price = post; priceChg = num(got.postmarket_change); session = 'post'; label = '애프터마켓';
      } else if (sess === 'market') {
        session = 'regular'; label = '정규장';
      } else if (sess === 'out_of_session') {
        session = 'closed'; label = '장 마감';
      }

      quotes[key] = {
        price: price, chgPct: priceChg, prevClose: prev, close: close, regChg: chg,
        session: session, sessionLabel: label, post: post, pre: pre, volume: num(got.volume),
        tvSymbol: used, updateMode: String(got.update_mode || ''), exchange: got.exchange
      };
    });

    return { at: now, quotes: quotes };
  }

  function tick(reason) {
    if (BUSY) return Promise.resolve(null);
    BUSY = true;
    var body = {
      symbols: { tickers: candidates() },
      columns: COLS
    };
    var pTv = httpPost(body).then(parse).catch(function () { return null; });
    var pNv = fetchNaver().then(parseNaver).catch(function () { return null; });
    return Promise.all([pTv, pNv]).then(function (res) {
      var tv = res[0], nv = res[1] || {};
      var merged = {};
      if (tv && tv.quotes) {
        Object.keys(tv.quotes).forEach(function (k) { merged[k] = tv.quotes[k]; });
      }
      var nvCount = 0;
      Object.keys(nv).forEach(function (k) { merged[k] = nv[k]; nvCount++; });
      var got = Object.keys(merged).length;
      if (!got) throw new Error('받은 종목이 없습니다');
      var now = Date.now();
      LAST = {
        ok: true, at: now, atKst: kstStamp(now), quotes: merged,
        count: got, naverCount: nvCount, naverOk: nvCount > 0,
        reason: reason || '', error: null
      };
      BUSY = false;
      if (w.Live && w.Live.apply) w.Live.apply();
      return LAST;
    }).catch(function (e) {
      BUSY = false;
      if (!LAST) LAST = { ok: false, at: null, atKst: null, quotes: {}, count: 0, naverCount: 0, naverOk: false, error: '' };
      LAST.ok = false;
      LAST.failedAt = Date.now();
      LAST.failedAtKst = kstStamp(Date.now());
      LAST.error = String((e && e.message) || e);
      /* 실패해도 화면 값은 그대로 둔다 — 파일 사본과 마지막으로 받은 값이 남아 있다. */
      if (w.Live && w.Live.apply) w.Live.apply();
      /* 한 번 실패했다고 1분을 기다리지 않는다 — 45초 뒤 한 번 더 시도한다 */
      if (STARTED && !RETRYING) {
        RETRYING = true;
        setTimeout(function () { RETRYING = false; tick('retry'); }, RETRY_MS);
      }
      return null;
    });
  }

  /* ---------------------------------------------------------------- live.json 위에 얹기
   * live.js 가 파일을 새로 받을 때마다(그리고 우리가 새 값을 받을 때마다) 부른다.
   * 받은 칸만 덮어쓰고, 못 받은 칸은 파일 값을 그대로 둔다. */
  function merge(doc) {
    if (!doc) return doc;
    var D = LAST;
    if (!D) return doc;   /* 한 번도 시도하지 않았으면 아무 것도 하지 않는다 */

    doc.direct = {
      ok: !!D.ok,
      at: D.at ? iso(D.at) : null,
      atKst: D.atKst || null,
      failedAt: D.failedAt ? iso(D.failedAt) : null,
      failedAtKst: D.failedAtKst || null,
      error: D.error || null,
      count: D.count || 0,
      naverCount: D.naverCount || 0,
      delayUsMin: D.naverOk ? 0 : DELAY_US,
      delayKrMin: D.naverOk ? 0 : DELAY_KR,
      source: D.naverOk ? '네이버 증권 실시간(Cloudflare 프록시) · 지수/환율 TradingView' : 'TradingView 공개 시세(scanner.tradingview.com)',
      note: D.naverOk
        ? '국장·미장 종목은 네이버 증권 실시간(0분 지연, 미장 주간·프리·애프터 포함)입니다. 점수는 live.json 계산값 그대로입니다.'
        : ('미국 주식·지수는 ' + DELAY_US + '분, 한국 주식은 ' + DELAY_KR + '분 지연된 값입니다. ' +
          '코스피·코스닥 지수와 원/달러 환율은 실시간입니다. 점수는 live.json 계산값 그대로입니다.')
    };
    if (!D.ok || !D.quotes) return doc;   /* 값은 지난 성공분을 그대로 쓴다(파일 위에 이미 얹혀 있다) */

    var at = iso(D.at), st = D.atKst;
    var q = D.quotes;

    /* ① 머리말 칩·점수에 쓰는 심볼 */
    ['TQQQ', 'SOXL', '^NDX', '^VIX'].forEach(function (key) {
      var s = doc.symbols && doc.symbols[key], r = q[key];
      if (!s || !r) return;
      s.last = r.price;
      s.lastTime = at;
      s.lastTimeKst = st;
      s.changePct = r.chgPct;
      s.previousClose = r.prevClose;
      if (r.session !== 'regular' && r.regChg !== null) s.regularChangePct = r.regChg;
      s.session = r.session;
      s.sessionLabel = r.sessionLabel;
      s.sessionPrice = r.price;
      s.sessionChangePct = r.chgPct;
      s.sessionTime = at;
      s.sessionTimeLocal = st;
      s.sessionTimeEt = null;   /* 직접 조회는 동부 시각을 주지 않는다 — 지어내지 않는다 */
      if (r.volume !== null) s.volume = r.volume;
      s.direct = true;
      s.directAtKst = st;
    });

    /* ② 증시 탭 '주요 지수' 카드(미국) — 원격값이 있는 칸만 */
    var us = (doc.indices && doc.indices.us) || [];
    us.forEach(function (e) {
      var r = q[e.key];
      if (!r) return;
      e.price = r.close;
      e.chg = r.regChg;
      e.prevClose = r.prevClose;
      e.at = at;
      e.session = r.session;
      e.sessionLabel = r.sessionLabel;
      if (r.session === 'pre' || r.session === 'post') {
        e.live = { session: r.session, label: r.sessionLabel, price: r.price, chg: r.chgPct, at: at };
      } else if (r.session === 'regular') {
        e.live = { session: 'regular', label: r.sessionLabel, price: r.price, chg: r.chgPct, at: at };
      } else {
        e.live = null;
      }
      e.direct = true;
      e.directAtKst = st;
    });
    /* 지수 판의 시각도 직접 받은 시각으로 — 증시 탭이 파일 시각을 보여 주면 갈린다 */
    if (doc.indices) doc.indices.asOf = at;

    /* ③ 국내 지수(코스피·코스닥) — 실시간 */
    var krIdx = (doc.kr && doc.kr.indexes) || {};    ['KOSPI', 'KOSDAQ'].forEach(function (key) {
      var x = krIdx[key], r = q[key];
      if (!x || !r) return;
      x.last = r.close;
      x.changePct = r.regChg;
      x.previousClose = r.prevClose;
      x.lastTime = at;
      x.lastTimeKst = st;
      x.regularClose = r.close;
      x.regularChangePct = r.regChg;
      x.regularCloseTime = at;
      x.regularCloseKst = st;
      x.session = (r.session === 'regular') ? 'regular' : 'closed';
      x.sessionLabel = (r.session === 'regular') ? '국장 정규장' : '국장 마감';
      x.source = 'tradingview(직접 조회)';
      x.direct = true;
    });
    if (doc.kr) {
      doc.kr.kst = st;
      if (q.KOSPI) {
        doc.kr.session = (q.KOSPI.session === 'regular') ? 'regular' : 'closed';
        doc.kr.sessionLabel = (q.KOSPI.session === 'regular') ? '국장 정규장' : '국장 마감';
      }
    }

    /* ④ 환율 */
    if (doc.fx && q.USDKRW) {
      doc.fx.usdkrw = q.USDKRW.close;
      doc.fx.time = at;
      doc.fx.source = 'tradingview(직접 조회)';
      doc.fx.direct = true;
    }

    /* ⑤ 국장 개별 종목·미국 개별 종목 — 파일의 같은 칸을 새 가격으로 덮는다.
       파일에 있는 칸만 바꾼다. 없는 종목을 새로 만들지 않는다. */
    var syms = doc.symbols || {};
    Object.keys(syms).forEach(function (k) {
      if (MAP[k]) return;                 /* TQQQ·^NDX 등은 위에서 이미 덮었다 */
      var r = q[k], e = syms[k];
      if (!r || !e || r.close === null) return;
      e.last = r.price;
      e.lastTime = at;
      e.lastTimeKst = st;
      e.changePct = r.chgPct;
      e.previousClose = r.prevClose;
      e.regularClose = r.close;
      e.regularChangePct = r.regChg;
      e.regularCloseTime = at;
      e.regularCloseKst = st;
      e.session = r.session;
      e.sessionLabel = r.sessionLabel;
      e.sessionPrice = r.price;
      e.sessionChangePct = r.chgPct;
      e.sessionKst = st;
      e.direct = true;
      e.directAtKst = st;
    });

    return doc;
  }

  /* ---------------------------------------------------------------- 시작 */

  function start() {
    if (STARTED) return;
    if (!w.Live || !w.Live.apply) { setTimeout(start, 300); return; }
    STARTED = true;
    tick('load');
    TIMER = setInterval(function () { tick('timer'); }, EVERY_MS);
    /* 탭으로 돌아오면 3분을 기다리지 않고 한 번 더 */
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') tick('visible');
    });
    /* 시계가 오래 멈춰 있던 기기(잠자기)에서 돌아오면 즉시 */
    w.addEventListener('focus', function () { tick('focus'); });
  }

  w.LiveDirect = {
    merge: merge,
    refresh: function (why) { return tick(why || 'manual'); },
    status: function () { return LAST; },
    intervalMs: EVERY_MS,
    symbols: MAP
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})(window);
