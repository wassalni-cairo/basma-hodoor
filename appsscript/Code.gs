/**
 * بصمة الحضور — Google Apps Script backend (Sheets + Drive)
 * Deploy: Deploy → New deployment → Web app → Execute as: Me → Who has access: Anyone
 */

var SHEET_ID = '14HdTyhC_oxu4dHVdT-TFR44wFxf7nDazi-ULgDQzNJ4';
var PHOTO_FOLDER = 'بصمة الحضور — صور';
var PROP = PropertiesService.getScriptProperties();

function ss_() { return SpreadsheetApp.openById(SHEET_ID); }

function sheet_(name) {
  var s = ss_().getSheetByName(name);
  if (!s) s = ss_().insertSheet(name);
  return s;
}

function readAll_(name) {
  var sh = sheet_(name);
  var vals = sh.getDataRange().getValues();
  if (vals.length < 2) return [];
  var head = vals[0].map(String);
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0]).trim() === '') continue;
    var o = {};
    for (var c = 0; c < head.length; c++) o[head[c]] = vals[i][c];
    o._row = i + 1;
    out.push(o);
  }
  return out;
}

function appendRow_(name, obj, head) {
  var sh = sheet_(name);
  if (sh.getLastRow() === 0) sh.appendRow(head);
  var cols = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  var row = cols.map(function (c) { return obj[c] !== undefined ? obj[c] : ''; });
  sh.appendRow(row);
}

function setting_(key, dflt) {
  var rows = readAll_('Settings');
  for (var i = 0; i < rows.length; i++) if (String(rows[i].key) === key) return String(rows[i].value || '');
  return dflt;
}

function setSetting_(key, value) {
  var sh = sheet_('Settings');
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0]) === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  }
  sh.appendRow([key, value]);
}

function hav_(lat1, lng1, lat2, lng2) {
  var R = 6371000, t = function (x) { return x * Math.PI / 180; };
  var dLat = t(lat2 - lat1), dLng = t(lng2 - lng1);
  var a = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(t(lat1)) * Math.cos(t(lat2)) * Math.pow(Math.sin(dLng / 2), 2);
  return 2 * R * Math.asin(Math.sqrt(a));
}

function sha_(s) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return raw.map(function (b) { return ('0' + (b & 0xFF).toString(16)).slice(-2); }).join('');
}

function nowCairo_() {
  return Utilities.formatDate(new Date(), 'Africa/Cairo', 'yyyy-MM-dd HH:mm:ss');
}
function todayCairo_() {
  return Utilities.formatDate(new Date(), 'Africa/Cairo', 'yyyy-MM-dd');
}
function hmCairo_() {
  return Utilities.formatDate(new Date(), 'Africa/Cairo', 'HH:mm');
}
function inWindow_(hm, start, end) {
  if (!start || !end || start === end) return true;
  return start < end ? (hm >= start && hm < end) : (hm >= start || hm < end);
}

function folder_() {
  var it = DriveApp.getFoldersByName(PHOTO_FOLDER);
  if (it.hasNext()) return it.next();
  return DriveApp.createFolder(PHOTO_FOLDER);
}

/* ---------------- public API ---------------- */

function bootstrap() {
  var places = readAll_('Places').filter(function (p) { return String(p.name).trim() !== ''; });
  var emps = readAll_('Employees');
  var tasks = readAll_('Tasks').filter(function (t) { return String(t.active) !== '0'; });
  return {
    places: places.map(function (p) {
      return { id: p.id, name: p.name, gov: p.gov, kind: p.kind, lat: Number(p.lat), lng: Number(p.lng), radius: Number(p.radius) || 500 };
    }),
    employees: emps.map(function (e) { return { id: e.id, code: String(e.code), name: e.name, sector: e.sector, gov: e.gov }; }),
    tasks: tasks.map(function (t) { return { id: t.id, name: t.name }; }),
    settings: {
      ping_minutes: Number(setting_('ping_minutes', '5')) || 5,
      loc_start: setting_('loc_start', '09:00'),
      loc_end: setting_('loc_end', '24:00'),
      radius_default: Number(setting_('radius_default', '500')) || 500
    },
    server_time: nowCairo_()
  };
}

