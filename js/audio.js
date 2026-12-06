/* 노래책 스튜디오 — 가이드 멜로디 · 코드 반주 · 박자 클릭 재생기 (Web Audio API) */
(function (global) {
  'use strict';

  var ctx = null, master = null;
  var timer = null, raf = null;
  var cur = null;          // { score, opts, events, bars, segDur, barDur, startTime, idx, loop }
  var sources = [];
  var reportCb = null;

  var QUAL = {
    '': [0, 4, 7], 'M': [0, 4, 7], 'maj': [0, 4, 7],
    'm': [0, 3, 7], 'min': [0, 3, 7],
    '7': [0, 4, 7, 10], 'm7': [0, 3, 7, 10], 'M7': [0, 4, 7, 11], 'maj7': [0, 4, 7, 11],
    'dim': [0, 3, 6], 'aug': [0, 4, 8], 'sus4': [0, 5, 7], 'sus2': [0, 2, 7],
    '6': [0, 4, 7, 9], 'm6': [0, 3, 7, 9], '9': [0, 4, 7, 10, 14],
    'add9': [0, 4, 7, 14], 'm9': [0, 3, 7, 10, 14], '7sus4': [0, 5, 7, 10]
  };
  var LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  function pcOf(name) {
    var m = String(name).match(/^([A-G])([#b]?)/);
    if (!m) return 0;
    return (LETTER_PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  }

  function chordNotes(sym) {
    if (!sym) return [];
    var m = String(sym).trim().match(/^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/);
    if (!m) return [];
    var root = pcOf(m[1]);
    var qual = m[2] || '';
    var iv = QUAL[qual];
    if (!iv) iv = /^m(?!aj)/.test(qual) ? QUAL['m'] : QUAL[''];
    var base = 48 + ((root - 48) % 12 + 12) % 12;   // C3~B3
    var out = iv.map(function (x) { return base + x; });
    if (m[3]) {
      var bp = pcOf(m[3]);
      out.unshift(36 + ((bp - 36) % 12 + 12) % 12);
    }
    return out;
  }

  function ensure() {
    if (!ctx) {
      var AC = global.AudioContext || global.webkitAudioContext;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.9;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function noteVoice(t, midi, dur, vol, bright, accent) {
    var f = 440 * Math.pow(2, (midi - 69) / 12);
    var g = ctx.createGain();
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = bright ? 3400 : 2200; lp.Q.value = 0.4;
    var o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = f;
    var o2 = ctx.createOscillator(); o2.type = 'triangle'; o2.frequency.value = f * 2;
    var g2 = ctx.createGain(); g2.gain.value = accent ? 0.17 : 0.11;
    o1.connect(g); o2.connect(g2); g2.connect(g);
    g.connect(lp); lp.connect(master);
    /* 음표를 실제 길이의 85~88%만 울리고 끊어, 음표들이 이어 붙어 레가토로 뭉개지지 않게 합니다.
       강박(1·3박)은 조금 더 크고 밝게 쳐서 박자가 귀에 또렷하게 잡힙니다. */
    var gate = gateOf(dur, accent);
    var a = Math.min(0.009, gate * 0.3);
    var r = Math.min(0.05, Math.max(0.012, gate * 0.28));
    var hold = Math.max(a + 0.004, gate - r);
    var sus = vol * (accent ? 0.64 : 0.56);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + a);
    g.gain.exponentialRampToValueAtTime(sus, t + Math.min(hold, a + 0.10));
    g.gain.setValueAtTime(sus, t + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + gate);
    o1.start(t); o2.start(t);
    o1.stop(t + gate + 0.03); o2.stop(t + gate + 0.03);
    sources.push(o1, o2);
  }

  function gateOf(dur, accent) {
    return Math.max(0.04, dur * (accent ? 0.88 : 0.85));
  }

  function padVoice(t, midis, dur, vol) {
    midis.forEach(function (midi) {
      var f = 440 * Math.pow(2, (midi - 69) / 12);
      var o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      var o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2;
      var g = ctx.createGain(); var g2 = ctx.createGain(); g2.gain.value = 0.25;
      var lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
      o.connect(g); o2.connect(g2); g2.connect(g); g.connect(lp); lp.connect(master);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.12);
      g.gain.exponentialRampToValueAtTime(vol * 0.8, t + Math.max(0.2, dur * 0.6));
      g.gain.setValueAtTime(vol * 0.8, t + Math.max(0.02, dur - 0.25));
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);
      o.start(t); o2.start(t); o.stop(t + dur + 0.1); o2.stop(t + dur + 0.1);
      sources.push(o, o2);
    });
  }

  function click(t, accent) {
    var o = ctx.createOscillator(); o.type = 'square';
    o.frequency.value = accent ? 1750 : 1150;
    var g = ctx.createGain();
    var lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4000;
    o.connect(g); g.connect(lp); lp.connect(master);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(accent ? 0.11 : 0.06, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    o.start(t); o.stop(t + 0.07);
    sources.push(o);
  }

  function build(score, opts) {
    var spb = 60 / (score.bpm || 120) / (opts.speed || 1);
    var ts = String(score.timeSig || '4/4').split('/');
    var beats = parseInt(ts[0], 10) || 4;
    var e8s = Math.round(beats * 8 / (parseInt(ts[1], 10) || 4)); // 마디당 8분음표 수
    var e8 = spb / 2;
    var barDur = e8s * e8;
    var from = opts.fromBar || 1, to = opts.toBar || score.bars.length;
    var trans = opts.transpose || 0;
    var events = [];
    var bars = [];
    for (var b = from; b <= to; b++) {
      var bar = score.bars[b - 1];
      if (!bar) continue;
      var t0 = (b - from) * barDur;
      var barInfo = { bar: b, t0: t0, notes: [] };
      if (opts.chords && bar.chord) {
        events.push({ t: t0, type: 'chord', notes: chordNotes(bar.chord), dur: barDur });
      }
      (bar.notes || []).forEach(function (n, i) {
        var t = t0 + n.e8 * e8;
        var d = Math.max(0.08, Math.min(n.dur || 1, e8s - n.e8) * e8);
        var beatLen = e8s / beats;                       /* 한 박 = 8분음표 몇 칸 */
        var beatIdx = Math.floor((n.e8 || 0) / beatLen + 1e-6);
        var accent = beatIdx === 0 || (beats >= 4 && beatIdx === 2);
        if (opts.melody) events.push({ t: t, type: 'note', midi: n.midi + trans, dur: d, accent: accent, bar: b, e8: n.e8 });
        barInfo.notes.push({ t: t, i: i, e8: n.e8 });
      });
      if (opts.metro) {
        for (var k = 0; k < beats; k++) events.push({ t: t0 + k * spb, type: 'click', accent: k === 0 });
      }
      bars.push(barInfo);
    }
    events.sort(function (a, b) { return a.t - b.t; });
    return { events: events, bars: bars, segDur: (to - from + 1) * barDur, barDur: barDur, e8: e8, from: from, to: to };
  }

  function fire(ev, at) {
    var now = ctx.currentTime;
    var t = Math.max(now, at);
    if (ev.type === 'note') noteVoice(t, ev.midi, ev.dur, ev.accent ? 0.205 : 0.155, true, ev.accent);
    else if (ev.type === 'chord') padVoice(t, ev.notes, ev.dur, 0.05);
    else if (ev.type === 'click') click(t, ev.accent);
  }

  function report(elapsed) {
    if (!cur || !reportCb) return;
    var bi = Math.min(cur.bars.length - 1, Math.floor(elapsed / cur.barDur));
    var info = cur.bars[bi];
    if (!info) return;
    var t = elapsed - info.t0;
    var idx = -1;
    for (var i = 0; i < info.notes.length; i++) if (info.notes[i].t - info.t0 <= t + 1e-4) idx = info.notes[i].i;
    reportCb({ bar: info.bar, noteIdx: idx, elapsed: elapsed, duration: cur.segDur });
  }

  function tick() {
    if (!cur) return;
    var now = ctx.currentTime;
    var el = now - cur.startTime;
    if (el >= cur.segDur) {
      if (!cur.loop) { stop(); return; }
      var k = Math.floor(el / cur.segDur);
      cur.startTime += k * cur.segDur;
      el = now - cur.startTime;
      cur.idx = 0;
    }
    var horizon = el + 0.22;
    while (cur.idx < cur.events.length && cur.events[cur.idx].t < horizon) {
      fire(cur.events[cur.idx], cur.startTime + cur.events[cur.idx].t);
      cur.idx++;
    }
    report(el);
  }

  function loop() {
    if (!cur) return;
    tick();
    raf = global.requestAnimationFrame(loop);
  }

  function play(score, opts, onReport) {
    ensure();
    stop(true);
    reportCb = onReport || null;
    var built = build(score, opts);
    if (!built.events.length && !built.bars.length) return;
    cur = {
      score: score, opts: opts, events: built.events, bars: built.bars,
      segDur: built.segDur, barDur: built.barDur, from: built.from, to: built.to,
      startTime: ctx.currentTime + 0.08, idx: 0, loop: !!opts.loop
    };
    timer = setInterval(tick, 25);
    raf = global.requestAnimationFrame(loop);
    tick();
  }

  function stop(silent) {
    if (timer) { clearInterval(timer); timer = null; }
    if (raf) { cancelAnimationFrame(raf); raf = null; }
    cur = null;
    if (ctx && master) {
      try {
        var now = ctx.currentTime;
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(master.gain.value || 0.9, now);
        master.gain.linearRampToValueAtTime(0.0001, now + 0.03);
      } catch (e) { }
      sources.forEach(function (s) { try { s.stop(); } catch (e) { } });
      sources = [];
      setTimeout(function () {
        if (!master) return;
        try { master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setValueAtTime(0.9, ctx.currentTime); } catch (e) { }
      }, 80);
    }
    if (!silent && reportCb) reportCb({ bar: null, noteIdx: -1, stopped: true });
  }

  function preview(midi, dur) {
    ensure();
    var m = ctx.createGain(); m.gain.value = 1; m.connect(master);
    noteVoice(ctx.currentTime + 0.02, midi, dur || 0.5, 0.2, true);
  }

  global.Player = {
    play: play, stop: stop, preview: preview,
    isPlaying: function () { return !!cur; },
    chordNotes: chordNotes,
    _debug: { build: build, gateOf: gateOf }
  };
})(window);
