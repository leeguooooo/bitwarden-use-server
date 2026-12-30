#!/usr/bin/env python3
"""Build private KeyTomo release assets in a clean staging directory."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
NODE = 'v24.24.0'
# https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
DIGESTS = {
    'win-arm64': 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f',
    'win-x64': '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
    'darwin-arm64': 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14',
    'darwin-x64': '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272',
    'linux-arm64': 'b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8',
    'linux-x64': 'dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937',
}
FIXED = [
    'package.json', 'README.md', 'README.en.md', 'README.ja.md',
    'docs/auth.png', 'docs/detail.png', 'docs/mobile.png', 'docs/vault.png', 'SECURITY.md', 'CLOUD.md',
    'BACKUP.md', 'STORAGE.md', 'ANDROID.md', 'IOS.md', 'docs/cli-references.md', 'docs/AGENT.md', 'docs/PACKAGING.md', 'docs/verification.md', 'EXTENSION.md', 'MIGRATION.md', 'NATIVE.md', 'OFFLINE.md',
    'scripts/deploy.mjs', 'scripts/cloud-config.json', 'scripts/extension.mjs', 'scripts/safari-preview.py', 'scripts/recovery-inbox.mjs',
    'docs/feature-coverage.md', 'docs/sign-in-options.md', 'docs/account-recovery-design.md', 'docs/devices.md', 'docs/versions.md', 'docs/shares.md', 'docs/teams-api.md', 'docs/document-write.md', 'docs/team-cli.md', 'docs/team-tasks.md', 'docs/team-machines.md', 'docs/shelf.md', 'docs/team-audit.md', 'docs/team-policy.md',
    'worker/index.js', 'worker/schema.sql', 'ui/_headers', 'ui/index.html', 'ui/share.html', 'ui/team.html',
    'ui/style.css', 'cli/bwu.mjs', 'test/local.mjs', 'install.sh',
]
MODULE = re.compile(r'(?:cli/[a-zA-Z0-9_-]+\.mjs|worker/[a-zA-Z0-9_-]+\.js|'
                    r'ui/[a-zA-Z0-9_-]+\.(?:js|css|svg)|ui/icons/[a-zA-Z0-9_-]+\.png)')
EXCLUDE = re.compile(r'(^|[-_/])(secrets?|tokens?|config|credentials?|private|state|env|debug)([-_.]|$)', re.I)
LAUNCHER = b"""#!/bin/sh
set -eu
base=$(CDPATH= cd -P -- "$(dirname -- "$0")/.." && pwd)
exec "$base/runtime/node" "$base/cli/bwu.mjs" "$@"
"""


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as data:
        for chunk in iter(lambda: data.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def allowed(name):
    return name in FIXED or (MODULE.fullmatch(name) is not None and not EXCLUDE.search(name))


def copy_source(dest, revision, source=None):
    """Never stage a worktree wholesale, even when it contains ignored state."""
    if source:
        names = set(FIXED)
        for folder in ['cli', 'ui', 'ui/icons', 'worker']:
            names.update(p.relative_to(source).as_posix() for p in (source / folder).iterdir())
        for name in sorted(filter(allowed, names)):
            path = source / name
            if path.resolve() != path or not path.is_file():
                raise ValueError(f'Invalid source file: {name}')
            (dest / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, dest / name)
    else:
        command = ['git', '-C', str(ROOT), 'archive', '--format=tar', revision, '--',
                   'cli', 'worker', 'ui', *FIXED]
        with subprocess.Popen(command, stdout=subprocess.PIPE) as proc:
            with tarfile.open(fileobj=proc.stdout, mode='r|') as src:
                for entry in src:
                    if not allowed(entry.name):
                        continue
                    if not entry.isfile():
                        raise ValueError(f'Not a regular file: {entry.name}')
                    path = dest / entry.name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with src.extractfile(entry) as data, path.open('xb') as output:
                        shutil.copyfileobj(data, output)
            if proc.wait():
                raise RuntimeError('git archive failed')
    for name in FIXED:
        if not (dest / name).is_file():
            raise ValueError(f'Missing source file: {name}')
    (dest / 'bin').mkdir()


def runtime(target, dest, cache):
    prefix = f'node-{NODE}-{target}'
    windows = target.startswith('win-')
    archive = cache / (prefix + ('.zip' if windows else '.tar.gz'))
    if not archive.exists():
        with tempfile.NamedTemporaryFile(dir=cache) as tmp:
            subprocess.run(['curl', '-q', '-fsSL', '--proto', '=https', '--retry', '3',
                            '--max-time', '300', 'https://nodejs.org/dist/' + NODE + '/' + archive.name,
                            '-o', tmp.name], check=True)
            if digest(Path(tmp.name)) != DIGESTS[target]:
                raise ValueError('Node.js download checksum mismatch')
            os.link(tmp.name, archive)
    if digest(archive) != DIGESTS[target]:
        raise ValueError(f'Invalid runtime archive: {archive.name}')
    if windows:
        with zipfile.ZipFile(archive) as runtime_zip:
            for name in ['node.exe', 'LICENSE']:
                with runtime_zip.open(prefix + '/' + name) as binary, (dest / name).open('xb') as output:
                    shutil.copyfileobj(binary, output)
        return
    members = {prefix + '/bin/node': 'node', prefix + '/LICENSE': 'LICENSE'}
    with tarfile.open(archive, 'r|gz') as tar:
        for entry in tar:
            if entry.name in members:
                if not entry.isfile():
                    raise ValueError('Unsupported Node.js archive format')
                with tar.extractfile(entry) as src, (dest / members.pop(entry.name)).open('xb') as output:
                    shutil.copyfileobj(src, output)
    if members:
        raise ValueError('Missing Node.js executable or license')


def files(root):
    for path in sorted(root.rglob('*')):
        if path.is_symlink():
            raise ValueError(f'Unexpected symlink: {path}')
        if path.is_file():
            yield path, path.relative_to(root).as_posix()


def bundle(source, out, target=None):
    with out.open('xb') as raw, gzip.GzipFile(filename='', fileobj=raw, mode='wb',
                                               mtime=0, compresslevel=6) as gz:
        with tarfile.open(fileobj=gz, mode='w|', format=tarfile.USTAR_FORMAT) as tar:
            for path, name in files(source):
                if name.startswith('dist/') or name == 'install.sh':
                    continue
                if not target and name.startswith('runtime/'):
                    continue
                info = tarfile.TarInfo('keytomo/' + name)
                info.size = path.stat().st_size
                info.mode = 0o755 if name.startswith('bin/') or name == 'runtime/node' else 0o644
                with path.open('rb') as payload:
                    tar.addfile(info, payload)


def windows_bundle(source, out):
    launcher = (b'@echo off\r\nsetlocal DisableDelayedExpansion\r\n'
                b'"%~dp0runtime\\node.exe" "%~dp0cli\\bwu.mjs" %*\r\n'
                b'exit /b %errorlevel%\r\n')
    with zipfile.ZipFile(out, 'x', compression=zipfile.ZIP_DEFLATED) as package:
        for path, name in files(source):
            if name.startswith(('bin/', 'dist/')) or name == 'install.sh':
                continue
            package.write(path, 'keytomo/' + name)
        for cmd in ('keytomo', 'bwu', 'keytuft'):
            package.writestr('keytomo/' + cmd + '.cmd', launcher)


def extension(source, out, version, firefox=False):
    subprocess.run(['node', 'scripts/extension.mjs', *(['--firefox'] if firefox else [])], cwd=source, check=True)
    dist = source / ('dist/firefox' if firefox else 'dist/extension')
    manifest = json.loads((dist / 'manifest.json').read_text())
    manifest['version'] = version[1:].split('-')[0]
    if not firefox:
        manifest['version_name'] = version[1:]
    (dist / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    with zipfile.ZipFile(out, 'x') as archive:
        for path, name in files(dist):
            entry = zipfile.ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)


def checksums(out):
    lines = []
    for file in sorted(out.iterdir()):
        line = f'{digest(file)}  {file.name}\n'
        lines.append(line)
        (out / (file.name + '.sha256')).write_text(line)
    (out / 'SHA256SUMS').write_text(''.join(lines))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--version', required=True)
    parser.add_argument('--target', action='append', choices=list(DIGESTS))
    parser.add_argument('--source-dir', type=Path)
    parser.add_argument('--revision')
    parser.add_argument('--out', type=Path, default=ROOT / 'dist/release')
    parser.add_argument('--cache', type=Path, default=ROOT / '.local/node-cache')
    args = parser.parse_args()
    if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9]+(?:\.[a-z0-9]+)*)?', args.version):
        parser.error('expected a release tag such as v0.1.0-preview.1')
    numbers = args.version[1:].split('-')[0].split('.')
    if any(str(int(n)) != n or int(n) > 65535 for n in numbers) or not any(map(int, numbers)):
        parser.error('version must be a valid extension version')
    if args.source_dir and not args.revision:
        parser.error('--source-dir requires --revision')
    revision = args.revision or subprocess.check_output(
        ['git', '-C', str(ROOT), 'rev-parse', 'HEAD'], text=True).strip()
    if not re.fullmatch('[0-9a-f]{40}', revision):
        parser.error('expected a full commit SHA')
    if args.out.exists():
        parser.error('output exists, use --out with a new directory')
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.cache.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.out.parent) as tmp:
        src, out = Path(tmp) / 'src', Path(tmp) / 'out'
        src.mkdir()
        out.mkdir()
        copy_source(src, revision, args.source_dir.resolve() if args.source_dir else None)
        shutil.copyfile(src / 'install.sh', out / 'install.sh')
        extension(src, out / 'keytomo-extension.zip', args.version)
        extension(src, out / 'keytomo-firefox-unsigned.zip', args.version, firefox=True)
        (src / 'RELEASE').write_text(f'{args.version}\n{revision}\n')
        for name in ('keytomo', 'bwu', 'keytuft'):
            (src / 'bin' / name).write_bytes(LAUNCHER.replace(b'"$base/runtime/node"', b'node'))
        bundle(src, out / 'keytomo-server.tar.gz')
        for name in ('keytomo', 'bwu', 'keytuft'):
            (src / 'bin' / name).write_bytes(LAUNCHER)
        for target in sorted(set(args.target or DIGESTS)):
            node = src / 'runtime'
            node.mkdir()
            runtime(target, node, args.cache)
            if target.startswith('win-'):
                windows_bundle(src, out / f'keytomo-{target}.zip')
            else:
                bundle(src, out / f'keytomo-{target}.tar.gz', target)
            shutil.rmtree(node)
        checksums(out)
        out.rename(args.out)
    print(args.out)


if __name__ == '__main__':
    main()
