CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  emotion TEXT,
  secondary TEXT,
  sentiment REAL,
  wellness INTEGER,
  created TEXT DEFAULT (datetime('now')),
  edited TEXT
);

CREATE INDEX IF NOT EXISTS idx_entries_created ON entries(created);
CREATE INDEX IF NOT EXISTS idx_entries_emotion ON entries(emotion);
