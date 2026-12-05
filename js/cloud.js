/* ============================================================
   노래책 스튜디오 · 카카오 로그인 + 내 악보함 클라우드 동기화
   ------------------------------------------------------------
   화면(app.js)은 이 파일이 주는 함수만 부르고, 실제 저장이
   Supabase 서버인지 이 브라우저(localStorage)인지 몰라도 됩니다.

     NoraeCloud.mode     'supabase' | 'local'
     NoraeCloud.ready    준비 완료 Promise (로그인한 사용자 또는 null)

   · config.js 에 SUPABASE_URL · SUPABASE_ANON_KEY 가 있고 supabase-js 가
     실려 있으면            → 'supabase'  (카카오 로그인 · 서버 악보함)
   · 키가 없거나 CDN 이 막히면 → 'local'     (지금까지처럼 이 기기에만 저장)

   서버 표는 supabase_noraechaek.sql 의 public.noraechaek_scores 와 짝입니다.
     (user_id, id) 기본 키 · score jsonb · updated_at timestamptz
     RLS: auth.uid() = user_id 인 본인 줄만 읽고 쓰고 지웁니다.

   병합 규칙 — 로그인할 때 로컬 악보함(LS_LIB)과 서버를 id 로 맞춥니다.
     · 한쪽에만 있는 곡   → 반대쪽으로 보냅니다(양쪽 곡 모두 보존)
     · 같은 id 가 양쪽에  → updatedAt 이 더 최신인 쪽을 남깁니다
   ============================================================ */
