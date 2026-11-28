// PickCheck 3 minute pitch deck. Same look as the approved InfuSafe deck:
// dark green cover and close with a real photo, white slides between, Georgia headings, Arial body.
// Shapes named "aN|..." fade in, in order N (add_animations.py). Push at section starts (add_transitions.py).
// Every number on a slide comes from facts.json (checked against CONFUSION-RESULTS.md, brand.txt, sources.md).
// Speaker notes are read word for word from presentation/PickCheck_3min_script.md.
const fs = require('fs');
const path = require('path');
// Load every package from one place (this folder's node_modules, or NODE_PATH), so a stray
// react-dom higher up the disk never pairs with a different react.
const BASE = fs.existsSync(path.join(__dirname, 'node_modules')) || !process.env.NODE_PATH ? __dirname : path.dirname(process.env.NODE_PATH.split(':')[0]);
const need = (m) => require(require.resolve(m, { paths: [BASE] }));
const pptxgen = need('pptxgenjs');
const React = need('react');
const ReactDOMServer = need('react-dom/server');
const sharp = need('sharp');
const fa = need('react-icons/fa');
const { applyTheme } = require(path.join(process.env.PPTX_SKILL, 'scripts/apply_theme.js'));

const ROOT = path.resolve(__dirname, '../..');
const A = (f) => path.join(__dirname, 'assets', f);
const jpg = (f) => 'image/jpeg;base64,' + fs.readFileSync(A(f)).toString('base64');
const F = JSON.parse(fs.readFileSync(path.join(__dirname, 'facts.json'), 'utf8'));
const OUT = process.argv[2] || path.join(ROOT, 'presentation', 'PickCheck_3min_FINAL_with_notes.pptx');

const THEME = {
  name: 'PickCheck Clear',
  headFontFace: 'Georgia',
  bodyFontFace: 'Arial',
  colors: {
    dk1: '1B2430', lt1: 'FFFFFF', dk2: '0F4C47', lt2: 'F3F8F7',
    accent1: '0FA58F', accent2: 'F5A524', accent3: 'E5484D', accent4: 'E8604C', accent5: '6B7A88', accent6: 'DDF2EE',
    hlink: '0FA58F', folHlink: '0F4C47',
  },
};
const X = THEME.colors;
const PALE_RED = 'FDE7E3', PALE_AMBER = 'FFF3DD', DARK_RED = 'C93A3F', TRACK = 'EEF2F2';

