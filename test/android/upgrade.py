"""In-place APK upgrade on the disposable Actions emulator. No real vault."""
import os
from pathlib import Path
import re
import subprocess
import time

from snapshot import snapshot
from verify_apk import APP, require

BASELINE_CODE = 1000000
CERT = 'e97c3c4fef027fcb4753e2e011266ac7af4a154bafdfc05fdd59fac38bb733c3'


def package_code(badging):
    line = badging.splitlines()[0]
    match = re.match(r"package: name='([^']+)' versionCode='([0-9]+)' ", line)
    require(match and match[1] == APP, 'Unexpected package')
    return int(match[2])


def verified_code(path):
    tools = Path(os.environ['ANDROID_HOME']) / 'build-tools/36.0.0'
    certs = subprocess.check_output([tools/'apksigner', 'verify', '--print-certs', path], text=True, timeout=60)
    require(re.findall(r'^Signer #\d+ certificate SHA-256 digest: (\S+)$', certs, re.M) == [CERT],
            'Unexpected preview signer')
    return package_code(subprocess.check_output([tools/'aapt', 'dump', 'badging', path], text=True, timeout=60))


def device_identity(info, expected):
    code = re.search(r'\bversionCode=(\d+)\b', info)
    uid = re.search(r'\b(?:appId|userId)=(\d+)\b', info)
    first = re.search(r'\bfirstInstallTime=([^\r\n]+)', info)
    require(code and int(code[1]) == expected and uid and first, 'Installed version or identity not verified')
    return uid[1], first[1].strip()


def adb(*args):
    return subprocess.check_output(['adb', *args], text=True, timeout=75)


def visible(text, *, cold_start=False):
    for _ in range(6):
        nodes = [n for n in snapshot(adb,cold_start=cold_start) if n.get('package') == APP and
                 text in (n.get('text'), n.get('content-desc'))]
        if len(nodes) == 1:
            return nodes[0]
        time.sleep(.5)
    raise AssertionError('Expected a single visible KeyTomo control: '+text)


def tap(text):
    node = visible(text)
    x,y,u,v = map(int,re.findall(r'-?\d+',node.get('bounds','')))
    require(u > x >= 0 and v > y >= 0, 'Unexpected control position')
    adb('shell','input','tap',str((x+u)//2),str((y+v)//2))


def launch():
    adb('shell','am','start','-W','-n',APP+'/.MainActivity')


def main():
    require(os.getenv('GITHUB_ACTIONS') == 'true' and os.getenv('RUNNER_ENVIRONMENT') == 'github-hosted',
            'Requires the isolated Android workflow')
    serial=adb('get-serialno').strip()
    require(re.fullmatch(r'emulator-\d+',serial), 'Expected a disposable emulator')
    os.environ['ANDROID_SERIAL']=serial
    require(adb('shell','getprop','ro.kernel.qemu').strip()=='1', 'Android emulator required')
    require(not adb('shell','pm','list','packages',APP).strip(), 'An installation already exists')
    baseline=Path('baseline.apk')
    candidate,=Path('.').glob('KeyTomo-*-android-arm64-preview.apk')
    require(verified_code(baseline)==BASELINE_CODE, 'Unexpected baseline')
    code=verified_code(candidate)
    require(code>BASELINE_CODE, 'Upgrade requires a higher versionCode')
    adb('install',str(baseline))
    before=device_identity(adb('shell','dumpsys','package',APP), BASELINE_CODE)
    launch()
    visible('Master password',cold_start=True)
    tap('Auto')
    tap('日本語')
    visible('マスターパスワード')
    # Check it persisted before installing the replacement. No uninstall or clear.
    adb('shell','am','force-stop',APP)
    launch()
    visible('マスターパスワード',cold_start=True)
    adb('install','-r',str(candidate))
    require(device_identity(adb('shell','dumpsys','package',APP),code)==before,
            'Package identity or initial installation time changed')
    launch()
    visible('マスターパスワード',cold_start=True)
    print('Android in-place upgrade preserved install identity and WebView locale',BASELINE_CODE,code)


if __name__=='__main__':
    main()
