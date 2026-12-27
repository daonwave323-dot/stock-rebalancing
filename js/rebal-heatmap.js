/* 보유 히트맵 — 리밸런싱 탭 '현재 비중 vs 목표 비중' 패널 안의 작은 트리맵 (2026-12-27 시안)
 *
 *  · 칸 넓이 = 현재 비중 — 리밸런싱 표·도넛과 같은 기준(총 투자금, 비우면 평가금액 합계)이라
 *    칸 면적이 표의 '현재 비중'과 같은 비율이다. 현금도 한 칸(회색, 현금 비중).
 *  · 칸 색   = 최근 등락률 — 증시 탭 마켓맵과 같은 Treemap.colorOf 규칙(패널 회색에서 초록/빨강으로
 *    번지고, 눈금은 이 화면에서 가장 큰 |등락률|). 새 색·새 규칙을 만들지 않는다.
 *  · 등락률은 data/live.json(직접 조회가 합쳐진 같은 문서)에서만 읽는다. 없으면 '—' + 회색.
 *  · 칸을 누르면 그 칸만 테두리로 강조한다(다시 누르면 해제). 그 밖의 동작·애니메이션은 없다.
 */
(function (w) {
  'use strict';

  var EPS = 1e-6;

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function pctText(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    var n = Number(v);
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function wtText(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return Number(v).toFixed(1) + '%';
  }

  /* 한 종목의 등락률 — live.js 띠(symbolChip)와 같은 규칙:
     정규장·마감이면 changePct, 장전·장후면 sessionChangePct(값이 없으면 changePct).
     시세 문서에 없는 종목은 null — 지어내지 않는다. */
  function quote(sym, market, L) {
    if (!L || !L.symbols) return null;
    var s = String(sym || '').trim().toUpperCase();
    if (!s) return null;
    var e = null;
    if (market === 'kr') {
      var m = /^(\d{6})(?:\.(KS|KQ))?$/.exec(s);
      var code = m ? m[1] : s.replace(/\.(KS|KQ)$/, '');
      var suf = m && m[2] ? m[2] : '';
      e = (suf && L.symbols[code + '.' + suf]) || L.symbols[code + '.KS'] || L.symbols[code + '.KQ'] || L.symbols[code] || null;
    } else {
      e = L.symbols[s] || null;
    }
    if (!e) return null;
    var chg = null;
    if (e.session !== 'regular' && e.session !== 'closed' &&
        e.sessionChangePct !== null && e.sessionChangePct !== undefined && !isNaN(e.sessionChangePct)) {
      chg = Number(e.sessionChangePct);
    } else if (e.changePct !== null && e.changePct !== undefined && !isNaN(e.changePct)) {
      chg = Number(e.changePct);
    }
    /* 이 등락률이 어느 날 것인지 — 마감 뒤면 그 종가일(마지막 거래일), 장중이면 그 시세의 날짜 */
    var asOf = null;
    if (e.session !== 'regular' && e.session !== 'closed' &&
        e.sessionChangePct !== null && e.sessionChangePct !== undefined) {
      asOf = String(e.sessionTime || e.sessionKst || e.lastTime || e.lastTimeKst || '').slice(0, 10) || null;
    } else {
      asOf = e.regularCloseDate || String(e.lastTime || e.lastTimeKst || '').slice(0, 10) || null;
    }
    return { chg: chg, asOf: asOf };
  }

  /* 가장 많은 칸이 가리키는 날짜 → '12-24' */
  function asOfDate(held, fallback) {
    var cnt = {}, best = null, bn = 0;
    held.forEach(function (x) {
      if (x.cash || x.chg === null || x.chg === undefined || !x.asOf) return;
      cnt[x.asOf] = (cnt[x.asOf] || 0) + 1;
      if (cnt[x.asOf] > bn) { bn = cnt[x.asOf]; best = x.asOf; }
    });
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(best || fallback || '');
    return m ? m[2] + '-' + m[3] : '';
  }

  /* ------------------------------------------------------------ 배치 — 스쿼리파이(정확한 면적 비례)
     마켓맵(Treemap.compute)은 칸이 아주 많아 최소 크기 하한을 두지만, 보유 종목은 몇 개라
     면적이 비중에 정확히 비례해야 한다 — 그래서 하한 없이 같은 스쿼리파이 규칙만 옮겨 온다. */
  function worstRatio(row, nextArea, sum, side) {
    if (sum <= 0 || side <= EPS) return Number.MAX_VALUE;
    var maxA = nextArea, minA = nextArea;
    for (var i = 0; i < row.length; i++) {
      if (row[i].area > maxA) maxA = row[i].area;
      if (row[i].area < minA) minA = row[i].area;
    }
    if (minA <= 0) return Number.MAX_VALUE;
    var s2 = side * side, sum2 = sum * sum;
    return Math.max(s2 * maxA / sum2, sum2 / (s2 * minA));
  }

  function place(scaled, width, height) {
    var out = [], x = 0, y = 0, wd = width, ht = height, i = 0;
    while (i < scaled.length && wd > EPS && ht > EPS) {
      var side = Math.min(wd, ht);
      var row = [], rowSum = 0, worst = Number.MAX_VALUE, j = i;
      while (j < scaled.length) {
        var nextSum = rowSum + scaled[j].area;
        var cand = worstRatio(row, scaled[j].area, nextSum, side);
        if (!row.length || cand <= worst) {
          row.push(scaled[j]); rowSum = nextSum; worst = cand; j++;
        } else break;
      }
      var thickness = side > 0 ? rowSum / side : 0;
      var offset = 0;
      for (var k = 0; k < row.length; k++) {
        var item = row[k];
        var len = thickness > 0 ? item.area / thickness : 0;
        var rect = (wd >= ht)
          ? { x: x, y: y + offset, w: thickness, h: len }
          : { x: x + offset, y: y, w: len, h: thickness };
        rect.key = item.key; rect.weight = item.weight; rect.data = item.data;
        out.push(rect);
        offset += len;
      }
      if (wd >= ht) { x += thickness; wd -= thickness; } else { y += thickness; ht -= thickness; }
      i = j;
    }
    return out;
  }

  function layout(items, W, H) {
    var clean = items.filter(function (it) { return isFinite(it.weight) && it.weight > 0; })
      .sort(function (a, b) { return b.weight - a.weight; });
    var total = 0;
    clean.forEach(function (it) { total += it.weight; });
    if (!clean.length || total <= 0 || W <= 0 || H <= 0) return [];
    var area = W * H;
    var scaled = clean.map(function (it) {
      return { key: it.id, area: it.weight / total * area, weight: it.weight, data: it };
    });
    return place(scaled, W, H);
  }

  /* 칸 크기에 따라 보여 줄 글자를 고른다 — 좁은 칸은 이름만, 넓은 칸은 비중까지. */
  function sizeClass(wd, ht) {
    if (wd >= 78 && ht >= 62) return 'rh-md';
    if (wd >= 50 && ht >= 40) return 'rh-sm';
    if (wd >= 30 && ht >= 18) return 'rh-xs';
    return 'rh-xxs';
  }

  var FB_GREEN = '#1E7A5C', FB_RED = '#8E2A38';

  function colorOf(chg, scale) {
    if (w.Treemap && Treemap.colorOf) return Treemap.colorOf(chg, scale);
    var v = Number(chg) || 0;
    if (!isFinite(v) || Math.abs(v) < 1e-9) return 'var(--panel2)';
    return v > 0 ? FB_GREEN : FB_RED;
  }

  function scaleOf(held) {
    if (w.Treemap && Treemap.scaleOf) return Treemap.scaleOf(held);
    var max = 0;
    held.forEach(function (x) { if (x.chg != null && Math.abs(x.chg) > max) max = Math.abs(x.chg); });
    return Math.max(0.5, max);
  }

  /* 색 눈금 안내 — 마켓맵 범례와 같은 모양(±최대 등락률, 0은 회색). */
  function legendHtml(held, scale) {
    var anyChg = held.some(function (x) { return x.chg !== null && x.chg !== undefined; });
    if (!anyChg) {
      return '<span>등락률 자료 준비 중 — 시세 목록(data/live.json)에 있는 종목만 색이 칠해집니다</span>';
    }
    var sw = function (v) {
      return '<i style="background:' + colorOf(v, scale) + '"></i>';
    };
    var step = scale / 2;
    var miss = held.some(function (x) { return !x.cash && (x.chg === null || x.chg === undefined); });
    return '<span class="rh-lg">' + sw(-scale) + pctText(-scale) + '</span>' +
      '<span class="rh-lg">' + sw(-step) + pctText(-step) + '</span>' +
      '<span class="rh-lg">' + sw(0) + '0.00%</span>' +
      '<span class="rh-lg">' + sw(step) + pctText(step) + '</span>' +
      '<span class="rh-lg">' + sw(scale) + pctText(scale) + '</span>' +
      '<span>· 눈금은 이 화면 최대 등락률' + (miss ? ' · 회색 칸은 등락률 자료 없음' : '') + '</span>';
  }

  /* ------------------------------------------------------------ 그리기 */
  function render(box) {
    if (!box || !box.isConnected && !document.body.contains(box)) return;
    var items = box.__items || [];
    var legendEl = box.__legendEl || null;
    var noteEl = box.__noteEl || null;
    var upd = (box.__opts && box.__opts.updatedAtKst) || '';
    var heldNow = items.filter(function (x) { return isFinite(x.weight) && x.weight > 0 && x.value > 0; });
    var dt = heldNow.length ? asOfDate(heldNow, upd) : '';
    if (noteEl) noteEl.textContent = '칸 넓이 = 현재 비중 · 색 = 최근 등락률' + (dt ? ' (' + dt + ' 기준)' : '');

    if (!items.length) {
      box.innerHTML = '<div class="rh-empty">보유를 넣으면 표시됩니다</div>';
      if (legendEl) legendEl.innerHTML = '';
      box.__rects = [];
      return;
    }
    var held = items.filter(function (x) { return isFinite(x.weight) && x.weight > 0 && x.value > 0; });
    if (!held.length) {
      box.innerHTML = '<div class="rh-empty">현재가를 넣으면 표시됩니다</div>';
      if (legendEl) legendEl.innerHTML = '';
      box.__rects = [];
      return;
    }

    var W = box.clientWidth || 320, H = box.clientHeight || 236;
    var rects = layout(held, W, H);
    var scale = scaleOf(held);
    box.__rects = rects; box.__scale = scale;

    var html = '';
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i], d = r.data;
      var cls = sizeClass(r.w, r.h);
      var hasChg = d.chg !== null && d.chg !== undefined && isFinite(d.chg);
      var bg = (d.cash || !hasChg) ? '' : colorOf(d.chg, scale);
      var style = 'left:' + r.x.toFixed(1) + 'px;top:' + r.y.toFixed(1) + 'px;width:' + r.w.toFixed(1) + 'px;height:' + r.h.toFixed(1) + 'px;'
        + (bg ? 'background:' + bg + ';' : '');
      var nm = esc(d.name || d.sym || '—');
      var line2, tip;
      if (d.cash) {
        line2 = wtText(d.weight);
        tip = '현금 · 비중 ' + wtText(d.weight);
      } else {
        line2 = hasChg ? pctText(d.chg) : '—';
        tip = (d.name || d.sym) + ' (' + d.sym + ') · ' + (hasChg ? pctText(d.chg) : '등락률 없음') + ' · 비중 ' + wtText(d.weight);
      }
      var inner = '<span class="rh-n">' + nm + '</span>' +
        '<span class="rh-c">' + esc(line2) + '</span>' +
        (!d.cash && hasChg ? '<span class="rh-w">' + esc(wtText(d.weight)) + '</span>' : '');
      html += '<button type="button" class="rh-t ' + cls + (d.cash ? ' cash' : '') + (hasChg || d.cash ? '' : ' no-chg') +
        '" data-k="' + esc(d.id) + '" style="' + style + '" title="' + esc(tip) + '" aria-pressed="false">' + inner + '</button>';
    }
    box.innerHTML = html;

    /* 다시 그려도 눌러 둔 강조는 남긴다 */
    var sel = box.__sel || null;
    if (sel) {
      var all = box.querySelectorAll('.rh-t');
      var found = false;
      for (var z = 0; z < all.length; z++) {
        if (all[z].getAttribute('data-k') === sel) { found = true; break; }
      }
      if (!found) box.__sel = null;
      else for (var z2 = 0; z2 < all.length; z2++) {
        if (all[z2].getAttribute('data-k') === sel) { all[z2].classList.add('on'); all[z2].setAttribute('aria-pressed', 'true'); }
      }
    }

    if (legendEl) legendEl.innerHTML = legendHtml(held, scale);
  }

  function bind(box) {
    if (box.__rhBound) return;
    box.__rhBound = true;
    box.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('.rh-t') : null;
      if (!t || !box.contains(t)) return;
      var k = t.getAttribute('data-k');
      box.__sel = (box.__sel === k) ? null : k;
      var all = box.querySelectorAll('.rh-t');
      for (var i = 0; i < all.length; i++) {
        var on = all[i].getAttribute('data-k') === box.__sel;
        all[i].classList.toggle('on', on);
        all[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    });
  }

  /* box: 타일이 들어갈 상자(#rebHeatBox) · legendEl: 색 눈금 · noteEl: 제목 옆 설명
     items: [{ id, sym, name, cash, weight(%), value, chg(%|null) }] */
  function draw(box, legendEl, noteEl, items, opts) {
    if (!box) return;
    box.__items = items || [];
    box.__opts = opts || {};
    box.__legendEl = legendEl || null;
    box.__noteEl = noteEl || null;
    bind(box);
    render(box);
    if (w.ResizeObserver && !box.__ro) {
      box.__ro = new ResizeObserver(function () {
        if (!document.body.contains(box) || !box.clientWidth) return;
        render(box);
      });
      box.__ro.observe(box);
    }
  }

  w.RebalHeat = { draw: draw, quote: quote, layout: layout, pctText: pctText };
})(window);