function checkin(payload) {
  if (!payload || !payload.employee_id) return { ok: false, error: 'مفيش موظف' };
  if (payload.camera !== true) return { ok: false, error: 'الصورة لازم تكون من كاميرا الموبايل مباشرة — الرفع من المعرض مش مسموح' };
  var emps = readAll_('Employees');
  var emp = null;
  for (var i = 0; i < emps.length; i++) if (String(emps[i].id) === String(payload.employee_id)) emp = emps[i];
  if (!emp) return { ok: false, error: 'الموظف غير موجود' };
  if (String(emp.code) !== String(payload.pin || '')) return { ok: false, error: 'كود الموظف غلط' };

  var places = readAll_('Places');
  var place = null;
  for (var j = 0; j < places.length; j++) if (String(places[j].id) === String(payload.place_id)) place = places[j];
  if (!place) return { ok: false, error: 'المكان غير موجود' };

  var lat = Number(payload.lat), lng = Number(payload.lng);
  if (!isFinite(lat) || !isFinite(lng)) return { ok: false, error: 'مفيش لوكيشن' };
  var radius = Number(place.radius) || 500;
  var distance = Math.round(hav_(lat, lng, Number(place.lat), Number(place.lng)));
  var inside = distance <= radius;

  var photoId = '';
  if (payload.selfie && String(payload.selfie).indexOf('data:image') === 0) {
    var parts = String(payload.selfie).split(',');
    var mime = (parts[0].match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
    var blob = Utilities.newBlob(Utilities.base64Decode(parts[1]), mime, 'selfie_' + emp.code + '_' + Date.now() + '.jpg');
    var file = folder_().createFile(blob);
    photoId = file.getId();
  }

  var status = inside ? 'ok' : 'outside';
  var note = inside ? '' : 'برّه النطاق — المسافة ' + distance + ' متر والنطاق المسموح ' + radius + ' متر';
  var id = Utilities.getUuid();
  appendRow_('Attendance', {
    id: id, date: todayCairo_(), code: emp.code, name: emp.name, sector: emp.sector, gov: emp.gov,
    kind: 'in', ts: nowCairo_(), place_id: place.id, place_name: place.name, place_gov: place.gov,
    distance: distance, radius: radius, inside: inside ? 1 : 0, lat: lat, lng: lng,
    accuracy: Number(payload.accuracy) || '',
    photo_id: photoId,
    work_task: payload.work_task || '', work_note: payload.work_note || '',
    status: status, note: note
  }, ATT_HEAD);
  return { ok: inside, status: status, distance: distance, radius: radius, inside: inside, note: note, ts: nowCairo_(), place: place.name, employee: emp.name, id: id };
}

var ATT_HEAD = ['id', 'date', 'code', 'name', 'sector', 'gov', 'kind', 'ts', 'place_id', 'place_name', 'place_gov',
  'distance', 'radius', 'inside', 'lat', 'lng', 'accuracy', 'photo_id', 'work_task', 'work_note', 'status', 'note'];

function startShift(payload) {
  var emps = readAll_('Employees'), emp = null;
  for (var i = 0; i < emps.length; i++) if (String(emps[i].id) === String(payload.employee_id)) emp = emps[i];
  if (!emp || String(emp.code) !== String(payload.pin || '')) return { ok: false, error: 'كود الموظف غلط' };
  var id = Utilities.getUuid();
  appendRow_('Shifts', { id: id, employee_id: emp.id, code: emp.code, name: emp.name, start_ts: nowCairo_(), end_ts: '', active: 1, pings: 0, lat: payload.lat || '', lng: payload.lng || '' }, SHIFT_HEAD);
  return { ok: true, shift_id: id, ping_minutes: Number(setting_('ping_minutes', '5')) || 5 };
}

var SHIFT_HEAD = ['id', 'employee_id', 'code', 'name', 'start_ts', 'end_ts', 'active', 'pings', 'lat', 'lng'];

function ping(payload) {
  var start = setting_('loc_start', '09:00'), end = setting_('loc_end', '24:00');
  if (!inWindow_(hmCairo_(), start, end)) return { ok: false, error: 'التتبع متوقف دلوقتي — نافذة التتبع من ' + start + ' لـ ' + end };
  var shifts = readAll_('Shifts');
  var sh = null;
  for (var i = 0; i < shifts.length; i++) if (String(shifts[i].id) === String(payload.shift_id)) sh = shifts[i];
  if (!sh || String(sh.active) !== '1') return { ok: false, error: 'الشيفت مش شغال' };
  appendRow_('Pings', { id: Utilities.getUuid(), shift_id: sh.id, employee_id: sh.employee_id, code: sh.code, ts: nowCairo_(), lat: payload.lat, lng: payload.lng, accuracy: payload.accuracy || '' }, PING_HEAD);
  var sheet = sheet_('Shifts');
  sheet.getRange(sh._row, 8).setValue(Number(sh.pings || 0) + 1);
  return { ok: true, ts: nowCairo_() };
}

var PING_HEAD = ['id', 'shift_id', 'employee_id', 'code', 'ts', 'lat', 'lng', 'accuracy'];

function endShift(payload) {
  var shifts = readAll_('Shifts');
  for (var i = 0; i < shifts.length; i++) {
    if (String(shifts[i].id) === String(payload.shift_id)) {
      var sh = sheet_('Shifts');
      sh.getRange(shifts[i]._row, 5).setValue(shifts[i].start_ts);
      sh.getRange(shifts[i]._row, 6).setValue(nowCairo_());
      sh.getRange(shifts[i]._row, 7).setValue(0);
      return { ok: true };
    }
  }
  return { ok: false, error: 'الشيفت مش موجود' };
}

/* ---------------- admin ---------------- */

function adminLogin(password) {
  var hash = setting_('admin_hash', '');
  var salt = setting_('admin_salt', '');
  if (!hash) {
    salt = Utilities.getUuid();
    hash = sha_(salt + ':' + String(password || ''));
    setSetting_('admin_salt', salt);
    setSetting_('admin_hash', hash);
  } else if (sha_(salt + ':' + String(password || '')) !== hash) {
    return { ok: false, error: 'كلمة السر غلط' };
  }
  var token = Utilities.getUuid();
  PROP.setProperty('admin_token', token);
  PROP.setProperty('admin_token_at', String(Date.now()));
  return { ok: true, token: token };
}

function requireAdmin_(token) {
  var t = PROP.getProperty('admin_token');
  if (!t || String(token) !== t) throw new Error('مفتاح الإدارة غلط');
  return true;
}

function adminData(token) {
  requireAdmin_(token);
  return {
    places: readAll_('Places').map(function (p) { return { id: p.id, name: p.name, gov: p.gov, kind: p.kind, lat: Number(p.lat), lng: Number(p.lng), radius: Number(p.radius) }; }),
    employees: readAll_('Employees'),
    tasks: readAll_('Tasks'),
    settings: {
      ping_minutes: Number(setting_('ping_minutes', '5')) || 5,
      loc_start: setting_('loc_start', '09:00'),
      loc_end: setting_('loc_end', '24:00'),
      radius_default: Number(setting_('radius_default', '500')) || 500
    },
    sheet_url: ss_().getUrl()
  };
}

function savePlace(token, place) {
  requireAdmin_(token);
  var sh = sheet_('Places');
  var rows = readAll_('Places');
  var radius = Math.max(20, Math.min(3000, Number(place.radius) || 500));
  if (place.id) {
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].id) === String(place.id)) {
        sh.getRange(rows[i]._row, 1, 1, 7).setValues([[place.id, place.name, place.gov, place.kind, Number(place.lat), Number(place.lng), radius]]);
        return { ok: true, id: place.id };
      }
    }
  }
  var id = place.id || ('p-' + Utilities.getUuid().slice(0, 8));
  appendRow_('Places', { id: id, name: place.name, gov: place.gov, kind: place.kind, lat: Number(place.lat), lng: Number(place.lng), radius: radius }, ['id', 'name', 'gov', 'kind', 'lat', 'lng', 'radius']);
  return { ok: true, id: id };
}

