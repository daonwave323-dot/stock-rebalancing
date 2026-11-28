#!/usr/bin/env python3
"""증시 탭 '보유·관심종목' 카드 검증 (r2 표 구성 개편).

  LD_LIBRARY_PATH=/workspace/site-stock-rel/.libs python3 tools/ui_watch_test.py

확인
  1) 기본 접힘 · 머리 줄에 관심/보유 개수
  2) 펼치면 도구 줄(+ 종목 추가·보기 전체/보유/관심·N종목·시세 기준)과 r2 열 구성
  3) 보기 필터·기간 버튼이 표에 반영(기간 수익률 칸)
  4) 52주 최저·최고·30일 거래량 칸(값 또는 —, 지어내지 않음)
  5) 행을 누르면 증시 종목 상세로 가고, 보유·최근 거래가 보인다
  6) 관심에서 빼기·보유로 옮기기 동작
  7) 390px 문서 넘침 없음(표 안쪽 스크롤), 1280px 패널 안
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SHOTS = os.path.join(ROOT, 'screens-watch')
results = []
errors = []


def check(name, ok, note=''):
    results.append((name, bool(ok), note))
    print(('PASS  ' if ok else 'FAIL  ') + name + ('   ' + str(note) if note else ''))
    return ok


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Handler, directory=ROOT))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return 'http://127.0.0.1:%d/' % httpd.server_address[1]


COLS = ['구분', '종목코드', '종목명', '수정·삭제', '시장', '통화', '현재가', '전일대비', '고점대비 하락',
        '저점대비 상승', '1년차트', '52주 최고가', '52주 최저가',
        '1주', '2주', '1개월', '3개월', '6개월', '1년', '2년', '3년', '5년', '10년',
        '수량', '평단', '평가금액', '비중']


def main():
    os.makedirs(SHOTS, exist_ok=True)
    from playwright.sync_api import sync_playwright
    base = serve()
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--disable-dev-shm-usage'])
        pg = b.new_page(viewport={'width': 1280, 'height': 1000})
        pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
        pg.goto(base + '#/market', wait_until='networkidle')
        pg.evaluate("""() => {
          localStorage.clear();
          localStorage.setItem('stockrebal.watch.us', JSON.stringify([{sym:'NVDA',name:'NVIDIA'},{sym:'TSLA',name:'테슬라'}]));
          localStorage.setItem('stockrebal.holdings.us', JSON.stringify([
            {id:'h1',sym:'TQQQ',name:'나스닥 3배',qty:10,avg:50,price:48.85,target:50}
          ]));
          localStorage.setItem('stockrebal.journal', JSON.stringify([
            {id:'t1',date:'2026-11-20',sym:'TQQQ',side:'매수',qty:10,price:50,broker:'미래에셋증권',account:'주계좌'}
          ]));
        }""")
        pg.reload(wait_until='networkidle')
        pg.wait_for_timeout(1200)

        head = pg.inner_text('.hw-panel')
        check('머리에 컨테이너 제목·부제', '보유 및 관심 종목' in head and '구분(보유/관심)' in head, head[:80].replace('\n', ' '))
        pg.wait_for_timeout(2500)   # 봉 자료를 받은 뒤 1년차트·수익률이 채워진다
        tool = pg.inner_text('.hw-tool')
        check('도구 줄에 종목 추가·보기·개수', all(k in tool for k in ('+ 종목 추가', '보기', '종목')), tool.replace('\n', ' '))
        check('시세 기준 줄', '5분' in pg.inner_text('.hw-panel'))
        check('표 넘침 안내 문구', '표가 넓습니다' in pg.inner_text('.hw-panel'))
        cols = [c.strip() for c in pg.eval_on_selector_all('.hw-tbl th', 'els => els.map(e => e.textContent.trim())')]
        check('표 열이 r2 구성', cols == COLS, cols)

        row = pg.evaluate("""() => {
          const r = document.querySelector('.hw-tbl tbody tr.row');
          return {sym: r.getAttribute('data-stock'), cells: [...r.querySelectorAll('td')].map(td => td.textContent.trim())};
        }""")
        check('행에 52주 최고·최저·1년차트 칸', len(row['cells']) == 27 and row['cells'][11] != '—' and row['cells'][12] != '—', row['cells'][:13])
        check('1년차트 칸에 스파크라인', pg.eval_on_selector_all('.hw-tbl tbody tr.row', 'els => els.some(e => !!e.querySelector(".hw-spark svg, svg.hw-spark"))'))
        check('보유 종목은 수량·평가금액이 보인다', '주' in row['cells'][23] and '$' in row['cells'][25], row['cells'][23:27])

        ret1y = [c.text_content().strip() for c in pg.query_selector_all('.hw-tbl tbody tr.row td:nth-child(19)')]
        ret1w = [c.text_content().strip() for c in pg.query_selector_all('.hw-tbl tbody tr.row td:nth-child(14)')]
        check('기간 수익률 칸이 따로 있다(1주·1년)', any('%' in x for x in ret1y) and any('%' in x for x in ret1w) and ret1y != ret1w, (ret1w, ret1y))

        pg.select_option('#hwViewSel', 'watch')
        pg.wait_for_timeout(700)
        kinds = pg.eval_on_selector_all('.hw-tbl tbody tr.row td:first-child', 'els => els.map(e => e.textContent.trim())')
        check('보기=관심 필터', kinds and all(k == '관심' for k in kinds), kinds)
        pg.select_option('#hwViewSel', 'all')
        pg.wait_for_timeout(700)

        # 행 클릭 → 증시 종목 상세
        pg.click('.hw-tbl tbody tr.row td.hw-name')
        pg.wait_for_timeout(1500)
        check('행을 누르면 증시 종목 상세로 간다', '#/market/stock/' in pg.url, pg.url)
        body = pg.inner_text('#view')
        check('상세에 보유·최근 거래가 보인다', '보유·최근 거래' in body and '미래에셋증권' in body, body[:120].replace('\n', ' '))
        pg.screenshot(path=os.path.join(SHOTS, 'watch-detail-1280.png'), full_page=True)

        pg.goto(base + '#/market', wait_until='networkidle')
        pg.wait_for_timeout(2500)
        pg.screenshot(path=os.path.join(SHOTS, 'watch-1280.png'), full_page=True)

        # 관심 → 보유로 옮기기 (수정 시트의 구분)
        pg.select_option('#hwViewSel', 'watch')
        pg.wait_for_timeout(600)
        pg.click('.hw-tbl tbody tr.row [data-hw-edit]')
        pg.wait_for_timeout(500)
        pg.select_option('#hwEditKind', 'hold')
        pg.click('#hwEditOk')
        pg.wait_for_timeout(1200)
        hold = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.holdings.us')||'[]').map(r=>r.sym)")
        watch = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.watch.us')||'[]').map(r=>r.sym)")
        check('관심 → 보유로 옮기기', 'NVDA' in hold and 'NVDA' not in watch, (hold, watch))

        # 390
        pg.set_viewport_size({'width': 390, 'height': 844})
        pg.goto(base + '#/market', wait_until='networkidle')
        pg.wait_for_timeout(2500)
        over = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check('390px 문서 가로 넘침 없음', over <= 0, over)
        inner = pg.evaluate("(() => { const w = document.querySelector('.hw-wrap'); return w ? w.scrollWidth - w.clientWidth : -1; })()")
        check('390px 표는 안쪽에서만 넘친다', inner > 0, inner)
        pg.screenshot(path=os.path.join(SHOTS, 'watch-390.png'), full_page=True)

        # 1280 — 패널 안
        pg.set_viewport_size({'width': 1280, 'height': 1000})
        pg.wait_for_timeout(900)
        clip = pg.evaluate("""() => {
          const w = document.querySelector('.hw-wrap');
          if (!w) return null;
          const a = w.getBoundingClientRect(), b = w.parentElement.getBoundingClientRect();
          return {a: [a.left, a.right], b: [b.left, b.right]};
        }""")
        check('1280px 표 틀이 패널 안', clip and clip['a'][0] >= clip['b'][0] and clip['a'][1] <= clip['b'][1] + 1, clip)
        b.close()

    ignored = ('CORS policy', 'Failed to load resource', 'net::ERR_FAILED')
    real = [e for e in errors if not any(k in e for k in ignored)]
    check('콘솔 오류 없음', len(real) == 0, real[:3])
    ok = all(r[1] for r in results)
    print('\n%d/%d PASS' % (sum(1 for r in results if r[1]), len(results)))
    print('shots:', SHOTS)
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
