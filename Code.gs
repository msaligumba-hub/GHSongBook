/**
 * GH Song Book – shared song list, schedule, sign-in and personal versions
 *
 * Tabs this script creates in the Sheet:
 *   Songs     – the band's charts (one row per song)
 *   Schedule  – one row per dated set list (song ids + the key for each song)
 *   Members   – who can sign in, their role, and a scrambled PIN (never the PIN itself)
 *   Personal  – each member's own versions of songs (only they see them)
 *
 * Setup (once):
 * 1. Extensions → Apps Script in the band's Google Sheet. Paste this file over everything and save.
 * 2. Project Settings (gear) → Script properties → PASSCODE = a setup word only you know.
 *    It's only used to create the first Admin account.
 * 3. Deploy → New deployment → Web app. Execute as: Me. Who has access: Anyone. Copy the /exec address.
 * 4. Open the GH Song Book, tap "First-time setup", enter the setup word, your name and a PIN.
 * 5. Invite the band: Songs → Band settings → Members → Invite someone. Each link works once, for 7 days.
 *
 * Updating this script later: Deploy → Manage deployments → pencil → Version: New version → Deploy.
 * (Keeps the same /exec address.)
 *
 * Roles:  Admin    – everything, plus adding and removing members
 *         Leader   – edit band songs and set lists, lead the band (leader mode)
 *         Musician – view songs and set lists, follow the leader, keep their own versions of songs
 */

const SHEET_NAME = 'Songs';
const HEADERS = ['id', 'title', 'artist', 'key', 'text', 'updated', 'updated by'];
const SET_NAME = 'Setlist';      // older single set list (still read for upgrading)
const SCHED_NAME = 'Schedule';
const MEMBERS = 'Members';
const PERSONAL = 'Personal';
const ROLES = ['Admin', 'Leader', 'Musician'];
const SESSION_DAYS = 90;          // a phone stays signed in this long
const MAX_TRIES = 5;              // wrong PINs before a 10-minute lock
const INVITE_DAYS = 7;            // invite links stop working after this

/* ---------------- sheets ---------------- */

function tab_(name, headers, textCols, width) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (textCols) sh.getRange(textCols).setNumberFormat('@'); // plain text, never formulas
    if (width) sh.setColumnWidth(width[0], width[1]);
  }
  return sh;
}
function sheet_() {
  const sh = tab_(SHEET_NAME, HEADERS, 'A:E', [5, 420]);
  if (sh.getRange(1, 7).getValue() === '') sh.getRange(1, 7).setValue('updated by').setFontWeight('bold');
  return sh;
}
function setSheet_() { return tab_(SET_NAME, ['order', 'id', 'title (for reference)'], 'B:B'); }
function schedSheet_() {
  const sh = tab_(SCHED_NAME, ['id', 'date', 'name', 'song ids', 'songs (for reference)', 'keys'], 'A:D', [5, 420]);
  if (sh.getRange(1, 6).getValue() === '') sh.getRange(1, 6).setValue('keys').setFontWeight('bold');
  return sh;
}
function membersSheet_() { return tab_(MEMBERS, ['name', 'role', 'pin (scrambled)', 'salt', 'active', 'last sign-in'], 'A:D'); }
function personalSheet_() { return tab_(PERSONAL, ['member', 'song id', 'text', 'updated'], 'A:C', [3, 420]); }

function rows_(sh, cols) {
  const last = sh.getLastRow();
  return last < 2 ? [] : sh.getRange(2, 1, last - 1, cols).getValues();
}

function readSetlist_() { return rows_(setSheet_(), 2).map(r => String(r[1])).filter(String); }

