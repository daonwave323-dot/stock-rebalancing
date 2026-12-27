/* 매수 지표 탭 — 원본 앱 GaugeScreen(밸류게이지) 을 웹으로 옮긴 화면.
 *
 * 구성(위에서 아래로, 2026-11-28 무아 님 지시): 대상 칩·가격 → 기준 줄 → 밸류게이지 카드(머리 줄 오른쪽에
 * 정규장/프리마켓 동그라미 라디오, 프리마켓은 프리마켓 시간에만) → 매수 지표 입력·지표 추적(기본 접힘) →
 * 희귀도 설명 → 문턱 통계 → 육각 레이더 → 최근 한 달 두 차트 → 전체 흐름 → 폭락 비교(접힘).
 * 맨 아래 '지표 기록 · 버블 · 산식' 섹션은 2026-11-28 무아 님 지시로 화면에서 없앴다(자료 파일은 그대로).
 * 두 밸류게이지 차트는 최고 점수(빨간 점)와 오늘(초록 점)을 세로 점선·값 라벨로 찍는다.
 *
 * 계산은 원본 core/Singularity.kt 와 같은 식이다(가중치·경계·클램프 그대로). 값이 없는 지표는
 * 빼고 남은 가중치 합으로 나눈다. 과거 통계·일봉·주별 이력은 data/gauge.json 에 미리 계산해 두었다.
 */
