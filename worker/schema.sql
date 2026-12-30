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
