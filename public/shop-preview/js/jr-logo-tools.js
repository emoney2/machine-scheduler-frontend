/* JR & Co. logo editor for the builders: the same cleanup the Headcover Studio uses.
   Background removal from the edges, tap to erase a colour, eraser and restore brushes, undo,
   and logo colours moved to thread colours. JRLogoEditor.open(file, { colors, onDone(canvas), onCancel }) */
(function () {
  if (window.JRLogoEditor) return;
  var mk = function (w, h) { var c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; };
  var clone = function (s) { var c = mk(s.width, s.height); c.getContext('2d').drawImage(s, 0, 0); return c; };
  var hexRgb = function (h) { h = String(h).replace('#', ''); if (h.length === 3) h = h.split('').map(function (x) { return x + x; }).join(''); var n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  var rgbHex = function (c) { return '#' + c.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? '0' : '') + v.toString(16); }).join(''); };
  var lin = function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  var lab = function (c) {
    var r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
    var x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047, y = r * 0.2126 + g * 0.7152 + b * 0.0722, z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
    var f = function (t) { return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; };
    var fx = f(x), fy = f(y), fz = f(z); return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  };
  var dE = function (a, b) { var p = lab(a), q = lab(b); return Math.sqrt(Math.pow(p[0] - q[0], 2) + Math.pow(p[1] - q[1], 2) + Math.pow(p[2] - q[2], 2)); };

  function Logo(img) {
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, L = Math.max(w, h), k = L > 1400 ? 1400 / L : (L < 700 ? 900 / L : 1);
    var c = mk(Math.round(w * k), Math.round(h * k)), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
    this.src = c; this.history = []; this.map = []; this.palette = [];
  }
  // background cleanup: flood fill from the edges in the border colour (tol), optionally clearing trapped background too
  Logo.prototype.process = function (tol, inside) {
    var s = this.src, w = s.width, h = s.height, d = s.getContext('2d').getImageData(0, 0, w, h), p = d.data, i, k, x, y;
    var border = [], clear = 0;
    for (x = 0; x < w; x += 2) border.push(x * 4, ((h - 1) * w + x) * 4);
    for (y = 0; y < h; y += 2) border.push(y * w * 4, (y * w + w - 1) * 4);
    border.forEach(function (j) { if (p[j + 3] < 20) clear++; });
    if (clear < border.length * 0.5) {
      var bs = border.filter(function (j) { return p[j + 3] > 200; }).map(function (j) { return [p[j], p[j + 1], p[j + 2]]; });
      var med = function (c) { return bs.map(function (b) { return b[c]; }).sort(function (a, b) { return a - b; })[bs.length >> 1]; };
      var bg = [med(0), med(1), med(2)], t2 = tol * tol;
      var dist2 = function (j) { var a = p[j] - bg[0], b = p[j + 1] - bg[1], c = p[j + 2] - bg[2]; return a * a + b * b + c * c; };
      var mask = new Uint8Array(w * h), st = [];
      for (x = 0; x < w; x++) st.push(x, (h - 1) * w + x);
      for (y = 0; y < h; y++) st.push(y * w, y * w + w - 1);
      while (st.length) {
        k = st.pop(); if (mask[k]) continue; i = k * 4;
        if (p[i + 3] > 20 && dist2(i) > t2) continue;
        mask[k] = 1; x = k % w; y = (k / w) | 0;
        if (x > 0) st.push(k - 1); if (x < w - 1) st.push(k + 1); if (y > 0) st.push(k - w); if (y < h - 1) st.push(k + w);
      }
      if (inside) for (k = 0; k < w * h; k++) if (!mask[k] && dist2(k * 4) < t2 * 0.55) mask[k] = 1;
      for (k = 0; k < w * h; k++) {
        i = k * 4;
        if (mask[k]) { p[i + 3] = 0; continue; }
        x = k % w; y = (k / w) | 0;
        if ((x > 0 && mask[k - 1]) || (x < w - 1 && mask[k + 1]) || (y > 0 && mask[k - w]) || (y < h - 1 && mask[k + w])) {
          var dd = Math.sqrt(dist2(i)), a = Math.min(1, Math.max(0.12, (dd - tol) / (tol * 1.4) + 0.2));
          for (var c = 0; c < 3; c++) p[i + c] = Math.max(0, Math.min(255, (p[i + c] - bg[c] * (1 - a)) / a));
          p[i + 3] = Math.round(p[i + 3] * a);
        }
      }
    }
    var x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) if (p[(y * w + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 <= x0) return false;
    var tmp = mk(w, h); tmp.getContext('2d').putImageData(d, 0, 0);
    var pad = 6, out = mk(x1 - x0 + 1 + pad * 2, y1 - y0 + 1 + pad * 2);
    out.getContext('2d').drawImage(tmp, x0 - pad, y0 - pad, out.width, out.height, 0, 0, out.width, out.height);
    var orig = mk(out.width, out.height); orig.getContext('2d').drawImage(s, x0 - pad, y0 - pad, out.width, out.height, 0, 0, out.width, out.height);
    this.base = out; this.canvas = clone(out); this.orig = orig; this.history = [];
    this.findColors();
    return true;
  };
  Logo.prototype.push = function () { this.history.push(clone(this.canvas)); if (this.history.length > 30) this.history.shift(); };
  // tap: erase every touching pixel close to the tapped colour
  Logo.prototype.eraseAt = function (lx, ly, tol) {
    var c = this.canvas, x = c.getContext('2d'), w = c.width, h = c.height, d = x.getImageData(0, 0, w, h), p = d.data, k0 = ly * w + lx, i0 = k0 * 4;
    if (lx < 0 || ly < 0 || lx >= w || ly >= h || p[i0 + 3] < 10) return false;
    this.push();
    var ref = [p[i0], p[i0 + 1], p[i0 + 2]], t2 = tol * tol, seen = new Uint8Array(w * h), st = [k0];
    while (st.length) {
      var k = st.pop(); if (seen[k]) continue; seen[k] = 1; var i = k * 4;
      if (p[i + 3] < 10) continue;
      var a = p[i] - ref[0], b = p[i + 1] - ref[1], cc = p[i + 2] - ref[2];
      if (a * a + b * b + cc * cc > t2) continue;
      p[i + 3] = 0; var xx = k % w, yy = (k / w) | 0;
      if (xx > 0) st.push(k - 1); if (xx < w - 1) st.push(k + 1); if (yy > 0) st.push(k - w); if (yy < h - 1) st.push(k + w);
    }
    x.putImageData(d, 0, 0); return true;
  };
  Logo.prototype.brush = function (lx, ly, r, restore) {
    var c = this.canvas, x = c.getContext('2d');
    if (!restore) {
      var g = x.createRadialGradient(lx, ly, r * 0.6, lx, ly, r); g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.save(); x.globalCompositeOperation = 'destination-out'; x.fillStyle = g; x.beginPath(); x.arc(lx, ly, r, 0, Math.PI * 2); x.fill(); x.restore(); return;
    }
    if (!this.orig) return;
    var t = mk(r * 2 + 2, r * 2 + 2), tx = t.getContext('2d'), ox = Math.floor(lx - r - 1), oy = Math.floor(ly - r - 1);
    tx.drawImage(this.orig, -ox, -oy); tx.globalCompositeOperation = 'destination-in';
    var g2 = tx.createRadialGradient(lx - ox, ly - oy, r * 0.6, lx - ox, ly - oy, r); g2.addColorStop(0, 'rgba(0,0,0,1)'); g2.addColorStop(1, 'rgba(0,0,0,0)');
    tx.fillStyle = g2; tx.fillRect(0, 0, t.width, t.height); x.drawImage(t, ox, oy);
  };
  Logo.prototype.undo = function () { var h = this.history.pop(); if (!h) return false; this.canvas = h; return true; };
  Logo.prototype.reset = function () { if (!this.base) return; this.canvas = clone(this.base); this.history = []; this.map = []; this.findColors(); };
  // the logo's main colours (k means), kept fixed while erasing so colour picks keep pointing at the same colour
  Logo.prototype.findColors = function () {
    var c = this.canvas, s = Math.min(1, 140 / Math.max(c.width, c.height)), w = Math.max(1, Math.round(c.width * s)), h = Math.max(1, Math.round(c.height * s));
    var t = mk(w, h), x = t.getContext('2d'); x.drawImage(c, 0, 0, w, h);
    var p = x.getImageData(0, 0, w, h).data, px = [], i, j, k;
    for (i = 0; i < p.length; i += 4) if (p[i + 3] > 200) px.push([p[i], p[i + 1], p[i + 2]]);
    if (!px.length) { this.palette = []; return; }
    var K = 6, L = function (q) { return q[0] * 0.3 + q[1] * 0.59 + q[2] * 0.11; };
    px.sort(function (a, b) { return L(a) - L(b); });
    var cent = []; for (k = 0; k < K; k++) cent.push(px[Math.floor(((k + 0.5) / K) * px.length)].slice());
    var asg = new Array(px.length);
    for (var it = 0; it < 10; it++) {
      var sum = []; for (k = 0; k < K; k++) sum.push([0, 0, 0, 0]);
      for (j = 0; j < px.length; j++) {
        var q = px[j], b = 0, bd = 1e9;
        for (k = 0; k < K; k++) { var cc = cent[k], dd = Math.pow(q[0] - cc[0], 2) + Math.pow(q[1] - cc[1], 2) + Math.pow(q[2] - cc[2], 2); if (dd < bd) { bd = dd; b = k; } }
        asg[j] = b; sum[b][0] += q[0]; sum[b][1] += q[1]; sum[b][2] += q[2]; sum[b][3]++;
      }
      cent = cent.map(function (cc, k) { return sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : cc; });
    }
    var cl = cent.map(function (cc, k) { return { rgb: cc, n: asg.filter(function (a) { return a === k; }).length }; }).filter(function (cc) { return cc.n > 0; });
    cl.sort(function (a, b) { return b.n - a.n; });
    var merged = [];
    cl.forEach(function (cc) { var m = merged.filter(function (q) { return dE(q.rgb, cc.rgb) < 14; })[0]; if (m) m.n += cc.n; else merged.push({ rgb: cc.rgb, n: cc.n }); });
    var tot = px.length;
    this.palette = merged.filter(function (cc) { return cc.n / tot > 0.03; }).map(function (cc) { return { rgb: cc.rgb, hex: rgbHex(cc.rgb), share: cc.n / tot }; });
  };
  // the logo with each picked palette colour moved to its new colour (soft, so edges stay clean)
  Logo.prototype.render = function () {
    var src = this.canvas, map = this.map; if (!map.length) return src;
    var pal = this.palette.map(function (c) { return c.rgb; }), delta = pal.map(function () { return [0, 0, 0]; });
    map.forEach(function (m) { var k = m.i, t = hexRgb(m.to); if (pal[k]) delta[k] = [t[0] - pal[k][0], t[1] - pal[k][1], t[2] - pal[k][2]]; });
    var c = clone(src), x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height), p = d.data, K = pal.length, s2 = 2 * 26 * 26;
    for (var i = 0; i < p.length; i += 4) {
      if (!p[i + 3]) continue;
      var ws = 0, dr = 0, dg = 0, db = 0;
      for (var k = 0; k < K; k++) { var q = pal[k], a = p[i] - q[0], b = p[i + 1] - q[1], cc = p[i + 2] - q[2], w = Math.exp(-(a * a + b * b + cc * cc) / s2) + 1e-9; ws += w; dr += w * delta[k][0]; dg += w * delta[k][1]; db += w * delta[k][2]; }
      p[i] += dr / ws; p[i + 1] += dg / ws; p[i + 2] += db / ws;
    }
    x.putImageData(d, 0, 0); return c;
  };
  Logo.prototype.trimmed = function () {
    var c = this.render(), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (var y = 0; y < c.height; y++) for (var x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return c;
    var pad = 4; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(c.width - 1, x1 + pad); y1 = Math.min(c.height - 1, y1 + pad);
    var k = mk(x1 - x0 + 1, y1 - y0 + 1); k.getContext('2d').drawImage(c, -x0, -y0); return k;
  };

  var CSS = [
    '.jle{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:16px;background:rgb(17 17 17/.6);font-family:Montserrat,-apple-system,sans-serif;color:#1c2420}',
    '.jle *{box-sizing:border-box}',
    '.jle__card{width:min(760px,100%);max-height:calc(100dvh - 32px);overflow:auto;background:#fff;border-radius:18px;padding:20px;display:grid;gap:14px}',
    '.jle__top{display:flex;align-items:center;justify-content:space-between;gap:12px}',
    '.jle__title{margin:0;font-size:20px;font-weight:700}',
    '.jle__x{width:40px;height:40px;border:0;background:none;font-size:28px;line-height:1;color:#5f6763;cursor:pointer}',
    '.jle__stage{position:relative;border-radius:12px;overflow:hidden;background-color:#fff;background-image:linear-gradient(45deg,#e9e9e6 25%,transparent 25%),linear-gradient(-45deg,#e9e9e6 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e9e9e6 75%),linear-gradient(-45deg,transparent 75%,#e9e9e6 75%);background-size:20px 20px;background-position:0 0,0 10px,10px -10px,-10px 0;display:grid;place-items:center;min-height:220px;touch-action:none}',
    '.jle__stage canvas{display:block;max-width:100%;max-height:46dvh;cursor:crosshair}',
    '.jle__seg{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;padding:4px;background:#f5f5f2;border-radius:999px}',
    '.jle__seg button{min-height:40px;border:0;border-radius:999px;background:transparent;font:600 13px Montserrat,sans-serif;color:#5f6763;cursor:pointer}',
    '.jle__seg button[aria-pressed="true"]{background:#fff;color:#1c2420;box-shadow:0 1px 3px rgb(0 0 0/.12)}',
    '.jle__hint{margin:0;font-size:13px;color:#5f6763;line-height:1.4}',
    '.jle__row{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px}',
    '.jle__sl{display:flex;align-items:center;gap:10px;font:600 13px Montserrat,sans-serif;flex:1 1 220px}',
    '.jle__sl input{flex:1;accent-color:#1c2420}',
    '.jle__chk{display:flex;align-items:center;gap:8px;font:600 13px Montserrat,sans-serif;cursor:pointer}',
    '.jle__chk input{width:18px;height:18px;accent-color:#1c2420}',
    '.jle__btn{min-height:44px;padding:0 18px;border-radius:999px;border:1.5px solid #111;background:#fff;color:#111;font:600 14px Montserrat,sans-serif;cursor:pointer}',
    '.jle__btn:disabled{opacity:.4;cursor:default}',
    '.jle__btn--main{background:#111;color:#fff}',
    '.jle__h{margin:0;font-size:14px;font-weight:600}',
    '.jle__pal{display:flex;flex-wrap:wrap;gap:12px}',
    '.jle__pc{display:grid;justify-items:center;gap:4px;border:0;background:none;padding:0;cursor:pointer;font:500 11px Montserrat,sans-serif;color:#5f6763}',
    '.jle__pc span{width:40px;height:40px;border-radius:50%;box-shadow:inset 0 0 0 1px rgb(0 0 0/.15);position:relative}',
    '.jle__pc[aria-pressed="true"] span{box-shadow:inset 0 0 0 1px rgb(0 0 0/.15),0 0 0 3px #fff,0 0 0 5px #1c2420}',
    '.jle__pc i{position:absolute;right:-4px;bottom:-4px;width:18px;height:18px;border-radius:50%;border:2px solid #fff}',
    '.jle__sw{display:flex;flex-wrap:wrap;gap:8px}',
    '.jle__sw button{width:34px;height:34px;border-radius:50%;border:0;cursor:pointer;box-shadow:inset 0 0 0 1px rgb(0 0 0/.15)}',
    '.jle__sw button[aria-pressed="true"]{box-shadow:inset 0 0 0 1px rgb(0 0 0/.15),0 0 0 3px #fff,0 0 0 5px #1c2420}',
    '.jle__foot{display:flex;justify-content:flex-end;gap:10px;position:sticky;bottom:-20px;background:#fff;padding:12px 0 4px}',
    '.jle button:focus-visible,.jle input:focus-visible{outline:2px solid #1c2420;outline-offset:3px}'
  ].join('');

  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

  function open(source, opts) {
    opts = opts || {};
    var colors = opts.colors || [];
    if (!document.getElementById('jle-css')) { var st = document.createElement('style'); st.id = 'jle-css'; st.textContent = CSS; document.head.appendChild(st); }
    var read = new Promise(function (res, rej) {
      if (source instanceof HTMLCanvasElement || source instanceof HTMLImageElement) return res(source);
      var u = URL.createObjectURL(source), im = new Image();
      im.onload = function () { URL.revokeObjectURL(u); res(im); }; im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('read')); }; im.src = u;
    });
    return read.then(function (img) {
      var L = new Logo(img), tol = 42, inside = false, tool = 'tap', size = 18, picking = -1;
      if (!L.process(tol, inside)) { L.base = clone(L.src); L.canvas = clone(L.src); L.orig = clone(L.src); L.findColors(); }
      var root = el('div', 'jle'); root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Edit your logo');
      var card = el('div', 'jle__card'); root.appendChild(card);
      var top = el('div', 'jle__top', '<h2 class="jle__title">Edit your logo</h2>'); var x = el('button', 'jle__x', '&times;'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); top.appendChild(x); card.appendChild(top);
      var stage = el('div', 'jle__stage'), cv = document.createElement('canvas'); stage.appendChild(cv); card.appendChild(stage);
      var seg = el('div', 'jle__seg'); [['tap', 'Tap to erase'], ['erase', 'Eraser'], ['restore', 'Bring back']].forEach(function (t) { var b = el('button', null, t[1]); b.type = 'button'; b.dataset.t = t[0]; seg.appendChild(b); }); card.appendChild(seg);
      var hint = el('p', 'jle__hint'); card.appendChild(hint);
      var row1 = el('div', 'jle__row');
      var bsl = el('label', 'jle__sl', 'Brush <input type="range" min="4" max="60" step="1">'); var bIn = bsl.querySelector('input'); bIn.value = size;
      var csl = el('label', 'jle__sl', 'Background cleanup <input type="range" min="8" max="110" step="1">'); var cIn = csl.querySelector('input'); cIn.value = tol;
      var chk = el('label', 'jle__chk', '<input type="checkbox"> Clear inside letters'); var chIn = chk.querySelector('input');
      row1.appendChild(csl); row1.appendChild(chk); row1.appendChild(bsl); card.appendChild(row1);
      var row2 = el('div', 'jle__row'); var undo = el('button', 'jle__btn', 'Undo'); undo.type = 'button'; var reset = el('button', 'jle__btn', 'Start over'); reset.type = 'button'; row2.appendChild(undo); row2.appendChild(reset); card.appendChild(row2);
      var palH = el('p', 'jle__h', 'Logo colors'), palHint = el('p', 'jle__hint', 'Tap a color in your logo, then pick the thread color it should be.'), pal = el('div', 'jle__pal'), sw = el('div', 'jle__sw'); sw.hidden = true;
      card.appendChild(palH); card.appendChild(palHint); card.appendChild(pal); card.appendChild(sw);
      var foot = el('div', 'jle__foot'); var cancel = el('button', 'jle__btn', 'Cancel'); cancel.type = 'button'; var done = el('button', 'jle__btn jle__btn--main', 'Use this logo'); done.type = 'button'; foot.appendChild(cancel); foot.appendChild(done); card.appendChild(foot);
      document.body.appendChild(root);
      var prevOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden';

      function draw() { var r = L.render(); cv.width = r.width; cv.height = r.height; cv.getContext('2d').drawImage(r, 0, 0); undo.disabled = !L.history.length; }
      function setTool(t) { tool = t; seg.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.t === t)); }); bsl.style.display = t === 'tap' ? 'none' : ''; hint.textContent = t === 'tap' ? 'Tap any leftover background and every touching pixel of that color disappears.' : (t === 'erase' ? 'Paint over anything you want gone, like taglines, marks or specks.' : 'Paint to bring back anything the cleanup took away.'); }
      function drawPal() {
        pal.innerHTML = '';
        L.palette.forEach(function (c, i) {
          var m = L.map.filter(function (q) { return q.i === i; })[0];
          var b = el('button', 'jle__pc'); b.type = 'button'; b.setAttribute('aria-pressed', String(picking === i)); b.setAttribute('aria-label', 'Change this logo color');
          var dot = el('span'); dot.style.background = c.hex; if (m) { var tag = el('i'); tag.style.background = m.to; dot.appendChild(tag); }
          b.appendChild(dot); b.appendChild(document.createTextNode(m ? m.name : 'Original'));
          b.addEventListener('click', function () { picking = picking === i ? -1 : i; drawPal(); drawSw(); });
          pal.appendChild(b);
        });
        palH.hidden = palHint.hidden = !L.palette.length;
      }
      function drawSw() {
        sw.innerHTML = ''; sw.hidden = picking < 0; if (picking < 0) return;
        var cur = L.map.filter(function (q) { return q.i === picking; })[0];
        var o = el('button'); o.type = 'button'; o.title = 'Original color'; o.setAttribute('aria-label', 'Original color'); o.style.background = L.palette[picking].hex; o.setAttribute('aria-pressed', String(!cur));
        o.addEventListener('click', function () { L.map = L.map.filter(function (q) { return q.i !== picking; }); draw(); drawPal(); drawSw(); }); sw.appendChild(o);
        colors.forEach(function (c) {
          var b = el('button'); b.type = 'button'; b.title = c.name; b.setAttribute('aria-label', c.name); b.style.background = c.hex; b.setAttribute('aria-pressed', String(!!cur && cur.to === c.hex));
          b.addEventListener('click', function () { L.map = L.map.filter(function (q) { return q.i !== picking; }); L.map.push({ i: picking, to: c.hex, name: c.name }); draw(); drawPal(); drawSw(); });
          sw.appendChild(b);
        });
      }
      function toLogo(e) { var r = cv.getBoundingClientRect(); return { x: Math.round((e.clientX - r.left) * cv.width / r.width), y: Math.round((e.clientY - r.top) * cv.height / r.height), k: cv.width / r.width }; }
      var painting = false;
      cv.addEventListener('pointerdown', function (e) {
        e.preventDefault(); var p = toLogo(e);
        if (tool === 'tap') { if (L.eraseAt(p.x, p.y, tol)) draw(); return; }
        painting = true; cv.setPointerCapture(e.pointerId); L.push(); L.brush(p.x, p.y, size * p.k, tool === 'restore'); draw();
      });
      cv.addEventListener('pointermove', function (e) { if (!painting) return; var p = toLogo(e); L.brush(p.x, p.y, size * p.k, tool === 'restore'); draw(); });
      var stop = function () { painting = false; };
      cv.addEventListener('pointerup', stop); cv.addEventListener('pointercancel', stop);
      seg.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) setTool(b.dataset.t); });
      bIn.addEventListener('input', function () { size = +bIn.value; });
      var reprocess = function () { tol = +cIn.value; inside = chIn.checked; var keep = L.map; if (L.process(tol, inside)) { L.map = keep.filter(function (q) { return q.i < L.palette.length; }); draw(); drawPal(); drawSw(); } };
      var t0 = null; cIn.addEventListener('input', function () { clearTimeout(t0); t0 = setTimeout(reprocess, 120); });
      chIn.addEventListener('change', reprocess);
      undo.addEventListener('click', function () { if (L.undo()) draw(); });
      reset.addEventListener('click', function () { cIn.value = 42; chIn.checked = false; tol = 42; inside = false; L.process(tol, inside); L.map = []; picking = -1; draw(); drawPal(); drawSw(); });
      function close() { document.body.style.overflow = prevOverflow; root.remove(); document.removeEventListener('keydown', key); }
      function key(e) { if (e.key === 'Escape') { close(); if (opts.onCancel) opts.onCancel(); } }
      document.addEventListener('keydown', key);
      x.addEventListener('click', function () { close(); if (opts.onCancel) opts.onCancel(); });
      cancel.addEventListener('click', function () { close(); if (opts.onCancel) opts.onCancel(); });
      done.addEventListener('click', function () { var out = L.trimmed(); close(); if (opts.onDone) opts.onDone(out, L.map.map(function (m) { return { from: L.palette[m.i].hex, to: m.to, name: m.name }; })); });
      setTool('tap'); draw(); drawPal(); drawSw();
      done.focus();
    });
  }
  window.JRLogoEditor = { open: open };
})();
