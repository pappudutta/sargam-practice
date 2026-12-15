/**
 * Sargam text parser (single-track).
 * Converts sargam notation into a list of timed note events and parse errors.
 */

export const DEFAULT_SARGAM_SEMITONES = {
  Sa: 0,
  re: 1,
  Re: 2,
  ga: 3,
  Ga: 4,
  Ma: 5,
  "Ma#": 6,
  Pa: 7,
  dha: 8,
  Dha: 9,
  ni: 10,
  Ni: 11,
};

const NOTE_BASE_SEMITONES = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const WESTERN_SEMITONE_NAMES = [
  "C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B",
];

const SARGAM_SEMITONE_NAMES = [
  "Sa", "re", "Re", "ga", "Ga", "Ma", "Ma#", "Pa", "dha", "Dha", "ni", "Ni",
];

/**
 * Convert a MIDI note number to scientific Western pitch name (e.g. 60 -> "C4").
 * @param {number} midi
 * @returns {string}
 */
export function midiToNoteName(midi) {
  if (!Number.isFinite(midi)) return "";
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return `${WESTERN_SEMITONE_NAMES[pc]}${octave}`;
}

/**
 * Format a note's display label according to notationMode ("western" | "both" | "sargam").
 */
export function formatNoteLabel(note, notationMode = "western", saMidi = 60) {
  if (!note) return "";
  const western = note.westernLabel || midiToNoteName(note.pitch);
  let sargam = note.sargamLabel;
  if (!sargam) {
    const semitone = (((note.pitch - saMidi) % 12) + 12) % 12;
    const oct = Math.floor((note.pitch - saMidi) / 12);
    const mark = oct > 0 ? "'".repeat(oct) : oct < 0 ? "_".repeat(-oct) : "";
    sargam = `${SARGAM_SEMITONE_NAMES[semitone]}${mark}`;
  }
  if (notationMode === "sargam") return sargam;
  if (notationMode === "both") return `${western}·${sargam}`;
  return western;
}

/**
 * Convert a scientific pitch name (e.g. "C4", "F#3", "Bb4") to a MIDI number.
 * Returns null if the pitch name is invalid or out of MIDI range (0..127).
 * @param {string} name
 * @returns {number | null}
 */
export function noteNameToMidi(name) {
  if (typeof name !== "string") return null;
  const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(name.trim());
  if (!match) return null;

  const letter = match[1].toUpperCase();
  const accidental = match[2];
  const octave = Number(match[3]);

  let semitone = NOTE_BASE_SEMITONES[letter];
  if (accidental === "#") semitone += 1;
  else if (accidental === "b") semitone -= 1;

  const midi = (octave + 1) * 12 + semitone;
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) return null;
  return midi;
}

/**
 * Parse a Western scientific note (e.g. C4, F#4, Bb3, G:0.75), sargam note, or rest token.
 * @param {string} token
 * @param {Record<string, number>} sargamMap
 * @param {number} saMidi
 */
