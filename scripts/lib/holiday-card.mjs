import { logoLayer } from './branding.mjs';
import { join, dirname } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { ROOT } from './util.mjs';

// Festive 1080x1080 holiday card: themed field with drawn decorations, the
// holiday greeting on top, the headline on a cream card, and the usual brand
// footer. Every text block is measured so nothing is cut off.
const W = 1080, H = 1080;
const xml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const clean = s => String(s).replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}️‍]/gu, '').replace(/\s{2,}/g, ' ').trim();
// Never break a line inside a hyphenated word such as Tri-Cities.
const unbroken = s => s.replace(/-/g, '-\u2060');

export const THEMES = {
  christmas:    { field: '#0F5132', kicker: '#FFFFFF', accent: '#C8102E', motifs: [['snowflake', '#FFFFFF'], ['ornament', '#C8102E'], ['ornament', '#FFD25A'], ['star', '#FFD25A'], ['paw', '#FFFFFF']] },
  newyear:      { field: '#172E4D', kicker: '#FFD25A', accent: '#0146A3', motifs: [['firework', '#FFD25A'], ['star', '#FFFFFF'], ['confetti', '#D54B5D'], ['confetti', '#FFD25A'], ['confetti', '#7FB8E6'], ['paw', '#FFFFFF']] },
  valentines:   { field: '#D54B5D', kicker: '#FFFFFF', accent: '#973345', motifs: [['heart', '#FFFFFF'], ['heart', '#FFC9D2'], ['heart', '#973345'], ['paw', '#FFFFFF']] },
  stpatricks:   { field: '#1E7B3C', kicker: '#FFFFFF', accent: '#1E7B3C', motifs: [['shamrock', '#9BE08B'], ['shamrock', '#FFFFFF'], ['star', '#FFD25A'], ['paw', '#FFFFFF']] },
  easter:       { field: '#7FC4A0', kicker: '#172E4D', accent: '#0146A3', motifs: [['egg', '#FFC9D2'], ['egg', '#FFE58A'], ['egg', '#B9D7F5'], ['flower', '#FFFFFF'], ['paw', '#FFFFFF']] },
  mothersday:   { field: '#E07A96', kicker: '#FFFFFF', accent: '#B5476A', motifs: [['flower', '#FFFFFF'], ['flower', '#FFE58A'], ['heart', '#FFFFFF'], ['paw', '#FFFFFF']] },
  memorial:     { field: '#172E4D', kicker: '#FFFFFF', accent: '#B22234', motifs: [['star', '#FFFFFF'], ['star', '#C9D3E3']] },
  fathersday:   { field: '#0146A3', kicker: '#FFD25A', accent: '#0146A3', motifs: [['paw', '#FFFFFF'], ['star', '#FFD25A'], ['bone', '#FFFFFF']] },
  july4:        { field: '#0B2A5B', kicker: '#FFFFFF', accent: '#B22234', motifs: [['firework', '#E5414F'], ['firework', '#FFFFFF'], ['firework', '#7FB8E6'], ['star', '#FFFFFF']] },
  laborday:     { field: '#0146A3', kicker: '#FFFFFF', accent: '#0146A3', motifs: [['star', '#FFD25A'], ['star', '#FFFFFF'], ['paw', '#FFD25A']] },
  halloween:    { field: '#2B1640', kicker: '#FF8C1A', accent: '#E06A00', motifs: [['pumpkin', '#FF8C1A'], ['star', '#FFE58A'], ['moon', '#FFE58A'], ['paw', '#FFFFFF']] },
  thanksgiving: { field: '#7A3E14', kicker: '#FFE3B3', accent: '#B85C1E', motifs: [['leaf', '#F29E38'], ['leaf', '#E0532B'], ['leaf', '#FFD25A'], ['paw', '#FFE3B3']] },
};

