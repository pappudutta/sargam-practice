/**
 * Web Audio engine (Stage 6: multi-instrument sample playback + synth fallbacks).
 * The Web Audio clock (audioContext.currentTime) is the single master clock.
 * A ~25ms interval wakes up only to enqueue notes within the next ~150ms onto
 * the hardware audio timeline via exact AudioContext timestamps.
 */

import { noteNameToMidi } from "./parser.js";

export const DEFAULT_LEAD_IN_SEC = 1.5;
const SCHEDULER_INTERVAL_MS = 25;
const LOOKAHEAD_SEC = 0.15;

let audioCtx = null;
let masterGain = null;
let noteInputGain = null;
let liveWetGain = null;
let studioReverbEnabled = true;
let isPlaying = false;
let playbackId = 0;
let playbackStartTime = 0;
let playbackEndTime = 0;
let leadInSeconds = DEFAULT_LEAD_IN_SEC;
let activeQueue = null;
let nextNoteIndex = 0;
let schedulerTimer = null;
let onCompleteCallback = null;

// Set of active voice cleanup records: { envGain, sources }
const activeVoices = new Set();

// Sample definitions and decoded AudioBuffers keyed by instrument id
const sampleDefs = new Map();
const loadedSamples = new Map();
let samplesLoadPromise = null;

const SYNTH_PROFILES = {
  piano: {
    mainType: "triangle",
    overType: "sine",
    overRatio: 2,
    overMix: 0.18,
    attackMax: 0.008,
    sustainRatio: 0.52,
    filterType: "lowpass",
    filterStartMult: 6,
    filterEndMult: 2.1,
    peakGain: 0.34,
  },
  flute: {
    mainType: "sine",
    overType: "sine",
    overRatio: 3,
    overMix: 0.09,
    attackMax: 0.038,
    sustainRatio: 0.82,
    filterType: "lowpass",
    filterStartMult: 4.5,
    filterEndMult: 3.5,
    peakGain: 0.28,
  },
  sitar: {
    mainType: "sawtooth",
    overType: "triangle",
    overRatio: 1.003,
    overMix: 0.45,
    attackMax: 0.005,
    sustainRatio: 0.36,
    filterType: "bandpass",
    filterStartMult: 5.5,
    filterEndMult: 1.6,
    peakGain: 0.28,
  },
  bell: {
    mainType: "sine",
    overType: "sine",
    overRatio: 2.756,
    overMix: 0.32,
    attackMax: 0.004,
    sustainRatio: 0.28,
    filterType: "lowpass",
    filterStartMult: 8,
    filterEndMult: 3.2,
    peakGain: 0.3,
  },
};

function createStudioImpulse(ctx, seconds = 1.15, decay = 3.8) {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(rate * seconds));
  const preDelaySamples = Math.floor(rate * 0.014);
  const impulse = ctx.createBuffer(2, length, rate);
  let seed = 135791;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };
  // Dual-stage low-pass filtering removes harsh high-frequency hiss from the room tail
  const lpAlpha = 0.22;
  for (let ch = 0; ch < 2; ch += 1) {
    const data = impulse.getChannelData(ch);
    let lp1 = 0;
    let lp2 = 0;
    for (let i = 0; i < length; i += 1) {
      if (i < preDelaySamples) {
        data[i] = 0;
        continue;
      }
      const t = (i - preDelaySamples) / Math.max(1, length - preDelaySamples);
      const raw = nextRand() * Math.pow(1 - t, decay);
      lp1 += lpAlpha * (raw - lp1);
      lp2 += lpAlpha * (lp1 - lp2);
      data[i] = lp2;
    }
  }
  return impulse;
}

export function setStudioReverb(enabled) {
  studioReverbEnabled = Boolean(enabled);
  if (liveWetGain && audioCtx) {
    liveWetGain.gain.setTargetAtTime(studioReverbEnabled ? 0.11 : 0, audioCtx.currentTime, 0.03);
  }
}

/**
 * Lazily create and resume the shared AudioContext on user interaction.
 * @returns {Promise<AudioContext>}
 */
