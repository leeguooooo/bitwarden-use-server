// Run in a clean checkout on a build host. Only the specified commit enters the package.
import { installAndroidProvider } from './android-provider.mjs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  globSync,
  lstatSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function single(list, name) {
  if (list.length !== 1) throw Error('Expected exactly one ' + name + ', found ' + list.length)
  return list[0]
}
function replaceOnce(value, marker, replacement) {
  if (value.split(marker).length !== 2) throw Error('Unexpected Tauri template: ' + marker)
  return value.replace(marker, replacement)
}
export function protectAndroid(project) {
  const base = join(project, 'app/src/main')
  const activity = single(globSync('**/MainActivity.kt', { cwd: base }), 'MainActivity.kt')
  const manifest = join(base, 'AndroidManifest.xml')
  const source = join(base, activity)
  const xml = replaceOnce(
    readFileSync(manifest, 'utf8'),
    '<application\n',
    '<application\n        android:allowBackup="false"\n',
  )
  const secure = replaceOnce(
    xml,
    'android:usesCleartextTraffic="${usesCleartextTraffic}"',
    'android:usesCleartextTraffic="false"',
  )
  const kotlin = replaceOnce(
    readFileSync(source, 'utf8'),
    'super.onCreate(savedInstanceState)',
    'window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)\n    super.onCreate(savedInstanceState)',
  )
  writeFileSync(manifest, secure)
  writeFileSync(source, kotlin)
}

// The App Store icon must be opaque. Preserve the rounded artwork on other platforms.
export function installIosIcon(root) {
  const generated = join(root, 'src-tauri/gen/apple')
  const target = single(globSync('**/AppIcon.appiconset', { cwd: generated }), 'iOS AppIcon set')
  const source = join(root, 'src-tauri/ios-assets/AppIcon.appiconset')
  for (const file of ['Contents.json', 'AppIcon.png'])
    copyFileSync(join(source, file), join(generated, target, file))
}

