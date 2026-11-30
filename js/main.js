/**
 * Stage 7 entry point: single-track sargam player with Raga pattern generator,
 * localStorage song library, JSON export/import, and clock-driven bouncing ball.
 */

import { parseSargam, DEFAULT_SARGAM_SEMITONES } from "./parser.js";
import { NoteQueue } from "./queue.js";
import {
  playQueue,
  stopPlayback,
  getPlaybackState,
  registerInstrumentSamples,
} from "./audio.js";
import { DEFAULT_RAGAS, generateRagaPattern } from "./generator.js";
import { EXPORT_PRESETS, renderVideoOffline } from "./render.js";
import bouncingBall from "./animation/bouncingBall.js";
import pianoRoll from "./animation/pianoRoll.js";
import orbitRing from "./animation/orbitRing.js";

const STYLES = [
  {
    id: "bouncingBall",
    label: "Ball",
    title: "Bouncing Ball",
    icon: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" fill="currentColor"/><path d="M4 19h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
    impl: bouncingBall,
  },
  {
    id: "pianoRoll",
    label: "Roll",
    title: "Piano Roll",
    icon: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="4" height="10" rx="1.5" fill="currentColor"/><rect x="10" y="9" width="4" height="9" rx="1.5" fill="currentColor"/><rect x="16" y="5" width="4" height="11" rx="1.5" fill="currentColor"/></svg>`,
    impl: pianoRoll,
  },
  {
    id: "orbitRing",
    label: "Orbit",
    title: "Orbit Ring",
    icon: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="5" r="2.5" fill="currentColor"/></svg>`,
    impl: orbitRing,
  },
];

const PLAY_ICON = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><polygon points="6,4 20,12 6,20" fill="currentColor"/></svg>`;
const STOP_ICON = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/></svg>`;

const STORAGE_KEY = "sargam_ball_songs_v1";
const DRAFT_STORAGE_KEY = "sargam_ball_draft_v1";

const DEFAULT_SONG_ID = "builtin_happy_birthday";

const DEFAULT_PATTERN = [
  "Sa=C4",
  "tempo=115",
  "Pa:0.75 Pa:0.25 Dha Pa Sa' Ni:2",
  "Pa:0.75 Pa:0.25 Dha Pa Re' Sa':2",
  "Pa:0.75 Pa:0.25 Pa' Ga' Sa' Ni Dha:2",
  "Ma':0.75 Ma':0.25 Ga' Sa' Re' Sa':2",
].join("\n");

const DEFAULT_SONG_RECORD = {
  id: DEFAULT_SONG_ID,
  title: "Happy Birthday (Default)",
  text: DEFAULT_PATTERN,
  settings: {
    sa: "C4",
    tempo: 115,
    instrument: "piano",
    style: "bouncingBall",
    aspect: "9:16",
    gravity: 1.0,
    holdMode: "slide",
  },
  isBuiltin: true,
};

const DEFAULT_INSTRUMENTS = [
  { id: "piano", name: "Piano", samples: {}, color: "#4da6ff" },
  { id: "flute", name: "Flute", samples: {}, color: "#38d9a9" },
  { id: "sitar", name: "Sitar", samples: {}, color: "#ffa94d" },
  { id: "bell", name: "Bell", samples: {}, color: "#e599f7" },
];

