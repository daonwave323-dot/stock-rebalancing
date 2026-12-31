/* 스톡 리밸런싱 — 홈 전광판과 실전 탭 (2026-12-08 원강 님)
 * · 홈(#/)은 views.js 의 원래 홈 그대로다. 여기서는 그 맨 위에 ① 시장 전광판
 *   (코스피·나스닥 · 국장 4대 트리거 · 내 현금 비중 + 일정·브리핑 한 줄)만 얹는다.
 * · 실전 탭(#/board)은 ② 내 종목 · 분할 매수 → ③ 오늘 판단 남기기.
 * · 브리핑은 홈 전광판의 한 줄(제목)로만 둔다 — 증시 탭의 목록 섹션은 2026-12-31 에 뺐다.
 * · 값은 기존 data/*.json(Data.scores · Data.now · Live)과 이 브라우저 저장값으로만 만든다.
 *   지어낸 수치는 없다 — 자료가 없으면 '—' 로 둔다.
 * · 개인 입력(현금 비중, 트리거 체크, 종목·단계·체결, 추가 일정, 판단)은 모두
 *   localStorage 'stockrebal.home2.*' 에 사용자 브라우저별로 저장한다.
 * · ③ 은 판단일지(#/journal)가 읽는 'stockrebal.journal' 에 그대로 덧붙인다 —
 *   같은 스키마(side·grp·principles·snap …)를 써서 펀치카드·일지가 그대로 돈다.
 * · 매수 원칙은 판단일지와 같은 저장 키('principles')·같은 기본값을 쓴다(두 벌 금지).
 */
