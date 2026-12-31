# Migration

English · [简体中文](MIGRATION.zh-CN.md)

This is a preview, so use synthetic data only. Export files usually contain plaintext passwords, one-time code secrets and notes. Work on a trusted device, away from shared and automatically synced folders. Never commit an export to Git, send it in a chat or give it to a third-party converter.

## Supported sources

| Source | File | Notes |
| --- | --- | --- |
| Apple Passwords | UTF-8 CSV from the password export | Reads title, website, username, password, notes and recognizable OTPAuth. Cannot read the keychain database, certificates or passkeys. |
| 1Password | [1PUX v3](https://support.1password.com/1pux-format/) | Choose the unencrypted .1pux file directly. Supports logins, passwords, secure notes, credit cards, identities and SSH keys that can be mapped. Vault name, category and tags are saved as encrypted custom fields. |
| 1Password | [CSV export](https://support.1password.com/export/) | Supports login and password fields. The CSV itself may lack some information, so prefer 1PUX. |
| Chrome, Edge, Firefox | UTF-8 CSV from the password export | Chrome and Edge share the same header and appear together in the preview. For non-standard Firefox origins, the address is kept and autofill is turned off. |
| Bitwarden | Personal vault, unencrypted JSON | Folder paths can be mapped to an encrypted field. Encrypted exports, organization content and collections are not supported. |

## Steps

1. Open Import items in the web vault and choose an export file. You do not need to name the source. It is recognized by content and headers, and renaming the extension does not convert a file. Use the original export, not one that was opened and saved in a spreadsheet.
2. Check the source, the new, duplicate and skipped counts, and the reasons. The preview runs on your device, and nothing is written if you cancel. Attachments, passkeys, archived items or content that cannot be mapped safely may cause a whole record to be skipped. The preview cannot report content that the source app did not export.
3. After you confirm, the client encrypts each item and saves the ciphertext to your server. Sync on another device and spot-check accounts, passwords, notes, addresses and one-time codes. Keep the original vault and an independent backup. Once checked, delete the temporary export securely.

JSON and CSV files can be up to 20 MB each, and 1PUX up to 32 MiB. CSV must be comma-separated, with at most 10,000 records, 64 columns and 64 KiB per record. 1PUX supports Store and Deflate, up to 10,000 items and 4,096 ZIP members, 64 MiB in total when unpacked and 16 MiB for export.data. Parsing stops if the file structure is invalid, damaged or over a limit.

## Command line

Run `keytomo setup` first to connect to the target vault. A preview also needs sign-in so that it can compare with existing items. The command prints only the source and counts, never values from the file. Without `--preview`, you still have to type `import` to confirm.

```sh
keytomo import ./passwords.csv --preview
keytomo import ./vault.1pux --preview
keytomo import ./personal.json --map-folders --preview
keytomo import ./passwords.csv
```

## Structured 1Password items

The development branch maps 15 additional categories to secure notes: software licenses, bank accounts, databases, driver licenses, outdoor licenses, memberships, passports, reward programs, social security numbers, wireless routers, servers, email accounts, API credentials, medical records and crypto wallets. Supported fields keep their name, section, order and value, and are hidden by default. Their addresses do not become autofill targets. Category numbers follow the [1PUX format reference](https://pwbuddy.com/export-formats/1password), and the structure is described in the [1Password documentation](https://support.1password.com/1pux-format/).

The importer handles only field structures it explicitly supports. An unrecognized field value type, a passkey or an attached file that cannot be verified causes the whole item to be skipped and counted in the preview. An empty template does not create a note with only a category and tags. Check each item after migrating. This has not been validated with a real vault.

### 1PUX custom field sections

The development branch keeps the existing "section / field name" labels and adds a heading for sections it can represent completely, so they are easier to browse in KeyTomo. Empty sections that contain only mapped standard fields are not shown. The flat layout is kept when a heading is longer than 120 characters, when there are fields between sections that belong to none, for standalone documents, or when the field limit is reached. Content imported by an older version is not imported again just because headings were added. Migration does not modify your existing items.

## 1PUX documents and item attachments

The development branch supports two sources. The `files/` directory in the [1Password format](https://support.1password.com/1pux-format/) may also contain custom icons, so the importer reads only files with a clear owner. Upgrade the Worker and database first, and keep the original vault and an independent backup.

- Standalone documents (category 006) reference their main file through `details.documentAttributes` and are imported as a secure note with a file. Without additional files, this uses the [standalone document API](docs/document-write.md).
- Supported items such as logins and notes can reference additional files through `details.sections[].fields[].value.file`. Files stay with their original item, and the field title and filename are kept as hidden custom fields. When a standalone document has extra attachments, the main file and the attachments are written together. The section file structure also follows these [public import format types](https://github.com/ProtonMail/WebClients/blob/main/packages/pass/lib/import/providers/1password/1pux.types.ts).
- File ID and name must match exactly. A standalone document must state its decrypted size in bytes. A section file may omit that number, but it must match if present. Each file can be up to 1 MiB. A missing file, unsafe path, ID referenced twice, ambiguous file, wrong size or unsupported attachment structure causes the whole item to be skipped. A damaged ZIP stops parsing entirely. Custom icons are not imported.

The preview shows the number and size of new standalone documents and item attachments separately, without listing filenames. For possible duplicates, the client compares item fields, filenames, content digests and repeat counts locally. Source files are not uploaded before you confirm. An import with attached files checks the [multiple attachment API](STORAGE.md#多附件写入) before writing the first record, then encrypts each item, submits it together with all its files, reads it back and compares it locally. There is no transaction across items. After an interruption, sync and preview again.

## Bitwarden fields

Logins, encrypted notes, cards, identities and SSH keys are supported. Valid notes, favorites, custom fields, password history, login addresses and TOTP secrets are saved with the item, though the interface may show only some fields. New records get a new ID, key and creation time. System metadata from the source vault, such as IDs and creation or modification times, is not copied. Empty folders are not created.

Items with an organization, collection, attachment, passkey, reprompt requirement, deletion marker, or unknown or invalid field are skipped entirely. The export itself may lack content such as attachments, and the importer can only check what is in the JSON.

Items in folders are skipped by default. A caller can explicitly enable path mapping, which saves the folder name in an encrypted text field named `Bitwarden folder`. This does not create a native folder. An item is skipped if its folder ID cannot be resolved or it already has a field with that name.

```js
const plan = preview(json, current, { folderMode: 'field' })
// Show counts only. plan.items contains plaintext and must never be logged.
const { duplicates, unsupported, reasons, mappedFolders } = plan
// Run after the user confirms
const added = await migrate(vault, plan)
```

## Duplicates and recovery

Portable fields are compared in full on the device, ignoring object property order, empty collections and null. List order is kept. Records with the same name but a different password, note or address are added separately, and existing items are never overwritten. If an existing item was changed later, importing the original file again creates another record.

The whole batch is checked against freshly read server data before each write. Import does not guarantee cross-device transactions or deduplication across concurrent imports, so do not import the same file in several windows at once. A single encrypted request cannot exceed 256 KiB. On failure, later writes stop and items already saved are kept.

## Tests with synthetic data

```sh
node --test --test-concurrency=1 test/migration.test.mjs test/import-flow.test.mjs test/import-csv.test.mjs test/onepux.test.mjs
```
