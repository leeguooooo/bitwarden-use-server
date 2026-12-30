"""Check final CLI/server archives against the checkout before draft upload."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct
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


def check_extension(path, version, expected, firefox):
    with zipfile.ZipFile(path) as z:
        manifest = json.loads(z.read('manifest.json'))
        require(manifest['version'] == version[1:].split('-')[0], path.name)
        require(manifest.get('manifest_version') == 3 and manifest['permissions'] == ['activeTab', 'scripting'], path.name)
        require(not any(manifest.get(k) for k in ['host_permissions', 'optional_host_permissions', 'optional_permissions', 'content_scripts']), path.name)
        require(('browser_specific_settings' in manifest) == firefox, path.name)
        names = set(z.namelist())
        require(len(names) == len(z.namelist()) and {'index.html','app.js','extension.js','onepux.js','import-documents.js'} <= names, path.name)
        for name in names:
            content = z.read(name)
            if name == 'manifest.json' or re.fullmatch(r'_locales/(en|zh_CN|zh_TW|ja)/messages.json', name):
                continue
            require(expected.get('ui/' + name) == hashlib.sha256(content).hexdigest(), name)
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
