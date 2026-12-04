// Berechnung nach den Formeln der Excel-Vorlage „Reisekostenabrechnung“
// Alle Datumswerte als ISO-String "YYYY-MM-DD", gerechnet in UTC.

// Tabelle "Daten" (B = An-/Abreise & ab 8 Std., C = 24 Std., D = Übernachtungspauschale)
// g24 = gesetzlicher 24-Std.-Satz (Tabelle "Pauschalen", Spalte C) – Basis für Verpflegungsabzüge
export const LAENDER = {
  'D':            { b: 21, c: 42, u: 20,  g24: 28 },
  'I-Mailand':    { b: 28, c: 42, u: 191, g24: 42 },
  'I-im Übrigen': { b: 28, c: 42, u: 150, g24: 42 },
  'GB':           { b: 35, c: 52, u: 99,  g24: 52 },
  'NL':           { b: 32, c: 47, u: 122, g24: 47 },
  'F-Rest':       { b: 36, c: 53, u: 105, g24: 53 },
  'P-Breslau':    { b: 23, c: 34, u: 124, g24: 34 },
  'P-Warschau':   { b: 27, c: 40, u: 143, g24: 40 },
  'P-Übrige':     { b: 23, c: 34, u: 124, g24: 34 },
  'Österreich':   { b: 33, c: 50, u: 117, g24: 50 },
  'US-Boston':    { b: 42, c: 63, u: 333, g24: 63 },
};

// Werte aus der geladenen Excel-Vorlage übernehmen (überschreibt die Standardtabelle)
export function setLaender(tab) {
  if (!tab) return;
  for (const k of Object.keys(LAENDER)) delete LAENDER[k];
  Object.assign(LAENDER, tab);
}

export const KATEGORIEN = {
  tanken:             { label: 'Tanken',              short: 'Tanken' },
  material_baustelle: { label: 'Material – Baustelle', short: 'Mat. Baustelle' },
  material_firma:      { label: 'Material – Firma',     short: 'Mat. Firma' },
  bewirtung:          { label: 'Bewirtung',           short: 'Bewirtung' },
  hotel:              { label: 'Hotel',               short: 'Hotel' },
  auslagen:           { label: 'Auslagen (Bahn, Flug, Parken …)', short: 'Auslagen' },
  sonstiges:          { label: 'Sonstiges',           short: 'Sonstiges' },
};

