/**
 * Offline frame-by-frame video + exact audio renderer (Stage 9).
 * Uses WebCodecs (VideoEncoder VP8 + AudioEncoder Opus) + a minimal pure-JS WebM muxer
 * so weak computers render silky-smooth 30fps video with sample-accurate audio.
 * Falls back to MediaRecorder if WebCodecs is unavailable in the browser.
 */

import { DEFAULT_LEAD_IN_SEC, renderAudioOffline } from "./audio.js";

export const EXPORT_PRESETS = {
  "9:16": { logicalWidth: 360, logicalHeight: 640, scale: 2, label: "9:16 Shorts (720×1280)" },
  "16:9": { logicalWidth: 640, logicalHeight: 360, scale: 2, label: "16:9 YouTube (1280×720)" },
};

// --- Minimal EBML / WebM Muxer Utilities ---

function encodeVintSize(size) {
  if (size < 0x7f) {
    return new Uint8Array([0x80 | size]);
  }
  if (size < 0x3fff) {
    return new Uint8Array([0x40 | (size >> 8), size & 0xff]);
  }
  if (size < 0x1fffff) {
    return new Uint8Array([
      0x20 | (size >> 16),
      (size >> 8) & 0xff,
      size & 0xff,
    ]);
  }
  return new Uint8Array([
    0x10 | (size >> 24),
    (size >> 16) & 0xff,
    (size >> 8) & 0xff,
    size & 0xff,
  ]);
}

function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function ebmlElement(idBytes, payload) {
  const id = new Uint8Array(idBytes);
  const size = encodeVintSize(payload.length);
  return concatBytes([id, size, payload]);
}

function ebmlMaster(idBytes, children) {
  return ebmlElement(idBytes, concatBytes(children));
}

function ebmlUint(idBytes, value) {
  if (value === 0) return ebmlElement(idBytes, new Uint8Array([0]));
  const bytes = [];
  let v = Math.floor(value);
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return ebmlElement(idBytes, new Uint8Array(bytes));
}

function ebmlFloat64(idBytes, value) {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setFloat64(0, value, false);
  return ebmlElement(idBytes, new Uint8Array(buf));
}

function ebmlString(idBytes, text) {
  return ebmlElement(idBytes, new TextEncoder().encode(text));
}

function buildDefaultOpusHead(channels = 2, sampleRate = 48000) {
  const buf = new ArrayBuffer(19);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  bytes.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0); // "OpusHead"
  view.setUint8(8, 1); // Version
  view.setUint8(9, channels);
  view.setUint16(10, 312, true); // Standard pre-skip
  view.setUint32(12, sampleRate, true);
  view.setInt16(16, 0, true); // Output gain
  view.setUint8(18, 0); // Channel mapping family 0
  return bytes;
}

function createSimpleBlock(trackNumber, relativeTimeMs, isKey, data) {
  const header = new Uint8Array(4);
  header[0] = 0x80 | trackNumber;
  header[1] = (relativeTimeMs >> 8) & 0xff;
  header[2] = relativeTimeMs & 0xff;
  header[3] = isKey ? 0x80 : 0x00;
  return ebmlElement([0xa3], concatBytes([header, data]));
}

/**
 * Mux encoded VP8 video chunks and Opus audio chunks into a WebM Blob.
 */
