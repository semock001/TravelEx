import { db, uid, requestPersist } from './db.js';
import * as C from './calc.js';
import { prepareFile, recognize, parseReceipt, renderPdfPagesAsJpeg, CURRENCIES } from './ocr.js';
import { buildXlsx, readRates } from './excel.js';
import { buildPdf } from './pdf.js';
import { initCloud, cloudOf, cloudProvider, cloudConnected, connect as cloudConnect, disconnect as cloudDisconnect, googleId, dropboxKey, CLOUD_NAMES } from './cloud.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const wdOf = (iso) => WD[(new Date(C.toUTC(iso)).getUTCDay() + 6) % 7];
const parseNum = (v) => { if (v === '' || v === null || v === undefined) return 0; return parseFloat(String(v).replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) || 0; };
const numStr = (n) => (n || n === 0 ? String(n).replace('.', ',') : '');

export const APP_VERSION = '3.1';
export const APP_DATE = '04.12.2026';
const DEFAULTS = { zahlungen: [], pauschalenExtra: [], pauschalenHidden: [], cloud: { provider: 'none' }, gClientId: '', dbxKey: '', lastBackup: null, autoBackup: true, theme: 'system', mitarbeiter: '', firmenname: '', kollegen: [], kuerzel: '', land: 'D', vonZeit: '07:00', bisZeit: '17:00', kmRate: 0.30, kennzeichen: '', ocr: true };
const S = { settings: { ...DEFAULTS }, trips: [], receipts: [], route: '' };

// ---------------- Daten ----------------
async function load() {
  S.settings = { ...DEFAULTS, ...((await db.get('kv', 'settings')) || {}) };
  S.trips = await db.all('trips');
  S.receipts = await db.all('receipts');
}
const saveSettings = () => db.put('kv', S.settings, 'settings');
const tripById = (id) => S.trips.find((t) => t.id === id);
const receiptsOf = (id) => S.receipts.filter((r) => r.tripId === id);
const sortedTrips = () => [...S.trips].sort((a, b) => (b.von || '').localeCompare(a.von || '') || (b.created || 0) - (a.created || 0));
// Vorgang = Gruppe von Abschnitten (Zwischenstopps); ohne groupId ist die Reise ihr eigener Vorgang
const gid = (t) => t.groupId || t.id;
const legsOf = (g) => S.trips.filter((t) => gid(t) === g).sort((a, b) => (a.von || '').localeCompare(b.von || '') || (a.created || 0) - (b.created || 0));
function ctxOf(t) { const legs = legsOf(gid(t)); const i = legs.indexOf(t); return { prev: legs[i - 1] || null, next: legs[i + 1] || null, multi: legs.length > 1 }; }
const kollegen = () => S.settings.kollegen || [];
const personOf = (t) => (t.mitarbeiterId ? kollegen().find((k) => k.id === t.mitarbeiterId) : null);
function settingsFor(t) { const p = personOf(t); return p ? { ...S.settings, mitarbeiter: p.name, kuerzel: p.kuerzel || S.settings.kuerzel } : S.settings; }
const personLabel = (t) => { const p = personOf(t); return p ? (p.kuerzel || p.name.split(',')[0]) : ''; };
const sheetsOfTrip = (t) => C.computeTrip(t, receiptsOf(t.id), settingsFor(t), ctxOf(t));
const sheetOf = (t, monday) => C.computeWeek(t, receiptsOf(t.id), monday, settingsFor(t), ctxOf(t));
const weeksOf = (t) => C.weeksOfTrip(t, receiptsOf(t.id), ctxOf(t));
function groupsSorted() {
  const ids = [...new Set(S.trips.map(gid))];
  return ids.map((g) => legsOf(g)).sort((a, b) => (b[0].von || '').localeCompare(a[0].von || '') || (b[0].created || 0) - (a[0].created || 0));
}
const saveTimers = {};
function saveTrip(t, delay = 300) { clearTimeout(saveTimers[t.id]); saveTimers[t.id] = setTimeout(() => db.put('trips', t), delay); }
async function saveReceipt(r) { const i = S.receipts.findIndex((x) => x.id === r.id); if (i >= 0) S.receipts[i] = r; else S.receipts.push(r); await db.put('receipts', r); }

function newTrip(base) {
  const st = S.settings; const last = sortedTrips()[0];
  const t = {
    id: uid(), created: Date.now(), name: '', nach: '', von: today(), vonZeit: st.vonZeit, bis: today(), bisZeit: st.bisZeit, land: st.land,
    uebernachtung: 'hotel', hotelName: '', hotelBuchung: 'firma', fruehstueck: true, kennzeichen: st.kennzeichen || last?.kennzeichen || '',
    mahlzeiten: [], vorschussBank: '', vorschussKasse: '', privatKennzeichen: '', privatKm: '', reisetage: true, exported: {}, ...base,
  };
  return t;
}

// ---------------- UI-Helfer ----------------
let toastTimer;
function toast(msg, action) {
  const el = $('#toast'); el.innerHTML = h(msg) + (action ? `<button>${h(action.label)}</button>` : '');
  if (action) el.querySelector('button').onclick = () => { el.classList.remove('show'); action.fn(); };
  el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), action ? 6000 : 3000);
}
function dialog(html, onMount) {
  const d = $('#dlg'); $('#dlgBody').onsubmit = null; $('#dlgBody').innerHTML = html;
  $$('[data-close]', d).forEach((b) => (b.onclick = () => closeDialog()));
  onMount?.(d); if (!d.open) d.showModal(); return d;
}
// Ergebnis eines Dialogs über seine Knöpfe (data-r) ermitteln – nicht über das 'close'-Ereignis,
// denn das Schließen eines vorherigen Dialogs würde sonst sofort als „Abbrechen“ gewertet.
function dialogResult(pick) {
  return new Promise((res) => {
    const d = $('#dlg'); let done = false;
    const finish = (v) => { if (done) return; done = true; const out = pick(v); closeDialog(); res(out); };
    $$('[data-r]', d).forEach((b) => (b.onclick = (e) => { e.preventDefault(); finish(b.dataset.r); }));
    $('#dlgBody').onsubmit = (e) => { e.preventDefault(); finish('yes'); };
    d.addEventListener('cancel', () => finish('no'), { once: true });
  });
}
function freshView(html) { const old = $('#view'); const n = old.cloneNode(false); n.innerHTML = html; old.replaceWith(n); return n; }
function closeDialog() { const d = $('#dlg'); if (d.open) d.close(); }
function confirmDlg(text, okLabel = 'OK', danger = false) {
  return new Promise((res) => {
    dialog(`<h3>${h(text)}</h3><div class="btn-row end"><button type="button" class="btn" data-r="no">Abbrechen</button><button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-r="yes">${h(okLabel)}</button></div>`);
    dialogResult((v) => v === 'yes').then(res);
  });
}
function askText(title, label) {
  return new Promise((res) => {
    dialog(`<h3>${h(title)}</h3><label class="f"><span>${h(label)}</span><input type="text" id="askI" autocomplete="off"></label>
      <div class="btn-row end"><button type="button" class="btn" data-r="no">Abbrechen</button><button type="button" class="btn primary" data-r="yes">OK</button></div>`, () => setTimeout(() => $('#askI').focus(), 50));
    dialogResult((v) => (v === 'yes' ? $('#askI').value.trim() : null)).then(res);
  });
}
function datalist(id, values) { return `<datalist id="${id}">${[...new Set(values.filter(Boolean))].map((v) => `<option value="${h(v)}">`).join('')}</datalist>`; }
const hist = (key) => sortedTrips().map((t) => t[key]);

