/* 자료 불러오기와 조회 도구 */
(function (w) {
  'use strict';

  var D = {
    scores: null, crashes: null, crashesSox: null, analog: null, readings: null, ready: false
  };

  function getJSON(path) {
    return fetch(path, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(path + ' ' + r.status);
      return r.json();
    });
  }

  D.load = function () {
    return Promise.all([
      getJSON('data/scores.json'),
      getJSON('data/crashes.json'),
      getJSON('data/analog.json'),
      getJSON('data/readings.json'),
      getJSON('data/crashes_sox.json').catch(function () { return null; })
    ]).then(function (a) {
      D.scores = a[0]; D.crashes = a[1]; D.analog = a[2]; D.readings = a[3]; D.crashesSox = a[4];
      D.ready = true;
      return D;
    });
  };

  D.asOf = function () { return D.scores.as_of; };

  D.target = function (key) { return D.scores.targets[key]; };

  /* 그 날(또는 그 전 마지막 거래일)의 점수·낙폭 */
  D.scoreOn = function (date) {
    var daily = D.scores.history.daily, weekly = D.scores.history.weekly;
    var best = null, exact = false;
    for (var i = 0; i < daily.length; i++) {
      if (daily[i][0] <= date) { best = daily[i]; exact = (daily[i][0] === date); } else break;
    }
    if (best) return { date: best[0], ndx: best[1], sox: best[2], ndxDd: best[3], soxDd: best[4], exact: exact, source: 'daily' };
    for (var j = 0; j < weekly.length; j++) {
      if (weekly[j][0] <= date) { best = weekly[j]; exact = (weekly[j][0] === date); } else break;
    }
    if (best) return { date: best[0], ndx: best[1], sox: best[2], ndxDd: null, soxDd: null, exact: exact, source: 'weekly' };
    return null;
  };

  /* 지수(^NDX) 종가·낙폭 — 그 날 또는 그 전 마지막 거래일 */
  D.indexOn = function (date) {
    var s = D.scores.index, best = null, exact = false;
    for (var i = 0; i < s.length; i++) {
      if (s[i][0] <= date) { best = s[i]; exact = (s[i][0] === date); } else break;
    }
    if (!best) return null;
    return { date: best[0], close: best[1], dd: best[2], exact: exact };
  };

  /* 자동 채점에 쓰는 ^NDX 종가 줄 — data/scores.json 의 5년 index 는 2026-11-27 에서 멈춰 있어,
     최근 1년 일봉(data/candles-index.json 의 ^NDX, 매일 갱신)을 뒤에 이어 붙여 쓴다.
     겹치는 날 값은 scores.json 을 그대로 두고(동일), 그 뒤 날짜만 덧붙인다. */
  D.gradeIndex = null;
  D.loadGrade = function () {
    if (D._gradeP) return D._gradeP;
    D._gradeP = getJSON('data/candles-index.json').then(function (ci) {
      var base = (D.scores && D.scores.index) ? D.scores.index : [];
      var ndx = (ci && ci.symbols && ci.symbols['^NDX']) ? ci.symbols['^NDX'] : [];
      var out = base.map(function (r) { return [r[0], r[1]]; });
      var lastDate = out.length ? out[out.length - 1][0] : '';
      var added = 0;
      for (var i = 0; i < ndx.length; i++) {
        var ds = ndx[i][0], close = ndx[i][4];
        if (!ds || typeof close !== 'number' || !isFinite(close)) continue;
        if (ds > lastDate) { out.push([ds, close]); added++; }
      }
      if (added) {
        out.sort(function (a, b) { return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0); });
        D.gradeIndex = out;
      }
      return { added: added, last: out.length ? out[out.length - 1][0] : null };
    }).catch(function () { return null; });
    return D._gradeP;
  };

  /* 거시·수급 숫자 — data/macro.json. 매수 지표엔 디램 현물가, 증시 탭엔 VKOSPI·예탁금·신용잔고.
     두 화면이 함께 읽는다. 탭을 열 때마다 새 파일을 확인하고(캐시 우회), 같은 화면을 다시 그릴 때는
     1분 안에 받은 값을 그대로 쓴다. 실패하면 마지막으로 받은 값을 두고, 한 번도 못 받았으면 null. */
  D.macro = null;
  D.macroAt = 0;
  D.loadMacro = function (force) {
    if (D._macroP) return D._macroP;
    var now = Date.now();
    if (!force && D.macro && now - D.macroAt < 60000) return Promise.resolve(D.macro);
    D._macroP = fetch('data/macro.json?t=' + now, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('data/macro.json ' + r.status);
      return r.json();
    }).then(function (j) {
      D.macro = j; D.macroAt = Date.now();
      return D.macro;
    }).catch(function () {
      D.macroAt = Date.now();   /* 실패해도 1분 안에는 다시 묻지 않는다 */
      return D.macro || null;
    }).then(function (v) { D._macroP = null; return v; });
    return D._macroP;
  };

  /* 국내 수급 — data/flows.json. 증시 탭 '국내 수급'(외국인·개인·기관계 순매수, 코스피|코스닥 × 일간|주간|월간).
     tools/macro_update.py 가 macro.json 과 함께 만든다. 탭을 열 때마다 새 파일을 확인하고(캐시 우회),
     같은 화면을 다시 그릴 때는 1분 안에 받은 값을 그대로 쓴다. 실패하면 마지막으로 받은 값(없으면 null). */
  D.flows = null;
  D.flowsAt = 0;
  D.loadFlows = function (force) {
    if (D._flowsP) return D._flowsP;
    var now = Date.now();
    if (!force && D.flows && now - D.flowsAt < 60000) return Promise.resolve(D.flows);
    D._flowsP = fetch('data/flows.json?t=' + now, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('data/flows.json ' + r.status);
      return r.json();
    }).then(function (j) {
      D.flows = j; D.flowsAt = Date.now();
      return D.flows;
    }).catch(function () {
      D.flowsAt = Date.now();   /* 실패해도 1분 안에는 다시 묻지 않는다 */
      return D.flows || null;
    }).then(function (v) { D._flowsP = null; return v; });
    return D._flowsP;
  };

  /* 지수 기준 n거래일 뒤 수익률(%). 그 날이 없으면 null */
  D.indexForward = function (date, n) {
    var s = D.gradeIndex || D.scores.index;
    var i0 = -1, i1 = -1;
    for (var i = 0; i < s.length; i++) if (s[i][0] <= date) i0 = i;
    if (i0 < 0) return null;
    i1 = i0 + n;
    if (i1 >= s.length) return null;
    return {
      from: s[i0][0], to: s[i1][0],
      start: s[i0][1], end: s[i1][1],
      ret: Math.round(((s[i1][1] / s[i0][1]) - 1) * 10000) / 100
    };
  };

  /* '지금' 지표 — 나스닥(^NDX) 기준 */
  D.now = function () { return D.crashes.now; };

  /* 폭락 자료 한 벌 — 대상에 따라 나스닥(6사례·^NDX) / 반도체(8사례·SOX).
     화면은 이 함수만 거쳐 대상을 바꾸므로, 두 벌의 틀(표·카드·차트)이 같다. */
  D.crashSet = function (t) {
    if (t === 'sox' && D.crashesSox) return D.crashesSox;
    return D.crashes;
  };

  /* 지금 지표 — 대상별(나스닥 ^NDX / 반도체 ^SOX). 필드 이름은 두 벌이 같다. */
  D.nowFor = function (t) {
    if (t === 'sox' && D.crashesSox) {
      var n = D.crashesSox.now, m = D.crashesSox.cur_metrics || {};
      return {
        as_of: n.as_of, source: '야후 ^SOX 일봉 종가', index: 'SOX', close: n.close,
        dd: n.dd_now, peak_date: n.peak, peak_close: n.peak_close,
        trough: n.trough, trough_close: n.trough_close,
        dd_trough: n.dd, days_since_trough: n.days_since_trough, months: n.months_since_peak,
        above_trough: n.above_trough,
        offset: n.days_since_peak || (n.lastI - n.peakI),
        gap: m.gap, rsi: m.rsi, vix: m.vix,
        vix_ratio: m.vix_ratio, vix_pct: m.vix_pct,
        window_note: '^SOX 일봉 종가(야후 파이낸스)로 계산했습니다. 고점 ' + n.peak + ' → ' + n.as_of + '까지 ' +
          (n.lastI - n.peakI) + '거래일 · 저점 ' + n.trough + '(고점 대비 ' + (n.dd) + '%)'
      };
    }
    return D.crashes.now;
  };

  /* 2단계 업황·금리 브레이크 — 반도체에만 있다(나스닥은 null) */
  D.brake = function (t) {
    return (t === 'sox' && D.crashesSox) ? D.crashesSox.brake : null;
  };

  /* 90점 단독 vs 2단계 필터 백테스트 — 반도체에만 */
  D.backtest = function (t) {
    return (t === 'sox' && D.crashesSox) ? D.crashesSox.backtest : null;
  };

  D.caseById = function (id) {
    var sets = [D.crashes.cases, (D.crashesSox && D.crashesSox.cases) || []];
    for (var s = 0; s < sets.length; s++) {
      for (var i = 0; i < sets[s].length; i++) if (sets[s][i].id === id) return sets[s][i];
    }
    return null;
  };

  /* 그 사례가 어느 벌(나스닥/반도체)인지 — 상세 페이지의 이전·다음·목록 주소가 이걸 따른다 */
  D.caseSet = function (id) {
    if (D.crashesSox) {
      for (var i = 0; i < D.crashesSox.cases.length; i++) if (D.crashesSox.cases[i].id === id) return D.crashesSox;
    }
    return D.crashes;
  };
  D.caseTarget = function (id) { return D.caseSet(id) === D.crashesSox ? 'sox' : 'ndx'; };

  /* 지금 낙폭과 가장 닮은 사례(전 사례 중 거리 최소) */
  D.closestCase = function () {
    var cases = D.crashes.cases.filter(function (c) { return c.now_match; });
    if (!cases.length) return null;
    cases.sort(function (a, b) { return a.now_match.distance - b.now_match.distance; });
    return cases[0];
  };

  /* 낙폭 하나로 사례별 '가장 닮은 날' (검증 기록 산점도용) */
  D.analogNear = function (dd, n) {
    var pts = D.analog.points, out = [];
    for (var i = 0; i < pts.length; i++) {
      if (pts[i][3] === null || pts[i][3] === undefined) continue;
      out.push({ id: pts[i][0], day: pts[i][1], dd: pts[i][2], fwd30: pts[i][3], fwd90: pts[i][4], fwd180: pts[i][5], dist: Math.abs(pts[i][2] - dd) });
    }
    out.sort(function (a, b) { return a.dist - b.dist; });
    if (n) out = out.slice(0, n);
    return out;
  };

  D.caseName = function (id) {
    var c = D.caseById(id);
    return c ? c.short + ' ' + c.name : id;
  };

  D.caseColor = function (id) {
    var c = D.caseById(id);
    return c ? c.color : '#6a9ae0';
  };

  w.Data = D;
})(window);