const styleSwitcherEl = document.getElementById("styleSwitcher");
const aspectSwitcherEl = document.getElementById("aspectSwitcher");
const stageCanvas = document.getElementById("stageCanvas");
const stageCtx = stageCanvas.getContext("2d");
const ragaSelect = document.getElementById("ragaSelect");
const patternSelect = document.getElementById("patternSelect");
const generateBtn = document.getElementById("generateBtn");
const sargamInput = document.getElementById("sargamInput");
const errorBox = document.getElementById("errorBox");
const queueSummary = document.getElementById("queueSummary");
const saSelect = document.getElementById("saSelect");
const tempoSlider = document.getElementById("tempoSlider");
const tempoValue = document.getElementById("tempoValue");
const gravitySlider = document.getElementById("gravitySlider");
const gravityValue = document.getElementById("gravityValue");
const holdModeSelect = document.getElementById("holdModeSelect");
const motionSummary = document.getElementById("motionSummary");
const instrumentChipsEl = document.getElementById("instrumentChips");
const playBtn = document.getElementById("playBtn");
const exportBtn = document.getElementById("exportBtn");
const exportBox = document.getElementById("exportBox");
const exportStatusText = document.getElementById("exportStatusText");
const exportProgressFill = document.getElementById("exportProgressFill");
const downloadVideoLink = document.getElementById("downloadVideoLink");
const cancelExportBtn = document.getElementById("cancelExportBtn");
const activeNoteEl = document.getElementById("activeNote");
const activeMetaEl = document.getElementById("activeMeta");
const progressFillEl = document.getElementById("progressFill");
const songTitleInput = document.getElementById("songTitleInput");
const saveSongBtn = document.getElementById("saveSongBtn");
const savedSongsSelect = document.getElementById("savedSongsSelect");
const deleteSongBtn = document.getElementById("deleteSongBtn");
const exportSongBtn = document.getElementById("exportSongBtn");
const importSongBtn = document.getElementById("importSongBtn");
const importFileInput = document.getElementById("importFileInput");
const libraryStatus = document.getElementById("libraryStatus");

let sargamMap = { ...DEFAULT_SARGAM_SEMITONES };
let instruments = [...DEFAULT_INSTRUMENTS];
let instrumentColors = { piano: "#4da6ff", flute: "#38d9a9", sitar: "#ffa94d", bell: "#e599f7" };
let ragas = [...DEFAULT_RAGAS];
let activeInstrumentId = "piano";
let lastGeneratedTitle = "";
let currentSaMidi = 60;
let currentAspect = "9:16";
let currentQueue = new NoteQueue([]);
let currentStyle = STYLES[0].impl;
let rafId = null;
let nextVisualNoteIndex = 0;
let exportAbortController = null;
let lastVideoUrl = null;

/**
 * Optionally load sargam.json, instruments.json, and ragas.json over HTTP(S).
 */
async function loadDataTables() {
  if (window.location.protocol === "file:") return;
  try {
    const [sargamRes, instRes, ragaRes] = await Promise.all([
      fetch("data/sargam.json"),
      fetch("data/instruments.json"),
      fetch("data/ragas.json"),
    ]);

    if (sargamRes.ok) {
      const data = await sargamRes.json();
      if (Array.isArray(data.notes)) {
        const loaded = {};
        for (const item of data.notes) {
          loaded[item.token] = item.semitones;
        }
        sargamMap = loaded;
      }
    }

    if (instRes.ok) {
      const list = await instRes.json();
      if (Array.isArray(list) && list.length > 0) {
        instruments = list;
        const colorMap = {};
        for (const inst of list) {
          colorMap[inst.id] = inst.color || "#4da6ff";
        }
        instrumentColors = colorMap;
        if (!colorMap[activeInstrumentId]) {
          activeInstrumentId = list[0].id;
        }
      }
    }

    if (ragaRes.ok) {
      const ragaList = await ragaRes.json();
      if (Array.isArray(ragaList) && ragaList.length > 0) {
        ragas = ragaList;
      }
    }
  } catch {
    // Keep built-in defaults if fetch fails
  }
}

function renderStyleSwitcher() {
  styleSwitcherEl.innerHTML = "";
  for (const entry of STYLES) {
    const isActive = currentStyle.name === entry.impl.name;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `style-tab${isActive ? " active" : ""}`;
    btn.dataset.styleId = entry.id;
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(isActive));
    btn.setAttribute("aria-label", entry.title || entry.label);
    btn.title = entry.title || entry.label;
    btn.innerHTML = `${entry.icon || ""}<span>${entry.label}</span>`;
    btn.addEventListener("click", () => {
      if (currentStyle === entry.impl) return;
      currentStyle = entry.impl;
      renderStyleSwitcher();
      resizeStage();
      saveDraft();
      const state = getPlaybackState();
      drawStage(state.isPlaying ? state.songTime : 0);
    });
    styleSwitcherEl.appendChild(btn);
  }
}

function renderRagaOptions() {
  ragaSelect.innerHTML = "";
  for (const raga of ragas) {
    const opt = document.createElement("option");
    opt.value = raga.id;
    opt.textContent = raga.name;
    ragaSelect.appendChild(opt);
  }
}

