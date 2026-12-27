#!/usr/bin/env python3
"""보유 히트맵 시안 캡처 — 2026-12-27

  python3 tools/shot_heatmap.py [--out DIR]

로컬 http.server 로 사본을 띄우고 헤드리스 크로미움(Playwright)으로
리밸런싱 탭(#/rebalance)의 '현재 비중 vs 목표 비중' 패널(안에 보유 히트맵)을
데스크톱(1100px)·모바일(390px)으로 찍는다.

미리 채우는 보유는 시안용 예시 — 수량·평단·목표는 앱의 '예시로 채우기'와 같은 방식의
가짜 입력이고, 가격과 등락률은 전부 data/live.json 의 실제 값(2026-12-24 미장 마감)이다.
"""
import argparse
import functools
import http.server
import json
import os
import socketserver
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

AUTH_OFF = "try{localStorage.setItem('stockrebal.authCfg', JSON.stringify({supabaseUrl:'',supabaseAnonKey:''}));}catch(e){}"

# 시안용 예시 보유 (미국장) — price 는 비워 둔다(화면의 autoFill 이 data/live.json 값으로 채운다)
US_ROWS = [
    {"id": "h1", "sym": "TQQQ", "name": "나스닥 3배", "qty": 100, "avg": 60, "price": None, "target": 25, "priceSrc": "auto"},
    {"id": "h2", "sym": "SOXL", "name": "반도체 3배", "qty": 100, "avg": 90, "price": None, "target": 20, "priceSrc": "auto"},
    {"id": "h3", "sym": "QQQ", "name": "나스닥100", "qty": 8, "avg": 600, "price": None, "target": 20, "priceSrc": "auto"},
    {"id": "h4", "sym": "QLD", "name": "나스닥 2배", "qty": 20, "avg": 95, "price": None, "target": 10, "priceSrc": "auto"},
    {"id": "h5", "sym": "NVDA", "name": "엔비디아", "qty": 30, "avg": 130, "price": None, "target": 10, "priceSrc": "auto"},
    {"id": "h6", "sym": "GOOGL", "name": "알파벳", "qty": 12, "avg": 180, "price": None, "target": 5, "priceSrc": "auto"},
    {"id": "h7", "sym": "CASH", "name": "현금", "qty": 2000, "avg": 1, "price": 1, "target": 0, "priceSrc": "auto"},
]

KR_ROWS = [
    {"id": "k1", "sym": "005930", "name": "삼성전자", "qty": 100, "avg": 150000, "price": None, "target": 40, "priceSrc": "auto"},
    {"id": "k2", "sym": "000660", "name": "SK하이닉스", "qty": 10, "avg": 900000, "price": None, "target": 40, "priceSrc": "auto"},
    {"id": "k3", "sym": "CASH", "name": "현금", "qty": 2000000, "avg": 1, "price": 1, "target": 0, "priceSrc": "auto"},
]

# 시세 목록에 없는 종목 하나 — 회색 '—' 칸 확인용
NOCHG_ROWS = [
    {"id": "n1", "sym": "TQQQ", "name": "나스닥 3배", "qty": 100, "avg": 60, "price": None, "target": 50, "priceSrc": "auto"},
    {"id": "n2", "sym": "ZZZZ", "name": "시세 없는 종목", "qty": 50, "avg": 10, "price": 12.34, "target": 30, "priceSrc": "manual"},
    {"id": "n3", "sym": "CASH", "name": "현금", "qty": 1000, "avg": 1, "price": 1, "target": 0, "priceSrc": "auto"},
]


