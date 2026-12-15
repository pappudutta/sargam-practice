/**
 * Bouncing Ball animation style (Stage 5: effects & instrument colors).
 * Uses "up is positive" coordinates internally and converts to canvas Y on draw.
 * Never holds its own timer — every frame computes steps, ball arc, and effects purely from `now`.
 */

import {
  EFFECT_DURATIONS,
  rgba,
  mixWhite,
  darkenHex,
  drawHitGlowAndRipple,
  drawHitParticles,
  drawBrokenStep,
} from "../effects.js";
import {
  drawSpaceBackground,
  draw3DNoteSlab,
  getSwaraColor,
} from "../spaceBackground.js";
import { formatNoteLabel } from "../parser.js";
import {
  computeImpactEnergy,
  drawReactivePulse,
  drawCreatorOverlay,
} from "../creatorOverlay.js";

const BALL_RADIUS = 11.5;
const APPROACH_DURATION = 0.65;

let stageWidth = 448;
let stageHeight = 280;
let hitX = 120;
let scrollSpeed = 175;
let gravityScale = 1.0;
let holdMode = "slide";
let saMidi = 60;
let bgStyle = "aurora";
let notationMode = "western";
let stageSettings = {};
let rawNotes = [];
let totalSongDuration = 0;
let instrumentColors = { piano: "#4da6ff" };
let defaultColor = "#4da6ff";

let steps = [];
let anchorSteps = [];
let segments = [];
let lowestPitch = 60;
let highestPitch = 72;
let baseY = 40;
let heightPerSemitone = 10;

/**
 * Convert an "up is positive" Y coordinate to canvas screen Y.
 * @param {number} y
 * @returns {number}
 */
function toScreenY(y) {
  return stageHeight - y;
}

/**
 * Compute clamped "up is positive" height for a MIDI pitch.
 * @param {number} pitch
 * @returns {number}
 */
function getStepY(pitch) {
  const isVert = stageHeight > stageWidth;
  const bottomMargin = isVert ? 74 : 36;
  const topHeadroom = isVert ? 106 : 80;
  const raw = baseY + (pitch - lowestPitch) * heightPerSemitone;
  return Math.max(bottomMargin, Math.min(stageHeight - topHeadroom, raw));
}

/**
 * Build a parabolic bounce segment from (tStart, yStart) to (tEnd, yEnd).
 */
function createArcSegment(tStart, yStart, tEnd, yEnd) {
  const T = tEnd - tStart;
  if (T <= 0.001) {
    return { tStart, tEnd, yStart, yEnd, vy: 0, g: 0, isRest: true };
  }

  const dy = yEnd - yStart;
  const maxAllowedY = stageHeight - BALL_RADIUS - 8;
  const clearance = Math.min(72, Math.max(12, 46 * Math.sqrt(T))) * gravityScale;
  const apexY = Math.min(maxAllowedY, Math.max(yStart, yEnd) + clearance);

  const h0 = Math.max(2, apexY - yStart);
  const h1 = Math.max(2, apexY - yEnd);
  const sqrtG = (Math.sqrt(2 * h0) + Math.sqrt(2 * h1)) / T;
  const g = sqrtG * sqrtG;
  const vy = (dy + 0.5 * g * T * T) / T;

  return { tStart, tEnd, yStart, yEnd, vy, g, isRest: false };
}

function createSlideSegment(tStart, tEnd, y) {
  return { tStart, tEnd, yStart: y, yEnd: y, vy: 0, g: 0, isSlide: true };
}

function getTypicalDuration(noteSteps) {
  if (!noteSteps.length) return 0.6;
  const sorted = noteSteps.map((s) => s.note.duration).sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] || 0.6;
}

/**
 * Precompute parabolic bounce and smooth slide segments from sorted steps.
 * A ball never bounces multiple times on the same bar: on long bars it lands once,
 * slides smoothly along the bar surface, and launches off cleanly toward the next note.
 */
