// Belegerkennung: Bild aufbereiten, Text erkennen (Tesseract / PDF-Text), Inhalt auswerten
const T_DIR = new URL('../vendor/tesseract/', import.meta.url).href;
let pdfjsP, tessP, workerP;

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Laden fehlgeschlagen: ' + src)); document.head.appendChild(s); });
}
async function pdfjs() {
  if (!pdfjsP) pdfjsP = import('../vendor/pdf.min.mjs').then((m) => { m.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href; return m; });
  return pdfjsP;
}
async function worker() {
  if (!workerP) {
    workerP = (async () => {
      if (!window.Tesseract) { tessP = tessP || loadScript(T_DIR + 'tesseract.min.js'); await tessP; }
      return window.Tesseract.createWorker('deu', 1, { workerPath: T_DIR + 'worker.min.js', corePath: T_DIR, langPath: T_DIR + 'lang', gzip: true, workerBlobURL: false });
    })();
    workerP.catch(() => { workerP = null; });
  }
  return workerP;
}

const loadImg = (blob) => new Promise((res, rej) => { const u = URL.createObjectURL(blob); const i = new Image(); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('Bild nicht lesbar')); }; i.src = u; });
const canvasToBlob = (c, type = 'image/jpeg', q = 0.82) => new Promise((r) => c.toBlob(r, type, q));

function drawScaled(src, w, h, max) {
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

// Für OCR: Graustufen, bei dunklem Hintergrund (Dark-Mode-Screenshots) invertieren
function ocrCanvas(src) {
  const c = drawScaled(src, src.width, src.height, 2200);
  const ctx = c.getContext('2d'); const d = ctx.getImageData(0, 0, c.width, c.height); const p = d.data;
  let sum = 0;
  for (let i = 0; i < p.length; i += 4) { const g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; p[i] = p[i + 1] = p[i + 2] = g; sum += g; }
  if (sum / (p.length / 4) < 110) for (let i = 0; i < p.length; i += 4) { p[i] = p[i + 1] = p[i + 2] = 255 - p[i]; }
  ctx.putImageData(d, 0, 0);
  return c;
}

// Datei vorbereiten: komprimiertes Bild bzw. Original-PDF + Vorschaubild + Text/Canvas für Erkennung
export async function prepareFile(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  if (isPdf) {
    const buf = await file.arrayBuffer();
    const pdfjsLib = await pdfjs();
    const doc = await pdfjsLib.getDocument({ data: buf.slice(0) }).promise;
    let text = '';
    for (let i = 1; i <= Math.min(doc.numPages, 3); i++) {
      const tc = await (await doc.getPage(i)).getTextContent();
      let lastY = null;
      for (const it of tc.items) { const y = it.transform?.[5]; if (lastY !== null && Math.abs(y - lastY) > 2) text += '\n'; else if (lastY !== null) text += ' '; text += it.str; lastY = y; }
      text += '\n';
    }
    const page = await doc.getPage(1);
    const vp = page.getViewport({ scale: 2 });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const thumb = drawScaled(c, c.width, c.height, 320).toDataURL('image/jpeg', 0.7);
    return { blob: new Blob([buf], { type: 'application/pdf' }), fileType: 'pdf', pages: doc.numPages, thumb, text: text.trim().length > 25 ? text : '', ocrSource: c };
  }
  const img = await loadImg(file);
  const main = drawScaled(img, img.naturalWidth, img.naturalHeight, 2000);
  const blob = await canvasToBlob(main, 'image/jpeg', 0.85);
  const thumb = drawScaled(img, img.naturalWidth, img.naturalHeight, 320).toDataURL('image/jpeg', 0.7);
  return { blob, fileType: 'image', width: main.width, height: main.height, thumb, text: '', ocrSource: main };
}

export async function recognize(prep, onProgress) {
  if (prep.text) return prep.text;
  const w = await worker();
  onProgress?.('Texterkennung …');
  const { data } = await w.recognize(ocrCanvas(prep.ocrSource), { rotateAuto: true });
  return data.text || '';
}

export async function renderPdfPagesAsJpeg(blob) { // Fallback, falls pdf-lib ein PDF nicht übernehmen kann
  const pdfjsLib = await pdfjs();
  const doc = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i); const vp = page.getViewport({ scale: 2 });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    out.push({ bytes: new Uint8Array(await (await canvasToBlob(c)).arrayBuffer()), width: c.width, height: c.height });
  }
  return out;
}

