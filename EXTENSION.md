# KeyTomo browser extension preview

English · [简体中文](EXTENSION.zh-CN.md)

Test with synthetic accounts only. Run `npm run extension`, open `chrome://extensions` in Chrome, `edge://extensions` in Edge or `brave://extensions` in Brave, turn on developer mode, choose Load unpacked and open `dist/extension`. After changing code, build again and reload the extension.

1. Open the HTTPS sign-in page and click the KeyTomo icon, or press Alt + Shift + U. If the shortcut conflicts, change it in the browser's extension shortcuts.
2. The first time, enter your KeyTomo server address and sign in. By default only the address and email are remembered. With offline access enabled, an encrypted snapshot is stored too. A server on another origin must allow CORS requests from the extension.
3. Matches for the current site come first. Search by account, check the full origin and account on the details page, then choose Fill this login. The extension never submits the form.

## Fill addresses and cards field by field (development branch)

Use fictional data on an isolated test site only. After unlocking online, open a personal card or identity in the extension and expand the field picker. Choose one field, check the HTTPS origin, port and shipping or billing purpose in the confirmation, and confirm within 30 seconds. Each confirmation fills one empty input or single-choice dropdown and does not submit the form. Choose again for the next field.

Addresses and cards are not limited by a saved login address. **The current site can read what is filled in**, even if you never submit the form. Check the site's identity and purpose first. Fields you did not choose are not sent. Family shares, organization collections, items that require reprompt, ID numbers, custom fields and notes are excluded.

- Supported fields are name, company, address lines, city, state, postal code, country name, phone and email. For cards: cardholder, number, expiration month, expiration year and security code.
- The top-level page must have a visible control explicitly marked with autocomplete, in a form that submits by same-origin HTTPS POST. Filling is not possible with several controls for the same purpose, covered or already filled controls, cross-origin payment frames, or when no document ID is available. Fill these by hand, and do not turn off browser security settings.
- A single-choice dropdown can have up to 2,000 options. City, state and country names must match the displayed text exactly. Country codes in controls marked country are matched as two letters, ignoring case. The expiration month must be a number from 1 to 12, with an optional leading zero, and the year must have four digits. The displayed month and year must agree with the option value. Region abbreviations, month names and two-digit years are never guessed. Multiple matches, repeated option values, and hidden or disabled matches are refused.
- Before you confirm, the extension probes only the control's type and purpose. Switching tabs, replacing the document, or changing the address or the shipping or billing purpose cancels the fill. Page scripts may change the content, so check the current page before trying again after a failure.

## Create a login for the current site

After signing in, choose New. When the current tab is an HTTPS site, Use current site puts its scheme, hostname and port into the empty address field. The path, query, fragment and page title are never copied. Enter the username and password yourself, and change the match rule before saving if needed. Opening another site never adds an address to a saved item.

## Matching rules

- Even when an item was saved with domain matching, the HTTPS origin must be the same, including the host and effective port. Path prefix and exact address rules apply on top. Items with regular expressions, never-match, unknown rules or a reprompt requirement cannot be filled.
- Only activeTab and scripting are requested. After you click, the extension checks that the tab, address, top-level document and account are still the same. The chosen account is passed only to that document's isolated world.
- Only a visible and unique login password field is handled. Iframes, change-password fields, cross-origin submission, non-POST forms and submit button overrides are skipped. Single-page login components without a form tag are allowed. If entering the username changes the page, the password field is checked again.
- Scripts on the target page can read what is filled in, so check the site. Shadow DOM and the browser's system credential interfaces are not supported.

## Multi-step sign-in

The development branch supports filling step by step by hand. On each new page, open the extension and check the address, item and current account. A click authorizes one action on the current page. The extension does not press Next or submit the form, but the site's own scripts may submit as soon as a value is entered.

- On the account page, choose Fill username only. It accepts only a unique, visible field explicitly marked `autocomplete="username"`. An ordinary newsletter email field is not treated as a sign-in form.
- On the password page, choose Fill this login. If the page has only a login password field, the username is not sent. If there is also an account field that already holds a different account, filling stops.
- On the code page, choose Fill code only. It accepts only a single visible `autocomplete="one-time-code"` field. The code is generated locally, and you are asked to try again shortly if it has less than one second left. The secret is never sent. Codes split across several boxes are not supported yet.

