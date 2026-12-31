CREATE TABLE IF NOT EXISTS owner (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT UNIQUE NOT NULL,
 email TEXT NOT NULL, verifier TEXT NOT NULL, wrapped TEXT NOT NULL,
 private_key TEXT NOT NULL, public_key TEXT NOT NULL, stamp TEXT NOT NULL, updated TEXT NOT NULL, key_id TEXT
);
-- Keep only opaque IDs, including after permanent item removal. A delayed
-- retry must never bring a deleted item back. Account deletion clears these.
CREATE TABLE IF NOT EXISTS draft_creations (
 request_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 entry_id TEXT UNIQUE NOT NULL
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

-- A single-owner shelf is deliberately outside the active Bitwarden tables.
-- Deleting the owner cascades even if an earlier worker handles account deletion.
CREATE TABLE IF NOT EXISTS shelf_entries (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 bucket TEXT NOT NULL CHECK(bucket IN ('archive','trash')),
 body TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, stored_at TEXT NOT NULL,
 expires_at TEXT, restoring INTEGER NOT NULL DEFAULT 0 CHECK(restoring IN (0,1)),
 CHECK((bucket='archive' AND expires_at IS NULL) OR (bucket='trash' AND expires_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS shelf_listing ON shelf_entries(owner_id,bucket,stored_at,id);
CREATE INDEX IF NOT EXISTS shelf_expiry ON shelf_entries(owner_id,expires_at);
CREATE INDEX IF NOT EXISTS shelf_by_folder ON shelf_entries(json_extract(body,'$.folderId'));
CREATE TABLE IF NOT EXISTS shelf_files (
 id TEXT PRIMARY KEY NOT NULL, entry_id TEXT NOT NULL REFERENCES shelf_entries(id) ON DELETE CASCADE,
 name TEXT NOT NULL, wrapped TEXT NOT NULL, size INTEGER NOT NULL, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shelf_file_entry ON shelf_files(entry_id);

-- Moving an item invalidates all old file tickets through the files foreign key.
-- Only committed attachments move. The versioned insert rejects live reservations.
CREATE TRIGGER IF NOT EXISTS shelf_move AFTER INSERT ON shelf_entries BEGIN
 INSERT INTO shelf_files(id,entry_id,name,wrapped,size,data)
 SELECT id,entry_id,name,wrapped,size,data FROM files WHERE entry_id=NEW.id AND data IS NOT NULL;
 DELETE FROM entries WHERE id=NEW.id;
END;

-- Trigger work and the guarded UPDATE form one statement, including all file copies.
CREATE TRIGGER IF NOT EXISTS shelf_restore AFTER UPDATE OF restoring ON shelf_entries
 WHEN NEW.restoring=1 AND OLD.restoring=0 BEGIN
 INSERT INTO entries(id,body,created,updated)
 VALUES(NEW.id,NEW.body,NEW.created,strftime('%Y-%m-%dT%H:%M:%S.000Z',max(julianday('now'),julianday(NEW.updated,'+1 second'))));
 INSERT INTO files(id,entry_id,name,wrapped,size,data)
 SELECT id,entry_id,name,wrapped,size,data FROM shelf_files WHERE entry_id=NEW.id;
 DELETE FROM shelf_entries WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS shelf_unfile AFTER DELETE ON folders BEGIN
 UPDATE shelf_entries SET body=json_remove(body,'$.folderId'),
 updated=strftime('%Y-%m-%dT%H:%M:%S.000Z',max(julianday('now'),julianday(updated,'+1 second')))
 WHERE json_extract(body,'$.folderId')=OLD.id;
END;

-- A public selector is independent of access/refresh digests and socket channels.
-- Older logins have no reliable sign-in timestamp. Never invent one during migration.
CREATE TABLE IF NOT EXISTS session_devices (
 public_id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 access TEXT NOT NULL UNIQUE REFERENCES sessions(access) ON UPDATE CASCADE ON DELETE CASCADE,
 signed_in_at TEXT, refreshed_at TEXT
);
CREATE INDEX IF NOT EXISTS session_devices_owner ON session_devices(owner_id);
INSERT INTO session_devices(public_id,owner_id,access)
 SELECT lower(hex(randomblob(16))),o.id,s.access FROM sessions s CROSS JOIN owner o
 WHERE NOT EXISTS (SELECT 1 FROM session_devices d WHERE d.access=s.access);
CREATE TRIGGER IF NOT EXISTS device_registered AFTER INSERT ON sessions BEGIN
 INSERT INTO session_devices(public_id,owner_id,access,signed_in_at)
 SELECT lower(hex(randomblob(16))),id,NEW.access,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM owner;
END;
CREATE TRIGGER IF NOT EXISTS device_refreshed AFTER UPDATE OF access ON sessions
 WHEN OLD.access<>NEW.access BEGIN
 UPDATE session_devices SET refreshed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE access=NEW.access;
END;

-- Opt-in per active item. The policy survives a move between entries and
-- shelf_entries, so it is bound to its owner rather than either storage table.
CREATE TABLE IF NOT EXISTS version_policies (
 entry_id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), revision TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS version_policy_owner ON version_policies(owner_id);
CREATE TABLE IF NOT EXISTS entry_versions (
 id TEXT PRIMARY KEY NOT NULL,
 entry_id TEXT NOT NULL REFERENCES version_policies(entry_id) ON DELETE CASCADE,
 body TEXT NOT NULL, revision TEXT NOT NULL, saved_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS versions_by_item ON entry_versions(entry_id,revision);

-- Changing retention also advances the active item's concurrency token.
-- Disabling immediately removes the policy and cascades to all older versions.
CREATE TRIGGER IF NOT EXISTS versions_enabled AFTER INSERT ON version_policies BEGIN
 UPDATE entries SET updated=NEW.revision WHERE id=NEW.entry_id;
END;
CREATE TRIGGER IF NOT EXISTS versions_disabled AFTER UPDATE OF enabled ON version_policies
 WHEN NEW.enabled=0 BEGIN
 UPDATE entries SET updated=NEW.revision WHERE id=NEW.entry_id;
 DELETE FROM version_policies WHERE entry_id=NEW.entry_id;
END;

-- Both native and compatible clients write the same active body. Changes to
-- timestamps alone (e.g. an attachment upload) must not generate snapshots.
CREATE TRIGGER IF NOT EXISTS versions_capture AFTER UPDATE OF body ON entries
 WHEN OLD.body<>NEW.body AND EXISTS(
  SELECT 1 FROM version_policies p JOIN owner o ON o.id=p.owner_id
  WHERE p.entry_id=OLD.id AND p.enabled=1
 ) BEGIN
 INSERT INTO entry_versions(id,entry_id,body,revision,saved_at)
 VALUES(lower(hex(randomblob(16))),OLD.id,OLD.body,OLD.updated,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
 DELETE FROM entry_versions WHERE id IN (
  SELECT id FROM entry_versions WHERE entry_id=OLD.id ORDER BY revision DESC LIMIT -1 OFFSET 50
 );
END;

-- A move inserts the destination before deleting the source. A permanent
-- deletion leaves neither destination nor reason to retain the old versions.
CREATE TRIGGER IF NOT EXISTS versions_active_deleted AFTER DELETE ON entries
 WHEN NOT EXISTS(SELECT 1 FROM shelf_entries WHERE id=OLD.id) BEGIN
 DELETE FROM version_policies WHERE entry_id=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS versions_shelf_deleted AFTER DELETE ON shelf_entries
 WHEN NOT EXISTS(SELECT 1 FROM entries WHERE id=OLD.id) BEGIN
 DELETE FROM version_policies WHERE entry_id=OLD.id AND owner_id=OLD.owner_id;
END;

-- Independent, client-encrypted copies. No item reference, label or decryption key.
CREATE TABLE IF NOT EXISTS shares (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=64),
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 ciphertext TEXT NOT NULL CHECK(length(ciphertext) BETWEEN 39 AND 87382),
 created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
 max_views INTEGER NOT NULL CHECK(max_views BETWEEN 1 AND 10),
 remaining_views INTEGER NOT NULL CHECK(remaining_views BETWEEN 0 AND max_views)
);
CREATE INDEX IF NOT EXISTS shares_by_owner_expiry ON shares(owner_id,expires_at);
CREATE TRIGGER IF NOT EXISTS share_exhausted AFTER UPDATE OF remaining_views ON shares
 WHEN NEW.remaining_views=0 BEGIN
 DELETE FROM shares WHERE id=NEW.id;
END;

-- Team members never enter the personal sessions table. Revoked IDs and token
-- digests stay reserved until the owner is deleted.
CREATE TABLE IF NOT EXISTS team_members (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('employee','guest')),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 sponsor_id TEXT, expires_at INTEGER,
 wrapped TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
 CHECK((kind='employee' AND sponsor_id IS NULL) OR (kind='guest' AND sponsor_id IS NOT NULL AND expires_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS team_members_owner ON team_members(owner_id);

-- Use the database clock for all final decisions, including sponsor expiry.
CREATE VIEW IF NOT EXISTS team_active_members AS
 SELECT m.id,m.owner_id,m.kind,m.sponsor_id,m.expires_at,m.token_hash FROM team_members m
 JOIN owner o ON o.id=m.owner_id
 WHERE m.active=1
 AND (m.expires_at IS NULL OR m.expires_at>CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER))
 AND (m.kind='employee' OR EXISTS(
  SELECT 1 FROM team_members s WHERE s.id=m.sponsor_id AND s.owner_id=m.owner_id
  AND s.kind='employee' AND s.active=1
  AND (s.expires_at IS NULL OR s.expires_at>CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER))
 ));

CREATE TABLE IF NOT EXISTS team_resources (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 vault_id TEXT NOT NULL, environment TEXT NOT NULL,
 version TEXT NOT NULL, owner_wrapped TEXT NOT NULL,
 envelopes TEXT NOT NULL CHECK(json_valid(envelopes))
);
CREATE INDEX IF NOT EXISTS team_resources_owner ON team_resources(owner_id);

-- Register each accepted version in the same write. Neither stale versions nor
-- deleted resource IDs can be reused. History contains no envelopes.
CREATE TABLE IF NOT EXISTS team_versions (
 version TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 resource_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS team_versions_resource ON team_versions(owner_id,resource_id);
CREATE TRIGGER IF NOT EXISTS team_version_added AFTER INSERT ON team_resources BEGIN
 INSERT INTO team_versions(version,owner_id,resource_id) VALUES(NEW.version,NEW.owner_id,NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS team_version_changed AFTER UPDATE OF version ON team_resources BEGIN
 INSERT INTO team_versions(version,owner_id,resource_id) VALUES(NEW.version,NEW.owner_id,NEW.id);
END;
CREATE TABLE IF NOT EXISTS team_events (
 seq INTEGER PRIMARY KEY,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL, resource_id TEXT NOT NULL, version TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS team_events_owner ON team_events(owner_id,seq);

-- Separate configuration history from actual deliveries. Never copy an
-- envelope, token, label or secret into this log, including during upgrades.
CREATE TABLE IF NOT EXISTS team_changes (
 seq INTEGER PRIMARY KEY,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER)),
 kind TEXT NOT NULL CHECK(kind IN ('invite','revoke','create','update','delete','baseline')),
 member_id TEXT, resource_id TEXT, version TEXT,
 granted TEXT NOT NULL DEFAULT '[]' CHECK(json_type(granted)='array'),
 removed TEXT NOT NULL DEFAULT '[]' CHECK(json_type(removed)='array'),
 CHECK((kind IN ('invite','revoke','baseline') AND member_id IS NOT NULL AND resource_id IS NULL AND version IS NULL
         AND granted='[]' AND removed='[]') OR
       (kind IN ('create','update','delete','baseline') AND member_id IS NULL AND resource_id IS NOT NULL AND version IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS team_changes_owner ON team_changes(owner_id,seq);
CREATE INDEX IF NOT EXISTS team_changes_member ON team_changes(owner_id,member_id) WHERE member_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS team_changes_resource ON team_changes(owner_id,resource_id) WHERE resource_id IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS team_change_invite AFTER INSERT ON team_members BEGIN
 INSERT INTO team_changes(owner_id,kind,member_id) VALUES(NEW.owner_id,'invite',NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS team_change_revoke AFTER UPDATE OF active ON team_members
 WHEN OLD.active=1 AND NEW.active=0 BEGIN
 INSERT INTO team_changes(owner_id,kind,member_id) VALUES(NEW.owner_id,'revoke',NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS team_change_create AFTER INSERT ON team_resources BEGIN
 INSERT INTO team_changes(owner_id,kind,resource_id,version,granted)
 VALUES(NEW.owner_id,'create',NEW.id,NEW.version,
  (SELECT json_group_array(json_extract(value,'$.memberId')) FROM json_each(NEW.envelopes)));
END;
CREATE TRIGGER IF NOT EXISTS team_change_update AFTER UPDATE OF version ON team_resources
 WHEN OLD.version<>NEW.version BEGIN
 INSERT INTO team_changes(owner_id,kind,resource_id,version,granted,removed)
 VALUES(NEW.owner_id,'update',NEW.id,NEW.version,
  (SELECT json_group_array(member) FROM (
   SELECT json_extract(value,'$.memberId') AS member FROM json_each(NEW.envelopes)
   EXCEPT SELECT json_extract(value,'$.memberId') FROM json_each(OLD.envelopes)
  )),
  (SELECT json_group_array(member) FROM (
   SELECT json_extract(value,'$.memberId') AS member FROM json_each(OLD.envelopes)
   EXCEPT SELECT json_extract(value,'$.memberId') FROM json_each(NEW.envelopes)
  )));
END;
-- Owner deletion cascades through both tables and must not recreate an event.
CREATE TRIGGER IF NOT EXISTS team_change_delete AFTER DELETE ON team_resources
 WHEN EXISTS(SELECT 1 FROM owner WHERE id=OLD.owner_id) BEGIN
 INSERT INTO team_changes(owner_id,kind,resource_id,version,removed)
 VALUES(OLD.owner_id,'delete',OLD.id,OLD.version,
  (SELECT json_group_array(json_extract(value,'$.memberId')) FROM json_each(OLD.envelopes)));
END;

-- The migration observes current configuration only. It cannot establish
-- historical timestamps or infer who received an older resource version.
INSERT INTO team_changes(owner_id,kind,member_id)
 SELECT m.owner_id,'baseline',m.id FROM team_members m
 WHERE NOT EXISTS(SELECT 1 FROM team_changes c WHERE c.owner_id=m.owner_id AND c.member_id=m.id);
INSERT INTO team_changes(owner_id,kind,resource_id,version,granted)
 SELECT r.owner_id,'baseline',r.id,r.version,
  (SELECT json_group_array(json_extract(value,'$.memberId')) FROM json_each(r.envelopes))
 FROM team_resources r
 WHERE NOT EXISTS(SELECT 1 FROM team_changes c WHERE c.owner_id=r.owner_id AND c.resource_id=r.id);

-- Groups describe the source of each grant. The read path still delivers only
-- an individually encrypted envelope, subject to live membership and sponsorship.
CREATE TABLE IF NOT EXISTS team_groups (
 id TEXT NOT NULL PRIMARY KEY,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 version TEXT NOT NULL, wrapped TEXT NOT NULL,
 member_ids TEXT NOT NULL CHECK(json_type(member_ids)='array'),
 resource_ids TEXT NOT NULL CHECK(json_type(resource_ids)='array')
);
CREATE INDEX IF NOT EXISTS team_groups_owner ON team_groups(owner_id);
CREATE TABLE IF NOT EXISTS team_group_versions (
 version TEXT NOT NULL PRIMARY KEY,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 group_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS team_group_ids ON team_group_versions(owner_id,group_id);
CREATE TRIGGER IF NOT EXISTS group_version_added AFTER INSERT ON team_groups BEGIN
 INSERT INTO team_group_versions(version,owner_id,group_id) VALUES(NEW.version,NEW.owner_id,NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS group_version_changed AFTER UPDATE OF version ON team_groups BEGIN
 INSERT INTO team_group_versions(version,owner_id,group_id) VALUES(NEW.version,NEW.owner_id,NEW.id);
END;
CREATE TABLE IF NOT EXISTS team_resource_direct (
 resource_id TEXT NOT NULL PRIMARY KEY REFERENCES team_resources(id) ON DELETE CASCADE,
 member_ids TEXT NOT NULL CHECK(json_type(member_ids)='array')
);
-- No valid operation writes a row here. D1 aborts the entire batch if a
-- precondition or the final consistency check fails, including a skipped write.
CREATE TABLE IF NOT EXISTS team_group_guard (
 conflict INTEGER NOT NULL CONSTRAINT team_group_conflict CHECK(conflict=0)
);

-- Optional recovery enrollment. No access token or offline recovery secret
-- is stored here. Existing accounts start with no enrollment.
CREATE TABLE IF NOT EXISTS owner_recovery (
 owner_id TEXT PRIMARY KEY NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 origin TEXT NOT NULL, generation TEXT UNIQUE NOT NULL, stamp TEXT NOT NULL,
 public_key TEXT NOT NULL, envelope TEXT NOT NULL,
 operation TEXT NOT NULL, challenge TEXT, challenge_until INTEGER,
 approval TEXT, approval_until INTEGER
);
CREATE TRIGGER IF NOT EXISTS owner_recovery_retire
 AFTER UPDATE OF verifier,wrapped,stamp ON owner
 WHEN NEW.verifier<>OLD.verifier OR NEW.wrapped<>OLD.wrapped OR NEW.stamp<>OLD.stamp
 BEGIN
 DELETE FROM owner_recovery WHERE owner_id=OLD.id;
END;

-- Device-independent, owner-scoped recovery notices. No vault material,
-- challenge data, email, IP, links, device labels or message text.
CREATE TABLE IF NOT EXISTS recovery_alerts (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 event_id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16))))
   CHECK(length(event_id)=32 AND event_id NOT GLOB '*[^a-f0-9]*'),
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('enabled','replaced','revoked','authorized','recovered','invalidated')),
 occurred_at INTEGER NOT NULL DEFAULT (unixepoch()*1000),
 attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt INTEGER NOT NULL DEFAULT 0,
 lease TEXT,
 delivered_at INTEGER
);
CREATE INDEX IF NOT EXISTS recovery_alert_owner ON recovery_alerts(owner_id,seq);
CREATE INDEX IF NOT EXISTS recovery_alert_due ON recovery_alerts(owner_id,delivered_at,next_attempt);
CREATE TRIGGER IF NOT EXISTS recovery_alert_enabled AFTER INSERT ON owner_recovery BEGIN
 INSERT INTO recovery_alerts(owner_id,kind) VALUES(NEW.owner_id,'enabled');
END;
CREATE TRIGGER IF NOT EXISTS recovery_alert_replaced AFTER UPDATE OF generation ON owner_recovery
 WHEN OLD.generation<>NEW.generation BEGIN
 INSERT INTO recovery_alerts(owner_id,kind) VALUES(NEW.owner_id,'replaced');
END;
CREATE TRIGGER IF NOT EXISTS recovery_alert_authorized AFTER UPDATE OF approval ON owner_recovery
 WHEN NEW.approval IS NOT NULL AND NEW.approval IS NOT OLD.approval BEGIN
 INSERT INTO recovery_alerts(owner_id,kind) VALUES(NEW.owner_id,'authorized');
END;
-- Retire the two old trigger versions, including during an in-place upgrade.
DROP TRIGGER IF EXISTS recovery_alert_revoked;
DROP TRIGGER IF EXISTS recovery_alert_retention;
CREATE TRIGGER IF NOT EXISTS recovery_alert_revoked_v2 AFTER DELETE ON owner_recovery BEGIN
 INSERT INTO recovery_alerts(owner_id,kind)
 SELECT id,CASE WHEN stamp=OLD.stamp THEN 'revoked'
                WHEN stamp=OLD.operation THEN 'recovered' ELSE 'invalidated' END
 FROM owner WHERE id=OLD.owner_id;
END;
-- Bound acknowledged history. An undelivered notice remains part of the
-- outbox regardless of queue depth, including while a lease is held.
CREATE TRIGGER IF NOT EXISTS recovery_alert_retention_v2
 AFTER UPDATE OF delivered_at ON recovery_alerts WHEN NEW.delivered_at IS NOT NULL BEGIN
 DELETE FROM recovery_alerts WHERE owner_id=NEW.owner_id AND delivered_at IS NOT NULL AND seq<=(
   SELECT seq FROM recovery_alerts WHERE owner_id=NEW.owner_id AND delivered_at IS NOT NULL
   ORDER BY seq DESC LIMIT 1 OFFSET 250);
END;

-- An invitation to request one operation is independent of the encrypted
-- envelopes used for reading. No command, executable or value lives here.
CREATE TABLE IF NOT EXISTS team_tasks (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL, resource_id TEXT NOT NULL, version TEXT NOT NULL,
 vault_id TEXT NOT NULL, environment TEXT NOT NULL, action TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('ready','requested','claimed','canceled','succeeded','failed')),
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, requested_at INTEGER,
 claimed_at INTEGER, finished_at INTEGER, attempt TEXT
);
CREATE INDEX IF NOT EXISTS team_tasks_owner ON team_tasks(owner_id,created_at);
CREATE INDEX IF NOT EXISTS team_tasks_member ON team_tasks(owner_id,member_id,created_at);
CREATE INDEX IF NOT EXISTS team_tasks_pending ON team_tasks(owner_id,state,expires_at);
CREATE VIEW IF NOT EXISTS team_task_status AS
 SELECT t.*, CASE
   WHEN t.state='claimed' AND t.claimed_at+60000<=CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER) THEN 'unknown'
   WHEN t.state NOT IN ('ready','requested') THEN t.state
   WHEN t.expires_at<=CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER) THEN 'expired'
   WHEN NOT EXISTS (SELECT 1 FROM team_active_members m JOIN team_resources r ON r.owner_id=m.owner_id
      WHERE m.id=t.member_id AND m.owner_id=t.owner_id AND r.id=t.resource_id AND r.version=t.version
        AND r.vault_id=t.vault_id AND r.environment=t.environment
        AND NOT EXISTS(SELECT 1 FROM json_each(r.envelopes) e WHERE json_extract(e.value,'$.memberId')=m.id))
     THEN 'invalid'
   ELSE t.state END AS effective
 FROM team_tasks t;

-- Claiming a task does not yet allow a helper to start. Record the final
-- permission check once, immediately before handing the payload to the helper.
CREATE TABLE IF NOT EXISTS team_task_starts (
 task_id TEXT PRIMARY KEY NOT NULL REFERENCES team_tasks(id) ON DELETE CASCADE,
 started_at INTEGER NOT NULL
);

-- A scheduled grant authorizes only one encrypted projection of one version.
-- It confers no personal session and no member read envelope.
CREATE TABLE IF NOT EXISTS team_machines (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL, resource_id TEXT NOT NULL, version TEXT NOT NULL,
 vault_id TEXT NOT NULL, environment TEXT NOT NULL, action TEXT NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 run_limit INTEGER NOT NULL CHECK(run_limit BETWEEN 1 AND 100),
 token_hash TEXT NOT NULL UNIQUE, envelope TEXT,
 previous_id TEXT UNIQUE, revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS machines_owner ON team_machines(owner_id,created_at);
CREATE INDEX IF NOT EXISTS machines_member ON team_machines(owner_id,member_id);
CREATE TABLE IF NOT EXISTS team_machine_runs (
 id TEXT PRIMARY KEY NOT NULL,
 machine_id TEXT NOT NULL REFERENCES team_machines(id) ON DELETE CASCADE,
 claimed_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER,
 result TEXT CHECK(result IN ('stopped','succeeded','failed')),
 CHECK((finished_at IS NULL)=(result IS NULL))
);
CREATE INDEX IF NOT EXISTS machine_runs_parent ON team_machine_runs(machine_id,claimed_at);
CREATE TRIGGER IF NOT EXISTS machines_rotate AFTER INSERT ON team_machines WHEN NEW.previous_id IS NOT NULL BEGIN
 UPDATE team_machines SET revoked_at=NEW.created_at,envelope=NULL
 WHERE id=NEW.previous_id AND owner_id=NEW.owner_id AND revoked_at IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS machines_reset AFTER UPDATE OF stamp ON owner WHEN NEW.stamp<>OLD.stamp BEGIN
 UPDATE team_machines SET revoked_at=unixepoch()*1000,envelope=NULL
 WHERE owner_id=NEW.id AND revoked_at IS NULL;
END;
CREATE VIEW IF NOT EXISTS team_machine_live AS
 SELECT g.id FROM team_machines g
 JOIN team_active_members m ON m.owner_id=g.owner_id AND m.id=g.member_id
 JOIN team_resources r ON r.owner_id=g.owner_id AND r.id=g.resource_id AND r.version=g.version
   AND r.vault_id=g.vault_id AND r.environment=g.environment
 WHERE g.revoked_at IS NULL AND g.envelope IS NOT NULL
   AND g.expires_at>CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER)
   AND NOT EXISTS(SELECT 1 FROM json_each(r.envelopes) e WHERE json_extract(e.value,'$.memberId')=g.member_id);
CREATE VIEW IF NOT EXISTS team_machine_history AS
 SELECT r.*,CASE
  WHEN r.result IS NOT NULL THEN r.result
  WHEN r.claimed_at+60000<=CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER) THEN 'unknown'
  WHEN r.started_at IS NOT NULL THEN 'started'
  ELSE 'claimed' END AS state
 FROM team_machine_runs r;
CREATE VIEW IF NOT EXISTS team_machine_status AS
 SELECT g.*,(SELECT count(*) FROM team_machine_runs WHERE machine_id=g.id) AS used,
 CASE
  WHEN g.revoked_at IS NOT NULL THEN 'revoked'
  WHEN g.expires_at<=CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER) THEN 'expired'
  WHEN NOT EXISTS(SELECT 1 FROM team_machine_live WHERE id=g.id) THEN 'invalid'
  WHEN EXISTS(SELECT 1 FROM team_machine_history WHERE machine_id=g.id AND state='unknown') THEN 'unknown'
  WHEN EXISTS(SELECT 1 FROM team_machine_runs WHERE machine_id=g.id AND result IS NULL) THEN 'running'
  WHEN (SELECT count(*) FROM team_machine_runs WHERE machine_id=g.id)>=g.run_limit THEN 'exhausted'
  ELSE 'active' END AS state
 FROM team_machines g;

-- Temporary ciphertext for atomic item + attachment creation. The wrapped
-- item key arrives only at commit. Session removal discards unfinished sets.
CREATE TABLE IF NOT EXISTS file_stages (
 id TEXT PRIMARY KEY, session_hash TEXT NOT NULL REFERENCES sessions(access) ON DELETE CASCADE,
 batch_id TEXT NOT NULL, position INTEGER NOT NULL CHECK(position>=0),
 expires INTEGER NOT NULL, name TEXT NOT NULL, wrapped TEXT NOT NULL,
 size INTEGER NOT NULL, data TEXT NOT NULL,
 UNIQUE(session_hash,batch_id,position)
);
CREATE INDEX IF NOT EXISTS stages_expiry ON file_stages(expires);
CREATE TRIGGER IF NOT EXISTS file_stages_refresh BEFORE UPDATE OF access ON sessions WHEN NEW.access<>OLD.access BEGIN
 DELETE FROM file_stages WHERE session_hash=OLD.access;
END;

-- Successful transitions only. Never store request headers, bearer values,
-- login names, token digests or user-supplied device labels in the journal.
CREATE TABLE IF NOT EXISTS session_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('signed_in','renewed','removed','credentials','reset','mfa_on','mfa_off')),
 session_id TEXT,
 occurred_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)*1000+
   CAST(substr(strftime('%f','now'),4,3) AS INTEGER)),
 CHECK((kind IN ('signed_in','renewed','removed') AND session_id IS NOT NULL
   AND length(session_id)=32 AND session_id NOT GLOB '*[^a-f0-9]*')
   OR (kind NOT IN ('signed_in','renewed','removed') AND session_id IS NULL))
);
CREATE INDEX IF NOT EXISTS session_event_owner ON session_events(owner_id,seq);
-- A single owner per database. Keep one extra row to detect a truncated
-- time window without creating a second counter on every sign-in.
CREATE TRIGGER IF NOT EXISTS session_event_bound AFTER INSERT ON session_events
 WHEN NEW.seq>500 BEGIN
 DELETE FROM session_events WHERE seq<=NEW.seq-501;