const DAY = 86400000;
export const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
export const toUTC = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const fromUTC = (t) => new Date(t).toISOString().slice(0, 10);
export const addDays = (iso, n) => fromUTC(toUTC(iso) + n * DAY);
export const mondayOf = (iso) => { const t = toUTC(iso); const wd = (new Date(t).getUTCDay() + 6) % 7; return fromUTC(t - wd * DAY); };
export const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / DAY);
export function isoWeek(iso) { // = WEEKNUM(x;21)
  const d = new Date(toUTC(iso)); const wd = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - wd + 3);
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d - firstThu) / DAY - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
}
export const timeToFrac = (hhmm) => { if (!hhmm) return 0; const [h, m] = hhmm.split(':').map(Number); return (h * 60 + (m || 0)) / 1440; };
export const fmtDate = (iso, withYear = true) => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return withYear ? `${d}.${m}.${y}` : `${d}.${m}.`; };
export const fmtEur = (n) => (n || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';

export const isMultiDay = (t) => t.von && t.bis && t.bis > t.von;

// Für eine Reise den Wochenschlüssel (Montag) eines Belegs bestimmen
export function receiptDate(trip, rc) {
  if (rc.date && /^\d{4}-\d{2}-\d{2}$/.test(rc.date)) return rc.date;
  return trip.von;
}

// Alle Wochen (Montage), die für eine Reise ein Blatt brauchen
// ctx: { prev, next } = angrenzende Abschnitte desselben Vorgangs (Zwischenstopp).
// Ein Tag, an dem der nächste Abschnitt beginnt, gehört zum nächsten Abschnitt (Land, das vor 24 Uhr erreicht wird).
export const skipsEnd = (trip, ctx = {}) => !!(ctx.next && ctx.next.von === trip.bis);
export function weeksOfTrip(trip, receipts = [], ctx = {}) {
  const set = new Set();
  if (trip.von && trip.bis && trip.reisetage !== false) {
    const last = skipsEnd(trip, ctx) ? addDays(trip.bis, -1) : trip.bis;
    for (let d = trip.von; d <= last; d = addDays(d, 1)) set.add(mondayOf(d));
  }
  if (trip.von) set.add(mondayOf(trip.von));
  if (trip.vorschussWoche && (Number(trip.vorschussBank) || Number(trip.vorschussKasse))) set.add(trip.vorschussWoche);
  for (const rc of receipts) if (!rc.excluded) set.add(mondayOf(receiptDate(trip, rc)));
  return [...set].sort();
}

// Ein Wochenblatt berechnen
export function computeWeek(trip, receipts, monday, settings = {}, ctx = {}) {
  const land = trip.land || settings.land || 'D';
  const R = LAENDER[land] || LAENDER.D;
  const kmRate = Number(settings.kmRate ?? 0.30);
  const firstWeek = mondayOf(trip.von || monday) === monday;
  const multi = isMultiDay(trip);
  const travel = trip.reisetage !== false && trip.von && trip.bis;
  const skipEnd = skipsEnd(trip, ctx);
  const prev = ctx.prev && ctx.prev.bis === trip.von ? ctx.prev : null;

  const days = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(monday, i);
    const day = { date, inTrip: false, von: null, bis: null, x: false, spesen: 0, gesetzl: 0, pausch: 0, abzug: 0, abzugInfo: [] };
    if (travel && date >= trip.von && date <= trip.bis && !(skipEnd && date === trip.bis)) {
      day.inTrip = true;
      const isStart = date === trip.von, isEnd = date === trip.bis;
      day.von = isStart ? timeToFrac(trip.vonZeit || '00:00') : 0;
      day.bis = isEnd ? (trip.bisZeit && trip.bisZeit !== '24:00' ? timeToFrac(trip.bisZeit) : 1) : 1;
      if (multi && (isStart || isEnd)) day.x = true;
      const dur = day.bis - day.von;
      if (day.x) day.spesen = R.b;
      else if (dur >= 0.999999) day.spesen = R.c;
      else if (dur >= 0.33) day.spesen = R.b;
      // Verpflegungsabzug
      if (day.spesen > 0) {
        let abz = 0;
        if (multi && trip.fruehstueck && !isStart) { abz += 0.2 * R.g24; day.abzugInfo.push('Frühstück'); }
        else if (isStart && prev && isMultiDay(prev) && prev.fruehstueck) { abz += 0.2 * R.g24; day.abzugInfo.push('Frühstück'); }
        const meal = (trip.mahlzeiten || []).find((m) => m.datum === date) || (isStart && prev ? (prev.mahlzeiten || []).find((m) => m.datum === date) : null);
        if (meal?.mittag) { abz += 0.4 * R.g24; day.abzugInfo.push('Mittag'); }
        if (meal?.abend) { abz += 0.4 * R.g24; day.abzugInfo.push('Abend'); }
        day.abzug = r2(Math.min(abz, day.spesen));
      }
      // Inland: 2/3 gesetzlich, 1/3 pauschal versteuert; Ausland: komplett gesetzlich (wie Vorlage Zeile 21/22)
      day.gesetzl = land === 'D' ? r2(day.spesen / 150 * 100) : day.spesen;
      day.pausch = land === 'D' ? r2(day.spesen / 150 * 50) : 0;
    }
    days.push(day);
  }

  // Belege der Woche
  const weekEnd = addDays(monday, 6);
  const wr = receipts.filter((rc) => !rc.excluded && (() => { const d = receiptDate(trip, rc); return d >= monday && d <= weekEnd; })());
  const z = () => [0, 0, 0, 0, 0, 0, 0];
  const einkauf = { baustelle: z(), firma: z(), bewirtung: z(), sonstige: z() };
  const hotelBuchungSelbst = multi && trip.uebernachtung === 'hotel' && trip.hotelBuchung === 'selbst';
  let hotelAusgelegt = 0;
  const fahrzeuge = []; // [{kennzeichen, kmStand, tanken[7]}]
  for (const rc of wr) {
    const idx = daysBetween(monday, receiptDate(trip, rc));
    const amt = Number(rc.amount) || 0;
    switch (/^material_/.test(rc.category) && rc.category !== 'material_baustelle' ? 'material_firma' : rc.category) { // alte Schlüssel
      case 'tanken': {
        const kz = (rc.kennzeichen || trip.kennzeichen || '').trim();
        let f = fahrzeuge.find((x) => x.kennzeichen === kz);
        if (!f) { f = { kennzeichen: kz, kmStand: '', tanken: z(), lastDate: '' }; fahrzeuge.push(f); }
        f.tanken[idx] = r2(f.tanken[idx] + amt);
        if (rc.kmStand && receiptDate(trip, rc) >= f.lastDate) { f.kmStand = String(rc.kmStand); f.lastDate = receiptDate(trip, rc); }
        break;
      }
      case 'material_baustelle': einkauf.baustelle[idx] = r2(einkauf.baustelle[idx] + amt); break;
      case 'material_firma': einkauf.firma[idx] = r2(einkauf.firma[idx] + amt); break;
      case 'bewirtung': einkauf.bewirtung[idx] = r2(einkauf.bewirtung[idx] + amt); break;
      case 'hotel':
        if (hotelBuchungSelbst) { hotelAusgelegt = r2(hotelAusgelegt + amt); break; }
      // fallthrough
      default: einkauf.sonstige[idx] = r2(einkauf.sonstige[idx] + amt);
    }
  }
  // Fahrzeug ohne Tankbeleg trotzdem eintragen (Kennzeichen), wenn Reisetage in der Woche
  if (trip.kennzeichen && days.some((d) => d.inTrip) && !fahrzeuge.find((f) => f.kennzeichen === trip.kennzeichen.trim())) {
    fahrzeuge.unshift({ kennzeichen: trip.kennzeichen.trim(), kmStand: '', tanken: z() });
  }

  // Hotel
  let anzahl = 0;
  if (multi && travel && trip.uebernachtung === 'pauschale') {
    for (let d = trip.von; d < trip.bis; d = addDays(d, 1)) if (d >= monday && d <= weekEnd) anzahl++;
  }
  const hasNightInWeek = multi && travel && (() => { for (let d = trip.von; d < trip.bis; d = addDays(d, 1)) if (d >= monday && d <= weekEnd) return true; return false; })();
  const hotel = {
    name: (hasNightInWeek || hotelAusgelegt) ? (trip.hotelName || '') : '',
    ausgelegt: hotelAusgelegt, anzahl, pauschale: R.u,
  };
  hotel.summe = r2(hotel.anzahl * hotel.pauschale + hotel.ausgelegt);

  // Km-Pauschale (Privat-PKW) – in der ersten Woche
  const kmp = { kennzeichen: firstWeek ? (trip.privatKennzeichen || '') : '', rate: kmRate, km: firstWeek ? Number(trip.privatKm) || 0 : 0 };
  kmp.summe = r2(kmp.rate * kmp.km);

  const vWeek = trip.vorschussWoche || mondayOf(trip.von || monday);
  const vHere = vWeek === monday;
  const vorschuss = { bank: vHere ? Number(trip.vorschussBank) || 0 : 0, kasse: vHere ? Number(trip.vorschussKasse) || 0 : 0 };

  const firma = (settings.firmenname || '').trim() || 'Firma';
  const sum = (a) => r2(a.reduce((s, v) => s + v, 0));
  const t = {};
  t.vorschuss = r2(vorschuss.bank + vorschuss.kasse);
  t.spesen = sum(days.map((d) => d.spesen));
  t.gesetzl = sum(days.map((d) => d.gesetzl));
  t.pausch = sum(days.map((d) => d.pausch));
  t.abzug = sum(days.map((d) => d.abzug));
  t.spesenGesamt = r2(t.spesen - t.abzug);
  t.baustelle = sum(einkauf.baustelle); t.firma = sum(einkauf.firma); t.bewirtung = sum(einkauf.bewirtung); t.sonstige = sum(einkauf.sonstige);
  t.belege = r2(t.baustelle + t.firma + t.bewirtung + t.sonstige);
  t.hotel = hotel.summe;
  fahrzeuge.forEach((f) => { f.summe = sum(f.tanken); });
  t.fahrzeug = sum(fahrzeuge.slice(0, 2).map((f) => f.summe));
  t.kmp = kmp.summe;
  t.spesenUndBelege = r2(t.spesenGesamt + t.belege);
  t.gesamt = r2(t.spesenUndBelege + t.hotel + t.fahrzeug + t.kmp);
  t.saldo = r2(t.vorschuss - t.spesenUndBelege - t.hotel - t.fahrzeug - t.kmp);
  t.saldoText = t.saldo > 0 ? `an ${firma} zu zahlen` : 'an Mitarbeiter zu zahlen';

  return {
    tripId: trip.id, groupId: trip.groupId || trip.id, multiLeg: !!(ctx.prev || ctx.next || ctx.multi), tripName: trip.name || '', nach: trip.nach || '', monday, kw: isoWeek(monday), land,
    mitarbeiter: settings.mitarbeiter || '', firma, days, vorschuss, einkauf, hotel, fahrzeuge, kmp, totals: t,
    receipts: wr.sort((a, b) => receiptDate(trip, a).localeCompare(receiptDate(trip, b))),
    overflowFahrzeuge: fahrzeuge.length > 2,
  };
}

export function computeTrip(trip, receipts, settings, ctx = {}) {
  return weeksOfTrip(trip, receipts, ctx).map((m) => computeWeek(trip, receipts, m, settings, ctx));
}

// Kategorie-Bezeichnung mit eingesetztem Firmennamen
export function catLabel(key, settings = {}, short = false) {
  const k = KATEGORIEN[key]; if (!k) return '';
  const firma = (settings.firmenname || '').trim() || 'Firma';
  return (short ? k.short : k.label).replace('Firma', firma);
}

export function slug(s) {
  return (s || 'reise').toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'reise';
}

export function sheetFileBase(sheet, settings) {
  const k = (settings.kuerzel || 'rk').toLowerCase();
  const nach = sheet.multiLeg && sheet.nach && slug(sheet.nach) !== slug(sheet.tripName) ? '_' + slug(sheet.nach) : '';
  return `${k}_${sheet.monday.replace(/-/g, '')}_${slug(sheet.tripName)}${nach}`;
}
