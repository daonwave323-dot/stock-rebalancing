-- =====================================================================
-- 스톡 리밸런싱 · Supabase 초기 스키마  (2026-12-03)
--
-- 쓰는 법
--   1. https://supabase.com 에서 프로젝트를 하나 만든다(무료 플랜으로 충분).
--   2. 왼쪽 메뉴 SQL Editor → New query → 이 파일 내용 전체를 붙여넣고 Run.
--   3. Project Settings → API 에서 Project URL 과 anon public 키를 복사해
--      js/auth-config.js 의 supabaseUrl / supabaseAnonKey 에 넣는다.
--   4. Authentication → Providers 에서 Google, Kakao 를 켜고 각 사이트의
--      Client ID / Secret 을 넣는다.
--      · Google: https://console.cloud.google.com → API 및 서비스 → 사용자 인증 정보
--      · Kakao : https://developers.kakao.com → 내 애플리케이션 → 카카오 로그인
--   5. Authentication → URL Configuration
--      · Site URL      : https://daonwave323-dot.github.io/stock-rebalancing/
--      · Redirect URLs : https://daonwave323-dot.github.io/stock-rebalancing/
--                        http://localhost:8000/            (로컬 시험용)
--   6. 네이버는 Supabase 기본 provider 가 아니다.
--      네이버 개발자센터(https://developers.naver.com) 앱 → 로그인 API → Callback URL 에
--      직접 만든 OAuth 시작 주소(Edge Function 등)를 두고, 그 주소를
--      js/auth-config.js 의 naverAuthUrl 에 넣는다. {redirect} 자리에 돌아올 주소가 들어간다.
--      네이버가 돌려준 프로필로 Supabase 세션을 만들려면 Edge Function 에서
--      service_role 키로 admin.createUser / generateLink 를 쓰거나 커스텀 JWT 를 발급한다.
--      (service_role 키는 절대 웹 페이지·저장소에 넣지 않는다.)
--
-- 설계
--   한 사용자의 브라우저 저장값을 '키 하나 = 행 하나'로 둔다.
--     key   : 브라우저의 localStorage 키에서 앞의 'stockrebal.' 을 뗀 이름 (예: holdings, rebal.sum, journal)
--     value : 그 값(JSON). 문자열이면 {"__raw": "..."} 형태로도 들어갈 수 있다.
--   RLS 로 본인 행만 읽고 쓴다. 다른 사람의 기록은 anon 키로도 보이지 않는다.
-- =====================================================================

-- ---------------------------------------------------------------- 표
create table if not exists public.user_state (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  key        text        not null check (char_length(key) between 1 and 120),
  value      jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

comment on table  public.user_state          is '스톡 리밸런싱 — 사용자별 브라우저 저장값(stockrebal.*) 동기화';
comment on column public.user_state.key      is "localStorage 키에서 'stockrebal.' 을 뗀 이름";
comment on column public.user_state.value    is '값 그대로(JSON). 원문 문자열은 {"__raw":"..."}';
comment on column public.user_state.updated_at is '마지막으로 올린 시각(클라이언트 ISO8601)';

-- 사용자별 최근 수정 순 조회용
create index if not exists user_state_user_updated_idx
  on public.user_state (user_id, updated_at desc);

-- ---------------------------------------------------------------- updated_at 자동 갱신
create or replace function public.touch_user_state()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := coalesce(new.updated_at, now());
  return new;
end;
$$;

drop trigger if exists user_state_touch on public.user_state;
create trigger user_state_touch
  before insert or update on public.user_state
  for each row execute function public.touch_user_state();

-- ---------------------------------------------------------------- RLS (본인 행만)
alter table public.user_state enable row level security;

drop policy if exists "user_state select own" on public.user_state;
create policy "user_state select own"
  on public.user_state for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "user_state insert own" on public.user_state;
create policy "user_state insert own"
  on public.user_state for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_state update own" on public.user_state;
create policy "user_state update own"
  on public.user_state for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_state delete own" on public.user_state;
create policy "user_state delete own"
  on public.user_state for delete
  to authenticated
  using (auth.uid() = user_id);

-- anon(비로그인)에게는 아무 권한도 주지 않는다 — 위 정책은 authenticated 역할에만 적용된다.
revoke all on public.user_state from anon;

-- ---------------------------------------------------------------- 확인
-- 표와 정책이 들어갔는지 보기
--   select * from pg_policies where tablename = 'user_state';
--   select count(*) from public.user_state;
