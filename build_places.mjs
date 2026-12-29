import fs from 'node:fs';

const AR = {
  'Cairo Governorate': 'القاهرة', 'Giza Governorate': 'الجيزة', 'Qalyubia Governorate': 'القليوبية',
  'Alexandria Governorate': 'الإسكندرية', 'Beheira Governorate': 'البحيرة', 'Kafr el-Sheikh Governorate': 'كفر الشيخ',
  'Dakahlia Governorate': 'الدقهلية', 'Damietta Governorate': 'دمياط', 'Al Sharqia Governorate': 'الشرقية',
  'Gharbiyya Governorate': 'الغربية', 'Monufia Governorate': 'المنوفية', 'Port Said Governorate': 'بورسعيد',
  'Ismailia Governorate': 'الإسماعيلية', 'Suez Governorate': 'السويس', 'Beni Suef Governorate': 'بني سويف',
  'Faiyum Governorate': 'الفيوم', 'Minya Governate': 'المنيا', 'Asyut Governorate': 'أسيوط',
  'Sohag Governorate': 'سوهاج', 'Qena Governorate': 'قنا', 'Luxor Governate': 'الأقصر', 'Aswan Governorate': 'أسوان',
  'Red Sea Governorate': 'البحر الأحمر', 'New Valley Governorate': 'الوادي الجديد', 'Matrouh Governorate': 'مطروح',
  'North Sinai Governorate': 'شمال سيناء', 'South Sinai Governorate': 'جنوب سيناء',
};

const SECTOR = {
  'القاهرة': 'المركزية', 'الجيزة': 'المركزية', 'القليوبية': 'المركزية',
  'الإسكندرية': 'بحري', 'البحيرة': 'بحري', 'كفر الشيخ': 'بحري', 'الدقهلية': 'بحري', 'دمياط': 'بحري',
  'الشرقية': 'بحري', 'الغربية': 'بحري', 'المنوفية': 'بحري', 'بورسعيد': 'بحري', 'الإسماعيلية': 'بحري', 'السويس': 'بحري',
  'بني سويف': 'قبلي', 'الفيوم': 'قبلي', 'المنيا': 'قبلي', 'أسيوط': 'قبلي', 'سوهاج': 'قبلي', 'قنا': 'قبلي',
  'الأقصر': 'قبلي', 'أسوان': 'قبلي',
};

const gj = JSON.parse(fs.readFileSync('egy_adm1.geojson', 'utf8'));
const polys = [];
for (const f of gj.features) {
  const name = AR[f.properties.shapeName] || f.properties.shapeName;
  const g = f.geometry;
  const parts = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  for (const poly of parts) polys.push({ name, rings: poly });
}

function inRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function govOf(lat, lon) {
  const pt = [lon, lat];
  for (const p of polys) {
    if (inRing(pt, p.rings[0]) && !p.rings.slice(1).some((r) => inRing(pt, r))) return p.name;
  }
  return '';
}

const hav = (a, b, c, d) => {
  const R = 6371000, t = (x) => (x * Math.PI) / 180;
  const dLat = t(c - a), dLng = t(d - b);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};

function classify(tags) {
  const n = (tags.name || '') + ' ' + (tags['name:ar'] || '') + ' ' + (tags['name:en'] || '');
  if (/نيابة/.test(n)) return { type: 'نيابة', radius: 150 };
  if (/محكمة|محاكم|court/i.test(n) || tags.amenity === 'courthouse' || tags.building === 'courthouse') return { type: 'محكمة', radius: 250 };
  if (/مركز شرطة/.test(n)) return { type: 'مركز شرطة', radius: 200 };
  if (/قسم|مخفر|نقطة شرطة|شرطة/.test(n) || tags.amenity === 'police' || tags.building === 'police') return { type: 'قسم شرطة', radius: 150 };
  return null;
}

const raw = [];
for (const file of ['police2.json', 'courts2.json']) {
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const e of d.elements) {
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    if (lat == null || lon == null) continue;
    const tags = e.tags || {};
    const cls = classify(tags);
    if (!cls) continue;
    let name = (tags['name:ar'] || tags.name || tags['name:en'] || '').trim();
    if (!name) name = cls.type + ' (بدون اسم)';
    raw.push({ osm: e.type + '/' + e.id, name, lat, lon, gov: govOf(lat, lon), type: cls.type, radius: cls.radius });
  }
}

const out = [];
for (const p of raw) {
  const dup = out.find((q) => q.gov === p.gov && (hav(q.lat, q.lon, p.lat, p.lon) < 150 || (q.name === p.name && hav(q.lat, q.lon, p.lat, p.lon) < 400)));
  if (dup) { dup.dups = (dup.dups || 0) + 1; continue; }
  out.push(p);
}
for (const p of out) p.sector = SECTOR[p.gov] || '';

fs.writeFileSync('places_osm.json', JSON.stringify(out, null, 1));

const byGov = {}, byType = {};
for (const p of out) {
  byGov[p.gov || '(بدون محافظة)'] = (byGov[p.gov || '(بدون محافظة)'] || 0) + 1;
  byType[p.type] = (byType[p.type] || 0) + 1;
}
const all = Object.values(AR);
const zero = all.filter((g) => !byGov[g]);
console.log('raw', raw.length, 'deduped', out.length, 'types', byType);
console.log('governorates with places', Object.keys(byGov).length, '| zero:', zero);
console.log(JSON.stringify(Object.fromEntries(Object.entries(byGov).sort((a, b) => b[1] - a[1])), null, 0));