END;
CREATE TRIGGER IF NOT EXISTS session_event_login AFTER INSERT ON session_devices
 WHEN NEW.signed_in_at IS NOT NULL BEGIN
 INSERT INTO session_events(owner_id,kind,session_id) VALUES(NEW.owner_id,'signed_in',NEW.public_id);
END;
CREATE TRIGGER IF NOT EXISTS session_event_refresh AFTER UPDATE OF access ON session_devices
 WHEN NEW.access<>OLD.access BEGIN
 INSERT INTO session_events(owner_id,kind,session_id) VALUES(NEW.owner_id,'renewed',NEW.public_id);
END;
CREATE TRIGGER IF NOT EXISTS session_event_removed AFTER DELETE ON session_devices BEGIN
 INSERT INTO session_events(owner_id,kind,session_id)
 SELECT id,'removed',OLD.public_id FROM owner WHERE id=OLD.owner_id;
END;
CREATE TRIGGER IF NOT EXISTS session_event_reset AFTER UPDATE OF stamp ON owner
 WHEN NEW.stamp<>OLD.stamp BEGIN
 INSERT INTO session_events(owner_id,kind) VALUES(NEW.id,
   CASE WHEN NEW.verifier<>OLD.verifier OR NEW.wrapped<>OLD.wrapped THEN 'credentials' ELSE 'reset' END);