const pt = (x, y) => `${x.toFixed(1)},${y.toFixed(1)}`;
const SHAPES = {
  snowflake(r, c) {
    let s = '';
    for (let i = 0; i < 6; i++) s += `<g transform="rotate(${i * 60})"><line x1="0" y1="0" x2="0" y2="${-r}"/><line x1="0" y1="${-r * 0.55}" x2="${-r * 0.25}" y2="${-r * 0.8}"/><line x1="0" y1="${-r * 0.55}" x2="${r * 0.25}" y2="${-r * 0.8}"/></g>`;
    return `<g stroke="${c}" stroke-width="${Math.max(2, r / 7)}" stroke-linecap="round">${s}</g>`;
  },
  ornament: (r, c) => `<rect x="${-r * 0.22}" y="${-r * 1.05}" width="${r * 0.44}" height="${r * 0.3}" rx="3" fill="#FFD25A"/><circle r="${r * 0.82}" fill="${c}"/><circle cx="${-r * 0.3}" cy="${-r * 0.3}" r="${r * 0.18}" fill="#FFFFFF" opacity="0.55"/>`,
  star(r, c) {
    const p = [];
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, d = i % 2 ? r * 0.42 : r; p.push(pt(Math.cos(a) * d, Math.sin(a) * d)); }
    return `<polygon points="${p.join(' ')}" fill="${c}"/>`;
  },
  heart: (r, c) => `<path d="M0 ${r * 0.85} C ${-r * 1.3} ${-r * 0.1} ${-r * 0.75} ${-r * 1.05} 0 ${-r * 0.45} C ${r * 0.75} ${-r * 1.05} ${r * 1.3} ${-r * 0.1} 0 ${r * 0.85} Z" fill="${c}"/>`,
  shamrock(r, c) {
    let s = `<line x1="0" y1="0" x2="${r * 0.25}" y2="${r}" stroke="${c}" stroke-width="${Math.max(3, r / 6)}" stroke-linecap="round"/>`;
    for (const a of [-90, 30, 150]) s += `<g transform="rotate(${a + 90}) translate(0 ${-r * 0.45})"><path d="M0 ${r * 0.45} C ${-r * 0.75} ${-r * 0.05} ${-r * 0.4} ${-r * 0.6} 0 ${-r * 0.2} C ${r * 0.4} ${-r * 0.6} ${r * 0.75} ${-r * 0.05} 0 ${r * 0.45} Z" fill="${c}"/></g>`;
    return s;
  },
  egg: (r, c) => `<ellipse rx="${r * 0.7}" ry="${r}" fill="${c}"/><polyline points="${[-0.68, -0.4, -0.12, 0.16, 0.44, 0.68].map((x, i) => pt(x * r, (i % 2 ? -0.05 : 0.15) * r)).join(' ')}" fill="none" stroke="#FFFFFF" stroke-width="${Math.max(2, r / 8)}"/>`,
  flower(r, c) {
    let s = '';
    for (let i = 0; i < 5; i++) { const a = i * 2 * Math.PI / 5; s += `<circle cx="${(Math.cos(a) * r * 0.5).toFixed(1)}" cy="${(Math.sin(a) * r * 0.5).toFixed(1)}" r="${r * 0.42}" fill="${c}"/>`; }
    return s + `<circle r="${r * 0.3}" fill="#FFD25A"/>`;
  },
  firework(r, c) {
    let s = '';
    for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; s += `<line x1="${(Math.cos(a) * r * 0.3).toFixed(1)}" y1="${(Math.sin(a) * r * 0.3).toFixed(1)}" x2="${(Math.cos(a) * r * 0.85).toFixed(1)}" y2="${(Math.sin(a) * r * 0.85).toFixed(1)}"/>`; }
    for (let i = 0; i < 12; i++) { const a = (i + 0.5) * Math.PI / 6; s += `<circle cx="${(Math.cos(a) * r).toFixed(1)}" cy="${(Math.sin(a) * r).toFixed(1)}" r="${Math.max(2, r / 12)}" fill="${c}" stroke="none"/>`; }
    return `<g stroke="${c}" stroke-width="${Math.max(2, r / 10)}" stroke-linecap="round">${s}</g>`;
  },
  confetti: (r, c) => `<rect x="${-r * 0.5}" y="${-r * 0.2}" width="${r}" height="${r * 0.4}" rx="2" fill="${c}"/>`,
  pumpkin: (r, c) => `<rect x="${-r * 0.1}" y="${-r * 1.0}" width="${r * 0.2}" height="${r * 0.35}" rx="3" fill="#3C8D2F"/><ellipse cx="${-r * 0.4}" rx="${r * 0.55}" ry="${r * 0.75}" fill="${c}"/><ellipse cx="${r * 0.4}" rx="${r * 0.55}" ry="${r * 0.75}" fill="${c}"/><ellipse rx="${r * 0.5}" ry="${r * 0.8}" fill="${c}" stroke="#C45A00" stroke-width="2"/>`,
  moon: (r, c) => `<path d="M ${r * 0.3} ${-r} A ${r} ${r} 0 1 0 ${r * 0.3} ${r} A ${r * 0.75} ${r * 0.75} 0 1 1 ${r * 0.3} ${-r} Z" fill="${c}"/>`,
  leaf: (r, c) => `<path d="M0 ${-r} C ${r * 0.8} ${-r * 0.4} ${r * 0.7} ${r * 0.5} 0 ${r} C ${-r * 0.7} ${r * 0.5} ${-r * 0.8} ${-r * 0.4} 0 ${-r} Z" fill="${c}"/><line x1="0" y1="${-r * 0.8}" x2="0" y2="${r * 1.2}" stroke="#5A2A0C" stroke-width="${Math.max(2, r / 10)}" opacity="0.6"/>`,
  paw(r, c) {
    const toes = [[-0.55, -0.35], [-0.2, -0.65], [0.2, -0.65], [0.55, -0.35]].map(([x, y]) => `<ellipse cx="${x * r}" cy="${y * r}" rx="${r * 0.18}" ry="${r * 0.23}" fill="${c}"/>`).join('');
    return `<g opacity="0.55">${toes}<ellipse cy="${r * 0.2}" rx="${r * 0.42}" ry="${r * 0.36}" fill="${c}"/></g>`;
  },
  bone: (r, c) => `<g opacity="0.6"><rect x="${-r * 0.7}" y="${-r * 0.16}" width="${r * 1.4}" height="${r * 0.32}" fill="${c}"/>${[[-0.7, -0.2], [-0.7, 0.2], [0.7, -0.2], [0.7, 0.2]].map(([x, y]) => `<circle cx="${x * r}" cy="${y * r}" r="${r * 0.24}" fill="${c}"/>`).join('')}</g>`,
};