function buildBallSegments() {
  segments = [];
  anchorSteps = [];
  if (steps.length === 0) return;

  const typicalBeat = getTypicalDuration(steps);

  for (const step of steps) {
    step.breakTime =
      step.note.duration > typicalBeat * 1.25
        ? step.note.time + step.note.duration
        : step.note.time;

    const prev = anchorSteps[anchorSteps.length - 1];
    if (prev && Math.abs(step.note.time - prev.note.time) <= 0.002) {
      if (step.note.pitch >= prev.note.pitch) {
        anchorSteps[anchorSteps.length - 1] = step;
      }
    } else {
      anchorSteps.push(step);
    }
  }

  const first = anchorSteps[0];
  segments.push(
    createArcSegment(
      first.note.time - APPROACH_DURATION,
      first.y,
      first.note.time,
      first.y
    )
  );

  for (let i = 0; i < anchorSteps.length; i += 1) {
    const curr = anchorSteps[i];
    const barEnd = curr.note.time + curr.note.duration;
    // Slide on any bar that is relatively longer than the beat OR >= 0.72s (~120px+ wide)
    const isLongBar =
      curr.note.duration > typicalBeat * 1.25 || curr.note.duration >= 0.72;

    if (i < anchorSteps.length - 1) {
      const next = anchorSteps[i + 1];

      if (holdMode === "slide" && isLongBar) {
        const hasRestGap = next.note.time - barEnd > 0.05;
        const hopTime = Math.min(0.42, curr.note.duration * 0.4);
        const launchTime = hasRestGap
          ? Math.max(curr.note.time, barEnd - 0.05)
          : Math.max(curr.note.time, next.note.time - hopTime);

        curr.breakTime = launchTime;
        if (launchTime > curr.note.time + 0.01) {
          segments.push(createSlideSegment(curr.note.time, launchTime, curr.y));
        }
        segments.push(createArcSegment(launchTime, curr.y, next.note.time, next.y));
      } else {
        curr.breakTime = curr.note.time;
        segments.push(
          createArcSegment(curr.note.time, curr.y, next.note.time, next.y)
        );
      }
    } else {
      // Final bar: land once and slide smoothly across its duration without extra bounces
      curr.breakTime = barEnd;
      segments.push(createSlideSegment(curr.note.time, barEnd, curr.y));
    }
  }
}

/**
 * Evaluate the ball's bottom Y, surface reference Y, color, and slide state at `now`.
 */
function evaluateBallAt(now) {
  if (anchorSteps.length === 0 || segments.length === 0) {
    return null;
  }

  let color = anchorSteps[0].color;
  let impactAge = 99;
  for (let i = anchorSteps.length - 1; i >= 0; i -= 1) {
    if (now >= anchorSteps[i].note.time) {
      impactAge = now - anchorSteps[i].note.time;
      color = anchorSteps[i].color;
      break;
    }
  }

  const firstSeg = segments[0];
  if (now <= firstSeg.tStart) {
    return { bottomY: firstSeg.yStart, refY: firstSeg.yStart, impactAge: 99, color, isSliding: false };
  }

  const lastSeg = segments[segments.length - 1];
  if (now >= lastSeg.tEnd) {
    return { bottomY: lastSeg.yEnd, refY: lastSeg.yEnd, impactAge, color, isSliding: false };
  }

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (now >= seg.tStart && now <= seg.tEnd) {
      if (seg.isSlide) {
        return { bottomY: seg.yStart, refY: seg.yStart, impactAge, color, isSliding: true };
      }
      const s = now - seg.tStart;
      const bottomY = seg.yStart + seg.vy * s - 0.5 * seg.g * s * s;
      const progress = (now - seg.tStart) / (seg.tEnd - seg.tStart);
      const refY = seg.yStart + (seg.yEnd - seg.yStart) * progress;
      return { bottomY, refY, impactAge, color, isSliding: false };
    }
  }

  return { bottomY: lastSeg.yEnd, refY: lastSeg.yEnd, impactAge, color, isSliding: false };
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

