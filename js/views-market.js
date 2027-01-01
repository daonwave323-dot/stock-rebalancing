/* 증시 탭 — 원본 MarketScreen.kt 의 계층을 그대로 옮긴다.
     증시 홈(지수 · 관심 종목 · 마켓맵 · 순위)
       → 캔들 차트(지수 칸) : 일·주·월·연봉 + 이동평균선
       → 섹터(마켓맵 칸) : 그 섹터의 업종 목록
       → 업종 : 그 업종의 종목 목록(거래대금/상승/하락/시총 정렬)
       → 종목 상세 : 캔들 차트·현재가·밸류에이션·기술적 지표·목표가·성과
     국내·미국 모두 같은 구조. 고정 상단 줄(시장 전환 + 정규장/프리마켓)은 스크롤 밖에 붙인다.
   자료를 받지 못하면 실패를 표시하고 이전 값을 지우지 않는다. 값을 지어내지 않는다. */
(function (w) {
  'use strict';

  var V = w.Views = w.Views || {};

  /* 개인 데이터 잠금(2026-12-06 무아 님) — 로그인 서버가 없으면 예전처럼 연다.
     증시 탭의 보유·관심 종목 표와 종목 상세의 보유·최근 거래는 로그인한 본인에게만 그린다. */
  function personalOn() {
    return !(w.Auth && w.Auth.configured && w.Auth.configured()) || !!(w.Auth && w.Auth.signedIn && w.Auth.signedIn());
  }
  function gateHtmlM(msg) { return (w.Auth && w.Auth.gate) ? w.Auth.gate(msg) : '<p class="note">로그인이 필요합니다.</p>'; }

  var st = {
    market: 'us', basis: 'regular', mapScope: 'all',
    sort: 'cap', sortDir: 'desc', range: '3m',
    idxFresh: '', idxBusy: false, idxAfter: S.get('market.idxAfter', false) === true,
    // 이평선 끄기 목록 — 새 기본값(20·200 켜짐, 5·60·120 꺼짐)은 저장 키를 새로 두어 옛 값과 섞이지 않게 한다.
    // null = 저장값 없음 → Candles.defaultOff()(새 기본값)를 쓴다.
    maOff: localStorage.getItem('stockrebal.mkt.maoff2'),
    timer: null, lastLive: 0, query: '', hits: [], probe: null, note: '',
    // 국내 수급 카드의 필터 — 코스피|코스닥 × 일간|주간|월간(고른 값을 이 브라우저에 기억한다)
    flowsMark: S.get('market.flowsMark', 'kospi') === 'kosdaq' ? 'kosdaq' : 'kospi',
    flowsPeriod: ['daily', 'weekly', 'monthly'].indexOf(S.get('market.flowsPeriod', 'daily')) >= 0 ? S.get('market.flowsPeriod', 'daily') : 'daily',
    // 잔고 추이 접기·펼치기와 단위 탭 — 기본은 접힘(펼친 것과 고른 탭만 이 브라우저에 기억한다)
    flowsOpen: {
      deposit: S.get('market.flowsOpen.deposit', false) === true,
      credit: S.get('market.flowsOpen.credit', false) === true
    },
    flowsTab: {
      deposit: ['day', 'week', 'month', 'year'].indexOf(S.get('market.flowsTab.deposit', 'day')) >= 0 ? S.get('market.flowsTab.deposit', 'day') : 'day',
      credit: ['day', 'week', 'month', 'year'].indexOf(S.get('market.flowsTab.credit', 'day')) >= 0 ? S.get('market.flowsTab.credit', 'day') : 'day'
    }
  };

  /* 큰 차트 기간 — 일봉은 이만큼(거래일) 잘라 넘기고, 주·월·연봉 묶기는 기존 Candles.fold 가 한다.
     일봉 자료는 최근 1년(약 252거래일)까지이고, 주·월·연봉은 담아 둔 5년 주봉(weekly)을 쓴다.
     순서·기본값은 무아 님 결정(2026-11-28): 1개월·3개월·6개월·1년·5년, 기본 3개월(약 63거래일).
     5년은 큰 차트에서만 고른다(미니 차트 기간은 1년까지). */
  var RANGES = [['1m', '1개월', 21], ['3m', '3개월', 63], ['6m', '6개월', 126], ['1y', '1년', 252], ['5y', '5년', 1260]];
  function rangeN(k) {
    for (var i = 0; i < RANGES.length; i++) if (RANGES[i][0] === k) return RANGES[i][2];
    return 63;
  }
  function rangeLabel(k) {
    for (var i = 0; i < RANGES.length; i++) if (RANGES[i][0] === k) return RANGES[i][1];
    return '3개월';
  }

  /* 5년을 고른 채로 들어오면 봉이 촘촘한 일봉 대신 주봉으로 연다(기존 Candles.fold 사용). */
  function defaultSpan() { return st.range === '5y' ? 'week' : 'day'; }

  var SORTS = { value: '거래대금', gain: '상승', loss: '하락', cap: '시총' };

  function num(v) { return (v == null || isNaN(v)) ? '—' : v; }

  function px(v, cur, cls) {
    var t = (v == null) ? '—' : Mkt.cur(v, cur);
    return '<span class="px ' + (cls || '') + '">' + t + '</span>';
  }
  function chg(v, market) {
    var cls = Mkt.tone(v, market);
    var arrow = (v == null || v === 0) ? '' : (v > 0 ? '▲ ' : '▼ ');
    return '<span class="' + cls + '">' + arrow + Mkt.pct(v) + '</span>';
  }

  /* ------------------------------------------------------------ 관심 하트
     원본 앱은 종목 상세 오른쪽 위의 별표 하나로 관심목록을 담고 뺐다(채워진 별 = 담김, 빈 별 = 안 담김,
     담긴 별은 악센트색, 나머지는 보조 글자색). 웹은 무아 님이 찾은 '하트' 모양으로 그 자리를 옮기고,
     목록 줄 오른쪽 끝에도 같은 버튼을 둔다. 모양만 SVG 로 새로 그린다(앱 자산을 쓰지 않는다).
     색은 기존 변수만 쓴다 — 담김은 --amber(금색). 등락 초록·빨강·가격 흰색과 겹치지 않는 색이다. */
  var HEART_PATH = 'M12 20.7 10.7 19.5C5.6 14.9 2.2 11.8 2.2 8.1 2.2 5.1 4.6 2.7 7.5 2.7c1.7 0 3.3.8 4.5 2.1 1.2-1.3 2.8-2.1 4.5-2.1 2.9 0 5.3 2.4 5.3 5.4 0 3.7-3.4 6.8-8.5 11.4z';

  function heartBtn(sym, name, withLabel) {
    var market = Mkt.marketOf(sym) || st.market;
    var on = Mkt.inWatch(market, sym);
    var lbl = on ? '관심 종목에서 빼기' : '관심 종목에 담기';
    return '<button class="heart' + (on ? ' on' : '') + (withLabel ? ' heartbtn' : '') + '" type="button"' +
      ' data-heart="' + esc(sym) + '" data-hn="' + esc(name || sym) + '"' +
      ' aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + lbl + '" title="' + lbl + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
      '<path class="ho" d="' + HEART_PATH + '" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>' +
      '<path class="hf" d="' + HEART_PATH + '" fill="currentColor"/>' +
      '</svg>' + (withLabel ? '<span class="hlbl">' + (on ? '관심 빼기' : '관심 담기') + '</span>' : '') +
      '</button>';
  }

  function paintHearts(view, sym) {
    var market = Mkt.marketOf(sym) || st.market;
    var on = Mkt.inWatch(market, sym);
    var lbl = on ? '관심 종목에서 빼기' : '관심 종목에 담기';
    view.querySelectorAll('[data-heart]').forEach(function (b) {
      if (String(b.getAttribute('data-heart')).toUpperCase() !== String(sym).toUpperCase()) return;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.setAttribute('aria-label', lbl);
      b.setAttribute('title', lbl);
      var t = b.querySelector('.hlbl');
      if (t) t.textContent = on ? '관심 빼기' : '관심 담기';
    });
  }

  function toggleHeart(btn, view) {
    var sym = btn.getAttribute('data-heart');
    var name = btn.getAttribute('data-hn') || sym;
    var market = Mkt.marketOf(sym) || st.market;
    var on = Mkt.inWatch(market, sym);
    if (on) {
      Mkt.removeWatch(market, sym);
      toast(name + ' 관심 목록에서 뺐습니다');
    } else if (Mkt.addWatch(market, sym, name)) {
      toast(name + ' 관심 목록에 담았습니다');
    } else {
      toast('이미 관심 목록에 있습니다');
    }
    paintHearts(view, sym);
    // 증시 홈은 관심 종목 표·개수가 같은 목록을 보여 준다 — 새로고침 없이 그 표만 다시 그린다.
    if (!location.hash.replace(/^#/, '').split('/').filter(Boolean)[1]) {
      var y = w.pageYOffset || 0;
      var hadFocus = document.activeElement === btn;
      home(view);
      w.scrollTo(0, y);
      if (hadFocus) {
        // 다시 그린 뒤에도 키보드 초점이 그 하트에 남게 한다.
        var again = null;
        view.querySelectorAll('[data-heart]').forEach(function (b) {
          if (!again && String(b.getAttribute('data-heart')).toUpperCase() === String(sym).toUpperCase()) again = b;
        });
        if (again) again.focus({ preventScroll: true });
      }
    }
  }

  function bindHearts(view) {
    view.querySelectorAll('[data-heart]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        toggleHeart(b, view);
      });
    });
  }

  /* 입력 중인가 — 모바일에서 키보드가 올라오면 resize 가 오고, 그때 화면을 다시 그리면
     입력칸(input)이 통째로 갈아 끼워져 포커스가 날아가고 키보드가 접힌다(2026-12-05 지적).
     자동 갱신은 입력 중이면 건너뛰고, 입력이 끝난 뒤 다음 차례에 반영한다. */
  function typingInView() {
    var a = document.activeElement;
    var v = document.getElementById('view');
    if (!a || !v || !v.contains(a)) return false;
    var tag = String(a.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || a.isContentEditable === true;
  }

  function stopTimer() {
    if (st.timer) { clearInterval(st.timer); st.timer = null; }
  }

  function marketLabel(m) { return m === 'kr' ? '국내' : '미국'; }

  /* ------------------------------------------------------------ 기준(정규장/프리마켓)
     홈·매수 지표와 **같은 한 곳**(전역 Basis: 'close'|'live')을 쓴다.
     예전 이 화면만 쓰던 market.basis 는 읽기만 하고, 처음 한 번 Basis 로 옮긴 뒤 지운다. */
  var basisMoved = false;
  function basisKey() {
    if (w.Basis && Basis.get) return Basis.get() === 'live' ? 'after' : 'regular';
    // Basis 가 없는 옛 캐시에서도 화면이 깨지지 않게
    return S.get('market.basis', 'regular') === 'after' ? 'after' : 'regular';
  }
  function setBasis(k) {
    var live = k === 'after' || k === 'live';
    if (w.Basis && Basis.set) { Basis.set(live ? 'live' : 'close'); return; }
    S.set('market.basis', live ? 'after' : 'regular');
  }
  function moveLegacyBasis() {
    if (basisMoved) return;
    basisMoved = true;
    if (!w.Basis || !Basis.set) return;
    var old = S.get('market.basis', null);
    if (old === null) return;
    var hasNew = false;
    try { hasNew = w.localStorage.getItem('stockrebal.basis') !== null; } catch (e) {}
    if (!hasNew) Basis.set(old === 'after' ? 'live' : 'close');
    S.del('market.basis');   // 더 이상 쓰지 않는다(한 번 옮긴 뒤)
  }

  /* ------------------------------------------------------------ 공통 머리
     compact(증시 홈)는 두 줄 탭 — ① 미국|국내 ② 정규장|프리마켓(+ 오른쪽 시세 출처).
     시장 전환은 여기 한 곳에만 둔다 — '주요 지수' 카드 안의 같은 토글은 2026-12-06에 뺐다. */
  function topBar(compact) {
    var defs = st.market === 'kr'
      ? '[정규장] = 정규장(09:00~15:30 KST) 값. 정규장 밖에는 직전 종가.\n[프리마켓] = 정규장 밖 모든 세션(장전 시간외·시간외 단일가)의 최근 체결.'
      : '[정규장] = 정규장(09:30~16:00 ET) 값. 정규장 밖에는 직전 종가.\n[프리마켓] = 정규장 밖 모든 세션(프리·애프터·데이마켓)의 최근 체결.';
    var h = '<div class="mkt-top' + (compact ? ' is-compact' : '') + '">';
    if (compact) {
      /* ① 시장 — 지수 카드·관심종목 표·마켓맵·순위가 모두 이 값을 본다. */
      h += '<div class="mkt-tabs">' +
        '<button class="tab' + (st.market === 'us' ? ' on' : '') + '" data-mkt="us" type="button" aria-pressed="' +
        (st.market === 'us') + '">미국</button>' +
        '<button class="tab' + (st.market === 'kr' ? ' on' : '') + '" data-mkt="kr" type="button" aria-pressed="' +
        (st.market === 'kr') + '">국내</button></div>';
      /* ② 보는 값 — 지수 카드의 '정규장 기준'과는 따로다(카드 안에서 고른다). */
      h += '<div class="mkt-tabs mini" style="margin-top:6px">' +
        '<button class="tab' + (st.basis === 'regular' ? ' on' : '') + '" data-basis="close" type="button" aria-pressed="' +
        (st.basis === 'regular') + '">정규장</button>' +
        '<button class="tab' + (st.basis === 'after' ? ' on' : '') + '" data-basis="live" type="button" aria-pressed="' +
        (st.basis === 'after') + '">프리마켓</button>' +
        '<span class="src" style="margin-left:auto">' + esc(Mkt.liveText()) + '</span></div>';
      h += '<div class="basis-line idx-basisline">' + (st.market === 'kr'
        ? '국내 정규장(09:00~15:30) · 지수는 네이버 시세'
        : '표·마켓맵 보는 값 — ' + (st.basis === 'after' ? '시간외(프리·애프터) 체결' : '정규장(확정 종가)') +
          ' · 지수 카드 기준은 카드 안에서 따로') + '</div>';
      h += '</div>';
      return h;
    }
    h += '<div class="mkt-tabs mini" style="margin-top:0">';
    h += '<button class="tab' + (st.basis === 'regular' ? ' on' : '') + '" data-basis="close" type="button" aria-pressed="' +
      (st.basis === 'regular') + '">정규장</button>';
    h += '<button class="tab' + (st.basis === 'after' ? ' on' : '') + '" data-basis="live" type="button" aria-pressed="' +
      (st.basis === 'after') + '">프리마켓</button>';
    h += '<span class="src" style="margin-left:auto">' + esc(Mkt.liveText()) + '</span>';
    h += '</div>';
    h += '<div class="basis-line">보는 값 — ' + (st.basis === 'after'
      ? '프리마켓(실시간 추정) · 홈·매수 지표와 같은 기준'
      : '정규장(확정 종가) · 홈·매수 지표와 같은 기준') + '</div>';
    h += '<div class="defs">' + esc(defs) + '</div>';
    h += '</div>';
    return h;
  }

  /* 목록 머리글을 붙일 높이 — 위에 붙은 머리(.mkt-top + 상단 바) 바로 아래에 표 머리글을 둔다.
     높이는 화면 폭·글자 크기 설정에 따라 달라지므로 그릴 때마다 재고, 창 크기가 바뀌면 다시 잰다. */
  function setListTop(view) {
    var top = view.querySelector('.mkt-top');
    var wraps = view.querySelectorAll('.lstwrap');
    if (!top || !wraps.length) return;
    var stick = parseFloat(getComputedStyle(top).top) || 0;
    var t = Math.round(stick + top.offsetHeight + 1) + 'px';
    Array.prototype.forEach.call(wraps, function (el) { el.style.setProperty('--lst-top', t); });
  }
  var listTopBound = false;
  function bindListTop() {
    if (listTopBound) return;
    listTopBound = true;
    w.addEventListener('resize', function () {
      var v = document.getElementById('view');
      if (v && v.querySelector('.mkt-top')) setListTop(v);
    });
  }

  function statusLine() {
    var s = Mkt.snap;
    if (!s) return '';
    var ses = Mkt.sessionOf(st.market);
    // '자료 11.27' 만 적으면 오늘이 그 날인지 알 수 없다 — 이 화면 숫자가 **어느 정규장 종가**인지 적는다.
    var by = s.asOfByMarket || {};
    var dUs = by.us || s.asOf, dKr = by.kr || s.asOf;
    var stamp = (dUs && dKr && dUs === dKr)
      ? '마지막 확정 종가 ' + F.day(dUs)
      : '미국 ' + F.day(dUs) + ' · 국내 ' + F.day(dKr) + ' 종가';
    var txt = stamp + ' · ' + (s.delayNote || '') +
      ' · 세션 ' + (ses.label || '—');
    if (Mkt.liveErr) txt += ' · 5분 갱신 실패(' + Mkt.liveErr.slice(0, 30) + ')';
    return '<div class="note" style="margin:0">' + esc(txt) + '</div>';
  }

  /* ------------------------------------------------------------ 국내 수급·심리 (2026-12-27)
     코스피200 변동성지수(VKOSPI) · 고객예탁금 · 신용잔고 — 증시 홈 지수 카드 아래의 참고 숫자 패널.
     자료: data/macro.json (tools/macro_update.py). 점수 계산에는 들어가지 않는다.
     VKOSPI 는 장중에 움직이지만 무료 공개 창구(KRX 정보데이터시스템)가 브라우저의 교차 출처 요청에
     응답 헤더를 주지 않아 종가 기준으로 보여 주고, 증시 탭을 열 때마다 새 파일을 확인한다. */
  function fmtEokM(v) {
    if (v === null || v === undefined || v === '' || isNaN(v)) return '—';
    var eok = Math.round(Number(v));
    var sign = eok < 0 ? '-' : '';
    eok = Math.abs(eok);
    var jo = Math.floor(eok / 10000), rest = eok - jo * 10000;
    return sign + (jo ? jo + '조 ' : '') + F.int(rest) + '억';
  }
  function macroPctBadge(v) {
    if (v === null || v === undefined || isNaN(v)) return '<span class="badge grey">—</span>';
    var n = Number(v), cls = n > 0 ? 'good' : n < 0 ? 'red' : 'grey';
    var arrow = n > 0 ? '▲' : n < 0 ? '▼' : '—';
    return '<span class="badge ' + cls + '">' + arrow + ' ' + F.fixed(Math.abs(n), 2) + '%</span>';
  }
  function macroEokBadge(v) {
    if (v === null || v === undefined || v === '' || isNaN(v)) return '<span class="badge grey">—</span>';
    var n = Number(v), cls = n > 0 ? 'good' : n < 0 ? 'red' : 'grey';
    var arrow = n > 0 ? '▲' : n < 0 ? '▼' : '—';
    return '<span class="badge ' + cls + '">' + arrow + ' ' + fmtEokM(Math.abs(n)) + '</span>';
  }
  /* 화면에 그린 자료의 표 — 새로 받은 파일과 다르면 한 번 다시 그린다 */
  function macroStamp() {
    var M = (w.Data && Data.macro) ? Data.macro : null;
    if (!M) return '';
    return String(M.updatedAt || '') + '|' + String((M.vkospi && M.vkospi.date) || '') + '|' +
      String((M.liquidity && M.liquidity.date) || '');
  }
  function macroPanelHtml() {
    var M = (w.Data && Data.macro) ? Data.macro : null;
    var h = '<section class="panel mkt-macro" id="mMacro">' +
      '<div class="card-h"><h2>국내 수급·심리</h2><span class="right"><span class="src">data/macro.json</span></span></div>' +
      '<div class="note" style="margin-top:2px">코스피200 변동성지수(VKOSPI)와 고객예탁금·신용잔고 — 국내 시장의 심리·수급을 보는 참고 숫자입니다. 점수 계산에는 들어가지 않습니다.</div>';
    if (!M) {
      return h + '<div class="empty" style="padding:14px 0">데이터 준비 중</div></section>';
    }
    var vk = M.vkospi, lq = M.liquidity;
    var vkHtml;
    if (vk && vk.close !== null && vk.close !== undefined) {
      vkHtml = '<section class="macro-card">' +
        '<div class="macro-h">VKOSPI<span class="macro-when">' + (vk.date ? esc(F.day(vk.date)) + ' 종가' : '기준일 —') + '</span></div>' +
        '<ul class="macro-rows"><li class="macro-row"><span class="macro-nm">코스피200 변동성지수</span>' +
          '<b class="mono">' + F.fixed(vk.close, 2) + '</b>' + macroPctBadge(vk.chg) + '</li></ul>' +
        '<div class="macro-src">KRX 정보데이터시스템 · 종가 기준 · 높을수록 변동성 확대</div></section>';
    } else {
      vkHtml = '<section class="macro-card"><div class="macro-h">VKOSPI</div>' +
        '<div class="empty" style="padding:12px 6px">데이터 준비 중</div></section>';
    }
    var lqHtml;
    if (lq && lq.deposit !== null && lq.deposit !== undefined) {
      var ratio = (lq.deposit > 0 && lq.credit !== null && lq.credit !== undefined)
        ? (Number(lq.credit) / Number(lq.deposit) * 100) : null;
      lqHtml = '<section class="macro-card">' +
        '<div class="macro-h">수급<span class="macro-when">' + (lq.date ? esc(F.day(lq.date)) + ' 기준' : '기준일 —') + '</span></div>' +
        '<ul class="macro-rows">' +
          '<li class="macro-row"><span class="macro-nm">고객예탁금</span><b class="mono">' + fmtEokM(lq.deposit) + '</b>' + macroEokBadge(lq.depositDiff) + '</li>' +
          '<li class="macro-row"><span class="macro-nm">신용잔고</span><b class="mono">' + fmtEokM(lq.credit) + '</b>' + macroEokBadge(lq.creditDiff) + '</li>' +
          (ratio === null ? '' : '<li class="macro-row"><span class="macro-nm">신용잔고 ÷ 예탁금 <i>계산</i></span><b class="mono">' + F.num(ratio, 1) + '%</b><span></span></li>') +
        '</ul>' +
        '<div class="macro-src">네이버페이 증권 증시자금동향(금융투자협회 통계) · ▲▼는 전일 대비 · 영업일 하루 뒤 공개</div></section>';
    } else {
      lqHtml = '<section class="macro-card"><div class="macro-h">수급</div>' +
        '<div class="empty" style="padding:12px 6px">데이터 준비 중</div></section>';
    }
    h += '<div class="macro-grid">' + vkHtml + lqHtml + '</div>';
    h += '<p class="note macro-foot">' + (M.updatedAtKst ? '자료 받은 시각 ' + esc(M.updatedAtKst) + ' KST · ' : '') +
      'VKOSPI는 KRX 정보데이터시스템 종가(장 마감 뒤 반영), 고객예탁금·신용잔고는 금융투자협회 통계입니다. ' +
      'VKOSPI는 장중 실시간 공개 창구가 없어 종가 기준이며, 이 탭을 열 때마다 새 자료를 확인합니다.</p></section>';
    return h;
  }

  /* ------------------------------------------------------------ 국내 수급 (2026-12-31, 1안: 핵심 통합형)
     증시 탭 홈(#/market) 지수 카드 아래의 '국내 수급' 카드 — 승인된 시안(downloads/sr-investor-flows-mockup-*.png) 그대로.
     자료: data/flows.json — tools/macro_update.py 가 네이버 증권 투자자별 매매동향(코스피|코스닥 × 일간|주간|월간)을
     받아 만든다. 요약 바의 신용비율·VKOSPI 는 data/macro.json.
     점수 계산에는 들어가지 않는 참고 숫자다.

     2026-12-31 윤창 님 요청으로 두 가지를 더했다:
       ① 투자자예탁금·신용잔고는 접기·펼치기 — 기본은 접힌 요약 숫자(값 + 전일 대비), 누르면 펼쳐져
          일 / 주 / 월 / 연간 탭의 막대그래프. 자료는 flows.json 의 liquidityHistory
          (네이버 증권 증시자금동향 · 금융투자협회 일별 잔액, 2002-05-03~ — 지어낸 값 없음).
       ② 색 규칙 — 상승(+) 숫자만 초록(--green), 하락(−) 숫자만 빨강(--red), 그 밖의 기본 숫자는
          모두 흰색(--tx). 보합(0)은 흰색. */
  var FLOW_ACTS = [['foreign', '외국인'], ['retail', '개인'], ['inst', '기관']];
  var FLOW_MARKS = [['kospi', '코스피'], ['kosdaq', '코스닥']];
  var FLOW_PERIODS = [['daily', '일간'], ['weekly', '주간'], ['monthly', '월간']];
  var FLOW_TABS = [['day', '일'], ['week', '주'], ['month', '월'], ['year', '연간']];
  var FLOW_TAB_NAME = { day: '일별', week: '주간', month: '월간', year: '연도별' };
  var FLOW_TAB_N = { day: 60, week: 26, month: 24, year: 0 };   // 0 = 가진 연도 전체
  var FLOW_BALS = [['deposit', '투자자예탁금', 'amber'], ['credit', '신용잔고', 'blue']];

  function flowTabOf(v) {
    for (var i = 0; i < FLOW_TABS.length; i++) if (FLOW_TABS[i][0] === v) return v;
    return 'day';
  }

  function mdDay(s) {   // '2026-12-30' → '12.30', '2026-12-02' → '12.02'
    if (!s) return '';
    var p = String(s).split('-');
    return p.length === 3 ? (p[1] + '.' + p[2]) : '';
  }
  function flowSigned(v) {   // 원 → '+1조 1,490억' / '−2,408억' (fmtEokM 과 같은 억 단위 반올림)
    if (v === null || v === undefined || v === '' || isNaN(v)) return '—';
    var n = Number(v);
    if (!n) return '0억';
    return (n > 0 ? '+' : '−') + fmtEokM(Math.abs(n) / 1e8);
  }
  function flowCardHtml(name, a) {
    if (!a || a.buy === undefined || a.buy === null) {
      return '<article class="fl-card flat"><div class="fl-top"><h3 class="fl-name">' + name + '</h3></div>' +
        '<div class="fl-amt">—</div></article>';
    }
    var buy = Number(a.buy) || 0, sell = Number(a.sell) || 0;
    var net = (a.net === null || a.net === undefined || isNaN(a.net)) ? (buy - sell) : Number(a.net);
    var tot = buy + sell;
    var bp = tot > 0 ? Math.round(buy / tot * 1000) / 10 : 0;
    var sp = tot > 0 ? Math.round((100 - bp) * 10) / 10 : 0;
    var tone = net > 0 ? 'pos' : (net < 0 ? 'neg' : 'flat');
    var badge = net > 0 ? '<span class="badge good">순매수</span>' :
      (net < 0 ? '<span class="badge red">순매도</span>' : '<span class="badge grey">보합</span>');
    return '<article class="fl-card ' + tone + '">' +
      '<div class="fl-top"><h3 class="fl-name">' + name + '</h3>' + badge + '</div>' +
      '<div class="fl-amt">' + flowSigned(net) + '</div>' +
      '<div class="fl-bar" role="img" aria-label="매수 ' + bp.toFixed(1) + '% · 매도 ' + sp.toFixed(1) + '%">' +
        '<span class="b" style="width:' + bp.toFixed(1) + '%"></span>' +
        '<span class="s" style="width:' + sp.toFixed(1) + '%"></span></div>' +
      '<div class="fl-rl"><span class="b"><i class="fl-dot b"></i>매수 ' + bp.toFixed(1) + '%</span>' +
        '<span class="s">매도 ' + sp.toFixed(1) + '%<i class="fl-dot s"></i></span></div>' +
      '<div class="fl-bs"><span>매수<b>' + fmtEokM(buy / 1e8) + '</b></span>' +
        '<span>매도<b>' + fmtEokM(sell / 1e8) + '</b></span></div>' +
      '</article>';
  }
  /* 요약 바 — 예탁금·신용잔고 두 항목은 위의 접기·펼치기 줄로 옮기고, 여기엔 파생 숫자(신용비율)와 VKOSPI 만 둔다.
     기본 숫자는 흰색, 오르내린 숫자(VKOSPI 등락)만 초록·빨강. */
  function flowsBarHtml() {
    var M = (w.Data && Data.macro) ? Data.macro : null;
    if (!M) return '';
    var vk = M.vkospi, lq = M.liquidity, it = [];
    if (lq && lq.deposit !== null && lq.deposit !== undefined && Number(lq.deposit) > 0 &&
        lq.credit !== null && lq.credit !== undefined) {
      var ratio = Number(lq.credit) / Number(lq.deposit) * 100;
      it.push('<span class="fl-mi"><span class="fl-ml">신용비율<i>' + mdDay(lq.date) + '</i></span>' +
        '<b class="fl-mv">' + F.num(ratio, 1) + '%</b></span>');
    }
    if (vk && vk.close !== null && vk.close !== undefined) {
      var vc = (vk.chg === null || vk.chg === undefined || isNaN(vk.chg)) ? null : Number(vk.chg);
      var vcls = vc === null || vc === 0 ? 'flat' : (vc > 0 ? 'up' : 'down');
      var vtxt = vc === null ? '—' : ((vc > 0 ? '▲ ' : vc < 0 ? '▼ ' : '') + Math.abs(vc).toFixed(2) + '%');
      it.push('<span class="fl-mi fl-vk"><span class="fl-ml">VKOSPI<i>' + mdDay(vk.date) + ' 종가</i></span>' +
        '<b class="fl-mv">' + F.fixed(vk.close, 2) + '</b><span class="fl-chg ' + vcls + '">' + vtxt + '</span></span>');
    }
    if (!it.length) return '';
    return '<div class="fl-macro" aria-label="신용비율·VKOSPI 요약">' + it.join('') + '</div>';
  }

  /* ---------- 잔고 추이 (접기·펼치기) — 투자자예탁금 · 신용잔고
     자료: data/flows.json 의 liquidityHistory { rows: [['YYYYMMDD', 예탁금(억원), 신용잔고(억원)], ...] } — 오래된 날 → 최신 날.
     일 = 최근 60영업일, 주 = 최근 26주(그 주 마지막 영업일 잔액), 월 = 최근 24개월(그 달 마지막 영업일),
     연간 = 가진 연도 전체(그 해 마지막 영업일 잔액, 2002년은 5월 3일부터). */
  function flowHist() {
    var F2 = (w.Data && Data.flows) ? Data.flows : null;
    var h = F2 && F2.liquidityHistory;
    return (h && h.rows && h.rows.length) ? h : null;
  }
  function isoOf(bd) {
    var s = String(bd || '');
    return s.length === 8 ? s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8) : s;
  }
  function ymdUtc(bd) {
    return Date.UTC(+bd.slice(0, 4), +bd.slice(4, 6) - 1, +bd.slice(6, 8));
  }
  function flowSeries(item, unit) {
    var h = flowHist();
    if (!h) return null;
    var idx = item === 'credit' ? 2 : 1;
    var rows = h.rows.filter(function (r) {
      return r && r[idx] !== null && r[idx] !== undefined && !isNaN(r[idx]);
    });
    if (!rows.length) return null;
    var out = [];
    if (unit === 'day') {
      rows.slice(-FLOW_TAB_N.day).forEach(function (r) { out.push({ d: String(r[0]), v: Number(r[idx]) }); });
      return out;
    }
    var keyOf;
    if (unit === 'year') keyOf = function (r) { return String(r[0]).slice(0, 4); };
    else if (unit === 'month') keyOf = function (r) { return String(r[0]).slice(0, 6); };
    else keyOf = function (r) {   // 주 — 월요일로 시작하는 한 주(1970-01-05 월요일 기준 주 번호)
      return String(Math.floor((ymdUtc(String(r[0])) - Date.UTC(1970, 0, 5)) / 604800000));
    };
    var g = {}, order = [];
    rows.forEach(function (r) {
      var k = keyOf(r);
      if (!g[k]) { g[k] = r; order.push(k); }
      g[k] = r;   // 그 단위의 마지막 영업일 값으로 덮어쓴다
    });
    var want = FLOW_TAB_N[unit];
    if (want > 0) order = order.slice(-want);
    order.forEach(function (k) { out.push({ d: String(g[k][0]), v: Number(g[k][idx]) }); });
    return out;
  }
  function fmtTick(v) {   // 억원 → '87.2조'(1조 = 10,000억), 1조 미만이면 '8,715억'
    if (v === null || v === undefined || isNaN(v)) return '—';
    var n = Number(v);
    if (Math.abs(n) >= 10000) return (n / 10000).toFixed(1) + '조';
    return F.int(n) + '억';
  }
  function signedEok(v) {   // 억원 → '+1조 3,942억' / '−62억'
    if (v === null || v === undefined || v === '' || isNaN(v)) return '—';
    var n = Number(v);
    if (!n) return '0억';
    return (n > 0 ? '+' : '−') + fmtEokM(Math.abs(n));
  }
  /* 접힌 줄의 요약 숫자 — data/macro.json 의 최신 값(없으면 시계열 끝 두 줄로 전일 대비를 계산). */
  function balInfo(item) {
    var M = (w.Data && Data.macro) ? Data.macro : null;
    var lq = M && M.liquidity;
    if (lq && lq[item] !== null && lq[item] !== undefined && !isNaN(lq[item])) {
      var df = item === 'credit' ? lq.creditDiff : lq.depositDiff;
      return { val: Number(lq[item]), diff: (df === null || df === undefined || isNaN(df)) ? null : Number(df), date: lq.date || '' };
    }
    var h = flowHist();
    if (!h) return null;
    var rows = h.rows, idx = item === 'credit' ? 2 : 1, last = rows[rows.length - 1], prev = rows[rows.length - 2];
    if (!last || last[idx] === null || last[idx] === undefined) return null;
    return { val: Number(last[idx]), diff: prev ? Number(last[idx]) - Number(prev[idx]) : null, date: isoOf(last[0]) };
  }
  /* 막대그래프 — 왼쪽 Y 눈금(최대·가운데·최소), 가운데 막대, 아래 날짜 3개.
     SVG 대신 HTML 막대로 그린다 — 글자가 화면 폭에 따라 커지지 않고 좁은 폰에서도 60개 막대가 또렷하다. */
  function flowChartHtml(item, unit, name) {
    var ser = flowSeries(item, unit);
    if (!ser || !ser.length) return '<div class="empty" style="padding:14px 0">추이 자료가 없습니다</div>';
    var vals = ser.map(function (p) { return p.v; });
    var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
    var span = mx - mn;
    if (!(span > 0)) span = Math.max(Math.abs(mx) * 0.02, 1);
    // 위아래 여유 — 아래쪽은 최소값의 25% 를 넘기지 않아 0 밑으로(잔고는 음수가 없다) 내려가지 않는다
    var pad = mn > 0 ? Math.min(span * 0.08, mn * 0.25) : span * 0.08;
    var lo = mn - pad, hi = mx + pad, mid = (lo + hi) / 2;
    var n = ser.length, dense = n > 40;
    var hue = item === 'credit' ? 'blue' : 'amber';
    var bars = ser.map(function (p, i) {
      var pct = (p.v - lo) / (hi - lo) * 100;
      pct = Math.max(2, Math.min(100, pct));
      var lab = unit === 'year' ? p.d.slice(0, 4) : mdDay(isoOf(p.d));
      return '<span class="fl-b' + (i === n - 1 ? ' last' : '') + '" style="height:' + pct.toFixed(2) + '%" title="' +
        esc(lab) + ' · ' + esc(fmtEokM(p.v)) + '"></span>';
    }).join('');
    function xlab(p) {
      if (unit === 'year') return p.d.slice(0, 4);
      if (unit === 'month') return isoOf(p.d).slice(0, 7).replace('-', '.');
      return mdDay(isoOf(p.d));
    }
    var xs = n >= 3 ? [0, Math.floor((n - 1) / 2), n - 1] : (n === 2 ? [0, 1] : [0]);
    var xhtml = xs.map(function (k) { return '<span>' + esc(xlab(ser[k])) + '</span>'; }).join('');
    var a11y = name + ' ' + (FLOW_TAB_NAME[unit] || '') + ' 잔액 그래프 — ' + F.day(isoOf(ser[0].d)) + '부터 ' +
      F.day(isoOf(ser[n - 1].d)) + '까지, 최소 ' + fmtEokM(mn) + ', 최대 ' + fmtEokM(mx) + ', 마지막 ' + fmtEokM(ser[n - 1].v);
    var ticks = [fmtTick(hi), fmtTick(mid), fmtTick(lo)];
    // 눈금은 절대 위치라 왼쪽 칸 폭에 잡히지 않는다 — 가장 긴 눈금 글자를 보이지 않게 깔아 칸 폭을 잡는다.
    var ghost = ticks.slice().sort(function (a, b) { return b.length - a.length; })[0];
    return '<div class="fl-chart ' + hue + '" role="img" aria-label="' + esc(a11y) + '">' +
      '<div class="fl-cy"><span class="fl-yt ghost" aria-hidden="true">' + esc(ghost) + '</span>' +
        '<span class="fl-yt" style="top:0">' + esc(ticks[0]) + '</span>' +
        '<span class="fl-yt" style="top:50%">' + esc(ticks[1]) + '</span>' +
        '<span class="fl-yt" style="top:100%">' + esc(ticks[2]) + '</span></div>' +
      '<div class="fl-plot"><i class="fl-gl t" style="top:0"></i><i class="fl-gl m" style="top:50%"></i>' +
        '<i class="fl-gl b" style="top:100%"></i>' +
        '<div class="fl-bars' + (dense ? ' dense' : '') + '">' + bars + '</div></div>' +
      '<div class="fl-cx">' + xhtml + '</div></div>';
  }
  function flowCapText(unit, ser, h) {
    if (!ser || !ser.length) return '';
    var a = isoOf(ser[0].d), b = isoOf(ser[ser.length - 1].d);
    if (unit === 'day') return '일별 잔액 · 최근 ' + ser.length + '영업일(' + F.day(a) + '~' + F.day(b) + ')';
    if (unit === 'week') return '주간 잔액(그 주 마지막 영업일) · 최근 ' + ser.length + '주(' + F.day(a) + '~' + F.day(b) + ')';
    if (unit === 'month') return '월간 잔액(그 달 마지막 영업일) · 최근 ' + ser.length + '개월(' +
      a.slice(0, 7).replace('-', '.') + '~' + b.slice(0, 7).replace('-', '.') + ')';
    var first = (h && h.rows && h.rows[0]) ? String(h.rows[0][0]) : '';
    var part = (first.length === 8 && first.slice(4) !== '0101')
      ? ' · ' + first.slice(0, 4) + '년은 ' + (+first.slice(4, 6)) + '월 ' + (+first.slice(6, 8)) + '일부터' : '';
    return '연도 말 잔액 · ' + a.slice(0, 4) + '~' + b.slice(0, 4) + ' · ' + ser.length + '개 연도' + part;
  }
  /* 접힌 줄 하나 — [색 표시 · 이름 · 기준일 · 추이/접기 ⌄] / [값(흰색) · 전일 대비(초록·빨강)]. */
  function flowBalHtml(item, name, hue) {
    var info = balInfo(item);
    var open = !!(st.flowsOpen && st.flowsOpen[item]);
    var tab = (st.flowsTab && st.flowsTab[item]) || 'day';
    var diff = info ? info.diff : null;
    var chgCls = (diff === null || diff === undefined) ? 'flat' : (diff > 0 ? 'up' : (diff < 0 ? 'down' : 'flat'));
    var chgTxt = (diff === null || diff === undefined) ? '' : signedEok(diff);
    var h = '<div class="fl-balitem' + (open ? ' open' : '') + '">' +
      '<button class="fl-balhead" type="button" data-fl-toggle="' + item + '" aria-expanded="' + open + '" aria-controls="flBal-' + item + '">' +
        '<span class="fl-baltop"><i class="fl-baldot ' + hue + '"></i><span class="fl-balname">' + name + '</span>' +
          (info && info.date ? '<span class="fl-baldt">' + mdDay(info.date) + '</span>' : '') +
          '<span class="fl-balact">' + (open ? '접기' : '추이') +
            '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
          '</span></span>' +
        '<span class="fl-balnum"><b class="fl-balval">' + (info ? fmtEokM(info.val) : '—') + '</b>' +
          (chgTxt ? '<span class="fl-baldiff ' + chgCls + '"><i>전일 대비</i> ' + chgTxt + '</span>' : '') +
        '</span>' +
      '</button>';
    if (open) {
      var tabs = '<div class="fl-ctabs" role="group" aria-label="' + name + ' 추이 단위">' + FLOW_TABS.map(function (o) {
        var on = o[0] === tab;
        return '<button class="fl-ctab' + (on ? ' on' : '') + '" type="button" data-fl-tab="' + o[0] + '" data-fl-item="' + item +
          '" aria-pressed="' + on + '">' + o[1] + '</button>';
      }).join('') + '</div>';
      var ser = flowSeries(item, tab);
      var cap = flowCapText(tab, ser, flowHist());
      h += '<div class="fl-balbody" id="flBal-' + item + '">' + tabs + flowChartHtml(item, tab, name) +
        (cap ? '<p class="fl-cap">' + esc(cap) + '</p>' : '') + '</div>';
    } else {
      h += '<div class="fl-balbody" id="flBal-' + item + '" hidden></div>';
    }
    h += '</div>';
    return h;
  }
  function flowsStamp() {
    var F2 = (w.Data && Data.flows) ? Data.flows : null;
    if (!F2) return '';
    var m = F2.markets || {};
    return [F2.updatedAt || '', ((m.kospi || {}).daily || {}).bizdate || '', ((m.kosdaq || {}).daily || {}).bizdate || '',
      ((m.kospi || {}).weekly || {}).bizdate || '', ((m.kosdaq || {}).monthly || {}).bizdate || ''].join('|');
  }
  function flowsPanelHtml() {
    var F2 = (w.Data && Data.flows) ? Data.flows : null;
    var mk = st.flowsMark === 'kosdaq' ? 'kosdaq' : 'kospi';
    var pd = ['daily', 'weekly', 'monthly'].indexOf(st.flowsPeriod) >= 0 ? st.flowsPeriod : 'daily';
    var entry = (F2 && F2.markets && F2.markets[mk]) ? F2.markets[mk][pd] : null;
    var when = '—';
    if (entry && entry.to) {
      when = pd === 'daily' ? mdDay(entry.to) + ' 마감 · 네이버 증권'
        : mdDay(entry.from) + '~' + mdDay(entry.to) + ' · 네이버 증권';
    }
    var h = '<section class="panel fl-panel" id="mFlows" aria-label="국내 수급">' +
      '<div class="fl-head"><h2>국내 수급</h2><span class="badge fl-when">' + esc(when) + '</span></div>' +
      '<div class="fl-filters" role="group" aria-label="시장·기간 고르기">' +
        '<span class="fl-seg" role="group" aria-label="시장">';
    FLOW_MARKS.forEach(function (o) {
      var on = o[0] === mk;
      h += '<button class="fl-btn' + (on ? ' on' : '') + '" type="button" data-fl-mkt="' + o[0] + '" aria-pressed="' + on + '">' + o[1] + '</button>';
    });
    h += '</span><span class="fl-seg fl-period" role="group" aria-label="기간">';
    FLOW_PERIODS.forEach(function (o) {
      var on = o[0] === pd;
      h += '<button class="fl-btn' + (on ? ' on' : '') + '" type="button" data-fl-period="' + o[0] + '" aria-pressed="' + on + '">' + o[1] + '</button>';
    });
    h += '</span></div>';
    if (!F2) {
      h += '<div class="empty" style="padding:14px 0">불러오는 중…</div>';
    } else if (!entry) {
      h += '<div class="empty" style="padding:14px 0">데이터 준비 중</div>';
    } else {
      h += '<div class="fl-grid">' + FLOW_ACTS.map(function (o) { return flowCardHtml(o[1], entry[o[0]]); }).join('') + '</div>';
    }
    h += '<div class="fl-bal" aria-label="투자자예탁금·신용잔고 잔고 추이 (눌러서 펼치기)">' +
      FLOW_BALS.map(function (o) { return flowBalHtml(o[0], o[1], o[2]); }).join('') + '</div>';
    h += flowsBarHtml();
    h += '<p class="fl-foot">기관은 금융투자·보험·투신·사모·은행·기타금융·연기금 합계 · 잔고 추이는 금융투자협회 통계(네이버페이 증권 증시자금동향 · 영업일 하루 뒤 공개) · 점수 계산 미포함</p></section>';
    return h;
  }
  /* 필터·접기·펼치기·단위 탭 — 카드 한 장만 다시 그리고 새 카드에 다시 건다(화면 전체를 다시 그리지 않는다). */
  function bindFlows(view) {
    var panel = view.querySelector('#mFlows');
    if (!panel) return;
    panel.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-fl-mkt],[data-fl-period],[data-fl-toggle],[data-fl-tab]') : null;
      if (!t || !panel.contains(t)) return;
      var m = t.getAttribute('data-fl-mkt'), p = t.getAttribute('data-fl-period');
      var tg = t.getAttribute('data-fl-toggle'), tb = t.getAttribute('data-fl-tab');
      var focusSel = null;
      if (m && m !== st.flowsMark) { st.flowsMark = m; S.set('market.flowsMark', m); focusSel = '[data-fl-mkt="' + m + '"]'; }
      if (p && p !== st.flowsPeriod) { st.flowsPeriod = p; S.set('market.flowsPeriod', p); focusSel = '[data-fl-period="' + p + '"]'; }
      if (tg) {
        st.flowsOpen[tg] = !st.flowsOpen[tg];
        S.set('market.flowsOpen.' + tg, st.flowsOpen[tg]);
        focusSel = '[data-fl-toggle="' + tg + '"]';
      }
      if (tb) {
        var it = t.getAttribute('data-fl-item') || 'deposit';
        st.flowsTab[it] = flowTabOf(tb);
        S.set('market.flowsTab.' + it, st.flowsTab[it]);
        focusSel = '[data-fl-tab="' + st.flowsTab[it] + '"][data-fl-item="' + it + '"]';
      }
      if (!focusSel) return;
      var box = document.createElement('div');
      box.innerHTML = flowsPanelHtml();
      var fresh = box.firstElementChild;
      if (!fresh || !panel.parentNode) return;
      var y = w.pageYOffset || 0;
      panel.parentNode.replaceChild(fresh, panel);
      bindFlows(view);
      var keep = fresh.querySelector(focusSel);
      if (keep) keep.focus({ preventScroll: true });
      w.scrollTo(0, y);
    });
  }

  /* ------------------------------------------------------------ 홈 */
  function home(view) {
    var market = st.market, basis = st.basis;
    var rows = Mkt.rows(market, basis);
    var watch = Mkt.watch(market);

    var h = topBar(true);

    /* ① 주요 지수 — 미국/한국 전환 카드 3장 + '전체 보기 >' (2026-12-05 개편, 위 idxPanel) */
    h += idxPanel(market);
    h += statusLine();   // 아래 표(관심 종목·마켓맵·순위)의 스냅샷 기준일 — 지수 카드와 섞이지 않게 뒤에 둔다

    /* 국내 수급 (2026-12-31, 1안: 핵심 통합형) — 외국인·개인·기관계 순매수 카드 + 예탁금·신용·VKOSPI 요약 바.
       증시 탭을 열 때마다 새 파일(flows.json·macro.json)을 확인하고, 받은 값이 그린 것과 다르면 한 번 다시 그린다. */
    h += flowsPanelHtml();
    if (w.Data && (Data.loadFlows || Data.loadMacro)) {
      var flStamp = flowsStamp(), mcStamp = macroStamp();
      Promise.all([Data.loadFlows ? Data.loadFlows() : null, Data.loadMacro ? Data.loadMacro() : null]).then(function () {
        if ((flowsStamp() !== flStamp || macroStamp() !== mcStamp) && st.market === market && !typingInView() &&
            document.body.contains(view) && location.hash.replace(/^#/, '').split('/').filter(Boolean).join('/') === 'market') home(view);
      });
    }

    /* 시장 브리핑 섹션도 2026-12-31 윤창 님 지시로 증시 탭에서 뺐다.
       자료(data/briefings.json)와 홈 한 줄(브리핑 제목)은 그대로 둔다. */

    /* ② 보유 및 관심 종목 — r2 컨테이너 형식 그대로(차트 6칸만 제외, 우리 보유 정보는 끝에 덧붙임) */
    var hwView = S.get('mkt.hwView', 'all');
    if (['all', 'held', 'watch'].indexOf(hwView) < 0) hwView = 'all';
    var hList = S.get('holdings.' + market, []);
    if (Object.prototype.toString.call(hList) !== '[object Array]') hList = [];
    function keyOf(sym) { return String(sym || '').toUpperCase().replace(/\.(KS|KQ)$/, ''); }
    var heldMap = {};
    hList.forEach(function (r) { if (r && r.sym && keyOf(r.sym) !== 'CASH') heldMap[keyOf(r.sym)] = r; });
    var heldRows = hList.filter(function (r) { return r && r.sym && keyOf(r.sym) !== 'CASH'; });
    var heldValue = 0;
    function symPrice(sym) {
      var lk = Mkt.look(sym, basis);
      if (lk && lk.price !== null && lk.price !== undefined) return lk.price;
      var q = Mkt.quote(sym);
      return q && q.regPrice !== null && q.regPrice !== undefined ? q.regPrice : null;
    }
    heldRows.forEach(function (r) { var p2 = symPrice(r.sym); if (p2) heldValue += p2 * (Number(r.qty) || 0); });

    /* 30일 거래량·기간 수익률은 봉 자료에서 낸다 — 처음 한 번만 받는다.
       단, 담아 둔 종목이 없으면 표에 채울 칸도 없으니 큰 봉 파일(3MB)을 받지 않는다(첫 화면 전송량). */
    var needBars = heldRows.length > 0 || watch.length > 0;
    if (needBars && !Mkt.candles && Mkt.loadCandles) {
      Mkt.loadCandles().then(function () {
        if (st.market === market && !typingInView()) home(view);
      }).catch(function () {});
    }
    function barsOf(sym, weekly) {
      var c = Mkt.candles;
      if (!c) return null;
      var src = weekly ? c.weekly : c.symbols;
      if (!src) return null;
      return src[keyOf(sym)] || src[sym] || src[String(sym).toUpperCase()] || null;
    }
    function returnOver(bars, n) {
      if (!bars || bars.length < 2) return null;
      var cut = bars.slice(-n);
      if (cut.length < 2) return null;
      var a = Number(cut[0][4]), b2 = Number(cut[cut.length - 1][4]);
      return a > 0 ? (b2 / a - 1) * 100 : null;
    }
    function periodReturn(sym, key) {
      var q = Mkt.quote(sym);
      var raw = (q && q.raw) || null;
      if (key === 'w1' && raw && raw.perfW !== undefined && raw.perfW !== null) return Number(raw.perfW);
      if (key === 'm1' && raw && raw.perfM !== undefined && raw.perfM !== null) return Number(raw.perfM);
      if (key === 'y1' && raw && raw.perfY !== undefined && raw.perfY !== null) return Number(raw.perfY);
      var dayBars = barsOf(sym, false), weekBars = barsOf(sym, true);
      if (key === 'w1') return returnOver(dayBars, 5);
      if (key === 'w2') return returnOver(dayBars, 10);
      if (key === 'm1') return returnOver(dayBars, 21);
      if (key === 'm3') return returnOver(dayBars, 63);
      if (key === 'm6') return returnOver(dayBars, 126);
      if (key === 'y1') return returnOver(dayBars, 252);
      return null;
    }
    /* 1년차트 칸 — 봉 자료의 최근 1년 종가를 칸 안의 작은 선으로. 자료가 없으면 —. */
    function spark1y(sym) {
      var bars = barsOf(sym, false);
      if (!bars || bars.length < 2) return null;
      var cut = bars.slice(-252);
      var vals = cut.map(function (b) { return Number(b[4]); });
      var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
      var W = 96, H = 28, pad = 1;
      var span = (mx - mn) || 1;
      var pts = vals.map(function (v, i) {
        var x = pad + i / (vals.length - 1) * (W - pad * 2);
        var y = H - pad - (v - mn) / span * (H - pad * 2);
        return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
      }).join('');
      var up = vals[vals.length - 1] >= vals[0];
      return '<svg class="hw-spark" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" aria-hidden="true">' +
        '<path d="' + pts + '" fill="none" stroke="' + (up ? '#43b795' : '#e2808f') + '" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    }

    var PERIODS = [['w1', '1주'], ['w2', '2주'], ['m1', '1개월'], ['m3', '3개월'], ['m6', '6개월'], ['y1', '1년']];

    /* 로그아웃 — 보유·관심 종목(개인 목록·수치)은 그리지 않고 로그인 안내만(2026-12-06 무아 님) */
    if (!personalOn()) {
      h += '<section class="panel hw-panel"><div class="card-h"><h3 style="margin:0;font-size:15px">보유 및 관심 종목</h3></div>' +
        '<div class="auth-gate">' + gateHtmlM('로그인하면 내 보유·관심 종목과 수치가 보입니다.') + '</div></section>';
    } else {
      h += '<section class="panel hw-panel">' +
        '<div class="card-h"><h3 style="margin:0;font-size:15px">보유 및 관심 종목</h3></div>' +
        '<div class="note" style="margin-top:2px">구분(보유/관심)·종목코드만 적으면 이름·시장·통화가 자동으로 채워집니다. 국내는 6자리, 미국은 티커입니다.</div>' +
        '<div class="hw-tool">' +
          '<button class="btn sm" type="button" id="hwAdd">+ 종목 추가</button>' +
          '<label class="hw-viewl">보기 <select id="hwViewSel">' +
            [['all', '전체'], ['held', '보유'], ['watch', '관심']].map(function (o) {
              return '<option value="' + o[0] + '"' + (hwView === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
            }).join('') + '</select></label>' +
            '<span class="hw-count">' + (hwView === 'all' ? (heldRows.length + watch.length) : (hwView === 'held' ? heldRows.length : watch.length)) + '종목</span>' +
        '</div>' +
        '<div class="note" style="margin-top:2px">' + esc(Mkt.liveText()) + '</div>' +
        '<div class="wadd" id="hwAddBox"' + (st.query ? '' : ' hidden') + '><input id="wq" type="text" inputmode="search" autocomplete="off" ' +
          'placeholder="티커 또는 이름 (예: ' + (market === 'kr' ? '005930, 삼성전자' : 'AAPL, 엔비디아') + ')" value="' + esc(st.query) + '">' +
          '<div class="ac" id="wac" hidden></div></div>';
      if (st.note) h += '<div class="note ' + (st.probe && st.probe.ok ? 'ok' : 'warn') + '">' + esc(st.note) + '</div>';
      h += '<div class="note hw-tip">→ 표가 넓습니다. 오른쪽으로 넘기면 52주·기간 수익률까지 모두 보입니다.</div>';

      function hwRow(o) {
        var sym = o.sym;
        var q = Mkt.quote(sym);
        var lk = Mkt.look(sym, basis);
        var price = lk ? lk.price : null;
        var c = lk ? lk.chg : null;
        var held = heldMap[keyOf(sym)];
        var cur = (q && q.cur) || (market === 'kr' ? 'KRW' : 'USD');
        var raw = (q && q.raw) || null;
        var hi = raw && raw.high52, lo = raw && raw.low52;
        var qty = held ? (Number(held.qty) || 0) : null;
        var avg = held ? (Number(held.avg) || 0) : 0;
        var val = (held && price) ? price * qty : null;
        var wgt = (val !== null && heldValue > 0) ? val / heldValue * 100 : null;
        var nm = dispName({ sym: sym, market: market, name: (q && (q.name || q.desc)) || o.name || '' });
        var periodCells = PERIODS.map(function (pp) {
          var v = periodReturn(sym, pp[0]);
          return '<td class="mono">' + (v === null ? '<span class="dim">—</span>' : F.pct(v, 1)) + '</td>';
        }).join('');
        return '<tr class="row hw-tr" data-stock="' + esc(sym) + '">' +
          '<td class="hw-kind"><span class="badge ' + (held ? 'blue' : 'grey') + '">' + (held ? '보유' : '관심') + '</span></td>' +
          '<td class="hw-code mono">' + esc(sym) + '</td>' +
          '<td class="nm hw-name">' + nameSpans(nm, sym, 0) + '</td>' +
          '<td class="hw-edit">' +
            '<button class="btn sm ghost" type="button" data-hw-edit="' + esc(sym) + '">수정</button>' +
            (held
              ? '<button class="btn sm ghost" type="button" data-hw-rmhold="' + esc(sym) + '">삭제</button>'
              : '<button class="btn sm ghost" type="button" data-hw-del="' + esc(sym) + '">삭제</button>') +
          '</td>' +
          '<td class="mono">' + px(price, cur) +
            (market === 'kr' ? '<span class="hw-note">시간외 포함</span>' : '') +
            (held && held.priceSrc === 'manual' ? '<span class="hw-note">직접입력</span>' : '') + '</td>' +
          '<td class="mono">' + chg(c, market) + '</td>' +
          '<td class="mono">' + (hi && price ? F.pct((price / hi - 1) * 100, 1) : '<span class="dim">—</span>') + '</td>' +
          '<td class="mono">' + (lo && price ? F.pct((price / lo - 1) * 100, 1) : '<span class="dim">—</span>') + '</td>' +
          '<td class="hw-sparkcell">' + (spark1y(sym) || '<span class="dim">—</span>') + '</td>' +
          '<td class="mono">' + (hi ? px(hi, cur) : '<span class="dim">—</span>') + '</td>' +
          '<td class="mono">' + (lo ? px(lo, cur) : '<span class="dim">—</span>') + '</td>' +
          periodCells +
          '<td class="mono hw-ours">' + (qty === null ? '<span class="dim">—</span>' : F.int(qty) + '주') + '</td>' +
          '<td class="mono hw-ours">' + (held && avg > 0 ? px(avg, cur) : '<span class="dim">—</span>') + '</td>' +
          '<td class="mono hw-ours">' + (val === null ? '<span class="dim">—</span>' : px(val, cur)) + '</td>' +
          '<td class="mono hw-ours">' + (wgt === null ? '<span class="dim">—</span>' : F.num(wgt, 1) + '%') + '</td>' +
          '</tr>';
      }
      var rowsOut = [];
      if (hwView !== 'watch') heldRows.forEach(function (r) { rowsOut.push(hwRow({ sym: r.sym, name: r.name })); });
      if (hwView !== 'held') watch.filter(function (x) { return !heldMap[keyOf(x.sym)]; }).forEach(function (x) { rowsOut.push(hwRow(x)); });
      if (rowsOut.length) {
        h += '<div class="tbl-wrap hw-wrap"><table class="mkt fixed hw-tbl"><thead><tr>' +
          '<th class="hw-kind">구분</th><th>종목코드</th><th class="nm hw-name">종목명</th><th class="hw-edit">수정·삭제</th>' +
          '<th>현재가</th><th>전일대비</th><th>고점대비 하락</th><th>저점대비 상승</th><th>1년차트</th>' +
          '<th>52주 최고가</th><th>52주 최저가</th>' +
          PERIODS.map(function (pp) { return '<th>' + pp[1] + '</th>'; }).join('') +
          '<th class="hw-ours">수량</th><th class="hw-ours">평단</th><th class="hw-ours">평가금액</th><th class="hw-ours">비중</th>' +
          '</tr></thead><tbody>' + rowsOut.join('') + '</tbody></table></div>';
        h += '<div class="note">행을 누르면 종목 상세가 열립니다. 기간 수익률은 1주·1개월·1년은 스냅샷 값, 나머지는 봉 자료로 계산하며 자료가 없는 칸은 —입니다. ' +
          '1년차트는 칸 안의 최근 1년 종가(봉 자료가 없으면 —)입니다. 오른쪽 네 칸(수량·평단·평가금액·비중)은 보유 종목만 채웁니다.</div>';
      } else {
        h += '<div class="empty" style="padding:14px 0">' + (watch.length || heldRows.length ? '이 보기에 해당하는 종목이 없습니다.' :
          '아직 담은 종목이 없습니다. <b>+ 종목 추가</b>로 티커나 이름을 넣어 보세요.') + '</div>';
      }
      h += '<div class="note">가격은 ' + (basis === 'after' ? '프리마켓 기준(장외 체결이 없으면 —)' : '정규장 기준') + '입니다. ' + esc(Mkt.liveText()) + '</div>';
      h += '</section>';
    }

    /* ③ 마켓맵 */
    h += '<section class="panel"><div class="card-h"><h2>마켓맵</h2><span class="right">' +
      '<span class="daytag">' + (basis === 'after' ? '프리마켓' : '정규장') + '</span></span></div>';
    h += '<div class="seg-row" role="group" aria-label="마켓맵 보기" style="margin-top:8px">';
    // 국내에는 QQQ·SPY·DIA 구성종목이 없다. 반도체 보기는 그 시장 자료에 반도체 종목이 있을 때만 연다.
    var hasSemi = Mkt.rows(market, basis).some(function (r) { return r.industry === 'Semiconductors'; });
    [['all', '전체'], ['QQQ', 'QQQ'], ['SPY', 'SPY'], ['DIA', 'DIA'], ['SOX', '반도체'], ['SECTOR', '섹터·업종']].forEach(function (o) {
      if (market === 'kr' && o[0] !== 'all' && o[0] !== 'SECTOR' && o[0] !== 'SOX') return;
      if (o[0] === 'SOX' && !hasSemi) return;
      h += '<button class="seg' + (st.mapScope === o[0] ? ' on' : '') + '" data-scope="' + o[0] + '" type="button" aria-pressed="' +
        (st.mapScope === o[0]) + '">' + o[1] + '</button>';
    });
    h += '</div>';

    var cells = [];
    if (st.mapScope === 'SECTOR') {
      cells = Mkt.sectorCells(market, basis);
      h += '<div class="tbl-wrap" style="margin-top:8px"><table class="mkt"><thead><tr>' +
        '<th class="nm">섹터</th><th>등락(시총가중)</th><th>종목</th><th>시가총액</th></tr></thead><tbody>';
      cells.forEach(function (c) {
        h += '<tr class="row" data-sector="' + esc(c.sectorEn) + '">' +
          '<td class="nm"><span class="sym">' + esc(c.name) + '</span><span class="desc">' + esc(c.sectorEn) + '</span></td>' +
          '<td>' + chg(c.chg, market) + '</td><td class="vol">' + c.count + '</td>' +
          '<td>' + Mkt.cap(c.mcap, market === 'kr' ? 'KRW' : 'USD', Mkt.fx()) + '</td></tr>';
      });
      h += '</tbody></table></div>';
      h += '<div class="note">섹터를 누르면 업종 목록, 업종을 누르면 종목 목록이 열립니다. 칸 넓이는 섹터 합산 시가총액, 등락은 시총 가중 평균입니다.</div>';
    } else {
      cells = mapCells(market, basis, st.mapScope);
      var stockMap = st.mapScope === 'SOX';
      h += '<div class="note" style="margin:6px 0 6px">' + esc(mapNote(cells.length)) + '</div>';
      h += '<div class="map-box" id="mapbox"><canvas aria-label="' + (stockMap
        ? '반도체 마켓맵 — 칸을 누르면 그 종목 상세가 열립니다'
        : '마켓맵 — 칸을 누르면 그 섹터의 업종이 열립니다') + '"></canvas></div>';
      h += '<div class="map-legend">' + mapLegend(cells) + '</div>';
      h += '<div class="note">' + (stockMap
        ? '칸 하나가 종목 하나입니다. 넓이는 종목 시가총액(모든 칸이 읽히는 최소 크기 이상), 색은 등락률 — 이 화면에서 가장 큰 등락률을 기준으로 한 상대 눈금입니다. 칸을 누르면 그 종목 상세가 열립니다.'
        : '칸 넓이는 섹터 합산 시가총액, 색은 등락률 — 이 화면에서 가장 큰 등락률을 기준으로 한 상대 눈금입니다. 글자·숫자를 함께 적어 색만으로 읽지 않게 했습니다.') + '</div>';
    }
    h += '</section>';

    /* ④ 순위 */
    var ranks = rankRows(rows, market);
    h += '<section class="panel"><div class="card-h"><h2>순위</h2><span class="right">' +
      '<span class="seg-row" role="group" aria-label="순위 기준">';
    ['value', 'gain', 'loss', 'cap'].forEach(function (k) {
      h += '<button class="seg' + (st.sort === k ? ' on' : '') + '" data-sort="' + k + '" type="button" aria-pressed="' +
        (st.sort === k) + '">' + SORTS[k] + '</button>';
    });
    h += '</span></span></div>' + table(ranks, market, true) +
      '<div class="note ranknote">' + SORTS[st.sort] + ' 순 상위 30종목. 왼쪽 숫자가 등수, 그 옆 큰 글씨가 종목 이름, 옆의 작은 글씨가 종목코드입니다. ' +
      '좁은 화면에서는 거래대금·시가총액 열을 접습니다(값은 종목 상세에 있습니다). 행을 누르면 종목 상세가 열립니다.</div></section>';

    h += '<div class="note">값의 출처 — ' + esc((Mkt.snap && (Mkt.snap.sources || []).join(' · ')) || '') +
      '. 모두 공개 시세를 웹이 직접 받은 참고 자료이며 투자 권유가 아닙니다.</div>';
    h += '<div class="pill-row" style="margin-top:10px"><a class="chip" href="#/calendar">일정 보기</a>' +
      '<a class="chip" href="#/tools">도구</a></div>';
    h += '</div>';

    view.innerHTML = h;
    bindTop(view, true);
    bindFlows(view);
    bindWatch(view);
    bindHw(view);
    bindHomeRows(view);
    bindIdx(view, 'home');
    bindHearts(view);
    bindListTop();
    setListTop(view);
    if (st.mapScope !== 'SECTOR') {
      var box = view.querySelector('#mapbox');
      if (box) {
        // 칸 폭은 그리기 직후에 정해진다. 한 번 더 그리고, 크기가 바뀌면 다시 그린다(찌그러짐 방지).
        requestAnimationFrame(function () { if (document.body.contains(box)) Treemap.draw(box, cells, pick); });
        if (w.ResizeObserver) {
          if (box.__ro) box.__ro.disconnect();
          box.__ro = new ResizeObserver(function () { Treemap.draw(box, cells, pick); });
          box.__ro.observe(box);
        }
      }
      var pick = function (key, data) {
        if (st.mapScope === 'SOX') {
          // 칸 하나가 종목 하나 — 업종 화면이 아니라 그 종목 상세로 간다.
          var sym = (data && data.sym) || key;
          if (Mkt.quote(sym)) openStock(sym);
          return;
        }
        openSector(data && data.sectorEn ? data.sectorEn : key);
      };
      if (box) Treemap.draw(box, cells, pick);
    }
    requestAnimationFrame(function () { if (document.body.contains(view)) drawIdxSparks(view); });
    startPoll(view);
  }

  /* ------------------------------------------------------------ 주요 지수 판 (2026-12-05 개편)
     무아 님 지시: 증시 탭 '주요 지수'를 미국 | 한국 전환 카드로 바꾼다.
       접힌 기본 — 핵심 3장(한국: 코스피·코스닥·코스피200 / 미국: QQQ·SPY·DIA) + '전체 보기 >'
       펼친 화면(#/market/indices) — 한국 5 · 미국 10, 요약 줄(총·상승·하락·평균), 줄마다 미니차트
     값은 live.json 의 indices 가 기준이다(정규장 값 + 프리·애프터 값 + 그날 분봉).
     미국의 '정규장 기준' 체크를 끄면 애프터마켓·프리마켓 값으로 바뀐다.
     값이 없는 칸은 '—'로 두고 지어내지 않는다. 선 색은 바로 위 등락 숫자와 같은 색을 쓴다. */

  var IDX_CARD_N = 3;                 // 접힌 카드에 보일 개수(핵심 3개)
  /* 등락 색 한 규칙 — 상승 초록(--green #43b795) · 하락 빨강(--red #e2808f) · 보합 흰색(--tx #e8ecf4). */
  var IDX_TONE = { up: '#43b795', dn: '#e2808f', flat: '#e8ecf4' };

  /* 카드의 기준 — 미국만 시간외(프리·애프터)가 있어 '정규장 기준' 체크를 따른다.
     이 값은 **카드만** 바꾼다(전역 Basis 는 표·마켓맵·순위가 그대로 쓴다). 카드에서 체크를 껐다고
     아래 표가 통째로 비면 안 되기 때문이다 — 장외 값이 없는 종목은 표에서 '—'가 되기 때문. */
  function idxBasis(market) {
    return (market === 'us' && st.idxAfter) ? 'after' : 'regular';
  }

  /* 지수 값 표기 — 국내 지수도 소수 둘째 자리까지(5,241.55). 주식 표기는 정수라 그대로 쓰면 5,242 가 된다. */
  function idxPrice(v, cur) {
    if (v == null || isNaN(v)) return '—';
    var d = Number(v) >= 1000 ? 2 : 2;
    return (cur === 'KRW' ? '₩' : '$') +
      Number(v).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function idxPctHtml(v, market) {
    var tone = Mkt.tone(v, market);
    var arrow = (v == null || isNaN(v) || Number(v) === 0) ? '' : (Number(v) > 0 ? '▲ ' : '▼ ');
    return '<span class="' + tone + '">' + arrow + Mkt.pct(v) + '</span>';
  }

  function idxEntryByKey(key) {
    var d = Mkt.live && Mkt.live.indices;
    if (!d) return null;
    var lists = [d.us || [], d.kr || []];
    for (var i = 0; i < lists.length; i++) {
      for (var j = 0; j < lists[i].length; j++) {
        if (lists[i][j] && lists[i][j].key === key) return lists[i][j];
      }
    }
    return null;
  }

  /* 카드 한 장 — 미국은 티커·배지/이름/값/등락/선, 한국은 이름/값/등락/선 (참고 화면과 같은 순서) */
  function idxCard(e, market) {
    var v = Mkt.idxView(e, idxBasis(market)) || { price: null, chg: null, badge: '' };
    var sess = v.badge ? '<span class="sess">' + esc(v.badge) + '</span>' : '';
    var h = '<button class="idx-cell" type="button" data-candles="' + esc(e.sym) + '"' +
      ' aria-label="' + esc(e.name + ' ' + Mkt.cur(v.price, e.cur) + ' ' + Mkt.pct(v.chg)) + '">';
    if (market === 'kr') {
      h += '<div class="n"><b class="tk">' + esc(e.name) + '</b>' + sess + '</div>';
    } else {
      h += '<div class="n"><b class="tk">' + esc(e.ticker || e.sym) + '</b>' +
        (e.badge ? '<span class="bdg">' + esc(e.badge) + '</span>' : '') + sess + '</div>' +
        '<div class="sub">' + esc(e.name) + '</div>';
    }
    h += '<div class="p">' + idxPrice(v.price, e.cur) + '</div>';
    h += '<div class="c">' + idxPctHtml(v.chg, market) + '</div>';
    h += '<canvas class="spark" data-idx="' + esc(e.key) + '" aria-hidden="true"></canvas>';
    return h + '</button>';
  }

  /* 펼친 목록 한 줄 — 왼쪽 미니차트 · 가운데 티커/이름 · 오른쪽 값/등락 */
  function idxRow(e, market) {
    var v = Mkt.idxView(e, idxBasis(market)) || { price: null, chg: null, badge: '' };
    var has = (e.spark || []).length >= 3;
    var h = '<button class="idx-row" type="button" data-candles="' + esc(e.sym) + '"' +
      ' aria-label="' + esc(e.name + ' ' + Mkt.cur(v.price, e.cur) + ' ' + Mkt.pct(v.chg)) + '">';
    h += '<span class="ir-spark' + (has ? '' : ' none') + '">' +
      (has ? '<canvas class="spark" data-idx="' + esc(e.key) + '" aria-hidden="true"></canvas>'
        : '<span class="ir-noline" title="' + esc(e.sparkNote || '봉 이력 없음') + '">—</span>') + '</span>';
    h += '<span class="ir-mid">' +
      (e.market === 'kr' || !e.ticker ? '' : '<b class="tk">' + esc(e.ticker) + '</b>') +
      (e.badge ? '<span class="bdg">' + esc(e.badge) + '</span>' : '') +
      '<span class="ir-nm">' + esc(e.name) + '</span></span>';
    h += '<span class="ir-val"><span class="p">' + idxPrice(v.price, e.cur) + '</span>' +
      '<span class="c">' + idxPctHtml(v.chg, market) + '</span>' +
      (v.badge ? '<span class="sess">' + esc(v.badge) + '</span>' : '') + '</span>';
    return h + '</button>';
  }

  /* 요약 줄 — 총 N종목 · ↑ 상승 ↓ 하락 · 평균 ±X.XX% (등락이 있는 종목만 평균에 넣는다) */
  function idxSummaryHtml(list, market) {
    var up = 0, down = 0, sum = 0, n = 0;
    list.forEach(function (e) {
      var v = Mkt.idxView(e, idxBasis(market));
      if (!v || v.chg == null || isNaN(v.chg)) return;
      sum += Number(v.chg); n++;
      if (v.chg > 0) up++; else if (v.chg < 0) down++;
    });
    var avg = n ? sum / n : null;
    return '<div class="idx-sum">' +
      '<span class="is-n">총 ' + list.length + '종목</span>' +
      '<span class="' + Mkt.tone(1, market) + '">↑ ' + up + '</span>' +
      '<span class="' + Mkt.tone(-1, market) + '">↓ ' + down + '</span>' +
      '<span class="is-avg">평균 <b class="' + Mkt.tone(avg, market) + '">' + Mkt.pct(avg) + '</b></span>' +
      '</div>';
  }

  /* 정규장 기준 체크 — 미국만(한국은 정규장 하나뿐). 켜면 정규장 값, 끄면 애프터마켓·프리마켓 값. */
  function idxRegHtml(market) {
    if (market !== 'us') return '';
    var on = idxBasis(market) === 'regular';
    return '<label class="idx-reg"><input type="checkbox" id="idxReg"' + (on ? ' checked' : '') + '>' +
      '<span>정규장 기준</span></label>';
  }

  function idxSegHtml(market) {
    return '<span class="idx-seg" role="group" aria-label="시장 전환">' +
      '<button type="button" data-idx-mkt="us" class="' + (market === 'us' ? 'on' : '') + '"' +
      ' aria-pressed="' + (market === 'us') + '">미국</button>' +
      '<button type="button" data-idx-mkt="kr" class="' + (market === 'kr' ? 'on' : '') + '"' +
      ' aria-pressed="' + (market === 'kr') + '">한국</button></span>';
  }

  function idxRefreshHtml(label) {
    return '<button class="idx-refresh" type="button" data-idx-refresh="1" aria-label="실시간 시세 새로고침"' +
      ' title="실시간 시세 새로고침">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
      '<path d="M20 11.2A8 8 0 1 0 18 17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M20 4.6v6.6h-6.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>' + (label ? '<span>' + esc(label) + '</span>' : '') + '</button>';
  }

  function idxClockKst(ms) {
    if (!ms) return '';
    var d = new Date(Number(ms) + 9 * 3600 * 1000);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
  }

  function idxUpdatedText() {
    var L = Mkt.live;
    if (!L) return '5분 갱신 파일 없음 — 스냅샷으로 표시';
    var ses = (L.market && L.market.sessionLabel) || '';
    /* 브라우저 직접 조회(live-direct.js)가 돌고 있으면 그 시각을 적는다 — 파일 시각과 갈리지 않게 */
    var dd = L.direct || null;
    if (dd && dd.ok) {
      return '시세 ' + (dd.atKst || '—') + ' KST · 직접 조회(3분마다) · 미국 ' + (dd.delayUsMin || 15) + '분 지연' +
        (ses ? ' · ' + ses : '');
    }
    return '시세 ' + (L.updatedAtKst || '시각 없음') + ' KST' + (ses ? ' · ' + ses : '') +
      (st.idxFresh ? ' · 실시간 ' + st.idxFresh : '');
  }

  function idxNoteText(market) {
    if (market === 'kr') {
      return '국내 지수는 네이버 시세(정규장 09:00~15:30)이고, 선은 그날 장중 1분봉 흐름입니다. ' +
        '코스피 야간선물은 트레이딩뷰의 KOSPI200 선물 최근월물 값이고(주간·야간 체결이 한 값), ' +
        '무료 공개 창구에 봉 이력이 없어 선을 그리지 않습니다. 지수 카드를 누르면 차트가 열립니다.';
    }
    return '정규장 기준을 끄면 애프터마켓·프리마켓 체결가로 바뀝니다. 등락률은 두 벌 모두 직전 정규장 종가와 비교한 값입니다. ' +
      '선은 그날 5분봉 흐름(프리·정규·애프터)이고, 비트코인·이더리움은 OKX USDT 무기한 선물 시세입니다. ' +
      '카드를 누르면 차트가 열립니다.';
  }

  /* 접힌 카드 — 제목 줄(새로고침) + 정규장 기준 + 3장 + 전체 보기.
     시장 전환(미국|국내)은 증시 홈 머리 두 줄 탭이 맡는다(2026-12-06) — 카드 안에는 두지 않는다. */
  function idxPanel(market) {
    var b = Mkt.indexBoard(market);
    var list = b.list || [];
    var h = '<section class="panel idx-panel" id="idxPanel">' +
      '<div class="card-h"><h2>주요 지수</h2><span class="right">' +
        idxRefreshHtml('') + '</span></div>';
    h += '<div class="idx-ctl">' + idxRegHtml(market) +
      '<span class="idx-upd" id="idxUpd">' + esc(idxUpdatedText()) + '</span></div>';
    if (!list.length) {
      h += '<div class="empty">지수 자료를 받지 못했습니다 — 5분 갱신 파일에 값이 없습니다.</div>';
    } else {
      h += '<div class="idx-grid">' +
        list.slice(0, IDX_CARD_N).map(function (e) { return idxCard(e, market); }).join('') + '</div>';
      h += '<a class="idx-all" href="#/market/indices">전체 보기' +
        '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
        '<path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
        '</svg></a>';
    }
    h += '<div class="note" id="idxNote">' + esc(idxNoteText(market)) + '</div>';
    return h + '</section>';
  }

  /* 펼친 화면(#/market/indices) — 뒤로/접기 + 미국|한국 + 요약 줄 + 전체 목록 */
  function indicesView(view) {
    var market = st.market;
    var b = Mkt.indexBoard(market);
    var list = b.list || [];
    var h = '<div class="mkt-top idx-top">' +
      '<div class="idx-exp-head">' +
        '<button class="idx-back" type="button" data-idx-back="1" aria-label="주요 지수로 돌아가기">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
          '<path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
          '</svg><span>주요 지수</span></button>' +
        idxSegHtml(market) +
      '</div>' +
      idxSummaryHtml(list, market) +
      '<div class="idx-ctl">' + idxRegHtml(market) +
        '<span class="idx-upd" id="idxUpd">' + esc(idxUpdatedText()) + '</span>' +
        idxRefreshHtml('실시간') + '</div>' +
      '</div>' +
      '<section class="panel idx-listpanel">';
    if (!list.length) {
      h += '<div class="empty">지수 자료를 받지 못했습니다 — 5분 갱신 파일에 값이 없습니다.</div>';
    } else {
      h += '<div class="idx-list">' +
        list.map(function (e) { return idxRow(e, market); }).join('') + '</div>';
    }
    h += '<div class="note" id="idxNote">' + esc(idxNoteText(market)) + '</div></section>';
    view.innerHTML = h;
    bindIdx(view, 'indices');
    bindHomeRows(view);
    requestAnimationFrame(function () { if (document.body.contains(view)) drawIdxSparks(view); });
    startPoll(view);
  }

  /* ------------------------------------------------------------ 미니 스파크라인
     live.json 이 담아 온 그날 봉(미국 5분·한국 1분)을 그대로 잇는다. 값은 실제 체결가이고,
     세로 눈금은 이 창의 최소·최대로 잡아 작은 카드에서도 흐름이 보이게 한다.
     들어온 값이 60개보다 많으면 그리는 점만 줄인다(값은 평균으로 깎지 않는다). */
  function idxShape(values, W) {
    var n = values.length;
    if (n < 3) return values.slice();
    var k = Math.max(12, Math.min(60, Math.round((W || 140) / 4.5)));
    if (k >= n) return values.slice();
    var out = [];
    for (var i = 0; i < k - 1; i++) out.push(values[Math.round(i * (n - 1) / (k - 1))]);
    out.push(values[n - 1]);
    return out;
  }

  function paintIdxSpark(cv, values, toneCls) {
    var W = cv.clientWidth || (cv.parentNode && cv.parentNode.clientWidth) || 120;
    var H = cv.clientHeight || 40;
    if (!W || !H) return;
    var dpr = Math.min(2, w.devicePixelRatio || 1);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    var ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    var draw = idxShape(values, W);
    if (draw.length < 3) { cv.style.display = 'none'; return; }
    cv.style.display = 'block';
    var lo = Math.min.apply(null, draw), hi = Math.max.apply(null, draw);
    if (hi <= lo) hi = lo + 1;
    var padT = 3, padB = 3, gh = Math.max(4, H - padT - padB);
    var xf = function (i) { return 1 + (i / (draw.length - 1)) * (W - 2); };
    var yf = function (v) { return padT + (hi - v) / (hi - lo) * gh; };
    var col = IDX_TONE[toneCls] || IDX_TONE.flat;
    var rgb = col.replace('#', '');
    rgb = [0, 2, 4].map(function (i) { return parseInt(rgb.slice(i, i + 2), 16); }).join(',');

    var grd = ctx.createLinearGradient(0, padT, 0, H);
    grd.addColorStop(0, 'rgba(' + rgb + ',.28)');
    grd.addColorStop(1, 'rgba(' + rgb + ',.02)');
    ctx.beginPath();
    draw.forEach(function (v, i) {
      var x = xf(i), y = yf(v);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.lineTo(xf(draw.length - 1), H - padB + 2);
    ctx.lineTo(xf(0), H - padB + 2);
    ctx.closePath();
    ctx.fillStyle = grd; ctx.fill();

    ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath();
    draw.forEach(function (v, i) {
      var x = xf(i), y = yf(v);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(xf(draw.length - 1), yf(draw[draw.length - 1]), 2.2, 0, Math.PI * 2); ctx.fill();
  }

  function drawIdxSparks(view) {
    view.querySelectorAll('canvas.spark[data-idx]').forEach(function (cv) {
      var e = idxEntryByKey(cv.getAttribute('data-idx'));
      if (!e || !e.spark || e.spark.length < 3) { cv.style.display = 'none'; return; }
      var v = Mkt.idxView(e, idxBasis(e.market)) || {};
      paintIdxSpark(cv, e.spark, Mkt.tone(v.chg, e.market));
      cv.setAttribute('data-points', String(e.spark.length));
    });
  }

  /* ------------------------------------------------------------ 실시간 시세(직접 받기)
     파일(live.json)은 5분 파이프라인이 쓰므로, 단추를 누른 순간의 값은 브라우저가 직접 받는다.
       미국 ETF   — 야후 차트 1d/5m(프리·정규·애프터). 야후는 사이트 간 요청을 막으므로 프록시를 먼저 쓴다
                     (js/gauge.js '실시간 갱신'과 같은 길 — r.jina.ai → allorigins → 직접)
       코인       — OKX 무기한 선물(사이트 간 요청 열려 있음)
       코스피 야간선물 — 트레이딩뷰 스캐너(사이트 간 요청 열려 있음)
       한국 지수  — 네이버 시세(직접은 막혀 프록시 경유)
     모두 실패하면 live.json 값을 그대로 두고 그 사실을 화면에 적는다. 값을 지어내지 않는다. */
  var IDX_ROUTES = [
    { name: 'jina', ms: 9000, url: function (u) { return 'https://r.jina.ai/' + u; } },
    { name: 'allorigins', ms: 11000, url: function (u) { return 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u); } },
    { name: 'direct', ms: 5000, url: function (u) { return u; } }
  ];

  function idxGetText(url, ms) {
    var f = w.fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    });
    return new Promise(function (resolve, reject) {
      var done = false;
      var tm = setTimeout(function () {
        if (done) return;
        done = true; reject(new Error('응답 없음(' + Math.round(ms / 1000) + '초)'));
      }, ms);
      f.then(function (v) { if (done) return; done = true; clearTimeout(tm); resolve(v); },
             function (e) { if (done) return; done = true; clearTimeout(tm); reject(new Error('연결 실패')); });
    });
  }

  function idxParseJson(txt) {
    if (txt && typeof txt === 'object') return txt;
    var s = String(txt || '');
    var a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('응답을 읽지 못했습니다');
    return JSON.parse(s.slice(a, b + 1));
  }

  function idxGetJson(url) {
    var errs = [];
    function step(i) {
      if (i >= IDX_ROUTES.length) throw new Error(errs.join(' / ') || '시세를 받지 못했습니다');
      var R = IDX_ROUTES[i];
      return idxGetText(R.url(url), R.ms).then(function (txt) {
        return idxParseJson(txt);
      }).catch(function (e) {
        errs.push(R.name + ': ' + ((e && e.message) || '실패'));
        return step(i + 1);
      });
    }
    return Promise.resolve().then(function () { return step(0); });
  }

  /* 야후 차트(1d/5m) → 지금 값과 세션. 마지막 봉 시각으로 프리·정규·애프터를 가른다(미 동부 UTC-5). */
  function idxYahooPatch(sym) {
    var u = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(sym) +
      '?range=1d&interval=5m&includePrePost=true&_=' + Date.now();
    return idxGetJson(u).then(function (js) {
      var r = ((js.chart || {}).result || [])[0];
      if (!r) throw new Error('시세 형식이 다릅니다');
      var m = r.meta || {};
      var closes = (((r.indicators || {}).quote || [{}])[0].close) || [];
      var ts = r.timestamp || [];
      var last = null, lastTs = null;
      for (var i = closes.length - 1; i >= 0; i--) {
        if (closes[i] == null) continue;
        last = Number(closes[i]); lastTs = ts[i] ? Number(ts[i]) * 1000 : null; break;
      }
      var reg = m.regularMarketPrice == null ? null : Number(m.regularMarketPrice);
      var prev = m.chartPreviousClose == null ? (m.previousClose == null ? null : Number(m.previousClose)) : Number(m.chartPreviousClose);
      if (reg == null && last == null) throw new Error('가격이 없습니다');
      var session = 'closed';
      if (lastTs) {
        var et = new Date(lastTs - 5 * 3600 * 1000);
        var nowEt = new Date(Date.now() - 5 * 3600 * 1000);
        if (et.toISOString().slice(0, 10) === nowEt.toISOString().slice(0, 10)) {
          var mins = et.getUTCHours() * 60 + et.getUTCMinutes();
          session = mins < 570 ? 'pre' : (mins < 960 ? 'regular' : 'post');
        }
      }
      var SESS = { pre: '프리마켓', regular: '정규장', post: '애프터마켓' };
      var patch = {
        price: reg != null ? reg : last,
        chg: (reg != null && prev) ? (reg / prev - 1) * 100 : null,
        prevClose: prev,
        at: m.regularMarketTime ? new Date(Number(m.regularMarketTime) * 1000).toISOString() : null,
        session: session,
        live: (last != null && session !== 'closed' && prev)
          ? { session: session, label: SESS[session], price: last, chg: (last / prev - 1) * 100, at: lastTs ? new Date(lastTs).toISOString() : null }
          : null
      };
      if (session !== 'regular') patch.keepLive = true;   // 휴장이면 live.json 의 마지막 시간외 값을 그대로 둔다
      return patch;
    });
  }

  function idxOkxPatch(inst) {
    var u = 'https://www.okx.com/api/v5/market/ticker?instId=' + encodeURIComponent(inst) + '&_=' + Date.now();
    return w.fetch(u, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (js) {
      var d = ((js.data || [])[0]) || {};
      var last = d.last == null ? null : Number(d.last);
      if (last == null) throw new Error('값이 없습니다');
      return { price: last, last: last };
    });
  }

  function idxTvPatch(ticker) {
    return w.fetch('https://scanner.tradingview.com/global/scan', {
      method: 'POST', cache: 'no-store',
      /* text/plain — 사이트 간 요청 단순 요청으로 보내야 프리플라이트(Content-Type 금지)에 막히지 않는다.
         트레이딩뷰는 본문을 그대로 JSON 으로 읽는다(2026-12-05 확인). */
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ symbols: { tickers: [ticker], query: { types: [] } },
        columns: ['name', 'close', 'change', 'description'] })
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (js) {
      var rows = js.data || [];
      if (!rows.length) throw new Error('응답에 없음');
      var d = rows[0].d || [];
      var close = d[1] == null ? null : Number(d[1]);
      if (close == null) throw new Error('값이 없습니다');
      return { price: close, chg: d[2] == null ? null : Number(d[2]) };
    });
  }

  function idxNaverPatch(code) {
    var u = 'https://m.stock.naver.com/api/index/' + encodeURIComponent(code) + '/price?pageSize=1&_=' + Date.now();
    return idxGetJson(u).then(function (js) {
      var r = (Array.isArray(js) ? js : [])[0];
      if (!r) throw new Error('값이 없습니다');
      var px = Number(String(r.closePrice || '').replace(/,/g, ''));
      var chg = Number(String(r.fluctuationsRatio || '').replace(/,/g, ''));
      if (isNaN(px)) throw new Error('값이 없습니다');
      return { price: px, chg: isNaN(chg) ? null : chg };
    });
  }

  /* 한 항목 새로 고침 → live.json 항목에 그대로 덮어쓴다(화면이 같은 객체를 본다) */
  function idxRefreshOne(e) {
    var src = String(e.source || '');
    var p;
    if (src.indexOf('okx:') === 0) {
      p = idxOkxPatch(src.slice(4));
    } else if (src.indexOf('tradingview:') === 0) {
      p = idxTvPatch(src.slice('tradingview:'.length));
    } else if (e.market === 'kr') {
      p = idxNaverPatch(e.key);
    } else {
      p = idxYahooPatch(e.ticker || e.sym);
    }
    return p.then(function (patch) {
      if (patch.price != null && !isNaN(patch.price)) {
        e.price = Math.round(patch.price * 10000) / 10000;
        if (patch.chg != null && !isNaN(patch.chg)) e.chg = Math.round(patch.chg * 1000) / 1000;
        if (patch.at) e.at = patch.at;
        if (patch.session) e.session = patch.session;
      }
      if (patch.live && e.live && e.live.price != null) {
        /* 마지막 시간외 값은 파일에 있던 것을 그대로 두고, 진행 중인 세션일 때만 갈아 끼운다 */
        if (patch.live.session !== 'closed') {
          e.live = { session: patch.live.session, label: patch.live.label,
            price: Math.round(patch.live.price * 10000) / 10000,
            chg: patch.live.chg == null ? null : Math.round(patch.live.chg * 1000) / 1000,
            at: patch.live.at };
        }
      }
      return true;
    });
  }

  function idxHardRefresh(view, mode, btn) {
    if (st.idxBusy) return;
    st.idxBusy = true;
    if (btn) btn.classList.add('busy');
    var msg = document.getElementById('idxUpd');
    if (msg) msg.textContent = '실시간 시세를 받는 중…';
    var market = st.market;
    var before = Mkt.live && Mkt.live.updatedAt;
    var board = Mkt.indexBoard(market);
    var list = (board && board.list) || [];
    /* 파일도 다시 읽고(파이프라인이 방금 새 값을 올렸을 수 있다), 목록은 브라우저가 직접 받는다. */
    var steps = [Mkt.refreshLive().catch(function () { return null; })];
    var ok = 0, fail = 0;
    steps.push(Promise.all(list.map(function (e) {
      return idxRefreshOne(e).then(function () { ok++; }).catch(function () { fail++; });
    })));
    return Promise.all(steps).then(function () {
      st.idxBusy = false;
      if (btn) btn.classList.remove('busy');
      /* 다시 읽은 파일이 더 새 값이면 그 값을 먼저 반영한다(직접 받은 값이 있으면 그대로 둔다). */
      var after = Mkt.live && Mkt.live.updatedAt;
      if (ok) st.idxFresh = idxClockKst(Date.now());
      if (mode === 'indices') indicesView(view); else home(view);
      var note = document.getElementById('idxUpd');
      if (note) note.textContent = idxUpdatedText();
      if (ok) {
        toast(ok + '종목 실시간 시세를 받았습니다' + (fail ? ' · ' + fail + '종목은 파일 값' : '') + '.');
      } else {
        toast('실시간 시세를 받지 못했습니다 — 화면 값은 5분 갱신 파일(' + (Mkt.live ? Mkt.live.updatedAtKst : '없음') + ' KST) 그대로입니다.');
      }
      if (after && before && after === before && !ok) {
        var m2 = document.getElementById('idxUpd');
        if (m2) m2.textContent = idxUpdatedText();
      }
      return true;
    }).catch(function () {
      st.idxBusy = false;
      if (btn) btn.classList.remove('busy');
      toast('실시간 시세를 받지 못했습니다. 화면 값은 그대로입니다.');
    });
  }

  /* 카드·목록의 조작 — 시장 전환·정규장 기준·새로고침·뒤로 */
  function bindIdx(view, mode) {
    view.querySelectorAll('[data-idx-mkt]').forEach(function (b) {
      b.addEventListener('click', function () {
        var m = b.getAttribute('data-idx-mkt');
        if (m === st.market) return;
        st.market = m;
        S.set('market.tab', m);
        if (mode === 'indices') indicesView(view);
        else { location.hash = '#/market'; home(view); }
      });
    });
    var reg = view.querySelector('#idxReg');
    if (reg) {
      reg.addEventListener('change', function () {
        st.idxAfter = !reg.checked;
        S.set('market.idxAfter', st.idxAfter);
        var y = w.pageYOffset || 0;
        if (mode === 'indices') indicesView(view); else home(view);
        w.scrollTo(0, y);
        /* 전환한 김에 5분 파일도 다시 읽는다 — 파이프라인이 방금 올린 값이 있으면 그 값으로 한 번 더 그린다. */
        var before = Mkt.live && Mkt.live.updatedAt;
        Mkt.refreshLive().then(function (js) {
          var after = js && js.updatedAt;
          if (after && after !== before) {
            var v2 = document.getElementById('view');
            if (!v2) return;
            if (mode === 'indices') { if (location.hash.indexOf('#/market/indices') === 0) indicesView(v2); }
            else if (location.hash.replace(/^#/, '').replace(/\/$/, '') === '/market') home(v2);
          }
        }).catch(function () {});
      });
    }
    view.querySelectorAll('[data-idx-refresh]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        idxHardRefresh(view, mode, b);
      });
    });
    view.querySelectorAll('[data-idx-back]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        location.hash = '#/market';
      });
    });
  }

  function mapCells(market, basis, scope) {
    var rows = Mkt.rows(market, basis);
    if (scope === 'all') return Mkt.sectorCells(market, basis).map(function (c) {
      return c;
    });
    if (scope === 'SOX') {
      // 한 칸 = 한 종목. 업종 이름으로 다시 묶으면 칸이 하나가 되어 아무것도 안 보인다.
      return rows.filter(function (r) { return r.industry === 'Semiconductors' && (r.mcap || 0) > 0; })
        .sort(function (a, b) { return (b.mcap || 0) - (a.mcap || 0); })
        .map(function (r) {
          var desc = shortCo(r.desc || r.name || '');
          return {
            sym: r.sym, name: r.sym, desc: desc, kind: 'stock',
            sectorEn: r.sector, industryEn: r.industry,
            mcap: r.mcap, chg: r.chg, count: 1,
            lines: [r.sym, desc, chgShort(r.chg), Mkt.capShort(r.mcap, r.cur)].filter(function (t) { return !!t; })
          };
        });
    }
    // QQQ/SPY/DIA — 구성종목 자료가 없으므로, 그 ETF 가 담는 대표 종목을 시총 상위로 대신한다(그 사실을 적는다).
    return Mkt.sectorCells(market, basis);
  }

  /* 칸에 함께 적을 값 — 티커 아래 줄(회사 이름·등락률·시가총액)에 쓴다. */
  function shortCo(s) {
    return String(s || '').replace(/[\s,]*\b(Inc\.?|Incorporated|Corporation|Corp\.?|Co\.?,?\s*Ltd\.?|Ltd\.?|plc|PLC|Limited|Holdings?|Group|N\.V\.|S\.A\.|SE|AG)\s*$/i, '').trim();
  }
  function chgShort(v) {
    if (v == null || isNaN(v)) return '—';
    return (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%';
  }

  /* 색 눈금 안내 — 고정 ±3%가 아니라 그 화면의 가장 큰 등락률을 눈금으로 쓴다. */
  function mapLegend(cells) {
    var scl = w.Treemap && Treemap.scaleOf ? Treemap.scaleOf(cells) : 3;
    var sw = function (v) {
      return '<span style="width:14px;height:8px;background:' + Treemap.colorOf(v, scl) + '"></span>';
    };
    var step = scl / 2;
    return '<span>' + chgShort(-scl) + '</span>' + sw(-scl) + sw(-step) + sw(0) + sw(step) + sw(scl) +
      '<span>' + chgShort(scl) + '</span><span>· 눈금은 이 화면 최대 등락률</span>';
  }

  function mapNote(n) {
    var basis = st.basis === 'after' ? '프리마켓' : '정규장';
    if (st.mapScope === 'SECTOR') return '섹터 목록';
    if (st.mapScope === 'SOX') return '반도체 ' + (n || 0) + '종목 · 시가총액 기준 · ' + basis + ' 등락률';
    if (st.mapScope === 'all') return '시가총액 상위 종목을 섹터로 묶었습니다 · ' + basis + ' 등락률';
    return st.mapScope + ' 구성종목 자료는 무료 공개 소스에 없어, 시가총액 상위 섹터로 대신 보여 줍니다.';
  }

  function rankRows(rows, market) {
    var key = st.sort === 'gain' ? 'gain' : (st.sort === 'loss' ? 'loss' : (st.sort === 'value' ? 'value' : 'cap'));
    var list = rows.filter(function (r) { return r.chg != null; });
    if (key === 'gain') list = list.sort(function (a, b) { return b.chg - a.chg; });
    else if (key === 'loss') list = list.sort(function (a, b) { return a.chg - b.chg; });
    else if (key === 'value') list = list.sort(function (a, b) { return (b.val || 0) - (a.val || 0); });
    else list = list.sort(function (a, b) { return (b.mcap || 0) - (a.mcap || 0); });
    return list.slice(0, 30);
  }

  /* ------------------------------------------------------------ 이름 표기
     목록 한 줄은 `등수  이름(크게)  코드(작게)` 순서다. 이름이 코드 아래 줄로 내려가면
     줄 높이가 두 배가 되어 화면에 두어 줄만 보인다 — 한 줄에 붙여 둔다.
     국내는 한국어 이름(data/names-kr.json), 미국은 영어 회사명을 제목으로 쓰고 티커를 옆에 작게 둔다. */
  /* 미국 회사명은 머리말(Inc.·Corporation·Holdings…)을 더 덜어 짧게 — 좁은 화면에서도 한 줄에 남게. */
  function coLabel(s) {
    var t = shortCo(s);
    t = t.replace(/\s+(Inc|Incorporated|Corp|Corporation|Co|Ltd|Limited|plc|PLC)(\.|\b).*$/i, '');
    t = t.replace(/\s+(Holdings?|Group|Bancorp)\b\.?.*$/i, '');
    t = t.replace(/\s+(and\s+)?(Company|Companies)\b.*$/i, '');
    t = t.replace(/,?\s+(PBC|Class\s+[A-Z])\b.*$/i, '');
    return t.replace(/[\s,&]+$/, '');
  }

  function dispName(r) {
    if ((r.market || st.market) === 'kr') return Mkt.krName(r.sym) || r.name || r.desc || r.sym;
    return coLabel(r.name || r.desc || '') || r.sym;
  }

  function nameSpans(name, sym, rank) {
    return '<span class="nline">' +
      (rank ? '<span class="rk2" aria-label="' + rank + '등">' + rank + '</span>' : '') +
      '<span class="nm2" title="' + esc(name) + ' ' + esc(sym) + '">' + esc(name) + '</span>' +
      '<span class="cd2">' + esc(sym) + '</span></span>';
  }

  /* 목록 표 — 이름·가격·등락·(거래대금)·(시가총액)·관심. 좁은 화면에서는 보조 열을 접는다. */
  function table(rows, market, numbered) {
    var h = '<div class="tbl-wrap lstwrap"><table class="mkt fixed lst"><thead><tr>' +
      '<th class="nm c-name">종목</th><th class="c-price">가격</th><th class="c-chg">등락</th>' +
      '<th class="c-val">거래대금</th><th class="c-cap">시가총액</th>' +
      '<th class="hcell c-heart" scope="col">관심</th></tr></thead><tbody>';
    rows.forEach(function (r, i) {
      h += '<tr class="row" data-stock="' + esc(r.sym) + '">' +
        '<td class="nm c-name">' + nameSpans(dispName(r), r.sym, numbered ? (i + 1) : 0) + '</td>' +
        '<td class="c-price">' + px(r.price, r.cur) + '</td>' +
        '<td class="c-chg">' + chg(r.chg, market) + '</td>' +
        '<td class="vol c-val">' + Mkt.money(r.val, r.cur) + '</td>' +
        '<td class="c-cap">' + Mkt.capShort(r.mcap, r.cur) + '</td>' +
        '<td class="hcell c-heart">' + heartBtn(r.sym, r.name || r.desc || r.sym) + '</td></tr>';
    });
    h += '</tbody></table></div>';
    return h;
  }

  /* ------------------------------------------------------------ 상단 줄·관심 종목 이벤트 */
  function bindTop(view, showTabs) {
    view.querySelectorAll('[data-mkt]').forEach(function (b) {
      b.addEventListener('click', function () {
        var m = b.getAttribute('data-mkt');
        if (m === st.market) return;
        st.market = m; st.mapScope = 'all'; st.sort = 'cap'; st.query = ''; st.note = ''; st.hits = [];
        S.set('market.tab', m);
        location.hash = '#/market';
        home(view);
      });
    });
    view.querySelectorAll('[data-basis]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-basis');            // close | live — 홈·매수 지표와 같은 값
        var want = k === 'live' ? 'after' : 'regular';
        if (want === st.basis) return;
        st.basis = want;
        setBasis(k);
        refresh(view);
      });
    });
    view.querySelectorAll('[data-scope]').forEach(function (b) {
      b.addEventListener('click', function () {
        st.mapScope = b.getAttribute('data-scope');
        home(view);
      });
    });
    view.querySelectorAll('[data-sort]').forEach(function (b) {
      b.addEventListener('click', function () {
        st.sort = b.getAttribute('data-sort');
        S.set('market.sort', st.sort);   // market.tab·market.basis 와 같은 S 저장 방식
        home(view);
      });
    });
  }

  function bindWatch(view) {
    var input = view.querySelector('#wq');
    var ac = view.querySelector('#wac');
    if (!input || !ac) return;

    function showHits() {
      var q = input.value.trim();
      st.query = q;
      if (!q) { ac.hidden = true; ac.innerHTML = ''; return; }
      var hits = Mkt.search(q, st.market, 8);
      st.hits = hits;
      if (hits.length) {
        ac.innerHTML = hits.map(function (x) {
          return '<button type="button" data-pick="' + esc(x.sym) + '">' +
            '<span class="nm2">' + esc(x.name || x.sym) + '</span>' +
            '<span class="cd2">' + esc(x.sym) + '</span>' +
            '<span class="m">' + esc(x.exch || marketLabel(x.market)) + '</span></button>';
        }).join('');
      } else {
        ac.innerHTML = '<button type="button" data-probe="1"><span>“' + esc(q) + '” 그대로 조회</span>' +
          '<span class="m">목록에 없음</span></button>';
      }
      ac.hidden = false;
    }

    input.addEventListener('input', showHits);
    input.addEventListener('focus', function () { if (input.value.trim()) showHits(); });
    ac.addEventListener('click', function (e) {
      var pick = e.target.closest('[data-pick]');
      var probe = e.target.closest('[data-probe]');
      if (pick) {
        addTicker(pick.getAttribute('data-pick'), view);
        return;
      }
      if (probe) {
        var q = input.value.trim();
        st.note = '“' + q + '”를 공개 소스에서 조회하는 중…';
        ac.hidden = true;
        refresh(view);
        Mkt.probe(q).then(function (r) {
          if (r.ok) {
            Mkt.addWatch(st.market, r.quote.sym, r.quote.name);
            st.note = r.quote.sym + ' 추가 — ' + (r.via === 'direct' ? '공개 소스에서 직접 받은 값' : '저장된 값') + '입니다.';
          } else {
            st.note = '“' + q + '” — ' + r.reason + '. 값을 지어내지 않습니다. 티커를 확인해 주세요.';
          }
          st.probe = r;
          st.query = '';
          refresh(view);
        });
      }
    });

    view.querySelectorAll('[data-del]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        Mkt.removeWatch(st.market, b.getAttribute('data-del'));
        home(view);
      });
    });
    view.querySelectorAll('[data-up]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        Mkt.moveWatch(st.market, b.getAttribute('data-up'), -1);
        home(view);
      });
    });
    view.querySelectorAll('[data-down]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        Mkt.moveWatch(st.market, b.getAttribute('data-down'), 1);
        home(view);
      });
    });
  }

  function addTicker(sym, view) {
    var q = Mkt.quote(sym);
    Mkt.addWatch(st.market, sym, q ? q.name : sym);
    st.query = ''; st.note = sym + '을(를) 관심 종목에 담았습니다.';
    home(view);
    var el = document.getElementById('view');
    if (el) el.scrollIntoView({ block: 'start' });
  }

  /* 관심 종목 수정 — 이름과 구분(관심/보유)을 고친다(r2 수정 시트 자리). */
  function openHwEdit(sym, view) {
    var key = keyOfM(sym);
    var wl = Mkt.watch(st.market);
    var it = null;
    wl.forEach(function (x) { if (keyOfM(x.sym) === key) it = x; });
    var nm = (it && it.name) || (Mkt.quote(sym) || {}).name || sym;
    var host = document.getElementById('view');
    var prev = document.getElementById('hwEditOv');
    if (prev) prev.remove();
    var ov = document.createElement('div');
    ov.className = 'reb-ov';
    ov.id = 'hwEditOv';
    ov.innerHTML = '<div class="reb-sheet" role="dialog" aria-modal="true" aria-labelledby="hwEditTitle">' +
      '<div class="reb-sheet-h"><h3 id="hwEditTitle">관심 종목 수정</h3>' +
      '<button type="button" class="reb-x" data-close="1" aria-label="닫기">✕</button></div>' +
      '<div class="reb-sheet-b">' +
        '<label class="reb-lb" for="hwEditName">이름</label>' +
        '<input id="hwEditName" class="reb-find" value="' + esc(nm) + '">' +
        '<label class="reb-lb" for="hwEditKind" style="margin-top:10px">구분</label>' +
        '<select id="hwEditKind" class="reb-find"><option value="watch">관심</option><option value="hold">보유로 옮기기</option></select>' +
        '<div class="row" style="margin-top:12px"><button class="btn ghost" type="button" data-close="1">취소</button>' +
        '<button class="btn primary" type="button" id="hwEditOk">저장</button></div>' +
        '<p class="note">보유로 옮기면 수량·평단은 리밸런싱 표에서 넣습니다. 현재가 직접 입력은 증시 종목 상세에서 합니다.</p>' +
      '</div></div>';
    host.appendChild(ov);
    function close() { ov.remove(); }
    ov.addEventListener('click', function (e) {
      if (e.target === ov || (e.target.closest && e.target.closest('[data-close]'))) close();
    });
    ov.querySelector('#hwEditOk').addEventListener('click', function () {
      var clean = String(ov.querySelector('#hwEditName').value || '').trim();
      var kind = ov.querySelector('#hwEditKind').value;
      if (!clean) { toast('이름을 넣어 주세요.'); return; }
      Mkt.setWatch(st.market, Mkt.watch(st.market).map(function (x) {
        return keyOfM(x.sym) === key ? { sym: x.sym, name: clean } : x;
      }));
      if (kind === 'hold') {
        var list = S.get('holdings.' + st.market, []);
        if (Object.prototype.toString.call(list) !== '[object Array]') list = [];
        if (!list.some(function (r) { return keyOfM(r.sym) === key; })) {
          var q = Mkt.quote(sym);
          list.push({
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
            sym: sym, name: clean, qty: 0, avg: 0,
            price: q && q.regPrice !== null && q.regPrice !== undefined ? q.regPrice : null,
            target: 0, priceSrc: 'auto'
          });
          S.set('holdings.' + st.market, list);
          if (st.market !== 'kr') S.set('holdings', list);
        }
        Mkt.removeWatch(st.market, sym);
        toast(clean + '을(를) 보유로 옮겼습니다 — 수량·평단은 리밸런싱에서 넣습니다.');
      } else {
        toast('이름을 저장했습니다.');
      }
      close();
      home(document.getElementById('view'));
    });
  }

  /* 보유 및 관심 종목 — 종목 추가·보기·수정/삭제·보유로 옮기기 */
  /* 국내 .KS/.KQ 표기를 떼고 같은 종목인지 비교하는 열쇠 */
  function keyOfM(sym) { return String(sym || '').toUpperCase().replace(/\.(KS|KQ)$/, ''); }

  function bindHw(view) {
    var addBtn = view.querySelector('#hwAdd');
    if (addBtn) addBtn.addEventListener('click', function () {
      var box = view.querySelector('#hwAddBox');
      if (box) box.removeAttribute('hidden');
      var inp = view.querySelector('#wq');
      if (inp) { try { inp.focus(); } catch (e) {} }
    });
    var vsel = view.querySelector('#hwViewSel');
    if (vsel) vsel.addEventListener('change', function () {
      S.set('mkt.hwView', this.value);
      home(view);
    });
    view.querySelectorAll('[data-hw-edit]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var sym = b.getAttribute('data-hw-edit');
        var key = keyOfM(sym);
        var list = S.get('holdings.' + st.market, []);
        if (Object.prototype.toString.call(list) !== '[object Array]') list = [];
        var held = list.some(function (r) { return keyOfM(r.sym) === key; });
        if (held) {
          toast('수량·평단·목표 비중은 리밸런싱 표에서 그 줄을 눌러 고칩니다.');
          location.hash = '#/rebalance';
          return;
        }
        openHwEdit(sym);
      });
    });
    view.querySelectorAll('[data-hw-rmhold]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var sym = b.getAttribute('data-hw-rmhold');
        confirmBox({ title: '보유에서 뺄까요?', body: sym + ' 줄을 보유에서 지웁니다. 관심 목록에는 그대로 남습니다.', ok: '지운다' }, function () {
          var list = S.get('holdings.' + st.market, []);
          if (Object.prototype.toString.call(list) !== '[object Array]') list = [];
          list = list.filter(function (r) { return keyOfM(r.sym) !== keyOfM(sym); });
          S.set('holdings.' + st.market, list);
          if (st.market !== 'kr') S.set('holdings', list);
          toast('보유에서 뺐습니다.');
          home(view);
        });
      });
    });
    view.querySelectorAll('[data-hw-hold]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var sym = b.getAttribute('data-hw-hold');
        var nm = b.getAttribute('data-nm') || '';
        var list = S.get('holdings.' + st.market, []);
        if (Object.prototype.toString.call(list) !== '[object Array]') list = [];
        if (list.some(function (r) { return keyOfM(r.sym) === keyOfM(sym); })) { toast('이미 보유에 있습니다.'); return; }
        var q = Mkt.quote(sym);
        list.push({
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
          sym: sym, name: nm, qty: 0, avg: 0,
          price: q && q.regPrice !== null && q.regPrice !== undefined ? q.regPrice : null,
          target: 0, priceSrc: 'auto'
        });
        S.set('holdings.' + st.market, list);
        if (st.market !== 'kr') S.set('holdings', list);
        Mkt.removeWatch(st.market, sym);
        toast(nm + '을(를) 보유로 옮겼습니다 — 수량·평단은 리밸런싱에서 넣습니다.');
        home(view);
      });
    });
    view.querySelectorAll('[data-hw-trade]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        if (window.Views && Views.prefillJournal) {
          Views.prefillJournal({ sym: b.getAttribute('data-hw-trade'), name: b.getAttribute('data-nm') || '', market: st.market });
        }
        location.hash = '#/journal';
      });
    });
    view.querySelectorAll('[data-hw-del]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        Mkt.removeWatch(st.market, b.getAttribute('data-hw-del'));
        toast('관심 목록에서 뺐습니다.');
        home(view);
      });
    });
  }

  function bindHomeRows(view) {
    view.querySelectorAll('[data-candles]').forEach(function (b) {
      b.addEventListener('click', function () {
        // 카드를 누르면 큰 캔들 차트가 열린다(기간은 큰 차트의 기억값, 기본 3개월).
        location.hash = '#/market/candles/' + encodeURIComponent(b.getAttribute('data-candles'));
      });
    });
    view.querySelectorAll('[data-sector]').forEach(function (b) {
      b.addEventListener('click', function () {
        location.hash = '#/market/sector/' + encodeURIComponent(b.getAttribute('data-sector'));
      });
    });
    view.querySelectorAll('[data-stock]').forEach(function (b) {
      b.addEventListener('click', function () {
        location.hash = '#/market/stock/' + encodeURIComponent(b.getAttribute('data-stock'));
      });
    });
  }

  /* ------------------------------------------------------------ 섹터·업종 */
  function sectorView(view, sectorEn) {
    var market = st.market, basis = st.basis;
    var cells = Mkt.industryCells(market, sectorEn, basis);
    var rows = Mkt.rows(market, basis).filter(function (r) { return r.sector === sectorEn; });
    var up = rows.filter(function (r) { return (r.chg || 0) > 0; }).length;
    var down = rows.filter(function (r) { return (r.chg || 0) < 0; }).length;
    var h = topBar(false);
    h += '<div class="crumb"><a href="#/market">← 증시</a> · ' + esc(NameKo.sec(sectorEn)) + '</div>';
    h += '<section class="panel"><div class="card-h"><h2>' + esc(NameKo.sec(sectorEn)) + '</h2>' +
      '<span class="right"><span class="src">' + rows.length + '종목 · 상승 ' + up + ' · 하락 ' + down + '</span></span></div>';
    if (!cells.length) {
      h += '<div class="empty">이 섹터의 업종 자료가 없습니다.</div>';
    } else {
      h += '<div class="tbl-wrap"><table class="mkt"><thead><tr><th class="nm">업종</th><th>등락(시총가중)</th><th>종목</th><th>시가총액</th></tr></thead><tbody>';
      cells.forEach(function (c) {
        h += '<tr class="row" data-industry="' + esc(c.industryEn || c.name) + '">' +
          '<td class="nm"><span class="sym">' + esc(NameKo.ind(c.industryEn)) + '</span>' +
          '<span class="desc">' + esc(c.industryEn || '') + '</span></td>' +
          '<td>' + chg(c.chg, market) + '</td><td class="vol">' + c.count + '</td>' +
          '<td>' + Mkt.cap(c.mcap, market === 'kr' ? 'KRW' : 'USD', Mkt.fx()) + '</td></tr>';
      });
      h += '</tbody></table></div>';
    }
    h += '<div class="note">업종을 누르면 그 업종의 종목 목록이 열립니다. 값은 ' + (basis === 'after' ? '프리마켓' : '정규장') + ' 기준입니다.</div></section>';
    view.innerHTML = h;
    bindTop(view, false);
    view.querySelectorAll('[data-industry]').forEach(function (b) {
      b.addEventListener('click', function () {
        openIndustry(sectorEn, b.getAttribute('data-industry'), b.getAttribute('data-industry'));
      });
    });
    stopTimer();
  }

  function industryView(view, sectorEn, industryEn) {
    var market = st.market, basis = st.basis;
    var rows = Mkt.rows(market, basis).filter(function (r) {
      return r.sector === sectorEn && (r.industry === industryEn || (industryEn === '__none' && !r.industry));
    });
    rows = sortList(rows);
    var h = topBar(false);
    h += '<div class="crumb"><a href="#/market">← 증시</a> · <a href="#/market/sector/' + encodeURIComponent(sectorEn) + '">' +
      esc(NameKo.sec(sectorEn)) + '</a> · ' + esc(NameKo.ind(industryEn)) + '</div>';
    h += '<section class="panel"><div class="card-h"><h2>' + esc(NameKo.ind(industryEn)) + '</h2>' +
      '<span class="right">';
    Object.keys(SORTS).forEach(function (k) {
      h += '<button class="daytag" style="cursor:pointer' + (st.sort === k ? ';color:var(--tx);border-color:var(--line2)' : '') +
        '" data-list-sort="' + k + '" type="button">' + SORTS[k] + '</button>';
    });
    h += '</span></div>';
    if (!rows.length) {
      h += '<div class="empty">이 업종의 종목 자료가 없습니다.</div>';
    } else {
      h += table(rows, market);
    }
    h += '<div class="note">' + rows.length + '종목 · ' + SORTS[st.sort] + ' 순 · 값은 ' +
      (basis === 'after' ? '프리마켓' : '정규장') + ' 기준입니다.</div></section>';
    view.innerHTML = h;
    bindTop(view, false);
    bindHomeRows(view);
    bindHearts(view);
    bindListTop();
    setListTop(view);
    view.querySelectorAll('[data-list-sort]').forEach(function (b) {
      b.addEventListener('click', function () {
        st.sort = b.getAttribute('data-list-sort');
        industryView(view, sectorEn, industryEn);
      });
    });
    stopTimer();
  }

  function sortList(rows) {
    var k = st.sort;
    var list = rows.slice();
    if (k === 'gain') list.sort(function (a, b) { return (b.chg == null ? -1e9 : b.chg) - (a.chg == null ? -1e9 : a.chg); });
    else if (k === 'loss') list.sort(function (a, b) { return (a.chg == null ? 1e9 : a.chg) - (b.chg == null ? 1e9 : b.chg); });
    else if (k === 'value') list.sort(function (a, b) { return (b.val || 0) - (a.val || 0); });
    else list.sort(function (a, b) { return (b.mcap || 0) - (a.mcap || 0); });
    return list;
  }

  /* ------------------------------------------------------------ 종목 상세 */
  function detailView(view, sym) {
    var q = Mkt.quote(sym);
    var market = (q && q.market) || st.market;
    if (q && q.market !== st.market) st.market = q.market;
    var basis = st.basis;
    var lk = Mkt.look(sym, basis);
    var h = topBar(false);
    h += '<div class="crumb"><a href="#/market">← 증시</a> · ' + esc((q && q.name) || sym) +
      ' <span class="cd2">' + esc(sym) + '</span></div>';
    if (!q) {
      h += '<section class="panel"><div class="empty">' + esc(sym) + ' 자료가 스냅샷에 없습니다.<br>' +
        '<span class="small">관심 종목에 담으면 5분 갱신 파이프라인이 다음 주기에 받아 옵니다. 값을 지어내지 않습니다.</span>' +
        '<div style="margin-top:10px"><a class="btn sm ghost" href="#/market">← 증시 목록으로</a></div></div></section>';
      view.innerHTML = h;
      bindTop(view, false);
      stopTimer();
      return;
    }
    var raw = q.raw || {};
    var cur = q.cur;
    h += '<section class="panel"><div class="det-head">' +
      '<div><div class="note" style="margin:0">' + esc(q.exch || '') + ' · ' + marketLabel(market) + (q.industry ? ' · ' + esc(NameKo.ind(q.industry)) : '') + '</div>' +
      '<h2 style="margin:2px 0 0">' + esc(q.name || sym) + ' <span class="src">' + esc(sym) + '</span></h2>' +
      '<div class="big" style="margin-top:6px">' + px(lk ? lk.price : null, cur) + ' <span style="font-size:15px">' + chg(lk ? lk.chg : null, market) + '</span></div>' +
      '<div class="note" style="margin-top:2px">' + esc(lk ? (lk.note || '') : '') + (lk && lk.at ? ' · ' + Mkt.time(lk.at) : '') + '</div>' +
      '</div><div style="margin-left:auto;display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
      heartBtn(sym, q.name, true) +
      '<a class="btn sm ghost" href="#/rebalance">리밸런싱</a></div></div>';

    if (raw.high52 && raw.low52 && lk && lk.price != null && raw.high52 > raw.low52) {
      var pos = Math.max(0, Math.min(100, (lk.price - raw.low52) / (raw.high52 - raw.low52) * 100));
      h += '<div class="range52"><i style="left:calc(' + pos.toFixed(1) + '% - 1px)"></i></div>' +
        '<div class="note" style="display:flex;justify-content:space-between;margin:0">' +
        '<span>52주 최저 ' + Mkt.cur(raw.low52, cur) + '</span><span>52주 최고 ' + Mkt.cur(raw.high52, cur) + '</span></div>';
    }
    h += '</section>';

    /* 보유·최근 거래 — 관심종목 표에서 이 상세로 들어왔을 때 바로 보이게(없으면 그리지 않는다) */
    (function () {
      if (!personalOn()) return;          /* 로그아웃 — 보유·최근 거래를 그리지 않는다 */
      var mk = (market === 'kr') ? 'kr' : 'us';
      var hlist2 = S.get('holdings.' + mk, []);
      if (Object.prototype.toString.call(hlist2) !== '[object Array]') hlist2 = [];
      var key2 = String(sym).toUpperCase().replace(/\.(KS|KQ)$/, '');
      var hold2 = null;
      hlist2.forEach(function (r) { if (r && String(r.sym || '').toUpperCase().replace(/\.(KS|KQ)$/, '') === key2) hold2 = r; });
      var jl = S.get('journal', []);
      if (Object.prototype.toString.call(jl) !== '[object Array]') jl = [];
      var tr2 = jl.filter(function (t) { return String(t.sym || '').toUpperCase() === key2; })
        .sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); }).slice(0, 3);
      if (!hold2 && !tr2.length) return;
      h += '<section class="panel"><div class="card-h"><h2>보유·최근 거래</h2>' +
        '<span class="right"><span class="src">리밸런싱·기록에서 가져옴</span></span></div><div class="kv">';
      if (hold2) {
        var qty2 = Number(hold2.qty) || 0;
        var avg2 = Number(hold2.avg) || 0;
        var val2 = (lk && lk.price ? lk.price : 0) * qty2;
        var pl2 = val2 - avg2 * qty2;
        h += kv('보유 수량', F.int(qty2) + '주') +
          kv('평단', avg2 > 0 ? Mkt.cur(avg2, cur) : '—') +
          kv('평가금액', Mkt.cur(val2, cur)) +
          kv('손익', (pl2 >= 0 ? '+' : '') + Mkt.cur(pl2, cur) + (avg2 > 0 && lk && lk.price ? ' (' + F.pct((lk.price / avg2 - 1) * 100, 1) + ')' : ''));
      }
      h += '</div>';
      if (tr2.length) {
        h += '<div class="tbl-wrap" style="margin-top:8px"><table class="tbl"><thead><tr><th>날짜</th><th>구분</th><th>수량</th><th>단가</th><th>증권사 · 계좌</th></tr></thead><tbody>' +
          tr2.map(function (t) {
            return '<tr><td class="mono">' + F.day(t.date) + '</td><td>' + esc(t.side) + '</td>' +
              '<td class="mono">' + F.int(t.qty) + '</td><td class="mono">' + Mkt.cur(t.price, cur) + '</td>' +
              '<td>' + esc([t.broker, t.account].filter(Boolean).join(' · ') || '—') + '</td></tr>';
          }).join('') + '</tbody></table></div><div class="note">최근 3건 · 전체는 <a href="#/journal">기록</a> 탭</div>';
      }
      if (hold2) h += '<div class="note"><a href="#/rebalance">리밸런싱 표</a>에서 수량·평단·목표 비중을 고칩니다.</div>';
      h += '</section>';
    })();

    h += '<section class="panel"><div class="card-h"><h2>캔들 차트</h2><span class="right"><span class="src" id="cspan">일봉</span></span></div>';
    h += '<div class="mkt-tabs mini" id="cspans">' +
      Candles.spans.map(function (s) {
        return '<button class="tab' + (s.key === defaultSpan() ? ' on' : '') + '" data-cspan="' + s.key + '" type="button">' + s.label + '</button>';
      }).join('') + '</div>' + rangeRow();
    h += '<div class="chart-box" id="cbox" data-sym="' + esc(sym) + '" style="margin-top:8px"><canvas></canvas></div>' +
      '<div class="chart-readout note" style="margin-top:6px">차트를 짚으면 그 봉의 값이 나옵니다.</div>' +
      '<div class="ma-legend" id="maleg"></div>' +
      '<div class="note" id="cnote"></div></section>';

    h += '<section class="panel"><div class="card-h"><h2>밸류에이션</h2></div><div class="kv">' +
      kv('시가총액', Mkt.cap(q.mcap, cur, Mkt.fx())) +
      kv('PER(TTM)', fmt(raw.per, 2)) +
      kv('PBR', fmt(raw.pbr, 2)) +
      kv('PSR', fmt(raw.psr, 2)) +
      kv('EPS', raw.eps == null ? '—' : Mkt.cur(raw.eps, cur)) +
      kv('배당수익률', raw.div == null ? '—' : raw.div.toFixed(2) + '%') +
      kv('거래량', Mkt.vol(raw.vol != null ? raw.vol : q.vol)) +
      kv('거래대금', Mkt.money(q.val, cur)) +
      '</div><div class="note">' + valNote(raw) + '</div></section>';

    h += '<section class="panel"><div class="card-h"><h2>기술적 지표</h2></div><div class="kv">' +
      kv('일간 RSI', fmt(raw.rsi, 1)) +
      kv('주간 RSI', fmt(raw.rsiW, 1)) +
      kv('20일선', maCell(raw.sma20, lk && lk.price, cur)) +
      kv('50일선', maCell(raw.sma50, lk && lk.price, cur)) +
      kv('200일선', maCell(raw.sma200, lk && lk.price, cur)) +
      kv('ATR', fmt(raw.atr, 2)) +
      kv('일 변동성', raw.volD == null ? '—' : raw.volD.toFixed(2) + '%') +
      kv('베타', fmt(raw.beta, 2)) +
      '</div></section>';

    h += '<section class="panel"><div class="card-h"><h2>성과·목표가</h2></div><div class="kv">' +
      kv('1주', pctCell(raw.perfW, market)) +
      kv('1개월', pctCell(raw.perfM, market)) +
      kv('1년', pctCell(raw.perfY, market)) +
      kv('연초 이후', pctCell(raw.perfYtd, market)) +
      kv('애널리스트 목표가', raw.target == null ? '—' : Mkt.cur(raw.target, cur)) +
      kv('목표가 여력', (raw.target != null && lk && lk.price) ? Mkt.pct((raw.target / lk.price - 1) * 100) : '—') +
      kv('투자의견', recoText(raw.reco)) +
      kv('다음 실적', raw.earnNext ? F.day(new Date(raw.earnNext * 1000).toISOString().slice(0, 10)) : '—') +
      '</div><div class="note">트레이딩뷰 스캐너 값(지연). 목표가는 참고 값이며 매수·매도 권유가 아닙니다.</div></section>';

    h += '<div class="note">값의 출처 — ' + esc(q.src || '') + ' · ' + esc(Mkt.snap ? Mkt.snap.delayNote : '') + '</div>';
    if (!raw.per && !raw.pbr && !raw.psr && !raw.eps && !q.val) {
      h += '<div class="note">이 종목은 스냅샷에 기업 지표가 없어 대부분 —입니다. 5분 갱신은 가격·거래량만 받아 오므로 PER·PBR 은 채워지지 않습니다.</div>';
    }
    view.innerHTML = h;
    bindTop(view, false);
    bindDetail(view, sym, q);
    bindRange(view, sym, q);
    bindHearts(view);

    var maOff = maOffObj();
    Candles.loadFor(sym).then(function (bars) {
      if (bars && bars.length) { renderChart(sym, q, bars, 'day', maOff); return; }
      // 봉 파일에 없는 종목(관심 종목에 새로 담은 종목·ETF) — 5분 갱신이 받아 둔 일봉이 있으면 그것으로 그린다.
      var lb = liveBars(q);
      if (lb.length) {
        Candles.cache[Candles.key(sym)] = lb;
        renderChart(sym, q, lb, 'day', maOff, 'live');
        return;
      }
      renderChart(sym, q, [], 'day', maOff);
    });
    stopTimer();
  }

  /* live.json 의 dayBars 는 객체({d,o,h,l,c})다 — 캔들 그리기가 쓰는 배열 [날짜,시,고,저,종,거래량] 로 맞춘다
     (gauge.js 의 Basis.dayBars 와 같은 변환 규칙). */
  function liveBars(q) {
    var raw = (q && q.live && q.live.dayBars) || [];
    var out = [];
    raw.forEach(function (b) {
      if (Array.isArray(b)) { if (b[0] && b[4] != null) out.push(b); return; }
      var d = b && (b.d || b.date);
      if (!d || b.c == null || isNaN(Number(b.c))) return;
      var c = Number(b.c);
      var o = b.o == null ? c : Number(b.o);
      var h = b.h == null ? Math.max(o, c) : Number(b.h);
      var l = b.l == null ? Math.min(o, c) : Number(b.l);
      out.push([d, o, h, l, c, b.v == null ? 0 : Number(b.v)]);
    });
    return out;
  }

  /* 밸류에이션 꼬리말 — ETF·지수처럼 기업 지표 자체가 없는 종목과, 자료만 빠진 종목을 구분해 적는다. */
  function valNote(raw) {
    var none = raw.per == null && raw.pbr == null && raw.psr == null && raw.eps == null && raw.div == null;
    if (none) {
      return '기업 지표(PER·PBR·PSR·EPS·배당)가 없는 종목입니다 — ETF·지수이거나 무료 공개 소스에 없는 종목입니다. 값이 없는 칸은 —입니다.';
    }
    return '값이 없는 칸은 —입니다(무료 공개 소스에 없는 항목).';
  }

  function kv(k, v) { return '<div><b>' + esc(k) + '</b><span>' + v + '</span></div>'; }
  function fmt(v, d) {
    if (v == null || isNaN(v)) return '—';
    return Number(v).toFixed(d == null ? 2 : d);
  }
  function pctCell(v, market) {
    if (v == null || isNaN(v)) return '—';
    return '<span class="' + Mkt.tone(v, market) + '">' + Mkt.pct(v) + '</span>';
  }
  function maCell(ma, price, cur) {
    if (ma == null) return '—';
    if (!price) return Mkt.cur(ma, cur);
    var gap = (price / ma - 1) * 100;
    return Mkt.cur(ma, cur) + ' <span class="' + (gap >= 0 ? 'ok' : 'bad') + '" style="font-size:11px">' + Mkt.pct(gap) + '</span>';
  }
  function recoText(v) {
    if (v == null || isNaN(v)) return '—';
    var t = Number(v);
    var label = t > 0.5 ? '매수 우위' : (t > 0.1 ? '약한 매수' : (t > -0.1 ? '중립' : (t > -0.5 ? '약한 매도' : '매도 우위')));
    return label + ' (' + t.toFixed(2) + ')';
  }

  function bindDetail(view, sym, q) {
    view.querySelectorAll('[data-cspan]').forEach(function (b) {
      b.addEventListener('click', function () {
        view.querySelectorAll('[data-cspan]').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        var sp = b.getAttribute('data-cspan');
        renderChart(sym, q, Candles.cache && Candles.cache[Candles.key(sym)], sp, maOffObj());
      });
    });
  }

  function maOffObj() {
    var o = {};
    var src = (st.maOff == null)
      ? ((w.Candles && Candles.defaultOff) ? Candles.defaultOff().join(',') : '')
      : String(st.maOff);
    src.split(',').forEach(function (k) { if (k) o[k] = 1; });
    return o;
  }

  function currentSpan(view) {
    var b = view.querySelector('[data-cspan].on');
    return b ? b.getAttribute('data-cspan') : 'day';
  }
  function markSpan(view, key) {
    view.querySelectorAll('[data-cspan]').forEach(function (x) {
      x.classList.toggle('on', x.getAttribute('data-cspan') === key);
    });
  }

  /* 기간 줄 — 1개월·3개월·6개월·1년·5년(기본 3개월). 5년은 봉이 저으므로 주봉을 기본으로 보여 준다(이미 있는 Candles 모듈 사용). */
  function rangeRow() {
    return '<div class="mkt-tabs mini" id="cranges" style="margin-top:6px">' +
      RANGES.map(function (r) {
        return '<button class="tab' + (st.range === r[0] ? ' on' : '') + '" data-range="' + r[0] +
          '" type="button" aria-pressed="' + (st.range === r[0]) + '">' + r[1] + '</button>';
      }).join('') + '</div>';
  }

  function bindRange(view, sym, q) {
    view.querySelectorAll('[data-range]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-range');
        if (k === st.range) return;
        st.range = k;
        var span = currentSpan(view);
        /* 5년은 주봉, 그 밖의 기간은 일봉 — 5년을 보다가 3개월로 돌아오면 주봉 14봉이 남지 않게 한다. */
        if (k === '5y' && span === 'day') { span = 'week'; markSpan(view, 'week'); }
        else if (k !== '5y' && span === 'week') { span = 'day'; markSpan(view, 'day'); }
        view.querySelectorAll('[data-range]').forEach(function (x) {
          var on = x === b;
          x.classList.toggle('on', on);
          x.setAttribute('aria-pressed', on);
        });
        renderChart(sym, q, Candles.cache && Candles.cache[Candles.key(sym)], span, maOffObj());
      });
    });
  }

  /* 기간을 달력 개월로 자른다 — 주봉·월봉은 봉 하나가 여러 거래일이라 봉 수로 자르면 기간이 어긋난다. */
  var RANGE_MONTHS = { '1m': 1, '3m': 3, '6m': 6, '1y': 12, '5y': 60 };
  function untilMonths(bars, months) {
    if (!bars || !bars.length) return [];
    var last = new Date(bars[bars.length - 1][0] + 'T00:00:00Z');
    var cut = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() - (months || 60), last.getUTCDate()));
    var cutS = cut.toISOString().slice(0, 10);
    var out = bars.filter(function (b) { return b[0] >= cutS; });
    return out.length ? out : bars.slice(-1);
  }

  function renderChart(sym, q, bars, spanKey, maOff, barsSrc) {
    var view = document.getElementById('view');
    if (!view) return;
    var box = view.querySelector('#cbox');
    if (!box) return;
    // 화면을 떠난 뒤 늦게 도착한 봉 요청이 다른 종목 화면에 그려지지 않게 한다.
    if (box.getAttribute('data-sym') && box.getAttribute('data-sym') !== sym) return;
    var cur = q.cur;
    var all0 = bars || [];
    var sp = Candles.spanOf(spanKey);
    /* 일봉은 최근 1년(약 252거래일)만 담긴다. 주·월·연봉은 따로 담아 둔 5년 주봉(weekly)을 쓴다 —
       5년 기간 탭이 일봉 1년에서 잘려 보이지 않게. 주봉을 다시 묶어도(월·연봉) 같은 규칙이다. */
    var wk = (Candles.weeklyOf && Candles.weeklyOf(sym)) || null;
    var all = (spanKey !== 'day' && wk && wk.length) ? wk : all0;
    // 기간(1개월·3개월·6개월·1년·5년) — 일봉은 거래일 수로, 주봉은 달력 개월로 자른다.
    var n = rangeN(st.range);
    var picked = (all === wk) ? untilMonths(all, RANGE_MONTHS[st.range])
      : (all.length > n ? all.slice(all.length - n) : all);
    var use = Candles.usable(picked, spanKey);   // 기간으로 자른 뒤 기준 — 모자란 봉 단위를 정확히 적는다
    var note = view.querySelector('#cnote');
    var leg0 = view.querySelector('#maleg');
    var lab = view.querySelector('#cspan');
    if (lab) lab.textContent = sp.label;
    if (!all.length) {
      Candles.drawNote(box, '이 종목의 봉 자료가 아직 없습니다\n관심 종목에 담으면 5분 갱신이 받아 옵니다');
      if (w.ChartFS) w.ChartFS.detach(box);
      if (note) note.textContent = '봉 파일(data/candles.json)에 이 종목이 없습니다. 공개 시세 창구에서 받아 오는 상위 종목·지수 위주로 담아 두었습니다. 값을 지어내지 않습니다.';
      if (leg0) leg0.innerHTML = '';
      return;
    }
    /* 이동평균은 자르기 전 봉(maBars)까지 계산한다 — 1개월 창에서도 200일선이 값이 있는 구간부터 그려진다. */
    var res = Candles.draw(box, { bars: picked, span: spanKey, market: q.market, maOff: maOff,
      height: 260, cur: cur, window: 0, maBars: all });
    /* 켜 둔 이동평균만 적고, 200선은 자료가 200봉에 못 미치는 앞구간이 있다는 사실을 한 줄로 밝힌다. */
    var fullN = Candles.fold(all, spanKey).length;
    var onList = sp.ma.filter(function (p) { return !maOff[sp.key + '|' + p]; });
    var maTxt = onList.length
      ? '이동평균선 ' + onList.join('/') + sp.unit + ' 켜짐(아래 칩으로 끄고 켬)'
      : '이동평균선 모두 꺼짐(아래 칩으로 켬)';
    var maLong = '';
    if (sp.ma.indexOf(200) >= 0 && !maOff[sp.key + '|200']) {
      if (fullN >= 200) {
        var have = fullN - 199;
        maLong = spanKey === 'day'
          ? ' · 일봉 1년(' + fullN + '봉) 자료라 200일선은 최근 ' + have + '거래일(약 ' + (have / 21).toFixed(1) + '개월) 구간부터 표시합니다'
          : ' · ' + sp.label + ' ' + fullN + '봉 자료라 200' + sp.unit + '선은 최근 ' + have + sp.unit + ' 구간부터 표시합니다';
      } else {
        maLong = ' · 200' + sp.unit + '선은 봉이 모자라(' + fullN + '봉) 그리지 않습니다. 값을 지어내지 않습니다.';
      }
    }
    if (note) {
      note.textContent = (barsSrc === 'live' ? '5분 갱신이 받아 둔 최근 ' + all.length + '일 일봉입니다(봉 파일에 없는 종목). ' : '') +
        res.bars.length + '개 ' + sp.label + ' · ' + rangeLabel(st.range) + ' 구간 · ' + (use.ok ? '' :
        '이 봉 단위는 자료가 ' + use.count + '개뿐입니다(약 ' + (sp.need) + '개 필요). 봉을 지어내지 않습니다. ') +
        maTxt + maLong +
        // 일봉은 최근 1년치만 담는다 — 5년을 고른 채 일봉을 보면 그 사실을 적는다(지어내지 않는다).
        (spanKey === 'day' && st.range === '5y' ? ' · 일봉은 최근 1년치(약 252거래일)만 담습니다 — 5년은 주봉으로 보세요.' : '');
    }
    var leg = view.querySelector('#maleg');
    if (leg) {
      leg.innerHTML = sp.ma.map(function (p) {
        var off = maOff[sp.key + '|' + p];
        return '<button type="button" data-ma="' + p + '" class="' + (off ? 'off' : '') + '"' +
          ' aria-pressed="' + (off ? 'false' : 'true') + '" title="' + p + sp.unit + '선 ' + (off ? '켜기' : '끄기') + '">' +
          '<span style="color:' + Candles.maColor(p) + '">●</span> ' + p + sp.unit + '</button>';
      }).join('');
      leg.querySelectorAll('[data-ma]').forEach(function (b) {
        b.addEventListener('click', function () {
          var p = b.getAttribute('data-ma');
          var key = sp.key + '|' + p;
          var o = maOffObj();
          if (o[key]) delete o[key]; else o[key] = 1;
          st.maOff = Object.keys(o).join(',');
          localStorage.setItem('stockrebal.mkt.maoff2', st.maOff);
          renderChart(sym, q, all, spanKey, o);
        });
      });
    }
    /* 전체화면 — 같은 봉·같은 기간으로 크게 그리고, 기간·봉·이동평균선을 그 안에서 바꿀 수 있게 한다. */
    var nm = (q && (q.name || q.nm)) || sym;
    box.__fsMeta = {
      id: 'cbox|' + sym + '|' + spanKey + '|' + st.range,
      title: nm + ' · ' + sp.label + ' · ' + rangeLabel(st.range),
      short: nm + ' · ' + sp.label + ' ' + rangeLabel(st.range),
      range: st.range, span: spanKey,
      ranges: RANGES.map(function (r) { return [r[0], r[1]]; }),
      spans: Candles.spans.map(function (s2) { return { key: s2.key, label: s2.label }; })
    };
    if (w.ChartFS) w.ChartFS.attach(box, box.__fsMeta);
  }

  /* ------------------------------------------------------------ 지수 캔들 화면 */
  function candlesView(view, sym) {
    var market = st.market;
    var idx = Mkt.indices(market, st.basis).filter(function (x) { return x.sym === sym; })[0];
    var name = idx ? idx.name : sym;
    var h = topBar(false);
    h += '<div class="crumb"><a href="#/market">← 증시</a> · ' + esc(name) + '</div>';
    h += '<section class="panel"><div class="card-h"><h2>' + esc(name) + ' <span class="src">' + esc(sym) + '</span></h2>' +
      '<span class="right">' + (idx ? px(idx.price, market === 'kr' ? 'KRW' : 'USD') + ' ' + chg(idx.chg, market) : '') + '</span></div>';
    h += '<div class="mkt-tabs mini" id="cspans">' +
      Candles.spans.map(function (s) {
        return '<button class="tab' + (s.key === defaultSpan() ? ' on' : '') + '" data-cspan="' + s.key + '" type="button">' + s.label + '</button>';
      }).join('') + '</div>' + rangeRow();
    h += '<div class="chart-box" id="cbox" data-sym="' + esc(sym) + '" style="margin-top:8px"><canvas></canvas></div>' +
      '<div class="chart-readout note" style="margin-top:6px">차트를 짚으면 그 봉의 값이 나옵니다.</div>' +
      '<div class="ma-legend" id="maleg"></div><div class="note" id="cnote"></div>' +
      '<div class="note">봉은 야후 일봉 최근 1년(약 252거래일)과 주봉 5년입니다. 월·연봉은 브라우저가 같은 규칙으로 묶고, 5년 기간 탭은 주봉으로 그립니다. 이동평균선은 그 봉 단위의 종가로 계산합니다. 기간 기본값은 3개월입니다.</div></section>';
    view.innerHTML = h;
    bindTop(view, false);
    var q = { cur: market === 'kr' ? 'KRW' : 'USD', market: market, name: name };
    view.querySelectorAll('[data-cspan]').forEach(function (b) {
      b.addEventListener('click', function () {
        view.querySelectorAll('[data-cspan]').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        renderChart(sym, q, Candles.cache && Candles.cache[Candles.key(sym)], b.getAttribute('data-cspan'), maOffObj());
      });
    });
    bindRange(view, sym, q);
    Candles.loadFor(sym).then(function (bars) {
      renderChart(sym, q, bars, defaultSpan(), maOffObj());
    });
    stopTimer();
  }

  /* ------------------------------------------------------------ 5분 갱신 반영 */
  function startPoll(view) {
    stopTimer();
    st.timer = setInterval(function () {
      if (!document.getElementById('view') || location.hash.indexOf('#/market') !== 0) { stopTimer(); return; }
      if (typingInView()) return;                 /* 종목 입력 중에는 다시 그리지 않는다 */
      Mkt.refreshLive().then(function (js) {
        if (!js || typingInView()) return;
        var at = js.updatedAt ? Date.parse(js.updatedAt) : 0;
        if (at && at !== st.lastLive) {
          st.lastLive = at;
          refresh(document.getElementById('view'));
        }
      });
    }, 120000);
  }

  function refresh(view) {
    var parts = (location.hash.replace(/^#/, '').split('/').filter(Boolean));
    route(view, parts);
  }

  /* ------------------------------------------------------------ 라우터 */
  function route(view, parts) {
    // parts: ['market'] / ['market','candles','SYM'] / ['market','sector','X'] / ['market','industry','S','I'] / ['market','stock','SYM']
    st.market = S.get('market.tab', st.market) || 'us';
    if (st.market !== 'kr' && st.market !== 'us') st.market = 'us';
    moveLegacyBasis();
    st.basis = basisKey();
    if (st.sort !== 'value' && st.sort !== 'gain' && st.sort !== 'loss' && st.sort !== 'cap') st.sort = 'cap';
    st.sort = S.get('market.sort', st.sort) || st.sort;
    if (st.sort !== 'value' && st.sort !== 'gain' && st.sort !== 'loss' && st.sort !== 'cap') st.sort = 'cap';

    if (parts.length === 1) return home(view);
    var kind = parts[1];
    if (kind === 'indices') return indicesView(view);
    if (kind === 'candles') return candlesView(view, decodeURIComponent(parts[2] || ''));
    if (kind === 'sector') return sectorView(view, decodeURIComponent(parts[2] || ''));
    if (kind === 'industry') return industryView(view, decodeURIComponent(parts[2] || ''), decodeURIComponent(parts[3] || ''));
    if (kind === 'stock') return detailView(view, decodeURIComponent(parts[2] || ''));
    return home(view);
  }

  function openSector(sectorEn) { location.hash = '#/market/sector/' + encodeURIComponent(sectorEn); }
  function openStock(sym) { location.hash = '#/market/stock/' + encodeURIComponent(sym); }
  function openIndustry(sectorEn, industryEn, name) {
    location.hash = '#/market/industry/' + encodeURIComponent(sectorEn) + '/' + encodeURIComponent(industryEn || name || '');
  }

  V.market = function (view, parts) {
    if (!Mkt.ready) {
      view.innerHTML = '<div class="loading">증시 자료를 불러오는 중…</div>';
      Mkt.load().then(function () {
        route(view, parts && parts.length ? ['market'].concat(parts) : ['market']);
      }).catch(function (e) {
        view.innerHTML = '<div class="empty">증시 자료(data/market.json)를 불러오지 못했습니다.<br>' +
          '<span class="small">' + esc(String((e && e.message) || e)) + '</span></div>';
      });
      return;
    }
    route(view, parts && parts.length ? ['market'].concat(parts) : ['market']);
  };

  w.MarketView = { route: route, state: st };
})(window);
