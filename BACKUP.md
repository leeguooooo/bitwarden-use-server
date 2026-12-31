# Encrypted backups of personal items

English · [简体中文](BACKUP.zh-CN.md)

Practice with synthetic data first. Before restoring, keep the original vault and backup file. If the target vault already has items, back it up separately too.

## Scope

A backup reads personal items from the unlocked `vault.list()`. It covers logins, notes, cards, identities and SSH keys, with their custom fields, password history, favorites and nested data. It does not include account credentials, the master password, device sessions, source vault keys or server configuration. Restored items get new IDs, keys and timestamps.

The backup contains the path of each item's folder and the content of encrypted attachments. The source vault must be open online, because folders and attachments are read separately. Restoring rebuilds folders and reuses paths with the same name. Empty folders and the distinction between folders with the same name are not kept. Path separators, leading dots and control characters in filenames are cleaned on the client. Organization, restricted and deleted items are not supported. If such data or an unknown top-level field is found, the whole backup fails, so that you do not get a file with missing records. The encrypted file can be up to 32 MiB. Saving to the target vault is still subject to the limit for a single write.

Compatible clients may write folder names that cannot be restored exactly. If the folder of an item has an empty name, leading or trailing whitespace, or more than 512 UTF-8 bytes, export and restore preview both stop. Rename it in the source vault and back up again. Unrelated folders already in the target vault are not renamed and do not affect restoring.

## Linked items

The development branch stores sections and links as encrypted text fields. In a backup, a linked target carries its encrypted original identifier. Restoring only creates items and never uses the source identifier to choose where to write. Duplicate names, two-way links and circular links are resolved by identifier. If the target has left the active vault, or several records use the same identifier, the interface shows the link as unavailable and does not substitute by title. Duplicating an item keeps its links to other items, and the copy does not take over links to the original.

Compatible apps may show these identifiers as ordinary custom fields. Do not change the KeyTomo Link ID, KeyTomo Related and KeyTomo Section fields. They grant no access. If a target already has 512 fields and needs another identifier, the backup stops. Tidy up its fields in the source vault first.

### Command line

Use `keytomo list` to find full IDs in the current vault. `SOURCE` and `TARGET` below stand for the IDs of the source and target. Look them up again after restoring. In the list, `->` points to a target and `<-` marks an incoming link. Removing a link keeps both items. For a broken target, edit the original item in the web vault and delete the field.

```sh
keytomo links add SOURCE TARGET
keytomo links list SOURCE
bwu links list TARGET
keytomo links remove SOURCE TARGET
```

## Back up

1. Sync first and make sure the source vault is complete.
2. Set a separate backup password of at least 14 characters. Do not reuse the master password. Keep the password and the file safe and apart. A lost password cannot be recovered from the server.
3. Save the encrypted file in a separate place. Try to decrypt and preview it, and check the total number of items and the creation time before you rotate out an old backup.

