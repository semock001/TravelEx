// PDF-Ausgabe: Abrechnungsblatt im Layout der Excel-Vorlage + Belege
import { fmtDate, KATEGORIEN, r2 } from './calc.js';

const A4 = [595.28, 841.89];
const GRAY = 0.85;

// Spaltenbreiten (Excel-Pixel) und Zeilenhöhen (pt) aus der Vorlage; Spalte J ist ausgeblendet
const COLW = { A: 76.5, B: 105.3, C: 40.8, D: 40.8, E: 40.8, F: 40.8, G: 40.8, H: 40.8, I: 43.1, K: 82 };
const COLS = Object.keys(COLW);
const ROWH = { 2: 26.25, 3: 6.75, 4: 15.75, 5: 15.75, 6: 15.75, 7: 15.75, 8: 15.75, 9: 15.75, 10: 15, 11: 16.5, 12: 15.75, 13: 15.75, 14: 15.75, 15: 15.75, 16: 15.75, 18: 15.75, 20: 16.5, 21: 12.95, 22: 12.95, 23: 16.5, 24: 16.5, 25: 6, 26: 15.75, 27: 15, 28: 15, 29: 15.75, 30: 16.5, 31: 16.5, 32: 6, 33: 47.25, 34: 15.75, 35: 15, 36: 15, 38: 16.5, 39: 6.75, 40: 15.75, 41: 15.75, 42: 15, 43: 15.75, 45: 16.5, 46: 6.75, 47: 15.75, 48: 15.75, 49: 15.75, 50: 16.5, 51: 7.5, 52: 15.75, 53: 15.75, 54: 15, 55: 15, 56: 15.75, 57: 16.5 };
const DAYCOLS = ['C', 'D', 'E', 'F', 'G', 'H', 'I'];
const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

