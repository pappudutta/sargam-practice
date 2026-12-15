/**
 * Orbit Ring animation style (Stage 8).
 * Places the 12 swaras around a luminous dial; notes spiral inward to the ring
 * while an orb glides smoothly between swaras strictly as a function of `now`.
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
  SWARA_NEON_COLORS,
  drawSpaceBackground,
  getSwaraColor,
} from "../spaceBackground.js";
import { formatNoteLabel, midiToNoteName } from "../parser.js";
import {
  computeImpactEnergy,
  drawReactivePulse,
  drawCreatorOverlay,
} from "../creatorOverlay.js";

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
let bgStyle = "aurora";
let notationMode = "western";
let stageSettings = {};
let rawNotes = [];
let totalSongDuration = 0;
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
    cy = stageHeight > stageWidth ? stageHeight * 0.53 : stageHeight * 0.55;
    ringR = Math.max(56, Math.min(stageWidth, stageHeight) * 0.33);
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

    items = notes.map((note) => {
      const semitone = getSemitone(note.pitch);
      const angle = getAngleForSemitone(semitone);
      return {
        note,
        semitone,
        angle,
        nodeX: cx + Math.cos(angle) * ringR,
        nodeY: cy + Math.sin(angle) * ringR,
        color: getSwaraColor(note.pitch, saMidi) || instrumentColors[note.instrument] || defaultColor,
        displayLabel: formatNoteLabel(note, notationMode, saMidi),
      };
    });
  },

  onNote(_note) {},

  draw(ctx, now) {
    const impact = computeImpactEnergy(rawNotes, now, (n) => getSwaraColor(n.pitch, saMidi));

    // 1. Selected smooth atmospheric background + audio-reactive onset pulse
    drawSpaceBackground(ctx, stageWidth, stageHeight, now, 0.55, bgStyle);
    drawReactivePulse(ctx, stageWidth, stageHeight, impact.energy, impact.accentColor);

    let activeItem = null;
    for (const item of items) {
      if (item.note.time > now) break;
      if (now >= item.note.time && now < item.note.time + item.note.duration) {
        activeItem = item;
      }
    }

    const ringColor = activeItem ? activeItem.color : defaultColor;

    // 2. Subtle tilted 3D cosmic gyroscopic orbit rings rotating smoothly
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(now * 0.14);
    ctx.scale(1.16, 0.52);
    ctx.beginPath();
    ctx.arc(0, 0, ringR * 1.18, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(ringColor, 0.18);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.shadowColor = rgba(ringColor, 0.45);
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(mixWhite(ringColor, 0.35), 0.36);
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    // 3. Twelve vibrant colorful swara planet nodes around the cosmic dial
    for (let s = 0; s < 12; s += 1) {
      const a = getAngleForSemitone(s);
      const nx = cx + Math.cos(a) * ringR;
      const ny = cy + Math.sin(a) * ringR;
      const lx = cx + Math.cos(a) * (ringR + 19);
      const ly = cy + Math.sin(a) * (ringR + 19);
      const isLit = activeItem && activeItem.semitone === s;
      const nodeColor = SWARA_NEON_COLORS[s];

      ctx.save();
      if (isLit) {
        ctx.shadowColor = rgba(nodeColor, 0.9);
        ctx.shadowBlur = 12;
      }
      ctx.beginPath();
      ctx.arc(nx, ny, isLit ? 6.5 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = isLit ? "#ffffff" : rgba(nodeColor, 0.72);
      ctx.fill();
      ctx.restore();

      ctx.font = isLit
        ? "700 11px system-ui, -apple-system, sans-serif"
        : "600 10px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = isLit ? "#ffffff" : rgba(mixWhite(nodeColor, 0.45), 0.82);
      const westernStep = midiToNoteName(saMidi + s).replace(/-?\d+$/, "");
      const dialText = notationMode === "sargam" ? SWARA_NAMES[s] : westernStep;
      ctx.fillText(dialText, lx, ly);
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
      ctx.fillText(activeItem.displayLabel, cx, cy);
    } else {
      ctx.font = "600 13px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = "rgba(182, 198, 224, 0.65)";
      ctx.fillText(notationMode === "sargam" ? "SARGAM" : "NOTES", cx, cy);
    }
    ctx.textBaseline = "alphabetic";

    // 7. Smooth cosmic comet trail + 3D luminous traveler orb
    const orb = evaluateOrbAt(now);
    if (orb) {
      for (let i = 7; i >= 1; i -= 1) {
        const dt = i * 0.018;
        const past = evaluateOrbAt(now - dt);
        const nextPast = evaluateOrbAt(now - (i - 1) * 0.018);
        if (!past || !nextPast) continue;
        const u = 1 - i / 8;
        ctx.strokeStyle = rgba(mixWhite(past.color, 0.35), u * 0.42);
        ctx.lineWidth = Math.max(1.5, 11 * u);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(past.x, past.y);
        ctx.lineTo(nextPast.x, nextPast.y);
        ctx.stroke();
      }

      ctx.save();
      ctx.shadowColor = rgba(orb.color, 0.85);
      ctx.shadowBlur = 16;
      const grad = ctx.createRadialGradient(orb.x - 3, orb.y - 3, 1, orb.x, orb.y, 10);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.32, mixWhite(orb.color, 0.55));
      grad.addColorStop(0.75, orb.color);
      grad.addColorStop(1, darkenHex(orb.color, 0.52));
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, 10, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    }

    // 8. On-canvas Creator HUD overlay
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
