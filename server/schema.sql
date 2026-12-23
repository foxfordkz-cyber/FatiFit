CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'coach')),
  pass_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE clients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  goal TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  archived_at TEXT
) STRICT;

CREATE TABLE plans (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('group', 'solo')),
  price INTEGER NOT NULL CHECK (price >= 0),
  sessions INTEGER NOT NULL CHECK (sessions > 0),
  active INTEGER NOT NULL DEFAULT 1
) STRICT;

-- A sold pass keeps its own price and size: changing a plan never rewrites history.
CREATE TABLE passes (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('group', 'solo')),
  price INTEGER NOT NULL CHECK (price >= 0),
  sessions INTEGER NOT NULL CHECK (sessions > 0),
  used_before INTEGER NOT NULL DEFAULT 0 CHECK (used_before BETWEEN 0 AND sessions),
  sold_on TEXT NOT NULL,
  due_on TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users,
  cancelled_at TEXT
) STRICT;
CREATE INDEX passes_client ON passes (client_id);

-- Payments are never deleted: a mistake is voided and stays visible with a name on it.
CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  pass_id INTEGER NOT NULL REFERENCES passes,
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('kaspi', 'cash', 'card')),
  paid_on TEXT NOT NULL,
  created_by INTEGER REFERENCES users,
  voided_by INTEGER REFERENCES users,
  voided_at TEXT
) STRICT;
CREATE INDEX payments_pass ON payments (pass_id);
CREATE INDEX payments_day ON payments (paid_on);

CREATE TABLE slots (
  id INTEGER PRIMARY KEY,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  time TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('group', 'solo')),
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  coach_id INTEGER REFERENCES users,
  archived_at TEXT
) STRICT;

-- pass_id is set exactly when the visit spends a session.
CREATE TABLE visits (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients,
  slot_id INTEGER REFERENCES slots,
  day TEXT NOT NULL,
  time TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('group', 'solo')),
  status TEXT NOT NULL CHECK (status IN ('booked', 'came', 'missed')),
  pass_id INTEGER REFERENCES passes,
  UNIQUE (client_id, day, time)
) STRICT;
CREATE INDEX visits_day ON visits (day);
CREATE INDEX visits_pass ON visits (pass_id);

CREATE TABLE leads (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'called', 'won', 'lost')),
  created_at TEXT NOT NULL,
  client_id INTEGER REFERENCES clients
) STRICT;

CREATE INDEX leads_phone ON leads (phone);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;

-- Who did what with money, clients and access. Written by the server, never edited.
-- Names are looked up through client_id, so erasing a client clears them here too.
CREATE TABLE log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  user_id INTEGER REFERENCES users,
  what TEXT NOT NULL,
  client_id INTEGER REFERENCES clients
) STRICT;

-- One row per submitted form, so a double tap on a slow phone cannot charge twice.
CREATE TABLE done_keys (key TEXT PRIMARY KEY, day TEXT NOT NULL, form TEXT NOT NULL) STRICT;

-- Every pass with its live balance. Nothing stores a counter, so nothing can drift.
CREATE VIEW balances AS
  SELECT p.*,
    p.used_before + (SELECT count(*) FROM visits v WHERE v.pass_id = p.id) AS used,
    (SELECT coalesce(sum(amount), 0) FROM payments y WHERE y.pass_id = p.id AND y.voided_at IS NULL) AS paid
  FROM passes p WHERE p.cancelled_at IS NULL;

INSERT INTO plans (name, kind, price, sessions) VALUES
  ('Групповые', 'group', 25000, 10),
  ('Индивидуальные', 'solo', 35000, 10);
