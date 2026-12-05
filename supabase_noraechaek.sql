-- ============================================================================
--  노래책 스튜디오 · 내 악보함 서버 표 (supabase_noraechaek.sql)
--  ---------------------------------------------------------------------------
--  Supabase 대시보드 > SQL Editor 에 이 파일 전체를 붙여 넣고 Run 하세요.
--  여러 번 실행해도 안전하도록 만들었습니다(if not exists / drop policy if exists).
--
--  만드는 것
--    1) 표        : public.noraechaek_scores
--                   — 회원 1명의 곡 1개 = 한 줄. (user_id, id) 가 기본 키
--    2) 보안(RLS) : 로그인한 본인(auth.uid() = user_id)만 읽기·쓰기·지우기
--    3) 권한      : 로그인 회원(authenticated)에게만 표 권한, 비로그인(anon)은 차단
--
--  «강릉 소망길» 과 같은 Supabase 프로젝트를 함께 쓰므로 표 이름을 noraechaek_ 로
--  시작하게 지었습니다. 소망길 표(places·stamps·orders …)와 겹치지 않습니다.
--
--  실행 뒤 할 일
--    · Authentication > URL Configuration > Redirect URLs 에
--      https://10080golf-code.github.io/noraechaek-studio/**   를 추가
--      (이미 소망길 주소로 카카오 로그인이 되어 있다면 Kakao 공급자는 켜져 있습니다)
-- ============================================================================

-- ----------------------------------------------------------------------------
--  1. 표
-- ----------------------------------------------------------------------------
create table if not exists public.noraechaek_scores (
  id         text        not null,                                        -- 악보 id (브라우저에서 만든 곡 id)
  user_id    uuid        not null references auth.users (id) on delete cascade,
  title      text,                                                        -- 목록에 보이는 곡 제목
  score      jsonb       not null,                                        -- 악보 전체(마디·음표·가사·구간)
  updated_at timestamptz not null default now(),                          -- 마지막으로 고친 시각 (최신 우선 병합 기준)
  primary key (user_id, id)
);

comment on table public.noraechaek_scores is
  '노래책 스튜디오 내 악보함 — 회원 1명의 곡 1개가 한 줄. score 는 악보 JSON 전체.';

-- 목록을 최신순으로 읽을 때 쓰는 색인
create index if not exists noraechaek_scores_user_updated_idx
  on public.noraechaek_scores (user_id, updated_at desc);

-- ----------------------------------------------------------------------------
--  2. 보안(RLS) — 본인 악보만
-- ----------------------------------------------------------------------------
alter table public.noraechaek_scores enable row level security;

drop policy if exists noraechaek_scores_select_own on public.noraechaek_scores;
create policy noraechaek_scores_select_own on public.noraechaek_scores
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists noraechaek_scores_insert_own on public.noraechaek_scores;
create policy noraechaek_scores_insert_own on public.noraechaek_scores
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists noraechaek_scores_update_own on public.noraechaek_scores;
create policy noraechaek_scores_update_own on public.noraechaek_scores
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists noraechaek_scores_delete_own on public.noraechaek_scores;
create policy noraechaek_scores_delete_own on public.noraechaek_scores
  for delete to authenticated
  using (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
--  3. 권한 — 로그인 회원에게만 (비로그인 anon 은 막습니다)
-- ----------------------------------------------------------------------------
grant select, insert, update, delete on public.noraechaek_scores to authenticated;
revoke all on public.noraechaek_scores from anon;

-- ----------------------------------------------------------------------------
--  확인용 (선택) — 표가 만들어졌는지 보기
--    select * from public.noraechaek_scores limit 5;
--  지우기 (선택) — 악보함 서버 표를 통째로 없애려면
--    -- drop table if exists public.noraechaek_scores;
-- ----------------------------------------------------------------------------
