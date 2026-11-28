#!/usr/bin/env python3
"""글 탭 — 깃허브 저장(js/poststore-api.js) 검증.

실제 깃허브에는 쓰지 않는다. Playwright 로 https://api.github.com/** 요청을 가로채
가짜 저장소(파일 하나)를 흉내 내고, 화면이 그 응답으로 목록·저장·삭제·충돌 재시도·실패를
제대로 다루는지 본다.

  LD_LIBRARY_PATH=/workspace/site-stock-rel/.libs python3 tools/ui_posts_github_test.py
"""
import base64
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SHOTS = os.path.join(ROOT, 'screens-posts')
TOKEN = 'github_pat_11ABCDEFG_faketoken_for_tests_only'
OWNER, REPO = 'daonwave323-dot', 'stock-rebalancing'

results = []
console_all = []


def check(name, ok, note=''):
    results.append((name, bool(ok), note))
    print(('PASS  ' if ok else 'FAIL  ') + name + ('   ' + str(note) if note else ''))
    return ok


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    handler = functools.partial(Handler, directory=ROOT)
    httpd = socketserver.TCPServer(('127.0.0.1', 0), handler)
    httpd.allow_reuse_address = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


class FakeGH:
    """data/posts.json 한 파일 + 저장소 권한만 흉내 낸다."""

    def __init__(self):
        self.items = None          # None → 파일 없음(404)
        self.sha = 'sha1'
        self.puts = []
        self.mode = 'ok'           # ok | 401 | 409_once | nopush | badget
        self.conflicts = 0

    def file_get(self, request=None):
        if self.items is None:
            return 404, {'message': 'Not Found'}, None
        raw = json.dumps(self.items, ensure_ascii=False, indent=1)
        accept = (request.headers.get('accept') if request is not None else '') or ''
        if 'raw' in accept:
            return 200, None, raw
        if len(raw) > 1000000:      # 깃허브는 1MB 넘는 파일 내용을 JSON 으로 주지 않는다
            return 200, {'sha': self.sha, 'encoding': 'none', 'content': '', 'size': len(raw)}, None
        return 200, {'sha': self.sha, 'encoding': 'base64',
                     'content': base64.b64encode(raw.encode()).decode()}, None

    def file_put(self, body):
        self.puts.append(body)
        if self.mode == '401':
            return 401, {'message': 'Bad credentials'}
        if self.mode == '409_once' and self.conflicts == 0:
            self.conflicts += 1
            # 다른 기기가 먼저 커밋한 상황: sha 가 바뀌고 원격에만 있는 글이 생겼다
            self.sha = 'sha-other'
            self.items = [{'id': 'r-new', 'kind': 'notes', 'cat': '칼럼', 'title': '다른 기기에서 쓴 글',
                           'date': '2026-11-29', 'body': 'x', 'at': '2026-11-29T00:00:00Z'}] + (self.items or [])
            return 409, {'message': 'sha does not match'}
        try:
            content = json.loads(base64.b64decode(body['content']).decode())
        except Exception as e:                      # noqa: BLE001
            return 422, {'message': 'invalid content %s' % e}
        self.items = content
        self.sha = 'sha%d' % (len(self.puts) + 1)
        return 201, {'content': {'sha': self.sha}, 'commit': {'sha': 'c%d' % len(self.puts)}}

    def handle(self, route, request):
        url = request.url.split('?')[0]
        hdr = {'access-control-allow-origin': '*',
               'access-control-allow-headers': 'authorization, content-type, accept, x-github-api-version',
               'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS',
               'content-type': 'application/json'}
        if request.method == 'OPTIONS':
            route.fulfill(status=204, headers=hdr, body='')
            return
        base = 'https://api.github.com/repos/%s/%s' % (OWNER, REPO)
        if url == base and request.method == 'GET':
            if self.mode == 'badget':
                route.fulfill(status=500, headers=hdr, body=json.dumps({'message': 'boom'}))
                return
            push = self.mode != 'nopush'
            route.fulfill(status=200, headers=hdr, body=json.dumps({
                'full_name': OWNER + '/' + REPO, 'private': False,
                'permissions': {'admin': False, 'push': push, 'pull': True}}))
            return
        if url == base + '/contents/data/posts.json':
            if request.method == 'GET':
                st, body, rawtext = self.file_get(request)
                if rawtext is not None:
                    route.fulfill(status=st, headers=dict(hdr, **{'content-type': 'text/plain; charset=utf-8'}), body=rawtext)
                else:
                    route.fulfill(status=st, headers=hdr, body=json.dumps(body, ensure_ascii=False))
                return
            if request.method == 'PUT':
                body = json.loads(request.post_data or '{}')
                st, res = self.file_put(body)
                route.fulfill(status=st, headers=hdr, body=json.dumps(res, ensure_ascii=False))
                return
        route.fulfill(status=404, headers=hdr, body=json.dumps({'message': 'Not Found'}))