def seed_js(us_rows, kr_rows, market="us"):
    return (
        AUTH_OFF +
        "localStorage.setItem('stockrebal.holdings.us', %s);"
        "localStorage.setItem('stockrebal.holdings.kr', %s);"
        "localStorage.setItem('stockrebal.settings.us', JSON.stringify({total:0, band:5}));"
        "localStorage.setItem('stockrebal.settings.kr', JSON.stringify({total:0, band:5}));"
        "localStorage.setItem('stockrebal.rebal.split', '1');"
        "localStorage.setItem('stockrebal.rebal.market', '\"%s\"');"
    ) % (json.dumps(json.dumps(us_rows)), json.dumps(json.dumps(kr_rows)), market)


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    h = functools.partial(Handler, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", 0), h)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, "http://127.0.0.1:%d/" % httpd.server_address[1]


def clip_shot(pg, selector, path, pad=0, pad_top=None, extra_top=0):
    pg.evaluate("window.scrollTo(0,0)")
    pg.wait_for_timeout(200)
    r = pg.evaluate("""(sel) => { const e=document.querySelector(sel); const b=e.getBoundingClientRect();
        return {x:b.left+scrollX, y:b.top+scrollY, w:b.width, h:b.height}; }""", selector)
    pt = pad if pad_top is None else pad_top
    x = max(0, r["x"] - pad); y = max(0, r["y"] - pt - extra_top)
    pg.screenshot(path=path, full_page=True, clip={"x": x, "y": y, "width": r["w"] + 2 * pad, "height": r["h"] + pad + pt + extra_top})
    return r


def heat_state(pg):
    return pg.evaluate("""() => {
      const box = document.querySelector('#rebHeatBox');
      if (!box) return {missing: true};
      const tiles = Array.from(box.querySelectorAll('.rh-t')).map(t => {
        const b = t.getBoundingClientRect();
        const n = t.querySelector('.rh-n'), c = t.querySelector('.rh-c'), w = t.querySelector('.rh-w');
        const fit = (el) => !el || getComputedStyle(el).display === 'none' || el.scrollWidth <= el.clientWidth + 1;
        return { k: t.getAttribute('data-k'), cls: t.className, text: t.innerText.replace(/\\n/g,' | '),
          w: Math.round(b.width), h: Math.round(b.height), bg: getComputedStyle(t).backgroundColor,
          fitName: fit(n), fitChg: fit(c), on: t.classList.contains('on') };
      });
      return { note: (document.querySelector('#rebHeatNote')||{}).innerText || '',
        legend: (document.querySelector('#rebHeatLegend')||{}).innerText || '',
        boxW: box.clientWidth, boxH: box.clientHeight, empty: (box.querySelector('.rh-empty')||{}).innerText || '',
        tiles };
    }""")


def generic_errors(errs):
    # 로컬 서버 밖으로 나가는 요청(시세 직접 조회 등)은 이 점검에서 끊는다 — 그 실패는 화면 오류가 아니다
    return [e for e in errs if 'ERR_FAILED' not in e and 'Failed to load resource' not in e]


def run(outdir):
    os.makedirs(outdir, exist_ok=True)
    httpd, base = serve()
    rep = {}
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=["--no-sandbox"])
        for label, vw, vh, mobile in (("desktop", 1100, 1500, False), ("mobile", 390, 844, True)):
            ctx = b.new_context(viewport={"width": vw, "height": vh}, device_scale_factor=2 if mobile else 1,
                                is_mobile=mobile, has_touch=mobile, service_workers="block")
            ctx.add_init_script(seed_js(US_ROWS, [], "us"))
            ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base) else route.abort())
            pg = ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append("pageerror:" + str(e)))
            pg.on("console", lambda m: errs.append("console:" + m.text) if m.type == "error" else None)

            pg.goto(base + "#/rebalance", wait_until="domcontentloaded")
            pg.wait_for_selector("#rebHeatBox", timeout=10000)
            pg.wait_for_function("() => document.querySelectorAll('#rebHeatBox .rh-t').length > 0 || !!document.querySelector('#rebHeatBox .rh-empty')", timeout=10000)
            pg.wait_for_timeout(2500)   # live.json 적용·재렌더가 끝난 뒤
            rep[label + "_errors"] = generic_errors(errs)[:]
            rep[label + "_overflow"] = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            rep[label + "_heat"] = heat_state(pg)

            # 칸 누르기 → 강조 / 다시 누르면 해제
            first = pg.locator("#rebHeatBox .rh-t").first
            if first.count():
                first.click()
                pg.wait_for_timeout(150)
                rep[label + "_click_on"] = pg.evaluate("document.querySelectorAll('#rebHeatBox .rh-t.on').length")
                rep[label + "_click_on_k"] = pg.evaluate("(document.querySelector('#rebHeatBox .rh-t.on')||{}).getAttribute ? document.querySelector('#rebHeatBox .rh-t.on').getAttribute('data-k') : null")
                clip_shot(pg, "#rebHeatBox", os.path.join(outdir, "heat-selected-" + label + ".png"), pad=10)
                first.click()
                pg.wait_for_timeout(150)
                rep[label + "_click_off"] = pg.evaluate("document.querySelectorAll('#rebHeatBox .rh-t.on').length")

            # 시안 — 히트맵 블록만, 그리고 그 조상 패널 전체(막대·도넛·히트맵)
            rep[label + "_panel_box"] = clip_shot(pg, "#rebHeat", os.path.join(outdir, "heat-block-" + label + ".png"), pad=12)
            pg.evaluate("window.scrollTo(0,0)")
            r = pg.evaluate("""() => { const p = document.querySelector('#rebHeat').closest('.panel'); const b = p.getBoundingClientRect();
                return {x:b.left+scrollX, y:b.top+scrollY, w:b.width, h:b.height}; }""")
            pg.screenshot(path=os.path.join(outdir, "final-heat-" + label + ".png"), full_page=True,
                          clip={"x": max(0, r["x"] - 8), "y": max(0, r["y"] - 8), "width": r["w"] + 16, "height": r["h"] + 16})
            rep[label + "_fig_panel_box"] = r
            ctx.close()

        # ---------- 빈 상태: 보유 없음
        ctx = b.new_context(viewport={"width": 1100, "height": 1200}, service_workers="block")
        ctx.add_init_script(seed_js([], [], "us"))
        ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base) else route.abort())
        pg = ctx.new_page()
        e2 = []
        pg.on("pageerror", lambda e: e2.append("pageerror:" + str(e)))
        pg.goto(base + "#/rebalance", wait_until="domcontentloaded")
        pg.wait_for_selector("#rebHeatBox", timeout=10000)
        pg.wait_for_timeout(700)
        rep["empty_heat"] = heat_state(pg)
        rep["empty_errors"] = generic_errors(e2)[:]
        ctx.close()

        # ---------- 시세 없는 종목(회색 '—') + 국장 탭
        ctx = b.new_context(viewport={"width": 1100, "height": 1200}, service_workers="block")
        ctx.add_init_script(seed_js(NOCHG_ROWS, KR_ROWS, "us"))
        ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base) else route.abort())
        pg = ctx.new_page()
        e3 = []
        pg.on("pageerror", lambda e: e3.append("pageerror:" + str(e)))
        pg.goto(base + "#/rebalance", wait_until="domcontentloaded")
        pg.wait_for_selector("#rebHeatBox .rh-t", timeout=10000)
        pg.wait_for_timeout(700)
        rep["nochg_heat"] = heat_state(pg)
        rep["nochg_errors"] = generic_errors(e3)[:]
        # 국장 탭
        pg.click('[data-rebmkt="kr"]')
        pg.wait_for_timeout(1200)
        rep["kr_heat"] = heat_state(pg)
        clip_shot(pg, "#rebHeat", os.path.join(outdir, "heat-block-kr.png"), pad=12)
        rep["kr_errors"] = generic_errors(e3)[:]
        ctx.close()
        b.close()
    httpd.shutdown()
    return rep


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "shots-heatmap"))
    a = ap.parse_args()
    rep = run(a.out)
    print(json.dumps(rep, ensure_ascii=False, indent=1))
