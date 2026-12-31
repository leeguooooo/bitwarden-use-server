"""Read the final Android manifest before copying a build to the release directory."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import xml.etree.ElementTree as ET

# Highest code already distributed or staged. Update when promoting a new Android build.
PREVIOUS_CODE = 1000000
BUNDLETOOL_SHA256 = 'a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29'
ANDROID = '{http://schemas.android.com/apk/res/android}'
PACKAGE = 'com.leeguooooo.bwupreview'


def expected(config):
    name = config.get('version')
    code = config.get('bundle', {}).get('android', {}).get('versionCode')
    if not isinstance(name, str) or not re.fullmatch(r'[1-9][0-9]{0,3}(?:[.](?:0|[1-9][0-9]{0,2})){2}', name):
        raise ValueError('Expected an Android version X.Y.Z with minor and patch below 1000')
    major, minor, patch = map(int, name.split('.'))
    if type(code) is not int or code != major*1000000 + minor*1000 + patch:
        raise ValueError('Android versionName and versionCode disagree')
    if not PREVIOUS_CODE < code <= 2100000000:
        raise ValueError('Android versionCode must exceed the previous release and fit Google Play')
    return name, code


def verify(xml, name, code):
    root = ET.fromstring(xml)
    if root.tag != 'manifest' or root.get('package') != PACKAGE:
        raise ValueError('Unexpected Android package')
    if root.get(ANDROID+'versionName') != name or root.get(ANDROID+'versionCode') != str(code):
        raise ValueError('Built Android version differs from the committed Android configuration')


def manifest(artifact):
    if artifact.suffix == '.apk':
        tool = Path(os.environ['ANDROID_HOME'])/'cmdline-tools/latest/bin/apkanalyzer'
        args = [tool, 'manifest', 'print', artifact]
    elif artifact.suffix == '.aab':
        tool = Path(os.environ.get('KEYTOMO_BUNDLETOOL_JAR',''))
        if not tool.is_file() or hashlib.sha256(tool.read_bytes()).hexdigest() != BUNDLETOOL_SHA256:
            raise ValueError('Set KEYTOMO_BUNDLETOOL_JAR to the official bundletool-all-1.18.3.jar')
        args = [Path(os.environ['JAVA_HOME'])/'bin/java', '-jar', tool, 'dump', 'manifest',
                '--bundle='+str(artifact), '--module=base']
    else:
        raise ValueError('Expected APK or AAB')
    return subprocess.check_output(args, timeout=90)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('artifact', type=Path, nargs='?')
    parser.add_argument('--config', type=Path, default=Path('src-tauri/tauri.android.conf.json'))
    args = parser.parse_args()
    name, code = expected(json.loads(args.config.read_text()))
    if args.artifact:
        verify(manifest(args.artifact), name, code)
    print('Verified Android', 'artifact' if args.artifact else 'configuration', name, code)


if __name__ == '__main__':
    main()
