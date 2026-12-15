/**
 * Creator video overlay & audio-reactive pulse engine.
 * Renders cleanly inside the canvas so recorded .webm videos include the song title,
 * key/tempo subtitle, optional @handle watermark, live note badge (Western/Sargam),
 * and progress bar, plus a preview-only 9:16 Shorts/Reels safe-zone guide.
 */

import { rgba, mixWhite } from "./effects.js";
import { formatNoteLabel, midiToNoteName } from "./parser.js";

/**
 * Compute deterministic onset energy (0..1) and active note color strictly from `now`.
 */
export function computeImpactEnergy(notes, now, colorResolver) {
  if (!Array.isArray(notes) || notes.length === 0) {
    return { activeNote: null, energy: 0, accentColor: "#4dabf7" };
  }

  let activeNote = null;
  let lastOnset = null;

  for (let i = 0; i < notes.length; i += 1) {
    const n = notes[i];
    if (n.time > now) break;
    lastOnset = n;
    if (now >= n.time && now < n.time + n.duration) {
      activeNote = n;
    }
  }

  let energy = 0;
  if (lastOnset && now > 0) {
    const age = now - lastOnset.time;
    if (age >= 0 && age < 0.36) {
      energy = Math.pow(1 - age / 0.36, 1.8);
    }
  }

  const refNote = activeNote || lastOnset || notes[0];
  const accentColor = colorResolver ? colorResolver(refNote) : "#4dabf7";
  return { activeNote, energy, accentColor };
}

/**
 * Draw subtle audio-reactive ambient pulse behind stage content.
 */
export function drawReactivePulse(ctx, width, height, energy, color) {
  if (!energy || energy <= 0.01) return;
  const rad = Math.max(width, height) * 0.52;
  const cx = width * 0.5;
  const cy = height * 0.5;
  const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
  g.addColorStop(0, rgba(mixWhite(color, 0.25), energy * 0.16));
  g.addColorStop(0.55, rgba(color, energy * 0.07));
  g.addColorStop(1, rgba(color, 0));
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

/**
 * Draw in-canvas Title / Scale header, live note HUD, @handle watermark, and safe-zone guide.
 */
export function drawCreatorOverlay(ctx, {
  width,
  height,
  now,
  totalDuration = 0,
  activeNote = null,
  energy = 0,
  accentColor = "#4dabf7",
  settings = {},
}) {
  const isVertical = height > width;
  const safeTop = isVertical ? 28 : 12;
  const marginX = isVertical ? 14 : 16;

  if (settings.showOverlay !== false) {
    const notationMode = settings.notationMode || "western";
    const saMidi = settings.saMidi ?? 60;
    const keyLabel = settings.saLabel || midiToNoteName(saMidi) || "C4";
    const tempo = settings.tempo ? `${Math.round(settings.tempo)} BPM` : "";
    const inst = settings.instrumentName || "";
    const handle = String(settings.creatorHandle || "").trim();
    const title = String(settings.videoTitle || "").trim() || "Melody Visualizer";

    const pillH = isVertical ? 48 : 42;
    const pillW = Math.min(isVertical ? width - marginX * 2 : 380, width - marginX * 2);
    const pillX = isVertical ? marginX : marginX;
    const pillY = safeTop;

    ctx.save();

    // Frosted cosmic header card
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, 12);
    ctx.fillStyle = "rgba(6, 10, 20, 0.62)";
    ctx.fill();
    ctx.strokeStyle = rgba(mixWhite(accentColor, 0.45), 0.28 + energy * 0.32);
    ctx.lineWidth = 1;
    ctx.stroke();

    // Active note badge on the right side of the header card
    const badgeW = isVertical ? 64 : 62;
    const badgeH = pillH - 12;
    const badgeX = pillX + pillW - badgeW - 7;
    const badgeY = pillY + 6;
    const noteText = activeNote
      ? formatNoteLabel(activeNote, notationMode, saMidi)
      : "READY";

    ctx.beginPath();
    ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 8);
    ctx.fillStyle = activeNote
      ? rgba(accentColor, 0.22 + energy * 0.25)
      : "rgba(255, 255, 255, 0.06)";
    ctx.fill();
    ctx.strokeStyle = activeNote
      ? rgba(mixWhite(accentColor, 0.55), 0.72)
      : "rgba(255, 255, 255, 0.14)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = activeNote
      ? (noteText.length > 4 ? "700 10px system-ui, -apple-system, sans-serif" : "700 13px system-ui, -apple-system, sans-serif")
      : "600 9px system-ui, -apple-system, sans-serif";
    ctx.fillStyle = activeNote ? "#ffffff" : "rgba(180, 196, 224, 0.72)";
    ctx.fillText(noteText, badgeX + badgeW * 0.5, badgeY + badgeH * 0.5);

    // Song title + metadata subtitle on the left
    const textX = pillX + 12;
    const maxTextW = badgeX - textX - 10;

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.font = `700 ${isVertical ? 13 : 12}px system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = "#f4f7ff";
    ctx.fillText(title, textX, pillY + (isVertical ? 20 : 18), Math.max(40, maxTextW));

    const metaParts = [inst, tempo, `Key ${keyLabel}`].filter(Boolean);
    if (handle) metaParts.push(handle);
    ctx.font = "500 10px system-ui, -apple-system, sans-serif";
    ctx.fillStyle = "rgba(182, 198, 224, 0.78)";
    ctx.fillText(metaParts.join(" · "), textX, pillY + (isVertical ? 36 : 32), Math.max(40, maxTextW));

    // Subtle integrated timeline progress hairline along bottom edge of card
    if (totalDuration > 0 && now > 0) {
      const ratio = Math.max(0, Math.min(1, now / totalDuration));
      const trackX = pillX + 10;
      const trackW = pillW - 20;
      const trackY = pillY + pillH - 3.5;

      ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
      ctx.fillRect(trackX, trackY, trackW, 2);

      ctx.fillStyle = mixWhite(accentColor, 0.35);
      ctx.fillRect(trackX, trackY, trackW * ratio, 2);
    }

    ctx.restore();
  }

  // Preview-only 9:16 TikTok / Reels / Shorts Safe-Zone Guide (always disabled in render.js export)
  if (settings.showSafeZone && isVertical) {
    ctx.save();
    const bottomMaskH = Math.round(height * 0.18);
    const rightMaskW = Math.round(width * 0.14);
    const topMaskH = 22;

    ctx.fillStyle = "rgba(255, 76, 106, 0.12)";
    ctx.fillRect(0, 0, width, topMaskH);
    ctx.fillRect(0, height - bottomMaskH, width, bottomMaskH);
    ctx.fillRect(width - rightMaskW, topMaskH, rightMaskW, height - topMaskH - bottomMaskH);

    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(255, 118, 140, 0.65)";
    ctx.lineWidth = 1;
    ctx.strokeRect(8, topMaskH + 2, width - rightMaskW - 8, height - bottomMaskH - topMaskH - 4);
    ctx.setLineDash([]);

    ctx.font = "600 9px system-ui, -apple-system, sans-serif";
    ctx.fillStyle = "rgba(255, 175, 190, 0.9)";
    ctx.textAlign = "center";
    ctx.fillText("TikTok / Reels / Shorts Captions Zone", width * 0.5, height - bottomMaskH + 16);
    ctx.restore();
  }
}