// Notes: the script, section by section, exactly as written.
const SCRIPT = fs.readFileSync(path.join(ROOT, 'presentation', 'PickCheck_3min_script.md'), 'utf8');
const NOTES = SCRIPT.split(/^## /m).slice(1).map((s) => s.slice(s.indexOf('\n') + 1).trim());
if (NOTES.length !== 9) throw new Error('expected 9 script sections, found ' + NOTES.length);

async function icon(Comp, color) {
  const svg = ReactDOMServer.renderToStaticMarkup(React.createElement(Comp, { color: '#' + color, size: 256 }));
  return 'image/png;base64,' + (await sharp(Buffer.from(svg)).resize(256, 256).png().toBuffer()).toString('base64');
}

(async () => {
  const pres = new pptxgen();
  pres.layout = 'LAYOUT_WIDE';
  pres.title = 'PickCheck'; pres.author = 'Kushagra Chaudhary'; pres.subject = 'GenHacks Open 2026, Healthcare track';
  pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
  const C = pres.SchemeColor;

  pres.defineSlideMaster({ title: 'COVER', background: { color: X.dk2 }, objects: [] });
  pres.defineSlideMaster({
    title: 'CONTENT', background: { color: X.lt1 },
    objects: [
      { placeholder: { options: { name: 'title', type: 'title', x: 0.7, y: 0.78, w: 11.9, h: 0.8, fontSize: 32, bold: true, color: C.text1, fontFace: 'Georgia', align: 'left', valign: 'top', margin: 0 }, text: '' } },
      { text: { text: 'PickCheck', options: { x: 0.7, y: 7.0, w: 4, h: 0.3, fontSize: 11, bold: true, color: C.accent1, margin: 0 } } },
    ],
    slideNumber: { x: 12.1, y: 7.0, w: 0.5, h: 0.3, fontSize: 11, color: X.accent5, align: 'right' },
  });

  const content = (sec, eyebrow, title) => {
    const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: sec });
    s.addText(eyebrow, { x: 0.7, y: 0.42, w: 8, h: 0.3, fontSize: 12, bold: true, color: C.accent1, charSpacing: 3, margin: 0, isTextBox: true, objectName: 'eyebrow' });
    s.addText(title, { placeholder: 'title' });
    return s;
  };
  const shadow = () => ({ type: 'outer', color: '1B2430', opacity: 0.16, blur: 14, offset: 4, angle: 90 });
  const rrect = (s, x, y, w, h, fill, name, o = {}) =>
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: o.r || 0.2, fill: { color: fill }, line: { color: o.line || fill, width: o.line ? (o.lw || 1) : 0 }, shadow: o.shadow ? shadow() : undefined, objectName: name });
  const text = (s, t, x, y, w, h, name, o = {}) =>
    s.addText(t, { x, y, w, h, margin: 0, isTextBox: true, valign: 'top', objectName: name, ...o });
  const source = (s, t) => text(s, t, 0.7, 6.55, 11.9, 0.3, 'source', { fontSize: 10, color: C.accent5 });
  const bullets = (items) => items.map((t, i) => ({ text: t, options: { bullet: { indent: 20 }, breakLine: i < items.length - 1 } }));
  const blist = (s, items, x, y, w, h, name, size = 19) =>
    text(s, bullets(items), x, y, w, h, name, { fontSize: size, color: C.text1, paraSpaceAfter: 12 });
  const tag = (s, t, x, y, w, color, name, tcolor) => {
    rrect(s, x, y, w, 0.44, color, name + ' bg', { r: 0.22 });
    text(s, t, x, y, w, 0.44, name, { fontSize: 13, bold: true, color: tcolor || C.text2, align: 'center', valign: 'middle' });
  };
  const circleIcon = async (s, x, y, d, bg, Ic, name, fg = 'FFFFFF') => {
    s.addShape(pres.shapes.OVAL, { x, y, w: d, h: d, fill: { color: bg }, line: { color: bg, width: 0 }, objectName: name + ' circle' });
    s.addImage({ data: await icon(Ic, fg), x: x + d * 0.26, y: y + d * 0.26, w: d * 0.48, h: d * 0.48, objectName: name + ' icon', altText: name.split('|')[1] || name });
  };
  const arrow = (s, x1, y1, x2, y2, name, color) => s.addShape(pres.shapes.LINE, {
    x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 0.001, h: Math.abs(y2 - y1) || 0.001, flipV: y2 < y1,
    line: { color: color || X.accent5, width: 2.5, endArrowType: 'triangle' }, objectName: name,
  });

  // ============ 1. Cover ============
  pres.addSection({ title: 'Opening' });
  let s = pres.addSlide({ masterName: 'COVER', sectionTitle: 'Opening' });
  s.addImage({ data: jpg('photos/cover_cabinet.jpg'), x: 6.9, y: 0, w: 6.433, h: 7.5, sizing: { type: 'cover', w: 6.433, h: 7.5 }, objectName: 'a1|photo medicine drawers', altText: 'A health worker opening a drawer in a medicine cabinet' });
  text(s, 'GENHACKS 2026  ·  HEALTHCARE', 0.8, 1.25, 6.0, 0.35, 'a1|eyebrow', { fontSize: 12, bold: true, color: C.accent2, charSpacing: 2 });
  text(s, 'PickCheck', 0.8, 1.8, 5.9, 1.2, 'a1|title', { fontSize: 64, bold: true, color: C.background1, fontFace: 'Georgia' });
  text(s, 'The right drug, before the drawer opens', 0.8, 3.15, 5.9, 1.1, 'a2|tagline', { fontSize: 22, color: 'DDF2EE', fontFace: 'Georgia', italic: true });
  text(s, [
    { text: 'December 26, 2017. A nurse types two letters for Versed.', options: { fontSize: 17, color: C.background1, breakLine: true } },
    { text: 'PickCheck guards that moment: the override at the hospital medicine cabinet.', options: { fontSize: 13, color: 'DDF2EE' } },
  ], 0.8, 4.35, 5.6, 1.2, 'a3|what', { paraSpaceAfter: 6 });
  text(s, [
    { text: 'Kushagra Chaudhary', options: { bold: true, color: C.background1, breakLine: true } },
    { text: 'github.com/KushagraRishi/pickcheck', options: { color: C.accent2 } },
  ], 0.8, 5.75, 5.6, 0.8, 'a3|presenter', { fontSize: 15 });

  // ============ 3. The real case ============
  pres.addSection({ title: 'The problem' });
  s = content('The problem', 'VANDERBILT  ·  ' + F.caseYear, 'Two letters. The wrong drug.');
  rrect(s, 0.7, 1.95, 5.6, 2.75, 'E9F0EF', 'a1|screenshot frame', { r: 0.25, shadow: true });
  s.addImage({ path: A('screens/case_search_crop.png'), x: 0.85, y: 2.1, w: 5.3, h: 5.3 * 325 / 715, objectName: 'a1|app screenshot ve search', altText: 'PickCheck app: typing ve lists vecuronium first' });
  text(s, 'Replayed in the PickCheck app, set up like that cabinet', 0.7, 4.8, 5.6, 0.25, 'a2|screenshot caption', { fontSize: 11, color: C.accent5, italic: true });
  const caseCard = (k, y, fill, bar, label, drug, what) => {
    rrect(s, 6.6, y, 6.0, 1.4, fill, `a${k}|${label} card`);
    s.addShape(pres.shapes.RECTANGLE, { x: 6.6, y: y + 0.22, w: 0.1, h: 0.96, fill: { color: bar }, line: { color: bar, width: 0 }, objectName: `a${k}|${label} bar` });
    text(s, [
      { text: label.toUpperCase(), options: { fontSize: 13, bold: true, color: bar, charSpacing: 3, breakLine: true } },
      { text: drug, options: { fontSize: 26, bold: true, color: k === 3 ? DARK_RED : X.dk2, fontFace: 'Georgia', breakLine: true } },
      { text: what, options: { fontSize: 16, color: X.dk1 } },
    ], 7.0, y + 0.1, 5.4, 1.2, `a${k}|${label} text`, { valign: 'middle', paraSpaceAfter: 2 });
  };
  caseCard(1, 1.95, X.accent6, X.accent1, 'Planned', 'Versed (midazolam)', 'To calm her before a scan');
  caseCard(3, 3.5, PALE_RED, X.accent3, 'Pulled', 'vecuronium', 'A paralytic. It stops breathing.');
  rrect(s, 6.6, 5.0, 6.0, 0.45, PALE_AMBER, 'a3|generic note box', { r: 0.14 });
  text(s, 'The cabinet listed generic names only. She could not find Versed.', 6.8, 5.0, 5.7, 0.45, 'a3|generic note', { fontSize: 14, color: X.dk1, valign: 'middle' });
  rrect(s, 0.7, 5.7, 11.9, 0.7, PALE_RED, 'a4|death strip');
  text(s, `Charlene Murphey, ${F.patientAge}, died on ${F.deathDate}.`, 1.0, 5.7, 11.4, 0.7, 'a4|death text', { fontSize: 19, bold: true, color: DARK_RED, valign: 'middle' });
  source(s, 'Sources: ISMP (2019); CMS report via ECRI (2019) and WCPO (2018); NPR and KFF Health News (2022)');

  // ============ 2. Two ways to open the drawer ============
  s = content('The problem', 'THE PROBLEM', "The override skips the pharmacist's check");
  const path2 = (k, x, color, dark, fill, img, head, lines) => {
    rrect(s, x, 1.8, 5.85, 4.6, fill, `a${k}|path card ${k}`, { r: 0.22 });
    s.addImage({ path: img, x: x + 0.2, y: 2.0, w: 5.45, h: 2.35, sizing: { type: 'cover', w: 5.45, h: 2.35 }, objectName: `a${k}|real footage ${k}`, altText: head });
    s.addShape(pres.shapes.RECTANGLE, { x: x + 0.2, y: 4.62, w: 0.09, h: 1.55, fill: { color }, line: { color, width: 0 }, objectName: `a${k}|bar ${k}` });
    text(s, head, x + 0.5, 4.58, 5.1, 0.5, `a${k}|path head ${k}`, { fontSize: 22, bold: true, color: dark, fontFace: 'Georgia', valign: 'middle' });
    text(s, bullets(lines), x + 0.5, 5.2, 5.1, 1.1, `a${k}|path bullets ${k}`, { fontSize: 16, color: C.text1, paraSpaceAfter: 6 });
  };
  path2(1, 0.7, X.accent1, X.dk2, X.accent6, path.join(ROOT, 'animations/footage/01b-shelf-pexels-6129594.jpg'), 'Profile: the normal path', ['A pharmacist checks the order', "The nurse sees only this patient's drugs"]);
  path2(2, 6.75, X.accent3, DARK_RED, PALE_RED, A('loops/search.gif'), 'Override: the urgent path', ['Opens a much bigger list, by first letters', "Skips the pharmacist's check"]);

  // ============ 4. The numbers ============
  s = content('The problem', 'THE NUMBERS', 'Two letters hide the right drug for most brands');
  const stat = (k, x, big, color, cap) => {
    rrect(s, x, 1.95, 3.7, 3.75, X.lt2, `a${k}|stat card`);
    text(s, big, x + 0.3, 2.35, 3.3, 1.1, `a${k}|stat ${big}`, { fontSize: 46, bold: true, color, fontFace: 'Georgia', valign: 'middle', fit: 'none' });
    s.addShape(pres.shapes.RECTANGLE, { x: x + 0.3, y: 3.65, w: 0.8, h: 0.06, fill: { color }, line: { color, width: 0 }, objectName: `a${k}|stat rule` });
    text(s, cap, x + 0.3, 3.95, 3.1, 1.6, `a${k}|stat caption`, { fontSize: 18, color: C.text1 });
  };
  stat(1, 0.7, F.fdaReportsPerYear, X.accent3, 'medication error reports FDA gets each year');
  stat(2, 4.8, F.ismpLetters, X.accent1, 'asked by safety experts since 2019');
  stat(3, 8.9, F.brandMissed, X.accent3, [{ text: `of ${F.brandTotal} brand names: `, options: { bold: true } }, { text: 'two letters do not show the right drug, on a cabinet that lists generic names only', options: {} }]);
  source(s, 'Sources: FDA; ISMP; our measurement on FDA\'s drug list (code/logs/brand.txt)');

  // ============ 6. The solution ============
  pres.addSection({ title: 'The solution' });
  s = content('The solution', 'OUR SOLUTION', 'PickCheck guards the override three ways');
  const inBox = async (k, y, label, Ic, name) => {
    rrect(s, 0.7, y, 3.0, 1.1, X.lt2, `a1|input ${name} box`, { line: 'D5E3E0', shadow: true });
    await circleIcon(s, 0.95, y + 0.27, 0.56, X.accent5, Ic, `a1|input ${name}`);
    text(s, label, 1.7, y, 1.9, 1.1, `a1|input ${name} text`, { fontSize: 17, bold: true, color: X.dk1, fontFace: 'Georgia', valign: 'middle' });
  };
  await inBox(1, 1.95, 'What was typed', fa.FaKeyboard, 'typed');
  await inBox(1, 3.25, "The patient's orders", fa.FaClipboardList, 'orders');
  await inBox(1, 4.55, "The vial's barcode", fa.FaBarcode, 'barcode');
  rrect(s, 4.5, 1.8, 4.4, 4.0, X.dk2, 'a2|pickcheck box', { shadow: true, r: 0.22 });
  text(s, 'PickCheck', 4.8, 1.95, 3.8, 0.6, 'a2|pickcheck title', { fontSize: 26, bold: true, color: C.background1, fontFace: 'Georgia', valign: 'middle' });
  const checks = ['Knows brands and orders', 'Scores every name with a trained model', 'Scans the vial'];
  checks.forEach((t, i) => {
    const y = 2.8 + i * 0.95;
    rrect(s, 4.8, y, 3.8, 0.8, '1A615B', `a${3 + i}|check ${i + 1} row`, { r: 0.16 });
    s.addShape(pres.shapes.OVAL, { x: 4.95, y: y + 0.15, w: 0.5, h: 0.5, fill: { color: X.accent1 }, line: { color: X.accent1, width: 0 }, objectName: `a${3 + i}|check ${i + 1} circle` });
    text(s, String(i + 1), 4.95, y + 0.15, 0.5, 0.5, `a${3 + i}|check ${i + 1} number`, { fontSize: 16, bold: true, color: C.background1, align: 'center', valign: 'middle' });
    text(s, t, 5.6, y, 2.9, 0.8, `a${3 + i}|check ${i + 1} text`, { fontSize: 15, bold: true, color: C.background1, valign: 'middle' });
  });
  [2.5, 3.8, 5.1].forEach((y, i) => arrow(s, 3.7, y, 4.5, [3.0, 3.8, 4.6][i], `a2|arrow input ${i + 1}`));
  const outBox = async (k, y, fill, Ic, t, name, color) => {
    rrect(s, 9.9, y, 2.7, 1.5, fill, `a${k}|${name} box`, { shadow: true });
    await circleIcon(s, 10.05, y + 0.45, 0.6, color, Ic, `a${k}|${name}`);
    text(s, t, 10.8, y, 1.7, 1.5, `a${k}|${name} text`, { fontSize: 15, bold: true, color: color === X.accent3 ? DARK_RED : X.dk2, valign: 'middle' });
  };
  arrow(s, 8.9, 3.3, 9.9, 2.65, 'a6|arrow to stop', X.accent3);
  await outBox(6, 1.95, PALE_RED, fa.FaLock, 'Drawer stays locked, says why', 'outcome stop', X.accent3);
  arrow(s, 8.9, 4.3, 9.9, 4.95, 'a7|arrow to open', X.accent1);
  await outBox(7, 4.2, X.accent6, fa.FaCheck, 'Right drug: drawer opens', 'outcome open', X.accent1);
  rrect(s, 0.7, 6.0, 11.9, 0.75, X.accent6, 'a8|safety strip', { r: 0.375 });
  ['Rules make the final call, not the model', 'Override needs a reason and a second person', 'Every step is logged. Nothing leaves the browser.'].forEach((t2, i) => {
    const x = 0.95 + i * 4.0;
    if (i) text(s, '·', x - 0.25, 6.0, 0.3, 0.75, `a8|safety dot ${i}`, { fontSize: 30, bold: true, color: C.accent1, align: 'center', valign: 'middle' });
    text(s, t2, x + 0.2, 6.0, 3.3, 0.75, `a8|safety ${i + 1}`, { fontSize: 13, bold: true, color: X.dk2, align: 'center', valign: 'middle' });
  });

  // ============ 7. Live demo ============
  s = content('The solution', 'LIVE DEMO', 'It stops the wrong drug and says why');
  rrect(s, 0.6, 1.8, 7.6, 4.38, 'E9F0EF', 'a1|screenshot frame', { r: 0.25, shadow: true });
  const sh = 4.14, sw = sh * 1340 / 880;
  s.addImage({ path: A('screens/hard_stop_v2.png'), x: 0.6 + (7.6 - sw) / 2, y: 1.8 + (4.38 - sh) / 2, w: sw, h: sh, rounding: false, objectName: 'a1|app hard stop screenshot', altText: 'PickCheck hard stop for a paralytic' });
  blist(s, ['Versed finds midazolam', 'A paralytic gets a hard stop', 'The scan catches the wrong vial'], 8.65, 2.1, 3.95, 2.6, 'a2|demo bullets', 19);
  tag(s, 'Real app, real FDA data', 8.65, 4.85, 3.3, X.accent6, 'a3|real tag', X.dk2);
  text(s, 'Try it: pickcheck.vercel.app/try', 8.65, 5.4, 3.95, 0.3, 'a3|try line', { fontSize: 13, color: C.accent5 });

  // ============ 5. The gap ============
  pres.addSection({ title: 'Proof' });
  s = content('Proof', 'WHY A MODEL', "A list only knows yesterday's mistakes");
  text(s, `New name mix-up pairs reported to FDA in ${F.gapYears}`, 0.7, 1.85, 7, 0.4, 'a1|chart label', { fontSize: 16, bold: true, color: C.accent5 });
  const T = 0.7, GAP = 0.14, COLS = 7;
  for (let i = 0; i < F.gapTotal; i++) {
    const red = i < F.gapNoList;
    const c = i % COLS, r = Math.floor(i / COLS);
    rrect(s, 0.7 + c * (T + GAP), 2.4 + r * (T + GAP), T, T, red ? X.accent3 : X.accent1, `a${red ? 2 : 3}|tile ${i + 1} ${red ? 'on no list' : 'on a list'}`, { r: 0.14 });
  }
  text(s, `${F.gapNoList} of ${F.gapTotal}`, 7.7, 2.3, 4.9, 1.5, 'a4|big gap number', { fontSize: 80, bold: true, color: X.accent3, fontFace: 'Georgia', valign: 'middle', fit: 'none' });
  text(s, 'are on no expert list', 7.7, 3.85, 4.9, 0.5, 'a4|gap caption', { fontSize: 22, color: C.text1 });
  rrect(s, 7.7, 4.75, 0.34, 0.34, X.accent3, 'a4|legend red', { r: 0.08 });
  text(s, 'On no expert list', 8.2, 4.75, 4.2, 0.34, 'a4|legend red text', { fontSize: 16, color: C.text1, valign: 'middle' });
  rrect(s, 7.7, 5.3, 0.34, 0.34, X.accent1, 'a4|legend teal', { r: 0.08 });
  text(s, 'On a list', 8.2, 5.3, 4.2, 0.34, 'a4|legend teal text', { fontSize: 16, color: C.text1, valign: 'middle' });
  source(s, 'Source: FDA FAERS through openFDA, our count; FDA and ISMP name lists');

  // ============ 8. Results ============
  s = content('Proof', 'THE LOCKED TEST', 'Tested on mix-ups it had never seen');
  rrect(s, 0.7, 1.85, 6.0, 3.75, X.lt2, 'a1|left card');
  text(s, `The other drug in the top ten, for ${F.hitPairs} new mix-ups`, 1.0, 2.05, 5.5, 0.4, 'a1|compare label', { fontSize: 15, bold: true, color: C.accent5 });
  const BW = 3.0, bar = (k, y, label, n, color, tc) => {
    text(s, label, 1.0, y, 5.4, 0.36, `a${k}|row label ${k}`, { fontSize: 16, bold: true, color: C.text1 });
    rrect(s, 1.0, y + 0.45, BW, 0.6, TRACK === 'EEF2F2' ? 'E3EAEA' : TRACK, `a${k}|track ${k}`, { r: 0.14 });
    rrect(s, 1.0, y + 0.45, BW * n / F.hitPairs, 0.6, color, `a${k}|bar ${k}`, { r: 0.14 });
    text(s, `${n} of ${F.hitPairs}`, 4.2, y + 0.4, 2.4, 0.7, `a${k}|value ${k}`, { fontSize: 30, bold: true, color: tc, fontFace: 'Georgia', valign: 'middle' });
  };
  bar(2, 2.6, "PickCheck's model", F.hit10Model, X.accent1, X.accent1);
  bar(3, 4.0, 'Published spelling and sound method', F.hit10Baseline, X.accent5, X.accent5);
  text(s, `${F.checksPassed} of ${F.checksTotal} checks passed`, 7.2, 1.95, 5.4, 0.6, 'a4|scorecard title', { fontSize: 26, bold: true, color: X.dk2, fontFace: 'Georgia', valign: 'middle' });
  for (let i = 0; i < F.checksTotal; i++) {
    const ok = i < F.checksPassed;
    await circleIcon(s, 7.2 + i * 0.85, 2.85, 0.65, ok ? X.accent1 : X.accent3, ok ? fa.FaCheck : fa.FaTimes, `a4|check ${i + 1} ${ok ? 'passed' : 'missed'}`);
  }
  rrect(s, 7.2, 3.9, 5.4, 1.1, PALE_RED, 'a5|missed card');
  text(s, 'Main check missed: the lead was too small to be sure', 7.45, 3.9, 4.9, 1.1, 'a5|missed text', { fontSize: 17, bold: true, color: DARK_RED, valign: 'middle' });
  tag(s, 'Code locked in git before the data was downloaded', 0.7, 5.74, 6.0, X.accent6, 'a6|lock tag', X.dk2);
  text(s, `A trained ranking model  ·  a locked test  ·  ${F.appTests} app tests and ${F.modelTests} model tests  ·  every number checked by a script`, 0.7, 6.24, 11.9, 0.26, 'a7|engineering line', { fontSize: 11, color: C.accent5 });
  source(s, `Source: code/docs/CONFUSION-RESULTS.md (lock commit ${F.commit})`);

  // ============ 9. Close ============
  pres.addSection({ title: 'Closing' });
  s = pres.addSlide({ masterName: 'COVER', sectionTitle: 'Closing' });
  s.addImage({ data: jpg('photos/close_scanner.jpg'), x: 6.9, y: 0, w: 6.433, h: 7.5, sizing: { type: 'cover', w: 6.433, h: 7.5 }, objectName: 'a1|photo patient at the scanner', altText: 'A patient being readied for a scan' });
  text(s, 'WHAT COMES NEXT', 0.8, 0.95, 5.8, 0.35, 'a1|next eyebrow', { fontSize: 13, bold: true, color: C.accent2, charSpacing: 3 });
  text(s, [
    { text: 'Test with nurses', options: { bullet: true, breakLine: true } },
    { text: 'Connect to a real cabinet', options: { bullet: true } },
  ], 0.8, 1.5, 5.7, 1.3, 'a2|next list', { fontSize: 20, color: C.background1, paraSpaceAfter: 10 });
  text(s, 'Thank you', 0.8, 3.1, 5.8, 1.0, 'a3|thanks', { fontSize: 52, bold: true, color: C.background1, fontFace: 'Georgia' });
  text(s, [
    { text: 'PickCheck', options: { bold: true, color: C.background1, breakLine: true } },
    { text: 'The right drug, before the drawer opens.', options: { italic: true, color: 'DDF2EE' } },
  ], 0.8, 4.3, 5.8, 1.0, 'a3|line', { fontSize: 21, fontFace: 'Georgia', paraSpaceAfter: 4 });
  text(s, [
    { text: 'github.com/KushagraRishi/pickcheck', options: { color: C.accent2, breakLine: true, hyperlink: { url: 'https://github.com/KushagraRishi/pickcheck' } } },
    { text: 'Live: pickcheck.vercel.app', options: { color: C.accent2, hyperlink: { url: 'https://pickcheck.vercel.app' } } },
  ], 0.8, 5.7, 5.8, 0.9, 'a3|links', { fontSize: 16, paraSpaceAfter: 4 });

  pres._slides.forEach((sl, i) => sl.addNotes(NOTES[i]));
  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  const words = NOTES.reduce((n, t) => n + t.split(/\s+/).filter(Boolean).length, 0);
  console.log('wrote', OUT, '| notes words:', words);
})();