export async function ensureAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContextClass();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.85;

    noteInputGain = audioCtx.createGain();
    noteInputGain.gain.value = 1.0;

    const dryGain = audioCtx.createGain();
    dryGain.gain.value = 0.96;

    const convolver = audioCtx.createConvolver();
    convolver.buffer = createStudioImpulse(audioCtx);
    liveWetGain = audioCtx.createGain();
    liveWetGain.gain.value = studioReverbEnabled ? 0.11 : 0;

    const limiter = audioCtx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.ratio.value = 6;

    noteInputGain.connect(dryGain);
    dryGain.connect(masterGain);

    noteInputGain.connect(convolver);
    convolver.connect(liveWetGain);
    liveWetGain.connect(masterGain);

    masterGain.connect(limiter);
    limiter.connect(audioCtx.destination);
  }
  if (audioCtx.state === "suspended") {
    await audioCtx.resume();
  }
  return audioCtx;
}

/**
 * Convert a MIDI note number (60 = C4) to frequency in Hz.
 * @param {number} midi
 * @returns {number}
 */
export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Compute Web Audio playbackRate to pitch-shift a sample from samplePitch to targetPitch.
 * @param {number} targetPitch
 * @param {number} samplePitch
 * @returns {number}
 */
export function computePlaybackRate(targetPitch, samplePitch) {
  return Math.pow(2, (targetPitch - samplePitch) / 12);
}

/**
 * Pick the sample entry whose MIDI pitch is closest to targetPitch.
 * @param {Array<{pitch: number, buffer: AudioBuffer}>} entries
 * @param {number} targetPitch
 */
export function pickNearestSample(entries, targetPitch) {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  let best = entries[0];
  let bestDist = Math.abs(targetPitch - best.pitch);
  for (let i = 1; i < entries.length; i += 1) {
    const dist = Math.abs(targetPitch - entries[i].pitch);
    if (dist < bestDist) {
      bestDist = dist;
      best = entries[i];
    }
  }
  return best;
}

/**
 * Register sample maps from instruments.json without blocking startup.
 * @param {Array<{id: string, samples?: Record<string, string>}>} instruments
 */
export function registerInstrumentSamples(instruments) {
  sampleDefs.clear();
  loadedSamples.clear();
  samplesLoadPromise = null;

  if (!Array.isArray(instruments)) return;

  for (const inst of instruments) {
    if (!inst || !inst.id || !inst.samples) continue;
    const defs = [];
    for (const [noteName, url] of Object.entries(inst.samples)) {
      const pitch = noteNameToMidi(noteName);
      if (pitch !== null && typeof url === "string" && url.trim()) {
        defs.push({ pitch, url: url.trim() });
      }
    }
    if (defs.length > 0) {
      defs.sort((a, b) => a.pitch - b.pitch);
      sampleDefs.set(inst.id, defs);
    }
  }
}

/**
 * Fetch and decode any registered sample files into AudioBuffers.
 * Missing or unreachable files are skipped so synth fallback remains seamless.
 */
/**
 * Find the start offset (in seconds) past any MP3 encoder leading silence
 * so note transients trigger right on the beat.
 * @param {AudioBuffer} audioBuffer
 * @returns {number}
 */
function analyzeSampleMetrics(audioBuffer) {
  const data = audioBuffer.getChannelData(0);
  const threshold = 0.004;
  const maxScan = Math.min(data.length, Math.floor(audioBuffer.sampleRate * 0.25));
  let offset = 0;
  for (let i = 0; i < maxScan; i += 1) {
    if (Math.abs(data[i]) >= threshold) {
      const preRoll = Math.floor(audioBuffer.sampleRate * 0.002);
      offset = Math.max(0, (i - preRoll) / audioBuffer.sampleRate);
      break;
    }
  }

  let peak = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = Math.abs(data[i]);
    if (a > peak) peak = a;
  }
  // Normalize quiet SoundFont samples (~ -21 dB) up to clean studio level cleanly
  const gainBoost = peak > 0.01 ? Math.min(6.0, Math.max(1.0, 0.56 / peak)) : 1.0;
  return { offset, gainBoost };
}