function saveSettings(token, s) {
  requireAdmin_(token);
  if (s.ping_minutes) setSetting_('ping_minutes', String(Math.max(1, Math.min(60, Number(s.ping_minutes)))));
  if (s.loc_start) setSetting_('loc_start', String(s.loc_start));
  if (s.loc_end) setSetting_('loc_end', String(s.loc_end));
  if (s.radius_default) setSetting_('radius_default', String(Math.max(20, Math.min(3000, Number(s.radius_default)))));
  return { ok: true };
}

function saveTask(token, action, task) {
  requireAdmin_(token);
  var sh = sheet_('Tasks');
  var rows = readAll_('Tasks');
  if (action === 'add') {
    var maxSort = 0;
    rows.forEach(function (r) { maxSort = Math.max(maxSort, Number(r.sort) || 0); });
    appendRow_('Tasks', { id: 't-' + Utilities.getUuid().slice(0, 8), name: task.name, sort: maxSort + 1, active: 1 }, ['id', 'name', 'sort', 'active']);
  } else if (action === 'delete') {
    for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(task.id)) sh.getRange(rows[i]._row, 4).setValue(0);
  } else if (action === 'rename') {
    for (var j = 0; j < rows.length; j++) if (String(rows[j].id) === String(task.id)) sh.getRange(rows[j]._row, 2).setValue(task.name);
  }
  return { ok: true };
}