(function (w) {
  'use strict';

  var V = w.Views;
  if (!V) return;

  var NS = 'home2.';
  function g(k, d) { var v = S.get(NS + k, null); return (v === null || v === undefined) ? d : v; }
  function p(k, v) { S.set(NS + k, v); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function liveView() { return document.getElementById('view'); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function numOf(v) {
    if (v === null || v === undefined) return null;
    var s = String(v).replace(/,/g, '').replace(/[^0-9.\-]/g, '').trim();
    if (s === '' || s === '-' || s === '.') return null;
    var n = Number(s);
    return isNaN(n) ? null : n;
  }
  function pctTxt(v) {
    if (v === null || v === undefined || isNaN(v)) return '';
    var n = Number(v);
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function idxTxt(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function chatNum(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  function splitTxt(t) {
    var s = String(t || '').trim();
    if (!s) return null;
    var i = s.indexOf(' ');
    if (i < 0) return { v: s, s: '' };
    return { v: s.slice(0, i), s: s.slice(i + 1) };
  }
  function money(v, cur, dec) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    if (cur === 'KRW') return F.int(v) + '원';
    return '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: (dec === undefined ? 2 : dec), maximumFractionDigits: (dec === undefined ? 2 : dec) });
  }

  /* ------------------------------------------------------------ 자료 연결 */
  function dTarget(key) {
    try { return (w.Data && Data.scores && Data.scores.targets && key) ? Data.scores.targets[key] : null; } catch (e) { return null; }
  }
  function liveDoc() {
    try { return (w.Live && Live.data && Live.data()) || null; } catch (e) { return null; }
  }
  function scoreOn(date) {
    try { return Data.scoreOn(date); } catch (e) { return null; }
  }

  /* ------------------------------------------------------------ 기본값 (trade-journal 참고) */
  var DEF_TRIGGERS = [
    { id: 't1', name: '외국인 순매수 전환', hint: '코스피 외국인 순매수 2거래일 연속' },
    { id: 't2', name: '코스피 9월 고점 재돌파', hint: '9월 고점(7,080.92) 위로 회복' },
    { id: 't3', name: '삼성전자 240일선 회복', hint: '종가가 240일선 위로 올라섬' },
    { id: 't4', name: 'SK하이닉스 주봉 126만 회복', hint: '주봉 종가 1,260,000원 위' }
  ];

  var DEF_EVENTS = [
    { id: 'ev1', d: '12/09 (수)', tm: '장중·밤', rg: 'kr', wk: true, hot: false, title: '한국 3분기 GDP 잠정치 · 미 FOMC 2일차', desc: '국내 GDP 잠정치 발표, 미국 현지 FOMC 2일차 회의.' },
    { id: 'ev2', d: '12/10 (목)', tm: '04:00 KST', rg: 'us', wk: true, hot: true, title: '미국 FOMC 기준금리 결정 · 점도표', desc: '금리 결정과 내년 점도표·파월 기자회견 주목.' },
    { id: 'ev3', d: '12/10 (목)', tm: '장중', rg: 'kr', wk: true, hot: true, title: '국내 선물·옵션 동시만기일 (네 마녀의 날)', desc: '4분기 동시만기. 15:20~15:30 동시호가 변동성 주의.' },
    { id: 'ev4', d: '12/10 (목)', tm: '22:30 KST', rg: 'us', wk: true, hot: true, title: '미국 11월 CPI 발표 · 젠슨 황 청문회', desc: '소비자물가 발표와 엔비디아 젠슨 황 CEO 미 의회 청문회.' },
    { id: 'ev5', d: '12/10 (목)', tm: '장 마감 후', rg: 'us', wk: true, hot: false, title: '브로드컴 · 어도비 실적 발표', desc: 'AI 반도체·소프트웨어 실적(한국시간 11일 새벽).' },
    { id: 'ev6', d: '12/11 (금)', tm: '장 마감·밤', rg: 'kr', wk: true, hot: false, title: '코스피200·코스닥150 정기변경 / 러셀 리밸런싱', desc: '국내 지수 편출입 적용 및 미국 임시예산안 만료일.' },
    { id: 'ev7', d: '12/14~15', tm: '현지시간', rg: 'gl', wk: true, hot: false, title: 'G20 정상회의 (미국 마이애미)', desc: '관세·무역 불균형·금융 규제 및 주요국 양자 정상회담.' },
    { id: 'ev8', d: '12/15~16', tm: '22:30 KST', rg: 'us', wk: false, hot: false, title: '미국 11월 PPI(15일) · 소매판매(16일)', desc: '생산자물가·소비 지표. 15일 한은 금통위 의사록.' },
    { id: 'ev9', d: '12/17 (목)', tm: '22:15 KST', rg: 'gl', wk: false, hot: false, title: '유럽중앙은행(ECB) 기준금리 결정', desc: '글로벌 채권 금리·유로화 방향 확인.' },
    { id: 'ev10', d: '12/18 (금)', tm: '정오 전후', rg: 'gl', wk: false, hot: true, title: '일본은행(BOJ) 금리 결정 (1.5% 인상 방침)', desc: '엔캐리 트레이드 경계감. 환율·기술주 수급 영향.' },
    { id: 'ev11', d: '12/18 (금)', tm: '종일·마감', rg: 'us', wk: false, hot: true, title: '미국 트리플위칭 · 마이크론 실적', desc: '선물옵션 동시만기 및 S&P500·나스닥 리밸런싱.' },
    { id: 'ev12', d: '12/23 (수)', tm: '22:30 KST', rg: 'us', wk: false, hot: true, title: '미국 11월 PCE 물가 · 3분기 GDP 확정치', desc: '연준 핵심 물가지표 및 한국은행 금융안정회의.' },
    { id: 'ev13', d: '12/24~25', tm: '종일', rg: 'us', wk: false, hot: false, title: '성탄절 휴장 (24일 미 조기폐장 · 25일 한·미 휴장)', desc: '24일 미국 03:00 KST 조기 폐장, 25일 양국 휴장.' },
    { id: 'ev14', d: '12/28 (월)', tm: '장 마감', rg: 'kr', wk: false, hot: true, title: '국내 배당 매수 마감 · 대주주 양도세 기준일', desc: 'T+2 결제 기준 12/31 주주명부 확정(종목당 50억).' },
    { id: 'ev15', d: '12/29~30', tm: '장중·결제', rg: 'kr', wk: false, hot: true, title: '국내 배당락(29일)·폐장(30일) / 미 절세 매도 마감', desc: '미국 T+1 결제 기준 올해 손익 확정 매도 마감.' },
    { id: 'ev16', d: '12/31 (목)', tm: '04:00 KST', rg: 'gl', wk: false, hot: false, title: '국내 연말 휴장 · 미국 12월 FOMC 의사록', desc: '한국 증시 휴장(12월 CPI 발표), 미국 정상 거래.' },
    { id: 'ev17', d: '01/01·04', tm: '종일', rg: 'kr', wk: false, hot: false, title: '신정 휴장(1/1) · 국내 새해 첫 개장(1/4)', desc: '2027년 1월 4일(월) 국내 증시 첫 거래.' }
  ];

  function defSteps() {
    return [
      { name: '1차 진입', pct: 25, done: false, px: '', qty: '', note: '' },
      { name: '2차 진입', pct: 25, done: false, px: '', qty: '', note: '' },
      { name: '3차 진입', pct: 25, done: false, px: '', qty: '', note: '' },
      { name: '4차 완주', pct: 25, done: false, px: '', qty: '', note: '' }
    ];
  }
  var KEYMAP = { SOXL: 'sox', TQQQ: 'ndx' };
  /* 미장 기본 — 특이점 점수(SOXL=sox · TQQQ=ndx)를 그대로 쓴다. */
  var DEF_US = [
    { id: 'soxl', sym: 'SOXL', sub: '반도체 3배', mkt: 'us', key: 'sox', px: '', target: '$52', score: null, steps: defSteps(), wait: [false, false, false] },
    { id: 'tqqq', sym: 'TQQQ', sub: '나스닥 3배', mkt: 'us', key: 'ndx', px: '', target: '$54', score: null, steps: defSteps(), wait: [false, false, false] },
    { id: 'qld', sym: 'QLD', sub: '나스닥 2배', mkt: 'us', key: null, px: '', target: '$76', score: null, steps: defSteps(), wait: [false, false, false] }
  ];
  /* 국장 기본 — 나스닥·반도체 특이점 점수가 없는 시장이라 종가(data/market.json)와 3일 관망으로만 본다. */
  var DEF_KR = [
    { id: 'kr005930', sym: '005930', sub: '삼성전자 · KOSPI', mkt: 'kr', key: null, px: '', target: '', score: null, steps: defSteps(), wait: [false, false, false] },
    { id: 'kr000660', sym: '000660', sub: 'SK하이닉스 · KOSPI', mkt: 'kr', key: null, px: '', target: '', score: null, steps: defSteps(), wait: [false, false, false] }
  ];
  function defaultTickers() { return clone(DEF_US).concat(clone(DEF_KR)); }

  var STANCES = [
    { id: 'wait', label: '관망', side: '관망' },
    { id: 'buy', label: '1차 분할', side: '매수' },
    { id: 'add', label: '추가 매수', side: '매수' },
    { id: 'cut', label: '익절·손절', side: '매도' }
  ];
  function stanceOf(id) {
    for (var i = 0; i < STANCES.length; i++) if (STANCES[i].id === id) return STANCES[i];
    return STANCES[0];
  }

  /* 브리핑 — data/briefings.json 을 읽고, 실패하면 내장한 최근 2건으로 대신한다 */
  var FALLBACK_BRIEFS = [
  {
    "title": "2026-12-08(화) 아침 브리핑",
    "body": "■ 시장 숫자 (12/7 미장·국장 마감 기준)\n· 미장(12/7): 다우 50,420.61 (-0.67%) · S&P500 7,222.54 (-1.02%) · 나스닥 23,826.04 (-1.49%) · 필반 8,991.85 (-3.96%) · VIX 23.26 (+7.34%)\n· 주요 종목: 테슬라 -10.36%(스페이스X 합병 무산) · 엔비디아 -5.72% · 마이크론 -6.73% · SK하이닉스 ADR -5.78% / 비트코인 $47,600대 반등\n· 직전 국장(12/7): 코스피 5,223.94 (-0.34%) · 코스닥 707.27 (-0.58%) · 원/달러 1,314.4원 (-8.3원)\n· 코스피 수급(12/7): 외국인 -5,891억 원 · 기관 -3,037억 원 · 개인 -16억 원 / 기타법인 +8,917억 원\n\n■ 주요 뉴스\n1. 미 하원, 엔비디아 법무총괄(팀 티터) 12/2 비공개 증언 녹취록 공개 — 메가스피드 2025년 10월 판매금지 등재·황 CEO 중국행 개인기기 지참 등 드러나 수출통제 추가 조사 예고; 밴스 부통령은 황 CEO 개인은 수사 대상이 아니나 수출통제는 강력 집행할 것이라 강조\n2. 미 USTR 연방관보(12/3), 한국산 최대 25% 관세 대안서 기본관세 차감 문구 누락 확인(VOA) — 적용 시 일부 품목 총 관세 25% 초과 우려(산업부는 가능성 낮게 평가, 내년 1월 의견 마감·공청회)\n3. 테슬라·스페이스X 합병 협상 기업가치 이견으로 최종 결렬(테슬라 -10.36%, 스페이스X -2.89%)\n4. 한국 10월 경상수지 흑자 503.6억 달러(역대 2위) — 반도체 호황 효과 지속",
    "tags": [
      "국장",
      "미장",
      "반도체"
    ]
  },
  {
    "title": "2026-12-07(월) 저녁 브리핑",
    "body": "■ 시장 숫자 (12/7 국장 마감 · 미장 개장 전)\n· 국장(12/7): 코스피 5,223.94 (-0.34% · 장중 5,341~5,128 등락) · 코스닥 707.27 (-0.58%)\n· 코스피 수급: 외국인 -5,891억 원 · 기관 -3,037억 원 · 개인 -16억 원 / 기타법인 +8,917억 원\n· 삼성전자 185,500원 (-1.75%) · SK하이닉스 1,234,000원 (-1.52%) · 원/달러 1,314.4원 (-8.3원 · 2년 2개월 만의 최저)\n· 미장 프리마켓: 엔비디아 $133.31 (-3.97% · 12/4 -7.81% 이어 약세), FOMC(12/8~9)·브로드컴 실적 대기\n\n■ 주요 뉴스\n1. 씨티그룹, 엔비디아(NVDA) 목표주가 $240→$190(20%) 하향 — 10-Q 지연·내부통제 결함에 더해 동남아 경유 AI 칩 수출통제 강화 우려로 2028년 EPS 전망 10% 하향, 프리마켓 -3.97%\n2. 중국 창신메모리(CXMT), 11월 HBM3E 양산 돌입·초기 수율 40%(모건스탠리) — 기존 예상(20~30%) 상회·내년 2분기 50~70% 목표 보도에 삼전·하닉 HBM 경쟁 심화 경계\n3. 삼성전자, SiC·GaN 차세대 전력반도체 사실상 정리·기흥 8인치 S6-2 라인 설비 DB하이텍 매각 추진 — CSS사업팀장 퇴임, HBM 등 고수익 메모리에 역량 집중\n4. LG에너지솔루션, 랜섬웨어 추정 사이버공격으로 글로벌 15곳 생산 중단 후 32시간 만에 미국 공장 7곳부터 순차 재가동(정보 탈취 없음 확인)",
    "tags": [
      "국장",
      "미장",
      "반도체"
    ]
  }
];
  var BRIEF = null, BRIEF_TRY = false;
  function isHome() { var h = location.hash.replace(/^#/, ''); return h === '' || h === '/'; }

  /* 화면 상태 — 이번 방문 동안만 들고 있는다(저장 키를 새로 만들지 않는다) */
  var UI = {
    drawer: '',          /* '' | trig | ev | br | board */
    briefRange: 'week',
    evRange: 'week',
    evRegion: 'all',
    openBrief: '',
    addEv: false,
    tickerForm: null,    /* null | 'add' | 'edit' */
    addMkt: 'us',        /* 종목 추가 폼이 어느 시장에 담을지 — 자동완성 선택이 바꿔 준다 */
    editSteps: false,
    stance: 'wait',
    judgePick: null,     /* 판단 입력에서 자동완성으로 고른 종목 {sym, name, market} */
    saved: null
  };
  /* ② 내 종목의 시장 탭 — 같은 브라우저에서 마지막에 보던 시장으로 돌아온다. */
  UI.mkt = (g('mkt', 'us') === 'kr') ? 'kr' : 'us';

  var BRIEF_LABEL = { us: '미국', kr: '국내', gl: '글로벌' };

  /* ------------------------------------------------------------ 전광판 */
  function autoBoard() {
    var L = liveDoc();
    var out = { kospiV: '—', kospiS: '국장 자료 없음', nasdaqV: '—', nasdaqS: '미장 자료 없음' };
    var k = (L && L.kr && L.kr.indexes) ? L.kr.indexes.KOSPI : null;
    if (k && k.last !== null && k.last !== undefined) {
      out.kospiV = idxTxt(k.last);
      out.kospiS = pctTxt(k.changePct) + (k.regularCloseKst ? ' · ' + k.regularCloseKst : '');
    }
    var n = (L && L.symbols) ? L.symbols['^NDX'] : null;
    var tg = dTarget('ndx');
    var vix = (tg && tg.detail && tg.detail.vix !== null && tg.detail.vix !== undefined) ? tg.detail.vix : null;
    if (n && n.last !== null && n.last !== undefined) {
      out.nasdaqV = idxTxt(n.last);
      out.nasdaqS = pctTxt(n.changePct) + (vix !== null ? ' · VIX ' + F.num(vix, 1) : '');
    } else {
      try {
        var now = Data.now();
        if (now && now.close) { out.nasdaqV = idxTxt(now.close); out.nasdaqS = '기준 ' + F.day(now.as_of); }
      } catch (e) {}
    }
    return out;
  }
  function boardCfg() { var b = g('board', {}); return (b && typeof b === 'object') ? b : {}; }
  function cashInfo(ov) {
    var c = numOf(ov.cashCur), t = numOf(ov.cashTarget);
    return { cur: c, target: (t === null ? 50 : t) };
  }
  function triggers() {
    var saved = g('triggers', {});
    return DEF_TRIGGERS.map(function (t) {
      return { id: t.id, name: t.name, hint: t.hint, on: !!saved[t.id] };
    });
  }

  /* ------------------------------------------------------------ 일정 */
  function eventList() {
    var add = g('events.add', []);
    var del = g('events.del', {});
    if (!Array.isArray(add)) add = [];
    return DEF_EVENTS.concat(add).filter(function (e) { return e && !del[e.id]; });
  }

  /* ------------------------------------------------------------ 종목 */
  function mktOf(t) {
    if (t && (t.mkt === 'kr' || t.mkt === 'us')) return t.mkt;
    return /^\d{6}$/.test(String((t && t.sym) || '')) ? 'kr' : 'us';
  }
  function loadTickers() {
    var t = S.get(NS + 'tickers', null);
    if (!Array.isArray(t) || !t.length) {
      t = defaultTickers(); p('tickers', t); p('seedKr', 1);
    } else if (!g('seedKr', 0)) {
      /* 이 사본의 예전 저장값(미장 3개만) — 시장 표시를 붙이고, 비어 있는 국장 기본 두 개를 한 번만 채운다. */
      t.forEach(function (x) { if (x && !x.mkt) x.mkt = /^\d{6}$/.test(String(x.sym || '')) ? 'kr' : 'us'; });
      DEF_KR.forEach(function (d) {
        var has = t.some(function (x) { return String((x && x.sym) || '') === d.sym; });
        if (!has) t.push(clone(d));
      });
      p('tickers', t); p('seedKr', 1);
    }
    return t.map(function (x) {
      if (!x.steps || !x.steps.length) x.steps = defSteps();
      if (!x.wait || x.wait.length !== 3) x.wait = [false, false, false];
      if (x.key === undefined) x.key = null;
      x.mkt = mktOf(x);
      return x;
    });
  }
  function curOf(mkt, list) {
    /* 목록은 그 시장만 — 다른 시장 종목이 섞여 들어오면 sel 이 없을 때 엉뚱한 종목이 잡힌다. */
    var pool = (list && list.length ? list : loadTickers()).filter(function (t) { return mktOf(t) === mkt; });
    var id = S.get(NS + 'sel.' + mkt, null) || '';
    for (var i = 0; i < pool.length; i++) if (pool[i].id === id) return pool[i];
    return pool.length ? pool[0] : null;
  }
  function tickerScore(t) {
    if (!t) return null;
    if (t.score !== null && t.score !== undefined && t.score !== '') {
      var n = Number(t.score);
      if (!isNaN(n)) return n;
    }
    var tg = dTarget(t.key);
    return (tg && tg.score !== null && tg.score !== undefined) ? Number(tg.score) : null;
  }
  function zoneOf(s) {
    if (s === null || s === undefined) return { cls: 'none', txt: '목표가 기준' };
    if (s >= 90) return { cls: 'go', txt: '90+ · 50% 구간' };
    if (s >= 80) return { cls: 'warn', txt: '80+ · 25% 구간' };
    if (s >= 70) return { cls: 'watch', txt: '70+ · 관찰' };
    return { cls: 'none', txt: '70 미만 · 대기' };
  }
  function curPx(t) {
    if (!t) return '';
    if (t.px) return String(t.px);
    var q = null;
    try { q = (w.Mkt && Mkt.quote) ? Mkt.quote(t.sym) : null; } catch (e) { q = null; }
    if (q && q.regPrice !== null && q.regPrice !== undefined) {
      return isKrTicker(t) ? F.int(q.regPrice) + '원' : '$' + F.fixed(q.regPrice, 2);
    }
    var tg = dTarget(t.key);
    if (tg && tg.detail && tg.detail.close !== null && tg.detail.close !== undefined) return '$' + F.fixed(tg.detail.close, 2);
    return '';
  }
  function isKrTicker(t) { return mktOf(t) === 'kr'; }
  function curUnit(t) { return isKrTicker(t) ? 'KRW' : 'USD'; }
  /* 국내 종목의 한국어 이름 — data/names-kr.json(네이버 시가총액 목록). 없으면 저장된 부제/코드. */
  function krNameOf(sym) {
    try { return (w.Mkt && Mkt.krName) ? (Mkt.krName(sym) || '') : ''; } catch (e) { return ''; }
  }
  function tickerName(t) {
    if (!t) return '';
    if (isKrTicker(t)) return krNameOf(t.sym) || t.nm || t.sym;
    return t.sym;
  }

  function stepSum(t) {
    var out = { qty: 0, cost: 0, avg: null, doneN: 0, donePct: 0, totalPct: 0 };
    (t.steps || []).forEach(function (st) {
      var pct = Number(st.pct) || 0;
      out.totalPct += pct;
      if (!st.done) return;
      out.doneN++;
      out.donePct += pct;
      var px = numOf(st.px), q = numOf(st.qty);
      if (px !== null && q !== null && px > 0 && q > 0) { out.cost += px * q; out.qty += q; }
    });
    out.avg = out.qty > 0 ? out.cost / out.qty : null;
    return out;
  }

  function zoneCls(v) {
    if (v === null || v === undefined) return '';
    if (v >= 90) return ' z-go';
    if (v >= 80) return ' z-warn';
    if (v >= 70) return ' z-watch';
    return '';
  }
  function trendData(key) {
    var out = [];
    try {
      var daily = (Data.scores.history.daily || []);
      daily.slice(-7).forEach(function (r) { out.push({ d: r[0], v: (key === 'sox' ? r[2] : r[1]) }); });
      var tg = dTarget(key), asOf = Data.scores.as_of;
      if (tg && asOf && (!out.length || out[out.length - 1].d !== asOf)) out.push({ d: asOf, v: tg.score, now: true });
      else if (out.length) out[out.length - 1].now = true;
    } catch (e) {}
    return out.slice(-7);
  }

  /* ------------------------------------------------------------ 종목 검색·자동완성
   * 새 자료 파일을 만들지 않는다. 이미 있는 data/market.json(미국·국장 약 700종목)과
   * data/names-kr.json(국내 444종목 한국어 이름)을 읽는 Mkt.search 를 그대로 쓰고,
   * 미국 종목의 한국어 별칭(엔비디아→NVDA 등)만 이 파일 안에서 더한다. */
  var ALIAS_US = {
    '엔비디아': 'NVDA', '테슬라': 'TSLA', '애플': 'AAPL', '구글': 'GOOGL', '알파벳': 'GOOGL',
    '아마존': 'AMZN', '마이크로소프트': 'MSFT', '마소': 'MSFT', '메타': 'META', '페이스북': 'META',
    '브로드컴': 'AVGO', '마이크론': 'MU', '팔란티어': 'PLTR', '인텔': 'INTC', '퀄컴': 'QCOM',
    '넷플릭스': 'NFLX', '코카콜라': 'KO', '스타벅스': 'SBUX', '나이키': 'NKE', '보잉': 'BA',
    '제이피모건': 'JPM', 'JP모건': 'JPM', '골드만삭스': 'GS', '비자': 'V', '마스터카드': 'MA',
    '일라이릴리': 'LLY', '오라클': 'ORCL', '세일즈포스': 'CRM', '어도비': 'ADBE', '시스코': 'CSCO',
    '텍사스인스트루먼트': 'TXN', '대만반도체': 'TSM', '소파이': 'SOFI', '코인베이스': 'COIN',
    '록히드마틴': 'LMT', '월마트': 'WMT', '코스트코': 'COST', '월트디즈니': 'DIS', '디즈니': 'DIS',
    '제너럴모터스': 'GM', '쉐브론': 'CVX', '엑슨모빌': 'XOM', '페이팔': 'PYPL', '암': 'ARM',
    '아이온큐': 'IONQ', '리비안': 'RIVN', '우버': 'UBER', '에어비앤비': 'ABNB', '도어대시': 'DASH',
    '팔로알토': 'PANW', '크라우드스트라이크': 'CRWD', '슈퍼마이크로': 'SMCI', '시게이트': 'STX',
    '웨스턴디지털': 'WDC', '샌디스크': 'SNDK', '버티브': 'VRT', '오클로': 'OKLO', '비스트라': 'VST',
    '콘스텔레이션': 'CEG', 'GE버노바': 'GEV', '블룸에너지': 'BE', '테라다인': 'TER', '어플라이드머티리얼즈': 'AMAT',
    '램리서치': 'LRCX', 'KLA': 'KLAC', 'ASML': 'ASML', '노보노디스크': 'NVO', '일라이릴리주': 'LLY',
    '스트라이커': 'SYK', '쓰리엠': 'MMM', '아메리칸엑스프레스': 'AXP', '에이엑스피': 'AXP',
    /* ETF — 이름으로 찾기 */
    '나스닥3배': 'TQQQ', '나스닥2배': 'QLD', '큐큐큐': 'QQQ', '반도체3배': 'SOXL', '반도체2배': 'SOXX',
    '에스앤피': 'SPY', 'S&P500': 'SPY', '스파이': 'SPY', '러셀2000': 'IWM', '배당': 'SCHD', '비트코인': 'IBIT'
  };
  var ALIAS_KR = {
    '삼전': '005930', '삼성전자': '005930', '하이닉스': '000660', '에스케이하이닉스': '000660',
    '현대차': '005380', '현대자동차': '005380', '기아': '000270', '네이버': '035420', '카카오': '035720',
    '엘지에너지솔루션': '373220', 'LG엔솔': '373220', '삼성바이오로직스': '207940', '셀트리온': '068270',
    '포스코홀딩스': '005490', 'POSCO홀딩스': '005490', 'KB금융': '105560', '신한지주': '055550',
    '삼성SDI': '006400', 'LG화학': '051910', '현대모비스': '012330', '삼성물산': '028260',
    '한화에어로스페이스': '012450', '두산에너빌리티': '034020', '크래프톤': '259960',
    '엔씨소프트': '036570', '넷마블': '251270', '하이브': '352820', '에코프로': '086520',
    '에코프로비엠': '247540', '알테오젠': '196170', '유한양행': '000100', '한미약품': '128940',
    '삼성생명': '032830', '삼성화재': '000810', '카카오뱅크': '323410', '카카오페이': '377300',
    'SK': '034730', 'SK텔레콤': '017670', 'KT': '030200', 'LG전자': '066570', 'LG': '003550',
    '포스코퓨처엠': '003670', '한국전력': '015760', '한화오션': '042660', 'HD현대중공업': '329180'
  };

  function aliasHits(q, mkt) {
    var up = String(q || '').trim();
    if (!up) return [];
    var AL = (mkt === 'kr') ? ALIAS_KR : ALIAS_US;
    var upU = up.toUpperCase();
    var out = [];
    Object.keys(AL).forEach(function (k) {
      var sym = AL[k];
      var ku = k.toUpperCase();
      if (ku.indexOf(upU) < 0) return;
      var sc = (ku === upU) ? 120 : (ku.indexOf(upU) === 0 ? 110 : 95);
      out.push({ sym: sym, name: k, market: mkt, alias: true, score: sc });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    return out;
  }

  function acSearch(q, mkt) {
    var t = String(q || '').trim();
    if (!t) return [];
    var out = [], seen = {};
    var mkts = mkt ? [mkt] : ['us', 'kr'];
    mkts.forEach(function (m) {
      aliasHits(t, m).forEach(function (x) {
        var k = String(x.sym).toUpperCase();
        if (seen[k]) return;
        seen[k] = 1; out.push(x);
      });
    });
    var real = [];
    try { real = (w.Mkt && Mkt.search) ? Mkt.search(t, mkt || null, 12) : []; } catch (e) { real = []; }
    real.forEach(function (x) {
      var k = String(x.sym).toUpperCase();
      if (seen[k]) return;
      seen[k] = 1;
      out.push({ sym: x.sym, name: x.name || x.sym, desc: x.desc || '', market: x.market || mkt || 'us', score: x.score || 50 });
    });
    return out.slice(0, 8);
  }

  /* 입력한 이름·티커를 실제 코드로 바꿔 저장한다 — '삼성전자'·'엔비디아'·'하이닉스'도 코드로. */
  function normalizeSym(raw, mkt) {
    var s = String(raw || '').trim();
    if (!s) return '';
    var m6 = s.match(/\d{6}/);
    if (m6) return m6[0];
    var al = aliasHits(s, mkt === 'kr' ? 'kr' : 'us')[0];
    if (al) return al.sym;
    var hit = null;
    try { hit = (w.Mkt && Mkt.search) ? Mkt.search(s, mkt === 'kr' ? 'kr' : 'us', 1)[0] : null; } catch (e) { hit = null; }
    if (hit) return String(hit.sym).toUpperCase();
    var first = s.split(/\s+/)[0];
    return mkt === 'kr' ? first : first.toUpperCase().replace(/\.(KS|KQ)$/, '');
  }

  /* 종목 추가 폼의 시장 표시를 화면 다시 그리기 없이 바꾼다(입력값을 지키기 위해서). */
  function syncAddMkt(view, mkt) {
    UI.addMkt = mkt === 'kr' ? 'kr' : 'us';
    var kr = UI.addMkt === 'kr';
    els('[data-tfmkt]', view).forEach(function (b) {
      var on = b.getAttribute('data-tfmkt') === UI.addMkt;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    });
    var sym = el('#h2TfSym', view), px = el('#h2TfPx', view), tg = el('#h2TfTarget', view), sc = el('#h2TfScore', view);
    if (sym) sym.placeholder = kr ? '예: 삼성전자, 005930, 하이닉스' : '예: NVDA, 엔비디아, 나스닥3배';
    if (px) px.placeholder = kr ? '예: 186,100' : '예: $47.01';
    if (tg) tg.placeholder = kr ? '예: 200,000' : '예: $54';
    if (sc && sc.parentNode) sc.parentNode.style.display = kr ? 'none' : '';
  }

  /* 종목·시세 자료(data/market.json · names-kr.json) — 자동완성·국장 현재가가 이걸 읽는다.
     늦게 도착하면 이름과 현재가를 채우려고 한 번 다시 그린다(입력 중이면 건드리지 않는다). */
  var MKT_TRY = false;
  /* 지금 보고 있는 화면만 다시 그린다 — 홈이면 홈, 실전 탭이면 실전.
     다른 탭(판단일지·증시 …)에 있을 때는 아무것도 하지 않는다(그 화면을 덮어쓰지 않게). */
  function rerender() {
    var h = location.hash.replace(/^#/, '');
    if (h === '/board') { if (typeof V.board === 'function') V.board(liveView()); return; }
    if (h === '' || h === '/') V.home(liveView());
  }
  function ensureMkt() {
    if (!(w.Mkt && Mkt.load) || Mkt.ready || MKT_TRY) return;
    MKT_TRY = true;
    Mkt.load().then(function () {
      var a = document.activeElement, v = liveView();
      var typing = !!(a && v && v.contains(a) && /^(input|textarea)$/i.test(String(a.tagName || '')));
      if (!typing) rerender();
    }).catch(function () {});
  }

  /* 입력칸 아래에 붙는 자동완성 — 목록을 서버에서 받는 것이 아니라 위 자료에서 바로 고른다. */
  function attachAc(input, mktFn, onPick) {
    if (!input) return;
    var wrap = document.createElement('div');
    wrap.className = 'h2-acw-line';
    var box = document.createElement('div');
    box.className = 'h2-ac';
    box.hidden = true;
    wrap.appendChild(box);
    input.parentNode.insertBefore(wrap, input.nextSibling);
    var hits = [], active = -1;

    function close() { box.hidden = true; box.innerHTML = ''; active = -1; }
    function draw() {
      if (!hits.length) { close(); return; }
      box.innerHTML = hits.map(function (x, i) {
        var nm = x.name || x.sym;
        return '<button type="button" class="h2-ac-i' + (i === active ? ' on' : '') + '" data-aci="' + i + '">' +
          '<span class="h2-ac-n">' + esc(nm) + '</span>' +
          '<span class="h2-ac-s">' + esc(x.sym) + '</span>' +
          '<span class="h2-ac-m">' + (x.market === 'kr' ? '국장' : '미장') + '</span>' +
        '</button>';
      }).join('');
      box.hidden = false;
    }
    function search() {
      hits = acSearch(input.value, mktFn());
      active = hits.length ? 0 : -1;
      draw();
    }
    function pick(x) {
      input.value = x.sym;
      input.setAttribute('data-picked', x.sym);
      close();
      if (onPick) onPick(x);
    }
    input.setAttribute('autocomplete', 'off');
    input.addEventListener('input', search);
    input.addEventListener('focus', function () { if (String(input.value || '').trim()) search(); });
    input.addEventListener('blur', function () { setTimeout(close, 170); });
    input.addEventListener('keydown', function (e) {
      if (box.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % hits.length; draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + hits.length) % hits.length; draw(); }
      else if (e.key === 'Enter') { if (active >= 0) { e.preventDefault(); pick(hits[active]); } }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    box.addEventListener('mousedown', function (e) {
      var b = e.target.closest ? e.target.closest('[data-aci]') : null;
      if (!b) return;
      e.preventDefault();
      var x = hits[Number(b.getAttribute('data-aci'))];
      if (x) pick(x);
    });
  }

  /* ------------------------------------------------------------ 기록 연결 */
  /* 매수 원칙 — 판단일지(#/journal)와 **같은 목록**을 읽는다(저장 키 'principles' 공유).
     기본값도 views.js 의 principles() 가 주는 것을 그대로 쓰므로 여기에 따로 들고 있지 않다.
     실전 화면에서는 체크만 하고, 추가·수정·삭제는 판단일지에서 한다. */
  function principleList() {
    if (V && typeof V.principles === 'function') return V.principles();
    var pr = S.get('principles', null);
    return (Array.isArray(pr) && pr.length) ? pr : [];
  }
  function punchUsed() {
    var arr = S.get('journal', []);
    if (!Array.isArray(arr)) return 0;
    var seen = {}, n = 0;
    arr.forEach(function (r, i) {
      if (!r || r.side !== '매수' || !r.principles || r.principles.pass !== true) return;
      var k = r.grp ? ('G:' + r.grp) : ('R:' + (r.id || ('i' + i)));
      if (seen[k]) return;
      seen[k] = 1; n++;
    });
    return Math.min(20, n);
  }

  /* ------------------------------------------------------------ 보드 그리기 */
  /* 등락률 문자열('+2.00% · 15:30')에서 방향·값만 뽑는다 — 색은 숫자와 작은 막대에만 준다. */
  function chgOf(txt) {
    var m = String(txt || '').match(/(^|\s)([+\-])(\d+(?:\.\d+)?)\s*%/);
    if (!m) return null;
    return { dir: m[2] === '+' ? 'up' : 'down', pct: Number(m[3]), token: m[2] + m[3] + '%' };
  }

  /* ① 전광판 — 홈 맨 위. 코스피·나스닥 / 국장 4대 트리거 / 내 현금 비중 세 칸 + 일정·브리핑 한 줄.
     주요 일정은 이 한 줄이 유일한 자리다(다른 홈 블록과 겹치지 않게). 브리핑 목록은 증시 탭. */

  /* 지수 한 칸 — 값은 흰색, 등락률 숫자·막대에만 빨강(상승)/파랑(하락).
     side('kospi'|'nasdaq')는 시세가 새로 왔을 때(live-direct) 그 칸만 다시 그리려고 붙이는 이름표다. */
  function idxBox(v, s, side) {
    var c = chgOf(s);
    var rest = String(s || '').split(' · ').slice(1).join(' · ');
    return '<div' + (side ? ' data-h2idx="' + side + '"' : '') + '>' +
      '<div class="h2-v">' + esc(v) + '</div>' +
      '<div class="h2-s">' +
        (c ? '<span class="h2-chg ' + c.dir + '">' + (c.dir === 'up' ? '▲ ' : '▼ ') + esc(c.token) + '</span>'
           : '<span class="h2-dim">' + esc(s || '') + '</span>') +
        (rest ? '<span class="h2-dim"> · ' + esc(rest) + '</span>' : '') +
      '</div>' +
      (c ? '<span class="h2-mv ' + c.dir + '" aria-hidden="true"><i style="width:' +
           Math.max(10, Math.min(100, Math.abs(c.pct) * 20)) + '%"></i></span>' : '') +
    '</div>';
  }

  /* 지금 값이 브라우저 직접 조회(live-direct.js)로 온 것인가 */
  function directOk() {
    var L = liveDoc();
    return !!(L && L.direct && L.direct.ok);
  }

  function boardHtml() {
    var ab = autoBoard(), ov = boardCfg();
    var K = splitTxt(ov.kospi) || { v: ab.kospiV, s: ab.kospiS };
    var N = splitTxt(ov.nasdaq) || { v: ab.nasdaqV, s: ab.nasdaqS };
    var manualK = !!splitTxt(ov.kospi), manualN = !!splitTxt(ov.nasdaq);
    var tg = triggers(), tOn = tg.filter(function (t) { return t.on; }).length;
    var tCls = tOn === 4 ? 'full' : (tOn > 0 ? 'mid' : 'zero');
    var cash = cashInfo(ov);
    var cashCls = cash.cur === null ? 'none' : (cash.cur > cash.target ? 'over' : (cash.cur < cash.target ? 'under' : 'even'));
    var evs = eventList(), wkEvs = evs.filter(function (e) { return e.wk; });
    var next = evs[0] || null;
    var br = (BRIEF && BRIEF.length) ? BRIEF[0] : null;

    return '' +
      '<div class="h2-snap">' +
        '<div class="h2-cell w2 h2-idxcell">' +
          '<div class="h2-k">코스피 · 나스닥' +
            '<span class="h2-tag" style="margin-left:6px">' +
              ((manualK || manualN) ? '직접 입력' : (directOk() ? '직접 조회' : '지연')) + '</span>' +
          '</div>' +
          '<div class="h2-2col" style="margin-top:5px">' +
            idxBox(K.v, K.s, 'kospi') +
            idxBox(N.v, N.s, 'nasdaq') +
          '</div>' +
        '</div>' +

        '<button type="button" class="h2-cell h2-trigcell ' + tCls + (UI.drawer === 'trig' ? ' open' : '') +
          '" data-h2="drawer:trig" aria-expanded="' + (UI.drawer === 'trig') + '">' +
          '<div class="h2-k">국장 4대 트리거 <span class="sp">▾</span></div>' +
          '<div class="h2-v">' + tOn + ' <small>/ 4</small></div>' +
          '<span class="h2-trigbars" aria-hidden="true">' + tg.map(function (t) {
            return '<i class="' + (t.on ? 'on' : '') + '"></i>';
          }).join('') + '</span>' +
          '<div class="h2-s">' + (tOn === 4 ? '<b class="h2-on">4개 모두 충족</b>' : '눌러서 조건 확인·체크') + '</div>' +
        '</button>' +

        '<button type="button" class="h2-cell h2-cashcell ' + cashCls + (UI.drawer === 'board' ? ' open' : '') +
          '" data-h2="drawer:board" aria-expanded="' + (UI.drawer === 'board') + '">' +
          '<div class="h2-k">내 현금 비중 <span class="sp">✎</span></div>' +
          '<div class="h2-v">' + (cash.cur === null ? '—' : cash.cur + '%') + '<small>/ 목표 ' + cash.target + '%</small></div>' +
          '<div class="h2-bar"><i style="width:' + Math.max(0, Math.min(100, cash.cur === null ? 0 : cash.cur)) + '%"></i>' +
            '<u style="left:' + Math.max(0, Math.min(100, cash.target)) + '%"></u></div>' +
          '<div class="h2-s">' + (cash.cur === null ? '미입력 — 눌러서 설정'
            : (cash.cur > cash.target ? '목표보다 ' + (cash.cur - cash.target) + '%p 많음'
              : (cash.cur < cash.target ? '목표보다 ' + (cash.target - cash.cur) + '%p 적음' : '목표와 같음'))) +
          '</div>' +
        '</button>' +
      '</div>' +

      /* 한 줄 — 다음 일정(누르면 전체) / 최신 브리핑(제목만, 누르는 줄 아니다).
         증시 탭에서 브리핑 목록을 뺐으므로(2026-12-31) '증시에서 더 보기 →' 링크는 걷어냈다. */
      '<div class="h2-rows">' +
        '<button type="button" class="h2-row' + (UI.drawer === 'ev' ? ' open' : '') + '" data-h2="drawer:ev" aria-expanded="' + (UI.drawer === 'ev') + '">' +
          '<span class="h2-rk">일정</span>' +
          '<span class="h2-rt">' + (next ? esc(next.d + ' · ' + next.title) : '등록된 일정 없음') + '</span>' +
          '<span class="h2-rs">이번 주 ' + wkEvs.length + '건 · 한 달 ' + evs.length + '건</span>' +
          '<span class="h2-rv">' + (UI.drawer === 'ev' ? '접기 ▴' : '전체 ▾') + '</span>' +
        '</button>' +
        '<div class="h2-row static">' +
          '<span class="h2-rk">브리핑</span>' +
          '<span class="h2-rt">' + (br ? esc(br.title) : (BRIEF_TRY ? '브리핑을 불러오지 못했습니다' : '브리핑을 불러오는 중…')) + '</span>' +
        '</div>' +
      '</div>' +
      (UI.drawer === 'ev' ? drawerHtml(tg, cash, ab) : '');
  }

  /* ------------------------------------------------------------ 드로어 */
  function drawerHtml(tg, cash, ab) {
    if (UI.drawer === 'trig') {
      return '<div class="h2-drawer" id="h2Drawer">' +
        '<div class="h2-dh"><b>국장 반등 4대 트리거</b><span class="h2-s">충족한 항목을 누르세요 — 이 브라우저에 저장됩니다</span>' +
          '<button type="button" class="h2-btn sm ghost h2-x" data-h2="drawer:close">닫기</button></div>' +
        '<div class="h2-trigs">' + tg.map(function (t) {
          return '<button type="button" class="h2-trig' + (t.on ? ' on' : '') + '" data-trig="' + esc(t.id) + '" aria-pressed="' + t.on + '">' +
            '<span class="h2-chk" aria-hidden="true">✓</span>' +
            '<span><span class="h2-tn">' + esc(t.name) + '</span><span class="h2-th">' + esc(t.hint) + '</span></span>' +
          '</button>';
        }).join('') + '</div>' +
        '<p class="h2-sub">지금 <b>' + tg.filter(function (t) { return t.on; }).length + ' / 4</b> 충족. 4개가 모두 차면 국장 반등 조건이 갖춰진 것으로 봅니다. ' +
          '이 체크는 내 화면에만 남고 공개 자료에는 영향이 없습니다.</p>' +
      '</div>';
    }

    if (UI.drawer === 'board') {
      var ov = boardCfg();
      return '<div class="h2-drawer" id="h2Drawer">' +
        '<div class="h2-dh"><b>전광판 편집</b><span class="h2-s">비우면 자료 값으로 돌아갑니다</span>' +
          '<button type="button" class="h2-btn sm ghost h2-x" data-h2="drawer:close">닫기</button></div>' +
        '<div class="h2-form2">' +
          '<div class="h2-field"><label for="h2BdKospi">코스피 (지수와 등락)</label>' +
            '<input id="h2BdKospi" value="' + esc(ov.kospi || (ab.kospiV + ' ' + ab.kospiS)) + '" placeholder="예: 5,328.41 +2.00%"></div>' +
          '<div class="h2-field"><label for="h2BdNasdaq">나스닥 (지수·VIX)</label>' +
            '<input id="h2BdNasdaq" value="' + esc(ov.nasdaq || (ab.nasdaqV + ' ' + ab.nasdaqS)) + '" placeholder="예: 26,454.18 -1.64% · VIX 23.1"></div>' +
          '<div class="h2-field"><label for="h2BdCash">현재 현금 비중 (%)</label>' +
            '<input type="number" id="h2BdCash" min="0" max="100" step="1" value="' + (cash.cur === null ? '' : cash.cur) + '" placeholder="예: 65"></div>' +
          '<div class="h2-field"><label for="h2BdTarget">목표 현금 비중 (%)</label>' +
            '<input type="number" id="h2BdTarget" min="0" max="100" step="1" value="' + cash.target + '" placeholder="예: 50"></div>' +
        '</div>' +
        '<div class="h2-addbar">' +
          '<button type="button" class="h2-btn pri" id="h2BoardSave">저장</button>' +
          '<button type="button" class="h2-btn ghost" id="h2BoardReset">자료 값으로 되돌리기</button>' +
          '<span class="h2-s">현금 비중도 이 브라우저에만 저장됩니다</span>' +
        '</div>' +
      '</div>';
    }

    if (UI.drawer === 'ev') {
      var evs = eventList();
      var wk = evs.filter(function (e) { return e.wk; });
      var items = (UI.evRange === 'week' ? wk : evs).filter(function (e) {
        return UI.evRegion === 'all' || e.rg === UI.evRegion;
      });
      var rgBtn = [['all', '전체'], ['us', '미국'], ['kr', '국내'], ['gl', '글로벌']].map(function (r) {
        return '<button type="button" class="h2-tab' + (UI.evRegion === r[0] ? ' on' : '') + '" data-ev-region="' + r[0] + '">' + r[1] + '</button>';
      }).join('');
      return '<div class="h2-drawer" id="h2Drawer">' +
        '<div class="h2-dh"><b>주요 일정</b><span class="h2-s">눌러서 기간·지역 거르기</span>' +
          '<button type="button" class="h2-btn sm ghost h2-x" data-h2="drawer:close">닫기</button></div>' +
        '<div class="h2-dh" style="margin-bottom:8px;gap:6px">' +
          '<div class="h2-tabs">' +
            '<button type="button" class="h2-tab' + (UI.evRange === 'week' ? ' on' : '') + '" data-ev-range="week">이번 주 (' + wk.length + ')</button>' +
            '<button type="button" class="h2-tab' + (UI.evRange === 'month' ? ' on' : '') + '" data-ev-range="month">한 달 (' + evs.length + ')</button>' +
          '</div>' +
          '<div class="h2-tabs">' + rgBtn +
            '<button type="button" class="h2-tab add" data-ev-add="1">+ 일정 추가</button>' +
          '</div>' +
        '</div>' +
        (UI.addEv ? '<div class="h2-drawer" style="margin:0 0 10px;background:var(--sunken)">' +
          '<div class="h2-form2">' +
            '<div class="h2-field"><label for="h2EvDate">날짜</label><input id="h2EvDate" placeholder="예: 12/12 (토)"></div>' +
            '<div class="h2-field"><label for="h2EvTime">시각</label><input id="h2EvTime" placeholder="예: 22:30 KST"></div>' +
            '<div class="h2-field"><label for="h2EvReg">구분</label><select id="h2EvReg">' +
              '<option value="us">미국</option><option value="kr">국내</option><option value="gl">글로벌</option></select></div>' +
            '<div class="h2-field"><label for="h2EvTitle">제목</label><input id="h2EvTitle" placeholder="예: 주요 실적 / 지표 발표"></div>' +
            '<div class="h2-field w2"><label for="h2EvDesc">설명 (선택)</label><input id="h2EvDesc" placeholder="핵심 포인트 한 줄"></div>' +
          '</div>' +
          '<div class="h2-addbar"><button type="button" class="h2-btn pri" id="h2EvSave">일정 추가</button>' +
            '<button type="button" class="h2-btn ghost" data-ev-add="0">취소</button></div>' +
        '</div>' : '') +
        (items.length ? items.map(function (e) {
          return '<div class="h2-ev">' +
            '<div><div class="h2-ed">' + esc(e.d) + '</div><div class="h2-et">' + esc(e.tm || '') + '</div></div>' +
            '<div><div class="h2-eh">' +
              '<span class="h2-rg ' + esc(e.rg) + '">' + esc(BRIEF_LABEL[e.rg] || '글로벌') + '</span>' +
              (e.hot ? '<span class="h2-rg hot">중요</span>' : '') +
              '<span class="h2-etitle">' + esc(e.title) + '</span></div>' +
              (e.desc ? '<div class="h2-edesc">' + esc(e.desc) + '</div>' : '') +
            '</div>' +
            '<button type="button" class="h2-del" data-ev-del="' + esc(e.id) + '" aria-label="일정 지우기" title="지우기">×</button>' +
          '</div>';
        }).join('') : '<p class="h2-empty">해당 조건의 일정이 없습니다.</p>') +
      '</div>';
    }

    /* 브리핑은 드로어가 아니라 증시 탭의 섹션으로 옮겼다(2026-12-08 원강 님) — briefListHtml(). */
    return '';
  }

  /* 브리핑 목록 — 증시 탭(#/market)의 한 섹션. 주별/한 달 탭, 제목을 누르면 본문이 펼쳐진다.
     자료는 data/briefings.json, 실패하면 내장 대체본(FALLBACK_BRIEFS)을 그대로 쓴다. */
  function briefListHtml() {
    if (!BRIEF) {
      return '<p class="h2-empty">' + (BRIEF_TRY ? '브리핑을 불러오지 못했습니다.' : '브리핑을 불러오는 중…') + '</p>';
    }
    var list = briefRows();
    var wkN = list.filter(function (x) { return x.wk; }).length;
    var shown = UI.briefRange === 'week' ? list.filter(function (x) { return x.wk; }) : list;
    return '<div class="h2-tabs" style="margin-bottom:8px">' +
        '<button type="button" class="h2-tab' + (UI.briefRange === 'week' ? ' on' : '') + '" data-br-range="week">이번 주 (' + wkN + ')</button>' +
        '<button type="button" class="h2-tab' + (UI.briefRange === 'month' ? ' on' : '') + '" data-br-range="month">한 달 (' + list.length + ')</button>' +
      '</div>' +
      (shown.length ? shown.map(function (x) {
        var b = x.b, open = UI.openBrief === b.id;
        return '<div class="h2-br">' +
          '<button type="button" class="h2-br-h" data-br-id="' + esc(b.id) + '" aria-expanded="' + open + '">' +
            '<span>' + esc(b.title) + '</span>' +
            (b.tags || []).map(function (t) { return '<span class="h2-tag">' + esc(t) + '</span>'; }).join('') +
            '<span class="h2-caret">' + (open ? '접기 ▴' : '펼치기 ▾') + '</span>' +
          '</button>' +
          (open ? '<div class="h2-br-b">' + esc(b.body) + '</div>' : '') +
        '</div>';
      }).join('') : '<p class="h2-empty">해당 기간의 브리핑이 없습니다.</p>') +
      '<p class="h2-sub">' + (BRIEF && BRIEF.length ? BRIEF.length + '건 중 ' + shown.length + '건 표시 · ' : '') + '보관된 브리핑을 그대로 보여 줍니다.</p>';
  }

  function bindBriefs(root) {
    on(root, 'click', '[data-br-range]', function (e, t) {
      UI.briefRange = t.getAttribute('data-br-range') === 'month' ? 'month' : 'week';
      root.innerHTML = briefListHtml();
    });
    on(root, 'click', '[data-br-id]', function (e, t) {
      var id = t.getAttribute('data-br-id');
      UI.openBrief = (UI.openBrief === id) ? '' : id;
      root.innerHTML = briefListHtml();
    });
  }

  /* 증시 탭이 부르는 자리 — 이 div 안에만 목록을 그린다(증시의 다른 카드·표는 건드리지 않는다). */
  V.briefs = function (host) {
    if (!host) return;
    /* 증시 화면이 다시 그려지면 예전 자리는 문서에서 떨어진다 — 목록에서 걷어 낸다. */
    BRIEF_HOSTS = BRIEF_HOSTS.filter(function (h) { return document.body.contains(h); });
    host.innerHTML = briefListHtml();
    bindBriefs(host);
    loadBriefs(host);
  };

  /* ------------------------------------------------------------ 브리핑 자료 */
  function briefRows() {
    var items = (BRIEF || []).map(function (b, i) {
      if (!b.id) b.id = 'br' + i;
      return b;
    });
    var latest = 0;
    items.forEach(function (b) {
      var m = String(b.title || '').match(/(\d{4})-(\d{2})-(\d{2})/);
      if (!m) return;
      var t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      if (t > latest) latest = t;
    });
    var from = latest ? latest - 6 * 86400000 : 0;
    return items.map(function (b) {
      var m = String(b.title || '').match(/(\d{4})-(\d{2})-(\d{2})/);
      var t = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : 0;
      return { b: b, wk: !!(t && t >= from) };
    });
  }
  var BRIEF_HOSTS = [];
  function loadBriefs(host) {
    if (host && BRIEF_HOSTS.indexOf(host) < 0) BRIEF_HOSTS.push(host);
    if (BRIEF || BRIEF_TRY) return;
    BRIEF_TRY = true;
    fetch('data/briefings.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (js) { BRIEF = (Object.prototype.toString.call(js) === '[object Array]') ? js : (js.items || []); })
      .catch(function () { BRIEF = FALLBACK_BRIEFS; })
      .then(function () {
        if (!BRIEF.length) BRIEF = FALLBACK_BRIEFS;
        /* 증시 탭의 목록 자리와 홈의 한 줄 링크를 함께 갱신한다(로그인 여부와 무관). */
        BRIEF_HOSTS = BRIEF_HOSTS.filter(function (h) { return document.body.contains(h); });
        BRIEF_HOSTS.forEach(function (h) { h.innerHTML = briefListHtml(); });
        if (isHome()) V.home(liveView());
      });
  }

  /* ------------------------------------------------------------ ② 내 종목 */
  function tickerCard(t, on) {
    var s = tickerScore(t), z = zoneOf(s), px = curPx(t);
    var wN = (t.wait || []).filter(Boolean).length;
    var kr = isKrTicker(t);
    if (s === null && kr) z = { cls: 'none', txt: '계획 기준' };
    var title = kr ? (krNameOf(t.sym) || t.nm || t.sym) : t.sym;
    var sub = kr ? t.sym : (t.sub || '');
    var priceTxt = px ? (px + (t.target ? ' · 1차 ' + t.target : '')) : (t.target ? '1차 ' + t.target : '가격 자료 없음');
    return '<button type="button" class="h2-card' + (on ? ' on' : '') + '" data-ticker="' + esc(t.id) + '" aria-pressed="' + on + '">' +
      '<span class="h2-cn"><b>' + esc(title) + '</b><span>' + esc(sub) + '</span></span>' +
      '<span class="h2-cp">' + esc(priceTxt) + '</span>' +
      '<span class="h2-cs"><b>' + (s === null ? '—' : F.num(s)) + '</b><span>' + (s === null ? (kr ? '국장' : '점수 없음') : '점') + '</span></span>' +
      '<span class="h2-cb"><i style="width:' + Math.max(0, Math.min(100, s === null ? 0 : s)) + '%"></i></span>' +
      '<span class="h2-cf"><span class="h2-zone ' + z.cls + '">' + esc(z.txt) + '</span><span>관망 ' + wN + '/3</span></span>' +
    '</button>';
  }

  function tickerFormHtml(cur, addMkt) {
    var add = UI.tickerForm === 'add';
    var mkt = add ? (addMkt === 'kr' ? 'kr' : 'us') : mktOf(cur);
    var kr = mkt === 'kr';
    var title = add ? '종목 추가' : '선택 종목 편집 — ' + esc(tickerName(cur));
    return '<div class="h2-panel" data-tfpanel="' + (add ? 'add' : 'edit') + '" style="margin-top:10px">' +
      '<div class="h2-ph"><h3>' + title + '</h3>' +
        '<span class="h2-s">' + (add
          ? '이름·티커를 적으면 아래에 후보가 나옵니다 — 고르면 시장이 함께 바뀝니다'
          : '특이점 점수를 비우면 자료 값(SOXL·TQQQ)을 씁니다') + '</span>' +
        '<div class="h2-acts"><button type="button" class="h2-btn sm ghost" data-tf="close">닫기</button></div></div>' +
      '<div class="h2-form2">' +
        (add ? '<div class="h2-field w2"><label>시장</label><div class="h2-tabs h2-mktsel">' +
          '<button type="button" class="h2-tab' + (!kr ? ' on' : '') + '" data-tfmkt="us" aria-pressed="' + (!kr) + '">미장 (달러 $)</button>' +
          '<button type="button" class="h2-tab' + (kr ? ' on' : '') + '" data-tfmkt="kr" aria-pressed="' + kr + '">국장 (원)</button>' +
        '</div></div>' : '') +
        '<div class="h2-field"><label for="h2TfSym">종목명 / 티커 <span class="h2-tag">자동완성</span></label>' +
          '<input id="h2TfSym" data-ac="tf" value="' + esc(add ? '' : (cur ? cur.sym : '')) + '" placeholder="' +
            (kr ? '예: 삼성전자, 005930, 하이닉스' : '예: NVDA, 엔비디아, 나스닥3배') + '"></div>' +
        '<div class="h2-field"><label for="h2TfSub">설명 · 부제</label><input id="h2TfSub" value="' + esc(add ? '' : (cur ? cur.sub : '')) + '" placeholder="예: 반도체 2배 / 국내 대표"></div>' +
        '<div class="h2-field"><label for="h2TfPx">현재가 (비우면 자료 값)</label><input id="h2TfPx" value="' + esc(add ? '' : (cur && cur.px ? cur.px : '')) + '" placeholder="' + (kr ? '예: 186,100' : '예: $47.01') + '"></div>' +
        '<div class="h2-field"><label for="h2TfTarget">1차 목표가</label><input id="h2TfTarget" value="' + esc(add ? '' : (cur ? cur.target : '')) + '" placeholder="' + (kr ? '예: 200,000' : '예: $54') + '"></div>' +
        '<div class="h2-field"' + (kr ? ' style="display:none"' : '') + '><label for="h2TfScore">특이점 점수 (선택)</label><input type="number" id="h2TfScore" step="0.1" value="' + esc(add ? '' : (cur && cur.score !== null && cur.score !== undefined ? cur.score : '')) + '" placeholder="예: 82.9"></div>' +
      '</div>' +
      '<div class="h2-addbar">' +
        '<button type="button" class="h2-btn pri" id="h2TfSave">' + (add ? '추가' : '저장') + '</button>' +
        (add ? '' : '<button type="button" class="h2-btn danger" id="h2TfDel">이 종목 삭제</button>') +
        '<span class="h2-s">' + (add ? '추가한 종목은 이 브라우저에만 저장됩니다' : '수량·체결 기록은 지워지지 않습니다') + '</span>' +
      '</div>' +
    '</div>';
  }

  function stepsHtml(t) {
    var steps = t.steps || [];
    var unit = curUnit(t);
    if (!steps.length) return '<p class="h2-empty">단계가 없습니다 — 아래 <b>+ 단계 추가</b>로 만드세요.</p>';
    return '<div class="h2-steps">' + steps.map(function (st, i) {
      var done = !!st.done;
      if (UI.editSteps) {
        return '<div class="h2-step' + (done ? ' done' : '') + '">' +
          '<div class="h2-step-hd">' +
            '<span class="h2-step-no">' + (i + 1) + '</span>' +
            '<input type="text" data-step-name="' + i + '" value="' + esc(st.name) + '" placeholder="단계명" aria-label="단계명">' +
            '<input type="number" min="0" max="100" step="1" data-step-pct="' + i + '" value="' + esc(st.pct) + '" aria-label="비중 %">' +
            '<button type="button" class="h2-step-x" data-step-del="' + i + '" aria-label="이 단계 지우기" title="이 단계 지우기">×</button>' +
          '</div>' +
        '</div>';
      }
      return '<div class="h2-step' + (done ? ' done' : '') + '">' +
        '<div class="h2-step-hd">' +
          '<span class="h2-step-no">' + (i + 1) + '</span>' +
          '<span class="h2-step-nm">' + esc(st.name) + '</span>' +
          '<span class="h2-step-pct">' + (Number(st.pct) || 0) + '%</span>' +
          '<label class="h2-done"><input type="checkbox" data-step-done="' + i + '"' + (done ? ' checked' : '') + '> 체결</label>' +
        '</div>' +
        '<div class="h2-step-in">' +
          '<label>체결가 (' + (unit === 'KRW' ? '원' : '$') + ')<input inputmode="decimal" data-step-px="' + i + '" value="' + esc(st.px || '') + '" placeholder="' + (unit === 'KRW' ? '예: 185,500' : '예: 32.10') + '"></label>' +
          '<label>수량<input inputmode="decimal" data-step-qty="' + i + '" value="' + esc(st.qty || '') + '" placeholder="예: 10"></label>' +
        '</div>' +
        '<input class="h2-step-note" data-step-note="' + i + '" value="' + esc(st.note || '') + '" placeholder="메모 (선택)">' +
      '</div>';
    }).join('') + '</div>';
  }

  function tickerSection() {
    var all = loadTickers();
    var mkt = UI.mkt === 'kr' ? 'kr' : 'us';
    var kr = mkt === 'kr';
    var list = all.filter(function (t) { return mktOf(t) === mkt; });
    var cur = curOf(mkt, list);
    var nUs = all.filter(function (t) { return mktOf(t) === 'us'; }).length;
    var nKr = all.length - nUs;

    /* 미장 / 국장 — 한 번에 한 시장만 펼쳐 종목 카드와 실행 체크를 본다. */
    var seg = '<div class="h2-mkt" role="group" aria-label="시장 구분">' +
      '<button type="button" class="h2-mktb' + (kr ? '' : ' on') + '" data-h2mkt="us" aria-pressed="' + (!kr) + '">' +
        '<span class="fl" aria-hidden="true">US</span> 미장 <b>' + nUs + '</b></button>' +
      '<button type="button" class="h2-mktb' + (kr ? ' on' : '') + '" data-h2mkt="kr" aria-pressed="' + kr + '">' +
        '<span class="fl" aria-hidden="true">KR</span> 국장 <b>' + nKr + '</b></button>' +
    '</div>';

    var cards = list.length
      ? '<div class="h2-cards">' + list.map(function (t) { return tickerCard(t, cur && t.id === cur.id); }).join('') + '</div>'
      : '<p class="h2-empty">' + (kr ? '국장' : '미장') + ' 종목이 없습니다 — <b>+ 종목 추가</b>로 시작하세요.</p>';

    var panel = '';
    if (cur) {
      var sum = stepSum(cur);
      var unit = curUnit(cur);
      var wN = (cur.wait || []).filter(Boolean).length;
      var s = tickerScore(cur), z = zoneOf(s);
      if (s === null && kr) z = { cls: 'none', txt: '계획 기준' };
      var trend = trendData(cur.key);
      var maxV = 100;
      var bars = trend.length ? trend.map(function (x) {
        var hv = Math.max(3, Math.min(100, Number(x.v) || 0));
        return '<div class="h2-tb' + zoneCls(x.v) + (x.now ? ' now' : '') + '" title="' + esc(x.d + ' · ' + F.num(x.v)) + '">' +
          '<b>' + F.num(x.v) + '</b>' +
          '<i style="height:' + (hv / maxV * 62) + 'px"></i>' +
          '<em>' + esc(String(x.d).slice(5).replace('-', '/')) + '</em>' +
        '</div>';
      }).join('') : '';
      var stampLabels = s === null
        ? [['신호 확인', 'DAY 1'], ['2일차 관망', 'DAY 2'], ['진입 가능', 'DAY 3']]
        : [['90+ 돌파', 'DAY 1'], ['2일차 관망', 'DAY 2'], ['진입 가능', 'DAY 3']];
      var h3 = tickerName(cur) + (kr ? ' (' + cur.sym + ')' : '');

      panel = '<div class="h2-panel">' +
        '<div class="h2-ph"><h3>' + esc(h3) + ' 실행 체크</h3>' +
          '<span class="h2-s">' + (s === null
            ? (kr ? '국장 종목 · 관망 ' + wN + '/3 · 체결 ' + sum.doneN + '/' + (cur.steps || []).length
                  : '특이점 자료 없음 · 관망 ' + wN + '/3 · 체결 ' + sum.doneN + '/' + (cur.steps || []).length)
            : '특이점 ' + F.num(s) + ' · ' + esc(z.txt) + ' · 관망 ' + wN + '/3 · 체결 ' + sum.doneN + '/' + (cur.steps || []).length) + '</span>' +
          '<div class="h2-acts">' +
            '<button type="button" class="h2-btn sm' + (UI.editSteps ? ' on' : '') + '" data-step-edit="1">' + (UI.editSteps ? '편집 끝내기' : '단계·비중 편집') + '</button>' +
            '<button type="button" class="h2-btn sm ghost" data-tf="edit">종목 편집</button>' +
          '</div></div>' +

        '<p class="h2-lab">① ' + (s === null ? '3거래일 관망 스탬프' : '90점 돌파 후 3거래일 관망 스탬프') + '</p>' +
        '<div class="h2-stamps">' +
          stampLabels.map(function (x, i) {
            var on = !!(cur.wait && cur.wait[i]);
            return '<button type="button" class="h2-stamp' + (on ? ' on' : '') + '" data-wait="' + i + '" aria-pressed="' + on + '">' +
              '<span class="h2-sd">' + x[1] + '</span><span class="h2-sl">' + x[0] + '</span>' +
              '<span class="h2-si">' + (on ? '● 찍힘' : '○ 비어 있음') + '</span></button>';
          }).join('') +
        '</div>' +

        '<div class="h2-sum">' +
          '<div><div class="h2-sk">체결 평단가</div><div class="h2-sv" id="h2AvgPx">' + (sum.avg === null ? '—' : money(sum.avg, unit)) + '</div></div>' +
          '<div><div class="h2-sk">총 체결 수량</div><div class="h2-sv" id="h2Qty">' + F.int(sum.qty) + '<small>주</small></div></div>' +
          '<div><div class="h2-sk">계획 투입 비중</div><div class="h2-sv" id="h2Pct">' + sum.donePct + '<small>%</small></div></div>' +
        '</div>' +
        '<p class="h2-lab" style="margin-top:8px">체결가·수량을 넣으면 평단과 투입 비중이 바로 계산됩니다 (' + (unit === 'KRW' ? '원' : '$') + ' 기준) · 계획 합계 <b>' + sum.totalPct + '%</b>' + (sum.totalPct !== 100 ? ' <span style="color:var(--amber)">(100%가 아닙니다)</span>' : '') + '</p>' +

        '<p class="h2-lab" style="margin-top:12px">② 분할 매수 집행</p>' +
        stepsHtml(cur) +
        (UI.editSteps ? '<div class="h2-addbar"><span class="h2-pill" id="h2StepPill">비중 합계 ' + sum.totalPct + '%</span>' +
          '<button type="button" class="h2-btn sm" id="h2StepAdd">+ 단계 추가</button></div>' : '') +

        (cur.key ? '<div class="h2-trend">' +
          '<div class="h2-trend-h">최근 7거래일 특이점 점수 <span>80 · 90 선</span></div>' +
          (bars ? '<div class="h2-tbars">' + bars + '</div>' : '<p class="h2-empty" style="margin:8px 0 0">이 종목은 점수 자료가 없습니다 — 1차 목표가 기준으로 봅니다.</p>') +
        '</div>' : '') +
      '</div>';
    }

    return '<section class="h2-sec">' +
      '<div class="h2-sec-h"><span class="h2-no">②</span><h2>내 종목 · 특이점 &amp; 분할 매수</h2>' +
        '<span class="h2-desc">' + (kr
          ? '국장 — 현재가·3거래일 관망을 세고, 단계별로 나눠 담습니다'
          : '미장 — 90점 돌파 뒤 3거래일을 세고, 단계별로 나눠 담습니다') + '</span>' +
        '<div class="h2-acts">' +
          '<button type="button" class="h2-btn sm" data-tf="add">+ 종목 추가</button>' +
          '<button type="button" class="h2-btn sm ghost" data-tf="edit"' + (cur ? '' : ' disabled') + '>선택 종목 편집</button>' +
        '</div></div>' +
      seg +
      cards +
      (UI.tickerForm ? tickerFormHtml(cur, UI.addMkt) : '') +
      panel +
    '</section>';
  }

  /* ------------------------------------------------------------ ③ 오늘 판단 */
  function judgeSection() {
    var list = loadTickers();
    var mkt = UI.mkt === 'kr' ? 'kr' : 'us';
    var cur = curOf(mkt, list);
    var pr = principleList();
    var today = F.today();
    var preSym = cur ? cur.sym : '';
    var preScore = cur ? tickerScore(cur) : null;
    var used = punchUsed();
    var st = UI.stance;

    var savedBox = '';
    if (UI.saved) {
      var sv = UI.saved;
      savedBox = '<div class="h2-saved"><b>판단일지에 저장했습니다.</b> ' +
        esc(F.day(sv.date)) + ' · ' + esc(sv.stance) + ' · ' + esc(sv.sym) +
        (sv.score !== null ? ' · 특이점 ' + F.num(sv.score) : '') + ' · 원칙 ' + sv.checked + '/' + sv.total +
        '<div class="h2-s">' + (sv.side === '매수' && sv.pass
          ? '원칙을 모두 통과한 매수라 펀치카드 한 칸이 늘었습니다 — 지금 ' + sv.punch + '/20칸.'
          : (sv.side === '매수'
            ? '원칙 미통과 매수입니다 — 일지에는 남지만 펀치카드는 늘지 않습니다 (지금 ' + sv.punch + '/20칸).'
            : '펀치카드는 원칙을 통과한 <b>매수</b> 판단만 셉니다 (지금 ' + sv.punch + '/20칸).')) +
          ' 바로 아래 링크에서 펀치카드와 전체 일지를 볼 수 있습니다.</div></div>';
    }

    return '<section class="h2-sec">' +
      '<div class="h2-sec-h"><span class="h2-no">③</span><h2>오늘 판단 남기기</h2>' +
        '<span class="h2-desc">판단일지와 같은 원칙을 모두 통과한 매수 판단이 펀치카드 한 칸이 됩니다</span>' +
        '<div class="h2-acts"><span class="h2-tag">펀치카드 ' + used + '/20</span></div>' +
      '</div>' +
      '<div class="h2-panel">' +
        '<div class="h2-form">' +
          '<div class="h2-field"><label for="h2Date">날짜</label><input type="date" id="h2Date" value="' + today + '"></div>' +
          '<div class="h2-field"><label for="h2Score">특이점 점수 (선택)</label><input type="number" id="h2Score" step="0.1" value="' + (preScore === null ? '' : F.num(preScore)) + '" placeholder="예: 82.9"></div>' +
          '<div class="h2-field w2"><label>스탠스</label><div class="h2-chips" id="h2Stance">' +
            STANCES.map(function (s) {
              return '<button type="button" class="h2-chip' + (st === s.id ? ' on' : '') + '" data-stance="' + s.id + '" aria-pressed="' + (st === s.id) + '">' + s.label + '</button>';
            }).join('') +
          '</div></div>' +
          '<div class="h2-field w2"><label for="h2Sym">종목 / 대상 <span class="h2-tag">자동완성</span></label>' +
            '<input id="h2Sym" data-ac="judge" value="' + esc(preSym) + '" placeholder="예: NVDA, 삼성전자, 코스피" aria-describedby="h2SymHint">' +
            '<span class="h2-s" id="h2SymHint" style="margin-top:2px">' + (cur ? esc(tickerName(cur) + ' · ' + (mkt === 'kr' ? '국장' : '미장')) : '이름이나 티커를 적으면 후보가 나옵니다') + '</span></div>' +
          '<div class="h2-field w2"><label>매수 원칙 체크' +
            '<a class="h2-tag" href="#/journal" style="margin-left:6px">판단일지에서 추가·수정</a></label>' +
            '<div class="h2-prin" id="h2Prin">' +
            (pr.length ? pr.map(function (x) {
              return '<label><input type="checkbox" data-prin="' + esc(x.id) + '"><span>' + esc(x.text) + '</span></label>';
            }).join('') : '<span class="h2-s">등록된 원칙이 없습니다 — 판단일지에서 추가해 주세요.</span>') +
          '</div></div>' +
          '<div class="h2-field w2"><label for="h2Memo">판단 근거 · 메모</label>' +
            '<textarea id="h2Memo" placeholder="왜 이 결정을 했는지, 어떤 수치를 보고 판단했는지 적어 두세요."></textarea></div>' +
        '</div>' +
        '<div class="h2-save-row">' +
          '<button type="button" class="h2-btn pri" id="h2JudgeSave">판단 저장</button>' +
          '<span class="h2-s">저장하면 <b>판단일지</b>의 펀치카드·전체 일지에 바로 붙습니다.</span>' +
        '</div>' +
        savedBox +
        '<div class="h2-jlink"><a class="h2-btn ghost" href="#/journal">판단일지(펀치카드 · 전체 일지)에서 보기 →</a></div>' +
      '</div>' +
    '</section>';
  }

  /* ------------------------------------------------------------ 그리기 */
  /* ① 전광판 — 홈(#/) 맨 위에 얹는 한 덩이. 아래 원래 홈(V.home)은 views.js 그대로 둔다. */
  function feedHtml() {
    return '<section class="h2-sec h2-feed" id="homeFeed">' +
        '<div class="h2-sec-h"><span class="h2-no">①</span><h2>시장 전광판</h2>' +
          '<span class="h2-desc">코스피·나스닥 · 국장 4대 트리거 · 내 현금 비중</span>' +
          '<div class="h2-acts">' +
            '<button type="button" class="h2-btn sm' + (UI.drawer === 'board' ? ' on' : '') + '" data-h2="drawer:board">전광판 편집</button>' +
          '</div></div>' +
        boardHtml() +
      '</section>';
  }

  /* 실전 탭(#/board) 머리 — 전광판은 홈에 있으므로 여기는 ② → ③ 두 칸만 안내한다. */
  function boardHeroHtml() {
    var asOf = '';
    try { asOf = F.day(Data.asOf()); } catch (e) {}
    var L = liveDoc();
    var stamp = (L && L.updatedAtKst) ? String(L.updatedAtKst) : '';
    var ab = autoBoard();
    return '<section class="h2-hero">' +
        '<div class="h2-crumb">실전 · 오늘</div>' +
        '<h1>오늘 <span class="h2-h1s">고르고 → 남긴다</span></h1>' +
        '<p class="h2-lead">내 종목의 분할 매수를 집행하고, 오늘의 판단을 한 줄로 남깁니다.</p>' +
        '<div class="h2-flow two">' +
          '<span><b>②</b><span class="h2-full">내 종목 · 분할 매수</span><span class="h2-short">내 종목</span></span><i>→</i>' +
          '<span><b>③</b><span class="h2-full">오늘 판단</span><span class="h2-short">판단</span></span>' +
        '</div>' +
        '<div class="h2-meta">' +
          '<span class="badge live">지연 데이터</span>' +
          '<span class="badge">점수 기준 ' + esc(asOf) + '</span>' +
          '<span class="badge">코스피 ' + esc(ab.kospiV) + '</span>' +
          (stamp ? '<span class="badge grey">시세 ' + esc(stamp) + ' KST</span>' : '') +
        '</div>' +
      '</section>';
  }

  V.board = function (view) {
    if (!view) return;
    ensureMkt();
    view.innerHTML = boardHeroHtml() + tickerSection() + judgeSection();
    bindBoard(view);
  };

  /* 홈 — views.js 의 원래 V.home 을 그대로 그리고, 그 맨 위 자리(#homeBoard)에 전광판만 채운다. */
  var HOME_VIEW = V.home;
  V.home = function (view) {
    if (!view) return;
    if (typeof HOME_VIEW === 'function') HOME_VIEW(view);
    var host = view.querySelector('#homeBoard');
    if (host) {
      host.innerHTML = feedHtml();
      bindFeed(view);
    }
    loadBriefs();
  };

  /* 시세가 새로 오면(3분 직접 조회·파일 갱신) 홈 전광판의 지수 숫자만 다시 채운다.
     · 직접 입력한 칸은 건드리지 않는다(사용자가 적은 값이 우선).
     · 드로어가 열렸거나 입력 중이면 손대지 않는다(화면이 깜박이지 않게).
     · 블록을 통째로 다시 그리지 않고 지수 두 칸만 바꿔 끼운다 — 이벤트가 겹으로 붙지 않는다. */
  function refreshBoardNums() {
    var v = document.getElementById('view');
    if (!v || !v.querySelector('#homeBoard')) return;
    if (UI.drawer) return;
    var ae = document.activeElement;
    if (ae && v.contains(ae) && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) return;
    var ab = autoBoard(), ov = boardCfg();
    [['kospi', ab.kospiV, ab.kospiS], ['nasdaq', ab.nasdaqV, ab.nasdaqS]].forEach(function (p) {
      if (splitTxt(ov[p[0]])) return;   /* 직접 입력 우선 */
      var node = v.querySelector('[data-h2idx="' + p[0] + '"]');
      if (node) node.outerHTML = idxBox(p[1], p[2], p[0]);
    });
    var tag = v.querySelector('.h2-idxcell .h2-tag');
    if (tag) tag.textContent = (splitTxt(ov.kospi) || splitTxt(ov.nasdaq)) ? '직접 입력' : (directOk() ? '직접 조회' : '지연');
  }
  document.addEventListener('stockrebal:live', function () {
    if (location.hash && location.hash !== '#/' && location.hash !== '#') return;
    refreshBoardNums();
  });

  /* ------------------------------------------------------------ 저장 도우미 */
  function saveTicker(list) { p('tickers', list); }
  function withCur(fn) {
    var mkt = UI.mkt === 'kr' ? 'kr' : 'us';
    var list = loadTickers();
    var cur = curOf(mkt, list);
    if (!cur) return null;
    var r = fn(cur, list);
    saveTicker(list);
    return r;
  }

  function refreshSummary(view) {
    var mkt = UI.mkt === 'kr' ? 'kr' : 'us';
    var cur = curOf(mkt, loadTickers());
    if (!cur) return;
    var sum = stepSum(cur);
    var unit = curUnit(cur);
    var a = el('#h2AvgPx', view), q = el('#h2Qty', view), pp = el('#h2Pct', view), pill = el('#h2StepPill', view);
    if (a) a.textContent = sum.avg === null ? '—' : money(sum.avg, unit);
    if (q) q.innerHTML = F.int(sum.qty) + '<small>주</small>';
    if (pp) pp.innerHTML = sum.donePct + '<small>%</small>';
    if (pill) { pill.textContent = '비중 합계 ' + sum.totalPct + '%'; pill.className = 'h2-pill' + (sum.totalPct !== 100 ? ' bad' : ''); }
  }

  /* 홈의 ① 전광판 — 드로어·트리거·전광판 편집·일정만 붙인다(브리핑 목록은 증시 탭의 bindBriefs). */
  function bindFeed(view) {
    /* 드로어 열고 닫기 */
    on(view, 'click', '[data-h2]', function (e, t) {
      e.preventDefault();
      var v = t.getAttribute('data-h2') || '';
      if (v === 'drawer:close') { UI.drawer = ''; }
      else if (v.indexOf('drawer:') === 0) {
        var name = v.slice(7);
        UI.drawer = (UI.drawer === name) ? '' : name;
      }
      V.home(liveView());
    });

    /* 트리거 체크 */
    on(view, 'click', '[data-trig]', function (e, t) {
      var id = t.getAttribute('data-trig');
      var st = g('triggers', {});
      if (!st || typeof st !== 'object') st = {};
      st[id] = !st[id];
      p('triggers', st);
      V.home(liveView());
      toast(st[id] ? '충족으로 표시했습니다.' : '체크를 풀었습니다.');
    });

    /* 전광판 저장·되돌리기 */
    on(view, 'click', '#h2BoardSave', function () {
      var ov = {};
      var k = (el('#h2BdKospi', view).value || '').trim();
      var n = (el('#h2BdNasdaq', view).value || '').trim();
      var c = numOf(el('#h2BdCash', view).value);
      var tg = numOf(el('#h2BdTarget', view).value);
      if (k) ov.kospi = k;
      if (n) ov.nasdaq = n;
      ov.cashCur = c === null ? '' : c;
      ov.cashTarget = tg === null ? 50 : tg;
      p('board', ov);
      UI.drawer = '';
      V.home(liveView());
      toast('전광판을 저장했습니다 — 이 브라우저에만 남습니다.');
    });
    on(view, 'click', '#h2BoardReset', function () {
      S.del(NS + 'board');
      UI.drawer = '';
      V.home(liveView());
      toast('자료 값으로 되돌렸습니다.');
    });

    /* 일정 */
    on(view, 'click', '[data-ev-range]', function (e, t) {
      UI.evRange = t.getAttribute('data-ev-range') === 'month' ? 'month' : 'week';
      V.home(liveView());
    });
    on(view, 'click', '[data-ev-region]', function (e, t) {
      UI.evRegion = t.getAttribute('data-ev-region') || 'all';
      V.home(liveView());
    });
    on(view, 'click', '[data-ev-add]', function (e, t) {
      UI.addEv = t.getAttribute('data-ev-add') === '1';
      V.home(liveView());
    });
    on(view, 'click', '#h2EvSave', function () {
      var d = (el('#h2EvDate', view).value || '').trim();
      var title = (el('#h2EvTitle', view).value || '').trim();
      if (!d || !title) { toast('날짜와 제목을 넣어 주세요.'); return; }
      var add = g('events.add', []);
      if (!Array.isArray(add)) add = [];
      add.push({
        id: 'c' + uid(), d: d, tm: (el('#h2EvTime', view).value || '').trim(),
        rg: el('#h2EvReg', view).value || 'us', wk: true, hot: false,
        title: title, desc: (el('#h2EvDesc', view).value || '').trim(), custom: true
      });
      p('events.add', add);
      UI.addEv = false;
      V.home(liveView());
      toast('일정을 추가했습니다.');
    });
    on(view, 'click', '[data-ev-del]', function (e, t) {
      var id = t.getAttribute('data-ev-del');
      var isDef = DEF_EVENTS.some(function (x) { return x.id === id; });
      if (isDef) {
        var del = g('events.del', {});
        if (!del || typeof del !== 'object') del = {};
        del[id] = 1;
        p('events.del', del);
      } else {
        p('events.add', (g('events.add', []) || []).filter(function (x) { return x.id !== id; }));
      }
      V.home(liveView());
      toast('일정을 지웠습니다.');
    });

  }

  /* 실전 탭(#/board) — 내 종목·분할 매수·오늘 판단의 입력만 붙인다. */
  function bindBoard(view) {
    /* 종목 선택 */
    on(view, 'click', '[data-ticker]', function (e, t) {
      p('sel.' + (UI.mkt === 'kr' ? 'kr' : 'us'), t.getAttribute('data-ticker'));
      UI.tickerForm = null;
      V.board(liveView());
    });

    /* 시장 탭 — 미장 / 국장 */
    on(view, 'click', '[data-h2mkt]', function (e, t) {
      var want = t.getAttribute('data-h2mkt') === 'kr' ? 'kr' : 'us';
      if (want === UI.mkt) return;
      UI.mkt = want;
      UI.tickerForm = null;
      p('mkt', want);
      V.board(liveView());
    });

    /* 종목 추가·편집 폼 */
    on(view, 'click', '[data-tf]', function (e, t) {
      var v = t.getAttribute('data-tf');
      var willOpen = (v !== 'close' && UI.tickerForm !== v);
      UI.tickerForm = willOpen ? v : null;
      if (willOpen && v === 'add') UI.addMkt = UI.mkt;
      V.board(liveView());
    });
    /* 추가 폼 안의 시장 선택 — 입력한 값을 잃지 않게 화면은 다시 그리지 않고 표시만 바꾼다 */
    on(view, 'click', '[data-tfmkt]', function (e, t) {
      var want = t.getAttribute('data-tfmkt') === 'kr' ? 'kr' : 'us';
      syncAddMkt(view, want);
    });
    on(view, 'click', '#h2TfSave', function () {
      var raw = (el('#h2TfSym', view).value || '').trim();
      if (!raw) { toast('종목명이나 티커를 넣어 주세요.'); return; }
      var list = loadTickers();
      var sub = (el('#h2TfSub', view).value || '').trim();
      var px = (el('#h2TfPx', view).value || '').trim();
      var target = (el('#h2TfTarget', view).value || '').trim();
      var scEl = el('#h2TfScore', view);
      var score = scEl ? numOf(scEl.value) : null;
      if (UI.tickerForm === 'edit') {
        var cur = curOf(UI.mkt === 'kr' ? 'kr' : 'us', list);
        if (!cur) { toast('편집할 종목이 없습니다.'); return; }
        var emk = mktOf(cur);
        var esym = normalizeSym(raw, emk);
        cur.sym = esym; cur.sub = sub; cur.px = px; cur.target = target; cur.score = score;
        cur.key = KEYMAP[esym] || null;
        saveTicker(list);
      } else {
        var mkt = UI.addMkt === 'kr' ? 'kr' : 'us';
        var sym = normalizeSym(raw, mkt);
        var t2 = {
          id: uid(), sym: sym, sub: sub, mkt: mkt, key: KEYMAP[sym] || null,
          px: px, target: target, score: score, steps: defSteps(), wait: [false, false, false]
        };
        if (mkt === 'kr' && !sub) {
          var kn = krNameOf(sym);
          t2.sub = kn ? (kn + ' · KOSPI') : '';
        }
        list.push(t2);
        saveTicker(list);
        p('sel.' + mkt, t2.id);
        UI.mkt = mkt; p('mkt', mkt);
      }
      UI.tickerForm = null;
      V.board(liveView());
      toast('종목을 저장했습니다.');
    });
    on(view, 'click', '#h2TfDel', function () {
      var mkt = UI.mkt === 'kr' ? 'kr' : 'us';
      var list = loadTickers(), cur = curOf(mkt, list);
      if (!cur) return;
      confirmBox({
        title: tickerName(cur) + ' 종목을 지울까요?',
        body: '분할 매수 단계와 관망 스탬프가 함께 지워집니다. 판단일지에 이미 남긴 기록은 그대로 남습니다.',
        ok: '지운다'
      }, function () {
        var l2 = loadTickers().filter(function (x) { return x.id !== cur.id; });
        saveTicker(l2);
        var left = l2.filter(function (x) { return mktOf(x) === mkt; });
        p('sel.' + mkt, left.length ? left[0].id : '');
        UI.tickerForm = null;
        V.board(liveView());
        toast('종목을 지웠습니다.');
      });
    });

    /* 관망 스탬프 */
    on(view, 'click', '[data-wait]', function (e, t) {
      var i = Number(t.getAttribute('data-wait'));
      withCur(function (cur) {
        cur.wait = cur.wait || [false, false, false];
        cur.wait[i] = !cur.wait[i];
      });
      V.board(liveView());
    });

    /* 단계 편집 모드 */
    on(view, 'click', '[data-step-edit]', function () {
      UI.editSteps = !UI.editSteps;
      V.board(liveView());
    });
    on(view, 'click', '#h2StepAdd', function () {
      withCur(function (cur) {
        var n = (cur.steps || []).length + 1;
        cur.steps.push({ name: n + '차 진입', pct: 0, done: false, px: '', qty: '', note: '' });
      });
      V.board(liveView());
    });
    on(view, 'click', '[data-step-del]', function (e, t) {
      var i = Number(t.getAttribute('data-step-del'));
      withCur(function (cur) { cur.steps.splice(i, 1); });
      V.board(liveView());
      toast('단계를 지웠습니다.');
    });

    /* 단계 입력 — 다시 그리지 않고 값만 저장한다(입력 중 포커스가 날아가지 않게) */
    on(view, 'input', '[data-step-note]', function (e, t) {
      var i = Number(t.getAttribute('data-step-note'));
      withCur(function (cur) { if (cur.steps[i]) cur.steps[i].note = t.value; });
    });
    on(view, 'change', '[data-step-px]', function (e, t) {
      var i = Number(t.getAttribute('data-step-px'));
      withCur(function (cur) { if (cur.steps[i]) cur.steps[i].px = t.value; });
      refreshSummary(view);
    });
    on(view, 'change', '[data-step-qty]', function (e, t) {
      var i = Number(t.getAttribute('data-step-qty'));
      withCur(function (cur) { if (cur.steps[i]) cur.steps[i].qty = t.value; });
      refreshSummary(view);
    });
    on(view, 'change', '[data-step-done]', function (e, t) {
      var i = Number(t.getAttribute('data-step-done'));
      withCur(function (cur) { if (cur.steps[i]) cur.steps[i].done = !!t.checked; });
      var row = t.closest('.h2-step');
      if (row) row.classList.toggle('done', !!t.checked);
      refreshSummary(view);
    });
    on(view, 'change', '[data-step-name]', function (e, t) {
      var i = Number(t.getAttribute('data-step-name'));
      withCur(function (cur) { if (cur.steps[i]) cur.steps[i].name = t.value; });
    });
    on(view, 'change', '[data-step-pct]', function (e, t) {
      var i = Number(t.getAttribute('data-step-pct'));
      withCur(function (cur) { if (cur.steps[i]) cur.steps[i].pct = numOf(t.value) === null ? 0 : numOf(t.value); });
      refreshSummary(view);
    });

    /* ③ 판단 */
    on(view, 'click', '[data-stance]', function (e, t) {
      UI.stance = t.getAttribute('data-stance') || 'wait';
      els('[data-stance]', view).forEach(function (b) {
        var on = b.getAttribute('data-stance') === UI.stance;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on);
      });
    });
    on(view, 'change', '[data-prin]', function (e, t) {
      var lab = t.closest('label');
      if (lab) lab.classList.toggle('on', !!t.checked);
    });
    on(view, 'click', '#h2JudgeSave', function () { saveJudgement(view); });

    /* 자동완성 — 종목 추가 입력칸과 판단 입력칸이 같은 자료·같은 후보를 쓴다. */
    var tfSym = el('#h2TfSym', view);
    if (tfSym && UI.tickerForm === 'add') {
      attachAc(tfSym, function () { return UI.addMkt === 'kr' ? 'kr' : 'us'; }, function (x) {
        syncAddMkt(view, x.market);
        var sub = el('#h2TfSub', view);
        if (sub && !String(sub.value || '').trim()) {
          sub.value = x.market === 'kr' ? (x.name + (String(x.name).indexOf('·') < 0 ? ' · KOSPI' : '')) : (x.name || '');
        }
      });
    }
    var jSym = el('#h2Sym', view);
    if (jSym) {
      attachAc(jSym, function () { return null; }, function (x) {
        UI.judgePick = { sym: x.sym, name: x.name || x.sym, market: x.market };
        var hint = el('#h2SymHint', view);
        if (hint) hint.textContent = (x.name || x.sym) + ' · ' + (x.market === 'kr' ? '국장' : '미장') + ' — 이 이름으로 판단일지에 남습니다';
      });
      jSym.addEventListener('input', function () {
        UI.judgePick = null;
        var hint = el('#h2SymHint', view);
        if (hint) hint.textContent = '이름이나 티커를 적으면 후보가 나옵니다';
      });
    }
  }

  function saveJudgement(view) {
    var date = (el('#h2Date', view).value || '').trim();
    var symTxt = (el('#h2Sym', view).value || '').trim();
    if (!date) { toast('날짜를 넣어 주세요.'); return; }
    if (!symTxt) { toast('종목이나 대상을 적어 주세요.'); return; }

    var st = stanceOf(UI.stance);
    var pr = principleList();
    var ids = [];
    pr.forEach(function (x) {
      var c = view.querySelector('[data-prin="' + x.id + '"]');
      if (c && c.checked) ids.push(x.id);
    });
    var score = numOf(el('#h2Score', view).value);
    var memo = (el('#h2Memo', view).value || '').trim();

    /* 종목 — 자동완성으로 골랐으면 그 코드·이름, 직접 적었으면 시장 자료에서 찾아 코드로 맞춘다. */
    var pick = UI.judgePick;
    var sym = '', mk = 'us', nm = symTxt;
    if (pick && pick.sym) {
      sym = String(pick.sym).toUpperCase();
      mk = pick.market || (/^\d{6}$/.test(sym) ? 'kr' : 'us');
      nm = pick.name || sym;
    } else {
      var first = symTxt.split(/\s+/)[0];
      if (/^\d{6}$/.test(first)) {
        sym = first; mk = 'kr'; nm = krNameOf(first) || symTxt;
      } else if (/[가-힣]/.test(first)) {
        var kh = null;
        try { kh = (w.Mkt && Mkt.search) ? Mkt.search(first, 'kr', 1)[0] : null; } catch (e) { kh = null; }
        if (kh && String(kh.name) === first) { sym = kh.sym; mk = 'kr'; nm = kh.name; }
        else { sym = first; mk = 'kr'; nm = symTxt; }
      } else {
        var hh = null;
        try { hh = (w.Mkt && Mkt.search) ? Mkt.search(first, null, 1)[0] : null; } catch (e) { hh = null; }
        sym = first.toUpperCase();
        if (hh && String(hh.sym).toUpperCase() === sym) { mk = hh.market || 'us'; nm = hh.name || symTxt; }
      }
    }

    var rec = {
      id: uid(),
      grp: uid(),
      date: date,
      sym: sym,
      name: nm,
      side: st.side,
      qty: '', price: '',
      broker: '', account: '',
      market: mk,
      memo: memo,
      snap: scoreOn(date),
      createdAt: new Date().toISOString(),
      evidence: '',
      fore: null,
      history: [],
      principles: {
        checked: ids.length, total: pr.length,
        pass: ids.length === pr.length && pr.length > 0,
        checkedList: ids.slice()
      },
      stance: st.id,
      homeScore: score
    };

    var arr = S.get('journal', []);
    if (!Array.isArray(arr)) arr = [];
    arr.push(rec);
    if (!S.set('journal', arr)) { toast('저장하지 못했습니다 — 브라우저 저장 공간을 확인해 주세요.'); return; }

    UI.saved = {
      date: date, stance: st.label, sym: (nm && nm !== sym ? nm + ' ' + sym : symTxt), score: score,
      checked: ids.length, total: pr.length, pass: rec.principles.pass,
      side: st.side, punch: punchUsed(), at: new Date().toISOString()
    };
    UI.judgePick = null;
    V.board(liveView());
    toast('판단을 저장했습니다 — 판단일지에 바로 붙었습니다.');
  }
})(window);
