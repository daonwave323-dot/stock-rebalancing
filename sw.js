/* 서비스 워커 — '홈 화면에 추가'(PWA 설치)에 필요한 최소 하나.
 *
 * 이 사이트는 캐시를 쓰지 않는다: 시세(live.json)·자료(gauge.json)·글(posts.json)이
 * 5분마다 바뀌므로, 캐시가 끼면 화면이 낡은 값을 보여 주게 된다. 그래서 파일을 가로채지 않고
 * 받은 요청을 그대로 네트워크로 넘긴다(설치 조건인 fetch 처리는 있다).
 * 오프라인일 때만 짧은 안내를 돌려준다.
 */
self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).catch(function () {
    if (e.request.mode === 'navigate') {
      return new Response(
        '<!doctype html><meta charset="utf-8"><title>인터넷 연결 없음</title>' +
        '<body style="background:#1a1f2b;color:#e8ecf4;font-family:-apple-system,\'Apple SD Gothic Neo\',sans-serif;padding:40px 22px;line-height:1.6">' +
        '<h1 style="font-size:18px">인터넷에 연결되어 있지 않습니다</h1>' +
        '<p style="color:#b3bdcb;font-size:14px">시세와 지표는 연결될 때 받아옵니다. 연결한 뒤 다시 열어 주세요.</p></body>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }
    return new Response('', { status: 503, statusText: 'offline' });
  }));
});
