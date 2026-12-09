'use strict';

// Google Drive OAuth 2.0 + Drive API v3 integration.
// Credentials/tokens stay outside the shared BOOK_STUDIO data folder.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const CONFIG_DIR = path.resolve(process.env.BOOK_STUDIO_CONFIG_HOME || path.join(os.homedir(), '.config', 'book-studio'));
const CONFIG_FILE = path.join(CONFIG_DIR, 'google-drive.json');
const OAUTH_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/drive.file'];
const pendingStates = new Map();

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
async function readConfig() {
  try { return JSON.parse(await fsp.readFile(CONFIG_FILE, 'utf8')); }
  catch { return { clientId: '', clientSecret: '', redirectUri: '', refreshToken: '', accessToken: '', expiresAt: 0, email: '' }; }
}
async function writeConfig(config) {
  await fsp.mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await fsp.chmod(CONFIG_DIR, 0o700).catch(() => {});
  const temp = CONFIG_FILE + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
  await fsp.writeFile(temp, JSON.stringify(config, null, 2), { mode: 0o600, flag: 'wx' });
  await fsp.rename(temp, CONFIG_FILE);
  await fsp.chmod(CONFIG_FILE, 0o600).catch(() => {});
}
async function publicSettings() {
  const c = await readConfig();
  return {
    configured: !!(c.clientId && c.clientSecret && c.redirectUri),
    connected: !!(c.refreshToken || (c.accessToken && Number(c.expiresAt) > Date.now())),
    clientId: c.clientId || '',
    redirectUri: c.redirectUri || '',
    hasClientSecret: !!c.clientSecret,
    email: c.email || '',
    configLocation: 'Private app config (outside shared BOOK_STUDIO folder)'
  };
}
async function saveSettings(input) {
  const old = await readConfig();
  const clientId = String(input.clientId || '').trim();
  const clientSecret = String(input.clientSecret || '').trim() || old.clientSecret || '';
  const redirectUri = String(input.redirectUri || '').trim();
  if (!clientId || !clientSecret || !redirectUri) {
    throw Object.assign(new Error('Enter the Google OAuth Client ID, Client Secret and exact Redirect URI.'), { statusCode: 400 });
  }
  let redirect;
  try { redirect = new URL(redirectUri); } catch { throw Object.assign(new Error('Redirect URI is not a valid URL.'), { statusCode: 400 }); }
  if (redirect.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(redirect.hostname)) {
    throw Object.assign(new Error('BOOK STUDIO runs locally. Use an http://localhost or http://127.0.0.1 redirect URI for this local server.'), { statusCode: 400 });
  }
  if (redirect.pathname !== '/api/drive/oauth/callback' || redirect.search || redirect.hash) {
    throw Object.assign(new Error('Redirect URI path must be exactly /api/drive/oauth/callback, without query parameters.'), { statusCode: 400 });
  }
  const appPort = Number(process.env.PORT || 8080);
  const redirectPort = Number(redirect.port || 80);
  if (redirectPort !== appPort) throw Object.assign(new Error(`Redirect URI must use the BOOK STUDIO server port (${appPort}).`), { statusCode: 400 });
  const changed = old.clientId !== clientId || old.clientSecret !== clientSecret || old.redirectUri !== redirectUri;
  const next = { ...old, clientId, clientSecret, redirectUri };
  if (changed) { next.refreshToken = ''; next.accessToken = ''; next.expiresAt = 0; next.email = ''; }
  await writeConfig(next);
  return publicSettings();
}
function cleanupStates() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [key, value] of pendingStates) if (value.createdAt < cutoff) pendingStates.delete(key);
}
async function makeAuthorizationUrl() {
  const c = await readConfig();
  if (!c.clientId || !c.clientSecret || !c.redirectUri) throw Object.assign(new Error('Save Google Drive OAuth credentials first.'), { statusCode: 400 });
  cleanupStates();
  const state = crypto.randomBytes(32).toString('hex');
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  pendingStates.set(state, { verifier, createdAt: Date.now() });
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', c.clientId);
  url.searchParams.set('redirect_uri', c.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', OAUTH_SCOPES.join(' '));
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('prompt', 'select_account consent');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}
async function tokenRequest(params) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error_description || data.error || `Google token request failed (${response.status})`), { statusCode: 502 });
  return data;
}
async function completeAuthorization(query) {
  const state = String(query.state || '');
  const pending = pendingStates.get(state);
  pendingStates.delete(state);
  if (!pending || Date.now() - pending.createdAt > 10 * 60 * 1000) throw Object.assign(new Error('Google sign-in expired or the security state did not match. Start Connect again.'), { statusCode: 400 });
  if (query.error) throw Object.assign(new Error(`Google authorization was not completed: ${String(query.error).slice(0, 180)}`), { statusCode: 400 });
  const code = String(query.code || '');
  if (!code) throw Object.assign(new Error('Google did not return an authorization code.'), { statusCode: 400 });
  const c = await readConfig();
  const token = await tokenRequest({
    code, client_id: c.clientId, client_secret: c.clientSecret,
    redirect_uri: c.redirectUri, grant_type: 'authorization_code', code_verifier: pending.verifier
  });
  let user = {};
  if (token.access_token) {
    const r = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${token.access_token}` } });
    user = await r.json().catch(() => ({}));
    if (!r.ok) user = {};
  }
  const next = {
    ...c,
    accessToken: token.access_token || '',
    expiresAt: Date.now() + Math.max(0, Number(token.expires_in || 3600) - 60) * 1000,
    refreshToken: token.refresh_token || c.refreshToken || '',
    email: user.email || c.email || '',
    tokenType: token.token_type || 'Bearer',
    scopes: token.scope || OAUTH_SCOPES.join(' ')
  };
  if (!next.refreshToken) throw Object.assign(new Error('Google did not provide a refresh token. Disconnect the app in your Google Account permissions and connect again.'), { statusCode: 502 });
  await writeConfig(next);
  return { email: next.email };
}
async function accessToken() {
  const c = await readConfig();
  if (!c.clientId || !c.clientSecret || !c.refreshToken) throw Object.assign(new Error('Connect a Google account in Settings before syncing.'), { statusCode: 401 });
  if (c.accessToken && Number(c.expiresAt) > Date.now() + 30000) return c.accessToken;
  const token = await tokenRequest({
    client_id: c.clientId, client_secret: c.clientSecret,
    refresh_token: c.refreshToken, grant_type: 'refresh_token'
  });
  c.accessToken = token.access_token;
  c.expiresAt = Date.now() + Math.max(0, Number(token.expires_in || 3600) - 60) * 1000;
  await writeConfig(c);
  return c.accessToken;
}
async function driveFetch(url, options = {}) {
  const token = await accessToken();
  const headers = { ...(options.headers || {}), authorization: `Bearer ${token}` };
  const response = await fetch(url, { ...options, headers });
  if (response.status === 401) {
    const c = await readConfig(); c.accessToken = ''; c.expiresAt = 0; await writeConfig(c);
  }
  if (!response.ok) {
    const detail = await response.json().catch(async () => ({ error: await response.text().catch(() => '') }));
    const message = detail?.error?.message || detail?.error_description || detail?.error || `Google Drive API error (${response.status})`;
    throw Object.assign(new Error(String(message).slice(0, 900)), { statusCode: response.status === 401 ? 401 : 502 });
  }
  return response;
}
function escapeDriveQuery(value) { return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }
async function listChildren(parentId, name, mimeType) {
  const clauses = [`'${escapeDriveQuery(parentId)}' in parents`, `name='${escapeDriveQuery(name)}'`, 'trashed=false'];
  if (mimeType) clauses.push(`mimeType='${escapeDriveQuery(mimeType)}'`);
  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('q', clauses.join(' and '));
  url.searchParams.set('pageSize', '100');
  url.searchParams.set('orderBy', 'modifiedTime desc');
  url.searchParams.set('fields', 'files(id,name,mimeType,webViewLink,modifiedTime)');
  const response = await driveFetch(url.toString());
  const data = await response.json();
  return data.files || [];
}
async function ensureFolder(name, parentId) {
  const parent = parentId || 'root';
  const found = await listChildren(parent, name, 'application/vnd.google-apps.folder');
  if (found.length) return found[0];
  const response = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parent] })
  });
  return response.json();
}
async function uploadBuffer(name, mimeType, data, parentId) {
  const parent = parentId || 'root';
  const found = await listChildren(parent, name);
  const existing = found.find(f => f.mimeType !== 'application/vnd.google-apps.folder');
  const fileId = existing?.id;
  const metadata = { name, mimeType, ...(fileId ? {} : { parents: [parent] }) };
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const metadataBytes = Buffer.from(JSON.stringify(metadata));
  const urlBase = fileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}`
    : 'https://www.googleapis.com/upload/drive/v3/files';
  let response;
  if (buffer.length > 5 * 1024 * 1024) {
    response = await driveFetch(`${urlBase}?uploadType=resumable&fields=id,name,mimeType,webViewLink`, {
      method: fileId ? 'PATCH' : 'POST',
      headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': mimeType, 'x-upload-content-length': String(buffer.length) },
      body: JSON.stringify(metadata)
    });
    const location = response.headers.get('location');
    if (!location) throw Object.assign(new Error('Google Drive did not return a resumable upload URL.'), { statusCode: 502 });
    response = await driveFetch(location, { method: 'PUT', headers: { 'content-type': mimeType, 'content-length': String(buffer.length) }, body: buffer });
  } else {
    const boundary = 'bookstudio_' + crypto.randomBytes(18).toString('hex');
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`), metadataBytes,
      Buffer.from(`\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`), buffer,
      Buffer.from(`\r\n--${boundary}--`)
    ]);
    response = await driveFetch(`${urlBase}?uploadType=multipart&fields=id,name,mimeType,webViewLink`, {
      method: fileId ? 'PATCH' : 'POST',
      headers: { 'content-type': `multipart/related; boundary=${boundary}`, 'content-length': String(body.length) },
      body
    });
  }
  return response.json();
}
async function syncBook({ book, chapters, fullDocx, chapterDocx, mediaFiles = [] }) {
  const root = await ensureFolder('BOOK STUDIO', 'root');
  const bookFolder = await ensureFolder(book.title || 'Untitled Book', root.id);
  let uploaded = 0;
  const completeName = 'Complete Manuscript.docx';
  const complete = await uploadBuffer(completeName, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', fullDocx, bookFolder.id);
  uploaded++;
  const results = [];
  for (let i = 0; i < chapters.length; i++) {
    const chapter = chapters[i];
    const number = String(i + 1).padStart(2, '0');
    const filename = `${number} - ${String(chapter.title || 'Chapter').replace(/[\\/:*?"<>|]/g, '-').slice(0, 100)}.docx`;
    const file = await uploadBuffer(filename, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', await chapterDocx(chapter), bookFolder.id);
    uploaded++;
    results.push({ chapter: chapter.title, name: file.name, id: file.id });
  }
  for (const media of mediaFiles) {
    if (!media?.name || !media?.data) continue;
    await uploadBuffer(media.name, media.mimeType || 'application/octet-stream', media.data, bookFolder.id);
    uploaded++;
  }
  return {
    uploaded, rootFolder: { id: root.id, name: root.name },
    bookFolder: { id: bookFolder.id, name: bookFolder.name, webViewLink: bookFolder.webViewLink || '' },
    completeManuscript: complete.name, chapters: results
  };
}
async function disconnect() {
  const c = await readConfig();
  c.refreshToken = ''; c.accessToken = ''; c.expiresAt = 0; c.email = ''; c.scopes = '';
  await writeConfig(c);
  return publicSettings();
}

module.exports = { publicSettings, saveSettings, makeAuthorizationUrl, completeAuthorization, syncBook, disconnect, CONFIG_FILE };
