/**
 * Vouchwire contrast gate — WCAG 2.2 relative luminance.
 *
 * Source of truth: Reset 06 / Abyssal Observatory two-layer token values (ADR-0012).
 * Every hex is also asserted to exist in frontend/src/styles/tokens.css so the
 * script and the stylesheet cannot drift apart.
 *
 * Covers: Charcoal Slate (dark) and Warm Alabaster (light) grounds.
 * Exits non-zero on any failed check.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(
  resolve(root, "frontend/src/styles/tokens.css"),
  "utf8",
).toLowerCase();

function rgb(hex) {
  const h = hex.replace("#", "");
  const full =
    h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
}
function luminance(hex) {
  const [r, g, b] = rgb(hex).map((v) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function mix(fg, bg, alpha) {
  const f = rgb(fg);
  const b = rgb(bg);
  return (
    "#" +
    f
      .map((v, i) =>
        Math.round((v * alpha + b[i] * (1 - alpha)) * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

const grounds = [
  {
    name: "Abyssal Aurora (primary dark)",
    canvas: "#070B12",
    surface: "#0E1420",
    inverted: "#131B29",
    text: ["#F4F7FA", "#C4CDD9", "#96A3B5"],
    invertedText: ["#F4F7FA", "#C4CDD9", "#96A3B5"],
    accent: "#22D3EE",
    accentInk: "#070B12",
    signal: "#34D399",
    signalInk: "#070B12",
    border: "#68768C",
    focus: "#22D3EE",
    status: {
      success: "#34D399",
      warning: "#F59E0B",
      danger: "#F87171",
      info: "#60A5FA",
      neutral: "#C4CDD9",
    },
    onInvertedStatus: ["#34D399", "#F59E0B", "#F87171"],
    chart: [
      "#22D3EE",
      "#34D399",
      "#34D399",
      "#F59E0B",
      "#60A5FA",
      "#22D3EE",
      "#F87171",
      "#96A3B5",
    ],
    inset: "#0E1420",
    plane: "#0E1420",
    rail: "#131B29",
    conduitMuted: "#68768C",
  },
  {
    name: "Glacier (light alternative)",
    canvas: "#F4F7FA",
    surface: "#FFFFFF",
    inverted: "#070B12",
    text: ["#0E1420", "#3E4959", "#4E5A6C"],
    invertedText: ["#F4F7FA", "#C4CDD9", "#96A3B5"],
    accent: "#0E7490",
    accentInk: "#FFFFFF",
    signal: "#046C4E",
    signalInk: "#FFFFFF",
    border: "#697485",
    focus: "#0E7490",
    status: {
      success: "#046C4E",
      warning: "#B83214",
      danger: "#B91C1C",
      info: "#1D4ED8",
      neutral: "#3E4959",
    },
    onInvertedStatus: ["#34D399", "#F59E0B", "#F87171"],
    chart: [
      "#0E7490",
      "#046C4E",
      "#046C4E",
      "#B83214",
      "#1D4ED8",
      "#0E7490",
      "#B91C1C",
      "#4E5A6C",
    ],
    strokes: ["#05855E", "#C84624", "#CF2A2A"],
    inset: "#E8EEF5",
    plane: "#FFFFFF",
    rail: "#E8EEF5",
    conduitMuted: "#697485",
  },
  {
    name: "Solar Ember (warm dark alternative)",
    canvas: "#110D0B",
    surface: "#1B1411",
    inverted: "#241A15",
    text: ["#FAF6F2", "#D6C9BE", "#AD9D90"],
    invertedText: ["#FAF6F2", "#D6C9BE", "#AD9D90"],
    accent: "#F59E0B",
    accentInk: "#110D0B",
    signal: "#FB923C",
    signalInk: "#110D0B",
    border: "#7D6A60",
    focus: "#F59E0B",
    status: {
      success: "#34D399",
      warning: "#F59E0B",
      danger: "#F87171",
      info: "#60A5FA",
      neutral: "#D6C9BE",
    },
    onInvertedStatus: ["#34D399", "#F59E0B", "#F87171"],
    chart: [
      "#F59E0B",
      "#FB923C",
      "#34D399",
      "#F59E0B",
      "#60A5FA",
      "#22D3EE",
      "#F87171",
      "#AD9D90",
    ],
    inset: "#1B1411",
    plane: "#1B1411",
    rail: "#241A15",
    conduitMuted: "#7D6A60",
  },
];

function apcaLc(fgHex, bgHex) {
  const linear = (hex) => {
    const [r, g, b] = rgb(hex).map((c) => Math.pow(c, 2.4));
    return 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  };
  const softClip = (y) => (y > 0.022 ? y : y + Math.pow(0.022 - y, 1.414));
  const yTxt = softClip(linear(fgHex));
  const yBg = softClip(linear(bgHex));
  const polarity = yBg > yTxt;
  const raw = polarity
    ? (Math.pow(yBg, 0.56) - Math.pow(yTxt, 0.57)) * 1.14
    : (Math.pow(yBg, 0.65) - Math.pow(yTxt, 0.62)) * 1.14;
  if (Math.abs(raw) < 0.1) return 0;
  return (raw > 0 ? raw - 0.027 : raw + 0.027) * 100;
}

const checks = [];
function expect(name, fg, bg, min) {
  checks.push({
    name,
    fg,
    bg,
    min,
    value: ratio(fg, bg),
    lc: Math.abs(apcaLc(fg, bg)),
  });
}

for (const g of grounds) {
  expect(`${g.name}: primary text / canvas`, g.text[0], g.canvas, 4.5);
  expect(`${g.name}: primary text / surface`, g.text[0], g.surface, 4.5);
  expect(`${g.name}: secondary text / canvas`, g.text[1], g.canvas, 4.5);
  expect(`${g.name}: secondary text / surface`, g.text[1], g.surface, 4.5);
  expect(`${g.name}: faint text / surface`, g.text[2], g.surface, 4.5);
  expect(`${g.name}: faint text / canvas`, g.text[2], g.canvas, 4.5);
  expect(
    `${g.name}: on-inverted primary / inverted`,
    g.invertedText[0],
    g.inverted,
    4.5,
  );
  expect(
    `${g.name}: on-inverted secondary / inverted`,
    g.invertedText[1],
    g.inverted,
    4.5,
  );
  expect(
    `${g.name}: on-inverted faint / inverted`,
    g.invertedText[2],
    g.inverted,
    4.5,
  );
  expect(
    `${g.name}: on-inverted status success / inverted`,
    g.onInvertedStatus[0],
    g.inverted,
    4.5,
  );
  expect(
    `${g.name}: on-inverted status warning / inverted`,
    g.onInvertedStatus[1],
    g.inverted,
    4.5,
  );
  expect(
    `${g.name}: on-inverted status danger / inverted`,
    g.onInvertedStatus[2],
    g.inverted,
    4.5,
  );
  expect(`${g.name}: accent text / canvas`, g.accent, g.canvas, 4.5);
  expect(`${g.name}: accent text / surface`, g.accent, g.surface, 4.5);
  expect(`${g.name}: accent ink / accent`, g.accentInk, g.accent, 4.5);
  expect(`${g.name}: signal text / canvas`, g.signal, g.canvas, 4.5);
  expect(`${g.name}: signal text / surface`, g.signal, g.surface, 4.5);
  expect(`${g.name}: signal ink / signal`, g.signalInk, g.signal, 4.5);
  expect(`${g.name}: primary text / inset`, g.text[0], g.inset, 4.5);
  expect(`${g.name}: secondary text / inset`, g.text[1], g.inset, 4.5);
  expect(`${g.name}: faint text / inset`, g.text[2], g.inset, 4.5);
  expect(`${g.name}: primary text / plane`, g.text[0], g.plane, 4.5);
  expect(`${g.name}: secondary text / plane`, g.text[1], g.plane, 4.5);
  expect(`${g.name}: faint text / plane`, g.text[2], g.plane, 4.5);
  expect(`${g.name}: conduit active / plane`, g.signal, g.plane, 4.5);
  expect(`${g.name}: conduit muted / plane`, g.conduitMuted, g.plane, 3);
  expect(`${g.name}: primary text / rail`, g.text[0], g.rail, 4.5);
  expect(`${g.name}: secondary text / rail`, g.text[1], g.rail, 4.5);
  expect(`${g.name}: faint text / rail`, g.text[2], g.rail, 4.5);
  expect(`${g.name}: conduit active / rail`, g.signal, g.rail, 4.5);
  expect(`${g.name}: conduit muted / rail`, g.conduitMuted, g.rail, 3);
  expect(`${g.name}: interactive border / surface`, g.border, g.surface, 3);
  expect(`${g.name}: interactive border / rail`, g.border, g.rail, 3);
  expect(`${g.name}: focus ring / canvas`, g.focus, g.canvas, 3);
  for (const [role, hex] of Object.entries(g.status)) {
    expect(`${g.name}: ${role} text / surface`, hex, g.surface, 4.5);
    expect(`${g.name}: ${role} text / canvas`, hex, g.canvas, 4.5);
    expect(
      `${g.name}: badge ${role} / 12% tint`,
      hex,
      mix(hex, g.surface, 0.12),
      4.5,
    );
  }
  g.chart.forEach((hex, index) =>
    expect(`${g.name}: chart-${index + 1} / surface`, hex, g.surface, 3),
  );
  (g.strokes ?? []).forEach((hex, index) =>
    expect(`${g.name}: stroke-${index + 1} / surface`, hex, g.surface, 3),
  );
}

const missing = [];
for (const g of grounds) {
  const hexes = [
    g.canvas,
    g.surface,
    g.inverted,
    g.inset,
    g.plane,
    g.rail,
    g.border,
    g.conduitMuted,
    g.focus,
    g.accent,
    g.accentInk,
    g.signal,
    g.signalInk,
    ...g.text,
    ...g.invertedText,
    ...Object.values(g.status),
    ...g.onInvertedStatus,
    ...g.chart,
    ...(g.strokes ?? []),
  ];
  for (const hex of hexes) {
    if (!css.includes(hex.toLowerCase())) missing.push(hex);
  }
}

let failures = 0;
for (const check of checks) {
  const pass = check.value >= check.min;
  if (!pass) failures += 1;
  const label = check.value >= check.min ? "PASS" : "FAIL";
  if (!pass) {
    console.log(
      `${label} ${check.value.toFixed(2)} < ${check.min} ${check.name} (${check.fg} on ${check.bg})`,
    );
  }
}

if (missing.length > 0) {
  failures += missing.length;
  console.log(
    `FAIL tokens.css is missing approved values: ${[...new Set(missing)].join(", ")}`,
  );
}

const minLc = Math.min(...checks.map((c) => c.lc));
console.log(
  `contrast: ${checks.length} checks (WCAG 2.2 AA mandatory), ${failures} failure(s), ${[...new Set(missing)].length} missing token value(s); supplementary APCA min |Lc|=${minLc.toFixed(1)}`,
);
process.exit(failures === 0 ? 0 : 1);
