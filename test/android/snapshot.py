"""Read-only UI observations for the isolated Android acceptance emulator."""
import secrets
import subprocess
import time
import xml.etree.ElementTree as ET


def snapshot(adb, *, windows=False, cold_start=False):
    # Only the system picker overlay requires the all-windows traversal. Never
    # retry input or infer a successful tap from a previous hierarchy.
    # A fresh WebView can still be drawing for several 10s idle windows.
    attempts = 8 if cold_start else 3
    for attempt in range(attempts):
        path = '/sdcard/keytomo-' + secrets.token_hex(10) + '.xml'
        try:
            adb('shell', 'uiautomator', 'dump', *(['--windows'] if windows else []), path)
            return list(ET.fromstring(adb('exec-out', 'cat', path)).iter('node'))
        except (ET.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            if attempt + 1 == attempts:
                raise RuntimeError(f'No fresh Android accessibility hierarchy after {attempts} reads') from None
            print('Retrying read-only UI snapshot', type(error).__name__, flush=True)
        finally:
            adb('shell', 'rm', '-f', path)
        time.sleep(1)