// ---------------- Auswertung des erkannten Textes ----------------
const MONATE = { jan: 1, feb: 2, mär: 3, maer: 3, mar: 3, mrz: 3, apr: 4, mai: 5, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, dez: 12, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

function findDate(text, us = false) {
  const now = new Date(); const maxT = now.getTime() + 2 * 86400000; const minYear = now.getFullYear() - 3;
  const cands = [];
  const push = (y, m, d, idx) => {
    if (y < 100) y += 2000;
    if (m < 1 || m > 12 || d < 1 || d > 31 || y < minYear) return;
    const t = Date.UTC(y, m - 1, d); if (t > maxT) return;
    cands.push({ iso: `${y}-${pad(m)}-${pad(d)}`, idx });
  };
  let m;
  const re1 = /(?<!\d)(\d{1,2})\s?[./-]\s?(\d{1,2})\s?[./-]\s?(\d{4}|\d{2})(?!\d)/g;
  while ((m = re1.exec(text))) { if (us && m[0].includes('/')) push(+m[3], +m[1], +m[2], m.index); else push(+m[3], +m[2], +m[1], m.index); }
  const re2 = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g;
  while ((m = re2.exec(text))) push(+m[1], +m[2], +m[3], m.index);
  const re3 = /(?<!\d)(\d{1,2})\.?\s*(jan|feb|mär|maer|mar|mrz|apr|mai|may|jun|jul|aug|sep|okt|oct|nov|dez|dec)[a-zä]*\.?,?\s*(\d{4})/gi;
  while ((m = re3.exec(text))) push(+m[3], MONATE[m[2].toLowerCase()], +m[1], m.index);
  const pref = (c) => { const ls = text.lastIndexOf('\n', c.idx) + 1; const line = text.slice(ls, c.idx).toLowerCase(); return /(rechnungsdatum|belegdatum|datum|date)/.test(line) ? 0 : /(anreise|abreise|leistung|zeitraum|bis|von)/.test(line) ? 2 : 1; };
  cands.sort((a, b) => pref(a) - pref(b) || a.idx - b.idx);
  return cands[0]?.iso || '';
}

const AMOUNT_RE = /(?<![\d,.])-?\s?((?:\d{1,3}(?:[., ]\d{3})+|\d{1,5})[,.]\d{2})(?!\d)(\s?(?:€|eur|usd|\$|£|chf|gbp|pln|zł))?/gi;
const toNum = (s) => { s = s.replace(/\s/g, ''); const int = s.slice(0, -3).replace(/[.,]/g, ''); return parseFloat(int + '.' + s.slice(-2)) || 0; };

function findAmount(text) {
  const lines = text.split(/\n/);
  const strong = /(gesamtbetrag|endbetrag|zahlbetrag|rechnungsbetrag|zu zahlen|gesamtsumme|summe|gesamt|total|betrag)/i;
  const pay = /(\bbar\b|ec[- ]?karte|girocard|kartenzahlung|visa|mastercard|maestro|zahlung)/i;
  const bad = /(mwst|ust\b|u\.?st|netto|steuer|tax|rückgeld|rueckgeld|gegeben|€\s?\/\s?l|eur\/l|\/l\b|preis\/|einzelpreis|liter|stk|rabatt)/i;
  const all = [];
  lines.forEach((ln, i) => {
    let m; AMOUNT_RE.lastIndex = 0;
    while ((m = AMOUNT_RE.exec(ln))) {
      const v = toNum(m[1]); if (!v || v > 20000) continue;
      const prevLabel = i > 0 && !/\d[,.]\d{2}/.test(lines[i - 1]) ? lines[i - 1] : '';
      all.push({ v, i, euro: !!m[2] || /€|eur|\$|usd|£|chf/i.test(ln), strong: strong.test(ln) || strong.test(prevLabel), pay: pay.test(ln) || pay.test(prevLabel), bad: bad.test(ln) });
    }
  });
  if (!all.length) return 0;
  let s = all.filter((a) => a.strong && !a.bad);
  if (!s.length) s = all.filter((a) => a.pay && !a.bad);
  if (s.length) {
    // häufigster Wert unter den "Summe"-Zeilen, sonst größter
    const cnt = {}; s.forEach((a) => { cnt[a.v] = (cnt[a.v] || 0) + 1; });
    const best = Object.entries(cnt).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    if (best[1] > 1) return +best[0];
    return Math.max(...s.map((a) => a.v));
  }
  const e = all.filter((a) => a.euro && !a.bad);
  if (e.length) return Math.max(...e.map((a) => a.v));
  return Math.max(...all.filter((a) => !a.bad).map((a) => a.v), 0);
}

const RULES = [
  { cat: 'tanken', re: /\b(aral|shell|esso|totalenergies|total tankstelle|jet\b|agip|eni\b|avia|omv|star tankstelle|hem\b|bft|westfalen|orlen|tamoil|q1\b|tankstelle|diesel|super e10|super e5|superbenzin|adblue|zapfs[äa]ule|kraftstoff)/i },
  { cat: 'hotel', re: /\b(hotel|motel|pension|gasthof|gästehaus|übernachtung|uebernachtung|logis|booking\.com|hrs\b|ibis|b&b hotels|motel one|airbnb|zimmer\s?\d|anreise|abreise)/i },
  { cat: 'material_baustelle', re: /\b(bauhaus|hornbach|obi\b|toom|hagebau|hellweg|globus baumarkt|würth|wuerth|conrad|reichelt|sonepar|rexel|zajadacz|elektro|baumarkt|kabel|schrauben|eisenwaren|werkzeug|hela\b|baywa)/i },
  { cat: 'auslagen', re: /\b(deutsche bahn|db vertrieb|db fernverkehr|bahn\.de|lufthansa|eurowings|ryanair|condor|flughafen|airport|parkhaus|parken|parkticket|apcoa|contipark|q-park|taxi|uber|flixbus|üstra|üstra|ticket|fahrkarte|maut|vignette|)/i },
  { cat: 'bewirtung', re: /\b(restaurant|gaststätte|gaststaette|bewirtung|ristorante|pizzeria|trattoria|bistro|brauhaus|steakhouse|gasthaus|wirtshaus|café|cafe\b)/i },
];

function findMerchant(text) {
  const lines = text.split(/\n/).map((l) => l.replace(/[|_*#~<>{}\[\]]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const known = /(GmbH|AG\b|KG\b|e\.K\.|Hotel|Tankstelle|Aral|Shell|Esso|Bauhaus|Hornbach|OBI|toom|Würth|Lufthansa|Deutsche Bahn|DB )/i;
  const skip = /(zahlung|bezahlt|beleg|quittung|rechnung\b|datum|uhrzeit|kasse|bon\b|tel\.?|fax|www\.|@|str\.|straße|strasse|ust|steuer|^\d{5}\b|visa|details|kunden)/i;
  const k = lines.find((l) => known.test(l) && l.length <= 50 && !/\d[,.]\d{2}/.test(l) && !/^(zahlung|bezahlt)/i.test(l));
  if (k) return k.slice(0, 50);
  for (const l of lines.slice(0, 8)) {
    const letters = (l.match(/[A-Za-zÄÖÜäöüß]/g) || []).length;
    if (letters >= 4 && letters / l.length > 0.6 && !skip.test(l) && !/\d[,.]\d{2}/.test(l)) return l.slice(0, 50);
  }
  return '';
}

// Währung erkennen (EUR, wenn nichts anderes eindeutig überwiegt)
export const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'PLN', 'CZK', 'DKK', 'SEK', 'NOK', 'HUF', 'CAD', 'JPY', 'CNY'];
function findCurrency(t) {
  const cnt = (re) => (t.match(re) || []).length;
  const c = { EUR: cnt(/€|\bEUR\b/g), USD: cnt(/\$|\bUSD\b/g), GBP: cnt(/£|\bGBP\b/g), CHF: cnt(/\bCHF\b|\bFr\.\s?\d/g), PLN: cnt(/zł|\bPLN\b/gi), CZK: cnt(/Kč|\bCZK\b/g), DKK: cnt(/\bDKK\b/g), SEK: cnt(/\bSEK\b/g), NOK: cnt(/\bNOK\b/g), HUF: cnt(/\bHUF\b|\bFt\b/g), CAD: cnt(/\bCAD\b|C\$/g) };
  const best = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  return best[1] > c.EUR ? best[0] : 'EUR';
}

export function parseReceipt(text) {
  const t = text || '';
  const currency = findCurrency(t);
  const r = { currency, date: findDate(t, currency === 'USD' || currency === 'CAD'), amount: findAmount(t), merchant: findMerchant(t), category: '', vat: '', liters: '' };
  for (const rule of RULES) if (rule.re.test(t)) { r.category = rule.cat; break; }
  const vat = t.match(/(?<!\d)(19|7)[,.]?0{0,2}\s?%/);
  if (vat) r.vat = vat[1];
  const lit = t.match(/(\d{1,3}[,.]\d{2,3})\s?(?:l\b|ltr|liter)/i);
  if (lit) r.liters = lit[1].replace('.', ',');
  if (r.category === 'tanken' && !r.liters) { const l2 = t.match(/(?:menge|liter)\D{0,10}(\d{1,3}[,.]\d{2,3})/i); if (l2) r.liters = l2[1].replace('.', ','); }
  return r;
}