function readSchedule_() {
  return rows_(schedSheet_(), 6).filter(r => r[0] !== '').map(r => ({
    id: String(r[0]),
    date: r[1] instanceof Date ? Utilities.formatDate(r[1], Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(r[1]),
    name: String(r[2]),
    ids: String(r[3]).split(',').map(x => x.trim()).filter(String),
    keys: parseKeys_(r[5])
  }));
}
function parseKeys_(v) {
  try { const o = JSON.parse(String(v || '{}')); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function clean_(v) { return String(v == null ? '' : v).slice(0, 45000); }

/* ---------------- sign-in ---------------- */

function hash_(pin, salt) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + pin, Utilities.Charset.UTF_8);
  return bytes.map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}
function findMember_(name) {
  const want = String(name || '').trim().toLowerCase();
  const data = rows_(membersSheet_(), 6);
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][0]).trim().toLowerCase() === want) {
      return { row: i + 2, name: String(data[i][0]).trim(), role: String(data[i][1]), hash: String(data[i][2]), salt: String(data[i][3]),
               active: data[i][4] !== false && String(data[i][4]).toLowerCase() !== 'false' && String(data[i][4]).toLowerCase() !== 'no' };
    }
  }
  return null;
}
function validPin_(pin) { return /^\d{4,6}$/.test(String(pin || '')); }

function newSession_(m) {
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('tok_' + token,
    JSON.stringify({ name: m.name, role: m.role, exp: Date.now() + SESSION_DAYS * 864e5 }));
  membersSheet_().getRange(m.row, 6).setValue(new Date());
  return token;
}
// who is asking, or null
function who_(token) {
  if (!token || !/^[a-f0-9]{64}$/.test(String(token))) return null;
  const cache = CacheService.getScriptCache(), hit = cache.get('who_' + token); // remembered for a minute, keeps leader mode quick
  if (hit) {
    try {
      const c = JSON.parse(hit), changed = +(cache.get('memchg_' + c.u.name.toLowerCase()) || 0);
      if (changed < c.t) return c.u; // the member wasn't changed by an Admin since this was remembered
    } catch (e) {}
  }
  const u = whoSlow_(token);
  if (u) cache.put('who_' + token, JSON.stringify({ u: u, t: Date.now() }), 60);
  return u;
}
function whoSlow_(token) {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty('tok_' + token);
  if (!raw) return null;
  let s; try { s = JSON.parse(raw); } catch (e) { return null; }
  if (!s || s.exp < Date.now()) { props.deleteProperty('tok_' + token); return null; }
  const m = findMember_(s.name);
  if (!m || !m.active) { props.deleteProperty('tok_' + token); return null; } // removed or switched off: signed out everywhere
  return { name: m.name, role: m.role };
}
const canEdit_ = u => u && (u.role === 'Admin' || u.role === 'Leader');
const isAdmin_ = u => u && u.role === 'Admin';

function membersCount_() { return rows_(membersSheet_(), 1).filter(r => String(r[0]).trim()).length; }

function signIn_(body) {
  const cache = CacheService.getScriptCache();
  const name = String(body.name || '').trim(), pin = String(body.pin || '');
  if (!name || !validPin_(pin)) return { ok: false, error: 'Enter your name and a 4–6 digit PIN.' };

  // first-time setup: no members yet → the setup word creates the first Admin
  if (body.setup) {
    if (membersCount_() > 0) return { ok: false, error: 'Setup is already done. Sign in instead.' };
    const pass = PropertiesService.getScriptProperties().getProperty('PASSCODE') || '';
    if (!pass) return { ok: false, error: 'Add a PASSCODE in Apps Script → Project Settings → Script properties first.' };
    if (String(body.setup) !== pass) return { ok: false, error: 'That setup word is not right.' };
    const salt = Utilities.getUuid();
    membersSheet_().appendRow([name, 'Admin', hash_(pin, salt), salt, true, '']);
    const m = findMember_(name);
    return { ok: true, token: newSession_(m), me: { name: m.name, role: m.role } };
  }

  const lockKey = 'tries_' + name.toLowerCase();
  const tries = +(cache.get(lockKey) || 0);
  if (tries >= MAX_TRIES) return { ok: false, error: 'Too many wrong PINs. Try again in 10 minutes.' };
  const m = findMember_(name);
  if (!m || !m.active || hash_(pin, m.salt) !== m.hash) {
    cache.put(lockKey, String(tries + 1), 600);
    if (!membersCount_()) return { ok: false, error: 'No members yet. Use First-time setup.', setup: true };
    return { ok: false, error: 'Name or PIN is not right.' };
  }
  cache.remove(lockKey);
  return { ok: true, token: newSession_(m), me: { name: m.name, role: m.role } };
}