// Areas kept clear of decorations: the greeting, the card and the footer.
const CLEAR = [[80, 200, 1000, 845], [0, 960, 1080, 1080]];
const hits = (clear, x, y, r) => clear.some(([x1, y1, x2, y2]) => x + r > x1 - 6 && x - r < x2 + 6 && y + r > y1 - 6 && y - r < y2 + 6);

function rng(seed) {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

export function decorations(theme, seed, greeting = [150, 30, 930, 190]) {
  const clear = [greeting, ...CLEAR];
  const rand = rng(seed + theme.field);
  const placed = [];
  let svg = '';
  for (let tries = 0; tries < 3000 && placed.length < 34; tries++) {
    const r = 18 + rand() * 28, x = r + rand() * (W - 2 * r), y = r + rand() * (H - 2 * r);
    if (hits(clear, x, y, r) || placed.some(p => Math.hypot(p.x - x, p.y - y) < p.r + r + 10)) continue;
    const [shape, color] = theme.motifs[placed.length % theme.motifs.length];
    placed.push({ x, y, r });
    svg += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${Math.round(rand() * 50 - 25)})">${SHAPES[shape](r, color)}</g>`;
  }
  return svg;
}

export async function renderHolidayCard({ sharp, cfg, holiday, headline, seed = '0', outPath }) {
  const theme = THEMES[holiday.theme];
  if (!theme) throw new Error(`Unknown holiday theme ${holiday.theme}.`);
  const ink = '#172E4D', cream = '#FFF8EB';
  const layers = [];
  async function text(s, { top, height, width = 840, size, min = 22, color, center = true, left = 120 }) {
    for (let fontSize = size; fontSize >= min; fontSize -= 2) {
      const { data, info } = await sharp({ text: { text: `<span foreground="${color}">${xml(unbroken(clean(s)))}</span>`,
        font: `Quicksand Bold ${fontSize}`, fontfile: join(ROOT, 'assets/fonts/Quicksand.ttf'),
        width, align: center ? 'centre' : 'left', rgba: true, dpi: 72 } }).png().toBuffer({ resolveWithObject: true });
      if (info.height <= height && info.width <= width) {
        const layer = { input: data, left: center ? Math.round((W - info.width) / 2) : left, top: Math.round(top + (height - info.height) / 2) };
        layers.push(layer);
        return info;
      }
    }
    throw new Error('Holiday card text does not fit; shorten it before approval.');
  }
  const kicker = await text(holiday.kicker.toUpperCase(), { top: 55, height: 110, width: 760, size: 64, min: 34, color: theme.kicker });
  const greeting = [Math.round((W - kicker.width) / 2) - 30, 30, Math.round((W + kicker.width) / 2) + 30, 190];
  const line = clean(holiday.line || '');
  await text(headline, { top: 270, height: line ? 330 : 480, width: 800, size: 84, min: 40, color: ink });
  if (line) await text(line, { top: 660, height: 140, width: 780, size: 40, min: 24, color: theme.accent === '#1E7B3C' ? '#1E7B3C' : ink });
  const footer = cfg.business;
  await text(footer.name, { top: 976, height: 40, width: 840, size: 27, color: cream, center: false, left: 166 });
  await text(`${footer.website}  |  ${footer.phone}`, { top: 1024, height: 36, width: 840, size: 22, color: cream, center: false, left: 166 });
  layers.push(await logoLayer(sharp, { left: 54, top: 976, size: 90 }));
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <rect width="${W}" height="${H}" fill="${theme.field}"/>
    ${decorations(theme, seed, greeting)}
    <rect x="80" y="200" width="920" height="645" rx="40" fill="${cream}"/>
    <rect x="80" y="200" width="920" height="22" rx="11" fill="${theme.accent}"/>
    ${line ? `<rect x="420" y="632" width="240" height="6" rx="3" fill="${theme.accent}" opacity="0.8"/>` : ''}
    <rect y="965" width="${W}" height="115" fill="${ink}"/>
  </svg>`);
  const buffer = await sharp(svg).composite(layers).jpeg({ quality: 92 }).toBuffer();
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, buffer);
  return outPath;
}
