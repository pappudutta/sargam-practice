/**
 * Original sargam pattern generator driven by raga aaroh/avroh definitions.
 */

export const DEFAULT_RAGAS = [
  {
    id: "bilawal",
    name: "Bilawal",
    aaroh: ["Sa", "Re", "Ga", "Ma", "Pa", "Dha", "Ni", "Sa'"],
    avroh: ["Sa'", "Ni", "Dha", "Pa", "Ma", "Ga", "Re", "Sa"],
  },
  {
    id: "yaman",
    name: "Yaman",
    aaroh: ["Ni_", "Re", "Ga", "Ma#", "Dha", "Ni", "Sa'"],
    avroh: ["Sa'", "Ni", "Dha", "Pa", "Ma#", "Ga", "Re", "Sa"],
  },
  {
    id: "bhupali",
    name: "Bhupali",
    aaroh: ["Sa", "Re", "Ga", "Pa", "Dha", "Sa'"],
    avroh: ["Sa'", "Dha", "Pa", "Ga", "Re", "Sa"],
  },
  {
    id: "bhairav",
    name: "Bhairav",
    aaroh: ["Sa", "re", "Ga", "Ma", "Pa", "dha", "Ni", "Sa'"],
    avroh: ["Sa'", "Ni", "dha", "Pa", "Ma", "Ga", "re", "Sa"],
  },
  {
    id: "kafi",
    name: "Kafi",
    aaroh: ["Sa", "Re", "ga", "Ma", "Pa", "Dha", "ni", "Sa'"],
    avroh: ["Sa'", "ni", "Dha", "Pa", "Ma", "ga", "Re", "Sa"],
  },
  {
    id: "bhairavi",
    name: "Bhairavi",
    aaroh: ["Sa", "re", "ga", "Ma", "Pa", "dha", "ni", "Sa'"],
    avroh: ["Sa'", "ni", "dha", "Pa", "Ma", "ga", "re", "Sa"],
  },
  {
    id: "khamaj",
    name: "Khamaj",
    aaroh: ["Sa", "Ga", "Ma", "Pa", "Dha", "Ni", "Sa'"],
    avroh: ["Sa'", "ni", "Dha", "Pa", "Ma", "Ga", "Re", "Sa"],
  },
  {
    id: "malkauns",
    name: "Malkauns",
    aaroh: ["Sa", "ga", "Ma", "dha", "ni", "Sa'"],
    avroh: ["Sa'", "ni", "dha", "Ma", "ga", "Sa"],
  },
  {
    id: "desh",
    name: "Desh",
    aaroh: ["Sa", "Re", "Ma", "Pa", "Ni", "Sa'"],
    avroh: ["Sa'", "ni", "Dha", "Pa", "Ma", "Ga", "Re", "Sa"],
  },
  {
    id: "durga",
    name: "Durga",
    aaroh: ["Sa", "Re", "Ma", "Pa", "Dha", "Sa'"],
    avroh: ["Sa'", "Dha", "Pa", "Ma", "Re", "Sa"],
  },
];

function buildAlankarLine(scale, size = 3) {
  const cells = [];
  for (let i = 0; i <= scale.length - size; i += 1) {
    cells.push(scale.slice(i, i + size).join(" "));
  }
  return cells.join("  ");
}

function buildFastTaan(raga) {
  const up = raga.aaroh.map((n) => `${n}:0.5`).join(" ");
  const down = raga.avroh.slice(0, -1).map((n) => `${n}:0.5`).join(" ");
  const finalNote = raga.avroh[raga.avroh.length - 1] || "Sa";
  return [
    `${up} ${down} ${finalNote}:2`,
    `-`,
    `${up} ${raga.aaroh[raga.aaroh.length - 1]}:1.5 -`,
    `${down} ${finalNote}:2`,
  ].join("\n");
}

function buildOriginalPhrase(raga) {
  const up = raga.aaroh;
  const down = raga.avroh;

  // Pick a random starting point on the lower half of aaroh
  const line1 = [];
  let idx = 0;
  for (let step = 0; step < 8; step += 1) {
    const note = up[idx];
    const r = Math.random();
    if (step === 7) {
      line1.push(`${note}:2`);
    } else if (r < 0.25 && step > 0) {
      line1.push(`${note}:0.5`);
    } else {
      line1.push(note);
    }
    const delta = Math.random() < 0.72 ? 1 : -1;
    idx = Math.max(0, Math.min(up.length - 1, idx + delta));
  }

  // Descending / resolving line using avroh
  const line2 = [];
  let dIdx = Math.min(down.length - 2, Math.floor(Math.random() * 2));
  for (let step = 0; step < 7; step += 1) {
    const note = down[dIdx];
    if (step === 3 && Math.random() < 0.5) {
      line2.push("-");
    }
    const dur = Math.random() < 0.3 ? ":0.5" : "";
    line2.push(`${note}${dur}`);
    const stepMove = Math.random() < 0.75 ? 1 : -1;
    dIdx = Math.max(0, Math.min(down.length - 1, dIdx + stepMove));
  }
  const tonic = down[down.length - 1] || "Sa";
  line2.push(`${tonic}:2`);

  return [line1.join(" "), line2.join(" ")].join("\n");
}

/**
 * Generate single-track sargam text for a raga and pattern type.
 * @param {{ id: string, name: string, aaroh: string[], avroh: string[] }} raga
 * @param {object} [options]
 * @param {"aaroh_avroh" | "alankar" | "taan" | "phrase"} [options.pattern="aaroh_avroh"]
 * @param {string} [options.sa="C4"]
 * @param {number} [options.tempo=100]
 * @returns {string}
 */
export function generateRagaPattern(raga, options = {}) {
  const target = raga || DEFAULT_RAGAS[0];
  const pattern = options.pattern || "aaroh_avroh";
  const sa = options.sa || "C4";
  const tempo = Number(options.tempo) || 100;

  let body = "";
  if (pattern === "alankar") {
    const up = buildAlankarLine(target.aaroh, 3);
    const down = buildAlankarLine(target.avroh, 3);
    const tonic = target.avroh[target.avroh.length - 1] || "Sa";
    body = `${up}\n${down}  ${tonic}:2`;
  } else if (pattern === "taan") {
    body = buildFastTaan(target);
  } else if (pattern === "phrase") {
    body = buildOriginalPhrase(target);
  } else {
    const up = target.aaroh.join(" ");
    const downPrefix = target.avroh.slice(0, -1).join(" ");
    const tonic = target.avroh[target.avroh.length - 1] || "Sa";
    body = `${up}\n${downPrefix} ${tonic}:2`;
  }

  return `Sa=${sa}\ntempo=${tempo}\n${body}`;
}