function renderInstrumentChips() {
  instrumentChipsEl.innerHTML = "";
  for (const inst of instruments) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `chip${inst.id === activeInstrumentId ? " active" : ""}`;
    btn.dataset.instrumentId = inst.id;
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(inst.id === activeInstrumentId));
    btn.style.setProperty("--chip-color", inst.color || "#4da6ff");

    const dot = document.createElement("span");
    dot.className = "chip-dot";

    const text = document.createElement("span");
    text.textContent = inst.name;

    btn.append(dot, text);
    btn.addEventListener("click", () => {
      if (activeInstrumentId === inst.id) return;
      activeInstrumentId = inst.id;
      applyAccentColor();
      renderInstrumentChips();
      reparse();
    });
    instrumentChipsEl.appendChild(btn);
  }
  applyAccentColor();
}

function applyAccentColor() {
  const activeColor = instrumentColors[activeInstrumentId] || "#4da6ff";
  document.documentElement.style.setProperty("--accent", activeColor);
}

function updateMotionSummary() {
  if (!motionSummary) return;
  const gText = `${Number(gravitySlider.value).toFixed(1)}x`;
  const holdText = holdModeSelect.options[holdModeSelect.selectedIndex]?.text || holdModeSelect.value;
  motionSummary.textContent = `${gText} · ${holdText}`;
}

function getStyleSettings() {
  return {
    saMidi: currentSaMidi,
    gravity: Number(gravitySlider.value),
    holdMode: holdModeSelect.value,
    instrumentColors,
    defaultColor: instrumentColors[activeInstrumentId] || "#4da6ff",
  };
}

function resizeStage() {
  stageCanvas.classList.toggle("vertical", currentAspect === "9:16");
  const preset = EXPORT_PRESETS[currentAspect] || EXPORT_PRESETS["9:16"];
  const rect = stageCanvas.getBoundingClientRect();
  const cssW = Math.max(180, Math.round(rect.width));
  const cssH = Math.max(180, Math.round(rect.height));
  const dpr = window.devicePixelRatio || 1;

  stageCanvas.width = Math.round(cssW * dpr);
  stageCanvas.height = Math.round(cssH * dpr);
  // Match preview logical coordinates to export preset so framing is identical
  stageCtx.setTransform(
    (cssW * dpr) / preset.logicalWidth,
    0,
    0,
    (cssH * dpr) / preset.logicalHeight,
    0,
    0
  );

  currentStyle.init(stageCanvas, currentQueue.notes, {
    width: preset.logicalWidth,
    height: preset.logicalHeight,
    ...getStyleSettings(),
  });
}

function drawStage(now) {
  currentStyle.draw(stageCtx, now);
}

function renderErrors(errors) {
  if (!errors.length) {
    errorBox.hidden = true;
    errorBox.innerHTML = "";
    return;
  }

  const listItems = errors
    .map((err) => `<li>${escapeHtml(err.message)}</li>`)
    .join("");
  errorBox.innerHTML = `<strong>Skipped invalid tokens:</strong><ul>${listItems}</ul>`;
  errorBox.hidden = false;
}