The outer JSON of version 1 contains only the format name, version, random salt, random IV and ciphertext. The client uses PBKDF2-HMAC-SHA-256 from Web Crypto (600,000 iterations, 16-byte salt) to derive an AES-256-GCM key. Each backup uses a new random salt and a 12-byte IV, with a 128-bit authentication tag. Header fields are authenticated. The creation time is encrypted with the items, while the file size stays visible. See the [OWASP password storage guide](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [MDN on AES-GCM parameters](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams).

## Check a file without signing in

On a trusted device, open the sign-in page of the development build and choose Check backup, or run the command below in an interactive terminal. The web page must be loaded beforehand. Once you have confirmed where it came from, you can check offline.

```sh
keytomo verify-backup ./backup.json
```

Enter only the backup password. The file is decrypted on your device, and every record and attachment is checked in the same format as the restore preview. It shows the creation time, number of records, number of attachments and their total original size in bytes. Attachments with the same name and duplicate items are counted separately. Identity data, passwords, titles and filenames are not printed. It does not connect to the current vault, create an account or restore anything.

Passing means the file can be read. Check the time and counts yourself to be sure you chose the right file. The check cannot tell how many source items were left out, and does not verify that the target server can be written to. Before a real restore, keep the original file and verify by reading back in a separate test vault.

## Restore

1. Sign in to a target vault that has been set up. It can be empty or already have items. Choose the encrypted file and enter the separate backup password.
2. The preview verifies format and integrity. Nothing is written if the password is wrong or the file is damaged. The web vault and CLI show the creation time from the file (ISO 8601, UTC, from the source device's clock). Check the time, total, existing count and number to be added before you confirm.
3. After confirmation the target vault is read again and matched by content and count. Missing items are encrypted with the target vault's key and added one by one. Existing items are never changed or deleted. If the source has two identical records and the target has one, one more is added. Records with the same name but a different password, note or other editable field are kept separately.
4. Restored content is read back and compared automatically. If it is interrupted or verification fails, sync first and preview again. Items already written and folders already created are kept. Do not restore from several windows at once, because there is no transaction across items.

### Restore several attachments (development branch)

Before first use, upgrade the server and run the matching `worker/schema.sql`. If items to be added have attachments, the client checks server support before creating any item or folder. Preview again after switching the target vault, locking or signing in again.

Each item is submitted together with all of its attachments. If staging any file fails, no new item appears with only some of its attachments. If the response is lost, the whole record may already be saved, so preview again and check filenames, content and repeat counts. An older client that was interrupted may have left incomplete copies, which are not deleted automatically.

A single attachment can be up to 1 MiB, and the whole backup is still limited to 32 MiB. This limit does not count files of other items in the target vault. The server also checks the length of the file ID list in each write. Staging that lasts more than 15 minutes needs a new preview. For server limits and cleanup, see [writing several attachments](STORAGE.md#多附件写入). Practice only with synthetic data, and keep the original vault and existing backups.

## What a backup leaves out

A regular encrypted export contains only active items. Items and attachments in the archive or trash are not written to the file. Restore the ones you need before they expire, and check the count after the backup finishes. Removing items on the server does not remotely erase existing offline copies and backups.

## API

```js
const text = await createBackup(await source.list(), backupPassword, source)
const plan = await previewBackup(text, backupPassword, await target.list(), target)
// Show plan.createdAt, plan.total, plan.duplicates and plan.items.length.
// After the user confirms, pass the original plan. A plan runs once and contains plaintext. Never log or store it.
const saved = await restoreBackup(target, plan)
```

Test with `node --test test/backup.test.mjs test/storage.test.mjs`. The tests use a temporary local database and synthetic data.

## Isolated server recovery drill

Run `node --test test/restore-drill.test.mjs`. It creates separate in-memory source and target databases and listens only on the local machine. It does not read real accounts, deployment directories or Cloudflare credentials. The drill covers active items, archive, trash, attachments, item versions, a wrong server key and rollback of incomplete data.

Server disaster recovery and client export have different scopes. Keep a database from one point in time, the matching program and database scripts, and a separately protected PEPPER. Never send the setup code, PEPPER, database or download address to support. The database contains authentication data and personal metadata, so restrict access even though items are encrypted.

1. Restore in an isolated environment. Check the snapshot's creation time and digest first, and never run a drill on the production database. Verify that the target is empty and record the row count of every business table. An export of several tables should come from one consistent point in time.
2. Do not restore old sessions, refresh credentials, download tickets or notification channels. When restoring only business tables, make sure each row is not replayed as a new edit. The test pauses triggers in an empty database, rebuilds them after import with the matching script, and checks foreign keys and integrity. It does not accept external SQL files.
3. Unlock with an authorized test identity. Check folders, items, attachment bytes and old versions one by one, then edit an isolated copy and confirm that versions and timestamps still advance. Check that old sessions do not work. On failure, discard the isolated copy and protect the source database and original backup.

The local test does not verify cloud backup retention, recovery time in a real disaster, cross-region failover or hardware passkeys. A deployment with MFA also needs separate checks, in an isolated environment, of codes, used recovery codes and account revocation state.

### Execution records and pending operations

The in-memory drill on the development branch checks every database table. It stops if there is a new unclassified table, a missing history table or different columns, so that an incomplete snapshot is not treated as a success. The drill works only on a newly created in-memory database and has no command for writing a snapshot to a live D1.

- Keep one-time tasks and launch records (`team_tasks`, `team_task_starts`), and scheduled grants and receipts (`team_machines`, `team_machine_runs`). Before opening access, update the security identifier, suspend all members and guests, revoke machine grants and remove grant ciphertext. The drill also replaces machine token digests and clears the execution credentials of one-time tasks, to verify that old callbacks can no longer change history.
- Cancel tasks that have not been claimed. Records that were claimed but have no final receipt are still treated as having an unknown result after the original confirmation period. Check the actual state of the target service first, and never rerun automatically based on the restored state. Before enabling a timer again, disable the old schedule and issue new grants one by one.
- Keep completed attachments. Ignore unfinished uploads from older clients and the `file_stages` table used to stage several attachments. A temporary upload is not a saved file.
- Keep the MFA verification window, failed sign-in counts by period (`login_denials`), sign-in and security records (`session_events`) and recovery notification history, and clear sending leases. Updating the security identifier during recovery adds a reset event. Do not bring back old recovery material, unused challenges or pending requests. Keep the old inbox service disconnected until checked. Before binding it again, review unconfirmed notifications by event ID to avoid sending twice.

## Keep old links from working again

A snapshot taken before a revocation may still contain valid sessions, member links, attachment tickets or used-up share links. Restore in an isolated environment first and keep public entry points closed. When restoring team data, keep team_members, team_resources, team_versions, team_groups, team_group_versions, team_resource_direct, team_events and team_changes, and disable the original member links. Do not import old temporary shares or sessions. Permission changes made after the backup are not in it, so do not use it to reinvite everyone automatically.

The development branch can revoke all links and sessions under Account security in Settings. The terminal command is `keytomo reset-access`. Check the server address and account first. It needs the current master password, an explicit RESET, and a new code if two-step login is enabled. On success, all online devices are signed out, team members and guests are revoked, and temporary shares and attachment download tickets are cleared. To regain access, sign in again and reinvite people one by one. Items, team variables and delivery records are kept.

This does not change the master password, two-step login settings, device passkeys or actual keys in external services. It cannot remotely erase offline copies on other machines or recall copied data. Check whether the snapshot brought back an old password or used recovery codes. Before opening access again, change the master password, enroll the authenticator again, reissue recovery codes and rotate credentials at risk of exposure, as needed.

If the revocation request times out or returns an unclear result, the client locks the session, tries to clear the local offline copy and asks you to check. Sign in again and review online sessions, temporary links and member status. Do not assume from a network error that revocation failed, and do not repeat the operation automatically.

After restoring from an early snapshot, events exported after that snapshot may have the same sequence numbers as events in the new database. Keep the old export and give this recovery its own batch number. Clear both old paging positions and read deliveries and grant changes in the restored database from the start. Deduplicate by recovery batch, organization, event type and sequence number, and never reuse old cursors directly.

After restoring team groups, check the direct grants and linked groups of each variable separately. If some grant sources are missing, the client should not continue editing, and direct grants must not be reconstructed from the recipient list. Check against the full backup. The recovery drill verifies that old links are invalid, group relationships are kept, and new links work after approval.
