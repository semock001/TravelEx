// Cloud-Sicherung nach dem Sicherungskonzept (aus SmolInv): Google Drive (drive.file) oder Dropbox (App-Ordner, PKCE).
// Keine Geheimnisse im Code – Client-ID und App-Key sind öffentliche Kennungen (js/config.js).
import { CONFIG } from './config.js';

const DRIVE_FOLDER = 'Reisekosten-Backup';
export const CLOUD_NAMES = { google: 'Google Drive', dropbox: 'Dropbox' };

let ctx = { get: () => ({}), save: async () => {}, askText: async () => null };
export function initCloud(c) { ctx = c; }
const st = () => ctx.get();
const cloud = () => st().cloud || {};
const setCloud = async (patch) => { st().cloud = { ...cloud(), ...patch }; await ctx.save(); };

export const googleId = () => st().gClientId || CONFIG.googleClientId;
export const dropboxKey = () => st().dbxKey || CONFIG.dropboxAppKey;

// Fehlermeldung des Anbieters mitliefern (z. B. fehlende Berechtigung)
async function fail(r, what) { let t = ''; try { t = (await r.text()).slice(0, 300); } catch { /* */ } if (/required scope|missing_scope/i.test(t)) t = 'Der App fehlt eine Berechtigung (Dropbox: files.content.write/read). Bitte in der App Console setzen, dann Trennen und neu verbinden.'; throw new Error(`${what} ${r.status}${t ? ': ' + t : ''}`); }
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function loadScript(src) { return new Promise((res, rej) => { if (document.querySelector(`script[src="${src}"]`) && window.google?.accounts) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Laden fehlgeschlagen')); document.head.appendChild(s); }); }

// ---------- Google Drive ----------
let gToken = null;
const Google = {
  async token(interactive) {
    if (gToken && gToken.exp > Date.now()) return gToken.t;
    if (!googleId()) throw new Error('Google-Sicherung ist nicht eingerichtet');
    if (!interactive) throw new Error('needs-login');
    await loadScript('https://accounts.google.com/gsi/client');
    gToken = await new Promise((res, rej) => {
      const c = google.accounts.oauth2.initTokenClient({
        client_id: googleId(), scope: 'https://www.googleapis.com/auth/drive.file',
        callback: (r) => (r.error ? rej(new Error(r.error)) : res({ t: r.access_token, exp: Date.now() + (r.expires_in - 60) * 1000 })),
        error_callback: (e) => rej(new Error(e.type || 'Anmeldung abgebrochen')),
      });
      c.requestAccessToken({ prompt: cloud().googleOk ? '' : 'consent' });
    });
    await setCloud({ googleOk: true });
    return gToken.t;
  },
  async folder(H) {
    const q = await (await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`name='${DRIVE_FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)}&fields=files(id)`, { headers: H })).json();
    return q.files?.[0]?.id || (await (await fetch('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ name: DRIVE_FOLDER, mimeType: 'application/vnd.google-apps.folder' }) })).json()).id;
  },
  async upload(blob, name, interactive) {
    const H = { Authorization: 'Bearer ' + await this.token(interactive) }; const folder = await this.folder(H);
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify({ name, parents: [folder] })], { type: 'application/json' })); form.append('file', blob);
    const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: H, body: form });
    if (!r.ok) await fail(r, 'Upload');
  },
  async list(interactive) {
    const H = { Authorization: 'Bearer ' + await this.token(interactive) }; const folder = await this.folder(H);
    const j = await (await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`'${folder}' in parents and trashed=false`)}&orderBy=createdTime desc&fields=files(id,name,createdTime,size)`, { headers: H })).json();
    return (j.files || []).map((f) => ({ id: f.id, name: f.name, date: f.createdTime, size: +f.size || 0 }));
  },
  async download(id) { const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, { headers: { Authorization: 'Bearer ' + await this.token(true) } }); if (!r.ok) await fail(r, 'Download'); return r.json(); },
  async remove(id) { await fetch('https://www.googleapis.com/drive/v3/files/' + id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + await this.token(false) } }); },
  async disconnect() { if (gToken && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(gToken.t, () => {}); gToken = null; await setCloud({ googleOk: false }); },
};

// ---------- Dropbox (PKCE, App-Ordner) ----------
let dbxToken = null;
const Dropbox = {
  async connect() {
    if (!dropboxKey()) throw new Error('Dropbox-Sicherung ist nicht eingerichtet');
    const verifier = b64u(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    window.open(`https://www.dropbox.com/oauth2/authorize?client_id=${encodeURIComponent(dropboxKey())}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&token_access_type=offline`, '_blank', 'noopener');
    const code = await ctx.askText('Dropbox verbinden', 'Nach „Zulassen“ zeigt Dropbox einen Zugangscode. Kopiere ihn und füge ihn hier ein:');
    if (!code) throw new Error('Abgebrochen');
    const r = await fetch('https://api.dropboxapi.com/oauth2/token', { method: 'POST', body: new URLSearchParams({ code: code.trim(), grant_type: 'authorization_code', code_verifier: verifier, client_id: dropboxKey() }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error_description || j.error || r.status);
    dbxToken = { t: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
    await setCloud({ provider: 'dropbox', dbxRefresh: j.refresh_token });
  },
  async token() {
    if (dbxToken && dbxToken.exp > Date.now()) return dbxToken.t;
    const rt = cloud().dbxRefresh; if (!rt) throw new Error('needs-login');
    const r = await fetch('https://api.dropboxapi.com/oauth2/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt, client_id: dropboxKey() }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error_description || j.error || r.status);
    dbxToken = { t: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 }; return dbxToken.t;
  },
  async api(path, body) { const r = await fetch('https://api.dropboxapi.com/2/' + path, { method: 'POST', headers: { Authorization: 'Bearer ' + await this.token(), 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error_summary || r.status); return j; },
  async upload(blob, name) {
    const r = await fetch('https://content.dropboxapi.com/2/files/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + await this.token(), 'Dropbox-API-Arg': JSON.stringify({ path: '/' + name, mode: 'overwrite', mute: true }), 'content-type': 'application/octet-stream' }, body: blob });
    if (!r.ok) await fail(r, 'Upload');
  },
  async list() { const j = await this.api('files/list_folder', { path: '' }); return j.entries.filter((e) => e['.tag'] === 'file' && /\.json$/.test(e.name)).map((e) => ({ id: e.id, name: e.name, date: e.server_modified, size: e.size })).sort((a, b) => b.date.localeCompare(a.date)); },
  async download(id) { const r = await fetch('https://content.dropboxapi.com/2/files/download', { method: 'POST', headers: { Authorization: 'Bearer ' + await this.token(), 'Dropbox-API-Arg': JSON.stringify({ path: id }) } }); if (!r.ok) await fail(r, 'Download'); return JSON.parse(await r.text()); },
  async remove(id) { await this.api('files/delete_v2', { path: id }); },
  async disconnect() { try { await fetch('https://api.dropboxapi.com/2/auth/token/revoke', { method: 'POST', headers: { Authorization: 'Bearer ' + await this.token() } }); } catch { /* egal */ } dbxToken = null; await setCloud({ dbxRefresh: '' }); },
};

export const cloudOf = (p) => ({ google: Google, dropbox: Dropbox })[p];
export const cloudProvider = () => cloud().provider || 'none';
export const cloudConnected = () => { const c = cloud(); return c.provider === 'dropbox' ? !!c.dbxRefresh : c.provider === 'google' ? !!c.googleOk : false; };
export async function connect(p) { if (p === 'dropbox') await Dropbox.connect(); else { await Google.token(true); } await setCloud({ provider: p }); }
export async function disconnect() { const C = cloudOf(cloudProvider()); if (C) await C.disconnect(); }
