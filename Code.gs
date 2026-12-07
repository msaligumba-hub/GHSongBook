/**
 * Song Sheet – shared song list
 * Stores songs in a sheet tab called "Songs" and serves them to the Song Sheet page.
 *
 * Setup (once):
 * 1. Make a new Google Sheet. Extensions → Apps Script. Paste this file over everything.
 * 2. Optional but recommended: Project Settings (gear) → Script properties →
 *    Add property  PASSCODE  = a word your band shares. Needed to add, edit or delete songs.
 * 3. Deploy → New deployment → type "Web app".
 *    Execute as: Me.   Who has access: Anyone.
 *    Copy the web app address (ends in /exec).
 * 4. In the Song Sheet page: Songs → Band settings → enter the passcode.
 *
 * Updating this script later: Deploy → Manage deployments → pencil → Version: New version → Deploy.
 * (Keeps the same /exec address.)
 */

const SHEET_NAME = 'Songs';
const HEADERS = ['id', 'title', 'artist', 'key', 'text', 'updated'];
const SET_NAME = 'Setlist';      // older single set list (still read for upgrading)
const SCHED_NAME = 'Schedule';   // one row per dated set list

function sheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A:E').setNumberFormat('@'); // keep chord text as plain text, never formulas
    sh.setColumnWidth(5, 420);
  }
  return sh;
}

function setSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SET_NAME);
    sh.getRange(1, 1, 1, 3).setValues([['order', 'id', 'title (for reference)']]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('B:B').setNumberFormat('@');
  }
  return sh;
}

function readSetlist_() {
  const sh = setSheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 2, last - 1, 1).getValues().map(r => String(r[0])).filter(String);
}

function schedSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SCHED_NAME);
  if (!sh) {
    sh = ss.insertSheet(SCHED_NAME);
    sh.getRange(1, 1, 1, 6).setValues([['id', 'date', 'name', 'song ids', 'songs (for reference)', 'keys']]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A:D').setNumberFormat('@'); // keep dates as plain YYYY-MM-DD text
    sh.setColumnWidth(5, 420);
  }
  if (sh.getRange(1, 6).getValue() === '') sh.getRange(1, 6).setValue('keys').setFontWeight('bold'); // upgrade older sheets
  return sh;
}

function readSchedule_() {
  const sh = schedSheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 6).getValues()
    .filter(r => r[0] !== '')
    .map(r => ({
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
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// Leader mode: the leader's phone stores where the band is; other phones ask for it every couple of seconds.
function readLive_() {
  const v = CacheService.getScriptCache().get('live');
  try { return v ? JSON.parse(v) : null; } catch (e) { return null; }
}

// Anyone with the address can read the song list.
function doGet(e) {
  if (e && e.parameter && e.parameter.action === 'live') return json_({ ok: true, live: readLive_() });
  const values = sheet_().getDataRange().getValues();
  values.shift(); // headers
  const songs = values
    .filter(r => r[0] !== '')
    .map(r => ({ id: String(r[0]), title: r[1], artist: r[2], key: r[3], text: r[4] }));
  return json_({ ok: true, songs: songs, setlist: readSetlist_(), schedule: readSchedule_() });
}

// Adding, editing and deleting need the band passcode (if one is set).
function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad request' });
  }

  const pass = PropertiesService.getScriptProperties().getProperty('PASSCODE') || '';
  if (pass && body.passcode !== pass) return json_({ ok: false, error: 'wrong passcode' });

  if (body.action === 'live') {
    const lv = body.live || {};
    const live = { song: String(lv.song || ''), sec: String(lv.sec || ''), key: String(lv.key || '').slice(0, 8), by: String(lv.by || '').slice(0, 40), t: Date.now() };
    if (lv.stop) CacheService.getScriptCache().remove('live');
    else CacheService.getScriptCache().put('live', JSON.stringify(live), 21600); // forgotten after 6 hours
    return json_({ ok: true });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = sheet_();
    const last = sh.getLastRow();
    const ids = last > 0 ? sh.getRange(1, 1, last, 1).getValues().map(r => String(r[0])) : [];

    const save = song => {
      if (!song || !song.id) return;
      const row = [String(song.id), clean_(song.title), clean_(song.artist), clean_(song.key), clean_(song.text), new Date()];
      const i = ids.indexOf(String(song.id));
      if (i > 0) {
        sh.getRange(i + 1, 1, 1, row.length).setValues([row]);
      } else {
        sh.appendRow(row);
        ids.push(String(song.id));
      }
    };

    if (body.action === 'save') {
      save(body.song);
    } else if (body.action === 'saveMany') {
      (body.songs || []).forEach(save);
    } else if (body.action === 'setlist') {
      const ids = (body.ids || []).map(String).slice(0, 100);
      const titles = {};
      if (last > 1) sh.getRange(2, 1, last - 1, 2).getValues().forEach(r => { titles[String(r[0])] = r[1]; });
      const ssh = setSheet_();
      if (ssh.getLastRow() > 1) ssh.getRange(2, 1, ssh.getLastRow() - 1, 3).clearContent();
      if (ids.length) ssh.getRange(2, 1, ids.length, 3).setValues(ids.map((id, i) => [i + 1, id, titles[id] || '']));
    } else if (body.action === 'saveSet') {
      const st = body.set || {};
      if (!st.id) return json_({ ok: false, error: 'missing set id' });
      const titles = {};
      if (last > 1) sh.getRange(2, 1, last - 1, 2).getValues().forEach(r => { titles[String(r[0])] = r[1]; });
      const ids = (st.ids || []).map(String).slice(0, 100);
      const keys = {};
      Object.keys(st.keys || {}).forEach(k => { if (ids.indexOf(String(k)) >= 0) keys[String(k)] = String(st.keys[k]).slice(0, 8); });
      const row = [String(st.id), clean_(st.date), clean_(st.name), ids.join(','),
        ids.map(id => (titles[id] || '?') + (keys[id] ? ' (' + keys[id] + ')' : '')).join(' · '), JSON.stringify(keys)];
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

function clean_(v) {
  return String(v == null ? '' : v).slice(0, 45000);
}
