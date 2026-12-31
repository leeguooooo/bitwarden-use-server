"""No phone, certificate store or Apple account is accessed by these fixtures."""
import datetime
from pathlib import Path
import runpy
import unittest

verify=runpy.run_path(str(Path(__file__).with_name('ios-distribution.py')))
check=verify['check_identity']
team='EXAMPLETEAM'
bundle='org.example.fixture'
now=datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)


def sample():
    expected={verify['AUTO']:True, verify['TEAM']:team, 'application-identifier':team+'.'+bundle,
              'get-task-allow':False, 'beta-reports-active':True}
    info={'DTPlatformName':'iphoneos','CFBundleIdentifier':bundle,'CFBundleShortVersionString':'1.0',
          'CFBundleVersion':'5','UIDeviceFamily':[1,2]}
    profile={'Entitlements':expected.copy(),'DeveloperCertificates':[b'fixture'],
             'CreationDate':now-datetime.timedelta(days=1),'ExpirationDate':now+datetime.timedelta(days=1),
             'TeamIdentifier':[team]}
    return info,expected,profile


def validate(info,signing,profile):
    check(info,signing,profile,b'fixture',team,bundle,'1.0','5')


class DistributionTests(unittest.TestCase):
    def test_expected(self):
        validate(*sample())

    def test_mismatches(self):
        for index,changes in [
            (0,{'DTPlatformName':'iphonesimulator'}),(0,{'CFBundleIdentifier':'other'}),
            (0,{'CFBundleVersion':'3'}),(0,{'UIDeviceFamily':[1]}),
            (0,{'NSAppTransportSecurity':{'NSAllowsArbitraryLoads':True}}),
            (1,{'unexpected-grant':True}),(2,{'DeveloperCertificates':[b'other']}),
            (2,{'ExpirationDate':now}),(2,{'TeamIdentifier':['other']}),
            (2,{'ProvisionsAllDevices':True}),(2,{'ProvisionedDevices':['fixture']}),
        ]:
            data=sample()
            data[index].update(changes)
            with self.subTest(index=index,changes=changes),self.assertRaises(ValueError):
                validate(*data)

    def test_both_profile_and_signature_must_allow_distribution(self):
        for index in (1,2):
            for key,value in [(verify['AUTO'],False),(verify['TEAM'],'wrong'),('get-task-allow',True),
                              ('beta-reports-active',False),('application-identifier','other')]:
                data=sample()
                flags=data[1] if index==1 else data[2]['Entitlements']
                flags[key]=value
                with self.subTest(index=index,key=key),self.assertRaises(ValueError):
                    validate(*data)


if __name__=='__main__':
    unittest.main()
