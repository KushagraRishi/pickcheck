// Makes the still assets for the PickCheck deck: cropped photos, the rounded app screenshot,
// and the transparent overlays that make_loops.sh burns into the footage loops.
// Run: NODE_PATH=<InfuSafe deck>/node_modules node make_assets.js
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const FOOT = path.join(ROOT, 'animations/footage');
const OUT = path.join(__dirname, 'assets');
for (const d of ['photos', 'overlays', 'loops', 'screens']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

const W = 640, H = 360;
const svg = (body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="3" stdDeviation="5" flood-color="#1B2430" flood-opacity="0.28"/></filter></defs>
${body}</svg>`);
const png = (name, body) => sharp(svg(body)).png().toFile(path.join(OUT, 'overlays', name));

// Search card used on tile 1. "results" true shows the drugs that "ve" lists (from code/logs/gap.txt).
const searchCard = (typed, results) => {
  const x = 372, y = 22, w = 248;
  const rows = ['vecuronium', 'vedolizumab', 'velaglucerase alfa', 'veligrotug', 'velmanase alfa', 'vemurafenib', 'venetoclax'];
  let list = '';
  if (results) {
    rows.forEach((r, i) => {
      const ry = y + 70 + i * 30;
      const first = i === 0;
      list += `<rect x="${x + 12}" y="${ry}" width="${w - 24}" height="26" rx="6" fill="${first ? '#FDE7E3' : '#F3F6F6'}"/>
        <text x="${x + 24}" y="${ry + 18}" font-family="Arial" font-size="14" font-weight="${first ? 700 : 400}" fill="${first ? '#C93A3F' : '#1B2430'}">${r}</text>`;
    });
    list += `<text x="${x + w / 2}" y="${y + 70 + 7 * 30 + 18}" text-anchor="middle" font-family="Arial" font-size="13" font-weight="700" fill="#6B7A88">14 drugs match</text>`;
  }
  const h = results ? 70 + 7 * 30 + 32 : 64;
  return `<g filter="url(#sh)"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="#FFFFFF"/></g>
    <rect x="${x + 12}" y="${y + 12}" width="${w - 24}" height="40" rx="10" fill="#F3F8F7" stroke="#0FA58F" stroke-width="2"/>
    <circle cx="${x + 32}" cy="${y + 30}" r="7" fill="none" stroke="#6B7A88" stroke-width="2.2"/><line x1="${x + 37}" y1="${y + 35}" x2="${x + 42}" y2="${y + 40}" stroke="#6B7A88" stroke-width="2.2" stroke-linecap="round"/>
    <text x="${x + 52}" y="${y + 39}" font-family="Arial" font-size="24" font-weight="700" fill="#1B2430" letter-spacing="2">${typed}</text>
    <rect x="${x + 54 + typed.length * 19}" y="${y + 20}" width="2.5" height="24" fill="#0FA58F"/>
    ${list}`;
};

// Look-alike label: tall man letters in bold red, the rest regular.
const label = (x, y, parts) => {
  const tsp = parts.map(([t, big]) => `<tspan font-weight="${big ? 700 : 400}" fill="${big ? '#C93A3F' : '#1B2430'}">${t}</tspan>`).join('');
  return `<g filter="url(#sh)"><rect x="${x}" y="${y}" width="232" height="54" rx="12" fill="#FFFFFF"/></g>
    <rect x="${x}" y="${y}" width="8" height="54" rx="4" fill="#F5A524"/>
    <text x="${x + 116}" y="${y + 36}" text-anchor="middle" font-family="Arial" font-size="26">${tsp}</text>`;
};
const pill = (x, y, w, text, fill, color) => `<g filter="url(#sh)"><rect x="${x}" y="${y}" width="${w}" height="34" rx="17" fill="${fill}"/></g>
  <text x="${x + w / 2}" y="${y + 23}" text-anchor="middle" font-family="Arial" font-size="16" font-weight="700" fill="${color}">${text}</text>`;

(async () => {
  // ---- overlays ----
  await png('search_v.png', searchCard('V', false));
  await png('search_ve.png', searchCard('VE', true));
  await png('lookalike_1.png', label(24, 236, [['hydr', 0], ['OXY', 1], ['zine', 0]]));
  await png('lookalike_2.png', label(24, 236, [['hydr', 0], ['OXY', 1], ['zine', 0]]) + label(276, 236, [['hydr', 0], ['ALA', 1], ['ZINE', 1]]) + pill(222, 192, 196, 'Names look alike', '#FFF3DD', '#8A5A00'));
  await png('override_1.png', `<g filter="url(#sh)"><rect x="24" y="24" width="190" height="52" rx="12" fill="#E5484D"/></g>
    <text x="119" y="58" text-anchor="middle" font-family="Arial" font-size="22" font-weight="700" fill="#FFFFFF" letter-spacing="2">OVERRIDE</text>`);
  await png('override_2.png', `<g filter="url(#sh)"><rect x="24" y="24" width="190" height="52" rx="12" fill="#C93A3F"/></g>
    <text x="119" y="58" text-anchor="middle" font-family="Arial" font-size="22" font-weight="700" fill="#FFFFFF" letter-spacing="2">OVERRIDE</text>
    ${pill(24, 88, 250, 'Pharmacist check skipped', '#FFFFFF', '#C93A3F')}`);

  // ---- photos (portrait crops for the half-slide photo on cover and close) ----
  const portrait = async (src, left, out) => {
    const m = await sharp(src).metadata();
    const w = Math.round(m.height * 6.433 / 7.5);
    await sharp(src).extract({ left, top: 0, width: w, height: m.height }).resize({ height: 1500 }).jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(OUT, 'photos', out));
  };
  await portrait(path.join(FOOT, '01-cabinet-pexels-9574350.jpg'), 520, 'cover_cabinet.jpg');
  await portrait(path.join(FOOT, '05-scanner-pexels-15277947.jpg'), 820, 'close_scanner.jpg');
  await portrait(path.join(FOOT, '06-corridor-pexels-29948395.jpg'), 990, 'close_corridor.jpg');

  // ---- app screenshot: crop the empty edges, round the corners ----
  const shot = path.join(ROOT, 'submission/screens/pickcheck-stop-1440.png');
  const cw = 1210, ch = 660, r = 28;
  const mask = Buffer.from(`<svg width="${cw}" height="${ch}"><rect width="${cw}" height="${ch}" rx="${r}" fill="#fff"/></svg>`);
  await sharp(shot).extract({ left: 115, top: 0, width: cw, height: ch })
    .composite([{ input: mask, blend: 'dest-in' }]).png().toFile(path.join(OUT, 'screens', 'stop_card.png'));
  console.log('assets done');
})();
