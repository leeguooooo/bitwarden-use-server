"""Check final CLI/server archives against the checkout before draft upload."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import tempfile
import sys
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import package as packaging  # noqa: E402


def require(ok, message):
    if not ok:
        raise ValueError(message)


def architecture(header, target):
    system, arch = target.split('-')
    if system == 'linux':
        require(header.startswith(b'\x7fELF\x02\x01'), target)
        actual = struct.unpack_from('<H', header, 18)[0]
        expected = {'arm64': 183, 'x64': 62}
    elif system == 'darwin':
        require(header.startswith(b'\xcf\xfa\xed\xfe'), target)
        actual = struct.unpack_from('<I', header, 4)[0]
        expected = {'arm64': 0x0100000c, 'x64': 0x01000007}
    else:
        require(system == 'win' and header.startswith(b'MZ'), target)
        offset = struct.unpack_from('<I', header, 60)[0]
        require(header[offset:offset + 4] == b'PE\0\0', target)
        actual = struct.unpack_from('<H', header, offset + 4)[0]
        expected = {'arm64': 0xaa64, 'x64': 0x8664}
    require(actual == expected[arch], 'Incorrect executable architecture: ' + target)


def payload(stream, name, target):
    header = stream.read(8192)
    if name in ('runtime/node', 'runtime/node.exe'):
        architecture(header, target)
    if name.endswith('.cmd'):
        require(header.startswith(b'@echo off\r\n') and b'\n' not in header.replace(b'\r\n', b''), name)
        require(b'%~dp0runtime\\node.exe' in header and b'%~dp0cli\\bwu.mjs' in header, name)
    digest = hashlib.sha256(header)
    while block := stream.read(1024 * 1024):
        digest.update(block)
    return digest.hexdigest()


def check_archive(path, target, expected):
    windows = target.startswith('win-')
    names = set(expected)
    for alias in ('keytomo', 'bwu', 'keytuft'):
        names.add(alias + '.cmd' if windows else 'bin/' + alias)
    if target != 'server':
        names.update(['runtime/LICENSE', 'runtime/node.exe' if windows else 'runtime/node'])
    seen = {}
    def accept(member, stream):
        name = member.removeprefix('keytomo/')
        require(member == 'keytomo/' + name and name in names and name not in seen, 'Unexpected member: ' + member)
        seen[name] = payload(stream, name, target)
        if name in expected:
            require(seen[name] == expected[name], 'Checkout mismatch: ' + name)
        elif name.startswith('bin/'):
            wrapper = packaging.LAUNCHER
            if target == 'server':
                wrapper = wrapper.replace(b'"$base/runtime/node"', b'node')
            require(seen[name] == hashlib.sha256(wrapper).hexdigest(), name)
    if windows:
        with zipfile.ZipFile(path) as z:
            for info in z.infolist():
                # zipfile.writestr creates the three launchers without the
                # Unix file-type bits. ZipFile.write preserves regular-file bits.
                kind = (info.external_attr >> 16) & 0o170000
                launcher = info.filename in ('keytomo/keytomo.cmd', 'keytomo/bwu.cmd', 'keytomo/keytuft.cmd')
                require(kind == 0o100000 or (kind == 0 and launcher and not info.is_dir()), info.filename)
                with z.open(info) as source:
                    accept(info.filename, source)
    else:
        with tarfile.open(path, 'r|gz') as tar:
            for info in tar:
                executable = info.name.startswith('keytomo/bin/') or info.name == 'keytomo/runtime/node'
                require(info.isfile() and info.mode == (0o755 if executable else 0o644), info.name)
                with tar.extractfile(info) as source:
                    accept(info.name, source)
    require(names == set(seen), 'Missing members: ' + str(sorted(names - set(seen))))
    print(target, 'verified')


def extension_inventory(version, expected, firefox):
    """Recreate the file list and generated metadata independently of dist/."""
    with tempfile.TemporaryDirectory() as work:
        stage = Path(work)
        # The builder copies these files verbatim. Empty placeholders keep
        # the checkout read-only and avoid copying an entire vault client.
        for name in expected:
            if name.startswith('ui/') and packaging.allowed(name):
                (stage / name).parent.mkdir(parents=True, exist_ok=True)
                (stage / name).touch()
        subprocess.run(['node', str(ROOT / 'scripts/extension.mjs'), *(['--firefox'] if firefox else [])],
                       cwd=stage, check=True)
        dist = stage / 'dist' / ('firefox' if firefox else 'extension')
        manifest = json.loads((dist / 'manifest.json').read_text())
        allowed = {'manifest_version', 'name', 'description', 'homepage_url', 'default_locale', 'icons',
                   'version', 'content_security_policy', 'action', 'permissions', 'commands',
                   'browser_specific_settings' if firefox else 'minimum_chrome_version'}
        require(set(manifest) == allowed, 'Unexpected manifest fields')
        require(manifest['manifest_version'] == 3 and manifest['permissions'] == ['activeTab', 'scripting'],
                'Unexpected extension permissions')
        require(manifest['action']['default_popup'] == 'index.html', 'Unexpected extension popup')
        manifest['version'] = version[1:].split('-')[0]
        if not firefox:
            manifest['version_name'] = version[1:]
        locales = {f'_locales/{lang}/messages.json' for lang in ('en', 'zh_CN', 'zh_TW', 'ja')}
        inventory = {}
        for path, name in packaging.files(dist):
            if name == 'manifest.json':
                data = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode()
                inventory[name] = hashlib.sha256(data).hexdigest()
            elif name in locales:
                inventory[name] = packaging.digest(path)
            else:
                require('ui/' + name in expected, 'Unexpected extension source')
                inventory[name] = expected['ui/' + name]
        require(locales | {'index.html', 'app.js', 'extension.js', 'onepux.js', 'import-documents.js',
                           'review.js', 'sites.js', 'messages.js'} <= inventory.keys(), 'Incomplete extension source')
        return inventory


def check_extension(path, version, expected, firefox):
    inventory = extension_inventory(version, expected, firefox)
    with zipfile.ZipFile(path) as z:
        members = z.infolist()
        require(len(members) == len(inventory) and set(z.namelist()) == inventory.keys(), path.name)
        for entry in members:
            require(entry.orig_filename == entry.filename and entry.create_system == 3 and
                    entry.external_attr >> 16 == 0o100644, 'Unexpected extension member type')
            with z.open(entry) as data:
                require(hashlib.file_digest(data, 'sha256').hexdigest() == inventory[entry.filename], entry.filename)
    print(path.name, 'verified')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--version', required=True)
    parser.add_argument('--revision', required=True)
    parser.add_argument('--out', type=Path, default=ROOT / 'dist/release')
    args = parser.parse_args()
    require(re.fullmatch('[0-9a-f]{40}',args.revision), 'Invalid revision')
    names = set(packaging.FIXED) - {'install.sh'}
    for folder in ('ui', 'ui/icons', 'worker', 'cli'):
        names.update(rel for p in (ROOT / folder).iterdir()
                     if packaging.allowed(rel := p.relative_to(ROOT).as_posix()))
    required = {name: packaging.digest(ROOT / name) for name in names}
    required['RELEASE'] = hashlib.sha256((args.version + '\n' + args.revision + '\n').encode()).hexdigest()
    artifacts = {'keytomo-server.tar.gz': 'server'}
    for target in packaging.DIGESTS:
        suffix = '.zip' if target.startswith('win-') else '.tar.gz'
        artifacts['keytomo-' + target + suffix] = target
    files = set(artifacts) | {'keytomo-extension.zip', 'keytomo-firefox-unsigned.zip','install.sh'}
    require({p.name for p in args.out.iterdir()} == files | {f+'.sha256' for f in files} | {'SHA256SUMS'}, 'Unexpected asset set')
    require((ROOT / 'install.sh').read_bytes() == (args.out / 'install.sh').read_bytes(), 'Installer mismatch')
    sums = ''
    for name in sorted(files):
        file = args.out / name
        line = f'{packaging.digest(file)}  {name}\n'
        require((args.out / (name+'.sha256')).read_bytes() == line.encode(), name)
        sums += line
        if name in artifacts:
            check_archive(file, artifacts[name], required)
        elif name.endswith('.zip'):
            check_extension(file, args.version, required, 'firefox' in name)
    require((args.out / 'SHA256SUMS').read_bytes() == sums.encode(), 'Incorrect checksum manifest')


if __name__ == '__main__':
    main()
