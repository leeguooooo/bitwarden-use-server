"""Build the Safari container in a clean, disposable macOS runner without signing."""
from pathlib import Path
import json
import plistlib
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
if len(sys.argv) != 2 or sys.argv[1] not in ('macos', 'ios'):
    raise SystemExit('Expected macos or ios')
target = sys.argv[1]
sdk = 'macosx' if target == 'macos' else 'iphonesimulator'
app_id = 'com.leeguooooo.keytomo.safari.KeyTomo'
source = root / 'dist' / 'safari'


def run(*args):
    subprocess.run(args, cwd=root, check=True)


def one(paths):
    result, = paths
    return result


if source.exists() or source.is_symlink():
    raise SystemExit('Build in a clean checkout. dist/safari already exists.')
run('node', 'scripts/extension.mjs', '--safari')
with tempfile.TemporaryDirectory(prefix='kt-safari-') as temp:
    base = Path(temp)
    products = base / 'products'
    tool = 'safari-web-extension-packager'
    if subprocess.run(['xcrun', '--find', tool], capture_output=True).returncode:
        tool = 'safari-web-extension-converter'  # Xcode 16
    run('xcrun', tool, source, '--app-name', 'KeyTomo',
        '--bundle-identifier', app_id, '--project-location', base, '--swift',
        '--copy-resources', '--no-open', '--no-prompt', '--' + target + '-only')
    project = one(base.rglob('*.xcodeproj'))
    run('xcodebuild', '-project', project, '-configuration', 'Release', '-target', 'KeyTomo',
        '-sdk', sdk, '-jobs', '2', 'CODE_SIGNING_ALLOWED=NO', 'CODE_SIGNING_REQUIRED=NO',
        'SYMROOT=' + str(products), 'OBJROOT=' + str(base/'objects'), 'build')
    app = one(products.glob('*/*.app'))
    contents = app / 'Contents' if target == 'macos' else app
    assert plistlib.loads((contents / 'Info.plist').read_bytes())['CFBundleIdentifier'] == app_id
    extension = one((contents / 'PlugIns').glob('*.appex'))
    ext = extension / 'Contents' if target == 'macos' else extension
    info = plistlib.loads((ext / 'Info.plist').read_bytes())
    assert info['CFBundleIdentifier'] == app_id + '.Extension', info['CFBundleIdentifier']
    assert info['NSExtension']['NSExtensionPointIdentifier'] == 'com.apple.Safari.web-extension'
    resources = one(ext.rglob('manifest.json')).parent
    manifest = json.loads((resources / 'manifest.json').read_text())
    assert manifest == json.loads((source / 'manifest.json').read_text())
    assert manifest['permissions'] == ['activeTab', 'scripting']
    assert not any(k in manifest for k in ['host_permissions', 'background', 'content_scripts'])
    for path in source.rglob('*'):
        if path.is_file():
            relative = path.relative_to(source)
            assert (resources / relative).read_bytes() == path.read_bytes(), relative
    print('Verified Safari web extension, permissions and embedded resources for', target)