/* ---------------- invites ---------------- */

function readInvite_(code) {
  if (!/^[a-f0-9]{24}$/.test(String(code || ''))) return null;
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty('inv_' + code);
  if (!raw) return null;
  let v; try { v = JSON.parse(raw); } catch (e) { return null; }
  if (!v || v.exp < Date.now()) { props.deleteProperty('inv_' + code); return null; }
  return v;
}
function listInvites_() {
  const all = PropertiesService.getScriptProperties().getProperties(), out = [];
  Object.keys(all).forEach(k => {
    if (k.indexOf('inv_') !== 0) return;
    try { const v = JSON.parse(all[k]); if (v.exp > Date.now()) out.push({ code: k.slice(4), role: v.role, name: v.name || '', exp: v.exp }); } catch (e) {}
  });
  return out.sort((a, b) => a.exp - b.exp);
}
function signUp_(body) {
  const code = String(body.code || '');
  const inv = readInvite_(code);
  if (!inv) return { ok: false, error: 'This invite link has expired or was already used. Ask your band admin for a new one.' };
  const name = String(body.name || '').trim().slice(0, 40), pin = String(body.pin || '');
  if (!name) return { ok: false, error: 'Enter your name.' };
  if (!validPin_(pin)) return { ok: false, error: 'Choose a PIN of 4 to 6 digits.' };
  if (findMember_(name)) return { ok: false, error: 'Someone in the band already uses that name. Add your surname or a nickname.' };
  const salt = Utilities.getUuid();
  membersSheet_().appendRow([name, inv.role, hash_(pin, salt), salt, true, '']);
  PropertiesService.getScriptProperties().deleteProperty('inv_' + code); // each link works once
  const m = findMember_(name);
  return { ok: true, token: newSession_(m), me: { name: m.name, role: m.role } };
}

/* ---------------- reading ---------------- */

// Instant leader mode: Firebase settings an Admin pastes in Settings, plus a secret room name
function fbRead_() {
  const v = PropertiesService.getScriptProperties().getProperty('FIREBASE');
  try { return v ? JSON.parse(v) : null; } catch (e) { return null; }
}

function readLive_() {
  const v = CacheService.getScriptCache().get('live');
  try { return v ? JSON.parse(v) : null; } catch (e) { return null; }
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action === 'hello') return json_({ ok: true, needsSetup: membersCount_() === 0 }); // used by the sign-in screen
  if (p.action === 'invite') {                                                             // used by the join screen
    const inv = readInvite_(p.code);
    return json_(inv ? { ok: true, role: inv.role, name: inv.name || '', exp: inv.exp } : { ok: false, error: 'This invite link has expired or was already used. Ask your band admin for a new one.' });
  }
  const u = who_(p.token);
  if (!u) return json_({ ok: false, error: 'signin', needsSetup: membersCount_() === 0 });
  if (p.action === 'live') return json_({ ok: true, live: readLive_() });

  const songs = rows_(sheet_(), 5).filter(r => r[0] !== '')
    .map(r => ({ id: String(r[0]), title: r[1], artist: r[2], key: r[3], text: r[4] }));
  const mine = {};
  rows_(personalSheet_(), 3).forEach(r => { if (String(r[0]).toLowerCase() === u.name.toLowerCase()) mine[String(r[1])] = String(r[2]); });
  const out = { ok: true, me: u, songs: songs, setlist: readSetlist_(), schedule: readSchedule_(), personal: mine };
  if (isAdmin_(u)) out.members = rows_(membersSheet_(), 6).filter(r => String(r[0]).trim())
    .map(r => ({ name: String(r[0]), role: String(r[1]), active: r[4] !== false && String(r[4]).toLowerCase() !== 'false',
                 last: r[5] instanceof Date ? Utilities.formatDate(r[5], Session.getScriptTimeZone(), 'yyyy-MM-dd') : '' }));
  if (isAdmin_(u)) out.invites = listInvites_();
  const fb = fbRead_(); if (fb) out.firebase = fb;
  return json_(out);
}