function editWorkNote(token, id, work_task, work_note) {
  requireAdmin_(token);
  var sh = sheet_('Attendance');
  var rows = readAll_('Attendance');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) === String(id)) {
      sh.getRange(rows[i]._row, 19).setValue(work_task || '');
      sh.getRange(rows[i]._row, 20).setValue(work_note || '');
      return { ok: true };
    }
  }
  return { ok: false, error: 'مفيش سجل' };
}

function attendanceLog(token, date) {
  requireAdmin_(token);
  var rows = readAll_('Attendance').filter(function (r) { return String(r.date) === String(date); });
  return rows.map(function (r) {
    return { id: r.id, ts: r.ts, code: String(r.code), name: r.name, place: r.place_name, gov: r.place_gov, distance: r.distance, status: r.status, note: r.note, work_task: r.work_task, work_note: r.work_note, has_photo: !!r.photo_id };
  });
}

function dailyReport(token, date) {
  requireAdmin_(token);
  var emps = readAll_('Employees');
  var att = readAll_('Attendance').filter(function (r) { return String(r.date) === String(date) && String(r.status) === 'ok'; });
  var order = ['المركزية', 'بحري', 'قبلي'];
  var colors = { 'المركزية': '#0d7c6a', 'بحري': '#1d4ed8', 'قبلي': '#b45309' };
  var groups = {};
  order.forEach(function (s) { groups[s] = []; });
  emps.forEach(function (e) {
    var hit = null;
    att.forEach(function (a) { if (String(a.code) === String(e.code)) hit = a; });
    var sector = order.indexOf(e.sector) >= 0 ? e.sector : 'المركزية';
    groups[sector].push({
      code: String(e.code), name: e.name, gov: e.gov,
      status: hit ? hit.place_name : 'لم يتم الافادة',
      note: hit ? (String(hit.work_note || '') || String(hit.work_task || '')) : '',
      source: hit ? 'auto' : 'none'
    });
  });
  var sectors = order.map(function (name) {
    return { name: name, color: colors[name], rows: groups[name].map(function (r, i) { r.idx = i + 1; return r; }) };
  });
  return { date: date, title: 'الحضور اليومي - كامل القطاع - ' + date, sectors: sectors };
}

