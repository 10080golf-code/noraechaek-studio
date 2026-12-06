/* 노래책 스튜디오 — 악보 다듬기(임시표 정리 · 잔음표 병합)
   자동 채보의 피치 미세 흔들림(반음 떨림)을 곡의 조성으로 스냅해
   일반 노래책처럼 임시표를 꼭 필요한 곳에만 남깁니다.
   실제 화성음(그 마디 코드의 구성음)은 살리고, 같은 음/반음 흔들림으로
   쪼개진 잔음표는 하나로 합칩니다. 음 시작점(리듬)은 건드리지 않습니다. */
(function (global) {
  'use strict';

  var VERSION = 2;                 /* 다듬기 규칙 버전 — 바뀌면 악보를 다시 다듬습니다 */
  var KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  var KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  var SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  var LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  var FLAT_TOK = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#', Cb: 'B' };
  var MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
  var MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10];

  /* ── 조성 ─────────────────────────────────────────────── */
  function parseKey(str) {
    var s = String(str || 'C major').trim();
    var m = s.match(/^([A-Ga-g])([#b]?)/);
    var tok = m ? (m[1].toUpperCase() + (m[2] || '')) : 'C';
    tok = FLAT_TOK[tok] || tok;
    var tonic = SHARP_NAMES.indexOf(tok);
    if (tonic < 0) tonic = 0;
    var minor = /m(inor)?$/i.test(s) && !/major/i.test(s);
    var steps = minor ? MINOR_STEPS : MAJOR_STEPS;
    var scale = new Array(12).fill(false);
    for (var i = 0; i < steps.length; i++) scale[(tonic + steps[i]) % 12] = true;
    return { tonic: tonic, minor: minor, scale: scale, steps: steps };
  }

  function keyName(tonic, minor) {
    if (minor) {
      var flatMinor = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
      /* 단조는 조표가 단순한 이름(♭ 쪽)으로 — Am, Em, Dm, Gm, Cm, Fm … */
      var tum = FLAT_NAMES[tonic];
      return tum + 'm';
    }
    /* 장조는 조표가 6개(#·♭)를 넘지 않는 이름으로 */
    var sharpFifths = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];   /* C G D A E B F# C# … */
    var idxInSharp = sharpFifths.indexOf(tonic);
    var name = (idxInSharp >= 0 && idxInSharp <= 6) ? SHARP_NAMES[tonic] : FLAT_NAMES[tonic];
    return name + ' major';
  }

  function corr(a, b) {
    var n = 12, ma = 0, mb = 0, i;
    for (i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    var num = 0, da = 0, db = 0;
    for (i = 0; i < n; i++) { var xa = a[i] - ma, xb = b[i] - mb; num += xa * xb; da += xa * xa; db += xb * xb; }
    return num / Math.sqrt(da * db + 1e-9);
  }

  /* 멜로디 음 분포로 조성 후보를 평가 — 화음(반주)보다 멜로디가 조성을 더 잘 말해 줍니다 */
  function bestKeyFromMelody(hist, prefer) {
    var max = 0, i;
    for (i = 0; i < 12; i++) if (hist[i] > max) max = hist[i];
    if (max <= 0) return null;
    var norm = [];
    for (i = 0; i < 12; i++) norm.push(hist[i] / max);
    var best = { cov: -1, corr: -2, tonic: 0, minor: false };
    for (var t = 0; t < 12; t++) {
      for (var mi = 0; mi < 2; mi++) {
        var minor = !!mi;
        var steps = minor ? MINOR_STEPS : MAJOR_STEPS;
        var inScale = new Array(12).fill(false);
        for (var k = 0; k < steps.length; k++) inScale[(t + steps[k]) % 12] = true;
        var inside = 0, total = 0;
        for (var p = 0; p < 12; p++) { total += hist[p]; if (inScale[p]) inside += hist[p]; }
        var cov = total ? inside / total : 0;
        var rot = [];
        var tpl = minor ? KS_MINOR : KS_MAJOR;
        for (var q = 0; q < 12; q++) rot.push(tpl[(q - t + 12) % 12]);
        var c = corr(norm, rot);
        var same = !!(prefer && prefer.tonic === t && prefer.minor === minor);
        var better = cov > best.cov + 1e-9 ||
          (Math.abs(cov - best.cov) < 1e-9 && (same || c > best.corr + 1e-9));
        if (better) best = { cov: cov, corr: c, tonic: t, minor: minor };
      }
    }
    return best;
  }

  /* ── 코드 구성음 ──────────────────────────────────────── */
  var CH_T = {
    '': [0, 4, 7], 'M': [0, 4, 7], 'maj': [0, 4, 7], 'M7': [0, 4, 7, 11], 'maj7': [0, 4, 7, 11],
    'm': [0, 3, 7], 'min': [0, 3, 7], 'm7': [0, 3, 7, 10], '7': [0, 4, 7, 10],
    'dim': [0, 3, 6], 'dim7': [0, 3, 6, 9], 'm7b5': [0, 3, 6, 10], 'aug': [0, 4, 8],
    'sus2': [0, 2, 7], 'sus4': [0, 5, 7], '7sus4': [0, 5, 7, 10],
    '6': [0, 4, 7, 9], 'm6': [0, 3, 7, 9], 'add9': [0, 4, 7, 14], '9': [0, 4, 7, 10, 14], 'm9': [0, 3, 7, 10, 14]
  };
  function chordPcs(sym) {
    var out = new Array(12).fill(false);
    if (!sym) return out;
    var m = String(sym).trim().match(/^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/);
    if (!m) return out;
    var rootTok = FLAT_TOK[m[1]] || m[1];
    var root = SHARP_NAMES.indexOf(rootTok);
    if (root < 0) return out;
    var qual = m[2] || '';
    var iv = CH_T[qual] || (/^m(?!aj)/.test(qual) ? CH_T['m'] : (/7/.test(qual) ? CH_T['7'] : CH_T['']));
    iv.forEach(function (x) { out[(root + x) % 12] = true; });
    if (m[3]) { var b = SHARP_PC(m[3]); if (b >= 0) out[b] = true; }
    return out;
  }
  function SHARP_PC(tok) {
    var t = FLAT_TOK[tok] || tok;
    return SHARP_NAMES.indexOf(t);
  }

  /* ── 음표 목록 ────────────────────────────────────────── */
  function collect(score) {
    var out = [];
    (score.bars || []).forEach(function (bar) {
      (bar.notes || []).forEach(function (n) {
        out.push({ n: n, bar: bar, barNo: bar.bar });
      });
    });
    return out;
  }
  function pcOf(midi) { return ((midi % 12) + 12) % 12; }

  function snapshot(score, notes) {
    /* 음표마다 원래 음높이를 남깁니다 — ⋯ 메뉴에서 '원래 채보'로 되돌릴 때 씁니다 */
    notes.forEach(function (x) { delete x.n._p0; });
    score._key0 = score.key;
  }
  function restore(score) {
    var changed = false;
    collect(score).forEach(function (x) {
      if (x.n._p0 !== undefined) { x.n.midi = x.n._p0; delete x.n._p0; changed = true; }
    });
    if (score._key0) score.key = score._key0;
    return changed;
  }

  /* ── 1. 임시표 정리(조성 스냅) ─────────────────────────── */
  /* 규칙
     · 조성 음은 그대로 둡니다.
     · 조성 밖의 음이라도 그 마디 코드의 구성음(=실제 화성음)이면 살립니다.
     · 나머지는 이웃 음 방향으로 반음 스냅해, ♯·♮ 가 왕복하는 떨림을 없앱니다. */
  function snapPitches(score, ki, stats) {
    var bars = score.bars || [];
    for (var bi = 0; bi < bars.length; bi++) {
      var bar = bars[bi];
      var notes = bar.notes || [];
      if (!notes.length) continue;
      var tones = chordPcs(bar.chord);
      var acc = {};                     /* 이 마디에서 그 음에 붙은 임시표 상태 */
      for (var i = 0; i < notes.length; i++) {
        var n = notes[i];
        var prev = i > 0 ? notes[i - 1] : null;
        var next = i < notes.length - 1 ? notes[i + 1] : null;
        var pc = pcOf(n.midi);
        if (ki.scale[pc]) { acc[pc] = 0; continue; }        /* 조성 음 */
        if (tones[pc]) continue;                            /* 화성음 — 임시표로 남깁니다 */
        /* 같은 마디 안에서 앞뒤가 같은 음이면 그 음으로 (♯↔♮ 왕복 제거) */
        if (prev && next && pcOf(prev.midi) === pcOf(next.midi) && Math.abs(prev.midi - n.midi) <= 1) {
          if (ki.scale[pcOf(prev.midi)] || tones[pcOf(prev.midi)]) {
            setPitch(n, prev.midi, stats); continue;
          }
        }
        var up = (pc + 1) % 12, dn = (pc + 11) % 12;
        var upOk = ki.scale[up] || tones[up], dnOk = ki.scale[dn] || tones[dn];
        var moved = false;
        /* 앞 음과 같은 음높이로 이어지는 떨림 우선 */
        if (prev && Math.abs(prev.midi - n.midi) <= 1) {
          var pp = pcOf(prev.midi);
          if (pp === up && upOk) { setPitch(n, n.midi + 1, stats); moved = true; }
          else if (pp === dn && dnOk) { setPitch(n, n.midi - 1, stats); moved = true; }
        }
        if (moved) continue;
        if (next && Math.abs(next.midi - n.midi) <= 1) {
          var np = pcOf(next.midi);
          if (np === up && upOk) { setPitch(n, n.midi + 1, stats); moved = true; }
          else if (np === dn && dnOk) { setPitch(n, n.midi - 1, stats); moved = true; }
        }
        if (moved) continue;
        /* 기본값 — 장조는 ♭쪽, 단조는 ♯쪽(이끔음)으로 */
        var target;
        if (upOk && dnOk) target = ki.minor ? n.midi + 1 : n.midi - 1;
        else if (upOk) target = n.midi + 1;
        else if (dnOk) target = n.midi - 1;
        else target = null;
        if (target !== null) setPitch(n, target, stats);
      }
    }
  }
  function setPitch(n, midi, stats) {
    if (midi === n.midi) return;
    if (n._p0 === undefined) n._p0 = n.midi;
    n.midi = midi;
    if (stats) stats.snapped++;
  }

  /* 같은 마디 안에서 ♯ → ♮ → ♯ 로 왕복하는 자리 정리 */
  function killOscillation(score, ki, stats) {
    (score.bars || []).forEach(function (bar) {
      var notes = bar.notes || [];
      for (var i = 1; i < notes.length - 1; i++) {
        var p = pcOf(notes[i - 1].midi), c = pcOf(notes[i].midi), nx = pcOf(notes[i + 1].midi);
        if (p !== nx || p === c) continue;
        if (!ki.scale[p] && !ki.scale[c]) continue;
        if (Math.abs(notes[i].midi - notes[i - 1].midi) === 1) setPitch(notes[i], notes[i - 1].midi, stats);
      }
    });
  }

  /* ── 2. 같은 음 붙임줄 병합 — 가사가 없는 이어지는 동음은 한 음표로 ── */
  function mergeSamePitch(score, stats) {
    (score.bars || []).forEach(function (bar) {
      var notes = bar.notes;
      if (!notes || notes.length < 2) return;
      var out = [];
      for (var i = 0; i < notes.length; i++) {
        var n = notes[i], p = out[out.length - 1];
        var noLyric = !n.syl && !(n.extra && n.extra.length);
        if (p && p.midi === n.midi && noLyric && Math.abs((p.e8 + p.dur) - n.e8) < 1e-6) {
          p.dur = Math.round((p.dur + n.dur) * 100) / 100;
          if (stats) stats.merged++;
          continue;
        }
        out.push(n);
      }
      bar.notes = out;
    });
  }

  /* ── 3. 반음 떨림(가운데 음만 반음 튀는 세 음) 병합 ─────
     같은 음 사이에서 한 번 반음 튀었다 돌아오는 자리만 한 음표로 합칩니다.
     음 시작점이 살아 있는 리듬 있는 음표(가사가 붙었거나 길이가 긴 음)는 건드리지 않습니다. */
  function mergeExcursions(score, stats) {
    (score.bars || []).forEach(function (bar) {
      var notes = bar.notes;
      if (!notes || notes.length < 3) return;
      var guard = 0, again = true;
      while (again && guard++ < 8) {
        again = false;
        for (var i = 1; i < notes.length - 1; i++) {
          var a = notes[i - 1], b = notes[i], c = notes[i + 1];
          if (a.midi !== c.midi) continue;
          if (Math.abs(b.midi - a.midi) !== 1) continue;
          if (!plain(a) || !plain(b) || !plain(c)) continue;
          var span = (c.e8 + c.dur) - a.e8;
          if (span > 2.01) continue;                       /* 1박 안에서 튄 것만 */
          a.dur = Math.round((a.dur + b.dur + c.dur) * 100) / 100;
          notes.splice(i, 2);
          if (stats) stats.merged += 2;
          again = true;
          break;
        }
      }
    });
    function plain(n) {
      return n && !n.syl && !(n.extra && n.extra.length) && (n.dur || 1) <= 1;
    }
  }

  /* ── 메인 ─────────────────────────────────────────────── */
  function apply(score, mode, force) {
    if (!score || !score.bars || !score.bars.length) return null;
    mode = mode || score.notationMode || 'songbook';
    if (mode === 'raw') {
      restore(score);
      score.notationMode = 'raw';
      return null;
    }
    if (!force && score.cleaned === VERSION) { score.notationMode = 'songbook'; return score._cleanStats || null; }

    var notes = collect(score);
    if (!notes.length) { score.cleaned = VERSION; score.notationMode = 'songbook'; return null; }
    if (score._key0) restore(score);
    snapshot(score, collect(score));

    var stats = { notes: notes.length, snapped: 0, merged: 0, keyBefore: score.key, keyAfter: score.key };
    notes = collect(score);

    /* 조성 — 멜로디 분포가 현재 조성보다 확실히 잘 맞을 때만 바꿉니다.
       (떨림이 많은 채보는 어느 조성에도 90% 이상 맞지 않으므로 조성을 함부로 바꾸지 않습니다) */
    var ki = parseKey(score.key);
    var hist = new Array(12).fill(0);
    notes.forEach(function (x) { hist[pcOf(x.n.midi)] += (x.n.dur || 1); });
    var best = bestKeyFromMelody(hist, ki);
    if (best) {
      var totalW = 0, covCur = 0;
      for (var p = 0; p < 12; p++) { totalW += hist[p]; if (ki.scale[p]) covCur += hist[p]; }
      covCur = totalW ? covCur / totalW : 0;
      if (best.cov >= 0.90 && best.cov > covCur + 0.10) {
        ki = parseKey(keyName(best.tonic, best.minor));
        score.key = keyName(best.tonic, best.minor);
      }
    }
    stats.keyAfter = score.key;

    snapPitches(score, ki, stats);
    killOscillation(score, ki, stats);
    mergeSamePitch(score, stats);
    mergeExcursions(score, stats);

    score._cleanStats = stats;
    score.cleaned = VERSION;
    score.notationMode = 'songbook';
    return stats;
  }

  global.ScoreSimplify = {
    apply: apply, applyRaw: function (s) { return apply(s, 'raw'); },
    parseKey: parseKey, chordPcs: chordPcs, VERSION: VERSION
  };
})(window);
