/**
 * Smooth atmospheric 3D background engine & vibrant swara palette.
 * Supports 4 selectable styles tuned for silky motion and clear foreground legibility:
 * - aurora:  Flowing Northern Lights silk ribbons & soft glowing bokeh
 * - nebula:  Dreamy floating 3D cosmic mist clouds
 * - space:   Clean cinema deep-space cosmos with milky-way haze & depth stars
 * - minimal: Sleek studio dark glass with subtle breathing spotlight
 */

import { rgba, mixWhite, darkenHex } from "./effects.js";

export const BACKGROUND_STYLES = [
  { id: "aurora", label: "Aurora" },
  { id: "nebula", label: "Nebula" },
  { id: "space", label: "Space" },
  { id: "minimal", label: "Minimal" },
];

// Vibrant cosmic-neon palette across the 12 semitones from Sa (0..11)
export const SWARA_NEON_COLORS = [
  "#38d9ff", // 0: Sa  - Electric Cyan
  "#6e8bff", // 1: re  - Cosmic Periwinkle
  "#9d6bff", // 2: Re  - Neon Violet
  "#d96bff", // 3: ga  - Orchid Magenta
  "#ff5ca8", // 4: Ga  - Hot Rose
  "#ff6b6b", // 5: Ma  - Coral Plasma
  "#ff9f43", // 6: Ma# - Solar Amber
  "#ffd43b", // 7: Pa  - Supernova Gold
  "#a9e34b", // 8: dha - Aurora Lime
  "#38d9a9", // 9: Dha - Nebula Mint
  "#22b8cf", // 10: ni - Deep Teal
  "#4dabf7", // 11: Ni - Starlight Blue
];