function escapeHtml(str) {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function upsertHeaderInText(key, value) {
  const lines = sargamInput.value.split(/\r?\n/);
  const pattern = new RegExp(`^\\s*${key}\\s*=`, "i");
  const idx = lines.findIndex((line) => pattern.test(line));
  if (idx !== -1) {
    lines[idx] = `${key}=${value}`;
    sargamInput.value = lines.join("\n");
  }
}

function reparse() {
  const result = parseSargam(sargamInput.value, {
    sa: saSelect.value,
    tempo: Number(tempoSlider.value),
    instrument: activeInstrumentId,
    sargamMap,
  });

  currentQueue = new NoteQueue(result.events);
  currentSaMidi = result.settings.saMidi;
  renderErrors(result.errors);

  if ([...saSelect.options].some((opt) => opt.value === result.settings.sa)) {
    saSelect.value = result.settings.sa;
  }
  const clampedTempo = Math.min(240, Math.max(40, Math.round(result.settings.tempo)));
  tempoSlider.value = String(clampedTempo);
  tempoValue.textContent = `${result.settings.tempo} BPM`;

  const totalSec = currentQueue.getTotalDuration().toFixed(1);
  queueSummary.textContent = `${currentQueue.length} notes · ${totalSec} s · Sa=${result.settings.sa}`;
  const isPlaying = getPlaybackState().isPlaying;
  playBtn.disabled = currentQueue.length === 0 && !isPlaying;
  exportBtn.disabled = currentQueue.length === 0;

  resizeStage();
  saveDraft();
  const state = getPlaybackState();
  drawStage(state.isPlaying ? state.songTime : 0);
}

function updatePlaybackVisuals() {
  const state = getPlaybackState();
  if (!state.isPlaying) {
    stopVisualLoop();
    return;
  }

  drawStage(state.songTime);

  while (
    nextVisualNoteIndex < currentQueue.notes.length &&
    currentQueue.notes[nextVisualNoteIndex].time <= state.songTime
  ) {
    if (currentStyle.onNote) {
      currentStyle.onNote(currentQueue.notes[nextVisualNoteIndex]);
    }
    nextVisualNoteIndex += 1;
  }

  if (state.songTime < 0) {
    progressFillEl.style.width = "0%";
    activeNoteEl.textContent = "Ready";
    activeMetaEl.textContent = `Lead-in · starts in ${Math.abs(state.songTime).toFixed(2)}s`;
    rafId = requestAnimationFrame(updatePlaybackVisuals);
    return;
  }

  const total = currentQueue.getTotalDuration();
  const pct = total > 0 ? Math.min(100, (state.songTime / total) * 100) : 0;
  progressFillEl.style.width = `${pct.toFixed(1)}%`;

  const active = currentQueue.getActiveNoteAt(state.songTime);
  if (active) {
    activeNoteEl.textContent = active.label;
    activeMetaEl.textContent = `MIDI ${active.pitch} · t=${state.songTime.toFixed(2)}s`;
  } else {
    activeNoteEl.textContent = "·";
    activeMetaEl.textContent = `t=${state.songTime.toFixed(2)}s`;
  }

  rafId = requestAnimationFrame(updatePlaybackVisuals);
}

function stopVisualLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function setPlayButtonState(playing) {
  playBtn.classList.toggle("is-playing", playing);
  playBtn.setAttribute("aria-pressed", String(playing));
  playBtn.innerHTML = playing
    ? `${STOP_ICON}<span>Stop</span>`
    : `${PLAY_ICON}<span>Play</span>`;
}

function resetStageReadout() {
  stopVisualLoop();
  nextVisualNoteIndex = 0;
  setPlayButtonState(false);
  playBtn.disabled = currentQueue.length === 0;
  activeNoteEl.textContent = "—";
  activeMetaEl.textContent = "Press Play to start";
  progressFillEl.style.width = "0%";
  drawStage(0);
}

async function handlePlay() {
  reparse();
  if (currentQueue.length === 0) return;

  nextVisualNoteIndex = 0;
  setPlayButtonState(true);
  await playQueue(currentQueue, {
    onComplete: resetStageReadout,
  });

  stopVisualLoop();
  rafId = requestAnimationFrame(updatePlaybackVisuals);
}

function handleStop() {
  stopPlayback();
  resetStageReadout();
}

function handleTogglePlay() {
  if (getPlaybackState().isPlaying) {
    handleStop();
  } else {
    handlePlay();
  }
}

function updateAspectButtons() {
  const buttons = aspectSwitcherEl.querySelectorAll(".aspect-btn");
  for (const btn of buttons) {
    const active = btn.dataset.aspect === currentAspect;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", String(active));
  }
}

async function handleExportVideo() {
  reparse();
  if (currentQueue.length === 0 || exportAbortController) return;
  if (getPlaybackState().isPlaying) handleStop();

  if (lastVideoUrl) {
    URL.revokeObjectURL(lastVideoUrl);
    lastVideoUrl = null;
  }

  exportAbortController = new AbortController();
  exportBtn.disabled = true;
  playBtn.disabled = true;
  exportBox.hidden = false;
  downloadVideoLink.hidden = true;
  cancelExportBtn.hidden = false;
  exportProgressFill.style.width = "2%";
  exportStatusText.textContent = "Starting offline render...";

  try {
    const result = await renderVideoOffline({
      queue: currentQueue,
      style: currentStyle,
      styleSettings: getStyleSettings(),
      aspect: currentAspect,
      fps: 30,
      title: songTitleInput.value.trim() || `sargam-${currentStyle.name}`,
      signal: exportAbortController.signal,
      onProgress(progress, message) {
        exportProgressFill.style.width = `${Math.round(progress * 100)}%`;
        exportStatusText.textContent = message;
      },
    });

    lastVideoUrl = URL.createObjectURL(result.blob);
    downloadVideoLink.href = lastVideoUrl;
    downloadVideoLink.download = result.filename;
    downloadVideoLink.hidden = false;
    cancelExportBtn.hidden = true;

    const mb = (result.blob.size / (1024 * 1024)).toFixed(2);
    exportStatusText.textContent = `Ready (${result.width}×${result.height}, ${mb} MB · ${result.method})`;
    downloadVideoLink.click();
  } catch (err) {
    if (err?.name === "AbortError") {
      exportStatusText.textContent = "Export cancelled";
      exportProgressFill.style.width = "0%";
    } else {
      exportStatusText.textContent = `Export failed: ${err?.message || "Unknown error"}`;
    }
    cancelExportBtn.hidden = true;
  } finally {
    exportAbortController = null;
    playBtn.disabled = currentQueue.length === 0;
    exportBtn.disabled = currentQueue.length === 0;
    resizeStage();
    drawStage(0);
  }
}

function handleGenerateRaga() {
  if (getPlaybackState().isPlaying) handleStop();
  const raga = ragas.find((r) => r.id === ragaSelect.value) || ragas[0];
  const pattern = patternSelect.value;
  const generated = generateRagaPattern(raga, {
    pattern,
    sa: saSelect.value,
    tempo: Number(tempoSlider.value),
  });
  sargamInput.value = generated;
  const autoTitle = `${raga.name} (${patternSelect.options[patternSelect.selectedIndex].text})`;
  if (!songTitleInput.value.trim() || songTitleInput.value === lastGeneratedTitle) {
    songTitleInput.value = autoTitle;
    lastGeneratedTitle = autoTitle;
  }
  clearSavedSelection();
  reparse();
}

function clearSavedSelection() {
  if (savedSongsSelect && savedSongsSelect.value) {
    savedSongsSelect.value = "";
  }
  if (deleteSongBtn) {
    deleteSongBtn.disabled = true;
  }
}

// --- Song Library (localStorage + JSON export/import, notes[] regenerated from text) ---

function readSavedSongs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeSavedSongs(songs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(songs));
  } catch {
    // Ignore storage quota errors
  }
}

