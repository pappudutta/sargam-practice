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

const BALL_RADIUS = 11;
const APPROACH_DURATION = 0.65;

let stageWidth = 448;
let stageHeight = 280;
let hitX = 120;
let scrollSpeed = 175;
let gravityScale = 1.0;
let holdMode = "slide";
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
  const bottomMargin = 34;
  const topHeadroom = 82;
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

  // Clock-derived motion trail (vertical arc trail, or horizontal glide wake while sliding)
  if (ball.isSliding) {
    const surfY = toScreenY(ball.bottomY);
    const wakeGrad = ctx.createLinearGradient(hitX - 28, surfY, hitX, surfY);
    wakeGrad.addColorStop(0, rgba(color, 0));
    wakeGrad.addColorStop(1, rgba(mixWhite(color, 0.65), 0.78));
    ctx.strokeStyle = wakeGrad;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(hitX - 28, surfY);
    ctx.lineTo(hitX, surfY);
    ctx.stroke();
  } else {
    const trailOffsets = [0.06, 0.04, 0.02];
    for (let i = 0; i < trailOffsets.length; i += 1) {
      const past = evaluateBallAt(now - trailOffsets[i]);
      if (!past) continue;
      const pastCenterY = toScreenY(past.bottomY + BALL_RADIUS);
      const alpha = 0.08 + i * 0.07;
      const r = BALL_RADIUS * (0.68 + i * 0.1);
      ctx.beginPath();
      ctx.arc(hitX, pastCenterY, r, 0, Math.PI * 2);
      ctx.fillStyle = rgba(past.color, alpha);
      ctx.fill();
    }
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

  // Soft shadow below the ball
  const heightAbove = Math.max(0, ball.bottomY - ball.refY);
  const shadowScale = Math.max(0.35, 1 - heightAbove / 110);
  const shadowAlpha = Math.max(0.1, 0.42 * shadowScale);
  ctx.beginPath();
  ctx.ellipse(hitX, toScreenY(ball.refY) + 1, 11 * shadowScale, 3.2 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(0, 0, 0, ${shadowAlpha.toFixed(2)})`;
  ctx.fill();

  // Outer glow intensifies right on impact
  const impactBoost = ball.impactAge >= 0 && ball.impactAge < 0.22
    ? 1 - ball.impactAge / 0.22
    : 0;

  ctx.save();
  ctx.shadowColor = rgba(color, 0.65 + impactBoost * 0.35);
  ctx.shadowBlur = 14 + impactBoost * 12;

  const grad = ctx.createRadialGradient(
    hitX - rx * 0.32,
    centerY - ry * 0.35,
    rx * 0.15,
    hitX,
    centerY,
    Math.max(rx, ry)
  );
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(0.36, mixWhite(color, 0.55));
  grad.addColorStop(1, color);

  ctx.beginPath();
  ctx.ellipse(hitX, centerY, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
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

    const bottomMargin = 34;
    const topHeadroom = 82;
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
      color: instrumentColors[note.instrument] || defaultColor,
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
    // 1. Stage background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, stageHeight);
    bgGrad.addColorStop(0, "#121927");
    bgGrad.addColorStop(1, "#0b0f17");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, stageWidth, stageHeight);

    // 2. Subtle horizontal pitch reference lines
    ctx.strokeStyle = "rgba(147, 161, 184, 0.08)";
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

    // 3. Scrolling steps + step break & fly-away when now passes step.breakTime
    const capOffset = 8;
    const stepHeight = 11;

    for (const step of steps) {
      const { note, y, width, color, breakTime } = step;
      const stepX = hitX + (note.time - now) * scrollSpeed;
      const left = stepX - capOffset;

      if (left + width < -40) continue;
      if (left > stageWidth + 24) break;

      const screenY = toScreenY(y);
      const breakAge = now - breakTime;

      if (breakAge > 0) {
        // Step has broken and flies away cleanly over EFFECT_DURATIONS.stepBreak
        if (breakAge <= EFFECT_DURATIONS.stepBreak) {
          drawBrokenStep(ctx, left, screenY, width, stepHeight, breakAge, color, note.label, stepX);
        }
        continue;
      }

      const isActive = activeSet.has(step);

      roundRectPath(ctx, left, screenY, width, stepHeight, 5);
      ctx.fillStyle = isActive ? color : darkenHex(color, 0.42);
      ctx.fill();

      roundRectPath(ctx, left, screenY, width, 3.5, 3);
      ctx.fillStyle = isActive ? mixWhite(color, 0.6) : mixWhite(color, 0.15);
      ctx.fill();

      // Subtle motion texture on bars + glowing slid rail behind hitX while sliding
      if (width > 64) {
        ctx.fillStyle = rgba("#ffffff", isActive ? 0.16 : 0.08);
        for (let tx = left + 26; tx < left + width - 10; tx += 28) {
          ctx.fillRect(tx, screenY + 5, 6, 2);
        }
      }

      if (isActive && hitX > left) {
        const slidW = Math.min(width, hitX - left);
        roundRectPath(ctx, left, screenY, slidW, 4, 2);
        ctx.fillStyle = mixWhite(color, 0.85);
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(stepX, screenY + 2, isActive ? 4 : 2.8, 0, Math.PI * 2);
      ctx.fillStyle = isActive ? "#ffffff" : mixWhite(color, 0.45);
      ctx.fill();

      ctx.font = isActive
        ? "700 13px system-ui, -apple-system, sans-serif"
        : "600 11px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = isActive ? "#ffffff" : "rgba(238, 242, 248, 0.88)";
      ctx.fillText(note.label, stepX, screenY - 7);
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
  },
};
