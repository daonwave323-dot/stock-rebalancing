#!/usr/bin/env python3
"""증시 탭 '주요 지수' 판(2026-12-05 개편)·큰 차트·마켓맵 검증.

  LD_LIBRARY_PATH=/workspace/site-stock-rel/.libs python3 tools/test_spark_colors.py

확인하는 것
  1) '주요 지수' — 미국 접힌 카드 3장(QQQ·SPY·DIA), 값·등락이 live.json indices 와 같고 카드마다
     미니차트가 그려진다. '전체 보기'는 미국 10종목·한국 5종목과 요약 줄(총·상승·하락·평균)을 낸다.
  2) '정규장 기준' 체크를 끄면 애프터마켓·프리마켓 값과 세션 배지로 바뀌고, 코인은 24시간이다.
     한국에는 그 체크가 없다(정규장 하나).
  3) 카드 클릭 → 큰 차트(기본 3개월 63봉) — 기간 1개월·3개월·6개월·1년·5년, 5년은 주봉.
  4) 이동평균선 — 기본 20·200일 켜짐, 켜고 끈 상태가 저장된다.
  5) 마켓맵 — 보이는 칸의 최대 등락률을 눈금으로 한 상대 색, 0%만 회색, 0이 아닌 칸은 최소 세기 이상.
     390px·1280px 에서 모든 칸이 최소 크기(한 변 46px) 이상인지 실제 치수로 잰다
  6) 390px — 카드 3장 3열, 숫자 잘림 없음, 가로 넘침 0, 콘솔 오류 0
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SHOTS = os.path.join(ROOT, 'screens-spark')
MIN_SIDE = 46
PANEL2 = (46, 54, 70)      # --panel2 #2e3646

results, console, bad = [], [], []


def check(name, ok, note=''):
    results.append((name, bool(ok), note))
    print(('PASS  ' if ok else 'FAIL  ') + name + ('   ' + str(note) if note != '' else ''))
    return ok


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    h = functools.partial(Handler, directory=ROOT)
    httpd = socketserver.TCPServer(('127.0.0.1', 0), h)
    httpd.allow_reuse_address = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, 'http://127.0.0.1:%d/' % httpd.server_address[1]


def load(name):
    with open(os.path.join(ROOT, 'data', name), encoding='utf-8') as f:
        return json.load(f)


def main():
    os.makedirs(SHOTS, exist_ok=True)
    live = load('live.json')
    candles = load('candles-index.json')      # 지수 봉은 작은 파일에 담긴다(일봉 1년 + 주봉 5년)
    ndx = live['symbols'].get('^NDX') or {}

    httpd, base = serve()
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 1280, 'height': 950})
        pg = ctx.new_page()
        pg.on('console', lambda m: console.append(m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: console.append('pageerror: ' + str(e)))
        pg.on('response', lambda r: bad.append(r.url) if r.status >= 400 else None)
        pulled = []
        pg.on('request', lambda r: pulled.append(r.url))

        # ---------------------------------------------------------- ① 주요 지수 판(2026-12-05 개편)
        # live.json 의 indices 가 화면 값의 기준이다 — 카드·목록 값이 그 값과 같은지 본다.
        ix = (live.get('indices') or {})
        us = ix.get('us') or []
        kr = ix.get('kr') or []
        by = {(e.get('market'), e.get('key')): e for e in us + kr}

        def cards_state():
            return pg.evaluate("""(()=>[...document.querySelectorAll('#idxPanel .idx-cell')].map(c=>{
                const cv=c.querySelector('canvas');
                return {txt:c.innerText.replace(/\\n/g,' | '),
                        sym:c.getAttribute('data-candles'),
                        pts:Number((cv&&cv.getAttribute('data-points'))||0),
                        disp:cv?cv.style.display:'',
                        w:Math.round(c.getBoundingClientRect().width),
                        cols:getComputedStyle(c.parentNode).gridTemplateColumns.split(' ').length};}))()""")

        pg.goto(base + 'index.html#/market')
        pg.evaluate("localStorage.setItem('stockrebal.market.tab','\"us\"')")
        pg.goto(base + 'index.html#/market')
        pg.wait_for_timeout(2500)
        cards = cards_state()
        check('미국 접힌 카드 3장', len(cards) == 3, len(cards))
        check('미국 기본 = QQQ·SPY·DIA', [c['sym'] for c in cards] == ['QQQ', 'SPY', 'DIA'], [c['sym'] for c in cards])
        q = by.get(('us', 'QQQ')) or {}
        check('QQQ 카드 = live.json 정규장 값',
              '{:,.2f}'.format(q.get('price') or 0) in cards[0]['txt'] if cards else False, cards[0]['txt'] if cards else '')
        check('QQQ 카드에 ETF 배지·이름', cards and 'ETF' in cards[0]['txt'] and '나스닥100' in cards[0]['txt'],
              cards[0]['txt'] if cards else '')
        check('카드 등락 = live.json 등락',
              cards and ('%+.2f%%' % (q.get('chg') or 0)) in cards[0]['txt'].replace('▲ ', '').replace('▼ ', ''),
              (cards[0]['txt'] if cards else '', q.get('chg')))
        check('카드 셋 모두 미니차트를 그린다', all(c['disp'] == 'block' and c['pts'] >= 3 for c in cards),
              [(c['sym'], c['pts'], c['disp']) for c in cards])
        check('정규장 기준 체크가 기본 켜짐',
              pg.evaluate("()=>{const r=document.querySelector('#idxReg'); return !!r && r.checked;}"))

        # 전체 보기 — 미국 10종목
        pg.click('.idx-all')
        pg.wait_for_timeout(900)
        listed = pg.evaluate("""(()=>({rows:[...document.querySelectorAll('.idx-row')].map(r=>({
                sym:r.getAttribute('data-candles'), txt:r.innerText.replace(/\\n/g,' | ')})),
              sum:(document.querySelector('.idx-sum')||{}).innerText||''}))()""")
        rows_us = listed['rows']
        check('전체 보기 미국 10종목', len(rows_us) == 10, len(rows_us))
        check('전체 보기 순서 = QQQ·SPY·DIA·IWM·SOXX·GLD·SLV·BTC·ETH·코스피 야간선물',
              [r['sym'] for r in rows_us] == ['QQQ', 'SPY', 'DIA', 'IWM', 'SOXX', 'GLD', 'SLV', 'BTC', 'ETH', 'KF'],
              [r['sym'] for r in rows_us])
        check('요약 줄 = 총 N종목·상승·하락·평균',
              '총 10종목' in listed['sum'] and '↑' in listed['sum'] and '↓' in listed['sum'] and '평균' in listed['sum'],
              listed['sum'].replace('\n', ' '))
        up = len([e for e in us if (e.get('chg') or 0) > 0])
        dn = len([e for e in us if (e.get('chg') or 0) < 0])
        check('요약 상승·하락 수가 live.json 과 같다',
              ('↑ %d' % up) in listed['sum'] and ('↓ %d' % dn) in listed['sum'], (up, dn, listed['sum'].replace('\n', ' ')))
        kf = by.get(('kr', 'KF')) or {}
        check('코스피 야간선물 값 = live.json(트레이딩뷰)',
              kf and '{:,.2f}'.format(kf.get('price') or 0) in rows_us[-1]['txt'], (rows_us[-1]['txt'], kf.get('price')))
        check('코스피 야간선물은 봉 이력이 없어 선을 그리지 않는다',
              pg.evaluate("()=>{const r=[...document.querySelectorAll('.idx-row')].pop(); return !!r.querySelector('.ir-noline');}"))
        check('목록 줄에도 미니차트(9종목)', pg.evaluate(
            "()=>document.querySelectorAll('.idx-row canvas.spark').length") == 9,
            pg.evaluate("()=>document.querySelectorAll('.idx-row canvas.spark').length"))

        # 정규장 기준 해제 → 애프터마켓·프리마켓 값
        pg.click('#idxReg')
        pg.wait_for_timeout(700)
        after = pg.evaluate("""(()=>[...document.querySelectorAll('.idx-row')].map(r=>r.innerText.replace(/\\n/g,' | ')))()""")
        qq = by.get(('us', 'QQQ')) or {}
        lv = (qq.get('live') or {})
        check('체크 해제 → 시간외 값으로 바뀐다',
              lv and '{:,.2f}'.format(lv.get('price') or 0) in after[0], (after[0] if after else '', lv.get('price')))
        check('체크 해제 → 세션 배지(애프터마켓·프리마켓·24시간)',
              '애프터마켓' in after[0] and '24시간' in ' '.join(after), (after[0] if after else '', after[7:9]))
        check('코인은 24시간 세션', '24시간' in after[7] and '24시간' in after[8], after[7:9])

        # 한국 5종목
        pg.click('[data-idx-mkt="kr"]')
        pg.wait_for_timeout(900)
        kr_rows = pg.evaluate("""(()=>[...document.querySelectorAll('.idx-row')].map(r=>r.innerText.replace(/\\n/g,' | ')))()""")
        check('한국 전체 5종목', len(kr_rows) == 5, len(kr_rows))
        check('한국 순서 = 코스피·코스닥·코스피200·코스닥150·코스피 야간선물',
              all(k in ' '.join(kr_rows) for k in ['코스피', '코스닥', '코스피200', '코스닥150', '코스피 야간선물']), kr_rows[:2])
        k200 = by.get(('kr', 'KPI200')) or {}
        check('코스피200 값 = live.json(네이버)', k200 and '{:,.2f}'.format(k200.get('price') or 0) in kr_rows[2],
              (kr_rows[2], k200.get('price')))
        check('한국에는 정규장 기준 체크가 없다', pg.evaluate("()=>!document.querySelector('#idxReg')"))
        pg.screenshot(path=os.path.join(SHOTS, 'test-idx-kr-all-1280.png'))

        # 뒤로 → 증시 홈(한국 접힌 카드 3장)
        pg.click('[data-idx-back]')
        pg.wait_for_timeout(900)
        kcards = cards_state()
        check('한국 접힌 카드 3장 = 코스피·코스닥·코스피200',
              [c['sym'] for c in kcards] == ['KOSPI', 'KOSDAQ', 'KPI200'], [c['sym'] for c in kcards])
        check('한국 카드 값 = live.json', '{:,.2f}'.format((by.get(('kr', 'KOSPI')) or {}).get('price') or 0) in kcards[0]['txt'],
              kcards[0]['txt'])

        # 첫 화면이 지수 봉 파일만 받는다(종목 봉 큰 파일은 상세·큰 차트에서만)
        check('첫 화면이 종목 봉 큰 파일을 받지 않는다',
              not any(u.split('?')[0].endswith('/data/candles.json') for u in pulled),
              [u for u in pulled if 'candles' in u])

        # ---------------------------------------------------------- ② 카드 → 큰 차트(기본 3개월)
        pg.goto(base + 'index.html#/market')
        pg.evaluate("localStorage.setItem('stockrebal.market.tab','\"us\"')")
        pg.reload()
        pg.wait_for_timeout(2400)
        pg.locator('.idx-cell').first.click()
        pg.wait_for_timeout(2200)
        check('카드 클릭 → 캔들 화면(QQQ)', '#/market/candles/QQQ' in pg.url, pg.url)
        spans = pg.evaluate("""(()=>{const box=document.querySelector('#cbox');
            return {bars:(box&&box.__bars||[]).length,
                    ranges:[...document.querySelectorAll('[data-range]')].map(x=>x.textContent),
                    range:(document.querySelector('[data-range].on')||{}).textContent,
                    span:(document.querySelector('[data-cspan].on')||{}).textContent,
                    note:(document.querySelector('#cnote')||{}).textContent};})()""")
        check('기간 버튼 1개월·3개월·6개월·1년·5년', spans['ranges'] == ['1개월', '3개월', '6개월', '1년', '5년'], spans['ranges'])
        check('기본 = 일봉 3개월 63봉', spans['bars'] == 63 and spans['range'] == '3개월' and '3개월' in (spans['note'] or ''),
              (spans['bars'], spans['range'], spans['note']))
        pg.query_selector('#cbox').screenshot(path=os.path.join(SHOTS, 'test-chart-3m.png'))
        pg.click('[data-range="1m"]')
        pg.wait_for_timeout(700)
        s1 = pg.evaluate("()=>((document.querySelector('#cbox').__bars||[]).length)")
        check('1개월 = 21봉(일봉)', s1 == 21, s1)
        pg.click('[data-range="6m"]')
        pg.wait_for_timeout(700)
        s6 = pg.evaluate("()=>((document.querySelector('#cbox').__bars||[]).length)")
        check('6개월 = 126봉(일봉)', s6 == 126, s6)
        pg.click('[data-range="1y"]')
        pg.wait_for_timeout(700)
        s1y2 = pg.evaluate("()=>((document.querySelector('#cbox').__bars||[]).length)")
        check('1년 = 252봉(일봉)', s1y2 == 252, s1y2)
        pg.click('[data-range="5y"]')
        pg.wait_for_timeout(700)
        s5 = pg.evaluate("""(()=>({n:(document.querySelector('#cbox').__bars||[]).length,
            span:(document.querySelector('[data-cspan].on')||{}).textContent}))()""")
        check('5년 = 주봉(260봉 안팎)', s5['span'] == '주봉' and 250 <= s5['n'] <= 270, s5)
        pg.query_selector('#cbox').screenshot(path=os.path.join(SHOTS, 'test-chart-5y.png'))

        # ---------------------------------------------------------- ②-2 이평선 — 기본 20·200 켜짐
        pg.goto(base + 'index.html#/market')
        pg.reload()
        pg.wait_for_timeout(2400)
        pg.locator('.idx-cell').first.click()
        pg.wait_for_timeout(2200)
        ma = pg.evaluate("""(()=>({chips:[...document.querySelectorAll('#maleg button')].map(b=>b.textContent.trim()),
            on:[...document.querySelectorAll('#maleg button:not(.off)')].map(b=>b.textContent.trim()),
            note:(document.querySelector('#cnote')||{}).textContent}))()""")
        check('이평선 칩 5개(5·20·60·120·200)', len(ma['chips']) == 5, ma['chips'])
        check('이평선 기본 켜짐 = 20일·200일', sorted(ma['on']) == ['● 200일', '● 20일'], ma['on'])
        check('200일선 안내 문구(최근 53거래일·약 2.5개월)',
              '200일선은 최근 53거래일(약 2.5개월) 구간부터' in (ma['note'] or ''), ma['note'])
        px = pg.evaluate("""(()=>{const c=document.querySelector('#cbox canvas');
            const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
            let g=0,s=0;for(let i=0;i<d.length;i+=4){
              if(d[i]===220&&d[i+1]===176&&d[i+2]===95)g++;
              if(d[i]===143&&d[i+1]===190&&d[i+2]===220)s++;}return {g:g,s:s};})()""")
        check('큰 차트에 20일선·200일선이 그려짐', px['g'] > 200 and px['s'] > 200, px)

        pg.click('#maleg [data-ma="5"]')
        pg.wait_for_timeout(400)
        pg.click('#maleg [data-ma="20"]')
        pg.wait_for_timeout(400)
        tg = pg.evaluate("""(()=>({on:[...document.querySelectorAll('#maleg button:not(.off)')].map(b=>b.textContent.trim()),
            note:(document.querySelector('#cnote')||{}).textContent,
            saved:localStorage.getItem('stockrebal.mkt.maoff2')}))()""")
        check('토글: 5일선 켜짐·20일선 꺼짐', '● 5일' in tg['on'] and '● 20일' not in tg['on'], tg['on'])
        check('토글: 안내 문구도 켜진 선만 적는다', '이동평균선 5/200일' in (tg['note'] or ''), tg['note'])
        check('토글: 저장값에 20일 꺼짐이 들어간다', 'day|20' in (tg['saved'] or ''), tg['saved'])
        pg.evaluate("localStorage.removeItem('stockrebal.mkt.maoff2')")
        cndx = candles.get('symbols', {}).get('^NDX') or []
        wndx = candles.get('weekly', {}).get('^NDX') or []
        check('candles-index.json에 ^NDX 일봉 1년', len(cndx) == 252, len(cndx))
        check('candles-index.json에 ^NDX 주봉 5년', len(wndx) >= 250, len(wndx))
        check('^NDX 마지막 봉 날짜 = live 정규장 날짜', cndx and cndx[-1][0] == ndx.get('regularCloseDate'),
              (cndx[-1][0] if cndx else None, ndx.get('regularCloseDate')))

        # ---------------------------------------------------------- ③ 마켓맵 색
        def map_state():
            return pg.evaluate("""(()=>{
              const box=document.querySelector('#mapbox'); if(!box) return null;
              const cv=box.querySelector('canvas'); const ctx2=cv.getContext('2d');
              const dpr=cv.width/box.clientWidth;
              const rects=box.__rects||[];
              const px=(x,y)=>{const d=ctx2.getImageData(Math.round(x*dpr),Math.round(y*dpr),1,1).data;
                                return [d[0],d[1],d[2],d[3]];};
              const cells=rects.map(r=>{
                const col=px(r.x+r.w/2, r.y+Math.min(6, r.h*0.25));
                return {k:r.key, chg:r.data?r.data.chg:null, w:Math.round(r.w), h:Math.round(r.h),
                        col:col, want:Treemap.colorOf(r.data?r.data.chg:0, box.__scale)};});
              return {n:rects.length, cells:cells, scale:box.__scale,
                      legend:(document.querySelector('.map-legend')||{}).textContent||'',
                      ink:Treemap.colorOf(0.0001, box.__scale), zero:Treemap.colorOf(0, box.__scale),
                      minInk:Treemap.MIN_INK, minSide:Treemap.MIN_SIDE,
                      pageW:document.documentElement.scrollWidth, winW:innerWidth};})()""")

        def open_map(market='us', scope='all'):
            # 시장은 카드 안 토글이 정한다 — 저장값을 바꾸고 새로 열어 확실히 그 시장으로 시작한다.
            pg.evaluate("localStorage.setItem('stockrebal.market.tab','\"%s\"')" % market)
            pg.goto(base + 'index.html#/market')
            pg.wait_for_timeout(2200)
            pg.locator('[data-scope="%s"]' % scope).first.click()
            pg.wait_for_timeout(900)

        for market, scope in (('us', 'all'), ('us', 'SOX'), ('kr', 'SOX')):
            open_map(market, scope)
            st = map_state()
            tag = '%s/%s' % (market, scope)
            check('%s 칸 %d개' % (tag, st['n']), st['n'] >= 2, st['n'])
            # 0% 는 회색(--panel2) 그대로, 0이 아닌 칸은 방향에 맞는 색 + 최소 세기
            bad_zero = [c for c in st['cells'] if (c['chg'] == 0) and tuple(c['col'][:3]) != PANEL2]
            check('%s: 0%% 칸은 회색' % tag, not bad_zero, bad_zero[:2])
            flat = [c for c in st['cells'] if c['chg'] not in (None, 0) and tuple(c['col'][:3]) == PANEL2]
            check('%s: 0 아닌 칸은 모두 색이 있다' % tag, not flat, [c['k'] for c in flat][:4])
            wrong = []
            for c in st['cells']:
                if not c['chg']:
                    continue
                r, g, bb = c['col'][:3]
                if c['chg'] > 0 and not (g > r and g > bb):
                    wrong.append((c['k'], 'up', c['chg'], c['col']))
                if c['chg'] < 0 and not (r > g):
                    wrong.append((c['k'], 'dn', c['chg'], c['col']))
            check('%s: 상승 초록·하락 빨강' % tag, not wrong, wrong[:3])
            match = [c for c in st['cells'] if c['want'].replace(' ', '') == 'rgb(%d,%d,%d)' % tuple(c['col'][:3])]
            check('%s: 칸 색 = 상대 눈금 규칙' % tag, len(match) == st['n'], (len(match), st['n']))
            check('%s: 눈금은 화면 최대 등락률' % tag, '눈금은 이 화면 최대 등락률' in st['legend'] and st['scale'] >= 0.5,
                  (st['scale'], st['legend'][-24:]))
            small = [c for c in st['cells'] if min(c['w'], c['h']) < MIN_SIDE]
            check('%s: 모든 칸 한 변 %dpx 이상' % (tag, MIN_SIDE), not small,
                  [(c['k'], c['w'], c['h']) for c in small][:5] or
                  (min(min(c['w'], c['h']) for c in st['cells']), max(min(c['w'], c['h']) for c in st['cells'])))
            check('%s 1280 가로 넘침 0' % tag, st['pageW'] <= st['winW'], (st['pageW'], st['winW']))

        # 최소 세기 보장 — 아주 작은 변동도 눈에 보이는 세기
        ink_ok = pg.evaluate("""(()=>{
          const sc=0.5, out={};
          out.min=Treemap.inkOf(0.0005, sc); out.max=Treemap.inkOf(5, sc); out.zero=Treemap.inkOf(0, sc);
          out.colorSmall=Treemap.colorOf(0.01, sc); out.colorZero=Treemap.colorOf(0, sc);
          return out;})()""")
        check('작은 변동도 최소 세기(0.38) 이상', ink_ok['min'] >= 0.37 and ink_ok['min'] < 0.45, ink_ok['min'])
        check('0% 는 세기 0(회색)', ink_ok['zero'] == 0, ink_ok['zero'])
        check('큰 변동은 최대 세기', ink_ok['max'] >= 0.99, ink_ok['max'])

        # 390px — 국내 반도체(큰 칸 2개 + 작은 칸 9개) 실제 치수
        pg.set_viewport_size({'width': 390, 'height': 844})
        open_map('kr', 'SOX')
        st = map_state()
        check('390 국내 반도체 칸 수 유지', st['n'] == 11, st['n'])
        small = [c for c in st['cells'] if min(c['w'], c['h']) < MIN_SIDE]
        check('390 국내 반도체: 칸 11개 모두 한 변 %dpx 이상' % MIN_SIDE, not small,
              [(c['k'], c['w'], c['h']) for c in st['cells']])
        check('390 가로 넘침 0', st['pageW'] <= st['winW'], (st['pageW'], st['winW']))
        pg.locator('#mapbox').screenshot(path=os.path.join(SHOTS, 'test-map-kr-390.png'))
        open_map('kr', 'all')
        st = map_state()
        small = [c for c in st['cells'] if min(c['w'], c['h']) < MIN_SIDE]
        check('390 국내 섹터 칸도 최소 크기', not small, [(c['k'], c['w'], c['h']) for c in small][:4])
        pg.goto(base + 'index.html#/market')
        pg.reload()                      # 앞 시험이 바꿔 둔 탭·기간을 기본값으로 되돌린다
        pg.wait_for_timeout(2400)
        # 390px — 카드 3장이 3열로 서고 숫자가 잘리지 않는다
        small_cards = pg.evaluate("""(()=>[...document.querySelectorAll('#idxPanel .idx-cell')].map(c=>{
            const cv=c.querySelector('canvas');
            return {sym:c.getAttribute('data-candles'), w:Math.round(c.getBoundingClientRect().width),
                    txt:c.innerText.replace(/\\n/g,' | '),
                    pts:Number((cv&&cv.getAttribute('data-points'))||0), disp:cv?cv.style.display:'',
                    over: c.scrollWidth - c.clientWidth,
                    cols:getComputedStyle(c.parentNode).gridTemplateColumns.split(' ').length};}))()""")
        check('390: 카드 3장', len(small_cards) == 3, len(small_cards))
        check('390: 3열 그리드', all(x['cols'] == 3 for x in small_cards), [x['cols'] for x in small_cards])
        check('390: 카드 폭 130px 미만(3열)', all(x['w'] < 130 for x in small_cards),
              sorted({x['w'] for x in small_cards}))
        check('390: 카드 안 숫자가 넘치지 않는다', all(x['over'] <= 1 for x in small_cards),
              [(x['sym'], x['over']) for x in small_cards])
        check('390: 미니차트 유지', all(x['disp'] == 'block' and x['pts'] >= 3 for x in small_cards),
              [(x['sym'], x['pts'], x['disp']) for x in small_cards])
        check('390: 카드에 이름·값·등락이 모두 있다',
              all(('$' in x['txt'] or '₩' in x['txt']) and '%' in x['txt'] for x in small_cards),
              [x['txt'] for x in small_cards])
        ow = pg.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
        check('390 증시 홈 가로 넘침 0', ow <= 1, ow)
        pg.locator('section.panel').first.screenshot(path=os.path.join(SHOTS, 'test-idx-390.png'))
        pg.screenshot(path=os.path.join(SHOTS, 'test-home-390.png'))

        # 390px: 카드 탭 → 큰 차트(기본 3개월)
        pg.locator('.idx-cell').first.click()
        pg.wait_for_timeout(2400)
        check('390: 카드 탭 → 캔들 화면', '#/market/candles/' in pg.url, pg.url)
        m = pg.evaluate("""(()=>({bars:(document.querySelector('#cbox').__bars||[]).length,
            range:(document.querySelector('[data-range].on')||{}).textContent,
            span:(document.querySelector('[data-cspan].on')||{}).textContent}))()""")
        check('390: 캔들 화면도 기본 3개월(63봉)', m['bars'] == 63 and m['range'] == '3개월' and m['span'] == '일봉', m)
        pg.screenshot(path=os.path.join(SHOTS, 'test-candle-390.png'))

        print('\n콘솔 오류:', len(console), console[:3])
        print('HTTP 실패:', bad[:3])
        fails = [r for r in results if not r[1]]
        print('\n%d/%d 통과' % (len(results) - len(fails), len(results)))
        b.close()
    httpd.shutdown()
    return 1 if fails or console or bad else 0


if __name__ == '__main__':
    sys.exit(main())
