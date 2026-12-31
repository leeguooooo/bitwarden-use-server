"""Synthetic package metadata only. No ADB commands."""
import unittest
from upgrade import APP, device_identity, package_code


class UpgradeTests(unittest.TestCase):
    def test_package(self):
        self.assertEqual(package_code(f"package: name='{APP}' versionCode='1000001' versionName='1.0.1'"),1000001)
        with self.assertRaises(ValueError):
            package_code("package: name='other' versionCode='1000001' versionName='1.0.1'")

    def test_version_and_install_identity(self):
        old='  appId=10188\n  versionCode=1000000 minSdk=28\n  firstInstallTime=2026-01-01 00:00:00\n'
        new=old.replace('1000000','1000001').replace('appId','userId')
        self.assertEqual(device_identity(old,1000000),device_identity(new,1000001))
        self.assertNotEqual(device_identity(old,1000000),device_identity(new.replace('10188','10201'),1000001))
        self.assertNotEqual(device_identity(old,1000000),device_identity(new.replace('2026','2027'),1000001))
        for invalid in (old,new.split('firstInstallTime')[0],new.replace('userId','somethingElse')):
            with self.assertRaises(ValueError):
                device_identity(invalid,1000001)


if __name__=='__main__':
    unittest.main()
