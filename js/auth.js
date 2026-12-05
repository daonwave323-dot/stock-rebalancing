/* 소셜 로그인(구글·카카오·네이버) + 클라우드 동기화 — 2026-12-03
 *
 * 원칙
 *  · 로그인은 선택이다. 여섯 탭·계산기·매매일지는 로그인 없이 100% 그대로 돈다.
 *  · 서버 키(js/auth-config.js 의 supabaseUrl·supabaseAnonKey)가 비어 있으면 가짜 로그인을 하지 않고
 *    '아직 연결되지 않았다'는 안내만 띄운다.
 *  · 동기화는 stockrebal.* 저장값(포트폴리오·리밸런싱 목표·매매일지·차트 메모 등)을
 *    Supabase user_state 표에 사용자별로 올리고 내려받는다. 문서: docs/supabase-schema.sql
 *  · 깃허브 열쇠(stockrebal.ghToken) 같은 기기 전용 값은 절대 올리지 않는다.
 *
 * 화면: index.html 은 건드리지 않고 .topbar-in 에 '로그인' 버튼을 스스로 붙인다.
 */
(function (w) {
  'use strict';

  var CFG = w.AuthConfig;
  var META_KEY = 'auth.meta';        /* { key: {h:해시, t:ISO} } — 마지막으로 맞춘 값 */
  var LAST_KEY = 'auth.lastSync';
  var AUTH_STORE = 'sb-stockrebal-auth';   /* stockrebal. 접두어를 쓰지 않는다(동기화 대상 제외) */

  var client = null, clientP = null, session = null, user = null;
  var modal = null, lastFocus = null, busy = false, timer = null;
  var lastSyncAt = 0;
  /* 첫 세션 확인(boot)이 끝났는지 — 이 값이 true 가 되기 전에는 로그인 여부를 단정하지 않는다.
     개인 화면(기록·리밸런싱)은 이 확인이 끝난 뒤에만 그리고, 바뀌 때 auth:change 로 다시 그린다(2026-12-06). */
  var booted = false, bootResolve = null;
  var bootP = new Promise(function (res) { bootResolve = res; });

  /* 로그인·로그아웃·동기화로 개인 화면이 달라졌음을 화면 쪽(app.js)에 알린다. */
  function notifyChange() {
    try { document.dispatchEvent(new w.Event('auth:change')); } catch (e) {}
  }
  function finishBoot() {
    if (booted) return;
    booted = true;
    if (bootResolve) { bootResolve(true); bootResolve = null; }
    notifyChange();
  }

  function say(msg) { if (typeof w.toast === 'function') w.toast(msg); }
  function esc(s) { return typeof w.esc === 'function' ? w.esc(s) : String(s == null ? '' : s); }
  function nowIso() { return new Date().toISOString(); }
  function hash(s) {
    var h = 5381, i;
    for (i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + '-' + s.length;
  }
  function cfg() { return CFG.get(); }
  function ready() { return CFG.isReady(); }

  /* ------------------------------------------------------------------ 헤더 버튼 */

  function displayName() {
    if (!user) return '';
    var m = user.user_metadata || {};
    var n = m.name || m.full_name || m.nickname || m.preferred_username || m.user_name || '';
    if (!n && user.email) n = String(user.email).split('@')[0];
    return n || '내 계정';
  }

  function paintButton() {
    var btn = document.getElementById('authBtn');
    if (!btn) return;
    var tx = btn.querySelector('.auth-tx');
    var on = !!session;
    btn.classList.toggle('is-on', on);
    if (tx) tx.textContent = on ? displayName() : '로그인';
    btn.setAttribute('aria-label', on ? displayName() + ' 계정 · 동기화 설정' : '로그인 — 기기 간 동기화');
    btn.title = on ? displayName() : '로그인하면 폰·태블릿·PC 기록이 이어집니다';
  }

  function mountButton() {
    var bar = document.querySelector('.topbar-in');
    if (!bar) return;
    var btn = document.getElementById('authBtn');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'authBtn';
      btn.className = 'btn ghost sm auth-btn';
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.innerHTML = '<span class="auth-dot" aria-hidden="true"></span><span class="auth-tx">로그인</span>';
      btn.addEventListener('click', openModal);
    }
    if (btn.parentNode !== bar) {
      var inst = document.getElementById('installBtn');
      if (inst && inst.parentNode === bar) bar.insertBefore(btn, inst);
      else bar.appendChild(btn);
    }
    paintButton();
  }

  function watchHeader() {
    var bar = document.querySelector('.topbar-in');
    if (!bar || !w.MutationObserver) return;
    try {
      new w.MutationObserver(function () {
        if (!document.getElementById('authBtn')) mountButton();
      }).observe(bar, { childList: true });
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ Supabase */

  function loadLib() {
    var c = cfg();
    if (w.supabase && w.supabase.createClient) return Promise.resolve(w.supabase);
    if (clientP) return clientP;
    clientP = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = c.libUrl;
      s.async = true;
      s.onload = function () {
        if (w.supabase && w.supabase.createClient) res(w.supabase);
        else { clientP = null; rej(new Error('lib-empty')); }
      };
      s.onerror = function () { clientP = null; rej(new Error('lib-load')); };
      document.head.appendChild(s);
    });
    return clientP;
  }

  function initClient() {
    var c = cfg();
    if (!CFG.isReady(c)) return Promise.reject(new Error('not-configured'));
    if (client) return Promise.resolve(client);
    return loadLib().then(function (lib) {
      client = lib.createClient(String(c.supabaseUrl).trim(), String(c.supabaseAnonKey).trim(), {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storageKey: AUTH_STORE
        }
      });
      client.auth.onAuthStateChange(function (evt, sess) {
        var was = !!session;
        session = sess || null;
        user = session ? session.user : null;
        paintButton();
        if (modal) paintModal();
        if (!was && session) onSignedIn();
        if (was && !session) { stopTimer(); notifyChange(); }
        if (was !== !!session) notifyChange();
      });
      return client;
    });
  }

  function redirectUrl() {
    var c = cfg();
    if (c.redirectTo) return c.redirectTo;
    return w.location.origin + w.location.pathname;
  }

  function friendlyError(e) {
    var m = (e && (e.message || e.error_description || e.error || e.msg)) || '';
    if (m === 'not-configured') return '서버 키가 없습니다.';
    if (m === 'lib-load') return '로그인 라이브러리(Supabase JS)를 불러오지 못했습니다. 네트워크를 확인한 뒤 다시 눌러 주세요.';
    if (m === 'lib-empty') return '로그인 라이브러리를 불러왔지만 초기화하지 못했습니다. 새로고침한 뒤 다시 눌러 주세요.';
    if (m === 'sign-in-required') return '먼저 로그인해 주세요.';
    return m || '알 수 없는 오류';
  }

  /* ------------------------------------------------------------------ 로그인 시작 */

  function startLogin(provider) {
    if (busy) return;
    var c = cfg();

    /* 서버가 아직 없으면 — 가짜 로그인 없이 안내만 */
    if (!CFG.isReady(c)) { showNotice('not-configured', provider); return; }

    if (provider === 'naver' && !CFG.isNaverReady(c)) { showNotice('naver', provider); return; }

    busy = true;
    setBusy(true);
    if (provider === 'naver') {
      var url = String(c.naverAuthUrl).replace('{redirect}', encodeURIComponent(redirectUrl()));
      try {
        w.location.href = url;
      } catch (e) {
        busy = false; setBusy(false);
        showNotice('error', provider, friendlyError(e));
      }
      return;
    }

    initClient().then(function (cl) {
      return cl.auth.signInWithOAuth({
        provider: provider,
        options: { redirectTo: redirectUrl() }
      });
    }).then(function (r) {
      if (r && r.error) throw r.error;
      /* 성공하면 이 페이지를 떠나 각 사이트 로그인 화면으로 넘어간다 */
    }).catch(function (e) {
      busy = false; setBusy(false);
      showNotice('error', provider, friendlyError(e));
    });
  }

  function setBusy(on) {
    if (!modal) return;
    Array.prototype.forEach.call(modal.querySelectorAll('.am-sns'), function (b) { b.disabled = on; });
    var st = modal.querySelector('.am-status');
    if (st && on) st.textContent = '로그인 화면으로 넘어가는 중…';
  }

  function onSignedIn() {
    say(displayName() + ' 님으로 로그인했습니다.');
    notifyChange();                       /* 개인 화면을 바로 그린다 — 아래에서 기록을 맞추면 한 번 더 */
    if (cfg().autoSync) {
      both().then(function (r) {
        if (r && (r.down || r.up)) say('기록을 맞췄습니다 — 내려받기 ' + r.down + '건, 올리기 ' + r.up + '건.');
        notifyChange();
      }, function () {});
    }
    startTimer();
  }

  /* ------------------------------------------------------------------ 동기화 */

  function readMeta() {
    try { var m = w.S.get(META_KEY, {}); return (m && typeof m === 'object') ? m : {}; } catch (e) { return {}; }
  }
  function writeMeta(m) { try { w.S.set(META_KEY, m); } catch (e) {} }

  function skipped(key) {
    var c = cfg();
    return (c.skipKeys || []).indexOf(key) !== -1;
  }

  function lsKeys() {
    var c = cfg(), out = [], i, k;
    try {
      for (i = 0; i < w.localStorage.length; i++) {
        k = w.localStorage.key(i);
        if (k && k.indexOf(c.syncPrefix) === 0) out.push(k.slice(c.syncPrefix.length));
      }
    } catch (e) {}
    return out;
  }

  function readRaw(key) {
    try { return w.localStorage.getItem(cfg().syncPrefix + key); } catch (e) { return null; }
  }

  function parseVal(raw) {
    try { return JSON.parse(raw); } catch (e) { return { __raw: String(raw) }; }
  }

  function requireSession() {
    if (!session || !user) return Promise.reject(new Error('sign-in-required'));
    return initClient().then(function () { return true; });
  }

  /* 이 브라우저 → 서버. 마지막으로 맞춘 뒤 바뀐 항목만 올린다. */
  function syncUp() {
    return requireSession().then(function () {
      var c = cfg(), m = readMeta(), rows = [], hashes = {}, t = nowIso(), skipBig = [];
      lsKeys().forEach(function (key) {
        if (skipped(key)) return;
        var raw = readRaw(key);
        if (raw === null) return;
        if (raw.length > (c.maxValueBytes || 262144)) { skipBig.push(key); return; }
        var h = hash(raw);
        if (m[key] && m[key].h === h) return;           /* 지난번과 같은 값 — 올릴 필요 없음 */
        rows.push({ user_id: user.id, key: key, value: parseVal(raw), updated_at: t });
        hashes[key] = h;
      });
      if (!rows.length) {
        if (skipBig.length) say('너무 큰 항목 ' + skipBig.length + '개는 올리지 않았습니다.');
        return { up: 0, down: 0, skipped: skipBig };
      }
      return client.from(c.table || 'user_state')
        .upsert(rows, { onConflict: 'user_id,key' })
        .then(function (res) {
          if (res && res.error) throw res.error;
          var mm = readMeta();
          Object.keys(hashes).forEach(function (k) { mm[k] = { h: hashes[k], t: t }; });
          writeMeta(mm);
          markSynced();
          return { up: rows.length, down: 0, skipped: skipBig };
        });
    }).catch(function (e) {
      var m = friendlyError(e);
      say(m === '먼저 로그인해 주세요.' ? m : '올리지 못했습니다 — ' + m);
      throw e;
    });
  }

  /* 서버 → 이 브라우저. 이 브라우저에서 아직 안 건드린 항목만 덮어쓴다. */
  function syncDown(force) {
    return requireSession().then(function () {
      var c = cfg(), m = readMeta(), applied = 0, kept = 0, same = 0;
      return client.from(c.table || 'user_state')
        .select('key,value,updated_at')
        .eq('user_id', user.id)
        .then(function (res) {
          if (res && res.error) throw res.error;
          var rows = (res && res.data) || [];
          rows.forEach(function (row) {
            var key = row.key;
            if (!key || skipped(key)) return;
            var isJson = row.value !== null && typeof row.value === 'object';
            var raw = isJson ? JSON.stringify(row.value) : String(row.value);
            if (raw.length > (c.maxValueBytes || 262144)) return;
            if (!isJson) raw = JSON.stringify(raw);
            var local = readRaw(key);
            var rh = hash(raw);
            if (local !== null && hash(local) === rh) {          /* 이미 같은 값 */
              m[key] = { h: rh, t: row.updated_at || nowIso() };
              same++;
              return;
            }
            if (!force && local !== null && m[key] && m[key].h !== hash(local)) {
              /* 로그인한 뒤 이 브라우저에서 바꾼 값 — 서버 값으로 덮지 않고, 다음 올리기에서 이 값을 올린다.
                 한 번도 동기화하지 않은 항목은 서버 값을 따른다(새 기기에서 폰 기록을 이어받기 위해서). */
              kept++;
              return;
            }
            try {
              w.localStorage.setItem(c.syncPrefix + key, raw);
              m[key] = { h: rh, t: row.updated_at || nowIso() };
              applied++;
            } catch (e) { /* 저장 공간 부족 — 건너뛴다 */ }
          });
          writeMeta(m);
          if (applied) markSynced();
          return { down: applied, up: 0, kept: kept, same: same };
        });
    }).catch(function (e) {
      var msg = friendlyError(e);
      say(msg === '먼저 로그인해 주세요.' ? msg : '내려받지 못했습니다 — ' + msg);
      throw e;
    });
  }

  function both() {
    if (!session) return Promise.resolve(null);
    var r = { down: 0, up: 0 };
    return syncDown().then(function (d) {
      r.down = (d && d.down) || 0;
      return syncUp();
    }).then(function (u) {
      r.up = (u && u.up) || 0;
      if (modal) paintModal();
      return r;
    }).catch(function (e) {
      if (modal) paintModal();
      throw e;
    });
  }

  function markSynced() {
    var t = nowIso();
    lastSyncAt = Date.now();
    try { w.S.set(LAST_KEY, t); } catch (e) {}
    var el = modal && modal.querySelector('#amSyncLast');
    if (el) el.textContent = '마지막 동기화 — ' + fmtWhen(t);
  }

  function fmtWhen(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function startTimer() {
    if (!cfg().autoSync) return;
    stopTimer();
    timer = setInterval(function () {
      if (!session || document.visibilityState === 'hidden') return;
      both().catch(function () {});
    }, Math.max(60000, cfg().autoSyncMs || 180000));
  }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

  /* ------------------------------------------------------------------ 화면 */

  var ICON = {
    google: '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">' +
      '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>' +
      '<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>' +
      '<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>' +
      '<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>',
    kakao: '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">' +
      '<path fill="#191919" d="M12 3C6.48 3 2 6.52 2 10.86c0 2.77 1.86 5.2 4.66 6.64l-1.19 4.27c-.1.37.32.66.64.45l5.06-3.35c.59.08 1.19.13 1.83.13 5.52 0 10-3.52 10-7.86S17.52 3 12 3z"/></svg>',
    naver: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">' +
      '<rect width="24" height="24" rx="5" fill="#03c75a"/>' +
      '<path fill="#fff" d="M7.4 6.6h3.35l4.2 6.06V6.6h2.65v10.8h-3.35l-4.2-6.06v6.06H7.4z"/></svg>'
  };

  function signInView() {
    var h = '' +
      '<h3 id="amTitle">로그인</h3>' +
      '<p class="am-lead">폰·아이패드·PC에서 같은 차트 메모와 기록으로 이어집니다.</p>' +
      '<ul class="am-perks">' +
        '<li><span class="am-pi" aria-hidden="true">⇄</span><div><b>기기 간 동기화</b>' +
          '<p>차트 메모·리밸런싱 목표·매매 기록이 기기마다 같은 값으로 맞춰집니다.</p></div></li>' +
        '<li><span class="am-pi" aria-hidden="true">🔔</span><div><b>목표 점수 알림</b>' +
          '<p>폰에서 켠 임계 점수와 조용한 시간 설정이 PC에서도 그대로 따라옵니다.</p></div></li>' +
        '<li><span class="am-pi" aria-hidden="true">📚</span><div><b>스터디·회원 전용</b>' +
          '<p>스터디 자료와 회원에게만 열리는 글·기능을 봅니다.</p></div></li>' +
      '</ul>' +
      '<div class="am-btns">' +
        '<button class="am-sns google" type="button" data-provider="google">' + ICON.google +
          '<span>Google로 계속하기</span></button>' +
        '<button class="am-sns kakao" type="button" data-provider="kakao">' + ICON.kakao +
          '<span>카카오로 계속하기</span></button>' +
        '<button class="am-sns naver" type="button" data-provider="naver">' + ICON.naver +
          '<span>네이버로 계속하기</span></button>' +
      '</div>' +
      '<p class="am-status" role="status" aria-live="polite"></p>' +
      '<p class="am-foot">' + (ready()
        ? '로그인하지 않아도 여섯 탭과 계산기는 모두 그대로 쓸 수 있습니다. 로그인은 선택이고, 로그인 전 기록은 이 브라우저에만 저장됩니다.'
        : '로그인은 선택입니다. 로그인 전 기록은 이 브라우저에만 저장되고, 브라우저 기록을 지우면 함께 사라집니다.') + '</p>' +
      '<div class="am-idle">' + (ready() ? '' : noticeHtml('idle')) + '</div>' +
      '<div class="am-slot"></div>';
    return h;
  }

  function accountView() {
    var last = '';
    try { last = w.S.get(LAST_KEY, '') || ''; } catch (e) {}
    var email = user && user.email ? user.email : '';
    var prov = user && user.app_metadata && user.app_metadata.provider ? user.app_metadata.provider : '';
    var provName = { google: '구글', kakao: '카카오', naver: '네이버' }[prov] || prov;
    return '' +
      '<h3 id="amTitle">내 계정</h3>' +
      '<div class="am-me">' +
        '<span class="am-av" aria-hidden="true">' + esc((displayName() || '?').slice(0, 1)) + '</span>' +
        '<div><b>' + esc(displayName()) + '</b>' +
          '<span class="dim">' + (email ? esc(email) : '이메일 없음') + (provName ? ' · ' + esc(provName) + ' 로그인' : '') + '</span></div>' +
      '</div>' +
      '<div class="am-sync">' +
        '<div class="am-sync-h"><b>동기화</b><span class="badge live">켜짐</span></div>' +
        '<p class="am-sync-p">차트 메모·리밸런싱 목표·매매 기록을 서버와 맞춥니다. 깃허브 열쇠 같은 기기 전용 값은 올리지 않습니다.</p>' +
        '<div class="am-sync-btns">' +
          '<button class="btn sm" type="button" data-act="up">지금 올리기</button>' +
          '<button class="btn sm" type="button" data-act="down">지금 내려받기</button>' +
        '</div>' +
        '<p class="am-sync-last" id="amSyncLast">마지막 동기화 — ' + (last ? fmtWhen(last) : '아직') + '</p>' +
        '<div class="am-confirm" id="amConfirm" hidden>' +
          '<p>서버에 있는 기록으로 이 브라우저의 기록을 덮어씁니다. 이 브라우저에서만 바꾼 값도 서버 값으로 바뀝니다.</p>' +
          '<div class="am-confirm-btns">' +
            '<button class="btn sm danger" type="button" data-act="down-yes">덮어쓰기</button>' +
            '<button class="btn sm ghost" type="button" data-act="down-no">취소</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="am-acc"><button class="linkbtn" type="button" data-act="signout">로그아웃</button></div>' +
      '<div class="am-slot"></div>';
  }

  /* 개인 화면 잠금 안내 — 로그아웃 상태의 기록·리밸런싱 자리에 데이터 대신 한 줄과 로그인 버튼만.
     2026-12-06 무아 님 — "공개 사이트에서 개인 기록은 로그인한 본인에게만". */
  function gateHtml(msg) {
    return '<div class="auth-gate">' +
      '<p class="ag-lead">' + esc(msg) + '</p>' +
      (ready() ? '' : '<p class="ag-note">로그인 서버가 아직 연결되지 않았습니다.</p>') +
      '<div class="am-btns ag-btns">' +
        '<button class="am-sns google" type="button" data-ag-provider="google">' + ICON.google +
          '<span>Google로 계속하기</span></button>' +
        '<button class="am-sns kakao" type="button" data-ag-provider="kakao">' + ICON.kakao +
          '<span>카카오로 계속하기</span></button>' +
        '<button class="am-sns naver" type="button" data-ag-provider="naver">' + ICON.naver +
          '<span>네이버로 계속하기</span></button>' +
      '</div>' +
      '<p class="ag-note">로그인하지 않아도 홈·증시·매수 지표·글은 그대로 볼 수 있습니다.</p>' +
      '</div>';
  }

  function noticeHtml(kind, provider, detail) {
    var provName = { google: '구글', kakao: '카카오', naver: '네이버' }[provider] || '';
    if (kind === 'idle') {
      return '<div class="am-note">' +
        '<b>로그인 서버가 아직 연결되지 않았습니다.</b>' +
        '<p>지금은 로그인 없이 여섯 탭·계산기·매매일지를 모두 쓸 수 있고, 기록은 이 브라우저에만 남습니다. ' +
          '서버 주소와 공개 키를 넣으면 이 자리에서 바로 구글·카카오 로그인이 열립니다.</p>' +
        '</div>';
    }
    if (kind === 'idle-min') {
      return '<p class="am-idle-min">로그인 서버는 아직 연결되지 않았습니다. 모든 화면은 로그인 없이 그대로 쓸 수 있습니다.</p>';
    }
    if (kind === 'not-configured') {
      return '<div class="am-note" role="alert">' +
        (provName ? '<b>' + esc(provName) + ' 로그인은 아직 열리지 않았습니다 — 서버(Supabase) 키가 연결되지 않았습니다.</b>'
                  : '<b>서버(Supabase) 키가 아직 연결되지 않았습니다.</b>') +
        '<p>로그인한 것처럼 꾸미지 않습니다. 지금은 로그인 없이 여섯 탭과 계산기를 모두 쓸 수 있고, ' +
          '기록은 이 브라우저에만 저장됩니다. 서버가 연결되면 이 세 버튼이 실제 로그인으로 이어집니다.</p>' +
        '<details><summary>연결 방법 보기</summary><ol class="am-steps">' +
          '<li><code>docs/supabase-schema.sql</code>을 Supabase SQL Editor 에 붙여넣고 실행합니다.</li>' +
          '<li><code>js/auth-config.js</code>의 <code>supabaseUrl</code>·<code>supabaseAnonKey</code>를 채웁니다 ' +
            '(파일 수정 없이 <code>localStorage</code>의 <code>authCfg</code>로도 됩니다).</li>' +
          '<li>Supabase Authentication 에서 Google·Kakao 를 켜고, Redirect URLs 에 ' +
            '<code>' + esc(redirectUrl()) + '</code> 를 넣습니다. 네이버는 <code>naverAuthUrl</code>에 따로 만든 OAuth 주소를 넣습니다.</li>' +
        '</ol></details>' +
        '</div>';
    }
    if (kind === 'naver') {
      return '<div class="am-note" role="alert">' +
        '<b>네이버 로그인은 아직 연결되지 않았습니다.</b>' +
        '<p>서버는 연결되어 있지만 네이버 전용 시작 주소(<code>naverAuthUrl</code>)가 비어 있습니다. ' +
          '구글·카카오는 그대로 쓰실 수 있고, 나머지 화면도 로그인 없이 모두 됩니다.</p>' +
        '</div>';
    }
    return '<div class="am-note err" role="alert">' +
      '<b>로그인을 시작하지 못했습니다.</b>' +
      '<p>' + esc(detail || '알 수 없는 오류') + '</p>' +
      '</div>';
  }

  function showNotice(kind, provider, detail) {
    if (!modal) openModal();
    var slot = modal && modal.querySelector('.am-slot');
    if (!slot) return;
    /* 위에 떠 있던 '서버가 아직 연결되지 않았다' 줄은 접는다 — 같은 말을 두 번 하지 않는다 */
    var idleBox = modal.querySelector('.am-idle');
    if (idleBox && idleBox.innerHTML.trim()) idleBox.innerHTML = noticeHtml('idle-min');
    slot.innerHTML = noticeHtml(kind, provider, detail);
    var st = modal.querySelector('.am-status');
    if (st) st.textContent = '';
    try { slot.scrollIntoView({ block: 'nearest' }); } catch (e) {}
  }

  function paintModal() {
    if (!modal) return;
    var body = modal.querySelector('.am-body');
    if (!body) return;
    body.innerHTML = session ? accountView() : signInView();
    var first = modal.querySelector('.am-sns, [data-act]');
    if (first && first.focus) { try { first.focus(); } catch (e) {} }
  }

  function closeModal() {
    if (!modal) return;
    modal.parentNode && modal.parentNode.removeChild(modal);
    modal = null;
    document.removeEventListener('keydown', onKey);
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) {} }
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); closeModal(); }
  }

  function openModal() {
    closeModal();
    lastFocus = document.activeElement;
    modal = document.createElement('div');
    modal.className = 'am-wrap';
    modal.id = 'authModal';
    modal.innerHTML =
      '<div class="am-box" role="dialog" aria-modal="true" aria-labelledby="amTitle">' +
        '<button class="am-x" type="button" aria-label="닫기" data-act="close">✕</button>' +
        '<div class="am-body"></div>' +
      '</div>';
    document.body.appendChild(modal);

    modal.addEventListener('click', function (e) {
      if (e.target === modal) { closeModal(); return; }
      var t = e.target && e.target.closest ? e.target.closest('[data-act],[data-provider]') : null;
      if (!t) return;
      var prov = t.getAttribute('data-provider');
      if (prov) { e.preventDefault(); startLogin(prov); return; }
      var act = t.getAttribute('data-act');
      if (act === 'close') { closeModal(); return; }
      if (act === 'signout') { signOut(); return; }
      if (act === 'up') { runSync('up'); return; }
      if (act === 'down') {
        var cf = modal.querySelector('#amConfirm');
        if (cf) { cf.hidden = false; }
        return;
      }
      if (act === 'down-yes') {
        var cf2 = modal.querySelector('#amConfirm');
        if (cf2) cf2.hidden = true;
        runSync('down', true);
        return;
      }
      if (act === 'down-no') {
        var cf3 = modal.querySelector('#amConfirm');
        if (cf3) cf3.hidden = true;
        return;
      }
    });
    document.addEventListener('keydown', onKey);
    paintModal();
  }

  function runSync(which, force) {
    if (busy) return;
    busy = true;
    var el = modal && modal.querySelector('#amSyncLast');
    if (el) el.textContent = '맞추는 중…';
    var p = which === 'up' ? syncUp() : syncDown(!!force);
    p.then(function (r) {
      busy = false;
      if (which === 'up') say((r.up || 0) + '건 올렸습니다.');
      else say((r.down || 0) + '건 내려받았습니다.' + (r.kept ? ' 이 브라우저에서 바꾼 ' + r.kept + '건은 그대로 두었습니다.' : ''));
      if (modal) paintModal();
    }).catch(function () {
      busy = false;
      if (modal) paintModal();
    });
  }

  function signOut() {
    if (!client) { session = null; user = null; paintButton(); paintModal(); notifyChange(); return; }
    busy = true;
    client.auth.signOut().then(function () {
      busy = false;
      stopTimer();
      session = null; user = null;
      paintButton();
      if (modal) paintModal();
      else closeModal();
      say('로그아웃했습니다. 기록은 이 브라우저에 그대로 있습니다.');
      notifyChange();                     /* 개인 화면을 거두고 로그인 안내로 바꾼다 */
    }, function (e) {
      busy = false;
      showNotice('error', '', friendlyError(e));
    });
  }

  /* ------------------------------------------------------------------ 시작 */

  function boot() {
    mountButton();
    watchHeader();
    /* 개인 화면 잠금 안내의 로그인 버튼 — 화면이 다시 그려져도 한 번 붙은 위임으로 계속 산다. */
    document.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-ag-provider]') : null;
      if (!b) return;
      e.preventDefault();
      startLogin(b.getAttribute('data-ag-provider'));
    });
    if (!ready()) { finishBoot(); return; }
    initClient().then(function (cl) {
      return cl.auth.getSession();
    }).then(function (r) {
      if (r && r.data && r.data.session) {
        session = r.data.session;
        user = session.user;
        paintButton();
        startTimer();
        if (modal) paintModal();
      }
      finishBoot();
    }).catch(function () { finishBoot(); /* 설정이 잘못돼도 사이트는 그대로 돈다 */ });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  /* 화면·설정에서 부를 수 있게 */
  w.Auth = {
    open: openModal,
    close: closeModal,
    signIn: startLogin,
    signOut: signOut,
    up: syncUp,
    down: syncDown,
    both: both,
    user: function () { return user; },
    session: function () { return session; },
    configured: ready,
    /* 개인 화면을 그려도 되는가 — 처음 세션 확인 전에는 false(확인 중으로 둔다). */
    signedIn: function () { return !!session; },
    booted: function () { return booted; },
    whenReady: function () { return bootP; },
    gate: gateHtml,
    status: function () {
      return {
        configured: ready(),
        naver: CFG.isNaverReady(),
        signedIn: !!session,
        email: user ? user.email : '',
        lastSync: (function () { try { return w.S.get(LAST_KEY, ''); } catch (e) { return ''; } })()
      };
    }
  };
})(window);