/* ---------------- changes ---------------- */

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad request' }); }

  if (body.action === 'signin') return json_(signIn_(body));
  if (body.action === 'signup') {
    const lk = LockService.getScriptLock(); lk.waitLock(15000);
    try { return json_(signUp_(body)); } finally { lk.releaseLock(); }
  }

  const u = who_(body.token);
  if (!u) return json_({ ok: false, error: 'signin' });

  if (body.action === 'signout') {
    PropertiesService.getScriptProperties().deleteProperty('tok_' + body.token);
    CacheService.getScriptCache().remove('who_' + body.token);
    return json_({ ok: true });
  }

  if (body.action === 'createInvite' || body.action === 'cancelInvite') {
    if (!isAdmin_(u)) return json_({ ok: false, error: 'Only an Admin can invite people.' });
    const props = PropertiesService.getScriptProperties();
    if (body.action === 'cancelInvite') { if (/^[a-f0-9]{24}$/.test(String(body.code || ''))) props.deleteProperty('inv_' + body.code); return json_({ ok: true }); }
    const role = ROLES.indexOf(body.role) >= 0 ? body.role : 'Musician';
    const code = Utilities.getUuid().replace(/-/g, '').slice(0, 24);
    const exp = Date.now() + INVITE_DAYS * 864e5;
    props.setProperty('inv_' + code, JSON.stringify({ role: role, name: String(body.name || '').trim().slice(0, 40), exp: exp, by: u.name }));
    return json_({ ok: true, code: code, role: role, exp: exp });
  }

  if (body.action === 'setFirebase') {
    if (!isAdmin_(u)) return json_({ ok: false, error: 'Only an Admin can change this.' });
    const props = PropertiesService.getScriptProperties();
    if (body.off) { props.deleteProperty('FIREBASE'); return json_({ ok: true, firebase: null }); }
    const c = body.config || {}, s = v => String(v || '').trim();
    const cfg = { apiKey: s(c.apiKey), authDomain: s(c.authDomain), databaseURL: s(c.databaseURL).replace(/\/+$/, ''), projectId: s(c.projectId), appId: s(c.appId) };
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(cfg.apiKey)) return json_({ ok: false, error: 'The apiKey is missing or looks wrong.' });
    if (!/^[a-z0-9-]{3,60}$/.test(cfg.projectId)) return json_({ ok: false, error: 'The projectId is missing or looks wrong.' });
    if (!/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.(firebaseio\.com|firebasedatabase\.app)$/.test(cfg.databaseURL))
      return json_({ ok: false, error: 'The database URL is missing. Copy it from Realtime Database in Firebase (it ends in firebasedatabase.app or firebaseio.com).' });
    if (cfg.authDomain && !/^[a-z0-9.-]{4,120}$/.test(cfg.authDomain)) cfg.authDomain = '';
    if (cfg.appId && !/^[0-9a-z:]{5,80}$/.test(cfg.appId)) cfg.appId = '';
    const old = fbRead_();
    const room = (old && old.room) || (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    const fb = { config: cfg, room: room };
    props.setProperty('FIREBASE', JSON.stringify(fb));
    return json_({ ok: true, firebase: fb });
  }

  if (body.action === 'live') {
    if (!canEdit_(u)) return json_({ ok: false, error: 'Only leaders can lead the band.' });
    const lv = body.live || {};
    const live = { song: String(lv.song || ''), sec: String(lv.sec || ''), key: String(lv.key || '').slice(0, 8), by: u.name, t: Date.now() };
    if (lv.stop) CacheService.getScriptCache().remove('live');
    else CacheService.getScriptCache().put('live', JSON.stringify(live), 21600); // forgotten after 6 hours
    return json_({ ok: true });
  }

  // ---- GH Show backups: copies of the projector computer's songs and settings, kept in this Google account's Drive ----
  if (body.action === 'showBackup' || body.action === 'showBackups' || body.action === 'showBackupGet') {
    if (!canEdit_(u)) return json_({ ok: false, error: 'Only Leaders and Admins can back up GH Show.' });
    try { return showBackupAction_(body); }
    catch (err) {
      const m = String(err && err.message || err);
      return json_({ ok: false, error: /permission|authoriz/i.test(m)
        ? 'GH Song Book needs permission to use Google Drive. In Apps Script, choose authorizeDrive at the top and click Run once.'
        : 'Google Drive: ' + m });
    }
  }


  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    // ---- personal versions: anyone signed in, only their own ----
    if (body.action === 'savePersonal' || body.action === 'deletePersonal') {
      const ps = personalSheet_();
      const data = rows_(ps, 2);
      const id = String(body.id || (body.song && body.song.id) || '');
      let row = -1;
      data.forEach((r, i) => { if (String(r[0]).toLowerCase() === u.name.toLowerCase() && String(r[1]) === id) row = i + 2; });
      if (body.action === 'deletePersonal') { if (row > 0) ps.deleteRow(row); return json_({ ok: true }); }
      const vals = [u.name, id, clean_(body.text), new Date()];
      if (row > 0) ps.getRange(row, 1, 1, 4).setValues([vals]); else ps.appendRow(vals);
      return json_({ ok: true });
    }

    // ---- members: Admin only ----
    if (body.action === 'saveMember' || body.action === 'removeMember') {
      if (!isAdmin_(u)) return json_({ ok: false, error: 'Only an Admin can manage members.' });
      const ms = membersSheet_();
      const m = findMember_(body.name);
      CacheService.getScriptCache().put('memchg_' + String(body.name || '').trim().toLowerCase(), String(Date.now()), 300); // role/PIN/switch-off takes effect right away
      if (body.action === 'removeMember') {
        if (!m) return json_({ ok: true });
        if (m.name.toLowerCase() === u.name.toLowerCase()) return json_({ ok: false, error: "You can't remove yourself." });
        ms.deleteRow(m.row);
        return json_({ ok: true });
      }
      const name = String(body.name || '').trim().slice(0, 40);
      const role = ROLES.indexOf(body.role) >= 0 ? body.role : 'Musician';
      if (!name) return json_({ ok: false, error: 'Enter a name.' });
      if (m && m.name.toLowerCase() === u.name.toLowerCase() && role !== 'Admin') return json_({ ok: false, error: "You can't remove your own Admin role." });
      if (m && m.name.toLowerCase() === u.name.toLowerCase() && body.active === false) return json_({ ok: false, error: "You can't switch yourself off." });
      if (body.pin && !validPin_(body.pin)) return json_({ ok: false, error: 'PINs are 4 to 6 digits.' });
      if (!m && !body.pin) return json_({ ok: false, error: 'Give the new member a PIN.' });
      const active = body.active !== false;
      if (m) {
        ms.getRange(m.row, 2).setValue(role);
        ms.getRange(m.row, 5).setValue(active);
        if (body.pin) { const salt = Utilities.getUuid(); ms.getRange(m.row, 3, 1, 2).setValues([[hash_(body.pin, salt), salt]]); }
      } else {
        const salt = Utilities.getUuid();
        ms.appendRow([name, role, hash_(body.pin, salt), salt, active, '']);
      }
      return json_({ ok: true });
    }

    // ---- band songs and schedule: Admin and Leader ----
    if (!canEdit_(u)) return json_({ ok: false, error: 'Only leaders can change the band chart. Save it as your own version instead.' });

    const sh = sheet_();
    const last = sh.getLastRow();
    const ids = last > 0 ? sh.getRange(1, 1, last, 1).getValues().map(r => String(r[0])) : [];
    const titles = {};
    if (last > 1) sh.getRange(2, 1, last - 1, 2).getValues().forEach(r => { titles[String(r[0])] = r[1]; });

    const save = song => {
      if (!song || !song.id) return;
      const row = [String(song.id), clean_(song.title), clean_(song.artist), clean_(song.key), clean_(song.text), new Date(), u.name];
      const i = ids.indexOf(String(song.id));
      if (i > 0) sh.getRange(i + 1, 1, 1, row.length).setValues([row]);
      else { sh.appendRow(row); ids.push(String(song.id)); }
    };

    if (body.action === 'save') {
      save(body.song);
    } else if (body.action === 'saveMany') {
      (body.songs || []).forEach(save);
    } else if (body.action === 'saveSet') {
      const st = body.set || {};
      if (!st.id) return json_({ ok: false, error: 'missing set id' });
      const sids0 = (st.ids || []).map(String).slice(0, 100);
      const keys = {};
      Object.keys(st.keys || {}).forEach(k => { if (sids0.indexOf(String(k)) >= 0) keys[String(k)] = String(st.keys[k]).slice(0, 8); });
      const row = [String(st.id), clean_(st.date), clean_(st.name), sids0.join(','),
        sids0.map(id => (titles[id] || '?') + (keys[id] ? ' (' + keys[id] + ')' : '')).join(' · '), JSON.stringify(keys)];
      const ssh = schedSheet_();
      const n = ssh.getLastRow();
      const sids = n > 0 ? ssh.getRange(1, 1, n, 1).getValues().map(r => String(r[0])) : [];
      const i = sids.indexOf(String(st.id));
      if (i > 0) ssh.getRange(i + 1, 1, 1, 6).setValues([row]); else ssh.appendRow(row);
    } else if (body.action === 'deleteSet') {
      const ssh = schedSheet_();
      const n = ssh.getLastRow();
      const sids = n > 0 ? ssh.getRange(1, 1, n, 1).getValues().map(r => String(r[0])) : [];
      const i = sids.indexOf(String(body.id));
      if (i > 0) ssh.deleteRow(i + 1);
    } else if (body.action === 'delete') {
      const i = ids.indexOf(String(body.id));
      if (i > 0) sh.deleteRow(i + 1);
    } else {
      return json_({ ok: false, error: 'unknown action' });
    }
    return json_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}