function detailedRows_(from, to) {
  var rows = readAll_('Attendance').filter(function (r) {
    var d = String(r.date);
    return d >= String(from) && d <= String(to);
  });
  var byKey = {};
  rows.forEach(function (r) {
    var k = r.code + '|' + r.date;
    if (!byKey[k] || String(r.ts) < String(byKey[k].ts)) byKey[k] = r;
  });
  var out = [];
  Object.keys(byKey).forEach(function (k) {
    var r = byKey[k];
    var pings = readAll_('Pings').filter(function (p) { return String(p.code) === String(r.code) && String(p.ts).slice(0, 10) === String(r.date); }).length;
    out.push([r.date, String(r.code), r.name, r.sector, r.gov, String(r.ts).slice(11, 16), '', r.place_name, r.place_gov, r.distance,
      r.lat ? 'https://www.google.com/maps?q=' + r.lat + ',' + r.lng : '', inWindow_(String(r.ts).slice(11, 16), setting_('loc_start', '09:00'), setting_('loc_end', '24:00')) ? 'نعم' : 'لأ',
      pings, r.work_task || '', r.work_note || '']);
  });
  return out;
}

var DETAIL_HEAD = ['التاريخ', 'الكود', 'الاسم', 'القطاع', 'المحافظة', 'وقت الحضور', 'وقت الانصراف', 'مكان الحضور', 'محافظة المكان', 'المسافة (م)', 'لينك الموقع', 'جوه نافذة التتبع', 'عدد نقاط التتبع', 'نوع العمل', 'الأعمال المكلف بها'];

function detailedReport(token, from, to) {
  requireAdmin_(token);
  var rows = detailedRows_(from, to);
  return { head: DETAIL_HEAD, rows: rows, count: rows.length };
}

/* ---------------- exports (Sheet → xlsx / pdf) ---------------- */

function exportSheet_(token, from, to, format) {
  requireAdmin_(token);
  var rows = detailedRows_(from, to);
  var tmp = SpreadsheetApp.create('تقرير-مؤقت-' + Utilities.getUuid().slice(0, 6));
  var sh = tmp.getActiveSheet();
  sh.setName('الحضور التفصيلي');
  sh.getRange(1, 1, 1, DETAIL_HEAD.length).setValues([DETAIL_HEAD]).setFontWeight('bold');
  if (rows.length) sh.getRange(2, 1, rows.length, DETAIL_HEAD.length).setValues(rows);
  sh.setRightToLeft(true);
  SpreadsheetApp.flush();
  var url = 'https://docs.google.com/spreadsheets/d/' + tmp.getId() + '/export?format=' + (format === 'pdf' ? 'pdf' : 'xlsx') + '&portrait=false&size=A4';
  var resp = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  var b64 = Utilities.base64Encode(resp.getContent());
  DriveApp.getFileById(tmp.getId()).setTrashed(true);
  return { ok: true, name: 'attendance-detail-' + from + '_' + to + '.' + (format === 'pdf' ? 'pdf' : 'xlsx'),
    mime: format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    b64: b64 };
}

function exportXlsx(token, from, to) { return exportSheet_(token, from, to, 'xlsx'); }
function exportPdf(token, from, to) { return exportSheet_(token, from, to, 'pdf'); }

/* ---------------- photos ---------------- */

function photoB64(token, fileId) {
  requireAdmin_(token);
  var f = DriveApp.getFileById(fileId);
  return { ok: true, mime: f.getMimeType(), b64: Utilities.base64Encode(f.getBlob().getBytes()) };
}

/* ---------------- web app ---------------- */

function doGet(e) {
  var t = HtmlService.createTemplateFromFile('Index');
  return t.evaluate()
    .setTitle('بصمة الحضور')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}
