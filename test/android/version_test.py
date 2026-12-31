"""Check Android release numbering and merged manifests without an SDK."""
import json
from pathlib import Path
import runpy
import unittest
import tempfile
import warnings
import zipfile
from xml.sax.saxutils import quoteattr

ROOT = Path(__file__).resolve().parents[2]
version = runpy.run_path(str(ROOT/'scripts/android-version.py'))
expected, verify = version['expected'], version['verify']


def config(name, code):
    return {'version':name, 'bundle':{'android':{'versionCode':code}}}


def xml(name='1.0.1', code=1000001, package='com.leeguooooo.bwupreview'):
    return ('<manifest xmlns:android="http://schemas.android.com/apk/res/android" '
            'package='+quoteattr(package)+' android:versionName='+quoteattr(name)+
            ' android:versionCode='+quoteattr(str(code))+'/>')


class VersionTests(unittest.TestCase):
    def test_committed_android_config(self):
        name, code = expected(json.loads((ROOT/'src-tauri/tauri.android.conf.json').read_text()))
        self.assertGreater(code, 1000000)
        verify(xml(name,code),name,code)

    def test_code_matches_all_three_components(self):
        self.assertEqual(expected(config('1.234.567',1234567)), ('1.234.567',1234567))
        for name,code in [('1.0.0',1000000), ('1.0.1',1000000), ('1.0.1',None),
                          ('1.0.1','1000001'), ('1.0.1',1000001.0), ('1.1000.0',2000000),
                          ('1.0.1000',1001000), ('1.0.01',1000001), ('1.0.1-rc.1',1000001),
                          ('2100.0.1',2100000001)]:
            with self.subTest(name=name,code=code), self.assertRaises(ValueError):
                expected(config(name,code))

    def test_packaged_picker_matches_exact_sources_and_rejects_duplicates(self):
        sources=version['picker_sources'](ROOT)
        self.assertEqual(len(sources),11)
        self.assertEqual(sources['policy.js'],ROOT/'ui/android-policy.js')
        for suffix,prefix in [('.apk','assets/keytomo-picker/'),('.aab','base/assets/keytomo-picker/')]:
            with tempfile.TemporaryDirectory() as directory:
                artifact=Path(directory)/('fixture'+suffix)
                for fault in ['none','missing','unexpected','replaced','duplicate']:
                    with zipfile.ZipFile(artifact,'w') as archive:
                        for name,path in sources.items():
                            if fault=='missing' and name=='totp.js':
                                continue
                            content=path.read_bytes()
                            if fault=='replaced' and name=='personal-access.js':
                                content=bytes(len(content))
                            archive.writestr(prefix+name,content)
                        if fault=='unexpected':
                            archive.writestr(prefix+'extra.js',b'unexpected')
                        if fault=='duplicate':
                            with warnings.catch_warnings():
                                warnings.simplefilter('ignore', UserWarning)
                                archive.writestr(prefix+'picker.js',sources['picker.js'].read_bytes())
                    if fault=='none':
                        version['verify_picker'](artifact,ROOT)
                    else:
                        with self.subTest(format=suffix,fault=fault),self.assertRaises(ValueError):
                            version['verify_picker'](artifact,ROOT)

    def test_old_package_and_partial_mismatch_are_rejected(self):
        for data in [xml('1.0.0',1000000), xml('1.0.0'), xml(code=1000000),
                     xml(package='example.invalid'), '<manifest/>']:
            with self.subTest(xml=data), self.assertRaises(ValueError):
                verify(data,'1.0.1',1000001)


if __name__ == '__main__':
    unittest.main()