function drawBall(ctx, now) {
  const ball = evaluateBallAt(now);
  if (!ball) return;

  const { color } = ball;

  // Clock-derived smooth ribbon comet trail arcing behind the ball in space
  const ribbonPoints = [];
  const trailCount = 10;
  const trailWindow = ball.isSliding ? 0.16 : 0.14;
  for (let i = 0; i <= trailCount; i += 1) {
    const dt = (trailWindow * i) / trailCount;
    const past = evaluateBallAt(now - dt);
    if (!past) break;
    const px = hitX - dt * scrollSpeed * 0.42;
    const py = toScreenY(past.bottomY + BALL_RADIUS);
    ribbonPoints.push({ x: px, y: py, color: past.color, u: 1 - i / trailCount });
  }

  for (let i = ribbonPoints.length - 1; i > 0; i -= 1) {
    const p1 = ribbonPoints[i];
    const p2 = ribbonPoints[i - 1];
    const alpha = Math.pow(p1.u, 1.5) * 0.48;
    ctx.strokeStyle = rgba(mixWhite(p1.color, 0.35), alpha);
    ctx.lineWidth = Math.max(1.5, BALL_RADIUS * 1.35 * p1.u);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }

  if (ball.isSliding) {
    const surfY = toScreenY(ball.bottomY);
    const wakeGrad = ctx.createLinearGradient(hitX - 34, surfY, hitX, surfY);
    wakeGrad.addColorStop(0, rgba(color, 0));
    wakeGrad.addColorStop(1, rgba(mixWhite(color, 0.72), 0.9));
    ctx.strokeStyle = wakeGrad;
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(hitX - 34, surfY);
    ctx.lineTo(hitX, surfY);
    ctx.stroke();
  }

  // Landing squash in the first 70ms after impact, keeping bottom pinned
  let scaleX = 1;
  let scaleY = 1;
  if (ball.impactAge >= 0 && ball.impactAge < 0.07) {
    const squash = (1 - ball.impactAge / 0.07) * 0.18;
    scaleX = 1 + squash;
    scaleY = 1 - squash * 0.85;
  }

  const rx = BALL_RADIUS * scaleX;
  const ry = BALL_RADIUS * scaleY;
  const centerY = toScreenY(ball.bottomY + ry);

  // Soft 3D drop shadow projected onto the step below
  const heightAbove = Math.max(0, ball.bottomY - ball.refY);
  const shadowScale = Math.max(0.35, 1 - heightAbove / 110);
  const shadowAlpha = Math.max(0.12, 0.48 * shadowScale);
  ctx.beginPath();
  ctx.ellipse(hitX, toScreenY(ball.refY) + 1.5, 12 * shadowScale, 3.6 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(0, 0, 0, ${shadowAlpha.toFixed(2)})`;
  ctx.fill();

  // Outer volumetric glow intensifies right on impact
  const impactBoost = ball.impactAge >= 0 && ball.impactAge < 0.24
    ? 1 - ball.impactAge / 0.24
    : 0;

  ctx.save();
  const auraR = Math.max(rx, ry) * (2.3 + impactBoost * 0.7);
  const auraGrad = ctx.createRadialGradient(hitX, centerY, rx * 0.3, hitX, centerY, auraR);
  auraGrad.addColorStop(0, rgba(mixWhite(color, 0.4), 0.34 + impactBoost * 0.28));
  auraGrad.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = auraGrad;
  ctx.beginPath();
  ctx.arc(hitX, centerY, auraR, 0, Math.PI * 2);
  ctx.fill();

  ctx.shadowColor = rgba(color, 0.75 + impactBoost * 0.25);
  ctx.shadowBlur = 15 + impactBoost * 12;

  const grad = ctx.createRadialGradient(
    hitX - rx * 0.34,
    centerY - ry * 0.36,
    rx * 0.1,
    hitX,
    centerY,
    Math.max(rx, ry)
  );
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(0.28, mixWhite(color, 0.65));
  grad.addColorStop(0.76, color);
  grad.addColorStop(1, darkenHex(color, 0.55));

  ctx.beginPath();
  ctx.ellipse(hitX, centerY, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();

  // Crisp secondary cosmic rim crescent for realistic 3D glass sphere feel
  ctx.strokeStyle = rgba(mixWhite(color, 0.75), 0.55);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.ellipse(hitX, centerY, rx - 0.8, ry - 0.8, 0, 0.2, Math.PI * 0.9);
  ctx.stroke();
  ctx.restore();
}

export default {
  name: "bouncingBall",

  /**
   * Prepare step coordinates, instrument colors, and parabolic bounce segments.
   * @param {HTMLCanvasElement} canvas
   * @param {Array} notes
   * @param {object} [settings]
   */
  init(canvas, notes = [], settings = {}) {
    stageWidth = settings.width || canvas.clientWidth || canvas.width || 448;
    stageHeight = settings.height || canvas.clientHeight || canvas.height || 280;
    hitX = Math.round(stageWidth * 0.27);
    scrollSpeed = settings.scrollSpeed ?? 175;
    gravityScale = settings.gravity ?? 1.0;
    holdMode = settings.holdMode ?? "slide";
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

    const isVert = stageHeight > stageWidth;
    const bottomMargin = isVert ? 74 : 36;
    const topHeadroom = isVert ? 106 : 80;
    const usableHeight = Math.max(60, stageHeight - bottomMargin - topHeadroom);
    const semitoneSpan = Math.max(12, highestPitch - lowestPitch);
    const maxStepPerSemitone = Math.max(13, Math.round(usableHeight * 0.042));
    heightPerSemitone = Math.min(maxStepPerSemitone, usableHeight / semitoneSpan);

    const actualSpanPx = (highestPitch - lowestPitch) * heightPerSemitone;
    baseY = bottomMargin + (usableHeight - actualSpanPx) * 0.35;

    steps = notes.map((note) => ({
      note,
      y: getStepY(note.pitch),
      width: Math.max(20, note.duration * scrollSpeed - 5),
      color: getSwaraColor(note.pitch, saMidi) || instrumentColors[note.instrument] || defaultColor,
      displayLabel: formatNoteLabel(note, notationMode, saMidi),
      breakTime: note.time,
    }));

    buildBallSegments();
  },

  /**
   * Optional note-hit hook (effects themselves evaluate purely from `now`).
   * @param {object} _note
   */
  onNote(_note) {},

  /**
   * Draw stage, hit line, scrolling/breaking steps, hit effects, and bouncing ball.
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} now - Song time in seconds relative to playbackStartTime
   */
  draw(ctx, now) {
    const impact = computeImpactEnergy(rawNotes, now, (n) => getSwaraColor(n.pitch, saMidi));

    // 1. Selected smooth atmospheric background + subtle audio-reactive onset pulse
    drawSpaceBackground(ctx, stageWidth, stageHeight, now, 1.0, bgStyle);
    drawReactivePulse(ctx, stageWidth, stageHeight, impact.energy, impact.accentColor);

    // Subtle vertical laser hit-guide at hitX
    const beamGrad = ctx.createLinearGradient(0, 70, 0, stageHeight - 30);
    beamGrad.addColorStop(0, rgba(impact.accentColor, 0));
    beamGrad.addColorStop(0.5, rgba(mixWhite(impact.accentColor, 0.45), 0.14 + impact.energy * 0.18));
    beamGrad.addColorStop(1, rgba(impact.accentColor, 0));
    ctx.strokeStyle = beamGrad;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(hitX, 70);
    ctx.lineTo(hitX, stageHeight - 30);
    ctx.stroke();

    // 2. Subtle cosmic depth pitch guides
    ctx.strokeStyle = "rgba(155, 198, 255, 0.07)";
    ctx.lineWidth = 1;
    for (let p = lowestPitch; p <= highestPitch; p += 4) {
      const sy = Math.round(toScreenY(getStepY(p))) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(stageWidth, sy);
      ctx.stroke();
    }

    const activeSet = new Set();
    for (const step of steps) {
      if (step.note.time > now) break;
      if (now >= step.note.time && now < step.note.time + step.note.duration) {
        activeSet.add(step);
      }
    }

    // 3. Floating 3D beveled crystal steps + step break & fly-away
    const capOffset = 8;
    const stepHeight = 12;

    for (const step of steps) {
      const { note, y, width, color, breakTime } = step;
      const stepX = hitX + (note.time - now) * scrollSpeed;
      const left = stepX - capOffset;

      if (left + width < -40) continue;
      if (left > stageWidth + 24) break;

      const screenY = toScreenY(y);
      const breakAge = now - breakTime;

      if (breakAge > 0) {
        if (breakAge <= EFFECT_DURATIONS.stepBreak) {
          drawBrokenStep(ctx, left, screenY, width, stepHeight, breakAge, color, step.displayLabel, stepX);
        }
        continue;
      }

      const isActive = activeSet.has(step);
      const slideRatio = isActive && hitX > left ? Math.min(1, (hitX - left) / width) : 0;

      draw3DNoteSlab(ctx, {
        x: left,
        y: screenY,
        w: width,
        h: stepHeight,
        radius: 5,
        color,
        isActive,
        isPast: false,
        slideRatio,
      });

      ctx.beginPath();
      ctx.arc(stepX, screenY + 2.5, isActive ? 4.2 : 2.8, 0, Math.PI * 2);
      ctx.fillStyle = isActive ? "#ffffff" : mixWhite(color, 0.55);
      ctx.fill();

      ctx.font = isActive
        ? "700 13px system-ui, -apple-system, sans-serif"
        : "600 11px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(3, 6, 14, 0.85)";
      ctx.strokeText(step.displayLabel, stepX, screenY - 7);
      ctx.fillStyle = isActive ? "#ffffff" : mixWhite(color, 0.68);
      ctx.fillText(step.displayLabel, stepX, screenY - 7);
    }

    // 5. Hit effects (glow, ripple, particles) fire strictly when now passes note.time
    // Note: when now === 0 at idle (playback stopped), main.js passes drawIdle or now=0;
    // avoid triggering explosion at idle t=0 by checking `now > 0` or `hasActivePlayback`.
    for (const step of steps) {
      const age = now - step.note.time;
      if (age < 0) break;
      if (age > EFFECT_DURATIONS.particles) continue;
      if (now === 0 && step.note.time === 0) continue;

      const sy = toScreenY(step.y);
      drawHitGlowAndRipple(ctx, hitX, sy, age, step.color);
      drawHitParticles(ctx, hitX, sy, step.note, age, step.color);
    }

    // 6. Bouncing ball at hitX
    drawBall(ctx, now);

    // 7. On-canvas Creator HUD overlay (Title, live Note badge, progress bar, safe-zone preview)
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