function renderSavedSongsSelect() {
  const songs = readSavedSongs();
  const prevValue = savedSongsSelect.value;
  savedSongsSelect.innerHTML = `<option value="">Load saved notes (${songs.length + 1})...</option>`;

  const defaultOpt = document.createElement("option");
  defaultOpt.value = DEFAULT_SONG_ID;
  defaultOpt.textContent = DEFAULT_SONG_RECORD.title;
  savedSongsSelect.appendChild(defaultOpt);

  for (const song of songs) {
    const opt = document.createElement("option");
    opt.value = song.id;
    opt.textContent = song.title;
    savedSongsSelect.appendChild(opt);
  }
  if (prevValue === DEFAULT_SONG_ID || songs.some((s) => String(s.id) === prevValue)) {
    savedSongsSelect.value = prevValue;
  }
  if (deleteSongBtn) {
    deleteSongBtn.disabled = !savedSongsSelect.value || savedSongsSelect.value === DEFAULT_SONG_ID;
  }
}

function suggestSongTitle() {
  if (currentQueue.notes.length > 0) {
    const snippet = currentQueue.notes
      .slice(0, 4)
      .map((n) => n.label)
      .join(" ");
    return `${snippet} · ${tempoSlider.value} BPM`;
  }
  return `Sargam (${saSelect.value})`;
}

