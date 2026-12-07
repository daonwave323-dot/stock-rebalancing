/* 일정 화면 — 원본 ScheduleScreen.kt 의 일정 부분을 '큰 일정 몇 건'으로 줄였다(2026-12-07).
     갈래 둘: **일정**(미국 시장 주요 일정 3~5건) · **브리핑**(앱에 든 마지막 글).
   미국 일정만 담는다(국내 일정 없음). 시각은 KST.
   자료는 data/calendar.json 그대로 쓰고 새로 만들지 않는다 — 469건을 다 그리지 않고,
   분류(kind)·등급(importance)·이름(title)만 보고 큰 것만 골라 보여 준다. */
(function (w) {
  'use strict';
  var V = w.Views = w.Views || {};

  function today() {
    var d = new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function iso(d) {
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function parse(s) { var a = String(s).split('-'); return new Date(+a[0], +a[1] - 1, +a[2]); }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function fmtMD(d) { return (d.getMonth() + 1) + '월 ' + d.getDate() + '일'; }

  var KIND_TONE = {
    '연준·FOMC': '#dcb05f', '실적': '#6a9ae0', '상장·IPO': '#8FBEDC',
    '지표': '#43b795', '휴장·시간': '#949fb1'
  };
  var DOW = ['일', '월', '화', '수', '목', '금', '토'];

  var cal = { data: null, err: '', pane: 0, brief: null };

  function load() {
    return Promise.all([
      fetch('data/calendar.json', { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('calendar.json ' + r.status);
        return r.json();
      }),
      fetch('data/brief.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; })
    ]).then(function (a) { cal.data = a[0]; cal.brief = a[1]; });
  }

  /* ------------------------------------------------------------ '주요' 판단 기준
   * ① kind 가 '연준·FOMC' 인 줄은 모두 주요(FOMC 금리 결정·의사록).
   * ② kind 가 '지표' 인 줄은 importance 3 이면서 이름이 CPI·PCE·고용(Nonfarm Payrolls·Unemployment Rate·ADP)·
   *    GDP·소매판매(Retail Sales)·ISM 중 하나일 때만.
   * ③ 인물 발언(Speaks)·하위 지표(Index·Prices·New Orders)·점도표(Projection)·지역 연준 지수·다른 나라 일정은 뺀다.
   * ④ 같은 발표가 여러 이름으로 중복되면(CPI·Core CPI·CPI Index…) '갈래'로 하나만 남기고,
   *    손으로 적은 줄(출처가 나스닥 캘린더가 아닌 줄)을 쓴다.
   * ⑤ 오늘부터 7일 안에서 3건이 안 되면 그 뒤 주요 일정으로 채워 최대 5건.
   * (국내 선물옵션 만기는 자료에 없어 넣지 않았다 — 지어내지 않는다.) */
  var MAJOR = [
    ['fomc', /FOMC|Fed Interest Rate Decision|Federal Funds Rate|금리 결정|기준금리/],
    ['cpi', /(^|[^A-Za-z])(Core )?CPI([^A-Za-z]|$)|Consumer Price|소비자물가/],
    ['pce', /PCE/],
    ['jobs', /Nonfarm Payrolls|Non-Farm Payrolls|Unemployment Rate|ADP Nonfarm|Average Hourly Earnings/],
    ['gdp', /GDP/],
    ['retail', /^(Core )?Retail Sales/],
    ['ism', /^ISM /]
  ];
  var NOT_MAJOR = /Projection|Speaks|Index|Prices|New Orders|Cleveland|Real Earnings|Wholesale|Existing Home|Trade Balance|n\.s\.a|\bs\.a\b/i;

  function majorClass(e) {
    if (e.country !== '미국') return null;
    if (e.kind === '연준·FOMC') return 'fomc';
    if (e.kind !== '지표') return null;
    if ((e.importance || 1) < 3) return null;
    if (NOT_MAJOR.test(e.title)) return null;
    for (var i = 0; i < MAJOR.length; i++) if (MAJOR[i][1].test(e.title)) return MAJOR[i][0];
    return null;
  }

  function eventsOf() { return (cal.data && cal.data.events) || []; }

  function fmt(e) {
    return fmtMD(parse(e.date)) + ' (' + DOW[parse(e.date).getDay()] + ') ' + (e.time || '시간 미정');
  }

  function byTime(a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    var ta = a.time || '99:99', tb = b.time || '99:99';
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  }

  function majors() {
    var list = eventsOf().filter(function (e) { return e.date >= today(); }).sort(byTime);
    var picked = {};
    list.forEach(function (e) {
      var c = majorClass(e);
      if (!c) return;
      var curated = !!(e.source && e.source.indexOf('나스닥') !== 0);
      var cur = picked[c];
      if (!cur) { picked[c] = { e: e, curated: curated }; return; }
      if (curated && !cur.curated) picked[c] = { e: e, curated: true };
    });
    var out = Object.keys(picked).map(function (c) { return picked[c].e; });
    out.sort(byTime);
    return out;
  }

  /* 이번 주(오늘~7일) 안의 주요 일정. 3건이 안 되면 그 뒤 일정으로 채운다. */
  function shownMajors() {
    var all = majors();
    var end = iso(addDays(parse(today()), 7));
    var week = all.filter(function (e) { return e.date <= end; });
    if (week.length < 3) return all.slice(0, 3);
    return week.slice(0, 5);
  }

  function build(view) {
    var h = '<div class="mkt-wrap">';
    h += '<div class="mkt-tabs">' +
      '<button class="tab' + (cal.pane === 0 ? ' on' : '') + '" data-pane="0" type="button">일정</button>' +
      '<button class="tab' + (cal.pane === 1 ? ' on' : '') + '" data-pane="1" type="button">브리핑</button></div>';
    h += (cal.pane === 0 ? calHtml() : briefHtml());
    h += '</div>';
    view.innerHTML = h;
    view.querySelectorAll('[data-pane]').forEach(function (b) {
      b.addEventListener('click', function () { cal.pane = +b.getAttribute('data-pane'); build(view); });
    });
  }

  /* ------------------------------------------------------------ 일정 (주요 3~5건) */
  function calHtml() {
    var list = shownMajors();
    var h = '<section class="hero"><div class="crumb"><a href="#/">홈</a> / 일정</div>' +
      '<h1>주요 일정</h1>' +
      '<p>미국 시장 일정 중 큰 것만 골라 보여 줍니다 — FOMC·CPI·고용·PCE·GDP·소매판매·ISM.</p></section>';

    h += '<section class="panel"><div class="panel-h"><h2>앞으로의 주요 일정</h2>' +
      '<span class="note">' + (cal.data ? '자료 ' + F.day(cal.data.asOf) + ' · 전체 ' + eventsOf().length + '건 중 ' + list.length + '건' : '') + '</span></div>';

    if (!list.length) {
      h += '<div class="empty">앞으로 잡힌 주요 일정이 자료에 없습니다.</div>';
    } else {
      list.forEach(function (e) {
        var tone = KIND_TONE[e.kind] || '#949fb1';
        h += '<div class="mev">' +
          '<span class="d">' + esc(fmt(e)) + '</span>' +
          '<span class="n">' + esc(e.title) + '</span>' +
          '<span class="k" style="border-color:' + tone + ';color:' + tone + '">' +
            esc(e.kind === '휴장·시간' ? '시간' : e.kind) + '</span></div>';
      });
    }

    h += '<div class="pill-row" style="margin-top:10px"><a class="chip" href="#/market">증시</a>' +
      '<a class="chip" href="#/gauge">매수 지표</a></div>';
    h += '<div class="note">' + esc(cal.data ? (cal.data.note || '') : '') +
      ' 출처 · ' + esc((cal.data && (cal.data.sources || []).join(' · ')) || '') + '.</div>';
    h += '</section>';
    return h;
  }

  /* ------------------------------------------------------------ 브리핑 */
  function briefHtml() {
    var b = cal.brief;
    var h = '<section class="panel"><div class="card-h"><h2>브리핑</h2><span class="right">' +
      '<span class="src">' + (b ? '갱신 ' + esc((b.updated || '').replace('T', ' ').slice(0, 16)) + ' · 내장 자료' : '자료 없음') +
      '</span></span></div>';
    if (!b || !(b.items || []).length) {
      h += '<div class="empty">브리핑 자료가 없습니다.</div></section>';
      return h;
    }
    b.items.forEach(function (it) {
      h += '<article class="block" style="margin-bottom:12px">';
      if (it.title) h += '<h3 style="margin:0 0 6px;font-size:15px">' + esc(it.title) + '</h3>';
      if (it.body) h += '<div style="white-space:pre-line;font-size:13.5px;line-height:1.65">' + esc(it.body) + '</div>';
      if (it.tags && it.tags.length) {
        h += '<div class="pill-row" style="margin-top:8px">' + it.tags.slice(0, 6).map(function (t) {
          return '<span class="chip" style="cursor:default">' + esc(t) + '</span>';
        }).join('') + '</div>';
      }
      h += '</article>';
    });
    h += '<div class="note">글은 받은 그대로 보여 줍니다(요약·재작성 없음). 원본 앱은 하루 두 번 원격에서 받아 오고, 웹은 마지막으로 받은 글을 정적 파일(data/brief.json)로 둡니다.</div></section>';
    return h;
  }

  V.calendar = function (view) {
    if (!cal.data && !cal.err) {
      view.innerHTML = '<div class="loading">일정 자료를 불러오는 중…</div>';
      load().then(function () { build(view); }).catch(function (e) {
        cal.err = String((e && e.message) || e);
        view.innerHTML = '<div class="empty">일정 자료(data/calendar.json)를 불러오지 못했습니다.<br>' +
          '<span class="small">' + esc(cal.err) + '</span></div>';
      });
      return;
    }
    build(view);
  };
})(window);