function download(bytes, name, type) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function resultDialog(bytes, name, type, extra = '') {
  const blob = new Blob([bytes], { type }); const file = new File([blob], name, { type });
  const canShare = navigator.canShare && navigator.canShare({ files: [file] });
  const size = blob.size > 1e6 ? (blob.size / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.ceil(blob.size / 1e3) + ' KB';
  dialog(`<h3>Fertig</h3><p style="margin:0 0 14px"><b>${h(name)}</b><br><small style="color:var(--muted)">${size}</small></p>${extra}
    <div class="btn-row end"><button class="btn" type="button" data-close>Schließen</button>
    ${type === 'application/pdf' ? '<button class="btn" type="button" id="rOpen">Öffnen</button>' : ''}
    ${canShare ? '<button class="btn" type="button" id="rShare">Teilen</button>' : ''}
    <button class="btn primary" type="button" id="rDl">Speichern</button></div>`, () => {
    $('#rDl').onclick = () => download(blob, name);
    if ($('#rOpen')) $('#rOpen').onclick = () => window.open(URL.createObjectURL(blob), '_blank');
    if ($('#rShare')) $('#rShare').onclick = () => navigator.share({ files: [file], title: name }).catch(() => {});
  });
}

// ---------------- Routing ----------------
function go(hash) { if (location.hash !== hash) location.hash = hash; else render(); }
window.addEventListener('hashchange', render);
$('#btnBack').onclick = () => go('#/');
$('#btnSettings').onclick = () => go('#/settings');
$('#btnExport').onclick = () => go('#/export');
$('#btnStats').onclick = () => go('#/stats');

function setHeader(title, back) { $('#title').textContent = title; $('#btnBack').hidden = !back; }
function render() {
  const [, view, id] = location.hash.split('/');
  S.route = view || '';
  window.scrollTo(0, 0);
  if (view === 'trip' && tripById(id)) return renderTrip(tripById(id));
  if (view === 'export') return renderExport(id);
  if (view === 'settings') return renderSettings();
  if (view === 'stats') return renderStats();
  if (view === 'share') return receiveShared();
  return renderList();
}

// ---------------- Liste ----------------
function tripSaldo(t) { return C.r2(sheetsOfTrip(t).reduce((s, w) => s + w.totals.saldo, 0)); }
const groupSaldo = (legs) => C.r2(legs.reduce((s, t) => s + tripSaldo(t), 0));
function dateRange(von, bis) {
  if (!von) return '';
  if (bis && bis !== von) return `${wdOf(von)} ${C.fmtDate(von, von.slice(0, 4) !== bis.slice(0, 4))} – ${wdOf(bis)} ${C.fmtDate(bis)}`;
  return `${wdOf(von)} ${C.fmtDate(von)}`;
}
const saldoHtml = (v) => `<span class="sum ${v > 0 ? 'neg' : ''}">${v > 0 ? '-' : ''}${C.fmtEur(Math.abs(v))}</span>`;

const F = { who: 'all', q: '' };
function groupMatches(legs) {
  const t = legs[0];
  if (F.who === 'me' && t.mitarbeiterId) return false;
  if (F.who === 'col' && !t.mitarbeiterId) return false;
  if (F.who === 'open' && !legs.some((l) => weeksOf(l).some((w) => !l.exported?.[w]))) return false;
  if (F.q) { const q = F.q.toLowerCase(); const hay = legs.map((l) => [l.name, l.nach, l.hotelName, personOf(l)?.name].join(' ')).join(' ').toLowerCase(); if (!hay.includes(q)) return false; }
  return true;
}
function renderList() {
  setHeader('Reisekosten', false);
  const all = groupsSorted();
  const groups = all.filter(groupMatches);
  let html = '';
  if (all.length > 1) html += `<div class="filters"><div class="seg" id="fWho">${[['all', 'Alle'], ['me', 'Ich'], ['col', 'Kollegen'], ['open', 'Offen']].map(([v, l]) => `<button type="button" data-f="${v}" class="${F.who === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    <input type="search" id="fQ" placeholder="Suchen (Vorgang, Ort, Kollege)" value="${h(F.q)}"></div>`;
  if (all.length && !groups.length) html += '<div class="card empty">Keine Treffer.</div>';
  html += backupHint();
  if (!S.settings.mitarbeiter) html += `<div class="banner" id="goSettings">Bitte zuerst einmal deinen Namen (wie in der Excel-Liste) in den Einstellungen eintragen ›</div>`;
  if (!all.length) {
    html += `<div class="card empty"><p style="font-size:1.05rem;color:var(--ink);font-weight:600">Noch keine Reisen</p><p>Lege eine Reise mit Name, Ziel und Datum an. Belege fotografierst du direkt dazu – Excel-Listen und PDF entstehen daraus automatisch.</p></div>`;
  }
  let month = '';
  for (const legs of groups) {
    const t = legs[0]; const last = legs[legs.length - 1];
    const m = t.von ? new Date(C.toUTC(t.von)).toLocaleDateString('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
    if (m !== month) { month = m; html += `<div class="month">${h(m)}</div>`; }
    const rcs = legs.flatMap((l) => receiptsOf(l.id)); const check = rcs.filter((r) => r.status === 'check' || r.status === 'processing').length;
    const wk = new Map(); legs.forEach((l) => weeksOf(l).forEach((w) => wk.set(w, (wk.get(w) ?? true) && !!l.exported?.[w])));
    const weeks = [...wk.keys()].sort();
    const pl = personLabel(t);
    const chips = `${pl ? `<span class="chip">👤 ${h(pl)}</span>` : ''}${weeks.map((w) => `<span class="chip ${wk.get(w) ? 'ok' : 'grey'}">KW ${C.isoWeek(w)}${wk.get(w) ? ' ✓' : ''}</span>`).join('')}
        ${rcs.length ? `<span class="chip">${rcs.length} Beleg${rcs.length > 1 ? 'e' : ''}</span>` : ''}
        ${check ? `<span class="chip warn">${check} prüfen</span>` : ''}`;
    if (legs.length === 1) {
      html += `<button class="card trip ${t.mitarbeiterId ? 'colleague' : ''}" data-id="${t.id}">
      <div class="row1"><span class="name">${h(t.name || 'Ohne Namen')}</span>${saldoHtml(tripSaldo(t))}</div>
      <div class="meta"><span>${h(dateRange(t.von, t.bis))}</span>${t.nach && t.nach !== t.name ? `<span>→ ${h(t.nach)}</span>` : ''}${chips}</div></button>`;
    } else {
      html += `<div class="card group ${t.mitarbeiterId ? 'colleague' : ''}">
      <div class="row1"><span class="name">${h(t.name || 'Ohne Namen')} <span class="chip grey">${legs.length} Abschnitte</span></span>${saldoHtml(groupSaldo(legs))}</div>
      <div class="meta"><span>${h(dateRange(t.von, last.bis))}</span>${chips}</div>
      <div class="legs">${legs.map((l) => `<button class="leg" data-id="${l.id}"><span>→ ${h(l.nach || l.name)} <small>${h(l.land)}</small></span><span class="ld">${h(dateRange(l.von, l.bis))}</span>${saldoHtml(tripSaldo(l))}</button>`).join('')}</div>
      <div class="btn-row" style="margin-top:8px"><button class="btn small" data-gexp="${gid(t)}">⇩ Abrechnung Vorgang</button></div></div>`;
    }
  }
  html += `<div class="fab-bar"><button class="btn big" id="fabBeleg">📷 Beleg</button><button class="btn big primary" id="fabTrip">＋ Reise</button></div>`;
  freshView(html);
  $$('.trip, .leg').forEach((b) => (b.onclick = () => go('#/trip/' + b.dataset.id)));
  $$('[data-gexp]').forEach((b) => (b.onclick = () => go('#/export/' + b.dataset.gexp)));
  $$('#fWho button').forEach((b) => (b.onclick = () => { F.who = b.dataset.f; renderList(); }));
  if ($('#fQ')) $('#fQ').oninput = (e) => { F.q = e.target.value; clearTimeout(F.t); F.t = setTimeout(() => { const pos = e.target.selectionStart; renderList(); const q = $('#fQ'); q.focus(); q.setSelectionRange(pos, pos); }, 250); };
  $('#fabTrip').onclick = () => newTripDialog();
  $('#fabBeleg').onclick = () => pickFiles(null);
  if ($('#goSettings')) $('#goSettings').onclick = () => go('#/settings');
  if ($('#dueBtn')) $('#dueBtn').onclick = () => runBackup(true);
  if ($('#dueFile')) $('#dueFile').onclick = backupExport;
}

const personSelect = (id, sel) => kollegen().length ? `<label class="f"><span>für</span><select id="${id}"><option value="">Mich (${h(S.settings.mitarbeiter || 'eigene Daten')})</option>${kollegen().map((k) => `<option value="${k.id}" ${sel === k.id ? 'selected' : ''}>${h(k.name)}</option>`).join('')}</select></label>` : '';

// Schnellanlage: nur Name / nach / von / bis
function newTripDialog() {
  const nextMon = C.addDays(C.mondayOf(today()), 7);
  const thisMon = C.mondayOf(today());
  dialog(`<h3>Neue Reise</h3>
    <label class="f"><span>Name / Vorgang</span><input type="text" id="nName" list="dlNames" placeholder="z. B. Baustelle Musterstadt" autocomplete="off"></label>
    <label class="f"><span>nach (Ort)</span><input type="text" id="nNach" list="dlNach" autocomplete="off"></label>
    ${personSelect('nPerson', '')}
    <div class="grid2"><label class="f"><span>von</span><input type="date" id="nVon" value="${today()}"></label><label class="f"><span>bis</span><input type="date" id="nBis" value="${today()}"></label></div>
    <div class="btn-row" style="margin:-4px 0 14px">
      <button type="button" class="btn small" data-r="${thisMon},${C.addDays(thisMon, 3)}">Diese Woche Mo–Do</button>
      <button type="button" class="btn small" data-r="${nextMon},${C.addDays(nextMon, 3)}">Nächste Mo–Do</button>
      <button type="button" class="btn small" data-r="${nextMon},${C.addDays(nextMon, 4)}">Nächste Mo–Fr</button>
    </div>
    ${datalist('dlNames', hist('name'))}${datalist('dlNach', hist('nach'))}
    <div class="btn-row end"><button class="btn" type="button" data-close>Abbrechen</button><button class="btn primary" value="ok" id="nOk">Anlegen</button></div>`, () => {
    $$('[data-r]').forEach((b) => (b.onclick = () => { const [a, z] = b.dataset.r.split(','); $('#nVon').value = a; $('#nBis').value = z; }));
    $('#nVon').onchange = () => { if ($('#nBis').value < $('#nVon').value) $('#nBis').value = $('#nVon').value; };
    $('#nName').oninput = () => { // bekannte Reise -> Ziel übernehmen
      const p = sortedTrips().find((t) => t.name && t.name === $('#nName').value);
      if (p && !$('#nNach').value) $('#nNach').value = p.nach || '';
    };
    setTimeout(() => $('#nName').focus(), 50);
    $('#nOk').onclick = async (e) => {
      e.preventDefault();
      const name = $('#nName').value.trim(); const von = $('#nVon').value; let bis = $('#nBis').value || von;
      if (!name) { $('#nName').focus(); return; }
      if (bis < von) bis = von;
      const prev = sortedTrips().find((t) => t.name === name);
      const base = prev ? { uebernachtung: prev.uebernachtung, hotelName: prev.hotelName, hotelBuchung: prev.hotelBuchung, fruehstueck: prev.fruehstueck, kennzeichen: prev.kennzeichen, land: prev.land, vonZeit: prev.vonZeit, bisZeit: prev.bisZeit } : {};
      const pid = $('#nPerson')?.value || '';
      const pk = pid ? kollegen().find((k) => k.id === pid) : null;
      const t = newTrip({ ...base, ...(pk && !prev ? { kennzeichen: pk.kennzeichen || '' } : {}), name, nach: $('#nNach').value.trim() || name, von, bis, mitarbeiterId: pid || undefined });
      S.trips.push(t); await db.put('trips', t); requestPersist();
      closeDialog(); go('#/trip/' + t.id);
    };
  });
}

// ---------------- Reise bearbeiten ----------------
function renderTrip(t) {
  setHeader(t.name || 'Reise', true);
  const multi = () => C.isMultiDay(t);
  const laender = Object.keys(C.LAENDER).map((l) => `<option ${l === t.land ? 'selected' : ''}>${h(l)}</option>`).join('');
  const v = freshView(`
  <div id="legNav"></div>
  <div class="card">
    <h2>Reise</h2>
    <label class="f"><span>Name / Vorgang</span><input type="text" data-k="name" value="${h(t.name)}" list="dlNames" autocomplete="off"></label>
    <div class="ortland"><label class="f"><span>nach (Ort)</span><input type="text" data-k="nach" value="${h(t.nach)}" list="dlNach" autocomplete="off"></label>
    <label class="f"><span>Land</span><select data-k="land">${laender}</select></label></div>
    <div class="lbl">von</div><div class="dt" style="margin-bottom:12px"><input type="date" data-k="von" value="${t.von}"><input type="time" data-k="vonZeit" value="${t.vonZeit || ''}"></div>
    <div class="lbl">bis</div><div class="dt" style="margin-bottom:12px"><input type="date" data-k="bis" value="${t.bis}"><input type="time" data-k="bisZeit" value="${t.bisZeit || ''}"></div>
    <div id="secNight">
      <div class="lbl">Übernachtung</div>
      <div class="seg" data-seg="uebernachtung"><button type="button" data-v="hotel">Hotel</button><button type="button" data-v="pauschale">Pauschale</button></div>
      <label class="f" id="fHotel"><span id="lHotel">Hotel</span><input type="text" data-k="hotelName" value="${h(t.hotelName)}" list="dlHotel" autocomplete="off"></label>
      <div id="fBuchung"><div class="lbl">Hotel gebucht durch</div><div class="seg" data-seg="hotelBuchung"><button type="button" data-v="firma">Firma bucht</button><button type="button" data-v="selbst">Selbst gebucht</button></div></div>
      <label class="check"><input type="checkbox" data-k="fruehstueck" ${t.fruehstueck ? 'checked' : ''}> Frühstücksabzug</label>
    </div>
    <label class="f" style="margin-top:8px"><span>Fahrzeug (Kennzeichen, optional)</span><input type="text" data-k="kennzeichen" value="${h(t.kennzeichen)}" list="dlKz" placeholder="z. B. HI AK 640" autocomplete="off"></label>
    <details class="more" ${t.mahlzeiten?.length || t.vorschussBank || t.vorschussKasse || t.privatKm || t.reisetage === false ? 'open' : ''}>
      <summary>Mahlzeiten, Vorschuss & mehr</summary>
      <div class="inner">
        <div class="lbl">Bezahlte / gestellte Mahlzeiten (Abzug)</div>
        <div id="meals"></div>
        <button type="button" class="btn small" id="addMeal" style="margin-bottom:14px">＋ Mahlzeit</button>
        <div class="grid2"><label class="f"><span>Vorschuss Bank €</span><input type="text" inputmode="decimal" data-k="vorschussBank" data-num value="${h(numStr(t.vorschussBank))}"></label>
        <label class="f"><span>Vorschuss Kasse €</span><input type="text" inputmode="decimal" data-k="vorschussKasse" data-num value="${h(numStr(t.vorschussKasse))}"></label></div>
        <label class="f" id="fVW"><span>Vorschuss abrechnen in</span><select data-k="vorschussWoche" id="selVW"></select></label>
        <div class="grid2"><label class="f"><span>Privat-PKW Kennzeichen</span><input type="text" data-k="privatKennzeichen" value="${h(t.privatKennzeichen)}"></label>
        <label class="f"><span>Privat-PKW km</span><input type="text" inputmode="numeric" data-k="privatKm" data-num value="${h(numStr(t.privatKm))}"></label></div>
        <label class="check"><input type="checkbox" data-k="reisetage" ${t.reisetage !== false ? 'checked' : ''}> Reisetage / Spesen abrechnen (aus = nur Belege)</label>
      </div>
    </details>
  </div>
  <div class="card">
    <h2>Belege <span class="spacer"></span><span id="rcSum"></span></h2>
    <div id="rcList"></div>
    <div class="btn-row" style="margin-top:10px"><button class="btn primary" id="rcCam">📷 Foto</button><button class="btn" id="rcFile">📎 Datei / PDF</button><button class="btn" id="rcManual">✎ Manuell</button></div>
  </div>
  <div class="card"><h2>Abrechnung <span class="spacer"></span><span id="gTotal"></span></h2><div id="weeks"></div>
    <div class="btn-row" id="gExp" style="margin-top:6px"><button class="btn primary small" id="gPdf">PDF Vorgang</button><button class="btn small" id="gXl">Excel Vorgang</button></div></div>
  <div class="card"><h2>Vorgang</h2>
    ${personSelect('tPerson', t.mitarbeiterId || '')}
    <div class="btn-row">
      <button class="btn small" id="addLeg">＋ Zwischenstopp / Abschnitt</button>
      <button class="btn small" id="joinLeg">⛓ Mit Reise verbinden</button>
      <button class="btn small" id="splitLeg" ${ctxOf(t).multi ? '' : 'hidden'}>Aus Vorgang lösen</button>
      <button class="btn small" id="copyG">⧉ Für Kollegen kopieren</button>
      <button class="btn small" id="shareG">↗ Weitergeben</button>
    </div>
  </div>
  <div class="btn-row" style="justify-content:space-between;margin:8px 0 20px">
    <button class="btn" id="dupTrip">⧉ Folgewochen / Serie</button>
    <button class="btn danger" id="delTrip">${ctxOf(t).multi ? 'Abschnitt löschen' : 'Reise löschen'}</button>
  </div>
  ${datalist('dlNames', hist('name'))}${datalist('dlNach', hist('nach'))}${datalist('dlHotel', hist('hotelName'))}${datalist('dlKz', [...hist('kennzeichen'), S.settings.kennzeichen])}`);

  const refresh = () => {
    $('#secNight').hidden = !multi();
    $$('.seg', v).forEach((sg) => $$('button', sg).forEach((b) => b.classList.toggle('on', t[sg.dataset.seg] === b.dataset.v)));
    const hotel = t.uebernachtung === 'hotel';
    $('#fBuchung').hidden = !hotel;
    $('#lHotel').textContent = hotel ? 'Hotel' : 'Unterkunft (optional)';
    setHeader(t.name || 'Reise', true);
    renderWeeks(t); renderMeals(); renderVW();
  };
  const renderVW = () => {
    const ws = []; if (t.von && t.bis) for (let m = C.mondayOf(t.von); m <= t.bis; m = C.addDays(m, 7)) ws.push(m);
    if (t.vorschussWoche && !ws.includes(t.vorschussWoche)) t.vorschussWoche = '';
    $('#fVW').hidden = ws.length < 2;
    $('#selVW').innerHTML = ws.map((m, i) => `<option value="${i === 0 ? '' : m}" ${(t.vorschussWoche || '') === (i === 0 ? '' : m) ? 'selected' : ''}>KW ${C.isoWeek(m)} (${C.fmtDate(m, false)})</option>`).join('');
  };
  const renderMeals = () => {
    const days = []; if (t.von && t.bis) for (let d = t.von; d <= t.bis && days.length < 62; d = C.addDays(d, 1)) days.push(d);
    $('#meals').innerHTML = (t.mahlzeiten || []).map((m, i) => `<div class="meal" data-i="${i}">
      <select data-mk="datum">${days.map((d) => `<option value="${d}" ${d === m.datum ? 'selected' : ''}>${wdOf(d)} ${C.fmtDate(d, false)}</option>`).join('')}${days.includes(m.datum) ? '' : `<option selected value="${m.datum}">${C.fmtDate(m.datum)}</option>`}</select>
      <button type="button" class="toggle ${m.mittag ? 'on' : ''}" data-mt="mittag">Mittag</button>
      <button type="button" class="toggle ${m.abend ? 'on' : ''}" data-mt="abend">Abend</button>
      <button type="button" class="btn small ghost" data-mdel aria-label="Entfernen">✕</button></div>`).join('');
  };

  v.addEventListener('input', (e) => {
    const k = e.target.dataset.k; if (!k) return;
    let val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (e.target.dataset.num !== undefined) val = val === '' ? '' : parseNum(val);
    t[k] = val;
    if (k === 'name') legsOf(gid(t)).forEach((l) => { if (l !== t) { l.name = val; saveTrip(l); } });
    if (k === 'von' && t.bis < t.von) { t.bis = t.von; $('[data-k=bis]').value = t.bis; }
    if (k === 'uebernachtung' || k === 'von' || k === 'bis') refresh(); else { renderWeeks(t); setHeader(t.name || 'Reise', true); }
    if (k === 'nach' || k === 'von' || k === 'bis') renderLegNav();
    saveTrip(t);
  });
  v.addEventListener('change', (e) => {
    if (e.target.dataset.k === 'bis' && t.bis < t.von) { t.von = t.bis; $('[data-k=von]').value = t.von; refresh(); saveTrip(t); }
    if (e.target.dataset.mk) { const i = +e.target.closest('.meal').dataset.i; t.mahlzeiten[i].datum = e.target.value; saveTrip(t); renderWeeks(t); }
  });
  v.addEventListener('click', (e) => {
    const sb = e.target.closest('.seg button');
    if (sb) { const k = sb.parentElement.dataset.seg; t[k] = sb.dataset.v; if (k === 'uebernachtung') { t.fruehstueck = sb.dataset.v === 'hotel'; $('[data-k=fruehstueck]').checked = t.fruehstueck; } refresh(); saveTrip(t); return; }
    const mt = e.target.closest('[data-mt]');
    if (mt) { const m = t.mahlzeiten[+mt.closest('.meal').dataset.i]; m[mt.dataset.mt] = !m[mt.dataset.mt]; mt.classList.toggle('on', m[mt.dataset.mt]); saveTrip(t); renderWeeks(t); return; }
    if (e.target.closest('[data-mdel]')) { t.mahlzeiten.splice(+e.target.closest('.meal').dataset.i, 1); renderMeals(); saveTrip(t); renderWeeks(t); }
  });
  function renderLegNav() {
    const legs = legsOf(gid(t));
    $('#legNav').innerHTML = legs.length > 1 ? `<div class="legnav">${legs.map((l, i) => `<button class="${l === t ? 'on' : ''}" data-leg="${l.id}">${i + 1}. ${h(l.nach || l.name)}<small>${C.fmtDate(l.von, false)}–${C.fmtDate(l.bis, false)}</small></button>`).join('')}</div>` : '';
    $$('[data-leg]').forEach((b) => (b.onclick = () => go('#/trip/' + b.dataset.leg)));
  }
  renderLegNav();
  if ($('#tPerson')) $('#tPerson').onchange = (e) => { legsOf(gid(t)).forEach((l) => { l.mitarbeiterId = e.target.value || undefined; saveTrip(l, 0); }); renderWeeks(t); };
  $('#addLeg').onclick = async () => {
    const legs = legsOf(gid(t)); const last = legs[legs.length - 1];
    const g = gid(t); legs.forEach((l) => { if (!l.groupId) { l.groupId = g; saveTrip(l, 0); } });
    const n = newTrip({ name: t.name, nach: '', von: last.bis, bis: last.bis, vonZeit: last.bisZeit, bisZeit: S.settings.bisZeit, land: last.land, kennzeichen: last.kennzeichen, uebernachtung: last.uebernachtung, hotelBuchung: last.hotelBuchung, fruehstueck: last.fruehstueck, groupId: g, mitarbeiterId: t.mitarbeiterId });
    S.trips.push(n); await db.put('trips', n); toast('Abschnitt angelegt – Ort, Land und Datum eintragen'); go('#/trip/' + n.id);
  };
  $('#joinLeg').onclick = () => {
    const mine = gid(t);
    const others = groupsSorted().filter((ls) => gid(ls[0]) !== mine);
    if (!others.length) { toast('Keine andere Reise vorhanden'); return; }
    dialog(`<h3>Mit Reise verbinden</h3><p class="hint">Die gewählte Reise wird Abschnitt dieses Vorgangs (gemeinsame Abrechnung, Tag des Wechsels zählt zum späteren Abschnitt).</p>
      ${others.map((ls) => `<label class="wk"><input type="radio" name="jg" value="${gid(ls[0])}"><div class="info"><b>${h(ls[0].name)}</b> → ${h(ls.map((l) => l.nach).join(', '))}<small>${h(dateRange(ls[0].von, ls[ls.length - 1].bis))}</small></div></label>`).join('')}
      <div class="btn-row end" style="margin-top:12px"><button class="btn" type="button" data-close>Abbrechen</button><button class="btn primary" id="jOk">Verbinden</button></div>`, () => {
      $('#jOk').onclick = async (e) => {
        e.preventDefault(); const sel = $('input[name=jg]:checked'); if (!sel) return;
        const legs = legsOf(mine);
        legs.forEach((l) => { l.groupId = mine; });
        legsOf(sel.value).forEach((l) => { l.groupId = mine; l.name = t.name; l.mitarbeiterId = t.mitarbeiterId; });
        for (const l of S.trips.filter((x) => gid(x) === mine)) await db.put('trips', l);
        closeDialog(); toast('Verbunden'); render();
      };
    });
  };
  $('#splitLeg').onclick = async () => {
    const g = gid(t); const rest = legsOf(g).filter((l) => l !== t);
    t.groupId = undefined; t.id === g && rest.length && rest.forEach((l) => { l.groupId = rest[0].id; });
    for (const l of [t, ...rest]) await db.put('trips', l);
    toast('Abschnitt gelöst'); render();
  };
  $('#shareG').onclick = () => shareGroup(gid(t));
  $('#copyG').onclick = () => copyGroupDialog(gid(t));
  $('#gPdf').onclick = () => exportPdf(groupSel(gid(t)), true, S.settings.perPage || 1);
  $('#gXl').onclick = () => exportExcel(groupSel(gid(t)));
  $('#addMeal').onclick = () => {
    t.mahlzeiten = t.mahlzeiten || [];
    const used = new Set(t.mahlzeiten.map((m) => m.datum));
    let d = t.von; while (used.has(d) && d < t.bis) d = C.addDays(d, 1);
    t.mahlzeiten.push({ datum: d, mittag: true, abend: false }); renderMeals(); saveTrip(t); renderWeeks(t);
  };
  $('#rcCam').onclick = () => pickFiles(t.id, true);
  $('#rcFile').onclick = () => pickFiles(t.id);
  $('#rcManual').onclick = () => openReceipt({ id: uid(), tripId: t.id, created: Date.now(), date: t.von <= today() && today() <= t.bis ? today() : t.von, amount: '', category: 'sonstiges', merchant: '', status: 'manual', isNew: true });
  $('#delTrip').onclick = async () => {
    const n = receiptsOf(t.id).length;
    if (!(await confirmDlg(`Reise „${t.name}“${n ? ` mit ${n} Beleg(en)` : ''} löschen?`, 'Löschen', true))) return;
    for (const r of receiptsOf(t.id)) await db.del('receipts', r.id);
    S.receipts = S.receipts.filter((r) => r.tripId !== t.id); S.trips = S.trips.filter((x) => x.id !== t.id);
    await db.del('trips', t.id);
    const rest = S.trips.filter((x) => x.groupId === t.id || (t.groupId && x.groupId === t.groupId));
    if (rest.length === 1) { rest[0].groupId = undefined; await db.put('trips', rest[0]); }
    else if (rest.length && !t.groupId) { const ng = rest[0].id; for (const l of rest) { l.groupId = ng; await db.put('trips', l); } }
    go(rest.length ? '#/trip/' + legsOf(gid(rest[0]))[0].id : '#/');
  };
  $('#dupTrip').onclick = () => seriesDialog(gid(t));
  refresh(); renderReceipts(t);
}

const groupSel = (g) => legsOf(g).flatMap((l) => weeksOf(l).map((m) => ({ trip: l, monday: m })));
function renderWeeks(t) {
  const el = $('#weeks'); if (!el) return;
  const legs = legsOf(gid(t)); const multi = legs.length > 1;
  const blocks = legs.map((l) => ({ l, sheets: sheetsOfTrip(l) })).filter((b) => b.sheets.length);
  if (!blocks.length) { el.innerHTML = '<div class="empty">Bitte Datum eintragen.</div>'; return; }
  const total = C.r2(blocks.reduce((s, b) => s + b.sheets.reduce((x, w) => x + w.totals.saldo, 0), 0));
  $('#gTotal').innerHTML = multi ? `<span style="text-transform:none;letter-spacing:0;font-size:.95rem;${total > 0 ? 'color:var(--red)' : 'color:var(--ink)'}">Vorgang ${total > 0 ? '-' : ''}${C.fmtEur(Math.abs(total))}</span>` : '';
  $('#gExp').hidden = !multi && blocks[0].sheets.length < 2;
  el.innerHTML = blocks.map(({ l, sheets }) => `${multi ? `<div class="lbl" style="margin:4px 0 6px;${l === t ? 'color:var(--accent-ink)' : ''}">→ ${h(l.nach || l.name)} · ${h(l.land)}</div>` : ''}` + sheets.map((s) => {
    const tt = s.totals;
    const rows = [['Spesen', tt.spesen], ['Verpflegungsabzug', -tt.abzug], ['Belege', tt.belege], ['Hotel', tt.hotel], ['Fahrzeug', tt.fahrzeug], ['Km-Pauschale', tt.kmp], ['Vorschuss', -tt.vorschuss]].filter((r) => r[1]);
    return `<div style="margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><b>KW ${s.kw}</b><span style="color:var(--muted);font-size:.88rem">${C.fmtDate(s.monday, false)} – ${C.fmtDate(C.addDays(s.monday, 6))}</span>
      ${l.exported?.[s.monday] ? `<span class="chip ok">abgegeben ${C.fmtDate(l.exported[s.monday], false)}</span>` : ''}${paidMap()[weekKey(l.id, s.monday)] ? `<span class="chip ok">erstattet ${C.fmtDate(paidMap()[weekKey(l.id, s.monday)].datum, false)}</span>` : ''}</div>
      <table class="sumtbl">${rows.map((r) => `<tr><td>${r[0]}</td><td>${C.fmtEur(r[1])}</td></tr>`).join('')}
      <tr class="total"><td>${h(tt.saldoText)}</td><td>${C.fmtEur(Math.abs(tt.saldo))}</td></tr></table>
      <div class="btn-row" style="margin-top:8px"><button class="btn small" data-xl="${s.monday}" data-l="${l.id}">Excel</button><button class="btn small" data-pdf="${s.monday}" data-l="${l.id}">PDF</button></div></div>`;
  }).join('')).join('');
  $$('[data-xl]', el).forEach((b) => (b.onclick = () => exportExcel([{ trip: tripById(b.dataset.l), monday: b.dataset.xl }])));
  $$('[data-pdf]', el).forEach((b) => (b.onclick = () => exportPdf([{ trip: tripById(b.dataset.l), monday: b.dataset.pdf }], true, S.settings.perPage || 1)));
}

function renderReceipts(t) {
  const el = $('#rcList'); if (!el) return;
  const rcs = receiptsOf(t.id).sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.created - b.created);
  $('#rcSum').textContent = rcs.length ? C.fmtEur(rcs.filter((r) => !r.excluded).reduce((s, r) => s + (Number(r.amount) || 0), 0)) : '';
  if (!rcs.length) { el.innerHTML = '<div class="hint">Noch keine Belege. Foto oder PDF hinzufügen – Datum, Betrag und Art werden automatisch erkannt.</div>'; return; }
  el.innerHTML = rcs.map((r) => `<div class="rc ${r.excluded ? 'excluded' : ''}" data-id="${r.id}">
    <div class="th">${r.thumb ? `<img src="${r.thumb}" alt="">` : r.fileType === 'pdf' ? 'PDF' : '—'}</div>
    <div class="mid"><div class="t">${h(r.merchant || (r.status === 'processing' ? 'Wird erkannt …' : 'Beleg'))}</div>
      <div class="s">${r.date ? C.fmtDate(r.date) : ''} <span class="chip grey">${h(C.catLabel(r.category, S.settings, true) || '–')}</span>
      ${r.status === 'processing' ? '<span class="spin"></span>' : r.status === 'check' ? '<span class="chip warn">prüfen</span>' : ''}${r.excluded ? '<span class="chip grey">nicht abrechnen</span>' : ''}</div></div>
    <div class="amt">${r.amount !== '' && r.amount !== undefined ? C.fmtEur(Number(r.amount)) : ''}${r.currency && r.currency !== 'EUR' && r.origAmount ? `<small style="display:block;color:var(--muted);font-weight:500;text-align:right">${String(r.origAmount).replace('.', ',')} ${r.currency}</small>` : ''}</div></div>`).join('');
  $$('.rc', el).forEach((d) => (d.onclick = () => openReceipt(S.receipts.find((r) => r.id === d.dataset.id))));
}

function refreshCurrent() {
  const [, view, id] = location.hash.split('/');
  if (view === 'trip' && tripById(id)) { renderReceipts(tripById(id)); renderWeeks(tripById(id)); }
  else if (!view || view === '') renderList();
}

// ---------------- Währung ----------------
// Kurs als "1 € = x Fremdwährung" (EZB-Referenzkurs über frankfurter.app)
const rateCache = {};
async function fetchRate(cur, date) {
  const key = cur + date; if (rateCache[key]) return rateCache[key];
  const d = date && date <= today() ? date : 'latest';
  const res = await fetch(`https://api.frankfurter.app/${d}?from=EUR&to=${cur}`);
  if (!res.ok) throw new Error('Kurs nicht abrufbar');
  const j = await res.json(); const v = j.rates?.[cur]; if (!v) throw new Error('Kurs unbekannt');
  return (rateCache[key] = v);
}
const toEur = (orig, rate) => (orig && rate ? C.r2(orig / rate) : 0);

// Reise-Auswahl (eigene zuerst, Kollegen gruppiert)
function tripOptions(selId) {
  const opt = (t) => `<option value="${t.id}" ${t.id === selId ? 'selected' : ''}>${h(t.name)}${t.nach && t.nach !== t.name ? ' → ' + h(t.nach) : ''} · ${C.fmtDate(t.von, false)}–${C.fmtDate(t.bis, false)}</option>`;
  const ts = sortedTrips(); const mine = ts.filter((t) => !t.mitarbeiterId);
  let html = `<optgroup label="Meine Reisen">${mine.map(opt).join('')}</optgroup>`;
  for (const k of kollegen()) { const kt = ts.filter((t) => t.mitarbeiterId === k.id); if (kt.length) html += `<optgroup label="${h(k.name)}">${kt.map(opt).join('')}</optgroup>`; }
  return html;
}

// ---------------- Belege ----------------
let pickTarget = null;
function pickFiles(tripId, camera = false) {
  if (!S.trips.length) { toast('Bitte zuerst eine Reise anlegen'); return; }
  if (tripId === null) return chooseTripDialog((tid, cam) => { pickTarget = tid; const inp = cam ? $('#fileCamera') : $('#fileAny'); inp.value = ''; inp.click(); });
  pickTarget = tripId; const inp = camera ? $('#fileCamera') : $('#fileAny'); inp.value = ''; inp.click();
}
// Auswahl, zu welcher Reise ein Beleg gehört (automatisch = eigene Reise nach Belegdatum)
function chooseTripDialog(onPick, title = 'Beleg hinzufügen – zu welcher Reise?') {
  const t0 = today(); const dist = (t) => (t.von <= t0 && t0 <= t.bis ? 0 : Math.min(Math.abs(C.daysBetween(t.von, t0)), Math.abs(C.daysBetween(t.bis, t0))));
  const near = [...S.trips].sort((a, b) => dist(a) - dist(b) || (a.mitarbeiterId ? 1 : 0) - (b.mitarbeiterId ? 1 : 0)).slice(0, 8);
  dialog(`<h3>${h(title)}</h3>
    <label class="wk"><input type="radio" name="ct" value="" checked><div class="info"><b>Automatisch</b><small>Meine Reise passend zum Belegdatum</small></div></label>
    ${near.map((t) => `<label class="wk ${t.mitarbeiterId ? 'colleague' : ''}"><input type="radio" name="ct" value="${t.id}"><div class="info"><b>${h(t.name)}</b>${t.nach && t.nach !== t.name ? ' → ' + h(t.nach) : ''}<small>${h(dateRange(t.von, t.bis))}${personLabel(t) ? ' · 👤 ' + h(personLabel(t)) : ''}</small></div></label>`).join('')}
    <div class="btn-row end" style="margin-top:12px"><button class="btn" type="button" data-close>Abbrechen</button><button class="btn" type="button" id="ctFile">📎 Datei</button><button class="btn primary" type="button" id="ctCam">📷 Foto</button></div>`, () => {
    const go2 = (cam) => { const v = $('input[name=ct]:checked')?.value || null; closeDialog(); onPick(v, cam); };
    $('#ctFile').onclick = () => go2(false); $('#ctCam').onclick = () => go2(true);
    if (onPick.length < 2) { $('#ctFile').textContent = 'Übernehmen'; $('#ctCam').hidden = true; }
  });
}
['#fileCamera', '#fileAny'].forEach((s) => $(s).addEventListener('change', (e) => { const files = [...e.target.files]; if (files.length) addFiles(files, pickTarget); }));

// Automatische Zuordnung: nur eigene Reisen (Kollegen-Reisen nur bei manueller Auswahl)
function tripCandidates(date) {
  const own = sortedTrips().filter((t) => !t.mitarbeiterId);
  const pool = own.length ? own : sortedTrips();
  if (!date) return [];
  const hits = pool.filter((t) => t.von <= date && date <= t.bis);
  if (hits.length) return hits;
  return pool.filter((t) => C.mondayOf(t.von) === C.mondayOf(date) || C.mondayOf(t.bis) === C.mondayOf(date));
}
function tripForDate(date) {
  const c = tripCandidates(date); if (c.length) return c[0];
  const own = sortedTrips().filter((t) => !t.mitarbeiterId); const pool = own.length ? own : sortedTrips();
  return pool.find((t) => t.von <= today()) || pool[pool.length - 1];
}

let queue = Promise.resolve();
function addFiles(files, tripId) {
  for (const file of files) {
    const r = { id: uid(), tripId: tripId || '__pending', autoAssign: !tripId, created: Date.now(), date: '', amount: '', category: '', merchant: '', status: 'processing' };
    queue = queue.then(() => processFile(file, r)).catch((e) => console.error(e));
  }
  if (files.length > 1) toast(`${files.length} Belege werden erkannt …`);
}
async function processFile(file, r) {
  let prep;
  try { prep = await prepareFile(file); } catch (e) { toast('Datei nicht lesbar: ' + e.message); return; }
  Object.assign(r, { blob: prep.blob, fileType: prep.fileType, thumb: prep.thumb, fileName: file.name });
  if (r.tripId === '__pending') r.tripId = tripForDate(today())?.id;
  await saveReceipt(r); refreshCurrent();
  let text = '';
  if (S.settings.ocr) {
    try { text = await recognize(prep); } catch (e) { console.warn(e); toast('Texterkennung nicht verfügbar (offline?) – bitte Werte eintragen'); }
  } else text = prep.text || '';
  const p = parseReceipt(text);
  r.ocrText = text.slice(0, 5000);
  r.date = p.date || ''; r.amount = p.amount || ''; r.merchant = p.merchant || ''; r.vat = p.vat || ''; r.liters = p.liters || '';
  r.currency = p.currency || 'EUR';
  let fxMissing = false;
  if (r.currency !== 'EUR' && p.amount) {
    r.origAmount = p.amount; r.amount = '';
    try { r.rate = await fetchRate(r.currency, p.date || today()); r.amount = toEur(r.origAmount, r.rate); } catch { fxMissing = true; }
  }
  r.category = p.category || 'sonstiges';
  const trip = tripById(r.tripId);
  if (r.category === 'tanken') r.kennzeichen = trip?.kennzeichen || S.settings.kennzeichen || '';
  if (r.category === 'hotel' && trip && trip.hotelBuchung !== 'selbst' && trip.uebernachtung === 'hotel') r.note = 'Hinweis: Hotel laut Reise „Firma bucht“';
  if (!r.date && trip) r.date = trip.von;
  // Beleg von der Startseite: per erkanntem Datum der passenden Reise zuordnen
  let ambiguous = false;
  if (r.autoAssign && p.date) { const c = tripCandidates(p.date); if (c.length) r.tripId = c[0].id; ambiguous = c.length > 1; }
  delete r.autoAssign;
  r.status = p.amount && p.date && !fxMissing && !ambiguous ? 'ok' : 'check';
  if (ambiguous) r.note = [r.note, 'Mehrere Reisen zum Datum – bitte Reise prüfen'].filter(Boolean).join(' · ');
  await saveReceipt(r); refreshCurrent();
  const t3 = tripById(r.tripId);
  if (!location.hash.startsWith('#/trip/' + r.tripId)) toast(`Beleg ${r.amount ? C.fmtEur(r.amount) : ''} → ${t3?.name || ''}`, { label: 'Öffnen', fn: () => openReceipt(r) });
  else if (r.status === 'check') toast('Beleg bitte prüfen – nicht alles erkannt', { label: 'Öffnen', fn: () => openReceipt(r) });
}

function openReceipt(r) {
  const cats = Object.entries(C.KATEGORIEN);
  const imgUrl = r.blob && r.fileType === 'image' ? URL.createObjectURL(r.blob) : '';
  dialog(`<h3>${r.isNew ? 'Beleg erfassen' : 'Beleg'}</h3>
    ${imgUrl ? `<img class="preview" src="${imgUrl}" id="rPrev" alt="Beleg">` : r.thumb ? `<img class="preview" src="${r.thumb}" id="rPrev" alt="Beleg">` : ''}
    ${r.status === 'check' ? '<div class="ocr-note">⚠ Nicht alles automatisch erkannt – bitte ergänzen.</div>' : ''}
    <div class="cats" id="rCats">${cats.map(([k]) => `<button type="button" data-c="${k}" class="${r.category === k ? 'on' : ''}">${h(C.catLabel(k, S.settings))}</button>`).join('')}</div>
    <div class="grid3"><label class="f"><span>Datum</span><input type="date" id="rDate" value="${h(r.date)}"></label>
    <label class="f"><span id="lAmt">Betrag brutto</span><input type="text" inputmode="decimal" id="rAmt" value="${h(numStr(r.currency && r.currency !== 'EUR' ? r.origAmount : r.amount))}" placeholder="0,00"></label></div>
    <div class="grid3"><label class="f"><span>Währung</span><select id="rCur">${CURRENCIES.map((c) => `<option ${((r.currency || 'EUR') === c) ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    <label class="f" id="fRate"><span>Kurs (1 € = …)</span><div style="display:flex;gap:6px"><input type="text" inputmode="decimal" id="rRate" value="${h(r.rate ? String(r.rate).replace('.', ',') : '')}"><button type="button" class="btn small" id="rRateGet" title="EZB-Kurs zum Belegdatum">EZB</button></div></label></div>
    <div class="hint" id="rEur" style="margin-top:-6px"></div>
    <label class="f"><span>Händler / Beschreibung</span><input type="text" id="rMer" value="${h(r.merchant)}"></label>
    <div class="grid2"><label class="f"><span>MwSt</span><select id="rVat"><option value="">–</option>${['19', '7', '0'].map((x) => `<option ${String(r.vat) === x ? 'selected' : ''} value="${x}">${x} %</option>`).join('')}</select></label>
    <label class="f"><span>Bezahlt</span><select id="rPay">${['privat (Karte)', 'bar', 'Firmenkarte'].map((x) => `<option ${r.payment === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div>
    <div id="rTank"><div class="grid2"><label class="f"><span>Kennzeichen</span><input type="text" id="rKz" value="${h(r.kennzeichen ?? '')}" list="dlKz2"></label><label class="f"><span>Kilometerstand</span><input type="text" inputmode="numeric" id="rKm" value="${h(r.kmStand ?? '')}"></label></div>
      <label class="f"><span>Liter</span><input type="text" inputmode="decimal" id="rLit" value="${h(r.liters ?? '')}"></label></div>
    <div id="rBew"><label class="f"><span>Anlass der Bewirtung</span><input type="text" id="rAnl" value="${h(r.anlass ?? '')}"></label><label class="f"><span>Teilnehmer</span><input type="text" id="rTeil" value="${h(r.teilnehmer ?? '')}"></label></div>
    <label class="f"><span>Notiz</span><input type="text" id="rNote" value="${h(r.note ?? '')}"></label>
    <label class="f"><span>Reise</span><select id="rTrip">${tripOptions(r.tripId)}</select></label>
    <label class="check"><input type="checkbox" id="rExcl" ${r.excluded ? 'checked' : ''}> Nicht abrechnen (z. B. Firmenkarte) – nur als Beleg anhängen</label>
    ${datalist('dlKz2', [...hist('kennzeichen'), S.settings.kennzeichen])}
    <div class="btn-row" style="justify-content:space-between;margin-top:8px">
      <div class="btn-row">${r.isNew ? '' : '<button type="button" class="btn danger small" id="rDel">Löschen</button>'}${r.blob && !r.isNew ? '<button type="button" class="btn small" id="rRe">Neu erkennen</button>' : ''}</div>
      <div class="btn-row"><button class="btn" type="button" data-close>Abbrechen</button><button class="btn primary" id="rSave">Speichern</button></div></div>`, (d) => {
    const vis = () => { const c = $('.cats .on')?.dataset.c; $('#rTank').hidden = c !== 'tanken'; $('#rBew').hidden = c !== 'bewirtung'; };
    const fx = () => {
      const cur = $('#rCur').value; const foreign = cur !== 'EUR';
      $('#fRate').style.visibility = foreign ? 'visible' : 'hidden';
      $('#lAmt').textContent = `Betrag brutto ${foreign ? cur : '€'}`;
      const eur = toEur(parseNum($('#rAmt').value), parseNum($('#rRate').value));
      $('#rEur').textContent = foreign ? (eur ? `= ${C.fmtEur(eur)}` : 'Kurs fehlt – über „EZB“ holen oder eintragen') : '';
    };
    const getRate = async () => { try { const v = await fetchRate($('#rCur').value, $('#rDate').value || today()); $('#rRate').value = String(v).replace('.', ','); fx(); } catch (e) { toast('Kurs nicht abrufbar (offline?) – bitte eintragen'); } };
    $('#rCur').onchange = () => { if ($('#rCur').value !== 'EUR' && !$('#rRate').value) getRate(); fx(); };
    $('#rRateGet').onclick = getRate;
    $('#rAmt').addEventListener('input', fx); $('#rRate').addEventListener('input', fx);
    fx();
    $$('#rCats button').forEach((b) => (b.onclick = () => { $$('#rCats button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); if (b.dataset.c === 'tanken' && !$('#rKz').value) $('#rKz').value = tripById($('#rTrip').value)?.kennzeichen || ''; vis(); }));
    $('#rPay').onchange = () => { if ($('#rPay').value === 'Firmenkarte') $('#rExcl').checked = true; };
    vis();
    if ($('#rPrev')) $('#rPrev').onclick = () => window.open(imgUrl || URL.createObjectURL(r.blob), '_blank');
    if (r.fileType === 'pdf' && $('#rPrev')) $('#rPrev').onclick = () => window.open(URL.createObjectURL(r.blob), '_blank');
    d.addEventListener('close', () => imgUrl && URL.revokeObjectURL(imgUrl), { once: true });
    if (r.isNew) setTimeout(() => $('#rAmt').focus(), 60);
    $('#rSave').onclick = async (e) => {
      e.preventDefault();
      const orig = parseNum($('#rAmt').value); const cur = $('#rCur').value; const rate = parseNum($('#rRate').value);
      if (!orig) { $('#rAmt').focus(); toast('Bitte Betrag eintragen'); return; }
      if (cur !== 'EUR' && !rate) { $('#rRate').focus(); toast('Bitte Kurs eintragen oder „EZB“ tippen'); return; }
      const amt = cur === 'EUR' ? orig : toEur(orig, rate);
      Object.assign(r, {
        currency: cur, origAmount: cur === 'EUR' ? '' : orig, rate: cur === 'EUR' ? '' : rate,
        category: $('.cats .on')?.dataset.c || 'sonstiges', date: $('#rDate').value, amount: amt, merchant: $('#rMer').value.trim(), vat: $('#rVat').value,
        payment: $('#rPay').value, kennzeichen: $('#rKz').value.trim(), kmStand: $('#rKm').value.trim(), liters: $('#rLit').value.trim(),
        anlass: $('#rAnl').value.trim(), teilnehmer: $('#rTeil').value.trim(), note: $('#rNote').value.trim(), tripId: $('#rTrip').value, excluded: $('#rExcl').checked,
        status: r.status === 'processing' ? 'processing' : 'ok',
      });
      delete r.isNew;
      await saveReceipt(r); closeDialog(); refreshCurrent();
    };
    if ($('#rDel')) $('#rDel').onclick = async () => {
      closeDialog();
      if (!(await confirmDlg('Beleg löschen?', 'Löschen', true))) return openReceipt(r);
      S.receipts = S.receipts.filter((x) => x.id !== r.id); await db.del('receipts', r.id); refreshCurrent();
    };
    if ($('#rRe')) $('#rRe').onclick = async () => {
      closeDialog(); r.status = 'processing'; await saveReceipt(r); refreshCurrent();
      const f = new File([r.blob], r.fileName || (r.fileType === 'pdf' ? 'beleg.pdf' : 'beleg.jpg'), { type: r.blob.type });
      queue = queue.then(() => processFile(f, r));
    };
  });
}

// ---------------- Export ----------------
async function getTemplate() {
  const own = await db.get('kv', 'template');
  if (own) return own;
  const res = await fetch('vorlage.xlsx');
  if (!res.ok) throw new Error('Keine Excel-Vorlage gefunden – bitte in den Einstellungen laden.');
  return res.arrayBuffer();
}
// Option: Vorschuss und Übertrag in PDF/Excel weglassen (Saldo dann ohne Vorschuss)
function stripVorschuss(s) {
  if (!S.settings.ohneVorschuss) return s;
  const t = { ...s.totals, vorschuss: 0 };
  t.saldo = C.r2(-t.spesenUndBelege - t.hotel - t.fahrzeug - t.kmp);
  t.saldoText = t.saldo > 0 ? s.totals.saldoText : 'an Mitarbeiter zu zahlen';
  return { ...s, vorschuss: { bank: 0, kasse: 0 }, totals: t, hideVorschuss: true };
}
function sheetsFor(sel) {
  return sel.map(({ trip, monday }) => stripVorschuss(sheetOf(trip, monday)))
    .sort((a, b) => a.monday.localeCompare(b.monday) || a.tripName.localeCompare(b.tripName));
}
function kuerzelFor(sheets) {
  const ks = [...new Set(sheets.map((s) => (settingsFor(tripById(s.tripId)).kuerzel || 'rk').toLowerCase()))];
  return ks.length === 1 ? ks[0] : 'rk';
}
// Plausibilitätsprüfung vor dem Export
function validate(sel) {
  const w = []; const seenG = new Set();
  for (const { trip, monday } of sel) {
    const s = sheetOf(trip, monday); const tag = `KW ${s.kw} ${trip.name}${ctxOf(trip).multi ? ' → ' + (trip.nach || '') : ''}`;
    if (!settingsFor(trip).mitarbeiter) w.push(`${tag}: kein Mitarbeitername (Einstellungen)`);
    const end = C.addDays(monday, 6);
    const rcs = receiptsOf(trip.id).filter((r) => { const d = C.receiptDate(trip, r); return d >= monday && d <= end; });
    for (const r of rcs) {
      const lbl = `${tag}: Beleg ${r.merchant || ''} ${r.date ? C.fmtDate(r.date, false) : ''}`.trim();
      if (r.status === 'check' || r.status === 'processing') w.push(`${lbl} – noch „prüfen“`);
      if (!r.excluded && !(Number(r.amount) > 0)) w.push(`${lbl} – ohne Betrag`);
      if (r.currency && r.currency !== 'EUR' && !r.rate) w.push(`${lbl} – Fremdwährung ohne Kurs`);
      if (r.category === 'tanken' && !r.kmStand) w.push(`${lbl} – Tankbeleg ohne km-Stand`);
      if (r.category === 'bewirtung' && (!r.teilnehmer || !r.anlass)) w.push(`${lbl} – Bewirtung ohne Anlass/Teilnehmer`);
      if (r.date && (r.date < trip.von || r.date > trip.bis)) w.push(`${lbl} – Datum außerhalb der Reise`);
    }
    if (C.isMultiDay(trip) && trip.uebernachtung === 'hotel' && trip.hotelBuchung === 'selbst' && !receiptsOf(trip.id).some((r) => r.category === 'hotel')) w.push(`${tag}: Hotel selbst gebucht, aber kein Hotelbeleg`);
    if (C.isMultiDay(trip) && trip.uebernachtung === 'hotel' && !trip.hotelName) w.push(`${tag}: Hotelname fehlt`);
    const g = gid(trip);
    if (!seenG.has(g)) {
      seenG.add(g); const legs = legsOf(g);
      for (let i = 1; i < legs.length; i++) {
        if (legs[i].von > legs[i - 1].bis) w.push(`${trip.name}: Lücke zwischen „${legs[i - 1].nach}“ (bis ${C.fmtDate(legs[i - 1].bis, false)}) und „${legs[i].nach}“ (ab ${C.fmtDate(legs[i].von, false)})`);
        if (legs[i].von < legs[i - 1].bis) w.push(`${trip.name}: Abschnitte „${legs[i - 1].nach}“ und „${legs[i].nach}“ überschneiden sich`);
      }
    }
  }
  return [...new Set(w)];
}
function confirmValid(sel) {
  const w = validate(sel); if (!w.length) return Promise.resolve(true);
  return new Promise((res) => {
    dialog(`<h3>Bitte prüfen (${w.length})</h3><ul style="margin:0 0 14px;padding-left:18px;max-height:45vh;overflow:auto">${w.map((x) => `<li style="margin-bottom:6px">${h(x)}</li>`).join('')}</ul>
      <div class="btn-row end"><button type="button" class="btn" data-r="no">Zurück</button><button type="button" class="btn primary" data-r="yes">Trotzdem erstellen</button></div>`);
    dialogResult((v) => v === 'yes').then(res);
  });
}
async function exportExcel(sel) {
  if (!(await confirmValid(sel))) return;
  if (!S.settings.mitarbeiter) toast('Tipp: Namen in den Einstellungen eintragen');
  try {
    const tpl = await getTemplate();
    const sheets = sheetsFor(sel);
    const used = {};
    const files = [];
    for (const s of sheets) {
      let base = C.sheetFileBase(s, settingsFor(tripById(s.tripId))); used[base] = (used[base] || 0) + 1; if (used[base] > 1) base += '_' + used[base];
      files.push({ name: base + '.xlsx', bytes: await buildXlsx(tpl, s, C.LAENDER[s.land]) });
    }
    const XT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (files.length === 1) return resultDialog(files[0].bytes, files[0].name, XT);
    const zip = new JSZip(); files.forEach((f) => zip.file(f.name, f.bytes));
    const z = await zip.generateAsync({ type: 'uint8array' });
    const k = kuerzelFor(sheets);
    resultDialog(z, `${k}_reisekosten_kw${sheets[0].kw}-${sheets[sheets.length - 1].kw}.zip`, 'application/zip', `<p class="hint">${files.length} Excel-Dateien im ZIP</p>`);
  } catch (e) { console.error(e); toast('Excel-Export fehlgeschlagen: ' + e.message); }
}
async function exportPdf(sel, withReceipts, perPage = 1, skipCheck = false) {
  if (!skipCheck && !(await confirmValid(sel))) return;
  dialog(`<h3>PDF wird erstellt …</h3><div class="progress"><div style="width:40%"></div></div>`);
  try {
    const sheets = sheetsFor(sel);
    const items = sheets.map((s) => ({ sheet: s, receipts: s.receipts.filter((r) => r.blob) }));
    // auch "nicht abrechnen"-Belege als Anhang mitnehmen
    if (withReceipts) for (const it of items) {
      const trip = tripById(it.sheet.tripId); const end = C.addDays(it.sheet.monday, 6);
      receiptsOf(trip.id).filter((r) => r.excluded && r.blob && (() => { const d = C.receiptDate(trip, r); return d >= it.sheet.monday && d <= end; })()).forEach((r) => it.receipts.push(r));
    }
    const bytes = await buildPdf(items, { withReceipts, perPage, renderPdfFallback: renderPdfPagesAsJpeg });
    const k = kuerzelFor(sheets);
    const kws = [...new Set(sheets.map((s) => s.kw))];
    const names = [...new Set(sheets.map((s) => C.slug(s.tripName)))]; // Abschnitte eines Vorgangs haben denselben Namen
    const name = `${k}_${sheets[0].monday.slice(0, 4)}_kw${kws.length > 1 ? `${kws[0]}-${kws[kws.length - 1]}` : kws[0]}${names.length === 1 ? '_' + names[0] : ''}.pdf`;
    closeDialog();
    resultDialog(bytes, name, 'application/pdf', `<label class="check" style="margin-bottom:10px"><input type="checkbox" id="markDone"> Als abgegeben markieren</label>`);
    $('#markDone').onchange = async (e) => {
      for (const { trip, monday } of sel) { trip.exported = trip.exported || {}; if (e.target.checked) trip.exported[monday] = today(); else delete trip.exported[monday]; await db.put('trips', trip); }
      refreshCurrent();
    };
  } catch (e) { console.error(e); closeDialog(); toast('PDF fehlgeschlagen: ' + e.message); }
}

function renderExport(onlyG) {
  setHeader('Abrechnung erstellen', true);
  const groups = groupsSorted().map((legs) => ({ legs, rows: legs.flatMap((l) => sheetsOfTrip(l).map((s) => ({ l, s }))) })).filter((g) => g.rows.length);
  if (!groups.length) { freshView('<div class="card empty">Noch keine Reisen vorhanden.</div>'); return; }
  const v = freshView(`<div class="card">
    <h2>Wochen auswählen <span class="spacer"></span><button class="btn small ghost" id="selOpen">Offene</button><button class="btn small ghost" id="selAll">Alle</button><button class="btn small ghost" id="selNone">Keine</button></h2>
    ${groups.map((g) => { const t = g.legs[0]; const G = gid(t); const multi = g.legs.length > 1; const pl = personLabel(t); return `<div class="xg ${t.mitarbeiterId ? 'colleague' : ''}" data-g="${G}">
      <label class="check xgh"><input type="checkbox" data-gall="${G}"><b>${h(t.name)}</b>&nbsp;${!multi && t.nach && t.nach !== t.name ? '→ ' + h(t.nach) : ''}${multi ? `<span class="chip grey">${g.legs.length} Abschnitte</span>` : ''}${pl ? `<span class="chip">👤 ${h(pl)}</span>` : ''}</label>
      ${g.rows.map(({ l, s }) => `<label class="wk"><input type="checkbox" data-t="${l.id}" data-m="${s.monday}" data-gg="${G}" ${(onlyG ? G === onlyG : !l.exported?.[s.monday]) ? 'checked' : ''}>
        <div class="info"><b>KW ${s.kw}</b> · ${C.fmtDate(s.monday, false)}–${C.fmtDate(C.addDays(s.monday, 6), false)}${multi ? ` · → ${h(l.nach || '')} <small style="display:inline">(${h(l.land)})</small>` : ''} ${l.exported?.[s.monday] ? `<span class="chip ok">abgegeben ${C.fmtDate(l.exported[s.monday], false)}</span>` : ''}
        <small>${s.receipts.length} Beleg(e) · ${h(s.totals.saldoText)}</small></div><b class="${s.totals.saldo > 0 ? 'neg' : ''}">${s.totals.saldo > 0 ? '-' : ''}${C.fmtEur(Math.abs(s.totals.saldo))}</b></label>`).join('')}</div>`; }).join('')}
  </div>
  <div class="card"><label class="check"><input type="checkbox" id="withRc" checked> Quittungen / Belege anhängen</label>
    <label class="check"><input type="checkbox" id="ohneV" ${S.settings.ohneVorschuss ? 'checked' : ''}> Vorschuss und Übertrag weglassen (PDF und Excel)</label>
    <div class="lbl" style="margin-top:6px">Belege je Seite</div>
    <div class="seg" id="perPage">${[1, 2, 4].map((n) => `<button type="button" data-pp="${n}" class="${(S.settings.perPage || 1) === n ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div class="hint" id="selInfo"></div>
    <div class="btn-row"><button class="btn primary big" id="doPdf">PDF erstellen</button><button class="btn big" id="doXl">Excel-Listen</button>${kollegen().length ? '<button class="btn" id="doPdfP">PDF je Person</button>' : ''}</div></div>`);
  const sel = () => $$('.wk input:checked').map((c) => ({ trip: tripById(c.dataset.t), monday: c.dataset.m }));
  const upd = () => {
    const n = sel().length; $('#selInfo').textContent = `${n} Woche(n) ausgewählt`; $('#doPdf').disabled = $('#doXl').disabled = !n;
    $$('[data-gall]').forEach((g) => { const cs = $$(`[data-gg="${g.dataset.gall}"]`); g.checked = cs.every((c) => c.checked); g.indeterminate = !g.checked && cs.some((c) => c.checked); });
  };
  v.addEventListener('change', (e) => { if (e.target.dataset.gall) $$(`[data-gg="${e.target.dataset.gall}"]`).forEach((c) => (c.checked = e.target.checked)); upd(); });
  $('#selAll').onclick = () => { $$('.wk input').forEach((c) => (c.checked = true)); upd(); };
  $('#selNone').onclick = () => { $$('.wk input').forEach((c) => (c.checked = false)); upd(); };
  $('#selOpen').onclick = () => { $$('.wk input').forEach((c) => (c.checked = !tripById(c.dataset.t).exported?.[c.dataset.m])); upd(); };
  const pp = () => S.settings.perPage || 1;
  $$('#perPage button').forEach((b) => (b.onclick = () => { S.settings.perPage = +b.dataset.pp; saveSettings(); $$('#perPage button').forEach((x) => x.classList.toggle('on', x === b)); }));
  $('#ohneV').onchange = (e) => { S.settings.ohneVorschuss = e.target.checked; saveSettings(); };
  $('#doPdf').onclick = () => exportPdf(sel(), $('#withRc').checked, pp());
  $('#doXl').onclick = () => exportExcel(sel());
  if ($('#doPdfP')) $('#doPdfP').onclick = () => exportPdfPerPerson(sel(), $('#withRc').checked, pp());
  upd();
  if (onlyG) $(`.xg[data-g="${onlyG}"]`)?.scrollIntoView({ block: 'start' });
}

// Je Person ein eigenes PDF (ZIP bei mehreren)
async function exportPdfPerPerson(sel, withReceipts, perPage) {
  if (!(await confirmValid(sel))) return;
  const by = new Map(); for (const x of sel) { const k = x.trip.mitarbeiterId || ''; if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
  if (by.size === 1) return exportPdf(sel, withReceipts, perPage, true);
  dialog(`<h3>PDFs werden erstellt …</h3><div class="progress"><div id="pp" style="width:5%"></div></div>`);
  try {
    const zip = new JSZip(); let i = 0;
    for (const [, part] of by) {
      const sheets = sheetsFor(part);
      const items = sheets.map((s) => ({ sheet: s, receipts: s.receipts.filter((r) => r.blob) }));
      const bytes = await buildPdf(items, { withReceipts, perPage, renderPdfFallback: renderPdfPagesAsJpeg });
      const kws = [...new Set(sheets.map((s) => s.kw))];
      zip.file(`${kuerzelFor(sheets)}_${sheets[0].monday.slice(0, 4)}_kw${kws.length > 1 ? `${kws[0]}-${kws[kws.length - 1]}` : kws[0]}.pdf`, bytes);
      $('#pp').style.width = `${Math.round(++i / by.size * 100)}%`;
    }
    const z = await zip.generateAsync({ type: 'uint8array' }); closeDialog();
    resultDialog(z, `reisekosten_je_person_${today()}.zip`, 'application/zip', `<p class="hint">${by.size} PDFs (je Person eins)</p>`);
  } catch (e) { console.error(e); closeDialog(); toast('PDF fehlgeschlagen: ' + e.message); }
}

// Dateien, die über das Android-„Teilen“-Menü an die App geschickt wurden (vom Service Worker zwischengespeichert)
async function receiveShared() {
  go('#/');
  try {
    const cache = await caches.open('rk-share'); const keys = await cache.keys(); const files = [];
    for (const k of keys) { const res = await cache.match(k); const b = await res.blob(); files.push(new File([b], decodeURIComponent(res.headers.get('X-Name') || 'beleg'), { type: b.type })); await cache.delete(k); }
    if (!files.length) return;
    if (!S.trips.length) { toast('Bitte zuerst eine Reise anlegen'); return; }
    chooseTripDialog((tid) => addFiles(files, tid), `${files.length} geteilte Datei(en) – zu welcher Reise?`);
  } catch (e) { console.error(e); toast('Geteilte Dateien nicht lesbar'); }
}

// ---------------- Übersicht / Auswertung ----------------
const ST = { who: '', year: '' };
// ---------------- Zahlungen der Firma ----------------
// Zahlung: { id, datum, betrag (+ = an Mitarbeiter), art: 'vorschuss'|'rka'|'sonstige', person ('' = ich), wochen: ['tripId|montag'], tripId (Vorschuss), notiz }
const ZART = { vorschuss: 'Vorschuss', rka: 'RKA-Erstattung', sonstige: 'Sonstige' };
const zahlungen = () => S.settings.zahlungen || [];
const weekKey = (tripId, monday) => `${tripId}|${monday}`;
function paidMap() { const m = {}; for (const z of zahlungen()) if (z.art === 'rka') for (const k of z.wochen || []) m[k] = z; return m; }
function personWeeks(pid) { // alle Wochen einer Person ('*' = alle)
  const out = [];
  for (const legs of groupsSorted()) for (const l of legs) {
    if (pid !== '*' && (l.mitarbeiterId || '') !== pid) continue;
    for (const s of sheetsOfTrip(l)) out.push({ l, s, key: weekKey(l.id, s.monday), done: !!l.exported?.[s.monday] });
  }
  return out;
}
function zahlungDialog(z) {
  const isNew = !z;
  z = z ? JSON.parse(JSON.stringify(z)) : { id: uid(), datum: today(), betrag: '', art: 'rka', person: ST.who === '*' ? '' : ST.who, wochen: [], tripId: '', notiz: '' };
  const paid = paidMap();
  const draw = () => {
    const weeks = personWeeks(z.person).filter((w) => !paid[w.key] || paid[w.key].id === z.id).sort((a, b) => b.s.monday.localeCompare(a.s.monday));
    const trips = sortedTrips().filter((t) => (t.mitarbeiterId || '') === z.person);
    dialog(`<h3>${isNew ? 'Zahlung der Firma erfassen' : 'Zahlung'}</h3>
      <div class="seg" id="zArt">${Object.entries(ZART).map(([k, l]) => `<button type="button" data-za="${k}" class="${z.art === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${kollegen().length ? `<label class="f"><span>für</span><select id="zPers"><option value="">Mich</option>${kollegen().map((k) => `<option value="${k.id}" ${z.person === k.id ? 'selected' : ''}>${h(k.name)}</option>`).join('')}</select></label>` : ''}
      <div class="grid3"><label class="f"><span>Datum</span><input type="date" id="zDat" value="${h(z.datum)}"></label>
      <label class="f"><span>Betrag €</span><input type="text" inputmode="decimal" id="zBet" value="${h(numStr(z.betrag))}" placeholder="0,00"></label></div>
      ${z.art === 'rka' ? `<div class="lbl">Erstattete Wochen <small style="font-weight:400">(Betrag wird vorgeschlagen)</small></div>
        <div style="max-height:32vh;overflow:auto;margin-bottom:10px">${weeks.length ? weeks.map((w) => `<label class="check"><input type="checkbox" data-zw="${w.key}" ${z.wochen.includes(w.key) ? 'checked' : ''}><span style="flex:1">KW ${w.s.kw}/${w.s.monday.slice(0, 4)} · ${h(w.l.name)}${ctxOf(w.l).multi ? ' → ' + h(w.l.nach) : ''}${w.done ? '' : ' <span class="chip grey">nicht abgegeben</span>'}</span><small>${C.fmtEur(-w.s.totals.saldo)}</small></label>`).join('') : '<div class="hint">Keine offenen Wochen.</div>'}</div>` : ''}
      ${z.art === 'vorschuss' ? `<label class="f"><span>Für Reise (optional)</span><select id="zTrip"><option value="">–</option>${trips.map((t) => `<option value="${t.id}" ${z.tripId === t.id ? 'selected' : ''}>${h(t.name)} · ${C.fmtDate(t.von, false)}–${C.fmtDate(t.bis, false)}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" id="zSetV" ${isNew ? 'checked' : ''}> Betrag als Vorschuss (Bank) in die Reise eintragen</label>` : ''}
      <label class="f"><span>Notiz</span><input type="text" id="zNot" value="${h(z.notiz)}" placeholder="${z.art === 'sonstige' ? 'z. B. Korrektur, Rückzahlung (negativ)' : ''}"></label>
      <div class="btn-row" style="justify-content:space-between"><div>${isNew ? '' : '<button type="button" class="btn danger small" id="zDel">Löschen</button>'}</div>
      <div class="btn-row"><button class="btn" type="button" data-close>Abbrechen</button><button class="btn primary" type="button" id="zOk">Speichern</button></div></div>`, () => {
      const keep = () => { z.datum = $('#zDat').value; z.betrag = $('#zBet').value; z.notiz = $('#zNot').value; if ($('#zTrip')) z.tripId = $('#zTrip').value; };
      $$('[data-za]').forEach((b) => (b.onclick = () => { keep(); z.art = b.dataset.za; draw(); }));
      if ($('#zPers')) $('#zPers').onchange = (e) => { keep(); z.person = e.target.value; z.wochen = []; z.tripId = ''; draw(); };
      $$('[data-zw]').forEach((c) => (c.onchange = () => {
        z.wochen = $$('[data-zw]:checked').map((x) => x.dataset.zw);
        const sum = C.r2(personWeeks(z.person).filter((w) => z.wochen.includes(w.key)).reduce((a, w) => a - w.s.totals.saldo, 0));
        $('#zBet').value = numStr(sum);
      }));
      if ($('#zDel')) $('#zDel').onclick = async () => { if (!(await confirmDlg('Zahlung löschen?', 'Löschen', true))) return zahlungDialog(zahlungen().find((x) => x.id === z.id)); S.settings.zahlungen = zahlungen().filter((x) => x.id !== z.id); await saveSettings(); renderStats(); };
      $('#zOk').onclick = async () => {
        keep(); const bet = parseNum(z.betrag);
        if (!bet) { $('#zBet').focus(); toast('Bitte Betrag eintragen'); return; }
        const rec = { ...z, betrag: bet, wochen: z.art === 'rka' ? z.wochen : [], tripId: z.art === 'vorschuss' ? z.tripId : '' };
        if (rec.art === 'vorschuss' && rec.tripId && $('#zSetV')?.checked) {
          const t = tripById(rec.tripId); if (t) { t.vorschussBank = bet; await db.put('trips', t); }
        }
        S.settings.zahlungen = [...zahlungen().filter((x) => x.id !== rec.id), rec].sort((a, b) => (b.datum || '').localeCompare(a.datum || ''));
        await saveSettings(); closeDialog(); toast('Zahlung gespeichert'); renderStats();
      };
    });
  };
  draw();
}

function renderStats() {
  setHeader('Auswertung', true);
  const years = [...new Set([...S.trips.map((t) => (t.von || '').slice(0, 4)), ...zahlungen().map((z) => (z.datum || '').slice(0, 4))].filter(Boolean))].sort().reverse();
  if (!ST.year) ST.year = years[0] || String(new Date().getFullYear());
  const all = personWeeks(ST.who);
  const rows = all.filter((x) => C.addDays(x.s.monday, 3).slice(0, 4) === ST.year);
  const months = {};
  for (const { s } of rows) {
    const m = C.addDays(s.monday, 3).slice(0, 7); const o = months[m] || (months[m] = { spesen: 0, belege: 0, hotel: 0, fahrzeug: 0, gesamt: 0, vorschuss: 0 });
    o.spesen += s.totals.spesenGesamt; o.belege += s.totals.belege; o.hotel += s.totals.hotel; o.fahrzeug += s.totals.fahrzeug + s.totals.kmp; o.gesamt += s.totals.gesamt; o.vorschuss += s.totals.vorschuss;
  }
  const sum = (arr, f) => C.r2(arr.reduce((a, x) => a + f(x), 0));
  const mName = (m) => new Date(C.toUTC(m + '-01')).toLocaleDateString('de-DE', { month: 'long', timeZone: 'UTC' });
  const e = (v) => C.fmtEur(C.r2(v)).replace(' €', '');
  const firma = (S.settings.firmenname || '').trim() || 'Firma';
  // Kontostand (alle Jahre): Kosten minus alles Erhaltene
  const paid = paidMap();
  const zs = zahlungen().filter((z) => ST.who === '*' || (z.person || '') === ST.who);
  const vLinked = new Set(zs.filter((z) => z.art === 'vorschuss' && z.tripId).map((z) => z.tripId));
  const kosten = sum(all, (x) => x.s.totals.gesamt);
  const vReisen = sum(all.filter((x) => !vLinked.has(x.l.id)), (x) => x.s.totals.vorschuss);
  const erhalten = C.r2(sum(zs, (z) => z.betrag) + vReisen);
  const stand = C.r2(kosten - erhalten);
  const st3 = { offen: all.filter((x) => !x.done && !paid[x.key]), abgegeben: all.filter((x) => x.done && !paid[x.key]), bezahlt: all.filter((x) => paid[x.key]) };
  const amt = (arr) => sum(arr, (x) => -x.s.totals.saldo);
  const zYear = zs.filter((z) => (z.datum || '').slice(0, 4) === ST.year);
  const v = freshView(`<div class="card">
    <div class="grid2"><label class="f"><span>Person</span><select id="stWho"><option value="">Ich</option>${kollegen().map((k) => `<option value="${k.id}" ${ST.who === k.id ? 'selected' : ''}>${h(k.name)}</option>`).join('')}${kollegen().length ? `<option value="*" ${ST.who === '*' ? 'selected' : ''}>Alle zusammen</option>` : ''}</select></label>
    <label class="f"><span>Jahr</span><select id="stYear">${(years.length ? years : [ST.year]).map((y) => `<option ${y === ST.year ? 'selected' : ''}>${y}</option>`).join('')}</select></label></div></div>
  <div class="card"><h2>Kontostand mit der ${h(firma)} <span class="spacer"></span><span style="text-transform:none;letter-spacing:0">alle Jahre</span></h2>
    <table class="sumtbl"><tr><td>Reisekosten gesamt</td><td>${C.fmtEur(kosten)}</td></tr>
    <tr><td>Erhaltene Zahlungen</td><td>${C.fmtEur(-erhalten)}</td></tr>
    ${vReisen ? `<tr><td colspan="2" class="hint" style="text-align:left;padding-top:0">davon ${C.fmtEur(vReisen)} Vorschüsse aus Reisen ohne erfasste Zahlung</td></tr>` : ''}
    <tr class="total"><td>${stand >= 0 ? `${h(firma)} schuldet ${ST.who === '' ? 'dir' : 'Mitarbeiter'}` : `an ${h(firma)} zurück`}</td><td class="${stand < 0 ? 'neg' : ''}">${stand < 0 ? '-' : ''}${C.fmtEur(Math.abs(stand))}</td></tr></table>
    <table class="sumtbl" style="margin-top:10px"><tr><td>Wochen nicht abgegeben</td><td>${st3.offen.length} · ${C.fmtEur(amt(st3.offen))}</td></tr>
    <tr><td>Abgegeben, noch nicht erstattet</td><td>${st3.abgegeben.length} · ${C.fmtEur(amt(st3.abgegeben))}</td></tr>
    <tr><td>Erstattet</td><td>${st3.bezahlt.length} · ${C.fmtEur(amt(st3.bezahlt))}</td></tr></table>
    <p class="hint">Beträge je Woche nach Abzug der Vorschüsse aus der Reise.</p></div>
  <div class="card"><h2>Zahlungen ${h(ST.year)} <span class="spacer"></span><button class="btn small ghost" id="zAdd">＋ Zahlung</button></h2>
    ${zYear.length ? zYear.map((z) => `<div class="wk" data-zid="${z.id}" style="cursor:pointer"><div class="info"><b>${C.fmtDate(z.datum)}</b> · ${ZART[z.art]}${ST.who === '*' && z.person ? ' · 👤 ' + h(kollegen().find((k) => k.id === z.person)?.kuerzel || '') : ''}
      <small>${z.art === 'rka' && z.wochen?.length ? `${z.wochen.length} Woche(n)` : ''}${z.tripId && tripById(z.tripId) ? h(tripById(z.tripId).name) : ''}${z.notiz ? ' · ' + h(z.notiz) : ''}</small></div><b class="${z.betrag < 0 ? 'neg' : ''}">${C.fmtEur(z.betrag)}</b><button type="button" class="icon-sm" aria-label="Bearbeiten">✎</button></div>`).join('') + `<table class="sumtbl" style="margin-top:6px"><tr class="total"><td>Summe ${h(ST.year)}</td><td>${C.fmtEur(sum(zYear, (z) => z.betrag))}</td></tr></table>` : '<div class="hint">Noch keine Zahlungen erfasst. Vorschüsse, Erstattungen der Reisekostenabrechnung (RKA) oder sonstige Überweisungen der Firma hier eintragen.</div>'}</div>
  <div class="card"><h2>Kosten ${h(ST.year)}</h2>
    ${Object.keys(months).length ? `<div style="overflow-x:auto"><table class="sumtbl stat"><tr><td></td><td>Spesen</td><td>Belege</td><td>Hotel</td><td>Fahrz.</td><td>Summe</td></tr>
    ${Object.keys(months).sort().map((m) => { const o = months[m]; return `<tr><td>${mName(m)}</td><td>${e(o.spesen)}</td><td>${e(o.belege)}</td><td>${e(o.hotel)}</td><td>${e(o.fahrzeug)}</td><td><b>${e(o.gesamt)}</b></td></tr>`; }).join('')}
    <tr class="total"><td>Jahr</td><td>${e(sum(rows, (x) => x.s.totals.spesenGesamt))}</td><td>${e(sum(rows, (x) => x.s.totals.belege))}</td><td>${e(sum(rows, (x) => x.s.totals.hotel))}</td><td>${e(sum(rows, (x) => x.s.totals.fahrzeug + x.s.totals.kmp))}</td><td>${e(sum(rows, (x) => x.s.totals.gesamt))}</td></tr></table></div>
    <p class="hint">Beträge in €, Spesen nach Verpflegungsabzug.</p>` : '<div class="empty">Keine Reisen in diesem Jahr.</div>'}</div>`);
  v.addEventListener('change', (ev) => { if (ev.target.id === 'stWho') ST.who = ev.target.value; if (ev.target.id === 'stYear') ST.year = ev.target.value; renderStats(); });
  $('#zAdd').onclick = () => zahlungDialog(null);
  $$('[data-zid]').forEach((d) => (d.onclick = () => zahlungDialog(zahlungen().find((z) => z.id === d.dataset.zid))));
}

// ---------------- Einstellungen ----------------
async function renderSettings() {
  setHeader('Einstellungen', true);
  const st = S.settings; const own = await db.get('kv', 'template');
  let est = ''; try { const e = await navigator.storage.estimate(); est = `${(e.usage / 1e6).toFixed(1).replace('.', ',')} MB belegt`; } catch { /* */ }
  const v = freshView(`<div class="card"><h2>Mitarbeiter</h2>
    <label class="f"><span>Name wie in der Liste (z. B. „Nachname, Vorname 40000“)</span><input type="text" data-s="mitarbeiter" value="${h(st.mitarbeiter)}"></label>
    <label class="f"><span>Firmenname (optional – sonst „Firma“)</span><input type="text" data-s="firmenname" value="${h(st.firmenname)}"></label>
    <label class="f"><span>Kürzel für Dateinamen (z. B. „cko“)</span><input type="text" data-s="kuerzel" value="${h(st.kuerzel)}"></label>
    <label class="f"><span>Standard-Fahrzeug (Kennzeichen)</span><input type="text" data-s="kennzeichen" value="${h(st.kennzeichen)}"></label>
    <div class="grid2"><label class="f"><span>Standard Abfahrt</span><input type="time" data-s="vonZeit" value="${h(st.vonZeit)}"></label><label class="f"><span>Standard Rückkehr</span><input type="time" data-s="bisZeit" value="${h(st.bisZeit)}"></label></div>
    <div class="grid2"><label class="f"><span>Standard-Land</span><select data-s="land">${Object.keys(C.LAENDER).map((l) => `<option ${l === st.land ? 'selected' : ''}>${h(l)}</option>`).join('')}</select></label>
    <label class="f"><span>€ / km Privat-PKW</span><input type="text" inputmode="decimal" data-s="kmRate" data-num value="${h(numStr(st.kmRate))}"></label></div>
    <label class="check"><input type="checkbox" data-s="ocr" ${st.ocr ? 'checked' : ''}> Belege automatisch erkennen (Texterkennung)</label>
    <label class="check"><input type="checkbox" data-s="ohneVorschuss" ${st.ohneVorschuss ? 'checked' : ''}> Vorschuss und Übertrag in PDF und Excel weglassen</label>
  </div>
  <div class="card"><h2>Design</h2>
    <div class="seg" id="themeSeg">${[['system', 'System'], ['dark', 'Dunkel'], ['light', 'Hell']].map(([v, l]) => `<button type="button" data-th="${v}" class="${(st.theme || 'system') === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
  <div class="card"><h2>Kollegen <span class="spacer"></span><button class="btn small ghost" id="kAdd">＋ Kollege</button></h2>
    <p class="hint">Für Kollegen angelegte Reisen werden mit deren Name und Kürzel abgerechnet. Vorgänge lassen sich über „↗ Weitergeben“ als Datei an den Kollegen schicken.</p>
    <div id="kList"></div></div>
  <div class="card"><h2>Excel-Vorlage</h2>
    <p class="hint">${own ? '✓ Eigene Vorlage geladen.' : 'Es wird die mitgelieferte Vorlage verwendet.'} Die Werte werden direkt in die Original-Vorlage geschrieben, Formeln rechnen in Excel.</p>
    <div class="btn-row"><button class="btn" id="tplLoad">Vorlage laden (.xlsx)</button>${own ? '<button class="btn" id="tplReset">Mitgelieferte verwenden</button>' : ''}</div></div>
  <div class="card"><h2>Sicherung</h2>
    <p class="hint">Alle Daten liegen nur auf diesem Gerät${est ? ` (${est})` : ''}. Gesichert wird in dein eigenes Cloud-Konto oder als Datei – es gibt keinen Server der App.</p>
    <p style="margin:0 0 10px">Letzte Sicherung: <b>${st.lastBackup ? new Date(st.lastBackup).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : 'noch nie'}</b></p>
    <label class="f"><span>Sicherungsziel</span><select id="bProv"><option value="none">Nur Datei (manuell)</option><option value="google" ${googleId() ? '' : 'disabled'}>Google Drive${googleId() ? '' : ' (nicht eingerichtet)'}</option><option value="dropbox" ${dropboxKey() ? '' : 'disabled'}>Dropbox${dropboxKey() ? '' : ' (nicht eingerichtet)'}</option></select></label>
    ${cloudProvider() !== 'none' ? `<p style="margin:0 0 10px">${cloudConnected() ? '✅ Verbunden mit' : '⚪ Nicht verbunden:'} ${CLOUD_NAMES[cloudProvider()]}</p>
      <div class="btn-row">${cloudConnected() ? '<button class="btn primary" id="bNow">☁ Jetzt sichern</button><button class="btn" id="bRest">⬇ Aus Cloud wiederherstellen</button><button class="btn small" id="bDisc">Trennen</button>' : '<button class="btn primary" id="bConn">Verbinden</button>'}</div>
      <label class="check"><input type="checkbox" id="bAuto" ${st.autoBackup ? 'checked' : ''}> Automatisch sichern beim Öffnen, wenn die letzte Sicherung älter als 24 h ist</label>
      <p class="hint">${cloudProvider() === 'dropbox' ? 'Gespeichert wird im Dropbox-Ordner „Apps/TravelEx“; die App sieht nur diesen Ordner.' : 'Gespeichert wird im Drive-Ordner „Reisekosten-Backup“; die App sieht nur selbst angelegte Dateien. Google verlangt pro Sitzung einen Klick – ist eine Sicherung fällig, erscheint ein Hinweis auf der Startseite.'} Es bleiben die letzten 10 Sicherungen erhalten. Anmeldedaten werden nicht mitgesichert.</p>` : ''}
    <div class="lbl" style="margin-top:12px">Sicherungsdatei</div>
    <div class="btn-row"><button class="btn" id="bkExp">⬇ Sicherungsdatei speichern</button><button class="btn" id="bkImp">⬆ Datei einspielen …</button></div>
    <p class="hint" style="margin-top:8px">Eine Sicherung ersetzt beim Einspielen alle Reisen und Belege. Einspielen erkennt außerdem Teil-Dateien (Einstellungen + Kollegen, Kollegenliste, weitergegebener Vorgang) – diese werden ergänzt, nicht ersetzt.</p>
    <div class="lbl" style="margin-top:12px">Teil-Exporte</div>
    <div class="btn-row"><button class="btn small" id="stExp">Einstellungen + Kollegen</button><button class="btn small" id="kExp">Nur Kollegen</button></div>
    <details style="margin-top:12px"><summary class="hint" style="cursor:pointer">Eigene App-Kennungen (für Entwickler)</summary>
      <label class="f" style="margin-top:8px"><span>Google OAuth Client-ID</span><input type="text" id="gCid" value="${h(st.gClientId)}" placeholder="xxxx.apps.googleusercontent.com"></label>
      <label class="f"><span>Dropbox App-Key</span><input type="text" id="dKey" value="${h(st.dbxKey)}" placeholder="App-Key"></label>
      <p class="hint">Bleiben auf diesem Gerät und gehen nicht in Sicherungen.</p></details></div>
  <div class="card"><h2>Pauschalen <span class="spacer"></span><button class="btn small ghost" id="pAdd">＋ Aus BMF-Tabelle</button></h2>
    <table class="sumtbl ptab"><tr><td><b>Land / Ort</b></td><td><b>An/Ab · 24 h · Übern.</b></td><td></td></tr>${Object.entries(C.LAENDER).map(([l, r]) => `<tr><td>${h(l)}${r.src !== 'vorlage' ? ' <span class="chip grey">BMF</span>' : ''}</td><td>${r.b} € · ${r.c} € · ${r.u} €</td><td><button type="button" class="icon-sm" data-pe="${h(l)}" aria-label="Bearbeiten">✎</button></td></tr>`).join('')}</table>
    ${(st.pauschalenHidden || []).length ? `<p class="hint">${st.pauschalenHidden.length} Eintrag/Einträge der Vorlage ausgeblendet · <a href="#" id="pShow" style="color:var(--accent-ink)">wieder einblenden</a></p>` : ''}
    <p class="hint">Grundlage ist die Excel-Vorlage (Blätter „Daten“/„Pauschalen“). Weitere Länder/Orte lassen sich aus der amtlichen BMF-Tabelle übernehmen; sie werden beim Excel-Export automatisch in die Vorlage eingetragen. Abzüge: Frühstück 20 %, Mittag/Abend je 40 % des gesetzlichen 24-h-Satzes (D: 5,60 € / 11,20 €).</p></div>
  <div class="card"><h2>Version</h2>
    <p style="margin:0 0 10px"><b>Version ${APP_VERSION}</b> · Stand ${APP_DATE} · <a href="datenschutz.html" style="color:var(--accent-ink)">Datenschutz</a></p>
    <div class="btn-row"><button class="btn small" id="chkUpd">Nach Update suchen</button></div></div>`);
  v.addEventListener('input', (e) => { const k = e.target.dataset.s; if (!k) return; st[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.dataset.num !== undefined ? parseNum(e.target.value) : e.target.value; saveSettings(); });
  $('#tplLoad').onclick = () => { $('#fileTemplate').value = ''; $('#fileTemplate').click(); };
  if ($('#tplReset')) $('#tplReset').onclick = async () => { await db.del('kv', 'template'); await loadRates(); renderSettings(); };
  $('#bkExp').onclick = backupExport;
  $('#bProv').value = cloudProvider();
  $('#bProv').onchange = async (e) => { if (cloudConnected()) await cloudDisconnect(); st.cloud = { ...(st.cloud || {}), provider: e.target.value }; await saveSettings(); renderSettings(); };
  if ($('#bConn')) $('#bConn').onclick = async () => {
    try { await cloudConnect(cloudProvider()); toast('Verbunden'); renderSettings(); if (await confirmDlg('Jetzt die erste Sicherung erstellen?', 'Jetzt sichern')) runBackup(true); }
    catch (err) { toast('Verbindung fehlgeschlagen: ' + err.message); }
  };
  if ($('#bNow')) $('#bNow').onclick = () => runBackup(true);
  if ($('#bRest')) $('#bRest').onclick = cloudRestore;
  if ($('#bDisc')) $('#bDisc').onclick = async () => { await cloudDisconnect(); renderSettings(); };
  if ($('#bAuto')) $('#bAuto').onchange = (e) => { st.autoBackup = e.target.checked; saveSettings(); };
  $('#gCid').onchange = (e) => { st.gClientId = e.target.value.trim(); saveSettings(); renderSettings(); };
  $('#dKey').onchange = (e) => { st.dbxKey = e.target.value.trim(); saveSettings(); renderSettings(); };
  $('#stExp').onclick = () => exportJson({ type: 'einstellungen', settings: Object.fromEntries(Object.entries(S.settings).filter(([k]) => !SECRET_KEYS.includes(k) && k !== 'zahlungen')) }, `reisekosten_einstellungen_${today()}.json`);
  $('#kExp').onclick = () => exportJson({ type: 'kollegen', kollegen: kollegen() }, `reisekosten_kollegen_${today()}.json`);
  const renderK = () => {
    $('#kList').innerHTML = kollegen().length ? kollegen().map((k) => `<div class="wk" data-k="${k.id}" style="cursor:pointer"><div class="info"><b>${h(k.name)}</b><small>${h([k.kuerzel, k.kennzeichen].filter(Boolean).join(' · '))}</small></div><button type="button" class="icon-sm" aria-label="Bearbeiten">✎</button></div>`).join('') : '<div class="hint">Noch keine Kollegen.</div>';
    $$('[data-k]', $('#kList')).forEach((d) => (d.onclick = () => editK(kollegen().find((k) => k.id === d.dataset.k))));
  };
  const editK = (k) => {
    const isNew = !k; k = k || { id: uid(), name: '', kuerzel: '', kennzeichen: '' };
    dialog(`<h3>${isNew ? 'Kollege hinzufügen' : 'Kollege'}</h3>
      <label class="f"><span>Name wie in der Liste („Nachname, Vorname 40000“)</span><input type="text" id="kN" value="${h(k.name)}"></label>
      <div class="grid2"><label class="f"><span>Kürzel</span><input type="text" id="kK" value="${h(k.kuerzel)}"></label><label class="f"><span>Kennzeichen</span><input type="text" id="kZ" value="${h(k.kennzeichen)}"></label></div>
      <div class="btn-row" style="justify-content:space-between"><div>${isNew ? '' : '<button type="button" class="btn danger small" id="kDel">Löschen</button>'}</div>
      <div class="btn-row"><button class="btn" type="button" data-close>Abbrechen</button><button class="btn primary" id="kOk">Speichern</button></div></div>`, () => {
      setTimeout(() => $('#kN').focus(), 50);
      $('#kOk').onclick = async (e) => {
        e.preventDefault(); const name = $('#kN').value.trim(); if (!name) return $('#kN').focus();
        Object.assign(k, { name, kuerzel: $('#kK').value.trim(), kennzeichen: $('#kZ').value.trim() });
        st.kollegen = kollegen().filter((x) => x.id !== k.id).concat(k).sort((a, b) => a.name.localeCompare(b.name, 'de'));
        await saveSettings(); closeDialog(); renderK();
      };
      if ($('#kDel')) $('#kDel').onclick = async () => {
        const n = S.trips.filter((t) => t.mitarbeiterId === k.id).length;
        closeDialog(); if (!(await confirmDlg(`${k.name} löschen?${n ? ` ${n} Reise(n) werden dann dir zugeordnet.` : ''}`, 'Löschen', true))) return;
        st.kollegen = kollegen().filter((x) => x.id !== k.id); await saveSettings();
        for (const t of S.trips.filter((t) => t.mitarbeiterId === k.id)) { t.mitarbeiterId = undefined; await db.put('trips', t); }
        renderK();
      };
    });
  };
  $('#kAdd').onclick = () => editK(null);
  $('#pAdd').onclick = bmfImportDialog;
  $$('[data-pe]').forEach((b) => (b.onclick = () => editPauschale(b.dataset.pe)));
  if ($('#pShow')) $('#pShow').onclick = async (e) => { e.preventDefault(); st.pauschalenHidden = []; await saveSettings(); applyRates(); renderSettings(); };
  $$('#themeSeg button').forEach((b) => (b.onclick = () => { st.theme = b.dataset.th; saveSettings(); applyTheme(); $$('#themeSeg button').forEach((x) => x.classList.toggle('on', x === b)); }));
  renderK();
  $('#chkUpd').onclick = async () => {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (!reg) { location.reload(); return; }
    await reg.update();
    if (reg.installing || reg.waiting) toast('Update gefunden – App lädt neu …'); else toast('Du hast die aktuelle Version');
  };
  $('#bkImp').onclick = () => { $('#fileImport').value = ''; $('#fileImport').click(); };
}
$('#fileTemplate').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try { const buf = await f.arrayBuffer(); const z = await JSZip.loadAsync(buf); if (!z.file('xl/worksheets/sheet1.xml')) throw new Error('Unbekanntes Format'); await db.put('kv', buf, 'template'); await loadRates(); toast(`Vorlage gespeichert – ${Object.keys(C.LAENDER).length} Länder/Orte`); renderSettings(); } catch (err) { toast('Vorlage ungültig: ' + err.message); }
});

const blobToB64 = (b) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); });
async function packReceipts(list) {
  const out = [];
  for (const r of list) { const c = { ...r }; if (r.blob) { c.blob = await blobToB64(r.blob); c.blobType = r.blob.type; } out.push(c); }
  return out;
}
function exportJson(obj, name, share = false) {
  const bytes = new TextEncoder().encode(JSON.stringify({ app: 'reisekosten', version: 2, date: new Date().toISOString(), ...obj }));
  if (share) resultDialog(bytes, name, 'application/json', '<p class="hint">Der Empfänger öffnet die App → Einstellungen → „Datei importieren …“.</p>');
  else download(new Blob([bytes], { type: 'application/json' }), name);
}
// ---------------- Sicherung (Konzept aus SmolInv) ----------------
// Eine Datei = ein Komplettstand inkl. Belegbildern; Wiederherstellen ersetzt den Gerätestand.
const BACKUP_KEEP = 10;
const SECRET_KEYS = ['cloud', 'gClientId', 'dbxKey', 'lastBackup', 'autoBackup']; // nicht in die Sicherung
const DEVICE_KEYS = ['cloud', 'gClientId', 'dbxKey', 'lastBackup', 'autoBackup', 'theme']; // beim Einspielen behalten
const backupName = () => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return `reisekosten-backup-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.json`; };
const abToB64 = (buf) => blobToB64(new Blob([buf], { type: 'application/octet-stream' }));
async function backupBlob() {
  const settings = { ...S.settings }; SECRET_KEYS.forEach((k) => delete settings[k]);
  const tpl = await db.get('kv', 'template');
  const data = { app: 'reisekosten', version: 3, type: 'backup', created: new Date().toISOString(), settings, trips: S.trips, receipts: await packReceipts(S.receipts), template: tpl ? await abToB64(tpl) : null };
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}
async function backupExport() {
  const blob = await backupBlob(); const name = backupName();
  resultDialog(new Uint8Array(await blob.arrayBuffer()), name, 'application/json', '<p class="hint">Komplettstand mit allen Reisen, Belegen, Einstellungen, Kollegen und eigener Excel-Vorlage.</p>');
  S.settings.lastBackup = Date.now(); S.backupDue = false; await saveSettings();
}
async function restoreFull(data) {
  const n = `${data.trips?.length || 0} Reisen, ${data.receipts?.length || 0} Belege`;
  const when = data.created || data.date ? new Date(data.created || data.date).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : 'unbekannt';
  if (!(await confirmDlg(`Sicherung vom ${when} (${n}) einspielen? Die Daten auf diesem Gerät werden dabei vollständig ersetzt.`, 'Ersetzen', true))) return false;
  await db.clear('trips'); await db.clear('receipts');
  for (const t of data.trips || []) await db.put('trips', t);
  await importReceipts(data.receipts);
  const keep = {}; DEVICE_KEYS.forEach((k) => { keep[k] = S.settings[k]; });
  S.settings = { ...DEFAULTS, ...(data.settings || {}), ...keep }; await saveSettings();
  if (data.template) await db.put('kv', await (await (await fetch(data.template)).blob()).arrayBuffer(), 'template');
  await load(); await loadRates(); toast('Sicherung eingespielt'); return true;
}
async function runBackup(interactive) {
  const p = cloudProvider(); const Cl = cloudOf(p);
  if (!Cl) { if (interactive) toast('Bitte zuerst ein Sicherungsziel wählen'); return false; }
  try {
    if (interactive) toast('Sicherung läuft …');
    await Cl.upload(await backupBlob(), backupName(), interactive);
    try { const all = await Cl.list(interactive); for (const f of all.slice(BACKUP_KEEP)) await Cl.remove(f.id); } catch { /* Rotation darf scheitern */ }
    S.settings.lastBackup = Date.now(); S.backupDue = false; await saveSettings();
    toast(`Gesichert in ${CLOUD_NAMES[p]}`); refreshCurrent(); if (S.route === 'settings') renderSettings(); return true;
  } catch (e) {
    if (e.message === 'needs-login') { S.backupDue = true; if (!S.route) renderList(); }
    else if (interactive) toast('Sicherung fehlgeschlagen: ' + e.message);
    return false;
  }
}
async function cloudRestore() {
  const p = cloudProvider(); const Cl = cloudOf(p); if (!Cl) return toast('Bitte zuerst ein Sicherungsziel wählen');
  let files; try { files = await Cl.list(true); } catch (e) { return toast('Liste nicht abrufbar: ' + e.message); }
  if (!files.length) return toast('Keine Sicherungen gefunden');
  dialog(`<h3>Wiederherstellen aus ${CLOUD_NAMES[p]}</h3><p class="hint">Neueste zuerst. Beim Einspielen werden die Daten auf diesem Gerät ersetzt.</p>
    ${files.map((f, i) => `<div class="wk"><div class="info"><b>${new Date(f.date).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}</b><small>${(f.size / 1048576).toFixed(1).replace('.', ',')} MB</small></div><button type="button" class="btn small" data-rf="${i}">Einspielen</button></div>`).join('')}
    <div class="btn-row end" style="margin-top:10px"><button class="btn" type="button" data-close>Schließen</button></div>`, () => {
    $$('[data-rf]').forEach((b) => (b.onclick = async () => {
      b.innerHTML = '<span class="spin"></span>';
      try { const d = await Cl.download(files[+b.dataset.rf].id); closeDialog(); if (d.app !== 'reisekosten') throw new Error('Keine Sicherung dieser App'); if (await restoreFull(d)) go('#/'); }
      catch (e) { toast('Fehler: ' + e.message); b.textContent = 'Einspielen'; }
    }));
  });
}
async function autoBackupCheck() {
  if (!S.settings.autoBackup || !cloudConnected() || !S.trips.length) return;
  if (S.settings.lastBackup && Date.now() - S.settings.lastBackup < 864e5) return;
  await runBackup(false);
}
// Hinweis auf der Startseite: Cloud braucht Klick (Google) oder Datei-Sicherung länger als 7 Tage her
function backupHint() {
  if (!S.trips.length) return '';
  if (S.backupDue) return `<div class="banner ok-b"><span>☁ Sicherung fällig (${CLOUD_NAMES[cloudProvider()] || ''})</span><button class="btn small" id="dueBtn">Jetzt sichern</button></div>`;
  if (cloudConnected()) return '';
  const age = S.settings.lastBackup ? Math.floor((Date.now() - S.settings.lastBackup) / 864e5) : null;
  if (age !== null && age < 7) return '';
  return `<div class="banner ok-b"><span>💾 ${age === null ? 'Noch keine Sicherung' : `Letzte Sicherung vor ${age} Tagen`}</span><button class="btn small" id="dueFile">Sichern</button></div>`;
}
// Folgewochen / Serie: Vorgang wöchentlich wiederholen, optional für mehrere Personen
function seriesDialog(g) {
  const legs = legsOf(g); const first = legs[0]; const last = legs[legs.length - 1];
  const span = Math.max(7, Math.ceil((C.daysBetween(first.von, last.bis) + 1) / 7) * 7);
  const cur = first.mitarbeiterId || '';
  const persons = [{ id: '', name: `Ich (${S.settings.mitarbeiter || 'eigene Daten'})` }, ...kollegen()];
  dialog(`<h3>Folgewochen anlegen</h3>
    <div class="grid2"><label class="f"><span>Anzahl Wiederholungen</span><input type="number" id="seN" min="1" max="52" value="1"></label>
    <label class="f"><span>oder bis einschließlich</span><input type="date" id="seBis"></label></div>
    <p class="hint">Abstand ${span / 7} Woche(n). Hotel, Land, Fahrzeug und Abschnitte werden übernommen, Vorschuss und Mahlzeiten nicht.</p>
    ${kollegen().length ? `<div class="lbl">für</div><div style="max-height:30vh;overflow:auto;margin-bottom:10px">${persons.map((k) => `<label class="check"><input type="checkbox" data-sp="${k.id}" ${k.id === cur ? 'checked' : ''}> ${h(k.name)}</label>`).join('')}</div>` : ''}
    <div class="btn-row end"><button class="btn" type="button" data-close>Abbrechen</button><button class="btn primary" id="seOk">Anlegen</button></div>`, () => {
    $('#seBis').onchange = () => { const b = $('#seBis').value; if (b) $('#seN').value = Math.max(1, Math.floor(C.daysBetween(first.von, b) / span)); };
    $('#seOk').onclick = async (e) => {
      e.preventDefault();
      const n = Math.min(52, Math.max(1, +$('#seN').value || 1));
      const pids = kollegen().length ? $$('[data-sp]:checked').map((c) => c.dataset.sp) : [cur];
      if (!pids.length) { toast('Bitte Person wählen'); return; }
      let firstNew = null; let cnt = 0;
      for (const pid of pids) {
        const p = kollegen().find((k) => k.id === pid);
        for (let k = 1; k <= n; k++) {
          const ng = legs.length > 1 ? uid() : undefined; const shift = span * k;
          for (const l of legs) {
            const nl = newTrip({ ...JSON.parse(JSON.stringify(l)), id: uid(), created: Date.now(), groupId: ng, mitarbeiterId: pid || undefined, von: C.addDays(l.von, shift), bis: C.addDays(l.bis, shift), mahlzeiten: [], vorschussBank: '', vorschussKasse: '', vorschussWoche: '', privatKm: '', exported: {} });
            if (pid !== cur) nl.kennzeichen = p ? (p.kennzeichen || nl.kennzeichen) : (S.settings.kennzeichen || nl.kennzeichen);
            S.trips.push(nl); await db.put('trips', nl); cnt++;
            if (!firstNew && pid === cur && k === 1 && l === legs[0]) firstNew = nl;
          }
        }
      }
      closeDialog(); toast(`${cnt} Reise(n)/Abschnitt(e) angelegt`); go(firstNew ? '#/trip/' + firstNew.id : '#/');
    };
  });
}

// Vorgang für einen Kollegen (oder mich) kopieren – gleiche Reise, eigene Abrechnung
function copyGroupDialog(g) {
  const legs = legsOf(g); const cur = legs[0].mitarbeiterId || '';
  const opts = [{ id: '', name: `Mich (${S.settings.mitarbeiter || 'eigene Daten'})` }, ...kollegen()].filter((k) => k.id !== cur);
  if (opts.length < 1 || !kollegen().length) { toast('Bitte zuerst unter Einstellungen Kollegen anlegen'); return; }
  const n = legsOf(g).flatMap((l) => receiptsOf(l.id)).length;
  dialog(`<h3>Vorgang „${h(legs[0].name)}“ kopieren</h3>
    <p class="hint">Reisedaten, Hotel, Land und Mahlzeiten werden übernommen. Mehrere Kollegen möglich.</p>
    <div style="max-height:40vh;overflow:auto;margin-bottom:10px">${opts.map((k) => `<label class="check"><input type="checkbox" data-cp="${k.id}"> ${h(k.name)}</label>`).join('')}</div>
    <label class="check"><input type="checkbox" id="cpKz" checked> Kennzeichen des Kollegen verwenden</label>
    ${n ? `<label class="check"><input type="checkbox" id="cpRc"> ${n} Beleg(e) mitkopieren</label>` : ''}
    <div class="btn-row end" style="margin-top:10px"><button class="btn" type="button" data-close>Abbrechen</button><button class="btn primary" id="cpOk">Kopieren</button></div>`, () => {
    $('#cpOk').onclick = async (e) => {
      e.preventDefault();
      const targets = $$('[data-cp]:checked').map((c) => c.dataset.cp);
      if (!targets.length) { toast('Bitte mindestens eine Person wählen'); return; }
      const withRc = $('#cpRc')?.checked; const useKz = $('#cpKz').checked;
      for (const pid of targets) {
        const p = kollegen().find((k) => k.id === pid);
        const ng = legs.length > 1 ? uid() : undefined;
        for (const l of legs) {
          const nl = newTrip({ ...JSON.parse(JSON.stringify(l)), id: uid(), created: Date.now(), groupId: ng, mitarbeiterId: pid || undefined, exported: {}, vorschussBank: '', vorschussKasse: '', vorschussWoche: '', privatKm: '', privatKennzeichen: '' });
          if (useKz) nl.kennzeichen = p ? (p.kennzeichen || '') : (S.settings.kennzeichen || '');
          S.trips.push(nl); await db.put('trips', nl);
          if (withRc) for (const rc of receiptsOf(l.id)) await saveReceipt({ ...rc, id: uid(), tripId: nl.id, created: Date.now() });
        }
      }
      closeDialog(); toast(`Für ${targets.length} Person(en) kopiert`); go('#/');
    };
  });
}
async function shareGroup(g) {
  const legs = legsOf(g); const t = legs[0]; const p = personOf(t);
  const person = p ? { name: p.name, kuerzel: p.kuerzel, kennzeichen: p.kennzeichen } : { name: S.settings.mitarbeiter, kuerzel: S.settings.kuerzel, kennzeichen: S.settings.kennzeichen };
  const trips = legs.map((l) => ({ ...l, mitarbeiterId: undefined }));
  const receipts = await packReceipts(legs.flatMap((l) => receiptsOf(l.id)));
  exportJson({ type: 'vorgang', person, trips, receipts }, `vorgang_${C.slug(t.name)}_${(t.von || '').replace(/-/g, '')}${person.kuerzel ? '_' + person.kuerzel.toLowerCase() : ''}.json`, true);
}
function mergeKollegen(list) {
  let n = 0; const st = S.settings; st.kollegen = kollegen().slice();
  for (const k of list || []) {
    if (!k?.name || k.name === st.mitarbeiter) continue;
    const ex = st.kollegen.find((x) => x.id === k.id || x.name === k.name);
    if (ex) Object.assign(ex, { ...k, id: ex.id }); else { st.kollegen.push({ id: k.id || uid(), name: k.name, kuerzel: k.kuerzel || '', kennzeichen: k.kennzeichen || '' }); n++; }
  }
  st.kollegen.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return n;
}
async function importReceipts(list) { for (const r of list || []) { if (typeof r.blob === 'string') r.blob = await (await fetch(r.blob)).blob(); delete r.blobType; await db.put('receipts', r); } }
$('#fileImport').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== 'reisekosten') throw new Error('Keine Datei dieser App');
    const type = data.type || 'backup';
    if (type === 'kollegen') {
      const chosen = await pickKollegen(data.kollegen); if (!chosen) return;
      const n = mergeKollegen(chosen); await saveSettings(); toast(`${chosen.length} Kollege(n) übernommen (${n} neu)`);
    } else if (type === 'einstellungen') {
      if (!(await confirmDlg(`Einstellungen (Name „${data.settings?.mitarbeiter || '–'}“, Kürzel, Firma, Standards, Pauschalen) übernehmen?`, 'Übernehmen'))) return;
      const ks = (await pickKollegen(data.settings?.kollegen || [])) || [];
      const keep = kollegen();
      const dev = {}; DEVICE_KEYS.forEach((k) => { dev[k] = S.settings[k]; });
      S.settings = { ...DEFAULTS, ...S.settings, ...data.settings, ...dev, kollegen: keep };
      mergeKollegen(ks); await saveSettings(); applyRates(); toast(`Einstellungen übernommen${ks.length ? `, ${ks.length} Kollege(n)` : ''}`);
    } else if (type === 'vorgang') {
      const p = data.person || {}; const t0 = data.trips?.[0];
      if (!(await confirmDlg(`Vorgang „${t0?.name || ''}“ (${data.trips.length} Abschnitt(e), ${data.receipts.length} Beleg(e)) für ${p.name || 'unbekannt'} übernehmen?`, 'Übernehmen'))) return;
      let mid;
      if (p.name && p.name !== S.settings.mitarbeiter) {
        if (!S.settings.mitarbeiter) { if (await confirmDlg(`Bist du ${p.name}? Dann wird der Name als eigener Name gespeichert.`, 'Ja, das bin ich')) { Object.assign(S.settings, { mitarbeiter: p.name, kuerzel: S.settings.kuerzel || p.kuerzel || '', kennzeichen: S.settings.kennzeichen || p.kennzeichen || '' }); } }
        if (p.name !== S.settings.mitarbeiter) { mergeKollegen([p]); mid = kollegen().find((k) => k.name === p.name)?.id; }
        await saveSettings();
      }
      for (const t of data.trips) { t.mitarbeiterId = mid; await db.put('trips', t); }
      await importReceipts(data.receipts); toast('Vorgang übernommen');
    } else {
      if (!(await restoreFull(data))) return;
    }
    await load(); go(location.hash.includes('settings') && type !== 'vorgang' && type !== 'backup' ? '#/settings' : '#/');
  } catch (err) { console.error(err); toast('Import fehlgeschlagen: ' + err.message); }
});

// ---------------- Pauschalen verwalten ----------------
function editPauschale(name) {
  const r = C.LAENDER[name]; if (!r) return;
  const fromTpl = r.src === 'vorlage';
  const used = S.trips.filter((t) => (t.land || 'D') === name).length;
  dialog(`<h3>${h(name)}</h3>
    <table class="sumtbl"><tr><td>Verpflegung 24 Std.</td><td>${r.c} €</td></tr><tr><td>An-/Abreisetag, ab 8 Std.</td><td>${r.b} €</td></tr><tr><td>Übernachtungspauschale</td><td>${r.u} €</td></tr><tr><td>Basis Verpflegungsabzug</td><td>${r.g24} €</td></tr></table>
    <p class="hint">Quelle: ${fromTpl ? 'Excel-Vorlage' : h(r.src)} · Werte sind nicht änderbar.${used ? ` Wird von ${used} Reise(n) verwendet.` : ''}${fromTpl ? ' Löschen blendet den Eintrag in der App nur aus; die Vorlage bleibt unverändert.' : ''}</p>
    <div class="btn-row" style="justify-content:space-between"><button type="button" class="btn danger small" id="peDel" ${name === 'D' ? 'disabled' : ''}>Löschen</button><button class="btn" type="button" data-close>Schließen</button></div>`, () => {
    $('#peDel').onclick = async () => {
      closeDialog();
      if (used && !(await confirmDlg(`${name} wird von ${used} Reise(n) verwendet. Diese rechnen danach mit „D“. Trotzdem löschen?`, 'Löschen', true))) return;
      if (fromTpl) S.settings.pauschalenHidden = [...new Set([...(S.settings.pauschalenHidden || []), name])];
      else S.settings.pauschalenExtra = (S.settings.pauschalenExtra || []).filter((e) => e.kurz !== name);
      await saveSettings(); applyRates(); renderSettings();
    };
  });
}
let BMF = null;
async function bmfImportDialog() {
  try { BMF = BMF || await (await fetch('data/bmf-2026.json')).json(); } catch { toast('BMF-Tabelle nicht ladbar'); return; }
  const have = new Set(Object.keys(C.LAENDER));
  const rows = (q) => BMF.eintraege.filter((e) => !q || (e.kurz + ' ' + e.land + ' ' + (e.ort || '') + ' ' + (e.suche || '')).toLowerCase().includes(q.toLowerCase()));
  const sel = new Set();
  dialog(`<h3>Pauschalen aus BMF-Tabelle ${BMF.jahr}</h3>
    <p class="hint" style="margin-top:-6px">${h(BMF.quelle)} · <a href="data/${h(BMF.pdf || 'bmf-2026.pdf')}" target="_blank" rel="noopener" style="color:var(--accent-ink)">Original-PDF öffnen</a></p>
    <input type="search" id="bmQ" placeholder="Land oder Stadt suchen, z. B. Boston, Paris, Kanada">
    <div id="bmList" style="max-height:44vh;overflow:auto;margin:10px 0"></div>
    <p class="hint">${h(BMF.hinweise[0])}</p>
    <div class="btn-row end"><button class="btn" type="button" data-close>Abbrechen</button><button class="btn primary" type="button" id="bmOk">Übernehmen</button></div>`, () => {
    const draw = () => {
      $('#bmList').innerHTML = rows($('#bmQ').value).map((e) => { const has = have.has(e.kurz); return `<label class="check bm"><input type="checkbox" data-bm="${h(e.kurz)}" ${has || sel.has(e.kurz) ? 'checked' : ''} ${has ? 'disabled' : ''}><span style="flex:1">${h(e.kurz)}${has ? ' <span class="chip ok">vorhanden</span>' : ''}</span><small style="color:var(--muted);white-space:nowrap">${e.b}/${e.c}/${e.u} €</small></label>`; }).join('') || '<div class="hint">Kein Treffer.</div>';
      $('#bmOk').textContent = sel.size ? `${sel.size} übernehmen` : 'Übernehmen';
    };
    $('#bmQ').oninput = draw;
    $('#bmList').onchange = (ev) => { const k = ev.target.dataset.bm; if (!k) return; if (ev.target.checked) sel.add(k); else sel.delete(k); $('#bmOk').textContent = sel.size ? `${sel.size} übernehmen` : 'Übernehmen'; };
    draw(); setTimeout(() => $('#bmQ').focus(), 50);
    $('#bmOk').onclick = async () => {
      if (!sel.size) { closeDialog(); return; }
      const add = BMF.eintraege.filter((e) => sel.has(e.kurz)).map((e) => ({ kurz: e.kurz, b: e.b, c: e.c, u: e.u, quelle: `BMF ${BMF.jahr}` }));
      S.settings.pauschalenExtra = [...(S.settings.pauschalenExtra || []).filter((x) => !sel.has(x.kurz)), ...add].sort((a, b) => a.kurz.localeCompare(b.kurz, 'de'));
      await saveSettings(); applyRates(); closeDialog(); toast(`${add.length} Pauschale(n) übernommen`); renderSettings();
    };
  });
}
// Auswahl, welche Kollegen aus einer Datei übernommen werden
function pickKollegen(list) {
  const ks = (list || []).filter((k) => k?.name && k.name !== S.settings.mitarbeiter);
  return new Promise((res) => {
    if (!ks.length) return res([]);
    const exists = (k) => kollegen().some((x) => x.name === k.name);
    dialog(`<h3>Kollegen übernehmen (${ks.length})</h3>
      <div class="btn-row" style="margin-bottom:6px"><button type="button" class="btn small ghost" id="pkAll">Alle</button><button type="button" class="btn small ghost" id="pkNone">Keine</button><button type="button" class="btn small ghost" id="pkNew">Nur neue</button></div>
      <div style="max-height:46vh;overflow:auto">${ks.map((k, i) => `<label class="check"><input type="checkbox" data-pk="${i}" ${exists(k) ? '' : 'checked'}><span style="flex:1">${h(k.name)}${exists(k) ? ' <span class="chip grey">vorhanden</span>' : ''}</span><small style="color:var(--muted)">${h(k.kuerzel || '')}</small></label>`).join('')}</div>
      <div class="btn-row end" style="margin-top:10px"><button type="button" class="btn" data-r="no">Abbrechen</button><button type="button" class="btn primary" data-r="yes">Übernehmen</button></div>`, () => {
      const set = (f) => $$('[data-pk]').forEach((c, i) => (c.checked = f(ks[i])));
      $('#pkAll').onclick = () => set(() => true); $('#pkNone').onclick = () => set(() => false); $('#pkNew').onclick = () => set((k) => !exists(k));
    });
    dialogResult((v) => (v === 'yes' ? $$('[data-pk]').filter((c) => c.checked).map((c) => ks[+c.dataset.pk]) : null)).then(res);
  });
}

// ---------------- Design ----------------
const mqDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = S.settings.theme || 'system';
  try { localStorage.setItem('rk-theme', t); } catch { /* */ }
  const dark = t === 'dark' || (t === 'system' && mqDark.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0f4655' : '#0f5c6e');
}
mqDark.addEventListener?.('change', applyTheme);

// ---------------- Start ----------------
// Pauschalen = Excel-Vorlage (ohne ausgeblendete) + aus der BMF-Tabelle übernommene Einträge
let TPL_LANDS = {};
async function loadRates() {
  try { TPL_LANDS = (await readRates(await getTemplate())) || {}; } catch (e) { console.warn('Pauschalen aus Vorlage nicht lesbar', e); TPL_LANDS = { ...C.LAENDER }; }
  applyRates();
}
function applyRates() {
  const hidden = new Set(S.settings.pauschalenHidden || []); const tab = {};
  for (const [k, v] of Object.entries(TPL_LANDS)) if (!hidden.has(k)) tab[k] = { ...v, src: 'vorlage' };
  for (const e of S.settings.pauschalenExtra || []) if (!tab[e.kurz] && !TPL_LANDS[e.kurz]) tab[e.kurz] = { b: e.b, c: e.c, u: e.u, g24: e.c, src: e.quelle || 'BMF' };
  if (!Object.keys(tab).length) tab.D = { b: 21, c: 42, u: 20, g24: 28, src: 'vorlage' };
  C.setLaender(tab);
}
(async () => {
  await load();
  initCloud({ get: () => S.settings, save: saveSettings, askText });
  applyTheme();
  await loadRates();
  // hängengebliebene Erkennungen (App während Erkennung geschlossen)
  for (const r of S.receipts) if (r.status === 'processing') { r.status = 'check'; await db.put('receipts', r); }
  for (const r of S.receipts) if (/^material_/.test(r.category || '') && !C.KATEGORIEN[r.category]) { r.category = 'material_firma'; await db.put('receipts', r); }
  render();
  setTimeout(autoBackupCheck, 3000);
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update(); });
    }).catch(() => {});
  }
})();