const num = (v) => (v ? v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
const eur = (v) => (r2(v || 0) === 0 ? '-   €' : num(v) + ' €');
const eur0 = (v) => (v || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const time = (f) => { if (f === null || f === undefined) return ''; if (f >= 0.99999) return '24:00'; const m = Math.round(f * 1440); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };

function drawSheet(page, fonts, s) {
  const { rgb } = PDFLib;
  const totalW = COLS.reduce((a, c) => a + COLW[c] * 0.75, 0);
  const rows = Object.keys(ROWH).map(Number).filter((r) => !(s.hideVorschuss && (r === 10 || r === 11 || r === 52)));
  const totalH = rows.reduce((a, r) => a + ROWH[r], 0);
  const sc = Math.min((A4[0] - 90) / totalW, (A4[1] - 60) / totalH);
  const left = (A4[0] - totalW * sc) / 2;
  const top = A4[1] - 30;
  const X = {}; let x = left; for (const c of COLS) { X[c] = x; x += COLW[c] * 0.75 * sc; } X._end = x;
  const Y = {}; let y = top; for (const r of rows) { Y[r] = y; y -= ROWH[r] * sc; } Y._end = y;
  const nextCol = (c) => COLS[COLS.indexOf(c) + 1] || '_end';
  const nextRow = (r) => rows[rows.indexOf(r) + 1] ?? '_end';
  const box = (c1, r1, c2 = c1, r2_ = r1) => ({ x: X[c1], y: Y[nextRow(r2_)], w: X[nextCol(c2)] - X[c1], h: Y[r1] - Y[nextRow(r2_)] });
  const black = rgb(0, 0, 0);

  const fill = (c1, r1, c2, r2_, g = GRAY) => { const b = box(c1, r1, c2, r2_); page.drawRectangle({ x: b.x, y: b.y, width: b.w, height: b.h, color: rgb(g, g, g) }); };
  const rect = (c1, r1, c2 = c1, r2_ = r1, lw = 0.5) => { const b = box(c1, r1, c2, r2_); page.drawRectangle({ x: b.x, y: b.y, width: b.w, height: b.h, borderColor: black, borderWidth: lw * sc }); };
  const hl = (c1, c2, yy, lw = 0.5) => page.drawLine({ start: { x: X[c1], y: yy }, end: { x: X[nextCol(c2)], y: yy }, thickness: lw * sc, color: black });
  const grid = (c1, r1, c2, r2_, lw = 0.5) => {
    const cs = COLS.slice(COLS.indexOf(c1), COLS.indexOf(c2) + 1); const rs = rows.slice(rows.indexOf(r1), rows.indexOf(r2_) + 1);
    for (const c of cs) for (const r of rs) rect(c, r, c, r, lw);
  };
  const text = (c1, c2, r, str, o = {}) => {
    if (str === null || str === undefined || str === '') return;
    str = String(str);
    const f = o.bold ? fonts.bold : fonts.reg; let size = (o.size || 10) * sc;
    const b = box(c1, r, c2, o.r2 || r);
    let w = f.widthOfTextAtSize(str, size);
    while (w > b.w - 3 && size > 4) { size -= 0.3; w = f.widthOfTextAtSize(str, size); }
    const pad = 2 * sc;
    const tx = o.align === 'right' ? b.x + b.w - w - pad : o.align === 'center' ? b.x + (b.w - w) / 2 : b.x + pad;
    const ty = o.valign === 'top' ? b.y + b.h - size - pad : o.valign === 'middle' ? b.y + (b.h - size * 0.7) / 2 : b.y + 3 * sc;
    page.drawText(str, { x: tx, y: ty, size, font: f, color: o.color ? rgb(...o.color) : black });
  };
  const MUTED = [0.55, 0.55, 0.55]; const RED = [0.9, 0, 0];

  // Kopf
  text('A', 'K', 2, `Reisekostenabrechnung ${s.firma || 'Firma'}`, { bold: true, size: 17, align: 'center', valign: 'middle' });
  text('A', 'A', 4, 'Mitarbeiter:', { bold: true, size: 10.5 }); rect('B', 4, 'G', 4);
  text('B', 'G', 4, s.mitarbeiter, { bold: true, size: 10.5, align: 'center' });
  text('H', 'H', 4, 'KW:', { bold: true, size: 10.5, align: 'right' });
  fill('I', 4, 'I', 4); rect('I', 4); text('I', 'I', 4, String(s.kw), { bold: true, size: 10.5 });
  text('I', 'K', 5, 'Datum Montag', { size: 10.5, align: 'center' });
  rect('I', 6, 'K', 6); text('I', 'K', 6, fmtDate(s.monday), { bold: true, size: 10.5, align: 'center' });
  text('I', 'K', 7, 'Länderkennzeichen', { size: 10.5, align: 'center' });
  rect('I', 8, 'K', 8); text('I', 'K', 8, s.land, { bold: true, size: 10.5, align: 'center' });
  if (s.tripName || s.nach) text('A', 'G', 6, [s.tripName, s.nach && s.nach !== s.tripName ? s.nach : ''].filter(Boolean).join(' – '), { size: 9, color: MUTED });

  // Vorschuss
  hl('A', 'K', Y[12]);
  if (!s.hideVorschuss) {
  hl('A', 'K', Y[10]);
  rect('D', 10); rect('E', 10); rect('D', 11); rect('E', 11);
  text('D', 'D', 10, 'Bank', { size: 8.5, align: 'center' }); text('E', 'E', 10, 'Kasse', { size: 8.5, align: 'center' });
  text('A', 'C', 11, 'ERHALTENER', { bold: true, size: 10.5 });
  const wErh = fonts.bold.widthOfTextAtSize('ERHALTENER ', 10.5 * sc);
  page.drawText('VORSCHUSS', { x: X.A + 2 * sc + wErh, y: Y[12] + 3 * sc, size: 10.5 * sc, font: fonts.bold, color: rgb(...RED) });
  text('D', 'D', 11, num(s.vorschuss.bank), { size: 8.5, align: 'right' }); text('E', 'E', 11, num(s.vorschuss.kasse), { size: 8.5, align: 'right' });
  fill('K', 11, 'K', 11); rect('K', 10, 'K', 11); text('K', 'K', 11, eur(s.totals.vorschuss), { size: 10, align: 'right' });
  }

  // Spesen
  hl('A', 'K', Y[13], 1.2);
  text('A', 'B', 14, 'Spesen', { bold: true, size: 11 });
  s.days.forEach((d, i) => { const c = DAYCOLS[i]; text(c, c, 13, WD[i], { bold: true, size: 10.5 }); text(c, c, 14, fmtDate(d.date, false), { bold: true, size: 7 }); });
  grid('C', 13, 'I', 16); grid('C', 18, 'I', 18); grid('C', 20, 'I', 23);
  text('K', 'K', 13, 'Spesen/', { bold: true, size: 10.5, align: 'center' }); text('K', 'K', 14, 'Person', { bold: true, size: 10.5, align: 'center' });
  rect('K', 13, 'K', 14);
  fill('K', 15, 'K', 18); fill('C', 20, 'I', 22);
  ['15', '16', '18', '20', '21', '22', '23'].forEach((r) => { hl('A', 'B', Y[nextRow(+r)]); rect('K', +r); });
  text('A', 'B', 15, 'bei 24 Std. (0:00 eingeben)', { bold: true, size: 7 }); text('B', 'B', 15, 'von', { bold: true, size: 10, align: 'right' });
  text('A', 'B', 16, 'bei 24 Std. (24:00 eingeben)', { bold: true, size: 7 }); text('B', 'B', 16, 'bis', { bold: true, size: 10, align: 'right' });
  page.drawText('x', { x: X.A + 2 * sc, y: Y[20] + 3 * sc, size: 9 * sc, font: fonts.bold, color: rgb(...RED) });
  text('A', 'B', 18, '   setzen bei An- / Abreise / <24Std.', { bold: true, size: 8.5 });
  text('A', 'B', 20, 'Spesen', { bold: true, size: 11, align: 'right' });
  text('A', 'B', 21, 'davon gesetzlicher Anteil', { size: 7, align: 'right', color: MUTED });
  text('A', 'B', 22, 'davon pauschalversteuerter Anteil', { size: 7, align: 'right', color: MUTED });
  text('A', 'B', 23, 'Verpflegungsabzug', { bold: true, size: 11, align: 'right' });
  s.days.forEach((d, i) => {
    const c = DAYCOLS[i];
    if (d.inTrip) { text(c, c, 15, time(d.von), { size: 8.5, align: 'right' }); text(c, c, 16, time(d.bis), { size: 8.5, align: 'right' }); }
    if (d.x) text(c, c, 18, 'x', { size: 9, align: 'center' });
    if (d.spesen) text(c, c, 20, num(d.spesen), { size: 8.5, align: 'right' });
    if (d.gesetzl) text(c, c, 21, num(d.gesetzl), { size: 7, align: 'right', color: MUTED });
    if (d.pausch) text(c, c, 22, num(d.pausch), { size: 7, align: 'right', color: MUTED });
    if (d.abzug) text(c, c, 23, num(d.abzug), { size: 8.5, align: 'right' });
  });
  text('K', 'K', 20, eur(s.totals.spesen), { size: 10, align: 'right' });
  text('K', 'K', 21, eur(s.totals.gesetzl), { size: 7, align: 'right', color: MUTED });
  text('K', 'K', 22, eur(s.totals.pausch), { size: 7, align: 'right', color: MUTED });
  text('K', 'K', 23, eur(s.totals.abzug), { size: 10, align: 'right' });
  text('A', 'I', 24, 'Spesen gesamt:', { bold: true, size: 11, align: 'right' });
  rect('K', 24, 'K', 24, 1.2); text('K', 'K', 24, eur(s.totals.spesenGesamt), { bold: true, size: 10.5, align: 'right' });
  hl('A', 'K', Y[25], 1.2);

  // Einkauf / Belege
  hl('A', 'K', Y[26], 1.2);
  fill('C', 26, 'I', 26); fill('K', 26, 'K', 30);
  text('A', 'B', 26, 'Einkauf für:', { bold: true, size: 11 }); text('K', 'K', 26, 'Summe', { bold: true, size: 10.5, align: 'center' });
  grid('C', 27, 'I', 30); [26, 27, 28, 29, 30].forEach((r) => rect('K', r));
  [27, 28, 29, 30].forEach((r) => hl('A', 'B', Y[nextRow(r)]));
  text('A', 'B', 27, '- Baustelle (Verbleib auf Baustelle)', { size: 9.5 });
  text('A', 'B', 28, `- ${s.firma || 'Firma'} (Verbleib bei ${s.firma || 'Firma'})`, { size: 9.5 });
  text('A', 'B', 29, 'Bewirtungsbeleg', { bold: true, size: 11 });
  text('A', 'B', 30, 'sonstige Belege', { bold: true, size: 11 });
  const ek = [['baustelle', 27], ['firma', 28], ['bewirtung', 29], ['sonstige', 30]];
  for (const [k, r] of ek) {
    s.einkauf[k].forEach((v, i) => { if (v) text(DAYCOLS[i], DAYCOLS[i], r, num(v), { size: 8.5, align: 'right' }); });
    text('K', 'K', r, eur(s.totals[k]), { size: 10, align: 'right' });
  }
  text('A', 'I', 31, 'sonst. Belege gesamt:', { bold: true, size: 11, align: 'right' });
  rect('K', 31, 'K', 31, 1.2); text('K', 'K', 31, eur(s.totals.belege), { bold: true, size: 10.5, align: 'right' });
  hl('A', 'K', Y[32], 1.2);

  // Hotel
  hl('A', 'K', Y[33], 1.2);
  fill('K', 33, 'K', 36); rect('K', 33, 'K', 34);
  text('A', 'D', 33, 'Hotelkosten', { bold: true, size: 11 });
  text('E', 'I', 33, 'Übernachtungspauschale,', { bold: true, size: 9, align: 'center', valign: 'top' });
  const b33 = box('E', 33, 'I', 33);
  const sub = (str, dy) => { const sz = 9 * sc; const w = fonts.reg.widthOfTextAtSize(str, sz); page.drawText(str, { x: b33.x + (b33.w - w) / 2, y: b33.y + b33.h - sz - 2 * sc - dy * sc, size: sz, font: fonts.reg }); };
  sub('wenn Übernachtungskosten von AN', 11.5); sub('getragen werden', 23);
  text('K', 'K', 34, 'Summe', { bold: true, size: 10.5, align: 'center' });
  text('A', 'B', 34, 'Name des Hotels', { bold: true, size: 8.5 }); text('C', 'D', 34, '€ ausgelegt AN', { bold: true, size: 8.5, align: 'center' });
  text('E', 'E', 34, 'Anzahl', { bold: true, size: 8.5, align: 'center' }); text('F', 'I', 34, 'Übernachtungspauschale', { bold: true, size: 8.5, align: 'center' });
  fill('F', 35, 'I', 36);
  for (const r of [34, 35, 36]) { rect('A', r, 'B', r); rect('C', r, 'D', r); rect('E', r); rect('F', r, 'I', r); rect('K', r); }
  text('A', 'B', 35, s.hotel.name, { size: 9 });
  if (s.hotel.ausgelegt) text('C', 'D', 35, eur0(s.hotel.ausgelegt), { size: 9, align: 'right' });
  if (s.hotel.anzahl) text('E', 'E', 35, String(s.hotel.anzahl), { size: 9, align: 'center' });
  text('F', 'I', 35, num(s.hotel.pauschale), { size: 9, align: 'center' }); text('F', 'I', 36, num(s.hotel.pauschale), { size: 9, align: 'center' });
  text('K', 'K', 35, eur(s.hotel.summe), { size: 10, align: 'right' }); text('K', 'K', 36, eur(0), { size: 10, align: 'right' });
  text('A', 'I', 38, 'Hotelkosten gesamt:', { bold: true, size: 11, align: 'right' });
  rect('K', 38, 'K', 38, 1.2); text('K', 'K', 38, eur(s.totals.hotel), { bold: true, size: 10.5, align: 'right' });
  hl('A', 'K', Y[39], 1.2);

  // Fahrzeug
  hl('A', 'K', Y[40], 1.2);
  text('A', 'B', 40, 'Fahrzeugkosten', { bold: true, size: 11 });
  WD.forEach((w, i) => { text(DAYCOLS[i], DAYCOLS[i], 40, w, { bold: true, size: 8.5 }); rect(DAYCOLS[i], 40); });
  text('A', 'A', 41, 'Kennzeichen', { bold: true, size: 8.5, align: 'center' }); text('B', 'B', 41, 'Kilometerstand', { bold: true, size: 8.5, align: 'center' });
  text('C', 'I', 41, 'Tankbelege beifügen!!', { bold: true, size: 7, align: 'center' }); rect('C', 41, 'I', 41);
  text('K', 'K', 41, 'Summe', { bold: true, size: 10.5, align: 'center' });
  fill('K', 40, 'K', 43); rect('K', 40, 'K', 41);
  grid('A', 42, 'I', 43); rect('A', 41); rect('B', 41); rect('K', 42); rect('K', 43);
  [0, 1].forEach((j) => {
    const f = s.fahrzeuge[j]; const r = 42 + j;
    if (f) { text('A', 'A', r, f.kennzeichen, { size: 8.5 }); text('B', 'B', r, f.kmStand, { size: 8.5, align: 'center' }); f.tanken.forEach((v, i) => { if (v) text(DAYCOLS[i], DAYCOLS[i], r, num(v), { size: 8.5, align: 'right' }); }); }
    text('K', 'K', r, eur(f ? f.summe : 0), { size: 10, align: 'right' });
  });
  text('A', 'I', 45, 'Fahrzeugkosten gesamt:', { bold: true, size: 11, align: 'right' });
  rect('K', 45, 'K', 45, 1.2); text('K', 'K', 45, eur(s.totals.fahrzeug), { bold: true, size: 10.5, align: 'right' });
  hl('A', 'K', Y[46], 1.2);

  // Km-Pauschale
  hl('A', 'K', Y[47], 1.2);
  text('A', 'I', 47, 'Fahrzeugkosten Kilometerpauschale', { bold: true, size: 11 });
  fill('C', 49, 'D', 49); fill('K', 48, 'K', 49);
  for (const r of [48, 49]) { rect('A', r, 'B', r); rect('C', r, 'D', r); rect('E', r, 'F', r); rect('K', r); }
  text('A', 'B', 48, 'Kennzeichen', { bold: true, size: 9, align: 'center' }); text('C', 'D', 48, '€ / Kilometer', { bold: true, size: 7, align: 'center' });
  text('E', 'F', 48, 'Kilometer', { bold: true, size: 7, align: 'center' }); text('K', 'K', 48, 'Summe', { bold: true, size: 10.5, align: 'center' });
  text('A', 'B', 49, s.kmp.kennzeichen, { size: 9, align: 'center' }); text('C', 'D', 49, eur0(s.kmp.rate), { size: 7, align: 'right' });
  if (s.kmp.km) text('E', 'F', 49, String(s.kmp.km), { size: 9, align: 'center' });
  text('K', 'K', 49, eur(s.kmp.summe), { size: 10, align: 'right' });
  text('A', 'I', 50, 'Km-Pauschale gesamt:', { bold: true, size: 11, align: 'right' });
  rect('K', 50, 'K', 50, 1.2); text('K', 'K', 50, eur(s.totals.kmp), { bold: true, size: 10.5, align: 'right' });

  // Zusammenfassung
  fill('A', 51, 'D', 57); hl('A', 'K', Y[51], 1.2);
  hl('A', 'C', Y[56], 0.5);
  text('A', 'D', 56, 'Unterschrift Mitarbeiter/in', { size: 7.5 });
  hl('E', 'K', Y[s.hideVorschuss ? 53 : 52], 1.2);
  const summ = [...(s.hideVorschuss ? [] : [[52, 'Vorschuss und Übertrag', s.totals.vorschuss]]), [53, 'Spesen und sonst. Belege gesamt', s.totals.spesenUndBelege], [54, 'Hotelkosten gesamt', s.totals.hotel], [55, 'Fahrzeugkosten gesamt', s.totals.fahrzeug], [56, 'Km-Pauschale gesamt', s.totals.kmp]];
  for (const [r, l, v] of summ) { text('E', 'I', r, l, { bold: true, size: 8.5, align: 'right' }); rect('K', r); text('K', 'K', r, eur0(v), { size: 10.5, align: 'right' }); }
  hl('E', 'K', Y[57], 1.2); fill('K', 57, 'K', 57); rect('K', 57, 'K', 57, 1.2);
  text('E', 'I', 57, s.totals.saldoText, { bold: true, size: 11, align: 'right' });
  text('K', 'K', 57, eur0(s.totals.saldo), { bold: true, size: 10.5, align: 'right' });
  // Außenrahmen
  const ob = { x: X.A, y: Y._end, w: X._end - X.A, h: Y[2] - Y._end };
  page.drawRectangle({ x: ob.x, y: ob.y, width: ob.w, height: ob.h, borderColor: black, borderWidth: 1.2 * sc });
  hl('A', 'K', Y[4], 1.2);
  if (s.overflowFahrzeuge) text('A', 'K', 9, 'Hinweis: mehr als 2 Fahrzeuge in dieser Woche – bitte prüfen', { size: 8, color: RED });
}

function caption(page, fonts, str) {
  const size = 8; const w = page.getWidth();
  page.drawText(str, { x: 30, y: page.getHeight() - 20, size, font: fonts.reg, color: PDFLib.rgb(0.35, 0.35, 0.35), maxWidth: w - 60 });
}

// items: [{ sheet, receipts:[{...rc, blob}] }]
const deNum = (v, d = 2) => (Number(v) || 0).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: Math.max(d, 4) });
function receiptCaption(it, rc) {
  const fx = rc.currency && rc.currency !== 'EUR' && rc.origAmount ? `${deNum(rc.origAmount)} ${rc.currency} / Kurs ${deNum(rc.rate, 4)} = ` : '';
  return `KW ${it.sheet.kw} · ${fmtDate(rc.date)} · ${rc.merchant || ''} · ${fx}${deNum(rc.amount)} € · ${(KATEGORIEN[rc.category]?.short || '').replace('Firma', it.sheet.firma || 'Firma')}`;
}

