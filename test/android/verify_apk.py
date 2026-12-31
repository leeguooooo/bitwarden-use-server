"""Validate the merged, packaged manifest before installing a preview APK."""
import argparse
import re
import os
from pathlib import Path
import struct
import subprocess
import xml.etree.ElementTree as ET
import zipfile

APP = 'com.leeguooooo.bwupreview'
A = '{http://schemas.android.com/apk/res/android}'
SERVICES = {
    'dev.keytomo.autofill.KeyTomoService': ('android.permission.BIND_AUTOFILL_SERVICE',
        'android.service.autofill.AutofillService', 'android.autofill'),
    'dev.keytomo.passkeys.PasskeyService': ('android.permission.BIND_CREDENTIAL_PROVIDER_SERVICE',
        'android.service.credentials.CredentialProviderService', 'android.credentials.provider'),
}
PICKERS = {'dev.keytomo.autofill.PickerActivity', 'dev.keytomo.passkeys.PasskeyActivity'}
PERMISSIONS = {'android.permission.INTERNET','android.permission.HIDE_OVERLAY_WINDOWS',
               'android.permission.USE_BIOMETRIC','android.permission.USE_FINGERPRINT',
               APP+'.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def compiled_picker_tasks(tree):
    # Check actual binary attribute IDs and typed values. Empty strings may
    # be lost in the XML rendering produced by some apkanalyzer releases.
    found=set()
    for block in re.split(r'(?m)^ *E: ',tree):
        lines=block.splitlines()
        if not lines or not re.fullmatch(r'activity(?: \(line=[0-9]+\))? *',lines[0]):
            continue
        attrs={}
        for line in lines[1:]:
            m=re.fullmatch(r' *A: http://schemas.android.com/apk/res/android:(name|taskAffinity|allowTaskReparenting)\((0x[0-9a-f]+)\)=(.*)',line)
            if not m:
                continue
            key,number,value=m.groups()
            require(key not in attrs,'Duplicate binary picker attribute')
            attrs[key]=(number,value)
        for name in PICKERS:
            names={('"'+name+'"'),('"'+name+'" (Raw: "'+name+'")')}
            if attrs.get('name') not in {('0x01010003',v) for v in names}:
                continue
            require(name not in found,'Duplicate binary picker')
            require(attrs.get('taskAffinity')==('0x01010012','""') and
                    attrs.get('allowTaskReparenting')==('0x01010204','false'),
                    'Unsafe or missing compiled picker task settings')
            found.add(name)
    require(found==PICKERS,'Incomplete binary picker inspection')
    return found


def verify_manifest(xml, compiled=None):
    tree = ET.fromstring(xml)
    require(tree.tag == 'manifest' and tree.get('package') == APP, 'Unexpected package')
    permissions = {node.get(A+'name') for node in tree if node.tag.startswith('uses-permission')}
    require(permissions <= PERMISSIONS, 'Unreviewed permission')
    require({'android.permission.INTERNET','android.permission.USE_BIOMETRIC',
             'android.permission.HIDE_OVERLAY_WINDOWS'} <= permissions, 'Missing required permission')
    require(len(tree.findall('application')) == 1, 'Missing or ambiguous app declaration')
    app = tree.find('application')
    for key in ('allowBackup','usesCleartextTraffic'):
        require(app.get(A+key) == 'false', 'Unsafe app flag: '+key)
    for key in ('debuggable','testOnly'):
        require(app.get(A+key,'false') == 'false', 'Non-release flag: '+key)
    seen = set()
    for node in app:
        if node.tag not in {'service','activity','activity-alias','provider','receiver'}:
            continue
        name = node.get(A+'name')
        require(name and name not in seen,'Duplicate or missing component')
        seen.add(name)
        exported = node.get(A+'exported')
        if name in SERVICES:
            permission,action,metadata = SERVICES[name]
            require(node.tag == 'service' and exported == 'true' and node.get(A+'permission') == permission,
                    'Provider permission or visibility mismatch')
            require([child.get(A+'name') for child in node.findall('intent-filter/action')] == [action],
                    'Unexpected provider action')
            require(any(child.get(A+'name') == metadata and child.get(A+'resource')
                        for child in node.findall('meta-data')), 'Provider metadata missing')
        elif name in PICKERS:
            require(node.tag == 'activity' and exported == 'false', 'Picker must be private')
            # The passkey activity cancels and finishes in onStop and refuses
            # recreation. Its lifecycle is checked in android-provider.test.mjs.
            if name == 'dev.keytomo.autofill.PickerActivity':
                require(node.get(A+'noHistory') == 'true','Autofill picker may retain history')
            for key in ('excludeFromRecents','stateNotNeeded'):
                require(node.get(A+key) == 'true','Missing picker flag: '+key)
            if compiled is None:
                require(node.get(A+'allowTaskReparenting') == 'false' and node.get(A+'taskAffinity') == '',
                        'Unsafe picker task settings')
            else:
                require(name in compiled, 'Missing compiled task settings')
                if node.get(A+'taskAffinity') != '' or node.get(A+'allowTaskReparenting') != 'false':
                    print('Picker task flags verified directly in binary manifest:', name)
        elif name == APP+'.MainActivity':
            require(node.tag=='activity' and exported=='true','Invalid launcher')
        elif name == 'androidx.profileinstaller.ProfileInstallReceiver':
            require(node.tag == 'receiver' and node.get(A+'permission') == 'android.permission.DUMP',
                    'Unexpected profile receiver')
        else:
            require(exported == 'false','Unreviewed external entry point')
    require(set(SERVICES) | PICKERS | {APP+'.MainActivity'} <= seen,'Missing credential component')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('apk', type=Path)
    args = parser.parse_args()
    analyzer = Path(os.environ['ANDROID_HOME']) / 'cmdline-tools/latest/bin/apkanalyzer'
    xml = subprocess.check_output([analyzer,'manifest','print',args.apk],timeout=90)
    aapt = Path(os.environ['ANDROID_HOME']) / 'build-tools/36.0.0/aapt2'
    tree = subprocess.check_output([aapt,'dump','xmltree',args.apk,'--file','AndroidManifest.xml'],
                                   text=True,timeout=45)
    verify_manifest(xml,compiled_picker_tasks(tree))
    with zipfile.ZipFile(args.apk) as apk:
        names=apk.namelist()
        require(len(set(names))==len(names) and 'classes.dex' in names,'Invalid APK entries')
        libraries=[name for name in names if name.startswith('lib/') and name.endswith('.so')]
        require(libraries,'Missing native libraries')
        for name in libraries:
            with apk.open(name) as stream:
                header=stream.read(20)
            require(name.startswith('lib/arm64-v8a/') and header.startswith(b'\x7fELF\x02\x01') and
                    struct.unpack_from('<H',header,18)[0]==183,'Incorrect native architecture')
    print('Merged APK manifest, credential services, private pickers and ARM64 libraries verified')


if __name__ == '__main__':
    main()
