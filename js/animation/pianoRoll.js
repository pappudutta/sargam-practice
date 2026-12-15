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
import {
  drawSpaceBackground,
  draw3DNoteSlab,
  getSwaraColor,
} from "../spaceBackground.js";
import { formatNoteLabel, midiToNoteName } from "../parser.js";
import {
  computeImpactEnergy,
  drawReactivePulse,
  drawCreatorOverlay,
} from "../creatorOverlay.js";

const BLACK_KEY_PCS = new Set([1, 3, 6, 8, 10]);

let stageWidth = 448;
let stageHeight = 280;
let hitY = 230;
let keyDockH = 54;
let scrollSpeed = 165;
let saMidi = 60;
let bgStyle = "aurora";
let notationMode = "western";
let stageSettings = {};
let rawNotes = [];
let totalSongDuration = 0;
let defaultColor = "#4da6ff";
let instrumentColors = { piano: "#4da6ff" };

let items = [];
let minKeyPitch = 60;
let maxKeyPitch = 72;
let laneColW = 20;
let laneStartX = 30;

function getLaneX(pitch) {
  return laneStartX + (pitch - minKeyPitch) * laneColW;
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
    const isVert = stageHeight > stageWidth;
    keyDockH = isVert ? 62 : 48;
    hitY = stageHeight - keyDockH - (isVert ? 22 : 8);
    scrollSpeed = settings.scrollSpeed ?? 165;
    saMidi = settings.saMidi ?? 60;
    bgStyle = settings.bgStyle || "aurora";
    notationMode = settings.notationMode || "western";
    stageSettings = settings;
    rawNotes = notes;
    totalSongDuration = notes.length > 0
      ? Math.max(...notes.map((n) => n.time + n.duration))
      : 0;
    instrumentColors = settings.instrumentColors || { piano: "#4da6ff" };
    defaultColor = settings.defaultColor || "#4da6ff";

    let low = 60;
    let high = 72;
    if (notes.length > 0) {
      low = notes[0].pitch;
      high = notes[0].pitch;
      for (const n of notes) {
        if (n.pitch < low) low = n.pitch;
        if (n.pitch > high) high = n.pitch;
      }
    }

    minKeyPitch = Math.max(21, low - 1);
    maxKeyPitch = Math.min(108, Math.max(minKeyPitch + 12, high + 1));
    const keyCount = maxKeyPitch - minKeyPitch + 1;
    laneColW = Math.max(12, Math.min(28, (stageWidth - 24) / keyCount));
    const totalKeysW = keyCount * laneColW;
    laneStartX = (stageWidth - totalKeysW) * 0.5 + laneColW * 0.5;
    const laneWidth = Math.max(10, laneColW - 2.5);

    items = notes.map((note) => ({
      note,
      x: getLaneX(note.pitch),
      width: laneWidth,
      height: Math.max(18, note.duration * scrollSpeed - 4),
      color: getSwaraColor(note.pitch, saMidi) || instrumentColors[note.instrument] || defaultColor,
      displayLabel: formatNoteLabel(note, notationMode, saMidi),
    }));
  },

  onNote(_note) {},

  draw(ctx, now) {
    const impact = computeImpactEnergy(rawNotes, now, (n) => getSwaraColor(n.pitch, saMidi));

    // 1. Selected smooth atmospheric background + audio-reactive onset pulse
    drawSpaceBackground(ctx, stageWidth, stageHeight, now, 0.75, bgStyle);
    drawReactivePulse(ctx, stageWidth, stageHeight, impact.energy, impact.accentColor);

    // 2. Subtle cosmic lane guide beams
    ctx.strokeStyle = "rgba(155, 198, 255, 0.07)";
    ctx.lineWidth = 1;
    for (let p = minKeyPitch; p <= maxKeyPitch; p += 1) {
      if (BLACK_KEY_PCS.has(((p % 12) + 12) % 12)) continue;
      const lx = Math.round(getLaneX(p)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(lx, 8);
      ctx.lineTo(lx, hitY);
      ctx.stroke();
    }

    // Determine currently active note
    const activeItem = items.find(
      (item) => now >= item.note.time && now < item.note.time + item.note.duration
    ) || null;
    const barColor = activeItem ? activeItem.color : defaultColor;

    // 3. Luminous aurora hit horizon near bottom
    ctx.save();
    ctx.shadowColor = activeItem ? rgba(barColor, 0.85) : "rgba(116, 212, 255, 0.25)";
    ctx.shadowBlur = activeItem ? 14 : 6;
    ctx.strokeStyle = activeItem
      ? rgba(mixWhite(barColor, 0.55), 0.95)
      : "rgba(155, 198, 255, 0.4)";
    ctx.lineWidth = activeItem ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.moveTo(8, hitY + 0.5);
    ctx.lineTo(stageWidth - 8, hitY + 0.5);
    ctx.stroke();
    ctx.restore();

    // 4. Falling 3D beveled crystal note blocks
    for (const item of items) {
      const { note, x, width, height, color, displayLabel } = item;
      const bottomY = hitY - (note.time - now) * scrollSpeed;
      const topY = bottomY - height;

      if (topY > hitY + 8) continue;
      if (bottomY < -20) break;

      const isPast = now >= note.time + note.duration;
      const isActive = item === activeItem;
      const fade = isPast ? Math.max(0, 1 - (now - (note.time + note.duration)) / 0.35) : 1;
      if (fade <= 0.02) continue;

      const left = x - width * 0.5;

      ctx.save();
      ctx.globalAlpha = fade;

      draw3DNoteSlab(ctx, {
        x: left,
        y: topY,
        w: width,
        h: height,
        radius: 5,
        color,
        isActive,
        isPast,
        slideRatio: 0,
      });

      // Bright glowing bottom landing edge
      ctx.beginPath();
      ctx.roundRect(left, bottomY - 5, width, 5, 3);
      ctx.fillStyle = isActive ? "#ffffff" : mixWhite(color, 0.55);
      ctx.fill();

      ctx.font = isActive
        ? "700 10px system-ui, -apple-system, sans-serif"
        : "600 9px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = isActive ? "#061324" : "#f4f8ff";
      ctx.fillText(displayLabel, x, bottomY - 8, Math.max(8, width - 2));
      ctx.restore();
    }

    // 5. Glowing 3D Miniature Piano Keyboard Dock
    ctx.fillStyle = "rgba(5, 8, 18, 0.9)";
    ctx.fillRect(0, hitY + 2, stageWidth, stageHeight - hitY - 2);

    const activePitch = activeItem ? activeItem.note.pitch : null;
    const keyTop = hitY + 4;
    const whiteH = keyDockH - 8;
    const blackH = Math.round(whiteH * 0.62);

    // Draw natural (white) keys first, then raised black keys on top
    for (const passBlack of [false, true]) {
      for (let p = minKeyPitch; p <= maxKeyPitch; p += 1) {
        const pc = ((p % 12) + 12) % 12;
        const isBlack = BLACK_KEY_PCS.has(pc);
        if (isBlack !== passBlack) continue;

        const kxCenter = getLaneX(p);
        const kw = isBlack ? Math.max(7, laneColW * 0.72) : Math.max(9, laneColW - 1.5);
        const kh = isBlack ? blackH : whiteH;
        const isLit = activePitch === p;
        const pressOffset = isLit ? 2 : 0;
        const keyColor = getSwaraColor(p, saMidi);

        ctx.save();
        if (isLit) {
          ctx.shadowColor = rgba(keyColor, 0.95);
          ctx.shadowBlur = 14;
        }
        ctx.beginPath();
        ctx.roundRect(kxCenter - kw * 0.5, keyTop + pressOffset, kw, kh - pressOffset, [2, 2, 4, 4]);
        if (isLit) {
          const litGrad = ctx.createLinearGradient(0, keyTop, 0, keyTop + kh);
          litGrad.addColorStop(0, mixWhite(keyColor, 0.55));
          litGrad.addColorStop(1, keyColor);
          ctx.fillStyle = litGrad;
        } else if (isBlack) {
          ctx.fillStyle = "rgba(18, 24, 38, 0.96)";
        } else {
          const wGrad = ctx.createLinearGradient(0, keyTop, 0, keyTop + kh);
          wGrad.addColorStop(0, "rgba(218, 228, 246, 0.88)");
          wGrad.addColorStop(1, "rgba(165, 182, 212, 0.82)");
          ctx.fillStyle = wGrad;
        }
        ctx.fill();

        ctx.strokeStyle = isLit ? "#ffffff" : isBlack ? "rgba(70, 90, 130, 0.55)" : "rgba(10, 16, 30, 0.5)";
        ctx.lineWidth = 0.8;
        ctx.stroke();

        if (isLit) {
          ctx.font = "700 9px system-ui, -apple-system, sans-serif";
          ctx.textAlign = "center";
          ctx.fillStyle = "#061324";
          ctx.fillText(activeItem.displayLabel, kxCenter, keyTop + kh - 6, kw + 4);
        } else if (!isBlack && pc === 0 && laneColW >= 13) {
          ctx.font = "600 8px system-ui, -apple-system, sans-serif";
          ctx.textAlign = "center";
          ctx.fillStyle = "rgba(15, 23, 42, 0.65)";
          ctx.fillText(midiToNoteName(p), kxCenter, keyTop + kh - 5);
        }
        ctx.restore();
      }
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

    // 7. On-canvas Creator HUD overlay
    drawCreatorOverlay(ctx, {
      width: stageWidth,
      height: stageHeight,
      now,
      totalDuration: totalSongDuration,
      activeNote: impact.activeNote,
      energy: impact.energy,
      accentColor: impact.accentColor,
      settings: stageSettings,
    });
  },
};
