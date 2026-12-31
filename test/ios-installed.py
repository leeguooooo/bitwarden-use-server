"""Install one KeyTomo simulator artifact on fresh iPhone and iPad simulators."""
import argparse
import hashlib
import json
import plistlib
import re
import subprocess
import tempfile
import time
import uuid
from pathlib import Path

BUNDLE = 'com.leeguooooo.bwupreview'
PLUGIN = Path('PlugIns/KeyTomoAutoFill.appex')


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def metadata(app, require_codes=False):
    info = plistlib.loads((app / 'Info.plist').read_bytes())
    ext = plistlib.loads((app / PLUGIN / 'Info.plist').read_bytes())
    check(info['CFBundleIdentifier'] == BUNDLE, 'Unexpected application identifier')
    check(ext['CFBundleIdentifier'] == BUNDLE + '.autofill', 'Unexpected provider identifier')
    for key in ('CFBundleVersion', 'CFBundleShortVersionString'):
        check(info[key] == ext[key], 'Version mismatch')
    provider = ext['NSExtension']
    check(provider['NSExtensionPointIdentifier'] == 'com.apple.authentication-services-credential-provider-ui',
          'Incorrect credential provider type')
    check(provider['NSExtensionPrincipalClass'] in ('KTCredentialProvider', 'KTPasskeyProvider'),
          'Unexpected provider class')
    attrs=provider.get('NSExtensionAttributes',{})
    caps=attrs.get('ASCredentialProviderExtensionCapabilities',{})
    check(attrs.get('ASCredentialProviderExtensionShowsConfigurationUI') is True,
          'Missing provider server configuration')
    if require_codes:
        check(caps.get('ProvidesPasswords') is True and caps.get('ProvidesOneTimeCodes') is True,
              'Simulator provider lacks password or one-time code support')
    if provider['NSExtensionPrincipalClass']=='KTPasskeyProvider':
        check(caps.get('ProvidesPasskeys') is True, 'Missing passkey capability')
    for plist in [info, ext]:
        check(plist['DTPlatformName'] == 'iphonesimulator', 'Refusing a non-simulator build')
    result = {'provider': provider, 'version': info['CFBundleShortVersionString'],
              'build': info['CFBundleVersion'], 'families': info['UIDeviceFamily'],
              'providerFamilies': ext['UIDeviceFamily']}
    for folder, plist in [(app, info), (app / PLUGIN, ext)]:
        name = plist['CFBundleExecutable']
        check(Path(name).name == name, 'Invalid executable name')
        path = folder / name
        check(path.is_file() and not path.is_symlink(), 'Missing executable')
        result[str(path.relative_to(app))] = hashlib.sha256(path.read_bytes()).hexdigest()
    return info, result


def exercise(app, family, model, runtime, require_codes):
    info, hashes = metadata(app,require_codes)
    check(family in info.get('UIDeviceFamily', []) and family in hashes['providerFamilies'],
          'App or provider does not advertise support for ' + model)
    with tempfile.TemporaryDirectory(prefix='kt-sim-') as directory:
        def sim(*args, timeout=90, required=True):
            result = subprocess.run(['xcrun','simctl','--set',directory,*args],
                                    capture_output=True, text=True, timeout=timeout)
            if required and result.returncode:
                raise RuntimeError(args[0] + ' failed: ' + result.stderr[:350])
            return result.stdout.strip()
        name = 'KeyTomo-acceptance-' + uuid.uuid4().hex[:10]
        device = sim('create', name, model, runtime)
        check(str(uuid.UUID(device)).upper() == device.upper(), 'Invalid simulator ID')
        try:
            sim('bootstatus',device,'-b',timeout=300)
            sim('install',device,str(app),timeout=120)
            installed = Path(sim('get_app_container',device,BUNDLE,'app'))
            check(installed.is_dir() and Path(directory).resolve() in installed.resolve().parents,
                  'Application outside the test device set')
            _, installed_hashes = metadata(installed,require_codes)
            check(hashes == installed_hashes, 'Installed binaries or provider configuration differ from artifact')
            for attempt in range(2):
                launched = sim('launch',device,BUNDLE)
                pid = launched.split(':')[-1].strip()
                check(pid.isdecimal(), 'Launch did not return a PID')
                time.sleep(10)
                processes = sim('spawn',device,'launchctl','list').splitlines()
                check(any(row.split()[:1] == [pid] and BUNDLE in row for row in processes),
                      'KeyTomo process not running after launch')
                sim('terminate',device,BUNDLE)
                print(model, runtime, 'cold launch' if not attempt else 'relaunch', 'OK', flush=True)
        finally:
            sim('shutdown',device,required=False)
            sim('delete',device)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('app',type=Path)
    parser.add_argument('--require-codes',action='store_true')
    parser.add_argument('--family',choices=['phone','tablet','both'],default='both')
    args = parser.parse_args()
    app = args.app.resolve(strict=True)
    runtime_info = json.loads(subprocess.check_output(['xcrun','simctl','list','runtimes','-j']))
    options = [r for r in runtime_info['runtimes']
               if r.get('isAvailable') and re.fullmatch(r'com\.apple\.CoreSimulator\.SimRuntime\.iOS-\d+(-\d+)+',r['identifier'])]
    check(options, 'No installed iOS simulator runtime')
    runtime = max(options,key=lambda row:tuple(map(int,row['version'].split('.'))))
    devices = {row['identifier'] for row in runtime['supportedDeviceTypes']}
    for kind,family,choices in [('phone',1,['iPhone-17','iPhone-16','iPhone-15']),
                                ('tablet',2,['iPad-A16','iPad-Air-11-inch-M3','iPad--10th-generation-'])]:
        if args.family not in (kind,'both'):
            continue
        models = ['com.apple.CoreSimulator.SimDeviceType.' + choice for choice in choices]
        selected = next((model for model in models if model in devices),None)
        check(selected, 'No supported model for ' + kind)
        exercise(app,family,selected,runtime['identifier'],args.require_codes)


if __name__ == '__main__':
    main()
