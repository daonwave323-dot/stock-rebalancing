#!/usr/bin/env python3
"""리밸런싱 탭 — r2 구조 교체 검증 (헤드리스 크로미움).

  LD_LIBRARY_PATH=/workspace/site-stock-rel/.libs python3 tools/ui_rebalance_test.py

확인
  1) 미국장·국장 탭, 접히는 '리밸런싱 요약'(총 투자금·밴드·이탈 수·현금/주식 현재→목표·막대·총액·환율)
  2) 10열 표 — 현재 평가금액·현재 비중·목표 비중(입력)·목표 금액·조정 금액·해야 할 일·현재가·수량·비중 차이(밴드 이탈 배지)
     값이 손계산(현금 목표 = 100−종목 합, 밴드 안이면 조정 0, 1주 내림)과 같다
  3) 프리셋 표 — 불러오기·현재 세트로 저장·이름 변경·삭제
  4) 종목 추가 = 검색해서 담기(미국 티커·국내 이름·국내 초성), 코드+이름이 함께 들어간다
  5) 행 클릭 → 종목 상세(판단 요약·보유 입력·최근 거래·종목 거래 추가) — 저장이 보유·기록에 반영
  6) 환율 자동/직접, 두 시장 원화 합계
  7) 체결 붙여넣기, 잔고 파일(CSV) 가져오기
  8) 기록 저장 → holdings.us/kr 수량·평단 자동 갱신(새 기록만)
  9) 예전 한 벌 키(holdings·settings) → 미국장 이어받기
 10) 390px에서 문서 가로 넘침 없음(표는 안쪽 스크롤), 1280px 표가 패널 밖으로 잘리지 않음
"""
import functools
import http.server
import json
import math
import os
import socketserver
import sys
import threading

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SHOTS = os.path.join(ROOT, 'screens-reb')
LIVE = os.path.join(ROOT, 'data', 'live.json')

results = []
console_errors = []


