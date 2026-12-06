/* 노래책 스튜디오 — 브라우저 안에서 음원 → 악보 자동 채보
   Web Audio(OfflineAudioContext) + FFT + 고조파 살리언스/비터비 피치 추적 + 크로마·베이스 코드 분석 + 온셋 템포 추정 */
(function (global) {
  'use strict';

  var SR = 11025;
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function r2(v) { return Math.round(v * 100) / 100; }   /* 8분음표 단위 소수(0.5 = 16분음표) */

  function getCtx() {
    if (!global.__trCtx) {
      var AC = global.AudioContext || global.webkitAudioContext;
      global.__trCtx = new AC();
    }
    if (global.__trCtx.state === 'suspended') global.__trCtx.resume().catch(function () { });
    return global.__trCtx;
  }

  /* ── FFT ─────────────────────────────────────────────── */
  function makeFFT(N) {
    var bits = Math.round(Math.log(N) / Math.LN2);
    var rev = new Uint32Array(N);
    for (var i = 0; i < N; i++) {
      var r = 0;
      for (var b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      rev[i] = r;
    }
    var cos = new Float32Array(N / 2), sin = new Float32Array(N / 2);
    for (var j = 0; j < N / 2; j++) { cos[j] = Math.cos(2 * Math.PI * j / N); sin[j] = Math.sin(2 * Math.PI * j / N); }
    return function (re, im) {
      var t;
      for (var i2 = 0; i2 < N; i2++) {
        var k = rev[i2];
        if (k > i2) { t = re[i2]; re[i2] = re[k]; re[k] = t; t = im[i2]; im[i2] = im[k]; im[k] = t; }
      }
      for (var size = 2; size <= N; size <<= 1) {
        var half = size >> 1, step = N / size;
        for (var s = 0; s < N; s += size) {
          for (var p = 0, q = 0; p < half; p++, q += step) {
            var a = s + p, b2 = s + p + half;
            var tre = re[b2] * cos[q] + im[b2] * sin[q];
            var tim = im[b2] * cos[q] - re[b2] * sin[q];
            re[b2] = re[a] - tre; im[b2] = im[a] - tim;
            re[a] += tre; im[a] += tim;
          }
        }
      }
    };
  }
  function hann(N) {
    var w = new Float32Array(N);
    for (var i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
    return w;
  }
  function highpass(x, sr, fc) {
    /* RBJ 2차 하이패스 — 저음(베이스·킥)을 덜어 보컬 대역을 살림 */
    var w0 = 2 * Math.PI * fc / sr, cw = Math.cos(w0), sw = Math.sin(w0);
    var q = 0.707, alpha = sw / (2 * q);
    var b0 = (1 + cw) / 2, b1 = -(1 + cw), b2 = (1 + cw) / 2;
    var a0 = 1 + alpha, a1 = -2 * cw, a2 = 1 - alpha;
    var y = new Float32Array(x.length);
    var x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (var i = 0; i < x.length; i++) {
      var v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  }

  /* ── 음원 → 모노 11kHz ───────────────────────────────── */
  function loadMono(file, onProgress) {
    return file.arrayBuffer().then(function (ab) {
      return new Promise(function (res, rej) { getCtx().decodeAudioData(ab, res, rej); });
    }).then(function (audio) {
      onProgress && onProgress(0.16);
      var dur = Math.min(audio.duration, 380);
      var frames = Math.max(1, Math.ceil(dur * SR));
      var off = new OfflineAudioContext(1, frames, SR);
      var src = off.createBufferSource();
      src.buffer = audio; src.connect(off.destination); src.start(0);
      return off.startRendering().then(function (buf) {
        return { x: buf.getChannelData(0), sr: SR, dur: dur, name: file.name || '음원' };
      });
    });
  }


  /* ── 크로마(코드용): 긴 윈도우로 저음 분해능을 확보 ── */
  function chromaPass(x, sr) {
    var N2 = 4096, H2 = 2048;
    var w = hann(N2), fft = makeFFT(N2);
    var nf2 = Math.max(1, Math.floor((x.length - N2) / H2));
    var re = new Float32Array(N2), im = new Float32Array(N2);
    var chroma = new Float32Array(nf2 * 12), bassPc = new Int8Array(nf2);
    var hiBin = Math.floor(1800 * N2 / sr);
    var bassLo = Math.floor(45 * N2 / sr), bassHi = Math.floor(200 * N2 / sr);
    var rows = [];
    for (var fi = 0; fi < nf2; fi++) {
      var off = fi * H2;
      for (var i = 0; i < N2; i++) { re[i] = x[off + i] * w[i]; im[i] = 0; }
      fft(re, im);
      var best = 0, bestBin = bassLo;
      for (var k = 2; k <= hiBin; k++) {
        var m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        if (m <= 0) continue;
        var fq = k * sr / N2;
        if (k >= bassLo && k <= bassHi && m > best) { best = m; bestBin = k; }
        var pc = ((Math.round(69 + 12 * Math.log(fq / 440)) % 12) + 12) % 12;
        chroma[fi * 12 + pc] += Math.pow(m, 0.8);
      }
      var csum = 0;
      for (var p = 0; p < 12; p++) csum += chroma[fi * 12 + p];
      if (csum > 0) for (var p2 = 0; p2 < 12; p2++) chroma[fi * 12 + p2] /= csum;
      bassPc[fi] = best > 0 ? ((Math.round(69 + 12 * Math.log((bestBin * sr / N2) / 440)) % 12) + 12) % 12 : -1;
    }
    return { nf: nf2, hop: H2, chroma: chroma, bassPc: bassPc };
  }

  /* ── 프레임 분석 ─────────────────────────────────────── */
  var HOP = 256, N = 1024;
  function analyse(x, sr, onProgress, opt) {
    opt = opt || {};
    var hp = opt.hp === undefined ? 160 : opt.hp;
    var x0 = x;                       /* 크로마·베이스는 원음(저음 포함)으로 */
    if (hp > 0) x = highpass(x, sr, hp);
    var w = hann(N), fft = makeFFT(N);
    var nf = Math.max(1, Math.floor((x.length - N) / HOP));
    var re = new Float32Array(N), im = new Float32Array(N);
    var loBin = 2, hiBin = Math.floor(1600 * N / sr);

    /* 살리언스 격자: 90~800Hz, 1/24반음 */
    var cands = [], f = 110;
    while (f <= 780) { cands.push(f); f *= Math.pow(2, 1 / 24); }
    var nc = cands.length;
    var bandW = new Float32Array(nc);
    for (var bw = 0; bw < nc; bw++) {
      var ff = cands[bw];
      bandW[bw] = ff < 150 ? 0.55 + 0.45 * (ff - 110) / 40 : (ff > 650 ? 1 - 0.5 * (ff - 650) / 130 : 1);
    }
    var sal = new Float32Array(nf * nc);
    var HW = [1, 0.5, 0.32, 0.2, 0.12];

    var flux = new Float32Array(nf), rms = new Float32Array(nf);
    var prev = new Float32Array(hiBin + 2);

    for (var fi = 0; fi < nf; fi++) {
      var off = fi * HOP, e = 0, i;
      for (i = 0; i < N; i++) { var s = x[off + i] * w[i]; re[i] = s; im[i] = 0; e += s * s; }
      rms[fi] = Math.sqrt(e / N);
      fft(re, im);
      var fl = 0, sum = 0;
      for (var k = loBin; k <= hiBin; k++) {
        var m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        if (m > 1e-9) {
          var d = m - prev[k]; if (d > 0) fl += d;
          sum += m;
        }
        prev[k] = m;
      }
      flux[fi] = fl / (sum + 1e-6);

      /* 고조파 살리언스 */
      var base = fi * nc, mx = 0;
      for (var ci = 0; ci < nc; ci++) {
        var sc = 0, f0 = cands[ci];
        for (var h = 0; h < 5; h++) {
          var fh = f0 * (h + 1);
          if (fh > sr / 2 - 200) break;
          var bin = fh * N / sr, b0 = Math.floor(bin), frac = bin - b0;
          sc += HW[h] * ((re[b0] * re[b0] + im[b0] * im[b0]) * (1 - frac) + (re[b0 + 1] * re[b0 + 1] + im[b0 + 1] * im[b0 + 1]) * frac);
        }
        if (sc < 0) sc = 0;
        sc = Math.sqrt(sc) * bandW[ci];
        sal[base + ci] = sc;
        if (sc > mx) mx = sc;
      }
      if (mx > 1e-9) for (var ci2 = 0; ci2 < nc; ci2++) sal[base + ci2] /= mx;
      if (fi % 700 === 0 && onProgress) onProgress(0.28 + 0.34 * fi / nf);
    }
    var cp = chromaPass(x0, sr);
    return {
      nf: nf, nc: nc, cands: cands, sal: sal, flux: flux, rms: rms,
      chroma: cp.chroma, bassPc: cp.bassPc, chromaHop: cp.hop, chromaNf: cp.nf,
      dur: x.length / sr, sr: sr, hop: HOP
    };
  }

  /* ── 비터비 피치 추적 ───────────────────────────────── */
  function trackPitch(A, onProgress) {
    var nc = A.nc, nf = A.nf, sal = A.sal;
    var semi = new Float32Array(nc);
    for (var i = 0; i < nc; i++) semi[i] = Math.log2(A.cands[i] / 440) * 12;
    var dp = new Float32Array(nc), ndp = new Float32Array(nc);
    var bp = new Int16Array(nf * nc);
    var trans = new Float32Array(nc * nc);
    for (var a = 0; a < nc; a++) {
      for (var b = 0; b < nc; b++) {
        var d = Math.abs(semi[a] - semi[b]);
        trans[a * nc + b] = -1.0 * Math.min(d, 12) - 0.25 * Math.max(0, d - 12);
      }
    }
    for (var c = 0; c < nc; c++) dp[c] = sal[c] * 3;
    for (var t = 1; t < nf; t++) {
      var base = t * nc;
      for (var c2 = 0; c2 < nc; c2++) {
        var bestV = -1e9, bestP = 0;
        var row = c2 * nc;
        for (var p = 0; p < nc; p++) {
          var v = dp[p] + trans[row + p];
          if (v > bestV) { bestV = v; bestP = p; }
        }
        ndp[c2] = bestV + sal[base + c2] * 3;
        bp[base + c2] = bestP;
      }
      var tmp = dp; dp = ndp; ndp = tmp;
      if (t % 900 === 0 && onProgress) onProgress(0.64 + 0.12 * t / nf);
    }
    var path = new Int16Array(nf);
    var bi = 0, bs = -1e9;
    for (var c3 = 0; c3 < nc; c3++) if (dp[c3] > bs) { bs = dp[c3]; bi = c3; }
    path[nf - 1] = bi;
    for (var t2 = nf - 1; t2 > 0; t2--) path[t2 - 1] = bp[t2 * nc + path[t2]];
    var midi = new Float32Array(nf), conf = new Float32Array(nf);
    for (var t3 = 0; t3 < nf; t3++) {
      midi[t3] = semi[path[t3]] + 69;
      conf[t3] = sal[t3 * nc + path[t3]];
    }
    /* 5프레임 중앙값 평활 */
    var sm = new Float32Array(nf);
    for (var t4 = 0; t4 < nf; t4++) {
      var buf = [];
      for (var d2 = -2; d2 <= 2; d2++) { var j = t4 + d2; if (j >= 0 && j < nf) buf.push(midi[j]); }
      buf.sort(function (a, b) { return a - b; });
      sm[t4] = buf[buf.length >> 1];
    }
    return { midi: sm, conf: conf };
  }

  /* ── 템포·박자 ───────────────────────────────────────── */
  function estimateTempo(A) {
    var fps = A.sr / A.hop;
    var f = A.flux, n = f.length, i;
    var mean = 0;
    for (i = 0; i < n; i++) mean += f[i];
    mean /= n;
    var env = new Float32Array(n), max = 0;
    for (i = 0; i < n; i++) { env[i] = Math.max(0, f[i] - mean); if (env[i] > max) max = env[i]; }
    if (max > 0) for (i = 0; i < n; i++) env[i] /= max;

    var minLag = Math.max(2, Math.round(fps * 60 / 215));
    var maxLag = Math.min(n - 2, Math.round(fps * 60 / 45));
    var ac = new Float32Array(maxLag + 2);
    for (var lag = minLag; lag <= maxLag; lag++) {
      var s = 0;
      for (var t = 0; t + lag < n; t += 2) s += env[t] * env[t + lag];
      ac[lag] = s / (n - lag);
    }
    var bestLag = 0, bestSc = -1;
    for (var l2 = minLag; l2 <= maxLag; l2++) {
      var bpmv = 60 * fps / l2;
      var prior = Math.exp(-Math.pow(Math.log(bpmv / 118) / 0.6, 2));
      var score = ac[l2] * (0.5 + 0.9 * prior);
      score += 0.3 * ac[Math.min(maxLag, l2 * 2)] * prior;
      if (score > bestSc) { bestSc = score; bestLag = l2; }
    }
    if (!bestLag) bestLag = Math.round(fps * 60 / 120);
    var bpm = 60 * fps / bestLag;
    while (bpm < 72) { bpm *= 2; bestLag /= 2; }
    while (bpm > 190) { bpm /= 2; bestLag *= 2; }

    var bestOff = 0, bestVal = -1;
    var steps = Math.max(1, Math.round(bestLag));
    for (var o = 0; o < steps; o += 1) {
      var v = 0, cnt = 0;
      for (var k = 0; ; k++) {
        var idx = Math.round(o + k * bestLag);
        if (idx >= n) break;
        v += env[idx] + 0.45 * (env[idx - 1] || 0) + 0.45 * (env[idx + 1] || 0);
        cnt++;
      }
      v /= Math.max(1, cnt);
      if (v > bestVal) { bestVal = v; bestOff = o; }
    }
    return { bpm: Math.round(bpm * 10) / 10, beat0: bestOff / fps, beatDur: 60 / bpm, fps: fps };
  }

  /* ── 조성 ────────────────────────────────────────────── */
  var KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  var KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function corr(a, b) {
    var n = 12, ma = 0, mb = 0, i;
    for (i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    var num = 0, da = 0, db = 0;
    for (i = 0; i < n; i++) { var xa = a[i] - ma, xb = b[i] - mb; num += xa * xb; da += xa * xa; db += xb * xb; }
    return num / Math.sqrt(da * db + 1e-9);
  }
  function estimateKey(total) {
    var max = 0, i;
    for (i = 0; i < 12; i++) if (total[i] > max) max = total[i];
    var norm = [];
    for (i = 0; i < 12; i++) norm.push(total[i] / (max || 1));
    var best = { score: -2, tonic: 0, mode: 'major' };
    var bestMaj = { score: -2, tonic: 0 }, bestMin = { score: -2, tonic: 0 };
    for (var t = 0; t < 12; t++) {
      var rotM = [], rotm = [];
      for (var k = 0; k < 12; k++) { rotM.push(KS_MAJOR[(k - t + 12) % 12]); rotm.push(KS_MINOR[(k - t + 12) % 12]); }
      var sm = corr(norm, rotM), sn = corr(norm, rotm);
      if (sm > bestMaj.score) bestMaj = { score: sm, tonic: t };
      if (sn > bestMin.score) bestMin = { score: sn, tonic: t };
    }
    /* 같은 으뜸음의 장조/단조가 비슷하면 장조로 (상대단조 혼동 줄이기) */
    var relMajorOfMinor = (bestMin.tonic + 3) % 12;
    if (bestMin.score >= bestMaj.score - 0.055 && Math.abs(bestMaj.tonic - bestMin.tonic) !== 0) {
      var cand = { score: bestMin.score, tonic: relMajorOfMinor, mode: 'major' };
      var majScore = Math.max(bestMaj.score, bestMin.score - 0.02);
      if (bestMaj.tonic !== relMajorOfMinor) cand.score = bestMin.score - 0.01;
      best = (bestMaj.score >= bestMin.score - 0.055 && bestMaj.score >= cand.score) ? { score: bestMaj.score, tonic: bestMaj.tonic, mode: 'major' } : cand;
    } else {
      best = bestMaj.score >= bestMin.score ? { score: bestMaj.score, tonic: bestMaj.tonic, mode: 'major' } : { score: bestMin.score, tonic: bestMin.tonic, mode: 'minor' };
    }
    var NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    var NAMES_S = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    var nm = (best.tonic === 1 || best.tonic === 3 || best.tonic === 6 || best.tonic === 8 || best.tonic === 10) ? NAMES[best.tonic] : NAMES_S[best.tonic];
    return nm + (best.mode === 'minor' ? 'm' : '');
  }

  /* ── 코드 ────────────────────────────────────────────── */
  var CH_T = { '': [0, 4, 7], 'm': [0, 3, 7], '7': [0, 4, 7, 10], 'm7': [0, 3, 7, 10], 'M7': [0, 4, 7, 11], 'sus4': [0, 5, 7] };
  var CAND = (function () {
    var out = [];
    var pcN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    for (var pc = 0; pc < 12; pc++) {
      ['', 'm'].forEach(function (q) { out.push({ name: pcN[pc] + q, pc: pc, iv: CH_T[q], q: q }); });
    }
    return out;
  })();

  function keyScale(keyName) {
    var base = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    var FLAT = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };
    var m = String(keyName || 'C major').match(/^([A-G][#b]?)(m?)/);
    var tok = m ? (FLAT[m[1]] || m[1]) : 'C';
    var tonic = Math.max(0, base.indexOf(tok));
    var minor = !!(m && m[2] === 'm');
    var steps = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    var quals = minor ? ['m', 'm', '', 'm', 'm', '', ''] : ['', 'm', 'm', '', '', 'm', ''];
    var scale = new Array(12).fill(false);
    steps.forEach(function (st) { scale[(tonic + st) % 12] = true; });
    var chords = [];
    for (var i = 0; i < steps.length; i++) {
      var pc = (tonic + steps[i]) % 12;
      var q = quals[i];
      chords.push({ name: base[pc] + q, pc: pc, iv: CH_T[q] || CH_T[''], q: q });
    }
    return { scale: scale, chords: chords };
  }

  function pickChord(vecIn, bass, prev, keyset) {
    var best = null, bestSc = -1;
    var msum = 0, kk;
    for (kk = 0; kk < 12; kk++) msum += vecIn[kk] || 0;
    var mavg = msum / 12;
    var vec = [];
    for (kk = 0; kk < 12; kk++) vec.push(Math.max(0, (vecIn[kk] || 0) - mavg));
    var list = (keyset && keyset.chords && keyset.chords.length) ? keyset.chords : CAND;
    for (var i = 0; i < list.length; i++) {
      var c = list[i], iv = c.iv, sc = 0, wn = 0;
      for (var k = 0; k < 12; k++) {
        var isTone = iv.indexOf(((k - c.pc) % 12 + 12) % 12) >= 0;
        var v = vec[k] || 0;
        if (isTone) { sc += v * (k === c.pc ? 1.3 : 1); wn += (k === c.pc ? 1.3 : 1); }
        else sc -= v * 0.4;
      }
      sc /= (wn || 1);
      if (bass >= 0 && c.pc === bass) sc += 0.12;
      if (c.q === '7' || c.q === 'm7') sc -= 0.06;
      if (prev && prev.name === c.name) sc += 0.03;

      if (sc > bestSc) { bestSc = sc; best = c; }
    }
    return best;
  }

  /* ── 가사 ────────────────────────────────────────────── */
  function syllabify(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (ln, li) {
      var t = ln.replace(/[.,!?"'“”‘’()\[\]{}·…:;~\-]/g, ' ').trim();
      if (!t) return;
      var chars = t.replace(/\s+/g, '').split('');
      if (chars.length) out.push({ line: li, chars: chars });
    });
    return out;
  }

  /* ── 메인 ────────────────────────────────────────────── */
  function transcribe(file, meta, onProgress, opt) {
    var prog = function (p, msg) { onProgress && onProgress(p, msg); };
    var A, tempo, keyName, track;

    return loadMono(file, prog).then(function (au) {
      prog(0.22, '박자·템포 분석');
      return analyse(au.x, au.sr, prog, opt);
    }).then(function (a) {
      A = a;
      tempo = estimateTempo(A);
      return sleep(8);
    }).then(function () {
      prog(0.62, '멜로디 추적');
      track = trackPitch(A, prog);
      return sleep(8);
    }).then(function () {
      prog(0.78, '조성·코드 분석');
      var total = new Array(12).fill(0), i, k;
      for (i = 0; i < A.chromaNf; i++) for (k = 0; k < 12; k++) total[k] += A.chroma[i * 12 + k];
      keyName = estimateKey(total);

      var spb = tempo.beatDur, e8 = spb / 2, barDur = spb * 4;
      /* 마디 시작 위상(다운비트) 고르기 — 박 중에서 온셋이 가장 강한 자리 */
      var bestPhase = 0, bestPhaseSc = -1;
      for (var ph = 0; ph < 4; ph++) {
        var acc = 0, cntp = 0;
        for (var kk2 = 0; ; kk2++) {
          var tt = tempo.beat0 + (ph + 4 * kk2) * spb;
          if (tt >= A.dur - 0.05) break;
          var idxf = Math.floor(tt * A.sr / A.hop);
          acc += (A.flux[idxf] || 0) + 0.5 * (A.flux[idxf + 1] || 0) + 0.3 * (A.flux[idxf - 1] || 0);
          cntp++;
        }
        if (cntp && acc / cntp > bestPhaseSc) { bestPhaseSc = acc / cntp; bestPhase = ph; }
      }
      var t0 = Math.max(0, tempo.beat0 + bestPhase * spb);
      if (t0 > barDur) t0 = t0 % barDur;
      var nBars = Math.max(4, Math.min(200, Math.floor((A.dur - t0 - 0.25) / barDur)));

      /* 슬롯(16분음표)별 음높이 — 8분·16분음표로 촘촘하게
         (한 마디 = 4박자 = 16분음표 16칸) */
      var e16 = e8 / 2;
      var slots = nBars * 16;
      var sp = new Float32Array(slots), cf = new Float32Array(slots);
      for (var s = 0; s < slots; s++) {
        var ts = t0 + s * e16;
        var f0 = Math.floor((ts + e16 * 0.10) * A.sr / A.hop);
        var f1 = Math.floor((ts + e16 * 0.92) * A.sr / A.hop);
        if (f1 <= f0) f1 = f0 + 1;
        var vals = [], good = 0, cnt = 0;
        for (var fi = Math.max(0, f0); fi < Math.min(A.nf, f1); fi++) {
          cnt++;
          if (A.rms[fi] > 0.008 && track.conf[fi] > 0.34) { vals.push(track.midi[fi]); good++; }
        }
        cf[s] = cnt ? good / cnt : 0;
        if (vals.length) {
          vals.sort(function (a, b) { return a - b; });
          sp[s] = vals[Math.floor(vals.length / 2)];
        } else sp[s] = 0;
      }
      /* 옥타브 튐 보정 */
      for (var so = 1; so < slots - 1; so++) {
        if (!sp[so]) continue;
        var lo = sp[so] - 12, hi = sp[so] + 12;
        if (sp[so - 1] && sp[so + 1] && Math.abs(sp[so - 1] - lo) < 3 && Math.abs(sp[so + 1] - lo) < 3) sp[so] = lo;
        else if (sp[so - 1] && sp[so + 1] && Math.abs(sp[so - 1] - hi) < 3 && Math.abs(sp[so + 1] - hi) < 3) sp[so] = hi;
      }
      /* 짧은 구멍(1~2칸) 메우고 한 칸씩 튀는 값 정리 — 16분음표라 잡음이 많습니다 */
      for (var pass = 0; pass < 4; pass++) {
        for (var s2 = 1; s2 < slots - 1; s2++) {
          if (!sp[s2] && sp[s2 - 1] && sp[s2 + 1] && Math.abs(sp[s2 - 1] - sp[s2 + 1]) < 1.5) sp[s2] = sp[s2 - 1];
        }
        for (var s5 = 1; s5 < slots - 2; s5++) {
          if (!sp[s5] && !sp[s5 + 1] && sp[s5 - 1] && sp[s5 + 2] && Math.abs(sp[s5 - 1] - sp[s5 + 2]) < 1.5) {
            sp[s5] = sp[s5 - 1]; sp[s5 + 1] = sp[s5 - 1];
          }
        }
        for (var s3 = 1; s3 < slots - 1; s3++) {
          if (sp[s3] && sp[s3 - 1] && sp[s3 + 1] && Math.abs(sp[s3 - 1] - sp[s3 + 1]) < 1.5 && Math.abs(sp[s3] - sp[s3 - 1]) >= 3 && cf[s3] < 0.55) sp[s3] = sp[s3 - 1];
        }
      }

      /* 반음·온음(1~2) 흔들림 정리 — 비브라토·글라이드 때문에 한두 칸만 옆 음으로
         튀었다 제자리로 돌아오는 자리는 앞 음에 붙입니다. 실제 음 시작(계속 다른 음)은
         그대로 두므로 노래의 리듬은 뭉개지지 않습니다. */
      for (var fw = 1; fw < slots - 1; fw++) {
        if (!sp[fw] || !sp[fw - 1]) continue;
        var dv = sp[fw] - sp[fw - 1];
        if (Math.abs(dv) >= 0.5 && Math.abs(dv) <= 2.4 && Math.abs(sp[fw + 1] - sp[fw - 1]) <= 0.6) sp[fw] = sp[fw - 1];
      }
      for (var fw2 = 1; fw2 < slots - 2; fw2++) {
        if (!sp[fw2] || !sp[fw2 + 1] || !sp[fw2 - 1] || !sp[fw2 + 2]) continue;
        if (Math.abs(sp[fw2] - sp[fw2 + 1]) < 0.5) continue;                 /* 한 음이 이어지면 다른 규칙 몫 */
        if (Math.abs(sp[fw2] - sp[fw2 - 1]) <= 2.4 && Math.abs(sp[fw2 + 1] - sp[fw2 - 1]) <= 2.4 && Math.abs(sp[fw2 + 2] - sp[fw2 - 1]) <= 0.6) {
          sp[fw2] = sp[fw2 - 1]; sp[fw2 + 1] = sp[fw2 - 1];
        }
      }

      /* 음표 묶기 — 8분음표(1)·16분음표(0.5) 단위, 한 음표는 1박(2)을 넘지 않게 쪼갭니다 */
      var MAX_DUR = 2;                       /* 8분음표 2개 = 1박 */
      var midiAll = [], barsData = [];
      for (var b = 0; b < nBars; b++) {
        var raw = [], cur = null, s0 = b * 16;
        for (var s4 = 0; s4 < 16; s4++) {
          var v = sp[s0 + s4] ? Math.round(sp[s0 + s4]) : 0;
          if (!v) { if (cur) { raw.push(cur); cur = null; } continue; }
          if (cur && Math.round(cur.midi) === v) { cur.dur = r2(cur.dur + 0.5); }
          else { if (cur) raw.push(cur); cur = { e8: r2(s4 * 0.5), dur: 0.5, midi: v, syl: null, extra: [] }; }
        }
        if (cur) raw.push(cur);

        /* 긴 음·박 경계를 넘는 음은 박 단위로 나눕니다(같은 음은 붙임줄로 이어집니다) */
        var notes = [];
        raw.forEach(function (n) {
          var pos = n.e8, rem = n.dur;
          while (rem > 1e-6) {
            var beatEnd = (Math.floor(pos / 2) + 1) * 2;
            var take = r2(Math.min(rem, MAX_DUR, beatEnd - pos));
            if (take <= 0) break;
            notes.push({ e8: r2(pos), dur: take, midi: n.midi, syl: null, extra: [] });
            pos = r2(pos + take); rem = r2(rem - take);
          }
        });
        notes.forEach(function (n) { midiAll.push(n.midi); });
        barsData.push({ bar: b + 1, chord: '', notes: notes });
      }

      /* 음역 접기 — 보컬 한 줄로 보이도록 중앙값 ±1옥타브로 모음 */
      var sortedM = midiAll.slice().sort(function (a, b) { return a - b; });
      var medAll = sortedM.length ? sortedM[Math.floor(sortedM.length / 2)] : 60;
      barsData.forEach(function (bd) {
        bd.notes.forEach(function (n) {
          while (n.midi - medAll > 12) n.midi -= 12;
          while (medAll - n.midi > 12) n.midi += 12;
        });
      });

      /* 코드 */
      var chromaBar = [], bassBar = [];
      for (var b2 = 0; b2 < nBars; b2++) {
        var ts2 = t0 + b2 * barDur;
        var fA = Math.max(0, Math.floor(ts2 * A.sr / A.chromaHop));
        var fB = Math.min(A.chromaNf, Math.floor((ts2 + barDur) * A.sr / A.chromaHop));
        var vec = new Array(12).fill(0), counts = new Array(12).fill(0);
        for (var fi2 = fA; fi2 < fB; fi2++) {
          for (var k2 = 0; k2 < 12; k2++) vec[k2] += A.chroma[fi2 * 12 + k2];
          if (A.bassPc[fi2] >= 0) counts[A.bassPc[fi2]]++;
        }
        chromaBar.push(vec);
        var bi = -1, bc = 0;
        for (var q = 0; q < 12; q++) if (counts[q] > bc) { bc = counts[q]; bi = q; }
        bassBar.push(bi);
      }
      var keyset = keyScale(keyName);
      var prev = null;
      barsData.forEach(function (bd, i) {
        var c = pickChord(chromaBar[i], bassBar[i], prev, keyset);
        bd.chord = (prev && prev.name === c.name) ? c.name : c.name;
        prev = c;
      });
      /* 코드가 너무 자주 바뀌면 2마디 유지 */
      for (var bb = 1; bb < barsData.length - 1; bb++) {
        if (barsData[bb].chord !== barsData[bb - 1].chord && barsData[bb].chord === barsData[bb + 1].chord) barsData[bb - 1].chord = barsData[bb].chord;
      }

      /* 가사 배치 — 줄마다 마디 첫 음에서 시작하고, 그 줄이 쓰는 마디 안에
         시간 길이에 맞춰 글자를 고르게 나눠 답습니다(글자를 버리지 않음) */
      prog(0.9, '가사 음절 배치');
      var lines = syllabify(meta.lyrics);
      var barNotes = barsData.map(function (bd) { return bd.notes; });
      var barCursor = 0;
      var lastAny = null;
      for (var li = 0; li < lines.length; li++) {
        var chars = lines[li].chars.slice();
        if (!chars.length) continue;
        while (barCursor < barNotes.length && !barNotes[barCursor].length) barCursor++;
        if (barCursor >= barNotes.length) {
          /* 곡이 끝나 음표가 모자라면 — 마지막 가사 뒤의 빈 음표부터 차례로, 그래도 남으면 끝 음표에 붙입니다 */
          var flat = [];
          for (var fb = 0; fb < barNotes.length; fb++) flat = flat.concat(barNotes[fb]);
          var startAt = 0;
          for (var fp = flat.length - 1; fp >= 0; fp--) { if (flat[fp].syl) { startAt = fp + 1; break; } }
          for (var q = 0; q < chars.length; q++) {
            var tgt = flat[startAt + q];
            if (tgt && !tgt.syl) tgt.syl = chars[q];
            else if (lastAny) lastAny.extra = (lastAny.extra || []).concat(chars[q]);
          }
          continue;
        }
        /* 이 줄이 들어갈 마디 수 — 앞에서부터 음표를 세어 글자 수를 담을 수 있는 만큼 */
        var take = 0, cum = 0;
        while (barCursor + take < barNotes.length && cum < chars.length) {
          cum += barNotes[barCursor + take].length;
          take++;
        }
        var pool = [];
        for (var bi = 0; bi < take; bi++) pool = pool.concat(barNotes[barCursor + bi]);
        if (!pool.length) continue;
        lastAny = pool[pool.length - 1];

        /* 곡이 짧아 음표가 모자랄 때는 다음 줄 몫을 남겨 두고 이 줄에 나눠 답니다 */
        var notesLeft = 0, charsLeft = 0, lj;
        for (var nb2 = barCursor; nb2 < barNotes.length; nb2++) notesLeft += barNotes[nb2].length;
        for (lj = li; lj < lines.length; lj++) charsLeft += lines[lj].chars.length;
        if (charsLeft > notesLeft) {
          var budget = Math.max(1, Math.floor(notesLeft * chars.length / charsLeft));
          if (budget < pool.length) pool = pool.slice(0, budget);
        }

        /* 마디 첫 음에 첫 글자를 붙이고, 나머지는 그 줄이 쓰는 마디 전체에
           소리 길이에 맞춰 고르게 나눕니다(긴 음표에 글자가 더 많이 붙음) */
        if (chars.length >= pool.length) {
          for (var pi = 0; pi < pool.length; pi++) {
            var st = Math.floor(pi * chars.length / pool.length);
            var en = Math.floor((pi + 1) * chars.length / pool.length);
            var grp = chars.slice(st, Math.max(st + 1, en));
            pool[pi].syl = grp[0] || null;
            pool[pi].extra = grp.slice(1);
          }
        } else {
          pool[0].syl = chars[0];
          var rest = chars.slice(1);
          var totalD = 0, startD = pool[0].dur || 0.5;
          for (var pj = 0; pj < pool.length; pj++) totalD += (pool[pj].dur || 0.5);
          var span = Math.max(0.5, totalD - startD);
          for (var ci = 0; ci < rest.length; ci++) {
            var target = startD + (ci + 0.5) * span / rest.length;
            var acc = startD, pick = pool[pool.length - 1];
            for (var pk = 1; pk < pool.length; pk++) {
              acc += (pool[pk].dur || 0.5);
              if (acc >= target) { pick = pool[pk]; break; }
            }
            if (!pick.syl) pick.syl = rest[ci];
            else pick.extra = (pick.extra || []).concat(rest[ci]);
          }
        }
        barCursor += take;
      }

      /* 한 음표에 글자가 몰리면(긴 음표에 가사가 몇 자씩 붙으면) 뒤에 비어 있는 음표로
         나눠 답니다 — 노래책처럼 1음절 1음표에 가깝게 */
      spillExtras(barsData);

      var sections = buildSections(barsData, chromaBar, nBars);
      var med = medAll;

      prog(0.96, '악보 그리기');
      return {
        id: 'tr_' + Date.now().toString(36),
        title: meta.title || '제목 없는 곡',
        subtitle: '자동 채보 초안 · 브라우저 분석',
        lyricist: meta.lyricist || '',
        composer: meta.composer || '',
        key: keyName,
        bpm: tempo.bpm,
        timeSig: '4/4',
        displayOctave: Math.max(-2, Math.min(2, Math.round((71 - med) / 12))),
        sections: sections,
        bars: barsData,
        source: { kind: 'transcribe', file: meta.fileName || '', analysedAt: new Date().toISOString() },
        createdAt: new Date().toISOString()
      };
    });
  }

  /* 가사가 한 음표에 몰리지 않게 — 비어 있는 뒤 음표로 나눠 답니다 */
  function spillExtras(barsData) {
    var flat = [];
    barsData.forEach(function (bd) { (bd.notes || []).forEach(function (n) { flat.push(n); }); });
    for (var i = 0; i < flat.length; i++) {
      var n = flat[i];
      if (!n.extra || n.extra.length <= 1) continue;
      while (n.extra.length > 1) {
        var target = null;
        for (var j = i + 1; j < flat.length; j++) {
          var m = flat[j];
          if (!m.syl && !(m.extra && m.extra.length)) { target = m; break; }
        }
        if (!target) break;
        target.syl = n.extra.shift();
      }
    }
  }

  function buildSections(barsData, chromaBar, nBars) {    var BLOCK = 8, blocks = [];
    for (var b = 0; b < nBars; b += BLOCK) {
      var notes = 0, vec = new Array(12).fill(0);
      for (var i = b; i < Math.min(nBars, b + BLOCK); i++) {
        notes += barsData[i].notes.length;
        for (var k = 0; k < 12; k++) vec[k] += chromaBar[i][k];
      }
      var norm = Math.sqrt(vec.reduce(function (a, v) { return a + v * v; }, 0)) || 1;
      blocks.push({ from: b + 1, to: Math.min(nBars, b + BLOCK), notes: notes, vec: vec.map(function (v) { return v / norm; }) });
    }
    var groups = [];
    blocks.forEach(function (blk) {
      for (var g = 0; g < groups.length; g++) {
        var sim = 0;
        for (var k = 0; k < 12; k++) sim += blk.vec[k] * groups[g].ref[k];
        if (sim > 0.96) { groups[g].items.push(blk); blk.group = g; return; }
      }
      groups.push({ ref: blk.vec, items: [blk] });
      blk.group = groups.length - 1;
    });
    var chorus = -1, maxLen = 0;
    groups.forEach(function (g, i) { if (g.items.length > maxLen && i > 0) { maxLen = g.items.length; chorus = i; } });
    var verseNo = 0, seen = {}, sections = [];
    blocks.forEach(function (blk, idx) {
      var name;
      if (blk.notes === 0 && idx === 0) name = '전주';
      else if (blk.notes === 0) name = '간주';
      else if (blk.group === chorus && maxLen >= 2) name = '후렴';
      else {
        if (seen[blk.group] === undefined) { verseNo++; seen[blk.group] = verseNo; }
        name = seen[blk.group] + '절';
      }
      var last = sections[sections.length - 1];
      if (last && last.name === name && last.to === blk.from - 1) last.to = blk.to;
      else sections.push({ name: name, from: blk.from, to: blk.to });
    });
    return sections;
  }

  /* ── 음원 없이 가사만으로 빈 악보 ─────────────────────── */
  function blankScore(meta) {
    var lines = syllabify(meta.lyrics);
    var bars = [];
    /* 가사 한 줄 = 한 마디부터 시작. 4글자 이하면 4분음표, 그보다 많으면 8분음표 8칸 */
    lines.forEach(function (ln) {
      var chars = ln.chars;
      var per = chars.length <= 4 ? 4 : 8;
      for (var i = 0; i < chars.length; i += per) {
        var chunk = chars.slice(i, i + per);
        var step = per === 4 ? 2 : 1;                  /* 8분음표 단위 길이 */
        var notes = chunk.map(function (ch, k) {
          return { e8: r2(k * step), dur: step, midi: 60, syl: ch, extra: [] };
        });
        bars.push({ bar: bars.length + 1, chord: ['C', 'Am', 'F', 'G'][bars.length % 4], notes: notes });
      }
    });
    /* 마지막에 빈 마디 하나 — 마디를 눌러 음을 넣어 볼 수 있게 */
    bars.push({ bar: bars.length + 1, chord: 'C', notes: [] });
    var nBars = Math.max(4, bars.length);
    for (var bb = bars.length; bb < nBars; bb++) bars.push({ bar: bb + 1, chord: 'C', notes: [] });
    return {
      id: 'blank_' + Date.now().toString(36),
      title: meta.title || '제목 없는 곡',
      subtitle: '가사로 만든 빈 악보 · 마디를 눌러 음을 넣어 보세요',
      lyricist: meta.lyricist || '', composer: meta.composer || '',
      key: 'C major', bpm: 100, timeSig: '4/4', displayOctave: 0,
      sections: [{ name: '1절', from: 1, to: nBars }],
      bars: bars,
      source: { kind: 'blank' },
      createdAt: new Date().toISOString()
    };
  }

  global.Transcribe = {
    transcribe: transcribe, blankScore: blankScore, loadMono: loadMono,
    _debug: { analyse: analyse, trackPitch: trackPitch, estimateTempo: estimateTempo, estimateKey: estimateKey }
  };
})(window);
