"""Offline checks. No personal HOME, cloud login, network request or real key material."""
from pathlib import Path
import hashlib
import json
import os
import platform
import re
import runpy
import io
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / 'scripts'))
import package as packaging  # noqa: E402


class PackagingTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name).resolve()

    def test_source_boundary(self):
        for name in ['.local/cloud/x/secrets.json', '.env', '.git/config', 'dist/extension/index.html',
                     'ui/state.js', 'worker/credentials.js', 'ui/icons/key.pem', 'cli/private-key.mjs',
                     'ui/../secret.js', 'ui/.hidden', 'scripts/wrangler.toml', 'worker/db.sql']:
            self.assertFalse(packaging.allowed(name), name)
        for name in ['ui/i18n.js', 'cli/bwu.mjs', 'ui/icons/32x32.png', 'worker/schema.sql',
                     'scripts/deploy.mjs', 'scripts/cloud-config.json', 'scripts/safari-preview.py', 'scripts/recovery-inbox.mjs']:
            self.assertTrue(packaging.allowed(name), name)
        packaging.copy_source(self.work, '0' * 40, ROOT)
        self.assertTrue((self.work / 'ui/index.html').is_file())
        self.assertFalse((self.work / '.local').exists())
        (self.work / 'cli/leak.mjs').symlink_to(self.work / 'ui/index.html')
        with self.assertRaises(ValueError):
            packaging.copy_source(self.work / 'dest', '0' * 40, self.work)

    def test_staged_cli_and_offline_imports(self):
        src = self.work / 'checkout'
        packaging.copy_source(src, '0' * 40, ROOT)
        env = {'HOME':str(self.work), 'PATH':os.environ['PATH'], 'KEYTOMO_LANG':'en'}
        graph = ROOT / 'test/client-graph.mjs'
        subprocess.run(['node','--experimental-vm-modules',graph,'web',src/'ui'],
                       cwd=src,env=env,check=True,capture_output=True)
        command = ['node','cli/bwu.mjs','--lang','en','help']
        help_text = subprocess.check_output(command,cwd=src,env=env)
        self.assertIn(b'versions restore',help_text)
        self.assertIn(b'--with-folder',help_text)
        worker = src / 'ui/sw.js'
        worker.write_text(worker.read_text().replace("  '/personal-access.js',",""))
        missing_cache = subprocess.run(['node','--experimental-vm-modules',graph,'web',src/'ui'],
                                       cwd=src,env=env,capture_output=True)
        self.assertNotEqual(missing_cache.returncode,0)
        self.assertIn(b'web does not provide personal-access.js',missing_cache.stderr)
        (src / 'ui/personal-access.js').unlink()
        failed = subprocess.run(command,cwd=src,env=env,capture_output=True)
        self.assertNotEqual(failed.returncode,0)
        self.assertIn(b'personal-access.js',failed.stderr)

    def test_localized_guides(self):
        packaging.copy_source(self.work, '0' * 40, ROOT)
        self.assertEqual([p.name for p in self.work.rglob('*.md')], ['LICENSE-SHIKIGAMI.md'])
        self.assertIn('PolyForm Strict License 1.0.0', (self.work / 'LICENSE').read_text())
        guides = ['README.md', 'README.zh-CN.md', 'README.ja.md']
        for guide in guides:
            text = (ROOT / guide).read_text()
            links = re.findall(r'(?:\]\(|(?:href|src)=")([^")#]+)', text)
            for path in links:
                if not path.startswith('https://'):
                    self.assertTrue((ROOT / path).is_file(), f'{guide} links to missing {path}')
            for other in guides:
                if other != guide:
                    self.assertIn(other, links)
        for path, lang in [('docs/PACKAGING.md', 'zh-CN'), ('README.md', 'en'), ('README.zh-CN.md', 'zh-CN'), ('README.ja.md', 'ja')]:
            guide = (ROOT / path).read_text()
            command, = [block for block in re.findall(r'```sh\n(.*?)```', guide, re.S)
                        if 'install.sh' in block]
            self.assertIn(f'--lang {lang} setup', command)
            self.assertIn('https://github.com/leeguooooo/keytomo/releases/', command)
            self.assertIn('brew install leeguooooo/tap/keytomo\n', guide)
            subprocess.run(['sh', '-n'], input=command, text=True, check=True)

    def test_windows_launchers(self):
        src = self.work / 'src'
        src.mkdir()
        for name in ['runtime/node.exe', 'dist/manifest.json', 'bin/bwu', 'cli/bwu.mjs']:
            path = src / name
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(b'fixture')
        package = self.work / 'windows.zip'
        packaging.windows_bundle(src, package)
        with zipfile.ZipFile(package) as archive:
            self.assertEqual(len(archive.namelist()), 5)
            for cmd in ('keytomo', 'keytuft', 'bwu'):
                content = archive.read('keytomo/' + cmd + '.cmd')
                self.assertIn(b'@echo off\r\n', content)
                self.assertNotIn(b'\n', content.replace(b'\r\n', b''))
                self.assertIn(b'%~dp0runtime\\node.exe', content)

    def test_release_architecture_and_launcher_guards(self):
        checks = runpy.run_path(str(ROOT / 'test/release-assets.py'))
        for header, platform, arch, other in [
            (b'\x7fELF\x02\x01' + bytes(12) + struct.pack('<H', 183), 'linux', 'arm64', 'x64'),
            (b'\xcf\xfa\xed\xfe' + struct.pack('<I', 0x01000007), 'darwin', 'x64', 'arm64'),
            (b'MZ' + bytes(58) + struct.pack('<I', 64) + b'PE\0\0' + struct.pack('<H', 0x8664),
             'win', 'x64', 'arm64'),
        ]:
            checks['architecture'](header, platform + '-' + arch)
            with self.assertRaises(ValueError):
                checks['architecture'](header, platform + '-' + other)
        launcher = b'@echo off\r\n"%~dp0runtime\\node.exe" "%~dp0cli\\bwu.mjs" %*\r\n'
        checks['payload'](io.BytesIO(launcher), 'keytomo.cmd', 'win-x64')
        with self.assertRaises(ValueError):
            checks['payload'](io.BytesIO(launcher.replace(b'\r\n', b'\n')), 'keytomo.cmd', 'win-x64')

    def test_extension_release_inventory(self):
        check = runpy.run_path(str(ROOT / 'test/release-assets.py'))['check_extension']
        version = 'v1.2.3-preview.4'
        src = self.work / 'checkout'
        packaging.copy_source(src, '0' * 40, ROOT)
        expected = {name: packaging.digest(path) for path, name in packaging.files(src)}
        for firefox in (False, True):
            valid = self.work / ('firefox.zip' if firefox else 'chrome.zip')
            packaging.extension(src, valid, version, firefox)
            check(valid, version, expected, firefox)
            with zipfile.ZipFile(valid) as archive:
                members = {name: archive.read(name) for name in archive.namelist()}
            manifest = json.loads(members['manifest.json'])
            for name, change in [
                ('review.js', None),
                ('_locales/ja/messages.json', None),
                ('_locales/zh_TW/messages.json', b'{}'),
                ('manifest.json', json.dumps({**manifest, 'permissions': ['activeTab', 'scripting', 'tabs']}).encode()),
                ('manifest.json', json.dumps({**manifest, 'background': {'service_worker': 'app.js'}}).encode()),
                ('manifest.json', json.dumps({**manifest, 'content_security_policy': {}}).encode()),
                ('sites.js', b'// replaced'),
                ('extension.js', 'symlink'),
                ('unlisted.js', b'// extra'),
            ]:
                invalid = self.work / 'changed.zip'
                altered = {**members, name: change}
                with zipfile.ZipFile(invalid, 'w') as archive:
                    for key, content in altered.items():
                        if content is None:
                            continue
                        info = zipfile.ZipInfo(key)
                        info.create_system = 3
                        info.external_attr = (0o120777 if content == 'symlink' else 0o100644) << 16
                        archive.writestr(info, members[key] if content == 'symlink' else content)
                with self.subTest(browser=valid.name, member=name), self.assertRaises(ValueError):
                    check(invalid, version, expected, firefox)

    def test_release_windows_file_kinds(self):
        check = runpy.run_path(str(ROOT / 'test/release-assets.py'))['check_archive']
        src = self.work / 'payload'
        runtime = src / 'runtime'
        runtime.mkdir(parents=True)
        (runtime / 'LICENSE').write_bytes(b'fixture')
        (runtime / 'node.exe').write_bytes(b'MZ' + bytes(58) + struct.pack('<I', 64) +
                                            b'PE\0\0' + struct.pack('<H', 0x8664))
        valid = self.work / 'ok.zip'
        packaging.windows_bundle(src, valid)
        check(valid, 'win-x64', {})
        invalid = self.work / 'bad.zip'
        with zipfile.ZipFile(valid) as original, zipfile.ZipFile(invalid, 'w') as bad:
            for info in original.infolist():
                content = original.read(info)
                if info.filename == 'keytomo/bwu.cmd':
                    info.external_attr = 0o120777 << 16
                bad.writestr(info, content)
        with self.assertRaisesRegex(ValueError, 'bwu[.]cmd'):
            check(invalid, 'win-x64', {})

    def test_bad_node_checksum(self):
        target='linux-x64'
        (self.work / f'node-{packaging.NODE}-{target}.tar.gz').write_bytes(b'wrong')
        with self.assertRaisesRegex(ValueError, 'Invalid runtime'):
            packaging.runtime(target, self.work, self.work)

    def test_installer_integrity_and_upgrade(self):
        # Stub only tar extraction, allowing tests on a laptop without building binaries.
        fake = self.work / 'fake'
        fake.mkdir()
        tar = fake / 'tar'
        tar.write_text("""#!/bin/sh
set -eu
cd "$4"
mkdir -p keytomo/bin keytomo/runtime keytomo/worker keytomo/ui
printf '#!/bin/sh\\necho help\\n' > keytomo/bin/keytomo
touch keytomo/runtime/node
chmod +x keytomo/bin/keytomo keytomo/runtime/node
echo v0.1.0-preview.1 > keytomo/RELEASE
""")
        tar.chmod(0o700)
        home = self.work / 'home with spaces'
        env = dict(HOME=str(home), PATH=str(fake)+os.pathsep+os.environ['PATH'],
                   KEYTOMO_ASSET_DIR=str(self.work))
        machine = {'x86_64':'x64', 'aarch64':'arm64'}.get(platform.machine(), platform.machine())
        archive = self.work / f'keytomo-{platform.system().lower()}-{machine}.tar.gz'
        archive.write_bytes(b'fixture')
        sums = self.work / (archive.name + '.sha256')
        line = hashlib.sha256(archive.read_bytes()).hexdigest() + '  ' + archive.name + '\n'

        def install(ok=True):
            p = subprocess.run(['sh', str(ROOT / 'install.sh'), 'v0.1.0-preview.1'], env=env,
                               text=True, capture_output=True)
            self.assertEqual(p.returncode == 0, ok, p.stderr)

        sums.write_text(line + line)
        install(False)
        root = home / '.local/share/keytomo'
        self.assertFalse((root / 'current').exists())
        sums.write_text(line)
        install()
        previous = (root / 'current').resolve()
        state = previous / '.local/cloud'
        state.mkdir()
        (state / 'test').write_text('preserved')
        install()
        active = (root / 'current').resolve()
        self.assertNotEqual(previous, active)
        self.assertEqual((active / '.local/cloud/test').read_text(), 'preserved')
        self.assertEqual((root / 'ui').resolve(), active / 'ui')
        self.assertEqual(subprocess.check_output([home / '.local/bin/keytomo', 'help'], env=env),
                         b'help\n')
        archive.write_bytes(b'corrupted')
        install(False)
        self.assertEqual(active, (root / 'current').resolve())


if __name__ == '__main__':
    unittest.main()