def state(pg):
    return pg.evaluate("""(T) => {
      const q = s => document.querySelector(s);
      const txt = s => { const e = q(s); return e ? e.textContent.trim() : null; };
      return {
        badge: txt('.post-tools .badge'),
        panelOn: !!q('#ghPanel'),
        panelOpen: !!(q('#ghPanel') && q('#ghPanel').open),
        ghBadge: txt('#ghPanel .badge'),
        ghMsg: txt('#ghMsg'),
        postCount: txt('#postCount'),
        toast: txt('#toast'),
        pMsg: txt('#pMsg'),
        cards: [...document.querySelectorAll('#view .read-card, #view .doc-card')].map(c => ({
          title: (c.querySelector('h3') || {}).textContent,
          tag: (c.querySelector('.tag') || {}).textContent,
          where: (c.querySelector('.doc-dl') || {}).textContent || '',
          href: c.getAttribute('href')
        })),
        tokenInDom: document.documentElement.innerHTML.indexOf('__TOKEN__') >= 0,
        tokenInUrl: location.href.indexOf('__TOKEN__') >= 0,
        stored: localStorage.getItem('stockrebal.ghToken'),
        localPosts: JSON.parse(localStorage.getItem('stockrebal.posts') || '[]').map(p => p.title),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    }""", TOKEN)