(function (w) {
  'use strict';

  var V = w.Views;
  if (!V) return;

  /* 여섯 지표 — 원본 Singularity.INDICATORS 그대로 */
  var IND = [
    { key: 'dd', name: '고점 대비 낙폭', w: 0.30, min: 0, max: 95, step: 0.5, unit: '%' },
    { key: 'wrsi', name: '주간 RSI(14주)', w: 0.20, min: 10, max: 90, step: 0.5, unit: '' },
    { key: 'vixr', name: 'VIX / 50일 평균', w: 0.15, min: 0.5, max: 3, step: 0.01, unit: 'x' },
    { key: 'gap', name: '200일선 이격', w: 0.15, min: -95, max: 20, step: 0.5, unit: '%' },
    { key: 'drsi', name: '일간 RSI(14)', w: 0.10, min: 10, max: 90, step: 0.5, unit: '' },
    { key: 'vixp', name: '공포 백분위', w: 0.10, min: 0, max: 100, step: 1, unit: '' }
  ];
  var AXES = [['dd', '연중낙폭'], ['wrsi', '주간RSI'], ['drsi', '일간RSI'], ['vixr', 'VIX이격'], ['gap', '200일선'], ['vixp', '심리']];
  var SHORT = { dd: '낙폭', wrsi: '주간RSI', drsi: '일간RSI', vixr: 'VIX이격', gap: '200일선', vixp: '심리' };
  var BUY = 90;

  /* 라우터가 화면을 다시 그리면 #view 노드가 바뀐다 — 콜백 안에서는 잡아 둔 노드 대신 이걸 쓴다 */
  function liveView() { return document.getElementById('view'); }

  var ST = { target: 'ndx', mode: 'auto', manual: {}, open: {}, edited: false };
  /* 저장된 상태(대상·모드·수동값·펼친 섹션)는 이 화면에 처음 들어올 때 한 번만 읽는다.
     예전에는 ST.target 이 undefined 인지로 읽었는데 늘 'ndx' 라 한 번도 읽지 않았다(2026-11-28 고침) —
     그래서 입력 섹션을 펼친 채 새로고침하면 다시 접혔다. */
  var ST_LOADED = false;
  /* 화면 값 한 벌의 캐시 — 대상·기준(정규장/프리마켓)·모드(자동/수동)가 바뀌면 새로 만든다 */
  var CUR = { key: null, values: null };
  var crashScale = 'peak';
  /* 폭락 비교가 지금 어느 대상을 보는가 — 'ndx'(나스닥 ^NDX 6사례) / 'sox'(반도체 SOX 8사례).
     표·카드·겹쳐 보기·상세 페이지가 모두 이 한 값으로 자료 한 벌을 고른다(같은 틀, 다른 자료). */
  var CT = 'ndx';
  function cset(t, id) {
    if (id && w.Data && Data.caseTarget) return Data.crashSet(Data.caseTarget(id));
    return (w.Data && Data.crashSet) ? Data.crashSet(t) : Data.crashes;
  }
  function cnow(t) { return (w.Data && Data.nowFor) ? Data.nowFor(t) : Data.now(); }
  function cname(t) { return t === 'sox' ? '^SOX' : '^NDX'; }
  function tname(t) { return t === 'sox' ? '반도체 SOXL' : '나스닥 TQQQ'; }
  function cindexName(t) { return t === 'sox' ? 'SOX' : '나스닥100'; }
  /* '현재' 상세 주소 — 반도체는 #/gauge/crash/sox-now 로 따로 둔다(같은 틀, 다른 자료) */
  function nowId(t) { return t === 'sox' ? 'sox-now' : 'now'; }

  /* ------------------------------------------------------------ 계산(원본과 같은 식) */

  function clamp(x) { return isNaN(x) ? 0 : Math.max(0, Math.min(100, x)); }

  function convert(key, v, target) {
    if (key === 'dd') return clamp(v / (target === 'ndx' ? 12 : 20) * 100);
    if (key === 'wrsi') return clamp((70 - v) / 40 * 100);
    if (key === 'vixr') return clamp((v - 1) / 0.4 * 100);
    if (key === 'gap') return clamp(-v / 30 * 100);
    if (key === 'drsi') return clamp((50 - v) / 20 * 100);
    if (key === 'vixp') return clamp(v);
    return 0;
  }

  function scoreOf(values, target) {
    var ws = 0, sum = 0, rows = [];
    IND.forEach(function (spec) {
      var v = values[spec.key];
      var has = (v !== null && v !== undefined && !isNaN(v));
      var conv = has ? convert(spec.key, v, target) : null;
      if (has) { ws += spec.w; sum += conv * spec.w; }
      rows.push({
        key: spec.key, name: spec.name, w: spec.w, unit: spec.unit,
        value: has ? v : null, converted: conv, contribution: has ? conv * spec.w : null
      });
    });
    var raw = ws > 0 ? sum / ws : 0;
    return { raw: raw, score: Math.round(raw * 10) / 10, rows: rows, weightSum: ws, sum: sum };
  }

  /* 원본 Singularity.verdict — 경계 90·80·70·50, 문구 그대로 */
  function verdictOf(s) {
    if (s >= 90) return { label: '계획의 50% 투입', sub: '1년에 한 번 수준으로 오는 자리입니다', tone: 'good', level: 90 };
    if (s >= 80) return { label: '계획의 25% 투입', sub: '1차 진입 자리입니다', tone: 'blue', level: 80 };
    if (s >= 70) return { label: '계획의 25% 투입', sub: '바닥의 시작 구간입니다', tone: 'purple', level: 70 };
    if (s >= 50) return { label: '관망', sub: '조정은 맞지만 아직 아닙니다', tone: 'amber', level: 50 };
    return { label: '신규 매수 아님', sub: '아직 바닥 자리가 아닙니다', tone: 'grey', level: 0 };
  }

  function badgeOf(s) { return s >= BUY ? '매수' : (s >= 50 ? '관망' : '신규 매수 아님'); }

  /* ------------------------------------------------------------ 반도체 2단계 브레이크
   * 보고서 「특이점 점수는 폭락장에서 무엇을 말하는가」(2026-11-28) 결론 — 반도체는
   * 점수 하나로 바닥을 정하지 않는다. 90점은 매수 신호가 아니라 경보이고(+21거래일 +8.68% · 59.1%,
   * 전체 거래일 58.9%와 통계적으로 다르지 않음), 업황 사이클(SOX 고점 대비 −35~−53%, 8~14개월)과
   * 금리 방향을 함께 봐야 한다. 그래서 SOXL 에만 점수 위에 2단계 브레이크를 건다.
   * 조건 값은 data/crashes_sox.json 의 brake(실제 ^SOX 일봉에서 계산) — 지어낸 값이 없다. */
  function brakeOf(t) { return (w.Data && Data.brake) ? Data.brake(t) : null; }

  /* 2단계 시뮬레이션 — 수동 입력·지표 조정 때 SOX 낙폭/경과를 내가 넣은 값으로 환산해 본다.
     · SOX 낙폭 입력(O)이 있으면 그 값을 그대로, 없으면 SOXL 낙폭이 변한 비율만큼 SOX 낙폭을 비례 환산한다
       (기준: 확정 SOXL 낙폭 → 실제 SOX 낙폭). 단순 비례이고 실제 ^SOX 값이 아니다 — 화면에 '추정'으로 적는다.
     · 경과 개월은 값에서 유도할 수 없어 입력(기본 = 실제 값)으로 둔다.
     · 자동 모드로 돌리면 SIM.on 을 끄고 실제 SOX 확정값으로 돌아간다. */
  var SIM = { on: false, dd: null, months: null, real: false };
  function simReset() { SIM = { on: false, dd: null, months: null, real: false }; }

  /* 확정 SOXL 낙폭(자료값, %) — 비례 환산의 기준 */
  function soxBaseDd() {
    var T = (Data.scores && Data.scores.targets) ? Data.scores.targets.sox : null;
    if (!T || !T.rows) return null;
    for (var i = 0; i < T.rows.length; i++) {
      if (T.rows[i].key === 'dd' && T.rows[i].raw !== null && T.rows[i].raw !== undefined) return Math.abs(T.rows[i].raw);
    }
    return null;
  }

  function brakeState(t, values) {
    var b0 = brakeOf(t);
    if (!b0) return null;
    var o = { dd: b0.dd, months: b0.months, sim: false, real: b0, peak: null, close: null };
    if (SIM.on) {
      if (SIM.dd !== null && SIM.dd !== undefined && !isNaN(SIM.dd)) o.dd = -Math.abs(Number(SIM.dd));
      if (SIM.months !== null && SIM.months !== undefined && !isNaN(SIM.months)) o.months = Number(SIM.months);
      o.sim = true;
    } else if (!SIM.real && (ST.mode === 'manual' || ST.edited) && values && values.dd !== null && values.dd !== undefined) {
      var base = soxBaseDd();
      if (base && base > 0) { o.dd = -(Math.abs(b0.dd) * Math.abs(values.dd) / base); o.sim = true; }
    }
    o.band = (o.dd <= -35 && o.dd >= -53);
    o.dur_ok = (o.months >= 6);
    o.pass = o.band && o.dur_ok;
    return o;
  }

  /* 판정 — 90점을 넘어도 2단계가 안 갖춰지면 '매수' 대신 '경보'로 내린다 */
  function verdictFor(t, score, base, values) {
    var b = brakeState(t, values);
    if (!b) return base;
    if (score >= BUY && !b.pass) {
      return { label: '90점 돌파 · 경보', sub: '업황·금리 확인 전에는 매수가 아닙니다', tone: 'amber', level: 90 };
    }
    if (score >= BUY && b.pass) {
      return { label: base.label, sub: '2단계 조건 충족 — 그래도 90점은 경보에 가깝습니다', tone: base.tone, level: base.level };
    }
    return base;
  }

  function badgeFor(t, score, values) {
    var b = brakeState(t, values);
    if (b && score >= BUY && !b.pass) return '경보';
    return badgeOf(score);
  }

  /* 2단계 브레이크 블록 — 밸류게이지 카드 안, 다른 카드와 같은 g-sub·g-stat 틀을 쓴다 */
  function brakeHtml(t, values) {
    var b = brakeState(t, values);
    if (!b) return '';
    var n = cnow(t);
    var mark = function (ok) { return ok ? '<span class="badge good">충족</span>' : '<span class="badge amber">아직</span>'; };
    var estClose = (b.sim && n.peak_close > 0) ? n.peak_close * (1 + b.dd / 100) : n.close;
    return '<div class="g-brake" id="gBrake"' + (b.sim ? ' data-sim="1"' : '') + '>' +
      '<div class="g-sub" style="margin-top:10px">2단계 · 업황·금리 브레이크 ' + (b.pass ? '<span class="badge good">조건 충족</span>' : '<span class="badge amber">경보 유지</span>') +
        (b.sim ? ' <span class="badge blue">추정 · 내 입력값</span>' : '') + '</div>' +
      '<div class="g-stat">① SOX 고점 대비 낙폭 <b class="num">' + F.pct(b.dd, 1) + '</b> ' + mark(b.band) +
        ' · 바닥권 <b>−35~−53%</b> — 고점 ' + F.day(n.peak_date) + ' ' + F.fixed(n.peak_close, 2) + ' → ' +
        (b.sim ? '추정 ' : '지금 ') + F.fixed(estClose, 2) + '</div>' +
      '<div class="g-stat">② 하락 경과 <b class="num">' + F.num(b.months, 1) + '개월</b> ' + mark(b.dur_ok) +
        ' · 보고서 기준 <b>8~14개월</b> — 저점 ' + F.day(n.trough) + ' ' + F.fixed(n.trough_close, 2) + '(' + F.pct(n.dd_trough, 1) + ') · 저점 뒤 <b>' + F.int(n.days_since_trough) + '거래일</b>째</div>' +
      '<div class="g-stat">③ 금리·경보 — <b>반도체 90점은 매수 신호가 아닌 경보</b>입니다(+21거래일 평균 +8.68% · 승률 59.1%, 전체 거래일 58.9%와 유사). 금리 방향과 업황을 함께 보세요.</div>' +
      '<p class="note">' + (b.sim
        ? '내가 넣은 값으로 환산한 <b>추정</b>입니다(SOX 낙폭은 SOXL 낙폭이 변한 비율만큼 단순 비례). 실제 ^SOX 값이 아니며, 자동으로 돌리면 실제 값으로 돌아갑니다.'
        : '점수(여섯 지표)는 원강 님 앱 계산식 그대로입니다. 이 브레이크는 그 위에 얹어 90점을 넘어도 업황 자리가 아니면 판정을 "경보"로 내립니다. 두 조건은 ^SOX 일봉(1995~)에서 직접 계산했습니다 — 고점은 5년 최고 종가, 경과는 그 고점 날짜부터 오늘까지 거래일/21입니다.') + '</p>' +
    '</div>';
  }

  /* 백테스트 비교 — 희귀도·문턱 통계 뒤에 같은 표 틀(.tbl)로 붙는다 */
  function backtestHtml(t) {
    var bt = (w.Data && Data.backtest) ? Data.backtest(t) : null;
    if (!bt) return '';
    function row(name, cell, cls) {
      return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + name + '</td>' +
        '<td class="mono">' + cell.n + (cell.done !== null && cell.done !== undefined && cell.done !== cell.n ? '<div class="dim small">완결 ' + cell.done + '</div>' : '') + '</td>' +
        '<td class="mono ' + (cell.mean === null ? 'dim' : (cell.mean < 0 ? 'neg' : 'pos')) + '">' + (cell.mean === null ? '—' : F.pct(cell.mean, 2)) + '</td>' +
        '<td class="mono">' + (cell.win === null ? '—' : F.num(cell.win, 1) + '%') + '</td></tr>';
    }
    var A = bt.filterA['213'], B = bt.filterB['213'], P = bt.plain['213'], C = bt.plain['63'];
    var base = bt.all_days;
    var report = { n: 24, done: 22, mean: 8.68, win: 59.1 };   /* 보고서(2026-11-20 기준) 값 — 대조용 */
    return '<article class="panel" id="gBacktest">' +
      '<div class="g-sub">백테스트 — 90점 단독 vs 2단계 필터</div>' +
      '<div class="g-cap">SOXL 일별 점수 ' + F.day(bt.from) + '~' + F.day(bt.to) + ' · ' + F.int(bt.rows) + '거래일 · +21거래일 = 그 종가에서 21거래일 뒤 종가</div>' +
      '<div class="tbl-wrap"><table class="tbl wrap1" style="table-layout:fixed;width:100%"><colgroup><col style="width:40%"><col style="width:20%"><col style="width:22%"><col style="width:18%"></colgroup><thead><tr><th>구간</th><th>건수</th><th>+21일 평균</th><th>승률</th></tr></thead><tbody>' +
        row('90점 단독 <span class="dim small">— 보고서(2026-11-20)</span>', report) +
        row('90점 단독 <span class="dim small">— 이 사이트 재계산</span>', P) +
        row('필터 A · 90점 + SOX −35% 이상 하락', A, 'sum') +
        row('필터 B · 필터 A + 하락 6개월 이상', B, 'sum') +
        row('전체 거래일 <span class="dim small">— 아무 날이나 산 경우</span>', { n: base.n, done: base.n, mean: base.mean, win: base.win }) +
      '</tbody></table></div>' +
      '<p class="note">필터 A는 <b>' + A.n + '건</b>만 남습니다(완결 ' + A.done + '건) — 표본이 적어 <b>참고용</b>입니다. ' +
        '그래도 방향은 보입니다: 건수를 5분의 1로 줄이면서 +21거래일 평균 ' + F.pct(P.mean, 2) + ' → ' + F.pct(A.mean, 2) + ', 승률 ' + F.num(P.win, 1) + '% → ' + F.num(A.win, 1) + '%. ' +
        '+63거래일은 90점 단독 ' + F.pct(C.mean, 2) + '(' + C.done + '건) · 필터 A ' + F.pct(bt.filterA['63'].mean, 2) + '(' + bt.filterA['63'].done + '건)입니다.</p>' +
      '<p class="note">걸러진 자리: 필터 A가 남긴 날은 ' + (bt.filterA.dates || []).map(function (d) { return F.day(d); }).join(' · ') + ' — 모두 SOX가 고점 대비 35% 넘게 빠진 뒤였습니다. ' +
        '나머지 90점 돌파는 대부분 SOX 낙폰이 −35%에 못 미치는 업황 상승기였습니다(2014·2015·2016·2018·2024 등).</p>' +
      '<p class="note">' + esc(bt.rule) + ' 보고서 값(24건·+8.68%·59.1%)과 이 재계산(25건·' + F.pct(P.mean, 2) + '·' + F.num(P.win, 1) + '%)이 조금 다른 것은 자료 구간(2026-11-20 vs ' + F.day(bt.to) + ')과 조정 방식 차이입니다. 어느 쪽이든 <b>90점 단독은 전체 거래일과 큰 차이가 없습니다</b>.</p>' +
    '</article>';
  }

  function trim1(v) {
    var s = Number(v).toFixed(1);
    return s.replace(/\.0$/, '');
  }

  function fmtVal(key, v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    if (key === 'vixr') return Number(v).toFixed(2);
    if (key === 'dd') return '-' + Number(v).toFixed(1);
    return trim1(v);
  }

  function axesOf(values, target) {
    return AXES.map(function (a) {
      var raw = values[a[0]];
      return {
        key: a[0], name: a[1], raw: raw,
        score: (raw === null || raw === undefined || isNaN(raw)) ? null : convert(a[0], raw, target)
      };
    });
  }

  function shortNames(list) { return list.map(function (x) { return SHORT[x] || x; }).join('·'); }

  function contribText(result) {
    var rows = result.rows.filter(function (r) { return r.converted !== null; });
    if (!rows.length) return '지표 값을 받지 못했습니다';
    var max = Math.max.apply(null, rows.map(function (r) { return r.converted; }));
    var min = Math.min.apply(null, rows.map(function (r) { return r.converted; }));
    var strong = rows.filter(function (r) { return r.converted >= max - 0.5; }).map(function (r) { return SHORT[r.key]; });
    var weak = rows.filter(function (r) { return r.converted === min; }).map(function (r) { return SHORT[r.key]; });
    return '가장 강한 ' + strong.join('·') + ' ' + Math.round(max) + ' · 가장 약한 ' + weak.join('·') + ' ' + Math.round(min);
  }

  function stateHtml(axes, score) {
    var scored = axes.filter(function (a) { return a.score !== null; });
    var full = scored.filter(function (a) { return a.score >= 95; });
    var weak = null;
    scored.forEach(function (a) { if (!weak || a.score < weak.score) weak = a; });
    var above = score >= BUY;
    var verdict = score >= 90 ? '공포 우위' : (score >= 70 ? '중립' : '위험 선호');
    var cls = score >= 90 ? 'good' : (score >= 70 ? 'mid' : 'bad');
    var out = '<b>' + trim1(score) + '</b>점 · 만점 <b>' + full.length + '</b>축';
    if (full.length) out += '(' + shortNames(full.map(function (x) { return x.key; })) + ')';
    if (weak) out += ' · 최약 ' + SHORT[weak.key] + ' <b>' + Math.round(weak.score) + '</b>';
    out += ' · 문턱 <b>' + BUY + '</b> ' + (above ? '위' : '아래') + ' → <span class="' + cls + '">' + verdict + '</span>';
    return out;
  }

  /* ------------------------------------------------------------ 상태 */
  function loadState() {
    var s = S.get('gauge', {}) || {};
    ST.target = s.target === 'sox' ? 'sox' : 'ndx';
    ST.mode = s.mode === 'manual' ? 'manual' : 'auto';
    ST.manual = s.manual || {};
    ST.open = s.open || {};
    CUR = { key: null, values: null };
  }
  function saveState() {
    S.set('gauge', { target: ST.target, mode: ST.mode, manual: ST.manual, open: ST.open });
  }

  /* 화면의 '지금' 값 — live.js 가 Data.scores 를 더 새 값으로 갈아 끼웠으면 그것을 따른다
     (홈과 매수 지표가 같은 날짜·같은 숫자를 쓰게). 통계·일봉은 gauge.json(원본 자산) 그대로. */
  function latest(t) {
    var T = Data.gauge.targets[t];
    var base = Data.gauge.as_of;
    /* 확정(종가) 값은 5분 파이프라인이 live.json 에 매일 새로 넣는다(마지막 완료 정규장).
       gauge.json 보다 새로우면 그것을 먼저 쓴다 — 화면마다 확정 날짜가 어긋나지 않게. */
    var c = (w.Basis && Basis.confirmed) ? Basis.confirmed(t) : null;
    if (c && c.asOf && base && c.asOf > base) {
      var cdet = Object.assign({}, T.detail);
      if (c.close !== null && c.close !== undefined) cdet.close = c.close;
      if (c.peak) cdet.peak = c.peak;
      if (c.ma200) cdet.ma200 = c.ma200;
      if (c.vix !== null && c.vix !== undefined) cdet.vix = c.vix;
      if (c.ma50_vix !== null && c.ma50_vix !== undefined) cdet.ma50_vix = c.ma50_vix;
      if (c.vix_samples) cdet.vix_samples = c.vix_samples;
      return { rows: c.rows, as_of: c.asOf, detail: cdet, score: c.score };
    }
    var sc = Data.scores && Data.scores.targets ? Data.scores.targets[t] : null;
    if (sc && sc.rows && sc.rows.length && sc.as_of && base && sc.as_of > base) {
      var det = sc.detail || T.detail;
      if (det && det.vix === undefined && T.detail) det = Object.assign({}, T.detail, det);
      return { rows: sc.rows, as_of: sc.as_of, detail: det, score: sc.score };
    }
    return { rows: T.rows, as_of: base, detail: T.detail, score: T.score };
  }

  function autoValues(t) {
    var src = latest(t), o = {};
    src.rows.forEach(function (r) {
      if (r.raw === null || r.raw === undefined) { o[r.key] = null; return; }
      o[r.key] = r.key === 'dd' ? Math.abs(r.raw) : r.raw;
    });
    return o;
  }

  /* 지금 화면이 쓰는 값 한 벌.
     · 수동 — 내가 넣은 값이 최우선(실시간·확정이 덮어쓰지 않는다).
     · 자동 + 프리마켓 — 지금 프리마켓 체결가로 다시 낸 여섯 지표(없으면 확정 종가).
     · 자동 + 정규장 — 장중(09:30~15:59 ET)에는 지금 정규장 체결가로 다시 낸 여섯 지표,
       장 밖에서는 마지막 확정 종가의 여섯 지표(무아 님 지시 2026-12-11). */
  function curValues(t, basis, pair) {
    var key = t + '|' + basis + '|' + ST.mode + '|' + (pair && pair.values ? 'live' : 'fix');
    if (CUR.key === key && CUR.values) return CUR.values;
    var v;
    if (ST.mode === 'manual' && ST.manual[t]) {
      v = autoValues(t);
      IND.forEach(function (spec) {
        var x = ST.manual[t][spec.key];
        if (x !== null && x !== undefined && !isNaN(x)) v[spec.key] = Number(x);
      });
    } else if (pair && pair.values) {
      v = {};
      IND.forEach(function (spec) {
        var x = pair.values[spec.key];
        v[spec.key] = (x === null || x === undefined || isNaN(x)) ? null : Number(x);
      });
    } else {
      v = autoValues(t);
    }
    CUR = { key: key, values: v };
    return v;
  }

  /* 기준별 '지금 값' 한 벌 — 정규장은 장중에만 지금 체결가를 쓴다.
     · 프리마켓 — 20초 갱신(FRESH) → live.json 이 계산해 둔 지금 값 → live.json 시세로 다시 낸 값
     · 정규장 — 장중(09:30~15:59 ET)이 아니면 null(직전 확정 종가). live.json 값은 그 값이
       정규장 중에 계산된 것(scoreLiveBasis=regular)일 때만 쓴다 — 프리마켓에 만든 값을 정규장으로
       부르지 않기 위해서다. */
  function livePairFor(t) {
    return (w.Basis && Basis.liveFor) ? Basis.liveFor(t) : null;
  }

  function regularLivePair(t) {
    if (ST.mode === 'manual' || !w.Basis || !Basis.liveFor) return null;
    if (marketClock().session !== 'regular') return null;
    var p = Basis.liveFor(t);
    if (!p) return null;
    if (p.file) {
      var m = Basis.meta ? Basis.meta(t) : null;
      if (!m || m.basis !== 'regular') return null;
    }
    return p;
  }

  function valuesRef(t) {
    var basis = w.Basis ? Basis.get() : 'close';
    var pair = basis === 'live' ? livePairFor(t) : (basis === 'close' ? regularLivePair(t) : null);
    return curValues(t, basis, pair);
  }

  function dropValues() { CUR = { key: null, values: null }; }

  /* 점수·막대·판정 문구·레이더·기여도·오늘 선이 모두 이 한 벌에서 나온다(값을 섞지 않는다).
     반올림 규칙은 홈과 같다 — live.json 이 계산해 둔 점수(확정 score / 추정 scoreLive)를 먼저 쓰고,
     없거나 손으로 만졌을 때만 여기서 다시 낸다. */
  function snapshot(t) {
    var L = latest(t);
    var basis = w.Basis ? Basis.get() : 'close';
    /* 장중 정규장 기준이면 큰 점수도 지금 체결가로 낸다(프리마켓이 아니면 정규장 고정) */
    var pair = (basis === 'live' && w.Basis && Basis.liveFor) ? Basis.liveFor(t)
      : (basis === 'close' ? regularLivePair(t) : null);
    var values = curValues(t, basis, pair);
    var calc = scoreOf(values, t);
    var shown;
    if (ST.mode === 'manual' || ST.edited) {
      shown = calc.score;
    } else if (pair && pair.score !== null && pair.score !== undefined) {
      shown = pair.score;
    } else if (pair) {
      /* live.json 에 실시간 점수가 없어도(장 마감 등) 화면의 여섯 값으로 같은 식으로 낸다 —
         값·레이더만 바뀌고 점수가 확정 종가에 머무는 어긋남을 만들지 않는다(홈과 같은 식) */
      shown = calc.score;
    } else if (L.score !== null && L.score !== undefined) {
      shown = L.score;
    } else {
      shown = calc.score;
    }
    var result = { raw: calc.raw, score: shown, rows: calc.rows, weightSum: calc.weightSum, sum: calc.sum };
    return {
      t: t, L: L, basis: basis, pair: pair, values: values, result: result,
      verdict: verdictOf(shown), axes: axesOf(values, t), manual: ST.mode === 'manual'
    };
  }

  /* live.json 의 지표 추적용 정보 — 점수·값·시각·세션·화면 갱신 시각 */
  function liveInfo(t) {
    if (!w.Basis || !Basis.meta) return null;
    return Basis.meta(t);
  }

  function etPart(meta) {
    if (!meta) return '';
    return (meta.atEt || '') + (meta.sessionLabel ? ' · ' + meta.sessionLabel : '') +
      (meta.fresh ? ' · 20초 갱신' : '');
  }

  /* 가격 — 고른 모드·기준에 따라 확정 종가 / 실시간 체결가 / 지표에서 역산한 값.
     역산은 낙폭(price = 5년 최고 × (1 − dd/100))과 200일선 이격(price = 200일선 × (1 + gap/100))
     두 지표에서만 된다(RSI·VIX는 과거 시계열이 있어야 해서 가격으로 되돌릴 수 없다).
     둘 다 유효할 때는 마지막으로 손댄 지표를 기준으로 삼는다(ST.priceSrc). */
  function priceInfo(snap) {
    var T = Data.gauge.targets[snap.t];
    var d = (snap.L && snap.L.detail) || T.detail || {};
    var v = snap.values || {};
    var peak = Number(d.peak), ma200 = Number(d.ma200);
    var dd = v.dd, gap = v.gap;
    var pDd = (peak > 0 && dd !== null && dd !== undefined && !isNaN(dd)) ? peak * (1 - Math.abs(dd) / 100) : null;
    var pGap = (ma200 > 0 && gap !== null && gap !== undefined && !isNaN(gap)) ? ma200 * (1 + gap / 100) : null;
    var src = (ST.priceSrc && ST.priceSrc.t === snap.t) ? ST.priceSrc.key : null;
    var touched = snap.manual || ST.edited || !!src;
    var px = null, kind = 'close';
    if (touched) {
      if (src === 'gap' && pGap) { px = pGap; kind = 'gap'; }
      else if (src === 'dd' && pDd) { px = pDd; kind = 'dd'; }
      else if (src === 'price' && ST.priceVal) { px = ST.priceVal; kind = 'price'; }
      else if (pDd) { px = pDd; kind = 'dd'; }
      else if (pGap) { px = pGap; kind = 'gap'; }
      else if (ST.priceVal) { px = ST.priceVal; kind = 'price'; }
      else { px = Number(d.close); kind = 'close'; }
    } else if (snap.pair && snap.pair.price) {
      px = Number(snap.pair.price); kind = 'live';
    } else {
      px = Number(d.close); kind = 'close';
    }
    var tag = (kind === 'live')
      ? (snap.basis === 'live' ? '프리마켓 체결' : '정규장 체결')
      : { dd: '역산 · 낙폭', gap: '역산 · 200일선', price: '직접 입력', close: '확정 종가' }[kind];
    var cls = { dd: 'amber', gap: 'amber', price: 'blue', live: 'live', close: 'grey' }[kind];
    return { price: px, kind: kind, tag: tag, badgeCls: cls, ddPrice: pDd, gapPrice: pGap, peak: peak, ma200: ma200, close: Number(d.close) };
  }

  function priceNoteHtml(snap, info) {
    var v = snap.values || {};
    var ddTxt = (v.dd === null || v.dd === undefined) ? '—' : F.signed(-Math.abs(v.dd), 1) + '%';
    var gapTxt = (v.gap === null || v.gap === undefined) ? '—' : F.signed(v.gap, 1) + '%';
    var head;
    if (info.kind === 'dd') {
      head = '가격은 낙폭 ' + ddTxt + '에서 역산' +
        (info.gapPrice ? ' · 200일선 이격 ' + gapTxt + '로 세우면 $' + F.fixed(info.gapPrice, 2) : '');
    } else if (info.kind === 'gap') {
      head = '가격은 200일선 이격 ' + gapTxt + '에서 역산' +
        (info.ddPrice ? ' · 낙폭 ' + ddTxt + '로 세우면 $' + F.fixed(info.ddPrice, 2) : '');
    } else if (info.kind === 'price') {
      head = '내가 넣은 가격' + (info.ddPrice ? ' · 낙폭 ' + ddTxt : '') + (info.gapPrice ? ' · 200일선 이격 ' + gapTxt : '');
    } else if (info.kind === 'live') {
      var word = snap.basis === 'live' ? '프리마켓' : '정규장';
      head = snap.pair && snap.pair.fresh
        ? word + ' 체결가 · 20초마다(' + glRouteName(snap.pair.route) + ')'
        : word + ' 체결가 · 5분마다 data/live.json 이 갱신';
    } else {
      head = '확정 종가 · ' + F.day(snap.L.as_of);
    }
    var tail = info.kind === 'close' ? ''
      : ' · 확정 종가 $' + F.fixed(info.close, 2) + (snap.L.as_of ? '(' + F.day(snap.L.as_of) + ')' : '');
    var cant = ST.edited || snap.manual
      ? '<br><span class="g-noinv">가격 역산은 낙폭·200일선 이격 두 지표에서만 됩니다(RSI·VIX는 과거 시계열이 필요해 가격으로 되돌릴 수 없습니다).</span>'
      : '';
    return esc(head + tail) + cant;
  }

  function duoHtml(snap, meta) {
    var L = snap.L;
    /* '지금 화면' 표시 — 정규장 기준이라도 장중에 큰 점수가 지금 체결가면 실시간 쪽이 지금 화면이다 */
    var onLive = !snap.manual && (snap.basis === 'live' || (snap.basis === 'close' && !!snap.pair));
    var onClose = !snap.manual && snap.basis === 'close' && !snap.pair;
    var out = '<span class="pair ' + (onClose ? 'on' : '') + '">' +
      '<span>확정</span><b>' + (L.score === null || L.score === undefined ? '—' : trim1(L.score)) + '</b>' +
      '<i>' + F.day(L.as_of) + ' 종가' + (onClose ? ' · 지금 화면' : '') + '</i></span>';
    if (meta) {
      /* 실시간 점수는 live.json 이 계산해 둔 값이 우선, 없으면 지금 화면의 여섯 값으로 낸 점수 */
      var liveSc = (meta.score === null || meta.score === undefined)
        ? (snap.manual ? null : (snap.pair ? snap.result.score : null))
        : meta.score;
      out += '<span class="pair ' + (onLive ? 'on' : '') + '">' +
        '<span>실시간(추정)</span><b>' + (liveSc === null || liveSc === undefined ? '—' : trim1(liveSc)) + '</b>' +
        '<i>' + esc(etPart(meta) || '값 없음') + (onLive ? ' · 지금 화면' : '') + '</i></span>';
    }
    if (snap.manual) {
      out += '<span class="pair on"><span>직접 입력</span><b>' + trim1(snap.result.score) + '</b><i>내가 넣은 값 · 지금 화면</i></span>';
    }
    return '<div class="g-duo" id="gDuo">' + out + '</div>';
  }

  function srcNoteHtml(meta) {
    if (!meta) return 'data/live.json 을 아직 받지 못했습니다 — 확정 종가로만 계산합니다.';
    var stale = '';
    if (meta.ageMin !== null && meta.ageMin > 30) {
      stale = ' <span class="warn">· ' + meta.ageMin + '분째 그대로 — 자동 갱신이 멈췄을 수 있습니다</span>';
    }
    /* 20초 실시간 갱신으로 브라우저가 직접 받은 시세가 있으면 그 경로·시각을 먼저 적는다 */
    if (meta.fresh) {
      var line = '<b>실시간 시세</b> · ' + esc(glRouteName(meta.fresh.route)) + ' · ' + esc(meta.fresh.updatedKst || '') +
        ' KST · 20초마다 · 브라우저 재계산값(파이프라인 값과 다를 수 있습니다)';
      /* 파이프라인 파일이 오래됐을 때만 바탕 자료 시각을 덧붙인다 — 평소엔 한 줄로 둔다 */
      if (stale) line += '<br>바탕 data/live.json · 갱신 ' + esc(meta.updatedAtKst || '—') + ' KST' + stale;
      return line;
    }
    /* 브라우저 직접 조회(live-direct.js) — 파일은 한 시간에 한 번이라도 시세는 3분마다 새로 온다 */
    if (meta.direct && meta.direct.ok) {
      return '<b>시세</b> · 브라우저 직접 조회(TradingView) · ' + esc(meta.direct.atKst || '') + ' KST · 3분마다 · 미국 15분 지연<br>' +
        '바탕 data/live.json · 갱신 ' + esc(meta.updatedAtKst || '—') + ' KST — 점수·판정은 이 파일 계산값입니다.';
    }
    return 'data/live.json · 5분마다 갱신(GitHub Actions) · 마지막 갱신 ' + esc(meta.updatedAtKst || '—') + ' KST' + stale;
  }

  function modeSegHtml() {
    return '<span class="g-seg" role="group" aria-label="입력 모드">' +
      '<button type="button" data-mode="auto" class="' + (ST.mode === 'auto' ? 'on' : '') + '">자동</button>' +
      '<button type="button" data-mode="manual" class="' + (ST.mode === 'manual' ? 'on' : '') + '">수동</button>' +
    '</span>';
  }

  /* ------------------------------------------------------------ 미국 장 시각·세션
   * 프리마켓 동그라미를 보일지 정하려면 '지금이 프리마켓인가'를 알아야 한다.
   *  ① live.json 의 market.session('pre'|'regular'|'post'|'closed')을 먼저 쓴다 — 파이프라인이 같은 규칙으로 판정한다.
   *  ② 다만 그 파일은 5분에 한 번이라 장 경계(04:00·09:30·16:00 ET)에서 최대 5분 낡을 수 있고, 10분 넘게 묵으면
   *     믿지 않는다. 시계(미 동부)로 낸 값과 어긋나면 **시계를 따른다** — 둘은 같은 규칙이고 시계가 더 새롭다.
   *  ③ 서머타임은 Intl 의 America/New_York 으로 처리하고, Intl 이 없으면 고정 −5시간(표준시)으로 떨어진다.
   *  ④ 반일장(isHalfDay)은 정규장 마감만 13:00 으로 당긴다 — 프리마켓 창(04:00~09:29)은 그대로다.
   * 규칙(무아 님 2026-12-11): 프리마켓 04:00~09:29 / 정규장 09:30~15:59 / 애프터 16:00~19:59 ET, 주말은 장 없음. */
  function etClock() {
    var now = new Date();
    try {
      var f = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
      var p = {};
      f.formatToParts(now).forEach(function (x) { p[x.type] = x.value; });
      var h = Number(p.hour) % 24;
      return { wd: p.weekday, min: h * 60 + Number(p.minute) };
    } catch (e) {
      try {
        var et = new Date(now.getTime() - 5 * 3600 * 1000);
        return { wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][et.getUTCDay()],
          min: et.getUTCHours() * 60 + et.getUTCMinutes() };
      } catch (e2) { return null; }
    }
  }

  function clockSession(c) {
    if (!c) return null;
    if (c.wd === 'Sat' || c.wd === 'Sun') return 'closed';
    if (c.min >= 240 && c.min < 570) return 'pre';        /* 04:00~09:29 */
    if (c.min >= 570 && c.min < 960) return 'regular';   /* 09:30~15:59 */
    if (c.min >= 960 && c.min < 1200) return 'post';     /* 16:00~19:59 */
    return 'closed';
  }

  function marketClock() {
    var j = LIVE.json, mk = (j && j.market) || {};
    var ageMin = null;
    if (j && j.updatedAt) {
      var ts = Date.parse(j.updatedAt);
      if (!isNaN(ts)) ageMin = (Date.now() - ts) / 60000;
    }
    var sess = mk.session;
    var known = sess === 'pre' || sess === 'regular' || sess === 'post' || sess === 'closed';
    var fresh = ageMin === null || ageMin <= 10;
    var s = clockSession(etClock());
    if (s && !(known && fresh && sess === s)) return { session: s, from: 'clock', label: null, halfDay: !!(mk.isHalfDay && fresh) };
    if (known && fresh) return { session: sess, from: 'live', label: mk.sessionLabel || null, halfDay: !!mk.isHalfDay };
    if (known) return { session: sess, from: 'live-stale', label: mk.sessionLabel || null, halfDay: !!mk.isHalfDay };
    return { session: 'closed', from: 'none', label: null, halfDay: false };
  }

  function preMarketNow() { return marketClock().session === 'pre'; }

  /* 기준 저장값이 지금 장과 맞는지 — 프리마켓이 아니면 'live'를 'close'로 되돌리고 정규장으로 고정한다.
     (예전 스위치 시절에 '프리마켓'이 저장된 브라우저도 그대로 정규장으로 돌아온다.) */
  function basisFixed() {
    if (!w.Basis) return 'close';
    if (!preMarketNow()) {
      if (Basis.get() === 'live') Basis.set('close');
      return 'close';
    }
    return Basis.get();
  }

  /* 정규장(디폴트) / 프리마켓 — 증시 탭 위쪽과 같은 저장값(Basis)을 쓰는 동그라미 라디오.
     무아 님 지시(2026-12-11 새벽 통화): 탭 버튼 대신 동그라미, '프리마켓' 동그라미는 프리마켓 시간에만 그린다.
     프리마켓이 아니면 아예 그리지 않고(회색 비활성으로 남기지 않는다) 기준은 정규장으로 고정된다(basisFixed). */
  function basisRadiosHtml(snap) {
    var b = snap.basis, pre = preMarketNow();
    function one(val, label, on) {
      return '<button type="button" class="g-rad' + (on ? ' on' : '') + '" role="radio" aria-checked="' + (on ? 'true' : 'false') +
        '" data-basis="' + val + '" tabindex="' + (on ? '0' : '-1') + '">' +
        '<i class="g-rad-dot" aria-hidden="true"></i><span class="g-rad-tx">' + label + '</span></button>';
    }
    return '<div class="g-radios" id="gBaseSeg" role="radiogroup" aria-label="시세 기준">' +
      one('close', '정규장', b !== 'live') +
      (pre ? one('live', '프리마켓', b === 'live') : '') +
    '</div>';
  }

  /* 지금 화면이 어느 기준인지 한 줄 — 라디오 바로 아래에 둔다(실시간이면 ET 시각·세션까지).
     장중에 큰 점수가 지금 체결가로 움직이면 '정규장 · 실시간', 장 밖(직전 종가)이면 '정규장 · 종가'로 적어
     확정 종가와 헷갈리지 않게 한다(무아 님 지시 2026-12-11). */
  function basisLineText(snap, meta) {
    if (snap.manual) return '직접 입력값으로 계산 중 — 기준은 값에 영향이 없습니다';
    if (snap.basis === 'live') {
      return snap.pair
        ? '프리마켓 · 실시간(추정) ' + ((meta && meta.atEt) || '시각 없음') + (meta && meta.fresh ? ' · 20초 갱신' : ' · 5분 갱신')
        : '프리마켓 값 없음 — 정규장 종가로 계산';
    }
    if (snap.pair) {
      var at = (meta && meta.atEt) || '';
      return '정규장 · 실시간' + (at ? ' ' + at : ' 지금 체결가') + (meta && meta.fresh ? ' · 20초 갱신' : ' · 5분 갱신');
    }
    return '정규장 · 종가 ' + F.day(snap.L.as_of);
  }

  /* ------------------------------------------------------------ 그리기 도구 */
  function radarSvg(axes) {
    var W = 340, H = 300, cx = W / 2, cy = H / 2 + 6, R = 100;
    var n = axes.length;
    function pt(i, frac) {
      var a = Math.PI * (-0.5 + 2 * i / n);
      return [cx + R * frac * Math.cos(a), cy + R * frac * Math.sin(a)];
    }
    var s = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="밸류게이지 육각 레이더 — 여섯 지표">'];
    /* 격자 — 원본은 네 겹 */
    for (var ring = 1; ring <= 4; ring++) {
      var pts = [];
      for (var i = 0; i < n; i++) { var p = pt(i, ring / 4); pts.push(p[0].toFixed(1) + ',' + p[1].toFixed(1)); }
      s.push('<polygon points="' + pts.join(' ') + '" fill="none" stroke="var(--line)" stroke-width="1"/>');
    }
    for (var j = 0; j < n; j++) {
      var e = pt(j, 1);
      s.push('<line x1="' + cx + '" y1="' + cy + '" x2="' + e[0].toFixed(1) + '" y2="' + e[1].toFixed(1) + '" stroke="var(--line)" stroke-width="1"/>');
    }
    /* 값 다각형 */
    var vpts = [];
    for (var k = 0; k < n; k++) {
      var v = (axes[k].score === null ? 0 : Math.max(0, Math.min(100, axes[k].score))) / 100;
      var q = pt(k, v);
      vpts.push(q[0].toFixed(1) + ',' + q[1].toFixed(1));
    }
    s.push('<polygon points="' + vpts.join(' ') + '" fill="var(--green)" fill-opacity="0.16" stroke="var(--green)" stroke-width="1.8" stroke-linejoin="round"/>');
    for (var m = 0; m < n; m++) {
      var vv = (axes[m].score === null ? 0 : Math.max(0, Math.min(100, axes[m].score))) / 100;
      var p2 = pt(m, vv);
      s.push('<circle cx="' + p2[0].toFixed(1) + '" cy="' + p2[1].toFixed(1) + '" r="3" fill="var(--green)"/>');
    }
    /* 이름·값 — 도형 바깥 */
    for (var t = 0; t < n; t++) {
      var a2 = Math.PI * (-0.5 + 2 * t / n);
      var cos = Math.cos(a2), sin = Math.sin(a2);
      var lx = cx + (R + 8) * cos, ly = cy + (R + 8) * sin;
      var anchor = cos > 0.3 ? 'start' : (cos < -0.3 ? 'end' : 'middle');
      var ny = sin < -0.3 ? ly - 13 : (sin > 0.3 ? ly + 4 : ly - 2);
      var vy = sin < -0.3 ? ly + 1 : ny + 13;
      s.push('<text x="' + lx.toFixed(1) + '" y="' + ny.toFixed(1) + '" text-anchor="' + anchor +
        '" font-size="11" fill="var(--dim)">' + esc(axes[t].name) + '</text>');
      var sc = axes[t].score;
      var col = sc === null ? 'var(--dim)' : (sc >= BUY ? 'var(--green)' : 'var(--tx)');
      s.push('<text x="' + lx.toFixed(1) + '" y="' + vy.toFixed(1) + '" text-anchor="' + anchor +
        '" font-size="12" font-weight="700" fill="' + col + '">' + (sc === null ? '—' : Math.round(sc)) + '</text>');
    }
    s.push('</svg>');
    return s.join('');
  }

  function candleSvg(bars, liveDate, nowPx, nowTag, W0, H0, fscale) {
    if (!bars || !bars.length) return '<div class="empty">일봉 자료 없음</div>';
    var W = W0 || 720, H = H0 || 170;
    var fs = fscale || Math.max(1, Math.min(2.2, W / 720));
    var pad = { l: 44 * fs, r: 10 * fs, t: 14 * fs, b: 22 * fs };
    var lo = Math.min.apply(null, bars.map(function (b) { return b[3]; }));
    var hi = Math.max.apply(null, bars.map(function (b) { return b[2]; }));
    if (hi === lo) hi = lo + 1;
    var iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    var bw = Math.max(2, Math.min(18 * fs, iw / bars.length * 0.62));
    var x = function (i) { return pad.l + (i + 0.5) * (iw / bars.length); };
    var y = function (v) { return pad.t + ih - (v - lo) / (hi - lo) * ih; };
    var s = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="주가 최근 한 달 일봉 ' + bars.length + '일치">'];
    var ticks = [lo, (lo + hi) / 2, hi];
    ticks.forEach(function (v) {
      s.push('<line x1="' + pad.l + '" y1="' + y(v).toFixed(1) + '" x2="' + (W - pad.r) + '" y2="' + y(v).toFixed(1) + '" stroke="var(--line)" stroke-width="1" stroke-dasharray="2 4"/>');
      s.push('<text x="' + (pad.l - 6) + '" y="' + (y(v) + 3.5).toFixed(1) + '" text-anchor="end" font-size="' + (10 * fs).toFixed(1) + '" fill="var(--dim)">' + Number(v).toFixed(2) + '</text>');
    });
    /* 이 구간 최저가 점선 */
    s.push('<line x1="' + pad.l + '" y1="' + y(lo).toFixed(1) + '" x2="' + (W - pad.r) + '" y2="' + y(lo).toFixed(1) + '" stroke="var(--amber)" stroke-width="1" stroke-dasharray="4 4"/>');
    var liveIdx = -1;
    bars.forEach(function (b, i) {
      var up = b[4] >= b[1];
      var col = up ? 'var(--green)' : 'var(--red)';
      var isLive = liveDate && b[0] === liveDate;
      if (isLive) { liveIdx = i; col = 'var(--amber)'; }
      s.push('<line x1="' + x(i).toFixed(1) + '" y1="' + y(b[2]).toFixed(1) + '" x2="' + x(i).toFixed(1) + '" y2="' + y(b[3]).toFixed(1) + '" stroke="' + col + '" stroke-width="1"' + (isLive ? ' stroke-dasharray="3 2" stroke-opacity="0.75"' : '') + '/>');
      var y0 = y(Math.max(b[1], b[4])), y1 = y(Math.min(b[1], b[4]));
      s.push('<rect x="' + (x(i) - bw / 2).toFixed(1) + '" y="' + y0.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, y1 - y0).toFixed(1) + '" fill="' + col + '"' + (isLive ? ' fill-opacity="0.45" stroke="' + col + '" stroke-dasharray="3 2"' : '') + '/>');
    });
    if (liveIdx >= 0) {
      var bl = bars[liveIdx];
      s.push('<circle cx="' + x(liveIdx).toFixed(1) + '" cy="' + y(bl[4]).toFixed(1) + '" r="3.5" fill="var(--amber)"/>');
    }
    /* 지금 가격 — 지표를 손대면 낙폭·200일선 이격에서 역산한 값이 여기로 움직인다 */
    if (nowPx && nowPx > 0 && nowPx >= lo * 0.9 && nowPx <= hi * 1.1) {
      var yNow = y(nowPx);
      s.push('<line x1="' + pad.l + '" y1="' + yNow.toFixed(1) + '" x2="' + (W - pad.r) + '" y2="' + yNow.toFixed(1) + '" stroke="var(--amber)" stroke-width="1" stroke-dasharray="5 4" stroke-opacity="0.8"/>');
      s.push('<text x="' + (W - pad.r - 2) + '" y="' + (yNow - 6).toFixed(1) + '" text-anchor="end" font-size="' + (10.5 * fs).toFixed(1) + '" fill="var(--amber)">지금 $' + Number(nowPx).toFixed(2) + (nowTag ? ' · ' + nowTag : '') + '</text>');
    }
    s.push('</svg>');
    return s.join('');
  }

  /* 최근 한 달 봉 — live.json 의 dayBars(5분 파이프라인이 5년 일봉에서 잘라 쓴 것)를 먼저,
     없으면 gauge.json 의 한 달 봉을 쓴다. */
  function monthBars(t) {
    var e = (w.Basis && Basis.dayBars) ? Basis.dayBars(t) : null;
    return (e && e.length) ? e : ((Data.gauge.candles || {})[t] || []);
  }

  function barSummary(bars, liveDate) {
    if (!bars || !bars.length) return '일봉 자료가 없습니다.';
    var cs = bars.map(function (b) { return b[4]; });
    var hi = Math.max.apply(null, bars.map(function (b) { return b[2]; }));
    var lo = Math.min.apply(null, bars.map(function (b) { return b[3]; }));
    return bars[0][0] + '~' + bars[bars.length - 1][0] + ' · ' + bars.length + '일치 · 시작 $' + Number(cs[0]).toFixed(2) +
      ' → 끝 $' + Number(cs[cs.length - 1]).toFixed(2) + ' · 최고 $' + Number(hi).toFixed(2) + ' · 최저 $' + Number(lo).toFixed(2) +
      (liveDate && bars[bars.length - 1][0] === liveDate ? ' · 마지막 봉은 장중(점선)' : '');
  }

  /* 최근 한 달 점수 선 — 자료(gauge.json month) 끝에 지금 점수(같은 여섯 값)를 이어 붙인다 */
  function monthScorePts(t, snap) {
    var pts = (Data.gauge.month || []).map(function (p) {
      return [p[0], t === 'ndx' ? p[1] : p[2]];
    }).filter(function (p) { return p[1] > 0; });
    var last = snap.L.as_of, sc = snap.result.score;
    if (last && sc !== null && sc !== undefined) {
      if (!pts.length || last > pts[pts.length - 1][0]) pts.push([last, sc]);
      else if (last === pts[pts.length - 1][0]) pts[pts.length - 1][1] = sc;
    }
    return pts;
  }

  /* 최근 한 달 일봉 — 전체화면에서 크게 다시 그릴 수 있게 그리는 방법을 남긴다. */
  function attachBarsFs(host, t) {
    if (!host || !w.ChartFS) return;
    var name = tname(t);
    host.__fsRender = {
      kind: 'svg',
      render: function (target, w2, h2) {
        var snap = snapshot(t);
        var info = priceInfo(snap);
        var lm = liveInfo(t);
        var bars = monthBars(t);
        var ld = lm && lm.barLive ? lm.barLive : null;
        var f = Math.max(1, Math.min(2.2, w2 / 720));
        target.innerHTML = candleSvg(bars, ld, info.price, info.tag, w2, h2, f);
        var svg = target.querySelector('svg');
        if (svg) { svg.style.width = '100%'; svg.style.height = '100%'; }
        return svg;
      }
    };
    w.ChartFS.attach(host, { id: 'gBars|' + t, title: name + ' · 최근 한 달 일봉', short: name + ' · 최근 한 달' });
  }

  function section(key, title, subtitle, body, forcedOpen) {
    var open = forcedOpen || !!ST.open[key];
    return '<section class="panel g-sec" data-sec="' + key + '">' +
      '<button class="g-sechead" type="button" data-toggle="' + key + '" aria-expanded="' + (open ? 'true' : 'false') + '">' +
        '<span class="t">' + esc(title) + '<span class="mark">' + (open ? '접기 ▴' : '펼치기 ▾') + '</span></span>' +
        (subtitle ? '<span class="s">' + subtitle + '</span>' : '') +
      '</button>' +
      '<div class="g-secbody"' + (open ? '' : ' hidden') + '>' + body + '</div>' +
    '</section>';
  }

  /* ------------------------------------------------------------ 화면 */

  /* ---------------------------------------------------------------- 분할 매수 계획 · 집행 체크 (2026-12-07)
     특이점 점수 구간별로 몇 %씩 들어갈지 본인이 정하고, 지금 어느 단계인지 보여 준다.
     원칙: 90점 돌파 3거래일 관망 후 분할 매수 · 85점 1차 경보 · 80~85 소음.
     구간·비중은 저장하기 전까지 비어 있다(화면에는 '예' 값만 보인다).
     집행을 체크하면 그날 날짜·점수·비중이 이 기기에 남는다. 값은 지어내지 않는다 — 모르면 비우고 적는다. */
  var PLAN_KEY = 'buyplan';
  var PLAN_EX = [{ start: 90, pct: 25 }, { start: 93, pct: 25 }, { start: 96, pct: 50 }];
  var PLAN_N = 3;

  function planOf(t) {
    var all = S.get(PLAN_KEY, null);
    var p = (all && all[t]) ? all[t] : null;
    return (p && p.stages && p.stages.length === PLAN_N) ? p : null;
  }
  function planSave(t, p) {
    var all = S.get(PLAN_KEY, null);
    if (!all || typeof all !== 'object') all = {};
    all[t] = p;
    S.set(PLAN_KEY, all);
  }
  function planWhen(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    return p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  /* 90점 이상이 이어진 마지막 연속 거래일 — 일별 점수 자료 끝까지(자료 날짜를 함께 돌려준다) */
  function planStreak(t) {
    var h = (w.Data && Data.scores && Data.scores.history) ? Data.scores.history.daily : null;
    if (!h || !h.length) return null;
    var col = (t === 'sox') ? 2 : 1, n = 0, from = null;
    for (var i = h.length - 1; i >= 0; i--) {
      var s = h[i][col];
      if (s === null || s === undefined) break;
      if (Number(s) >= BUY) { n++; from = h[i][0]; } else break;
    }
    return { days: n, from: from, asOf: h[h.length - 1][0] };
  }
  function planBand(score) {
    if (score >= BUY) return { label: '90점 돌파', cls: 'good' };
    if (score >= 85) return { label: '1차 경보', cls: 'amber' };
    if (score >= 80) return { label: '소음(80~85)', cls: 'grey' };
    return { label: '대기', cls: 'grey' };
  }

  function planPanelHtml(t, score) {
    var p = planOf(t);
    var stages = p ? p.stages : [{ start: null, pct: null }, { start: null, pct: null }, { start: null, pct: null }];
    var band = planBand(Number(score));
    var nowIdx = -1;
    if (p) {
      for (var i = 0; i < stages.length; i++) {
        var lo = Number(stages[i].start);
        var hi = (i + 1 < stages.length) ? Number(stages[i + 1].start) : Infinity;
        if (isFinite(lo) && score >= lo && score < hi) { nowIdx = i; break; }
      }
    }
    var streak = planStreak(t);
    var total = 0;
    stages.forEach(function (s2) { if (s2.pct !== null && s2.pct !== undefined) total += Number(s2.pct) || 0; });
    function val(x) { return (x === null || x === undefined) ? '' : String(x); }

    var rows = stages.map(function (s2, i) {
      var hiTxt = '이상';
      var done = p ? (p.done || []).filter(function (d) { return d.stage === i; })[0] : null;
      return '<tr' + (i === nowIdx ? ' class="plan-now"' : '') + '>' +
        '<td class="plan-stage">' + (i + 1) + '차' + (i === nowIdx ? ' <span class="badge good">지금</span>' : '') + '</td>' +
        '<td><input class="plan-in" type="number" inputmode="decimal" data-plan-start="' + i + '" value="' + esc(val(s2.start)) +
          '" placeholder="예 ' + PLAN_EX[i].start + '" aria-label="' + (i + 1) + '차 점수 구간 시작"> <span class="plan-hint">' + hiTxt + '</span></td>' +
        '<td><input class="plan-in" type="number" inputmode="decimal" data-plan-pct="' + i + '" value="' + esc(val(s2.pct)) +
          '" placeholder="예 ' + PLAN_EX[i].pct + '" aria-label="' + (i + 1) + '차 비중 %"> <span class="plan-hint">%</span></td>' +
        '<td class="plan-done">' +
          '<label class="plan-check"><input type="checkbox" data-plan-done="' + i + '"' +
            (done ? ' checked' : '') + (p ? '' : ' disabled') + '> 집행</label>' +
          (done ? '<div class="plan-log">' + planWhen(done.at) + ' · ' + trim1(done.score) + '점 · ' + F.num(done.pct) + '%</div>' : '') +
        '</td></tr>';
    }).join('');

    var status;
    if (!p) {
      status = '<span class="badge grey">아직 정하지 않음</span> <span class="plan-st">' +
        '<b>지금 ' + trim1(score) + '</b> · ' + band.label + ' — 구간과 비중을 정해 저장하면 지금 단계를 표시합니다.</span>';
    } else {
      status = '<span class="badge ' + band.cls + '">' + band.label + '</span> <span class="plan-st"><b>지금 ' + trim1(score) + '</b> · ' +
        (nowIdx >= 0 ? '<b>' + (nowIdx + 1) + '차 구간</b> (계획 ' + F.num(stages[nowIdx].pct) + '%)' : '계획 구간 밖') +
        (Number(score) < BUY ? ' · 90점까지 ' + trim1(BUY - score) + '점' : '') + '</span>';
    }
    var waitTxt = '';
    if (Number(score) >= BUY && (!streak || !streak.days)) {
      waitTxt = '90점 돌파 — 관망 일수는 일별 점수가 쌓여야 셀 수 있습니다.';
    } else if (streak && streak.days > 0) {
      var left = 4 - streak.days;
      waitTxt = '90점 이상 ' + streak.days + '거래일째(' + F.day(streak.from) + '부터) — ' +
        (left > 0 ? '3거래일 관망 중, ' + left + '거래일 남았습니다.' : '관망이 끝났습니다 — 나눠 들어갈 수 있습니다.') +
        ' <span class="dim">일별 점수 ' + F.day(streak.asOf) + '까지</span>';
    }

    return '<article class="panel" id="gBuyPlan">' +
      '<div class="g-sub">분할 매수 계획 · 집행 체크</div>' +
      '<div class="g-cap">90점 돌파 3거래일 관망 후 나눠 들어갑니다 · 85점이 1차 경보 · 80~85는 소음. ' +
        '구간 시작 점수와 비중은 본인이 정해 저장합니다 — 저장 전에는 아무 값도 남지 않습니다.</div>' +
      '<div class="plan-status">' + status + '</div>' +
      (waitTxt ? '<p class="plan-wait">' + waitTxt + '</p>' : '') +
      '<div class="tbl-wrap plan-wrap"><table class="tbl plan-tbl">' +
        '<colgroup><col class="c1"><col class="c2"><col class="c3"><col></colgroup>' +
        '<thead><tr><th>차수</th><th>점수 구간 (이상)</th><th>들어갈 비중</th><th>집행</th></tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
        '<tfoot><tr><td>합계</td><td class="plan-hint">' + (p ? '저장됨 ' + planWhen(p.savedAt) : '—') + '</td>' +
          '<td class="mono' + (p && Math.abs(total - 100) > 0.01 ? ' neg' : '') + '">' + (p ? F.num(total) + '%' : '—') + '</td>' +
          '<td></td></tr></tfoot>' +
      '</table></div>' +
      '<p class="note plan-scroll">표가 화면보다 넓으면 표 안에서 옆으로 넘겨 보세요.</p>' +
      '<div class="row plan-btns">' +
        '<button class="btn sm" type="button" id="planSave">' + (p ? '계획 고쳐 저장' : '계획 저장') + '</button>' +
        (p ? '<button class="btn sm ghost" type="button" id="planClear">계획 지우기</button>' : '') +
        '<span class="note" style="margin:0">예: 90점부터 25 · 25 · 50%처럼 적으면 됩니다. 합계가 100%를 넘으면 저장하지 않습니다.</span>' +
      '</div>' +
      '<p class="note">집행을 체크하면 그날 날짜·점수·비중이 이 기기에 남습니다(수정해도 집행 기록은 그대로). 지금 점수는 이 화면이 보고 있는 기준(정규장/실시간) 값입니다.</p>' +
    '</article>';
  }

  /* 계획 표 동작 — 저장·지우기·집행 체크 */
  function bindPlan(view, t, score) {
    var saveBtn = el('#planSave', view);
    if (saveBtn) saveBtn.addEventListener('click', function () {
      var stages = [], ok = true, msg = '';
      for (var i = 0; i < PLAN_N; i++) {
        var si = el('[data-plan-start="' + i + '"]', view);
        var pi = el('[data-plan-pct="' + i + '"]', view);
        var sv = si ? numOrNull(si.value) : null;
        var pv = pi ? numOrNull(pi.value) : null;
        stages.push({ start: sv, pct: pv });
        if (sv === null || pv === null) { ok = false; msg = '구간 시작 점수와 비중을 모두 적어 주세요.'; }
      }
      for (var j = 0; ok && j < PLAN_N; j++) {
        if (!(stages[j].start >= 0 && stages[j].start <= 100)) { ok = false; msg = '점수 구간은 0~100 사이로 적어 주세요.'; }
        else if (!(stages[j].pct >= 0 && stages[j].pct <= 100)) { ok = false; msg = '비중은 0~100% 사이로 적어 주세요.'; }
        else if (j && stages[j].start <= stages[j - 1].start) { ok = false; msg = '점수 구간은 위 칸으로 갈수록 높아야 합니다.'; }
      }
      var sum = stages.reduce(function (a, x) { return a + (x.pct || 0); }, 0);
      if (ok && sum > 100.001) { ok = false; msg = '비중 합계가 100%를 넘습니다 — 고쳐 주세요.'; }
      if (!ok) { toast(msg); return; }
      var prev = planOf(t);
      planSave(t, { stages: stages, savedAt: new Date().toISOString(), done: prev ? (prev.done || []) : [] });
      V.gauge(liveView(), null);
      toast('계획을 저장했습니다 — 비중 합계 ' + F.num(sum) + '%' + (sum < 100 ? ' (나머지 ' + F.num(100 - sum) + '%는 비움)' : '') + '.');
    });

    var clr = el('#planClear', view);
    if (clr) clr.addEventListener('click', function () {
      confirmBox({ title: '계획을 지울까요?', body: '구간·비중 설정과 집행 기록이 함께 지워집니다.', ok: '지운다' }, function () {
        var all = S.get(PLAN_KEY, null);
        if (all && typeof all === 'object') { delete all[t]; S.set(PLAN_KEY, all); }
        V.gauge(liveView(), null);
        toast('계획을 지웠습니다.');
      });
    });

    els('[data-plan-done]', view).forEach(function (cb) {
      cb.addEventListener('change', function () {
        var i = Number(cb.getAttribute('data-plan-done'));
        var p = planOf(t);
        if (!p) return;
        var s2 = p.stages[i];
        if (cb.checked) {
          var lo = Number(s2.start);
          var hi = (i + 1 < p.stages.length) ? Number(p.stages[i + 1].start) : Infinity;
          var outside = !(Number(score) >= lo && Number(score) < hi);
          cb.checked = false;
          function record() {
            p.done = (p.done || []).filter(function (d) { return d.stage !== i; });
            p.done.push({ stage: i, at: new Date().toISOString(), score: Number(score), pct: Number(s2.pct) });
            planSave(t, p);
            V.gauge(liveView(), null);
            toast((i + 1) + '차 집행을 기록했습니다 — ' + trim1(score) + '점 · ' + F.num(s2.pct) + '%');
          }
          if (outside) {
            confirmBox({
              title: (i + 1) + '차 구간이 아닙니다',
              body: '지금 점수 ' + trim1(score) + '는 ' + (i + 1) + '차 구간(' + F.num(lo) + ' 이상)이 아닙니다. 그래도 집행으로 기록할까요?',
              ok: '기록한다'
            }, record);
          } else {
            record();
          }
        } else {
          cb.checked = true;
          confirmBox({ title: '집행 기록을 지울까요?', body: (i + 1) + '차 집행 기록을 지웁니다.', ok: '지운다' }, function () {
            p.done = (p.done || []).filter(function (d) { return d.stage !== i; });
            planSave(t, p);
            V.gauge(liveView(), null);
            toast('집행 기록을 지웠습니다.');
          });
        }
      });
    });
  }

  /* ---------------------------------------------------------------- 디램 현물가 참고 카드 (2026-12-27)
     매수 지표(반도체 SOXL) 옆에 두는 참고 숫자 — 디램 현물가(TrendForce 공개 페이지)만.
     국내 수급·심리(VKOSPI·고객예탁금·신용잔고)는 증시 탭(#/market)에 있다.
     자료: data/macro.json (tools/macro_update.py). 점수 계산에는 들어가지 않는다.
     값이 없는 항목은 지어내지 않고 '데이터 준비 중'으로 적는다. */
  function macroChgBadge(v) {
    if (v === null || v === undefined || isNaN(v)) return '<span class="badge grey">—</span>';
    var n = Number(v), cls = n > 0 ? 'good' : n < 0 ? 'red' : 'grey';
    var arrow = n > 0 ? '▲' : n < 0 ? '▼' : '—';
    return '<span class="badge ' + cls + '">' + arrow + ' ' + F.fixed(Math.abs(n), 2) + '%</span>';
  }
  function dramCardHtml() {
    var M = (w.Data && Data.macro) ? Data.macro : null;
    var head = '<div class="g-sub">거시·업황 숫자 <span class="badge grey">점수 계산에 넣지 않음</span></div>' +
      '<div class="g-cap">반도체 업황(디램 현물가)을 점수 옆에 두는 참고 숫자입니다. 하루 한 번 갱신되고, 점수 계산에는 들어가지 않습니다.</div>';
    if (!M) {
      return '<article class="panel g-macro" id="gMacro">' + head +
        '<div class="empty" style="padding:14px 10px">데이터 준비 중</div></article>';
    }
    var dram = M.dram, card;
    if (dram && dram.rows && dram.rows.length) {
      var drows = dram.rows.map(function (r) {
        var nm = String(r.name || '').replace(' (2Gx8)', '').replace(' (1Gx8)', '');
        return '<li class="macro-row"><span class="macro-nm">' + esc(nm) + '</span>' +
          '<b class="mono">$' + F.fixed(r.avg, 2) + '</b>' + macroChgBadge(r.chg) + '</li>';
      }).join('');
      card = '<section class="macro-card">' +
        '<div class="macro-h">D램 현물가<span class="macro-when">' + (dram.updated ? '기준 ' + esc(dram.updated) + ' (GMT+8)' : '기준 시각 —') + '</span></div>' +
        '<ul class="macro-rows">' + drows + '</ul>' +
        '<div class="macro-src">TrendForce DRAM Spot Price · 세션 평균 · 단위 USD · ▲▼는 전 세션 대비 · 하루 1회 갱신</div>' +
      '</section>';
    } else {
      card = '<section class="macro-card"><div class="macro-h">D램 현물가</div>' +
        '<div class="empty" style="padding:12px 6px">데이터 준비 중</div></section>';
    }
    var foot = '<p class="note macro-foot">' + (M.updatedAtKst ? '자료 받은 시각 ' + esc(M.updatedAtKst) + ' KST · ' : '') +
      'D램 현물가는 TrendForce 공개 페이지의 장중 세션 평균(현지 시각 GMT+8 기준)이고, 하루 한 번 갱신됩니다. ' +
      '이 숫자는 반도체 점수에 자동으로 들어가지 않습니다 — 점수 옆에서 업황을 견줘 보는 참고용이며, 코스피200 변동성지수(VKOSPI)·고객예탁금·신용잔고는 증시 탭에 있습니다.</p>';
    return '<article class="panel g-macro" id="gMacro">' + head +
      '<div class="macro-grid one">' + card + '</div>' + foot + '</article>';
  }

  V.gauge = function (view, detailId) {
    if (!ST_LOADED) { loadState(); ST_LOADED = true; }
    var G = Data.gauge;
    if (!G) { view.innerHTML = '<div class="loading">매수 지표 자료를 불러오는 중…</div>'; return; }
    if (detailId) { gaugeCaseView(view, detailId); return; }
    if (!G.axes) G.axes = AXES;

    var t = ST.target, T = G.targets[t];
    CT = t;   /* 폭락 비교도 같은 대상을 본다 — 반도체면 SOX 8사례 */
    /* 기준은 장에 맞춘다 — 프리마켓이 아니면 정규장 고정(저장된 'live'도 되돌린다) */
    basisFixed();
    var snap = snapshot(t);
    var L = snap.L, values = snap.values, result = snap.result, axes = snap.axes;
    var v = verdictFor(t, result.score, snap.verdict, values);
    var D = L.detail, S_ = T.stat;
    var meta = liveInfo(t);
    var info = priceInfo(snap);

    var chips = '<button type="button" class="g-chip-target ' + (t === 'ndx' ? 'on' : '') + '" data-target="ndx">나스닥 TQQQ</button>' +
      '<button type="button" class="g-chip-target ' + (t === 'sox' ? 'on' : '') + '" data-target="sox">반도체 SOXL</button>';

    /* 1) 대상·가격·기준 — 가격은 고른 모드·기준에 따라 확정 종가 / 실시간 체결가 / 역산값 */
    var head =
      '<div class="row" style="justify-content:space-between;align-items:flex-start;margin-bottom:2px">' +
        '<div class="row">' + chips + '</div>' +
        '<div class="g-price"><span id="gPrice">$' + F.fixed(info.price, 2) + '</span> ' +
          '<span class="badge ' + info.badgeCls + '" id="gPriceTag">' + esc(info.tag) + '</span></div>' +
      '</div>' +
      '<p class="g-basis" id="gPriceNote">' + priceNoteHtml(snap, info) + '</p>' +
      duoHtml(snap, meta) +
      '<p class="g-src" id="gSrc">' + srcNoteHtml(meta) + '</p>';

    /* 3) 밸류게이지 카드 */
    var topPanel = gaugeTopHtml(snap, T, G);

    var rar = rarityOf(t);
    var gaugeCard =
      '<article class="panel g-card">' +
        '<div class="g-head"><h2>매수지표 · 밸류게이지</h2><span class="spacer"></span>' + basisRadiosHtml(snap) + '</div>' +
        glHtml(snap.t) +
        '<div class="g-head2"><span class="note">(높을수록 저평가·공포)</span>' +
          '<span class="badge ' + (result.score >= BUY ? (brakeState(t, values) && !brakeState(t, values).pass ? 'amber' : 'good') : 'grey') + '" id="gBadge">' + badgeFor(t, result.score, values) + '</span></div>' +
        '<div class="g-score"><b id="gScore">' + trim1(result.score) + '</b><span>/ ' + BUY + ' 이상 매수</span></div>' +
        '<div class="g-verdict g-tone-' + v.tone + '" id="gVerdict">' + esc(v.label) + '</div>' +
        '<div class="g-verdict-sub" id="gVerdictSub">' + esc(v.sub) + '</div>' +
        '<div class="g-bar"><i id="gBar" style="width:' + Math.max(0, Math.min(100, result.score)) + '%"></i><em></em></div>' +
        '<div class="g-scale"><span>0</span><span>50</span><span>' + BUY + '</span><span>100</span></div>' +
        '<div class="g-hint" id="gHint">' + (result.score >= BUY
          ? '지금 매수 구간(' + BUY + ' 이상)입니다'
          : '매수 구간(' + BUY + ')까지 ' + trim1(BUY - result.score) + '점 남았습니다') + '</div>' +
        '<div class="g-rarity" id="gRarity">🎯 ' + esc(rar ? rar.text : '기록 없음') + '</div>' +
        '<div class="g-contrib" id="gContrib">' + esc(contribText(result)) + '</div>' +
        brakeHtml(t, values) +
      '</article>';
    /* 희귀도 설명은 입력 머리 한 줄 뒤에 붙인다(2026-11-28 — 카드 바로 다음은 입력 섹션) */
    var rarityNote = '<p class="note" id="gRarityNote">' + rarityNoteHtml(rar, t) + '</p>';
    /* 반도체만 — 보고서가 실제로 센 수치와 '점수 단독 매수 금지' 안내(나스닥 카드에는 붙지 않는다) */
    var soxNote = t === 'sox'
      ? '<p class="note" id="gSoxNote">보고서 기준 — SOXL 90점 돌파 <b>24건</b>(완결 22건), +21거래일 평균 <b>+8.68%</b> · 승률 <b>59.1%</b>. ' +
        '전체 거래일(+5.41% · 58.9%)과 통계적으로 다르지 않습니다. 나스닥(TQQQ 90점 +15.61% · 78.9%)과 달리 ' +
        '반도체는 공급·재고 사이클(거미집·채찍·학습효과)이 바닥을 정하므로 <b>점수만으로 매수하지 않습니다</b> — 아래 2단계 브레이크와 함께 보세요.</p>'
      : '';

    /* 4) 문턱 통계 */
    var statBlock =
      '<div class="g-stat">📄 최근 1년간 이 수준(≥' + BUY + ')까지 온 하락 <b class="num">' + S_.yearHits + '번</b></div>' +
      '<div class="g-stat up">📈 그 수준 첫 진입일 샀다면 1년 뒤 표본 <b class="num">' + S_.samples + '번</b> 중 <b class="num">' + S_.ups + '번</b> 상승 · 중앙 수익률 ' +
        (S_.median === null ? '—' : '<b class="num">' + F.pct(S_.median, 1) + '</b>') + '</div>' +
      '<p class="note">표본 ' + S_.samples + '번' + (S_.missing ? '(1년 뒤 자료 없음 ' + S_.missing + '번 제외)' : '') +
        ' · 희소성 = 전 구간 ' + BUY + ' 첫 진입일 사이 평균 간격(연속일은 세지 않음)' +
        ' · 1년 뒤 = 1년 뒤 가장 가까운 거래일 종가 · 일봉 ' + F.day(S_.from) + '~' + F.day(S_.to) +
        (S_.samples <= 4 ? ' · 표본이 적어 참고만 하세요' : '') +
        ' <a class="linkbtn" href="#/score/' + t + '">원본 앱 값과 대조·점수 상세 →</a></p>';

    /* 5) 육각 레이더 */
    var radarCard =
      '<article class="panel">' +
        '<div class="g-sub">밸류에이션 · 여섯 지표</div>' +
        '<div class="g-cap">바깥으로 갈수록 저평가·공포(100).</div>' +
        '<div class="g-radar" id="gRadar">' + radarSvg(axes) + '</div>' +
        '<p class="g-state" id="gState">' + stateHtml(axes, result.score) + '</p>' +
      '</article>';

    /* 6) 최근 한 달 두 차트 — 일봉(마지막 봉·지금 점)과 점수 선 */
    var candles = monthBars(t);
    var liveD = meta && meta.barLive ? meta.barLive : null;
    var monthPts = monthScorePts(t, snap);
    var mMin = monthPts.length ? Math.min.apply(null, monthPts.map(function (p) { return p[1]; })) : 0;
    var mMax = monthPts.length ? Math.max.apply(null, monthPts.map(function (p) { return p[1]; })) : 0;
    var summary = barSummary(candles, liveD);

    var chartsCard =
      '<article class="panel">' +
        '<div class="g-sub">주가 · 최근 한 달 일봉</div>' +
        '<div class="g-cap">' + (liveD ? '실선 = 확정 봉, 점선·연한 봉 = 장중(지금). ' : '실선 = 확정 봉. ') +
          '점선 = 이 구간 최저가 · 가로 점선 = 지금 가격</div>' +
        '<div class="chart-box" id="gBars">' + candleSvg(candles, liveD, info.price, info.tag) + '</div>' +
        '<p class="g-cap" id="gBarsSum">' + esc(summary) + '</p>' +
        '<div class="g-sub mt">밸류게이지 · 최근 한 달</div>' +
        '<div class="g-cap">' + (monthPts.length >= 2
          ? '일별 · 이 구간 ' + Math.round(mMin) + '~' + Math.round(mMax) + ' · 점선 ' + BUY + ' · 빨간 점 = 최고, 초록 점 = 오늘'
          : '이력이 쌓이는 중 ' + monthPts.length + '일치') + '</div>' +
        '<div class="chart-box" id="gMonth"></div>' +
      '</article>';

    /* 7) 전체 흐름 */
    var weekly = (G.weekly[t] || []);
    var flowCard =
      '<article class="panel">' +
        '<div class="g-sub">밸류게이지 전체 흐름 (주별 최고값 · 빨간 점 = 최고, 초록 점 = 오늘)</div>' +
        '<div class="g-cap">' + (weekly.length >= 3
          ? '주별 최고값 · 주 ' + weekly.length + '개 · 세로축 30~100 · ' + F.day(weekly[0][0]) + ' ~ ' + F.day(weekly[weekly.length - 1][0]) + ' · 점선 = 매수 ' + BUY
          : '이력이 쌓이는 중 — ' + weekly.length + '주치') + '</div>' +
        '<div class="chart-box" id="gFlow"></div>' +
        '<p class="note">' + (G.events[t] || []).map(function (e) {
          var label = { dotcom: '닷컴', lehman: '리먼', covid: '코로나', tariff: '관세', today: '오늘' }[e.id] || e.id;
          var sc = e.id === 'today' ? result.score : e.score;
          return label + ' ' + (e.id === 'today' ? F.day(L.as_of) : e.date.slice(0, 4)) + ' ' + trim1(sc);
        }).join(' · ') + '</p>' +
        '<p class="note">점수는 그날까지의 자료만으로 계산했습니다(미래 자료가 섞이지 않게). 2002·2008은 이 사이트의 주별 이력(2011~) 밖이라 그래프가 아니라 위 글줄에만 적었습니다.</p>' +
      '</article>';

    /* 8) 폭락 비교 (접힘) — 차트 묶음 바로 뒤, 화면의 맨 아래 */
    var crashHtml = crashSectionHtml(detailId, t);

    var crashOpen = !!ST.open.crash || isCrashPath();
    /* 순서(2026-11-28 무아 님 지시) — 기준 토글은 밸류게이지 카드 머리 줄, 점수 카드 바로 뒤에 입력 머리 한 줄,
       희귀도 설명·문턱 통계·레이더·차트는 그 뒤, 폭락 비교로 끝난다(지표 기록 섹션은 없앰). */
    view.innerHTML =
      '<section class="hero g-hero"><div class="crumb"><a href="#/">홈</a> / 매수 지표</div>' +
        '<div class="row" style="justify-content:space-between;align-items:center">' +
          '<h1 style="margin:0">매수 지표</h1>' +
          '<button class="btn ghost sm" type="button" data-live-refresh aria-label="실시간 시세를 다시 불러옵니다">' +
            '<span class="g-lr-ic" aria-hidden="true">↻</span><span class="g-lr-tx">실시간 새로고침</span></button>' +
        '</div>' +
        '<p class="note" style="margin:2px 0 0">' + liveWhenHtml(meta) + '</p>' +
        '<p>여섯 지표를 0~100으로 환산해 가중 평균한 <b>밸류게이지</b>입니다. 높을수록 저평가·공포이고, ' + BUY + ' 이상이면 계획한 투입 구간입니다.' +
          (t === 'sox' ? ' <b>반도체 SOXL</b>은 여기에 <b>2단계 업황·금리 브레이크</b>를 더 봅니다 — 90점은 매수 신호가 아니라 경보입니다.' : '') + '</p>' +
        '<p class="g-baseline" id="gBaseLine">보는 값 — ' + esc(basisLineText(snap, meta)) + ' · 홈·증시와 같은 기준</p>' +
      '</section>' +
      head +
      gaugeCard +
      topPanel +
      rarityNote +
      soxNote +
      dramCardHtml() +
      statBlock +
      planPanelHtml(t, result.score) +
      backtestHtml(t) +
      radarCard +
      chartsCard +
      flowCard +
      section('crash', '폭락 비교',
        t === 'sox' ? '현재 위치 vs SOX 8대 폭락장 · 업황 사이클/경제 위기 · 시간 순. 눌러서 폅니다.'
          : '현재 위치 vs 과거 여섯 사례 · 시간 순. 눌러서 폅니다.', crashHtml, crashOpen);

    bind(view, t, detailId);
    bindPlan(view, t, result.score);
    drawCharts(view, t, monthPts, result.score);
    attachBarsFs(el('#gBars', view), t);
    if (crashOpen) drawOverlap(view, cset(t).cases);
    if (detailId) {
      var c = Data.caseById(detailId);
      if (c) drawCrashChart(view, c);
    }
    afterRenderScroll(view, null);
  };

  /* ------------------------------------------------------------ 폭락 사례 — 자기 페이지
   * #/gauge/crash/<id> 는 매수 지표 본문을 그리지 않고 이 화면만 그린다.
   * 구성: 이동줄·제목·기간·핵심 수치 → 상세 차트 → 닮은 날·비교 표 → 이전/목록/다음.
   */
  var CASE_SCROLLED = null;

  function gaugeCaseView(view, id) {
    if (id === 'now' || id === 'sox-now') { CT = id === 'sox-now' ? 'sox' : 'ndx'; nowCaseView(view); return; }
    var c = Data.caseById(id);
    if (c && w.Data && Data.caseTarget) CT = Data.caseTarget(id);   /* 이 사례가 속한 벌(나스닥/반도체)로 */
    CRASH_SCROLLED = false;   /* 사례 페이지에서 목록으로 돌아올 때 폭락 비교 자리로 가도록 */
    var crumb = '<div class="crumb"><a href="#/">홈</a> / <a href="#/gauge">매수 지표</a> / <a href="#/gauge/crash">폭락 비교</a>' +
      (c ? ' / ' + esc(c.name) : '') + '</div>';
    if (!c) {
      view.innerHTML = '<section class="hero g-hero">' + crumb + '<h1>폭락 사례</h1>' +
        '<p>없는 사례입니다.</p></section>' +
        '<article class="panel"><a class="btn ghost sm" href="#/gauge/crash">폭락 비교 목록으로</a></article>';
      return;
    }
    view.innerHTML =
      '<section class="hero g-hero">' + crumb +
        '<h1>' + esc(c.name) + '</h1>' +
        '<p>' + esc(c.tag) + ' · ' + esc(c.index) + ' 기준 · 고점 ' + F.day(c.peak) + ' → 저점 ' + F.day(c.trough) +
          ' · 최대 낙폭 <b>' + F.pct(c.dd, 1) + '</b> · ' + F.int(c.days_to_trough) + '거래일</p>' +
      '</section>' +
      crashDetailHtml(c);
    bindCase(view, c);
    drawCrashChart(view, c);
    if (CASE_SCROLLED !== id) {
      CASE_SCROLLED = id;
      try { w.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) { w.scrollTo(0, 0); }
    }
  }

  /* 사례 페이지 이벤트 — 고점/저점 기준만 붙인다(다른 화면 이벤트는 붙이지 않는다) */
  function bindCase(view, c) {
    els(view, '[data-scale]').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-scale') === crashScale);
      b.addEventListener('click', function () {
        crashScale = b.getAttribute('data-scale');
        els(view, '[data-scale]').forEach(function (x) { x.classList.toggle('on', x === b); });
        drawCrashChart(view, c);
      });
    });
  }

  /* '현재' 상세 페이지(#/gauge/crash/now) — 사례 상세와 같은 틀, 값은 현재 기준.
     계산은 확정 종가(Data.scores.index)만 쓰고, 실시간 값은 잠정임을 밝혀 따로 적는다. */
  function nowCaseView(view) {
    var tt = CT;
    var nc = nowCase(tt);
    CASE_SCROLLED = 'now';
    var crumb = '<div class="crumb"><a href="#/">홈</a> / <a href="#/gauge">매수 지표</a> / <a href="#/gauge/crash">폭락 비교</a> / 현재</div>';
    if (!nc) {
      view.innerHTML = '<section class="hero g-hero">' + crumb + '<h1>현재</h1><p>지수 일봉이 없어 계산하지 못했습니다.</p></section>' +
        '<article class="panel"><a class="btn ghost sm" href="#/gauge/crash">폭락 비교 목록으로</a></article>';
      return;
    }
    var chartCase = nowCaseForChart(nc);
    var np = ovNowPoint();
    var liveTxt = (np && np.src === 'live')
      ? F.pct(np.dd, 1) + ' · ' + esc(np.label) + ' — 아직 확정 전인 잠정값'
      : '실시간 체결값이 없어 확정 종가와 같습니다';
    var recTxt = nc.daysToRecovery !== null
      ? F.int(nc.daysToRecovery) + '거래일'
      : '미회복';

    /* 지금의 여섯 지표와 문턱 대비 위치 — 매수 지표 화면과 같은 snapshot·같은 기준 */
    var snap = snapshot(tt);
    var indRows = (snap.result.rows || []).map(function (r) {
      return '<tr><td>' + esc(r.name) + '</td>' +
        '<td class="mono">' + (r.value === null ? '—' : fmtVal(r.key, r.value) + esc(r.unit || '')) + '</td>' +
        '<td class="mono">' + (r.converted === null ? '—' : F.num(r.converted)) + '</td>' +
        '<td class="mono">' + (r.contribution === null ? '—' : F.signed(r.contribution, 1)) + '</td></tr>';
    }).join('');
    var scoreTxt = snap.result.score >= BUY
      ? '매수 구간(' + BUY + ' 이상)입니다'
      : '매수 문턱(' + BUY + ')까지 ' + trim1(BUY - snap.result.score) + '점 남았습니다';

    var lastCase = casesChrono(cset(tt).cases).slice(-1)[0];

    view.innerHTML =
      '<section class="hero g-hero">' + crumb +
        '<h1>현재</h1>' +
        '<p>2026 진행 중 · <b>' + cname(tt) + '</b> 기준 · 고점 <b>' + F.day(nc.peak) + '</b> (' + F.fixed(nc.peakClose, 2) + ') → 저점 <b>' + F.day(nc.trough) +
          '</b> (' + F.fixed(nc.troughClose, 2) + ') · 최대 낙폭 <b>' + F.pct(nc.dd, 1) + '</b> · 저점까지 ' + F.int(nc.daysToTrough) + '거래일</p>' +
        '<p class="byline">기준 = 확정 종가 ' + F.day(nc.closeDate) + ' · ' +
          (tt === 'sox' ? 'SOX 고점(' + F.day(nc.peak) + ')부터 지금까지 ' + F.int(nc.lastI - nc.peakI) + '거래일' : '최근 ' + NOW_WIN_MONTHS + '개월(' + F.day(nc.from) + '~' + F.day(nc.to) + ') 창') + '</p>' +
      '</section>' +

      '<article class="panel g-case-detail" id="gNowCase">' +
        '<div class="row" style="justify-content:space-between"><div class="g-sub" style="margin:0">경로 — 지금 하락 구간</div>' +
          '<span class="g-seg"><button type="button" data-scale="peak">고점 기준</button><button type="button" data-scale="trough">저점 기준</button></span></div>' +
        '<div class="chart-box" id="gCaseChart"></div>' +
        '<p class="note" id="gCaseNote"></p>' +
        '<div class="grid g2" style="margin-top:12px">' +
          '<div><div class="g-sub">현재 값</div><dl class="kv">' +
            '<div><dt>최대 낙폭</dt><dd class="neg">' + F.pct(nc.dd, 1) + '</dd></div>' +
            '<div><dt>저점까지</dt><dd>' + F.int(nc.daysToTrough) + '거래일</dd></div>' +
            '<div><dt>회복까지</dt><dd>' + recTxt + '</dd></div>' +
            '<div><dt>지금 낙폭(전고점 대비)</dt><dd class="neg">' + F.pct(nc.ddNow, 1) + '</dd></div>' +
            '<div><dt>저점 대비</dt><dd class="pos">' + F.pct(nc.aboveTrough, 1) + '</dd></div>' +
            '<div><dt>저점 이후</dt><dd>' + F.int(nc.daysSinceTrough) + '거래일</dd></div>' +
          '</dl></div>' +
          '<div><div class="g-sub">기준 시점</div><dl class="kv">' +
            '<div><dt>확정 종가</dt><dd>' + F.day(nc.closeDate) + ' <small>' + F.fixed(nc.close, 2) + '</small></dd></div>' +
            '<div><dt>실시간</dt><dd style="font-size:12.5px">' + liveTxt + '</dd></div>' +
            '<div><dt>점수 산출 기준일</dt><dd>' + (Data.gauge && Data.gauge.as_of ? F.day(Data.gauge.as_of) : '—') + ' <small>gauge.json</small></dd></div>' +
          '</dl>' +
          '<p class="note">표와 계산은 확정 종가만 씁니다. 실시간 값은 장중에 움직이므로 저점 날짜·거래일 수에 섞지 않았습니다.</p></div>' +
        '</div>' +
      '</article>' +

      '<article class="panel">' +
        '<div class="row" style="justify-content:space-between;align-items:baseline">' +
          '<div class="g-sub" style="margin:0">지금 여섯 지표 — 매수 문턱 대비</div>' +
          '<span class="badge ' + (snap.result.score >= BUY ? 'good' : 'grey') + '">밸류게이지 ' + trim1(snap.result.score) + ' / ' + BUY + ' 이상 매수</span></div>' +
        '<p class="note" style="margin:4px 0 8px">' + (tt === 'sox' ? '반도체 SOXL' : '나스닥 TQQQ') + ' 기준 · ' + scoreTxt + '</p>' +
        '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>지표</th><th>값</th><th>0~100 환산</th><th>가중 기여</th></tr></thead><tbody>' +
          indRows + '</tbody></table></div>' +
        '<p class="note">값이 없는 지표는 빼고 남은 가중치 합으로 나눕니다.</p>' +
      '</article>' +

      matchPanelHtml(tt) +

      '<div class="row" style="justify-content:space-between;margin-top:10px">' +
        '<a class="btn ghost sm" href="#/gauge/crash/' + lastCase.id + '">← ' + esc(lastCase.short) + '</a>' +
        '<a class="btn ghost sm" href="#/gauge/crash">폭락 비교 목록</a>' +
        '<span class="btn ghost sm" style="opacity:.45;pointer-events:none">현재 →</span>' +
      '</div>';

    if (chartCase) {
      bindCase(view, chartCase);
      drawCrashChart(view, chartCase);
    }
  }

  /* 주소가 폭락 비교 목록(#/gauge/crash)인가 — 그 주소로 들어오면 섹션을 펴고 차트도 그린다 */
  function isCrashPath() { return /^#\/gauge\/crash\/?$/.test(String(location.hash || '')); }

  /* 매수 지표 본문으로 돌아온 화면에서 폭락 비교 자리로 — 주소가 폭락 비교일 때만,
     한 번만 스크롤한다(다시 그릴 때 또 튀지 않게). */
  var CRASH_SCROLLED = false;
  function afterRenderScroll(view, detailId) {
    if (detailId) return;
    if (!isCrashPath()) { CRASH_SCROLLED = false; return; }
    if (CRASH_SCROLLED) return;
    CRASH_SCROLLED = true;
    var sec = el('.g-sec[data-sec="crash"]', view);
    if (!sec) return;
    w.setTimeout(function () {
      var top = sec.getBoundingClientRect().top + (w.pageYOffset || 0) - 10;
      try { w.scrollTo({ top: Math.max(0, top), behavior: 'smooth' }); } catch (e) { w.scrollTo(0, Math.max(0, top)); }
    }, 40);
  }

  /* ------------------------------------------------------------ 매수 지표 입력(맨 위) */

  /* 희귀도 — 실제 주봉 점수 기록(2011~, Data.gauge.weekly)만으로 센다.
     문턱 이상인 주를 21일 이내 연속으로 묶어 회차를 내고, 기간으로 나눠 '몇 년에 1회'를 낸다.
     자료에 미리 적힌 stat.rarity(1995년 합성 구간이 섞인 값)는 쓰지 않는다. */
  function rarityOf(t) {
    var w = (Data.gauge.weekly && Data.gauge.weekly[t]) || [];
    if (w.length < 10) return null;
    var eps = [], cur = null;
    w.forEach(function (p) {
      if (p[1] === null || p[1] === undefined || p[1] < BUY) return;
      var ms = Date.parse(p[0]);
      if (cur && (ms - cur.endMs) / 86400000 <= 21) {
        cur.endMs = ms; cur.end = p[0]; cur.max = Math.max(cur.max, p[1]); cur.weeks += 1;
      } else {
        if (cur) eps.push(cur);
        cur = { start: p[0], end: p[0], max: p[1], weeks: 1, endMs: ms };
      }
    });
    if (cur) eps.push(cur);
    if (!eps.length) return null;
    var span = (Date.parse(w[w.length - 1][0]) - Date.parse(w[0][0])) / 86400000 / 365.25;
    var per = span / eps.length;
    var perYear = eps.length / span;
    var label = perYear >= 2 ? '자주 오는 구간' : (perYear >= 0.75 ? '1년에 한 번 수준' : (perYear >= 0.4 ? '2~3년에 한 번' : '드문 구간'));
    var hits = w.filter(function (p) { return p[1] >= BUY; }).length;
    return {
      text: (per >= 0.95 ? per.toFixed(1) : per.toFixed(2)) + '년에 1회 · ' + Math.round(span) + '년간 ' + eps.length + '회',
      label: label, perYear: perYear, yearsPer: per, episodes: eps.length,
      weeks: w.length, hits: hits, from: w[0][0], to: w[w.length - 1][0], span: span
    };
  }

  function rarityNoteHtml(r, t) {
    if (!r) return '희귀도 — 주봉 점수 기록이 모자라 계산하지 못했습니다.';
    return '희귀도 = 주봉 점수 기록 ' + F.day(r.from) + '~' + F.day(r.to) + ' ' + r.weeks + '주 중 ' + BUY +
      '점 이상 ' + r.hits + '주를 21일 이내 연속으로 묶어 ' + r.episodes + '회. ' +
      Math.round(r.span) + '년에 ' + r.episodes + '회 → ' + r.label + ' (1995년 합성 구간은 쓰지 않습니다).';
  }

  function sixLine(values) {
    return IND.map(function (spec) {
      var v = values[spec.key];
      var x = (v === null || v === undefined) ? '—'
        : (spec.key === 'dd' ? '-' + Number(v).toFixed(1)
          : spec.key === 'vixr' ? Number(v).toFixed(2) + 'x'
            : Number(v).toFixed(1));
      return SHORT[spec.key] + ' <b>' + x + '</b>';
    }).join(' · ');
  }

  function modeNote(snap) {
    if (snap.manual) {
      return '수동 — 내가 넣은 값이 우선입니다. 기준을 바꿔도 값은 그대로이고, <b>자동</b>으로 돌리면 고른 기준(확정/실시간)의 값으로 돌아옵니다.';
    }
    return '자동 — ' + (snap.pair
      ? (snap.basis === 'live' ? '지금 프리마켓 체결가' : '지금 정규장 체결가(20초마다 갱신)')
      : '직전 정규장 종가') + '로 낸 여섯 값입니다. 기준을 바꾸면 여섯 값·가격·레이더가 그 기준으로 채워집니다.';
  }

  /* 매수 지표 탭 아래(밸류게이지 뒤) — 지표 추적(여섯 지표 조작)이 곧 입력부다.
     접힘이 기본이라 첫 화면에는 머리 한 줄(지금 점수·자동/수동·확정/실시간)만 보인다.
     가격을 따로 넣는 칸은 두지 않는다: 실시간 모드면 live.json 값, 손댔으면 낙폭·200일선 이격 역산값. */
  function inputHeadText(snap, meta) {
    var basisTxt = snap.manual ? '직접 입력값'
      : (snap.pair
        ? (snap.basis === 'live' ? '프리마켓 실시간' : '정규장 실시간') + (etPart(meta) ? ' ' + etPart(meta) : '')
        : '종가 ' + F.day(snap.L.as_of));
    /* 자동이라도 슬라이더를 만졌으면 값은 내가 조정한 것 — 머리 줄에서 그걸 숨기지 않는다 */
    var modeTxt = snap.manual ? '수동' : (ST.edited ? '자동·값 조정' : '자동');
    return '지금 ' + trim1(snap.result.score) + '점 · ' + modeTxt + ' · ' + basisTxt;
  }

  /* 2단계 시뮬레이션 입력 — 반도체만. SOX 낙폭은 SOXL 낙폭 변화에 비례해 환산되고,
     경과 개월은 값에서 유도할 수 없어 직접 넣는다(기본 = 실제 ^SOX 값). */
  function simHtml(snap) {
    if (snap.t !== 'sox') return '';
    var b = brakeState('sox', snap.values);
    if (!b) return '';
    return '<div class="g-ind" style="margin-top:12px" id="gSim">' +
      '<div class="top"><b>2단계 시뮬레이션 · SOX</b><span class="w">' + (b.sim ? '추정' : '실제 값') + '</span><span class="sp"></span>' +
        '<button class="btn ghost sm" type="button" id="gSimReset">실제 ^SOX 값 보기</button></div>' +
      '<div class="row" style="gap:10px;flex-wrap:wrap;margin-top:6px">' +
        '<label class="g-mini" style="display:flex;align-items:center;gap:6px">SOX 고점 대비 낙폭 ' +
          '<input type="number" data-sim="dd" step="0.5" min="0" max="95" value="' + Math.abs(b.dd).toFixed(1) + '" aria-label="SOX 고점 대비 낙폭(%)" style="width:80px">%</label>' +
        '<label class="g-mini" style="display:flex;align-items:center;gap:6px">하락 경과 ' +
          '<input type="number" data-sim="months" step="0.5" min="0" max="120" value="' + Number(b.months).toFixed(1) + '" aria-label="SOX 하락 경과(개월)" style="width:80px">개월</label>' +
      '</div>' +
      '<p class="note">SOXL 낙폭을 바꾸면 그 비율만큼 SOX 낙폭을 비례 환산해 위 2단계 브레이크(바닥권 −35~−53%·8~14개월)를 다시 봅니다. 경과 개월은 값으로 계산할 수 없어 여기서 넣습니다. 자동으로 돌리면 실제 ^SOX 확정값으로 돌아갑니다.</p>' +
    '</div>';
  }

  /* ------------------------------------------------------------ 실시간 새로고침 줄
   * 매수 지표 섹션 맨 위(대상 칩·가격보다 먼저)에 두는 한 줄. 홈의 '시세 상태 줄'과 같은 결이다.
   * 왼쪽에 지금 값이 언제 갱신된 live.json 인지(파일 갱신 시각·세션·오래됨 경고),
   * 오른쪽에 새로고침 버튼. 누르면 live.js 의 5분 경로(Live.refresh)를 그대로 부른다 — 새 타이머는 만들지 않는다.
   * 값이 실제로 새로 오면 'stockrebal:live' 신호로 이 화면이 다시 그려지고, 이 줄도 새 시각으로 다시 그려진다. */
  function liveWhenHtml(meta) {
    if (meta && meta.direct && meta.direct.ok) {
      /* 브라우저 직접 조회(live-direct.js)가 돌고 있음 — 파일 시각과 다르다 */
      return '시세 갱신 <b>' + esc(meta.direct.atKst || '') + '</b> KST · 직접 조회(3분마다)' +
        (meta.sessionLabel ? ' · ' + esc(meta.sessionLabel) : '') +
        ' · 미국 15분 지연 · 점수는 파일 계산값(' + esc(meta.updatedAtKst || '—') + ' KST)';
    }
    var stale = !!(meta && meta.ageMin !== null && meta.ageMin !== undefined && meta.ageMin > 30);
    var at = meta && meta.updatedAtKst ? meta.updatedAtKst : '';
    var sess = meta && meta.sessionLabel ? meta.sessionLabel : '';
    return (at ? '시세 갱신 <b>' + esc(at) + '</b> KST' : '시세 갱신 시각 없음') +
      (sess ? ' · ' + esc(sess) : '') + ' · 5분 자동' +
      (stale ? ' <span class="warn">· ' + meta.ageMin + '분째 그대로</span>' : '');
  }

  function liveBarHtml(meta) {
    var stale = !!(meta && meta.ageMin !== null && meta.ageMin !== undefined && meta.ageMin > 30) &&
      !(meta && meta.direct && meta.direct.ok);
    return '<section class="panel tight g-live" id="gLiveBar" aria-label="실시간 시세 상태">' +
      '<div class="g-live-in">' +
        '<span class="g-live-dot' + (stale ? ' stale' : '') + '" id="gLiveDot" aria-hidden="true"></span>' +
        '<span class="g-live-tx" id="gLiveWhen">' + liveWhenHtml(meta) + '</span>' +
        '<button class="btn ghost sm g-lrefresh" type="button" data-live-refresh aria-label="실시간 시세를 다시 불러옵니다">' +
          '<span class="g-lr-ic" aria-hidden="true">↻</span><span class="g-lr-tx">실시간 새로고침</span>' +
        '</button>' +
      '</div>' +
      '<p class="g-live-msg" id="gLiveMsg" role="status" aria-live="polite" hidden></p>' +
    '</section>';
  }

  function gaugeTopHtml(snap, T, G) {
    var t = snap.t, values = snap.values, result = snap.result;
    var meta = liveInfo(t);
    var open = !!ST.open.input;   /* 기본 접힘 — 지시: 밸류게이지를 먼저 보이게 */
    var indsOpen = ST.open.inds === undefined ? (w.innerWidth || 390) >= 900 : !!ST.open.inds;
    return '<section class="panel g-sec g-input" id="gTop" data-sec="input">' +
      '<button class="g-sechead" type="button" data-toggle="input" aria-expanded="' + (open ? 'true' : 'false') + '">' +
        '<span class="t">매수 지표 입력 · 지표 추적<span class="mark">' + (open ? '접기 ▴' : '펼치기 ▾') + '</span></span>' +
        '<span class="s" id="gTopHead">' + esc(inputHeadText(snap, meta)) + '</span>' +
      '</button>' +
      '<div class="g-secbody"' + (open ? '' : ' hidden') + '>' +
        '<div class="g-ctl">' + modeSegHtml() +
          '<button class="btn ghost sm" type="button" data-live-refresh aria-label="실시간 시세를 다시 불러옵니다">' +
            '<span class="g-lr-ic" aria-hidden="true">↻</span><span class="g-lr-tx">실시간 새로고침</span></button></div>' +
        '<p class="g-cap" id="gBasisHint">기준(정규장·프리마켓)은 위 밸류게이지 카드에서 고릅니다.</p>' +
        '<p class="g-cap" id="gModeNote">' + modeNote(snap) + '</p>' +
        '<p class="g-six" id="gSix">' + sixLine(values) + '</p>' +
        '<button class="btn ghost sm" type="button" id="gIndsBtn" aria-expanded="' + (indsOpen ? 'true' : 'false') + '" style="margin-top:2px">여섯 지표 직접 조작 <span class="mark">' + (indsOpen ? '접기 ▴' : '펼치기 ▾') + '</span></button>' +
        '<div id="gInds"' + (indsOpen ? '' : ' hidden') + '>' + indsHtml(values) + indsTableHtml(result) + '</div>' +
        '<p class="note">슬라이더·숫자로 값을 바꾸면 점수·막대·판정·레이더·오늘 선이 같은 값으로 바로 따라오고, 낙폭·200일선 이격은 위 가격을 거꾸로 다시 계산합니다. RSI·VIX는 과거 시계열이 필요해 가격으로 되돌릴 수 없습니다.</p>' +
        simHtml(snap) +
      '</div>' +
    '</section>';
  }

  function indsHtml(values) {
    return IND.map(function (spec) {
      var v = values[spec.key];
      var steps = Math.round((spec.max - spec.min) / spec.step);
      var prog = v === null || v === undefined ? 0 : Math.round((v - spec.min) / spec.step);
      prog = Math.max(0, Math.min(steps, prog));
      return '<div class="g-ind">' +
        '<div class="top"><b>' + esc(spec.name) + '</b><span class="w">가중 ' + Math.round(spec.w * 100) + '%</span><span class="sp"></span>' +
          '<input type="number" data-num="' + spec.key + '" step="' + spec.step + '" value="' +
            (v === null || v === undefined ? '' : (spec.key === 'vixr' ? Number(v).toFixed(2) : Number(v).toFixed(1))) + '" aria-label="' + esc(spec.name) + ' 값">' +
          '<span class="g-mini">' + esc(spec.unit || '') + '</span></div>' +
        (v === null || v === undefined
          ? '<div class="g-mini" style="color:var(--amber)">이 시점 자료가 없어 계산에서 뺐습니다</div>'
          : '<input type="range" min="' + spec.min + '" max="' + spec.max + '" step="' + spec.step + '" value="' + (spec.min + prog * spec.step) + '" data-slider="' + spec.key + '" aria-label="' + esc(spec.name) + ' 슬라이더">' +
            '<div class="ends"><span>' + fmtEnd(spec, spec.min) + '</span><span>' + fmtEnd(spec, spec.max) + '</span></div>') +
      '</div>';
    }).join('');
  }

  function indsTableHtml(result) {
    return '<div class="tbl-wrap" style="margin-top:10px"><table class="tbl"><thead><tr><th>지표</th><th>값</th><th>환산</th><th>기여</th></tr></thead><tbody id="gTrackTable">' +
      result.rows.map(function (r) {
        return '<tr><td>' + esc(r.name) + '</td><td class="mono">' + (r.value === null ? '—' : fmtVal(r.key, r.value) + esc(r.unit || '')) +
          '</td><td class="mono">' + (r.converted === null ? '—' : F.num(r.converted)) +
          '</td><td class="mono">' + (r.contribution === null ? '—' : F.signed(r.contribution, 1)) + '</td></tr>';
      }).join('') +
      '</tbody></table></div>' +
      '<p class="note" id="gTrackSum">값이 없는 지표는 빼고 남은 가중치 합(' + F.fixed(result.weightSum, 2) + ')으로 나눕니다. 기여도 합 ÷ 가중치 합 = ' + F.num(result.score) + '점.</p>';
  }

  function fmtEnd(spec, v) {
    if (spec.key === 'dd') return trim1(v) + '%';
    if (spec.key === 'vixr') return Number(v).toFixed(2) + 'x';
    return trim1(v) + (spec.unit || '');
  }

  /* ------------------------------------------------------------ 일곱 시점 겹쳐 보기(원본 CrashChartView)
   *
  /* 폭락 비교 — 보기 눈금은 '저점=100 · 로그' · '고점=100 · 로그' · '낙폭 %'(기본) 셋.
     '날짜' 보기는 껐다(무아 님 2026-11-28). drawDateOverlap·ovDate* 함수는 지우지 않고
     호출 경로(drawOverlap 의 분기)만 끊어 두었다 — 되살릴 때 그 한 줄만 돌리면 된다. */
  var OV = { scale: 'pct', win: 1 };
  var OV_OFF = [];   /* 사례 칩 — 처음엔 전부 켜진다. 끄기는 이 화면에서만(저장하지 않음).
                        '현재'(id 'today')만 예외로 켜고 끈 상태를 브라우저에 남긴다. */

  /* 저점 기준 보이는 기간 — 1·3·6·12개월 4단계(무아 님 2026-11-28 지시).
     값은 '개월'로 들고 다니고, 거래일은 1년=252 기준(1개월≈21, 3개월≈63, 6개월≈126, 1년=252). */
  var OV_WIN_MONTHS = [1, 3, 6, 12];
  var OV_WIN_DEFAULT = 3;
  /* 거래일 수 — 값을 안 주면 지금 고른 창(OV.win, 개월)을 쓴다 */
  function ovWinDays(v) {
    if (v === null || v === undefined) v = OV.win;
    return Math.round(252 * (Number(v) || OV_WIN_DEFAULT) / 12);
  }
  function ovWinText(v) {
    var m = Math.round(Number(v));
    if (!m || isNaN(m)) return '—';
    var y = Math.floor(m / 12), r = m % 12;
    return y ? (y + '년' + (r ? ' ' + r + '개월' : '')) : (r + '개월');
  }
  /* 가운데 눈금 — 반으로 나누어떨어지면 개월(6개월→3개월), 아니면 주(1개월→2주, 3개월→6주) */
  function ovWinHalfText(v) {
    var half = (Number(v) || OV_WIN_DEFAULT) / 2;
    if (half % 1 === 0) return ovWinText(half);
    return Math.max(1, Math.round(half * 21 / 5)) + '주';
  }
  /* 허용값(1·3·6·12) 중 가장 가까운 값 — 비율로 재서 3↔6 사이는 6에 가깝게 둔다 */
  function ovWinNearest(months) {
    var best = OV_WIN_DEFAULT, bd = Infinity;
    OV_WIN_MONTHS.forEach(function (x) {
      var d = Math.abs(Math.log(x / months));
      if (d < bd) { bd = d; best = x; }
    });
    return best;
  }
  /* 저장값 읽기 — 새 값은 개월 단위(crashWinUnit='mo').
     예전 저장값(0.5·1·1.5·2·2.5·3)은 '년'이었으므로 개월로 바꾼 뒤 가장 가까운 허용값으로 보정한다. */
  function ovWinStored() {
    var saved = S.get('crashWin', null);
    if (saved === null || saved === undefined || saved === '') return OV_WIN_DEFAULT;
    var n = Number(saved);
    if (!isFinite(n) || n <= 0) return OV_WIN_DEFAULT;
    if (S.get('crashWinUnit', null) === 'mo') return OV_WIN_MONTHS.indexOf(n) >= 0 ? n : ovWinNearest(n);
    return ovWinNearest(n * 12);
  }
  function ovTodayOn() { return OV_OFF.indexOf('today') < 0; }
  function ovSetToday(on) {
    var i = OV_OFF.indexOf('today');
    if (on && i >= 0) OV_OFF.splice(i, 1);
    if (!on && i < 0) OV_OFF.push('today');
    S.set('crashTodayOff', !on);
  }
  function ovAllOn(cases) {
    if (!ovTodayOn()) return false;
    return (cases || []).every(function (c) { return OV_OFF.indexOf(c.id) < 0; });
  }

  function ovCasePath(c, scale) {
    var src;
    if (scale === 'trough') src = c.troughPath || [];
    else if (scale === 'peak') src = (c.prePath || []).concat(c.path || []);
    else src = (c.prePath || []).concat(c.path || []);
    var lim = ovWinDays();
    return src.map(function (p) {
      var v;
      if (scale === 'pct') v = p[1];
      else v = 100 * (1 + p[1] / 100);
      return [p[0], v];
    }).filter(function (p) { return p[0] >= -lim && p[0] <= lim && (scale === 'pct' || p[1] > 0); });
  }

  /* '현재' 값 — 사례 선과 같은 계열(^NDX 지수 낙폭). 대상(TQQQ·SOXL) 낙폭은 쓰지 않는다.
     live.json 의 ^NDX 시세가 확정 종가와 다르면 그 값(프리마켓·정규장)으로, 같으면 확정 NDX 낙폭으로 둔다.
     기준(정규장/프리마켓) 설정과 상관없이 늘 최신 값을 본다 — 5분 갱신이 이 값을 따라온다. */
  function ovNowPoint(t) {
    t = t || CT;
    if (t === 'sox' && w.Data && Data.crashesSox) {
      var sn = Data.crashesSox.now;
      return { dd: sn.dd_now, src: 'close', label: '확정 종가 · ' + F.day(sn.as_of) + ' · ^SOX ' + F.fixed(sn.close, 2) };
    }
    var now = Data.now();
    var ddNow = now.dd, src = 'close';
    var label = '확정 종가 · ' + F.day(now.as_of);
    var q = (w.Basis && Basis.quote) ? (Basis.quote('^NDX') || Basis.quote('NDX')) : null;
    if (q && q.price !== null && q.price !== undefined && now.peak_close > 0) {
      var ddLive = (q.price / now.peak_close - 1) * 100;
      if (Math.abs(ddLive - now.dd) > 0.005) {
        ddNow = ddLive; src = 'live';
        label = '실시간 추정 · ' + (q.at ? F.day(String(q.at).slice(0, 10)) + ' ' : '') + (q.hhmm || '시각 없음') + (q.session ? ' (' + q.session + ')' : '') + ' · ^NDX ' + F.fixed(q.price, 2);
      }
    }
    return { dd: ddNow, src: src, label: label };
  }

  /* 현재 경로 — ^NDX 일봉에서 고점 이후 하루씩. 값이 실제로 움직였을 때만 한 점을 더 붙인다. */
  /*
   * 현재 경로 — 사례(crashes.json)와 '똑같은 규격'으로 만든다(무아 님 2026-11-28 지시).
   *   prePath : 고점 앞 252거래일(^NDX 종가로 고점 대비 낙폭 재계산)
   *   path    : 고점(10/06) → 지금
   *   trough  : 저점 기준 ±252거래일 — 저점은 고점 이후 최저점(지금 2026-11-20), 값은 저점 종가 = 100 기준 %.
   * 좌표 규칙도 사례와 같다: 고점 계열 x=0 이 고점, 저점 계열 x=0 이 저점.
   * 그래서 고른 창(1·3·6·12개월)에서 사례들과 같은 밀도로 퍼지고, 현재 선은 지금 점에서 끝난다.
   */
  function ovToday(t) {
    t = t || CT;
    if (t === 'sox' && w.Data && Data.crashesSox) return Data.crashesSox.now.ov;   /* ^SOX 일봉으로 만든 경로 */
    var now = Data.now();
    var idx = Data.scores.index || [];
    if (!idx.length || !(now.peak_close > 0)) return null;

    var pi = -1;
    for (var i = 0; i < idx.length; i++) if (idx[i][0] <= now.peak_date) pi = i;
    if (pi < 0) return null;

    var prePath = [], path = [], dates = [];
    for (var a = Math.max(0, pi - 252); a < pi; a++) {
      prePath.push([a - pi, (idx[a][1] / now.peak_close - 1) * 100]);
    }
    for (var b = pi; b < idx.length; b++) {
      path.push([b - pi, (idx[b][1] / now.peak_close - 1) * 100]);
      dates.push(idx[b][0]);
    }
    if (!path.length) return null;
    var lastConfirmed = dates[dates.length - 1];

    var np = ovNowPoint();
    var ddNow = np.dd, src = np.src, label = np.label;
    var lastDd = path[path.length - 1][1];

    /* 선을 지금까지 잇는다 — 값이 실제로 움직였을 때만 한 점을 더 붙인다.
       확정 종가와 사실상 같은 값이면 점을 붙이지 않아 선이 마지막 확정 점에서 평평하게 끝난다. */
    var extended = (src !== 'close' && Math.abs(ddNow - lastDd) >= 0.005);

    /* 저점 — 고점 이후 최저점. 지금 값이 더 낮으면 지금이 저점이다. */
    var ti = 0, best = 1e9;
    path.forEach(function (p, k) { if (p[1] < best) { best = p[1]; ti = k; } });
    if (extended && ddNow < best) { best = ddNow; ti = path.length; }
    var tiAbs = pi + ti;
    var troughClose = now.peak_close * (1 + best / 100);

    var troughPath = [];
    if (troughClose > 0) {
      for (var c = Math.max(0, tiAbs - 252); c < idx.length; c++) {
        troughPath.push([c - tiAbs, (idx[c][1] / troughClose - 1) * 100]);
      }
      if (extended) {
        troughPath.push([idx.length - tiAbs, ((1 + ddNow / 100) / (1 + best / 100) - 1) * 100]);
      }
    }

    var offset = extended ? path.length : path.length - 1;
    var troughOffset = offset - ti;
    return {
      dd: ddNow, src: src, label: label,
      peak: prePath.concat(extended ? path.concat([[path.length, ddNow]]) : path),
      trough: troughPath,
      offset: offset,
      confOffset: path.length - 1,
      troughOffset: troughOffset,
      troughConf: (path.length - 1) - ti,
      firstDate: dates[0], lastDate: extended ? F.today() : lastConfirmed, lastConfirmed: lastConfirmed,
      liveDate: extended ? F.today() : null, n: offset + 1,
      troughDate: idx[tiAbs] ? idx[tiAbs][0] : null
    };
  }

  function ovScaleLabel(s) {
    return s === 'trough' ? '저점=100 · 로그'
      : (s === 'peak' ? '고점=100 · 로그' : (s === 'date' ? '날짜' : '낙폭 %'));
  }

  var OV_SCALES = ['trough', 'peak', 'pct'];   /* '날짜' 보기는 뺐다(함수는 남기고 이 목록에서만 제외) */

  /* 겹쳐 보기 칩줄 — [전체] 1929 → 2025 [현재]. 사례는 고점 연도 시간 순. */
  function ovChipCases(cases) {
    return (cases || []).slice().sort(function (a, b) {
      return Number(String(a.peak).slice(0, 4)) - Number(String(b.peak).slice(0, 4));
    });
  }

  function ovChipsSync(view, cases) {
    els(view, '[data-ovcase]').forEach(function (b) {
      b.classList.toggle('on', OV_OFF.indexOf(b.getAttribute('data-ovcase')) < 0);
    });
    els(view, '[data-ovtoday]').forEach(function (b) { b.classList.toggle('on', ovTodayOn()); });
    els(view, '[data-ovall]').forEach(function (b) { b.classList.toggle('on', ovAllOn(cases)); });
  }

  function overlapCard(cases) {
    var saved = S.get('crashOv', null);
    if (saved === 'date') { OV.scale = 'pct'; S.set('crashOv', 'pct'); }   /* 옛 '날짜' 보기 → 낙폭 % */
    else if (OV_SCALES.indexOf(saved) >= 0) OV.scale = saved;
    if (OV_SCALES.indexOf(OV.scale) < 0) OV.scale = 'pct';
    OV.win = ovWinStored();
    /* 예전 '년' 저장값·허용 밖 값은 여기서 한 번 새 기준(개월)으로 옮겨 적는다 */
    if (S.get('crashWinUnit', null) !== 'mo' || S.get('crashWin', null) !== OV.win) {
      S.set('crashWin', OV.win);
      S.set('crashWinUnit', 'mo');
    }
    /* '현재' 켜고 끈 상태는 저장값을 따른다(사례 칩은 이 화면에서만 유지) */
    if (S.get('crashTodayOff', false) && ovTodayOn()) OV_OFF.push('today');

    var chips = ovChipCases(cases).map(function (c) {
      var on = OV_OFF.indexOf(c.id) < 0;
      return '<button class="chip ' + (on ? 'on' : '') + '" type="button" data-ovcase="' + c.id + '">' +
        '<span class="dot" style="background:' + c.color + '"></span>' + esc(c.short) + '</button>';
    }).join('');
    var nC = (cases || []).length || 1;
    var allColors = (cases || []).map(function (c, i) {
      return c.color + ' ' + (i * 100 / nC).toFixed(1) + '% ' + ((i + 1) * 100 / nC).toFixed(1) + '%';
    }).join(',');
    var allChip = '<button class="chip ' + (ovAllOn(cases) ? 'on' : '') + '" type="button" data-ovall="1">' +
      '<span class="dot" style="background:conic-gradient(' + allColors + ')"></span>전체</button>';
    var todayChip = '<button class="chip ' + (ovTodayOn() ? 'on' : '') + '" type="button" data-ovtoday="today">' +
      '<span class="dot" style="background:var(--blue)"></span>현재</button>';
    return '<article class="panel">' +
      '<div class="row" style="justify-content:space-between;align-items:center">' +
        '<div class="g-sub" style="margin:0">' + cases.length + '개 시점 겹쳐 보기</div>' +
        '<span class="g-seg" id="ovScale">' +
          OV_SCALES.map(function (s) {
            return '<button type="button" data-ovscale="' + s + '" class="' + (OV.scale === s ? 'on' : '') + '">' + ovScaleLabel(s) + '</button>';
          }).join('') +
        '</span>' +
      '</div>' +
      '<div class="pill-row" id="ovChips" style="margin:8px 0 2px">' + allChip + chips + todayChip + '</div>' +
      '<div class="g-win"><div class="row" style="justify-content:space-between;align-items:baseline">' +
        '<span class="g-cap" style="margin:0">저점 기준 보이는 기간</span>' +
        '<b class="g-winlab" id="ovWinLab">' + ovWinText(OV.win) + '</b></div>' +
        '<span class="g-seg g-winseg" id="ovWinSeg" role="group" aria-label="저점 기준 보이는 기간">' +
          OV_WIN_MONTHS.map(function (m) {
            var on = OV.win === m;
            return '<button type="button" class="' + (on ? 'on' : '') + '" data-ovwin="' + m + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + ovWinText(m) + '</button>';
          }).join('') +
        '</span></div>' +
      '<p class="note" style="margin:0 0 4px">처음에는 전부 켜져 있습니다. 사례 칩의 끄기는 이 화면에서만 유지되고, 현재 칩의 상태는 저장됩니다.</p>' +
      '<div class="row" id="ovNowBig" style="justify-content:space-between;align-items:baseline;margin:2px 0 2px">' +
        '<div class="g-stat" style="margin:0">현재 낙폭 <b class="num neg" id="ovNowDd" style="font-size:21px">—</b></div>' +
        '<span class="g-cap" style="margin:0;font-size:11.5px" id="ovNowSrc">—</span>' +
      '</div>' +
      '<div class="chart-box" id="ovChart" style="touch-action:pan-y"></div>' +
      '<p class="note" id="ovReadout"></p>' +
      '<p class="note" id="ovCaption"></p>' +
      '<p class="note" id="ovBasis"></p>' +
    '</article>';
  }

  function ovCaptionText(scale) {
    var nd = ovWinDays();
    var span = '−' + ovWinText(OV.win) + '~+' + ovWinText(OV.win);
    if (scale === 'trough') {
      return '각 사례의 **저점 = 100**, 세로는 로그 눈금. 저점 0일 기준 ' + span + '(' + nd + '거래일, 위 기간 버튼) 구간이라 선이 저점에서 만납니다. ' +
        '현재 선은 지금까지의 잠정 저점을 100으로 두고 같은 방식으로 옮겼습니다(최종 저점이 아니라 잠정값).';
    }
    if (scale === 'peak') {
      return '각 사례의 **고점 = 100**, 세로는 로그 눈금. 고점 0일 기준 ' + span + '.';
    }
    if (scale === 'date') {
      return '각 사례를 **실제 날짜** 위치에 놓고 세로는 낙폭 %로. 1929·1987·2000·2008·2020·2025가 시간 순서로 어디에 앉는지 보입니다. ' +
        '가로 위치는 고점 날짜에 거래일(주말 제외)을 더해 잡은 근사값입니다 — 고점·저점 날짜는 자료 그대로입니다.';
    }
    return '같은 구간을 **낙폭 %** 선형 눈금으로. 사례·현재 모두 ' + cname(CT) + ' 지수 낙폭이라 같은 눈금에서 겹쳐집니다. 로그 보기와 달리 깊은 낙폭이 더 크게 보입니다.';
  }

  /* ------------------------------------------------------------ 날짜 축 보기
   * 자료에는 각 점의 날짜가 없다(고점 기준 거래일 오프셋만 있다). 그래서 고점 날짜에
   * 거래일(주말 제외)을 더해 날짜를 잡는다. 고점·저점 날짜 자체는 자료값 그대로다.
   * 없는 값을 지어내지 않기 위해, 근사임을 화면 각주에 적는다. */
  function addTradingDays(iso, n) {
    var d = new Date(iso + 'T00:00:00Z');
    if (isNaN(d.getTime())) return null;
    var step = n >= 0 ? 1 : -1, left = Math.abs(n);
    while (left > 0) {
      d.setUTCDate(d.getUTCDate() + step);
      var wd = d.getUTCDay();
      if (wd !== 0 && wd !== 6) left--;
    }
    return d.getTime();
  }

  function ovDateSeries(c) {
    var pts = [];
    var lim = ovWinDays();                  /* 고점 기준 ±창(1·3·6·12개월)만 그린다(자료가 고점 ±1년까지) */
    (c.prePath || []).concat(c.path || []).forEach(function (p) {
      if (p[0] < -lim || p[0] > lim) return;
      var ms = addTradingDays(c.peak, p[0]);
      if (ms !== null && p[1] !== null) pts.push([ms, p[1]]);
    });
    return pts;
  }

  function ovDateToday(tSnap) {
    var meta = liveInfo(tSnap.t);
    var live = ST.mode === 'manual' || ST.edited || !!tSnap.pair;
    /* 확정 모드면 확정 종가 날짜, 실시간·수동이면 지금 날짜 — 라벨과 값이 같은 쪽에서 나온다 */
    var iso = live ? ((meta && meta.barLive) || F.today()) : (tSnap.L.as_of || F.today());
    var ms = Date.parse(String(iso) + 'T00:00:00Z');
    var dd = -Math.abs(tSnap.values && tSnap.values.dd !== null && tSnap.values.dd !== undefined
      ? tSnap.values.dd : Data.now().dd);
    var lab = ST.mode === 'manual' ? '직접 입력' : (ST.edited ? '지표에서 역산' : (live ? '지금(' + ((meta && meta.sessionLabel) || '장중') + ')' : '확정 종가'));
    return { ms: ms, dd: dd, iso: String(iso), label: lab + ' ' + String(iso) };
  }

  function ovDateReadout(ms, series, today) {
    function nearest(pts) {
      var best = null;
      pts.forEach(function (p) {
        var gap = Math.abs(p[0] - ms);
        if (gap <= 12 * 86400000 && (!best || gap < best.gap)) best = { v: p[1], gap: gap };
      });
      return best ? best.v : null;
    }
    var parts = [];
    series.forEach(function (se) {
      var v = nearest(se.pts);
      if (v !== null) parts.push({ k: se.short, v: v, c: se.color });
    });
    var iso = new Date(ms).toISOString().slice(0, 10);
    if (!parts.length) return iso + ' — 이 날짜에 그린 사례가 없습니다.';
    parts.sort(function (a, b) { return a.v - b.v; });
    var txt = iso + ' — ' + parts.map(function (p) {
      return '<span style="color:' + p.c + '">' + esc(p.k) + '</span> ' + F.pct(p.v, 1);
    }).join(' · ');
    if (parts.length >= 2) {
      txt += ' · 격차 ' + F.pct(parts[0].v - parts[parts.length - 1].v, 1).replace('+', '') +
        'p (' + esc(parts[0].k) + ' ' + F.pct(parts[0].v, 1) + ' ↔ ' + esc(parts[parts.length - 1].k) + ' ' + F.pct(parts[parts.length - 1].v, 1) + ')';
    }
    return txt + (today && Math.abs(today.ms - ms) < 12 * 86400000 ? ' · 오늘 ' + F.pct(today.dd, 1) : '');
  }

  /* 날짜 축의 오늘 선 — 사례들과 같은 방식(낙폭 % 선, 날짜 x)으로 그린다. */
  function ovTodayDatePts() {
    var now = Data.now(), idx = Data.scores.index || [];
    var pts = [], seen = false;
    idx.forEach(function (r) {
      if (!seen && r[0] >= now.peak_date) seen = true;
      if (seen) {
        var ms = Date.parse(r[0] + 'T00:00:00Z');
        if (!isNaN(ms) && r[2] !== null) pts.push([ms, r[2]]);
      }
    });
    if (!pts.length) return [];
    var snap = snapshot(ST.target);
    var meta = liveInfo(ST.target);
    var live = ST.mode === 'manual' || ST.edited || !!snap.pair;
    if (live) {
      var iso = (meta && meta.barLive) || F.today();
      var ms2 = Date.parse(iso + 'T00:00:00Z');
      var dd = -Math.abs(snap.values && snap.values.dd !== null && snap.values.dd !== undefined
        ? snap.values.dd : now.dd);
      if (!isNaN(ms2)) pts.push([ms2, dd]);
    }
    return pts;
  }

  function drawDateOverlap(view, cases) {
    var host = el('#ovChart', view);
    if (!host) return;
    var tSnap = snapshot(ST.target);
    var today = ovDateToday(tSnap);
    var on = cases.filter(function (c) { return OV_OFF.indexOf(c.id) < 0; });
    var series = on.map(function (c) {
      return { id: c.id, short: c.short, color: c.color, pts: ovDateSeries(c) };
    }).filter(function (s) { return s.pts.length > 1; });
    var tpts = ovTodayDatePts();
    if (tpts.length > 1) series.push({ id: 'today', short: '오늘', color: '#5b8fe8', pts: tpts, isToday: true });
    var all = [];
    series.forEach(function (s) { all = all.concat(s.pts); });
    all.push([today.ms, today.dd]);
    if (!all.length) { host.innerHTML = '<div class="empty">그릴 값이 없습니다.</div>'; return; }
    var xs = all.map(function (p) { return p[0]; });
    var ys = all.map(function (p) { return p[1]; });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs.concat([today.ms]));
    var yLo = Math.min.apply(null, ys), yHi = Math.max.apply(null, ys.concat([0]));
    yLo = Math.floor(yLo / 10) * 10; yHi = Math.ceil(yHi / 10) * 10;
    if (yHi === yLo) yHi = yLo + 10;

    var W = 760, H = 330, pad = { l: 48, r: 20, t: 16, b: 30 };
    var iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    var sx = function (ms) { return pad.l + (ms - x0) / (x1 - x0) * iw; };
    var sy = function (v) { return pad.t + ih - (v - yLo) / (yHi - yLo) * ih; };

    var s = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="폭락 사례 날짜 축 — ' + series.length + '개 사례, 세로 낙폭 퍼센트">'];
    /* 연 단위 세로 눈금 — 좁은 화면은 10년 간격 */
    var spanY = (x1 - x0) / 31557600000;
    var step = (w.innerWidth || 390) < 600 ? (spanY > 40 ? 10 : 5) : (spanY > 40 ? 10 : (spanY > 18 ? 5 : 2));
    var y = new Date(x0).getUTCFullYear();
    if (y % step !== 0) y -= y % step;
    for (; y <= new Date(x1).getUTCFullYear(); y += step) {
      var ms = Date.UTC(y, 0, 1);
      if (ms < x0 || ms > x1) continue;
      var x = sx(ms);
      s.push('<line x1="' + x.toFixed(1) + '" y1="' + pad.t + '" x2="' + x.toFixed(1) + '" y2="' + (pad.t + ih) + '" stroke="var(--line)" stroke-width="1" stroke-dasharray="2 4"/>');
      s.push('<text x="' + x.toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle" font-size="10" fill="var(--dim)">' + y + '</text>');
    }
    /* 가로 눈금 — 낙폭 % */
    [0, -20, -40, -60, -80, -100].forEach(function (v) {
      if (v < yLo - 0.001 || v > yHi + 0.001) return;
      s.push('<line x1="' + pad.l + '" y1="' + sy(v).toFixed(1) + '" x2="' + (W - pad.r) + '" y2="' + sy(v).toFixed(1) + '" stroke="var(--line)" stroke-width="1"' + (v === 0 ? '' : ' stroke-dasharray="2 4"') + '/>');
      s.push('<text x="' + (pad.l - 6) + '" y="' + (sy(v) + 3.2).toFixed(1) + '" text-anchor="end" font-size="10" fill="var(--dim)">' + v + '%</text>');
    });

    series.forEach(function (se) {
      var d = se.pts.map(function (p, i) { return (i ? 'L' : 'M') + sx(p[0]).toFixed(1) + ' ' + sy(p[1]).toFixed(1); }).join('');
      if (d) s.push('<path d="' + d + '" fill="none" stroke="' + se.color + '" stroke-width="' + (se.isToday ? 2.6 : 1.5) + '" stroke-opacity="0.9" stroke-linejoin="round"/>');
      var lastP = se.pts[se.pts.length - 1];
      s.push('<text x="' + (sx(lastP[0]) + 4).toFixed(1) + '" y="' + (sy(lastP[1]) - 6).toFixed(1) + '" font-size="10" fill="' + se.color + '">' + esc(se.short) + '</text>');
    });
    /* 오늘 */
    var tx = sx(today.ms);
    s.push('<line x1="' + tx.toFixed(1) + '" y1="' + pad.t + '" x2="' + tx.toFixed(1) + '" y2="' + (pad.t + ih) + '" stroke="var(--blue)" stroke-width="1.2" stroke-dasharray="4 3"/>');
    s.push('<circle cx="' + tx.toFixed(1) + '" cy="' + sy(today.dd).toFixed(1) + '" r="4" fill="var(--blue)"/>');
    s.push('<text x="' + (tx + 5).toFixed(1) + '" y="' + (sy(today.dd) - 7).toFixed(1) + '" font-size="10.5" fill="var(--blue)">오늘 ' + F.pct(today.dd, 1) + '</text>');
    s.push('</svg>');
    host.innerHTML = s.join('');
    host.__ov = { kind: 'date', series: series, today: today, sx: sx, x0: x0, x1: x1, pad: pad, W: W };

    var readout = el('#ovReadout', view);
    if (readout) readout.innerHTML = ovDateReadout(today.ms, series, today);
    var cap = el('#ovCaption', view);
    if (cap) cap.innerHTML = ovCaptionText('date').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    var basis = el('#ovBasis', view);
    if (basis) {
      var tSnap2 = snapshot(ST.target);
      var offNow = tSnap2.L ? (Date.parse(String(today.iso) + 'T00:00:00Z') - Date.parse('2026-01-01T00:00:00Z')) / 86400000 : null;
      basis.textContent = '오늘 기준 — ' + today.label + ' 낙폭 ' + F.pct(today.dd, 1) +
        ' · 창 = 저점 기준 ±' + ovWinText(OV.win) + ' · 세로는 낙폭 % · 가로 위치는 고점 + 거래일 근사';
    }
  }

  function drawOverlap(view, cases, fsOpt) {
    var host = (fsOpt && fsOpt.host) ? fsOpt.host : el('#ovChart', view);
    if (!host) return;
    var fsK = (fsOpt && fsOpt.w) ? fsOpt.w / 760 : 1;
    var scale = OV.scale;
    /* '날짜' 보기는 껐다 — 되살리려면 아래 한 줄을 살리고 OV_SCALES 에 'date' 를 넣는다. */
    /* if (scale === 'date') { drawDateOverlap(view, cases); return; } */
    var today = ovToday();
    var showToday = ovTodayOn();
    if (!fsOpt) ovNowBadge(view, showToday, today);   /* 차트를 못 그려도 숫자는 맞춰 둔다 */
    var on = cases.filter(function (c) { return OV_OFF.indexOf(c.id) < 0; });
    var series = on.map(function (c) { return { id: c.id, short: c.short, color: c.color, pts: ovCasePath(c, scale) }; });
    /* 현재 선도 사례와 같은 변환(ovCasePath)을 탄다 — 같은 축·같은 밀도로 퍼지고 지금 점에서 끝난다 */
    var todayPts = (today && showToday) ? ovCasePath({
      prePath: (today.peak || []).filter(function (p) { return p[0] < 0; }),
      path: (today.peak || []).filter(function (p) { return p[0] >= 0; }),
      troughPath: today.trough || []
    }, scale) : [];

    var W = (fsOpt && fsOpt.w) || 760, H = (fsOpt && fsOpt.h) || 320, pad = { l: 48 * fsK, r: 66 * fsK, t: 16 * fsK, b: 28 * fsK };
    var all = series.reduce(function (a, s) { return a.concat(s.pts); }, []).concat(todayPts);
    if (!all.length) {
      host.innerHTML = '<div class="empty">그릴 값이 없습니다.</div>';
      host.__ov = { series: series, today: today, todayOn: showToday, todayPts: [], scale: scale };
      var ro0 = el('#ovReadout', view);
      if (ro0) ro0.textContent = '켜 둔 사례가 없습니다 — 위 칩에서 사례나 현재를 눌러 켜세요.';
      return;
    }
    var ys = all.map(function (p) { return p[1]; });
    var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys);
    if (scale !== 'pct') {
      lo = Math.max(1, lo); hi = Math.max(hi, 1.5);
      var yOf = function (v) { return Math.log(v); };
      var loL = Math.log(lo), hiL = Math.log(hi);
    } else {
      var yOf = function (v) { return v; };
      var loL = lo, hiL = hi;
    }
    if (hiL === loL) hiL = loL + 1;
    var lim = ovWinDays();
    var xMin = -lim, xMax = lim;
    var iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    var sx = function (x) { return pad.l + (x - xMin) / (xMax - xMin) * iw; };
    var sy = function (v) { return pad.t + ih - (yOf(v) - loL) / (hiL - loL) * ih; };

    var s = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="폭락 사례 겹쳐 보기 — ' + ovScaleLabel(scale) + '">'];
    /* 가로 눈금 — 저점/고점 기준일과 고른 기간(1·3·6·12개월) */
    [[-lim, '−' + ovWinText(OV.win)], [-Math.round(lim / 2), '−' + ovWinHalfText(OV.win)], [0, '0'], [Math.round(lim / 2), '+' + ovWinHalfText(OV.win)], [lim, '+' + ovWinText(OV.win)]].forEach(function (t) {
      var x = sx(t[0]);
      s.push('<line x1="' + x.toFixed(1) + '" y1="' + pad.t + '" x2="' + x.toFixed(1) + '" y2="' + (pad.t + ih) + '" stroke="var(--line)" stroke-width="1" stroke-dasharray="2 4"/>');
      s.push('<text x="' + x.toFixed(1) + '" y="' + (H - 9) + '" text-anchor="middle" font-size="10.5" fill="var(--dim)">' + t[1] + '</text>');
    });
    s.push('<line x1="' + pad.l + '" y1="' + pad.t + '" x2="' + pad.l + '" y2="' + (pad.t + ih) + '" stroke="var(--line2)"/>');
    s.push('<line x1="' + pad.l + '" y1="' + (pad.t + ih) + '" x2="' + (W - pad.r) + '" y2="' + (pad.t + ih) + '" stroke="var(--line2)"/>');

    /* 세로 눈금 */
    var ticks = scale === 'pct' ? [-90, -60, -30, 0] : [25, 50, 75, 100, 150, 200, 300];
    ticks.forEach(function (v) {
      if (v < lo - 0.001 || v > hi + 0.001) return;
      var y = sy(v);
      if (y < pad.t - 1 || y > pad.t + ih + 1) return;
      s.push('<line x1="' + pad.l + '" y1="' + y.toFixed(1) + '" x2="' + (W - pad.r) + '" y2="' + y.toFixed(1) + '" stroke="' + (v === 100 || v === 0 ? 'var(--line2)' : 'var(--line)') + '" stroke-width="1"/>');
      s.push('<text x="' + (pad.l - 6) + '" y="' + (y + 3.2).toFixed(1) + '" text-anchor="end" font-size="10" fill="var(--dim)">' + v + '</text>');
    });

    /* 사례 선 — 얇게 */
    series.forEach(function (se) {
      var d = se.pts.map(function (p, i) { return (i ? 'L' : 'M') + sx(p[0]).toFixed(1) + ' ' + sy(p[1]).toFixed(1); }).join('');
      if (!d) return;
      s.push('<path d="' + d + '" fill="none" stroke="' + se.color + '" stroke-width="1.4" stroke-opacity="0.85" stroke-linejoin="round"/>');
    });

    /* 현재 — 강조색으로 굵게.
       지금 점이 고른 창 밖이면(예: 고점 +111거래일 vs 1개월 창) 선은 창 끝에서 끊기므로
       끝점에 '현재' 점·이름표를 찍지 않는다 — 찍으면 창 끝 값이 오늘 값처럼 보인다.
       그 사실은 아래 기준 줄(ovBasis)에 적는다. */
    var curAt = today ? (scale === 'trough' ? today.troughOffset : today.offset) : null;
    var curInWin = (curAt !== null && curAt !== undefined && curAt <= lim);
    if (todayPts.length) {
      var dt = todayPts.map(function (p, i) { return (i ? 'L' : 'M') + sx(p[0]).toFixed(1) + ' ' + sy(p[1]).toFixed(1); }).join('');
      s.push('<path d="' + dt + '" fill="none" stroke="var(--blue)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>');
      if (curInWin) {
        var last = todayPts[todayPts.length - 1];
        s.push('<circle cx="' + sx(last[0]).toFixed(1) + '" cy="' + sy(last[1]).toFixed(1) + '" r="4" fill="var(--blue)"/>');
        /* 이름표 — 오른쪽 여백(이름표 칸)에 걸리면 점 왼쪽 위로 붙여 사례 이름표와 겹치지 않게 */
        var tx = sx(last[0]), ty = sy(last[1]) - 8;
        var edge = tx > (W - pad.r - 26);
        s.push('<text x="' + (edge ? tx - 7 : tx + 6).toFixed(1) + '" y="' + ty.toFixed(1) + '" font-size="10.5" fill="var(--blue)"' +
          (edge ? ' text-anchor="end"' : '') + '>현재</text>');
      }
    }

    /* 선 끝 이름표 — 겹치지 않게 위아래로 밀어 **전부** 그린다(원본 labelLayout) */
    var labels = series.map(function (se) {
      var p = se.pts[se.pts.length - 1];
      return p ? { y: sy(p[1]), text: se.short, color: se.color } : null;
    }).filter(Boolean).sort(function (a, b) { return a.y - b.y; });
    var minGap = 13, lastY = -999;
    labels.forEach(function (l) {
      if (l.y - lastY < minGap) l.y = lastY + minGap;
      lastY = l.y;
    });
    labels.forEach(function (l) {
      var y = Math.min(pad.t + ih - 2, Math.max(pad.t + 8, l.y));
      s.push('<text x="' + (W - pad.r + 6) + '" y="' + y.toFixed(1) + '" font-size="10.5" fill="' + l.color + '">' + esc(l.text) + '</text>');
    });
    s.push('</svg>');
    var ovHtml = s.join('');
    if (fsK !== 1) ovHtml = ovHtml.replace(/font-size="([\d.]+)"/g, function (m, n) { return 'font-size="' + (parseFloat(n) * fsK).toFixed(2) + '"'; });
    host.innerHTML = ovHtml;
    host.__ov = { series: series, today: today, todayOn: showToday, todayPts: todayPts, scale: scale, sx: sx, pad: pad, W: W, curInWin: curInWin, curAt: curAt };

    /* 기본 읽기 줄 — 현재 자리에서 */
    if (!fsOpt) {
    var day = !today ? null
      : (scale === 'trough' ? (showToday ? today.troughOffset : today.troughConf)
        : (showToday ? today.offset : today.confOffset));
    el('#ovReadout', view).innerHTML = ovReadoutText(day, scale, showToday ? today : null, series, view);
    el('#ovCaption', view).innerHTML = ovCaptionText(scale).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    /* 차트 위 현재 낙폭 큰 숫자 — 차트의 '현재' 점·선과 같은 값에서 나온다 */
    ovNowBadge(view, showToday, today);
    el('#ovBasis', view).textContent = (showToday
        ? '현재 — ' + (today ? today.label + ' · ' + cname(CT) + ' 낙폭 ' + F.pct(today.dd, 1) : '값 없음(live·확정 모두 없음)')
        : '현재 선을 껐습니다' + (today ? '(' + today.label + ' · ' + cname(CT) + ' 낙폭 ' + F.pct(today.dd, 1) + ')' : '')) +
      ' · 창 = ' + (scale === 'trough' ? '저점' : '고점') + ' 기준 ±' + ovWinText(OV.win) + ' (자료는 고점 ±1년까지)' +
      ((showToday && today && !curInWin)
        ? ' · 지금은 ' + (scale === 'trough' ? '저점' : '고점') + ' +' + curAt + '거래일이라 고른 창 밖 — 현재 선이 창 끝에서 끊깁니다. 기간을 넓혀 보세요.'
        : '');
    }
    /* 전체화면이 같은 사례·같은 눈금으로 크게 다시 그리게 남긴다 */
    if (!fsOpt && w.ChartFS) {
      host.__fsRender = {
        kind: 'svg',
        render: function (target, w2, h2) {
          drawOverlap(view, cases, { host: target, w: w2, h: h2 });
          return target.querySelector('svg');
        }
      };
      w.ChartFS.attach(host, {
        id: 'ov|' + CT + '|' + OV.scale + '|' + OV.win,
        title: '폭락 사례 겹쳐 보기 · ' + ovScaleLabel(OV.scale),
        short: '겹쳐 보기 · ' + ovScaleLabel(OV.scale)
      });
    }
  }

  /* 차트 위 현재 낙폭 큰 숫자 — '현재' 선과 같은 값·같은 출처. 토글을 끄면 함께 숨긴다. */
  function ovNowBadge(view, showToday, today) {
    var big = el('#ovNowBig', view);
    if (!big) return;
    big.style.display = (showToday && today) ? '' : 'none';
    if (!today) return;
    var bdd = el('#ovNowDd', view);
    if (bdd) {
      bdd.textContent = F.pct(today.dd, 1);
      bdd.className = 'num ' + (today.dd < 0 ? 'neg' : 'pos');
    }
    var bsrc = el('#ovNowSrc', view);
    if (bsrc) bsrc.textContent = today.label;
  }

  function ovValueAt(pts, day, scale) {
    var best = null;
    pts.forEach(function (p) { if (Math.abs(p[0] - day) < 1.2) best = p; });
    if (!best) {
      pts.forEach(function (p) { if (!best || Math.abs(p[0] - day) < Math.abs(best[0] - day)) best = p; });
      if (best && Math.abs(best[0] - day) > 6) best = null;
    }
    if (!best) return null;
    if (scale === 'pct') return best[1];
    return best[1] - 100;  /* 100 기준 대비 % */
  }

  function ovReadoutText(day, scale, today, series, view) {
    if (day === null || day === undefined) return '현재 값이 없어 읽기를 그리지 않습니다.';
    var head = (scale === 'trough' ? '저점 +' : '고점 +') + day + '일' + (scale === 'pct' ? ' 낙폭' : '') + ' — ';
    var parts = [];
    if (today) {
      var tv = scale === 'trough'
        ? ovValueAt(today.trough.map(function (p) { return [p[0], 100 * (1 + p[1] / 100)]; }), day, scale)
        : ovValueAt(today.peak.map(function (p) { return [p[0], scale === 'pct' ? p[1] : 100 * (1 + p[1] / 100)]; }), day, scale);
      parts.push({ k: '현재', v: tv, c: 'var(--blue)' });
    }
    series.forEach(function (se) {
      parts.push({ k: se.short, v: ovValueAt(se.pts, day, scale), c: se.color });
    });
    var vals = parts.filter(function (p) { return p.v !== null; }).sort(function (a, b) { return a.v - b.v; });
    var out = head + vals.map(function (p) {
      return scale === 'pct' ? p.k + ' ' + F.pct(p.v, 1) : p.k + ' ' + F.fixed(100 + p.v, 1);
    }).join(' · ');
    if (vals.length >= 2) {
      out += ' · 격차 ' + F.pct(vals[vals.length - 1].v - vals[0].v, 1).replace('+', '') + 'p (' +
        esc(vals[vals.length - 1].k) + ' ↔ ' + esc(vals[0].k) + ')';
    }
    return out;
  }

  /* ------------------------------------------------------------ 폭락 비교(원본 접힌 섹션)
   *
   * 나열은 시간 순 하나다(고점 날짜 오래된 것 → 최신). 다른 정렬·'가까운 순' 토글은 두지 않는다
   * (무아 님 2026-11-28). '현재와 닮은 날·거리'는 정렬 기준이 아니라 표시값이고, 거리에 가까운
   * 순위(1·2·3…)만 숫자로 붙인다.
   * '현재'는 사례가 아니라 지금 진행 중인 구간이라 목록 맨 끝(최신)에 따로 세우고 색·굵기로 구분한다.
   */

  /* 사례 나열 — 시간 순 하나. 고점 날짜 문자열(YYYY-MM-DD) 비교로 충분하다. */
  function casesChrono(list) {
    return (list || []).slice().sort(function (a, b) {
      var pa = String(a.peak || ''), pb = String(b.peak || '');
      return pa < pb ? -1 : (pa > pb ? 1 : 0);
    });
  }

  /* 전 사례 중 지금과 가장 닮은 하루(거리 최소) */
  function closestNowMatch(cases) {
    var best = null;
    (cases || []).forEach(function (c) {
      var m = c.now_match;
      if (!m || m.distance === null || m.distance === undefined) return;
      if (!best || m.distance < best.m.distance) best = { c: c, m: m };
    });
    return best;
  }

  /* 거리 가까움 순위 — { 사례id: 1 } (작을수록 닮음) */
  function distRanks(cases) {
    var arr = (cases || []).filter(function (c) {
      return c.now_match && c.now_match.distance !== null && c.now_match.distance !== undefined;
    }).sort(function (a, b) { return a.now_match.distance - b.now_match.distance; });
    var out = {};
    arr.forEach(function (c, i) { out[c.id] = i + 1; });
    return out;
  }

  /* 현재 — 최근 3개월(달력 3개월) 창의 최고점 → 그 뒤 최저점. 확정 종가만 쓴다(Data.scores.index).
     겹쳐 보기의 현재 선(ovToday: 고점 뒤 최저 종가)과 같은 규칙이라 표와 차트의 고점·저점·낙폭이 같다.
     실시간 체결값은 섞지 않는다 — 저점 날짜와 거래일 수가 장중에 흔들리기 때문이다.
     (겹쳐 보기 선만 실시간 값을 끝에 이어 붙이므로, 그 차이는 표 아래 각주에 적는다.) */
  var NOW_WIN_MONTHS = 3;
  function nowCase(t) {
    t = t || CT;
    /* 반도체 — data/crashes_sox.json 이 ^SOX 일봉으로 미리 계산해 둔 값을 그대로 쓴다(같은 틀의 값) */
    if (t === 'sox' && w.Data && Data.crashesSox) {
      var sn = Data.crashesSox.now;
      return {
        t: 'sox',
        from: sn.from, to: sn.to, peakI: sn.peakI, troughI: sn.troughI, lastI: sn.lastI,
        peak: sn.peak, peakClose: sn.peak_close, trough: sn.trough, troughClose: sn.trough_close,
        dd: sn.dd, daysToTrough: sn.days_to_trough, daysToRecovery: null,
        daysSinceTrough: sn.days_since_trough, closeDate: sn.as_of, close: sn.close,
        ddNow: sn.dd_now, aboveTrough: sn.above_trough, backPct: sn.backPct,
        chart: sn.chart, analog: closestNowMatch(Data.crashesSox.cases)
      };
    }
    var idx = (Data.scores && Data.scores.index) || [];
    if (idx.length < 5) return null;
    var lastI = idx.length - 1, last = idx[lastI];
    var t0 = new Date(last[0] + 'T00:00:00Z');
    if (isNaN(t0.getTime())) return null;
    var y = t0.getUTCFullYear(), m = t0.getUTCMonth() - NOW_WIN_MONTHS;
    while (m < 0) { m += 12; y -= 1; }
    var fromIso = new Date(Date.UTC(y, m, t0.getUTCDate())).toISOString().slice(0, 10);
    var from = 0, i;
    for (i = 0; i < idx.length; i++) { if (idx[i][0] >= fromIso) { from = i; break; } }
    var hi = from, lo = from;
    for (i = from; i <= lastI; i++) if (idx[i][1] > idx[hi][1]) hi = i;
    for (i = hi; i <= lastI; i++) if (idx[i][1] < idx[lo][1]) lo = i;
    var hiClose = idx[hi][1], loClose = idx[lo][1], cur = last[1];
    var recI = -1;
    for (i = lo + 1; i <= lastI; i++) if (idx[i][1] >= hiClose) { recI = i; break; }
    return {
      from: idx[from][0], to: last[0],
      peakI: hi, troughI: lo, lastI: lastI,
      peak: idx[hi][0], peakClose: hiClose,
      trough: idx[lo][0], troughClose: loClose,
      dd: hiClose > 0 ? (loClose / hiClose - 1) * 100 : null,
      daysToTrough: lo - hi,
      daysToRecovery: recI >= 0 ? recI - lo : null,
      daysSinceTrough: lastI - lo,
      closeDate: last[0], close: cur,
      ddNow: hiClose > 0 ? (cur / hiClose - 1) * 100 : null,        /* 전고점 대비 지금 */
      aboveTrough: loClose > 0 ? (cur / loClose - 1) * 100 : null,  /* 저점보다 얼마나 위 */
      backPct: hiClose > loClose ? (cur - loClose) / (hiClose - loClose) * 100 : null,
      analog: closestNowMatch(Data.crashes.cases)
    };
  }

  /* '현재'를 사례 상세와 같은 틀(경로 차트·값)로 그리기 위한 가짜 사례 객체 */
  function nowCaseForChart(nc) {
    if (nc && nc.chart) return nc.chart;   /* 반도체 — ^SOX 일봉으로 만든 경로를 그대로 */
    var idx = (Data.scores && Data.scores.index) || [];
    if (!nc || !idx.length) return null;
    var prePath = [], path = [], troughPath = [];
    for (var a = Math.max(0, nc.peakI - 252); a < nc.peakI; a++) {
      prePath.push([a - nc.peakI, (idx[a][1] / nc.peakClose - 1) * 100]);
    }
    for (var b = nc.peakI; b <= nc.lastI; b++) {
      path.push([b - nc.peakI, (idx[b][1] / nc.peakClose - 1) * 100]);
    }
    for (var c = Math.max(0, nc.troughI - 252); c <= nc.lastI; c++) {
      troughPath.push([c - nc.troughI, (idx[c][1] / nc.troughClose - 1) * 100]);
    }
    return {
      id: 'now', name: '현재', short: '현재', color: 'var(--blue)', tag: '2026 진행 중', index: '나스닥100',
      peak: nc.peak, peak_close: nc.peakClose, trough: nc.trough, trough_close: nc.troughClose,
      dd: nc.dd, days_to_trough: nc.daysToTrough, days_to_recovery: nc.daysToRecovery,
      prePath: prePath, path: path, troughPath: troughPath,
      markX: nc.troughI - nc.peakI, markY: nc.dd,
      preFrom: idx[Math.max(0, nc.peakI - 252)] ? idx[Math.max(0, nc.peakI - 252)][0] : null,
      troughFrom: idx[Math.max(0, nc.troughI - 252)] ? idx[Math.max(0, nc.troughI - 252)][0] : null,
      troughTo: nc.closeDate
    };
  }

  /* ── 핵심 표: '현재 ↔ 그 사례의 닮은 날' — 이 화면의 맨 위에 온다 */
  function matchPanelHtml(t) {
    t = t || CT;
    var now = cnow(t);
    var cases = casesChrono(cset(t).cases);
    var ranks = distRanks(cases);
    var nearest = closestNowMatch(cases);
    var nc = nowCase(t);
    var ddNow = (nc && nc.ddNow !== null && nc.ddNow !== undefined) ? nc.ddNow : now.dd;
    var basisDay = nc ? nc.closeDate : now.as_of;

    function fwdCell(v) {
      if (v === null || v === undefined) return '<td class="mono dim">—</td>';
      return '<td class="mono ' + (v < 0 ? 'neg' : 'pos') + '">' + F.pct(v, 1) + '</td>';
    }

    var matchRows = cases.map(function (c) {
      var m = c.now_match, rk = ranks[c.id];
      return '<tr class="g-crashrow' + (nearest && nearest.c.id === c.id ? ' g-near' : '') + '" data-case="' + c.id + '">' +
        '<td><b style="color:' + c.color + '">■</b> ' + esc(c.name) +
          (rk === 1 ? ' <span class="badge blue">가장 닮음</span>' : '') +
          (c.type ? '<div class="dim small">' + (c.type === '경제 위기' ? '<span class="badge red">경제 위기</span>' : '<span class="badge blue">업황 사이클</span>') + '</div>' : '') +
          '<div class="dim small">' + F.day(c.peak) + ' → ' + F.day(c.trough) + ' · ' + esc(c.index) + '</div></td>' +
        '<td class="mono">' + (m ? F.day(m.date) + '<div class="dim small">고점 +' + m.day + '일</div>' : '—') + '</td>' +
        fwdCell(m ? m.dd : null) +
        '<td class="mono neg">' + F.pct(ddNow, 1) + '</td>' +
        '<td class="mono">' + (m ? F.num(m.distance, 2) + (rk ? ' <span class="g-rank">' + rk + '위</span>' : '') : '—') + '</td>' +
        fwdCell(m ? m.fwd30 : null) + fwdCell(m ? m.fwd90 : null) +
        '</tr>';
    }).join('');

    /* 현재 행 — 시간 순 맨 끝(최신). 자기 값만 적고, 다른 사례의 수치를 옮겨 적지 않는다. */
    var nowMatchRow = nc
      ? '<tr class="g-nowrow g-crashrow" data-case="' + nowId(t) + '">' +
          '<td><b>현재</b> <span class="badge blue">2026</span><div class="dim small">진행 중 · ' + cindexName(t) + ' · 확정 종가 ' + F.day(nc.closeDate) + '</div></td>' +
          '<td class="mono dim">—</td><td class="mono dim">—</td>' +
          '<td class="mono neg">' + F.pct(ddNow, 1) + '</td>' +
          '<td class="mono dim">—</td><td class="mono dim">—</td><td class="mono dim">—</td>' +
        '</tr>'
      : '';

    var nowLine = nc
      ? '<div class="g-nowline" id="gNowLine">' +
          '<span class="lab">현재 기준</span> ' +
          '<span class="tx">낙폭 <b class="neg">' + F.pct(ddNow, 1) + '</b>' +
            (nearest ? ' · 거리 최소 <b>' + F.num(nearest.m.distance, 2) + '</b> (' + esc(nearest.c.name) + ')' : '') +
            ' · 확정 종가 ' + F.day(nc.closeDate) + '</span>' +
        '</div>'
      : '';

    return '<article class="panel g-corepanel" id="gNowMatch">' +
        '<div class="row" style="justify-content:space-between;align-items:baseline">' +
          '<div class="g-sub" style="margin:0">현재와 닮은 날 비교</div>' +
          '<span class="g-cap" style="margin:0">기준 = 확정 종가 ' + F.day(basisDay) + '</span></div>' +
        '<p class="note" style="margin:4px 0 6px">지금(현재)과 가장 닮은 날을 사례별로 골라 나란히 봅니다. 사례는 <b>고점 날짜 시간 순</b>, <b>현재</b>는 맨 끝입니다.</p>' +
        nowLine +
        '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
          '<th>사례</th><th>그 사례와 닮은 날</th><th>그날 낙폭</th><th>지금 낙폭</th><th>지표 거리</th><th>그 뒤 30일</th><th>그 뒤 90일</th>' +
        '</tr></thead><tbody>' + matchRows + nowMatchRow + '</tbody></table></div>' +
        '<p class="note">각 사례 안에서 <b>현재와 지표가 가장 가까운 하루</b>를 골랐습니다. 비교의 두 축은 <b>현재</b>와 <b>그 사례의 그 하루</b>입니다. ' +
          '지표 거리 = 네 지표(낙폭·200일선·RSI·VIX)의 차이를 각 10눈금으로 나눈 평균 — 작을수록 닮았습니다. 옆 숫자는 가까운 순위(1 = 가장 닮은 사례). ' +
          'VIX 자료가 없는 사례(1929·1987 · 반도체 1996~2004)는 남은 지표로만 셉니다. 30·90일 = 그 하루 뒤 그만큼 거래일이 지난 뒤 수익률, 자료에 없는 칸은 —입니다. 줄을 누르면 사례 상세가 열립니다.</p>' +
      '</article>';
  }

  function crashSectionHtml(detailId, t) {
    t = t || CT;
    var now = cnow(t);
    var cases = casesChrono(cset(t).cases);
    var ranks = distRanks(cases);
    var nearest = closestNowMatch(cases);
    var nc = nowCase(t);
    var basisDay = nc ? nc.closeDate : now.as_of;
    var isSox = (t === 'sox');
    /* 유형 배지 — 반도체 8사례만 '업황 사이클 / 경제 위기' 두 갈래를 단다(보고서 2쪽 표와 같은 구분) */
    function typeBadge(c) {
      if (!c.type) return '';
      return ' <span class="badge ' + (c.type === '경제 위기' ? 'red' : 'blue') + '">' + esc(c.type) + '</span>';
    }
    var chronoTxt = isSox
      ? '1996 → 1998 → 2000 → 2004 → 2008 → 2020 → 2022 → 2025 → 현재(2026)'
      : '1929 → 1987 → 2000 → 2008 → 2020 → 2025 → 현재(2026)';
    var basisTxt = isSox
      ? '반도체 SOX는 확정 종가 ' + F.day(now.as_of) + '(야후 ^SOX 일봉)'
      : '현재 값은 확정 종가만 씁니다';

    /* ── 경로 표: 사례 | 고점 → 저점 | 최대 낙폭 | 저점까지 | 회복까지 */
    var pathRows = cases.map(function (c) {
      return '<tr class="g-crashrow" data-case="' + c.id + '">' +
        '<td><b style="color:' + c.color + '">■</b> ' + esc(c.name) + typeBadge(c) + '<div class="dim small">' + esc(c.tag) + '</div></td>' +
        '<td class="mono">' + F.day(c.peak) + ' <span class="dim">' + F.fixed(c.peak_close, 2) + '</span>' +
          '<div class="dim small">→ ' + F.day(c.trough) + ' <span>' + F.fixed(c.trough_close, 2) + '</span></div></td>' +
        '<td class="mono neg">' + F.pct(c.dd, 1) + '</td>' +
        '<td class="mono">' + F.int(c.days_to_trough) + '</td>' +
        '<td class="mono">' + F.int(c.days_to_recovery) + '</td>' +
        '</tr>';
    }).join('');

    var nowPathRow = '';
    if (nc) {
      var recCell = nc.daysToRecovery !== null
        ? F.int(nc.daysToRecovery) + '<div class="dim small">저점 ' + nc.daysSinceTrough + '거래일 뒤 회복</div>'
        : '<b>미회복</b><div class="dim small">저점 ' + F.pct(nc.aboveTrough, 1) + ' · ' + nc.daysSinceTrough + '거래일째</div>';
      nowPathRow = '<tr class="g-nowrow g-crashrow" data-case="' + nowId(t) + '">' +
        '<td><b>현재</b> <span class="badge blue">2026</span><div class="dim small">진행 중 · ' + cindexName(t) + ' · 확정 종가 ' + F.day(nc.closeDate) + '</div></td>' +
        '<td class="mono">' + F.day(nc.peak) + ' <span class="dim">' + F.fixed(nc.peakClose, 2) + '</span>' +
          '<div class="dim small">→ ' + F.day(nc.trough) + ' <span>' + F.fixed(nc.troughClose, 2) + '</span></div></td>' +
        '<td class="mono neg">' + F.pct(nc.dd, 1) + '</td>' +
        '<td class="mono">' + F.int(nc.daysToTrough) + '</td>' +
        '<td class="mono">' + recCell + '</td>' +
        '</tr>';
    }

    var cards = cases.map(function (c) {
      var m = c.now_match, rk = ranks[c.id];
      return '<a class="case-card' + (nearest && nearest.c.id === c.id ? ' g-nearcard' : '') + '" href="#/gauge/crash/' + c.id + '" style="border-left-color:' + c.color + '">' +
        '<div class="top"><span class="nm">' + esc(c.short) + (rk ? ' <span class="g-rank">' + rk + '위</span>' : '') + '</span><span class="dd">' + F.pct(c.dd, 1) + '</span></div>' +
        (c.type ? '<div class="meta">' + typeBadge(c).trim() + '</div>' : '') +
        '<div class="meta">' + esc(c.name) + ' · 저점까지 ' + F.int(c.days_to_trough) + '거래일 · 회복 ' + F.int(c.days_to_recovery) + '거래일</div>' +
        (m ? '<div class="meta">' + esc(c.name) + '와 닮은 날 ' + F.day(m.date) + ' (고점 +' + m.day + '일) · 거리 ' + F.num(m.distance, 2) +
          ' · 30일 ' + (m.fwd30 === null || m.fwd30 === undefined ? '—' : F.pct(m.fwd30, 1)) + '</div>' : '') +
        '</a>';
    }).join('');

    if (nc) {
      cards += '<a class="case-card g-nowcard" href="#/gauge/crash/' + nowId(t) + '">' +
        '<div class="top"><span class="nm">현재 <span class="badge blue">2026</span></span><span class="dd neg">' + F.pct(nc.dd, 1) + '</span></div>' +
        '<div class="meta">2026 진행 중 · ' + (isSox ? 'SOX 고점' : '최근 3개월 고점') + ' ' + F.day(nc.peak) + ' → 저점 ' + F.day(nc.trough) + '</div>' +
        '<div class="meta">저점까지 ' + F.int(nc.daysToTrough) + '거래일 · ' +
          (nc.daysToRecovery !== null ? '회복 ' + F.int(nc.daysToRecovery) + '거래일' : '미회복(전고점 ' + F.pct(nc.ddNow, 1) + ')') +
          ' · 확정 종가 ' + F.day(nc.closeDate) + ' → 눌러서 현재 상세</div>' +
        '</a>';
    }

    var liveNote = (function () {
      var np = ovNowPoint();
      return np && np.src === 'live' ? ' (겹쳐 보기 현재 선은 ' + F.pct(np.dd, 1) + ' · ' + esc(np.label) + ')' : '';
    })();

    /* ── 핵심 표가 맨 위, 그다음 지표 근거 → 겹쳐 보기 → 경로 표·카드 */
    var geoPanel =
      '<article class="panel">' +
        '<div class="row" style="justify-content:space-between"><div class="g-sub" style="margin:0">현재 지표 — 거리 계산에 쓴 값</div>' +
          '<span class="badge live">' + esc(now.source) + ' · ' + F.day(now.as_of) + '</span></div>' +
        '<dl class="kv" style="margin-top:8px">' +
          '<div><dt>지수 종가</dt><dd>' + F.fixed(now.close, 2) + '</dd></div>' +
          '<div><dt>고점 대비 낙폭</dt><dd class="neg">' + F.pct(now.dd, 2) + '</dd></div>' +
          '<div><dt>고점 · 경과</dt><dd>' + F.day(now.peak_date) + ' <small>' + now.offset + '거래일</small></dd></div>' +
          '<div><dt>200일선 이격</dt><dd>' + F.pct(now.gap, 2) + '</dd></div>' +
          '<div><dt>일간 RSI(14)</dt><dd>' + F.num(now.rsi) + '</dd></div>' +
          '<div><dt>VIX / 50일 평균</dt><dd>' + F.fixed(now.vix, 2) + ' <small>' + F.num(now.vix_ratio, 2) + '배 · 1년 ' + F.num(now.vix_pct, 1) + '%</small></dd></div>' +
        '</dl>' +
        '<p class="note">' + esc(now.window_note) + '</p>' +
      '</article>';

    var pathPanel =
      '<article class="panel">' +
        '<div class="row" style="justify-content:space-between;align-items:baseline">' +
          '<div class="g-sub" style="margin:0">사례 경로 — 고점 → 저점, 회복까지</div>' +
          '<span class="g-cap" style="margin:0">시간 순 · 현재 맨 끝</span></div>' +
        '<div class="tbl-wrap" style="margin-top:8px"><table class="tbl"><thead><tr>' +
          '<th>사례</th><th>고점 → 저점</th><th>최대 낙폭</th><th>저점까지</th><th>회복까지</th>' +
        '</tr></thead><tbody>' + pathRows + nowPathRow + '</tbody></table></div>' +
        '<p class="note"><b>나열은 고점 날짜 시간 순 하나입니다</b> — ' + chronoTxt + '. ' +
          '\'현재\'는 사례로 섞지 않고 맨 끝 최신에 세웠습니다. ' + basisTxt + ' — 지수 마지막 종가 ' + F.day(basisDay) +
          (Data.gauge && Data.gauge.as_of ? ' · 점수 산출 기준일 ' + F.day(Data.gauge.as_of) + '(gauge.json)' : '') + '. ' +
          (nc ? (isSox
            ? 'SOX 고점 ' + F.day(nc.peak) + ' → 지금까지 ' + F.int(nc.lastI - nc.peakI) + '거래일, 저점 ' + F.day(nc.trough) + ' 이후 최저 종가로 계산했고, 회복은 전고점 종가를 다시 넘은 날입니다.'
            : '최근 ' + NOW_WIN_MONTHS + '개월(' + F.day(nc.from) + '~' + F.day(nc.to) + ') 안 최고점 → 그 뒤 최저 종가로 계산했고, 회복은 전고점 종가를 다시 넘은 날입니다.') : '') +
          ' 저점까지·회복까지는 <b>거래일</b> 수입니다.</p>' +
        '<p class="note">겹쳐 보기의 현재 선과 같은 규칙(최근 고점 → 그 뒤 최저 종가)이라 고점·저점·낙폭이 같습니다. ' +
          '그 선만 실시간 체결이 있으면 끝에 그 값을 이어 붙이므로 표의 확정 종가 값과 지금 낙폭이 다를 수 있습니다' + liveNote + '.</p>' +
        '<div class="case-grid" style="margin-top:10px">' + cards + '</div>' +
      '</article>';

    var html = matchPanelHtml(t) + geoPanel + overlapCard(cases) + pathPanel;

    if (detailId) {
      var c = Data.caseById(detailId);
      html += c ? crashDetailHtml(c) : '<div class="panel"><div class="empty">없는 사례입니다. <a href="#/gauge">매수 지표로</a></div></div>';
    }
    return html;
  }

  function crashDetailHtml(c) {
    var cases = (w.Data && Data.caseSet) ? Data.caseSet(c.id).cases : cset(CT).cases;
    var ct = (w.Data && Data.caseTarget) ? Data.caseTarget(c.id) : CT;
    var cnowv = cnow(ct);
    var navList = casesChrono(cases).concat([{ id: nowId(ct), short: '현재' }]);
    var nIdx = -1;
    for (var k = 0; k < navList.length; k++) if (navList[k].id === c.id) nIdx = k;
    var prev = navList[(nIdx - 1 + navList.length) % navList.length];
    var next = navList[(nIdx + 1) % navList.length];
    var m = c.now_match;
    var rk = distRanks(cases)[c.id];
    var rankText = rk ? rk + '위' : '순위 없음';
    /* 현재와 그 사례의 그 하루를 나란히 — 지표 차이까지 */
    function cmpRow(label, curV, dayV, digits, unit) {
      var d = (curV === null || curV === undefined || dayV === null || dayV === undefined) ? null : (dayV - curV);
      function vv(v) { return (v === null || v === undefined) ? '—' : F.fixed(v, digits) + (unit || ''); }
      return '<tr><td>' + label + '</td>' +
        '<td class="mono">' + vv(curV) + '</td>' +
        '<td class="mono">' + vv(dayV) + '</td>' +
        '<td class="mono ' + (d === null ? 'dim' : (d < 0 ? 'neg' : 'pos')) + '">' + (d === null ? '—' : F.signed(d, digits) + (unit || '')) + '</td></tr>';
    }
    function metric(label, val, unit, digits) {
      return '<div><dt>' + label + '</dt><dd>' + (val === null || val === undefined ? '—' : F.fixed(val, digits === undefined ? 2 : digits)) +
        (val === null || val === undefined ? '' : (unit || '')) + '</dd></div>';
    }
    var picks = [0, 5, 10, 22, 30, 45, 60, 90, 120, 180, 252];
    var pointRows = picks.map(function (d) {
      var p = null;
      (c.path || []).forEach(function (q) { if (Math.abs(q[0] - d) <= 1.5) p = q; });
      return '<tr><td class="mono">+' + d + '</td><td class="mono">' + (p ? F.pct(p[1], 2) : '—') + '</td></tr>';
    }).join('');

    return '<article class="panel g-case-detail" id="gCase" data-case-id="' + c.id + '">' +
      '<div class="row" style="justify-content:space-between"><div><div class="g-sub" style="margin:0;color:' + c.color + '">' + esc(c.name) + '</div>' +
        '<div class="g-cap">' + esc(c.tag) + ' · ' + esc(c.index) + ' 기준 · 고점 ' + F.day(c.peak) + ' (' + F.fixed(c.peak_close, 2) + ') → 저점 ' +
          F.day(c.trough) + ' (' + F.fixed(c.trough_close, 2) + ')</div></div>' +
        '<a class="btn ghost sm" href="#/gauge/crash">목록으로</a></div>' +
      '<div class="row" style="justify-content:space-between;margin-top:10px"><div class="g-sub" style="margin:0">경로</div>' +
        '<span class="g-seg"><button type="button" data-scale="peak">고점 기준</button><button type="button" data-scale="trough">저점 기준</button></span></div>' +
      '<div class="chart-box" id="gCaseChart"></div>' +
      '<p class="note" id="gCaseNote"></p>' +
      '<div class="grid g2" style="margin-top:12px">' +
        '<div><div class="g-sub">사례 값</div><dl class="kv">' +
          metric('최대 낙폭', c.dd, '%', 1) +
          metric('저점까지', c.days_to_trough, '거래일', 0) +
          metric('전고점 회복까지', c.days_to_recovery, '거래일', 0) +
          '<div><dt>최악의 하루</dt><dd style="font-size:13px">' + esc(c.worst || '—') + '</dd></div>' +
          '<div><dt>' + BUY + '점 첫 돌파</dt><dd style="font-size:13px">' + esc(c.first90 || '—') + '</dd></div>' +
          metric('고점 당시 점수', c.peak_score, '점', 0) +
          metric('저점 당시 점수', c.trough_score, '점', 0) +
        '</dl></div>' +
        '<div><div class="g-sub">고점 당시 지표</div><dl class="kv">' +
          metric('RSI(14)', c.peak_rsi, '', 1) +
          metric('200일선 이격', c.peak_gap, '%', 1) +
          metric('VIX', c.peak_vix, '', 2) +
          metric('20일 실현변동성', c.peak_vol, '%', 1) +
          metric('CAPE', c.peak_cape, '', 2) +
          metric('미 10년 금리', c.peak_10y, '%', 2) +
        '</dl><p class="note">비어 있는 값(—)은 원본에 그 값이 없는 것입니다. 지어내지 않았습니다.</p></div>' +
      '</div>' +
      (m ? '<div style="margin-top:12px"><div class="row" style="justify-content:space-between"><div class="g-sub" style="margin:0">' + esc(c.name) + '와 닮은 날</div>' +
        '<span class="badge blue">거리 ' + F.num(m.distance, 2) + ' · ' + rankText + '</span></div>' +
        '<p class="sub-line">그 사례 안에서 <b>현재와 지표가 가장 가까운 하루</b>입니다 — ' + F.day(m.date) + ' (고점 +' + m.day + '거래일)</p>' +
        '<div class="tbl-wrap" style="margin-top:8px;border:0"><table class="tbl g-cmp"><thead><tr><th>지표</th><th>현재</th><th>' + F.day(m.date) + '</th><th>차이</th></tr></thead><tbody>' +
          cmpRow('고점 대비 낙폭', cnowv.dd, m.dd, 1, '%') +
          cmpRow('200일선 이격', cnowv.gap, m.gap, 1, '%') +
          cmpRow('일간 RSI(14)', cnowv.rsi, m.rsi, 1, '') +
          cmpRow('VIX', cnowv.vix, m.vix, 2, '') +
        '</tbody></table></div>' +
        '<dl class="kv" style="margin-top:10px">' +
          '<div><dt>그 날 이후 30거래일</dt><dd class="' + (m.fwd30 !== null && m.fwd30 < 0 ? 'neg' : 'pos') + '">' + F.pct(m.fwd30, 1) + '</dd></div>' +
          '<div><dt>90거래일</dt><dd class="' + (m.fwd90 !== null && m.fwd90 < 0 ? 'neg' : 'pos') + '">' + F.pct(m.fwd90, 1) + '</dd></div>' +
          '<div><dt>180거래일</dt><dd class="' + (m.fwd180 !== null && m.fwd180 < 0 ? 'neg' : 'pos') + '">' + F.pct(m.fwd180, 1) + '</dd></div>' +
        '</dl>' +
        '<p class="sub-line" style="margin-top:8px">같은 경과일(지금 = 고점 +' + cnowv.offset + '거래일)에서 이 사례의 낙폭은 ' +
          (c.sameDay === null || c.sameDay === undefined ? '—' : F.pct(c.sameDay, 1)) + ' 입니다.</p>' +
        '<div class="notice"><b>닮은 지점은 \'그때 이랬다\'만 알려줍니다.</b> \'그래서 그다음에 왜 그렇게 됐는지\'는 알려주지 않습니다.' +
          (m.metricsUsed < 4 ? '<div class="dim small" style="margin-top:4px">이 사례는 원본 자료에 VIX가 없어 <b>세 지표로만</b> 거리를 쟀습니다.</div>' : '') + '</div>' +
        /* 2026-12-07 — '과거 대입(검증)' 화면을 뺐으므로 그리로 가던 단추도 뺐다. */
        '</div>' : '') +
      '<div class="grid g2" style="margin-top:12px">' +
        '<div><div class="g-sub">고점에서 보였던 것</div><ul class="list">' + (c.seen || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
        '<div><div class="g-sub">끝까지 보이지 않던 것</div><ul class="list">' + (c.unseen || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
      '</div>' +
      '<div style="margin-top:12px"><div class="g-sub">고점 이후 낙폭표</div>' +
        '<div class="tbl-wrap" style="max-height:300px;overflow-y:auto"><table class="tbl"><thead><tr><th>고점 +경과일</th><th>낙폭</th></tr></thead><tbody>' +
        pointRows + '</tbody></table></div>' +
        (c.ref ? '<p class="note">참고 — 원본 PDF가 지목한 가장 가까운 날: ' + F.day(c.ref.date) + ' (고점 +' + c.ref.d + ', 낙폭 ' + F.pct(c.ref.dd, 1) + ')</p>' : '') +
      '</div>' +
      '<div class="row" style="justify-content:space-between;margin-top:10px">' +
        '<a class="btn ghost sm" href="#/gauge/crash/' + prev.id + '">← ' + esc(prev.short) + '</a>' +
        '<a class="btn ghost sm" href="#/gauge/crash">목록</a>' +
        '<a class="btn ghost sm" href="#/gauge/crash/' + next.id + '">' + esc(next.short) + ' →</a>' +
      '</div>' +
    '</article>';
  }

  /* ------------------------------------------------------------ 차트 그리기 */

  /* 최고 점수(가장 공포·최대 낙폭) 자리와 오늘 자리 — 폭락 비교(drawDateOverlap)의 오늘 표시와
     같은 규칙: 세로 점선(4 3) + 점 + 값 라벨. 라벨은 원칙적으로 점 위에 두고,
     두 점이 화면에서 가까우면(가로·세로 모두) 빨간 라벨만 점 아래로 내려 겹치지 않게 한다.
     오늘 자리가 곧 최고점이면 점 하나에 고리(빨강)와 "최고·오늘" 라벨을 함께 둔다. */
  function basisMarks(pts, host, padL, padR, yPix) {
    var n = pts.length;
    var maxV = -Infinity, i;
    for (i = 0; i < n; i++) if (pts[i][1] > maxV) maxV = pts[i][1];
    var maxI = [];
    for (i = 0; i < n; i++) if (pts[i][1] >= maxV - 0.05) maxI.push(i);
    var lastI = n - 1, lastY = pts[lastI][1];
    var same = (maxV - lastY <= 0.05);
    /* 화면 픽셀로 어느 만큼 보이는지 — 라벨을 엇을지 정한다 */
    var iw = Math.max(280, (host && host.clientWidth) || 340) - padL - padR;
    var hiI = maxI[maxI.length - 1];
    var px = function (ix) { return padL + (ix / Math.max(1, n - 1)) * iw; };
    var hNear = Math.abs(px(lastI) - px(hiI)) < 96;
    var vNear = yPix ? Math.abs(yPix(maxV) - yPix(lastY)) < 18 : false;
    var day = function (d) { return F.day(d).slice(2); };

    var vl = [], mk = [];
    if (same) {
      vl.push({ x: lastI, color: 'var(--green)', dash: '4 3' });
    } else {
      vl.push({ x: maxI[0], color: 'var(--red)', dash: '4 3' });
      if (hiI !== maxI[0]) vl.push({ x: hiI, color: 'var(--red)', dash: '4 3' });
      vl.push({ x: lastI, color: 'var(--green)', dash: '4 3' });
    }

    if (same) {
      /* 오늘 = 최고점 — 빨간 고리 둘레에 초록 점, 라벨 하나로 둘 다 */
      mk.push({ x: lastI, y: lastY, color: 'var(--red)', r: 6.6, hollow: true });
      mk.push({ x: lastI, y: lastY, color: 'var(--green)', r: 3.6, bg: true, label: '최고·오늘 ' + F.num(lastY) + ' · ' + day(pts[lastI][0]), dy: 9 });
    } else {
      maxI.forEach(function (ix) { mk.push({ x: ix, y: pts[ix][1], color: 'var(--red)', r: 4 }); });
      mk.push({ x: hiI, y: maxV, color: 'var(--red)', r: 4.6, bg: true,
        label: '최고 ' + F.num(maxV) + ' · ' + day(pts[hiI][0]), dy: (hNear && vNear) ? -20 : 7 });
      mk.push({ x: lastI, y: lastY, color: 'var(--green)', r: 4, bg: true,
        label: '오늘 ' + F.num(lastY), dy: 7 });
    }
    return { vlines: vl, markers: mk, maxV: maxV, maxI: maxI, same: same };
  }

  function drawCharts(view, t, monthPts, nowScore) {
    var host = el('#gMonth', view);
    if (host && monthPts.length >= 2) {
      var lo = Math.max(0, Math.min.apply(null, monthPts.map(function (p) { return p[1]; })) - 3);
      var hi = Math.min(100, Math.max.apply(null, monthPts.map(function (p) { return p[1]; })) + 3);
      var mm = basisMarks(monthPts, host, 46, 16, function (v) { return 22 + (160 - 22 - 26) * (1 - (v - lo) / (hi - lo || 1)); });
      Charts.line(host, {
        height: 160,
        pad: { l: 46, r: 16, t: 22, b: 26 },
        series: [{ name: '밸류게이지', color: '#6a9ae0', points: monthPts.map(function (p, i) { return [i, p[1]]; }), width: 1.8 }],
        xMin: 0, xMax: monthPts.length - 1, yMin: lo, yMax: hi,
        yTicks: [Math.round(lo), BUY, Math.round(hi)].filter(function (v, i2, arr) { return arr.indexOf(v) === i2; }).sort(function (a, b) { return a - b; }),
        xTicks: [{ x: 0, label: F.day(monthPts[0][0]).slice(5) }, { x: monthPts.length - 1, label: F.day(monthPts[monthPts.length - 1][0]).slice(5) }],
        hlines: [{ y: BUY, color: '#3f8168', label: String(BUY), dash: '4 4' }],
        vlines: mm.vlines, markers: mm.markers
      });
      if (w.ChartFS) w.ChartFS.attach(host, { id: 'gMonth|' + t, title: tname(t) + ' · 밸류게이지 최근 한 달', short: tname(t) + ' · 밸류게이지 한 달' });
    } else if (host) {
      host.innerHTML = '<div class="empty">이력이 쌓이는 중입니다.</div>';
    }

    var flow = el('#gFlow', view);
    var weekly = (Data.gauge.weekly[t] || []).map(function (p) { return p.slice(); });
    /* 원본과 같이 마지막 주는 '오늘 값 그대로' — 카드의 점수와 차트 끝점이 어긋나지 않게 */
    if (weekly.length && nowScore !== undefined && nowScore !== null) {
      weekly[weekly.length - 1][1] = nowScore;
    }
    if (flow && weekly.length >= 3) {
      var pts = weekly.map(function (p, i) { return [i, p[1]]; });
      /* 가로 눈금 — 해가 바뀌는 첫 주에 2년 간격으로 */
      var ticks = [];
      var lastYear = '';
      weekly.forEach(function (p, i) {
        var y = p[0].slice(0, 4);
        if (y === lastYear) return;
        lastYear = y;
        if (Number(y) % 2 === 0) ticks.push({ x: i, label: y.slice(2) + '년' });
      });
      if (!ticks.length || ticks[ticks.length - 1].x !== weekly.length - 1) {
        ticks.push({ x: weekly.length - 1, label: weekly[weekly.length - 1][0].slice(2, 4) + '년' });
      }
      var fm = basisMarks(weekly, flow, 46, 16, function (v) { return 22 + (180 - 22 - 26) * (1 - (v - 30) / 70); });
      Charts.line(flow, {
        height: 180,
        pad: { l: 46, r: 16, t: 22, b: 26 },
        series: [{ name: '밸류게이지', color: '#6a9ae0', points: pts, width: 1.7 }],
        xMin: 0, xMax: weekly.length - 1, yMin: 30, yMax: 100,
        yTicks: [30, 60, 80, 100], xTicks: ticks,
        hlines: [{ y: BUY, color: '#3f8168', label: String(BUY), dash: '4 4' }],
        vlines: fm.vlines, markers: fm.markers
      });
      if (w.ChartFS) w.ChartFS.attach(flow, { id: 'gFlow|' + t, title: tname(t) + ' · 밸류게이지 전체 흐름', short: tname(t) + ' · 밸류게이지 전체' });
    } else if (flow) {
      flow.innerHTML = '<div class="empty">이력이 쌓이는 중입니다.</div>';
    }
  }

  function drawCrashChart(view, c) {
    var host = el('#gCaseChart', view);
    if (!host) return;
    if (crashScale === 'trough') {
      var pts = (c.troughPath || []).map(function (p) { return [p[0], p[1]]; });
      if (!pts.length) { host.innerHTML = '<div class="empty">저점 기준 경로가 없습니다.</div>'; return; }
      var xMinP = pts[0][0], xMaxP = pts[pts.length - 1][0];
      Charts.line(host, {
        height: 260,
        series: [{ name: '저점 대비', color: c.color, points: pts }],
        xMin: xMinP, xMax: xMaxP,
        xTicks: [xMinP, -126, 0, 126, xMaxP]
          .filter(function (x) { return x >= xMinP && x <= xMaxP; })
          .filter(function (x, i2, arr) { return arr.indexOf(x) === i2; })
          .map(function (x) { return { x: x, label: (x > 0 ? '+' : '') + x }; }),
        hlines: [{ y: 0, color: '#5d7096', label: '저점 = 0%', dash: '4 4' }],
        markers: [{ x: 0, y: 0, color: c.color, label: '저점', r: 4 }],
        yDigits: 0
      });
      el('#gCaseNote', view).textContent = '저점 종가를 0%로 두고 저점 ' + Math.abs(xMinP) + '거래일 전부터 ' + xMaxP + '거래일 뒤까지. 자료: ' +
        (c.troughFrom || '?') + ' ~ ' + (c.troughTo || '?') + '. 세로축은 저점 대비 %입니다.';
    } else {
      var all = (c.prePath || []).concat(c.path || []).map(function (p) { return [p[0], p[1]]; });
      if (!all.length) { host.innerHTML = '<div class="empty">고점 기준 경로가 없습니다.</div>'; return; }
      var minY = Math.min.apply(null, all.map(function (p) { return p[1]; }));
      var ti = 0;
      all.forEach(function (p, i) { if (p[1] < all[ti][1]) ti = i; });
      var xMinX = all[0][0], xMaxX = all[all.length - 1][0];
      Charts.line(host, {
        height: 260,
        series: [{ name: '고점 대비', color: c.color, points: all }],
        xMin: xMinX, xMax: xMaxX,
        xTicks: [{ x: -252, label: '-252' }, { x: 0, label: '고점' }, { x: 126, label: '+126' }, { x: xMaxX, label: '+' + xMaxX }]
          .filter(function (t) { return t.x >= xMinX && t.x <= xMaxX; })
          .filter(function (t, i2, arr) { return arr.map(function (z) { return z.x; }).indexOf(t.x) === i2; }),
        yMin: Math.min(0, Math.floor(minY / 10) * 10), yMax: 10,
        hlines: [{ y: 0, color: '#5d7096', label: '고점 = 0%' }],
        vlines: [{ x: 0, color: '#5d7096' }],
        markers: [{ x: (c.markX !== undefined ? c.markX : all[ti][0]), y: (c.markY !== undefined ? c.markY : all[ti][1]),
          color: '#e8ecf4', label: '최저 ' + F.pct(c.markY !== undefined ? c.markY : all[ti][1], 1), r: 4 }],
        yDigits: 0
      });
      el('#gCaseNote', view).textContent = '고점 종가를 0%로 두고 고점 ' + Math.abs(xMinX) + '거래일 전부터 ' + xMaxX + '거래일 뒤까지. 고점 전 자료는 ' +
        (c.preFrom ? c.preFrom + '부터' : '없음') + ' · 일별 종가 선.';
    }
    if (w.ChartFS) w.ChartFS.attach(host, {
      id: 'gCaseChart|' + c.id + '|' + crashScale,
      title: c.name + ' · ' + (crashScale === 'trough' ? '저점' : '고점') + ' 기준 경로',
      short: (c.short || c.name) + ' · ' + (crashScale === 'trough' ? '저점' : '고점') + ' 경로'
    });
  }

  /* ------------------------------------------------------------ 실시간 갱신(점수·막대·레이더) */

  /* 한 벌(snapshot)에서 점수·막대·판정·레이더·가격·표를 같은 순간에 다시 그린다.
     슬라이더를 움직이면 이 함수 하나만 돌므로 일부만 갱신되는 일이 없다. */
  function updateLive(view, t) {
    var snap = snapshot(t);
    var values = snap.values, result = snap.result, axes = snap.axes;
    var v = verdictFor(t, result.score, snap.verdict, values);
    var meta = liveInfo(t);
    var info = priceInfo(snap);

    var priceEl = el('#gPrice', view); if (priceEl) priceEl.textContent = '$' + F.fixed(info.price, 2);
    var ptag = el('#gPriceTag', view);
    if (ptag) { ptag.textContent = info.tag; ptag.className = 'badge ' + info.badgeCls; }
    var pnote = el('#gPriceNote', view); if (pnote) pnote.innerHTML = priceNoteHtml(snap, info);
    var duo = el('#gDuo', view); if (duo) duo.outerHTML = duoHtml(snap, meta);   /* innerHTML 로 넣으면 같은 id 가 안에 한 번 더 생긴다 */
    var baseLine = el('#gBaseLine', view); if (baseLine) baseLine.innerHTML = '보는 값 — ' + esc(basisLineText(snap, meta)) + ' · 홈·증시와 같은 기준';
    var srcEl = el('#gSrc', view); if (srcEl) srcEl.innerHTML = srcNoteHtml(meta);
    var six = el('#gSix', view); if (six) six.innerHTML = sixLine(values);
    var mnote = el('#gModeNote', view); if (mnote) mnote.innerHTML = modeNote(snap);
    var topHead = el('#gTopHead', view); if (topHead) topHead.textContent = inputHeadText(snap, meta);

    var scoreEl = el('#gScore', view); if (scoreEl) scoreEl.textContent = trim1(result.score);
    var badge = el('#gBadge', view);
    if (badge) {
      badge.textContent = badgeFor(t, result.score, values);
      badge.className = 'badge ' + (result.score >= BUY ? (brakeState(t, values) && !brakeState(t, values).pass ? 'amber' : 'good') : 'grey');
    }
    var simD = el('[data-sim="dd"]', view), simM = el('[data-sim="months"]', view);
    var bs = brakeState(t, values);
    if (bs && simD && document.activeElement !== simD) simD.value = Math.abs(bs.dd).toFixed(1);
    if (bs && simM && document.activeElement !== simM) simM.value = Number(bs.months).toFixed(1);
    var brEl = el('#gBrake', view);
    if (brEl) {
      var tmp = document.createElement('div');
      tmp.innerHTML = brakeHtml(t, values);
      var fresh = tmp.firstChild;
      if (fresh) brEl.parentNode.replaceChild(fresh, brEl);
    }
    var vd = el('#gVerdict', view);
    if (vd) { vd.textContent = v.label; vd.className = 'g-verdict g-tone-' + v.tone; }
    var vs = el('#gVerdictSub', view); if (vs) vs.textContent = v.sub;
    var bar = el('#gBar', view); if (bar) bar.style.width = Math.max(0, Math.min(100, result.score)) + '%';
    var hint = el('#gHint', view);
    if (hint) hint.textContent = result.score >= BUY
      ? '지금 매수 구간(' + BUY + ' 이상)입니다'
      : '매수 구간(' + BUY + ')까지 ' + trim1(BUY - result.score) + '점 남았습니다';
    var ct = el('#gContrib', view); if (ct) ct.textContent = contribText(result);
    var radar = el('#gRadar', view); if (radar) radar.innerHTML = radarSvg(axes);
    var state = el('#gState', view); if (state) state.innerHTML = stateHtml(axes, result.score);

    if (el('#ovChart', view)) drawOverlap(view, cset(t).cases);

    var rows = el('#gTrackTable', view);
    if (rows) {
      rows.innerHTML = result.rows.map(function (r) {
        return '<tr><td>' + esc(r.name) + '</td><td class="mono">' + (r.value === null ? '—' : fmtVal(r.key, r.value) + esc(r.unit || '')) +
          '</td><td class="mono">' + (r.converted === null ? '—' : F.num(r.converted)) +
          '</td><td class="mono">' + (r.contribution === null ? '—' : F.signed(r.contribution, 1)) + '</td></tr>';
      }).join('');
    }
    var sum = el('#gTrackSum', view);
    if (sum) sum.textContent = '값이 없는 지표는 빼고 남은 가중치 합(' + F.fixed(result.weightSum, 2) +
      ')으로 나눕니다. 기여도 합 ÷ 가중치 합 = ' + F.num(result.score) + '점.';

    /* 최근 한 달 일봉의 지금 점·점수 선도 같은 값에서 다시 그린다 */
    var barsHost = el('#gBars', view);
    if (barsHost) {
      var bars = monthBars(t), ld = meta && meta.barLive ? meta.barLive : null;
      barsHost.innerHTML = candleSvg(bars, ld, info.price, info.tag);
      attachBarsFs(barsHost, t);
      var bsum = el('#gBarsSum', view);
      if (bsum) bsum.textContent = barSummary(bars, ld);
    }
    if (el('#gMonth', view)) drawCharts(view, t, monthScorePts(t, snap), result.score);
  }

  /* ------------------------------------------------------------ 이벤트 */

  /* 5분 갱신(live.js)이 새 live.json 을 받으면 이 화면도 다시 그린다 — 새 타이머를 만들지 않는다 */
  var LIVE_SIG = null;   /* 마지막으로 그린 live.json 지문 — 값이 그대로면 화면을 다시 그리지 않는다 */
  document.addEventListener('stockrebal:live', function () {
    dropValues();
    if (location.hash.indexOf('#/gauge') !== 0) return;
    var v = liveView();
    if (!v || !v.querySelector('#gTop')) return;
    var ae = document.activeElement;
    if (ae && v.contains(ae) && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) return; /* 입력 중엔 손대지 않는다 */
    /* 새 live.json 이 왔는데 값이 실제로 그대로면 다시 그리지 않는다(깜박임 방지).
       '현재' 선도 같은 값으로 움직이므로 이 지문 하나로 함께 판단한다. */
    var doc = (w.Live && w.Live.data) ? w.Live.data() : null;
    var nd = ovNowPoint().dd;
    var sig = String((doc && doc.updatedAt) || '') + '|' + (nd === null || nd === undefined ? 'x' : Number(nd).toFixed(2));
    if (LIVE_SIG === sig) return;
    LIVE_SIG = sig;
    var m = location.hash.match(/^#\/gauge\/crash\/([\w-]+)/);
    rerender(v, m ? m[1] : null);
  });

  /* 화면 다시 그리기 — 스크롤 위치를 지키고, 상세(폭락 사례) 경로도 유지한다 */
  function rerender(view, detailId) {
    var y = (w.pageYOffset || 0);
    V.gauge(view, detailId || null);
    if (y) w.scrollTo(0, y);
  }

  /* ------------------------------------------------------------ 실시간 새로고침 동작
   * 누를 때: 버튼을 잠그고 '새로고침 중…' → live.js 의 5분 경로로 live.json 을 다시 받는다.
   * · 새 값이 오면 'stockrebal:live' 신호로 화면이 다시 그려진다(그 새 DOM 에 '갱신됨 hh:mm'을 다시 찍는다)
   * · 파일이 그대로면 '이미 최신'이라고 분명히 적는다(안 바뀐 것을 실패로 보이게 두지 않는다)
   * · 받지 못하면 화면 값은 그대로 두고 줄에 안내를 남긴다(토스트는 짧게, 줄은 사용자가 다시 누를 때까지).
   * 버튼 문구는 2.6초 뒤 '실시간 새로고침'으로 돌아온다. */
  var LIVE_REFRESHING = false;
  var LIVE_REVEAL_T = null;

  function liveMsgSet(text, cls) {
    var m = el('#gLiveMsg', liveView());
    if (!m) return;
    if (!text) { m.hidden = true; m.textContent = ''; m.className = 'g-live-msg'; return; }
    m.hidden = false;
    m.textContent = text;
    m.className = 'g-live-msg ' + (cls || '');
  }

  function liveBtnsReveal() {
    clearTimeout(LIVE_REVEAL_T);
    LIVE_REVEAL_T = setTimeout(function () {
      els(liveView(), '[data-live-refresh]').forEach(function (b) {
        b.disabled = false;
        b.classList.remove('is-load', 'is-done', 'is-fail');
        var tx = b.querySelector('.g-lr-tx');
        if (tx) tx.textContent = '실시간 새로고침';
      });
    }, 2600);
  }

  function liveBtnsSet(state, label) {
    els(liveView(), '[data-live-refresh]').forEach(function (b) {
      b.classList.remove('is-load', 'is-done', 'is-fail');
      b.disabled = false;
      var tx = b.querySelector('.g-lr-tx');
      if (state === 'load') {
        b.classList.add('is-load');
        b.disabled = true;
        if (tx) tx.textContent = '새로고침 중…';
      } else if (state === 'done') {
        b.classList.add('is-done');
        if (tx) tx.textContent = label || '갱신됨';
        liveBtnsReveal();
      } else if (state === 'fail') {
        b.classList.add('is-fail');
        if (tx) tx.textContent = label || '다시 시도';
        liveBtnsReveal();
      }
    });
  }

  /* 지금 화면이 보고 있는 live.json 의 파일 갱신 시각(UTC ISO) — 누르기 전과 비교해 '새 값'인지 안다 */
  function liveFileAt() {
    var doc = (w.Live && w.Live.data) ? w.Live.data() : null;
    if (!doc && w.Basis && Basis.json) doc = Basis.json();
    return (doc && doc.updatedAt) ? String(doc.updatedAt) : null;
  }

  function doLiveRefresh(detailId) {
    if (LIVE_REFRESHING) return;
    LIVE_REFRESHING = true;
    var before = liveFileAt();
    liveMsgSet('');
    liveBtnsSet('load');
    var p;
    if (w.Live && w.Live.refresh) {
      p = w.Live.refresh();
    } else if (w.Basis) {
      p = Basis.load(true).then(function (doc) { if (doc && Basis.adopt) Basis.adopt(doc); return doc; });
    } else {
      p = Promise.resolve(null);
    }
    return Promise.resolve(p).then(function () {
      var doc = (w.Live && w.Live.data) ? w.Live.data() : null;
      if (!doc && w.Basis && Basis.json) doc = Basis.json();
      /* live.js 가 값을 못 받았으면(사이트·원본 둘 다 실패) 예전 사본이 남아 있어도 성공으로 치지 않는다 */
      var gotIt = (w.Live && w.Live.ok) ? w.Live.ok() : true;
      var at = (gotIt && doc && doc.updatedAt) ? String(doc.updatedAt) : null;
      if (!at) {
        liveBtnsSet('fail');
        var oldKst = (doc && doc.updatedAtKst) ? doc.updatedAtKst : '';
        liveMsgSet('실시간 시세(live.json)를 받지 못했습니다' +
          (oldKst ? ' — 화면 값은 ' + oldKst + ' KST 사본 그대로입니다' : '') +
          '. 잠시 뒤 다시 눌러 주세요.', 'warn');
        toast('실시간 시세를 받지 못했습니다. 화면 값은 그대로입니다.');
        return;
      }
      /* Live 가 없어 화면이 스스로 다시 그려지지 않는 경우만 여기서 다시 그린다 */
      if (!(w.Live && w.Live.refresh && w.Live.data)) { dropValues(); rerender(liveView(), detailId); }
      var kst = doc.updatedAtKst || '';
      var hhmm = kst ? String(kst).slice(-5) : '';
      var staged = !!(w.Live && w.Live.data);
      var same = !!before && before === at;
      liveBtnsSet('done', hhmm ? '갱신됨 ' + hhmm : '갱신됨');
      if (same) {
        liveMsgSet('이미 최신 시세입니다 — 파일 갱신 ' + (kst || '시각 없음') + ' KST. 새 값이 올라오면 5분 자동 갱신으로 바뀝니다.', 'ok');
        toast('이미 최신 시세입니다.');
      } else {
        liveMsgSet('새 시세를 받았습니다 — 파일 갱신 ' + (kst || '시각 없음') + ' KST. 가격·점수·판정·갱신 시각을 다시 그렸습니다.', 'ok');
        toast(staged ? '실시간 시세를 다시 읽었습니다.' : '시세를 다시 읽었습니다.');
      }
    }).catch(function (e) {
      liveBtnsSet('fail');
      liveMsgSet('새로고침에 실패했습니다 — ' + (e && e.message ? e.message : '연결 오류') + '. 화면 값은 그대로입니다.', 'warn');
      toast('새로고침에 실패했습니다. 화면 값은 그대로입니다.');
    }).then(function () {
      LIVE_REFRESHING = false;
    });
  }

  /* 위 줄·입력 섹션의 새로고침 버튼을 한 번에 묶는다(같은 함수를 쓴다) */
  function bindLiveRefresh(view, detailId) {
    els(view, '[data-live-refresh]').forEach(function (b) {
      b.addEventListener('click', function () { doLiveRefresh(detailId); });
    });
  }

  /* ------------------------------------------------------------ 실시간 갱신(20초마다 · 대상별)
   * 무아 님 지시(2026-12-11 새벽): 예전의 '실시간 갱신' ON/OFF 스위치를 없애고 **늘 켜 둔다**.
   * 켜면 프리마켓으로 기준이 옮겨가던 것도 없앤다 — 기준(정규장·프리마켓 라디오)은 그대로 두고
   * 20초마다 지금 체결가를 받아 여섯 지표·점수·레이더·가격·추적 표만 다시 계산한다.
   * 정규장 시간대에는 정규장 기준의 큰 점수가, 프리마켓에는 프리마켓 기준의 점수가 이 값으로 움직인다.
   * 나스닥(TQQQ)과 반도체(SOXL)를 따로 받는다 — 화면에 보는 대상만 돈다(탭이 숨으면 멈춘다).
   *
   * 시세 경로 — 되는 것을 순서대로 시도하고, 실패하면 지어내지 않고 줄에 그대로 적는다
   *   ① 야후 차트 API 를 브라우저가 직접(사이트 간 요청 차단이면 여기서 실패한다)
   *   ② 같은 주소를 r.jina.ai 프록시로(차단 우회 · 느리고 분당 호출 제한이 있다)
   *   ③ 둘 다 실패하면 값은 그대로 두고 '못 받았습니다 · N초마다 다시'를 적는다
   * VIX 는 확정 종가가 아니라 **장중 최신 VIX**(live.json 의 symbols["^VIX"].vix.live — 파이프라인이 5분마다
   * 최신 VIX 로 계산한 vixr·vixp)를 쓴다. 전일 VIX 로 다시 계산하면 점수가 실제보다 낮게 깎인다(2026-12-11 수정).
   * 점수는 브라우저가 계산하므로 5분 파이프라인 값과 조금 다를 수 있다(줄에 적는다).
   */
  var GL_MS = 20000;                 /* 20초마다 */
  var GL_OLD = 120000;               /* 마지막 성공이 2분을 넘기면 화면 값을 파이프라인 값으로 되돌린다 */
  var GL_NAME = { ndx: '나스닥(TQQQ)', sox: '반도체(SOXL)' };
  var GL_SYM = { ndx: 'TQQQ', sox: 'SOXL' };
  var GL = { ndx: glNew(), sox: glNew() };
  var FRESH = { ndx: null, sox: null };   /* 브라우저가 방금 받은 시세로 다시 낸 값(대상별) */
  var GL_TIMER = null;
  var GL_PRE = null;                 /* 20초 타이머가 본 프리마켓 여부 — 장 경계에서 라디오를 다시 그린다 */
  var GL_LAST_ROUTE = -1;            /* 마지막으로 성공한 시세 경로(GL_ROUTES 인덱스) */

  function glNew() {
    return { on: true, busy: false, ok: null, at: null, got: null, bar: null, route: null, err: null, note: null, n: 0 };
  }

  function glPad(n) { return (n < 10 ? '0' : '') + n; }
  /* KST 시각 — 화면의 다른 시각과 같은 표기(hh:mm:ss) */
  function glClock(ms) {
    if (!ms) return '';
    var d = new Date(Number(ms) + 9 * 3600 * 1000);
    return glPad(d.getUTCHours()) + ':' + glPad(d.getUTCMinutes()) + ':' + glPad(d.getUTCSeconds());
  }
  /* 체결 시각(ET) — 증시 탭·live.json 과 같은 'MM-DD hh:mm ET' 꼴 */
  function glEtLabel(iso) {
    var ms = Date.parse(iso);
    if (isNaN(ms)) return '';
    var d = new Date(ms - 5 * 3600 * 1000);   /* 동부 표준시 기준(기존 etSession 과 같은 규칙) */
    return glPad(d.getUTCMonth() + 1) + '-' + glPad(d.getUTCDate()) + ' ' +
      glPad(d.getUTCHours()) + ':' + glPad(d.getUTCMinutes()) + ' ET';
  }
  function glEtHM(iso) {
    var ms = Date.parse(iso);
    if (isNaN(ms)) return '';
    var d = new Date(ms - 5 * 3600 * 1000);
    return glPad(d.getUTCHours()) + ':' + glPad(d.getUTCMinutes()) + ' ET';
  }
  function glRouteName(r) {
    return r === 'direct' ? '야후 직접' : (r === 'proxy' ? '프록시' : '시세');
  }

  /* 줄에 적는 상태 — 경로·마지막으로 받은 시각·나이·실패 사유(스위치가 없어져 켜짐/꺼짐은 적지 않는다) */
  function glStateText(t) {
    var g = GL[t];
    if (g.ok === false) {
      return '못 받았습니다' + (g.at ? ' · ' + g.at : '') +
        ' · ' + Math.round(GL_MS / 1000) + '초마다 다시 시도' + (g.err ? ' (' + g.err + ')' : '');
    }
    if (g.ok === true && g.got) {
      var age = Math.max(0, Math.round((Date.now() - g.got) / 1000));
      /* 체결 시각은 3분 넘게 묵었을 때만 붙인다 — 방금 체결이면 받은 시각과 같아 군더더기다 */
      var barTxt = '';
      if (g.bar) {
        var barAge = Math.round((Date.now() - g.bar) / 1000);
        if (barAge >= 180) {
          barTxt = ' · 체결 ' + glEtHM(new Date(g.bar).toISOString()) + (barAge >= 86400 ? ' (전일)' : '');
        }
      }
      return glRouteName(g.route) + ' · ' + glClock(g.got) + ' KST · ' +
        (age < 90 ? age + '초 전' : Math.round(age / 60) + '분 전') + barTxt;
    }
    return '시세를 받는 중…';
  }

  function glHintText(t) {
    return '20초마다 지금 체결가로 여섯 지표·점수를 다시 계산합니다. 기준(정규장·프리마켓)은 위에서 고릅니다 — 이 갱신은 기준을 바꾸지 않습니다.';
  }

  /* 실시간 갱신 줄 — 스위치·ON/OFF 글자 없이 상태만 적는다(무아 님 지시 2026-12-11) */
  function glHtml(t) {
    var g = GL[t];
    var dot = g.ok === false ? 'err' : 'on';
    return '<div class="g-glr is-on" id="gGlr" data-glive="' + t + '">' +
      '<span class="g-glr-dot ' + dot + '" id="gGlrDot" aria-hidden="true"></span>' +
      '<span class="g-glr-name">실시간 갱신</span>' +
      '<span class="g-glr-state" id="gGlrState" role="status" aria-live="polite">' + esc(glStateText(t)) + '</span>' +
    '</div>' +
    '<p class="g-glr-hint" id="gGlrHint">' + esc(glHintText(t)) + '</p>';
  }

  /* 화면을 다시 그리지 않고 상태 줄만 고친다(스크롤·입력·포커스를 건드리지 않는다) */
  function glPaint(t) {
    if (ST && ST.target !== t) return;
    var view = liveView();
    if (!view || location.hash.indexOf('#/gauge') !== 0) return;
    var row = el('#gGlr', view);
    if (!row) return;
    var g = GL[t];
    row.className = 'g-glr is-on';
    var dot = el('#gGlrDot', view);
    if (dot) dot.className = 'g-glr-dot ' + (g.ok === false ? 'err' : 'on');
    var st = el('#gGlrState', view);
    if (st) st.textContent = glStateText(t);
    var hi = el('#gGlrHint', view);
    if (hi) hi.textContent = glHintText(t);
  }

  /* 야후 차트 응답 → 지금 체결가·전날 종가·체결 시각. 분봉(1m)의 마지막 값이 프리/애프터까지 포함한 '지금'이다. */
  function glParse(txt) {
    var js;
    if (typeof txt === 'string') {
      var a = txt.indexOf('{'), b = txt.lastIndexOf('}');
      if (a < 0 || b <= a) throw new Error('응답을 읽지 못했습니다');
      js = JSON.parse(txt.slice(a, b + 1));
    } else js = txt;
    var r = js && js.chart && js.chart.result && js.chart.result[0];
    if (!r) throw new Error('시세 형식이 다릅니다');
    var m = r.meta || {};
    var q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
    var closes = q.close || [], ts = r.timestamp || [];
    var price = null, atMs = null;
    for (var i = closes.length - 1; i >= 0; i--) {
      var c = closes[i];
      if (c === null || c === undefined || isNaN(c)) continue;
      price = Number(c); atMs = ts[i] ? Number(ts[i]) * 1000 : null; break;
    }
    if (price === null) {
      var rp = num(m.regularMarketPrice);
      if (rp === null) throw new Error('가격이 없습니다');
      price = rp; atMs = m.regularMarketTime ? Number(m.regularMarketTime) * 1000 : null;
    }
    return {
      price: price,
      prevClose: num(m.chartPreviousClose) !== null ? num(m.chartPreviousClose) : num(m.previousClose),
      regularPrice: num(m.regularMarketPrice),
      ts: atMs, at: atMs ? new Date(atMs).toISOString() : null
    };
  }

  /* 한 번 기다려 보는 방식(끊지 않는다) — 요청을 abort 하면 서비스 워커가 'offline' 오류를 찍어 콘솔이 지저분해진다.
     늦게 도착한 응답·실패는 버린다(그래도 처리기를 달아 두어 처리되지 않은 거절이 남지 않게). */
  function glGet(url, ms) {
    var f = w.fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    });
    return new Promise(function (resolve, reject) {
      var done = false;
      var tm = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('응답 없음(' + Math.round(ms / 1000) + '초)'));
      }, ms);
      f.then(function (v) { if (done) return; done = true; clearTimeout(tm); resolve(v); },
             function (e) { if (done) return; done = true; clearTimeout(tm); reject(new Error('연결 실패')); });
    });
  }

  /* 시세 경로 — 앞의 것부터 시도한다(지어내지 않고, 실패하면 오류를 그대로 올린다)
   * ① 프록시(r.jina.ai) — 사이트 간 차단을 우회한다. 가장 빨리·자주 된다(분당 호출 제한 있음).
   * ② 프록시(allorigins.win) — ①이 막힐 때
   * ③ 프록시(corsfix.com) — 위 둘이 모두 막힐 때
   * ④ 야후 직접 — 마지막 수단. 야후 차트 API 는 사이트 간 요청에 CORS 머리를 주지 않아
   *    대개 브라우저가 막는다. 그래서 맨 뒤에 둔다(콘솔에 막힘 기록을 남기므로).
   * VIX 는 부르지 않는다 — 원본 규칙대로 확정 종가(live.json)를 쓴다.
   */
  var GL_ROUTES = [
    { name: 'proxy', ms: 12000, url: function (u) { return 'https://r.jina.ai/' + u; } },
    { name: 'proxy', ms: 14000, url: function (u) { return 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u); } },
    { name: 'proxy', ms: 12000, url: function (u) { return 'https://proxy.corsfix.com/?' + u; } },
    { name: 'direct', ms: 4500, url: function (u) { return u; } }
  ];

  function glQuote(sym) {
    var u = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(sym) +
      '?range=1d&interval=1m&includePrePost=true&_=' + Date.now();
    var errs = [];
    /* 지난번 성공한 경로를 먼저 시도한다 — 죽은 프록시를 20초마다 세 번씩 두드리면
       느려지고 콘솔에 실패 기록만 쌓인다(스위치를 없애 늘 켜 두게 되어 2026-12-11에 추가). */
    var order = [];
    if (GL_LAST_ROUTE >= 0) order.push(GL_LAST_ROUTE);
    for (var n = 0; n < GL_ROUTES.length; n++) if (n !== GL_LAST_ROUTE) order.push(n);
    function step(k) {
      if (k >= order.length) throw new Error(errs.join(' / ') || '시세를 받지 못했습니다');
      var i = order[k], R = GL_ROUTES[i];
      return glGet(R.url(u), R.ms).then(function (txt) {
        GL_LAST_ROUTE = i;
        return { q: glParse(txt), route: R.name };
      }).catch(function (e) {
        errs.push((i === 3 ? '직접' : '프록시' + (i + 1)) + ': ' + ((e && e.message) || '실패'));
        return step(k + 1);
      });
    }
    return Promise.resolve().then(function () { return step(0); });
  }

  /* 받은 시세 → 여섯 지표(원본과 같은 식) → 화면이 쓸 값. VIX 는 지금 VIX(glVixNow)를 쓴다. */
  /* 지금 VIX — 확정 종가(전일)가 아니라 장중 최신을 쓴다(무아 님 지시 2026-12-11, 20초 갱신이 전일 VIX로
     점수를 깎던 문제). 순서: ① live.json 의 symbols["^VIX"].vix.live(파이프라인이 최신 VIX로 계산한
     vixr·vixp — 5분마다 새로 온다) ② 그 블록의 last 가격 ③ ^VIX 의 지금 체결가(sessionPrice/last)
     ④ 마지막 수단으로 종목의 scoreLiveVix ⑤ 그것도 없으면 scoreDetail.vix(전일 확정). */
  function glVixNow(t) {
    var j = (w.Basis && Basis.json) ? Basis.json() : null;
    var syms = (j && j.symbols) || {};
    var ve = syms['^VIX'] || syms.VIX || null;
    var lv = (ve && ve.vix && ve.vix.live) || null;
    if (lv && lv.last !== null && lv.last !== undefined && !isNaN(lv.last)) return { price: Number(lv.last), block: lv };
    var own = (syms[GL_SYM[t]] && syms[GL_SYM[t]].scoreLiveVix) || null;
    var p = (ve && num(ve.sessionPrice)) || (ve && num(ve.last)) || (own && num(own.last)) || null;
    if (p !== null) return { price: Number(p), block: (own && own.basis === 'live') ? own : lv };
    var d = (syms[GL_SYM[t]] && syms[GL_SYM[t]].scoreDetail) || null;
    if (d && d.vix && num(d.vix.last) !== null) return { price: Number(d.vix.last), block: null };
    return null;
  }

  function glApply(t, q, route) {
    var T = (Data.gauge && Data.gauge.targets) ? Data.gauge.targets[t] : null;
    if (!T || !T.recompute) return false;
    var vx = glVixNow(t);
    /* 최신 VIX 를 못 찾을 때만 확정 종가로 돌아간다 */
    if (!vx) {
      var c = (w.Basis && Basis.confirmed) ? Basis.confirmed(t) : null;
      if (c && c.vix !== null && c.vix !== undefined) vx = { price: Number(c.vix), block: null };
    }
    if (!vx || vx.price === null) return false;
    var values = valuesFromInputs(T.recompute, q.price, vx.price);
    if (!values) return false;
    /* VIX 두 축은 파이프라인이 최신 VIX 로 계산해 둔 값이 있으면 그것을 그대로 쓴다 —
       50일 평균·백분위 창이 확정 봉 기준이라 브라우저가 다시 세면 어긋난다. */
    if (vx.block) {
      if (num(vx.block.ratio) !== null) values.vixr = Number(vx.block.ratio);
      if (num(vx.block.pctile) !== null) values.vixp = Number(vx.block.pctile);
    }
    var got = Date.now();
    FRESH[t] = {
      values: values, price: q.price, prevClose: q.prevClose, vix: vx.price,
      at: q.at, bar: q.ts, got: got, route: route || 'proxy'
    };
    return true;
  }

  function glPoll(t) {
    var g = GL[t];
    if (!g.on || g.busy) return Promise.resolve();
    if (document.hidden) return Promise.resolve();
    g.busy = true;
    glPaint(t);
    var sym = GL_SYM[t];
    return glQuote(sym).then(function (r) {
      g.busy = false; g.n++;
      var applied = glApply(t, r.q, r.route);
      if (!applied) throw new Error('계산에 넣을 값이 없습니다');
      g.ok = true; g.err = null; g.note = null;
      g.route = r.route; g.got = FRESH[t].got; g.bar = r.q.ts; g.at = glClock(g.got);
      /* 내가 슬라이더로 조정한 값이 있으면 지우지 않는다 — 20초마다 남의 손이 값을 되돌리면 안 된다 */
      if (!ST.edited) dropValues();
      var view = liveView();
      if (view && ST.target === t && location.hash.indexOf('#/gauge') === 0) updateLive(view, t);
      glPaint(t);
    }).catch(function (e) {
      g.busy = false; g.n++;
      g.ok = false;
      g.err = String((e && e.message) || e || '알 수 없는 오류');
      g.at = glClock(Date.now());
      /* 마지막 성공이 오래됐으면 화면 값을 파이프라인 값으로 되돌린다 — 낡은 값을 실시간으로 보이게 두지 않는다 */
      if (!g.got || (Date.now() - g.got) > GL_OLD) {
        FRESH[t] = null;
        if (!ST.edited) dropValues();
        var v2 = liveView();
        if (v2 && ST.target === t && location.hash.indexOf('#/gauge') === 0) updateLive(v2, t);
      }
      glPaint(t);
    });
  }

  /* 20초 타이머는 하나만 — 지금 보는 대상만 돈다(화면이 숨거나 다른 화면이면 쉰다).
     장 경계(프리마켓 진입·이탈)를 지나면 기준 라디오를 다시 그린다 — 숨은 '프리마켓' 동그라미가
     나타나거나 사라지는 순간이다(저장된 'live'는 basisFixed 가 'close'로 되돌린다). */
  function glTimerEnsure() {
    if (GL_TIMER) return;
    GL_PRE = preMarketNow();
    GL_TIMER = setInterval(function () {
      if (document.hidden) return;
      if (location.hash.indexOf('#/gauge') !== 0) return;
      ['ndx', 'sox'].forEach(function (t) { if (GL[t].on) glPoll(t); });
      var pre = preMarketNow();
      if (pre !== GL_PRE) {
        GL_PRE = pre;
        basisFixed();
        var v = liveView();
        if (v) rerender(v, null);
      }
    }, GL_MS);
  }

  /* 화면에 들어오면(다시 그리기·새로고침) 바로 한 번 받아 온다 */
  function glBoot(t) {
    glTimerEnsure();
    if (GL[t].busy) return;
    if (GL[t].got && (Date.now() - GL[t].got) < GL_MS) return;
    glPoll(t);
  }

  function bind(view, t, detailId) {
    /* 섹션 접기/펴기 — 원본 GaugeUiState 자리. 펴면 차트를 다시 그린다(숨은 동안 폭이 0). */
    els(view, '[data-toggle]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-toggle');
        var sec = btn.closest('.g-sec');
        var body = sec.querySelector('.g-secbody');
        var open = body.hasAttribute('hidden');
        if (open) body.removeAttribute('hidden'); else body.setAttribute('hidden', '');
        ST.open[key] = open;
        saveState();
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        var mark = btn.querySelector('.mark');
        if (mark) mark.textContent = open ? '접기 ▴' : '펼치기 ▾';
        if (open) {
          if (key === 'crash') {
            drawOverlap(view, cset(CT).cases);
            var cid = el('#gCase', view);
            if (cid) drawCrashChart(view, Data.caseById(cid.getAttribute('data-case-id')));
          }
        }
      });
    });

    /* 대상 칩 */
    els(view, '[data-target]').forEach(function (b) {
      b.addEventListener('click', function () {
        ST.target = b.getAttribute('data-target');
        ST.edited = false;
        simReset();
        dropValues();
        saveState();
        rerender(view, detailId);
      });
    });

    /* 2단계 시뮬레이션 — SOX 낙폭/경과를 직접 넣으면 그 값으로 브레이크를 다시 본다 */
    els(view, '[data-sim]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        var k = inp.getAttribute('data-sim');
        var v = numOrNull(inp.value);
        if (v === null) return;
        SIM.on = true;
        SIM.real = false;
        SIM[k] = v;
        updateLive(view, ST.target);
      });
    });
    var simR = el('#gSimReset', view);
    if (simR) simR.addEventListener('click', function () {
      simReset();
      SIM.real = true;   /* 수동 입력 중이라도 지금은 실제 ^SOX 값을 보여 준다 */
      var b = brakeState('sox', valuesRef(ST.target));
      var d = el('[data-sim="dd"]', view), m = el('[data-sim="months"]', view);
      if (b && d) d.value = Math.abs(b.dd).toFixed(1);
      if (b && m) m.value = Number(b.months).toFixed(1);
      updateLive(view, ST.target);
      toast('실제 ^SOX 값으로 돌아왔습니다.');
    });

    /* 자동/수동 — 수동이면 지금 보이던 여섯 값을 복사해 입력값으로 시작한다 */
    els(view, '[data-mode]').forEach(function (b) {
      b.addEventListener('click', function () {
        var mode = b.getAttribute('data-mode');
        if (mode === ST.mode) return;
        simReset();
        if (mode === 'manual') {
          var cur = valuesRef(ST.target);
          ST.manual[ST.target] = {};
          IND.forEach(function (s) { ST.manual[ST.target][s.key] = cur[s.key]; });
        } else {
          ST.manual[ST.target] = null;
          ST.priceSrc = null;
          ST.priceVal = null;
        }
        ST.mode = mode;
        ST.edited = false;
        dropValues();
        saveState();
        rerender(view, detailId);
      });
    });

    /* 정규장 / 프리마켓 — 동그라미 라디오(홈과 같은 Basis 저장값).
       화살표 키로도 옮길 수 있게 한다(role=radio 의 기본 동작: 이동 = 선택).
       프리마켓이 아닐 때는 '프리마켓' 동그라미가 없으므로 정규장만 남는다. */
    var rads = els(view, '#gBaseSeg [role="radio"]');
    function pickBasis(want) {
      if (!w.Basis || want === Basis.get()) return;
      Basis.set(want);
      simReset();
      ST.edited = false;
      ST.priceSrc = null;
      dropValues();
      rerender(view, detailId);
      var now = el('#gBaseSeg [data-basis="' + (Basis.get() === 'live' ? 'live' : 'close') + '"]', view);
      if (now) now.focus();
    }
    rads.forEach(function (b, i) {
      b.addEventListener('click', function () { pickBasis(b.getAttribute('data-basis')); });
      b.addEventListener('keydown', function (e) {
        var k = e.key, j = -1;
        if (k === 'ArrowRight' || k === 'ArrowDown') j = (i + 1) % rads.length;
        else if (k === 'ArrowLeft' || k === 'ArrowUp') j = (i - 1 + rads.length) % rads.length;
        else if (k === 'Home') j = 0;
        else if (k === 'End') j = rads.length - 1;
        else if (k === ' ' || k === 'Enter') { e.preventDefault(); pickBasis(b.getAttribute('data-basis')); return; }
        if (j < 0) return;
        e.preventDefault();
        var nb = rads[j];
        if (nb) { nb.focus(); pickBasis(nb.getAttribute('data-basis')); }
      });
    });

    /* 실시간 새로고침 — 위 줄(gLiveBar)과 입력 섹션 안 버튼 두 곳이 같은 동작을 한다.
       live.js 의 같은 5분 경로를 부른다(새 타이머 없음). 새 값은 'stockrebal:live' 신호로 이 화면에 다시 그려진다. */
    bindLiveRefresh(view, detailId);

    /* 실시간 갱신 — 스위치가 없어져 늘 켜진다. 화면에 들어올 때 한 번 받아 온다 */
    glBoot(t);

    /* 여섯 지표 펼치기/접기 */
    var ib = el('#gIndsBtn', view);
    if (ib) ib.addEventListener('click', function () {
      var box = el('#gInds', view);
      if (!box) return;
      var open = box.hasAttribute('hidden');
      if (open) box.removeAttribute('hidden'); else box.setAttribute('hidden', '');
      ST.open.inds = open;
      saveState();
      ib.setAttribute('aria-expanded', open ? 'true' : 'false');
      var mark = ib.querySelector('.mark');
      if (mark) mark.textContent = open ? '접기 ▴' : '펼치기 ▾';
    });

    /* 슬라이더·숫자 — 여섯 값이 유일한 입력. 만지면 점수·가격·레이더가 한 번에 따라온다. */
    els(view, '[data-slider]').forEach(function (sl) {
      sl.addEventListener('input', function () {
        var key = sl.getAttribute('data-slider');
        var v = Number(sl.value);
        valuesRef(ST.target)[key] = v;
        ST.edited = true;
        if (key === 'dd' || key === 'gap') ST.priceSrc = { t: ST.target, key: key };
        var num = el('[data-num="' + key + '"]', view);
        if (num && document.activeElement !== num) num.value = key === 'vixr' ? v.toFixed(2) : v.toFixed(1);
        updateLive(view, ST.target);
      });
    });
    els(view, '[data-num]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        var key = inp.getAttribute('data-num');
        var v = numOrNull(inp.value);
        if (v === null) return;
        valuesRef(ST.target)[key] = v;
        ST.edited = true;
        if (key === 'dd' || key === 'gap') ST.priceSrc = { t: ST.target, key: key };
        var sl = el('[data-slider="' + key + '"]', view);
        if (sl) sl.value = String(v);
        updateLive(view, ST.target);
      });
    });

    /* 겹쳐 보기 — 보기 3가지 */
    els(view, '[data-ovscale]').forEach(function (b) {
      b.addEventListener('click', function () {
        OV.scale = b.getAttribute('data-ovscale');
        S.set('crashOv', OV.scale);
        els(view, '[data-ovscale]').forEach(function (x) { x.classList.toggle('on', x === b); });
        drawOverlap(view, cset(CT).cases);
      });
    });

    /* 겹쳐 보기 — 저점 기준 창(1·3·6·12개월 4단계 버튼) */
    els(view, '[data-ovwin]').forEach(function (b) {
      b.addEventListener('click', function () {
        var wm = Number(b.getAttribute('data-ovwin'));
        OV.win = OV_WIN_MONTHS.indexOf(wm) >= 0 ? wm : OV_WIN_DEFAULT;
        S.set('crashWin', OV.win);
        S.set('crashWinUnit', 'mo');
        els(view, '[data-ovwin]').forEach(function (x) {
          var on = Number(x.getAttribute('data-ovwin')) === OV.win;
          x.classList.toggle('on', on);
          x.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        var lab = el('#ovWinLab', view);
        if (lab) lab.textContent = ovWinText(OV.win);
        drawOverlap(view, cset(CT).cases);
      });
    });

    /* 겹쳐 보기 — 사례 칩 켜고 끄기 (사례·전체·현재 한 곳에서) */
    els(view, '[data-ovcase]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-ovcase');
        var i = OV_OFF.indexOf(id);
        if (i >= 0) OV_OFF.splice(i, 1); else OV_OFF.push(id);
        ovChipsSync(view, cset(CT).cases);
        drawOverlap(view, cset(CT).cases);
      });
    });

    /* 겹쳐 보기 — 전체 한 번에(사례 6개 + 현재) */
    els(view, '[data-ovall]').forEach(function (b) {
      b.addEventListener('click', function () {
        var cases = cset(CT).cases;
        var turnOn = !ovAllOn(cases);
        OV_OFF.length = 0;
        if (!turnOn) {
          cases.forEach(function (c) { OV_OFF.push(c.id); });
          OV_OFF.push('today');
        }
        S.set('crashTodayOff', !turnOn);
        ovChipsSync(view, cases);
        drawOverlap(view, cases);
      });
    });

    /* 겹쳐 보기 — 현재 선 토글 */
    els(view, '[data-ovtoday]').forEach(function (b) {
      b.addEventListener('click', function () {
        ovSetToday(!ovTodayOn());
        ovChipsSync(view, cset(CT).cases);
        drawOverlap(view, cset(CT).cases);
      });
    });

    /* 겹쳐 보기 — 짚어보기(포인터·터치 이동) */
    var ovHost = el('#ovChart', view);
    if (ovHost) {
      var readAt = function (clientX) {
        var o = ovHost.__ov;
        if (!o) return;
        var r = ovHost.getBoundingClientRect();
        if (!r.width) return;
        var vx = (clientX - r.left) / r.width * o.W;
        var box = el('#ovReadout', view);
        if (o.kind === 'date') {
          var ms = o.x0 + (vx - o.pad.l) / (o.W - o.pad.l - o.pad.r) * (o.x1 - o.x0);
          if (box) box.innerHTML = ovDateReadout(ms, o.series, o.today);
          return;
        }
        var lim3 = ovWinDays();
        var day = Math.round((vx - o.pad.l) / (o.W - o.pad.l - o.pad.r) * (2 * lim3) - lim3);
        day = Math.max(-lim3, Math.min(lim3, day));
        if (box) box.innerHTML = ovReadoutText(day, o.scale, o.today, o.series, view);
      };
      ovHost.addEventListener('mousemove', function (e) { readAt(e.clientX); });
      ovHost.addEventListener('touchmove', function (e) {
        if (e.touches && e.touches[0]) readAt(e.touches[0].clientX);
      }, { passive: true });
      ovHost.addEventListener('mouseleave', function () {
        drawOverlap(view, cset(CT).cases);
      });
    }

    /* 폭락 표 줄 → 상세 */
    els(view, '.g-crashrow').forEach(function (tr) {
      tr.addEventListener('click', function () { location.hash = '#/gauge/crash/' + tr.getAttribute('data-case'); });
    });

    /* 고점/저점 기준 */
    els(view, '[data-scale]').forEach(function (b) {
      b.addEventListener('click', function () {
        crashScale = b.getAttribute('data-scale');
        els(view, '[data-scale]').forEach(function (x) { x.classList.toggle('on', x === b); });
        var cid = el('#gCase', view);
        if (cid) drawCrashChart(view, Data.caseById(cid.getAttribute('data-case-id')));
      });
    });
    els(view, '[data-scale]').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-scale') === crashScale);
    });
  }

  /* 가격·VIX → 여섯 지표 (원본 Gauge.valuesFromInputs 와 같은 식)
     화면에서는 빼었지만(값 직접 입력 삭제) Basis.pairFor 가 live.json 에 값이 없을 때
     이 함수로 실시간 값을 낸다. */
  function valuesFromInputs(pack, price, vixLevel) {
    if (!pack || !pack.closes || pack.closes.length < 260) return null;
    var closes = pack.closes.slice();
    closes[closes.length - 1] = price;
    var peak = pack.peak5y;
    for (var i = 0; i < closes.length; i++) if (closes[i] > peak) peak = closes[i];
    var ma200 = avg(closes.slice(-200));
    var drsi = wilderRsi(closes);
    var weeks = pack.weeks.slice();
    weeks[weeks.length - 1] = price;
    var wrsi = wilderRsi(weeks);
    var vx = pack.vix.slice();
    var ma50 = avg(vx.slice(-50));
    if (!(peak > 0) || !(ma200 > 0) || !(ma50 > 0) || !vx.length) return null;
    var win = vx.slice(-252);
    var cnt = 0;
    win.forEach(function (v) { if (v <= vixLevel) cnt++; });
    return {
      dd: Math.abs((price / peak - 1) * 100),
      wrsi: wrsi,
      vixr: vixLevel / ma50,
      gap: (price / ma200 - 1) * 100,
      drsi: drsi,
      vixp: cnt / win.length * 100
    };
  }

  function avg(arr) {
    if (!arr || !arr.length) return 0;
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  function wilderRsi(closes, n) {
    n = n || 14;
    if (!closes || closes.length < n + 1) return null;
    var g = 0, l = 0, i, ch;
    for (i = 1; i <= n; i++) {
      ch = closes[i] - closes[i - 1];
      if (ch > 0) g += ch; else l -= ch;
    }
    var ag = g / n, al = l / n;
    for (i = n + 1; i < closes.length; i++) {
      ch = closes[i] - closes[i - 1];
      ag = (ag * (n - 1) + Math.max(ch, 0)) / n;
      al = (al * (n - 1) + Math.max(-ch, 0)) / n;
    }
    if (al === 0) return 100;
    return 100 - 100 / (1 + ag / al);
  }

  /* 다른 파일(app.js)이 읽는 계산 결과 — 검증 스크립트가 같은 식을 부른다 */
  w.GaugeMath = {
    IND: IND, convert: convert, scoreOf: scoreOf, verdictOf: verdictOf,
    valuesFromInputs: valuesFromInputs, wilderRsi: wilderRsi
  };

  /* ------------------------------------------------------------ 기준(정규장/프리마켓)과 실시간 값
   *
   * 원본 MarketScreen 의 [정규장]/[프리마켓] 두 탭과 같은 구분이다. 고른 기준은 홈·매수 지표가
   * 함께 쓴다. 값은 data/live.json(5분 갱신 작업이 만든다)을 읽고, 없으면 확정 종가로 남는다.
   */
  var LIVE = { json: null, tried: false, promise: null };

  function poolGet(obj, sym) {
    if (!obj || typeof obj !== 'object') return null;
    var keys = [sym, sym.replace('^', ''), sym.toUpperCase(), sym.replace('^', '').toUpperCase()];
    for (var i = 0; i < keys.length; i++) {
      var v = obj[keys[i]];
      if (v === undefined) continue;
      if (typeof v === 'number') return { last: v };
      if (v && typeof v === 'object') return v;
    }
    return null;
  }

  function findSym(sym) {
    var j = LIVE.json;
    if (!j) return null;
    var pools = [j, j.symbols, j.quotes, j.prices, j.bySymbol, j.data, j.tickers];
    for (var i = 0; i < pools.length; i++) {
      var hit = poolGet(pools[i], sym);
      if (hit) return hit;
    }
    return null;
  }

  function num(v) { return (v === null || v === undefined || isNaN(v)) ? null : Number(v); }

  function etSession(iso) {
    if (!iso) return null;
    var ms = Date.parse(iso);
    if (isNaN(ms)) return null;
    var et = new Date(ms - 5 * 3600 * 1000); /* 동부 표준시 기준(서머타임 보정 없음) */
    var h = et.getUTCHours() + et.getUTCMinutes() / 60;
    var word = h >= 4 && h < 9.5 ? '장전' : (h >= 9.5 && h < 16 ? '정규' : (h >= 16 && h < 20 ? '장후' : '시간외'));
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return { word: word, hhmm: pad(et.getUTCHours()) + ':' + pad(et.getUTCMinutes()) };
  }

  function kstTime(iso) {
    var ms = Date.parse(iso);
    if (isNaN(ms)) return null;
    var k = new Date(ms + 9 * 3600 * 1000);
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return pad(k.getUTCHours()) + ':' + pad(k.getUTCMinutes());
  }

  var Basis = {
    get: function () { return S.get('basis', 'close') === 'live' ? 'live' : 'close'; },
    set: function (v) { S.set('basis', v === 'live' ? 'live' : 'close'); },
    load: function (force) {
      if (force) LIVE.promise = null;
      if (LIVE.promise) return LIVE.promise;
      LIVE.promise = fetch('data/live.json' + (force ? '?t=' + Date.now() : ''), { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('live.json ' + r.status);
        return r.json();
      }).then(function (j) {
        LIVE.json = j; LIVE.tried = true; return j;
      }).catch(function () { LIVE.json = null; LIVE.tried = true; return null; });
      return LIVE.promise;
    },
    json: function () { return LIVE.json; },
    quote: function (sym) {
      var e = findSym(sym);
      if (!e) return null;
      var price = num(e.last) || num(e.price) || num(e.close);
      if (price === null) return null;
      var at = e.lastTime || e.time || e.asOf || (LIVE.json && LIVE.json.updatedAt) || null;
      var sess = etSession(at);
      var chg = num(e.changePct);
      if (chg === null) {
        var prev = num(e.prevClose) || num(e.previousClose);
        if (prev && prev > 0) chg = (price / prev - 1) * 100;
      }
      return {
        sym: sym, price: price, changePct: chg, at: at,
        close: num(e.close) || num(e.regularClose) || num(e.prevClose) || num(e.previousClose),
        session: sess ? sess.word : null, hhmm: sess ? sess.hhmm : kstTime(at),
        source: e.source || (LIVE.json && LIVE.json.source) || 'live.json'
      };
    },
    /* 그 기준의 여섯 지표 — live.json 의 가격·VIX 로 자동과 같은 식으로 다시 낸다 */
    valuesFor: function (target) {
      if (Basis.get() !== 'live') return null;
      return Basis.liveFor(target);
    },
    /* 기준과 무관하게 실시간 값을 본다(확정 화면에서도 옆에 나란히 보여 주기 위해) */
    liveFor: function (target) {
      if (!Data.gauge || !Data.gauge.targets || !Data.gauge.targets[target]) return null;
      return Basis.pairFor(target);
    },
    /* 확정(종가) 점수 — live.json 이 마지막 완료 정규장으로 매일 다시 계산해 둔 값 */
    confirmed: function (target) {
      var sym = target === 'ndx' ? 'TQQQ' : 'SOXL';
      var e = findSym(sym);
      if (!e || e.score === null || e.score === undefined || !e.scoreRows || !e.scoreAsOf) return null;
      var d = e.scoreDetail || {}, vx = d.vix || {};
      return {
        score: num(e.score), rows: e.scoreRows, verdict: e.scoreVerdict, asOf: e.scoreAsOf,
        values: e.scoreValues || null, close: num(d.close), peak: num(d.peak), ma200: num(d.ma200),
        dd: num(d.dd), vix: num(vx.last), ma50_vix: num(vx.ma50), vix_samples: vx.samples || null
      };
    },
    /* 최근 한 달 일봉 — 파이프라인이 5년 일봉에서 잘라 live.json 에 넣는다 */
    dayBars: function (target) {
      var sym = target === 'ndx' ? 'TQQQ' : 'SOXL';
      var e = findSym(sym);
      if (!e || !e.dayBars || !e.dayBars.length) return null;
      var out = [];
      e.dayBars.forEach(function (b) {
        var d = b.d || b.date, o = num(b.o), h = num(b.h), l = num(b.l), c = num(b.c);
        if (!d || c === null) return;
        out.push([d, o === null ? c : o, h === null ? Math.max(o || c, c) : h, l === null ? Math.min(o || c, c) : l, c]);
      });
      return out.length ? out : null;
    },
    /* live.json 을 다른 곳(live.js 5분 갱신)이 새로 받았을 때 이 사본도 갈아 끼운다 */
    adopt: function (doc) {
      if (doc && doc.updatedAt) { LIVE.json = doc; LIVE.tried = true; LIVE.promise = null; }
    },
    /* 지표 추적 머리에 적을 실시간 정보 — 점수·값·시각·세션·파일 갱신 시각 */
    meta: function (target) {
      if (!target) target = 'ndx';
      var sym = target === 'ndx' ? 'TQQQ' : 'SOXL';
      var e = findSym(sym);
      if (!e) return null;
      var j = LIVE.json || {};
      var at = e.lastTimeEt || e.time || null;
      var sess = e.sessionLabel || (j.market && j.market.sessionLabel) || null;
      var ageMin = null;
      if (j.updatedAt) {
        var ts = Date.parse(j.updatedAt);
        if (!isNaN(ts)) ageMin = Math.round((Date.now() - ts) / 60000);
      }
      var mk = j.market || {};
      /* 반나절 장 뒤에는 market.session 이 'regular' 로 남을 수 있다 — 봉 표시는 그 종목의
         scoreLiveBasis(진행 중인 봉을 얹었는지)로 정한다. post 면 그날 봉은 이미 끝난 것으로 본다. */
      var liveSess = e.scoreLiveBasis === 'pre' || e.scoreLiveBasis === 'regular';
      var o = {
        score: num(e.scoreLive), values: e.scoreLiveValues || null,
        asOf: e.scoreLiveAsOf || null,
        price: num(e.scoreLivePrice) || num(e.last),
        atEt: at, sessionLabel: sess,
        updatedAtKst: j.updatedAtKst || null, ageMin: ageMin,
        direct: j.direct || null,
        basis: e.scoreLiveBasis || null,
        etDate: mk.etDate || null,
        barLive: liveSess ? (mk.etDate || null) : null
      };
      /* 브라우저가 방금 받은 시세가 있으면 그 값을 '지금'으로 쑥쑥 갈아 끼운다 —
         점수·값·체결 시각·세션이 모두 같은 한 벌에서 나오게(카드와 '실시간(추정)' 칸이 갈리지 않게). */
      var f = FRESH[target];
      if (f && f.values) {
        var calc = scoreOf(f.values, target);
        var sessW = etSession(f.at);
        var word = sessW ? ({ '장전': '프리마켓', '정규': '정규장', '장후': '애프터마켓', '시간외': '시간외' }[sessW.word] || sessW.word) : null;
        o.score = calc.score;
        o.values = f.values;
        o.price = f.price;
        o.atEt = glEtLabel(f.at) || o.atEt;
        o.sessionLabel = word || o.sessionLabel;
        o.asOf = f.at ? String(f.at).slice(0, 10) : o.asOf;
        o.basis = (sessW && sessW.word === '정규') ? 'regular' : 'pre';
        o.fresh = { route: f.route, at: f.at, ts: f.got, bar: f.bar, price: f.price, prevClose: f.prevClose, updatedKst: glClock(f.got) };
      }
      return o;
    },
    /* 대상 가격·VIX 한 쌍 — 브라우저가 방금 받은 시세(실시간 갱신 스위치)가 있으면 그것을 먼저 쓴다.
       없으면 live.json 이 이미 계산해 둔 scoreLiveValues 를 쓴다(같은 식). */
    pairFor: function (target) {
      var f = FRESH[target];
      if (f && f.values) {
        return {
          values: f.values, price: f.price, vix: f.vix,
          quote: {
            sym: GL_SYM[target], price: f.price,
            changePct: (f.prevClose ? (f.price / f.prevClose - 1) * 100 : null),
            at: f.at, session: null, hhmm: kstTime(f.at)
          },
          at: f.at, score: null, file: false, fresh: true, route: f.route, ts: f.got
        };
      }
      var sym = target === 'ndx' ? 'TQQQ' : 'SOXL';
      var entry = findSym(sym);
      var vq = Basis.quote('^VIX') || Basis.quote('VIX');
      if (entry && entry.scoreLiveValues && vq) {
        return {
          values: entry.scoreLiveValues,
          price: num(entry.scoreLivePrice) || num(entry.last),
          vix: num(vq.price),
          quote: Basis.quote(sym),
          at: entry.lastTime || null,
          score: num(entry.scoreLive),
          file: true   /* live.json 이 계산해 둔 값 — VIX도 그때 쓴 확정 종가 */
        };
      }
      var pq = Basis.quote(sym);
      if (!pq || !vq) return null;
      var vals = valuesFromInputs(Data.gauge.targets[target].recompute, pq.price, vq.price);
      if (!vals) return null;
      return { values: vals, price: pq.price, vix: vq.price, quote: pq, at: pq.at };
    },
    status: function () {
      var j = LIVE.json;
      if (!j) return { hasLive: false, at: null, label: null };
      var q = Basis.quote('TQQQ') || Basis.quote('SOXL');
      if (!q) return { hasLive: false, at: null, label: null };
      var mk = (j && j.market) || {};
      return {
        hasLive: true, at: q.at,
        session: mk.sessionLabel || q.session || '프리마켓', hhmm: q.hhmm,
        label: '실시간(추정) · ' + (q.session ? q.session + ' ' : '') + (q.hhmm || '시각 없음')
      };
    }
  };

  w.Basis = Basis;

  /* 다른 화면(홈·증시)이 장 시간과 '지금 기준의 값'을 같은 규칙으로 보게 열어 둔다 */
  Basis.preMarket = preMarketNow;
  Basis.marketClock = marketClock;
  Basis.forceBasis = basisFixed;
  Basis.currentPair = function (t) {
    return Basis.get() === 'live' ? livePairFor(t) : regularLivePair(t);
  };

  if (!Data.loadLive) {
    Data.loadLive = function () { return Basis.load(); };
  }

  /* 증시 탭 등 다른 파일이 채운다 — 없으면 준비 중 안내(죽은 링크 방지) */

  if (!Data.loadGauge) {
    Data.loadGauge = function () {
      if (Data.gauge) return Promise.resolve(Data.gauge);
      if (!Data._gaugePromise) {
        Data._gaugePromise = fetch('data/gauge.json', { cache: 'no-cache' }).then(function (r) {
          if (!r.ok) throw new Error('data/gauge.json ' + r.status);
          return r.json();
        }).then(function (j) { Data.gauge = j; return j; }).catch(function (e) {
          Data._gaugePromise = null;
          throw e;
        });
      }
      return Data._gaugePromise;
    };
  }
})(window);
