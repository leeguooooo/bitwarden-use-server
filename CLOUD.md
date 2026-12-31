# Test deployment on Cloudflare

English · [简体中文](CLOUD.zh-CN.md)

Use synthetic data only. This preview creates a publicly reachable Worker in your own Cloudflare account. The static web pages ship with the Worker, and ciphertext is stored in one D1 database. On the Free plan, the account-wide [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 limits](https://developers.cloudflare.com/d1/platform/pricing/) apply. The script does not enable R2, buy a domain or change your plan. Existing paid accounts are billed under their current plan.

## Prepare and install

You need Node.js 24.2+ and Wrangler 4.151.3 or later on your PATH. First view the offline plan from the repository root.

```sh
npm run deploy
```

Check the account and environment, then install. This command creates or updates real remote resources.

```sh
npm run deploy -- --apply
```

- Without an account, [sign up for Cloudflare](https://dash.cloudflare.com/sign-up) first and choose a workers.dev subdomain in Workers & Pages.
- If you are not signed in, Wrangler opens browser authorization. On a remote terminal, add `--device` to use [device authorization](https://developers.cloudflare.com/changelog/post/2026-08-04-wrangler-login-device-flow/).
- With several accounts, choose one by number or add `--account ACCOUNT_ID`. If an API token is set in the environment, Wrangler may prefer it. Confirm the identity before you continue.
- When the script reports that the service has responded, open the HTTPS address and choose to create a new vault. Enter the SETUP field of the local secrets.json, at the path shown, as the setup code. Do not upload this file, and never enter PEPPER in the web page. Once the first account exists, the database blocks a second.
- The web page can connect only to its own server. Other clients use the same HTTPS root address, without /api.

## Retry and maintain

Before deploying, the script writes a random instance name and keys to `.local/cloud/<account ID>/`, which Git ignores. For an installed version the path is `~/.local/share/keytomo/.local/cloud/<account ID>/`. Keep the whole directory private and back it up encrypted. PEPPER is part of login verification, so losing or replacing it may make sign-in impossible. Runtime secrets are submitted through Wrangler's [--secrets-file](https://developers.cloudflare.com/workers/wrangler/commands/workers/) option. The master password is separate from the deployment keys and cannot be recovered from this backup.

Running the install command again from the same local directory and account resumes an interrupted creation or updates the existing deployment. Do not run two installs at once. The script finds D1 by its saved name. After the UUID has been recorded, it stops if the database is missing or the ID differs. Repeated runs only execute idempotent setup SQL and do not migrate data from old versions. In a new directory, restore the deployment state first, or a separate set of resources will be created. If a secret was rotated by hand remotely, update the local backup first so that a new deployment does not overwrite it.

Since preview 0.2.3, every deployment generates a random public identifier, KEYTOMO_DEPLOY_ID. The script reports success only after reading this identifier, protocol version 1 and the same registration state from /v1/info over HTTPS twice in a row. It probes at most 10 times, with one D1 owner query each. The identifier only tracks deployment progress. It does not verify the publisher or prove that every region has been updated. If the version is reported as unconfirmed, compare the deployment status in the dashboard with the identifier in the local wrangler.json, and keep the original deployment directory. Public sign-in and sync were verified separately after release on a physical Android device, see the [verification record](docs/verification.md). If probing fails, check the workers.dev subdomain, network, D1 and Worker bindings first. For other deployment errors, check Wrangler's local log and avoid sharing credentials. To retire a test environment, match the instance in the Cloudflare dashboard against name and database in state.json, back up the data, then remove the Worker and D1 separately. Deleting only the Worker does not delete the database.

## Live update preview

The default deployment template includes a SQLite Durable Object class, VaultEvents, which uses WebSocket hibernation and a timer to merge updates within 750 ms. Every write request, notification, heartbeat and session check may use up [Durable Objects free quota](https://developers.cloudflare.com/durable-objects/platform/pricing/) or D1 quota. Notifications contain only the user ID and vault revision time, never items. Clients still have to fetch the ciphertext. Only direct SignalR JSON or MessagePack handshakes at /notifications/hub are supported. There is no mobile background push and no negotiate support.

Do not enable request logs that include full URLs. Official clients may pass a short-lived access token in the query string. If the connection expires, EVENTS is not bound or a notification fails, sync manually in the client. To turn this preview off in a brand-new deployment, remove durable_objects and migrations from scripts/cloud-config.json before deploying. Keep the migration history of existing instances.

The local protocol test is `node --test test/notifications.test.mjs`. Live verification with the official extension also needs WS_MODULE set to the absolute path of wrapper.mjs in an installed ws package, within the Chrome for Testing environment of test/official-browser.mjs. That test bridge simulates the Durable Object lifecycle and is for synthetic data only.

## Manage the current instance

`keytomo server status` reads the protocol and setup state of the current address. `keytomo server doctor` also checks that the API and sign-in addresses point to the same server, that an unauthenticated sync request is refused and that responses forbid caching. Neither command reads items, submits the master password or needs a Cloudflare login.

On the development branch, `doctor` checks `/v1/info`, `/api/config` and an anonymous `/api/sync` for the `Cache-Control: no-store` directive. If none of the three responses has a deployment identifier header, it reports only that basic checks passed, for compatibility with early servers. If any of them does, all three headers must match the public deployment identifier. Stop the upgrade if some identifiers are missing or different, or a response can be cached. Wait for the deployment to finish, check the proxy configuration and run the diagnosis again. Matching identifiers describe only the endpoints reached in this run. They do not prove that every node has switched or that the account has been set up.

```sh
keytomo server status
keytomo server doctor
keytomo server backup ./before-upgrade.json
keytomo server upgrade
```

Install the CLI version you want before upgrading. The upgrade updates the existing server with the Worker and SQL from the **currently installed package**, and requires the current connection to be a workers.dev address managed from this machine. The CLI checks the account, deployment record, D1 UUID and host, and runs only after you confirm. It stops if the database is missing or the identity differs. It never creates a new vault or resubmits PEPPER or SETUP. If you use a custom domain, connect with the original workers.dev address first.

The development branch fixes a compatibility problem in preview 0.6.0. Some items created offline kept a revision time with milliseconds, and the official CLI received a 409 when it sent back whole seconds. After the new database migration, only active items that have their original creation receipt and still carry the non-zero milliseconds from creation are moved to the next whole second, including records edited repeatedly within the same second. Creation time and encrypted content are unchanged. After upgrading, sync the official client again before editing, and do not delete and recreate items. Upgrading again with an old package does not bring this fix.

`keytomo server backup` and `keytomo server restore` are compatible entry points for the encrypted backup and restore of personal items. They do not copy the master password, sessions or deployment keys, and do not replace a full D1 backup. To restore into a new vault, connect to it explicitly with setup first, then run `keytomo server restore ./before-upgrade.json`, review the number of items and confirm. Store the deployment state directory separately and encrypted.

## Use a custom domain with an existing server

In Cloudflare, bind a dedicated HTTPS hostname to the original vault Worker and keep the workers.dev entry. Do not share one hostname between a public website and the vault. Check that /v1/info returns the same deployment and registration at both addresses and that the new certificate is valid. Then write the full HTTPS root address to the optional `publicOrigin` field in the matching local state.json, for example `https://vault.example.org`, without a path, port or trailing slash. Keep the existing origin, account, name, database and key files.

Upgrades still rely on the saved workers.dev address and database ID, keep the custom domain in the configuration and check the new deployment identifier at both entries. Never put an unfamiliar domain that is not bound into the local deployment record. Changing the browser origin requires signing in again, and the offline snapshot of the old address does not move. Older clients can still connect to the original address.

## Checks before a deployment is complete

On the development branch, the installer waits up to two minutes for a new domain to become ready. It verifies the public deployment identifier and setup state twice in a row, and anonymously reads the compatible sync and item version paths. Both protected paths must return 401 with the public identifier of this deployment. No user password, session or setup code is sent. An old identifier, a 404, an unexpected anonymous success or a server error stops this round of confirmation.

Passing means only that the entry points reached by these requests are ready. If results differ during an upgrade, check the server address, D1 and deployment status first, then verify with read-only requests. Do not automatically resend writes because of a timeout or 404, and never overwrite the old vault by creating a new one with the same name.

### The browser works but a monitoring script gets 403

Check whether the error page is explicitly marked Cloudflare 1010. This error concerns the browser signature of the request, see [Cloudflare's explanation of 1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/). A 403 on its own does not tell you whether the password or deployment is at fault.

When a script checks a server you deployed, let the request state the application name and version truthfully. This Python example reads only the public protocol version. Replace the example root address. No email, master password, setup code or session is needed.

```python
import json
from urllib.request import Request, urlopen

origin = "https://vault.example.org"
request = Request(
    origin + "/v1/info",
    headers={"User-Agent": "KeyTomo-Deployment-Check/0.4.1 (+https://keytomo.leeguoo.com/)"},
)
with urlopen(request, timeout=10) as response:
    print(response.status, json.load(response)["protocol"])
```

If the request is still refused, check the domain and Cloudflare security events. Never put credentials in the request address or User-Agent. Reading the protocol version shows only that this public endpoint is available. Full verification still needs `keytomo server doctor` and an isolated test vault.

## Enable email codes for shares

This is optional and off by default. First set up Email Sending and a verified sender domain for the target account in Cloudflare. According to [Cloudflare's sending guide](https://developers.cloudflare.com/email-service/get-started/send-emails/), Workers Free can send only to verified destination addresses of the account. Do not treat it as a free way to email anyone. Check your recipients and the [pricing](https://developers.cloudflare.com/email-service/) first. Ordinary shares and shares for a specific browser do not need outbound email.

Use the matching version of the deployment script in a trusted deployment directory. For a new deployment you can add `--share-from`. For an existing one, back up the database and local deployment record first, and check the original workers.dev address and D1 UUID. The following command updates the specified Worker and D1.

```sh
node scripts/deploy.mjs --apply --account "$ACCOUNT_ID" \
  --upgrade-origin "$WORKERS_DEV_ORIGIN" --database "$D1_UUID" \
  --share-from "$VERIFIED_SENDER"
```

The deployment adds the `SHARE_MAIL` binding and the `SHARE_FROM` address. It does not buy a plan, set up a domain or verify recipients. The sender address becomes the default for later upgrades only after probing succeeds. If the deployment is interrupted and state.json contains mailChangePending, check the live bindings and deployment identifier first. The local machine still uses the last confirmed configuration. Do not mark an unconfirmed address as enabled by hand.

Before turning this off, revoke email shares that are still valid. Use the same upgrade command with `--disable-share-mail` in place of `--share-from "$VERIFIED_SENDER"`. Once the channel is off, codes already issued cannot be used to claim a share. Turning it on again does not revoke the original links.

Each email share stores one extra record, and each successful request sends at most one email. For 100 shares a month, each requested twice and claimed once, that is at most 200 emails. Requesting and submitting a code each add one Worker request and one conditional write, on top of creation, cleanup, counting and failure handling. Actual usage depends on rate limits, retries and the number of claims. Use [isolated tests](docs/shares.md#指定邮箱领取开发分支), and never put real recipient addresses in test code.

### First deployment readiness check

When no vault exists yet, the development branch also runs two rounds of anonymous GET requests against the setup and sign-in routes. Both rounds must come from this deployment and refuse requests without credentials as expected. For a workers.dev address that has not been set up, the last round runs at least 60 seconds after probing starts, still within the two-minute window. Upgrading an existing vault does not add this wait. Normally this adds four read-only requests, and never submits login data, uses up the setup code or retries a write. Upgrades of old vaults keep the original checks. Passing does not guarantee that every network location has switched. If the setup request returns 404 or the connection drops, run `keytomo server status` to see whether the original server has already been set up before deciding to try again. Keep the existing deployment state and keys.
