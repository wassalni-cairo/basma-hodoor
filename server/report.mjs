import * as XLSX from 'xlsx';
import PDFDocument from 'pdfkit';
import bidiFactory from 'bidi-js';
import reshaper from 'arabic-persian-reshaper';

const bidi = bidiFactory();
const REG = new URL('../assets/Amiri-Regular.ttf', import.meta.url).pathname;
const BOLD = new URL('../assets/Amiri-Bold.ttf', import.meta.url).pathname;

function rtl(t) {
  const s = String(t == null ? '' : t);
  if (!s) return '';
  try {
    const shaped = reshaper.ArabicShaper.convertArabic(s);
    return bidi.getReorderedString(shaped, bidi.getEmbeddingLevels(shaped, 'rtl'));
  } catch (e) { return s; }
}

function cairoTime(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
  } catch (e) { return ''; }
}

function inWindow(hm, start, end) {
  if (!hm) return null;
  if (!start || !end || start === end) return true;
  return start < end ? (hm >= start && hm < end) : (hm >= start || hm < end);
}

function dateRange(from, to) {
  const out = [];
  const a = new Date(from + 'T00:00:00Z'), b = new Date(to + 'T00:00:00Z');
  if (isNaN(a) || isNaN(b) || b < a) return out;
  for (let d = new Date(a); d <= b; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10));
    if (out.length > 92) break;
  }
  return out;
}

export async function buildRows(db, opts) {
  const from = opts.from, to = opts.to;
  const dates = dateRange(from, to);
  const winStart = opts.winStart || '09:00', winEnd = opts.winEnd || '24:00';

  let empSql = 'SELECT id,name,COALESCE(code,\'\') AS code,COALESCE(sector,\'\') AS sector,COALESCE(gov,\'\') AS gov FROM employees WHERE active=1';
  const empArgs = [];
  if (opts.sector) { empSql += ' AND sector=?'; empArgs.push(opts.sector); }
  if (opts.employee_id) { empSql += ' AND id=?'; empArgs.push(opts.employee_id); }
  empSql += ' ORDER BY sector,code,name';
  const employees = (await db.prepare(empSql).bind(...empArgs).all()).results || [];

  let aSql = `SELECT a.employee_id, substr(a.ts,1,10) AS d, a.kind, a.ts, a.lat, a.lng, a.distance, a.status, a.place_id,
      COALESCE(a.work_task,'') AS work_task, COALESCE(a.work_note,'') AS work_note,
      p.name AS place_name, p.gov AS place_gov, p.kind AS place_kind
    FROM attendance a LEFT JOIN places p ON p.id=a.place_id
    WHERE substr(a.ts,1,10)>=? AND substr(a.ts,1,10)<=? AND a.status='ok'`;
  const aArgs = [from, to];
  if (opts.employee_id) { aSql += ' AND a.employee_id=?'; aArgs.push(opts.employee_id); }
  if (opts.kind) { aSql += ' AND p.kind=?'; aArgs.push(opts.kind); }
  aSql += ' ORDER BY a.ts';
  const att = (await db.prepare(aSql).bind(...aArgs).all()).results || [];

  let pSql = `SELECT employee_id, substr(ts,1,10) AS d, COUNT(*)::int AS n FROM pings
    WHERE substr(ts,1,10)>=? AND substr(ts,1,10)<=? GROUP BY 1,2`;
  const pArgs = [from, to];
  if (opts.employee_id) { pSql = pSql.replace('GROUP BY 1,2', ' AND employee_id=? GROUP BY 1,2'); pArgs.push(opts.employee_id); }
  const pings = (await db.prepare(pSql).bind(...pArgs).all()).results || [];
  const pingMap = new Map(pings.map((p) => [p.employee_id + '|' + p.d, p.n]));

  const byEmpDay = new Map();
  for (const r of att) {
    const k = r.employee_id + '|' + r.d;
    const cur = byEmpDay.get(k) || { in: null, out: null };
    if (r.kind === 'out') { if (!cur.out || r.ts > cur.out.ts) cur.out = r; }
    else { if (!cur.in || r.ts < cur.in.ts) cur.in = r; }
    byEmpDay.set(k, cur);
  }

  const rows = [];
  for (const d of dates) {
    for (const e of employees) {
      const rec = byEmpDay.get(e.id + '|' + d);
      if (!rec) continue;
      const cin = rec.in, cout = rec.out;
      const inHM = cin ? cairoTime(cin.ts) : '';
      const w = inWindow(inHM, winStart, winEnd);
      rows.push({
        date: d,
        code: e.code,
        name: e.name,
        sector: e.sector,
        gov: e.gov,
        in: inHM,
        out: cout ? cairoTime(cout.ts) : '',
        place: cin && cin.place_name ? cin.place_name : '',
        placeGov: cin && cin.place_gov ? cin.place_gov : '',
        dist: cin && cin.distance != null ? Math.round(cin.distance) : '',
        map: cin && cin.lat != null ? `https://www.google.com/maps?q=${cin.lat},${cin.lng}` : '',
        task: cin && cin.work_task ? cin.work_task : '',
        note: cin && cin.work_note ? cin.work_note : '',
        win: w == null ? '—' : w ? 'نعم' : 'لأ',
        pts: pingMap.get(e.id + '|' + d) || 0,
      });
    }
  }
  return { rows, dates, window: { start: winStart, end: winEnd } };
}

