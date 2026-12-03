/* 소셜 로그인·클라우드 동기화 설정 — 2026-12-03
 *
 * 지금은 supabaseUrl / supabaseAnonKey 가 비어 있다. 그동안 로그인 버튼을 누르면
 * '아직 서버가 연결되지 않았다'는 안내만 띄우고, 가짜 로그인은 절대 하지 않는다.
 * 여섯 탭·계산기·매매일지는 로그인 없이 그대로 돈다.
 *
 * 값을 넣는 두 가지 방법
 *  1) 이 파일의 supabaseUrl / supabaseAnonKey 에 값을 적고 커밋한다(사이트 전체에 적용).
 *  2) 브라우저에서 파일 수정 없이 시험할 때 — 콘솔에 한 줄:
 *     localStorage.setItem('stockrebal.authCfg', JSON.stringify({
 *       supabaseUrl: 'https://abcd1234.supabase.co',
 *       supabaseAnonKey: 'eyJhbGciOi...'
 *     }))
 *     지우기: localStorage.removeItem('stockrebal.authCfg')  ← 이 값이 파일보다 우선한다.
 *
 * 서버 쪽 준비물(한 번)
 *  · docs/supabase-schema.sql 을 Supabase SQL Editor 에 붙여넣고 실행 → user_state 표 + RLS
 *  · Authentication → Providers 에서 Google·Kakao 켜기
 *  · Authentication → URL Configuration → Redirect URLs 에 이 사이트 주소
 *    https://daonwave323-dot.github.io/stock-rebalancing/ 를 넣는다
 *  · 네이버는 Supabase 기본 제공 provider 가 아니다. 네이버 개발자센터 앱을 만들어
 *    OAuth 시작 주소(엣지 함수 등)를 만들고 그 주소를 naverAuthUrl 에 넣는다.
 *    비어 있으면 네이버 버튼은 '아직 연결되지 않았다'는 안내만 띄운다.
 *
 * anonKey 는 브라우저에 공개되는 키다(권한은 RLS 가 정한다). service_role 키는 절대 넣지 않는다.
 */
(function (w) {
  'use strict';

  var DEFAULTS = {
    supabaseUrl: '',          /* 예: https://abcd1234.supabase.co */
    supabaseAnonKey: '',      /* Supabase 프로젝트의 anon public 키 */
    naverAuthUrl: '',         /* 예: https://abcd1234.supabase.co/functions/v1/naver-auth?redirect={redirect} */
    table: 'user_state',      /* 동기화 표 이름 (docs/supabase-schema.sql) */
    syncPrefix: 'stockrebal.',
    /* 기기 안에만 두어야 하는 열쇠 — 서버로 올리지 않는다 */
    skipKeys: ['ghToken', 'ghLast', 'authCfg', 'auth.meta', 'auth.lastSync'],
    maxValueBytes: 262144,    /* 한 항목 256KB 넘으면 건너뛴다(글 본문 같은 큰 값 보호) */
    autoSync: true,           /* 로그인 뒤 주기적으로 위·아래를 맞춘다 */
    autoSyncMs: 180000,       /* 3분 */
    libUrl: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js',
    redirectTo: '',           /* 비우면 지금 페이지(index.html)로 돌아온다 */
    modalNote: ''             /* 운영 중 안내 문구를 잠깐 넣고 싶을 때 */
  };

  /* 파일에 적은 값 — 위 DEFAULTS 위에 덮인다 */
  w.AUTH_CONFIG = Object.assign({
    supabaseUrl: 'https://dmbiejtdujdsmuffmpko.supabase.co',
    supabaseAnonKey: 'sb_publishable_KNRmQiiU7SDPjNOWq7MfqQ_W6O1pwVB',
    naverAuthUrl: 'https://dmbiejtdujdsmuffmpko.supabase.co/functions/v1/naver-auth?redirect={redirect}'
  }, w.AUTH_CONFIG || {});

  var OVERRIDE_KEY = 'stockrebal.authCfg';

  function assign(dst, src) {
    if (!src) return dst;
    for (var k in src) {
      if (Object.prototype.hasOwnProperty.call(src, k) && src[k] !== undefined) dst[k] = src[k];
    }
    return dst;
  }

  function readOverride() {
    try {
      var raw = w.localStorage.getItem(OVERRIDE_KEY);
      if (!raw) return {};
      var o = JSON.parse(raw);
      return (o && typeof o === 'object') ? o : {};
    } catch (e) { return {}; }
  }

  /* 우선순위: 기본값 < js/auth-config.js 의 window.AUTH_CONFIG < localStorage 덮어쓰기 */
  function get() {
    var o = assign(assign({}, DEFAULTS), w.AUTH_CONFIG);
    return assign(o, readOverride());
  }

  function trimmed(s) { return String(s == null ? '' : s).trim(); }

  /* 서버 주소와 공개 키가 둘 다 있어야 '연결됨'이다 */
  function isReady(cfg) {
    var c = cfg || get();
    var url = trimmed(c.supabaseUrl);
    var key = trimmed(c.supabaseAnonKey);
    return /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.supabase\.(co|in)$/i.test(url) && key.length >= 20;
  }

  function isNaverReady(cfg) {
    var c = cfg || get();
    return !!trimmed(c.naverAuthUrl);
  }

  /* 시험용으로 값을 넣고/지운다 — 콘솔이나 설정 화면에서 부른다 */
  function set(cfg) {
    var cur = readOverride();
    assign(cur, cfg || {});
    try { w.localStorage.setItem(OVERRIDE_KEY, JSON.stringify(cur)); } catch (e) {}
    return get();
  }

  function clear() {
    try { w.localStorage.removeItem(OVERRIDE_KEY); } catch (e) {}
    return get();
  }

  w.AuthConfig = {
    get: get,
    set: set,
    clear: clear,
    isReady: isReady,
    isNaverReady: isNaverReady,
    overrideKey: OVERRIDE_KEY,
    defaults: DEFAULTS
  };
})(window);