def check(name, ok, note=''):
    results.append((name, bool(ok), note))
    print(('PASS  ' if ok else 'FAIL  ') + name + ('   ' + str(note) if note else ''))
    return ok


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    h = functools.partial(Handler, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(('127.0.0.1', 0), h)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, 'http://127.0.0.1:%d/' % httpd.server_address[1]


ROWS_JS = """() => {
  const out = [];
  document.querySelectorAll('#rebBody tr[data-row]').forEach(tr => {
    const g = k => { const n = tr.querySelector('[data-out^="' + k + '-"]'); return n ? n.textContent.trim() : ''; };
    const inp = tr.querySelector('input[data-k="target"]');
    out.push({
      id: tr.getAttribute('data-row'),
      name: tr.querySelector('.reb-nm') ? tr.querySelector('.reb-nm').textContent.trim() : '',
      code: tr.querySelector('.reb-code') ? tr.querySelector('.reb-code').textContent.trim() : '',
      value: g('value'), weight: g('weight'), tv: g('tv'), adj: g('adj'),
      todo: g('do'), price: g('px'), qty: g('qty'), diff: g('diff'),
      target: inp ? Number(inp.value) || 0 : null
    });
  });
  return out;
}"""


def rows_of(pg):
    return pg.evaluate(ROWS_JS)


def num(text):
    t = str(text).replace(',', '').replace('$', '').replace('원', '').replace('억', 'e8').replace('만', 'e4')
    t = t.replace('+', '').replace('−', '-')
    import re
    m = re.search(r'-?\d+(\.\d+)?', t)
    return float(m.group(0)) if m else 0.0


def plan_check(label, holdings, band, total=0):
    """rebPlan 규칙으로 표 값을 손계산해 비교한다."""
    base = sum((r['qty'] or 0) * (r['price'] or 0) for r in holdings) if not total else total
    stock_sum = sum(max(0, r['target'] or 0) for r in holdings if r['sym'] != 'CASH')
    cash_target = max(0, 100 - stock_sum)
    rows = rows_of_cache
    bad = []
    bysym = {}
    for r in rows:
        key = 'CASH' if '예수금' in r['code'] else r['code'].split(' ')[0].upper()
        bysym[key] = r
    buy = sell = 0
    for h in holdings:
        sym = 'CASH' if h['sym'] == 'CASH' else h['sym'].upper()
        row = bysym.get(sym)
        if not row:
            bad.append((sym, 'missing row'))
            continue
        val = (h['qty'] or 0) * (h['price'] or 0)
        weight = val / base * 100 if base else 0
        target = cash_target if sym == 'CASH' else max(0, h['target'] or 0)
        tv = base * target / 100
        diff = tv - val
        drift = weight - target
        out = sym != 'CASH' and base > 0 and abs(drift) > band + 1e-9
        if sym == 'CASH':
            adj = diff
        elif not out or not h['price']:
            adj = 0
        else:
            sh = math.floor(diff / h['price'] + 1e-9) if diff >= 0 else -math.floor(-diff / h['price'] + 1e-9)
            adj = sh * h['price']
        if sym == 'CASH':
            pass
        elif adj > 0:
            buy += adj
        else:
            sell += -adj
        if abs(num(row['value']) - abs(val)) > 1.5:
            bad.append((sym, 'value', row['value'], val))
        if abs(num(row['weight']) - round(weight, 1)) > 0.06:
            bad.append((sym, 'weight', row['weight'], weight))
        if abs(num(row['tv']) - abs(tv)) > 1.5:
            bad.append((sym, 'targetValue', row['tv'], tv))
        if abs(num(row['adj']) - adj) > 1.5:
            bad.append((sym, 'adjust', row['adj'], adj))
        if ('이탈' in row['diff']) != out:
            bad.append((sym, 'bandbadge', row['diff'], out))
        if abs(num(row['diff']) - drift) > 0.06:
            bad.append((sym, 'drift', row['diff'], drift))
    check(label + ' 표 숫자가 손계산과 같다', not bad, bad[:4])
    return buy, sell


rows_of_cache = []


def main():
    global rows_of_cache
    os.makedirs(SHOTS, exist_ok=True)
    live = json.load(open(LIVE, encoding='utf-8'))
    fx_live = (live.get('fx') or {}).get('usdkrw')
    if not fx_live:
        print('data/live.json 에 환율이 없습니다.')
        return 2

    from playwright.sync_api import sync_playwright
    httpd, base = serve()
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--disable-dev-shm-usage'])
        pg = b.new_page(viewport={'width': 1280, 'height': 1000})
        pg.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: console_errors.append('pageerror: ' + str(e)))

        pg.goto(base + '#/rebalance', wait_until='networkidle')
        pg.evaluate("localStorage.clear()")
        pg.reload(wait_until='networkidle')
        pg.wait_for_timeout(500)

        # 1) 탭·요약
        tabs = pg.eval_on_selector_all('[data-rebmkt]', "els => els.map(e => e.textContent.trim())")
        check('두 탭이 있다', len(tabs) == 2 and '미국장' in tabs[0] and '국장' in tabs[1], tabs)
        check('요약 카드는 기본 접힘', pg.evaluate("document.querySelector('#rebSumBody').hasAttribute('hidden')"))
        check('요약 첫 줄에 총 투자금·밴드', '총 투자금' in pg.inner_text('#rebSumCard') and '밴드' in pg.inner_text('#rebSumCard'))

        pg.click('#exampleRows')
        pg.wait_for_timeout(600)
        syms = pg.eval_on_selector_all('#rebBody tr[data-row] .reb-nm', 'els => els.map(e => e.textContent.trim())')
        check('예시로 채우기 — 3줄', len(syms) == 3, syms)
        check('행에 코드·평단이 함께 보인다', 'TQQQ' in pg.inner_text('#rebBody') and '평단' in pg.inner_text('#rebBody'))

        pg.click('#rebSumCard')
        pg.wait_for_timeout(300)
        check('요약을 펼치면 막대가 보인다', pg.is_visible('#rebSumBars .reb-bar'))
        check('총액·환율 줄이 보인다', pg.is_visible('#pfTotal') and pg.is_visible('#rebSumStrip'))
        pg.screenshot(path=os.path.join(SHOTS, 'r2-summary-1280.png'), full_page=True)

        # 2) 목표 비중 → 손계산
        for i, t in enumerate(['70', '10', '']):
            sel = '#rebTbl input[data-k="target"][data-i="%d"]' % i
            if pg.is_visible(sel):
                pg.fill(sel, t)
                pg.wait_for_timeout(250)
        pg.click('#rebSaveTargets')
        pg.wait_for_timeout(400)
        rows_of_cache = rows_of(pg)
        hold = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.holdings.us'))")
        plan_check('미국장(3줄)', hold, 5)
        print('   표:', [(r['name'], r['value'], r['weight'], r['tv'], r['adj'], r['todo']) for r in rows_of_cache])
        check('해야 할 일에 매수/매도와 주수가 있다',
              any('매수' in r['todo'] for r in rows_of_cache) and any('매도' in r['todo'] for r in rows_of_cache),
              [r['todo'] for r in rows_of_cache])
        pg.screenshot(path=os.path.join(SHOTS, 'r2-table-1280.png'), full_page=True)

        # 밴드
        pg.fill('#pfBand', '2')
        pg.wait_for_timeout(400)
        check('밴드를 바꾸면 요약 줄이 바뀐다', '±2' in pg.inner_text('#rebSumCard'), pg.inner_text('#rebSumCard').split('\n')[1])
        pg.fill('#pfBand', '5')
        pg.wait_for_timeout(300)

        # 3) 프리셋
        pg.click('[data-preset-act="apply"][data-idx="1"]')
        pg.wait_for_timeout(500)
        applied = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.holdings.us')).map(r => [r.sym, r.target])")
        check('프리셋 불러오기가 목표 비중을 바꾼다', dict(applied).get('TQQQ') == 30, applied)
        pg.click('#presetSave')
        pg.wait_for_timeout(400)
        pg.fill('#rebAskName', '내 세트')
        pg.click('#rebAskOk')
        pg.wait_for_timeout(500)
        saved = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.rebal.presets.us')||'[]')")
        check('현재 세트로 저장', any(x.get('name') == '내 세트' for x in saved), saved)
        pg.screenshot(path=os.path.join(SHOTS, 'r2-preset-1280.png'), full_page=True)

        # 4) 종목 추가 — 검색
        pg.click('#rebAdd')
        pg.wait_for_timeout(900)
        pg.fill('#rebFind', 'NVDA')
        pg.wait_for_timeout(500)
        hits = pg.eval_on_selector_all('.reb-pick', "els => els.slice(0,3).map(e => e.textContent.trim())")
        check('미국 티커 검색 결과가 나온다', any('NVDA' in h for h in hits), hits)
        pg.click('.reb-pick')
        pg.wait_for_timeout(600)
        newrows = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.holdings.us')).map(r => [r.sym, r.name])")
        check('고른 종목이 코드+이름으로 들어간다', any(r[0] == 'NVDA' and r[1] for r in newrows), newrows)

        # 5) 행 클릭 → 종목 상세
        pg.click('#rebBody tr[data-row] td.reb-c-name')
        pg.wait_for_timeout(1200)
        sheet = pg.inner_text('#rebModal')
        check('상세에 보유 KPI·최근 거래가 있다',
              all(k in sheet for k in ('보유 수량', '평균단가', '평가금액', '손익')) and ('최근 거래' in sheet or '거래 기록이 아직 없습니다' in sheet),
              sheet[-180:].replace('\n', ' '))
        btns = pg.eval_on_selector_all('.symdet-actions button', 'els => els.map(e => e.textContent.trim())')
        check('상세 버튼 — 이 종목 거래 추가·재무제표에서 보기·종목 비교에 넣기',
              btns[:3] == ['이 종목 거래 추가', '재무제표에서 보기', '종목 비교에 넣기'], btns)
        check('상세에 1년 차트 칸이 있다', pg.is_visible('#symChart'))
        pg.screenshot(path=os.path.join(SHOTS, 'r2-sheet-1280.png'))
        pg.click('[data-sheet-close]')
        pg.wait_for_timeout(300)
        # 수량·평단·목표는 표의 [수정]에서 — 거래 추가도 그 편집 창에서
        pg.click('#rebBody tr[data-row] [data-edit-row]')
        pg.wait_for_timeout(900)
        before = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.holdings.us')).find(r=>r.sym==='TQQQ')")
        pg.click('[data-trade-toggle]')
        pg.wait_for_timeout(300)
        pg.fill('#rebTradeQty', '5')
        pg.fill('#rebTradePrice', '50')
        pg.fill('#rebTradeBroker', '미래에셋증권')
        pg.fill('#rebTradeAccount', '주계좌')
        pg.screenshot(path=os.path.join(SHOTS, 'r2-sheet-trade-1280.png'))
        pg.click('[data-trade-save]')
        pg.wait_for_timeout(800)
        after = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.holdings.us')).find(r=>r.sym==='TQQQ')")
        jr = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.journal')||'[]')")
        check('종목 거래 추가가 보유 수량을 늘린다', after and abs(after['qty'] - (before['qty'] + 5)) < 1e-6, (before['qty'], after['qty'] if after else None))
        check('종목 거래 추가가 매매 기록에 남는다', jr and jr[-1]['sym'] == 'TQQQ' and jr[-1]['broker'] == '미래에셋증권', jr[-1] if jr else None)

        # 6) 환율·두 시장 합계
        strip = pg.inner_text('#rebSumStrip')
        check('합계 줄에 미국장·국장·합계', all(k in strip for k in ('미국장 (달러)', '국장 (원)', '두 시장 합계')), strip.replace('\n', ' ')[:120])
        pg.fill('#fxRate', '1400')
        pg.dispatch_event('#fxRate', 'change')
        pg.wait_for_timeout(600)
        check('직접 환율이 저장된다', abs(pg.evaluate("(JSON.parse(localStorage.getItem('stockrebal.fx')||'{}').usdkrw||0)") - 1400) < 0.01)
        pg.click('#fxAuto')
        pg.wait_for_timeout(500)
        check('자동 환율로 되돌아간다', abs(float(pg.input_value('#fxRate')) - float(fx_live)) < 0.01)

        # 7) 체결 붙여넣기
        pg.click('#pasteBtn')
        pg.wait_for_timeout(400)
        pg.fill('#pasteTxt', 'SOXL 3 36.57 90')
        pg.click('#pasteApply')
        pg.wait_for_timeout(700)
        soxl = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.holdings.us')).find(r=>r.sym==='SOXL')")
        check('체결 붙여넣기가 수량·평단을 바꾼다', soxl and abs(soxl['qty'] - 3) < 1e-6 and abs(soxl['avg'] - 90) < 1e-6, soxl)

        # 8) 잔고 파일(CSV) 가져오기
        csv = os.path.join(SHOTS, 'balance.csv')
        open(csv, 'w', encoding='utf-8').write('종목명,종목코드,보유수량,매입평균가\n엔비디아,NVDA,7,120.5\n')
        pg.set_input_files('#fileImp', csv)
        pg.wait_for_timeout(1200)
        nv = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.holdings.us')).find(r=>r.sym==='NVDA')")
        check('잔고 CSV로 수량·평단을 넣는다', nv and abs(nv['qty'] - 7) < 1e-6 and abs(nv['avg'] - 120.5) < 1e-6, nv)
        check('가져오기 결과를 화면에 적는다', 'balance.csv' in pg.inner_text('#pxNotice'), pg.inner_text('#pxNotice')[:120])

        # 9) 국장 — 이름·초성 검색
        pg.click('[data-rebmkt="kr"]')
        pg.wait_for_timeout(500)
        pg.click('#rebAdd')
        pg.wait_for_timeout(900)
        pg.fill('#rebFind', '삼성')
        pg.wait_for_timeout(500)
        kr_hits = pg.eval_on_selector_all('.reb-pick', 'els => els.slice(0,3).map(e => e.textContent.trim())')
        check('국내 이름으로 찾는다', any('삼성' in h for h in kr_hits), kr_hits)
        pg.fill('#rebFind', 'ㅅㅅ')
        pg.wait_for_timeout(500)
        cho_hits = pg.eval_on_selector_all('.reb-pick', 'els => els.slice(0,3).map(e => e.textContent.trim())')
        check('국내 초성으로 찾는다', any('삼성' in h for h in cho_hits), cho_hits)
        pg.click('.reb-pick')
        pg.wait_for_timeout(600)
        krh = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.holdings.kr')).map(r=>[r.sym,r.name])")
        check('국장 줄에 코드+한글 이름', bool(krh) and len(krh[0][0]) == 6 and any('가' <= ch <= '힣' for ch in (krh[0][1] or '')), krh)

        # 10) 기록 저장 → 보유 갱신
        pg.goto(base + '#/journal', wait_until='networkidle')
        pg.wait_for_timeout(700)
        heads = pg.eval_on_selector_all('.jtbl th', 'els => els.map(e => e.textContent.trim())')
        check('기록 표 열이 r2 순서', heads[:10] == ['날짜', '증권사', '계좌', '구분', '종목코드', '종목명', '시장', '수량', '가격', '금액'], heads)
        pg.fill('#jSym', 'TQQQ')
        pg.dispatch_event('#jSym', 'change')
        pg.wait_for_timeout(700)
        check('종목코드를 넣으면 이름·시장이 채워진다', bool(pg.input_value('#jName')) and pg.input_value('#jMarket') == 'us',
              (pg.input_value('#jName'), pg.input_value('#jMarket')))
        pg.fill('#jQty', '4')
        pg.fill('#jPrice', '40')
        pg.wait_for_timeout(300)
        check('금액이 수량×가격으로 채워진다', pg.input_value('#jAmount') == '160', pg.input_value('#jAmount'))
        before2 = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.holdings.us')).find(r=>r.sym==='TQQQ')")
        pg.fill('#jBroker', '키움증권')
        pg.click('#jForm button[type="submit"]')
        pg.wait_for_timeout(800)
        after2 = pg.evaluate("JSON.parse(localStorage.getItem('stockrebal.holdings.us')).find(r=>r.sym==='TQQQ')")
        check('기록 저장이 보유 수량을 늘린다', after2 and abs(after2['qty'] - (before2['qty'] + 4)) < 1e-6, (before2['qty'], after2['qty'] if after2 else None))
        pg.screenshot(path=os.path.join(SHOTS, 'journal-1280.png'), full_page=True)

        # 11) 예전 키 → 미국장 이어받기
        pg.evaluate("""() => {
          localStorage.clear();
          localStorage.setItem('stockrebal.holdings', JSON.stringify([{id:'x1',sym:'SOXL',qty:10,avg:30,price:36.57,target:100}]));
          localStorage.setItem('stockrebal.settings', JSON.stringify({total:500,band:4}));
        }""")
        pg.goto(base + '#/rebalance', wait_until='networkidle')
        pg.reload(wait_until='networkidle')
        pg.wait_for_timeout(700)
        mig = pg.eval_on_selector_all('#rebBody .reb-code', 'els => els.map(e => e.textContent.trim())')
        check('예전 보유가 미국장으로 이어진다', any('SOXL' in x for x in mig), mig)
        keys = pg.evaluate("Object.keys(localStorage).filter(k => /stockrebal.holdings|stockrebal.settings/.test(k)).sort()")
        check('시장별 키가 만들어지고 예전 키도 남는다',
              all(k in keys for k in ('stockrebal.holdings.us', 'stockrebal.holdings.kr', 'stockrebal.holdings',
                                      'stockrebal.settings.us', 'stockrebal.settings.kr')), keys)
        check('예전 설정이 미국장으로 온다', float(pg.input_value('#pfBand')) == 4.0, pg.input_value('#pfBand'))

        # 12) 390px
        pg.set_viewport_size({'width': 390, 'height': 844})
        pg.goto(base + '#/rebalance', wait_until='networkidle')
        pg.wait_for_timeout(800)
        over = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check('390px 문서 가로 넘침 없음', over <= 0, 'overflow=' + str(over))
        inner = pg.evaluate("(() => { const w = document.querySelector('.reb-tblwrap'); return w ? w.scrollWidth - w.clientWidth : -1; })()")
        check('390px 표는 안쪽에서만 넘친다', inner > 0, inner)
        pg.screenshot(path=os.path.join(SHOTS, 'r2-390.png'), full_page=True)
        pg.goto(base + '#/journal', wait_until='networkidle')
        pg.wait_for_timeout(700)
        check('390px 기록 화면 가로 넘침 없음',
              pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 0)
        pg.screenshot(path=os.path.join(SHOTS, 'journal-390.png'), full_page=True)

        # 13) 1280 표가 패널 밖으로 잘리지 않는다(안쪽 스크롤로만)
        pg.set_viewport_size({'width': 1280, 'height': 1000})
        pg.goto(base + '#/rebalance', wait_until='networkidle')
        pg.wait_for_timeout(700)
        clip = pg.evaluate("""() => {
          const p = document.querySelector('.reb-tblwrap').getBoundingClientRect();
          const q = document.querySelector('.reb-tblwrap').parentElement.getBoundingClientRect();
          return {p:[p.left,p.right], q:[q.left,q.right]};
        }""")
        check('1280px에서 표 틀이 패널 안에 있다', clip['p'][0] >= clip['q'][0] and clip['p'][1] <= clip['q'][1] + 1, clip)
        b.close()

    ignored = ('CORS policy', 'Failed to load resource', 'net::ERR_FAILED', 'Blocked a frame')
    real_errors = [e for e in console_errors if not any(k in e for k in ignored)]
    check('콘솔 오류 없음', len(real_errors) == 0, real_errors[:3])
    ok = all(r[1] for r in results)
    print('\n%d/%d PASS' % (sum(1 for r in results if r[1]), len(results)))
    print('shots:', SHOTS)
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
