/* 라우터와 시작 */
(function (w) {
  'use strict';

  /* 상단 탭 — 확정된 여섯 개, 이 순서 그대로.
     (일정·도구 화면은 #/calendar · #/tools 로 열린다. 상단 탭에는 넣지 않는다.) */
  var NAV = [
    { href: '#/', label: '홈', key: 'home' },
    { href: '#/market', label: '증시', key: 'market' },
    { href: '#/gauge', label: '매수 지표', key: 'gauge' },
    { href: '#/rebalance', label: '리밸런싱', key: 'rebalance' },
    { href: '#/journal', label: '기록', key: 'journal' },
    { href: '#/readings', label: '글', key: 'readings' }
  ];

  function buildNav() {
    var nav = document.getElementById('nav');
    nav.innerHTML = NAV.map(function (n) {
      return '<a href="' + n.href + '" data-key="' + n.key + '">' + n.label + '</a>';
    }).join('');
    placeNav();
  }

  /* 머리말 메뉴 ↔ 하단 고정 탭 바 — 폰(≤680px)에서만 아래로 옮긴다(2026-12-07 무아 님).
     메뉴를 복제하지 않고 같은 #nav 요소를 옮기므로 해시 라우팅과 활성 표시가 그대로다.
     (머리말 .topbar 에는 backdrop-filter 가 걸려 있어, fixed 자식을 그 안에 두면 화면이 아니라
      머리말 기준으로 놓인다. 그래서 바깥 #tabbar 로 옮겨 붙인다.) */
  var NAV_MQ = '(max-width: 680px)';
  function placeNav() {
    var nav = document.getElementById('nav');
    var bar = document.getElementById('tabbar');
    var head = document.querySelector('.topbar-in');
    if (!nav || !bar || !head) return;
    var mobile = !!(w.matchMedia && w.matchMedia(NAV_MQ).matches);
    if (mobile) {
      if (nav.parentNode !== bar) bar.appendChild(nav);
      bar.hidden = false;
    } else {
      if (nav.parentNode !== head) {
        var anchor = head.querySelector('#authBtn') || head.querySelector('#installBtn');
        head.insertBefore(nav, anchor || null);
      }
      bar.hidden = true;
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

  /* 개인 데이터가 들어가는 화면(기록·리밸런싱) — 로그인한 본인에게만 그린다(2026-12-06 무아 님).
     로그인 서버(auth-config)가 비어 있으면 로그인 자체가 불가능하므로 예전처럼 연다. */
  var GATED = { journal: 1, rebalance: 1 };
  function authConfigured() { return !!(w.Auth && w.Auth.configured && w.Auth.configured()); }
  function signedIn() { return !authConfigured() || !!(w.Auth && w.Auth.signedIn && w.Auth.signedIn()); }
  function authPending() { return !!(w.Auth && w.Auth.booted && !w.Auth.booted()); }

  function render(scroll) {
    var parsed = parse();
    var parts = parsed.parts;
    var host = document.getElementById('view');

    /* 이전 화면에 붙은 이벤트를 확실히 떼기 위해 노드를 새로 만든다 */
    var fresh = host.cloneNode(false);
    host.parentNode.replaceChild(fresh, host);
    host = fresh;

    var key = activeKey(parsed.path);
    els('#nav a', document).forEach(function (a) {
      a.classList.toggle('on', a.getAttribute('data-key') === key);
    });

    /* 옛 주소 → 새 자리. 기록을 남기지 않는다(뒤로 가기가 막다른 곳으로 가지 않게) */
    if (parts[0] === 'crash') {
      location.replace('#/gauge/crash' + (parts[1] ? '/' + parts[1] : ''));
      return;
    }
    if (parts[0] === 'verify') {
      location.replace('#/journal/verify');
      return;
    }

    try {
      if (GATED[parts[0]]) {
        if (authPending()) {
          /* 처음 세션 확인이 끝나기 전 — 로그인한 사람에게 로그인 안내가 잠깐 비치지 않게 */
          host.innerHTML = '<div class="empty" style="padding:50px 10px">로그인 상태를 확인하는 중…</div>';
          if (scroll && lastPath !== parsed.path) window.scrollTo(0, 0);
          lastPath = parsed.path;
          return;
        }
        if (!signedIn()) {
          Views.loginGate(host, parts[0]);
          if (scroll && lastPath !== parsed.path) window.scrollTo(0, 0);
          lastPath = parsed.path;
          return;
        }
      }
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
  /* 입력칸에 포커스가 있는 동안(모바일 키보드가 올라온 순간 포함)에는 다시 그리지 않는다 —
     다시 그리면 input DOM 이 갈아 끼워져 포커스와 키보드가 사라진다(2026-12-05 지적). */
  function editingInView() {
    var a = document.activeElement;
    var v = document.getElementById('view');
    if (!a || !v || !v.contains(a)) return false;
    var tag = String(a.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || a.isContentEditable === true;
  }
  w.addEventListener('resize', function () {
    clearTimeout(rzTimer);
    rzTimer = setTimeout(function () {
      if (!Data.ready || editingInView()) return;
      render(false);
    }, 220);
  });

  function boot() {
    buildNav();
    /* 창 폭이 경계(680px)를 넘나들면 메뉴 자리를 다시 잡는다 */
    if (w.matchMedia) {
      var mq = w.matchMedia(NAV_MQ);
      if (mq.addEventListener) mq.addEventListener('change', placeNav);
      else if (mq.addListener) mq.addListener(placeNav);
    }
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
        /* 로그인·로그아웃·동기화로 개인 화면 조건이 바뀌면 지금 화면을 다시 그린다 */
        document.addEventListener('auth:change', function () {
          if (!Data.ready || editingInView()) return;
          render(false);
        });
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
