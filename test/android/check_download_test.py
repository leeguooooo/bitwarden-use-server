import hashlib
from pathlib import Path
import tempfile
import unittest

from check_download import match_release


class DownloadTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.apk = self.root / 'KeyTomo-1.0.2-android-arm64-preview.apk'
        self.apk.write_bytes(b'synthetic')
        self.line = hashlib.sha256(self.apk.read_bytes()).hexdigest() + '  ' + self.apk.name + '\n'
        self.manifest = self.root / 'SHA256SUMS'
        self.manifest.write_text(self.line)

    def metadata(self):
        return dict(tagName='v1', assets=[
            dict(name=p.name, state='uploaded', digest='sha256:' + hashlib.sha256(p.read_bytes()).hexdigest())
            for p in (self.apk, self.manifest)])

    def test_exact_download(self):
        self.assertEqual(match_release(self.metadata(), 'v1', self.root), self.apk)

    def test_wrong_slot_or_duplicate(self):
        data = self.metadata()
        with self.assertRaises(ValueError):
            match_release(data, 'v2', self.root)
        data['assets'].append(data['assets'][0])
        with self.assertRaises(ValueError):
            match_release(data, 'v1', self.root)

    def test_checksum_must_name_only_the_selected_package_once(self):
        for text in (self.line * 2, self.line.replace('  ', '  ../'), '', '0' * 64 + self.line[64:]):
            self.manifest.write_text(text)
            with self.assertRaises(ValueError):
                match_release(self.metadata(), 'v1', self.root)

    def test_refuse_unexpected_second_apk(self):
        (self.root / 'KeyTomo-other.apk').write_bytes(b'unrelated')
        with self.assertRaises(ValueError):
            match_release(self.metadata(), 'v1', self.root)

    def test_changed_manifest(self):
        data = self.metadata()
        self.manifest.write_text(self.line + '\n')
        with self.assertRaises(ValueError):
            match_release(data, 'v1', self.root)

    def test_changed_download(self):
        data = self.metadata()
        self.apk.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            match_release(data, 'v1', self.root)


if __name__ == '__main__':
    unittest.main()