function muxWebM({ width, height, sampleRate, channels, durationMs, opusPrivate, chunks }) {
  const ebmlHeader = ebmlMaster([0x1a, 0x45, 0xdf, 0xa3], [
    ebmlUint([0x42, 0x86], 1), // EBMLVersion
    ebmlUint([0x42, 0xf7], 1), // EBMLReadVersion
    ebmlUint([0x42, 0xf2], 4), // EBMLMaxIDLength
    ebmlUint([0x42, 0xf3], 8), // EBMLMaxSizeLength
    ebmlString([0x42, 0x82], "webm"), // DocType
    ebmlUint([0x42, 0x87], 4), // DocTypeVersion
    ebmlUint([0x42, 0x85], 2), // DocTypeReadVersion
  ]);

  const segmentInfo = ebmlMaster([0x15, 0x49, 0xa9, 0x66], [
    ebmlUint([0x2a, 0xd7, 0xb1], 1000000), // TimecodeScale = 1ms
    ebmlString([0x4d, 0x80], "sargam-ball"),
    ebmlString([0x57, 0x41], "sargam-ball"),
    ebmlFloat64([0x44, 0x89], durationMs),
  ]);

  const videoTrack = ebmlMaster([0xae], [
    ebmlUint([0xd7], 1), // TrackNumber
    ebmlUint([0x73, 0xc5], 1), // TrackUID
    ebmlUint([0x83], 1), // TrackType = video
    ebmlString([0x86], "V_VP8"),
    ebmlMaster([0xe0], [
      ebmlUint([0xb0], width),
      ebmlUint([0xba], height),
    ]),
  ]);

  const audioTrack = ebmlMaster([0xae], [
    ebmlUint([0xd7], 2), // TrackNumber
    ebmlUint([0x73, 0xc5], 2), // TrackUID
    ebmlUint([0x83], 2), // TrackType = audio
    ebmlString([0x86], "A_OPUS"),
    ebmlElement([0x63, 0xa2], opusPrivate || buildDefaultOpusHead(channels, sampleRate)),
    ebmlMaster([0xe1], [
      ebmlFloat64([0xb5], sampleRate),
      ebmlUint([0x9f], channels),
      ebmlUint([0x62, 0x64], 16),
    ]),
  ]);

  const tracks = ebmlMaster([0x16, 0x54, 0xae, 0x6b], [videoTrack, audioTrack]);

  // Sort packets chronologically (video before audio on equal ms)
  const sorted = [...chunks].sort((a, b) => {
    if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
    return a.track - b.track;
  });

  const clusters = [];
  let clusterStartMs = 0;
  let clusterBlocks = [];

  const flushCluster = () => {
    if (clusterBlocks.length === 0) return;
    clusters.push(
      ebmlMaster([0x1f, 0x43, 0xb6, 0x75], [
        ebmlUint([0xe7], clusterStartMs),
        ...clusterBlocks,
      ])
    );
    clusterBlocks = [];
  };

  for (const chunk of sorted) {
    const startNew =
      clusterBlocks.length === 0 ||
      (chunk.track === 1 && chunk.isKey && chunk.timeMs - clusterStartMs >= 2000) ||
      chunk.timeMs - clusterStartMs >= 28000;

    if (startNew) {
      flushCluster();
      clusterStartMs = chunk.timeMs;
    }

    const relMs = Math.max(-32768, Math.min(32767, chunk.timeMs - clusterStartMs));
    clusterBlocks.push(createSimpleBlock(chunk.track, relMs, chunk.isKey, chunk.data));
  }
  flushCluster();

  const segment = ebmlMaster([0x18, 0x53, 0x80, 0x67], [
    segmentInfo,
    tracks,
    ...clusters,
  ]);

  return new Blob([ebmlHeader, segment], { type: "video/webm" });
}

// --- WebCodecs Offline Video + Audio Pipeline ---

async function checkWebCodecsSupport(width, height, fps, sampleRate, channels) {
  if (typeof VideoEncoder !== "function" || typeof AudioEncoder !== "function") {
    return false;
  }
  try {
    const vSupport = await VideoEncoder.isConfigSupported({
      codec: "vp8",
      width,
      height,
      bitrate: 2_500_000,
      framerate: fps,
    });
    const aSupport = await AudioEncoder.isConfigSupported({
      codec: "opus",
      sampleRate,
      numberOfChannels: channels,
      bitrate: 128_000,
    });
    return Boolean(vSupport.supported && aSupport.supported);
  } catch {
    return false;
  }
}

