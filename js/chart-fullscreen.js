/* 차트 전체화면 + 그리기 — 차트 상자마다 '전체화면' 단추를 붙이고,
   전체화면에서는 차트 위에 펜·형광펜·추세선·수평선·번호 마커·글자를 그린다.
   그린 내용은 차트 식별자별로 localStorage 에 남고, PNG 로 내보낼 수 있다.
   입력은 PointerEvent 하나로 받는다 — 마우스·손가락·스타일러스(애플펜슬·S펜)가 같은 길로 들어오고,
   펜은 필압으로 굵기가 변하며 펜을 쓰는 동안 손바닥 터치는 무시한다(팜 리젝션). S펜 옆 버튼·지우개 끝은
   누른 자리의 획을 바로 지운다. 애플펜슬 더블탭·스쿼즈 같은 iPadOS 제스처는 웹에 노출되지 않는다.
   하단 바는 트레이딩뷰(IMG_1295)처럼 왼쪽 종목·기간 알약 + 가운데 도구 알약 + 오른쪽 되돌리기로 둔다. */
(function (w) {
  'use strict';

  var LS = 'stockrebal.chartfs.v1.';
  var COLORS = [
    { val: '#ffd84d', name: '노랑' },
    { val: '#ff5a5a', name: '빨강' },
    { val: '#3dd68c', name: '초록' },
    { val: '#5aa0ff', name: '파랑' },
    { val: '#ffffff', name: '흰색' }
  ];

  var ICON = {
    expand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l4.6-1.2L20 7.4a2 2 0 0 0 0-2.8l-.6-.6a2 2 0 0 0-2.8 0L5.2 15.4 4 20z"/><path d="M14.4 5.6l4 4"/></svg>',
    highlight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h7"/><path d="M9.5 16.2l-3.2 1 1-3.2L16.6 4.7a2 2 0 0 1 2.8 2.8L10.1 16.9z"/></svg>',
    trend: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4.5 19.5L19.5 4.5"/><circle cx="4.5" cy="19.5" r="1.6" fill="currentColor" stroke="none"/><circle cx="19.5" cy="4.5" r="1.6" fill="currentColor" stroke="none"/></svg>',
    hline: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M3 12h18" stroke-dasharray="4 3"/><circle cx="12" cy="12" r="1.9" fill="currentColor" stroke="none"/></svg>',
    number: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><text x="12" y="16.6" text-anchor="middle" font-size="11" font-weight="800" fill="currentColor" stroke="none">1</text></svg>',
    text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M5 6.5h14M12 6.5V19M9 19h6"/></svg>',
    ind: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18.5l4-6 4 3 4-8 4 5"/><path d="M3 4v17h18"/></svg>',
    type: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M7 5v14M5 8.5h4M5 15.5h4"/><path d="M16 6v12"/><rect x="14" y="9.5" width="4" height="6" rx="1"/></svg>',
    bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.2 18h5.6M10.3 21h3.4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 6.2 12 6.2 21.5 12 21.5 12 18 17.8 12 17.8 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 6.3A11 11 0 0 1 12 6.2c6 0 9.5 5.8 9.5 5.8a16.6 16.6 0 0 1-3 3.7M6.3 7.8A17 17 0 0 0 2.5 12S6 17.8 12 17.8c1.3 0 2.5-.2 3.6-.6"/></svg>',
    save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15.5V4M8.2 7.8L12 4l3.8 3.8"/><path d="M5 13.5v4.7A1.8 1.8 0 0 0 6.8 20h10.4a1.8 1.8 0 0 0 1.8-1.8v-4.7"/></svg>',
    undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 7L4.5 12l5 5"/><path d="M4.5 12h9.2a6.3 6.3 0 0 1 6.3 6.3"/></svg>',
    chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10l4 4 4-4"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4.8h6V7M6.5 7l.8 12.2h9.4L17.5 7M10 10.5v6M14 10.5v6"/></svg>',
    /* 지우개 — 비스듬한 고무 (2026-12-05) */
    eraser: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8.6 20H19"/><path d="M15.9 4.6l3.5 3.5a2 2 0 0 1 0 2.8l-7.6 7.6a2 2 0 0 1-2.8 0l-4.4-4.4a2 2 0 0 1 0-2.8l8.5-6.7a2 2 0 0 1 2.8 0z"/><path d="M9.2 8.6l6.3 6.3"/></svg>'
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function cssVar(name, fb) {
    try {
      var v = getComputedStyle(document.documentElement).getPropertyValue(name);
      return (v || '').trim() || fb;
    } catch (e) { return fb; }
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function annScale(wd, ht) { return clamp(Math.min(wd, ht) / 520, 0.95, 1.85); }

  /* ---------------------------------------------------------------- 붙이기 */

  function attach(host, opts) {
    if (!host || !opts || !opts.id) return;
    host.classList.add('cfs-host');
    host.__cfsOpts = {
      id: opts.id,
      title: opts.title || '차트',
      short: opts.short || opts.title || '차트',
      tf: opts.tf || ''
    };
    var btn = host.querySelector(':scope > .cfs-open');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cfs-open';
      btn.setAttribute('aria-label', '차트를 전체화면으로 보기');
      btn.innerHTML = '<span class="cfs-open-ic" aria-hidden="true">' + ICON.expand + '</span>';
      btn.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        open(host);
      });
      host.appendChild(btn);
    }
  }

  function detach(host) {
    if (!host) return;
    host.classList.remove('cfs-host');
    host.__cfsOpts = null;
    var btn = host.querySelector(':scope > .cfs-open');
    if (btn) btn.remove();
  }

  /* ---------------------------------------------------------------- 화면 틀 */

  var D = null;      /* 만들어진 전체화면 DOM */
  var S = null;      /* 지금 열린 세션 */

  function build() {
    if (D) return D;
    var root = document.createElement('div');
    root.className = 'cfs';
    root.hidden = true;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '차트 전체화면');
    root.innerHTML =
      '<div class="cfs-top">' +
        '<div class="cfs-ttl"><b class="cfs-title">차트</b><span class="cfs-subtitle">전체화면 · 차트에 바로 그리기</span></div>' +
        '<button type="button" class="cfs-close" aria-label="전체화면 닫기">' + ICON.close + '<span>닫기</span></button>' +
      '</div>' +
      '<div class="cfs-stage">' +
        '<div class="cfs-media"></div>' +
        '<canvas class="cfs-canvas" aria-label="차트 위에 그리는 판"></canvas>' +
        '<div class="cfs-editor" hidden><input type="text" maxlength="40" placeholder="글자 입력 후 Enter" aria-label="차트에 넣을 글자"></div>' +
      '</div>' +
      '<div class="cfs-dock">' +
        '<div class="cfs-tip" hidden></div>' +
        '<div class="cfs-memo" hidden></div>' +
        '<div class="cfs-sub" hidden></div>' +
        '<div class="cfs-pop" hidden></div>' +
        '<div class="cfs-bar">' +
          '<button type="button" class="cfs-sym" aria-label="종목과 기간"><span class="cfs-sym-dot" aria-hidden="true"></span><span class="cfs-sym-txt"></span></button>' +
          '<div class="cfs-pill" role="toolbar" aria-label="차트 도구">' +
            '<button type="button" data-act="draw" aria-label="그리기 도구" title="그리기 — 펜·형광펜·추세선·번호·글자">' + ICON.pen + '</button>' +
            '<button type="button" data-act="ind" aria-label="이동평균선" title="지표 — 이동평균선 켜고 끄기">' + ICON.ind + '</button>' +
            '<button type="button" data-act="type" aria-label="차트 형태" title="차트 형태 — 캔들봉과 선 전환">' + ICON.type + '</button>' +
            '<button type="button" data-act="memo" aria-label="번호 메모" title="메모 — 번호별 시나리오 메모">' + ICON.bulb + '<i class="cfs-dot" hidden></i></button>' +
            '<button type="button" data-act="layer" aria-label="그린 내용 숨기기" title="레이어 — 그린 내용 잠깐 숨기기">' + ICON.eye + '</button>' +
            '<button type="button" data-act="save" aria-label="PNG로 저장" title="저장 — 차트와 그린 내용을 PNG로">' + ICON.save + '</button>' +
          '</div>' +
          '<button type="button" class="cfs-undo" aria-label="되돌리기" title="되돌리기 (한 번에 하나)" disabled>' + ICON.undo + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(root);

    var q = function (s) { return root.querySelector(s); };
    D = {
      root: root,
      top: q('.cfs-top'),
      title: q('.cfs-title'),
      sub: q('.cfs-subtitle'),
      close: q('.cfs-close'),
      stage: q('.cfs-stage'),
      media: q('.cfs-media'),
      canvas: q('.cfs-canvas'),
      editor: q('.cfs-editor'),
      editorInput: q('.cfs-editor input'),
      dock: q('.cfs-dock'),
      tip: q('.cfs-tip'),
      memo: q('.cfs-memo'),
      subbar: q('.cfs-sub'),
      pop: q('.cfs-pop'),
      bar: q('.cfs-bar'),
      sym: q('.cfs-sym'),
      symTxt: q('.cfs-sym-txt'),
      undo: q('.cfs-undo'),
      drawBtn: q('[data-act="draw"]'),
      memoBtn: q('[data-act="memo"]'),
      layerBtn: q('[data-act="layer"]'),
      indBtn: q('[data-act="ind"]'),
      typeBtn: q('[data-act="type"]'),
      memoDot: q('[data-act="memo"] .cfs-dot')
    };
    bind();
    return D;
  }

  function bind() {
    D.close.addEventListener('click', close);
    D.root.addEventListener('click', function (ev) {
      if (ev.target === D.root) close();
    });
    D.sym.addEventListener('click', function () {
      if (!S) return;
      if (!S.support.range) { tip('이 차트는 기간 전환이 없습니다.'); return; }
      togglePop('range');
    });
    D.bar.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-act]');
      if (!b) return;
      act(b.getAttribute('data-act'));
    });
    D.undo.addEventListener('click', undo);
    D.subbar.addEventListener('click', function (ev) {
      var tb = ev.target.closest('[data-tool]');
      if (tb) { setTool(tb.getAttribute('data-tool')); return; }
      var cb = ev.target.closest('[data-color]');
      if (cb) { setColor(cb.getAttribute('data-color')); return; }
      var cl = ev.target.closest('[data-act="clear"]');
      if (cl) { askClear(cl); }
    });
    D.canvas.addEventListener('pointerdown', onDown);
    D.canvas.addEventListener('pointermove', onMove);
    D.canvas.addEventListener('pointerup', onUp);
    D.canvas.addEventListener('pointercancel', onUp);
    D.editorInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); commitText(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); cancelText(); }
    });
    D.editorInput.addEventListener('blur', function () { setTimeout(commitText, 60); });
    window.addEventListener('resize', function () {
      if (!S) return;
      clearTimeout(S.rt);
      S.rt = setTimeout(function () { if (S) { renderMedia(); paint(); } }, 160);
    });
    document.addEventListener('keydown', function (ev) {
      if (!S) return;
      if (ev.key === 'Escape') {
        if (!D.pop.hidden) { D.pop.hidden = true; return; }
        if (!D.editor.hidden) { cancelText(); return; }
        close();
        return;
      }
      /* Ctrl+Z / ⌘+Z — 하단 되돌리기 단추와 같은 동작(한 단계씩, 여러 번 누르면 그만큼) */
      if ((ev.key === 'z' || ev.key === 'Z') && (ev.metaKey || ev.ctrlKey) && !ev.shiftKey) {
        var tag = (ev.target && ev.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;   // 메모·글자 입력 중에는 브라우저 기본 되돌리기
        ev.preventDefault();
        undo();
      }
    });
  }

  /* ---------------------------------------------------------------- 열기/닫기 */

  function open(host) {
    var meta = host.__fsMeta || null;
    var o = host.__cfsOpts || (meta ? { id: meta.id, title: meta.title, short: meta.short } : null);
    if (!o) return;
    build();
    var id = (meta && meta.id) || o.id;
    var candle = !!(host.__fsRender && host.__fsRender.kind === 'canvas');
    S = {
      host: host,
      id: id,
      title: (meta && meta.title) || o.title,
      short: (meta && meta.short) || o.short || o.title,
      tf: (meta && meta.tf) || o.tf || '',
      candle: candle,
      support: {
        range: candle && !!(meta && meta.ranges),
        ma: candle && !!document.querySelector('#maleg [data-ma]'),
        type: candle
      },
      tool: null,
      color: COLORS[0].val,
      items: load(id),
      hidden: false,
      memoOpen: false,
      viewOpts: { line: false },
      live: null,
      drawing: null,
      erasing: false,
      history: [],
      pending: null
    };
    D.title.textContent = S.title;
    D.sub.textContent = S.candle ? '전체화면 · 캔들 차트에 그리기' : '전체화면 · 차트에 그리기';
    D.root.hidden = false;
    document.body.classList.add('cfs-lock');
    D.canvas.classList.remove('cfs-hidden');
    D.subbar.hidden = true;
    D.memo.hidden = true;
    D.pop.hidden = true;
    D.editor.hidden = true;
    D.undo.disabled = true;   /* 새로 열면 되돌릴 이력이 없다 */
    D.layerBtn.innerHTML = ICON.eye;
    D.layerBtn.setAttribute('aria-label', '그린 내용 숨기기');
    D.typeBtn.classList.toggle('off', S.viewOpts.line);
    D.indBtn.classList.toggle('off', !S.support.ma);
    D.typeBtn.classList.toggle('off', !S.support.type);
    D.sym.classList.toggle('cfs-noop', !S.support.range);
    S.support.ma || D.indBtn.setAttribute('aria-disabled', 'true');
    S.support.type || D.typeBtn.setAttribute('aria-disabled', 'true');
    renderSym();
    setTool(null);
    renderMemo();
    requestAnimationFrame(function () {
      if (!S) return;
      renderMedia();
      paint();
    });
  }

  function close() {
    if (!S) return;
    save(true);
    cancelText();
    S = null;
    D.root.hidden = true;
    D.canvas.classList.remove('cfs-hidden');
    D.media.innerHTML = '';
    D.memo.innerHTML = '';
    D.subbar.innerHTML = '';
    D.pop.hidden = true;
    D.tip.hidden = true;
    document.body.classList.remove('cfs-lock');
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }

  function renderSym() {
    if (!S) return;
    D.symTxt.textContent = S.short || S.title;
    D.sym.classList.toggle('cfs-has-range', !!S.support.range);
    var dot = D.sym.querySelector('.cfs-sym-dot');
    if (dot) dot.style.background = S.candle ? 'var(--amber)' : 'var(--blue)';
    if (!D.sym.querySelector('.cfs-sym-chev')) {
      var ch = document.createElement('span');
      ch.className = 'cfs-sym-chev';
      ch.innerHTML = ICON.chev;
      D.sym.appendChild(ch);
    }
    D.sym.querySelector('.cfs-sym-chev').hidden = !S.support.range;
  }

  /* ---------------------------------------------------------------- 차트 그리기 */

  function renderMedia() {
    if (!S) return;
    var stage = D.stage, media = D.media;
    media.innerHTML = '';
    media.style.width = '';
    media.style.height = '';
    var wd = Math.max(260, stage.clientWidth - 18);
    var ht = Math.max(160, stage.clientHeight - 14);
    var r = S.host && S.host.__fsRender;
    var mediaEl = null;

    if (r && typeof r.render === 'function') {
      media.style.width = wd + 'px';
      media.style.height = ht + 'px';
      try { mediaEl = r.render(media, wd, ht, S.viewOpts) || media.firstElementChild; }
      catch (e) { media.innerHTML = '<div class="cfs-empty">차트를 다시 그리지 못했습니다.</div>'; }
    } else {
      var src = (S.host && (S.host.querySelector('svg') || S.host.querySelector('canvas'))) || null;
      if (src && src.tagName.toLowerCase() === 'svg') {
        var vb = (src.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
        var vw = vb.length === 4 && vb[2] ? vb[2] : 720;
        var vh = vb.length === 4 && vb[3] ? vb[3] : 320;
        var k = Math.min(wd / vw, ht / vh);
        var sw = Math.round(vw * k), sh = Math.round(vh * k);
        var svg = src.cloneNode(true);
        svg.removeAttribute('width');
        svg.removeAttribute('height');
        svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        svg.style.width = sw + 'px';
        svg.style.height = sh + 'px';
        svg.style.display = 'block';
        media.style.width = sw + 'px';
        media.style.height = sh + 'px';
        media.appendChild(svg);
        mediaEl = svg;
      } else if (src) {
        var cw = src.width || src.clientWidth, chh = src.height || src.clientHeight;
        var kk = Math.min(wd / cw, ht / chh);
        var c2 = document.createElement('canvas');
        c2.width = src.width; c2.height = src.height;
        c2.style.width = Math.round(cw * kk) + 'px';
        c2.style.height = Math.round(chh * kk) + 'px';
        c2.style.display = 'block';
        try { c2.getContext('2d').drawImage(src, 0, 0); } catch (e) {}
        media.style.width = c2.style.width;
        media.style.height = c2.style.height;
        media.appendChild(c2);
        mediaEl = c2;
      } else {
        media.innerHTML = '<div class="cfs-empty">차트를 찾지 못했습니다.</div>';
        mediaEl = media.firstElementChild;
      }
    }

    if (!mediaEl) mediaEl = media;
    var mr = mediaEl.getBoundingClientRect();
    var sr = stage.getBoundingClientRect();
    var cw2 = Math.max(40, mr.width), ch2 = Math.max(40, mr.height);
    D.canvas.style.left = (mr.left - sr.left) + 'px';
    D.canvas.style.top = (mr.top - sr.top) + 'px';
    D.canvas.style.width = cw2 + 'px';
    D.canvas.style.height = ch2 + 'px';
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    D.canvas.width = Math.round(cw2 * dpr);
    D.canvas.height = Math.round(ch2 * dpr);
    S.mw = cw2; S.mh = ch2; S.dpr = dpr;
    if (S.hidden) D.canvas.classList.add('cfs-hidden');
  }

  /* ---------------------------------------------------------------- 그리기 */

  function drawItems(ctx, wd, ht, items, k, live) {
    var all = items.slice();
    if (live) all.push(live);
    all.forEach(function (it) { drawOne(ctx, wd, ht, it, k); });
    drawLegend(ctx, wd, ht, items, k);
  }

  function drawOne(ctx, wd, ht, it, k) {
    if (!it) return;
    ctx.save();
    if (it.type === 'stroke' || it.type === 'line' || it.type === 'hline') {
      if (it.type === 'hline') {
        ctx.strokeStyle = it.color; ctx.lineWidth = 1.8 * k;
        ctx.setLineDash([7 * k, 5 * k]); ctx.lineCap = 'butt';
        ctx.beginPath(); ctx.moveTo(0, it.pts[0][1] * ht); ctx.lineTo(wd, it.pts[0][1] * ht); ctx.stroke();
        /* 오른쪽 끝에 '기준선' 표시 — 가격 눈금을 가리지 않게 왼쪽 위에 작게 */
        ctx.setLineDash([]);
        ctx.font = '700 ' + (10.5 * k).toFixed(1) + 'px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
        ctx.fillStyle = it.color; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        ctx.fillText('기준선', 8 * k, it.pts[0][1] * ht - 3 * k);
        ctx.restore();
        return;
      }
      ctx.strokeStyle = it.color;
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      var hi = it.tool === 'highlight';
      if (hi) {
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = 0.5;
      }
      var baseW = it.type === 'stroke' ? (hi ? 16 : 2.5) * k : 2.2 * k;
      /* 필압 — 점 사이를 구간마다 굵기를 달리해 이어 긋는다(펜 끝의 강약이 선에 남는다).
         필압 자료가 없는 예전 그림은 예전처럼 한 번에 긋는다. */
      var pw = (it.type === 'stroke' && it.pw && it.pw.length >= 2) ? it.pw : null;
      if (pw) {
        for (var si = 1; si < it.pts.length; si++) {
          var pr = Number(pw[si] == null ? pw[si - 1] : pw[si]);
          if (!isFinite(pr) || pr <= 0) pr = 0.5;
          ctx.lineWidth = baseW * (hi ? (0.7 + 0.6 * pr) : (0.45 + 1.05 * pr));
          ctx.beginPath();
          ctx.moveTo(it.pts[si - 1][0] * wd, it.pts[si - 1][1] * ht);
          ctx.lineTo(it.pts[si][0] * wd, it.pts[si][1] * ht);
          ctx.stroke();
        }
      } else {
        ctx.lineWidth = baseW;
        if (it.type !== 'stroke' && it.preview) ctx.setLineDash([6 * k, 4 * k]);
        ctx.beginPath();
        it.pts.forEach(function (p, i) {
          var x = p[0] * wd, y = p[1] * ht;
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        });
        if (it.type === 'line' && it.pts.length === 1) {
          ctx.lineTo(it.pts[0][0] * wd, it.pts[0][1] * ht);
        }
        ctx.stroke();
      }
    } else if (it.type === 'marker') {
      var mx = it.x * wd, my = it.y * ht, sz = 24 * k;
      ctx.fillStyle = '#1e6fe8';
      ctx.strokeStyle = 'rgba(255,255,255,.92)';
      ctx.lineWidth = 1.6 * k;
      roundRect(ctx, mx - sz / 2, my - sz / 2, sz, sz, 6 * k);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '800 ' + (13.5 * k).toFixed(1) + 'px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(it.n), mx, my + 0.5 * k);
    } else if (it.type === 'label') {
      var lx = it.x * wd, ly = it.y * ht;
      var fs = 14 * k;
      ctx.font = '800 ' + fs.toFixed(1) + 'px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
      ctx.textAlign = it.x > 0.72 ? 'right' : 'left';
      ctx.textBaseline = 'bottom';
      var tx = lx + (it.x > 0.72 ? -6 * k : 6 * k);
      ctx.lineWidth = 4 * k; ctx.strokeStyle = 'rgba(8,11,18,.9)'; ctx.lineJoin = 'round';
      ctx.strokeText(it.text, tx, ly - 4 * k);
      ctx.fillStyle = it.color;
      ctx.fillText(it.text, tx, ly - 4 * k);
    }
    ctx.restore();
  }

  function roundRect(ctx, x, y, wd, ht, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + wd, y, x + wd, y + ht, r);
    ctx.arcTo(x + wd, y + ht, x, y + ht, r);
    ctx.arcTo(x, y + ht, x, y, r);
    ctx.arcTo(x, y, x + wd, y, r);
    ctx.closePath();
  }

  /* 번호 메모 범례 — 사진(IMG_4274)처럼 차트 왼쪽 아래에 겹쳐 둔다. PNG에도 함께 들어간다. */
  function drawLegend(ctx, wd, ht, items, k) {
    var ms = items.filter(function (it) { return it.type === 'marker'; });
    if (!ms.length) return;
    var fs = 12.5 * k;
    var rowH = 24 * k, pad = 11 * k, badge = 18 * k;
    ctx.save();
    ctx.font = '600 ' + fs.toFixed(1) + 'px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
    var maxW = Math.min(wd * 0.72, 460 * k);
    var textW = 0;
    ms.forEach(function (m) {
      var t = m.text || ('번호 ' + m.n);
      textW = Math.max(textW, ctx.measureText(t).width);
    });
    var boxW = Math.min(maxW, badge + pad * 2 + Math.max(80 * k, textW) + 14 * k);
    var boxH = pad * 2 + ms.length * rowH;
    var bx = 10 * k, by = ht - boxH - 34 * k;
    ctx.fillStyle = 'rgba(9,13,21,.76)';
    ctx.strokeStyle = 'rgba(120,140,170,.32)';
    ctx.lineWidth = 1;
    roundRect(ctx, bx, by, boxW, boxH, 9 * k);
    ctx.fill(); ctx.stroke();
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ms.forEach(function (m, i) {
      var cy = by + pad + rowH * i + rowH / 2;
      ctx.fillStyle = '#1e6fe8';
      roundRect(ctx, bx + pad, cy - badge / 2, badge, badge, 4 * k);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '800 ' + (fs * 0.82).toFixed(1) + 'px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(m.n), bx + pad + badge / 2, cy + 0.5);
      ctx.textAlign = 'left';
      ctx.font = '600 ' + fs.toFixed(1) + 'px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
      ctx.fillStyle = '#eef2f8';
      var text = m.text || ('번호 ' + m.n + ' 메모');
      var avail = boxW - pad * 2 - badge - 8 * k;
      ctx.fillText(clip(ctx, text, avail), bx + pad + badge + 8 * k, cy + 0.5);
    });
    ctx.restore();
  }
  function clip(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    var t = text;
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }

  /* ---------------------------------------------------------------- 스타일러스(애플펜슬·S펜) (2026-12-05)
     PointerEvent 로만 다룬다 — 마우스·손가락·펜이 모두 같은 길로 들어온다.
       · pen.pointerType === 'pen'  → 필압(ev.pressure)까지 받아 굵기에 반영
       · 펜을 쓰는 동안(그리고 손을 뗀 뒤 0.6초) 손바닥·손가락 터치는 무시한다(팜 리젝션)
       · S펜 옆 버튼/지우개 끝(buttons 32, button 5, 펜의 buttons 2) → 그 획만 지우개로 동작
     애플펜슬 더블탭·스퀴즈 같은 iPadOS 제스처는 웹에 노출되지 않아 다루지 않는다. */
  var PEN = { active: false, last: 0, id: null };

  function penDown(ev) {
    if (ev.pointerType !== 'pen') return;
    PEN.active = true; PEN.last = Date.now(); PEN.id = ev.pointerId;
  }
  function penUp(ev) {
    if (ev.pointerType !== 'pen') return;
    PEN.active = false; PEN.last = Date.now(); PEN.id = null;
  }
  /* 손바닥·다른 손가락 — 펜을 쓰는 중이거나 방금 뗐으면 그리지 않는다 */
  function palmTouch(ev) {
    return ev.pointerType === 'touch' && (PEN.active || (Date.now() - PEN.last) < 600);
  }
  /* 펜 굵기 — 압력이 없으면 0.5(보통)로 본다. 0 은 '없음'이라 0.5 로 올린다. */
  function pressOf(ev) {
    var p = ev.pointerType === 'pen' ? Number(ev.pressure) : 0.5;
    if (!isFinite(p) || p <= 0) p = 0.5;
    return Math.max(0.08, Math.min(1, p));
  }
  /* S펜 옆 버튼·지우개 끝 */
  function penErasePressed(ev) {
    if (ev.pointerType !== 'pen') return false;
    if (typeof ev.buttons === 'number' && (ev.buttons & 32) === 32) return true;
    if (ev.button === 5) return true;
    if (ev.buttons === 2) return true;
    return false;
  }

  function paint() {
    if (!S) return;
    var c = D.canvas, ctx = c.getContext('2d');
    var wd = S.mw || 0, ht = S.mh || 0;
    if (!wd || !ht) return;
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    ctx.clearRect(0, 0, wd, ht);
    if (S.hidden) return;
    drawItems(ctx, wd, ht, S.items, annScale(wd, ht), S.live);
  }

  /* ---------------------------------------------------------------- 포인터 */

  function pos(ev) {
    var r = D.canvas.getBoundingClientRect();
    return [
      clamp((ev.clientX - r.left) / Math.max(1, r.width), 0, 1),
      clamp((ev.clientY - r.top) / Math.max(1, r.height), 0, 1)
    ];
  }

  function onDown(ev) {
    if (!S || S.hidden) return;
    if (ev.pointerType === 'pen') penDown(ev);
    if (palmTouch(ev)) { ev.preventDefault(); return; }   /* 펜 쓰는 중 손바닥 */
    ev.preventDefault();
    if (penErasePressed(ev)) {
      /* S펜 옆 버튼/지우개 끝 — 도구를 바꾸지 않고 이 동작만 지우개로 */
      S.erasing = true;
      try { D.canvas.setPointerCapture(ev.pointerId); } catch (e) {}
      var pp = pos(ev);
      eraseAt(pp[0] * (S.mw || 0), pp[1] * (S.mh || 0));
      return;
    }
    if (!S.tool) {
      toggleSub(true);
      tip('먼저 그리기 도구를 고르세요 — 펜·형광펜·추세선·수평선·번호·글자');
      return;
    }
    if (S.tool === 'eraser') {
      var pe = pos(ev);
      S.erasing = true;
      try { D.canvas.setPointerCapture(ev.pointerId); } catch (e) {}
      if (!eraseAt(pe[0] * (S.mw || 0), pe[1] * (S.mh || 0))) {
        tip('그 자리에 지울 것이 없습니다 — 그린 획·번호·글자 위를 누르세요');
      }
      return;
    }
    if (S.tool === 'number') {
      var p0 = pos(ev);
      addMarker(p0[0], p0[1]);
      return;
    }
    if (S.tool === 'text') {
      var p1 = pos(ev);
      openTextEditor(p1[0], p1[1]);
      return;
    }
    try { D.canvas.setPointerCapture(ev.pointerId); } catch (e) {}
    var p = pos(ev);
    S.drawing = {
      type: S.tool === 'line' ? 'line' : (S.tool === 'hline' ? 'hline' : 'stroke'),
      tool: S.tool,
      color: S.color,
      pts: (S.tool === 'hline') ? [[0, p[1]]] : [p],
      pw: [pressOf(ev)],          /* 필압 — 펜이면 실제 압력, 아니면 0.5 */
      preview: true
    };
    S.live = S.drawing;
    paint();
  }

  function onMove(ev) {
    if (!S) return;
    if (ev.pointerType === 'pen') { PEN.active = true; PEN.last = Date.now(); }
    if (palmTouch(ev)) { ev.preventDefault(); return; }
    if (S.erasing) {                      // 지우개 — 끌고 지나가면 그 자리의 획도 지운다
      ev.preventDefault();
      var pr = pos(ev);
      eraseAt(pr[0] * (S.mw || 0), pr[1] * (S.mh || 0));
      return;
    }
    if (!S.drawing) return;
    ev.preventDefault();
    var p = pos(ev);
    var d = S.drawing;
    if (d.type === 'hline') {
      d.pts = [[0, p[1]]];
    } else if (d.type === 'line') {
      d.pts = [d.pts[0], p];
      if (d.pw) d.pw = [d.pw[0] || 0.5, pressOf(ev)];
    } else {
      var last = d.pts[d.pts.length - 1];
      if (Math.abs(last[0] - p[0]) * (S.mw || 0) + Math.abs(last[1] - p[1]) * (S.mh || 0) > 1.2) {
        d.pts.push(p);
        if (d.pw) d.pw.push(pressOf(ev));
      }
    }
    paint();
  }

  function onUp(ev) {
    if (!S) return;
    if (ev.pointerType === 'pen') penUp(ev);
    if (S.erasing) {
      S.erasing = false;
      try { D.canvas.releasePointerCapture(ev.pointerId); } catch (e) {}
      save(); updateUndo();
      return;
    }
    if (!S.drawing) return;
    try { D.canvas.releasePointerCapture(ev.pointerId); } catch (e) {}
    var d = S.drawing;
    S.drawing = null;
    S.live = null;
    if (d.type === 'line' && d.pts.length < 2) {
      d.pts.push(d.pts[0]);
    }
    d.preview = false;
    if (d.type === 'hline' || (d.pts && d.pts.length > 1)) {
      snapshot();
      S.items.push(d);
      save();
      updateUndo();
      paint();
    }
  }


  /* ---------------------------------------------------------------- 지우개 (2026-12-05)
     고른 획·선·수평선·번호·글자 중 **누른 자리에 가장 가까운 하나**를 지운다(끌면 지나간 자리의 것도).
     지운 것은 items 배열에서 빼는 것이라 되돌리기(Undo)로 그대로 살아난다. 전체 지우기는 그대로 있다. */
  function distToSeg(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay;
    var l2 = dx * dx + dy * dy;
    if (!l2) return Math.hypot(px - ax, py - ay);
    var t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function hitsItem(ctx, it, px, py, wd, ht, k) {
    if (!it) return false;
    var tol = 11 * k;                       // 손가락으로도 누를 수 있게 px 기준 여유
    if (it.type === 'stroke' || it.type === 'line') {
      var pts = it.pts || [];
      if (!pts.length) return false;
      if (pts.length === 1) return Math.hypot(px - pts[0][0] * wd, py - pts[0][1] * ht) <= tol * 1.6;
      for (var i = 1; i < pts.length; i++) {
        if (distToSeg(px, py, pts[i - 1][0] * wd, pts[i - 1][1] * ht, pts[i][0] * wd, pts[i][1] * ht) <= tol) return true;
      }
      return false;
    }
    if (it.type === 'hline') return Math.abs(py - it.pts[0][1] * ht) <= tol;
    if (it.type === 'marker') {
      var half = 12 * k;
      return Math.abs(px - it.x * wd) <= half && Math.abs(py - it.y * ht) <= half;
    }
    if (it.type === 'label') {
      var fs = 14 * k;
      ctx.save();
      ctx.font = '800 ' + fs.toFixed(1) + 'px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
      var tw = ctx.measureText(String(it.text || '')).width;
      ctx.restore();
      var lx = it.x * wd, ly = it.y * ht;
      var x0 = it.x > 0.72 ? lx - 6 * k - tw : lx + 6 * k;
      return px >= x0 - tol && px <= x0 + tw + tol && py >= ly - 4 * k - fs - tol * 0.6 && py <= ly - 4 * k + tol * 0.6;
    }
    return false;
  }

  function eraseAt(px, py) {
    if (!S) return false;
    var wd = S.mw || 0, ht = S.mh || 0;
    if (!wd || !ht) return false;
    var ctx = D.canvas.getContext('2d');
    var k = annScale(wd, ht);
    for (var i = S.items.length - 1; i >= 0; i--) {
      if (hitsItem(ctx, S.items[i], px, py, wd, ht, k)) {
        var gone = S.items[i];
        snapshot();
        S.items.splice(i, 1);
        save(); updateUndo(); paint(); renderMemo();
        tip((gone.type === 'marker' ? '번호 ' + gone.n + '을(를) ' : gone.type === 'label' ? '글자를 ' : '그린 획을 ') +
          '지웠습니다 — 되돌리기로 살릴 수 있습니다');
        return true;
      }
    }
    return false;
  }

  function addMarker(x, y) {
    var n = 1;
    S.items.forEach(function (it) { if (it.type === 'marker' && it.n >= n) n = it.n + 1; });
    snapshot();
    S.items.push({ type: 'marker', n: n, x: x, y: y, text: '' });
    save(); updateUndo(); paint();
    S.memoOpen = true;
    renderMemo(true);
    var row = D.memo.querySelector('input[data-n="' + n + '"]');
    if (row) { try { row.focus({ preventScroll: false }); } catch (e) { row.focus(); } }
  }

  /* 글자 — 누른 자리에 입력칸을 띄운다 */
  function openTextEditor(x, y) {
    var sr = D.stage.getBoundingClientRect();
    var cr = D.canvas.getBoundingClientRect();
    S.pending = { x: x, y: y };
    D.editor.hidden = false;
    var left = cr.left - sr.left + x * cr.width + 6;
    var top = cr.top - sr.top + y * cr.height - 20;
    var maxL = Math.max(8, sr.width - 210);
    D.editor.style.left = Math.min(maxL, Math.max(8, left)) + 'px';
    D.editor.style.top = Math.max(8, top) + 'px';
    D.editorInput.value = '';
    setTimeout(function () { try { D.editorInput.focus(); } catch (e) {} }, 10);
  }
  function commitText() {
    if (!S || !S.pending || D.editor.hidden) return;
    var v = D.editorInput.value.trim();
    var p = S.pending;
    D.editor.hidden = true; D.editorInput.value = '';
    S.pending = null;
    if (!v) return;
    snapshot();
    S.items.push({ type: 'label', x: p.x, y: p.y, text: v.slice(0, 40), color: S.color });
    save(); updateUndo(); paint();
  }
  function cancelText() {
    if (!D || !S) return;
    D.editor.hidden = true; D.editorInput.value = ''; S.pending = null;
  }

  /* ---------------------------------------------------------------- 도구·하단 바 */

  function toggleSub(force) {
    var show = force != null ? force : D.subbar.hidden;
    D.subbar.hidden = !show;
    D.drawBtn.classList.toggle('on', show);
    if (show && !D.subbar.innerHTML) renderSub();
    if (show && !S.tool) setTool('pen');
    relayout();
  }

  function renderSub() {
    var h = '<div class="cfs-subrow" role="toolbar" aria-label="그리기 도구">';
    [
      ['pen', '자유 펜', ICON.pen],
      ['highlight', '형광펜', ICON.highlight],
      ['line', '추세선', ICON.trend],
      ['hline', '수평선', ICON.hline],
      ['number', '번호', ICON.number],
      ['text', '글자', ICON.text]
    ].forEach(function (t) {
      h += '<button type="button" data-tool="' + t[0] + '" title="' + t[1] + '">' + t[2] + '<span>' + t[1] + '</span></button>';
    });
    /* 지우개 — 색과 무관한 도구라 색 견본 앞에 따로 둔다 */
    h += '<span class="cfs-sep" aria-hidden="true"></span>';
    h += '<button type="button" data-tool="eraser" title="지우개 — 지울 것을 누르거나 끌어서 지나가면 그 획만 지웁니다">' +
      ICON.eraser + '<span>지우개</span></button>';
    h += '<span class="cfs-sep" aria-hidden="true"></span><span class="cfs-colors" role="group" aria-label="색">';
    COLORS.forEach(function (c) {
      h += '<button type="button" class="cfs-color" data-color="' + c.val + '" title="' + c.name + '" aria-label="' + c.name + '"><i style="background:' + c.val + '"></i></button>';
    });
    h += '</span><span class="cfs-sep" aria-hidden="true"></span>';
    h += '<button type="button" class="cfs-clear" data-act="clear">' + ICON.trash + '<span>전체 지우기</span></button>';
    h += '</div>';
    D.subbar.innerHTML = h;
    setTool(S ? S.tool : null);
  }

  function setTool(t) {
    if (!S) return;
    S.tool = t;
    Array.prototype.forEach.call(D.subbar.querySelectorAll('[data-tool]'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-tool') === t);
    });
    var names = { pen: '자유 펜', highlight: '형광펜', line: '추세선', hline: '수평선', number: '번호 마커', text: '글자',
      eraser: '지우개 — 지울 획을 누르거나 끌어서 지나가세요(한 번에 하나, 되돌리기로 복구)' };
    if (D && D.canvas) D.canvas.classList.toggle('cfs-erase', t === 'eraser');
    if (t) tip(names[t]);
  }
  function setColor(c) {
    if (!S) return;
    S.color = c;
    Array.prototype.forEach.call(D.subbar.querySelectorAll('[data-color]'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-color') === c);
    });
  }

  function act(a) {
    if (!S) return;
    if (a === 'draw') { toggleSub(); return; }
    if (a === 'ind') {
      if (!S.support.ma) { tip('이 차트에는 이동평균선 설정이 없습니다 — 캔들 차트에서 쓸 수 있어요.'); return; }
      togglePop('ind'); return;
    }
    if (a === 'type') {
      if (!S.support.type) { tip('이 차트는 캔들/선 전환이 없습니다 — 점수·비교 선 차트예요.'); return; }
      S.viewOpts.line = !S.viewOpts.line;
      D.typeBtn.classList.toggle('off', !S.viewOpts.line);
      tip(S.viewOpts.line ? '선 차트로 보는 중' : '캔들 차트로 보는 중');
      renderMedia(); paint(); return;
    }
    if (a === 'memo') { S.memoOpen = !S.memoOpen; renderMemo(); return; }
    if (a === 'layer') {
      S.hidden = !S.hidden;
      D.canvas.classList.toggle('cfs-hidden', S.hidden);
      D.layerBtn.innerHTML = S.hidden ? ICON.eyeOff : ICON.eye;
      D.layerBtn.classList.toggle('on', S.hidden);
      D.layerBtn.setAttribute('aria-label', S.hidden ? '그린 내용 다시 보이기' : '그린 내용 숨기기');
      tip(S.hidden ? '그린 내용을 잠깐 숨겼습니다 — 다시 누르면 보입니다' : '그린 내용을 다시 보입니다');
      paint(); return;
    }
    if (a === 'save') { exportPng(); return; }
  }

  /* 되돌리기 이력 — 무엇이든 바뀌기 **직전 상태**를 한 벌씩 쌓는다.
     항목 수로 판단하면 마지막 하나를 지운 뒤(또는 전체 지우기 뒤) 되돌릴 수 없게 된다 —
     지운 것을 되살리려면 이력이 필요하다. 40단계까지 남긴다. */
  function snapshot() {
    if (!S) return;
    S.history = S.history || [];
    try { S.history.push(JSON.stringify(S.items)); } catch (e) { return; }
    if (S.history.length > 40) S.history.shift();
  }
  function updateUndo() {
    if (!D) return;
    var can = !!(S && S.history && S.history.length);
    D.undo.disabled = !can;
    D.undo.setAttribute('aria-label', can ? '되돌리기 (한 단계, ' + S.history.length + '단계 남음)' : '되돌릴 것이 없습니다');
    D.undo.setAttribute('title', can ? '되돌리기 · Ctrl/⌘+Z (' + S.history.length + '단계)' : '되돌릴 것이 없습니다');
  }
  function undo() {
    if (!S || !S.history || !S.history.length) return;
    var prev = S.history.pop();
    try { S.items = JSON.parse(prev) || []; } catch (e) { return; }
    save(); updateUndo(); paint(); renderMemo();
    tip('한 단계 되돌렸습니다' + (S.history.length ? ' — ' + S.history.length + '단계 더 되돌릴 수 있습니다' : ' (처음 상태입니다)'));
  }
  var clearTimer = null;
  function askClear(btn) {
    if (btn.classList.contains('armed')) {
      snapshot(); S.items = []; save(); updateUndo(); paint(); renderMemo();
      btn.classList.remove('armed'); btn.innerHTML = ICON.trash + '<span>전체 지우기</span>';
      clearTimeout(clearTimer); tip('그린 내용을 모두 지웠습니다');
      return;
    }
    btn.classList.add('armed');
    btn.innerHTML = ICON.trash + '<span>정말 지울까요?</span>';
    clearTimeout(clearTimer);
    clearTimer = setTimeout(function () {
      btn.classList.remove('armed');
      btn.innerHTML = ICON.trash + '<span>전체 지우기</span>';
    }, 3200);
  }

  /* ---------------------------------------------------------------- 메모 */

  function renderMemo(focusNew) {
    if (!S) return;
    var was = D.memo.hidden;
    var ms = S.items.filter(function (it) { return it.type === 'marker'; });
    D.memoDot.hidden = !ms.length;
    D.memoDot.textContent = ms.length;
    D.memo.hidden = !S.memoOpen;
    D.memoBtn.classList.toggle('on', S.memoOpen);
    if (was !== D.memo.hidden) relayout();
    if (!S.memoOpen) return;
    var h = '<div class="cfs-memo-h"><b>번호 메모</b><span>' + ms.length + '개</span>' +
      '<button type="button" class="cfs-memo-close" aria-label="메모 접기">' + ICON.close + '</button></div>';
    if (!ms.length) {
      h += '<p class="cfs-memo-empty">번호 도구로 차트를 누르면 1, 2, 3… 차례대로 붙습니다. 여기에 한 줄 메모를 적으면 그림과 함께 저장됩니다.</p>';
    } else {
      h += '<div class="cfs-memo-body">';
      ms.forEach(function (m) {
        h += '<div class="cfs-memo-row"><span class="cfs-num">' + m.n + '</span>' +
          '<input type="text" data-n="' + m.n + '" maxlength="60" value="' + esc(m.text) + '" placeholder="한 줄 시나리오 메모">' +
          '</div>';
      });
      h += '</div>';
    }
    D.memo.innerHTML = h;
    var cb = D.memo.querySelector('.cfs-memo-close');
    if (cb) cb.addEventListener('click', function () { S.memoOpen = false; renderMemo(); });
    Array.prototype.forEach.call(D.memo.querySelectorAll('input[data-n]'), function (inp) {
      inp.addEventListener('input', function () { setMemo(Number(inp.getAttribute('data-n')), inp.value); });
    });
    if (focusNew) {
      D.memo.scrollTop = D.memo.scrollHeight;
    }
    relayout();   /* 메모 줄이 늘고 줄면 차트 높이도 다시 맞춘다 */
  }
  function setMemo(n, v) {
    if (!S) return;
    S.items.forEach(function (it) { if (it.type === 'marker' && it.n === n) it.text = v; });
    save(); paint();
  }

  /* 메모·도구 바가 열리고 닫히면 차트가 쓸 수 있는 높이가 달라진다 — 그때 다시 맞춘다. */
  var relayoutTimer = null;
  function relayout() {
    if (!S) return;
    clearTimeout(relayoutTimer);
    relayoutTimer = setTimeout(function () {
      if (!S) return;
      renderMedia(); paint();
    }, 40);
  }

  /* ---------------------------------------------------------------- 팝오버(기간·지표) */

  function togglePop(kind) {
    if (!D.pop.hidden && D.pop.getAttribute('data-kind') === kind) { D.pop.hidden = true; return; }
    D.pop.setAttribute('data-kind', kind);
    if (kind === 'range') renderRangePop();
    else renderIndPop();
    D.pop.hidden = false;
  }

  function renderRangePop() {
    var meta = S.host && S.host.__fsMeta;
    if (!meta) { D.pop.hidden = true; return; }
    var ranges = meta.ranges || [];
    var spans = meta.spans || [];
    var h = '<div class="cfs-pop-h"><b>기간 · 봉</b><button type="button" class="cfs-pop-x" aria-label="닫기">' + ICON.close + '</button></div>';
    h += '<div class="cfs-pop-sec"><span>기간</span><div class="cfs-pop-row">';
    ranges.forEach(function (r) {
      h += '<button type="button" class="cfs-chip' + (meta.range === r[0] ? ' on' : '') + '" data-range="' + r[0] + '">' + esc(r[1]) + '</button>';
    });
    h += '</div></div><div class="cfs-pop-sec"><span>봉</span><div class="cfs-pop-row">';
    spans.forEach(function (sp) {
      h += '<button type="button" class="cfs-chip' + (meta.span === sp.key ? ' on' : '') + '" data-span="' + sp.key + '">' + esc(sp.label) + '</button>';
    });
    h += '</div></div><p class="cfs-pop-note">바꾸면 원래 화면의 차트 설정도 함께 바뀝니다. 그린 내용은 기간·봉마다 따로 저장됩니다.</p>';
    D.pop.innerHTML = h;
    D.pop.querySelector('.cfs-pop-x').addEventListener('click', function () { D.pop.hidden = true; });
    D.pop.onclick = function (ev) {
      var rb = ev.target.closest('[data-range]');
      var sb = ev.target.closest('[data-span]');
      if (rb) changeRange(rb.getAttribute('data-range'), null);
      else if (sb) changeRange(null, sb.getAttribute('data-span'));
    };
  }

  function changeRange(range, span) {
    var page = document.getElementById('view');
    var btn = null;
    if (range) btn = page && page.querySelector('#cranges [data-range="' + range + '"]');
    else if (span) btn = page && page.querySelector('#cspans [data-cspan="' + span + '"]');
    if (!btn) { tip('원래 화면에서 기간을 찾지 못했습니다 — 창을 닫고 다시 열어 주세요.'); return; }
    btn.click();
    setTimeout(function () {
      if (!S) return;
      var meta = S.host.__fsMeta;
      if (meta && meta.id !== S.id) {
        save(true);
        S.id = meta.id;
        S.title = meta.title; S.short = meta.short;
        S.items = load(S.id);
        D.title.textContent = S.title;
        renderSym(); updateUndo();
      }
      renderMedia(); paint(); renderMemo();
      D.pop.hidden = true;
    }, 40);
  }

  function renderIndPop() {
    var btns = document.querySelectorAll('#maleg [data-ma]');
    if (!btns.length) { tip('이 차트에는 이동평균선 칩이 없습니다.'); return; }
    var h = '<div class="cfs-pop-h"><b>이동평균선</b><button type="button" class="cfs-pop-x" aria-label="닫기">' + ICON.close + '</button></div><div class="cfs-pop-list">';
    Array.prototype.forEach.call(btns, function (b) {
      var on = !b.classList.contains('off');
      var dot = b.querySelector('span');
      var col = dot ? dot.style.color : '';
      h += '<label class="cfs-switch"><input type="checkbox" data-ma="' + b.getAttribute('data-ma') + '"' + (on ? ' checked' : '') + '>' +
        '<i style="background:' + (col || 'var(--blue)') + '"></i><span>' + b.textContent.replace(/^●\s*/, '').trim() + '</span></label>';
    });
    h += '</div><p class="cfs-pop-note">끄고 켜면 원래 화면의 설정도 함께 바뀝니다.</p>';
    D.pop.innerHTML = h;
    D.pop.querySelector('.cfs-pop-x').addEventListener('click', function () { D.pop.hidden = true; });
    Array.prototype.forEach.call(D.pop.querySelectorAll('input[data-ma]'), function (inp) {
      inp.addEventListener('change', function () {
        var p = inp.getAttribute('data-ma');
        var pb = document.querySelector('#maleg [data-ma="' + p + '"]');
        if (pb) pb.click();
        setTimeout(function () { if (S) { renderMedia(); paint(); } }, 40);
      });
    });
  }

  /* ---------------------------------------------------------------- 저장·불러오기 */

  function load(id) {
    try {
      var raw = localStorage.getItem(LS + id);
      if (!raw) return [];
      var o = JSON.parse(raw);
      if (!o || !Array.isArray(o.items)) return [];
      return o.items.filter(function (it) {
        return it && (it.type === 'stroke' || it.type === 'line' || it.type === 'hline' ||
          it.type === 'marker' || it.type === 'label');
      });
    } catch (e) { return []; }
  }
  var saveTimer = null;
  function save(now) {
    if (!S) return;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    var go = function () {
      if (!S) return;
      try { localStorage.setItem(LS + S.id, JSON.stringify({ v: 1, items: S.items })); } catch (e) {}
    };
    if (now) go(); else saveTimer = setTimeout(go, 260);
  }

  /* ---------------------------------------------------------------- PNG 내보내기 */

  function exportPng() {
    if (!S) return;
    var mediaEl = D.media.firstElementChild;
    if (!mediaEl) return;
    var mw = S.mw, mh = S.mh;
    if (!mw || !mh) { tip('차트 크기를 재지 못해 저장하지 못했습니다.'); return; }
    tip('PNG로 저장하는 중…');
    var outW = Math.round(Math.min(1600, Math.max(900, mw * 2)));
    var chartH = Math.round(outW * mh / mw);
    var headH = 84, footH = 54;
    var out = document.createElement('canvas');
    out.width = outW; out.height = chartH + headH + footH;
    var ctx = out.getContext('2d');
    var bg = cssVar('--bg', '#1a1f2b');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, out.width, out.height);
    /* 머리 */
    ctx.fillStyle = cssVar('--tx', '#e8ecf4');
    ctx.font = '800 30px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(clip(ctx, S.title, outW - 100), 36, 50);
    ctx.fillStyle = cssVar('--dim', '#949fb1');
    ctx.font = '500 17px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('스톡 리밸런싱', outW - 36, 50);

    var drawChart = function () {
      /* 그린 것 + 범례 */
      ctx.save();
      ctx.translate(0, headH);
      ctx.scale(outW / mw, chartH / mh);
      drawItems(ctx, mw, mh, S.items, annScale(mw, mh), null);
      ctx.restore();
      /* 꼬리 */
      ctx.fillStyle = cssVar('--dim', '#949fb1');
      ctx.font = '500 16px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
      ctx.textAlign = 'left';
      var d = new Date();
      var ds = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
      ctx.fillText('그린 날 ' + ds + ' · 차트와 메모는 브라우저에 저장됩니다', 36, out.height - 22);
      out.toBlob(function (blob) {
        if (!blob) { tip('PNG를 만들지 못했습니다.'); return; }
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        var fname = '스톡리밸런싱-차트-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + '.png';
        a.href = url; a.download = fname;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
        tip('PNG를 저장했습니다 — ' + fname);
      }, 'image/png');
    };

    var r = S.host && S.host.__fsRender;
    if (r && r.kind === 'canvas') {
      /* 캔들 차트는 큰 크기로 다시 그려 선명하게 얹는다 */
      var tmp = document.createElement('div');
      tmp.style.cssText = 'position:fixed;left:-9999px;top:0;width:' + outW + 'px;height:' + chartH + 'px;';
      document.body.appendChild(tmp);
      try {
        var el2 = r.render(tmp, outW, chartH, S.viewOpts);
        var cvs = (el2 && el2.tagName === 'CANVAS') ? el2 : tmp.querySelector('canvas');
        if (cvs) {
          ctx.fillStyle = cssVar('--sunken', '#161b24');
          ctx.fillRect(0, headH, outW, chartH);
          ctx.drawImage(cvs, 0, 0, cvs.width, cvs.height, 0, headH, outW, chartH);
        }
      } catch (e) {}
      tmp.remove();
      drawChart();
      return;
    }

    /* SVG — 화면의 SVG를 그대로 벡터로 얹는다 */
    var svg = (mediaEl.tagName && mediaEl.tagName.toLowerCase() === 'svg') ? mediaEl : mediaEl.querySelector('svg');
    if (svg) {
      var str = svgString(svg, outW, chartH);
      var img = new Image();
      var url = URL.createObjectURL(new Blob([str], { type: 'image/svg+xml;charset=utf-8' }));
      img.onload = function () {
        ctx.drawImage(img, 0, headH, outW, chartH);
        URL.revokeObjectURL(url);
        drawChart();
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        ctx.fillStyle = cssVar('--sunken', '#161b24');
        ctx.fillRect(0, headH, outW, chartH);
        drawChart();
      };
      img.src = url;
    } else {
      ctx.drawImage(mediaEl, 0, headH, outW, chartH);
      drawChart();
    }
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function svgString(svg, wd, ht) {
    var clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(wd));
    clone.setAttribute('height', String(ht));
    var fam = '';
    try { fam = getComputedStyle(svg).fontFamily; } catch (e) {}
    if (fam) clone.style.fontFamily = fam;
    var props = ['--bg', '--bg2', '--panel', '--panel2', '--sunken', '--line', '--line2', '--tx', '--tx2', '--dim', '--dim2',
      '--blue', '--green', '--amber', '--purple', '--red', '--price'];
    var map = {};
    var cs = getComputedStyle(document.documentElement);
    props.forEach(function (p) { map[p] = cs.getPropertyValue(p).trim(); });
    var str = new XMLSerializer().serializeToString(clone);
    return str.replace(/var\((--[\w-]+)\)/g, function (m, p) { return map[p] || 'inherit'; });
  }

  /* ---------------------------------------------------------------- 작은 안내 */

  var tipTimer = null;
  function tip(msg) {
    if (!D) return;
    D.tip.textContent = msg;
    D.tip.hidden = false;
    D.tip.classList.add('on');
    clearTimeout(tipTimer);
    tipTimer = setTimeout(function () {
      D.tip.classList.remove('on');
      setTimeout(function () { if (!D.tip.classList.contains('on')) D.tip.hidden = true; }, 220);
    }, 2400);
  }

  w.ChartFS = { attach: attach, detach: detach, open: open, close: close };
})(window);
