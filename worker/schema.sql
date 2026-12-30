CREATE TABLE IF NOT EXISTS owner (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT UNIQUE NOT NULL,
 email TEXT NOT NULL, verifier TEXT NOT NULL, wrapped TEXT NOT NULL,
 private_key TEXT NOT NULL, public_key TEXT NOT NULL, stamp TEXT NOT NULL, updated TEXT NOT NULL, key_id TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
 access TEXT PRIMARY KEY, refresh TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS entries (
 id TEXT PRIMARY KEY, body TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS added AFTER INSERT ON entries BEGIN UPDATE owner SET updated=strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday('now'),julianday(updated)+1.0/86400000)); END;
CREATE TRIGGER IF NOT EXISTS changed AFTER UPDATE ON entries BEGIN UPDATE owner SET updated=strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday('now'),julianday(updated)+1.0/86400000)); END;
CREATE TRIGGER IF NOT EXISTS removed AFTER DELETE ON entries BEGIN UPDATE owner SET updated=strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday('now'),julianday(updated)+1.0/86400000)); END;