export async function preloadInstrumentSamples(ctxOverride = null) {
  if (samplesLoadPromise) return samplesLoadPromise;
  if (sampleDefs.size === 0 || window.location.protocol === "file:") {
    return;
  }

  samplesLoadPromise = (async () => {
    const ctx = ctxOverride || (await ensureAudioContext());
    const tasks = [];

    for (const [instId, defs] of sampleDefs.entries()) {
      for (const def of defs) {
        tasks.push(
          (async () => {
            try {
              const res = await fetch(def.url);
              if (!res.ok) return;
              const buf = await res.arrayBuffer();
              const decoded = await ctx.decodeAudioData(buf);
              const { offset, gainBoost } = analyzeSampleMetrics(decoded);
              if (!loadedSamples.has(instId)) {
                loadedSamples.set(instId, []);
              }
              loadedSamples.get(instId).push({
                pitch: def.pitch,
                buffer: decoded,
                offset,
                gainBoost,
              });
              loadedSamples.get(instId).sort((a, b) => a.pitch - b.pitch);
            } catch {
              // Keep synth fallback when a sample asset is absent or invalid
            }
          })()
        );
      }
    }

    await Promise.allSettled(tasks);
  })();

  return samplesLoadPromise;
}

/**
 * Schedule a note using the nearest loaded AudioBuffer sample and playbackRate pitch-shift.
 */
