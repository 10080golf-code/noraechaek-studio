/* 노래책 스튜디오 — 오선보(SVG) 렌더러
   Bravura(SMuFL) 글리프를 백터 패스로 직접 그려 폰트 로딩 없이도 인쇄까지 동일하게 보입니다. */
(function (global) {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var G = global.GLYPHS;

  var MAJOR = [0, 2, 4, 5, 7, 9, 11];
  var SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6];   // F C G D A E B
  var FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];    // B E A D G C F
  var KEY_MAJOR = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5 };

  function E(name, attrs, parent) {
    var el = document.createElementNS(NS, name);
    if (attrs) for (var k in attrs) if (attrs[k] !== null && attrs[k] !== undefined) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  }
  function txt(parent, x, y, s, attrs) {
    var el = E('text', Object.assign({ x: x, y: y }, attrs || {}), parent);
    el.textContent = s;
    return el;
  }
  function glyph(parent, name, x, y, S, cls) {
    var g = G[name];
    if (!g) return null;
    var el = E('path', {
      d: g.d,
      transform: 'translate(' + fm(x) + ' ' + fm(y) + ') scale(' + fm(S / 250) + ' ' + fm(-S / 250) + ')'
    }, parent);
    if (cls) el.setAttribute('class', cls);
    return el;
  }
  function fm(v) { return Math.round(v * 100) / 100; }

  /* ── 조성/음이름 ───────────────────────────────────────── */
  function keyInfo(keyStr) {
    var fifths = 0, mode = 'major';
    if (keyStr) {
      var m = String(keyStr).trim().match(/^([A-G][#b]?)\s*(major|minor|m)?/i);
      if (m) {
        var tok = m[1].charAt(0).toUpperCase() + m[1].slice(1);
        var minor = /minor|^m$/i.test(m[2] || '') || /m$/i.test(keyStr.trim());
        if (minor) {
          var rel = KEY_MAJOR[tok];
          if (rel !== undefined) { fifths = rel + 3; mode = 'minor'; }
        } else if (KEY_MAJOR[tok] !== undefined) fifths = KEY_MAJOR[tok];
      }
    }
    var alts = [0, 0, 0, 0, 0, 0, 0];
    var i;
    if (fifths > 0) for (i = 0; i < Math.min(fifths, 7); i++) alts[SHARP_ORDER[i]] = 1;
    if (fifths < 0) for (i = 0; i < Math.min(-fifths, 7); i++) alts[FLAT_ORDER[i]] = -1;
    return {
      fifths: fifths, mode: mode, alts: alts,
      tonicLetter: (((fifths * 4) % 7) + 7) % 7,
      tonicPc: ((fifths * 7) % 12 + 12) % 12,
      name: keyName(fifths, mode)
    };
  }
  var MAJOR_NAMES = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
  var FLAT_NAMES = ['C', 'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb'];
  var MINOR_NAMES = { 0: 'Am', 1: 'Em', 2: 'Bm', 3: 'F#m', 4: 'C#m', 5: 'G#m', 6: 'D#m', 7: 'A#m' };
  var MINOR_FLAT = { 0: 'Am', '-1': 'Dm', '-2': 'Gm', '-3': 'Cm', '-4': 'Fm', '-5': 'Bbm', '-6': 'Ebm', '-7': 'Abm' };
  function keyName(fifths, mode) {
    if (mode === 'minor') {
      var majorF = fifths - 3; // relative major
      if (majorF >= 0) {
        var n = MAJOR_NAMES[Math.min(majorF, 7)];
        return n + 'm';
      }
      return (MINOR_FLAT[String(majorF)] || 'Am');
    }
    if (fifths >= 0) return MAJOR_NAMES[Math.min(fifths, 7)] + ' major';
    return FLAT_NAMES[Math.min(-fifths, 7)] + ' major';
  }

  var WHITE_PC = [0, 2, 4, 5, 7, 9, 11];  /* C D E F G A B */
  function spell(midi, key) {
    var pc = ((midi % 12) + 12) % 12;
    var bestL = 0, bestA = 9;
    for (var L = 0; L < 7; L++) {
      var a = pc - WHITE_PC[L];
      if (a > 6) a -= 12;
      if (a < -6) a += 12;
      var abs = Math.abs(a);
      if (abs < Math.abs(bestA) || (abs === Math.abs(bestA) && ((key.fifths >= 0 && a > bestA) || (key.fifths < 0 && a < bestA)))) {
        bestL = L; bestA = a;
      }
    }
    var oct = Math.floor((midi - bestA) / 12) - 1;
    return {
      letter: bestL, acc: bestA, keyAlt: key.alts[bestL],
      dia: 7 * oct + bestL,
      alter: bestA - key.alts[bestL]
    };
  }

  var NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  function pitchName(midi) {
    var pc = ((midi % 12) + 12) % 12;
    return NAMES[pc] + (Math.floor(midi / 12) - 1);
  }

  function shiftKey(key, n) {
    if (!n) return key;
    var f = ((key.fifths + 7 * n) % 12 + 12) % 12;
    if (f > 6) f -= 12;
    return keyInfo((f >= 0 ? MAJOR_NAMES[f] : FLAT_NAMES[-f]) + (key.mode === 'minor' ? 'm' : ''));
  }

  function slotsPerBar(score) {
    var ts = String(score.timeSig || '4/4').split('/');
    var num = parseInt(ts[0], 10) || 4, den = parseInt(ts[1], 10) || 4;
    return Math.max(2, Math.round(num * 8 / den));
  }

  /* ── 한 시스템(줄) 그리기 ─────────────────────────────── */
  function buildSystem(score, bars, S, W, opt) {
    opt = opt || {};
    var g = E('g', { 'class': 'system', 'stroke-width': fm(0.09 * S) });
    var key = shiftKey(keyInfo(score.key), opt.transpose || 0);
    var solfege = opt.solfege;
    var trans = opt.transpose || 0;
    var spb = slotsPerBar(score);
    var CELL = 0.5;                       /* 한 칸 = 16분음표(8분음표의 절반) */
    var spb16 = Math.round(spb / CELL);   /* 마디당 16분음표 칸 수 (4/4 = 16) */
    var ts = String(score.timeSig || '4/4').split('/');
    var barCount = bars.length;
    var i, b, ev;

    /* 가로 배치 계산 -------------------------------------------------- */
    var keyW = Math.abs(key.fifths) * 1.05 * S;
    var clefW = 3.1 * S;
    var tsW = 1.9 * S;
    var lead = 0.5 * S;
    var contentX = lead + clefW + (Math.abs(key.fifths) ? keyW + 0.35 * S : 0) + tsW + 0.9 * S;

    var barGeom = [];
    var natural = 0;
    for (i = 0; i < bars.length; i++) {
      b = bars[i];
      var occ = {};
      var lyricN = 0;
      (b.notes || []).forEach(function (n) {
        var c16 = Math.max(0, Math.min(spb16 - 1, Math.round((n.e8 || 0) / CELL)));
        occ[c16] = n;
        if (lyricText(n)) lyricN++;
      });
      var lyricMax = 1, chordW = 0;
      (b.notes || []).forEach(function (n) {
        var s = lyricText(n);
        if (s.length > lyricMax) lyricMax = s.length;
      });
      var minSlot = 2.0 * S;
      var needSlot = (Math.min(lyricMax, 3) * 1.42 * S + 0.5 * S) / 1.0;
      var slot = Math.max(minSlot, Math.min(needSlot, 5.2 * S));
      var w = slot * spb + 1.0 * S;
      /* 16분음표에 가사가 붙어도 글자가 겹치지 않도록 그만큼 마디를 넓힙니다 */
      var lyricW = lyricN * 1.5 * S + 1.2 * S;
      if (lyricW > w) w = lyricW;
      barGeom.push({ bar: b, occ: occ, slot: slot, w: w, natural: w });
      natural += w;
    }
    var avail = W - contentX - 2.0 * S;
    var total = natural;
    var extra = avail - natural;
    if (extra > 0) {
      var add = extra / barCount;
      for (i = 0; i < barCount; i++) { barGeom[i].w += add; }
    }
    var sumW = 0;
    for (i = 0; i < barCount; i++) sumW += barGeom[i].w;
    var staffEnd = contentX + sumW;
    var usedW = Math.max(W, staffEnd + 0.2 * S);

    /* 세로 배치 ------------------------------------------------------ */
    var minY = 4 * S, maxY = 0;
    function yOfDia(d) { return 4 * S - (d - 30) * (S / 2); } // E4(64) 기준, 아래로 갈수록 +y
    for (i = 0; i < bars.length; i++) {
      (bars[i].notes || []).forEach(function (n) {
        var y = yOfDia(spell(n.midi + 12 * (score.displayOctave || 0), key).dia);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      });
    }
    if (!isFinite(minY)) minY = 0;
    var chordY = Math.min(minY - 1.75 * S, -1.15 * S);
    var barNumY = chordY - 1.12 * S;
    var hasSection = bars.some(function (b) { return sectionAt(score, b.bar); });
    var sectionY = barNumY - (hasSection ? 1.45 * S : 0);
    var topY = sectionY - 0.8 * S;
    var lyricY = Math.max(maxY + 2.6 * S, 4 * S + 2.55 * S);
    var bottomY = lyricY + 0.7 * S;
    var height = bottomY - topY;

    /* 오선 ----------------------------------------------------------- */
    var lines = E('g', { 'class': 'staff' }, g);
    for (i = 0; i < 5; i++) E('line', { x1: 0, y1: fm(i * S), x2: fm(staffEnd), y2: fm(i * S) }, lines);

    glyph(g, 'gClef', lead, 3 * S, S, 'clef');

    /* 조표 ----------------------------------------------------------- */
    var xk = lead + clefW;
    if (key.fifths > 0) {
      for (i = 0; i < Math.min(key.fifths, 7); i++) {
        var ly = sharpY(SHARP_ORDER[i], S);
        glyph(g, 'sharp', xk + i * 1.05 * S, ly, S, 'keysig');
      }
    } else if (key.fifths < 0) {
      for (i = 0; i < Math.min(-key.fifths, 7); i++) {
        var ly2 = flatY(FLAT_ORDER[i], S);
        glyph(g, 'flat', xk + i * 1.05 * S, ly2, S, 'keysig');
      }
    }

    /* 박자표 --------------------------------------------------------- */
    var xt = lead + clefW + (Math.abs(key.fifths) ? keyW + 0.35 * S : 0) + 0.3 * S;
    var tsGlyph = function (ch) { return 'ts' + ch; };
    glyph(g, tsGlyph(ts[0]), xt, 1 * S, S, 'timesig');
    glyph(g, tsGlyph(ts[1]), xt, 3 * S, S, 'timesig');

    /* 마디 ----------------------------------------------------------- */
    var x = contentX;
    for (i = 0; i < barGeom.length; i++) {
      var bg = barGeom[i];
      var bar = bg.bar;
      var barW = bg.w;
      var barG = E('g', { 'class': 'bar', 'data-bar': bar.bar }, g);

      var hl = E('rect', { x: fm(x), y: fm(topY + 0.4 * S), width: fm(barW), height: fm(bottomY - topY - 0.8 * S), 'class': 'barhl' }, barG);

      /* 마디 번호 */
      txt(barG, fm(x + 0.6 * S), fm(barNumY), String(bar.bar), { 'class': 'barno', 'font-size': fm(0.95 * S) });

      /* 구간 라벨 */
      var sec = sectionAt(score, bar.bar);
      if (sec) {
        txt(barG, fm(x + 0.6 * S), fm(sectionY), '【' + sec.name + '】', { 'class': 'sectionlabel', 'font-size': fm(1.3 * S) });
      }

      /* 코드 */
      if (bar.chord) {
        txt(barG, fm(x + 0.9 * S), fm(chordY), transposeChord(bar.chord, trans, key), { 'class': 'chord', 'font-size': fm(1.55 * S) });
      }

      var innerX = x + 0.5 * S;
      var innerW = barW - 1.0 * S;
      var cellW = innerW / spb16;
      var accState = {};

      /* 음표 자리 — 16분음표 칸(cell) 격자로 잡습니다 */
      var occ = bg.occ;
      var slots = [];
      var c16 = 0;
      var placed = [];
      var emptyBar = !Object.keys(occ).length;

      while (c16 < spb16) {
        ev = occ[c16];
        if (!ev) {
          var run = 1;
          while (c16 + run < spb16 && !occ[c16 + run]) run++;
          slots.push({ rest: true, c16: c16, dur: run });
          c16 += run;
          continue;
        }
        var dur = Math.max(1, Math.min(Math.round((ev.dur || 1) / CELL), spb16 - c16));
        slots.push({ rest: false, ev: ev, c16: c16, dur: dur });
        c16 += dur;
      }

      if (emptyBar) {
        /* 빈 마디 — 온쉼표 하나 */
        var cw = innerX + innerW / 2 - 0.65 * S;
        glyph(barG, 'restWhole', cw, 0, S, 'rest');
      }

      var prevTie = null;
      var prevMidi = null;
      slots.forEach(function (it) {
        if (it.rest) {
          if (!emptyBar) placeRests(barG, it, innerX, cellW, S, spb16);
          prevMidi = null;
          return;
        }
        var e = it.ev, d = it.dur;
        var cx = innerX + it.c16 * cellW + d * cellW / 2;
        if (it.c16 + d >= spb16) cx -= 0.45 * S;   /* 마디 끝 음표가 마디선에 붙지 않게 */
        var disp = e.midi + 12 * (score.displayOctave || 0) + trans;
        var sp = spell(disp, key);
        var y = yOfDia(sp.dia);

        /* 임시표 */
        var accKey = sp.letter + ':' + Math.floor(sp.dia / 7);
        var want = sp.acc;
        var implied = sp.keyAlt;
        var showAcc = (want !== implied);
        var last = accState[accKey];
        if (last === undefined) last = implied;
        if (want !== last) showAcc = true;
        accState[accKey] = want;
        if (want === 0 && last === 0 && implied === 0) showAcc = false;

        var ng = E('g', { 'class': 'note', 'data-bar': bar.bar, 'data-e8': e.e8 }, barG);

        var headW = 1.18 * S;
        var headL = cx - headW / 2;
        var headName = d >= spb16 ? 'noteWhole' : (d >= 8 ? 'noteHalf' : 'noteBlack');

        drawLedgers(ng, cx, y, S);
        if (showAcc) {
          var accName = want > 0 ? 'sharp' : (want < 0 ? 'flat' : 'natural');
          glyph(ng, accName, cx - 1.35 * S - (want === 0 ? 0.1 * S : 0), y, S, 'acc');
        }
        glyph(ng, headName, headL, y, S, 'nh');
        if (d === 3 || d === 6 || d === 12 || d === 14) {
          glyph(ng, 'dot', headL + headW + 0.28 * S, y - ((sp.dia % 2) ? 0 : S / 2), S, 'dot');
        }

        placed.push({ e: e, c16: it.c16, x: cx, y: y, d: d, headL: headL, ng: ng, stemUp: sp.dia < 34, dia: sp.dia });

        /* 계이름 */
        if (solfege) {
          var deg = ((sp.letter - key.tonicLetter) % 7 + 7) % 7;
          var sn = ['도', '레', '미', '파', '솔', '라', '시'][deg] + (sp.alter > 0 ? '♯' : (sp.alter < 0 ? '♭' : ''));
          txt(ng, fm(cx), fm(y - 1.02 * S), sn, { 'class': 'solfege', 'font-size': fm(1.06 * S), 'text-anchor': 'middle', 'stroke-width': fm(0.26 * S) });
        }

        /* 가사 */
        var lt = lyricText(e);
        if (lt) {
          txt(ng, fm(cx), fm(lyricY), lt, { 'class': 'lyric', 'font-size': fm(1.45 * S) });
        }

        /* 붙임줄 — 같은 음이 이어지고 앞 음표에 가사가 없을 때 */
        if (prevMidi === e.midi && prevTie && !lyricText(e)) {
          drawTie(barG, prevTie.x, cx, y, S);
        }
        prevMidi = e.midi;
        prevTie = { x: cx, y: y };
      });

      /* 기둥·깃·빔 */
      drawStems(barG, placed, S);

      /* 마디선 */
      E('line', { x1: fm(x), y1: 0, x2: fm(x), y2: fm(4 * S), 'class': 'barl' }, barG);
      if (i === barGeom.length - 1) {
        E('line', { x1: fm(x + barW), y1: 0, x2: fm(x + barW), y2: fm(4 * S), 'class': 'barlend', 'stroke-width': fm(0.17 * S) }, barG);
      }
      x += barW;
    }

    return { g: g, height: height, topY: topY, width: usedW, x: x };
  }

  function lyricText(n) {
    if (!n || !n.syl) return '';
    var s = n.syl;
    if (s === '—' || s === '-') return '';
    if (n.extra && n.extra.length) s += n.extra.join('');
    return s;
  }

  /* 조표 위치: F5 C5 G5 D5 A4 E5 B4 / B♭4 E♭5 A♭4 D♭5 G♭4 C♭5 F♭4 (오선 위 기준) */
  var SHARP_Y = [0, 1.5, -0.5, 1, 2.5, 0.5, 2];
  var FLAT_Y = [2, 0.5, 2.5, 1, 3, 1.5, 3.5];
  function sharpY(letter, S) { return SHARP_Y[SHARP_ORDER.indexOf(letter)] * S; }
  function flatY(letter, S) { return FLAT_Y[FLAT_ORDER.indexOf(letter)] * S; }

  var PC_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var PC_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  function pcName(pc, useFlat) {
    pc = ((pc % 12) + 12) % 12;
    return (useFlat ? PC_FLAT : PC_SHARP)[pc];
  }
  function transposeChord(sym, n, key) {
    if (!sym || !n) return sym;
    var m = String(sym).match(/^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/);
    if (!m) return sym;
    var useFlat = (key && key.fifths < 0);
    var LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    function shift(letter, acc) {
      var pc = LETTER_PC[letter] + (acc === '#' ? 1 : acc === 'b' ? -1 : 0) + n;
      return pcName(pc, useFlat);
    }
    var out = shift(m[1], m[2]) + (m[3] || '');
    if (m[4]) out += '/' + shift(m[4], m[5]);
    return out;
  }

  function sectionAt(score, barNo) {
    if (!score.sections) return null;
    for (var i = 0; i < score.sections.length; i++) if (score.sections[i].from === barNo) return score.sections[i];
    return null;
  }

  function drawLedgers(parent, cx, y, S) {
    var w = 0.85 * S;
    var top = 0, bot = 4 * S;
    if (y < top - 0.1) {
      for (var yy = top - S; yy >= y - 0.1; yy -= S) E('line', { x1: fm(cx - w), y1: fm(yy), x2: fm(cx + w), y2: fm(yy), 'class': 'ledger' }, parent);
    } else if (y > bot + 0.1) {
      for (var yy2 = bot + S; yy2 <= y + 0.1; yy2 += S) E('line', { x1: fm(cx - w), y1: fm(yy2), x2: fm(cx + w), y2: fm(yy2), 'class': 'ledger' }, parent);
    }
  }

  /* 쉼표 — 16분음표 칸 단위로 가장 큰 쉼표부터 채웁니다 */
  function placeRests(parent, it, innerX, cellW, S, spb16) {
    var rem = it.dur, off = 0;
    while (rem > 0) {
      var pos = it.c16 + off;
      var d;
      if (rem >= spb16 && pos % spb16 === 0) d = spb16;
      else if (rem >= 8 && pos % 8 === 0) d = 8;
      else if (rem >= 4 && pos % 4 === 0) d = 4;
      else if (rem >= 2 && pos % 2 === 0) d = 2;
      else d = 1;
      if (d > rem) d = rem;
      var cx = innerX + pos * cellW + d * cellW / 2;
      var name = d >= spb16 ? 'restWhole' : (d >= 8 ? 'restHalf' : (d >= 4 ? 'restQuarter' : (d >= 2 ? 'rest8' : 'rest16')));
      glyph(parent, name, cx - 0.55 * S, 2 * S, S, 'rest');
      off += d; rem -= d;
    }
  }

  /* 기둥·깃·빔 — 8분·16분음표를 한 박(16분음표 4칸) 안에서 묶습니다 */
  function drawStems(parent, placed, S) {
    var groups = [];
    var k = 0;
    while (k < placed.length) {
      var a = placed[k];
      if (!a) { k++; continue; }
      if (a.d >= 4) { groups.push([a]); k++; continue; }          /* 4분음표 이상은 기둥만 */
      var beat = Math.floor(a.c16 / 4);
      var grp = [a];
      var endC = a.c16 + a.d;
      var j = k + 1;
      while (j < placed.length) {
        var nb = placed[j];
        if (!nb || nb.d >= 4) break;
        if (Math.floor(nb.c16 / 4) !== beat) break;               /* 박을 넘으면 새 묶음 */
        if (nb.c16 !== endC) break;                               /* 사이가 비면 새 묶음 */
        grp.push(nb); endC = nb.c16 + nb.d; j++;
      }
      groups.push(grp); k = j;
    }

    groups.forEach(function (grp) {
      var n0 = grp[0];
      if (!n0 || n0.d >= 8) return;                               /* 2분음표·온음표는 기둥 없음 */
      var up = grp.length > 1
        ? (grp.reduce(function (s, n) { return s + n.dia; }, 0) / grp.length) < 34
        : n0.dia < 34;
      var stemX = function (n) { return up ? n.headL + 1.18 * S : n.headL + 0.05 * S; };

      if (grp.length === 1) {
        var sx = stemX(n0);
        var tip = up ? n0.y - 3.4 * S : n0.y + 3.4 * S;
        E('line', { x1: fm(sx), y1: fm(n0.y), x2: fm(sx), y2: fm(tip), 'class': 'stem' }, parent);
        if (n0.d <= 2) {
          var fl = n0.d === 1 ? (up ? 'flag16Up' : 'flag16Down') : (up ? 'flag8Up' : 'flag8Down');
          glyph(parent, fl, sx - 0.04 * S, tip, S, 'flag');
        }
        return;
      }

      /* 빔 — 첫 음과 끝 음의 기둥 끝을 잇는 직선에 모든 기둥이 닿게 */
      var first = grp[0], last = grp[grp.length - 1];
      var xF = stemX(first), xL = stemX(last);
      var t1 = up ? first.y - 3.4 * S : first.y + 3.4 * S;
      var dy = last.y - first.y;
      var maxDy = Math.min(1.6 * S, Math.abs(xL - xF) * 0.45);
      dy = Math.max(-maxDy, Math.min(maxDy, dy));
      var t2 = t1 + dy;
      var th = 0.46 * S;
      grp.forEach(function (n, i) {
        n._tip = t1 + (t2 - t1) * (grp.length > 1 ? i / (grp.length - 1) : 0);
        E('line', { x1: fm(stemX(n)), y1: fm(n.y), x2: fm(stemX(n)), y2: fm(n._tip), 'class': 'stem' }, parent);
      });
      var pts = up
        ? [xF, t1, xL, t2, xL, t2 + th, xF, t1 + th]
        : [xF, t1, xL, t2, xL, t2 - th, xF, t1 - th];
      E('polygon', { points: pts.map(fm).join(' '), 'class': 'beam' }, parent);

      /* 16분음표가 이어지는 구간에는 두 번째 빔을 한 줄 더 */
      var off2 = up ? 0.52 * S : -0.52 * S;
      for (var q = 0; q < grp.length - 1; q++) {
        var na = grp[q], nb2 = grp[q + 1];
        if (na.d !== 1 || nb2.d !== 1) continue;
        var xa = stemX(na), xb = stemX(nb2);
        var ta = na._tip + off2, tb = nb2._tip + off2;
        var th2 = th * 0.82;
        var pts2 = up
          ? [xa, ta, xb, tb, xb, tb + th2, xa, ta + th2]
          : [xa, ta, xb, tb, xb, tb - th2, xa, ta - th2];
        E('polygon', { points: pts2.map(fm).join(' '), 'class': 'beam' }, parent);
      }
    });
  }

  function drawTie(parent, x1, x2, y, S) {
    var mid = (x1 + x2) / 2;
    var d = 'M' + fm(x1) + ' ' + fm(y - 0.35 * S) + ' Q' + fm(mid) + ' ' + fm(y - 1.5 * S) + ' ' + fm(x2) + ' ' + fm(y - 0.35 * S);
    E('path', { d: d, 'class': 'tie' }, parent);
  }

  /* ── 전체 악보 ─────────────────────────────────────────── */
  function groupBars(score, perSystem) {
    var bars = score.bars;
    var out = [], cur = [];
    var sectionStarts = {};
    (score.sections || []).forEach(function (s) { sectionStarts[s.from] = true; });
    for (var i = 0; i < bars.length; i++) {
      if (cur.length && (sectionStarts[bars[i].bar] || cur.length >= perSystem)) {
        out.push(cur); cur = [];
      }
      cur.push(bars[i]);
    }
    if (cur.length) out.push(cur);
    return out;
  }

  function renderScore(container, score, opt) {
    opt = opt || {};
    var S = opt.staff || 10;
    var perSystem = opt.barsPerSystem || 4;
    var W = opt.width || 1000;
    var printMode = !!opt.print;
    container.textContent = '';
    var groups = opt.pages ? opt.pages : groupBars(score, perSystem);

    /* 1차 폭 계산 후 전체 폭 통일 */
    var laid = groups.map(function (bs) { return buildSystem(score, bs, S, W, opt); });
    var maxW = W;
    laid.forEach(function (l) { maxW = Math.max(maxW, l.width); });
    if (maxW > W + 0.5) laid = groups.map(function (bs) { return buildSystem(score, bs, S, maxW, opt); });

    var y = 0;
    var out = [];
    laid.forEach(function (l, idx) {
      var svgH = l.height + (idx === laid.length - 1 ? 0.4 * S : 0);
      var svg = E('svg', {
        'class': 'score-system' + (printMode ? ' print-system' : ''),
        viewBox: '0 0 ' + fm(maxW) + ' ' + fm(svgH),
        width: '100%',
        preserveAspectRatio: 'xMidYMin meet',
        'data-bars': groups[idx].map(function (b) { return b.bar; }).join(',')
      }, container);
      svg.style.display = 'block';
      var wrapG = E('g', { transform: 'translate(0 ' + fm(-l.topY) + ')' }, svg);
      wrapG.appendChild(l.g);
      out.push({ el: svg, height: l.height, topY: l.topY, bars: groups[idx] });
      y += l.height;
    });
    container.dataset.systems = laid.length;
    container.dataset.bars = score.bars.length;
    return out;
  }

  global.ScoreRender = {
    renderScore: renderScore, buildSystem: buildSystem, groupBars: groupBars,
    keyInfo: keyInfo, shiftKey: shiftKey, spell: spell, pitchName: pitchName, slotsPerBar: slotsPerBar,
    sectionAt: sectionAt, glyph: glyph, E: E, txt: txt, transposeChord: transposeChord, pcName: pcName
  };
})(window);
