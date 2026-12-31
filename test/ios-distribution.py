"""Inspect the extracted App Store export on its authorized signing Mac."""
import argparse
import datetime
import plistlib
import runpy
import subprocess
import tempfile
from pathlib import Path

AUTO = 'com.apple.developer.authentication-services.autofill-credential-provider'
TEAM = 'com.apple.developer.team-identifier'
ALLOWED = {AUTO, TEAM, 'application-identifier', 'beta-reports-active', 'get-task-allow'}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def run(*args, cwd=None):
    return subprocess.check_output(args, cwd=cwd, stderr=subprocess.DEVNULL, timeout=45)


def check_identity(info, entitlements, profile, certificate, team, identifier, version, build):
    require(info['DTPlatformName']=='iphoneos', 'Not an iOS device export')
    require(info['CFBundleIdentifier']==identifier, 'Unexpected bundle identifier')
    require(info['CFBundleShortVersionString']==version and info['CFBundleVersion']==build, 'Version mismatch')
    require(set(info['UIDeviceFamily'])=={1,2}, 'Expected iPhone and iPad support')
    require(not info.get('NSAppTransportSecurity',{}).get('NSAllowsArbitraryLoads'), 'Unexpected transport policy')
    require(profile['TeamIdentifier']==[team], 'Provisioning team mismatch')
    require(not profile.get('ProvisionedDevices') and not profile.get('ProvisionsAllDevices'),
            'Expected App Store distribution')
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    require(profile['CreationDate'] <= now < profile['ExpirationDate'], 'Inactive profile')
    require(certificate in profile['DeveloperCertificates'], 'Signing certificate missing from profile')
    require(set(entitlements) <= ALLOWED, 'Unreviewed capability in signed product')
    for data in (profile['Entitlements'], entitlements):
        require(data.get('application-identifier')==team+'.'+identifier, 'Application ID mismatch')
        require(data.get(TEAM)==team, 'Signing team mismatch')
        require(data.get(AUTO) is True and data.get('beta-reports-active') is True, 'Missing beta or AutoFill entitlement')
        require(data.get('get-task-allow') is False, 'Unexpected debugging entitlement')


def check_provider(info):
    point=info['NSExtension']
    require(point.get('NSExtensionPointIdentifier')=='com.apple.authentication-services-credential-provider-ui',
            'Unexpected extension point')
    require(point.get('NSExtensionPrincipalClass')=='KTPasskeyProvider','Unexpected provider class')
    attrs=point.get('NSExtensionAttributes',{})
    require(attrs.get('ASCredentialProviderExtensionShowsConfigurationUI') is True,
            'Missing provider server configuration')
    caps=attrs.get('ASCredentialProviderExtensionCapabilities')
    # This gate is for new TestFlight uploads. Never infer support from
    # source files or silently accept Apple's implicit password-only mode.
    required={'ProvidesPasswords','ProvidesPasskeys','ProvidesOneTimeCodes'}
    require(isinstance(caps,dict) and set(caps)==required and all(caps[k] is True for k in required),
            'Unexpected provider capabilities')


def check_bundle(bundle, args, provider=False):
    require(bundle.is_dir() and not bundle.is_symlink(), 'Expected an application bundle')
    info=plistlib.loads((bundle/'Info.plist').read_bytes())
    expected='KeyTomoAutoFill' if provider else 'KeyTomo'
    require(info['CFBundleExecutable']==expected, 'Unexpected executable')
    require(run('lipo','-archs',bundle/expected).strip()==b'arm64', 'Expected ARM64')
    run('codesign','--verify','--strict',bundle)
    entitlements=plistlib.loads(run('codesign','-d','--xml','--entitlements','-',bundle))
    profile=plistlib.loads(run('security','cms','-D','-i',bundle/'embedded.mobileprovision'))
    with tempfile.TemporaryDirectory() as work:
        run('codesign','-d','--extract-certificates',bundle,cwd=work)
        certificate=(Path(work)/'codesign0').read_bytes()
    check_identity(info,entitlements,profile,certificate,args.team,
                   'com.leeguooooo.bwupreview'+('.autofill' if provider else ''),args.version,args.build)
    require(bool(info.get('NSFaceIDUsageDescription')), 'Missing Face ID purpose')
    if provider:
        check_provider(info)
    print(expected, args.version, args.build, 'signed identity and provisioning verified')


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('app',type=Path)
    for name in ['team','version','build']:
        parser.add_argument('--'+name,required=True)
    args=parser.parse_args()
    app=args.app.resolve(strict=True)
    require(not any(p.is_symlink() for p in app.rglob('*')), 'Unexpected symlink in device app')
    require([p.name for p in (app/'PlugIns').iterdir()]==['KeyTomoAutoFill.appex'], 'Unexpected extension set')
    runpy.run_path(str(Path(__file__).resolve().parents[1]/"scripts/ios-sdk.py"))["verify_product"](app)
    check_bundle(app,args)
    check_bundle(app/'PlugIns/KeyTomoAutoFill.appex',args,True)
    run('codesign','--verify','--deep','--strict',app)


if __name__=='__main__':
    main()
