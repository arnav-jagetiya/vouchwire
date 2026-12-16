/**
 * Vouchwire contrast gate — WCAG 2.2 relative luminance.
 *
 * Source of truth: the approved Aurora Instrument token values (plan v1.0).
 * Every hex is also asserted to exist in frontend/src/styles/tokens.css so the
 * script and the stylesheet cannot drift apart.
 *
 * Covers: Abyssal Aurora and Glacier, light and dark grounds.
 * Exits non-zero on any failed check.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(resolve(root, 'frontend/src/styles/tokens.css'), 'utf8').toLowerCase();

function rgb(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
}
function luminance(hex) {
  const [r, g, b] = rgb(hex).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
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
    '#' +
    f
      .map((v, i) => Math.round((v * alpha + b[i] * (1 - alpha)) * 255).toString(16).padStart(2, '0'))
      .join('')
  );
}

const grounds = [
  {
    name: 'Abyssal Aurora / dark',
    canvas: '#080A16',
    surface: '#0D1020',
    text: ['#EEF0FA', '#B4BCDA', '#7C86AA'],
    accent: '#B8A2FF',
    accentInk: '#17122B',
    signal: '#65E5D0',
    signalInk: '#04231E',
    border: '#5E6A96',
    focus: '#B8A2FF',
    status: { success: '#5FD8A0', warning: '#F4C77B', danger: '#FF8FA0', info: '#7FB6F2', neutral: '#B4BCDA' },
    chart: ['#B8A2FF', '#65E5D0', '#5FD8A0', '#F4C77B', '#7FB6F2', '#B4BCDA', '#FF8FA0', '#7C86AA'],
    inset: '#0A0D1C',
    plane: '#0A0D1C',
    rail: '#0D1020',
    conduitMuted: '#5E6A96',
  },
  {
    name: 'Glacier / dark',
    canvas: '#061019',
    surface: '#0A1A26',
    text: ['#E9F3FA', '#AECAD9', '#7B95A8'],
    accent: '#7CD8F7',
    accentInk: '#04222B',
    signal: '#9EB8FF',
    signalInk: '#101A33',
    border: '#4A7285',
    focus: '#7CD8F7',
    status: { success: '#5FD8A0', warning: '#F0C97E', danger: '#FF8FA0', info: '#6D9BD6', neutral: '#AECAD9' },
    chart: ['#7CD8F7', '#9EB8FF', '#5FD8A0', '#F0C97E', '#6D9BD6', '#AECAD9', '#FF8FA0', '#7B95A8'],
    inset: '#081521',
    plane: '#081521',
    rail: '#0A1A26',
    conduitMuted: '#4A7285',
  },
  {
    name: 'Abyssal Aurora / light',
    canvas: '#F6F7FC',
    surface: '#FFFFFF',
    text: ['#151A2E', '#4A5270', '#656D8C'],
    accent: '#5B3FB8',
    accentInk: '#FFFFFF',
    signal: '#067069',
    signalInk: '#FFFFFF',
    border: '#7D8BA8',
    focus: '#5B3FB8',
    status: { success: '#0F7A55', warning: '#8C5812', danger: '#B3263A', info: '#245C9E', neutral: '#4A5270' },
    chart: ['#5B3FB8', '#067069', '#0F7A55', '#8C5812', '#245C9E', '#4A5270', '#B3263A', '#656D8C'],
    inset: '#EEF1F9',
    plane: '#F9FAFF',
    rail: '#F6F7FC',
    conduitMuted: '#7D8BA8',
  },
  {
    name: 'Glacier / light',
    canvas: '#F3F9FC',
    surface: '#FFFFFF',
    text: ['#0F2430', '#41596A', '#5A7183'],
    accent: '#0B5B7A',
    accentInk: '#FFFFFF',
    signal: '#2F5FA8',
    signalInk: '#FFFFFF',
    border: '#7D8BA8',
    focus: '#0B5B7A',
    status: { success: '#0F7A55', warning: '#8C5812', danger: '#B3263A', info: '#33557F', neutral: '#41596A' },
    chart: ['#0B5B7A', '#2F5FA8', '#0F7A55', '#8C5812', '#B3263A', '#41596A', '#33557F', '#5A7183'],
    inset: '#EAF3F9',
    plane: '#F7FBFE',
    rail: '#F3F9FC',
    conduitMuted: '#7D8BA8',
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
  expect('primary text / canvas', g.text[0], g.canvas, 4.5);
  expect('primary text / surface', g.text[0], g.surface, 4.5);
  expect('secondary text / canvas', g.text[1], g.canvas, 4.5);
  expect('secondary text / surface', g.text[1], g.surface, 4.5);
  expect('faint text / surface', g.text[2], g.surface, 4.5);
  expect('accent text / canvas', g.accent, g.canvas, 4.5);
  expect('accent text / surface', g.accent, g.surface, 4.5);
  expect('accent ink / accent', g.accentInk, g.accent, 4.5);
  expect('signal text / canvas', g.signal, g.canvas, 4.5);
  expect('signal text / surface', g.signal, g.surface, 4.5);
  expect('signal ink / signal', g.signalInk, g.signal, 4.5);
  expect('primary text / inset', g.text[0], g.inset, 4.5);
  expect('secondary text / inset', g.text[1], g.inset, 4.5);
  expect('faint text / inset', g.text[2], g.inset, 4.5);
  expect('primary text / plane', g.text[0], g.plane, 4.5);
  expect('secondary text / plane', g.text[1], g.plane, 4.5);
  expect('faint text / plane', g.text[2], g.plane, 4.5);
  expect('conduit active / plane', g.signal, g.plane, 4.5);
  expect('conduit muted / plane', g.conduitMuted, g.plane, 3);
  expect('primary text / rail', g.text[0], g.rail, 4.5);
  expect('secondary text / rail', g.text[1], g.rail, 4.5);
  expect('faint text / rail', g.text[2], g.rail, 4.5);
  expect('conduit active / rail', g.signal, g.rail, 4.5);
  expect('conduit muted / rail', g.conduitMuted, g.rail, 3);
  expect('interactive border / surface', g.border, g.surface, 3);
  expect('focus ring / canvas', g.focus, g.canvas, 3);
  for (const [role, hex] of Object.entries(g.status)) {
    expect(`${role} text / surface`, hex, g.surface, 4.5);
    expect(`badge ${role} / 12% tint`, hex, mix(hex, g.surface, 0.12), 4.5);
  }
  g.chart.forEach((hex, index) => expect(`chart-${index + 1} / surface`, hex, g.surface, 3));
}

const missing = [];
for (const g of grounds) {
  const hexes = [g.canvas, g.surface, g.inset, g.plane, g.rail, g.border, g.conduitMuted, g.focus, g.accent, g.accentInk, g.signal, g.signalInk, ...g.text, ...Object.values(g.status), ...g.chart];
  for (const hex of hexes) {
    if (!css.includes(hex.toLowerCase())) missing.push(hex);
  }
}

let failures = 0;
for (const check of checks) {
  const pass = check.value >= check.min;
  if (!pass) failures += 1;
  const label = check.value >= check.min ? 'PASS' : 'FAIL';
  if (!pass) {
    console.log(`${label} ${check.value.toFixed(2)} < ${check.min} ${check.name} (${check.fg} on ${check.bg})`);
  }
}

if (missing.length > 0) {
  failures += missing.length;
  console.log(`FAIL tokens.css is missing approved values: ${[...new Set(missing)].join(', ')}`);
}

const minLc = Math.min(...checks.map((c) => c.lc));
console.log(
  `contrast: ${checks.length} checks (WCAG 2.2 AA mandatory), ${failures} failure(s), ${[...new Set(missing)].length} missing token value(s); supplementary APCA min |Lc|=${minLc.toFixed(1)}`
);
process.exit(failures === 0 ? 0 : 1);