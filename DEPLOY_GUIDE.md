# 배포 안내 (GitHub Pages · Vercel)

`work_noraechaek_web/`는 **빌드가 필요 없는 순수 정적 사이트**입니다.
`index.html` 하나를 열면 되고, 서버 코드·환경변수·빌드 과정이 없습니다.
(카카오 로그인·악보함 동기화만 Supabase 를 선택적으로 씁니다 — 없어도 모든 기능이 돕니다) 4장 참고.

---

## 0. 지금 쓰는 배포 (GitHub Pages)

| 항목 | 값 |
|---|---|
| 라이브 | <https://10080golf-code.github.io/noraechaek-studio/> |
| 저장소 | <https://github.com/10080golf-code/noraechaek-studio> (public) |
| 설정 | Settings → Pages → Deploy from a branch → `main` / `/ (root)` |
| 원본 고친 뒤 반영 | `sh repos/push_noraechaek.sh` (동기화 → 커밋 → 푸시 → Pages 자동 재배포) |

공개(public) 저장소여야 Pages가 켜집니다. 푸시 후 1~2분이면 새 버전이 올라갑니다.
아래 1~2번(Vercel)은 나중에 다른 곳에 올릴 때 쓰는 대안입니다.

---

## 1. Vercel에 그대로 올리기 (가장 쉬움)

### 방법 A — 웹 화면에서 끌어다 놓기
1. <https://vercel.com/new> → **Deploy** 화면에서 프로젝트 폴더(`work_noraechaek_web`)를 통째로 드래그
2. Framework Preset: **Other**, Build Command: 비움, Output Directory: 비움
3. **Deploy** → `https://<프로젝트>.vercel.app` 주소 생성

### 방법 B — 명령줄
```bash
cd work_noraechaek_web
npx vercel            # 처음이면 로그인 후 프로젝트 생성
npx vercel --prod     # 배포
```

`vercel.json`은 필요 없습니다. (SPA 라우팅을 쓰지 않으므로 rewrite 설정 불필요)

## 2. GitHub 저장소에 올리기

```bash
cd work_noraechaek_web
git init
git add .
git commit -m "노래책 스튜디오: 음원 자동 채보 · 가이드 멜로디 · PDF 악보"
gh repo create noraechaek-studio --public --source=. --push
```

이후 Vercel에서 **Import Git Repository**로 연결하면 커밋할 때마다 자동 배포됩니다.

> 소망길처럼 `GitHub → Vercel 자동 배포`를 붙여 두면, 이후 수정은 말로만 하셔도 라이브에 반영됩니다.

## 3. 배포 전에 확인할 것

| 항목 | 확인 |
|---|---|
| 음원 업로드 | 브라우저에서만 처리, 서버로 전송되지 않음 (개인정보·저작권 안전) |
| 파일 크기 | `js/glyphs.js` 약 13KB, 전체 합계 130KB 내외 (앨범 이미지 없음) |
| 저작권 | 기본 탑재 곡 「강릉」은 청풍 님 곡. 타인 곡을 기본 곡으로 넣지 말 것 |
| HTTPS | Vercel 기본 제공. 마이크·오디오 재생은 HTTPS에서 정상 동작 |
| 서버 키 | `config.js` 의 값은 공개되어도 되는 publishable 키. service_role(비밀) 키는 절대 넣지 말 것 |

## 4. 카카오 로그인 · 내 악보함 서버 동기화 (지금 붙어 있음)

「노래책 스튜디오」 **전용 Supabase 프로젝트**(`noraechaek-studio`, ref `lfovrmgpjhldmgsdfrrk`)를 씁니다.
소망길(`gtfoyipccvrmbiameeie`)과 프로젝트를 나눠 저장 용량을 서로 잡아먹지 않게 했습니다. 표는 `noraechaek_scores` 하나입니다.

1. **서버 표 만들기 (한 번만)**
   Supabase 대시보드 → **SQL Editor** <https://supabase.com/dashboard/project/lfovrmgpjhldmgsdfrrk/sql/new> 에
   <https://github.com/10080golf-code/noraechaek-studio/blob/main/supabase_noraechaek.sql> 전체를 붙여 넣고 **Run**.
   (`if not exists` 라 여러 번 실행해도 안전 · 2026-12-07 실행 완료)
2. **Redirect URL 추가 (한 번만)**
   Authentication → URL Configuration → **Redirect URLs** 에
   `https://10080golf-code.github.io/noraechaek-studio/**` 추가.
   빠지면 카카오 로그인 후 다른 주소로 돌아갑니다.
3. **카카오 공급자 켜기** — 이 프로젝트는 새로 만들어 아직 꺼져 있습니다.
   Authentication → Sign In / Providers → **Kakao** 를 켜고 Client ID/Secret 을 넣은 뒤,
   카카오 Developers → 내 애플리케이션 → Redirect URI 에
   `https://lfovrmgpjhldmgsdfrrk.supabase.co/auth/v1/callback` 을 추가합니다.
   (2026-12-07 확인: `kakao: false` — 켜기 전에는 로그인 버튼이 "provider is not enabled" 로 실패합니다)
4. 사이트에서 `⋯ → 🟡 카카오로 로그인` → 로그인하면 이 기기의 악보가 서버로 올라가고,
   다른 기기에서 저장한 악보도 내려받아 양쪽을 같은 상태로 맞춥니다.

| 확인할 것 | 어디서 |
|---|---|
| 표가 만들어졌나 | SQL Editor 에서 `select count(*) from public.noraechaek_scores;` |
| 로그인 사용자·악보 줄 | Authentication → Users, Table Editor → `noraechaek_scores` |
| 동기화 상태 | 사이트 `⋯` 메뉴·내 악보함 상단의 `동기화됨 · 시각` 문구 |

> 로그인하지 않아도 지금처럼 브라우저(localStorage)에 저장되고 모든 기능이 동작합니다.
> 서버 키(`config.js`)가 비면 이 기기 저장 모드로 내려갑니다.

## 5. 나중에 붙일 수 있는 것

* **공유 링크** : 악보 JSON을 URL 파라미터나 Supabase row로 저장해 `/s/<id>`로 열기
* **유료 결제·실물 악보** : 네이버페이/토스 등 별도 계정 필요 — 먼저 상의
* **커스텀 도메인** : Vercel → Settings → Domains

## 6. 되돌리기

* Vercel → Deployments → 이전 배포 → **Promote to Production** (즉시 롤백)
* 저장소를 지우기 전에는 `git push` 한 번으로 원복 가능
