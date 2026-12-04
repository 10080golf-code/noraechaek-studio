/* 노래책 스튜디오 — 실제 PDF 파일 만들기 (NoraePdf)
   ─────────────────────────────────────────────────────────────
   외부 라이브러리(CDN) 없이 브라우저 안에서만 동작합니다.
   1) 인쇄용 페이지(#printRoot .print-page)의 SVG를 그대로 복제해
      인쇄 스타일을 SVG 안에 넣고(자립형 SVG), 고해상도(기본 300dpi) 캔버스에 그립니다.
   2) 캔버스 그림을 JPEG로 만들어, A4 PDF(여백 12mm)에 페이지마다 한 장씩 넣습니다.
   3) Blob → <a download> 로 <곡제목>_악보.pdf 파일을 바로 내려받습니다.

   PDF 쓰기는 직접 합니다(이미지 한 장짜리 페이지 = DCTDecode XObject).
   서버·CDN·폰트 파일이 없어도, 인터넷이 끊겨도 동작합니다.
*/
(function (global) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  var PAGE_MM_W = 186;          /* 인쇄 페이지 크기(@page A4 - 12mm 여백) */
  var PAGE_MM_H = 273;
  var MARGIN_MM = 12;           /* PDF 쪽 여백 */
  var PT_PER_MM = 72 / 25.4;
  var A4_W = 210 * PT_PER_MM;   /* 595.28 pt */
  var A4_H = 297 * PT_PER_MM;   /* 841.89 pt */

  /* 인쇄 스타일(styles.css의 @media print 규칙)을 SVG 안으로 옮긴 것.
     'px' 값은 페이지 폭에 따라 달라지므로 악보 기준 단위로 바꿔 둡니다. */
  var INK = '#1d1a15';
  var SANS = '"Noto Sans CJK KR","Noto Sans KR","Apple SD Gothic Neo","Malgun Gothic",sans-serif';
  var SERIF = '"Noto Serif CJK KR","Noto Serif KR","Nanum Myeongjo",serif';

  function printCss() {
    return [
      'svg{color:' + INK + '}',
      'text{font-family:' + SERIF + ';fill:' + INK + '}',
      '.barhl{display:none}',
      '.songtitle{font-family:' + SERIF + ';font-weight:800;fill:#211d16}',
      '.songmeta{font-family:' + SANS + ';fill:#4a4437}',
      '.chord{fill:#ad3b2c;font-family:' + SANS + ';font-weight:800}',
      '.lyric{fill:' + INK + ';font-family:' + SANS + ';font-weight:500}',
      '.barno{fill:#9a9080;font-family:' + SANS + ';font-weight:600}',
      '.sectionlabel{fill:#1c3b5a;font-family:' + SANS + ';font-weight:800}',
      '.solfege{fill:#4a4336;font-family:' + SANS + ';font-weight:700;paint-order:stroke;stroke:#fff;stroke-linejoin:round;stroke-width:5}',
      '.nh,.rest,.acc,.clef,.timesig,.keysig,.dot,.flag{fill:' + INK + ';stroke:none}',
      '.ledger,.stem,.staff line,.barl{stroke:' + INK + ';fill:none}',
      '.barlend{stroke:' + INK + ';fill:none;stroke-width:7.2}',
      '.tie{fill:none;stroke:' + INK + '}',
      '.beam{fill:' + INK + ';stroke:none}'
    ].join('\n');
  }

  /* ── 페이지 SVG → 자립형 SVG 문자열 ───────────────────────── */
  function standaloneSvg(svgEl, pxW, pxH) {
    var vb = (svgEl.getAttribute('viewBox') || '').split(/\s+/).map(parseFloat);
    var vbW = vb[2] || pxW, vbH = vb[3] || pxH;

    var clone = svgEl.cloneNode(true);
    clone.setAttribute('xmlns', NS);
    clone.setAttribute('version', '1.1');
    clone.setAttribute('width', pxW);
    clone.setAttribute('height', pxH);
    clone.setAttribute('viewBox', '0 0 ' + vbW + ' ' + vbH);
    clone.setAttribute('preserveAspectRatio', 'xMidYMin meet');
    clone.removeAttribute('style');

    /* 종이 바탕(흰색) — 투명하면 JPEG에서 검게 나옵니다 */
    var bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('x', 0);
    bg.setAttribute('y', 0);
    bg.setAttribute('width', vbW);
    bg.setAttribute('height', vbH);
    bg.setAttribute('fill', '#ffffff');
    clone.insertBefore(bg, clone.firstChild);

    var style = document.createElementNS(NS, 'style');
    style.setAttribute('type', 'text/css');
    style.textContent = printCss();
    clone.insertBefore(style, clone.firstChild);

    return new XMLSerializer().serializeToString(clone);
  }

  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('SVG를 그림으로 바꾸지 못했어요')); };
      img.src = url;
    });
  }

  function dataUrl(str) {
    /* data: URL은 file:// 에서도 캔버스를 오염시키지 않습니다 */
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(str);
  }

  function toBytes(canvas, quality) {
    var url = canvas.toDataURL('image/jpeg', quality);
    var b64 = url.slice(url.indexOf(',') + 1);
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /* 악보는 가는 오선·작은 글자가 많아 JPEG로는 번집니다.
     흰 종이 위 그림이므로 RGB 원본을 Flate(zlib)로 무손실 압축해 넣습니다.
     (CompressionStream이 없는 브라우저에서는 JPEG로 대신합니다.) */
  function canFlate() {
    return typeof CompressionStream === 'function' && typeof Blob === 'function' && typeof Response === 'function';
  }

  function rgbBytes(canvas) {
    var c2 = canvas.getContext('2d', { willReadFrequently: true });
    var d = c2.getImageData(0, 0, canvas.width, canvas.height).data;
    var n = d.length / 4;
    var out = new Uint8Array(n * 3);
    for (var i = 0, j = 0; i < d.length; i += 4) {
      out[j++] = d[i]; out[j++] = d[i + 1]; out[j++] = d[i + 2];
    }
    return out;
  }

  function deflateBytes(bytes) {
    var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
  }

  function encodeCanvas(canvas, opt) {
    opt = opt || {};
    if (canFlate()) {
      try {
        return deflateBytes(rgbBytes(canvas)).then(function (z) {
          return { w: canvas.width, h: canvas.height, filter: 'FlateDecode', bytes: z };
        }).catch(function (e) {
          console.warn('Flate 압축 실패 → JPEG', e);
          return { w: canvas.width, h: canvas.height, filter: 'DCTDecode', bytes: toBytes(canvas, opt.quality || 0.92) };
        });
      } catch (e) {
        console.warn('Flate 준비 실패 → JPEG', e);
      }
    }
    return Promise.resolve({ w: canvas.width, h: canvas.height, filter: 'DCTDecode', bytes: toBytes(canvas, opt.quality || 0.92) });
  }

  /* ── PDF 쓰기 ─────────────────────────────────────────────── */
  function enc(str) { return new TextEncoder().encode(str); }

  function pdfHexText(str) {
    /* PDF 문자열: UTF-16BE(BOM 포함) 16진 표기 — 한글 제목도 그대로 */
    var s = '\uFEFF' + str;
    var hex = '';
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i).toString(16).toUpperCase();
      hex += ('0000' + c).slice(-4);
    }
    return '<' + hex + '>';
  }

  function buildPdf(images, meta) {
    meta = meta || {};
    var parts = [], length = 0, offsets = [];
    function put(x) {
      var b = (typeof x === 'string') ? enc(x) : x;
      parts.push(b);
      length += b.length;
    }
    function objAt(n) { offsets[n] = length; put(n + ' 0 obj\n'); }

    var iw = (PAGE_MM_W) * PT_PER_MM;             /* 527.24 pt */
    var ih = (PAGE_MM_H) * PT_PER_MM;             /* 773.86 pt */
    var mx = MARGIN_MM * PT_PER_MM;
    var my = MARGIN_MM * PT_PER_MM;

    /* header (binary comment) */
    put(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x34, 0x0A]));
    put(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));

    var n = images.length;
    var pageObj = [], firstPage = 4;
    for (var k = 0; k < n; k++) pageObj.push(firstPage + k * 3);

    objAt(1);
    put('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    objAt(2);
    put('<< /Type /Pages /Count ' + n + ' /Kids [' + pageObj.map(function (o) { return o + ' 0 R'; }).join(' ') + '] >>\nendobj\n');

    objAt(3);
    put('<< /Title ' + pdfHexText(meta.title || '노래책 악보') +
        ' /Author ' + pdfHexText(meta.author || '노래책 스튜디오') +
        ' /Creator (Noraechaek Studio) /Producer (Noraechaek Studio) >>\nendobj\n');

    images.forEach(function (img, idx) {
      var po = pageObj[idx], co = po + 1, io = po + 2;

      objAt(po);
      put('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + fmt(A4_W) + ' ' + fmt(A4_H) + ']' +
          ' /Resources << /ProcSet [/PDF /ImageC] /XObject << /Im0 ' + io + ' 0 R >> >>' +
          ' /Contents ' + co + ' 0 R >>\nendobj\n');

      var content = 'q\n' + fmt(iw) + ' 0 0 ' + fmt(ih) + ' ' + fmt(mx) + ' ' + fmt(my) + ' cm\n/Im0 Do\nQ\n';
      var cbytes = enc(content);
      objAt(co);
      put('<< /Length ' + cbytes.length + ' >>\nstream\n');
      put(cbytes);
      put('\nendstream\nendobj\n');

      objAt(io);
      put('<< /Type /XObject /Subtype /Image /Width ' + img.w + ' /Height ' + img.h +
          ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /' + (img.filter || 'DCTDecode') +
          ' /Length ' + img.bytes.length + ' >>\nstream\n');
      put(img.bytes);
      put('\nendstream\nendobj\n');
    });

    var xrefAt = length;
    var count = firstPage + n * 3;
    put('xref\n0 ' + count + '\n');
    put('0000000000 65535 f \n');
    for (var o = 1; o < count; o++) {
      var off = offsets[o] || 0;
      put(('0000000000' + off).slice(-10) + ' 00000 n \n');
    }
    put('trailer\n<< /Size ' + count + ' /Root 1 0 R /Info 3 0 R >>\n');
    put('startxref\n' + xrefAt + '\n%%EOF\n');

    var all = new Uint8Array(length), at = 0;
    parts.forEach(function (b) { all.set(b, at); at += b.length; });
    return new Blob([all], { type: 'application/pdf' });
  }

  function fmt(v) { return (Math.round(v * 100) / 100).toString(); }

  /* ── 파일 이름 ────────────────────────────────────────────── */
  function safeName(title) {
    var t = String(title || '악보').replace(/[\\/:*?"<>|\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) t = '악보';
    return t.slice(0, 60) + '_악보.pdf';
  }

  function saveBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 8000);
  }

  /* ── 페이지 → JPEG ────────────────────────────────────────── */
  function renderPages(root, opt) {
    opt = opt || {};
    var pages = [].slice.call(root.querySelectorAll('.print-page'));
    if (!pages.length) return Promise.reject(new Error('인쇄 페이지가 없어요'));

    var dpi = opt.dpi || 300;
    var pxW = Math.round(PAGE_MM_W / 25.4 * dpi);
    var pxH = Math.round(PAGE_MM_H / 25.4 * dpi);
    var quality = opt.quality || 0.9;

    var canvas = document.createElement('canvas');
    canvas.width = pxW;
    canvas.height = pxH;
    var ctx = canvas.getContext('2d');
    if (!ctx) return Promise.reject(new Error('캔버스를 쓸 수 없어요'));

    var out = [];
    var chain = Promise.resolve();

    pages.forEach(function (page, idx) {
      chain = chain.then(function () {
        var svg = page.querySelector('svg');
        if (!svg) throw new Error('악보 그림이 없어요');
        var str = standaloneSvg(svg, pxW, pxH);
        return loadImage(dataUrl(str)).then(function (img) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, pxW, pxH);
          if (ctx.imageSmoothingQuality) ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, pxW, pxH);
          return encodeCanvas(canvas, { quality: quality }).then(function (enc) {
            out.push(enc);
            if (opt.onPage) { try { opt.onPage(idx + 1, pages.length); } catch (e) { } }
          });
        });
      });
    });

    return chain.then(function () { return out; });
  }

  /* ── 공개 API ─────────────────────────────────────────────── */
  function makeBlob(root, opt) {
    opt = opt || {};
    function attempt(dpi) {
      return renderPages(root, {
        dpi: dpi, quality: opt.quality, onPage: opt.onPage
      }).then(function (imgs) {
        return buildPdf(imgs, { title: opt.title || '노래책 악보', author: opt.author || '' });
      });
    }
    return attempt(opt.dpi || 300).catch(function (err) {
      /* 캔버스 한도·메모리 문제면 해상도를 낮춰 한 번 더 */
      console.warn('PDF 300dpi 실패 → 200dpi 재시도', err);
      return attempt(200);
    });
  }

  function download(root, opt) {
    opt = opt || {};
    return makeBlob(root, opt).then(function (blob) {
      var name = safeName(opt.title);
      saveBlob(blob, name);
      return { blob: blob, name: name };
    });
  }

  global.NoraePdf = {
    download: download,
    makeBlob: makeBlob,
    buildPdf: buildPdf,
    renderPages: renderPages,
    safeName: safeName,
    pageSize: { w: PAGE_MM_W, h: PAGE_MM_H }
  };
})(window);
