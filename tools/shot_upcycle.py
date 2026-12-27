#!/usr/bin/env python3
"""사본 화면 점검·시안 캡처 — 2026-12-27

  python3 tools/shot_upcycle.py [--out DIR]

로컬 http.server 로 사본을 띄우고 헤드리스 크로미움(Playwright)으로
  1) 매수 지표(반도체 SOXL) 화면의 '거시·업황 숫자' 카드 — 디램 현물가만
  2) 증시 탭 화면의 '국내 수급·심리' 패널 — VKOSPI·고객예탁금·신용잔고
  3) 판단일지 화면의 '예측 채점' 패널
을 캡처하고 콘솔 오류·넘침·배치(두 탭으로 나뉘었는지)를 확인한다.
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

FORE_RULE = {"horizon": 30, "basis": "NDX",
             "text": "30거래일 뒤 ^NDX 수익률 — 매수는 +면 적중, 매도는 −면 적중, 관망은 |수익률| <3% 안이면 적중"}

SAMPLES = [
    # (id, date, sym, name, side, qty, price, call, note, evidence, memo, pass)
    ("s01", "2026-09-01", "TQQQ", "나스닥 3배", "매수", 120, 52.40, "매수", "90점 첫 진입 — 나눠 담기 시작", "공시·실적", "점수 91.2 · 첫 분할", True),
    ("s02", "2026-09-21", "SOXL", "반도체 3배", "매수", 200, 44.10, "매수", "반도체 낙폭 과대 — 2차 분할", "뉴스", "점수 92.4 · 2차", True),
    ("s03", "2026-10-01", "SOXL", "반도체 3배", "매도", 200, 38.20, "매도", "업황 브레이크 — 비중 줄이기", "공시·실적", "2단계 브레이크 경고", True),
    ("s04", "2026-11-02", "QQQ", "나스닥 100", "관망", 0, 0, "관망", "방향 볼 때까지 쉰다", "내 추측", "관망 — 반등은 아직", False),
    ("s05", "2026-11-10", "TQQQ", "나스닥 3배", "매수", 150, 48.90, "매수", "낙폭 12% · 규칙대로 소액", "뉴스", "점수 90.6", True),
    ("s06", "2026-11-16", "TQQQ", "나스닥 3배", "매수", 100, 46.20, "매수", "추가 하락 분할 3차", "내 추측", "점수 91.8", True),
    ("s07", "2026-11-23", "QQQ", "나스닥 100", "관망", 0, 0, "관망", "연말 랠리 확인 전 관망", "뉴스", "관망", False),
    ("s08", "2026-12-07", "SOXL", "반도체 3배", "매수", 180, 36.40, "매수", "반도체 되돌림 — 다시 시작", "공시·실적", "점수 90.1", True),
    ("s09", "2026-12-22", "TQQQ", "나스닥 3배", "매수", 100, 53.10, "매수", "연말 분할 1차", "내 추측", "점수 92.0", True),
]


def seed_js():
    recs = []
    for i, (rid, date, sym, name, side, qty, price, call, note, ev, memo, pass_) in enumerate(SAMPLES):
        recs.append({
            "id": rid, "grp": "g" + rid, "date": date, "sym": sym, "name": name, "side": side,
            "qty": qty, "price": price, "broker": "미래에셋증권", "account": "", "market": "us",
            "memo": memo, "createdAt": date + "T14:00:00.000Z", "evidence": ev,
            "fore": {"call": call, "note": note, "at": date + "T14:00:00.000Z", "rule": FORE_RULE, "locked": True},
            "history": [], "principles": {"checked": 3 if pass_ else 2, "total": 3, "pass": pass_,
                                          "checkedList": ["p1", "p2", "p3"] if pass_ else ["p1", "p2"]},
            "stance": "buy", "homeScore": 91.0,
        })
    pr = [{"id": "p1", "text": "특이점 점수 90 이상에서만 산다"},
          {"id": "p2", "text": "한 번에 다 사지 않고 3번에 나눠 들어간다"},
          {"id": "p3", "text": "반도체는 업황 브레이크를 함께 본다"}]
    return (
        AUTH_OFF +
        "localStorage.setItem('stockrebal.journal', %s);"
        "localStorage.setItem('stockrebal.principles', %s);"
        "localStorage.setItem('stockrebal.gauge.state', JSON.stringify({target:'sox', mode:'auto', manual:{}, open:{}, edited:false}));"
        "localStorage.setItem('stockrebal.basis', '\"close\"');"
    ) % (json.dumps(json.dumps(recs)), json.dumps(json.dumps(pr)))


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    h = functools.partial(Handler, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", 0), h)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, "http://127.0.0.1:%d/" % httpd.server_address[1]


def clip_shot(pg, selector, path, pad=0, extra_top=0, pad_top=None):
    """문서 좌표로 잘라 찍는다 — 고정 머리말이 덮이지 않게 스크롤하지 않고 full_page 클립을 쓴다."""
    pg.evaluate("window.scrollTo(0,0)")
    pg.wait_for_timeout(200)
    r = pg.evaluate("""(sel) => { const e=document.querySelector(sel); const b=e.getBoundingClientRect();
        return {x:b.left+scrollX, y:b.top+scrollY, w:b.width, h:b.height}; }""", selector)
    pt = pad if pad_top is None else pad_top
    x = max(0, r["x"] - pad); y = max(0, r["y"] - pt - extra_top)
    pg.screenshot(path=path, full_page=True, clip={"x": x, "y": y, "width": r["w"] + 2 * pad, "height": r["h"] + pad + pt + extra_top})
    return r


def run(outdir):
    os.makedirs(outdir, exist_ok=True)
    httpd, base = serve()
    report = {}
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=["--no-sandbox"])
        for label, vw, vh, mobile in (("desktop", 1100, 1400, False), ("mobile", 390, 844, True)):
            ctx = b.new_context(viewport={"width": vw, "height": vh}, device_scale_factor=2 if mobile else 1,
                                is_mobile=mobile, has_touch=mobile, service_workers="block")
            ctx.add_init_script(seed_js())
            # 바깥 사이트 요청(시세 직접 조회·CDN)은 사본 화면 점검에 필요 없다 — 끊어 둔다
            ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base) else route.abort())
            pg = ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.on("console", lambda m: errs.append("console:" + m.text) if m.type == "error" else None)

            # ---------- 1) 매수 지표 — 디램 현물가 카드만
            pg.goto(base + "#/gauge", wait_until="domcontentloaded")
            pg.wait_for_timeout(1500)
            if pg.locator('[data-target="sox"]').count():
                pg.click('[data-target="sox"]')
                pg.wait_for_timeout(900)
            pg.wait_for_selector("#gMacro", timeout=8000)
            report[label + "_gauge_errors"] = errs[:]
            report[label + "_macro_text"] = pg.inner_text("#gMacro")[:1200]
            report[label + "_macro_overflow"] = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            # 두 탭으로 나뉘었는지 — 매수 지표의 카드에는 디램만(VKOSPI·예탁금 자료 없음)
            report[label + "_gauge_has_dram"] = pg.evaluate("document.querySelector('#gMacro .macro-card').innerText.indexOf('D램') >= 0")
            report[label + "_gauge_card_has_vkospi"] = pg.evaluate("document.querySelector('#gMacro .macro-card').innerText.indexOf('VKOSPI') >= 0")
            report[label + "_gauge_card_has_deposit"] = pg.evaluate("document.querySelector('#gMacro .macro-card').innerText.indexOf('예탁금') >= 0")
            # 밸류게이지 카드 아래에 붙은 모습 — 카드 위/아래 위치
            box = pg.evaluate("""() => { const a=document.querySelector('.g-card'), b=document.querySelector('#gMacro');
              const r1=a.getBoundingClientRect(), r2=b.getBoundingClientRect(); return {cardTop:r1.top+scrollY, cardH:r1.height, macroTop:r2.top+scrollY, macroH:r2.height}; }""")
            report[label + "_macro_box"] = box
            pg.evaluate("document.querySelector('.g-card').scrollIntoView({block:'start'})")
            pg.wait_for_timeout(300)
            pg.screenshot(path=os.path.join(outdir, "gauge-" + label + "-top.png"))
            clip_shot(pg, "#gMacro", os.path.join(outdir, "macro-el-" + label + ".png"), pad=14)
            # 최종 시안 — 매수 지표의 거시·업황 숫자 카드(디램 현물가)
            clip_shot(pg, "#gMacro", os.path.join(outdir, "final-macro-" + label + ".png"), pad=12, pad_top=0)
            if mobile:
                # 폰은 고정 하단 탭바가 문서 클립 가운데에 찍히므로 패널 하나만 딴다
                clip_shot(pg, "#gMacro", os.path.join(outdir, "final-macro-mobile-card.png"), pad=10, pad_top=0)

            # ---------- 2) 증시 탭 — 국내 수급·심리(VKOSPI·예탁금·신용잔고)
            errs.clear()
            pg.goto(base + "#/market", wait_until="domcontentloaded")
            pg.wait_for_timeout(1500)
            pg.wait_for_selector("#mMacro", timeout=10000)
            pg.wait_for_timeout(600)
            report[label + "_market_errors"] = errs[:]
            report[label + "_market_macro_text"] = pg.inner_text("#mMacro")[:1200]
            report[label + "_market_macro_overflow"] = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            report[label + "_market_has_vkospi"] = pg.evaluate("document.querySelector('#mMacro').innerText.indexOf('VKOSPI') >= 0")
            report[label + "_market_has_dram"] = pg.evaluate("document.querySelector('#mMacro').innerText.indexOf('D램') >= 0")
            report[label + "_market_has_deposit"] = pg.evaluate("document.querySelector('#mMacro').innerText.indexOf('예탁금') >= 0")
            report[label + "_market_panels"] = pg.evaluate("Array.from(document.querySelectorAll('#view > .panel, #view .panel')).slice(0,4).map(e=>e.querySelector('h2,h3')?e.querySelector('h2,h3').innerText.slice(0,20):(e.id||e.className.slice(0,24)))")
            clip_shot(pg, "#mMacro", os.path.join(outdir, "final-market-macro-" + label + ".png"), pad=12, pad_top=0)
            pg.screenshot(path=os.path.join(outdir, "market-" + label + "-top.png"))

            # ---------- 3) 판단일지 — 예측 채점
            errs.clear()
            pg.goto(base + "#/journal", wait_until="domcontentloaded")
            pg.wait_for_timeout(1500)
            pg.wait_for_selector("#jGrade", timeout=8000)
            report[label + "_journal_errors"] = errs[:]
            report[label + "_grade_text"] = pg.inner_text("#jGrade")[:1600]
            report[label + "_grade_overflow"] = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            report[label + "_counts"] = pg.evaluate("""() => { const t=document.querySelector('#jGrade .jg-sum'); return t? t.innerText : ''; }""")
            clip_shot(pg, "#jGrade", os.path.join(outdir, "grade-el-" + label + ".png"), pad=14)
            if mobile:
                clip_shot(pg, "#jGrade", os.path.join(outdir, "final-grade-mobile-card.png"), pad=10)
            clip_shot(pg, ".jtbl-wrap", os.path.join(outdir, "table-" + label + ".png"), pad=10)
            # 최종 시안 — 요약 줄(근거 등급)부터 예측 채점 패널까지
            r1 = pg.evaluate("""() => { const a=document.querySelector('.j-strip'); const b=a.getBoundingClientRect(); return {y:b.top+scrollY}; }""")
            r2 = pg.evaluate("""() => { const b=document.querySelector('#jGrade').getBoundingClientRect(); return {y:b.bottom+scrollY}; }""")
            pg.screenshot(path=os.path.join(outdir, "final-grade-" + label + ".png"), full_page=True,
                          clip={"x": 0, "y": max(0, r1["y"] - 14), "width": vw, "height": r2["y"] - r1["y"] + 28})

            # 필터 동작 — 대기 중
            btn = pg.locator('[data-forefilter="wait"]')
            if btn.count():
                btn.click()
                pg.wait_for_timeout(500)
                report[label + "_wait_items"] = pg.locator("#jGrade .jg-item").count()
                pg.locator('[data-forefilter="done"]').click()
                pg.wait_for_timeout(500)
                report[label + "_done_items"] = pg.locator("#jGrade .jg-item").count()
                pg.locator('[data-forefilter="all"]').click()
                pg.wait_for_timeout(400)

            # 예측 입력 폼 — 마감 안내 (매매 기록 추가 열기)
            if pg.locator('#jNewTrade').count():
                pg.click('#jNewTrade')
                pg.wait_for_timeout(500)
                pg.fill('#jDate', '2026-10-01')
                pg.dispatch_event('#jDate', 'change')
                pg.wait_for_timeout(200)
                report[label + "_deadline_note"] = pg.inner_text('#jForeDeadline') if pg.locator('#jForeDeadline').count() else ''
                pg.fill('#jDate', '2026-12-22')
                pg.dispatch_event('#jDate', 'change')
                pg.wait_for_timeout(200)
                report[label + "_deadline_note_today"] = pg.inner_text('#jForeDeadline') if pg.locator('#jForeDeadline').count() else ''
                clip_shot(pg, '#jForeDeadline', os.path.join(outdir, "form-deadline-" + label + ".png"), pad=8, extra_top=170)
            ctx.close()
        b.close()
    httpd.shutdown()
    return report


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "shots-upcycle"))
    a = ap.parse_args()
    rep = run(a.out)
    print(json.dumps(rep, ensure_ascii=False, indent=1))
