ALTER TABLE employees ADD COLUMN IF NOT EXISTS code TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS sector TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS gov TEXT;
CREATE TABLE IF NOT EXISTS day_status (
  employee_id TEXT NOT NULL,
  date TEXT NOT NULL,
  status TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (employee_id, date)
);
CREATE INDEX IF NOT EXISTS idx_day_status_date ON day_status(date);
