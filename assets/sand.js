/* Sand-particle wordmark: thousands of grains form "ZYNVERIX", scatter under the pointer, then settle back. */
(function () {
  var canvas = document.getElementById("sand");
  if (!canvas) return;
  var ctx = canvas.getContext("2d");
  var WORD = canvas.getAttribute("data-word") || "ZYNVERIX";
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var COLOR = "#CCD0CF"; // one theme colour; brightness buckets only change opacity
  var COLORS = [0.85, 0.7, 0.55, 0.42, 1, 0.3];
  var WEIGHTS = [0.45, 0.3, 0, 0, 0.25, 0];
  var logo = null;
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var W = 0, H = 0, N = 0, size = 1.6;
  var hx, hy, x, y, vx, vy, col; // typed arrays
  var pointer = { x: -9999, y: -9999, active: false };
  var running = false, visible = false, raf = 0;

  function pickColor() {
    var r = Math.random(), a = 0;
    for (var i = 0; i < WEIGHTS.length; i++) { a += WEIGHTS[i]; if (r < a) return i; }
    return 0;
  }

  function build() {
    var rect = canvas.getBoundingClientRect();
    W = Math.max(280, Math.round(rect.width));
    var wordH = Math.round(Math.min(300, Math.max(110, W * 0.2)));
    var logoH = logo ? Math.round(wordH * 1.05) : 0;
    var gapY = logo ? Math.round(wordH * 0.18) : 0;
    H = logoH + gapY + wordH + 20;
    canvas.style.height = H + "px";
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Draw the logo and the word off-screen, then sample their pixels
    var off = document.createElement("canvas"); off.width = W; off.height = H;
    var o = off.getContext("2d");
    if (logo) {
      var lw = logoH * (logo.naturalWidth / logo.naturalHeight);
      o.drawImage(logo, (W - lw) / 2, 10, lw, logoH);
    }
    var fs = wordH * 0.95;
    o.font = "600 " + fs + "px Fredoka, Nunito, \"Varela Round\", system-ui, sans-serif";
    while (o.measureText(WORD).width > W * 0.94 && fs > 20) { fs -= 2; o.font = "600 " + fs + "px Fredoka, Nunito, \"Varela Round\", system-ui, sans-serif"; }
    o.textAlign = "center"; o.textBaseline = "middle"; o.fillStyle = "#fff";
    o.fillText(WORD, W / 2, 10 + logoH + gapY + wordH / 2 + fs * 0.04);
    var logoBottom = logo ? 10 + logoH + 2 : 0;
    var data = o.getImageData(0, 0, W, H).data;

    var target = W < 600 ? 5000 : W < 1000 ? 9000 : 15000;
    var filled = 0;
    for (var i = 3; i < data.length; i += 4 * 3) if (data[i] > 128) filled++;
    var gap = Math.max(1.6, Math.sqrt((filled * 3) / target));
    size = Math.max(1, Math.min(1.8, gap * 0.78));

    var pts = [];
    for (var py = 0; py < H; py += gap) {
      for (var px = 0; px < W; px += gap) {
        var jx = px + (Math.random() - 0.5) * gap * 0.6, jy = py + (Math.random() - 0.5) * gap * 0.6;
        var ix = Math.round(jx), iy = Math.round(jy);
        if (ix < 0 || iy < 0 || ix >= W || iy >= H) continue;
        var di = (iy * W + ix) * 4;
        if (data[di + 3] <= 128) continue;
        if (iy < logoBottom) {
          // Logo: shade grains by the logo's own light and dark areas so its 3D shape shows
          var lum = (data[di] * 0.3 + data[di + 1] * 0.59 + data[di + 2] * 0.11) / 255;
          if (Math.random() > 0.25 + lum * 0.9) continue;
          pts.push(jx, jy, lum > 0.72 ? 4 : lum > 0.55 ? 0 : lum > 0.4 ? 1 : lum > 0.28 ? 2 : lum > 0.18 ? 3 : 5);
        } else pts.push(jx, jy, pickColor());
      }
    }
    N = pts.length / 3;
    hx = new Float32Array(N); hy = new Float32Array(N); x = new Float32Array(N); y = new Float32Array(N);
    vx = new Float32Array(N); vy = new Float32Array(N); col = new Uint8Array(N);
    for (var k = 0; k < N; k++) {
      hx[k] = pts[3 * k]; hy[k] = pts[3 * k + 1]; col[k] = pts[3 * k + 2];
      if (reduce) { x[k] = hx[k]; y[k] = hy[k]; }
      else { x[k] = Math.random() * W; y[k] = H + Math.random() * H * 0.6; } // start as loose sand below, then gather
      vx[k] = 0; vy[k] = 0;
    }
    draw();
  }

  function step() {
    var R = Math.max(60, Math.min(130, W * 0.09)), R2 = R * R;
    var px = pointer.x, py = pointer.y, act = pointer.active;
    for (var i = 0; i < N; i++) {
      var dx = x[i] - px, dy = y[i] - py;
      if (act) {
        var d2 = dx * dx + dy * dy;
        if (d2 < R2 && d2 > 0.01) {
          var d = Math.sqrt(d2), f = (1 - d / R) * 7;
          vx[i] += (dx / d) * f + (Math.random() - 0.5) * 1.2;
          vy[i] += (dy / d) * f + (Math.random() - 0.5) * 1.2;
        }
      }
      vx[i] += (hx[i] - x[i]) * 0.045;
      vy[i] += (hy[i] - y[i]) * 0.045;
      vx[i] *= 0.84; vy[i] *= 0.84;
      x[i] += vx[i]; y[i] += vy[i];
    }
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = COLOR;
    for (var c = 0; c < COLORS.length; c++) {
      ctx.globalAlpha = COLORS[c];
      for (var i = 0; i < N; i++) if (col[i] === c) ctx.fillRect(x[i], y[i], size, size);
    }
    ctx.globalAlpha = 1;
  }

  function loop() {
    if (!running) return;
    step(); draw();
    raf = requestAnimationFrame(loop);
  }
  function start() { if (reduce || running || !visible) return; running = true; raf = requestAnimationFrame(loop); }
  function stop() { running = false; cancelAnimationFrame(raf); }

  function setPointer(cx, cy) {
    var r = canvas.getBoundingClientRect();
    pointer.x = cx - r.left; pointer.y = cy - r.top; pointer.active = true;
  }
  function clearPointer() { pointer.active = false; pointer.x = pointer.y = -9999; }

  canvas.addEventListener("pointermove", function (e) { setPointer(e.clientX, e.clientY); });
  canvas.addEventListener("pointerdown", function (e) { setPointer(e.clientX, e.clientY); });
  canvas.addEventListener("pointerleave", clearPointer);
  canvas.addEventListener("pointerup", function (e) { if (e.pointerType !== "mouse") clearPointer(); });
  canvas.addEventListener("pointercancel", clearPointer);
  canvas.addEventListener("touchmove", function (e) { var t = e.touches[0]; if (t) setPointer(t.clientX, t.clientY); }, { passive: true });
  canvas.addEventListener("touchend", clearPointer);

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (es) { visible = es[0].isIntersecting; visible ? start() : stop(); }, { threshold: 0.05 }).observe(canvas);
  } else { visible = true; }

  var t;
  window.addEventListener("resize", function () {
    clearTimeout(t);
    t = setTimeout(function () { if (Math.round(canvas.getBoundingClientRect().width) !== W) { build(); start(); } }, 200);
  });

  var logoSrc = canvas.getAttribute("data-logo");
  var logoReady = new Promise(function (res) {
    if (!logoSrc) return res();
    var img = new Image();
    img.onload = function () { logo = img; res(); };
    img.onerror = function () { res(); };
    img.src = logoSrc;
  });
  Promise.all([document.fonts && document.fonts.load ? document.fonts.load("600 100px Fredoka").catch(function () {}) : Promise.resolve(), logoReady]).then(function () { build(); start(); });
})();
