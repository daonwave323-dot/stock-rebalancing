/* 라우터와 시작 */
(function (w) {
  'use strict';

  /* 탭 — 확정된 다섯 개, 이 순서 그대로(2026-12-07 글 탭을 뺐다).
     이 한 목록을 위 탭(.nav, 넓은 화면)과 아래 탭바(.tabbar, 768px 이하)가 함께 쓴다.
     short = 폰 아래 탭바에 쓰는 짧은 이름, icon = 그 위 작은 그림.
     (일정·도구 화면은 #/calendar · #/tools 로 열린다. 탭에는 넣지 않는다.) */
  var IC = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10.6 12 4.2l8 6.4"/><path d="M6.6 9.4V19.4h10.8V9.4"/><path d="M10.4 19.4v-4.6h3.2v4.6"/></svg>',
    market: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4.5V19.5h16"/><path d="M7.2 15.4l3.6-4.2 3 2.6L18.6 7"/><path d="M18.6 7h-3.2"/></svg>',
    gauge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4.4 17a7.8 7.8 0 1 1 15.2 0"/><path d="M12 17l4.2-5.2"/><circle cx="12" cy="17" r="1.3"/></svg>',
    rebalance: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7.6h13.4"/><path d="M14.6 4.8l2.8 2.8-2.8 2.8"/><path d="M20 16.4H6.6"/><path d="M9.4 13.6 6.6 16.4l2.8 2.8"/></svg>',
    journal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3.8h9.6a1 1 0 0 1 1 1v15.4H8a1 1 0 0 1-1-1z"/><path d="M4.6 17.8h2.6"/><path d="M9.6 8h5.4M9.6 11.6h5.4"/></svg>'
  };

  var NAV = [
    { href: '#/', label: '홈', short: '홈', key: 'home', icon: IC.home },
    { href: '#/market', label: '증시', short: '증시', key: 'market', icon: IC.market },
    { href: '#/gauge', label: '매수 지표', short: '지표', key: 'gauge', icon: IC.gauge },
    { href: '#/rebalance', label: '리밸런싱', short: '리밸런싱', key: 'rebalance', icon: IC.rebalance },
    { href: '#/journal', label: '기록', short: '기록', key: 'journal', icon: IC.journal }
  ];

  function buildNav() {
    var nav = document.getElementById('nav');
    nav.innerHTML = NAV.map(function (n) {
      return '<a href="' + n.href + '" data-key="' + n.key + '">' + n.label + '</a>';
    }).join('');
    /* 아래 탭바 — 같은 목록으로 그린다(따로 둔 목록을 만들지 않는다). 폰에서만 보인다. */
    var bar = document.getElementById('tabbar');
    if (bar) {
      bar.innerHTML = NAV.map(function (n) {
        return '<a href="' + n.href + '" data-key="' + n.key + '">' +
          '<span class="tb-ic" aria-hidden="true">' + n.icon + '</span>' +
          '<span class="tb-tx">' + n.short + '</span></a>';
      }).join('');
    }
  }

  function activeKey(path) {
    if (path === '' || path === '/') return 'home';
    if (path.indexOf('/score') === 0) return 'home';
    if (path.indexOf('/market') === 0) return 'market';
    if (path.indexOf('/gauge') === 0) return 'gauge';
    if (path.indexOf('/crash') === 0) return 'gauge';      /* 옛 경로 — 매수 지표 안 폭락 섹션 */
    if (path.indexOf('/calendar') === 0) return 'calendar';
    if (path.indexOf('/tools') === 0) return 'tools';
    if (path.indexOf('/rebalance') === 0) return 'rebalance';
    if (path.indexOf('/journal') === 0) return 'journal';
    if (path.indexOf('/verify') === 0) return 'journal';   /* 옛 경로 — 기록 안 검증 섹션 */
    if (path.indexOf('/read') === 0) return 'readings';
    return '';
  }

  function parse() {
    var raw = location.hash.replace(/^#/, '');
    var parts = raw.split('/').filter(function (x) { return x !== ''; });
    return { parts: parts, path: '/' + parts.join('/') };
  }

  /* 화면에 처음 들어갈 때만 받는 스크립트 — 첫 화면을 가볍게 둔다 */
  function ensureScripts(list) {
    return Promise.all(list.map(function (src) {
      if (document.querySelector('script[data-lazy="' + src + '"]')) return Promise.resolve();
      return new Promise(function (res) {
        var el = document.createElement('script');
        el.src = src; el.setAttribute('data-lazy', src);
        el.onload = res; el.onerror = res;
        document.body.appendChild(el);
      });
    }));
  }

  var lastPath = null;

  function render(scroll) {
    var parsed = parse();
    var parts = parsed.parts;
    var host = document.getElementById('view');

    /* 이전 화면에 붙은 이벤트를 확실히 떼기 위해 노드를 새로 만든다 */
    var fresh = host.cloneNode(false);
    host.parentNode.replaceChild(fresh, host);
    host = fresh;

    var key = activeKey(parsed.path);
    els('#nav a, #tabbar a', document).forEach(function (a) {
      var on = a.getAttribute('data-key') === key;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });

    /* 옛 주소 → 새 자리. 기록을 남기지 않는다(뒤로 가기가 막다른 곳으로 가지 않게) */
    if (parts[0] === 'crash') {
      location.replace('#/gauge/crash' + (parts[1] ? '/' + parts[1] : ''));
      return;
    }
    if (parts[0] === 'verify') {
      /* 검증 섹션을 화면에서 뺐다(2026-12-07) — 옛 주소는 기록으로 보낸다. */
      location.replace('#/journal');
      return;
    }

    try {
      if (parts.length === 0) Views.home(host);
      else if (parts[0] === 'score') Views.score(host, parts[1]);
      else if (parts[0] === 'market') {
        if (typeof Views.market === 'function') Views.market(host, parts.slice(1));
        else host.innerHTML = '<section class="hero"><div class="crumb"><a href="#/">홈</a> / 증시</div>' +
          '<h1>증시</h1><p>지수·관심 종목·마켓맵·순위 화면을 옮겨 오는 중입니다. 자료가 준비되면 이 자리에 열립니다.</p></section>';
      }
      else if (parts[0] === 'calendar' && typeof Views.calendar === 'function') Views.calendar(host);
      else if (parts[0] === 'tools' && typeof Views.tools === 'function') Views.tools(host, parts);
      else if (parts[0] === 'gauge') {
        var detailId = parts[1] === 'crash' ? parts[2] : null;
        var path = parsed.path;
        Data.loadGauge().then(function () {
          if (parse().path !== path) return;
          Views.gauge(fresh, detailId || null);
        }).catch(function (e) {
          fresh.innerHTML = '<div class="empty" style="padding:50px 10px">매수 지표 자료를 불러오지 못했습니다.<br>' +
            '<span class="small">' + esc(String(e && e.message || e)) + '</span></div>';
          if (w.console) console.error(e);
        });
      }
      else if (parts[0] === 'rebalance') Views.rebalance(host);
      else if (parts[0] === 'journal') Views.journal(host, parts[1]);
      else if ((parts[0] === 'readings' || parts[0] === 'note') && !w.PostStore) {
        /* 글 화면 코드는 그 탭에 처음 들어갈 때 받는다 */
        var want = parsed.path;
        ensureScripts(['js/content.js', 'js/poststore-api.js']).then(function () { if (parse().path === want) render(false); });
      }
      else if (parts[0] === 'readings') Views.readings(host);
      else if (parts[0] === 'read') Views.article(host, parts[1]);
      else if (parts[0] === 'note') Views.note(host, parts[1]);
      else Views.notFound(host);
    } catch (e) {
      host.innerHTML = '<div class="empty">화면을 그리지 못했습니다.<br><span class="small">' +
        String(e && e.message || e) + '</span></div>';
      if (w.console) console.error(e);
    }

    if (scroll && lastPath !== parsed.path) window.scrollTo(0, 0);
    lastPath = parsed.path;
  }

  function route() {
    if (!Data.ready) return;
    render(true);
  }

  var rzTimer = null;
  w.addEventListener('resize', function () {
    clearTimeout(rzTimer);
    rzTimer = setTimeout(function () { if (Data.ready) render(false); }, 220);
  });

  function boot() {
    buildNav();
    bindModal();
    Data.load().then(function () {
      var f = document.getElementById('foot-asof');
      if (f) f.textContent = '점수 ' + F.day(Data.asOf()) + ' · 지수 ' + F.day(Data.now().as_of) + ' 종가 · 지연 데이터';
      /* 실시간(live.json)만 먼저 읽는다. 매수 지표 자료(gauge.json)는 그 탭을 열 때 받는다. */
      var pre = [];
      if (Data.loadLive) pre.push(Data.loadLive());
      return Promise.all(pre).then(function () {
        route();
        w.addEventListener('hashchange', route);
      });
    }).catch(function (e) {
      document.getElementById('view').innerHTML =
        '<div class="empty" style="padding:60px 10px">자료(data/*.json)를 불러오지 못했습니다.<br>' +
        '<span class="small">' + esc(String(e && e.message || e)) + '</span><br><br>' +
        '로컬에서 열었다면 서버로 띄워 주세요 — <code>python3 -m http.server</code><br>' +
        '브라우저가 파일을 직접 읽는 것을 막습니다.</div>';
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
