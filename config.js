/* ============================================================
   노래책 스튜디오 · 서버 설정 (config.js)
   ------------------------------------------------------------
   카카오 로그인과 내 악보함 클라우드 동기화에 쓰는 값입니다.
   «노래책 스튜디오» 전용 Supabase 프로젝트(noraechaek-studio)를 씁니다.
   (소망길·섬도장과 프로젝트를 나눠 저장 용량을 서로 잡아먹지 않게 했습니다.)

   1) SUPABASE_URL      Supabase 프로젝트 주소
   2) SUPABASE_ANON_KEY Supabase > Project Settings > API 의 publishable(anon) 키
                        (공개되어도 되는 키입니다. 실제 보안은 supabase_noraechaek.sql 의 RLS 가 합니다)
   3) KAKAO_JS_KEY      카카오 Developers > 내 애플리케이션 > JavaScript 키
                        (카카오 로그인은 Supabase 의 Kakao 공급자를 거쳐 동작합니다)

   값이 비어 있어도 앱은 그대로 동작합니다 — 그때는 이 브라우저(localStorage)에만 저장됩니다.
   ※ 이 파일은 배포해도 됩니다. service_role 키(비밀 키)는 절대 넣지 마세요.
   ============================================================ */
window.NORAECHAEK_CONFIG = {
  SUPABASE_URL: 'https://ffovmgjphhidmgsdfrrk.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_4kI-nsSKOHywzDhhqqeVeg_lnb5Jfrh',
  KAKAO_JS_KEY: '236438121e50c3f9082e552d9c86851a'
};