function buildCurrentSongRecord(useSuggestedTitle = false) {
  const rawTitle = songTitleInput.value.trim();
  const title = rawTitle || (useSuggestedTitle ? suggestSongTitle() : `Sargam (${saSelect.value})`);
  return {
    id: `song_${Date.now()}`,
    title,
    text: sargamInput.value,
    settings: {
      sa: saSelect.value,
      tempo: Number(tempoSlider.value),
      instrument: activeInstrumentId,
      style: currentStyle.name,
      aspect: currentAspect,
      gravity: Number(gravitySlider.value),
      holdMode: holdModeSelect.value,
    },
  };
}

let isApplyingRecord = false;

function saveDraft() {
  if (isApplyingRecord) return;
  try {
    const draft = {
      title: songTitleInput.value,
      text: sargamInput.value,
      settings: {
        sa: saSelect.value,
        tempo: Number(tempoSlider.value),
        instrument: activeInstrumentId,
        style: currentStyle.name,
        aspect: currentAspect,
        gravity: Number(gravitySlider.value),
        holdMode: holdModeSelect.value,
      },
    };
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota errors
  }
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const draft = JSON.parse(raw);
    return draft && typeof draft.text === "string" ? draft : null;
  } catch {
    return null;
  }
}

function applySongRecord(song) {
  if (!song || typeof song.text !== "string") return;
  if (getPlaybackState().isPlaying) handleStop();

  isApplyingRecord = true;
  try {
    songTitleInput.value = song.isBuiltin ? "" : (song.title || "");
    const settings = song.settings || {};
    if (settings.sa && [...saSelect.options].some((o) => o.value === settings.sa)) {
      saSelect.value = settings.sa;
    }
    if (settings.tempo) {
      tempoSlider.value = String(settings.tempo);
    }
    if (settings.gravity !== undefined) {
      gravitySlider.value = String(settings.gravity);
      gravityValue.textContent = `${Number(gravitySlider.value).toFixed(1)}x`;
    }
    if (settings.holdMode) {
      const mapped = settings.holdMode === "rest" ? "slide" : settings.holdMode === "bounce" ? "arc" : settings.holdMode;
      if ([...holdModeSelect.options].some((o) => o.value === mapped)) {
        holdModeSelect.value = mapped;
      }
    }
    updateMotionSummary();
    if (settings.aspect && EXPORT_PRESETS[settings.aspect]) {
      currentAspect = settings.aspect;
      updateAspectButtons();
    }
    if (settings.style) {
      const matchedStyle = STYLES.find((s) => s.impl.name === settings.style);
      if (matchedStyle) {
        currentStyle = matchedStyle.impl;
        renderStyleSwitcher();
      }
    }
    if (settings.instrument && instrumentColors[settings.instrument]) {
      activeInstrumentId = settings.instrument;
      renderInstrumentChips();
    }

    sargamInput.value = song.text;
  } finally {
    isApplyingRecord = false;
  }
  reparse();
}

function handleSaveSong() {
  const record = buildCurrentSongRecord(true);
  songTitleInput.value = record.title;
  const songs = readSavedSongs();
  const existingIdx = songs.findIndex(
    (s) => s.title.toLowerCase() === record.title.toLowerCase()
  );
  if (existingIdx !== -1) {
    record.id = songs[existingIdx].id;
    songs[existingIdx] = record;
  } else {
    songs.unshift(record);
  }
  writeSavedSongs(songs);
  renderSavedSongsSelect();
  savedSongsSelect.value = record.id;
  if (deleteSongBtn) deleteSongBtn.disabled = false;
  saveDraft();
  libraryStatus.textContent = `Saved "${record.title}"`;
}

function handleDeleteSong() {
  const selectedId = savedSongsSelect.value;
  if (!selectedId || selectedId === DEFAULT_SONG_ID) return;
  const songs = readSavedSongs();
  const target = songs.find((s) => s.id === selectedId);
  const remaining = songs.filter((s) => s.id !== selectedId);
  writeSavedSongs(remaining);
  savedSongsSelect.value = "";
  renderSavedSongsSelect();
  libraryStatus.textContent = target ? `Deleted "${target.title}"` : "Deleted";
}

