/* Data sphere figure (#datasphere), no dependencies. Four neck-camera clips appear as cards, each card opens into a
   sphere of clips of one kind of motion, and the four spheres then merge into one slowly rotating sphere beside a
   legend. Drag to spin; hover (or tap) a legend row to pick one motion out of the dataset. Click (or tap) a tile to
   play its clip enlarged; the sphere stops while the clip plays. WebGL, one draw call per frame: every tile samples one
   cell of a looping mosaic video or of the card video. Without WebGL the same quads are drawn on a 2D canvas.
   ?static or prefers-reduced-motion shows the merged end state without motion.
   Host page: <link rel="stylesheet" href="datasphere.css"> <div class="datasphere" id="datasphere" data-assets="assets/datasphere/"></div>
   <script src="datasphere.js" defer></script>; colours come from the --ds-* custom properties in datasphere.css. */
(() => {
  "use strict";
  const root = document.getElementById("datasphere");
  if (!root) return;

  /* ------------------------------------------------------------ content: edit the text and numbers here */
  // hours: optional (a number shown after the description); none per motion here
  const SOURCES = [
    { key: "search", title: "Search", info: "Turning to find an object" },
    { key: "walk", title: "Walking", info: "Walking across the room" },
    { key: "manipulate", title: "Pick and place", info: "Grasping and releasing objects" },
    { key: "squat", title: "Squatting", info: "Crouching to reach low places" },
  ];
  const LEGEND_TITLE = "Our dataset";
  const LEGEND_NOTE = "60 hours · 38 tasks · 2,167 episodes";

  /* ------------------------------------------------------------ constants */
  const DIR = (root.dataset.assets || "assets/datasphere/").replace(/\/?$/, "/");
  const Q = location.search;
  const STATIC = /[?&]static\b/.test(Q), CAPTURE = /[?&]capture\b/.test(Q);
  const REDUCE = !CAPTURE && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const NS = SOURCES.length, GRID = 8, CELLS = GRID * GRID, PER = CELLS + 1, NM = NS * PER;   // tiles: card clip + 64 cells
  const HERO = NS, NTEX = NS + 1, HERO_COLS = 2, HERO_ROWS = 2, CARD_H = 376 / 672;   // cards: the full neck frame                               // texture NS = card grid
  // timeline in seconds from the moment the figure is half in view
  const TL = { card: 0.1, cardStep: 0.12, cardDur: 0.9, open: 3.0, openStep: 0.26, openDur: 2.2, hours: 3.5,
               merge: 8.7, mergeDur: 3.0, legend: 11.0, end: 12.0 };
  const FINAL = TL.end + 6;                    // the still frame of ?static / reduced motion
  const TILT = -0.32, SPIN = [0.25, -0.22, 0.24, -0.23, 0.21], SPIN_M = 0.11, RAMP = 1.2, FILL = 0.955;

  /* ------------------------------------------------------------ DOM */
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const hoursHtml = (s) => (s.hours ? `<b>${esc(s.hours)}<small>h</small></b>` : "");
  root.innerHTML =
    `<canvas class="ds-canvas" aria-hidden="true"></canvas>` +
    SOURCES.map((s, k) => `<div class="ds-label" data-k="${k}" aria-hidden="true"><div class="ds-title">${esc(s.title)}</div>` +
      `<div class="ds-swap"><div class="ds-info">${esc(s.info)}</div><div class="ds-hours">${hoursHtml(s)}` +
      (s.note ? `<span class="ds-note">${esc(s.note)}</span>` : "") + `</div></div></div>`).join("") +
    `<div class="ds-legend"><div class="ds-legend-title">${esc(LEGEND_TITLE)}</div>` +
    (LEGEND_NOTE ? `<div class="ds-legend-note">${esc(LEGEND_NOTE)}</div>` : "") +
    SOURCES.map((s, k) => `<div class="ds-row" data-k="${k}"><span class="ds-name">${esc(s.title)}</span>${hoursHtml(s)}` +
      (s.note || !s.hours ? `<small class="ds-sub">${esc(s.note || s.info)}</small>` : "") + `</div>`).join("") + `</div>` +
    `<button class="ds-replay" type="button">${REDUCE && !STATIC ? "▶ Play animation" : "↻ Replay"}</button>` +
    `<div class="ds-videos" aria-hidden="true"></div>` +
    `<div class="ds-player" hidden><div class="ds-pmedia" role="dialog" aria-modal="true" aria-label="Clip">` +
    `<canvas class="ds-pposter"></canvas><video class="ds-pvideo" muted playsinline preload="auto"></video>` +
    `<div class="ds-pbar"></div><button class="ds-pclose" type="button" aria-label="Close">×</button></div>` +
    `<div class="ds-pcap"></div></div>`;
  if (!root.getAttribute("aria-label")) {
    root.setAttribute("role", "img");
    root.setAttribute("aria-label", `${LEGEND_TITLE} (${LEGEND_NOTE}): neck-camera clips of ` + SOURCES.map((s) => s.title.toLowerCase()).join(", ") + ", merged into one sphere");
  }
  const $ = (s) => root.querySelector(s);
  let canvas = $(".ds-canvas");                      // replaced by a fresh one if WebGL is lost (to2D)
  const legend = $(".ds-legend"), replayBtn = $(".ds-replay"), vbox = $(".ds-videos");
  const labels = Array.from(root.querySelectorAll(".ds-label"));
  const infos = labels.map((el) => el.querySelector(".ds-info")), hrs = labels.map((el) => el.querySelector(".ds-hours"));
  const rows = Array.from(root.querySelectorAll(".ds-row"));
  if (CAPTURE) root.classList.add("ds-capture");
  if (STATIC) root.classList.add("ds-static");

  /* ------------------------------------------------------------ math */
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const mix = (a, b, e) => a + (b - a) * e;
  const inOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const out3 = (x) => 1 - Math.pow(1 - x, 3);
  const outBack = (x) => 1 + 2.35 * Math.pow(x - 1, 3) + 1.35 * Math.pow(x - 1, 2);
  const ramp = (t, t0, dur) => clamp01((t - t0) / dur);
  const rnd = ((a) => () => {           // mulberry32, fixed seed: the same layout on every load
    a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  })(20261111);
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  // a tile at unit point p (screen axes: x right, y down, z toward the viewer): u = texture right along the latitude,
  // v = texture down along the meridian, w x h = angular size
  function tileAt(p, w, h) {
    const c = cross(p, [0, -1, 0]), u = Math.hypot(c[0], c[1], c[2]) < 1e-6 ? [1, 0, 0] : unit(c);
    return { p, u, v: cross(p, u), w, h };
  }
  // n near-square tiles on a unit sphere: one on each pole, the rest in latitude rings whose tile counts follow the ring
  // circumference (largest-remainder rounding), each ring rotated by a golden-ratio step so seams do not line up
  function sphereTiles(n) {
    const nr = Math.max(2, Math.round(Math.sqrt((n * Math.PI) / 4))), step = Math.PI / nr, lat = [];
    for (let j = 1; j < nr; j++) lat.push(-Math.PI / 2 + j * step);
    const share = lat.map(Math.cos), tot = share.reduce((a, b) => a + b, 0), m = n - 2;
    const cnt = share.map((x) => Math.floor((x / tot) * m));
    const left = m - cnt.reduce((a, b) => a + b, 0);
    share.map((x, j) => [(x / tot) * m - cnt[j], j]).sort((a, b) => b[0] - a[0]).slice(0, left).forEach(([, j]) => { cnt[j]++; });
    const out = [tileAt([0, -1, 0], step, step), tileAt([0, 1, 0], step, step)];
    lat.forEach((la, j) => {
      const r = Math.cos(la), w = Math.min(1.15 * step, Math.max(0.85 * step, (2 * Math.PI * r) / cnt[j]));
      for (let i = 0; i < cnt[j]; i++) {
        const a = ((i + 0.618 * j) / cnt[j]) * 2 * Math.PI;
        out.push(tileAt([r * Math.sin(a), Math.sin(la), r * Math.cos(a)], w, step));
      }
    });
    return out;
  }
  const cT = Math.cos(TILT), sT = Math.sin(TILT);
  // spin about the sphere's own y axis by (c, s), then tilt the top toward the viewer
  function turn(v, c, s, o) {
    const x = v[0] * c + v[2] * s, z = -v[0] * s + v[2] * c, y = v[1];
    o[0] = x; o[1] = y * cT - z * sT; o[2] = y * sT + z * cT; return o;
  }

  /* ------------------------------------------------------------ tiles (fixed seed) */
  const front = unit([0, Math.sin(TILT), Math.cos(TILT)]);     // the local point the tilt brings to the front
  const balls = SOURCES.map(() => {
    const pts = sphereTiles(PER);
    let hero = 0;
    pts.forEach((f, i) => { if (dot(f.p, front) > dot(pts[hero].p, front)) hero = i; });
    const cells = shuffle(Array.from({ length: CELLS }, (_, i) => i));
    const tiles = [{ f: pts[hero], cell: -1 }];
    pts.forEach((f, i) => { if (i !== hero) tiles.push({ f, cell: cells.pop() }); });
    for (const t of tiles) {
      t.bloom = 0.1 + 0.42 * (Math.acos(Math.max(-1, Math.min(1, dot(t.f.p, front)))) / Math.PI);   // open outward from the card
      t.delay = 0.04 + 0.4 * rnd();
      t.lift = 0.55 + 0.45 * rnd();
    }
    return tiles;
  });
  // merged sphere: an even random mix of the datasets; within a dataset tiles are paired by height so they mostly fly sideways
  const mslots = sphereTiles(NM), owner = shuffle(mslots.map((_, j) => j % NS));
  balls.forEach((tiles, k) => {
    const mine = mslots.filter((_, j) => owner[j] === k).sort((a, b) => a.p[1] - b.p[1]);
    tiles.slice().sort((a, b) => a.f.p[1] - b.f.p[1]).forEach((t, i) => { t.m = mine[i]; });
  });

  /* ------------------------------------------------------------ layout */
  let W = 0, H = 0, DPR = 1, narrow = false, L = null;
  function layout() {
    W = root.clientWidth;
    if (!W) return false;
    DPR = CAPTURE ? window.devicePixelRatio || 1 : Math.min(window.devicePixelRatio || 1, 2);
    narrow = W < 600;
    root.classList.toggle("ds-narrow", narrow);
    const Wn = Math.min(W, 480), ox = (W - Wn) / 2;       // narrow layouts stay a phone-sized column
    labels.forEach((el) => { el.style.width = Math.round(narrow ? Wn * 0.32 : Math.min(W * 0.19, 210)) + "px"; });
    const legW = Math.round(narrow ? Wn - 24 : W * 0.37);
    legend.style.width = legW + "px";
    legend.classList.toggle("ds-tight", !narrow && legW < 320);
    const labH = Math.max(...labels.map((el) => el.offsetHeight)), legH = legend.offsetHeight;
    const o = {};
    if (!narrow) {
      H = Math.round(W * 0.5625);
      const R1 = Math.min(W * (NS <= 4 ? 0.1 : 0.084), H * 0.24), cy = H * (NS <= 4 ? 0.4 : 0.38);   // four sources: larger
      H = Math.max(H, Math.round(cy + R1 * 1.06 + 12 + labH + 10), legH + 24);
      o.R1 = R1; o.cw = W * (NS <= 4 ? 0.2 : 0.172); o.ch = o.cw * CARD_H; o.gap = 12;
      o.c = SOURCES.map((_, k) => [W * ((k + 0.5) / NS), cy]);
      o.Rm = Math.min(H * 0.43, W * 0.21); o.C = [W * 0.34, H * 0.5];
      o.leg = [W * 0.6, Math.max(8, o.C[1] - legH / 2)];
    } else {
      const R1 = Wn * 0.13, r = R1 * 1.06;
      o.R1 = R1; o.cw = Wn * 0.29; o.ch = o.cw * CARD_H; o.gap = 9;
      const y1 = 10 + r, y2 = y1 + r + o.gap + labH + 14 + r;
      o.c = NS === 4 ? [[ox + Wn / 4, y1], [ox + (3 * Wn) / 4, y1], [ox + Wn / 4, y2], [ox + (3 * Wn) / 4, y2]]
        : [[ox + Wn / 6, y1], [ox + Wn / 2, y1], [ox + (5 * Wn) / 6, y1], [ox + Wn / 3, y2], [ox + (2 * Wn) / 3, y2]];
      o.Rm = Wn * 0.37; o.C = [W * 0.5, 12 + o.Rm * 1.04];
      o.leg = [ox + 12, o.C[1] + o.Rm * 1.04 + 16];
      H = Math.round(Math.max(y2 + r + o.gap + labH + 10, o.leg[1] + legH + 8));
    }
    o.F = 5 * o.Rm;                                   // focal length of the perspective, px
    L = o;
    root.style.height = H + "px";
    legend.style.left = Math.round(o.leg[0]) + "px";
    legend.style.top = Math.round(o.leg[1]) + "px";
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
    readBg();
    return true;
  }

  /* ------------------------------------------------------------ WebGL, or the 2D canvas without it */
  const glOpts = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: STATIC || CAPTURE };
  let gl = null, GL2 = false, c2d = null, bound = false;
  try {
    gl = canvas.getContext("webgl2", glOpts); GL2 = !!gl;
    if (!gl) gl = canvas.getContext("webgl", glOpts) || canvas.getContext("experimental-webgl", glOpts);
  } catch (_) { gl = null; }
  function noGL() {                                  // no canvas at all: the four card frames as a still, the legend under them
    root.classList.add("ds-nogl", "ds-end");
    root.style.height = "auto";
    legend.style.opacity = "1"; legend.style.transform = "none";
    if (!$(".ds-fallback")) legend.insertAdjacentHTML("beforebegin", `<img class="ds-fallback" src="${DIR}hero_768.jpg" alt="" width="768" height="430">`);
  }
  const FPV = 15, MAXQ = NM + NS + 4;                // floats per vertex; quads = tiles + card shadows
  const vdata = new Float32Array(MAXQ * 4 * FPV);
  let vbo = null, uBg = null, tex = [], bg = [249, 247, 242];
  function readBg() {                                // tiles at the back fade toward the page background
    const m = /#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(getComputedStyle(root).getPropertyValue("--ds-bg").trim() || "#f9f7f2")
      || [0, "f9", "f7", "f2"];
    bg = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
    if (gl && uBg) gl.uniform3f(uBg, bg[0] / 255, bg[1] / 255, bg[2] / 255);
  }
  const VS = `attribute vec2 aPos; attribute float aW; attribute vec2 aUv; attribute vec2 aLoc; attribute vec2 aHalf;
    attribute vec4 aLook; /* corner radius px, texture, shade, fog */ attribute vec2 aAlpha; /* alpha, shadow blur px */
    varying vec2 vUv; varying vec2 vLoc; varying vec2 vHalf; varying vec4 vLook; varying vec2 vAlpha;
    void main() { vUv = aUv; vLoc = aLoc; vHalf = aHalf; vLook = aLook; vAlpha = aAlpha; gl_Position = vec4(aPos * aW, 0.0, aW); }`;
  const FS = `#ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    uniform sampler2D uT0, uT1, uT2, uT3, uT4, uT5; uniform vec3 uBg;
    varying vec2 vUv; varying vec2 vLoc; varying vec2 vHalf; varying vec4 vLook; varying vec2 vAlpha;
    vec3 tex(float s, vec2 uv) {
      if (s < 0.5) return texture2D(uT0, uv).rgb;
      if (s < 1.5) return texture2D(uT1, uv).rgb;
      if (s < 2.5) return texture2D(uT2, uv).rgb;
      if (s < 3.5) return texture2D(uT3, uv).rgb;
      if (s < 4.5) return texture2D(uT4, uv).rgb;
      return texture2D(uT5, uv).rgb;
    }
    void main() {
      vec2 q = abs(vLoc) - vHalf + vLook.x;
      float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - vLook.x;      /* distance to the rounded box, px */
      if (vAlpha.y > 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, vAlpha.x * (1.0 - smoothstep(-vAlpha.y, vAlpha.y, d))); return; }
      vec3 c = mix(tex(vLook.y, vUv) * vLook.z, uBg, vLook.w);
      float a = clamp(0.5 - d, 0.0, 1.0) * vAlpha.x;
      gl_FragColor = vec4(c * a, a);
    }`;
  function initGL() {
    const shader = (type, src) => { const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh); return sh; };
    const prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn("datasphere:", gl.getProgramInfoLog(prog)); return false; }
    gl.useProgram(prog);
    vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, vdata.byteLength, gl.DYNAMIC_DRAW);
    const idx = new Uint16Array(MAXQ * 6);
    for (let q = 0; q < MAXQ; q++) idx.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    [["aPos", 2, 0], ["aW", 1, 2], ["aUv", 2, 3], ["aLoc", 2, 5], ["aHalf", 2, 7], ["aLook", 4, 9], ["aAlpha", 2, 13]].forEach(([n, size, off]) => {
      const loc = gl.getAttribLocation(prog, n);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, FPV * 4, off * 4);
    });
    uBg = gl.getUniformLocation(prog, "uBg");
    readBg();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    tex = Array.from({ length: NTEX }, (_, s) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + s); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([232, 228, 218]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.uniform1i(gl.getUniformLocation(prog, "uT" + s), s);
      return t;
    });
    canvas.addEventListener("webglcontextlost", (e) => {   // e.g. the GPU was reset: go on with the 2D canvas
      e.preventDefault();
      if (to2D()) { layout(); if (visible && playing) playVideos(); kick(); }
    });
    return true;
  }
  const have = new Array(NTEX).fill(0);              // 0 placeholder, 1 poster, 2 video frames
  const src2 = [];                                   // 2D canvas: the element each texture slot shows
  // Without WebGL the same quads go to a 2D canvas (draw2D). A canvas that had a WebGL context cannot give a 2D one,
  // so it is replaced by a fresh copy (with the pointer handlers bound again).
  function to2D() {
    if (gl) {
      const nc = canvas.cloneNode(false);
      canvas.replaceWith(nc); canvas = nc; gl = null;
      if (bound) bindCanvas();
    }
    c2d = canvas.getContext("2d");
    if (!c2d) { noGL(); return false; }
    if (bound) for (let s = 0; s < NTEX; s++) { const el = have[s] === 2 ? vids[s] : have[s] === 1 ? posters[s] : null; if (el) src2[s] = el; }
    return true;
  }
  if (gl && !initGL()) { if (!to2D()) return; }
  else if (!gl && !to2D()) return;
  function upload(s, el) {
    if (!gl) { src2[s] = el; return true; }
    gl.activeTexture(gl.TEXTURE0 + s); gl.bindTexture(gl.TEXTURE_2D, tex[s]);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, el);
    } catch (e) {          // e.g. media from another origin without CORS: keep the placeholder, keep animating
      if (!upload.warned) { upload.warned = true; console.warn("datasphere: cannot read", el.currentSrc || el.src, e.name); }
      return false;
    }
    if (GL2) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
    return true;
  }

  /* ------------------------------------------------------------ media */
  let tier = null;          // cell size of the mosaics and of the card grid, chosen once from the rendered tile size
  function pickTier() {
    if (tier) return;
    if (!L) layout();
    const w = W || 960, cw = L ? L.cw : w * 0.172;
    const tilePx = (narrow ? 0.0725 * Math.min(w, 480) : 0.041 * w) * DPR;
    const big = CAPTURE || tilePx > 72, heroBig = CAPTURE || cw * DPR > 420;
    tier = { cell: big ? 112 : 64, hw: heroBig ? 672 : 384, hh: heroBig ? 376 : 215, inset: big ? 2.5 : 1.5 };
    tier.mos = GRID * tier.cell;
  }
  const srcName = (s, ext) => DIR + (s < NS ? `${SOURCES[s].key}_${tier.mos}` : `hero_${HERO_COLS * tier.hw}`) + ext;
  /* Texture media as blob: URLs of the fetched files. In a sandboxed frame (opaque origin, e.g. a claude.ai artifact)
     every file counts as another origin's, and WebGL refuses to read such media; a blob: URL belongs to the page.
     Falls back to the plain URL if the fetch fails. */
  const blobs = {};
  const mediaURL = (url) => blobs[url] || (blobs[url] = fetch(url)
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); })
    .then((b) => URL.createObjectURL(b)).catch(() => url));
  const vids = [], posters = [];
  function loadPoster(s) {
    if (posters[s]) return;
    const img = new Image();
    posters[s] = img;
    img.onload = () => { if (have[s] < 2 && upload(s, img)) { have[s] = 1; kick(); } };
    mediaURL(srcName(s, ".jpg")).then((u) => { img.src = u; });
  }
  function loadVideos() {
    if (vids.length) return;
    for (let s = 0; s < NTEX; s++) {
      const v = document.createElement("video");
      v.muted = true; v.defaultMuted = true; v.loop = true; v.playsInline = true; v.preload = "auto";
      v.setAttribute("muted", ""); v.setAttribute("playsinline", "");
      v._fresh = false;
      if (v.requestVideoFrameCallback) { const cb = () => { v._fresh = true; v.requestVideoFrameCallback(cb); }; v.requestVideoFrameCallback(cb); }
      v.addEventListener("error", () => loadPoster(s));
      mediaURL(srcName(s, ".mp4")).then((u) => { v.src = u; if (visible && playing) playVideos(); });   // a play() before the src was set is aborted
      vbox.appendChild(v);
      vids.push(v);
    }
  }
  const playVideos = () => { if (!CAPTURE && !paused) vids.forEach((v, s) => { if (v.paused) v.play().catch((e) => { if (e && e.name === "NotAllowedError") loadPoster(s); }); }); };
  const pauseVideos = () => vids.forEach((v) => v.pause());
  function pumpVideos(force) {
    vids.forEach((v, s) => {
      if (v.readyState < 2 || !v.videoWidth) return;
      const fresh = force || have[s] < 2 || (v.requestVideoFrameCallback ? v._fresh : v.currentTime !== v._t);
      if (!fresh) return;
      v._fresh = false; v._t = v.currentTime;
      if (upload(s, v)) have[s] = 2;
    });
  }

  /* ------------------------------------------------------------ one frame */
  const zkey = new Float32Array(MAXQ), order = [];
  let nq = 0;
  const quads = Array.from({ length: MAXQ }, () => ({ c: new Float32Array(12), uv: new Float32Array(4), half: [0, 0], r: 0, s: 0, shade: 1, fog: 0, a: 1, blur: 0, k: -1, cell: -1 }));
  let qk = -1, qcell = -1;                            // owner of the next quad (dataset, mosaic cell or -1 = card), for clicks
  const sx = [-1, 1, 1, -1], sy = [-1, -1, 1, 1];     // corners: top-left, top-right, bottom-right, bottom-left
  // a flat rectangle at P (css px, z toward the viewer) spanned by U, V with half sizes hx, hy, seen in perspective
  // around the projection centre (pcx, pcy)
  function quad(P, U, V, hx, hy, pcx, pcy, uv, rad, src, shade, fog, alpha, key, blur) {
    if (nq >= MAXQ || alpha <= 0.002) return;
    const q = quads[nq], F = L.F;
    for (let c = 0; c < 4; c++) {
      const X = P[0] + U[0] * hx * sx[c] + V[0] * hy * sy[c], Y = P[1] + U[1] * hx * sx[c] + V[1] * hy * sy[c], Z = P[2] + U[2] * hx * sx[c] + V[2] * hy * sy[c];
      const k = F / Math.max(F * 0.2, F - Z);
      q.c[c * 3] = (pcx + (X - pcx) * k) * DPR; q.c[c * 3 + 1] = (pcy + (Y - pcy) * k) * DPR; q.c[c * 3 + 2] = 1 / k;
    }
    q.half[0] = Math.hypot(q.c[3] - q.c[0], q.c[4] - q.c[1]) / 2;
    q.half[1] = Math.hypot(q.c[9] - q.c[0], q.c[10] - q.c[1]) / 2;
    if (blur) { q.half[0] = Math.max(1, q.half[0] - blur); q.half[1] = Math.max(1, q.half[1] - blur); }
    q.uv.set(uv);
    q.r = Math.min(rad * DPR, Math.min(q.half[0], q.half[1]) * 0.5);
    q.s = src; q.shade = shade; q.fog = fog; q.a = alpha; q.blur = blur; q.k = blur ? -1 : qk; q.cell = qcell;
    zkey[nq] = key; nq++;
  }
  function draw() {
    order.length = 0;
    for (let i = 0; i < nq; i++) order.push(i);
    order.sort((a, b) => zkey[a] - zkey[b]);           // back to front
    if (!gl) { draw2D(); return; }
    const cw = canvas.width, ch = canvas.height;
    let o = 0;
    for (const i of order) {
      const q = quads[i];
      // a tile seen from behind would show its clip mirrored: swap u so it still reads the right way round
      const back = (q.c[3] - q.c[0]) * (q.c[10] - q.c[1]) - (q.c[4] - q.c[1]) * (q.c[9] - q.c[0]) < 0;
      for (let c = 0; c < 4; c++) {
        vdata[o++] = (q.c[c * 3] / cw) * 2 - 1; vdata[o++] = 1 - (q.c[c * 3 + 1] / ch) * 2; vdata[o++] = q.c[c * 3 + 2];
        vdata[o++] = (c === 1 || c === 2) !== back ? q.uv[2] : q.uv[0]; vdata[o++] = c >= 2 ? q.uv[3] : q.uv[1];
        vdata[o++] = sx[c] * (q.half[0] + q.blur); vdata[o++] = sy[c] * (q.half[1] + q.blur);
        vdata[o++] = q.half[0]; vdata[o++] = q.half[1];
        vdata[o++] = q.r; vdata[o++] = q.s; vdata[o++] = q.shade; vdata[o++] = q.fog;
        vdata[o++] = q.a; vdata[o++] = q.blur;
      }
    }
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!nq) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vdata.subarray(0, o));
    gl.drawElements(gl.TRIANGLES, nq * 6, gl.UNSIGNED_SHORT, 0);
  }
  // the same quads on a 2D canvas: each as the parallelogram through its corners (mean of the opposite edges), clipped
  // to its rounded box; shade and fog as overlays (black, then the page background); card shadows are left out
  function draw2D() {
    const ctx = c2d;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const fogCol = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
    for (const i of order) {
      const q = quads[i], c = q.c;
      if (q.blur) continue;
      const ax = (c[3] - c[0] + c[6] - c[9]) / 2, ay = (c[4] - c[1] + c[7] - c[10]) / 2;     // along the texture's right
      const bx = (c[9] - c[0] + c[6] - c[3]) / 2, by = (c[10] - c[1] + c[7] - c[4]) / 2;     // along the texture's down
      const det = ax * by - ay * bx;
      if (Math.abs(det) < 0.5) continue;                                                      // edge-on
      const mx = (c[0] + c[3] + c[6] + c[9]) / 4, my = (c[1] + c[4] + c[7] + c[10]) / 4;
      ctx.setTransform(ax, ay, bx, by, mx - (ax + bx) / 2, my - (ay + by) / 2);               // unit square -> quad
      ctx.save();
      const rx = q.r / Math.hypot(ax, ay), ry = q.r / Math.hypot(bx, by);
      if (q.r > 1 && ctx.roundRect) { ctx.beginPath(); ctx.roundRect(0, 0, 1, 1, [{ x: rx, y: ry }]); ctx.clip(); }
      ctx.globalAlpha = q.a;
      const el = src2[q.s], iw = el && (el.videoWidth || el.naturalWidth), ih = el && (el.videoHeight || el.naturalHeight);
      if (iw && ih) {
        if (det < 0) ctx.transform(-1, 0, 0, 1, 1, 0);  // seen from behind: keep the clip the right way round
        try { ctx.drawImage(el, q.uv[0] * iw, q.uv[1] * ih, (q.uv[2] - q.uv[0]) * iw, (q.uv[3] - q.uv[1]) * ih, 0, 0, 1, 1); }
        catch (_) { ctx.fillStyle = "rgb(232,228,218)"; ctx.fillRect(0, 0, 1, 1); }
      } else { ctx.fillStyle = "rgb(232,228,218)"; ctx.fillRect(0, 0, 1, 1); }
      if (q.shade < 0.999) { ctx.globalAlpha = q.a * (1 - q.shade); ctx.fillStyle = "#000"; ctx.fillRect(0, 0, 1, 1); }
      if (q.fog > 0.002) { ctx.globalAlpha = q.a * Math.min(1, q.fog); ctx.fillStyle = fogCol; ctx.fillRect(0, 0, 1, 1); }
      ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }
  // texture rectangle of mosaic cell `cell` of dataset s, or of card k (s = HERO) as the full frame (full = 1) or
  // its centred square (full = 0)
  function cellUV(s, cell, full, out) {
    if (!tier) { out[0] = out[1] = 0; out[2] = out[3] = 1; return out; }
    const i = tier.inset;
    if (s < NS) {
      const c = tier.cell, x = (cell % GRID) * c, y = Math.floor(cell / GRID) * c;
      out[0] = (x + i) / tier.mos; out[1] = (y + i) / tier.mos; out[2] = (x + c - i) / tier.mos; out[3] = (y + c - i) / tier.mos;
    } else {
      const hw = tier.hw, hh = tier.hh, TW = HERO_COLS * hw, TH = HERO_ROWS * hh;
      const x0 = (cell % HERO_COLS) * hw + (1 - full) * (hw - hh) / 2, y0 = Math.floor(cell / HERO_COLS) * hh, w = hw - (1 - full) * (hw - hh);
      out[0] = (x0 + i) / TW; out[1] = (y0 + i) / TH; out[2] = (x0 + w - i) / TW; out[3] = (y0 + hh - i) / TH;
    }
    return out;
  }
  const fogAt = (nz) => 0.74 * clamp01((0.22 - nz) / 1.12);        // nz = the tile normal's z (1 = facing the viewer)
  const shadeAt = (nz) => 0.86 + 0.14 * clamp01(nz);
  const P = [0, 0, 0], U = [0, 0, 0], V = [0, 0, 0], S = [0, 0, 0], pA = [0, 0, 0], uA = [0, 0, 0], vA = [0, 0, 0], pB = [0, 0, 0], uB = [0, 0, 0], vB = [0, 0, 0];
  const uvCard = new Float32Array(4), uv = new Float32Array(4);
  let hl = -1, hlAmt = 0, hlSrc = -1, yaw = 0, yawV = 0;

  function render(t) {
    nq = 0;
    if (!L) return;
    const m = ramp(t, TL.merge, TL.mergeDur), g = inOut(clamp01(m / 0.78));
    const thM = 0.6 + SPIN_M * (t - TL.merge) + yaw, cM = Math.cos(thM), sM = Math.sin(thM);
    for (let k = 0; k < NS; k++) {
      const t0 = TL.open + k * TL.openStep, u = ramp(t, t0, TL.openDur), tau = Math.max(0, t - t0);
      const th = SPIN[k] * (tau < RAMP ? (tau * tau) / (2 * RAMP) : tau - RAMP / 2) + yaw, c = Math.cos(th), s = Math.sin(th);
      const bx = mix(L.c[k][0], L.C[0], g), by = mix(L.c[k][1], L.C[1], g), R = mix(L.R1, L.Rm * 0.82, g);
      const e0 = inOut(clamp01(u / 0.62));                      // card -> front tile
      const ci = out3(ramp(t, TL.card + k * TL.cardStep, TL.cardDur));   // card fade-in
      const tiles = balls[k];
      for (let i = 0; i < PER; i++) {
        const tl = tiles[i], isCard = i === 0;
        let alpha = 1, sf = 1, rf = 1, rad = 4, zb = 0;
        if (!isCard) {
          const b = clamp01((u - tl.bloom) / 0.46);
          if (b <= 0) continue;
          rf = 0.12 + 0.88 * outBack(b); sf = 0.3 + 0.7 * out3(b); alpha = clamp01(b * 3.5);
        }
        turn(tl.f.p, c, s, pA); turn(tl.f.u, c, s, uA); turn(tl.f.v, c, s, vA);
        P[0] = bx + pA[0] * R * rf; P[1] = by + pA[1] * R * rf; P[2] = pA[2] * R * rf;
        let hx = (L.R1 * tl.f.w * FILL * sf) / 2, hy = (L.R1 * tl.f.h * FILL * sf) / 2, pcx = bx, pcy = by;
        let shade = shadeAt(pA[2]), fog = fogAt(pA[2]);
        U[0] = uA[0]; U[1] = uA[1]; U[2] = uA[2]; V[0] = vA[0]; V[1] = vA[1]; V[2] = vA[2];
        if (isCard) {
          cellUV(HERO, k, 0, uv);
          if (e0 < 1) {
            cellUV(HERO, k, 1, uvCard);
            const sc = 0.94 + 0.06 * ci, cx = L.c[k][0], cy = L.c[k][1] + (1 - ci) * 18;
            P[0] = mix(cx, P[0], e0); P[1] = mix(cy, P[1], e0); P[2] = mix(0, P[2], e0);
            for (let a = 0; a < 3; a++) { U[a] = mix(a === 0 ? 1 : 0, U[a], e0); V[a] = mix(a === 1 ? 1 : 0, V[a], e0); }
            unit(U); unit(V);
            hx = mix((L.cw / 2) * sc, hx, e0); hy = mix((L.ch / 2) * sc, hy, e0);
            for (let a = 0; a < 4; a++) uv[a] = mix(uvCard[a], uv[a], e0);
            shade = mix(1, shade, e0); fog = mix(0, fog, e0); rad = mix(10, 4, e0); alpha = ci; zb = (1 - e0) * 1e5;
            const sha = (1 - e0) * ci * 0.2;                    // soft shadow under the card
            if (sha > 0.01) {
              const blur = 16 * DPR;
              S[0] = P[0]; S[1] = P[1] + 10 * (1 - e0); S[2] = P[2];
              quad(S, U, V, hx + blur / DPR, hy + blur / DPR, pcx, pcy, uv, 10, HERO, 1, 0, sha, zb - 1, blur);
            }
          }
        } else cellUV(k, tl.cell, 0, uv);
        let key = P[2] + zb;
        if (m > 0) {                                            // fly to the merged sphere
          const e = inOut(clamp01((m - tl.delay) / 0.55));
          if (e > 0) {
            turn(tl.m.p, cM, sM, pB); turn(tl.m.u, cM, sM, uB); turn(tl.m.v, cM, sM, vB);
            const lift = Math.sin(Math.PI * e) * 0.38 * L.Rm * tl.lift;
            P[0] = mix(P[0], L.C[0] + pB[0] * L.Rm, e); P[1] = mix(P[1], L.C[1] + pB[1] * L.Rm, e); P[2] = mix(P[2], pB[2] * L.Rm, e) + lift;
            const face = Math.sin(Math.PI * e) * 0.7;          // mid-flight the tiles turn toward the viewer
            for (let a = 0; a < 3; a++) { U[a] = mix(mix(U[a], uB[a], e), a === 0 ? 1 : 0, face); V[a] = mix(mix(V[a], vB[a], e), a === 1 ? 1 : 0, face); }
            unit(U); unit(V);
            hx = mix(hx, (L.Rm * tl.m.w * FILL) / 2, e); hy = mix(hy, (L.Rm * tl.m.h * FILL) / 2, e);
            pcx = mix(bx, L.C[0], e); pcy = mix(by, L.C[1], e);
            shade = mix(shade, shadeAt(pB[2]), e); fog = mix(fog, fogAt(pB[2]), e);
            key = P[2];
          }
        }
        if (hlAmt > 0 && hlSrc !== k) fog += (0.62 - fog * 0.62) * hlAmt;   // legend hover: fade the other datasets
        qk = k; qcell = isCard ? -1 : tl.cell;
        quad(P, U, V, hx, hy, pcx, pcy, uv, rad, isCard ? HERO : k, shade, fog, alpha, key, 0);
      }
    }
    draw();
  }

  /* ------------------------------------------------------------ labels, legend (driven by t, so recordings match) */
  const memo = labels.map(() => ({ x: NaN, y: NaN, o: NaN, i: NaN, h: NaN })), legMemo = { o: NaN };
  function setStyle(el, o, y) { el.style.opacity = o.toFixed(3); el.style.transform = `translateY(${y.toFixed(2)}px)`; }
  function placeLabels(t) {
    if (!L) return;
    const m = ramp(t, TL.merge, TL.mergeDur), still = STATIC || (REDUCE && !playing);
    labels.forEach((el, k) => {
      const e0 = inOut(ramp(t, TL.open + k * TL.openStep, TL.openDur * 0.62));
      const ci = out3(ramp(t, TL.card + 0.15 + k * TL.cardStep, TL.cardDur));
      let x = L.c[k][0], y = L.c[k][1] + mix(L.ch / 2, L.R1 * 1.06, e0) + L.gap + (1 - ci) * 10;
      const f = out3(clamp01(m / 0.4));
      x = mix(x, L.C[0] + (x - L.C[0]) * 0.6, f); y += f * 16;
      const o = still ? 0 : ci * (1 - clamp01(m / 0.22)), s = memo[k];
      if (!(Math.abs(s.x - x) < 0.05 && Math.abs(s.y - y) < 0.05)) { el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translateX(-50%)`; s.x = x; s.y = y; }
      if (!(Math.abs(s.o - o) < 0.002)) { el.style.opacity = o.toFixed(3); s.o = o; }
      // the description gives way to the hours, one card after another (kept when there are no hours)
      const swap = SOURCES[k].hours ? 1 : 0;
      const iOut = swap * out3(ramp(t, TL.hours + k * TL.openStep, 0.3)), hIn = swap * out3(ramp(t, TL.hours + 0.28 + k * TL.openStep, 0.5));
      if (s.i !== iOut) { setStyle(infos[k], 1 - iOut, -5 * iOut); s.i = iOut; }
      if (s.h !== hIn) { setStyle(hrs[k], hIn, 5 * (1 - hIn)); s.h = hIn; }
    });
    const lg = out3(ramp(t, TL.legend, 0.8));
    if (legMemo.o !== lg) { setStyle(legend, lg, 10 * (1 - lg)); legMemo.o = lg; }
    root.classList.toggle("ds-end", t >= TL.legend);
    root.classList.toggle("ds-done", !STATIC && !CAPTURE && (t >= TL.end || (REDUCE && !playing)));
  }

  /* ------------------------------------------------------------ loop */
  let t = 0, playing = false, started = false, visible = false, near = false, raf = 0, last = 0, waitT = 0, drag = null;
  let paused = false;                                 // a clip is open: the figure's clock and the mosaics stop
  function wantLoop() { return visible && (playing || drag || Math.abs(yawV) > 0.002 || hlAmt !== (hl >= 0 ? 1 : 0)); }
  function tick(now) {
    raf = 0;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    if (playing && !started) { waitT += dt; if (have[HERO] || waitT > 2.5) started = true; }   // wait for the cards, at most 2.5 s
    if (playing && started && !paused) t += dt;
    if (!drag && yawV) { yaw += yawV * dt; yawV *= Math.pow(0.04, dt); if (Math.abs(yawV) < 0.002) yawV = 0; }
    const want = hl >= 0 ? 1 : 0;
    hlAmt = Math.abs(want - hlAmt) < 0.02 ? want : hlAmt + (want - hlAmt) * Math.min(1, dt * 9);
    if (playing && started && t > TL.open - 1.2) vids.forEach((v, s) => { if (s < NS && v.readyState < 2) loadPoster(s); });
    pumpVideos(false);
    const tt = playing ? (started ? t : -1) : FINAL;
    render(tt);
    placeLabels(tt);
    if (wantLoop()) raf = requestAnimationFrame(tick); else last = 0;
  }
  function kick() { if (!raf && (visible || STATIC) && !CAPTURE) raf = requestAnimationFrame(tick); }
  function stopAll() { if (raf) cancelAnimationFrame(raf); raf = 0; last = 0; pauseVideos(); }
  function begin() {
    pickTier(); loadVideos(); loadPoster(HERO);
    t = 0; waitT = 0; started = false; playing = true;
    if (visible) playVideos();
    kick();
  }
  function still() {
    pickTier();
    for (let s = 0; s < NTEX; s++) loadPoster(s);
    playing = false;
    kick();
  }
  replayBtn.addEventListener("click", () => {
    root.classList.add("ds-fade");
    setTimeout(() => {
      root.classList.remove("ds-fade", "ds-end", "ds-done", "ds-hl");
      rows.forEach((r) => r.classList.remove("on"));
      yaw = 0; yawV = 0; hl = -1; hlAmt = 0;
      if (REDUCE) replayBtn.textContent = "↻ Replay";
      begin();
    }, 380);
  });

  // drag sideways to spin (vertical swipes keep scrolling the page)
  // a press that moves less than CLICK_PX and is released within CLICK_MS is a click on a tile, not a spin
  const CLICK_PX = 6, CLICK_MS = 700;
  const endDrag = () => { if (!drag) return; drag = null; canvas.classList.remove("ds-drag"); yawV = Math.max(-4, Math.min(4, yawV)); kick(); };
  function bindCanvas() {                            // again after to2D replaced the canvas
    canvas.addEventListener("pointerdown", (e) => {
      if (CAPTURE || e.button > 0) return;
      const now = performance.now();
      drag = { x: e.clientX, t: now, x0: e.clientX, y0: e.clientY, t0: now, moved: 0 };
      if (STATIC) return;                               // still figure: clicks open clips, but nothing spins
      yawV = 0;
      canvas.classList.add("ds-drag");
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* old browsers */ }
      kick();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!drag) {                                      // hover: a hand over a tile that opens a clip
        if (e.pointerType === "mouse") canvas.classList.toggle("ds-hit", !!hitTest(e.clientX, e.clientY));
        return;
      }
      drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0));
      if (STATIC) return;
      const now = performance.now(), dx = e.clientX - drag.x, dts = Math.max(8, now - drag.t) / 1000, dyaw = dx * (3.2 / Math.max(300, W));
      yaw += dyaw; yawV = 0.75 * yawV + 0.25 * (dyaw / dts);
      drag.x = e.clientX; drag.t = now;
      kick();
    });
    canvas.addEventListener("pointerleave", () => canvas.classList.remove("ds-hit"));
    canvas.addEventListener("pointerup", (e) => {
      const d = drag;
      endDrag();
      if (d && d.moved < CLICK_PX && performance.now() - d.t0 < CLICK_MS) {
        const hit = hitTest(e.clientX, e.clientY);
        if (hit) openClip(hit);
      }
    });
    canvas.addEventListener("pointercancel", endDrag);
    bound = true;
  }
  bindCanvas();

  /* ------------------------------------------------------------ click a tile: play its clip enlarged */
  const player = $(".ds-player"), pmedia = $(".ds-pmedia"), pvideo = $(".ds-pvideo"), pposter = $(".ds-pposter");
  const pbar = $(".ds-pbar"), pclose = $(".ds-pclose"), pcap = $(".ds-pcap");
  let cellMeta = null, openHit = null, closeT = 0;
  // the front-most tile under a client point: { k, cell (-1 = card), box: its screen rectangle in css px }
  function hitTest(cx, cy) {
    if (!L || !nq || CAPTURE) return null;
    const r = canvas.getBoundingClientRect(), fx = canvas.width / (r.width || 1), fy = canvas.height / (r.height || 1);
    const x = (cx - r.left) * fx, y = (cy - r.top) * fy;
    for (let j = order.length - 1; j >= 0; j--) {     // draw order is back to front
      const q = quads[order[j]], c = q.c;
      if (q.k < 0 || q.a < 0.5) continue;
      let pos = 0, neg = 0;
      for (let a = 0; a < 4; a++) {
        const b = (a + 1) % 4, cr = (c[b * 3] - c[a * 3]) * (y - c[a * 3 + 1]) - (c[b * 3 + 1] - c[a * 3 + 1]) * (x - c[a * 3]);
        if (cr >= 0) pos++; else neg++;
      }
      if (pos && neg) continue;
      const back = (c[3] - c[0]) * (c[10] - c[1]) - (c[4] - c[1]) * (c[9] - c[0]) < 0;
      if (back || q.fog > 0.45) return null;           // the far side of a sphere, seen through a gap
      const xs = [c[0], c[3], c[6], c[9]].map((v) => v / fx), ys = [c[1], c[4], c[7], c[10]].map((v) => v / fy);
      const x0 = Math.min(...xs), y0 = Math.min(...ys);
      return { k: q.k, cell: q.cell, box: [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0] };
    }
    return null;
  }
  function caption(hit) {
    const s = SOURCES[hit.k], m = cellMeta && cellMeta.classes && cellMeta.classes[s.key];
    const c = m && (hit.cell < 0 ? m.card : m.cells[hit.cell]);
    pcap.innerHTML = `<b>${esc(s.title)}</b>` + (c ? ` · ${esc(c.task)}` : "") + `<small>neck camera, real time</small>`;
  }
  // The clips are the full neck-camera frame (672 x 376). A mosaic tile shows the centre square of that frame, a card
  // the whole frame (a card already merged into the sphere shows its centre square, like a tile).
  const CLIP_AR = 672 / 376;
  const showsFull = (hit) => hit.cell < 0 && hit.box[2] / hit.box[3] > 1.3;
  // the tile's current picture, in its place in the frame, until the clip has a frame
  function drawPoster(hit, w, h) {
    const s = hit.cell < 0 ? HERO : hit.k, el = have[s] === 2 ? vids[s] : posters[s];
    pposter.width = Math.round(w); pposter.height = Math.round(h);
    const ctx = pposter.getContext("2d");
    ctx.fillStyle = "#1b1d22"; ctx.fillRect(0, 0, w, h);
    if (!el || !tier) return;
    const full = hit.cell < 0, r = cellUV(s, full ? hit.k : hit.cell, full ? 1 : 0, new Float32Array(4));
    const iw = el.videoWidth || el.naturalWidth, ih = el.videoHeight || el.naturalHeight, dw = full ? w : h;
    try { ctx.drawImage(el, r[0] * iw, r[1] * ih, (r[2] - r[0]) * iw, (r[3] - r[1]) * ih, (w - dw) / 2, 0, dw, h); } catch (_) { /* not ready */ }
  }
  // the enlarged box drawn over the tile's screen box: only the part of the frame the tile shows, the rest clipped
  function tileState(hit, w, h, left, top) {
    const [bx, by, bw, bh] = hit.box, iw = showsFull(hit) ? w : h, ix = (w - iw) / 2, sx = bw / iw, sy = bh / h;
    return { transform: `translate(${bx - left - ix * sx}px, ${by - top}px) scale(${sx}, ${sy})`,
             clipPath: `inset(0px ${ix}px round ${4 / sy}px)` };
  }
  const OPEN_CLIP = "inset(0px 0px round 12px)";
  function openClip(hit) {
    if (openHit) return;
    clearTimeout(closeT);
    openHit = hit; paused = true; yawV = 0;
    pauseVideos();
    canvas.classList.remove("ds-hit");
    if (!cellMeta) fetch(DIR + "cells/cells.json").then((r) => r.json()).then((j) => { cellMeta = j; if (openHit) caption(openHit); }).catch(() => { cellMeta = {}; });
    // the enlarged clip: the full frame at about its source size, centred in the figure with the caption under it
    const ar = CLIP_AR, capH = narrow ? 58 : 50;
    let h = Math.min(H * 0.78 - capH, 376, (narrow ? W * 0.88 : W * 0.62) / ar), w = h * ar;
    if (w > W - 24) { w = W - 24; h = w / ar; }
    const left = (W - w) / 2, top = Math.max(8, (H - h - capH) / 2);
    Object.assign(pmedia.style, { left: left + "px", top: top + "px", width: w + "px", height: h + "px" });
    Object.assign(pcap.style, { left: Math.max(12, left - 40) + "px", width: Math.min(W - 24, w + 80) + "px", top: top + h + 12 + "px" });
    drawPoster(hit, w * Math.min(2, window.devicePixelRatio || 1), h * Math.min(2, window.devicePixelRatio || 1));
    caption(hit);
    pbar.style.transition = "none"; pbar.style.transform = "scaleX(0)";
    pvideo.classList.remove("on");
    pvideo.src = DIR + "cells/" + SOURCES[hit.k].key + (hit.cell < 0 ? "_card" : "_" + String(hit.cell).padStart(2, "0")) + ".mp4";
    // grow out of the tile (a FLIP from the tile's screen box to the final box; the sides of the frame unfold)
    pmedia.style.transition = "none";
    Object.assign(pmedia.style, tileState(hit, w, h, left, top));
    player.hidden = false;
    void pmedia.offsetWidth;
    pmedia.style.transition = "";
    Object.assign(pmedia.style, { transform: "none", clipPath: OPEN_CLIP });
    closeT = setTimeout(() => { if (openHit === hit) pmedia.style.clipPath = ""; }, 440);   // the shadow back
    player.classList.add("on");
    pvideo.play().catch(() => { /* waits for data; plays on canplay */ });
    pclose.focus({ preventScroll: true });
  }
  function closeClip() {
    if (!openHit) return;
    const hit = openHit, w = parseFloat(pmedia.style.width), h = parseFloat(pmedia.style.height);
    const left = parseFloat(pmedia.style.left), top = parseFloat(pmedia.style.top);
    openHit = null;
    clearTimeout(closeT);
    pvideo.pause();
    pmedia.style.transition = "none";
    pmedia.style.clipPath = OPEN_CLIP;
    void pmedia.offsetWidth;
    pmedia.style.transition = "";
    Object.assign(pmedia.style, tileState(hit, w, h, left, top));
    player.classList.remove("on");
    closeT = setTimeout(() => { player.hidden = true; pvideo.removeAttribute("src"); pvideo.load(); }, 420);
    paused = false;
    if (visible && playing) playVideos();
    kick();
  }
  pvideo.addEventListener("canplay", () => { if (openHit && pvideo.paused) pvideo.play().catch(() => {}); });
  pvideo.addEventListener("playing", () => {
    pvideo.classList.add("on");
    const left = Math.max(0.1, (pvideo.duration || 4) - pvideo.currentTime);
    pbar.style.transition = "none"; void pbar.offsetWidth;
    pbar.style.transition = `transform ${left.toFixed(2)}s linear`; pbar.style.transform = "scaleX(1)";
  });
  pvideo.addEventListener("pause", () => {         // freeze the progress bar where the clip is
    if (!openHit || pvideo.ended) return;
    const f = pvideo.currentTime / (pvideo.duration || 1);
    pbar.style.transition = "none"; pbar.style.transform = `scaleX(${f.toFixed(3)})`;
  });
  pvideo.addEventListener("ended", closeClip);
  pvideo.addEventListener("error", () => { if (openHit && pvideo.getAttribute("src")) closeClip(); });
  pvideo.addEventListener("click", () => { if (pvideo.paused) pvideo.play().catch(() => {}); else pvideo.pause(); });
  pclose.addEventListener("click", closeClip);
  player.addEventListener("click", (e) => { if (e.target === player || e.target === pcap) closeClip(); });
  document.addEventListener("keydown", (e) => { if (openHit && e.key === "Escape") closeClip(); });

  // legend rows: hover (mouse) or tap a dataset to pick its tiles out of the mixture
  rows.forEach((r) => {
    const k = +r.dataset.k;
    const set = (on) => {
      hl = on ? k : -1; if (on) hlSrc = k;
      rows.forEach((x) => x.classList.toggle("on", on && x === r));
      root.classList.toggle("ds-hl", on);
      kick();
    };
    r.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") set(true); });
    r.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") set(false); });
    r.addEventListener("pointerdown", (e) => { r._pt = e.pointerType; });
    r.addEventListener("click", () => { if (r._pt !== "mouse") set(hl !== k); });
  });

  /* ------------------------------------------------------------ start */
  layout();
  if (CAPTURE) {
    // frame-exact capture: await ready(), then for each frame await frame(t) and take a screenshot
    const seek = (v, x) => new Promise((res) => {
      if (Math.abs(v.currentTime - x) < 1e-4 && v.readyState >= 2) { res(); return; }
      const done = () => { v.removeEventListener("seeked", done); res(); };
      v.addEventListener("seeked", done);
      v.currentTime = x;
    });
    const frames2 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    window.__datasphere = {
      async ready() {
        pickTier(); loadVideos();
        await Promise.all(vids.map((v) => (v.readyState >= 2 ? 0 : new Promise((res) => v.addEventListener("loadeddata", res, { once: true })))));
        if (document.fonts && document.fonts.ready) await document.fonts.ready;
        layout();
        playing = true; started = true; visible = true;
        return { W, H, DPR, tier };
      },
      async frame(time) {
        t = time;
        // the clips run on the figure's clock; 1 ms before the frame time keeps a seek from landing on the next frame
        await Promise.all(vids.map((v) => seek(v, Math.max(0, (time % v.duration) - 0.001))));
        pumpVideos(true);
        render(time); placeLabels(time);
        await frames2();
        return true;
      },
    };
  } else if (STATIC) { visible = true; still(); }
  else {
    const nearIO = new IntersectionObserver((ents) => {          // fetch media when the figure comes near
      if (!ents.some((e) => e.isIntersecting) || near) return;
      near = true; nearIO.disconnect();
      if (!L) layout();
      pickTier();
      if (REDUCE) still(); else { loadPoster(HERO); loadVideos(); }
    }, { rootMargin: "700px 0px" });
    nearIO.observe(root);
    const visIO = new IntersectionObserver((ents) => {           // start once half in view, stop when off screen
      const e = ents[ents.length - 1];
      visible = e.isIntersecting;
      if (!visible) { if (openHit) closeClip(); stopAll(); return; }
      if (!REDUCE && !playing && e.intersectionRatio >= 0.5 && t === 0) begin();
      if (playing) playVideos();
      kick();
    }, { threshold: [0, 0.5] });
    visIO.observe(root);
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) pauseVideos(); else if (visible && playing) { playVideos(); kick(); } });
  let rzT = 0;
  const onResize = () => {
    clearTimeout(rzT);
    rzT = setTimeout(() => {
      layout();
      memo.forEach((s) => { s.x = NaN; });
      kick();
      if (!raf && !CAPTURE) { const tt = playing ? (started ? t : -1) : FINAL; render(tt); placeLabels(tt); }
    }, 120);
  };
  if (window.ResizeObserver) new ResizeObserver(onResize).observe(root); else window.addEventListener("resize", onResize);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(onResize);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => { readBg(); kick(); });
})();
