/**
 * Orbit Ring animation style (Stage 8).
 * Places the 12 swaras around a luminous dial; notes spiral inward to the ring
 * while an orb glides smoothly between swaras strictly as a function of `now`.
 */

import {
  EFFECT_DURATIONS,
  rgba,
  mixWhite,
  drawHitGlowAndRipple,
  drawHitParticles,
} from "../effects.js";

const SWARA_NAMES = [
  "Sa", "re", "Re", "ga", "Ga", "Ma",
  "Ma#", "Pa", "dha", "Dha", "ni", "Ni",
];

let stageWidth = 448;
let stageHeight = 280;
let cx = 224;
let cy = 140;
let ringR = 86;
let saMidi = 60;
let defaultColor = "#4da6ff";
let instrumentColors = { piano: "#4da6ff" };

let items = [];

function getSemitone(pitch) {
  return (((pitch - saMidi) % 12) + 12) % 12;
}

function getAngleForSemitone(semitone) {
  return -Math.PI / 2 + (semitone / 12) * Math.PI * 2;
}

function lerpAngle(a, b, t, pitchDelta) {
  let diff = b - a;
  // Move clockwise when pitch rises, counter-clockwise when pitch drops
  if (pitchDelta > 0 && diff < 0) diff += Math.PI * 2;
  else if (pitchDelta < 0 && diff > 0) diff -= Math.PI * 2;
  else {
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
  }
  return a + diff * t;
}

function evaluateOrbAt(now) {
  if (items.length === 0) return null;

  const first = items[0];
  if (now <= first.note.time) {
    const progress = Math.max(0, Math.min(1, 1 - (first.note.time - now) / 0.7));
    const r = ringR * (0.4 + 0.6 * progress);
    return {
      x: cx + Math.cos(first.angle) * r,
      y: cy + Math.sin(first.angle) * r,
      color: first.color,
    };
  }

  for (let i = 0; i < items.length - 1; i += 1) {
    const curr = items[i];
    const next = items[i + 1];
    if (now >= curr.note.time && now <= next.note.time) {
      const span = Math.max(0.001, next.note.time - curr.note.time);
      const u = (now - curr.note.time) / span;
      // Smooth ease-in-out along the ring with gentle outward arc
      const eased = u * u * (3 - 2 * u);
      const angle = lerpAngle(
        curr.angle,
        next.angle,
        eased,
        next.note.pitch - curr.note.pitch
      );
      const arcLift = Math.sin(u * Math.PI) * 16;
      const r = ringR + arcLift;
      return {
        x: cx + Math.cos(angle) * r,
        y: cy + Math.sin(angle) * r,
        color: curr.color,
      };
    }
  }

  const last = items[items.length - 1];
  return {
    x: cx + Math.cos(last.angle) * ringR,
    y: cy + Math.sin(last.angle) * ringR,
    color: last.color,
  };
}

export default {
  name: "orbitRing",

  init(canvas, notes = [], settings = {}) {
    stageWidth = settings.width || canvas.clientWidth || canvas.width || 448;
    stageHeight = settings.height || canvas.clientHeight || canvas.height || 280;
    cx = stageWidth * 0.5;
    cy = stageHeight * 0.52;
    ringR = Math.max(58, Math.min(stageWidth, stageHeight) * 0.34);
    saMidi = settings.saMidi ?? 60;
    instrumentColors = settings.instrumentColors || { piano: "#4da6ff" };
    defaultColor = settings.defaultColor || "#4da6ff";

    items = notes.map((note) => {
      const semitone = getSemitone(note.pitch);
      const angle = getAngleForSemitone(semitone);
      return {
        note,
        semitone,
        angle,
        nodeX: cx + Math.cos(angle) * ringR,
        nodeY: cy + Math.sin(angle) * ringR,
        color: instrumentColors[note.instrument] || defaultColor,
      };
    });
  },

  onNote(_note) {},

  draw(ctx, now) {
    // 1. Radial dark background
    const bgGrad = ctx.createRadialGradient(cx, cy, 12, cx, cy, Math.max(stageWidth, stageHeight) * 0.7);
    bgGrad.addColorStop(0, "#172136");
    bgGrad.addColorStop(1, "#090d15");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, stageWidth, stageHeight);

    let activeItem = null;
    for (const item of items) {
      if (item.note.time > now) break;
      if (now >= item.note.time && now < item.note.time + item.note.duration) {
        activeItem = item;
      }
    }

    const ringColor = activeItem ? activeItem.color : defaultColor;

    // 2. Main orbit ring
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(ringColor, 0.28);
    ctx.lineWidth = 2;
    ctx.stroke();

    // 3. Twelve swara nodes around the dial
    for (let s = 0; s < 12; s += 1) {
      const a = getAngleForSemitone(s);
      const nx = cx + Math.cos(a) * ringR;
      const ny = cy + Math.sin(a) * ringR;
      const lx = cx + Math.cos(a) * (ringR + 18);
      const ly = cy + Math.sin(a) * (ringR + 18);
      const isLit = activeItem && activeItem.semitone === s;

      ctx.beginPath();
      ctx.arc(nx, ny, isLit ? 6 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = isLit ? "#ffffff" : "rgba(147, 161, 184, 0.4)";
      ctx.fill();

      ctx.font = isLit
        ? "700 11px system-ui, -apple-system, sans-serif"
        : "500 10px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = isLit ? mixWhite(ringColor, 0.65) : "rgba(147, 161, 184, 0.65)";
      ctx.fillText(SWARA_NAMES[s], lx, ly);
    }
    ctx.textBaseline = "alphabetic";

    // 4. Approaching note pulses moving inward along their swara ray
    for (const item of items) {
      const dt = item.note.time - now;
      if (dt < 0) continue;
      if (dt > 1.8) break;

      const approachR = ringR + dt * 52;
      const px = cx + Math.cos(item.angle) * approachR;
      const py = cy + Math.sin(item.angle) * approachR;
      const alpha = Math.max(0.15, 1 - dt / 1.8);

      ctx.beginPath();
      ctx.arc(px, py, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = rgba(item.color, alpha);
      ctx.fill();
    }

    // 5. Hit effects on the ring nodes when now passes note.time
    for (const item of items) {
      const age = now - item.note.time;
      if (age < 0) break;
      if (age > EFFECT_DURATIONS.particles) continue;
      if (now === 0 && item.note.time === 0) continue;

      drawHitGlowAndRipple(ctx, item.nodeX, item.nodeY, age, item.color);
      drawHitParticles(ctx, item.nodeX, item.nodeY, item.note, age, item.color);
    }

    // 6. Center active swara display
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (activeItem) {
      ctx.font = "700 28px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = mixWhite(activeItem.color, 0.55);
      ctx.fillText(activeItem.note.label, cx, cy);
    } else {
      ctx.font = "600 14px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = "rgba(147, 161, 184, 0.6)";
      ctx.fillText("SARGAM", cx, cy);
    }
    ctx.textBaseline = "alphabetic";

    // 7. Traveler orb gliding along the ring
    const orb = evaluateOrbAt(now);
    if (orb) {
      ctx.save();
      ctx.shadowColor = rgba(orb.color, 0.8);
      ctx.shadowBlur = 14;
      const grad = ctx.createRadialGradient(orb.x - 2, orb.y - 2, 1, orb.x, orb.y, 9);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.5, mixWhite(orb.color, 0.45));
      grad.addColorStop(1, orb.color);
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, 9, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    }
  },
};
