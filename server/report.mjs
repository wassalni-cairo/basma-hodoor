import * as XLSX from 'xlsx';
import PDFDocument from 'pdfkit';
import bidiFactory from 'bidi-js';
import reshaper from 'arabic-persian-reshaper';

const bidi = bidiFactory();
const REG = new URL('../assets/Amiri-Regular.ttf', import.meta.url).pathname;
const BOLD = new URL('../assets/Amiri-Bold.ttf', import.meta.url).pathname;

function rtl(t) {
  // pdfkit shapes Arabic glyphs but lays words left-to-right; we draw words ourselves (see drawRTL)
  return String(t == null ? '' : t);
}

// Draw a line of Arabic right-to-left: first logical word sits at the right edge.
function drawRTL(doc, text, opts) {
  const size = opts.size || 8;
  const font = opts.font || 'ar';
  const color = opts.color || '#000';
  const y = opts.y;
  const align = opts.align || 'center';
  const maxW = opts.maxWidth;
  doc.font(font).fontSize(size).fillColor(color);
  const words = String(text == null ? '' : text).split(/\s+/).filter(Boolean);
  if (!words.length) return;
  const widths = words.map((w) => doc.widthOfString(w));
  const space = doc.widthOfString(' ');
  let totalW = widths.reduce((a, b) => a + b, 0) + space * (words.length - 1);
  let right;
  if (align === 'right') right = opts.x + opts.width;
  else if (align === 'left') right = opts.x + totalW;
  else right = opts.x + opts.width / 2 + totalW / 2;
  // shrink to fit if needed
  let scale = 1;
  if (maxW && totalW > maxW) scale = maxW / totalW;
  if (scale < 1) {
    doc.fontSize(size * scale);
    for (let i = 0; i < widths.length; i++) widths[i] *= scale;
    totalW *= scale;
    if (align === 'right') right = opts.x + opts.width;
    else if (align === 'left') right = opts.x + totalW;
    else right = opts.x + opts.width / 2 + totalW / 2;
  }
  let x = right;
  for (let i = 0; i < words.length; i++) {
    x -= widths[i];
    doc.text(words[i], x, y, { lineBreak: false });
    x -= space * scale;
  }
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
  ws['!views'] = [{ RTL: true }];
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: HEAD.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'الحضور التفصيلي');
  wb.Workbook = { Views: [{ RTL: true }] };
  if (ws['!views'] && ws['!views'][0]) ws['!views'][0].RTL = true;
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
        { k: 'out', w: 36, t: 'الانصراف' }, { k: 'place', w: 104, t: 'المكان' }, { k: 'placeGov', w: 52, t: 'محافظة المكان' },
        { k: 'dist', w: 34, t: 'المسافة' }, { k: 'map', w: 34, t: 'الموقع' }, { k: 'win', w: 44, t: 'داخل النافذة' },
        { k: 'pts', w: 34, t: 'نقاط' }, { k: 'task', w: 55, t: 'نوع العمل' }, { k: 'note', w: 100, t: 'الأعمال المكلف بها' },
      ];
      const total = cols.reduce((s, c) => s + c.w, 0);
      const x0 = W - M - total;
      const rowH = 17;

      const head = () => {
        drawRTL(doc, 'تقرير الحضور التفصيلي', { font: 'arb', size: 16, color: '#111', x: M, width: W - 2 * M, y: 18, align: 'right' });
        drawRTL(doc, `من ${meta.from} إلى ${meta.to} — نافذة التتبع ${meta.winStart} إلى ${meta.winEnd} (توقيت القاهرة)`, { size: 9, color: '#444', x: M, width: W - 2 * M, y: 40, align: 'right' });
        drawRTL(doc, `عدد الصفوف: ${rows.length} — تم التوليد ${meta.generatedAt}`, { size: 8, color: '#666', x: M, width: W - 2 * M, y: 52, align: 'right' });

        let y = 66;
        doc.rect(x0, y, total, 20).fill('#0d7c6a');
        let x = x0 + total;
        for (const c of cols) {
          x -= c.w;
          drawRTL(doc, c.t, { font: 'arb', size: 8, color: '#fff', x: x + 2, width: c.w - 4, y: y + 6, align: 'center', maxWidth: c.w - 5 });
        }
        doc.fillColor('#000');
        return y + 20;
      };

      let y = head();
      doc.font('ar').fontSize(7);
      let i = 0;
      for (const r of rows) {
        if (y + rowH > H - 30) { doc.addPage(); y = head(); doc.font('ar').fontSize(7); }
        if (i % 2 === 0) doc.rect(x0, y, total, rowH).fill('#f3f6f5').fillColor('#000');
        let x = x0 + total;
        for (const c of cols) {
          x -= c.w;
          const v = r[c.k];
          if (c.k === 'map' && v) {
            drawRTL(doc, 'خريطة', { size: 7, color: '#0d7c6a', x: x + 2, width: c.w - 4, y: y + 5, align: 'center' });
            doc.link(x + 2, y + 3, c.w - 4, 12, v);
          } else {
            drawRTL(doc, v == null ? '' : v, { size: 7, color: '#000', x: x + 2, width: c.w - 4, y: y + 5, align: 'center', maxWidth: c.w - 5 });
          }
        }
        doc.moveTo(x0, y + rowH).lineTo(x0 + total, y + rowH).lineWidth(0.3).strokeColor('#dddddd').stroke();
        y += rowH;
        i++;
      }
      if (!rows.length) {
        drawRTL(doc, 'مفيش بيانات في الفترة دي', { size: 11, color: '#666', x: M, width: W - 2 * M, y: y + 20, align: 'center' });
      }
      doc.end();
    } catch (e) { reject(e); }
  });
}
