// Befüllt die Original-Vorlage (xlsx) direkt auf XML-Ebene – Formatierung, Formeln,
// ausgeblendete Blätter und Druckbereich bleiben unverändert erhalten.
import { toUTC } from './calc.js';

const COLS = ['C', 'D', 'E', 'F', 'G', 'H', 'I'];
const SHEET = 'xl/worksheets/sheet1.xml';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colNum = (ref) => { const c = ref.match(/^[A-Z]+/)[0]; let n = 0; for (const ch of c) n = n * 26 + ch.charCodeAt(0) - 64; return n; };
const excelSerial = (iso) => Math.round((toUTC(iso) - Date.UTC(1899, 11, 30)) / 86400000);

function setCell(xml, ref, value) {
  const re = new RegExp(`<c r="${ref}"((?:\\s+[\\w:]+="[^"]*")*)\\s*(?:/>|>([\\s\\S]*?)</c>)`);
  const m = xml.match(re);
  let attrs = m ? m[1].replace(/\s+t="[^"]*"/, '') : '';
  let cell;
  if (value === null || value === undefined || value === '') cell = `<c r="${ref}"${attrs}/>`;
  else if (typeof value === 'number') cell = `<c r="${ref}"${attrs}><v>${value}</v></c>`;
  else cell = `<c r="${ref}"${attrs} t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
  if (m) return xml.replace(re, cell);
  if (value === null || value === undefined || value === '') return xml;
  // Zelle existiert nicht: in die Zeile einsortieren
  const row = ref.match(/\d+$/)[0];
  const rowRe = new RegExp(`(<row r="${row}"[^>]*?)(/>|>([\\s\\S]*?)</row>)`);
  const rm = xml.match(rowRe);
  if (!rm) throw new Error('Zeile fehlt in Vorlage: ' + row);
  let inner = rm[3] || '';
  const cells = inner.match(/<c r="[A-Z]+\d+"[\s\S]*?(?:\/>|<\/c>)/g) || [];
  const n = colNum(ref);
  let pos = inner.length;
  for (const c of cells) { const r = c.match(/r="([A-Z]+)\d+"/)[1]; if (colNum(r) > n) { pos = inner.indexOf(c); break; } }
  inner = inner.slice(0, pos) + cell + inner.slice(pos);
  return xml.replace(rowRe, `${rm[1]}>${inner}</row>`);
}

// Zellen, die bei jedem Export geleert werden (Eingabefelder der Vorlage)
const CLEAR = [
  'B4', 'D11', 'E11',
  ...['15', '16', '18', '23', '27', '28', '29', '30'].flatMap((r) => COLS.map((c) => c + r)),
  'A35', 'C35', 'E35', 'A36', 'C36', 'E36',
  'A42', 'B42', 'A43', 'B43', ...COLS.map((c) => c + '42'), ...COLS.map((c) => c + '43'),
  'A49', 'E49',
];

// Land/Ort, das die Vorlage nicht kennt, in die Blätter „Daten“ und „Pauschalen“ der erzeugten Datei eintragen,
// damit die SVERWEIS-Formeln rechnen (Originalvorlage bleibt unverändert)
async function sheetPath(zip, name) {
  const wb = await zip.file('xl/workbook.xml').async('string'); const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const m = wb.match(new RegExp(`<sheet [^>]*name="${name}"[^>]*r:id="([^"]+)"`)); if (!m) return null;
  const t = rels.match(new RegExp(`Id="${m[1]}"[^>]*Target="([^"]+)"`)) || rels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${m[1]}"`));
  return t ? 'xl/' + t[1].replace(/^\/?xl\//, '') : null;
}
function lastRow(xml) { let n = 0; for (const m of xml.matchAll(/<row r="(\d+)"/g)) n = Math.max(n, +m[1]); return n; }
function hasLand(xml, ss, land) {
  for (const m of xml.matchAll(/<c r="A\d+"((?:\s+[\w:]+="[^"]*")*)\s*>(?:<v>(\d+)<\/v>|<is><t[^>]*>([^<]*)<\/t><\/is>)<\/c>/g)) {
    const v = /t="s"/.test(m[1]) ? ss[+m[2]] : m[3];
    if (v !== undefined && v.trim() === land) return true;
  }
  return false;
}
function appendRow(xml, cells) {
  const r = lastRow(xml) + 1;
  const row = `<row r="${r}">${cells.map(([col, v]) => (typeof v === 'number' ? `<c r="${col}${r}"><v>${v}</v></c>` : `<c r="${col}${r}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`)).join('')}</row>`;
  xml = xml.replace('</sheetData>', row + '</sheetData>').replace(/<dimension ref="([A-Z]+\d+):([A-Z]+)\d+"\/>/, (a, s1, c2) => `<dimension ref="${s1}:${c2}${r}"/>`);
  return { xml, r };
}
async function ensureLand(zip, land, rate) {
  if (!land || !rate) return;
  const ssF = zip.file('xl/sharedStrings.xml');
  const ss = ssF ? [...(await ssF.async('string')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')) : [];
  const dP = await sheetPath(zip, 'Daten'); if (!dP) return;
  let d = await zip.file(dP).async('string');
  if (hasLand(d, ss, land)) return;
  d = appendRow(d, [['A', land], ['B', rate.b], ['C', rate.c], ['D', rate.u], ['E', 0]]).xml; zip.file(dP, d);
  const pP = await sheetPath(zip, 'Pauschalen');
  if (pP) {
    let px = await zip.file(pP).async('string');
    if (!hasLand(px, ss, land)) {
      const res = appendRow(px, [['A', land], ['B', rate.b], ['C', rate.c], ['D', rate.u], ['E', 0]]); px = res.xml; zip.file(pP, px);
      // Tabelle „Pauschalen“ und Auswahlliste in I8 mitziehen
      const relF = zip.file(pP.replace('worksheets/', 'worksheets/_rels/') + '.rels');
      if (relF) for (const m of (await relF.async('string')).matchAll(/Target="\.\.\/tables\/([^"]+)"/g)) {
        const tp = 'xl/tables/' + m[1]; let t = await zip.file(tp).async('string');
        t = t.replace(/ ref="([A-Z]+\d+):([A-Z]+)\d+"/g, (a, s1, c2) => ` ref="${s1}:${c2}${res.r}"`); zip.file(tp, t);
      }
      let s1 = await zip.file(SHEET).async('string');
      s1 = s1.replace(/Pauschalen!\$A\$2:\$A\$\d+/g, `Pauschalen!$A$2:$A$${res.r}`); zip.file(SHEET, s1);
    }
  }
}

export async function buildXlsx(templateBuf, sheet, landRate) {
  const zip = await JSZip.loadAsync(templateBuf);
  await ensureLand(zip, sheet.land, landRate);
  let xml = await zip.file(SHEET).async('string');
  for (const ref of CLEAR) xml = setCell(xml, ref, null);

  const set = (ref, v) => { xml = setCell(xml, ref, v); };
  set('B4', sheet.mitarbeiter || null);
  set('I6', excelSerial(sheet.monday));
  set('I8', sheet.land);
  if (sheet.vorschuss.bank) set('D11', sheet.vorschuss.bank);
  if (sheet.vorschuss.kasse) set('E11', sheet.vorschuss.kasse);

  sheet.days.forEach((d, i) => {
    const c = COLS[i];
    if (d.inTrip) {
      set(c + '15', d.von);
      set(c + '16', d.bis);
      if (d.x) set(c + '18', 'x');
      if (d.abzug) set(c + '23', d.abzug);
    }
    const e = sheet.einkauf;
    if (e.baustelle[i]) set(c + '27', e.baustelle[i]);
    if (e.firma[i]) set(c + '28', e.firma[i]);
    if (e.bewirtung[i]) set(c + '29', e.bewirtung[i]);
    if (e.sonstige[i]) set(c + '30', e.sonstige[i]);
  });

  if (sheet.hotel.name) set('A35', sheet.hotel.name);
  if (sheet.hotel.ausgelegt) set('C35', sheet.hotel.ausgelegt);
  if (sheet.hotel.anzahl) set('E35', sheet.hotel.anzahl);

  sheet.fahrzeuge.slice(0, 2).forEach((f, j) => {
    const r = 42 + j;
    if (f.kennzeichen) set('A' + r, f.kennzeichen);
    if (f.kmStand) set('B' + r, String(f.kmStand));
    f.tanken.forEach((v, i) => { if (v) set(COLS[i] + r, v); });
  });

  if (sheet.kmp.kennzeichen) set('A49', sheet.kmp.kennzeichen);
  if (sheet.kmp.km) set('E49', sheet.kmp.km);

  // zwischengespeicherte Formelergebnisse entfernen -> Excel rechnet beim Öffnen neu
  xml = xml.replace(/<c r="([A-Z]+\d+)"((?:\s+[\w:]+="[^"]*")*)>(<f[^>]*\/>|<f[^>]*>[\s\S]*?<\/f>)<v>[\s\S]*?<\/v><\/c>/g,
    (all, r, attrs, f) => `<c r="${r}"${attrs.replace(/\s+t="[^"]*"/, '')}>${f}</c>`);
  // Ansicht oben links beginnen
  xml = xml.replace(/ topLeftCell="[A-Z]+\d+"/, '').replace(/<selection [^>]*\/>/, '<selection activeCell="B4" sqref="B4"/>');
  // Firmenname in Texten der Vorlage einsetzen (Titel, Einkauf, Formel "an … zu zahlen")
  // Firmenbezeichnung der Vorlage aus dem Titel „Reisekostenabrechnung <Name>“ ermitteln und überall ersetzen
  const firma = (sheet.firma || 'Firma').trim();
  const ssF = zip.file('xl/sharedStrings.xml');
  let ssx = ssF ? await ssF.async('string') : '';
  const tok = (ssx.match(/<t[^>]*>Reisekostenabrechnung ([^<]+)<\/t>/) || [])[1]?.trim();
  if (tok && tok !== firma) {
    const re = new RegExp(`(^|[^\\wÄÖÜäöüß])${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\wÄÖÜäöüß])`, 'g');
    xml = xml.replace(/<f>[^<]*<\/f>/g, (f) => f.replace(re, (m0, p1) => p1 + esc(firma.replace(/"/g, '""'))));
    ssx = ssx.replace(/(<t[^>]*>)([^<]*)(<\/t>)/g, (m, a, t, b) => a + t.replace(re, (m0, p1) => p1 + esc(firma)) + b);
    zip.file('xl/sharedStrings.xml', ssx);
  }
  // Option „Vorschuss und Übertrag weglassen“: Zeilen 10, 11 und 52 ausblenden
  if (sheet.hideVorschuss) for (const r of [10, 11, 52]) xml = xml.replace(new RegExp(`<row r="${r}"((?:\\s+[\\w:]+="[^"]*")*)`), (m, a) => `<row r="${r}"${a.replace(/\s+hidden="[^"]*"/, '')} hidden="1"`);
  zip.file(SHEET, xml);

  let wb = await zip.file('xl/workbook.xml').async('string');
  wb = wb.replace(/<calcPr([^>]*?)\/>/, (a, attrs) => `<calcPr${attrs.replace(/\s*fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"/>`);
  zip.file('xl/workbook.xml', wb);
  // calcChain kann nach dem Entfernen der Werte inkonsistent sein -> entfernen
  if (zip.file('xl/calcChain.xml')) {
    zip.remove('xl/calcChain.xml');
    let ct = await zip.file('[Content_Types].xml').async('string');
    ct = ct.replace(/<Override PartName="\/xl\/calcChain\.xml"[^>]*\/>/, '');
    zip.file('[Content_Types].xml', ct);
    let rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
    rels = rels.replace(/<Relationship [^>]*Target="calcChain\.xml"[^>]*\/>/, '');
    zip.file('xl/_rels/workbook.xml.rels', rels);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// Länder und Pauschalen direkt aus der Vorlage lesen (Blätter "Daten" und "Pauschalen")
export async function readRates(templateBuf) {
  const zip = await JSZip.loadAsync(templateBuf);
  const wb = await zip.file('xl/workbook.xml').async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const ssF = zip.file('xl/sharedStrings.xml');
  const ss = ssF ? [...(await ssF.async('string')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')) : [];
  const unesc = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  async function sheet(name) {
    const m = wb.match(new RegExp(`<sheet [^>]*name="${name}"[^>]*r:id="([^"]+)"`)); if (!m) return null;
    const t = rels.match(new RegExp(`Id="${m[1]}"[^>]*Target="([^"]+)"`)) || rels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${m[1]}"`));
    const f = zip.file('xl/' + t[1].replace(/^\/?xl\//, '')); if (!f) return null;
    const xml = await f.async('string'); const rows = {};
    for (const c of xml.matchAll(/<c r="([A-Z]+)(\d+)"((?:\s+[\w:]+="[^"]*")*)\s*(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const [, col, row, attrs, inner = ''] = c; const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? inner.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1];
      if (v === undefined) continue;
      const val = /t="s"/.test(attrs) ? ss[+v] : /t="(str|inlineStr)"/.test(attrs) ? v : Number(v);
      (rows[row] = rows[row] || {})[col] = typeof val === 'string' ? unesc(val).trim() : val;
    }
    return rows;
  }
  const daten = await sheet('Daten'); const pausch = await sheet('Pauschalen');
  if (!daten) return null;
  const g24 = {}; const order = [];
  if (pausch) for (const r of Object.values(pausch)) if (typeof r.A === 'string' && typeof r.C === 'number') { g24[r.A] = r.C; order.push(r.A); }
  const out = {};
  const all = {};
  for (const r of Object.values(daten)) if (typeof r.A === 'string' && typeof r.B === 'number') all[r.A] = { b: r.B, c: Number(r.C) || 0, u: Number(r.D) || 0 };
  // Reihenfolge wie Auswahlliste der Vorlage (Pauschalen), danach weitere Einträge aus Daten
  const names = [...order.filter((n) => all[n]), ...Object.keys(all).filter((n) => !order.includes(n) && !/-(gesetzl|pausch)$/.test(n))];
  for (const n of names) out[n] = { ...all[n], g24: g24[n] ?? all[`${n}-gesetzl`]?.c ?? all[n].c };
  return Object.keys(out).length ? out : null;
}
