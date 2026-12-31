import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { withProvider } from '../scripts/ios-provider.mjs'

const project = `settingGroups:
  app:
    base:
      PRODUCT_BUNDLE_IDENTIFIER: com.leeguooooo.bwupreview
targets:
  bwu-preview_iOS:
    type: application
    platform: iOS
    info:
      properties:
        CFBundleShortVersionString: 0.3.0
        CFBundleVersion: "29"
    entitlements:
      path: bwu-preview_iOS/bwu-preview_iOS.entitlements
    scheme:
      environmentVariables:
        RUST_BACKTRACE: full
    dependencies:
      - sdk: Security.framework
`

test('AutoFill target inherits host version, embeds and grants both required entitlements only', () => {
  const patched = withProvider(project)
  assert.equal(
    patched.match(/com\.apple\.developer\.authentication-services\.autofill-credential-provider: true/g)
      ?.length,
    2,
  )
  assert.match(patched, /target: KeyTomoAutoFill\n        embed: true/)
  assert.match(patched, /CFBundleShortVersionString: "0.3.0"/)
  assert.match(patched, /CFBundleVersion: "29"/)
  assert.match(patched, /APPLICATION_EXTENSION_API_ONLY: YES/)
  assert.match(patched, /NSExtensionPrincipalClass: KTCredentialProvider/)
  assert.match(patched, /ASCredentialProviderExtensionShowsConfigurationUI: true/)
  assert.doesNotMatch(patched, /application-groups|keychain-access-groups|AllowsArbitraryLoads/)
  assert.throws(() => withProvider(patched))
  assert.throws(() => withProvider(project.replace('bwupreview', 'another')))
  assert.throws(() => withProvider(project.replace('    dependencies:', '    libraries:')))
})

test('AutoFill source has no silent completion or shared preference path', () => {
  const read = (name) => readFileSync(new URL('../src-tauri/ios-provider/' + name, import.meta.url), 'utf8')
  const ui = read('Provider.m'),
    client = read('Vault.m')
  assert.equal(ui.match(/completeRequestWithSelectedCredential/g)?.length, 1)
  assert.match(ui, /ASCredentialServiceIdentifierTypeURL/)
  assert.match(ui, /identifiers.count!=1/)
  assert.match(
    ui,
    /UIAlertActionStyleDefault[\s\S]*approvedPassword[\s\S]*completeRequestWithSelectedCredential/,
  )
  assert.match(ui, /kSecAttrAccessibleWhenUnlockedThisDeviceOnly/)
  assert.doesNotMatch(
    ui + client,
    /NSUserDefaults|UIPasteboard|NSLog|WKWebView|provideCredentialWithoutUserInteraction/,
  )
  assert.match(client, /ephemeralSessionConfiguration/)
  assert.match(client, /willPerformHTTPRedirection[\s\S]*completionHandler\(nil\)/)
  assert.match(client, /timingsafe_bcmp[\s\S]*CCCrypt\(kCCDecrypt/)
})

test('device passkeys are opt-in, preserve passwords and never enable automatic registration', () => {
  const standard = withProvider(project)
  assert.doesNotMatch(standard, /Passkeys\.m|ProvidesPasskeys|NSFaceIDUsageDescription/)
  const enabled = withProvider(project, true)
  assert.match(enabled, /NSExtensionPrincipalClass: KTPasskeyProvider/)
  assert.match(enabled, /ProvidesPasswords: true/)
  assert.match(enabled, /ProvidesPasskeys: true/)
  assert.match(enabled, /LocalAuthentication\.framework/)
  assert.equal(enabled.match(/NSFaceIDUsageDescription:/g)?.length, 2)
  assert.doesNotMatch(
    enabled,
    /SupportsConditionalPasskeyRegistration|application-groups|keychain-access-groups/,
  )
  const source = readFileSync(new URL('../src-tauri/ios-provider/Passkeys.m', import.meta.url), 'utf8')
  assert.match(source, /kSecAttrTokenIDSecureEnclave/)
  assert.match(source, /kSecAccessControlPrivateKeyUsage \| kSecAccessControlUserPresence/)
  assert.match(source, /LAPolicyDeviceOwnerAuthentication/)
  assert.match(source, /ASExtensionErrorCodeMatchedExcludedCredential/)
  assert.match(source, /ASExtensionErrorCodeUserInteractionRequired/)
  assert.doesNotMatch(source, /NSURLSession|NSUserDefaults|UIPasteboard|WKWebView|NSLog|SecKeyCreateWithData/)
  const exported = source.match(/SecKeyCopyExternalRepresentation\([^)]*\)/g)
  assert.deepEqual(exported, ['SecKeyCopyExternalRepresentation(publicKey,NULL)'])
})

test('password and passkey builds declare explicit, separate iOS 18 code delivery',()=>{
  for (const options of [false,true]) {
    const projectFile=withProvider(project,options)
    assert.match(projectFile,/ProvidesPasswords: true\n +ProvidesOneTimeCodes: true/)
  }
  const provider=readFileSync(new URL('../src-tauri/ios-provider/Provider.m',import.meta.url),'utf8')
  assert.match(provider,/prepareOneTimeCodeCredentialListForServiceIdentifiers:[\s\S]*?prepareSite:identifiers oneTime:YES/)
  assert.match(provider,/prepareCredentialListForServiceIdentifiers:[\s\S]*?prepareSite:identifiers oneTime:NO/)
  const branch=provider.slice(provider.indexOf('if (strong->_oneTime)'),provider.indexOf('NSString *password=[item approvedPassword]'))
  assert.match(branch,/@available\(iOS 18.0,[\s\S]*approvedCodeAt:[\s\S]*KTCanDeliverCode[\s\S]*credentialWithCode:code[\s\S]*\[strong wipe\][\s\S]*completeOneTimeCodeRequestWithSelectedCredential:/)
  assert.doesNotMatch(branch,/approvedPassword|UIPasteboard|NSLog/)
})

test('a delayed timer or stale verification cannot authorize another request',()=>{
  const read=name=>readFileSync(new URL('../src-tauri/ios-provider/'+name,import.meta.url),'utf8')
  const provider=read('Provider.m'), passkeys=read('Passkeys.m')
  assert.match(provider,/current->_timer==timer\) \[current cancel\]/)
  assert.match(provider,/KTWithinRequest\(_started,_wall,NSProcessInfo[.]processInfo[.]systemUptime,NSDate[.]date[.]timeIntervalSince1970\)/)
  assert.match(provider,/approvedPassword\];\s*if \(!\[strong requestLive\]\) return;/)
  assert.match(provider,/approvedCodeAt:generated expires:&until\];\s*if \(!\[strong requestLive\]\) return;/)
  assert.equal(passkeys.match(/_verification!=context \|\| !\[(?:controller|self) requestLive\]/g)?.length,3)
  assert.match(passkeys,/if \(self->_verification!=context \|\| !\[self requestLive\]\) \{\s*if \(attestation\) discardUnissued\(row,YES\)/)
  assert.ok(readFileSync(new URL('../scripts/ios-provider.mjs',import.meta.url),'utf8').includes("'RequestWindow.h'"))
})
