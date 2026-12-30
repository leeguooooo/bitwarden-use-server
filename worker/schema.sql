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

-- These additions are safe for pre-MFA personal vault databases. Existing owner
-- and sessions row formats are unchanged. Every credentials mutation rotates
-- the security stamp and removes all refresh and access tokens atomically.
CREATE TABLE IF NOT EXISTS mfa (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 seed TEXT NOT NULL, recovery TEXT NOT NULL, last_step INTEGER NOT NULL, generation TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS recovery_sessions (
 access TEXT PRIMARY KEY, valid_until INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS security_reset AFTER UPDATE OF stamp ON owner
 WHEN OLD.stamp<>NEW.stamp BEGIN DELETE FROM sessions; END;
CREATE TRIGGER IF NOT EXISTS recovery_expire AFTER DELETE ON sessions BEGIN
 DELETE FROM recovery_sessions WHERE access=OLD.access;
END;
CREATE TRIGGER IF NOT EXISTS mfa_enabled AFTER INSERT ON mfa BEGIN
 UPDATE owner SET stamp=NEW.generation, updated=strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;
CREATE TRIGGER IF NOT EXISTS mfa_disabled AFTER DELETE ON mfa BEGIN
 UPDATE owner SET stamp=lower(hex(randomblob(16))), updated=strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;
CREATE TABLE IF NOT EXISTS mfa_window (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), until_time INTEGER NOT NULL, attempts INTEGER NOT NULL
);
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

-- Stable notification handle. This is never a credential. A refresh changes
-- the HTTP digests atomically while a live socket retains its initial deadline.
CREATE TABLE IF NOT EXISTS session_channels (
 channel TEXT PRIMARY KEY, access TEXT UNIQUE NOT NULL
);
INSERT OR IGNORE INTO session_channels SELECT access,access FROM sessions;
CREATE TRIGGER IF NOT EXISTS channel_added AFTER INSERT ON sessions BEGIN
 INSERT INTO session_channels(channel,access) VALUES(NEW.access,NEW.access);
END;
CREATE TRIGGER IF NOT EXISTS channel_rotated AFTER UPDATE OF access ON sessions BEGIN
 UPDATE session_channels SET access=NEW.access WHERE access=OLD.access;
 DELETE FROM recovery_sessions WHERE access=OLD.access;
END;
CREATE TRIGGER IF NOT EXISTS channel_closed AFTER DELETE ON sessions BEGIN
 DELETE FROM session_channels WHERE access=OLD.access;
END;
