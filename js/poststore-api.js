/* 글 저장 — GitHub 저장소에 커밋으로 남긴다 (2026-11-29).
 *
 * 저장 위치: daonwave323-dot/stock-rebalancing 의 data/posts.json (글 배열 하나).
 * 화면(content.js)은 list / save / remove 를 Promise 로 부른다. 글을 쓸 때마다
 * 저장소에 커밋이 생기고, GitHub Pages 가 1분쯤 뒤 사이트에 반영한다.
 *
 * 열쇠(GitHub fine-grained token)는 **이 브라우저 저장소(stockrebal.ghToken)에만** 둔다.
 * 사이트 코드·커밋·주소·콘솔 어디에도 남기지 않는다. save() 등이 실패하면 조용히 넘어가지 않고
 * 한국말 오류를 던진다 — 화면은 그 문구를 그대로 보여 준다.
 */
(function (w) {
  'use strict';

  var OWNER = 'daonwave323-dot';
  var REPO = 'stock-rebalancing';
  var FILE = 'data/posts.json';
  var API = 'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + FILE;
  var REPO_API = 'https://api.github.com/repos/' + OWNER + '/' + REPO;
  var TKEY = 'ghToken';      /* 이 브라우저의 열쇠 (S 가 stockrebal. 를 붙인다) */
  var LKEY = 'ghLast';       /* 마지막 '연결 확인' 결과 */
  var LIMIT_CHARS = 900000;  /* posts.json 한 파일 상한(약 90만 자) */
  var LIMIT_ONE = 250000;    /* 글 한 건 상한 — 큰 PDF·이미지는 깃허브 저장에서 건너뛴다 */

  function store() {
    return w.S || {
      get: function () { return null; },
      set: function () { return false; },
      del: function () {}
    };
  }

  function GhError(code, message) {
    var e = new Error(message);
    e.code = code;
    e.gh = true;
    return e;
  }

  /* ------------------------------------------------------------ 열쇠 */
  function token() {
    var t = '';
    try { t = store().get(TKEY, ''); } catch (e) { t = ''; }
    return String(t || '').trim();
  }
  function hasToken() { return token().length > 10; }
  function setToken(v) {
    var t = String(v || '').trim();
    if (!t) return false;
    return !!store().set(TKEY, t);
  }
  function clearToken() { try { store().del(TKEY); } catch (e) {} }

  function lastTest() {
    try { return store().get(LKEY, null); } catch (e) { return null; }
  }
  function saveLast(o) { try { store().set(LKEY, o); } catch (e) {} }

  /* ------------------------------------------------------------ 글자 ↔ base64 (한글 안 깨지게) */
  function toB64(s) {
    var bytes = new TextEncoder().encode(String(s));
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }
  function fromB64(b) {
    var bin = atob(String(b || '').replace(/\s+/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
    return new TextDecoder().decode(bytes);
  }

  /* ------------------------------------------------------------ 요청 */
  function call(url, opts) {
    opts = opts || {};
    var h = { 'Accept': opts.accept || 'application/vnd.github+json' };
    var t = token();
    if (t) h.Authorization = 'Bearer ' + t;
    if (opts.body) h['Content-Type'] = 'application/json';
    var init = { method: opts.method || 'GET', headers: h, cache: 'no-store' };
    if (opts.body) init.body = JSON.stringify(opts.body);
    return fetch(url, init).catch(function () {
      throw GhError('network', '깃허브에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
    }).then(function (r) {
      return r.text().then(function (txt) { return { status: r.status, ok: r.ok, text: txt }; });
    });
  }

  function parseJson(txt) {
    try { return JSON.parse(txt); } catch (e) { return null; }
  }

  function fail(status, body, action) {
    var j = parseJson(body) || {};
    var m = String(j.message || '');
    if (status === 401) return GhError('auth', '깃허브 열쇠가 맞지 않습니다. 토큰을 다시 만들어 붙여넣어 주세요.');
    if (status === 403) {
      if (/rate limit/i.test(m)) return GhError('rate', '깃허브 요청 한도를 넘었습니다. 1시간쯤 뒤에 다시 해 주세요.');
      return GhError('perm', action === '쓰기'
        ? '이 열쇠로는 저장소에 글을 쓸 수 없습니다. 토큰의 Contents 를 Read and write(읽기 및 쓰기)로 바꿔 주세요.'
        : '이 열쇠로는 저장소를 읽을 수 없습니다. 토큰의 Repository access 에 ' + REPO + ' 가 빠져 있는지 확인해 주세요.');
    }
    if (status === 404) {
      return GhError('notfound', '깃허브에서 ' + REPO + ' 저장소나 ' + FILE + ' 을 찾지 못했습니다. 토큰의 Repository access 에 ' + REPO + ' 가 들어 있는지 확인해 주세요.');
    }
    if (status === 409 || (status === 422 && /sha/i.test(m))) {
      return GhError('conflict', '다른 곳에서 먼저 글이 바뀌었습니다.');
    }
    if (status === 422 && /too large|larger than|maximum/i.test(m)) {
      return GhError('too_large', '파일이 너무 커서 깃허브에 저장하지 못했습니다(한 파일 약 90만 자까지).');
    }
    if (status === 413) return GhError('too_large', '파일이 너무 커서 깃허브에 저장하지 못했습니다(한 파일 약 90만 자까지).');
    return GhError('http', '깃허브에 저장하지 못했습니다(' + status + '). 잠시 뒤 다시 눌러 주세요. 열쇠 권한이나 인터넷을 확인해 주세요.');
  }

  /* ------------------------------------------------------------ 읽기 */
  function parsePosts(txt) {
    var s = String(txt || '').trim();
    if (!s) return [];
    var j = parseJson(s);
    if (!Array.isArray(j)) {
      throw GhError('format', '깃허브의 ' + FILE + ' 이 글 목록 형식이 아닙니다. 덮어쓰지 않았습니다 — 파일을 확인해 주세요.');
    }
    return j.filter(function (p) { return p && p.id; });
  }

  /* { sha, items } — 파일이 아직 없으면 { sha:null, items:[] } */
  function readFile() {
    return call(API).then(function (r) {
      if (r.status === 404) return { sha: null, items: [] };   /* 처음 저장할 때 만든다 */
      if (!r.ok) throw fail(r.status, r.text, '읽기');
      var j = parseJson(r.text);
      if (!j) throw GhError('format', '깃허브의 ' + FILE + ' 을 읽지 못했습니다.');
      if (!j.content) {
        /* 1MB 가 넘는 파일은 내용을 주지 않는다 → raw 로 한 번 더 받는다 */
        return call(API, { accept: 'application/vnd.github.raw' }).then(function (r2) {
          if (!r2.ok) throw fail(r2.status, r2.text, '읽기');
          return { sha: j.sha, items: parsePosts(r2.text) };
        });
      }
      return { sha: j.sha, items: parsePosts(fromB64(j.content)) };
    });
  }

  /* ------------------------------------------------------------ 쓰기 */
  function putItems(items, sha, message) {
    var json = JSON.stringify(items, null, 1);
    if (json.length > LIMIT_CHARS) {
      throw GhError('too_large', '글이 너무 커서(약 90만 자) 깃허브에 저장하지 못했습니다. 큰 파일(PDF·이미지)은 지금은 이 브라우저에만 저장됩니다.');
    }
    var body = { message: message, content: toB64(json) };
    if (sha) body.sha = sha;
    return call(API, { method: 'PUT', body: body }).then(function (r) {
      if (!r.ok) throw fail(r.status, r.text, '쓰기');
      var j = parseJson(r.text) || {};
      return {
        items: items,
        sha: (j.content || {}).sha || '',
        commit: (j.commit || {}).sha || ''
      };
    });
  }

  /* 원격에만 있는 글은 지우지 않고 id 기준으로 합친다. 새 글·고친 글은 맨 앞에 둔다. */
  function merge(base, add) {
    var out = Array.isArray(base) ? base.slice() : [];
    (add || []).forEach(function (p) {
      if (!p || !p.id) return;
      var i = -1;
      for (var k = 0; k < out.length; k++) if (out[k].id === p.id) { i = k; break; }
      if (i >= 0) out[i] = p; else out.unshift(p);
    });
    return out;
  }

  /* 충돌(409)이면 최신 sha 를 다시 읽어 한 번만 다시 시도한다. */
  function withRetry(fn) {
    return fn().catch(function (e) {
      if (e && e.code === 'conflict') return fn();
      throw e;
    });
  }

  function shortTitle(t) {
    var s = String(t || '').replace(/\s+/g, ' ').trim();
    return s.length > 40 ? s.slice(0, 40) + '…' : s;
  }

  w.PostStoreApi = {
    info: { owner: OWNER, repo: REPO, file: FILE, where: OWNER + '/' + REPO + ' · ' + FILE },

    hasToken: hasToken,
    setToken: setToken,
    clearToken: clearToken,
    tokenHint: function () { return hasToken() ? '열쇠 넣음' : '열쇠 없음'; },
    lastTest: lastTest,
    available: function () { return hasToken(); },

    /* 목록: 깃허브의 data/posts.json → 글 배열 */
    list: function () {
      if (!hasToken()) return w.PostStoreApi.readPublic();
      return readFile().then(function (f) { return f.items; });
    },

    /* 누구나 읽는 공개 목록 — 사이트에 올라간 data/posts.json 을 그대로 읽는다(열쇠 필요 없음).
       다른 사람이 사이트를 열 때 깃허브에 올린 글이 보이게 하는 길이다. */
    readPublic: function () {
      return fetch('data/posts.json', { cache: 'no-store' }).then(function (r) {
        if (r.status === 404) return [];
        if (!r.ok) throw GhError('public', '사이트에 올린 글 목록(data/posts.json)을 읽지 못했습니다(' + r.status + ').');
        return r.text();
      }).then(function (txt) {
        if (Array.isArray(txt)) return txt;
        var s = String(txt || '').trim();
        if (!s) return [];
        var j = parseJson(s);
        if (!Array.isArray(j)) throw GhError('format', 'data/posts.json 이 글 목록 형식이 아닙니다. 덮어쓰지 않았습니다.');
        return j.filter(function (p) { return p && p.id; });
      });
    },

    /* 저장: 원격 목록과 id 로 합쳐 커밋. 실패하면 한국말 오류를 던진다. */
    save: function (post) {
      if (!hasToken()) {
        return Promise.reject(GhError('token', '깃허브 열쇠가 없습니다. 글 탭의 ‘서버 저장 설정’에서 열쇠를 넣어 주세요.'));
      }
      if (!post || !post.id) return Promise.reject(GhError('input', '저장할 글에 id 가 없습니다.'));
      var one = JSON.stringify(post).length;
      if (one > LIMIT_ONE) {
        return Promise.reject(GhError('too_large', '이 글은 파일이 커서(약 ' + Math.round(LIMIT_ONE / 1000) + 'KB 초과) 깃허브에 올리지 못했습니다. 큰 PDF·이미지는 지금은 이 브라우저에만 저장됩니다.'));
      }
      return withRetry(function () {
        return readFile().then(function (f) {
          return putItems(merge(f.items, [post]), f.sha, '글: ' + shortTitle(post.title));
        });
      });
    },

    /* 여러 글을 한 번에(분류 이름 바꾸기 등) — 한 커밋으로 */
    saveMany: function (posts, message) {
      if (!hasToken()) {
        return Promise.reject(GhError('token', '깃허브 열쇠가 없습니다. 글 탭의 ‘서버 저장 설정’에서 열쇠를 넣어 주세요.'));
      }
      return withRetry(function () {
        return readFile().then(function (f) {
          return putItems(merge(f.items, posts), f.sha, message || '글: 여러 편 고치기');
        });
      });
    },

    /* 삭제: 목록에서 빼고 커밋. 원격에 없으면 아무 일도 하지 않는다. */
    remove: function (id) {
      if (!hasToken()) {
        return Promise.reject(GhError('token', '깃허브 열쇠가 없습니다. 글 탭의 ‘서버 저장 설정’에서 열쇠를 넣어 주세요.'));
      }
      return withRetry(function () {
        return readFile().then(function (f) {
          var gone = null;
          var items = f.items.filter(function (p) {
            if (p.id === id) { gone = p; return false; }
            return true;
          });
          if (!gone) return { removed: false, items: f.items };
          return putItems(items, f.sha, '글 지우기: ' + shortTitle(gone.title)).then(function (r) {
            return { removed: true, commit: r.commit, items: r.items };
          });
        });
      });
    },

    /* 이 브라우저(localStorage)의 글을 한 번에 올린다. 큰 것은 건너뛰고 알려 준다. */
    pushLocal: function (posts) {
      if (!hasToken()) {
        return Promise.reject(GhError('token', '깃허브 열쇠가 없습니다. 글 탭의 ‘서버 저장 설정’에서 열쇠를 넣어 주세요.'));
      }
      var ok = [], skipped = [];
      (posts || []).forEach(function (p) {
        if (!p || !p.id) return;
        if (JSON.stringify(p).length > LIMIT_ONE) skipped.push({ id: p.id, title: p.title });
        else ok.push(p);
      });
      if (!ok.length) {
        return Promise.resolve({ added: 0, uploaded: [], skipped: skipped, commit: '' });
      }
      return withRetry(function () {
        return readFile().then(function (f) {
          return putItems(merge(f.items, ok), f.sha, '글: 이 브라우저의 글 ' + ok.length + '건 올리기');
        });
      }).then(function (r) {
        return {
          added: ok.length,
          uploaded: ok.map(function (p) { return p.id; }),
          skipped: skipped,
          commit: r.commit || ''
        };
      });
    },

    /* 연결 확인 — 저장소 읽기 + 이 열쇠의 push 권한을 실제로 본다. */
    test: function () {
      if (!hasToken()) {
        return Promise.reject(GhError('token', '열쇠를 먼저 붙여넣어 주세요.'));
      }
      return call(REPO_API).then(function (r) {
        if (r.status === 401) throw fail(401, r.text, '읽기');
        if (!r.ok) throw fail(r.status, r.text, '읽기');
        var j = parseJson(r.text) || {};
        var perms = j.permissions || {};
        if (perms.push === false) {
          throw GhError('perm', '이 열쇠로는 ' + REPO + ' 저장소에 글을 쓸 수 없습니다. 토큰의 Contents 를 Read and write 로 바꿔 주세요.');
        }
        return readFile().then(function (f) {
          var res = {
            ok: true,
            write: perms.push === true ? 'yes' : 'unknown',
            count: f.items.length,
            where: OWNER + '/' + REPO + ' · ' + FILE
          };
          saveLast({ ok: true, at: new Date().toISOString(), count: f.items.length, write: res.write });
          return res;
        });
      }).catch(function (e) {
        saveLast({ ok: false, at: new Date().toISOString(), msg: String(e && e.message || e) });
        throw e;
      });
    }
  };
})(window);
