ALTER TABLE attendance ADD COLUMN IF NOT EXISTS work_note TEXT;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS work_task TEXT;
CREATE TABLE IF NOT EXISTS task_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
INSERT INTO task_types (id,name,sort,active) VALUES
 ('task-review','مراجعة قضية',1,1),
 ('task-cert','استخراج شهادة',2,1),
 ('task-memo','تقديم مذكرة',3,1),
 ('task-hearing','حضور جلسة',4,1),
 ('task-papers','استلام أوراق',5,1),
 ('task-invest','متابعة تحقيق',6,1),
 ('task-notice','تسليم إعلان',7,1)
ON CONFLICT (id) DO NOTHING;
