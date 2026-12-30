"""Read-only UI observations for the isolated Android acceptance emulator."""
import secrets
import subprocess
import time
import xml.etree.ElementTree as ET


def snapshot(adb, *, windows=False):
    # Only the system picker overlay requires the all-windows traversal. Never
    # retry input or infer a successful tap from a previous hierarchy.
    for attempt in range(3):
        path = '/sdcard/keytomo-' + secrets.token_hex(10) + '.xml'
        try:
            adb('shell', 'uiautomator', 'dump', *(['--windows'] if windows else []), path)
            return list(ET.fromstring(adb('exec-out', 'cat', path)).iter('node'))
        except (ET.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            if attempt == 2:
                raise RuntimeError('No fresh Android accessibility hierarchy after 3 reads') from None
            print('Retrying read-only UI snapshot', type(error).__name__, flush=True)
        finally:
            adb('shell', 'rm', '-f', path)
        time.sleep(1)