// items: [{ sheet, receipts:[{...rc, blob}] }]; perPage: 1, 2 oder 4 Belege je Seite
export async function buildPdf(items, { withReceipts = true, perPage = 1, renderPdfFallback } = {}) {
  const { PDFDocument, StandardFonts } = PDFLib;
  const doc = await PDFDocument.create();
  doc.setTitle('Reisekostenabrechnung'); doc.setCreator('Reisekosten-App');
  const fonts = { reg: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const clean = (t) => String(t || '').replace(/[^\x20-\x7E -ÿ€–]/g, '');
  for (const it of items) {
    const page = doc.addPage(A4);
    drawSheet(page, fonts, it.sheet);
    if (!withReceipts) continue;
    const slots = []; // { kind:'img'|'page', obj, w, h, cap }
    for (const rc of it.receipts) {
      if (!rc.blob) continue;
      const cap = clean(receiptCaption(it, rc));
      try {
        if (rc.fileType === 'pdf') {
          let ok = false;
          try {
            const src = await PDFDocument.load(await rc.blob.arrayBuffer(), { ignoreEncryption: true });
            if (perPage === 1) { (await doc.copyPages(src, src.getPageIndices())).forEach((p) => doc.addPage(p)); }
            else for (const sp of src.getPages()) { const e = await doc.embedPage(sp); slots.push({ kind: 'page', obj: e, w: e.width, h: e.height, cap }); }
            ok = true;
          } catch (e) { if (!renderPdfFallback) throw e; }
          if (!ok) for (const im of await renderPdfFallback(rc.blob)) { const img = await doc.embedJpg(im.bytes); if (perPage === 1) addImagePage(doc, fonts, img, cap); else slots.push({ kind: 'img', obj: img, w: img.width, h: img.height, cap }); }
        } else {
          const bytes = new Uint8Array(await rc.blob.arrayBuffer());
          const img = rc.blob.type === 'image/png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
          if (perPage === 1) addImagePage(doc, fonts, img, cap); else slots.push({ kind: 'img', obj: img, w: img.width, h: img.height, cap });
        }
      } catch (e) {
        const p = doc.addPage(A4); caption(p, fonts, cap); p.drawText('Beleg konnte nicht eingebettet werden: ' + clean(e.message), { x: 30, y: 780, size: 10, font: fonts.reg });
      }
    }
    // Raster: 2 = untereinander, 4 = 2 x 2
    const cols = perPage === 4 ? 2 : 1; const rows = perPage === 4 ? 2 : 2;
    for (let i = 0; i < slots.length; i += cols * rows) {
      const pg = doc.addPage(A4); const m = 24; const gap = 14;
      const cw = (A4[0] - 2 * m - (cols - 1) * gap) / cols; const ch = (A4[1] - 2 * m - (rows - 1) * gap) / rows;
      slots.slice(i, i + cols * rows).forEach((sl, k) => {
        const c = k % cols; const r = Math.floor(k / cols);
        const x0 = m + c * (cw + gap); const yTop = A4[1] - m - r * (ch + gap);
        const capH = 12; const sc = Math.min(cw / sl.w, (ch - capH) / sl.h, 1.2);
        const w = sl.w * sc; const hh = sl.h * sc;
        const x = x0 + (cw - w) / 2; const y = yTop - capH - hh;
        if (sl.kind === 'img') pg.drawImage(sl.obj, { x, y, width: w, height: hh }); else pg.drawPage(sl.obj, { x, y, width: w, height: hh });
        pg.drawRectangle({ x: x0, y: yTop - ch, width: cw, height: ch, borderColor: PDFLib.rgb(0.85, 0.85, 0.85), borderWidth: 0.5 });
        pg.drawText(sl.cap.slice(0, cols === 2 ? 70 : 140), { x: x0 + 3, y: yTop - 9, size: cols === 2 ? 6.5 : 7.5, font: fonts.reg, color: PDFLib.rgb(0.35, 0.35, 0.35) });
      });
    }
  }
  return doc.save();
}

function addImagePage(doc, fonts, img, cap) {
  const landscape = img.width > img.height * 1.15;
  const size = landscape ? [A4[1], A4[0]] : A4;
  const page = doc.addPage(size);
  const m = 30; const top = 30;
  const maxW = size[0] - 2 * m; const maxH = size[1] - m - top;
  const s = Math.min(maxW / img.width, maxH / img.height, 1.2);
  const w = img.width * s; const h = img.height * s;
  page.drawImage(img, { x: (size[0] - w) / 2, y: size[1] - top - h, width: w, height: h });
  caption(page, fonts, cap);
}
