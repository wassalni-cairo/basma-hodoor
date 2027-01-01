/**
 * بصمة الحضور — Google Apps Script backend (Sheets + Drive)
 * Deploy: Deploy → New deployment → Web app → Execute as: Me → Who has access: Anyone
 */

var SHEET_ID = ''; // يتحدد تلقائيًا من خصائص المشروع بعد تشغيل setupNew()
var PHOTO_FOLDER = 'بصمة الحضور — صور';
var PROP = PropertiesService.getScriptProperties();

function ss_() { return SpreadsheetApp.openById(PROP.getProperty('SHEET_ID') || SHEET_ID); }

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

function exportCsv(token, from, to) {
  requireAdmin_(token);
  var rows = detailedRows_(from, to);
  var esc = function (v) { var s = String(v == null ? '' : v); return '"' + s.replace(/"/g, '""') + '"'; };
  var lines = [DETAIL_HEAD.map(esc).join(',')];
  for (var i = 0; i < rows.length; i++) lines.push(rows[i].map(esc).join(','));
  var csv = '\ufeff' + lines.join('\r\n');
  return { ok: true, name: 'attendance-detail-' + from + '_' + to + '.csv', mime: 'text/csv;charset=utf-8',
    b64: Utilities.base64Encode(csv, Utilities.Charset.UTF_8) };
}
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

var SEED = {"places":[["osm-eba72fa751a9","Aswan Police Department","أسوان","قسم شرطة",24.09453,32.898045,500],["osm-bd3035d4bf0d","Edfu Police Station","أسوان","قسم شرطة",24.97933,32.88002,500],["osm-22e5f652cf65","مركز شرطة السياحة _ قوة حراسة المعبد","أسوان","قسم شرطة",24.975033,32.872673,500],["osm-5682e025ea1b","قسم شرطة ثان اسيوط","أسيوط","قسم شرطة",27.182236,31.196945,500],["osm-035317131f33","مجمع محاكم البدارى","أسيوط","محكمة",26.989653,31.412775,500],["osm-e425faf41c1c","مركز شرطة البداري","أسيوط","قسم شرطة",26.992079,31.415123,500],["osm-8607c86bdad5","Luxor Elementary Court","الأقصر","محكمة",25.689651,32.633224,500],["osm-2c623c7c328c","Poste de police","الأقصر","قسم شرطة",25.641418,32.584965,500],["osm-d47859ba5e36","Tourism Police","الأقصر","قسم شرطة",25.700119,32.63826,500],["osm-6d8338ef179d","محكمة حتشبسوت","الأقصر","محكمة",25.737602,32.608032,500],["osm-efc1c8f6916e","قسم شرطة باب شرقي","الإسكندرية","قسم شرطة",31.201996,29.917406,500],["osm-3acf63c42609","قسم شرطة رمل ثان","الإسكندرية","قسم شرطة",31.23042,29.988295,500],["osm-451fa4cd7b99","قسم شرطة كرموز","الإسكندرية","قسم شرطة",31.17543,29.899494,500],["osm-d84b56333ff7","محكمة الاسكندرية الابتدائية","الإسكندرية","محكمة",31.200191,29.892683,500],["osm-1dd6641b11f3","محكمة غرب الأسكندرية الإبتدائية","الإسكندرية","محكمة",31.137012,29.823755,500],["osm-8e0c80a77cf8","نقطة شرطة الابراهيمية","الإسكندرية","قسم شرطة",31.207878,29.929237,500],["osm-3d43459fa3a2","نقطة شرطة مدينة فيصل","الإسكندرية","قسم شرطة",31.262722,30.000116,500],["osm-1cc7399af4fd","District Court of Hurghada","البحر الأحمر","محكمة",27.254719,33.81367,500],["osm-23d5feaf1828","Hurghada police station","البحر الأحمر","قسم شرطة",27.177773,33.822098,500],["osm-912bbb6dc920","Police complex in Safaga","البحر الأحمر","قسم شرطة",26.759062,33.919212,500],["osm-f06343bbcf39","Traffic police","البحر الأحمر","قسم شرطة",27.090197,33.840225,500],["osm-2fc59420024f","قسم شرطة الغردقة ثان","البحر الأحمر","قسم شرطة",27.25773,33.801064,500],["osm-583ceb0fd1ea","قسم شرطة الرحمانية","البحيرة","قسم شرطة",31.125261,30.630344,500],["osm-40e37e84d633","قسم شرطة كفر الدوار","البحيرة","قسم شرطة",31.138327,30.130617,500],["osm-beec5fdf9415","محكمة الرحمانية الجزئية","البحيرة","محكمة",31.105757,30.636015,500],["osm-e9b4545391fa","Military Police","الجيزة","قسم شرطة",30.009844,31.207638,500],["osm-6f8e0e77f7ee","Talibia Police Station قسم شرطة الطالبيه","الجيزة","قسم شرطة",30.009567,31.201015,500],["osm-0c6b91cddeba","Tourist Police","الجيزة","قسم شرطة",29.808222,31.229834,500],["osm-85817cf918cf","قسم شرطة الأهرام","الجيزة","قسم شرطة",29.983932,31.133741,500],["osm-6db82ee8d837","قسم شرطة الجيزة","الجيزة","قسم شرطة",30.010126,31.21793,500],["osm-37005b398274","قسم شرطة الدقى","الجيزة","قسم شرطة",30.039043,31.218985,500],["osm-319edf66e218","قسم شرطة العجوزة","الجيزة","قسم شرطة",30.046646,31.217234,500],["osm-09f33f866b55","قسم شرطة الوراق","الجيزة","قسم شرطة",30.10665,31.214827,500],["osm-803398172211","قسم شرطة ثان 6 أكتوبر","الجيزة","قسم شرطة",29.968088,30.898504,500],["osm-24ab4aaf3190","قسم شرطه بولاق الدكرور","الجيزة","قسم شرطة",30.02755,31.199862,500],["osm-f81433068592","محكمة 6 أكتوبر الأبتدائية","الجيزة","محكمة",29.970537,30.897997,500],["osm-8cddc9a142bd","محكمة إمبابة","الجيزة","محكمة",30.074957,31.221388,500],["osm-ac0a7cc1b97e","محكمة الجيزة الابتدائية","الجيزة","محكمة",30.01097,31.208529,500],["osm-fa56326c8d5a","مخفر شرطة شيهريميني","الجيزة","قسم شرطة",28.930244,28.929873,500],["osm-5f1341fcbc75","مركز شرطة ابو النمرس","الجيزة","قسم شرطة",29.95793,31.212778,500],["osm-432076f53c10","مركز شرطة المناشي","الجيزة","قسم شرطة",30.184763,31.106562,500],["osm-cd76bfd40307","مركز شرطة كرداسة","الجيزة","قسم شرطة",30.065195,31.025517,500],["osm-28ec73f30e3e","نقطة شرطة  أرض اللواء","الجيزة","قسم شرطة",30.056366,31.188623,500],["osm-3d1f79c0e657","نقطة شرطة الزمالك","الجيزة","قسم شرطة",30.055489,31.219677,500],["osm-dff10e8dbd8a","Al-Sunbullawayn Police Station","الدقهلية","قسم شرطة",30.883535,31.459824,500],["osm-8451951b862e","قسم شرطة المنصورة أول","الدقهلية","قسم شرطة",31.04687,31.379644,500],["osm-59fa69555cfe","قسم شرطة المنصورة ثانى","الدقهلية","قسم شرطة",31.042948,31.392797,500],["osm-7e28aba51a2a","مجمع محاكم المنصورة القديم","الدقهلية","محكمة",31.047173,31.375465,500],["osm-566e487bdc4b","محكمة الاسئناف","الدقهلية","محكمة",31.049751,31.391893,500],["osm-f3c737c854ae","محكمة المنصورة الابتدائية","الدقهلية","محكمة",31.03243,31.394783,500],["osm-7a9aa6af4038","محكمة طلخا الجزئية","الدقهلية","محكمة",31.052881,31.39035,500],["osm-33ca5b46460e","محكمة ميت غمر","الدقهلية","محكمة",30.715858,31.267637,500],["osm-726d3327f90d","مركز شرطة تلبانة","الدقهلية","قسم شرطة",30.978525,31.45564,500],["osm-def16d2f3478","مركز شرطة طلخا","الدقهلية","قسم شرطة",31.050638,31.380728,500],["osm-329e00ce3d55","Deyarb Negm Police Station - مركز شرطة ديرب نجم","الشرقية","قسم شرطة",30.752958,31.458931,500],["osm-fd2d8e5b913c","قسم أول فاقوس","الشرقية","قسم شرطة",30.716667,31.8,500],["osm-d55af95b6ee8","قسم شرطة أول العاشر من رمضان","الشرقية","قسم شرطة",30.285797,31.740429,500],["osm-8e257b780d8d","محكمة الزقازيق","الشرقية","محكمة",30.585579,31.522,500],["osm-69cb36a6b606","محكمة العاشر","الشرقية","محكمة",30.288054,31.741068,500],["osm-3913f1400665","محكمة بركة السبع","الغربية","محكمة",30.63758,31.08513,500],["osm-66c01658ca89","قسم ثالث","الفيوم","قسم شرطة",29.305836,30.829695,500],["osm-7244824a0423","Madinaty Police Department","القاهرة","قسم شرطة",30.084131,31.641989,500],["osm-c76fec0ee403","المحكمة الدستورية","القاهرة","محكمة",29.968792,31.239637,500],["osm-474090ebfcd9","قسم أول مدينة نصر","القاهرة","قسم شرطة",30.068796,31.34116,500],["osm-078d0b050fe5","قسم الزاوية الحمراء","القاهرة","قسم شرطة",30.096252,31.266157,500],["osm-6e60f3b78bb0","قسم الشرطة عين شمس","القاهرة","قسم شرطة",30.114063,31.331362,500],["osm-f99cb7857f04","قسم شرطة الأسمرات","القاهرة","قسم شرطة",29.992876,31.341928,500],["osm-98c098869f2a","قسم شرطة الازبكية","القاهرة","قسم شرطة",30.06029,31.244072,500],["osm-b68de4a1238c","قسم شرطة الاميرية","القاهرة","قسم شرطة",30.111797,31.29502,500],["osm-24d99122167b","قسم شرطة الخليفة","القاهرة","قسم شرطة",30.030804,31.255903,500],["osm-7f89af80e4ed","قسم شرطة الدرب الاحمر","القاهرة","قسم شرطة",30.037275,31.251944,500],["osm-3ba8c96feddb","قسم شرطة الشروق","القاهرة","قسم شرطة",30.170803,31.643894,500],["osm-e71981537a86","قسم شرطة المعادي","القاهرة","قسم شرطة",29.960075,31.262308,500],["osm-6e2e934cfa50","قسم شرطة المقطم","القاهرة","قسم شرطة",30.011131,31.330528,500],["osm-332afaab057d","قسم شرطة الموسكي","القاهرة","قسم شرطة",30.049648,31.249533,500],["osm-b519bd0f7a8a","قسم شرطة حدائق القبة","القاهرة","قسم شرطة",30.093931,31.284105,500],["osm-7c0c06b4c6b1","قسم شرطة عابدين","القاهرة","قسم شرطة",30.043623,31.24929,500],["osm-75d06056091f","قسم شرطة قصر النيل","القاهرة","قسم شرطة",30.034971,31.231163,500],["osm-a58173b0a49f","قسم شرطة مدينة بدر","القاهرة","قسم شرطة",30.136322,31.711252,500],["osm-26969d8cf251","قسم شرطة مدينة نصر ثان","القاهرة","قسم شرطة",30.050098,31.312359,500],["osm-830d303222f9","قسم شرطة مصر القديمة","القاهرة","قسم شرطة",30.004725,31.227057,500],["osm-b7f000a1ab56","قسم شرطه السيده زينب","القاهرة","قسم شرطة",30.03153,31.24316,500],["osm-35209cef0e5a","مجمع محاكم مصر الجديدة","القاهرة","محكمة",30.10368,31.329803,500],["osm-7bde8a3e3f36","محكمة الاميرية","القاهرة","محكمة",30.11358,31.29203,500],["osm-596cf291ba14","محكمة القاهرة الاقتصادية","القاهرة","محكمة",29.986986,31.304821,500],["osm-839c22017b92","محكمة جنوب القاهرة الإبتدائية","القاهرة","محكمة",30.024332,31.242647,500],["osm-bdde7327251b","محكمة حلوان الابتدائية","القاهرة","محكمة",29.849442,31.338589,500],["osm-bbbf0693d764","محكمة شمال القاهرة الإبتدائية","القاهرة","محكمة",30.072361,31.287895,500],["osm-d04b514d7708","محكمة عابدين","القاهرة","محكمة",30.047083,31.246298,500],["osm-22a23c10907e","محكمه مدينة نصر","القاهرة","محكمة",30.040295,31.334143,500],["osm-7af4d2a190de","مخفر مصر الجديدة","القاهرة","قسم شرطة",30.097166,31.32812,500],["osm-87a71af4eb7d","نقطة شرطة المنيل","القاهرة","قسم شرطة",30.01505,31.22724,500],["osm-4ee01c4b144b","نقطة شرطة رابعة العدوية","القاهرة","قسم شرطة",30.069052,31.321814,500],["osm-c470fef5204d","نقطة شرطة طولون","القاهرة","قسم شرطة",30.026512,31.244677,500],["osm-c41af6ca8316","المحكمة ومرور قليوب","القليوبية","محكمة",30.18069,31.21659,500],["osm-55b6327cd084","قسم اول شبرا","القليوبية","قسم شرطة",30.120195,31.24361,500],["osm-e62f10c47c8c","قسم شرطة أول السلام","القليوبية","قسم شرطة",30.161028,31.416374,500],["osm-af71f74f4522","قسم شرطة المرج","القليوبية","قسم شرطة",30.150036,31.341183,500],["osm-bf7d198da3d9","قسم شرطة النهضة الجديد","القليوبية","قسم شرطة",30.166084,31.441437,500],["osm-21981ae9ad2c","قسم شرطة اول مدينة العبور","القليوبية","قسم شرطة",30.236158,31.473375,500],["osm-90606151508c","قسم شرطة شبين القناطر","القليوبية","قسم شرطة",30.314016,31.314438,500],["osm-3b5f0c7a4527","قسم شرطه المطرية","القليوبية","قسم شرطة",30.129585,31.30275,500],["osm-099e635e92e3","محكمة شبرا الخيمه الابتدائيه","القليوبية","محكمة",30.117712,31.243914,500],["osm-cd048f8a7901","محكمه الخانكه","القليوبية","محكمة",30.225483,31.361923,500],["osm-ff575436cac4","أرض مخصصة مجمع محاكم","المنوفية","محكمة",30.372059,30.502863,500],["osm-a3dd1e3ba159","محكمة السادات الإبتدائية","المنوفية","محكمة",30.367815,30.505087,500],["osm-6209455d1617","مركز شرطة السادات","المنوفية","قسم شرطة",30.370964,30.502462,500],["osm-e2bda1344608","قسم اول","المنيا","قسم شرطة",27.738733,30.854443,500],["osm-fc7f0034e87a","قسم ثالث","المنيا","قسم شرطة",27.72312,30.85693,500],["osm-fdc0652a3136","قسم ثان","المنيا","قسم شرطة",27.73533,30.835077,500],["osm-919ef9b9cc9a","قسم الضواحي","بورسعيد","قسم شرطة",31.249954,32.281868,500],["osm-62949a6ee87d","محكمة بورسعيد","بورسعيد","محكمة",31.266216,32.30391,500],["osm-534982952496","محكمة بورفؤاد","بورسعيد","محكمة",31.25263,32.31571,500],["osm-286d9a9d23f5","Masbat police station","جنوب سيناء","قسم شرطة",28.495108,34.517174,500],["osm-68c8c43bcbc9","Police complex in Sharm El-Sheikh","جنوب سيناء","قسم شرطة",28.018833,34.41738,500],["osm-47d2576806c8","قسم الشرطة","جنوب سيناء","قسم شرطة",28.555555,33.945824,500],["osm-5a5d315020f3","قسم شرطة دهب","جنوب سيناء","قسم شرطة",28.485106,34.494396,500],["osm-e6dbac234e0a","قسم شرطه رأس سدر","جنوب سيناء","قسم شرطة",29.592367,32.717575,500],["osm-0c1c421f2682","قسم شرطة دمياط الجديدة","دمياط","قسم شرطة",31.440937,31.68305,500],["osm-187a6ec85b12","مركز شرطة أخميم الجديدة","سوهاج","قسم شرطة",26.49815,31.839663,500],["osm-cd9d9c632b4d","نقطة شرطة أولاد الياس","سوهاج","قسم شرطة",26.937233,31.401237,500],["osm-6c9e9b3d02f6","Rafah Police Department","شمال سيناء","قسم شرطة",31.258478,34.23642,500],["osm-31dcc391e1da","قسم شرطة المسطحات المائية","كفر الشيخ","قسم شرطة",31.129759,30.64005,500],["osm-a37feb20b724","قسم شرطة دسوق","كفر الشيخ","قسم شرطة",31.132359,30.645187,500],["osm-acba0b1ce1e6","قسم شرطة دسوق للإنقاذ النهري","كفر الشيخ","قسم شرطة",31.127148,30.642345,500],["osm-6307a9e990f7","محكمة دسوق الكلية","كفر الشيخ","محكمة",31.138374,30.652563,500],["osm-fc95076927be","مركز شرطة دسوق","كفر الشيخ","قسم شرطة",31.1396,30.653858,500],["osm-9e311c917302","نقطة شرطة الموقف","كفر الشيخ","قسم شرطة",31.117735,30.653234,500],["osm-be084dcf4a11","Police check point","مطروح","قسم شرطة",31.17105,27.046751,500],["osm-33108113b2ec","Police check point","مطروح","قسم شرطة",30.26155,26.256004,500],["osm-3d29d10e4ec7","محكمة مرسى مطروح","مطروح","محكمة",31.353182,27.236807,500]],"employees":[["emp-3859","3859","مازن احمد محمود","المركزية","القاهرة"],["emp-4884","4884","زينب حامد عبد الجليل","المركزية","القاهرة"],["emp-5307","5307","ياسمين محمد محمد","المركزية","القاهرة"],["emp-5375","5375","محمود لطفي عبد الحميد","المركزية","القاهرة"],["emp-6171","6171","عمرو محمد سالم","المركزية","القاهرة"],["emp-6528","6528","إبراهيم سعيد إبراهيم","المركزية","القاهرة"],["emp-6529","6529","محمد مصطفى إبراهيم","المركزية","القاهرة"],["emp-6840","6840","محمد عباس سمير","المركزية","القاهرة"],["emp-3703","3703","ثروت أحمد فوزي","بحري","الدقهلية"],["emp-5140","5140","أشرف عطية محمود سالم","بحري","الشرقية"],["emp-6062","6062","مصطفى محمد مسعد بسيوني","بحري","كفر الشيخ"],["emp-6126","6126","منصور محمد منصور","بحري","البحيرة"],["emp-6357","6357","إيهاب إسماعيل حبيب","بحري","الغربية"],["emp-6838","6838","عوض صبري صبري","بحري","دمياط"],["emp-5068","5068","عبدالرحمن عماد السيد","قبلي","المنيا"],["emp-5597","5597","بدرالدين صلاح أحمد محمد","قبلي","أسوان"],["emp-5908","5908","محمد عبدالواحد عبدالمنعم","قبلي","أسيوط"],["emp-5992","5992","أحمد وحيد علي محمد","قبلي","قنا"],["emp-5993","5993","محمد أحمد سعدي محمدين","قبلي","الأقصر"],["emp-6710","6710","ادهم دشور سلامه","قبلي","سوهاج"],["emp-6717","6717","ايهاب محمود عبده هنداوي","قبلي","قنا"],["emp-6769","6769","مصطفى حمدى عبدالنبي احمد","قبلي","بني سويف"]],"tasks":[["task-review","مراجعة قضية",1,1],["task-cert","استخراج شهادة",2,1],["task-memo","تقديم مذكرة",3,1],["task-hearing","حضور جلسة",4,1],["task-papers","استلام أوراق",5,1],["task-invest","متابعة تحقيق",6,1],["task-notice","تسليم إعلان",7,1]],"settings":[["admin_hash",""],["admin_salt",""],["ping_minutes","5"],["loc_start","09:00"],["loc_end","24:00"],["radius_default","500"]]};

/* ---------------- إعداد تلقائي: شيت جديد باسم التطبيق + تعبئة البيانات ---------------- */

function setupNew() {
  var props = PropertiesService.getScriptProperties();
  var existing = props.getProperty('SHEET_ID');
  if (existing) {
    try {
      var s0 = SpreadsheetApp.openById(existing);
      if (s0) return { ok: true, reused: true, id: existing, url: s0.getUrl() };
    } catch (e) {}
  }
  var ss = SpreadsheetApp.create('بصمة الحضور — البيانات');
  var id = ss.getId();
  props.setProperty('SHEET_ID', id);
  writeSheet_(ss, 'Places', ['id', 'name', 'gov', 'kind', 'lat', 'lng', 'radius'], SEED.places);
  writeSheet_(ss, 'Employees', ['id', 'code', 'name', 'sector', 'gov'], SEED.employees);
  writeSheet_(ss, 'Tasks', ['id', 'name', 'sort', 'active'], SEED.tasks);
  writeSheet_(ss, 'Settings', ['key', 'value'], SEED.settings);
  writeSheet_(ss, 'Attendance', ATT_HEAD, []);
  writeSheet_(ss, 'Shifts', SHIFT_HEAD, []);
  writeSheet_(ss, 'Pings', PING_HEAD, []);
  var def = ss.getSheetByName('Sheet1');
  if (def) ss.deleteSheet(def);
  return { ok: true, reused: false, id: id, url: ss.getUrl(), places: SEED.places.length, employees: SEED.employees.length };
}

function writeSheet_(ss, name, head, rows) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clear();
  var data = [head].concat(rows || []);
  sh.getRange(1, 1, data.length, head.length).setValues(data);
  sh.setFrozenRows(1);
  return sh;
}

function sheetInfo() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return { id: id, url: id ? SpreadsheetApp.openById(id).getUrl() : '' };
}
