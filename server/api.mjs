import crypto from 'node:crypto';

// بصمة الحضور — Cloudflare Worker API + static app

const JSON_H = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: JSON_H });
const err = (msg, s = 400) => json({ error: msg }, s);
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

function hav(lat1, lng1, lat2, lng2) {
  const R = 6371000, t = (x) => (x * Math.PI) / 180;
  const dLat = t(lat2 - lat1), dLng = t(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(t(lat1)) * Math.cos(t(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function dataUrlToBytes(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const m = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl);
  if (!m) return null;
  const bin = atob(m[2]);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return { type: m[1], bytes: u8 };
}

async function getSetting(db, key, dflt) {
  const row = await db.prepare('SELECT value FROM settings WHERE key=?').bind(key).first();
  return row ? row.value : dflt;
}

const PIN_SALT = 'basma-v1';
const hashPin = (id, pin) => crypto.createHash('sha256').update(id + ':' + pin + ':' + PIN_SALT).digest('hex');

async function setSetting(db, key, value) {
  await db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key, value).run();
}

async function createSession(db) {
  const token = crypto.randomBytes(24).toString('hex');
  const exp = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
  await db.prepare('INSERT INTO admin_sessions (token,created_at,expires_at) VALUES (?,?,?)').bind(token, now(), exp).run();
  return token;
}

async function requireAdmin(env, url, body) {
  const t = url.searchParams.get('t') || (body && body.t) || '';
  if (!t) return false;
  const row = await env.DB.prepare('SELECT expires_at FROM admin_sessions WHERE token=?').bind(t).first();
  if (!row) return false;
  return new Date(row.expires_at).getTime() > Date.now();
}


async function buildDaily(db, date) {
  const rows = (await db.prepare(`SELECT e.id, COALESCE(e.code,'') AS code, e.name, COALESCE(e.sector,'') AS sector, COALESCE(e.gov,'') AS gov,
      ds.status AS manual_status,
      (SELECT p.name FROM attendance a JOIN places p ON p.id=a.place_id WHERE a.employee_id=e.id AND substr(a.ts,1,10)=? AND a.status='ok' ORDER BY a.ts LIMIT 1) AS auto_place
    FROM employees e LEFT JOIN day_status ds ON ds.employee_id=e.id AND ds.date=?
    WHERE e.active=1 ORDER BY e.code`).bind(date, date).all()).results || [];
  const order = ['المركزية', 'بحري', 'قبلي'];
  const colors = { 'المركزية': '#0d7c6a', 'بحري': '#1d4ed8', 'قبلي': '#b45309' };
  const groups = new Map(order.map((s) => [s, []]));
  for (const r of rows) {
    const sector = order.includes(r.sector) ? r.sector : 'المركزية';
    const status = r.manual_status || r.auto_place || 'لم يتم الافادة';
    groups.get(sector).push({
      employee_id: r.id, code: r.code, name: r.name, gov: r.gov, status,
      source: r.manual_status ? 'manual' : (r.auto_place ? 'auto' : 'none'),
    });
  }
  const sectors = order.map((name) => {
    const list = groups.get(name) || [];
    return { name, color: colors[name], rows: list.map((r, i) => ({ ...r, idx: i + 1 })) };
  });
  const total = sectors.reduce((a, s) => a + s.rows.length, 0);
  const present = sectors.reduce((a, s) => a + s.rows.filter((r) => r.source !== 'none').length, 0);
  return { date, title: 'الحضور اليومي - كامل القطاع - ' + date, sectors, total, present };
}

async function api(request, env, url) {
  const db = env.DB;
  const path = url.pathname.replace(/^\/api/, '');
  const method = request.method;
  let body = null;
  if (method === 'POST' || method === 'DELETE') body = await request.json().catch(() => ({}));

  if (path === '/admin/status' && method === 'GET') {
    const h = await getSetting(db, 'admin_password_hash', '');
    return json({ setup: !!h });
  }

  if (path === '/admin/setup' && method === 'POST') {
    const pw = String((body || {}).password || '');
    if (pw.length < 8) return err('الباسورد لازم 8 حروف على الأقل');
    const existing = await getSetting(db, 'admin_password_hash', '');
    if (existing) return err('الباسورد متظبط بالفعل', 409);
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.createHash('sha256').update(salt + ':' + pw).digest('hex');
    await setSetting(db, 'admin_salt', salt);
    await setSetting(db, 'admin_password_hash', hash);
    const token = await createSession(db);
    return json({ ok: true, token });
  }

  if (path === '/admin/login' && method === 'POST') {
    const pw = String((body || {}).password || '');
    const hash = await getSetting(db, 'admin_password_hash', '');
    const salt = await getSetting(db, 'admin_salt', '');
    if (!hash) return err('لازم تظبط باسورد الإدارة الأول', 409);
    const h = crypto.createHash('sha256').update(salt + ':' + pw).digest('hex');
    if (h !== hash) return err('الباسورد غلط', 401);
    const token = await createSession(db);
    return json({ ok: true, token });
  }

  if (path === '/employee/login' && method === 'POST') {
    const b = body || {};
    const e = await db.prepare('SELECT id,pin_hash FROM employees WHERE id=? AND active=1').bind(b.employee_id).first();
    if (!e) return err('الموظف غير موجود', 404);
    if (!e.pin_hash) return json({ ok: true, no_pin: true });
    if (hashPin(e.id, String(b.pin || '')) !== e.pin_hash) return err('الكود غلط', 401);
    return json({ ok: true });
  }

  if (path === '/bootstrap' && method === 'GET') {
    const places = await db.prepare('SELECT id,name,gov,kind,lat,lng,radius FROM places WHERE active=1 ORDER BY gov,name').all();
    const employees = await db.prepare("SELECT id,name,place_id,COALESCE(code,'') AS code,COALESCE(sector,'') AS sector,COALESCE(gov,'') AS gov FROM employees WHERE active=1 ORDER BY code,name").all();
    const ping = await getSetting(db, 'ping_minutes', '5');
    const thr = await getSetting(db, 'face_threshold', '0.55');
    return json({
      places: places.results || [], employees: employees.results || [],
      settings: { ping_minutes: Number(ping) || 5, face_threshold: Number(thr) || 0.55 },
      demo: env.DEMO === '1', server_time: now(),
    });
  }

  if (path === '/employee-photo' && method === 'GET') {
    const row = await db.prepare('SELECT photo FROM employees WHERE id=?').bind(url.searchParams.get('id')).first();
    if (!row || !row.photo) return err('مفيش صورة', 404);
    return json({ photo: row.photo });
  }

  if (path === '/employee-photo-img' && method === 'GET') {
    const row = await db.prepare('SELECT photo FROM employees WHERE id=?').bind(url.searchParams.get('id')).first();
    const parsed = row ? dataUrlToBytes(row.photo) : null;
    if (!parsed) return new Response('', { status: 404 });
    return new Response(parsed.bytes, { headers: { 'content-type': parsed.type, 'cache-control': 'private, max-age=300' } });
  }

  if (path === '/attendance' && method === 'POST') {
    const b = body || {};
    const emp = await db.prepare('SELECT id,name,photo,pin_hash FROM employees WHERE id=? AND active=1').bind(b.employee_id).first();
    if (!emp) return err('الموظف غير موجود', 404);
    if (emp.pin_hash && hashPin(emp.id, String(b.pin || '')) !== emp.pin_hash) return err('كود الموظف غلط', 401);
    const place = await db.prepare('SELECT * FROM places WHERE id=?').bind(b.place_id).first();
    if (!place) return err('المكان غير موجود', 404);
    const lat = Number(b.lat), lng = Number(b.lng), acc = Number(b.accuracy) || null;
    if (!isFinite(lat) || !isFinite(lng)) return err('مفيش لوكيشن');
    const distance = Math.round(hav(lat, lng, place.lat, place.lng));
    const radius = place.radius;
    const inside = distance <= radius;
    let faceStatus = b.face_status || 'unknown';
    const faceDistance = b.face_distance == null ? null : Number(b.face_distance);
    if (!emp.photo && faceStatus !== 'mismatch' && faceStatus !== 'noface') faceStatus = 'noref';
    let status = 'ok', note = '';
    if (!inside) { status = 'outside'; note = 'برّه النطاق'; }
    else if (faceStatus === 'mismatch') { status = 'face_fail'; note = 'الصورة مش مطابقة'; }
    else if (faceStatus === 'noface') { status = 'face_fail'; note = 'مفيش وش واضح في الصورة'; }
    else if (faceStatus === 'noref') { status = 'ok'; note = 'من غير صورة مرجعية'; }
    else if (faceStatus !== 'match') { status = 'review'; note = 'مطابقة الوش مش متاحة — محتاج مراجعة'; }

    const id = uid();
    await db.prepare('INSERT INTO attendance (id,employee_id,place_id,kind,ts,lat,lng,accuracy,distance,radius,selfie,thumb,face_distance,face_status,status,note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, emp.id, place.id, b.kind === 'out' ? 'out' : 'in', now(), lat, lng, acc, distance, radius, b.selfie || null, b.thumb || null, faceDistance, faceStatus, status, note).run();
    return json({ ok: status === 'ok', status, distance, radius, inside, note, record_id: id, ts: now(), place: place.name, employee: emp.name });
  }

  if (path === '/attendance' && method === 'GET') {
    const date = url.searchParams.get('date') || '';
    const empId = url.searchParams.get('employee_id') || '';
    let sql = `SELECT a.id,a.employee_id,e.name AS employee_name,a.place_id,p.name AS place_name,p.gov,a.kind,a.ts,a.distance,a.radius,a.accuracy,a.face_distance,a.face_status,a.status,a.note,(a.thumb IS NOT NULL) AS has_photo
      FROM attendance a LEFT JOIN employees e ON e.id=a.employee_id LEFT JOIN places p ON p.id=a.place_id WHERE 1=1`;
    const args = [];
    if (date) { sql += ' AND substr(a.ts,1,10)=?'; args.push(date); }
    if (empId) { sql += ' AND a.employee_id=?'; args.push(empId); }
    sql += ' ORDER BY a.ts DESC LIMIT 500';
    const rows = await db.prepare(sql).bind(...args).all();
    return json({ records: rows.results || [] });
  }

  if (path === '/attendance/photo' && method === 'GET') {
    const which = url.searchParams.get('which') === 'thumb' ? 'thumb' : 'selfie';
    const row = await db.prepare(`SELECT ${which} AS d FROM attendance WHERE id=?`).bind(url.searchParams.get('id')).first();
    if (!row || !row.d) return err('مفيش صورة', 404);
    const parsed = dataUrlToBytes(row.d);
    if (!parsed) return err('صورة غير صالحة', 404);
    return new Response(parsed.bytes, { headers: { 'content-type': parsed.type, 'cache-control': 'private, max-age=600' } });
  }

  if (path === '/export.csv' && method === 'GET') {
    const dateFrom = url.searchParams.get('from') || '';
    const dateTo = url.searchParams.get('to') || '';
    let sql = `SELECT a.ts,e.name AS employee,p.name AS place,p.gov,a.kind,a.distance,a.radius,a.accuracy,a.face_distance,a.face_status,a.status,a.note
      FROM attendance a LEFT JOIN employees e ON e.id=a.employee_id LEFT JOIN places p ON p.id=a.place_id WHERE 1=1`;
    const args = [];
    if (dateFrom) { sql += ' AND substr(a.ts,1,10)>=?'; args.push(dateFrom); }
    if (dateTo) { sql += ' AND substr(a.ts,1,10)<=?'; args.push(dateTo); }
    sql += ' ORDER BY a.ts DESC LIMIT 5000';
    const rows = (await db.prepare(sql).bind(...args).all()).results || [];
    const head = ['التاريخ والوقت','الموظف','المكان','المحافظة','النوع','المسافة (م)','نطاق المكان (م)','دقة اللوكيشن (م)','فرق مطابقة الوجه','مطابقة الوجه','الحالة','ملاحظات'];
    const label = { ok: 'حضور مقبول', outside: 'مرفوض — برّه النطاق', face_fail: 'مرفوض — صورة مش مطابقة', review: 'محتاج مراجعة' };
    const fstat = { match: 'مطابقة', mismatch: 'مش مطابقة', noface: 'مفيش وش', unknown: 'مش متاح' };
    const esc = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const lines = [head.map(esc).join(',')];
    for (const r of rows) {
      lines.push([new Date(r.ts).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' }), r.employee, r.place, r.gov,
        r.kind === 'out' ? 'انصراف' : 'حضور', r.distance, r.radius, r.accuracy == null ? '' : Math.round(r.accuracy),
        r.face_distance == null ? '' : Number(r.face_distance).toFixed(3), fstat[r.face_status] || r.face_status,
        label[r.status] || r.status, r.note || ''].map(esc).join(','));
    }
    return new Response('\uFEFF' + lines.join('\r\n'), {
      headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="attendance-${dateFrom || 'all'}-${dateTo || 'all'}.csv"`, 'cache-control': 'no-store' },
    });
  }

  if (path === '/shift/start' && method === 'POST') {
    const b = body || {};
    const emp = await db.prepare('SELECT id,name,pin_hash FROM employees WHERE id=? AND active=1').bind(b.employee_id).first();
    if (!emp) return err('الموظف غير موجود', 404);
    if (emp.pin_hash && hashPin(emp.id, String(b.pin || '')) !== emp.pin_hash) return err('كود الموظف غلط', 401);
    const place = b.place_id ? await db.prepare('SELECT * FROM places WHERE id=?').bind(b.place_id).first() : null;
    const existing = await db.prepare('SELECT id FROM shifts WHERE employee_id=? AND active=1').bind(emp.id).first();
    const ping = Number(await getSetting(db, 'ping_minutes', '5'));
    if (existing) return json({ shift_id: existing.id, resumed: true, ping_minutes: ping });
    const id = uid();
    await db.prepare('INSERT INTO shifts (id,employee_id,place_id,start_ts,last_ping_ts,ping_count,active) VALUES (?,?,?,?,?,0,1)')
      .bind(id, emp.id, place ? place.id : null, now(), now()).run();
    if (place && isFinite(Number(b.lat))) {
      const d = Math.round(hav(Number(b.lat), Number(b.lng), place.lat, place.lng));
      await db.prepare('INSERT INTO pings (id,shift_id,employee_id,ts,lat,lng,accuracy,distance,inside) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(uid(), id, emp.id, now(), Number(b.lat), Number(b.lng), Number(b.accuracy) || null, d, d <= place.radius ? 1 : 0).run();
      await db.prepare('UPDATE shifts SET ping_count=1 WHERE id=?').bind(id).run();
    }
    return json({ shift_id: id, ping_minutes: ping });
  }

  if (path === '/shift/ping' && method === 'POST') {
    const b = body || {};
    const shift = await db.prepare('SELECT s.*, p.lat AS p_lat, p.lng AS p_lng, p.radius AS p_radius FROM shifts s LEFT JOIN places p ON p.id=s.place_id WHERE s.id=? AND s.active=1').bind(b.shift_id).first();
    if (!shift) return err('الشيفت مش شغال', 404);
    const lat = Number(b.lat), lng = Number(b.lng);
    if (!isFinite(lat) || !isFinite(lng)) return err('مفيش لوكيشن');
    let distance = null, inside = null;
    if (shift.p_lat != null) {
      distance = Math.round(hav(lat, lng, shift.p_lat, shift.p_lng));
      inside = distance <= shift.p_radius;
    }
    await db.prepare('INSERT INTO pings (id,shift_id,employee_id,ts,lat,lng,accuracy,distance,inside) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(uid(), shift.id, shift.employee_id, now(), lat, lng, Number(b.accuracy) || null, distance, inside == null ? null : inside ? 1 : 0).run();
    await db.prepare('UPDATE shifts SET last_ping_ts=?, ping_count=ping_count+1 WHERE id=?').bind(now(), shift.id).run();
    return json({ ok: true, distance, inside, ping_minutes: Number(await getSetting(db, 'ping_minutes', '5')), ts: now() });
  }

  if (path === '/shift/end' && method === 'POST') {
    const shift = await db.prepare('SELECT * FROM shifts WHERE id=? AND active=1').bind((body || {}).shift_id).first();
    if (!shift) return err('الشيفت مش موجود', 404);
    await db.prepare('UPDATE shifts SET active=0, end_ts=? WHERE id=?').bind(now(), shift.id).run();
    return json({ ok: true, end_ts: now() });
  }

  if (path === '/shift/active' && method === 'GET') {
    const s = await db.prepare('SELECT s.id,s.start_ts,s.last_ping_ts,s.ping_count,p.name AS place_name FROM shifts s LEFT JOIN places p ON p.id=s.place_id WHERE s.employee_id=? AND s.active=1 ORDER BY s.start_ts DESC').bind(url.searchParams.get('employee_id')).first();
    if (!s) return json({ shift: null, ping_minutes: Number(await getSetting(db, 'ping_minutes', '5')) });
    return json({ shift: s, ping_minutes: Number(await getSetting(db, 'ping_minutes', '5')) });
  }

  if (path === '/live' && method === 'GET') {
    if (!(await requireAdmin(env, url, body))) return err('مفتاح الإدارة غلط', 401);
    const rows = await db.prepare(`SELECT s.id AS shift_id, s.employee_id, e.name AS employee, s.start_ts, s.last_ping_ts, s.ping_count,
        p.name AS place_name, p.gov, p.radius,
        (SELECT lat FROM pings WHERE shift_id=s.id ORDER BY ts DESC LIMIT 1) AS lat,
        (SELECT lng FROM pings WHERE shift_id=s.id ORDER BY ts DESC LIMIT 1) AS lng,
        (SELECT accuracy FROM pings WHERE shift_id=s.id ORDER BY ts DESC LIMIT 1) AS accuracy,
        (SELECT distance FROM pings WHERE shift_id=s.id ORDER BY ts DESC LIMIT 1) AS distance,
        (SELECT inside FROM pings WHERE shift_id=s.id ORDER BY ts DESC LIMIT 1) AS inside,
        (SELECT ts FROM pings WHERE shift_id=s.id ORDER BY ts DESC LIMIT 1) AS last_ts
      FROM shifts s JOIN employees e ON e.id=s.employee_id LEFT JOIN places p ON p.id=s.place_id
      WHERE s.active=1 ORDER BY e.name`).all();
    return json({ shifts: rows.results || [], server_time: now() });
  }

  if (path === '/trail' && method === 'GET') {
    if (!(await requireAdmin(env, url, body))) return err('مفتاح الإدارة غلط', 401);
    const rows = await db.prepare('SELECT ts,lat,lng,accuracy,distance,inside FROM pings WHERE employee_id=? AND substr(ts,1,10)=? ORDER BY ts')
      .bind(url.searchParams.get('employee_id'), url.searchParams.get('date') || new Date().toISOString().slice(0, 10)).all();
    return json({ points: rows.results || [] });
  }


  if (path === '/daily' && method === 'GET') {
    if (!(await requireAdmin(env, url, body))) return err('مفتاح الإدارة غلط', 401);
    const date = url.searchParams.get('date') || new Date().toISOString().slice(0, 10);
    return json(await buildDaily(db, date));
  }

  if (path === '/daily/status' && method === 'POST') {
    if (!(await requireAdmin(env, url, body))) return err('مفتاح الإدارة غلط', 401);
    const b = body || {};
    if (!b.employee_id || !b.date) return err('ناقص بيانات');
    const st = (b.status || '').trim();
    if (!st) {
      await db.prepare('DELETE FROM day_status WHERE employee_id=? AND date=?').bind(b.employee_id, b.date).run();
      return json({ ok: true, cleared: true });
    }
    await db.prepare('INSERT INTO day_status (employee_id,date,status,source,updated_at) VALUES (?,?,?,?,?) ON CONFLICT (employee_id,date) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at')
      .bind(b.employee_id, b.date, st, 'manual', now()).run();
    return json({ ok: true, status: st });
  }

  if (path === '/daily.csv' && method === 'GET') {
    if (!(await requireAdmin(env, url, body))) return err('مفتاح الإدارة غلط', 401);
    const date = url.searchParams.get('date') || new Date().toISOString().slice(0, 10);
    const d = await buildDaily(db, date);
    const esc = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const lines = [];
    lines.push([d.title].map(esc).join(','));
    lines.push(['م', 'كود الموظف', 'اسم الموظف', 'المحافظة/القطاع', 'حالة اليوم'].map(esc).join(','));
    for (const s of d.sectors) {
      lines.push([s.name].map(esc).join(','));
      for (const r of s.rows) lines.push([r.idx, r.code, r.name, r.gov + ' / ' + s.name, r.status].map(esc).join(','));
    }
    return new Response('\uFEFF' + lines.join('\r\n'), {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="attendance-daily-${date}.csv"`,
        'cache-control': 'no-store',
      },
    });
  }

  if (path === '/admin/password' && method === 'POST') {
    if (!(await requireAdmin(env, url, body))) return err('الجلسة انتهت — سجّل الدخول تاني', 401);
    const b = body || {};
    const current = String(b.current || '');
    const next = String(b.next || '');
    if (next.length < 8) return err('الباسورد الجديد لازم 8 حروف على الأقل');
    const hash = await getSetting(db, 'admin_password_hash', '');
    const salt = await getSetting(db, 'admin_salt', '');
    const cur = crypto.createHash('sha256').update(salt + ':' + current).digest('hex');
    if (cur !== hash) return err('الباسورد الحالي غلط', 401);
    const nsalt = crypto.randomBytes(16).toString('hex');
    const nhash = crypto.createHash('sha256').update(nsalt + ':' + next).digest('hex');
    await setSetting(db, 'admin_salt', nsalt);
    await setSetting(db, 'admin_password_hash', nhash);
    await db.prepare('DELETE FROM admin_sessions').run();
    const token = await createSession(db);
    return json({ ok: true, token });
  }

  if (path.startsWith('/admin/')) {
    if (!(await requireAdmin(env, url, body))) return err('مفتاح الإدارة غلط', 401);

    if (path === '/admin/overview' && method === 'GET') {
      const places = await db.prepare('SELECT * FROM places WHERE active=1 ORDER BY gov,name').all();
      const employees = await db.prepare("SELECT id,name,phone,place_id,(photo IS NOT NULL) AS has_photo,created_at,COALESCE(code,'') AS code,COALESCE(sector,'') AS sector,COALESCE(gov,'') AS gov FROM employees WHERE active=1 ORDER BY code,name").all();
      return json({
        places: places.results || [], employees: employees.results || [],
        settings: { ping_minutes: Number(await getSetting(db, 'ping_minutes', '5')), face_threshold: Number(await getSetting(db, 'face_threshold', '0.55')) },
      });
    }

    if (path === '/admin/place' && method === 'POST') {
      const b = body;
      if (!b.name || !b.gov || !isFinite(Number(b.lat)) || !isFinite(Number(b.lng))) return err('اكمل بيانات المكان');
      const radius = Math.max(20, Math.min(3000, Number(b.radius) || 500));
      if (b.id) {
        await db.prepare('UPDATE places SET name=?,gov=?,kind=?,lat=?,lng=?,radius=?,coords_verified=? WHERE id=?').bind(b.name, b.gov, b.kind || 'محكمة', Number(b.lat), Number(b.lng), radius, b.coords_verified ? 1 : 0, b.id).run();
        return json({ ok: true, id: b.id });
      }
      const id = uid();
      await db.prepare('INSERT INTO places (id,name,gov,kind,lat,lng,radius,active,created_at,coords_verified) VALUES (?,?,?,?,?,?,?,1,?,?)').bind(id, b.name, b.gov, b.kind || 'محكمة', Number(b.lat), Number(b.lng), radius, now(), b.coords_verified ? 1 : 0).run();
      return json({ ok: true, id });
    }

    if (path === '/admin/place' && method === 'DELETE') {
      await db.prepare('UPDATE places SET active=0 WHERE id=?').bind(body.id).run();
      return json({ ok: true });
    }

    if (path === '/admin/employee' && method === 'POST') {
      const b = body;
      if (!b.name) return err('اكتب اسم الموظف');
      if (b.id) {
        if (b.photo) await db.prepare('UPDATE employees SET name=?,phone=?,place_id=?,photo=?,thumb=?,code=?,sector=?,gov=? WHERE id=?').bind(b.name, b.phone || null, b.place_id || null, b.photo, b.thumb || null, b.code || null, b.sector || null, b.gov || null, b.id).run();
        else await db.prepare('UPDATE employees SET name=?,phone=?,place_id=?,code=?,sector=?,gov=? WHERE id=?').bind(b.name, b.phone || null, b.place_id || null, b.code || null, b.sector || null, b.gov || null, b.id).run();
        if (b.pin && String(b.pin).trim()) await db.prepare('UPDATE employees SET pin_hash=? WHERE id=?').bind(hashPin(b.id, String(b.pin).trim()), b.id).run();
        return json({ ok: true, id: b.id });
      }
      const id = uid();
      const pin = (b.pin && String(b.pin).trim()) || (b.code ? String(b.code).slice(-4) : '1234');
      await db.prepare('INSERT INTO employees (id,name,phone,place_id,photo,thumb,active,created_at,code,sector,gov,pin_hash) VALUES (?,?,?,?,?,?,1,?,?,?,?,?)').bind(id, b.name, b.phone || null, b.place_id || null, b.photo || null, b.thumb || null, now(), b.code || null, b.sector || null, b.gov || null, hashPin(id, pin)).run();
      return json({ ok: true, id });
    }

    if (path === '/admin/employee' && method === 'DELETE') {
      await db.prepare('UPDATE employees SET active=0 WHERE id=?').bind(body.id).run();
      return json({ ok: true });
    }

    if (path === '/admin/settings' && method === 'POST') {
      const b = body;
      if (b.ping_minutes != null) await db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind('ping_minutes', String(Math.max(1, Math.min(60, Number(b.ping_minutes) || 5)))).run();
      if (b.face_threshold != null) await db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind('face_threshold', String(Math.max(0.3, Math.min(0.75, Number(b.face_threshold) || 0.55)))).run();
      return json({ ok: true });
    }
  }

  return err('مش موجود', 404);
}

export { api };