function scheduleSampleNote(ctx, note, exactTime, sampleEntry, destination = masterGain, trackVoices = true) {
  const velocity = Math.max(0.05, Math.min(1, note.velocity ?? 0.8));
  const duration = Math.max(0.03, note.duration);
  const playbackRate = computePlaybackRate(note.pitch, sampleEntry.pitch);
  const availSec = Math.max(
    0.1,
    (sampleEntry.buffer.duration - (sampleEntry.offset || 0)) / Math.max(0.25, playbackRate)
  );
  const naturalTail =
    note.instrument === "flute"
      ? Math.min(0.18, Math.max(0.06, duration * 0.28))
      : Math.min(0.75, Math.max(0.35, duration * 0.55));
  const sustainEnd = exactTime + Math.max(0.015, duration);
  const stopTime = Math.min(exactTime + availSec - 0.01, sustainEnd + naturalTail);

  const source = ctx.createBufferSource();
  source.buffer = sampleEntry.buffer;
  source.playbackRate.setValueAtTime(playbackRate, exactTime);

  const envGain = ctx.createGain();
  const peak = Math.min(2.2, 0.72 * velocity * (sampleEntry.gainBoost || 1));
  const attack = note.instrument === "flute" ? 0.022 : 0.004;
  envGain.gain.setValueAtTime(0.0001, exactTime);
  envGain.gain.linearRampToValueAtTime(peak, exactTime + attack);
  if (stopTime > sustainEnd + 0.01) {
    envGain.gain.setValueAtTime(peak, sustainEnd);
  }
  envGain.gain.exponentialRampToValueAtTime(0.0001, Math.max(exactTime + attack + 0.02, stopTime));

  source.connect(envGain);
  envGain.connect(destination);

  source.start(exactTime, sampleEntry.offset || 0);
  source.stop(stopTime + 0.02);

  if (trackVoices) {
    const voice = { envGain, sources: [source] };
    activeVoices.add(voice);

    source.onended = () => {
      try {
        source.disconnect();
        envGain.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      activeVoices.delete(voice);
    };
  }
}

/**
 * Schedule a single note using the instrument's Web Audio synth fallback voice.
 */
function scheduleSynthNote(ctx, note, exactTime, destination = masterGain, trackVoices = true) {
  const profile = SYNTH_PROFILES[note.instrument] || SYNTH_PROFILES.piano;
  const freq = midiToFreq(note.pitch);
  const velocity = Math.max(0.05, Math.min(1, note.velocity ?? 0.8));
  const duration = Math.max(0.025, note.duration);

  const attack = Math.min(profile.attackMax, duration * 0.28);
  const release = Math.min(0.07, Math.max(0.015, duration * 0.25));
  const decayEnd = exactTime + Math.max(attack + 0.003, duration * 0.74);
  const stopTime = exactTime + duration + release;

  const oscMain = ctx.createOscillator();
  oscMain.type = profile.mainType;
  oscMain.frequency.setValueAtTime(freq, exactTime);

  const oscOver = ctx.createOscillator();
  oscOver.type = profile.overType;
  oscOver.frequency.setValueAtTime(freq * profile.overRatio, exactTime);

  const overGain = ctx.createGain();
  overGain.gain.setValueAtTime(profile.overMix, exactTime);

  const filter = ctx.createBiquadFilter();
  filter.type = profile.filterType;
  if (profile.filterType === "bandpass") {
    filter.Q.setValueAtTime(1.6, exactTime);
  }
  filter.frequency.setValueAtTime(
    Math.min(7500, freq * profile.filterStartMult),
    exactTime
  );
  filter.frequency.exponentialRampToValueAtTime(
    Math.max(350, freq * profile.filterEndMult),
    exactTime + duration
  );

  const envGain = ctx.createGain();
  const peak = profile.peakGain * velocity;
  envGain.gain.setValueAtTime(0.0001, exactTime);
  envGain.gain.linearRampToValueAtTime(peak, exactTime + attack);
  envGain.gain.exponentialRampToValueAtTime(peak * profile.sustainRatio, decayEnd);
  envGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

  oscMain.connect(filter);
  oscOver.connect(overGain);
  overGain.connect(filter);
  filter.connect(envGain);
  envGain.connect(destination);

  oscMain.start(exactTime);
  oscOver.start(exactTime);
  oscMain.stop(stopTime + 0.01);
  oscOver.stop(stopTime + 0.01);

  if (trackVoices) {
    const voice = { envGain, sources: [oscMain, oscOver] };
    activeVoices.add(voice);

    oscMain.onended = () => {
      try {
        oscMain.disconnect();
        oscOver.disconnect();
        overGain.disconnect();
        filter.disconnect();
        envGain.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      activeVoices.delete(voice);
    };
  }
}

/**
 * Schedule a note via loaded sample (if available) or instrument synth fallback.
 */
function scheduleNote(ctx, note, exactTime, destination = noteInputGain || masterGain, trackVoices = true) {
  const entries = loadedSamples.get(note.instrument);
  const nearest = pickNearestSample(entries, note.pitch);
  if (nearest) {
    scheduleSampleNote(ctx, note, exactTime, nearest, destination, trackVoices);
  } else {
    scheduleSynthNote(ctx, note, exactTime, destination, trackVoices);
  }
}

/**
 * Render the entire NoteQueue offline using OfflineAudioContext for exact video sync.
 * @param {import('./queue.js').NoteQueue} queue
 * @param {object} [options]
 * @param {number} [options.leadIn=DEFAULT_LEAD_IN_SEC]
 * @param {number} [options.tailSec=0.8]
 * @param {number} [options.sampleRate=48000]
 * @returns {Promise<AudioBuffer>}
 */
export async function renderAudioOffline(queue, options = {}) {
  const leadIn = options.leadIn !== undefined ? Math.max(0, Number(options.leadIn)) : DEFAULT_LEAD_IN_SEC;
  const tailSec = options.tailSec !== undefined ? Math.max(0.2, Number(options.tailSec)) : 0.8;
  const sampleRate = options.sampleRate || 48000;

  const songDuration = queue ? queue.getTotalDuration() : 0;
  const totalSec = Math.max(0.5, leadIn + songDuration + tailSec);
  const totalSamples = Math.ceil(totalSec * sampleRate);

  const offlineCtx = new OfflineAudioContext(2, totalSamples, sampleRate);
  await preloadInstrumentSamples(offlineCtx);

  const useReverb = options.reverb !== undefined ? Boolean(options.reverb) : studioReverbEnabled;

  const offlineMaster = offlineCtx.createGain();
  offlineMaster.gain.value = 0.85;

  const offlineLimiter = offlineCtx.createDynamicsCompressor();
  offlineLimiter.threshold.value = -6;
  offlineLimiter.ratio.value = 6;
  offlineMaster.connect(offlineLimiter);
  offlineLimiter.connect(offlineCtx.destination);

  const offlineInput = offlineCtx.createGain();
  offlineInput.gain.value = 1.0;

  const dryGain = offlineCtx.createGain();
  dryGain.gain.value = 0.96;
  offlineInput.connect(dryGain);
  dryGain.connect(offlineMaster);

  if (useReverb) {
    const convolver = offlineCtx.createConvolver();
    convolver.buffer = createStudioImpulse(offlineCtx);
    const wetGain = offlineCtx.createGain();
    wetGain.gain.value = 0.11;
    offlineInput.connect(convolver);
    convolver.connect(wetGain);
    wetGain.connect(offlineMaster);
  }

  if (queue && queue.notes.length > 0) {
    for (const note of queue.notes) {
      scheduleNote(offlineCtx, note, leadIn + note.time, offlineInput, false);
    }
  }

  return offlineCtx.startRendering();
}

function runSchedulerTick(runId) {
  if (!isPlaying || runId !== playbackId || !audioCtx || !activeQueue) {
    return;
  }

  const audioNow = audioCtx.currentTime;
  const horizonSongTime = audioNow + LOOKAHEAD_SEC - playbackStartTime;

  while (nextNoteIndex < activeQueue.notes.length) {
    const note = activeQueue.notes[nextNoteIndex];
    if (note.time > horizonSongTime) break;

    const exactTime = playbackStartTime + note.time;
    if (exactTime >= audioNow - 0.15) {
      scheduleNote(audioCtx, note, Math.max(audioNow, exactTime));
    }
    nextNoteIndex += 1;
  }

  if (nextNoteIndex >= activeQueue.notes.length && audioNow >= playbackEndTime) {
    clearSchedulerTimer();
    isPlaying = false;
    const done = onCompleteCallback;
    onCompleteCallback = null;
    if (done) done();
  }
}

function clearSchedulerTimer() {
  if (schedulerTimer !== null) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

/**
 * Play all notes in a NoteQueue using the look-ahead Web Audio scheduler.
 * @param {import('./queue.js').NoteQueue} queue
 * @param {(() => void) | { leadIn?: number, onComplete?: () => void }} [optionsOrCallback]
 * @returns {Promise<number>} The AudioContext startTime (when note time 0 plays)
 */
export async function playQueue(queue, optionsOrCallback) {
  stopPlayback();

  const options =
    typeof optionsOrCallback === "function"
      ? { onComplete: optionsOrCallback }
      : optionsOrCallback || {};

  const preId = playbackId;
  const ctx = await ensureAudioContext();
  await preloadInstrumentSamples(ctx);
  if (preId !== playbackId) {
    return ctx.currentTime;
  }

  if (!queue || queue.length === 0) {
    return ctx.currentTime;
  }

  leadInSeconds =
    options.leadIn !== undefined ? Math.max(0, Number(options.leadIn)) : DEFAULT_LEAD_IN_SEC;
  onCompleteCallback = options.onComplete || null;

  const runId = ++playbackId;
  activeQueue = queue;
  nextNoteIndex = 0;
  playbackStartTime = ctx.currentTime + leadInSeconds;
  playbackEndTime = playbackStartTime + queue.getTotalDuration();
  isPlaying = true;

  runSchedulerTick(runId);
  schedulerTimer = setInterval(() => runSchedulerTick(runId), SCHEDULER_INTERVAL_MS);

  return playbackStartTime;
}

/**
 * Stop the scheduler and silence any active sample or synth voices immediately.
 */
export function stopPlayback() {
  playbackId += 1;
  isPlaying = false;
  clearSchedulerTimer();
  activeQueue = null;
  nextNoteIndex = 0;
  onCompleteCallback = null;

  const now = audioCtx ? audioCtx.currentTime : 0;

  for (const voice of activeVoices) {
    try {
      voice.envGain.gain.cancelScheduledValues(now);
      voice.envGain.gain.setValueAtTime(0.0001, now);
      for (const src of voice.sources) {
        src.stop(now + 0.01);
      }
    } catch {
      // Ignore nodes that have already stopped
    }
  }
  activeVoices.clear();
}

/**
 * Return playback status and signed song time relative to playbackStartTime.
 */
export function getPlaybackState() {
  if (!audioCtx || !isPlaying) {
    return {
      isPlaying: false,
      songTime: 0,
      leadIn: leadInSeconds,
      audioTime: audioCtx ? audioCtx.currentTime : 0,
    };
  }
  const songTime = audioCtx.currentTime - playbackStartTime;
  return {
    isPlaying: true,
    songTime,
    leadIn: leadInSeconds,
    audioTime: audioCtx.currentTime,
  };
}
