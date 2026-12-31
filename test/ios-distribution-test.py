"""No phone, certificate store or Apple account is accessed by these fixtures."""
import datetime
import plistlib
import tempfile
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
    def test_matching_binary_and_current_apple_sdk(self):
        check_sdk=runpy.run_path(str(Path(__file__).resolve().parents[1]/'scripts/ios-sdk.py'))['verify_sdk']
        info={'DTSDKName':'iphoneos26.2','DTXcode':'2620','DTPlatformName':'iphoneos'}
        commands=' platform IOS\n    minos 16.0\n      sdk 26.2\n'
        self.assertEqual(check_sdk(info,commands),('26.2','2620'))
        for patch,text in [
            ({'DTSDKName':'iphoneos18.5'},commands.replace('26.2','18.5')),
            ({'DTXcode':'1640'},commands), ({},commands.replace('26.2','18.5')),
            ({},commands.replace('IOS','IOSSIMULATOR')), ({},''), ({},commands*2),
        ]:
            with self.assertRaises(ValueError):
                check_sdk({**info,**patch},text)

    def test_expected(self):
        validate(*sample())

    def test_provider_requires_explicit_current_capabilities(self):
        caps={'ProvidesPasswords':True,'ProvidesPasskeys':True,'ProvidesOneTimeCodes':True}
        attrs={'ASCredentialProviderExtensionShowsConfigurationUI':True,
               'ASCredentialProviderExtensionCapabilities':caps}
        point={'NSExtensionPointIdentifier':'com.apple.authentication-services-credential-provider-ui',
               'NSExtensionPrincipalClass':'KTPasskeyProvider','NSExtensionAttributes':attrs}
        validate_provider=verify['check_provider']
        validate_provider({'NSExtension':point})
        for key in list(caps):
            for value in [None, False, 1, 'true']:
                if value is None:
                    caps.pop(key)
                else:
                    caps[key]=value
                with self.subTest(key=key,value=value),self.assertRaises(ValueError):
                    validate_provider({'NSExtension':point})
                caps[key]=True
        caps['SupportsConditionalPasskeyRegistration']=True
        with self.assertRaises(ValueError):
            validate_provider({'NSExtension':point})
        caps.pop('SupportsConditionalPasskeyRegistration')
        attrs['ASCredentialProviderExtensionShowsConfigurationUI']=False
        with self.assertRaises(ValueError):
            validate_provider({'NSExtension':point})

    def test_simulator_compares_capabilities_even_when_binary_bytes_match(self):
        sim=runpy.run_path(str(Path(__file__).with_name('ios-installed.py')))
        with tempfile.TemporaryDirectory() as tmp:
            app=Path(tmp)/'Example.app'
            plugin=app/sim['PLUGIN']
            plugin.mkdir(parents=True)
            info={'CFBundleIdentifier':sim['BUNDLE'],'CFBundleVersion':'6',
                  'CFBundleShortVersionString':'1.0','UIDeviceFamily':[1,2],
                  'DTPlatformName':'iphonesimulator','CFBundleExecutable':'KeyTomo'}
            caps={'ProvidesPasswords':True,'ProvidesPasskeys':True}
            provider={**info,'CFBundleIdentifier':sim['BUNDLE']+'.autofill','CFBundleExecutable':'KeyTomoAutoFill',
                'NSExtension':{'NSExtensionPrincipalClass':'KTPasskeyProvider',
                    'NSExtensionPointIdentifier':'com.apple.authentication-services-credential-provider-ui',
                    'NSExtensionAttributes':{'ASCredentialProviderExtensionShowsConfigurationUI':True,
                        'ASCredentialProviderExtensionCapabilities':caps}}}
            for folder,meta in [(app,info),(plugin,provider)]:
                (folder/'Info.plist').write_bytes(plistlib.dumps(meta))
                (folder/meta['CFBundleExecutable']).write_bytes(b'synthetic')
            _,old=sim['metadata'](app)
            with self.assertRaises(RuntimeError):
                sim['metadata'](app,True)
            caps['ProvidesOneTimeCodes']=True
            (plugin/'Info.plist').write_bytes(plistlib.dumps(provider))
            _,new=sim['metadata'](app,True)
            self.assertNotEqual(old,new)
            self.assertEqual(old['KeyTomo'],new['KeyTomo'])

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
