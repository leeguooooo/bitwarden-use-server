// Opt-in modification of a fresh Tauri 2.13.1 XcodeGen project only.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const capability = 'com.apple.developer.authentication-services.autofill-credential-provider'
const product = 'KeyTomoAutoFill'
const identifier = 'com.leeguooooo.bwupreview'
const point = 'com.apple.authentication-services-credential-provider-ui'
const properties = '      properties:\n        ' + capability + ': true'

const devicePasskeys = process.env.KEYTOMO_IOS_PASSKEYS === '1'
const faceReason = 'Verify the device owner to create or use a device-only KeyTomo passkey.'
export function withProvider(template, passkeys = false) {
  function only(pattern) {
    const matches = [...template.matchAll(pattern)]
    if (matches.length !== 1) throw Error('Unsupported or already modified Tauri project: ' + pattern)
    return matches[0]
  }
  only(/^targets:\n  bwu-preview_iOS:\n    type: application\n    platform: iOS$/gm)
  only(/^      PRODUCT_BUNDLE_IDENTIFIER: com\.leeguooooo\.bwupreview$/gm)
  const short = only(/^        CFBundleShortVersionString: "?([\d.]+)"?$/gm)[1]
  const build = only(/^        CFBundleVersion: "?([\d.]+)"?$/gm)[1]
  const entitlements = only(
    /^    entitlements:\n      path: bwu-preview_iOS\/bwu-preview_iOS\.entitlements\n(?=    scheme:)/gm,
  )[0]
  const dependencies = only(/^    dependencies:$/gm)[0]
  if (template.includes(product)) throw Error('AutoFill already configured')
  if (passkeys) {
    const marker = only(/^        CFBundleShortVersionString: .*$/gm)[0]
    if (template.includes('NSFaceIDUsageDescription')) throw Error('Unexpected Face ID usage declaration')
    template = template.replace(marker, marker + '\n        NSFaceIDUsageDescription: ' + faceReason)
  }
  return (
    template
      .trimEnd()
      .replace(entitlements, entitlements + properties + '\n')
      .replace(dependencies, dependencies + '\n      - target: ' + product + '\n        embed: true') +
    `
  ${product}:
    type: app-extension
    platform: iOS
    deploymentTarget: "16.0"
    sources:
      - path: ${product}/Provider.m
      - path: ${product}/Vault.m${
        passkeys
          ? `
      - path: ${product}/Passkeys.m
      - path: ${product}/PasskeyData.m`
          : ''
      }
    dependencies:
      - sdk: AuthenticationServices.framework
      - sdk: Security.framework${passkeys ? '\n      - sdk: LocalAuthentication.framework' : ''}
      - sdk: UIKit.framework
    settings:
      base:
        PRODUCT_NAME: ${product}
        PRODUCT_BUNDLE_IDENTIFIER: ${identifier}.autofill
        APPLICATION_EXTENSION_API_ONLY: YES
        CLANG_ENABLE_OBJC_ARC: YES
        SKIP_INSTALL: YES
        TARGETED_DEVICE_FAMILY: "1,2"
    entitlements:
      path: ${product}/Provider.entitlements
${properties}
    info:
      path: ${product}/Info.plist
      properties:
        CFBundleDisplayName: KeyTomo${passkeys ? '\n        NSFaceIDUsageDescription: ' + faceReason : ''}
        CFBundleShortVersionString: "${short}"
        CFBundleVersion: "${build}"
        NSExtension:
          NSExtensionPointIdentifier: ${point}
          NSExtensionPrincipalClass: ${passkeys ? 'KTPasskeyProvider' : 'KTCredentialProvider'}
          NSExtensionAttributes:
            ASCredentialProviderExtensionShowsConfigurationUI: true
            ASCredentialProviderExtensionCapabilities:
              ProvidesPasswords: true
              ProvidesOneTimeCodes: true${passkeys ? '\n              ProvidesPasskeys: true' : ''}
`
  )
}

function plist(file, key) {
  return execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :' + key, file], { encoding: 'utf8' }).trim()
}

function configure() {
  const root = resolve('src-tauri/gen/apple'),
    path = join(root, 'project.yml')
  const target = join(root, product)
  const spec = withProvider(readFileSync(path, 'utf8'), devicePasskeys)
  mkdirSync(target)
  const files = ['Provider.m', 'Provider.h', 'Vault.m', 'Vault.h', 'RequestWindow.h']
  if (devicePasskeys) files.push('PasskeyData.m', 'PasskeyData.h', 'Passkeys.m')
  for (const file of files) copyFileSync(resolve('src-tauri/ios-provider', file), join(target, file))
  writeFileSync(path, spec)
  execFileSync('xcodegen', ['generate', '--spec', 'project.yml'], { cwd: root, stdio: 'inherit' })
  for (const subpath of [
    'bwu-preview_iOS/bwu-preview_iOS.entitlements',
    product + '/Provider.entitlements',
  ]) {
    if (plist(join(root, subpath), capability) !== 'true')
      throw Error('Missing AutoFill entitlement on ' + subpath)
  }
}

function verify(app) {
  const bundle = join(app, 'PlugIns', product + '.appex')
  const info = join(bundle, 'Info.plist')
  const parent = join(app, 'Info.plist')
  if (
    !existsSync(join(bundle, product)) ||
    plist(info, 'CFBundleIdentifier') !== identifier + '.autofill' ||
    plist(info, 'NSExtension:NSExtensionPointIdentifier') !== point ||
    plist(info, 'NSExtension:NSExtensionPrincipalClass') !==
      (devicePasskeys ? 'KTPasskeyProvider' : 'KTCredentialProvider') ||
    plist(info,'NSExtension:NSExtensionAttributes:ASCredentialProviderExtensionCapabilities:ProvidesOneTimeCodes') !== 'true' ||
    plist(info,'NSExtension:NSExtensionAttributes:ASCredentialProviderExtensionCapabilities:ProvidesPasswords') !== 'true' ||
    (devicePasskeys &&
      (plist(
        info,
        'NSExtension:NSExtensionAttributes:ASCredentialProviderExtensionCapabilities:ProvidesPasskeys',
      ) !== 'true' ||
        !plist(info, 'NSFaceIDUsageDescription') ||
        !plist(parent, 'NSFaceIDUsageDescription'))) ||
    plist(info, 'NSExtension:NSExtensionAttributes:ASCredentialProviderExtensionShowsConfigurationUI') !==
      'true' ||
    ['CFBundleVersion', 'CFBundleShortVersionString'].some((k) => plist(info, k) !== plist(parent, k))
  )
    throw Error('Invalid embedded KeyTomo AutoFill extension')
  execFileSync('lipo', [join(bundle, product), '-verify_arch', 'arm64'])
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length === 2) configure()
  else if (process.argv[2] === '--verify' && process.argv.length === 4) verify(process.argv[3])
  else throw Error('Use ios-provider.mjs or ios-provider.mjs --verify path/to/KeyTomo.app')
}
