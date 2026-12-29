CREATE TABLE IF NOT EXISTS places (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  gov TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'محكمة',
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  radius INTEGER NOT NULL DEFAULT 200,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  place_id TEXT,
  photo TEXT,
  thumb TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS attendance (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  place_id TEXT,
  kind TEXT NOT NULL DEFAULT 'in',
  ts TEXT NOT NULL,
  lat REAL,
  lng REAL,
  accuracy REAL,
  distance REAL,
  radius INTEGER,
  selfie TEXT,
  thumb TEXT,
  face_distance REAL,
  face_status TEXT,
  status TEXT NOT NULL,
  note TEXT
);
CREATE TABLE IF NOT EXISTS shifts (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  place_id TEXT,
  start_ts TEXT NOT NULL,
  end_ts TEXT,
  last_ping_ts TEXT,
  ping_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS pings (
  id TEXT PRIMARY KEY,
  shift_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  lat REAL,
  lng REAL,
  accuracy REAL,
  distance REAL,
  inside INTEGER
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_att_ts ON attendance(ts);
CREATE INDEX IF NOT EXISTS idx_att_emp ON attendance(employee_id, ts);
CREATE INDEX IF NOT EXISTS idx_pings_shift ON pings(shift_id, ts);
CREATE INDEX IF NOT EXISTS idx_pings_emp ON pings(employee_id, ts);
CREATE INDEX IF NOT EXISTS idx_shifts_active ON shifts(active, employee_id);