// GH Show backups (called from doPost)
function showBackupAction_(body) {
  const folder = showBackupFolder_();
  if (body.action === 'showBackup') {
    const data = String(body.data || '');
    if (!data || data.length > 45 * 1024 * 1024) return json_({ ok: false, error: 'Backup is empty or too large.' });
    const label = String(body.label || '').replace(/[^\w .,:()-]/g, '').slice(0, 60);
    const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH-mm');
    const f = folder.createFile(Utilities.newBlob(data, 'application/json', 'GH Show ' + stamp + (label ? ' - ' + label : '') + '.json'));
    const keep = Math.max(5, Math.min(200, +body.keep || 30));
    const all = showBackupFiles_(folder);
    all.slice(keep).forEach(x => { try { x.file.setTrashed(true); } catch (e) {} });
    return json_({ ok: true, id: f.getId(), name: f.getName() });
  }
  if (body.action === 'showBackups') {
    return json_({ ok: true, folderUrl: folder.getUrl(), backups: showBackupFiles_(folder).map(x => ({ id: x.file.getId(), name: x.file.getName(), size: x.file.getSize(), at: x.at })) });
  }
  const f = showBackupFiles_(folder).find(x => x.file.getId() === String(body.id));
  if (!f) return json_({ ok: false, error: 'That backup was not found.' });
  return json_({ ok: true, data: f.file.getBlob().getDataAsString() });
}

// Run this once from the Apps Script editor so GH Song Book may use Google Drive for GH Show backups.
function authorizeDrive() {
  const f = showBackupFolder_();
  Logger.log('GH Show backups folder: ' + f.getUrl());
}

// GH Show backups live in one Drive folder; newest first
function showBackupFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SHOW_BACKUP_FOLDER');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  const f = DriveApp.createFolder('GH Show Backups');
  props.setProperty('SHOW_BACKUP_FOLDER', f.getId());
  return f;
}
function showBackupFiles_(folder) {
  const out = [], it = folder.getFiles();
  while (it.hasNext()) { const file = it.next(); if (!file.isTrashed() && /\.json$/.test(file.getName())) out.push({ file: file, at: file.getDateCreated().getTime() }); }
  return out.sort((a, b) => b.at - a.at);
}