function handleExportSong() {
  const record = buildCurrentSongRecord();
  const blob = new Blob([JSON.stringify(record, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const safeName = record.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sargam-song";
  link.href = url;
  link.download = `${safeName}.json`;
  link.click();
  URL.revokeObjectURL(url);
  libraryStatus.textContent = `Exported ${safeName}.json`;
}

function handleImportFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      if (!parsed || typeof parsed.text !== "string") {
        libraryStatus.textContent = "Invalid song JSON file";
        return;
      }
      applySongRecord(parsed);
      libraryStatus.textContent = `Imported "${parsed.title || file.name}"`;
    } catch {
      libraryStatus.textContent = "Could not parse JSON file";
    }
  };
  reader.readAsText(file);
  importFileInput.value = "";
}

async function init() {
  await loadDataTables();
  registerInstrumentSamples(instruments);
  renderStyleSwitcher();
  renderRagaOptions();
  renderInstrumentChips();
  renderSavedSongsSelect();

  // Always load Happy Birthday automatically on page load / refresh
  applySongRecord(DEFAULT_SONG_RECORD);
  savedSongsSelect.value = DEFAULT_SONG_ID;
  if (deleteSongBtn) deleteSongBtn.disabled = true;
  libraryStatus.textContent = "Default: Happy Birthday";

  sargamInput.addEventListener("input", () => {
    lastGeneratedTitle = "";
    clearSavedSelection();
    reparse();
  });
  songTitleInput.addEventListener("input", () => {
    clearSavedSelection();
    saveDraft();
  });
  generateBtn.addEventListener("click", handleGenerateRaga);

  saSelect.addEventListener("change", () => {
    clearSavedSelection();
    upsertHeaderInText("Sa", saSelect.value);
    reparse();
  });

  tempoSlider.addEventListener("input", () => {
    clearSavedSelection();
    upsertHeaderInText("tempo", tempoSlider.value);
    reparse();
  });

  gravitySlider.addEventListener("input", () => {
    gravityValue.textContent = `${Number(gravitySlider.value).toFixed(1)}x`;
    updateMotionSummary();
    resizeStage();
    saveDraft();
    const state = getPlaybackState();
    drawStage(state.isPlaying ? state.songTime : 0);
  });

  holdModeSelect.addEventListener("change", () => {
    updateMotionSummary();
    resizeStage();
    saveDraft();
    const state = getPlaybackState();
    drawStage(state.isPlaying ? state.songTime : 0);
  });

  window.addEventListener("resize", () => {
    resizeStage();
    const state = getPlaybackState();
    drawStage(state.isPlaying ? state.songTime : 0);
  });

  playBtn.addEventListener("click", handleTogglePlay);
  exportBtn.addEventListener("click", handleExportVideo);
  cancelExportBtn.addEventListener("click", () => {
    exportAbortController?.abort();
  });

  aspectSwitcherEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".aspect-btn");
    if (!btn || !btn.dataset.aspect || btn.dataset.aspect === currentAspect) return;
    currentAspect = btn.dataset.aspect;
    updateAspectButtons();
    resizeStage();
    saveDraft();
    const state = getPlaybackState();
    drawStage(state.isPlaying ? state.songTime : 0);
  });

  saveSongBtn.addEventListener("click", handleSaveSong);
  deleteSongBtn.addEventListener("click", handleDeleteSong);
  savedSongsSelect.addEventListener("change", () => {
    const selectedId = savedSongsSelect.value;
    if (selectedId === DEFAULT_SONG_ID) {
      if (deleteSongBtn) deleteSongBtn.disabled = true;
      applySongRecord(DEFAULT_SONG_RECORD);
      libraryStatus.textContent = `Loaded "${DEFAULT_SONG_RECORD.title}"`;
      return;
    }
    const songs = readSavedSongs();
    const match = songs.find((s) => String(s.id) === selectedId);
    if (deleteSongBtn) deleteSongBtn.disabled = !match;
    if (match) {
      applySongRecord(match);
      saveDraft();
      libraryStatus.textContent = `Loaded "${match.title}"`;
    }
  });
  exportSongBtn.addEventListener("click", handleExportSong);
  importSongBtn.addEventListener("click", () => importFileInput.click());
  importFileInput.addEventListener("change", handleImportFile);
}

init();