export function getSwaraColor(pitch, saMidi = 60) {
  const semitone = (((pitch - saMidi) % 12) + 12) % 12;
  return SWARA_NEON_COLORS[semitone];
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function positiveMod(v, mod) {
  return ((v % mod) + mod) % mod;
}

const STAR_COLORS = ["#ffffff", "#d8ecff", "#b8dcff", "#ffe5c4", "#b4f8e8"];

function buildSmoothStarTile(width, height, scale, seed, count, maxAlpha) {
  const tileW = width * 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(tileW * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const rand = mulberry32(seed);
  for (let i = 0; i < count; i += 1) {
    const x = rand() * width;
    const y = rand() * height;
    const r = 0.45 + Math.pow(rand(), 2.1) * 1.4;
    const alpha = (0.22 + rand() * 0.78) * maxAlpha;
    const col = STAR_COLORS[Math.floor(rand() * STAR_COLORS.length)];

    for (const dx of [x, x + width]) {
      if (r > 1.1) {
        const glow = ctx.createRadialGradient(dx, y, 0, dx, y, r * 3.2);
        glow.addColorStop(0, "#ffffff");
        glow.addColorStop(0.35, rgba(col, alpha * 0.65));
        glow.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(dx, y, r * 3.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = rgba(col, alpha);
        ctx.beginPath();
        ctx.arc(dx, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  return canvas;
}

function buildFloatingOrbs(width, height, seed, count) {
  const rand = mulberry32(seed);
  const orbs = [];
  for (let i = 0; i < count; i += 1) {
    orbs.push({
      x: rand() * width,
      y: rand() * height,
      r: 2.2 + rand() * 4.2,
      color: SWARA_NEON_COLORS[Math.floor(rand() * SWARA_NEON_COLORS.length)],
      alpha: 0.09 + rand() * 0.14,
      speedX: 10 + rand() * 18,
      bobAmp: 5 + rand() * 11,
      bobSpeed: 0.35 + rand() * 0.55,
      phase: rand() * Math.PI * 2,
    });
  }
  return orbs;
}

const sceneCache = new Map();

function getSceneAssets(width, height) {
  const key = `${Math.round(width)}x${Math.round(height)}`;
  const cached = sceneCache.get(key);
  if (cached) return cached;

  const scale = 2;
  const entry = {
    softStars: buildSmoothStarTile(width, height, scale, 21011, 110, 0.52),
    farStars: buildSmoothStarTile(width, height, scale, 41923, 150, 0.65),
    midStars: buildSmoothStarTile(width, height, scale, 77317, 45, 0.92),
    orbs: buildFloatingOrbs(width, height, 88241, 14),
  };
  sceneCache.set(key, entry);
  return entry;
}

function drawFloatingOrbLayer(ctx, width, height, now, driftScale, orbs) {
  for (const o of orbs) {
    const x = positiveMod(o.x - now * o.speedX * driftScale, width);
    const y = positiveMod(o.y + Math.sin(now * o.bobSpeed + o.phase) * o.bobAmp, height);
    const pulse = 0.72 + 0.28 * Math.sin(now * 1.1 + o.phase);
    const rad = o.r * 2.6;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, rgba(mixWhite(o.color, 0.55), o.alpha * 1.5 * pulse));
    g.addColorStop(0.5, rgba(o.color, o.alpha * 0.5 * pulse));
    g.addColorStop(1, rgba(o.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawAuroraWave(ctx, width, _height, now, opts) {
  const { baseY, amp1, amp2, freq1, freq2, speed, thickness, colorTop, colorMid } = opts;
  const step = Math.max(20, width / 16);

  const pts = [];
  for (let x = -step; x <= width + step; x += step) {
    const u = x / width;
    const y =
      baseY +
      Math.sin(u * freq1 + now * speed) * amp1 +
      Math.cos(u * freq2 - now * speed * 0.7) * amp2;
    pts.push({ x, y });
  }

  const grad = ctx.createLinearGradient(0, baseY - thickness * 0.5, width, baseY + thickness * 0.5);
  grad.addColorStop(0, colorTop);
  grad.addColorStop(0.5, colorMid);
  grad.addColorStop(1, colorTop);

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = grad;

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + curr.x) * 0.5, (prev.y + curr.y) * 0.5);
  }

  // Concentric soft passes emulate a seamless Gaussian glow with zero hard edges
  const passes = [
    { scale: 1.15, alpha: 0.045 },
    { scale: 0.78, alpha: 0.065 },
    { scale: 0.48, alpha: 0.085 },
    { scale: 0.24, alpha: 0.095 },
    { scale: 0.09, alpha: 0.1 },
  ];
  for (const pass of passes) {
    ctx.globalAlpha = pass.alpha;
    ctx.lineWidth = Math.max(8, thickness * pass.scale);
    ctx.stroke();
  }
  ctx.restore();
}

function drawAuroraBackground(ctx, width, height, now, driftScale, assets) {
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, "#050916");
  sky.addColorStop(0.52, "#0a1328");
  sky.addColorStop(1, "#070c17");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  // Delicate background star mist
  const sx = positiveMod(now * 6 * driftScale, width);
  ctx.drawImage(assets.softStars, sx * 2, 0, width * 2, height * 2, 0, 0, width, height);

  // Three liquid silk Northern Lights curtains drifting gently
  drawAuroraWave(ctx, width, height, now, {
    baseY: height * 0.24,
    amp1: height * 0.045,
    amp2: height * 0.025,
    freq1: 3.2,
    freq2: 5.4,
    speed: 0.42,
    thickness: height * 0.22,
    colorTop: "#7c5cff",
    colorMid: "#22b8cf",
  });

  drawAuroraWave(ctx, width, height, now, {
    baseY: height * 0.36,
    amp1: height * 0.055,
    amp2: height * 0.028,
    freq1: 2.7,
    freq2: 4.8,
    speed: -0.34,
    thickness: height * 0.24,
    colorTop: "#38d9a9",
    colorMid: "#4dabf7",
  });

  drawAuroraWave(ctx, width, height, now, {
    baseY: height * 0.52,
    amp1: height * 0.04,
    amp2: height * 0.022,
    freq1: 3.8,
    freq2: 6.1,
    speed: 0.28,
    thickness: height * 0.18,
    colorTop: "#ff5ca8",
    colorMid: "#6e8bff",
  });

  drawFloatingOrbLayer(ctx, width, height, now, driftScale, assets.orbs);
}

function drawNebulaBackground(ctx, width, height, now, driftScale, assets) {
  const base = ctx.createRadialGradient(
    width * 0.5,
    height * 0.45,
    12,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.85
  );
  base.addColorStop(0, "#12102b");
  base.addColorStop(0.55, "#08091a");
  base.addColorStop(1, "#04050d");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  const clouds = [
    { bx: 0.28, by: 0.32, r: 0.52, color: "#5e60ce", alpha: 0.32, sx: 0.22, sy: 0.18, p: 0 },
    { bx: 0.74, by: 0.28, r: 0.48, color: "#00b4d8", alpha: 0.26, sx: -0.19, sy: 0.24, p: 1.4 },
    { bx: 0.62, by: 0.66, r: 0.54, color: "#d946ef", alpha: 0.22, sx: 0.16, sy: -0.21, p: 2.8 },
    { bx: 0.25, by: 0.72, r: 0.45, color: "#38d9a9", alpha: 0.2, sx: -0.25, sy: -0.15, p: 4.1 },
    { bx: 0.5, by: 0.48, r: 0.42, color: "#ff6b9d", alpha: 0.16, sx: 0.13, sy: 0.19, p: 5.2 },
  ];

  const maxDim = Math.max(width, height);
  for (const c of clouds) {
    const cx = width * c.bx + Math.sin(now * c.sx * driftScale + c.p) * width * 0.08;
    const cy = height * c.by + Math.cos(now * c.sy + c.p) * height * 0.07;
    const rad = maxDim * c.r * (0.94 + 0.08 * Math.sin(now * 0.35 + c.p));
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, rgba(mixWhite(c.color, 0.2), c.alpha));
    g.addColorStop(0.5, rgba(c.color, c.alpha * 0.45));
    g.addColorStop(1, rgba(c.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  const sx = positiveMod(now * 8 * driftScale, width);
  ctx.drawImage(assets.softStars, sx * 2, 0, width * 2, height * 2, 0, 0, width, height);
  drawFloatingOrbLayer(ctx, width, height, now, driftScale, assets.orbs);
}

function drawDeepSpaceBackground(ctx, width, height, now, driftScale, assets) {
  const voidGrad = ctx.createRadialGradient(
    width * 0.68,
    height * 0.3,
    10,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.9
  );
  voidGrad.addColorStop(0, "#0d1a34");
  voidGrad.addColorStop(0.5, "#050914");
  voidGrad.addColorStop(1, "#020308");
  ctx.fillStyle = voidGrad;
  ctx.fillRect(0, 0, width, height);

  // Soft Milky Way atmospheric nebula band (creamy gradients, zero harsh grain)
  const driftX = Math.sin(now * 0.14) * 8 * driftScale;
  const driftY = Math.cos(now * 0.11) * 6 * driftScale;

  const planetHalo = ctx.createRadialGradient(
    width * 0.74 + driftX,
    height * 0.27 + driftY,
    2,
    width * 0.74 + driftX,
    height * 0.27 + driftY,
    Math.min(width, height) * 0.42
  );
  planetHalo.addColorStop(0, "rgba(255, 240, 214, 0.34)");
  planetHalo.addColorStop(0.24, "rgba(128, 184, 255, 0.24)");
  planetHalo.addColorStop(0.6, "rgba(45, 92, 182, 0.09)");
  planetHalo.addColorStop(1, "rgba(10, 20, 48, 0)");
  ctx.fillStyle = planetHalo;
  ctx.beginPath();
  ctx.arc(width * 0.74 + driftX, height * 0.27 + driftY, Math.min(width, height) * 0.42, 0, Math.PI * 2);
  ctx.fill();

  const warmMist = ctx.createRadialGradient(
    width * 0.16 - driftX * 0.5,
    height * 0.86 - driftY * 0.5,
    2,
    width * 0.16 - driftX * 0.5,
    height * 0.86 - driftY * 0.5,
    Math.min(width, height) * 0.36
  );
  warmMist.addColorStop(0, "rgba(255, 198, 158, 0.24)");
  warmMist.addColorStop(0.5, "rgba(155, 92, 168, 0.1)");
  warmMist.addColorStop(1, "rgba(20, 12, 32, 0)");
  ctx.fillStyle = warmMist;
  ctx.beginPath();
  ctx.arc(width * 0.16 - driftX * 0.5, height * 0.86 - driftY * 0.5, Math.min(width, height) * 0.36, 0, Math.PI * 2);
  ctx.fill();

  // Smooth multi-depth star parallax (zero choppy grid crosses)
  const farOff = positiveMod(now * 9 * driftScale, width);
  const midOff = positiveMod(now * 20 * driftScale, width);
  ctx.drawImage(assets.farStars, farOff * 2, 0, width * 2, height * 2, 0, Math.sin(now * 0.25) * 2.5, width, height);
  ctx.drawImage(assets.midStars, midOff * 2, 0, width * 2, height * 2, 0, Math.cos(now * 0.28) * 3.5, width, height);

  drawFloatingOrbLayer(ctx, width, height, now, driftScale, assets.orbs);
}

function drawMinimalBackground(ctx, width, height, now) {
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, "#101829");
  bg.addColorStop(1, "#060911");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Soft breathing studio ambient glow
  const gx = width * (0.5 + Math.sin(now * 0.25) * 0.14);
  const gy = height * (0.38 + Math.cos(now * 0.2) * 0.1);
  const rad = Math.max(width, height) * 0.58;
  const glow = ctx.createRadialGradient(gx, gy, 4, gx, gy, rad);
  glow.addColorStop(0, "rgba(77, 166, 255, 0.14)");
  glow.addColorStop(0.55, "rgba(108, 92, 231, 0.06)");
  glow.addColorStop(1, "rgba(6, 9, 17, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(gx, gy, rad, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Draw selected smooth background theme (`aurora`, `nebula`, `space`, or `minimal`) onto `ctx`.
 */
export function drawSpaceBackground(ctx, width, height, now = 0, driftScale = 1.0, bgStyle = "aurora") {
  const t = Number.isFinite(now) ? now : 0;
  if (bgStyle === "minimal") {
    drawMinimalBackground(ctx, width, height, t);
    return;
  }

  const assets = getSceneAssets(width, height);
  if (bgStyle === "nebula") {
    drawNebulaBackground(ctx, width, height, t, driftScale, assets);
  } else if (bgStyle === "space") {
    drawDeepSpaceBackground(ctx, width, height, t, driftScale, assets);
  } else {
    drawAuroraBackground(ctx, width, height, t, driftScale, assets);
  }
}

/**
 * Draw a 3D extruded translucent glass/neon platform slab with bevel thickness & specular rim.
 */
export function draw3DNoteSlab(ctx, { x, y, w, h, radius = 5, color, isActive = false, isPast = false, slideRatio = 0 }) {
  const r = Math.min(radius, w * 0.5, h * 0.5);
  const depthX = 3;
  const depthY = 5.5;

  ctx.save();

  if (isActive) {
    ctx.shadowColor = rgba(color, 0.85);
    ctx.shadowBlur = 16;
  }

  const wallFill = isPast
    ? darkenHex(color, 0.22)
    : isActive
      ? darkenHex(color, 0.45)
      : darkenHex(color, 0.28);
  ctx.beginPath();
  ctx.roundRect(x + depthX, y + depthY, w, h, r);
  ctx.fillStyle = wallFill;
  ctx.fill();

  ctx.fillStyle = wallFill;
  ctx.beginPath();
  ctx.moveTo(x + w - r * 0.35, y + 1);
  ctx.lineTo(x + w + depthX, y + depthY + 1);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fill();

  ctx.shadowBlur = 0;

  const topGrad = ctx.createLinearGradient(x, y, x, y + h);
  if (isActive) {
    topGrad.addColorStop(0, mixWhite(color, 0.62));
    topGrad.addColorStop(0.38, color);
    topGrad.addColorStop(1, darkenHex(color, 0.68));
  } else if (isPast) {
    topGrad.addColorStop(0, darkenHex(color, 0.52));
    topGrad.addColorStop(1, darkenHex(color, 0.3));
  } else {
    topGrad.addColorStop(0, mixWhite(color, 0.32));
    topGrad.addColorStop(0.45, darkenHex(color, 0.78));
    topGrad.addColorStop(1, darkenHex(color, 0.52));
  }

  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = topGrad;
  ctx.fill();

  ctx.beginPath();
  ctx.roundRect(x + 0.5, y + 0.5, Math.max(1, w - 1), Math.max(1, h - 1), r);
  ctx.strokeStyle = isActive
    ? rgba("#ffffff", 0.78)
    : rgba(mixWhite(color, 0.55), isPast ? 0.22 : 0.46);
  ctx.lineWidth = isActive ? 1.25 : 0.9;
  ctx.stroke();

  if (isActive && slideRatio > 0) {
    const slidW = Math.min(w, Math.max(6, w * slideRatio));
    ctx.beginPath();
    ctx.roundRect(x + 1, y + 1, Math.max(2, slidW - 2), 3.6, 2);
    ctx.fillStyle = rgba("#ffffff", 0.88);
    ctx.fill();
  }

  ctx.restore();
}
