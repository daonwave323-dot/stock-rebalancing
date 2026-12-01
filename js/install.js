/* 홈 화면에 추가(설치형 앱) — 상단 머리말의 '📲 홈 화면 추가' 버튼 하나로 끝난다.
 *
 * · 안드로이드 크롬·엣지 등이 설치 창(beforeinstallprompt)을 주면 그 창을 그대로 띄운다.
 * · 아이폰 사파리는 그 창이 없어서, 쉬운 한국어 3단계 안내를 띄운다(공유 → 홈 화면에 추가 → 추가).
 * · 이미 홈 화면에서 앱처럼 열려 있으면(standalone) 버튼을 숨긴다.
 * · 서비스 워커(sw.js)는 캐시 없이 네트워크로 넘기는 최소 하나만 등록한다 — 시세가 5분마다 바뀌므로 캐시를 끼우지 않는다.
 */
(function (w) {
  'use strict';

  var deferred = null;    /* beforeinstallprompt 이벤트 — 버튼을 누를 때 prompt() 로 띄운다 */
  var btn = null;

  function isStandalone() {
    try {
      if (w.matchMedia && w.matchMedia('(display-mode: standalone)').matches) return true;
    } catch (e) {}
    return w.navigator.standalone === true;   /* 아이폰 사파리 */
  }

  function platform() {
    var ua = w.navigator.userAgent || '';
    var iOS = /iPad|iPhone|iPod/.test(ua) ||
      (w.navigator.platform === 'MacIntel' && (w.navigator.maxTouchPoints || 0) > 1);  /* 맥으로 위장한 아이패드 */
    if (iOS) return 'ios';
    if (/Android/i.test(ua)) return 'android';
    return 'desktop';
  }

  function say(msg) {
    if (typeof w.toast === 'function') w.toast(msg);
  }

  /* ---------------------------------------------------------------- 버튼 */

  function hideBtn() {
    if (btn) btn.hidden = true;
  }

  function markInstalled() {
    document.documentElement.classList.add('app-installed');
    if (!btn) return;
    btn.classList.add('is-on');
    btn.disabled = true;
    btn.hidden = false;
    var tx = btn.querySelector('.ib-tx');
    if (tx) tx.textContent = '설치됨';
    var ic = btn.querySelector('.ib-ic');
    if (ic) ic.textContent = '✓';
    btn.setAttribute('aria-label', '홈 화면에 이미 추가되었습니다');
  }

  function mount() {
    if (document.getElementById('installBtn')) { btn = document.getElementById('installBtn'); return; }
    var bar = document.querySelector('.topbar-in');
    if (!bar) return;
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'installBtn';
    btn.className = 'btn ghost sm install-btn';
    btn.hidden = true;   /* 설치가 가능한 환경인지 확인한 뒤 보인다 */
    btn.innerHTML = '<span class="ib-ic" aria-hidden="true">📲</span><span class="ib-tx">홈 화면 추가</span>';
    btn.addEventListener('click', onClick);
    bar.appendChild(btn);

    if (isStandalone()) {
      document.documentElement.classList.add('app-installed');
      hideBtn();
    } else {
      btn.hidden = false;   /* 설치 창을 주지 않는 브라우저에서도 3단계 안내는 보여 줄 수 있다 */
    }

    /* 홈 탭의 '📲 홈 화면에 추가' 줄 — 화면을 다시 그려도 살아 있게 문서 한 곳에서 받는다 */
    document.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-install-open]') : null;
      if (!t || t.disabled) return;
      e.preventDefault();
      onClick();
    });
  }

  function onClick() {
    if (deferred) {
      var d = deferred;
      deferred = null;
      try { d.prompt(); } catch (e) {}
      var done = function (res) {
        if (res && res.outcome === 'accepted') {
          say('홈 화면에 추가했습니다.');
          markInstalled();
        } else {
          say('설치를 취소했습니다. 언제든 다시 누를 수 있어요.');
        }
      };
      if (d.userChoice && d.userChoice.then) d.userChoice.then(done, done);
      else done(null);
      return;
    }
    openGuide();
  }

  /* ---------------------------------------------------------------- 3단계 안내 */

  var STEPS = {
    ios: {
      lead: '아이폰·아이패드는 사파리의 공유 버튼으로 추가합니다. 세 번이면 끝납니다.',
      items: [
        ['공유 버튼(□↑) 누르기', '화면 아래 가운데(버전에 따라 위쪽)에 있는 공유 버튼을 누릅니다.'],
        ['\'홈 화면에 추가\' 고르기', '펼쳐진 목록을 조금 내리면 나옵니다.'],
        ['오른쪽 위 \'추가\' 누르기', '홈 화면에 앱 아이콘이 생기고, 주소창 없이 열립니다.']
      ],
      foot: '사파리가 아니라면 이 브라우저에서 사파리로 한 번 열어 주세요.'
    },
    android: {
      lead: '안드로이드 크롬은 오른쪽 위 메뉴에서 추가합니다.',
      items: [
        ['오른쪽 위 ⋮ 메뉴 누르기', '주소창 오른쪽의 점 세 개 버튼입니다.'],
        ['\'앱 설치\' 또는 \'홈 화면에 추가\' 고르기', '크롬 버전에 따라 이름이 다릅니다.'],
        ['\'설치\' 누르기', '홈 화면에 앱 아이콘이 생깁니다.']
      ],
      foot: '설치 창이 떴다면 그 창에서 바로 설치할 수 있습니다.'
    },
    desktop: {
      lead: 'PC 브라우저에서는 주소창 쪽 설치 버튼으로 추가합니다.',
      items: [
        ['주소창 오른쪽 설치 아이콘(⤓) 누르기', '없으면 오른쪽 위 ⋮ 메뉴를 엽니다.'],
        ['\'앱 설치\' 또는 \'저장 및 공유 → 바로가기 만들기\' 고르기', '브라우저마다 이름이 조금 다릅니다.'],
        ['\'설치\' 누르기', '바탕화면·시작 메뉴에 앱처럼 생깁니다.']
      ],
      foot: '아이폰·안드로이드 폰에서도 같은 사이트를 열어 홈 화면에 추가할 수 있습니다.'
    }
  };

  var MODAL = null;
  var lastFocus = null;

  function closeGuide() {
    if (!MODAL) return;
    MODAL.parentNode.removeChild(MODAL);
    MODAL = null;
    document.removeEventListener('keydown', onKey);
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) {} }
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); closeGuide(); }
  }

  function openGuide() {
    closeGuide();
    var p = platform();
    var g = STEPS[p] || STEPS.desktop;
    var steps = g.items.map(function (it, i) {
      return '<li><span class="im-n" aria-hidden="true">' + (i + 1) + '</span>' +
        '<div class="im-st"><b>' + esc(it[0]) + '</b><p>' + esc(it[1]) + '</p></div></li>';
    }).join('');

    var box = document.createElement('div');
    box.className = 'im-wrap';
    box.id = 'installModal';
    box.innerHTML =
      '<div class="im-box" role="dialog" aria-modal="true" aria-labelledby="imTitle">' +
        '<button class="im-x" type="button" aria-label="닫기">✕</button>' +
        '<h3 id="imTitle">📲 홈 화면에 추가</h3>' +
        '<p class="im-lead">' + esc(g.lead) + '</p>' +
        '<ol class="im-steps">' + steps + '</ol>' +
        '<p class="im-foot">' + esc(g.foot) + ' 추가하면 주소창 없는 앱 화면으로 열리고, 아이콘은 홈 화면에 생깁니다.</p>' +
        '<div class="im-actions"><button class="btn primary" type="button" id="imClose">알겠어요</button></div>' +
      '</div>';
    document.body.appendChild(box);
    MODAL = box;
    lastFocus = document.activeElement;

    box.addEventListener('click', function (e) {
      if (e.target === box) closeGuide();
    });
    box.querySelector('.im-x').addEventListener('click', closeGuide);
    box.querySelector('#imClose').addEventListener('click', closeGuide);
    document.addEventListener('keydown', onKey);
    var ok = box.querySelector('#imClose');
    if (ok && ok.focus) { try { ok.focus(); } catch (e) {} }
  }

  /* ---------------------------------------------------------------- 시작 */

  w.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    if (btn && !btn.classList.contains('is-on')) btn.hidden = false;
  });

  w.addEventListener('appinstalled', function () {
    deferred = null;
    markInstalled();
    say('홈 화면에 추가했습니다.');
  });

  function start() {
    mount();
    /* 설치형으로 열리려면 서비스 워커 하나가 있어야 한다(안드로이드 크롬 설치 창 조건) */
    if ('serviceWorker' in w.navigator) {
      var https = w.location.protocol === 'https:' ||
        /^(localhost|127\.0\.0\.1|\[::1\])$/.test(w.location.hostname);
      if (https) {
        try {
          w.navigator.serviceWorker.register('sw.js').catch(function () {});
        } catch (e) {}
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();

  /* 화면에서 직접 부를 수 있게 (설정 화면·안내 링크에서) */
  w.InstallApp = { show: openGuide, available: function () { return !!deferred; } };
})(window);