Before each fill, the field and target document are checked without sending any item content. After confirmation, the tab, address, item, lock state and field are checked again before filling the same top-level document. If the page reloads, the popup closes on losing focus or a field is covered, check the page again.

## Verification

```sh
npm run extension
node --test test/extension.test.mjs
node test/extension-browser.mjs
```

The last command needs playwright-core and Chromium on your machine. Set their paths with PLAYWRIGHT_MODULE and CHROME_BIN. It uses a separate temporary browser context, a synthetic sign-in page and a mock extension API. For permissions and popup behavior with the extension actually loaded in each browser, see the [verification record](docs/verification.md).

## Firefox development build

With Firefox 153 or later, run `npm run firefox` and temporarily load `dist/firefox/manifest.json` from `about:debugging` in a separate test profile. Use a synthetic vault only. The release script also packages `keytomo-firefox-unsigned.zip` for signing and review. Do not distribute the unsigned file as a store version.

[MDN compatibility data](https://github.com/mdn/browser-compat-data/blob/main/webextensions/api/scripting.json) lists the minimum version for target document IDs. Before filling, the same tab, top-level document, address and user choice are checked, and the action is cancelled if no document ID is available. The [data consent declaration](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) covers the email and authentication information sent to the server you specify. As in the Chrome version, no persistent site permission is requested. Temporary installation and the signed release are accepted separately.

## Safari development build

In a clean macOS build directory, run one of the commands below for Mac or the iOS simulator. The script uses [Apple's Safari packaging tool](https://developer.apple.com/documentation/safariservices/packaging-a-web-extension-for-safari) to generate a temporary Xcode project, compiles an unsigned container and checks the embedded extension. Each run uses its own working directory. It does not register a developer identifier, install to a user's device or change Safari settings.

```sh
python3 scripts/safari-preview.py macos
python3 scripts/safari-preview.py ios
```

Running `node scripts/extension.mjs --safari` on its own creates `dist/safari` for import into Xcode. The Safari manifest does not declare Chrome shortcuts, persistent site access, background scripts or native messaging. Filling still needs temporary tab authorization and a [target document ID](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/InjectionTarget). If the preflight returns no valid document ID, no username, password or code is sent. Actual site authorization, interface, filling and store signing need separate verification. The current preview packages do not include a Safari container.

## Isolated acceptance test

This installs test dependencies in a temporary directory. Run it from the repository root with Node 24 or later. The first run downloads Chrome for Testing, which loads only the extension you just built. The test uses a fresh browser profile, synthetic accounts and intercepted test pages. Do not add the test launch arguments to your everyday browser or connect to an existing one.

```sh
(
  set -eu
  tools=$(mktemp -d)
  trap 'rm -rf "$tools"' EXIT
  export PLAYWRIGHT_BROWSERS_PATH="$tools/browsers"
  npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund playwright-core@1.63.0
  export PLAYWRIGHT_MODULE="$tools/node_modules/playwright-core/index.mjs"
  node "$tools/node_modules/playwright-core/cli.js" install chromium --no-shell
  export CHROME_BIN=$(node --input-type=module -e 'console.log((await import(process.env.PLAYWRIGHT_MODULE)).chromium.executablePath())')
  node scripts/extension.mjs
  node test/extension-installed.mjs
  node test/extension-steps.mjs --headless-action
)
```

The first test uses a temporary local server to verify sign-in, reading back and locking. The second triggers the extension action in a headless browser, then calls the installed modules and the real scripting API from the extension's own page. It checks refusal before temporary authorization, three-step entry, page reload, single-field authorization and expiry across sites. Extension debugging is enabled only for this test process, and the browser communicates through a private pipe. Button tests for the interactive popup are in `test/extension-browser.mjs`. The keyboard shortcut path runs only on GitHub-hosted Linux virtual machines and never sends keystrokes to an everyday desktop.