const HEAD = ['التاريخ', 'الكود', 'الاسم', 'القطاع', 'المحافظة', 'وقت الحضور', 'وقت الانصراف', 'مكان الحضور', 'محافظة المكان', 'المسافة (م)', 'لينك الموقع', 'جوه نافذة التتبع', 'عدد نقاط التتبع', 'نوع العمل', 'الأعمال المكلف بها'];
const KEYS = ['date', 'code', 'name', 'sector', 'gov', 'in', 'out', 'place', 'placeGov', 'dist', 'map', 'win', 'pts', 'task', 'note'];

export function toXlsx(rows, meta) {
  const aoa = [HEAD, ...rows.map((r) => KEYS.map((k) => r[k]))];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [12, 9, 26, 12, 12, 11, 12, 30, 14, 11, 42, 14, 12, 18, 40].map((w) => ({ wch: w }));
  ws['!views'] = [{ rightToLeft: true }];
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: HEAD.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'الحضور التفصيلي');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

export function toPdf(rows, meta) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 24, autoFirstPage: true });
      doc.registerFont('ar', REG);
      doc.registerFont('arb', BOLD);
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const W = doc.page.width, H = doc.page.height, M = 24;
      const cols = [
        { k: 'date', w: 50, t: 'التاريخ' }, { k: 'code', w: 34, t: 'الكود' }, { k: 'name', w: 92, t: 'الاسم' },
        { k: 'sector', w: 44, t: 'القطاع' }, { k: 'gov', w: 46, t: 'المحافظة' }, { k: 'in', w: 36, t: 'الحضور' },
        { k: 'out', w: 36, t: 'الانصراف' }, { k: 'place', w: 96, t: 'مكان الحضور' }, { k: 'placeGov', w: 50, t: 'محافظة المكان' },
        { k: 'dist', w: 34, t: 'المسافة' }, { k: 'map', w: 34, t: 'الموقع' }, { k: 'win', w: 40, t: 'جوه النافذة' },
        { k: 'pts', w: 34, t: 'نقاط' }, { k: 'task', w: 55, t: 'نوع العمل' }, { k: 'note', w: 100, t: 'الأعمال المكلف بها' },
      ];
      const total = cols.reduce((s, c) => s + c.w, 0);
      const x0 = W - M - total;
      const rowH = 17;

      const head = () => {
        doc.font('arb').fontSize(16).fillColor('#111')
          .text(rtl('تقرير الحضور التفصيلي'), M, 20, { width: W - 2 * M, align: 'right' });
        doc.font('ar').fontSize(9).fillColor('#444')
          .text(rtl(`من ${meta.from} إلى ${meta.to} — نافذة التتبع ${meta.winStart} إلى ${meta.winEnd} (توقيت القاهرة)`), M, 40, { width: W - 2 * M, align: 'right' });
        doc.font('ar').fontSize(8).fillColor('#666')
          .text(rtl(`عدد الصفوف: ${rows.length} — تم التوليد ${meta.generatedAt}`), M, 52, { width: W - 2 * M, align: 'right' });

        let y = 66;
        doc.rect(x0, y, total, 20).fill('#0d7c6a');
        doc.font('arb').fontSize(8).fillColor('#fff');
        let x = x0 + total;
        for (const c of cols) {
          x -= c.w;
          doc.text(rtl(c.t), x + 2, y + 6, { width: c.w - 4, align: 'center' });
        }
        doc.fillColor('#000');
        return y + 20;
      };

      let y = head();
      doc.font('ar').fontSize(6.5);
      let i = 0;
      for (const r of rows) {
        if (y + rowH > H - 30) { doc.addPage(); y = head(); doc.font('ar').fontSize(6.5); }
        if (i % 2 === 0) doc.rect(x0, y, total, rowH).fill('#f3f6f5').fillColor('#000');
        let x = x0 + total;
        for (const c of cols) {
          x -= c.w;
          const v = r[c.k];
          if (c.k === 'map' && v) {
            doc.fillColor('#0d7c6a').text(rtl('خريطة'), x + 2, y + 5, { width: c.w - 4, align: 'center', link: v });
            doc.fillColor('#000');
          } else {
            doc.fillColor('#000').text(rtl(v == null ? '' : v), x + 2, y + 5, { width: c.w - 4, align: 'center', lineBreak: false, ellipsis: true });
          }
        }
        doc.moveTo(x0, y + rowH).lineTo(x0 + total, y + rowH).lineWidth(0.3).strokeColor('#dddddd').stroke();
        y += rowH;
        i++;
      }
      if (!rows.length) {
        doc.font('ar').fontSize(11).fillColor('#666').text(rtl('مفيش بيانات في الفترة دي'), M, y + 20, { width: W - 2 * M, align: 'center' });
      }
      doc.end();
    } catch (e) { reject(e); }
  });
}
