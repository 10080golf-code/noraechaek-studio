/* 노래책 스튜디오 — 화면 조작 */
(function () {
  'use strict';
  var SR = window.ScoreRender;
  var Cloud = window.NoraeCloud;
  var LS_CUR = 'noraechaek.current.v1';
  var LS_LIB = 'noraechaek.library.v1';
  var LS_VIEW = 'noraechaek.view.v1';

  var state = {
    score: null,
    view: 'sheet',
    transpose: 0,
    solfege: false,
    speed: 1,
    section: 'all',
    loop: false,
    melody: true,
    chords: true,
    metro: true,
    playing: false,
    selected: null
  };

  var barMap = new Map();
  var lastMark = { bar: 0, e8: -9 };
  var undoStack = [];
  var saveTimer = null;
  var layoutKey = '';
  var libIds = null;          /* 내 악보함에 이미 들어 있는 곡 id (매번 JSON을 다시 읽지 않도록) */

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function debounce(fn, ms) { var t; return function () { clearTimeout(t); var a = arguments; t = setTimeout(function () { fn.apply(null, a); }, ms); }; }

  /* ── 저장 ───────────────────────────────────────────── */
  function saveCurrent() {
    if (!state.score) return;
    ensureId(state.score);
    try { localStorage.setItem(LS_CUR, JSON.stringify(state.score)); } catch (e) { }
    /* 이미 악보함에 들어 있는 곡이라면 그 사본도 최신으로 맞춰 둡니다 */
    if (libIdSet().has(state.score.id)) upsertLibrary(state.score);
  }
  var saveSoon = debounce(saveCurrent, 350);

  function readLib() {
    try { var v = JSON.parse(localStorage.getItem(LS_LIB) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function writeLib(list) {
    try { localStorage.setItem(LS_LIB, JSON.stringify(list)); } catch (e) { warnQuota(); }
    libIds = new Set((list || []).map(function (x) { return x && x.id; }));
  }
  var lastQuotaToast = 0;
  function warnQuota() {
    var now = Date.now();
    if (now - lastQuotaToast < 15000) return;   /* 자동 저장 때마다 도배하지 않도록 */
    lastQuotaToast = now;
    toast('저장 공간이 부족해요 · 내 악보함에서 안 쓰는 곡을 지워 주세요');
  }
  function libIdSet() {
    if (!libIds) libIds = new Set(readLib().map(function (x) { return x && x.id; }));
    return libIds;
  }

  function ensureId(score) {
    if (!score) return '';
    if (!score.id) score.id = 'song_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    return score.id;
  }

  /* 곡 하나를 내 악보함에 넣거나(같은 id면) 최신 내용으로 바꿉니다. */
  function upsertLibrary(score) {
    if (!score || !score.bars || !score.bars.length) return false;
    ensureId(score);
    var lib = readLib();
    var item = {
      id: score.id,
      title: score.title || '제목 없음',
      updatedAt: new Date().toISOString(),
      score: score
    };
    var i = -1;
    for (var k = 0; k < lib.length; k++) if (lib[k] && lib[k].id === item.id) { i = k; break; }
    if (i >= 0) lib[i] = item; else lib.push(item);
    writeLib(lib);
    /* 로그인 상태면 서버 악보함에도 바로 올립니다(마디 수정·새 곡·다시 저장 모두) */
    if (Cloud && Cloud.isLoggedIn()) Cloud.pushScore(item);
    return true;
  }

  function inLibrary(score) {
    return !!(score && score.id && libIdSet().has(score.id));
  }

  /* ── 점수 로드/표시 ─────────────────────────────────── */
  function loadSample() {
    return fetch('data/gangneung.json').then(function (r) { return r.json(); })
      .catch(function () { return window.SAMPLE_SCORE || null; });
  }

  function setScore(score, persist) {
    if (!score) return;
    var empty = $('emptyState'); if (empty) empty.classList.remove('on');
    var sheet = $('sheet'); if (sheet) sheet.style.display = '';
    /* 임시표 정리 — 자동 채보의 반음 떨림을 곡의 조성으로 스냅합니다.
       이미 다듬은 곡은 다시 건드리지 않아(직접 고친 음 유지) 빠릅니다. */
    if (window.ScoreSimplify) ScoreSimplify.apply(score);
    state.score = score;
    state.selected = null;
    undoStack = [];
    decorateWords(score);
    if (persist !== false) saveCurrent();
    renderAll();
    renderLibrary();
  }

  /* 곡을 바꿔 열 때: 열려 있던 곡과 새로 여는 곡 모두 내 악보함에 남깁니다.
     (새 곡을 만들어도 앞 곡이 사라지지 않도록) */
  function replaceScore(next, persist) {
    if (!next) return;
    var prev = state.score;
    if (prev && prev !== next && (!next.id || prev.id !== next.id)) upsertLibrary(prev);
    setScore(next, persist);
    upsertLibrary(next);
    renderLibrary();
  }

  function decorateWords(score) {
    /* 가사 원문에서 '단어 첫 글자' 표시를 음표에 붙여 코드 악보에서 띄어쓰기를 살림 */
    if (!score || !score.lyricsText) return;
    var chars = [];
    score.lyricsText.split(/\r?\n/).forEach(function (line) {
      var t = String(line).replace(/[.,!?"'“”‘’()\[\]{}·…:;~\-]/g, ' ').trim();
      if (!t) return;
      t.split(/\s+/).forEach(function (word) {
        for (var i = 0; i < word.length; i++) chars.push({ ch: word[i], w: i === 0 });
      });
    });
    var idx = 0;
    score.bars.forEach(function (b) {
      (b.notes || []).forEach(function (n) {
        if (!n.syl) { n._w = false; return; }
        /* 글자가 어긋나면 원문 쪽을 한 칸 건너뛰며 맞춤 */
        var guard = 0;
        while (idx < chars.length && chars[idx].ch !== n.syl && guard < 6) { idx++; guard++; }
        n._w = !!(chars[idx] && chars[idx].w);
        idx++;
        (n.extra || []).forEach(function () { idx++; });
      });
    });
  }

  function currentLayout() {
    var w = window.innerWidth;
    if (w <= 560) return { per: 2, W: 470, staff: 10 };
    if (w <= 900) return { per: 3, W: 730, staff: 10 };
    if (w <= 1400) return { per: 4, W: 1000, staff: 10 };
    return { per: 4, W: 1120, staff: 10 };
  }

  function renderAll() {
    if (!state.score) return;
    renderHeader();
    if (state.view === 'sheet') renderSheet();
    else renderChordView();
    renderSections();
    renderNow(0);
  }

  function renderHeader() {
    if (!state.score) return;
    var sc = state.score;
    $('songTitle').textContent = sc.title || '제목 없는 곡';
    $('songSub').textContent = sc.subtitle || '노래책 악보';
    $('barTitle').textContent = sc.title || '제목 없는 곡';

    var ki = SR.shiftKey(SR.keyInfo(sc.key), state.transpose);
    var keyTxt = ki.name.replace(' major', '');
    var meta = $('songMeta');
    meta.textContent = '';
    var items = [
      ['조성', keyTxt + (state.transpose ? ' (' + (state.transpose > 0 ? '+' : '') + state.transpose + ')' : '')],
      ['박자', sc.timeSig || '4/4'],
      ['빠르기', Math.round(sc.bpm) + ' BPM'],
      ['마디', sc.bars.length + '마디']
    ];
    items.forEach(function (it, i) {
      if (i) meta.appendChild(el('span', 'dot', '·'));
      var s = el('span', null, it[0] + ' ');
      var b = el('b', null, it[1]);
      s.appendChild(b);
      meta.appendChild(s);
    });
    var credit = [];
    if (sc.lyricist) credit.push('작사 ' + sc.lyricist);
    if (sc.composer) credit.push('작곡 ' + sc.composer);
    if (sc.source && sc.source.kind === 'transcribe') credit.push('음원 자동 채보');
    $('songCredit').textContent = credit.join('  ·  ');

    $('barSub').textContent = keyTxt + ' · ' + Math.round(sc.bpm) + ' BPM · ' + sc.bars.length + '마디';
    $('keyLabel').textContent = keyTxt;
    $('keyLabel').title = ki.name;
    renderNotationMenu();
  }

  /* ⋯ 메뉴의 표기 상태 — 임시표 정리(기본) / 원래 채보 */
  function renderNotationMenu() {
    var b = $('miNotation');
    if (!b) return;
    var raw = !!(state.score && state.score.notationMode === 'raw');
    b.innerHTML = (raw ? '🎼 표기: 원래 채보' : '🎼 표기: 임시표 정리 (노래책)') +
      '<small>' + (raw ? '채보 그대로예요 — 눌러서 임시표를 정리합니다'
        : '꼭 필요한 임시표만 남겼어요 — 눌러서 원래 채보를 봅니다') + '</small>';
  }

  /* 임시표 정리 켜기/끄기 — 원래 채보는 처음 다듬기 전 상태로 되돌립니다 */
  function toggleNotation() {
    var sc = state.score;
    if (!sc) { toast('바꿀 악보가 없어요 · 먼저 곡을 열어 주세요'); return; }
    if (!window.ScoreSimplify) return;
    var next = (sc.notationMode === 'raw') ? 'songbook' : 'raw';
    ScoreSimplify.apply(sc, next, next === 'songbook');
    sc.notationMode = next;
    saveCurrent();
    upsertLibrary(sc);
    renderAll();
    renderLibrary();
    if (state.selected) { var b = sc.bars[state.selected - 1]; if (b) renderNoteEditor(b); }
    toast(next === 'raw' ? '원래 채보(임시표 그대로)로 보여요' : '임시표를 정리한 노래책 표기로 보여요');
  }

  function renderSheet() {
    var host = $('score');
    var L = currentLayout();
    layoutKey = L.per + ':' + L.W;
    host.style.display = '';
    $('chordView').classList.remove('on');
    SR.renderScore(host, state.score, {
      staff: L.staff, barsPerSystem: L.per, width: L.W,
      transpose: state.transpose, solfege: state.solfege
    });
    indexBars();
    lastMark = { bar: 0, e8: -9 };
    if (state.playing) { /* 하이라이트는 다음 틱에 다시 붙음 */ }
  }

  function indexBars() {
    barMap = new Map();
    var bars = document.querySelectorAll('#score .bar');
    for (var i = 0; i < bars.length; i++) {
      var no = parseInt(bars[i].getAttribute('data-bar'), 10);
      var notes = new Map();
      var ns = bars[i].querySelectorAll('.note');
      for (var j = 0; j < ns.length; j++) notes.set(parseFloat(ns[j].getAttribute('data-e8')), ns[j]);
      barMap.set(no, { g: bars[i], notes: notes });
    }
  }

  function renderChordView() {
    var host = $('chordView');
    $('score').style.display = 'none';
    host.classList.add('on');
    host.textContent = '';
    var sc = state.score;
    var ki = SR.shiftKey(SR.keyInfo(sc.key), state.transpose);
    var secs = (sc.sections && sc.sections.length) ? sc.sections : [{ name: '전체', from: 1, to: sc.bars.length }];
    secs.forEach(function (sec) {
      host.appendChild(el('div', 'csec', sec.name));
      var prevInst = false;
      for (var b = sec.from; b <= Math.min(sec.to, sc.bars.length); b++) {
        var bar = sc.bars[b - 1];
        if (!bar) continue;
        var inst = !bar.notes || !bar.notes.length;
        var row = el('div', 'cbar' + (inst ? ' inst' : ''));
        row.setAttribute('data-bar', b);
        row.appendChild(el('span', 'n', String(b)));
        row.appendChild(el('span', 'c', SR.transposeChord(bar.chord || '', state.transpose, ki)));
        var lyr = el('span', 'l');
        if (inst) {
          if (!prevInst) lyr.appendChild(el('span', 'rest', '(간주)'));
        } else {
          bar.notes.forEach(function (n) {
            if (!n.syl) return;
            var t = (n._w ? ' ' : '') + n.syl + (n.extra && n.extra.length ? n.extra.join('') : '');
            lyr.appendChild(document.createTextNode(t));
          });
        }
        prevInst = inst;
        row.appendChild(lyr);
        host.appendChild(row);
      }
    });
  }

  function renderSections() {
    var host = $('sectionChips');
    if (!host) return;
    host.textContent = '';
    if (!state.score) return;
    var sc = state.score;
    var all = el('button', 'chip' + (state.section === 'all' ? ' on' : ''), '전체');
    all.onclick = function () { state.section = 'all'; renderSections(); };
    host.appendChild(all);
    (sc.sections || []).forEach(function (s, i) {
      var b = el('button', 'chip' + (state.section === i ? ' on' : ''), s.name);
      b.title = s.from + '~' + s.to + '마디';
      b.onclick = function () { state.section = i; renderSections(); };
      host.appendChild(b);
    });
  }

  /* ── 재생 ───────────────────────────────────────────── */
  function sectionRange() {
    var sc = state.score;
    if (state.section === 'all' || !sc.sections || !sc.sections[state.section]) return { from: 1, to: sc.bars.length };
    var s = sc.sections[state.section];
    return { from: s.from, to: Math.min(s.to, sc.bars.length) };
  }

  function play(fromBar) {
    if (!state.score) return;
    var r = fromBar ? { from: fromBar, to: fromBar } : sectionRange();
    var opts = {
      fromBar: r.from, toBar: r.to, speed: state.speed,
      melody: state.melody, chords: state.chords, metro: state.metro,
      loop: fromBar ? false : state.loop, transpose: state.transpose
    };
    state.playing = true;
    updatePlayButtons();
    Player.play(state.score, opts, onTick);
  }

  function stop() {
    state.playing = false;
    Player.stop();
    updatePlayButtons();
    clearMark();
  }

  function togglePlay() {
    if (!state.score) { toast('악보가 없습니다 · 새 곡을 만들거나 기본 곡 「강릉」을 열어 주세요'); return; }
    if (state.playing) stop(); else play();
  }

  function updatePlayButtons() {
    var label = state.playing ? '정지' : '재생';
    var icon = state.playing ? '■' : '▶';
    $('playText').textContent = label;
    $('playIcon').textContent = icon;
    $('playIconM').textContent = icon;
    $('btnPlay').classList.toggle('playing', state.playing);
  }

  function onTick(info) {
    if (info.stopped) { state.playing = false; updatePlayButtons(); clearMark(); return; }
    if (!info.bar) return;
    mark(info.bar, info.e8);
    var pct = info.duration ? Math.min(100, Math.round(info.elapsed / info.duration * 100)) : 0;
    $('nowBar').style.width = pct + '%';
    var sec = currentSectionName(info.bar);
    $('posBar').textContent = info.bar + '마디';
    $('posSec').textContent = sec || '';
    $('nowText').textContent = sec ? sec + ' · ' + info.bar + '마디' : info.bar + '마디';
  }

  function currentSectionName(bar) {
    var s = SR.sectionAt(state.score, bar);
    if (s) return s.name;
    var secs = state.score.sections || [];
    for (var i = secs.length - 1; i >= 0; i--) if (bar >= secs[i].from && bar <= secs[i].to) return secs[i].name;
    return '';
  }

  function clearMark() {
    document.querySelectorAll('#score .bar.cur').forEach(function (e) { e.classList.remove('cur'); });
    document.querySelectorAll('#score .note.on').forEach(function (e) { e.classList.remove('on'); });
    document.querySelectorAll('#chordView .cbar.cur').forEach(function (e) { e.classList.remove('cur'); });
    lastMark = { bar: 0, e8: -9 };
  }

  function mark(barNo, e8) {
    if (state.view === 'chord') {
      if (lastMark.bar !== barNo) {
        document.querySelectorAll('#chordView .cbar.cur').forEach(function (e) { e.classList.remove('cur'); });
        var row = document.querySelector('#chordView .cbar[data-bar="' + barNo + '"]');
        if (row) {
          row.classList.add('cur');
          var r = row.getBoundingClientRect();
          if (r.top < 90 || r.bottom > window.innerHeight - 70) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        lastMark = { bar: barNo, e8: -9 };
      }
      return;
    }
    if (lastMark.bar !== barNo) {
      var prev = barMap.get(lastMark.bar);
      if (prev) prev.g.classList.remove('cur');
      var cur = barMap.get(barNo);
      if (cur) {
        cur.g.classList.add('cur');
        var bb = cur.g.getBoundingClientRect();
        if (bb.top < 130 || bb.bottom > window.innerHeight - 60) {
          var sys = cur.g.ownerSVGElement;
          if (sys) sys.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      }
      lastMark.bar = barNo;
      lastMark.e8 = -9;
      document.querySelectorAll('#chordView .cbar.cur').forEach(function (e) { e.classList.remove('cur'); });
    }
    if (lastMark.e8 !== e8) {
      var b = barMap.get(barNo);
      if (b) {
        var old = b.notes.get(lastMark.e8);
        if (old) old.classList.remove('on');
        var nu = b.notes.get(e8);
        if (nu) nu.classList.add('on');
      }
      lastMark.e8 = e8;
    }
    var sec = currentSectionName(barNo);
    $('posBar').textContent = barNo + '마디';
    $('posSec').textContent = sec || '';
  }

  function renderNow() {
    $('nowBar').style.width = '0%';
    $('nowText').textContent = '마디를 누르면 그 마디를 바로 고칠 수 있어요';
    $('posBar').textContent = '준비';
    $('posSec').textContent = '';
  }

  /* ── 마디 수정 ──────────────────────────────────────── */
  function openEditor(barNo) {
    var bar = state.score.bars[barNo - 1];
    if (!bar) return;
    state.selected = barNo;
    $('epTitle').textContent = barNo + '마디 수정';
    $('epChord').value = bar.chord || '';
    $('epChord').oninput = function () {
      pushUndo();
      bar.chord = this.value.trim();
      saveSoon();
      renderAfterEdit();
    };
    renderNoteEditor(bar);
    $('editPanel').classList.add('open');
  }

  function renderNoteEditor(bar) {
    var host = $('epNotes');
    host.textContent = '';
    if (!bar.notes || !bar.notes.length) {
      host.appendChild(el('div', 'hint', '이 마디에는 음표가 없습니다. 아래 버튼으로 음표를 넣어 보세요.'));
    }
    (bar.notes || []).forEach(function (n, i) {
      var row = el('div', 'noteedit');
      var top = el('div', 'top');
      var disp = n.midi + 12 * (state.score.displayOctave || 0);
      top.appendChild(el('span', 'pitch', SR.pitchName(disp)));

      var down = el('button', 'mini', '♭');
      down.title = '반음 내리기';
      down.onclick = function () { pushUndo(); n.midi -= 1; afterNoteEdit(bar); };
      var up = el('button', 'mini', '♯');
      up.title = '반음 올리기';
      up.onclick = function () { pushUndo(); n.midi += 1; afterNoteEdit(bar); };
      var sy = document.createElement('input');
      sy.className = 'syl';
      sy.value = (n.syl || '') + (n.extra && n.extra.length ? n.extra.join('') : '');
      sy.placeholder = '가사';
      sy.oninput = function () {
        pushUndo();
        n.syl = this.value.slice(0, 1) || null;
        n.extra = this.value.length > 1 ? this.value.slice(1).split('') : [];
        saveSoon(); renderAfterEdit();
      };
      var rest = el('button', 'mini', '삭제');
      rest.title = '이 음표 지우기(쉼표로 바꾸기)';
      rest.onclick = function () {
        pushUndo();
        bar.notes.splice(i, 1);
        saveSoon();
        renderAfterEdit();
        renderNoteEditor(bar);
      };
      top.appendChild(down); top.appendChild(up); top.appendChild(sy); top.appendChild(rest);
      row.appendChild(top);
      var pos16 = Math.round((n.e8 || 0) * 2);          /* 16분음표 단위 위치 */
      var beatNo = Math.floor(pos16 / 4) + 1;
      var subName = ['첫', '둘', '셋', '넷'][pos16 % 4] || '';
      var len8 = Math.round((n.dur || 1) * 100) / 100;
      var sub = el('div', 'hint', '박 ' + beatNo + '의 ' + subName + ' · 길이 ' + len8 + '/8');
      row.appendChild(sub);
      host.appendChild(row);
    });

    var add = el('button', 'btn', '＋ 음표 추가');
    add.style.marginTop = '4px';
    add.onclick = function () {
      pushUndo();
      var used = (bar.notes || []).map(function (n) { return n.e8; });
      var slot = 0;
      while (used.indexOf(slot) >= 0) slot += 2;
      if (slot >= 8) slot = 0;
      var last = bar.notes && bar.notes.length ? bar.notes[bar.notes.length - 1].midi : 60;
      bar.notes.push({ e8: slot, dur: 2, midi: last, syl: null, extra: [] });
      bar.notes.sort(function (a, b) { return a.e8 - b.e8; });
      saveSoon();
      renderAfterEdit();
      renderNoteEditor(bar);
    };
    host.appendChild(add);
  }

  function afterNoteEdit(bar) {
    saveSoon();
    renderAfterEdit();
    renderNoteEditor(bar);
    var last = bar.notes[bar.notes.length - 1];
  }

  function pushUndo() {
    if (!state.score) return;
    undoStack.push(JSON.stringify(state.score));
    if (undoStack.length > 40) undoStack.shift();
  }

  function undo() {
    if (!undoStack.length) { toast('되돌릴 내용이 없어요'); return; }
    var s = undoStack.pop();
    state.score = JSON.parse(s);
    saveCurrent();
    renderAll();
    var barNo = state.selected;
    if (barNo) {
      var bar = state.score.bars[barNo - 1];
      if (bar) { $('epChord').value = bar.chord || ''; renderNoteEditor(bar); }
    }
  }

  function closeEditor() {
    $('editPanel').classList.remove('open');
    state.selected = null;
    document.querySelectorAll('#score .bar.cur').forEach(function (e) { e.classList.remove('cur'); });
  }

  function renderAfterEdit() {
    if (state.view === 'sheet') renderSheet();
    else renderChordView();
    renderHeader();
  }

  var reflow = debounce(function () {
    var L = currentLayout();
    if (L.per + ':' + L.W !== layoutKey) renderAll();
  }, 180);

  /* ── PDF 저장 · 인쇄 ───────────────────────────────── */
  function buildPrint() {
    var NS = 'http://www.w3.org/2000/svg';
    var root = $('printRoot');
    root.textContent = '';
    var sc = state.score;
    if (!sc) return;

    var S = 20, W = 1700;
    var H = Math.round(W * 273 / 186);
    var groups = SR.groupBars(sc, 4);
    var opt = { transpose: state.transpose, solfege: state.solfege, print: true };
    var systems = groups.map(function (bs) { return SR.buildSystem(sc, bs, S, W, opt); });
    var maxW = W;
    systems.forEach(function (s) { maxW = Math.max(maxW, s.width); });
    if (maxW > W + 1) systems = groups.map(function (bs) { return SR.buildSystem(sc, bs, S, maxW, opt); });

    var HEADER = 330, MARGIN = 46, FOOT = 40;
    var pages = [], cur = [], used = 0;
    systems.forEach(function (sys) {
      var limit = H - FOOT - MARGIN - (pages.length === 0 ? HEADER : 34);
      if (cur.length && used + sys.height > limit) { pages.push(cur); cur = []; used = 0; }
      cur.push(sys);
      used += sys.height + 0.12 * S;
    });
    if (cur.length) pages.push(cur);

    var ki = SR.shiftKey(SR.keyInfo(sc.key), state.transpose);
    var keyTxt = ki.name.replace(' major', '');
    var d = new Date();
    var dateTxt = d.getFullYear() + '.' + ('0' + (d.getMonth() + 1)).slice(-2) + '.' + ('0' + d.getDate()).slice(-2);

    pages.forEach(function (sysList, pi) {
      var page = document.createElement('div');
      page.className = 'print-page';
      page.setAttribute('data-page', pi + 1);
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 ' + maxW + ' ' + H);
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      svg.setAttribute('preserveAspectRatio', 'xMidYMin meet');
      page.appendChild(svg);

      function T(x, y, str, size, cls, anchor, weight) {
        var t = document.createElementNS(NS, 'text');
        t.setAttribute('x', x); t.setAttribute('y', y);
        t.setAttribute('font-size', size);
        if (anchor) t.setAttribute('text-anchor', anchor);
        if (cls) t.setAttribute('class', cls);
        if (weight) t.setAttribute('font-weight', weight);
        t.textContent = str;
        svg.appendChild(t);
        return t;
      }

      var y = MARGIN;
      if (pi === 0) {
        T(maxW / 2, MARGIN + 74, sc.title || '제목 없는 곡', 62, 'songtitle', 'middle', 800).setAttribute('font-family', "'Nanum Myeongjo','Noto Serif KR',serif");
        T(maxW / 2, MARGIN + 112, (sc.subtitle || '노래책 악보').replace(' · AI 자동 채보 초안', ''), 24, 'songmeta', 'middle');
        var metaTxt = '조성 ' + keyTxt + '   ·   박자 ' + (sc.timeSig || '4/4') + '   ·   빠르기 ' + Math.round(sc.bpm) + ' BPM   ·   ' + sc.bars.length + '마디';
        T(maxW / 2, MARGIN + 150, metaTxt, 23, 'songmeta', 'middle');
        var credit = [sc.lyricist ? '작사 ' + sc.lyricist : '', sc.composer ? '작곡 ' + sc.composer : ''].filter(Boolean).join('   ·   ');
        if (credit) T(maxW / 2, MARGIN + 180, credit, 21, 'songmeta', 'middle');
        var rule = document.createElementNS(NS, 'line');
        rule.setAttribute('x1', MARGIN); rule.setAttribute('x2', maxW - MARGIN);
        rule.setAttribute('y1', MARGIN + 212); rule.setAttribute('y2', MARGIN + 212);
        rule.setAttribute('stroke', '#c9bda3'); rule.setAttribute('stroke-width', '1.4');
        svg.appendChild(rule);
        y = MARGIN + HEADER;
      } else {
        T(maxW / 2, 48, (sc.title || '') + ' — 노래책 악보', 20, 'songmeta', 'middle');
        y = 92;
      }

      sysList.forEach(function (sys) {
        var g = document.createElementNS(NS, 'g');
        g.setAttribute('transform', 'translate(0 ' + round2(y - sys.topY) + ')');
        g.appendChild(sys.g);
        svg.appendChild(g);
        y += sys.height + 0.12 * S;
      });

      T(maxW / 2, H - 26, '노래책 스튜디오 · AI 자동 채보 초안 · ' + dateTxt, 18, 'songmeta', 'middle');
      T(maxW - MARGIN, H - 26, String(pi + 1), 18, 'songmeta', 'end');
      root.appendChild(page);
    });
  }

  function round2(v) { return Math.round(v * 100) / 100; }

  function doPrint() {
    if (!state.score) { toast('인쇄할 악보가 없어요'); return; }
    buildPrint();
    setTimeout(function () { window.print(); }, 60);
  }

  /* 실제 .pdf 파일로 바로 내려받기 (js/pdf.js) */
  function pdfBusy(on) {
    var b = $('btnPrint');
    if (!b) return;
    if (on) {
      b._label = b.innerHTML;
      b.disabled = true;
      b.textContent = 'PDF …';
    } else {
      b.disabled = false;
      if (b._label) b.innerHTML = b._label;
    }
  }

  function downloadPdf() {
    if (!state.score) { toast('내려받을 악보가 없어요'); return; }
    if (!window.NoraePdf) { doPrint(); return; }
    pdfBusy(true);
    toast('PDF 파일을 만드는 중이에요');
    buildPrint();
    NoraePdf.download($('printRoot'), {
      title: state.score.title || '악보',
      author: [state.score.lyricist, state.score.composer].filter(Boolean).join(' · '),
      onPage: function (i, n) { var b = $('btnPrint'); if (b) b.textContent = 'PDF ' + i + '/' + n; }
    }).then(function (r) {
      toast('PDF 파일을 내려받았어요 · ' + Math.max(1, Math.round(r.blob.size / 1024)) + 'KB');
    }).catch(function (err) {
      console.error(err);
      toast('PDF 파일을 만들지 못해 인쇄 화면을 열었어요');
      try { window.print(); } catch (e) { }
    }).then(function () {
      pdfBusy(false);
    });
  }

  /* ── 새 곡/채보 ─────────────────────────────────────── */
  var pickedFile = null;

  function setProgress(p, label) {
    $('trProgress').style.width = Math.round(p * 100) + '%';
    var idx = Math.min(4, Math.floor(p * 5));
    document.querySelectorAll('#trSteps .step').forEach(function (s) {
      var n = parseInt(s.getAttribute('data-s'), 10);
      s.classList.toggle('done', n < idx || p >= 1);
      s.classList.toggle('act', n === idx && p < 1);
    });
    if (label) {
      var act = document.querySelector('#trSteps .step.act');
      if (act) act.setAttribute('data-label', label);
    }
  }

  function startTranscribe() {
    var title = $('nTitle').value.trim();
    if (!title) { toast('곡 제목을 넣어 주세요'); $('nTitle').focus(); return; }
    var meta = {
      title: title,
      lyricist: $('nLyricist').value.trim(),
      composer: $('nComposer').value.trim(),
      lyrics: $('nLyrics').value,
      fileName: pickedFile ? pickedFile.name : ''
    };
    $('trSteps').classList.add('on');
    setProgress(0.02, '음원 읽는 중');
    $('btnTranscribe').disabled = true;
    $('btnTranscribe').textContent = '만드는 중…';

    var done = function (score) {
      score.lyricsText = meta.lyrics;
      ensureId(score);
      /* 새 곡을 만들기 전에 열려 있던 곡은 내 악보함에 남기고, 새 곡도 바로 저장합니다 */
      replaceScore(score, true);

      $('btnTranscribe').disabled = false;
      $('btnTranscribe').textContent = '악보 만들기';
      $('trSteps').classList.remove('on');
      closeModal('modalNew');
      setProgress(1);
      document.querySelector('.wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
      toast('「' + score.title + '」 악보를 만들었어요 · ' + score.bars.length + '마디 · 내 악보함에 저장');
    };

    if (!pickedFile) {
      setTimeout(function () { done(Transcribe.blankScore(meta)); }, 250);
      return;
    }
    if (pickedFile.size > 60 * 1024 * 1024) { toast('60MB 이하 파일을 권장해요'); }

    Transcribe.transcribe(pickedFile, meta, function (p) { setProgress(p); })
      .then(done)
      .catch(function (err) {
        console.error(err);
        $('btnTranscribe').disabled = false;
        $('btnTranscribe').textContent = '악보 만들기';
        toast('음원을 분석하지 못했어요. 다른 파일로 시도해 주세요');
      });
  }

  /* ── 악보함 ─────────────────────────────────────────── */
  /* 곡 하나를 이 기기·내 악보함·서버에서 지웁니다.
     지금 열려 있는 곡이면 화면도 정리하고, 악보함의 다음 곡으로 넘어갑니다. */
  function deleteScoreById(id, title) {
    if (!id) return false;
    var isCurrent = !!(state.score && state.score.id === id);
    writeLib(readLib().filter(function (x) { return x && x.id !== id; }));
    if (Cloud && Cloud.isLoggedIn()) Cloud.deleteScore(id);
    if (!isCurrent) {
      renderLibrary();
      toast('「' + (title || '곡') + '」 내 악보함에서 지웠어요');
      return true;
    }
    if (state.playing) stop();
    closeEditor();
    try { localStorage.removeItem(LS_CUR); } catch (e) { }
    state.score = null;
    state.selected = null;
    undoStack = [];
    renderLibrary();
    var nextTitle = openLatestLibraryScore();
    toast('「' + (title || '곡') + '」 지웠어요' +
      (nextTitle ? ' · 「' + nextTitle + '」 열었어요' : ' · 악보함이 비었어요'));
    return true;
  }

  /* 악보함에서 가장 최근에 고친 곡을 엽니다. 남은 곡이 없으면 빈 안내 화면으로. */
  function openLatestLibraryScore() {
    var lib = readLib(), next = null, best = -1;
    lib.forEach(function (x) {
      if (!x || !x.score || !x.score.bars || !x.score.bars.length) return;
      var t = Date.parse(x.updatedAt || '') || 0;
      if (!next || t > best) { next = x; best = t; }
    });
    if (!next) { showEmpty(); return ''; }
    var copy = JSON.parse(JSON.stringify(next.score));
    setScore(copy, false);
    ensureId(copy);
    /* 열기만 했을 때는 수정 시각을 바꾸지 않고 현재 곡만 기억합니다 */
    try { localStorage.setItem(LS_CUR, JSON.stringify(copy)); } catch (e) { }
    return copy.title || '곡';
  }

  /* 지울 곡이 하나도 남지 않았을 때의 빈 화면 */
  function showEmpty() {
    if (state.playing) stop();
    state.score = null;
    state.selected = null;
    undoStack = [];
    $('score').textContent = '';
    $('score').style.display = 'none';
    $('chordView').textContent = '';
    $('chordView').classList.remove('on');
    $('sheet').style.display = 'none';
    $('emptyState').classList.add('on');
    $('barTitle').textContent = '노래책 스튜디오';
    $('barSub').textContent = '';
    $('sectionChips').textContent = '';
    $('nowBar').style.width = '0%';
    $('nowText').textContent = '악보가 없습니다';
    $('posBar').textContent = '준비';
    $('posSec').textContent = '';
  }

  /* 지금 보고 있는 곡을 통째로 지웁니다(이 기기 · 내 악보함 · 서버). */
  function deleteCurrentScore() {
    var sc = state.score;
    if (!sc || !sc.bars || !sc.bars.length) { toast('지울 곡이 없어요'); return false; }
    var id = ensureId(sc);
    var title = sc.title || '제목 없음';
    if (!confirm('현재 곡 「' + title + '」을(를) 지울까요?\n내 악보함과 이 기기에서 지워지고, 로그인했다면 서버에서도 지워집니다.')) return false;
    return deleteScoreById(id, title);
  }

  /* 이 마디를 통째로 지우고 뒤 마디 번호·구간 범위를 당깁니다(최소 1마디는 남깁니다). */
  function deleteBar(barNo) {
    var sc = state.score;
    if (!sc || !sc.bars || !sc.bars.length) return false;
    if (sc.bars.length <= 1) { toast('마디는 최소 1개는 남겨야 해요 · 지금은 마지막 마디입니다'); return false; }
    barNo = parseInt(barNo, 10);
    if (!barNo || barNo < 1 || barNo > sc.bars.length) return false;
    if (!confirm(barNo + '마디를 지울까요?\n이 마디가 통째로 빠지고, 뒤 마디 번호가 하나씩 당겨집니다.')) return false;
    pushUndo();
    sc.bars.splice(barNo - 1, 1);
    sc.bars.forEach(function (b, i) { b.bar = i + 1; });
    if (Array.isArray(sc.sections)) {
      var kept = [];
      sc.sections.forEach(function (s) {
        if (!s) return;
        if (s.from > barNo) s.from -= 1;
        if (s.to >= barNo) s.to -= 1;
        if (s.to < s.from) return;          /* 통째로 빠진 구간은 뺍니다 */
        kept.push(s);
      });
      sc.sections = kept;
    }
    if (state.section !== 'all' && state.section >= sc.sections.length) state.section = 'all';
    state.selected = null;
    closeEditor();
    saveCurrent();
    renderAll();
    renderLibrary();
    toast(barNo + '마디를 지웠어요 · 이제 ' + sc.bars.length + '마디');
    return true;
  }

  function renderLibrary() {
    var host = $('libList');
    if (!host) return;
    host.textContent = '';
    var lib = readLib();
    if (!lib.length) { host.appendChild(el('div', 'empty', '저장한 악보가 없습니다.')); return; }
    lib.slice().reverse().forEach(function (item) {
      var row = el('div', 'libitem');
      var t = el('div', 't');
      t.appendChild(el('b', null, item.title || '제목 없음'));
      var d = new Date(item.updatedAt);
      t.appendChild(el('small', null, (item.score.bars ? item.score.bars.length : 0) + '마디 · ' + d.toLocaleDateString('ko-KR') + ' ' + d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })));
      row.appendChild(t);
      var open = el('button', null, '열기');
      open.onclick = function () { replaceScore(JSON.parse(JSON.stringify(item.score)), true); closeModal('modalLib'); toast('「' + (item.title || '곡') + '」 불러왔어요'); };
      var del = el('button', 'del', '삭제');
      del.onclick = function () {
        if (!confirm('「' + (item.title || '곡') + '」 악보를 지울까요?\n이 기기에서 지워지고, 로그인했다면 서버에서도 지워집니다.')) return;
        deleteScoreById(item.id, item.title || '곡');
      };
      row.appendChild(open); row.appendChild(del);
      host.appendChild(row);
    });
  }

  function saveToLibrary() {
    if (!state.score) return;
    upsertLibrary(state.score);
    renderLibrary();
    toast('「' + state.score.title + '」 내 악보함에 저장했어요');
  }

  function exportJSON() {
    if (!state.score) return;
    var blob = new Blob([JSON.stringify(state.score, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (state.score.title || 'score') + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    toast('JSON 파일로 내보냈어요');
  }

  function importJSON(file) {
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var s = JSON.parse(fr.result);
        if (!s.bars) throw new Error('bad');
        if (!s.sections) s.sections = [];
        replaceScore(s, true);
        closeModal('modalLib');
        toast('악보를 가져왔어요');
      } catch (e) { toast('악보 JSON이 아니에요'); }
    };
    fr.readAsText(file);
  }

  /* ── 로그인 · 클라우드 동기화 ────────────────────── */
  function cloudStatusText(st) {
    if (!st) return '';
    var at = st.at ? new Date(st.at) : new Date();
    var hhmm = at.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
    if (st.state === 'syncing') return '동기화 중…';
    if (st.state === 'error') return '동기화하지 못했어요 · ' + st.message;
    if (st.state === 'synced') return '동기화됨 · ' + hhmm;
    return st.message || '';
  }

  function renderAuth() {
    var hosts = [['authBoxMenu', false], ['authBoxLib', true]];
    hosts.forEach(function (pair) {
      var host = $(pair[0]);
      if (!host) return;
      var wide = pair[1];
      var enabled = !!(Cloud && Cloud.enabled);
      var logged = !!(Cloud && Cloud.isLoggedIn());
      var st = Cloud ? Cloud.status() : null;
      host.textContent = '';
      host.setAttribute('data-state', logged ? ((st && st.state) || 'synced') : (enabled ? 'loggedout' : 'local'));

      var line = el('div', 'auth-line');
      var head = el('b');
      var sub = el('span');

      if (!enabled) {
        head.textContent = '☖️ 이 기기에만 저장';
        sub.textContent = '브라우저(localStorage)에 저장하고 있어요';
      } else if (logged) {
        head.textContent = '☁️ ' + Cloud.userName() + ' 님';
        sub.textContent = cloudStatusText(st) + ' · ' + Cloud.providerLabel();
      } else {
        head.textContent = '☁️ 카카오 로그인';
        sub.textContent = '폰과 PC에서 같은 악보함을 봐요';
      }
      line.appendChild(head);
      line.appendChild(sub);
      host.appendChild(line);

      if (enabled && !logged) {
        var act = el('div', 'auth-act');
        var login = el('button', 'btn kakao', '🟡 카카오로 로그인');
        login.setAttribute('data-auth', 'login');
        login.onclick = function () {
          $('menu').classList.remove('open');
          renderAuth();
          toast('카카오로 로그인하는 중이에요');
          Cloud.signInKakao().catch(function (e) {
            toast((e && e.message) || '로그인을 시작하지 못했어요');
          });
        };
        act.appendChild(login);
        host.appendChild(act);
        if (wide) host.appendChild(el('div', 'auth-hint', '로그인하면 이 기기의 악보가 서버로 올라가고, 다른 기기(폰·PC)에서 저장한 악보도 함께 보입니다. 로그인하지 않아도 지금처럼 이 기기에 저장됩니다.'));
      } else if (logged) {
        var act2 = el('div', 'auth-act');
        var merge = el('button', 'btn', '🔄 지금 맞추기');
        merge.setAttribute('data-auth', 'merge');
        merge.onclick = function () { runCloudMerge(true); };
        var out = el('button', 'btn', '로그아웃');
        out.setAttribute('data-auth', 'logout');
        out.onclick = function () {
          out.disabled = true;
          Cloud.signOut().then(function () {
            renderAuth();
            toast('로그아웃했어요 · 악보는 이 기기에 그대로 남아 있어요');
          });
        };
        act2.appendChild(merge);
        act2.appendChild(out);
        host.appendChild(act2);
        if (wide) host.appendChild(el('div', 'auth-hint', '이 악보함은 서버에도 저장됩니다. 폰이나 PC에서 같은 카카오 계정으로 로그인하면 같은 악보를 볼 수 있어요. (로그아웃해도 이 기기에 저장된 악보는 그대로) 로그인할 때 양쪽에만 있는 곡은 서로 보내고, 같은 곡은 더 최근에 고친 쪽을 남깁니다.'));
      } else if (wide) {
        host.appendChild(el('div', 'auth-hint', 'config.js 에 Supabase 키를 넣으면 카카오 로그인으로 폰·PC 악보함을 함께 쓸 수 있어요. 지금도 이 기기에서는 모든 기능이 그대로 동작합니다.'));
      }
    });
  }

  var cloudBusy = false;
  function runCloudMerge(announce) {
    if (!Cloud || !Cloud.isLoggedIn() || cloudBusy) return Promise.resolve(null);
    cloudBusy = true;
    return Cloud.mergeLibrary(readLib()).then(function (r) {
      cloudBusy = false;
      if (!Cloud.isLoggedIn()) return r;
      if (r.error) { toast(r.error); renderAuth(); return r; }

      writeLib(r.library);
      renderLibrary();

      /* 지금 보고 있는 곡이 서버 쪽에서 더 최신이었다면 그 내용으로 바꿉니다 */
      var curId = state.score && state.score.id;
      if (curId && r.updatedIds.indexOf(curId) >= 0) {
        var it = null;
        r.library.forEach(function (x) { if (x.id === curId) it = x; });
        if (it && it.score && it.score.bars) {
          state.score = it.score;
          state.selected = null;
          undoStack = [];
          decorateWords(state.score);
          try { localStorage.setItem(LS_CUR, JSON.stringify(state.score)); } catch (e) { }
          renderAll();
          toast('서버에 더 최신 악보가 있어 그 내용으로 맞췄어요');
        }
      }
      if (announce) {
        var msg = (r.uploaded || r.downloaded)
          ? '악보함을 서버와 맞췄어요' + (r.uploaded ? ' · 올린 곡 ' + r.uploaded : '') + (r.downloaded ? ' · 내려받은 곡 ' + r.downloaded : '')
          : '악보함이 이미 서버와 같아요';
        toast(msg);
      }
      renderAuth();
      return r;
    }, function (e) {
      cloudBusy = false;
      toast((e && e.message) || '동기화하지 못했어요');
      renderAuth();
      return null;
    });
  }

  /* ── UI 연결 ────────────────────────────────────────── */
  function openModal(id) { $(id).classList.add('open'); }
  function closeModal(id) { $(id).classList.remove('open'); }

  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) {
      t = el('div', null, '');
      t.id = 'toast';
      t.style.cssText = 'position:fixed;left:50%;bottom:26px;transform:translateX(-50%) translateY(10px);background:rgba(30,24,16,.92);color:#fff;font-size:12.5px;font-weight:700;padding:10px 16px;border-radius:20px;z-index:200;opacity:0;transition:.25s;max-width:86vw;text-align:center;pointer-events:none;box-shadow:0 10px 24px -12px rgba(0,0,0,.5)';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    requestAnimationFrame(function () { t.style.opacity = '1'; t.style.transform = 'translateX(-50%) translateY(0)'; });
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.style.opacity = '0'; t.style.transform = 'translateX(-50%) translateY(10px)'; }, 2400);
  }

  function bind() {
    $('btnPlay').onclick = togglePlay;
    $('btnPlayM').onclick = togglePlay;

    $('keyDown').onclick = function () { shiftKey(-1); };
    $('keyUp').onclick = function () { shiftKey(1); };
    var resetKey = function () { if (state.transpose) { state.transpose = 0; afterKeyChange(); toast('원래 키로 돌아왔어요'); } };
    $('btnResetKey').onclick = resetKey;
    $('keyLabel').onclick = resetKey;

    $('speed').onchange = function () {
      state.speed = parseFloat(this.value) || 1;
      if (state.playing) { stop(); play(); }
    };

    $('viewTabs').onclick = function (e) {
      var b = e.target.closest('button[data-view]');
      if (!b) return;
      state.view = b.getAttribute('data-view');
      Array.prototype.forEach.call(this.querySelectorAll('button'), function (x) { x.classList.toggle('on', x === b); });
ApplyView();
    };

    $('btnSolfege').onclick = function () {
      if (!state.score) { toast('계이름을 표시할 악보가 없어요'); return; }
      state.solfege = !state.solfege;
      this.classList.toggle('on', state.solfege);
      localStorage.setItem(LS_VIEW, JSON.stringify({ solfege: state.solfege }));
      if (state.view === 'sheet') renderSheet();
    };

    $('btnPrint').onclick = downloadPdf;
    $('miPrint').onclick = function () { $('menu').classList.remove('open'); downloadPdf(); };
    $('miPrintPaper').onclick = function () { $('menu').classList.remove('open'); doPrint(); };

    $('btnMenu').onclick = function (e) {
      e.stopPropagation();
      $('menu').classList.toggle('open');
    };
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.more')) $('menu').classList.remove('open');
      if (!e.target.closest('#practicePanel') && !e.target.closest('#btnPractice') && !e.target.closest('#btnPracticeM')) {
        $('practicePanel').classList.remove('open');
      }
    });

    $('btnPractice').onclick = function (e) {
      e.stopPropagation();
      $('practicePanel').classList.toggle('open');
    };
    $('btnPracticeM').onclick = function (e) {
      e.stopPropagation();
      $('practicePanel').classList.toggle('open');
    };

    $('practicePanel').addEventListener('click', function (e) { e.stopPropagation(); });
    $('menu').addEventListener('click', function (e) { e.stopPropagation(); });

    $('tgMelody').onclick = function () { state.melody = !state.melody; this.classList.toggle('on', state.melody); if (state.playing) { stop(); play(); } };
    $('tgChords').onclick = function () { state.chords = !state.chords; this.classList.toggle('on', state.chords); if (state.playing) { stop(); play(); } };
    $('tgMetro').onclick = function () { state.metro = !state.metro; this.classList.toggle('on', state.metro); if (state.playing) { stop(); play(); } };
    $('tgLoop').onclick = function () { state.loop = !state.loop; this.classList.toggle('on', state.loop); };
    $('tgChords').classList.toggle('on', state.chords);

    $('miNew').onclick = function () { $('menu').classList.remove('open'); openModal('modalNew'); };
    $('miLib').onclick = function () { $('menu').classList.remove('open'); renderLibrary(); openModal('modalLib'); };
    $('miDelete').onclick = function () { $('menu').classList.remove('open'); deleteCurrentScore(); };
    $('miNotation').onclick = function () { $('menu').classList.remove('open'); toggleNotation(); };
    $('miSample').onclick = function () {
      $('menu').classList.remove('open');
      loadSample().then(function (s) { if (s) { replaceScore(s, true); toast('「강릉」 기본 악보를 열었어요'); } });
    };
    $('miHelp').onclick = function () { $('menu').classList.remove('open'); toast('음원·가사를 올리면 악보가 만들어집니다. 마디를 누르면 수정, ⬇ PDF를 누르면 PDF 파일로 저장돼요.'); };

    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.onclick = function () { closeModal(b.getAttribute('data-close')); };
    });
    document.querySelectorAll('.modal').forEach(function (m) {
      m.addEventListener('click', function (e) { if (e.target === m) m.classList.remove('open'); });
    });

    $('dropZone').onclick = function () { $('fileInput').click(); };
    $('fileInput').onchange = function () {
      var f = this.files && this.files[0];
      if (f) pickFile(f);
    };
    ['dragover', 'dragenter'].forEach(function (ev) {
      $('dropZone').addEventListener(ev, function (e) { e.preventDefault(); this.classList.add('hover'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      $('dropZone').addEventListener(ev, function (e) { e.preventDefault(); this.classList.remove('hover'); });
    });
    $('dropZone').addEventListener('drop', function (e) {
      var f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) pickFile(f);
    });
    $('btnTranscribe').onclick = startTranscribe;

    $('libSave').onclick = saveToLibrary;
    $('libExport').onclick = exportJSON;
    $('libImport').onclick = function () { $('libImportFile').click(); };
    $('libImportFile').onchange = function () { if (this.files[0]) importJSON(this.files[0]); };

    $('epClose').onclick = closeEditor;
    $('epDone').onclick = closeEditor;
    $('epUndo').onclick = undo;
    $('epDelBar').onclick = function () { if (state.selected) deleteBar(state.selected); };
    $('esNew').onclick = function () { openModal('modalNew'); };
    $('esSample').onclick = function () {
      loadSample().then(function (s) { if (s) { setScore(s, true); toast('「강릉」 기본 악보를 열었어요'); } });
    };
    $('epPlay').onclick = function () {
      if (!state.selected) return;
      stop();
      play(state.selected);
    };

    $('score').addEventListener('click', function (e) {
      var barEl = e.target.closest('.bar');
      if (!barEl) return;
      openEditor(parseInt(barEl.getAttribute('data-bar'), 10));
    });
    $('chordView').addEventListener('click', function (e) {
      var row = e.target.closest('.cbar');
      if (!row) return;
      openEditor(parseInt(row.getAttribute('data-bar'), 10));
    });

    window.addEventListener('resize', reflow);
    window.addEventListener('beforeprint', function () { if (!document.querySelector('#printRoot .print-page')) buildPrint(); });
  }

  function pickFile(f) {
    pickedFile = f;
    $('dropFile').textContent = f.name + ' · ' + (f.size / 1048576).toFixed(1) + 'MB';
    if (!$('nTitle').value) {
      $('nTitle').value = f.name.replace(/\.[^.]+$/, '').replace(/^_/, '');
    }
  }

  function ApplyView() {
    if (!state.score) return;
    if (state.view === 'sheet') renderSheet();
    else renderChordView();
    document.querySelectorAll('#viewTabs button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-view') === state.view);
    });
  }

  function shiftKey(n) {
    if (!state.score) { toast('조절할 악보가 없어요 · 먼저 곡을 열어 주세요'); return; }
    var t = state.transpose + n;
    if (t < -12 || t > 12) { toast('키는 ±12반음까지 조절할 수 있어요'); return; }
    state.transpose = t;
    afterKeyChange();
  }

  function afterKeyChange() {
    if (!state.score) return;
    if (state.playing) { stop(); }
    renderHeader();
    if (state.view === 'sheet') renderSheet(); else renderChordView();
  }

  /* ── 시작 ───────────────────────────────────────────── */
  function init() {
    bind();
    try {
      var v = JSON.parse(localStorage.getItem(LS_VIEW) || '{}');
      if (v.solfege) { state.solfege = true; $('btnSolfege').classList.add('on'); }
    } catch (e) { }

    var cur = null;
    try { var raw = localStorage.getItem(LS_CUR); if (raw) cur = JSON.parse(raw); } catch (e) { }
    if (cur && cur.bars && cur.bars.length) {
      setScore(cur, false);
    } else {
      loadSample().then(function (s) {
        if (s) setScore(s, true);
        else toast('기본 악보를 불러오지 못했어요');
      });
    }
    renderLibrary();
    setProgress(0);
    initCloud();
  }

  /* 로그인 상태 · 서버 악보함 연결 */
  function initCloud() {
    renderAuth();
    if (!Cloud) return;
    Cloud.onStatus(function () { renderAuth(); });
    Cloud.onAuth(function (u) {
      renderAuth();
      if (u) runCloudMerge(false);            /* 로그인·로그아웃 직후 양방향 맞추기 */
    });
    Cloud.ready.then(function (u) {
      renderAuth();
      if (u) runCloudMerge(false);            /* 세션이 남아 있으면 새로고침할 때마다 맞춤 */
    });
  }

  window.NoraeApp = {
    state: state, buildPrint: buildPrint, setScore: setScore, replaceScore: replaceScore, renderAll: renderAll,
    openEditor: openEditor, play: play, stop: stop, saveToLibrary: saveToLibrary,
    loadSample: loadSample, toast: toast, downloadPdf: downloadPdf,
    deleteCurrentScore: deleteCurrentScore, deleteBar: deleteBar, deleteScoreById: deleteScoreById,
    renderLibrary: renderLibrary, showEmpty: showEmpty,
    upsertLibrary: upsertLibrary, inLibrary: inLibrary,
    toggleNotation: toggleNotation,
    renderAuth: renderAuth, runCloudMerge: runCloudMerge, cloud: Cloud
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
