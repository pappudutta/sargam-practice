/**
 * Piano Roll animation style (Stage 8).
 * Notes fall top-to-bottom into a glowing horizontal hit line at the bottom,
 * rendered purely as a function of `now`.
 */

import {
  EFFECT_DURATIONS,
  rgba,
  mixWhite,
  darkenHex,
  drawHitGlowAndRipple,
  drawHitParticles,
} from "../effects.js";

let stageWidth = 448;
let stageHeight = 280;
let hitY = 230;
let scrollSpeed = 165;
let defaultColor = "#4da6ff";
let instrumentColors = { piano: "#4da6ff" };

let items = [];
let lowestPitch = 60;
let highestPitch = 72;

function getLaneX(pitch) {
  const padX = 30;
  const span = Math.max(12, highestPitch - lowestPitch);
  const usableW = Math.max(80, stageWidth - padX * 2);
  const norm = (pitch - lowestPitch) / span;
  return padX + norm * usableW;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export default {
  name: "pianoRoll",

  init(canvas, notes = [], settings = {}) {
    stageWidth = settings.width || canvas.clientWidth || canvas.width || 448;
    stageHeight = settings.height || canvas.clientHeight || canvas.height || 280;
    hitY = stageHeight - 44;
    scrollSpeed = settings.scrollSpeed ?? 165;
    instrumentColors = settings.instrumentColors || { piano: "#4da6ff" };
    defaultColor = settings.defaultColor || "#4da6ff";

    if (notes.length > 0) {
      lowestPitch = notes[0].pitch;
      highestPitch = notes[0].pitch;
      for (const n of notes) {
        if (n.pitch < lowestPitch) lowestPitch = n.pitch;
        if (n.pitch > highestPitch) highestPitch = n.pitch;
      }
    } else {
      lowestPitch = 60;
      highestPitch = 72;
    }

    const span = Math.max(12, highestPitch - lowestPitch);
    const laneWidth = Math.max(18, Math.min(34, (stageWidth - 60) / (span + 1) * 1.35));

    items = notes.map((note) => ({
      note,
      x: getLaneX(note.pitch),
      width: laneWidth,
      height: Math.max(18, note.duration * scrollSpeed - 4),
      color: instrumentColors[note.instrument] || defaultColor,
    }));
  },

  onNote(_note) {},

  draw(ctx, now) {
    // 1. Dark stage background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, stageHeight);
    bgGrad.addColorStop(0, "#101624");
    bgGrad.addColorStop(1, "#090d15");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, stageWidth, stageHeight);

    // 2. Subtle vertical pitch lane guides
    ctx.strokeStyle = "rgba(147, 161, 184, 0.08)";
    ctx.lineWidth = 1;
    for (let p = lowestPitch; p <= highestPitch; p += 2) {
      const lx = Math.round(getLaneX(p)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(lx, 8);
      ctx.lineTo(lx, hitY);
      ctx.stroke();
    }

    // Determine currently active note
    let activeItem = null;
    for (const item of items) {
      if (item.note.time > now) break;
      if (now >= item.note.time && now < item.note.time + item.note.duration) {
        activeItem = item;
      }
    }

    const barColor = activeItem ? activeItem.color : defaultColor;

    // 3. Horizontal hit line near bottom
    ctx.save();
    ctx.strokeStyle = activeItem
      ? rgba(mixWhite(barColor, 0.4), 0.9)
      : "rgba(147, 161, 184, 0.35)";
    ctx.lineWidth = activeItem ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.moveTo(12, hitY + 0.5);
    ctx.lineTo(stageWidth - 12, hitY + 0.5);
    ctx.stroke();
    ctx.restore();

    // 4. Falling note capsules (bottom edge reaches hitY at note.time)
    for (const item of items) {
      const { note, x, width, height, color } = item;
      const bottomY = hitY - (note.time - now) * scrollSpeed;
      const topY = bottomY - height;

      if (topY > stageHeight + 20) continue;
      if (bottomY < -20) break;

      const isPast = now >= note.time + note.duration;
      const isActive = item === activeItem;
      const fade = isPast ? Math.max(0, 1 - (now - (note.time + note.duration)) / 0.35) : 1;
      if (fade <= 0.02) continue;

      const left = x - width * 0.5;

      ctx.save();
      ctx.globalAlpha = fade;
      if (isActive) {
        ctx.shadowColor = rgba(color, 0.7);
        ctx.shadowBlur = 12;
      }

      roundRectPath(ctx, left, topY, width, height, 6);
      ctx.fillStyle = isActive ? color : isPast ? darkenHex(color, 0.35) : darkenHex(color, 0.52);
      ctx.fill();

      // Bright bottom landing cap
      roundRectPath(ctx, left, bottomY - 5, width, 5, 3);
      ctx.fillStyle = isActive ? "#ffffff" : mixWhite(color, 0.45);
      ctx.fill();

      // Label inside or right above bottom cap
      ctx.font = isActive
        ? "700 11px system-ui, -apple-system, sans-serif"
        : "600 10px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = isActive ? "#061324" : "#eef2f8";
      ctx.fillText(note.label, x, bottomY - 9);
      ctx.restore();
    }

    // 5. Bottom lane key pad strip
    ctx.fillStyle = "rgba(15, 21, 33, 0.9)";
    ctx.fillRect(0, hitY + 2, stageWidth, stageHeight - hitY - 2);

    if (activeItem) {
      ctx.beginPath();
      ctx.arc(activeItem.x, hitY + 18, 9, 0, Math.PI * 2);
      ctx.fillStyle = activeItem.color;
      ctx.fill();
      ctx.font = "700 11px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "#ffffff";
      ctx.fillText(activeItem.note.label, activeItem.x, hitY + 38);
    }

    // 6. Hit effects on hitY when now crosses note.time
    for (const item of items) {
      const age = now - item.note.time;
      if (age < 0) break;
      if (age > EFFECT_DURATIONS.particles) continue;
      if (now === 0 && item.note.time === 0) continue;

      drawHitGlowAndRipple(ctx, item.x, hitY, age, item.color);
      drawHitParticles(ctx, item.x, hitY, item.note, age, item.color);
    }
  },
};
