# Sargam Project

A free, browser-only web app for practicing Indian classical sargam notation with Web Audio playback, animated visuals, raga pattern generation, and offline frame-by-frame WebM video export.

## Features
- **Sargam Parser**: Supports 12 swaras (`Sa`, `re`, `Re`, `ga`, `Ga`, `Ma`, `Ma#`, `Pa`, `dha`, `Dha`, `ni`, `Ni`), octaves (`'` / `_`), beat durations (`:x`), and rests (`-`).
- **Web Audio Master Clock**: Look-ahead scheduler (`audioContext.currentTime`) with real `.mp3` instrument samples (`Piano`, `Flute`, `Sitar`, `Bell`) and synth fallback.
- **3 Animation Styles**: `Bouncing Ball` (with smooth sliding on long bars), `Piano Roll`, and `Orbit Ring`.
- **Raga Generator & Saved Notes**: 10 traditional ragas (`aaroh` / `avroh`), `Alankar`, `Fast Taan`, and `Raga Phrase` generators, auto-saved drafts, 1-click saved notes in `localStorage`, and `.json` export/import.
- **Offline Video Export**: Frame-by-frame `9:16` Shorts (`720x1280`) and `16:9` YouTube (`1280x720`) `.webm` export with sample-accurate offline audio.

## Audio Attribution
See [sounds/ATTRIBUTION.md](sounds/ATTRIBUTION.md) for FluidR3_GM SoundFont (CC BY 3.0) credit.

## Run Locally
Serve the folder with any static HTTP server:
```bash
python -m http.server 8000
```
Then open `http://localhost:8000`.
