"""Reject stale Apple toolchains before distributing an iPhone or iPad build."""
from pathlib import Path
import argparse
import plistlib
import re
import subprocess

MINIMUM = 26  # https://developer.apple.com/news/upcoming-requirements/


def verify_sdk(info, commands):
    name = re.fullmatch(r'iphoneos([0-9]+(?:[.][0-9]+){1,2})', str(info.get('DTSDKName')))
    xcode = str(info.get('DTXcode'))
    if (info.get('DTPlatformName') != 'iphoneos' or not name or
            not re.fullmatch('[0-9]{4}', xcode) or int(xcode[:2]) < MINIMUM):
        raise ValueError('Unsupported iOS platform or Xcode version')
    sdk = name[1]
    if int(sdk.split('.')[0]) < MINIMUM:
        raise ValueError('Unsupported iOS SDK')
    platforms = re.findall(r'^\s*platform\s+(\S+)\s*$', commands, flags=re.M)
    versions = re.findall(r'^\s*sdk\s+(\S+)\s*$', commands, flags=re.M)
    if platforms != ['IOS'] or versions != [sdk]:
        raise ValueError('Mach-O build platform or SDK differs from Info.plist')
    return sdk, xcode


def verify_product(app):
    results = set()
    for folder in [app, *sorted((app/'PlugIns').glob('*.appex'))]:
        info = plistlib.loads((folder/'Info.plist').read_bytes())
        name = info['CFBundleExecutable']
        if not re.fullmatch('[A-Za-z0-9_-]+', name) or (folder/name).is_symlink():
            raise ValueError('Invalid Apple executable')
        commands = subprocess.check_output(['xcrun','vtool','-show-build',folder/name],text=True,timeout=30)
        results.add(verify_sdk(info, commands))
    if len(results) != 1:
        raise ValueError('Inconsistent SDKs in the host and extensions')
    return results.pop()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('app',type=Path)
    sdk,xcode = verify_product(parser.parse_args().app)
    print('Verified iOS SDK',sdk,'Xcode',xcode)