(function (global) {
  'use strict';

  var CFG = global.NORAECHAEK_CONFIG || {};
  var SUPA_URL = String(CFG.SUPABASE_URL || '').trim();
  var SUPA_KEY = String(CFG.SUPABASE_ANON_KEY || '').trim();
  var KAKAO_KEY = String(CFG.KAKAO_JS_KEY || '').trim();
  var TABLE = 'noraechaek_scores';
  var MODE = (SUPA_URL && SUPA_KEY && global.supabase) ? 'supabase' : 'local';

  var sb = null;
  var current = null;
  var started = false;
  var authCb = null, statusCb = null;
  var chains = {};                 /* 곡 id 별로 업로드·삭제 순서를 지키는 사슬 */
  var status = {
    state: MODE === 'supabase' ? 'loggedout' : 'local',
    message: MODE === 'supabase' ? '로그인하면 폰과 PC에서 같은 악보함을 봐요' : '이 기기에만 저장됩니다',
    at: 0
  };

  function nowIso() { return new Date().toISOString(); }
  function ts(v) {
    if (!v) return 0;
    var t = typeof v === 'number' ? v : Date.parse(String(v));
    return isNaN(t) ? 0 : t;
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function errText(e) {
    var msg = String((e && (e.message || e.error_description || e.msg)) || e || '');
    if (/does not exist|schema cache|PGRST205|Could not find the table/i.test(msg))
      return '서버 표가 아직 없습니다 · supabase_noraechaek.sql 을 먼저 실행해 주세요';
    if (/Failed to fetch|NetworkError|Load failed|network|fetch/i.test(msg))
      return '서버에 연결하지 못했어요(오프라인) · 이 기기 저장은 그대로예요';
    if (/JWT|session|token|refresh/i.test(msg))
      return '로그인이 만료되었어요 · 다시 로그인해 주세요';
    if (/row-level security|permission denied|insufficient/i.test(msg))
      return '서버가 쓰기를 거절했어요(권한) · 다시 로그인해 주세요';
    if (/Invalid login|provider is not enabled/i.test(msg))
      return '카카오 로그인을 시작하지 못했어요 · Supabase 의 Kakao 공급자를 확인해 주세요';
    return msg || '동기화하지 못했어요';
  }

  function setStatus(state, message) {
    status = { state: state, message: message, at: Date.now() };
    if (statusCb) { try { statusCb(status); } catch (e) { } }
    return status;
  }

  /* 한 곡에 대한 서버 요청은 앞의 요청이 끝난 뒤 차례로 보냅니다
     (마디를 빠르게 고칠 때 업로드 순서가 뒤집히지 않도록) */
  function chain(key, fn) {
    var prev = chains[key] || Promise.resolve();
    var next = prev.then(fn, fn);
    chains[key] = next.then(function () { }, function () { });
    return next;
  }

  function userName() {
    if (!current) return '';
    var m = current.user_metadata || {};
    return m.nickname || m.name || m.preferred_username || m.full_name ||
      (current.email ? String(current.email).split('@')[0] : '') || '회원';
  }
  function userLabel() {
    if (!current) return '';
    var provider = (current.app_metadata && current.app_metadata.provider) || '';
    return (provider === 'kakao' ? '카카오 로그인' : (current.email || '로그인')) + ' · ' + userName();
  }
  function providerLabel() {
    if (!current) return '';
    var provider = (current.app_metadata && current.app_metadata.provider) || '';
    if (provider === 'kakao') return '카카오 로그인';
    return current.email || '로그인';
  }

  /* ── 준비 / 로그인 ─────────────────────────────────── */
  async function init() {
    if (MODE !== 'supabase') {
      setStatus('local', '이 기기에만 저장됩니다');
      return null;
    }
    if (!started) {
      started = true;
      sb = global.supabase.createClient(SUPA_URL, SUPA_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'pkce',
          storageKey: 'noraechaek.auth'
        }
      });
      try {
        var s = await sb.auth.getSession();
        current = (s && s.data && s.data.session) ? s.data.session.user : null;
      } catch (e) { current = null; }
      try { await sb.auth.getUser(); } catch (e) { /* 오프라인이면 무시 */ }
      sb.auth.onAuthStateChange(function (event, session) {
        var u = session ? session.user : null;
        var changed = (u ? u.id : null) !== (current ? current.id : null);
        current = u;
        /* 콜백 안에서 곧바로 다른 요청을 보내면 잠금이 풀리지 않아 한 박자 뒤로 미룹니다 */
        if (changed && authCb) setTimeout(function () { authCb(u, event); }, 0);
      });
      /* 카카오에서 돌아온 주소(?code=…)면 세션 교환을 기다립니다 */
      if (global.location && global.location.search && global.location.search.indexOf('code=') >= 0) {
        await sleep(1200);
        try {
          var s2 = await sb.auth.getSession();
          if (s2 && s2.data && s2.data.session) current = s2.data.session.user;
        } catch (e) { }
        /* 세션을 받은 뒤에는 주소창의 ?code=… 를 지워 새로고침해도 깔끔하게 */
        if (current && global.history && global.history.replaceState) {
          try { global.history.replaceState({}, global.document.title, global.location.pathname + global.location.hash); } catch (e) { }
        }
      }
    }
    setStatus(current ? 'synced' : 'loggedout',
      current ? userLabel() + ' · 악보함을 서버와 맞춰요' : '로그인하면 폰과 PC에서 같은 악보함을 봐요');
    return current;
  }

  async function signInKakao() {
    if (MODE !== 'supabase') throw { code: 'no_server', message: '서버 설정이 없어 이 기기에만 저장됩니다' };
    await init();
    var res = await sb.auth.signInWithOAuth({
      provider: 'kakao',
      options: { redirectTo: global.location.origin + global.location.pathname }
    });
    if (res && res.error) throw { code: res.error.code || 'auth', message: errText(res.error) };
    return res;
  }

  async function signOut() {
    if (MODE !== 'supabase') return;
    try { await sb.auth.signOut(); } catch (e) { }
    current = null;
    setStatus('loggedout', '로그아웃했어요 · 악보는 이 기기에 그대로 있어요');
  }

  /* ── 서버 읽기 / 쓰기 ──────────────────────────────── */
  async function fetchAll() {
    if (!current) return [];
    var res = await sb.from(TABLE).select('*').eq('user_id', current.id).order('updated_at', { ascending: false });
    if (res.error) throw res.error;
    return Array.isArray(res.data) ? res.data : [];
  }

  function pushScore(item, opts) {
    if (MODE !== 'supabase' || !current || !item || !item.id) return Promise.resolve(false);
    var row = {
      user_id: current.id,
      id: item.id,
      title: item.title || (item.score && item.score.title) || '제목 없음',
      score: item.score,
      /* 곡의 «마지막 수정 시각»을 그대로 서버에 적어, 다음 병합에서
         같은 곡이 불필요하게 «서버가 최신»으로 뒤집히지 않게 합니다. */
      updated_at: item.updatedAt || nowIso()
    };
    return chain('score:' + item.id, async function () {
      if (!current) return false;
      var res = await sb.from(TABLE).upsert(row, { onConflict: 'user_id,id' });
      if (res && res.error) throw res.error;
      if (!(opts && opts.silent)) setStatus('synced', userLabel() + ' · 방금 서버에 저장했어요');
      return true;
    }).catch(function (e) {
      setStatus('error', errText(e));
      return false;
    });
  }

  function deleteScore(id) {
    if (MODE !== 'supabase' || !current || !id) return Promise.resolve(false);
    return chain('score:' + id, async function () {
      if (!current) return false;
      var res = await sb.from(TABLE).delete().eq('user_id', current.id).eq('id', id);
      if (res && res.error) throw res.error;
      setStatus('synced', userLabel() + ' · 서버에서도 지웠어요');
      return true;
    }).catch(function (e) {
      setStatus('error', errText(e));
      return false;
    });
  }

  /* ── 양방향 병합 ───────────────────────────────────── */
  function norm(item) {
    if (!item || !item.id) return null;
    return {
      id: item.id,
      title: item.title || (item.score && item.score.title) || '제목 없음',
      updatedAt: item.updatedAt || nowIso(),
      score: item.score || null
    };
  }
  function fromRow(r) {
    return {
      id: r.id,
      title: r.title || (r.score && r.score.title) || '제목 없음',
      updatedAt: r.updated_at || nowIso(),
      score: typeof r.score === 'string' ? JSON.parse(r.score) : r.score
    };
  }

  async function mergeLibrary(localLib) {
    var out = {
      library: (localLib || []).slice(), uploaded: 0, downloaded: 0,
      updatedIds: [], error: null
    };
    if (MODE !== 'supabase' || !current) return out;

    setStatus('syncing', '악보함을 서버와 맞추는 중…');
    var rows;
    try {
      rows = await fetchAll();
    } catch (e) {
      out.error = errText(e);
      setStatus('error', out.error);
      return out;
    }

    var byId = {};
    var merged = [];
    (localLib || []).forEach(function (it) {
      var n = norm(it);
      if (!n) return;
      byId[n.id] = n;
      merged.push(n);
    });

    var serverIds = {};
    var pulls = [];
    rows.forEach(function (r) {
      if (!r || !r.id) return;
      serverIds[r.id] = true;
      var remote = fromRow(r);
      var local = byId[remote.id];
      if (!local) {
        merged.push(remote);
        pulls.push(remote);
        return;
      }
      if (ts(remote.updatedAt) > ts(local.updatedAt)) {
        /* 같은 곡인데 서버가 더 최신 — 서버 내용으로 바꿉니다 */
        local.title = remote.title || local.title;
        local.updatedAt = remote.updatedAt;
        local.score = remote.score;
        out.updatedIds.push(local.id);
      } else if (ts(local.updatedAt) > ts(remote.updatedAt)) {
        local._push = true;                    /* 로컬이 더 최신 — 서버로 올립니다 */
      }
    });

    /* 한쪽에만 있는 곡은 서로 보냅니다 */
    merged.forEach(function (n) {
      if (!serverIds[n.id]) n._push = true;
    });

    var pushes = merged.filter(function (n) { return n._push; });
    for (var i = 0; i < pushes.length; i++) {
      var ok = await pushScore(pushes[i], { silent: true });
      if (ok) out.uploaded++;
    }
    pushes.forEach(function (n) { delete n._push; });

    out.library = merged;
    out.downloaded = pulls.length;
    setStatus('synced', userLabel() + ' · 서버와 맞췄어요' +
      (out.uploaded ? ' · 올림 ' + out.uploaded : '') +
      (out.downloaded ? ' · 내려받음 ' + out.downloaded : ''));
    return out;
  }

  var ready = init().catch(function (e) {
    setStatus('error', errText(e));
    return null;
  });

  global.NoraeCloud = {
    mode: MODE,
    table: TABLE,
    enabled: MODE === 'supabase',
    ready: ready,
    init: init,
    user: function () { return current; },
    isLoggedIn: function () { return !!current; },
    userName: userName,
    userLabel: userLabel,
    providerLabel: providerLabel,
    signInKakao: signInKakao,
    signOut: signOut,
    fetchAll: fetchAll,
    pushScore: pushScore,
    deleteScore: deleteScore,
    mergeLibrary: mergeLibrary,
    status: function () { return status; },
    onAuth: function (cb) { authCb = cb; },
    onStatus: function (cb) { statusCb = cb; },
    kakaoKey: KAKAO_KEY,
    errText: errText
  };
})(window);