export function verifyStoreIcon(assets) {
  const icons = assets.filter((a) => a.Name === 'AppIcon' && a.PixelWidth === 1024)
  if (!icons.length || icons.some((icon) => icon.Opaque !== true))
    throw Error('Expected an opaque 1024px App Store icon')
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const targets = {
  macos: 'aarch64-apple-darwin',
  ios: 'aarch64-apple-ios-sim',
  'ios-device': 'aarch64-apple-ios',
  android: 'aarch64-linux-android',
}
async function fileDigest(path) {
  const hash=createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

// Write the binary last. A killed build may leave metadata that only the
// exact same artifact can resume. Never unlink or overwrite a prior build.
export async function storeNativeArtifact(file, destination, revision) {
  const name=basename(file)
  if (!/^[0-9a-f]{40}$/.test(revision) || !/^KeyTomo-[A-Za-z0-9.-]+-unsigned[.](apk|ipa|aab|tar[.]gz)$/.test(name))
    throw Error('Invalid native release identity')
  const input=lstatSync(file)
  if (!input.isFile() || !input.size) throw Error('Expected a nonempty native artifact')
  mkdirSync(destination,{recursive:true})
  if (!lstatSync(destination).isDirectory()) throw Error('Invalid native release directory')
  const stage=mkdtempSync(join(destination,'.pending-'))
  try {
    const staged=join(stage,name)
    copyFileSync(file,staged)
    const digest=await fileDigest(staged)
    if (lstatSync(staged).size!==input.size || digest!==await fileDigest(file))
      throw Error('Native artifact changed while staging')
    writeFileSync(join(stage,'revision.txt'),revision+'\n')
    writeFileSync(staged+'.sha256',digest+'  '+name+'\n')
    const names=['revision.txt',name+'.sha256',name]
    async function present(member) {
      const path=join(destination,member)
      const info=lstatSync(path,{throwIfNoEntry:false})
      if (!info) return false
      if (!info.isFile() || info.size!==lstatSync(join(stage,member)).size ||
          (member===name ? (await fileDigest(path))!==digest :
            !readFileSync(path).equals(readFileSync(join(stage,member)))))
        throw Error('Refusing to replace existing native output: '+member)
      return true
    }
    const existing=new Set()
    for(const member of names) if(await present(member)) existing.add(member)
    for(const member of names) {
      if(existing.has(member)) continue
      try { linkSync(join(stage,member),join(destination,member)) }
      catch(error) {
        if(error.code!=='EEXIST' || !(await present(member))) throw error
      }
    }
    return join(destination,name)
  } finally {
    rmSync(stage,{recursive:true,force:true})
  }
}

export async function pack(platform) {
  if (!Object.hasOwn(targets, platform)) throw Error('Choose macos, ios, ios-device or android')
  const bundle = platform === 'android' && process.env.KEYTOMO_ANDROID_BUNDLE === '1'
  const device = platform === 'ios-device'
  const ios = platform === 'ios' || device
  const rev = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const dirty = execFileSync(
    'git',
    [
      'status',
      '--porcelain',
      '--',
      'ui',
      'package.json',
      'src-tauri',
      'scripts/native-package.mjs',
      'scripts/android-provider.mjs',
      'scripts/android-version.py',
      ...(device ? ['scripts/ios-sdk.py'] : []),
      'scripts/ios-provider.mjs',
    ],
    { cwd: root, encoding: 'utf8' },
  )
  if (dirty) throw Error('Commit all native input changes before packaging')
  const tmp = mkdtempSync(join(tmpdir(), 'keytomo-'))
  const env = {
    ...process.env,
    CARGO_BUILD_JOBS: '1',
    CI: 'true',
    GRADLE_USER_HOME: join(tmp, '.gradle'),
    ANDROID_USER_HOME: join(tmp, '.android'),
    GRADLE_OPTS: '-Dorg.gradle.daemon=false -Dorg.gradle.workers.max=1',
  }
  for (const k of Object.keys(env)) {
    if (/^(APPLE_|TAURI_SIGNING_|ANDROID_KEY|KEYSTORE_|CARGO_TARGET_DIR$)/.test(k)) delete env[k]
  }
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: tmp, env, stdio: 'inherit' })
  const tauri = (...args) => run('npm', 'run', 'tauri', '--', ...args)
  try {
    run(
      'git',
      '-C',
      root,
      'archive',
      '--format=tar',
      '-o',
      join(tmp, 'inputs.tar'),
      rev,
      'package.json',
      'scripts/android-version.py',
      ...(device ? ['scripts/ios-sdk.py'] : []),
      'scripts/ios-provider.mjs',
      'src-tauri',
      'ui',
    )
    run('tar', 'xf', 'inputs.tar')
    const config = JSON.parse(readFileSync(join(tmp, 'src-tauri/tauri.conf.json')))
    const version = platform === 'android'
      ? JSON.parse(readFileSync(join(tmp,'src-tauri/tauri.android.conf.json'))).version
      : config.version
    if (!/^\d+\.\d+\.\d+([.-][A-Za-z0-9.-]+)?$/.test(version)) throw Error('Unsupported version')
    if (platform === 'android') {
      run('python3','-B','scripts/android-version.py')
      if (bundle && !env.KEYTOMO_BUNDLETOOL_JAR) throw Error('Set KEYTOMO_BUNDLETOOL_JAR for AAB verification')
      if (bundle) env.KEYTOMO_BUNDLETOOL_JAR = resolve(env.KEYTOMO_BUNDLETOOL_JAR)
    }
    const lock = join(tmp, 'src-tauri/Cargo.lock')
    const original = readFileSync(lock)
    const destination = join(root, 'dist', 'native', platform, rev)
    const name = 'KeyTomo-' + version + '-' + targets[platform] + '-unsigned'
    run(
      'cargo',
      'metadata',
      '--locked',
      '--no-deps',
      '--format-version',
      '1',
      '--manifest-path',
      'src-tauri/Cargo.toml',
    )
    if (platform === 'android' && !(env.NDK_HOME && env.ANDROID_HOME && env.JAVA_HOME))
      throw Error('Set JAVA_HOME, ANDROID_HOME and NDK_HOME')
    if (platform !== 'macos') tauri(ios ? 'ios' : platform, 'init', '--ci', '--skip-targets-install')
    tauri('icon', 'ui/mark.svg')
    if (ios) installIosIcon(tmp)
    let file
    if (platform === 'android') {
      protectAndroid(join(tmp, 'src-tauri/gen/android'))
      installAndroidProvider(
        join(tmp, 'src-tauri/gen/android'),
        join(tmp, 'src-tauri/android-provider'),
        join(tmp, 'ui'),
      )
      tauri('android', 'build', '--ci', '--target', 'aarch64', bundle ? '--aab' : '--apk')
      const output = bundle ? 'bundle/**/*.aab' : 'apk/**/*-unsigned.apk'
      const artifact = single(
        globSync('src-tauri/gen/android/app/build/outputs/' + output, { cwd: tmp }),
        bundle ? 'release AAB' : 'unsigned release APK',
      )
      file = join(tmp, name + (bundle ? '.aab' : '.apk'))
      copyFileSync(join(tmp, artifact), file)
      run('unzip', '-tq', file)
      run('python3','-B','scripts/android-version.py',file)
    } else {
      let app
      if (ios) {
        if (env.KEYTOMO_IOS_AUTOFILL === '1') run('node', 'scripts/ios-provider.mjs')
        tauri('ios', 'build', '--ci', '--target', device ? 'aarch64' : 'aarch64-sim', '--no-sign')
        const apple = join(tmp, 'src-tauri/gen/apple/build')
        if (device) {
          const ipa = join(apple, 'arm64', 'KeyTomo.ipa')
          run('unzip', '-tq', ipa)
          run('ditto', '-x', '-k', ipa, join(tmp, 'device'))
          app = join(tmp, 'device', 'Payload', 'KeyTomo.app')
          file = join(tmp, name + '.ipa')
          copyFileSync(ipa, file)
        } else {
          app = join(apple, 'arm64-sim', 'KeyTomo.app')
        }
        if (device) run('python3', '-B', 'scripts/ios-sdk.py', app)
        if (env.KEYTOMO_IOS_AUTOFILL === '1') run('node', 'scripts/ios-provider.mjs', '--verify', app)
      } else {
        tauri('build', '--ci', '--no-sign', '--bundles', 'app', '--target', targets.macos)
        app = join(tmp, 'src-tauri/target', targets.macos, 'release/bundle/macos/KeyTomo.app')
      }
      const plist = join(app, ios ? 'Info.plist' : 'Contents/Info.plist')
      run('plutil', '-lint', plist)
      const executable = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleExecutable', plist], {
        encoding: 'utf8',
      }).trim()
      if (!executable || basename(executable) !== executable) throw Error('Invalid app executable')
      run('lipo', join(app, ios ? '' : 'Contents/MacOS', executable), '-verify_arch', 'arm64')
      if (ios) {
        if (device) {
          const assets = execFileSync('xcrun', ['assetutil', '--info', join(app, 'Assets.car')], { encoding: 'utf8' })
          verifyStoreIcon(JSON.parse(assets))
          console.log('Verified opaque App Store icon')
        }
        const expected = device ? 'iphoneos' : 'iphonesimulator'
        const plists = [plist, ...globSync('PlugIns/*.appex/Info.plist', { cwd: app }).map(p => join(app, p))]
        for (const path of plists) {
          const actual = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :DTPlatformName', path], {
            encoding: 'utf8',
          }).trim()
          if (actual !== expected) throw Error('Unexpected Apple platform: ' + actual)
          console.log('Verified target:', actual, basename(dirname(path)))
        }
      }
      if (!device) {
        file = join(tmp, name + '.tar.gz')
        run('tar', 'czf', file, '-C', dirname(app), basename(app))
      }
    }
    if (!original.equals(readFileSync(lock))) throw Error('Build modified Cargo.lock')
    const artifact=await storeNativeArtifact(file,destination,rev)
    console.log('Unsigned development artifact:', artifact)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
if (import.meta.main) await pack(process.argv[2])