function parseToken(token, sargamMap, saMidi = 60) {
  if (token.startsWith("-")) {
    const restMatch = /^-(?::(\d+(?:\.\d+)?))?$/.exec(token);
    if (!restMatch) {
      return { error: `Invalid rest syntax "${token}"` };
    }
    const beats = restMatch[1] !== undefined ? Number(restMatch[1]) : 1;
    if (!Number.isFinite(beats) || beats <= 0) {
      return { error: `Rest duration must be > 0 in "${token}"` };
    }
    return { isRest: true, beats };
  }

  // Western pitch token (capital A..G followed by optional #/b, optional octave, optional :duration)
  const westernMatch = /^([A-G])([#b]?)(-?\d+)?(?::(\d+(?:\.\d+)?))?$/.exec(token);
  if (westernMatch) {
    const [, letter, accidental, octaveStr, durationStr] = westernMatch;
    let semitone = NOTE_BASE_SEMITONES[letter];
    if (accidental === "#") semitone += 1;
    else if (accidental === "b") semitone -= 1;

    const defaultOctave = Math.floor(saMidi / 12) - 1;
    const octave = octaveStr !== undefined ? Number(octaveStr) : defaultOctave;
    const midi = (octave + 1) * 12 + semitone;
    if (!Number.isInteger(midi) || midi < 0 || midi > 127) {
      return { error: `MIDI pitch out of range in "${token}"` };
    }

    const beats = durationStr !== undefined ? Number(durationStr) : 1;
    if (!Number.isFinite(beats) || beats <= 0) {
      return { error: `Note duration must be > 0 in "${token}"` };
    }

    return {
      isRest: false,
      isWestern: true,
      midi,
      label: `${letter}${accidental}${octaveStr !== undefined ? octave : defaultOctave}`,
      beats,
    };
  }

  const noteMatch = /^([A-Za-z]+#?)('*|_*)(?::(\d+(?:\.\d+)?))?$/.exec(token);
  if (!noteMatch) {
    return { error: `Unrecognized token "${token}"` };
  }

  const [, baseName, octaveMarks, durationStr] = noteMatch;
  const semitone = sargamMap[baseName];
  if (semitone === undefined) {
    return { error: `Unknown note "${token}"` };
  }

  let octaveOffset = 0;
  if (octaveMarks.startsWith("'")) octaveOffset = octaveMarks.length;
  else if (octaveMarks.startsWith("_")) octaveOffset = -octaveMarks.length;

  const beats = durationStr !== undefined ? Number(durationStr) : 1;
  if (!Number.isFinite(beats) || beats <= 0) {
    return { error: `Note duration must be > 0 in "${token}"` };
  }

  return {
    isRest: false,
    isWestern: false,
    label: `${baseName}${octaveMarks}`,
    semitone,
    octaveOffset,
    beats,
  };
}

/**
 * Parse sargam text into note events, effective header settings, and errors.
 * Invalid tokens are skipped while reporting their token and line number.
 *
 * @param {string} text
 * @param {object} [options]
 * @param {string} [options.sa="C4"]
 * @param {number} [options.tempo=100]
 * @param {string} [options.instrument="piano"]
 * @param {number} [options.velocity=0.8]
 * @param {Record<string, number>} [options.sargamMap]
 */
export function parseSargam(text, options = {}) {
  const sargamMap = options.sargamMap || DEFAULT_SARGAM_SEMITONES;
  const instrument = options.instrument || "piano";
  const velocity = options.velocity ?? 0.8;

  let saName = options.sa || "C4";
  let saMidi = noteNameToMidi(saName);
  if (saMidi === null) {
    saName = "C4";
    saMidi = 60;
  }

  let tempo = Number(options.tempo);
  if (!Number.isFinite(tempo) || tempo <= 0) {
    tempo = 100;
  }

  const events = [];
  const errors = [];
  const lines = String(text || "").split(/\r?\n/);

  let readingHeaders = true;
  let cursorTime = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    // Leading lines with key=value set Sa or tempo
    if (readingHeaders && /^[A-Za-z]+\s*=/.test(trimmed)) {
      const eqIndex = trimmed.indexOf("=");
      const key = trimmed.slice(0, eqIndex).trim();
      const rawValue = trimmed.slice(eqIndex + 1).trim();

      if (key === "Sa" || key === "Key" || key === "Root") {
        const parsedMidi = noteNameToMidi(rawValue);
        if (parsedMidi === null) {
          errors.push({
            line: lineNum,
            token: trimmed,
            message: `Line ${lineNum}: invalid ${key} pitch "${rawValue}" (expected e.g. C4, F#3, Bb4).`,
          });
        } else {
          saName = rawValue;
          saMidi = parsedMidi;
        }
      } else if (key === "tempo") {
        const parsedTempo = Number(rawValue);
        if (!Number.isFinite(parsedTempo) || parsedTempo <= 0 || parsedTempo > 600) {
          errors.push({
            line: lineNum,
            token: trimmed,
            message: `Line ${lineNum}: invalid tempo "${rawValue}" (must be a number between 1 and 600).`,
          });
        } else {
          tempo = parsedTempo;
        }
      } else {
        errors.push({
          line: lineNum,
          token: trimmed,
          message: `Line ${lineNum}: unknown header setting "${key}" in "${trimmed}".`,
        });
      }
      continue;
    }

    readingHeaders = false;
    const secondsPerBeat = 60 / tempo;
    const tokens = trimmed.split(/\s+/);

    for (const token of tokens) {
      const parsed = parseToken(token, sargamMap, saMidi);
      if (parsed.error) {
        errors.push({
          line: lineNum,
          token,
          message: `Line ${lineNum}: skipped invalid token "${token}" (${parsed.error}).`,
        });
        continue;
      }

      const duration = Number((parsed.beats * secondsPerBeat).toFixed(6));

      if (parsed.isRest) {
        cursorTime = Number((cursorTime + duration).toFixed(6));
        continue;
      }

      const pitch = parsed.isWestern
        ? parsed.midi
        : saMidi + parsed.semitone + 12 * parsed.octaveOffset;
      if (pitch < 0 || pitch > 127) {
        errors.push({
          line: lineNum,
          token,
          message: `Line ${lineNum}: skipped token "${token}" (MIDI pitch ${pitch} out of range 0..127).`,
        });
        continue;
      }

      const westernLabel = parsed.isWestern ? parsed.label : midiToNoteName(pitch);
      const semFromSa = (((pitch - saMidi) % 12) + 12) % 12;
      const octOffset = Math.floor((pitch - saMidi) / 12);
      const octMarks = octOffset > 0 ? "'".repeat(octOffset) : octOffset < 0 ? "_".repeat(-octOffset) : "";
      const sargamLabel = parsed.isWestern
        ? `${SARGAM_SEMITONE_NAMES[semFromSa]}${octMarks}`
        : parsed.label;

      events.push({
        time: cursorTime,
        duration,
        pitch,
        instrument,
        velocity,
        label: parsed.isWestern ? westernLabel : sargamLabel,
        westernLabel,
        sargamLabel,
      });

      cursorTime = Number((cursorTime + duration).toFixed(6));
    }
  }

  return {
    events,
    errors,
    settings: {
      sa: saName,
      saMidi,
      tempo,
      totalDuration: cursorTime,
    },
  };
}