def main():
    os.makedirs(SHOTS, exist_ok=True)
    httpd = serve()
    base = 'http://127.0.0.1:%d/' % httpd.server_address[1]
    fake = FakeGH()
    from playwright.sync_api import sync_playwright
    errors = []

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 390, 'height': 844})
        ctx.route('https://api.github.com/**', fake.handle)
        pg = ctx.new_page()
        pg.on('console', lambda m: console_all.append(m.text))
        pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))

        def open_tab(tag):
            pg.goto(base + 'index.html?' + tag + '#/readings')
            pg.wait_for_selector('#pToggle', timeout=15000)
            pg.wait_for_timeout(700)

        def connect(tag):
            open_tab(tag)
            pg.click('#ghPanel > summary')
            pg.wait_for_timeout(200)
            pg.fill('#ghTok', TOKEN)
            pg.click('#ghSaveTok')
            pg.wait_for_selector('.post-tools .badge.good', timeout=8000)
            pg.wait_for_timeout(600)

        # ------------------------------------------------ 1) 연결 전
        open_tab('g1')
        st = state(pg)
        check('연결 전: 배지 = 이 브라우저에만 저장됩니다', '이 브라우저에만' in (st['badge'] or ''), st['badge'])
        check('연결 전: 서버 저장 설정 자리가 있다', st['panelOn'])
        check('연결 전: 설정은 접힘', st['panelOpen'] is False)
        check('연결 전: 열쇠 없음', st['stored'] is None)
        check('연결 전: 390px 넘침 0', st['overflow'] <= 0, st['overflow'])
        pg.screenshot(path=os.path.join(SHOTS, 'gh-390-closed.png'))
        pg.click('#ghPanel > summary')
        pg.wait_for_timeout(250)
        check('설정을 펴면 안내 단계가 보인다', 'Fine-grained tokens' in pg.evaluate("() => document.querySelector('#ghPanel').textContent"))
        pg.screenshot(path=os.path.join(SHOTS, 'gh-390-setup.png'), full_page=False)

        # ------------------------------------------------ 2) 연결 (가짜 열쇠)
        fake.items = [
            {'id': 'r1', 'kind': 'notes', 'cat': '칼럼', 'title': '깃허브에 있던 글 1',
             'date': '2026-11-28', 'body': '# 원격 글\n\n본문입니다.', 'at': '2026-11-28T00:00:00Z'},
            {'id': 'r2', 'kind': 'notes', 'cat': '리포트', 'title': '깃허브에 있던 글 2',
             'date': '2026-11-27', 'body': '둘째 글', 'at': '2026-11-27T00:00:00Z'},
        ]
        fake.sha = 'sha1'
        connect('g2')
        st = state(pg)
        check('연결: 배지 = 깃허브에 올라갑니다', '깃허브' in (st['badge'] or ''), st['badge'])
        stored_val = json.loads(st['stored']) if st['stored'] else None
        check('연결: 열쇠는 이 브라우저에만 저장', stored_val == TOKEN, st['stored'] and len(st['stored']))
        check('연결: 열쇠가 화면(DOM)·주소에 없다', (not st['tokenInDom']) and (not st['tokenInUrl']))
        titles = [c['title'] for c in st['cards']]
        check('연결: 깃허브 글 2건을 읽어 목록에 채운다', '깃허브에 있던 글 1' in titles and '깃허브에 있던 글 2' in titles, titles)
        check('연결: 카드에 깃허브 표시', any('깃허브에 저장됨' in c['where'] for c in st['cards']), [c['where'] for c in st['cards']])
        check('연결: 지난 연결 확인 문구', '통과' in pg.evaluate("() => (document.querySelector('#ghPanel')||{}).textContent || ''"))
        pg.screenshot(path=os.path.join(SHOTS, 'gh-390-connected.png'), full_page=False)

        # ------------------------------------------------ 3) 글 저장 → 커밋
        n0 = len(fake.puts)
        pg.click('#pToggle')
        pg.wait_for_timeout(250)
        pg.fill('#pTitle', '폰에서 쓴 글')
        pg.fill('#pSummary', '깃허브로 올라가는지 본다')
        pg.fill('#pBody', '# 제목\n\n깃허브 저장 시험.')
        pg.click('#pSave')
        pg.wait_for_selector('#toast.on', timeout=8000)
        pg.wait_for_timeout(1200)
        st = state(pg)
        check('저장: PUT 한 번 갔다', len(fake.puts) == n0 + 1, len(fake.puts) - n0)
        body = fake.puts[-1]
        check('저장: 커밋 메시지가 한국어', str(body.get('message', '')).startswith('글: '), body.get('message'))
        saved = json.loads(base64.b64decode(body['content']).decode())
        check('저장: 원격 글 2건 유지 + 새 글 추가', len(saved) == 3 and any(x['id'] != 'r1' and x.get('title') == '폰에서 쓴 글' for x in saved), [x.get('title') for x in saved])
        check('저장: sha 함께 보냄', body.get('sha') == 'sha1', body.get('sha'))
        check('저장: 화면 성공 문구', '깃히브' in (st['toast'] or '') or '깃허브' in (st['toast'] or ''), st['toast'])
        titles = [c['title'] for c in st['cards']]
        check('저장: 목록에 새 글이 보인다', '폰에서 쓴 글' in titles, titles)
        pg.screenshot(path=os.path.join(SHOTS, 'gh-390-saved.png'), full_page=False)

        # ------------------------------------------------ 4) 409 충돌 → 한 번 재시도
        fake.mode = '409_once'
        fake.conflicts = 0
        n1 = len(fake.puts)
        pg.click('#pToggle')
        pg.wait_for_timeout(200)
        pg.fill('#pTitle', '충돌 뒤에도 남는 글')
        pg.fill('#pBody', '충돌 시험')
        pg.click('#pSave')
        pg.wait_for_timeout(2500)
        st = state(pg)
        check('409: 두 번 PUT (재시도)', len(fake.puts) == n1 + 2, len(fake.puts) - n1)
        check('409: 두 번째에 성공', '충돌 뒤에도 남는 글' in [x.get('title') for x in (fake.items or [])], [x.get('title') for x in (fake.items or [])])
        check('409: 재시도 때 원격에만 있던 글도 살아 있다', '다른 기기에서 쓴 글' in [x.get('title') for x in (fake.items or [])], [x.get('title') for x in (fake.items or [])])
        fake.mode = 'ok'

        # ------------------------------------------------ 5) 삭제 → 커밋
        n2 = len(fake.puts)
        pid = [x['id'] for x in (fake.items or []) if x.get('title') == '깃허브에 있던 글 1'][0]
        pg.goto(base + 'index.html?g5#/note/' + pid)
        pg.wait_for_selector('#pDel', timeout=8000)
        pg.wait_for_timeout(500)
        pg.click('#pDel')
        pg.wait_for_selector('#modal-ok', timeout=4000)
        pg.click('#modal-ok')
        pg.wait_for_timeout(2200)
        check('삭제: PUT 한 번 더', len(fake.puts) == n2 + 1, len(fake.puts) - n2)
        check('삭제: 원격에서 빠졌다', '깃허브에 있던 글 1' not in [x.get('title') for x in (fake.items or [])])
        check('삭제: 커밋 메시지 = 글 지우기', str(fake.puts[-1].get('message', '')).startswith('글 지우기:'), fake.puts[-1].get('message'))
        check('삭제: 목록으로 돌아왔다', '#/readings' in pg.evaluate('() => location.hash'))

        # ------------------------------------------------ 6) 실패(401) → 쉬운 한국어 + 이 브라우저에 남김
        fake.mode = '401'
        open_tab('g6')
        pg.click('#pToggle')
        pg.wait_for_timeout(250)
        pg.fill('#pTitle', '실패해도 안 잃는 글')
        pg.fill('#pBody', '실패 시험')
        pg.click('#pSave')
        pg.wait_for_timeout(1600)
        st = state(pg)
        check('실패: 화면에 한국어 오류', '깃허브 열쇠가 맞지 않습니다' in (st['pMsg'] or ''), st['pMsg'])
        check('실패: 성공한 척하지 않는다', '올렸습니다' not in (st['toast'] or ''), st['toast'])
        check('실패: 글은 이 브라우저에 남는다', '실패해도 안 잃는 글' in (st['localPosts'] or []), st['localPosts'])
        fake.mode = 'ok'

        # ------------------------------------------------ 7) 권한 없음(push=false)
        fake.mode = 'nopush'
        open_tab('g7')
        pg.click('#ghPanel > summary')
        pg.wait_for_timeout(200)
        pg.click('#ghTest')
        pg.wait_for_timeout(1500)
        check('권한 없음: 연결 확인이 실패로 알린다', 'Contents' in (state(pg)['ghMsg'] or ''), state(pg)['ghMsg'])
        fake.mode = 'ok'

        # ------------------------------------------------ 8) 이 브라우저의 글 → 깃허브로 올리기
        open_tab('g8')
        pg.evaluate("""() => {
          const arr = JSON.parse(localStorage.getItem('stockrebal.posts') || '[]');
          arr.unshift({id:'loc1', kind:'notes', cat:'칼럼', title:'예전 브라우저 글', date:'2026-11-20', body:'로컬 글', at:'2026-11-20T00:00:00Z'});
          localStorage.setItem('stockrebal.posts', JSON.stringify(arr));
        }""")
        open_tab('g8b')
        pg.click('#ghPanel > summary')
        pg.wait_for_timeout(250)
        shown_local = state(pg)
        check('올리기 전: 이 브라우저 글 수가 보인다', '이 브라우저의 글' in pg.evaluate("() => (document.querySelector('#ghPush')||{}).textContent || ''"),
              pg.evaluate("() => (document.querySelector('#ghPush')||{}).textContent || ''"))
        pg.click('#ghPush')
        pg.wait_for_timeout(2500)
        st = state(pg)
        check('올리기: 원격에 들어갔다', '예전 브라우저 글' in [x.get('title') for x in (fake.items or [])], [x.get('title') for x in (fake.items or [])])
        check('올리기: 올린 글은 이 브라우저에서 지운다', '예전 브라우저 글' not in (st['localPosts'] or []), st['localPosts'])
        check('올리기: 성공 문구', '올렸습니다' in (st['toast'] or ''), st['toast'])
        pg.screenshot(path=os.path.join(SHOTS, 'gh-390-pushed.png'), full_page=False)

        # ------------------------------------------------ 9) 연결 해제
        if not pg.evaluate("() => document.querySelector('#ghPanel').open"):
            pg.click('#ghPanel > summary')
            pg.wait_for_timeout(250)
        pg.click('#ghClear')
        pg.wait_for_selector('#modal-ok', timeout=4000)
        pg.click('#modal-ok')
        pg.wait_for_timeout(900)
        st = state(pg)
        check('해제: 열쇠를 지운다', st['stored'] is None)
        check('해제: 배지가 로컬로 돌아간다', '이 브라우저에만' in (st['badge'] or ''), st['badge'])

        # ------------------------------------------------ 10) 열쇠가 콘솔·DOM 어디에도 없다
        leak = [m for m in console_all if TOKEN in (m or '')]
        check('열쇠가 콘솔 로그에 없다', not leak, leak[:2])

        # ------------------------------------------------ 10a) 1MB 넘는 posts.json — raw 로 한 번 더 읽기
        fake.items = [{'id': 'big1', 'kind': 'reports', 'cat': '리포트', 'title': '큰 PDF 글',
                       'date': '2026-11-26', 'fileName': 'big.pdf', 'mime': 'application/pdf',
                       'dataUrl': 'data:application/pdf;base64,' + 'A' * 1400000, 'at': '2026-11-26T00:00:00Z'}]
        pg.evaluate("(t) => localStorage.setItem('stockrebal.ghToken', JSON.stringify(t))", TOKEN)
        open_tab('g10')
        pg.wait_for_timeout(1500)
        st = state(pg)
        check('1MB 초과: 내용이 비어 와도 raw 로 다시 읽어 목록에 보인다', '큰 PDF 글' in [c['title'] for c in st['cards']], [c['title'] for c in st['cards']])

        # ------------------------------------------------ 10b) 열쇠 없는 사람도 사이트에 올린 글을 본다
        fake.items = [
            {'id': 'pub1', 'kind': 'notes', 'cat': '칼럼', 'title': '폰에서 쓴 글',
             'date': '2026-11-29', 'body': '공개 본문', 'at': '2026-11-29T00:00:00Z'},
            {'id': 'r2', 'kind': 'notes', 'cat': '칼럼', 'title': '깃허브에 있던 글 2',
             'date': '2026-11-27', 'body': '둘째 글', 'at': '2026-11-27T00:00:00Z'},
        ]
        ctx3 = b.new_context(viewport={'width': 390, 'height': 844})
        ctx3.route(base + 'data/posts.json',
                   lambda route: route.fulfill(status=200, headers={'access-control-allow-origin': '*', 'content-type': 'application/json'},
                                               body=json.dumps(fake.items, ensure_ascii=False)))
        pg3 = ctx3.new_page()
        pg3.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
        pg3.goto(base + 'index.html?pub#/readings')
        pg3.wait_for_selector('#pToggle', timeout=15000)
        pg3.wait_for_timeout(800)
        st3 = state(pg3)
        titles3 = [c['title'] for c in st3['cards']]
        check('공개 읽기: 열쇠 없이도 사이트에 올린 글이 보인다', '폰에서 쓴 글' in titles3, titles3)
        check('공개 읽기: 공개 글도 깃허브 표시', any('깃허브에 저장됨' in c['where'] for c in st3['cards']), [c['where'] for c in st3['cards']])
        check('공개 읽기: 글쓰기 배지는 로컬', '이 브라우저에만' in (st3['badge'] or ''), st3['badge'])
        pg3.goto(base + 'index.html?pub2#/note/r2')
        pg3.wait_for_selector('article', timeout=8000)
        pg3.wait_for_timeout(400)
        check('공개 읽기: 본문이 열린다', '둘째 글' in pg3.evaluate("() => document.body.textContent"))
        check('공개 읽기: 남의 글에는 지우기 버튼이 없다', pg3.evaluate("() => !document.querySelector('#pDel')"))
        pg3.screenshot(path=os.path.join(SHOTS, 'gh-390-public.png'), full_page=False)
        ctx3.close()

        # ------------------------------------------------ 11) 데스크톱 화면
        ctx2 = b.new_context(viewport={'width': 1200, 'height': 900})
        ctx2.route('https://api.github.com/**', fake.handle)
        pg2 = ctx2.new_page()
        pg2.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
        pg2.goto(base + 'index.html?d1#/readings')
        pg2.wait_for_selector('#pToggle', timeout=15000)
        pg2.wait_for_timeout(700)
        pg2.click('#ghPanel > summary')
        pg2.wait_for_timeout(300)
        pg2.screenshot(path=os.path.join(SHOTS, 'gh-1200-setup.png'), full_page=False)
        b.close()

    check('스크립트 오류 없음', not errors, errors[:3])
    fails = [r for r in results if not r[1]]
    print('\n%d/%d 통과' % (len(results) - len(fails), len(results)))
    for f in fails:
        print('  FAIL', f[0], f[2])
    return 0 if not fails else 1


if __name__ == '__main__':
    sys.exit(main())
