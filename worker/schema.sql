CREATE TABLE IF NOT EXISTS owner (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT UNIQUE NOT NULL,
 email TEXT NOT NULL, verifier TEXT NOT NULL, wrapped TEXT NOT NULL,
 private_key TEXT NOT NULL, public_key TEXT NOT NULL, stamp TEXT NOT NULL, updated TEXT NOT NULL, key_id TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
 access TEXT PRIMARY KEY, refresh TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS folders (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS entries (
 id TEXT PRIMARY KEY, body TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
 id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
 name TEXT NOT NULL, wrapped TEXT NOT NULL, size INTEGER NOT NULL,
 data TEXT, reserved_version TEXT, reserved_until INTEGER
);
CREATE INDEX IF NOT EXISTS files_entry ON files(entry_id);
CREATE INDEX IF NOT EXISTS files_expiry ON files(reserved_until);
CREATE TABLE IF NOT EXISTS file_tickets (
 digest TEXT PRIMARY KEY, file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
 session_hash TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tickets_expiry ON file_tickets(expires);
CREATE INDEX IF NOT EXISTS tickets_by_file ON file_tickets(file_id);
CREATE INDEX IF NOT EXISTS entries_by_folder ON entries(json_extract(body,'$.folderId'));
CREATE TRIGGER IF NOT EXISTS added AFTER INSERT ON entries BEGIN UPDATE owner SET updated=strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday('now'),julianday(updated)+1.0/86400000)); END;
CREATE TRIGGER IF NOT EXISTS changed AFTER UPDATE ON entries BEGIN UPDATE owner SET updated=strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday('now'),julianday(updated)+1.0/86400000)); END;
CREATE TRIGGER IF NOT EXISTS removed AFTER DELETE ON entries BEGIN UPDATE owner SET updated=strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday('now'),julianday(updated)+1.0/86400000)); END;
CREATE TRIGGER IF NOT EXISTS folder_INSERT AFTER INSERT ON folders BEGIN UPDATE owner SET updated=strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday('now'),julianday(updated)+1.0/86400000)); END;
CREATE TRIGGER IF NOT EXISTS folder_UPDATE AFTER UPDATE ON folders BEGIN UPDATE owner SET updated=strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday('now'),julianday(updated)+1.0/86400000)); END;
CREATE TRIGGER IF NOT EXISTS folder_DELETE AFTER DELETE ON folders BEGIN UPDATE owner SET updated=strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday('now'),julianday(updated)+1.0/86400000)); END;
CREATE TRIGGER IF NOT EXISTS unfile AFTER DELETE ON folders BEGIN
 UPDATE entries SET body=json_remove(body,'$.folderId'),updated=strftime('%Y-%m-%dT%H:%M:%S.000Z',max(julianday('now'),julianday(updated,'+1 second'))) WHERE json_extract(body,'$.folderId')=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS file_INSERT AFTER INSERT ON files WHEN NEW.data IS NOT NULL BEGIN
 UPDATE entries SET updated=strftime('%Y-%m-%dT%H:%M:%S.000Z',max(julianday('now'),julianday(updated,'+1 second'))) WHERE id=NEW.entry_id;
END;
CREATE TRIGGER IF NOT EXISTS file_UPDATE AFTER UPDATE OF data ON files WHEN NEW.data IS NOT NULL BEGIN
 UPDATE entries SET updated=strftime('%Y-%m-%dT%H:%M:%S.000Z',max(julianday('now'),julianday(updated,'+1 second'))) WHERE id=NEW.entry_id;
END;
CREATE TRIGGER IF NOT EXISTS file_DELETE AFTER DELETE ON files WHEN OLD.data IS NOT NULL BEGIN
 UPDATE entries SET updated=strftime('%Y-%m-%dT%H:%M:%S.000Z',max(julianday('now'),julianday(updated,'+1 second'))) WHERE id=OLD.entry_id;
END;
