import fs from 'node:fs';
import { pool } from './server/db.mjs';

const b64 = (f) => 'data:image/jpeg;base64,' + fs.readFileSync('photos/' + f).toString('base64');
const now = new Date().toISOString();
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

const people = [
  ['emp-6529', '6529', 'أحمد سيد إبراهيم', 'المركزية', 'القاهرة', 'p1.jpg'],
  ['emp-6530', '6530', 'محمود عبد الله حسن', 'المركزية', 'الجيزة', 'p2.jpg'],
  ['emp-6531', '6531', 'كريم فؤاد السيد', 'المركزية', 'القاهرة', 'p3.jpg'],
  ['emp-6401', '6401', 'مصطفى كامل عبد الرحمن', 'بحري', 'الشرقية', 'p1.jpg'],
  ['emp-6402', '6402', 'عمرو حسن محمد', 'بحري', 'المنصورة', 'p2.jpg'],
  ['emp-6403', '6403', 'سامح إبراهيم عطية', 'بحري', 'كفر الشيخ', 'p3.jpg'],
  ['emp-6404', '6404', 'هاني رشاد محمود', 'بحري', 'البحيرة', 'p4.jpg'],
  ['emp-6310', '6310', 'طارق عبد الحميد سيد', 'قبلي', 'بني سويف', 'p1.jpg'],
  ['emp-6311', '6311', 'وليد صابر أحمد', 'قبلي', 'المنيا', 'p2.jpg'],
  ['emp-6312', '6312', 'أشرف فتحي علي', 'قبلي', 'قنا', 'p3.jpg'],
  ['emp-6313', '6313', 'ياسر عبد الرحمن فؤاد', 'قبلي', 'أسوان', 'p4.jpg'],
];

await pool.query('DELETE FROM attendance; DELETE FROM pings; DELETE FROM shifts; DELETE FROM day_status; DELETE FROM employees;');

for (const [id, code, name, sector, gov, photo] of people) {
  await pool.query(
    'INSERT INTO employees (id,name,phone,place_id,photo,thumb,active,created_at,code,sector,gov) VALUES ($1,$2,$3,$4,$5,$6,1,$7,$8,$9,$10)',
    [id, name, null, null, b64(photo), null, now, code, sector, gov]
  );
}

// a few punches today so the report has auto statuses
const punches = [
  ['emp-6529', 'pl-south-cairo', 30.0449, 31.2462],
  ['emp-6530', 'pl-giza', 30.0131, 31.2111],
  ['emp-6401', 'pl-north-cairo', 30.0713, 31.2849],
  ['emp-6310', 'pl-giza', 30.0132, 31.2112],
];
for (const [emp, place, lat, lng] of punches) {
  await pool.query(
    'INSERT INTO attendance (id,employee_id,place_id,kind,ts,lat,lng,accuracy,distance,radius,selfie,thumb,face_distance,face_status,status,note) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',
    [emp, place, 'in', now, lat, lng, 12, 15, 200, null, null, 0.2, 'match', 'ok', '']
  );
}

// manual statuses typical of the paper report
const manual = [
  ['emp-6531', 'حضور بالادارة'],
  ['emp-6402', 'في الطريق للادارة'],
  ['emp-6403', 'مأمورية عمل سفر الفرافرة'],
  ['emp-6404', 'اجازة'],
  ['emp-6311', 'تحرير محاضر باسيوط'],
  ['emp-6312', 'محكمة فرشوط'],
];
for (const [emp, status] of manual) {
  await pool.query(
    'INSERT INTO day_status (employee_id,date,status,source,updated_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (employee_id,date) DO UPDATE SET status=excluded.status',
    [emp, today, status, 'manual', now]
  );
}

const n = await pool.query('select count(*)::int n from employees');
console.log('seeded employees:', n.rows[0].n, 'date', today);
await pool.end();
