/**
 * Visual effects module (Stage 5: glow, ripple, particles, step break & fly-away).
 * Every effect is computed strictly as a function of `age = now - triggerTime`
 * so frame drops never cause visual drift.
 */

export const EFFECT_DURATIONS = {
  glow: 0.32,
  ripple: 0.46,
  particles: 0.58,
  stepBreak: 0.62,
};

/**
 * Parse a #RRGGBB hex color into { r, g, b }.
 * @param {string} hex
 */
export function parseHexColor(hex) {
  const clean = typeof hex === "string" ? hex.trim().replace(/^#/, "") : "";
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return { r: 77, g: 166, b: 255 }; // Default #4da6ff
}

export function rgba(hex, alpha) {
  const { r, g, b } = parseHexColor(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export function mixWhite(hex, amount = 0.5) {
  const { r, g, b } = parseHexColor(hex);
  const t = Math.max(0, Math.min(1, amount));
  const mr = Math.round(r + (255 - r) * t);
  const mg = Math.round(g + (255 - g) * t);
  const mb = Math.round(b + (255 - b) * t);
  const toHex = (n) => n.toString(16).padStart(2, "0");
  return `#${toHex(mr)}${toHex(mg)}${toHex(mb)}`;
}

export function darkenHex(hex, factor = 0.45) {
  const { r, g, b } = parseHexColor(hex);
  const f = Math.max(0, Math.min(1, factor));
  return `rgb(${Math.round(r * f)}, ${Math.round(g * f)}, ${Math.round(b * f)})`;
}

/**
 * Draw expanding ripple and radial glow at the hit point when 0 <= age <= EFFECT_DURATIONS.ripple.
 */
export function drawHitGlowAndRipple(ctx, hitX, screenY, age, color) {
  if (age < 0) return;

  if (age <= EFFECT_DURATIONS.glow) {
    const t = age / EFFECT_DURATIONS.glow;
    const glowRadius = 22 + t * 18;
    const glowAlpha = (1 - t) * 0.55;
    const grad = ctx.createRadialGradient(hitX, screenY, 2, hitX, screenY, glowRadius);
    grad.addColorStop(0, rgba(mixWhite(color, 0.7), glowAlpha));
    grad.addColorStop(0.5, rgba(color, glowAlpha * 0.6));
    grad.addColorStop(1, rgba(color, 0));

    ctx.beginPath();
    ctx.arc(hitX, screenY, glowRadius, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
  }

  if (age <= EFFECT_DURATIONS.ripple) {
    const t = age / EFFECT_DURATIONS.ripple;
    const radius = 8 + t * 44;
    const alpha = (1 - t) * 0.85;

    ctx.beginPath();
    ctx.arc(hitX, screenY, radius, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(mixWhite(color, 0.45), alpha);
    ctx.lineWidth = Math.max(1, 2.8 * (1 - t));
    ctx.stroke();

    // Secondary crisp inner ring
    if (t < 0.7) {
      const innerR = 5 + t * 28;
      ctx.beginPath();
      ctx.arc(hitX, screenY, innerR, 0, Math.PI * 2);
      ctx.strokeStyle = rgba("#ffffff", (0.7 - t) * 0.65);
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }
}

/**
 * Draw deterministic spark particles bursting from (hitX, screenY) on note impact.
 */
export function drawHitParticles(ctx, hitX, screenY, note, age, color) {
  if (age < 0 || age > EFFECT_DURATIONS.particles) return;

  const t = age / EFFECT_DURATIONS.particles;
  const count = 10;
  const seed = note.pitch * 37 + Math.round(note.time * 100) * 13;

  for (let i = 0; i < count; i += 1) {
    const h = Math.sin(seed + i * 91.7) * 10000;
    const frac = h - Math.floor(h);
    // Upward-biased fan spread (-155 deg to -25 deg in screen coordinates)
    const angle = -Math.PI * (0.14 + 0.72 * (i / (count - 1)) + (frac - 0.5) * 0.12);
    const speed = 68 + frac * 92;
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed;

    const px = hitX + vx * age;
    const py = screenY + vy * age + 0.5 * 340 * age * age;
    const radius = Math.max(0.8, (3.2 - t * 2.2) * (0.75 + frac * 0.45));
    const alpha = (1 - t) * (1 - t * 0.35);

    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fillStyle = i % 3 === 0 ? rgba("#ffffff", alpha) : rgba(mixWhite(color, 0.35), alpha);
    ctx.fill();
  }
}

/**
 * Draw a step breaking into 3 tumbling shards that fly away and fade out.
 */
export function drawBrokenStep(ctx, left, screenY, width, height, breakAge, color, label, labelX) {
  if (breakAge < 0 || breakAge > EFFECT_DURATIONS.stepBreak) return;

  const t = breakAge / EFFECT_DURATIONS.stepBreak;
  const alpha = Math.max(0, 1 - t);
  const shardCount = 3;
  const shardWidth = width / shardCount;

  // Drift slightly left with the scrolling timeline while tumbling downward
  const driftX = -breakAge * 36;
  const fallY = 0.5 * 360 * breakAge * breakAge;

  for (let i = 0; i < shardCount; i += 1) {
    const offsetIndex = i - 1; // -1, 0, +1
    const sx = left + i * shardWidth + shardWidth * 0.5 + driftX + offsetIndex * breakAge * 28;
    const sy = screenY + height * 0.5 + fallY + Math.abs(offsetIndex) * breakAge * 18;
    const angle = offsetIndex * breakAge * 2.4;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(angle);
    ctx.fillStyle = rgba(color, alpha * 0.85);
    ctx.fillRect(-shardWidth * 0.46, -height * 0.5, shardWidth * 0.92, height);
    ctx.fillStyle = rgba(mixWhite(color, 0.55), alpha * 0.9);
    ctx.fillRect(-shardWidth * 0.46, -height * 0.5, shardWidth * 0.92, 3);
    ctx.restore();
  }

  // Briefly float & fade the note label
  if (label && breakAge < 0.35) {
    const labelAlpha = (1 - breakAge / 0.35) * 0.85;
    ctx.font = "700 12px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = rgba("#ffffff", labelAlpha);
    ctx.fillText(label, labelX + driftX * 0.4, screenY - 8 - breakAge * 24);
  }
}