END;
CREATE TRIGGER IF NOT EXISTS session_event_mfa_on AFTER INSERT ON mfa BEGIN
 INSERT INTO session_events(owner_id,kind) SELECT id,'mfa_on' FROM owner;
END;
CREATE TRIGGER IF NOT EXISTS session_event_mfa_off AFTER DELETE ON mfa BEGIN
 INSERT INTO session_events(owner_id,kind) SELECT id,'mfa_off' FROM owner;
END;

-- Keep untrusted failed attempts separate from the successful-event journal.
-- A single owner, two saturated counters per UTC quarter-hour, no source data.
CREATE TABLE IF NOT EXISTS login_denials (
 owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE,
 bucket INTEGER NOT NULL CHECK(bucket>=0 AND bucket%900=0),
 credentials INTEGER NOT NULL CHECK(credentials BETWEEN 0 AND 64),
 second_factor INTEGER NOT NULL CHECK(second_factor BETWEEN 0 AND 64),
 PRIMARY KEY(owner_id,bucket)
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS login_denial_retention AFTER INSERT ON login_denials BEGIN
 DELETE FROM login_denials WHERE owner_id=NEW.owner_id AND bucket<NEW.bucket-671*900;
END;

-- The legacy parent contains a marker and request verifier only. Older
-- Workers cannot serve the actual ciphertext through their public route.
CREATE TABLE IF NOT EXISTS share_mail (
 share_id TEXT PRIMARY KEY REFERENCES shares(id) ON DELETE CASCADE,
 recipient_hash TEXT NOT NULL, payload TEXT NOT NULL,
 challenge TEXT, code_hash TEXT, valid_until INTEGER,
 sent INTEGER NOT NULL DEFAULT 0 CHECK(sent BETWEEN 0 AND 20),
 next_send INTEGER NOT NULL DEFAULT 0,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 consumed INTEGER NOT NULL DEFAULT 0 CHECK(consumed IN (0,1))
);
CREATE TRIGGER IF NOT EXISTS share_mail_redeem AFTER UPDATE OF consumed ON share_mail
 WHEN NEW.consumed=1 AND OLD.consumed=0 BEGIN
 UPDATE shares SET remaining_views=remaining_views-1
 WHERE id=NEW.share_id AND remaining_views>0 AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')
 AND substr(ciphertext,1,3)='v3.';
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'share unavailable') END;
END;

-- Early offline creates (including the 0.6.0 preview) used millisecond
-- revisions. Some compatible clients return only whole seconds. Advance
-- revisions carrying the original milliseconds, including rapid edits.
-- Never change a body, creation timestamp or unrelated revision.
UPDATE entries
SET updated=strftime('%Y-%m-%dT%H:%M:%S.000Z', updated, '+1 second')
WHERE id IN (SELECT entry_id FROM draft_creations WHERE owner_id IN (SELECT id FROM owner))
  AND updated>=created AND substr(updated,21,3)=substr(created,21,3)
  AND created GLOB '????-??-??T??:??:??.[0-9][0-9][0-9]Z'
  AND updated GLOB '????-??-??T??:??:??.[0-9][0-9][0-9]Z'
  AND substr(updated,21,3)<>'000'
  AND strftime('%Y-%m-%dT%H:%M:%S.000Z', updated, '+1 second')>updated;