async function encodeWithWebCodecs({
  queue,
  style,
  styleSettings,
  preset,
  fps,
  leadIn,
  tailSec,
  audioBuffer,
  onProgress,
  signal,
}) {
  const width = preset.logicalWidth * preset.scale;
  const height = preset.logicalHeight * preset.scale;
  const sampleRate = audioBuffer.sampleRate;
  const channels = audioBuffer.numberOfChannels;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(preset.scale, 0, 0, preset.scale, 0, 0);

  style.init(canvas, queue.notes, {
    ...styleSettings,
    showSafeZone: false,
    width: preset.logicalWidth,
    height: preset.logicalHeight,
  });

  const chunks = [];
  let opusPrivate = null;
  let encoderError = null;

  const videoEncoder = new VideoEncoder({
    output(chunk) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({
        track: 1,
        timeMs: Math.round(chunk.timestamp / 1000),
        isKey: chunk.type === "key",
        data,
      });
    },
    error(err) {
      encoderError = err;
    },
  });

  const audioEncoder = new AudioEncoder({
    output(chunk, metadata) {
      if (!opusPrivate && metadata?.decoderConfig?.description) {
        const desc = metadata.decoderConfig.description;
        opusPrivate = desc instanceof Uint8Array ? desc : new Uint8Array(desc);
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({
        track: 2,
        timeMs: Math.round(chunk.timestamp / 1000),
        isKey: true,
        data,
      });
    },
    error(err) {
      encoderError = err;
    },
  });

  videoEncoder.configure({
    codec: "vp8",
    width,
    height,
    bitrate: fps >= 60 ? 4_000_000 : 2_500_000,
    framerate: fps,
  });

  audioEncoder.configure({
    codec: "opus",
    sampleRate,
    numberOfChannels: channels,
    bitrate: 128_000,
  });

  try {
    // 1. Encode offline AudioBuffer in 20ms planar frames
    const frameSamples = 960;
    const totalSamples = audioBuffer.length;
    const left = audioBuffer.getChannelData(0);
    const right = channels > 1 ? audioBuffer.getChannelData(1) : left;

    for (let offset = 0; offset < totalSamples; offset += frameSamples) {
      if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
      if (encoderError) throw encoderError;

      const count = Math.min(frameSamples, totalSamples - offset);
      const planar = new Float32Array(count * 2);
      planar.set(left.subarray(offset, offset + count), 0);
      planar.set(right.subarray(offset, offset + count), count);

      const audioData = new AudioData({
        format: "f32-planar",
        sampleRate,
        numberOfFrames: count,
        numberOfChannels: 2,
        timestamp: Math.round((offset / sampleRate) * 1_000_000),
        data: planar,
      });
      audioEncoder.encode(audioData);
      audioData.close();

      if (offset % (frameSamples * 25) === 0) {
        onProgress?.(0.08 * (offset / totalSamples), "Encoding audio...");
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    // 2. Render and encode video strictly frame-by-frame
    const totalDurationSec = leadIn + queue.getTotalDuration() + tailSec;
    const totalFrames = Math.max(1, Math.ceil(totalDurationSec * fps));
    const frameDurationUs = Math.round(1_000_000 / fps);

    for (let i = 0; i < totalFrames; i += 1) {
      if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
      if (encoderError) throw encoderError;

      while (videoEncoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 4));
      }

      const tSec = i / fps;
      const songTime = -leadIn + tSec;
      style.draw(ctx, songTime);

      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(tSec * 1_000_000),
        duration: frameDurationUs,
      });
      videoEncoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();

      const yieldEvery = fps >= 60 ? 6 : 4;
      if (i % yieldEvery === 0 || i === totalFrames - 1) {
        const pct = 0.08 + 0.88 * ((i + 1) / totalFrames);
        onProgress?.(pct, `Rendering frame ${i + 1} / ${totalFrames} (${fps} fps)`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    onProgress?.(0.97, "Finalizing WebM file...");
    await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
    if (encoderError) throw encoderError;

    const durationMs = Math.round(totalDurationSec * 1000);
    return muxWebM({
      width,
      height,
      sampleRate,
      channels,
      durationMs,
      opusPrivate,
      chunks,
    });
  } finally {
    try {
      if (videoEncoder.state !== "closed") videoEncoder.close();
      if (audioEncoder.state !== "closed") audioEncoder.close();
    } catch {
      // Ignore cleanup errors
    }
  }
}

// --- MediaRecorder Fallback (if WebCodecs is unavailable) ---

async function encodeWithMediaRecorder({
  queue,
  style,
  styleSettings,
  preset,
  fps,
  leadIn,
  tailSec,
  audioBuffer,
  onProgress,
  signal,
}) {
  const width = preset.logicalWidth * preset.scale;
  const height = preset.logicalHeight * preset.scale;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(preset.scale, 0, 0, preset.scale, 0, 0);

  style.init(canvas, queue.notes, {
    ...styleSettings,
    showSafeZone: false,
    width: preset.logicalWidth,
    height: preset.logicalHeight,
  });

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const ctxAudio = new AudioContextClass();
  const dest = ctxAudio.createMediaStreamDestination();
  const source = ctxAudio.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(dest);

  const canvasStream = canvas.captureStream(fps);
  const combined = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
    ? "video/webm;codecs=vp8,opus"
    : "video/webm";
  const recorder = new MediaRecorder(combined, { mimeType });
  const recorded = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) recorded.push(e.data);
  };

  const totalSec = leadIn + queue.getTotalDuration() + tailSec;
  const startAudio = ctxAudio.currentTime + 0.05;

  return new Promise((resolve, reject) => {
    let raf = null;
    const cleanup = () => {
      if (raf) cancelAnimationFrame(raf);
      try {
        source.stop();
      } catch {}
      ctxAudio.close().catch(() => {});
    };

    if (signal) {
      signal.addEventListener("abort", () => {
        cleanup();
        if (recorder.state !== "inactive") recorder.stop();
        reject(new DOMException("Export cancelled", "AbortError"));
      });
    }

    recorder.onstop = () => {
      cleanup();
      resolve(new Blob(recorded, { type: mimeType }));
    };

    recorder.start(250);
    source.start(startAudio);

    const step = () => {
      const elapsed = Math.max(0, ctxAudio.currentTime - startAudio);
      style.draw(ctx, -leadIn + elapsed);
      onProgress?.(Math.min(0.98, elapsed / totalSec), `Recording ${elapsed.toFixed(1)}s / ${totalSec.toFixed(1)}s`);
      if (elapsed >= totalSec) {
        if (recorder.state !== "inactive") recorder.stop();
        return;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  });
}

/**
 * Render the active song + animation style to a downloadable WebM video Blob.
 * @param {object} params
 * @param {import('./queue.js').NoteQueue} params.queue
 * @param {object} params.style - Animation style implementing { name, init, draw }
 * @param {object} params.styleSettings
 * @param {"9:16" | "16:9"} [params.aspect="9:16"]
 * @param {number} [params.fps=30]
 * @param {number} [params.leadIn=DEFAULT_LEAD_IN_SEC]
 * @param {number} [params.tailSec=0.8]
 * @param {(progress: number, statusText: string) => void} [params.onProgress]
 * @param {AbortSignal} [params.signal]
 * @returns {Promise<{ blob: Blob, filename: string, width: number, height: number, method: string }>}
 */
export async function renderVideoOffline({
  queue,
  style,
  styleSettings,
  aspect = "9:16",
  fps = 30,
  leadIn = DEFAULT_LEAD_IN_SEC,
  tailSec = 0.8,
  title = "sargam-project",
  onProgress,
  signal,
}) {
  const preset = EXPORT_PRESETS[aspect] || EXPORT_PRESETS["9:16"];
  const width = preset.logicalWidth * preset.scale;
  const height = preset.logicalHeight * preset.scale;

  onProgress?.(0.02, "Rendering exact offline audio...");
  const audioBuffer = await renderAudioOffline(queue, {
    leadIn,
    tailSec,
    sampleRate: 48000,
    reverb: styleSettings?.reverb !== false,
  });

  if (signal?.aborted) {
    throw new DOMException("Export cancelled", "AbortError");
  }

  const useWebCodecs = await checkWebCodecsSupport(
    width,
    height,
    fps,
    audioBuffer.sampleRate,
    audioBuffer.numberOfChannels
  );

  const blob = useWebCodecs
    ? await encodeWithWebCodecs({
        queue,
        style,
        styleSettings,
        preset,
        fps,
        leadIn,
        tailSec,
        audioBuffer,
        onProgress,
        signal,
      })
    : await encodeWithMediaRecorder({
        queue,
        style,
        styleSettings,
        preset,
        fps,
        leadIn,
        tailSec,
        audioBuffer,
        onProgress,
        signal,
      });

  const safeSlug =
    String(title || "sargam")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "sargam";

  onProgress?.(1, "Video ready!");
  return {
    blob,
    filename: `${safeSlug}-${aspect.replace(":", "x")}-${fps}fps.webm`,
    width,
    height,
    fps,
    method: useWebCodecs ? "webcodecs-offline" : "mediarecorder-fallback",
  };
}
