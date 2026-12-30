"""Verify exact app identity and cancel before entering credentials."""
import re
import subprocess
import sys
import time
from snapshot import snapshot

def adb(*args):
    return subprocess.check_output(['adb', *args], text=True, timeout=20)

package = 'org.example.keytomotest'
for _ in range(8):
    time.sleep(1)
    ui = snapshot(adb, windows=True)
    target = [n for n in ui if n.get('text') == 'KeyTomo · '+package]
    if target:
        x,y,u,v = map(int,re.findall(r'\d+',target[0].get('bounds')))
        adb('shell','input','tap',str((x+u)//2),str((y+v)//2))
        break
else:
    print('Synthetic UI:', [n.get('text') for n in ui if n.get('text')][:16])
    raise RuntimeError('No Android autofill offer')
for _ in range(6):
    time.sleep(1)
    ui = snapshot(adb)
    if any(n.get('text') == 'keytomo-app://'+package+'/sha256/'+sys.argv[1] for n in ui):
        print('Autofill service opened the picker with the expected app certificate')
        break
else:
    print('Synthetic UI:', [n.get('text') for n in ui if n.get('text')][:16])
    raise RuntimeError('No verified app binding in picker')
adb('shell','input','keyevent','BACK')
# The system can offer a second autofill overlay when the picker closes.
# Inspect the target window below it and require the test app's own witness.
for _ in range(6):
    time.sleep(1)
    windows = snapshot(adb, windows=True)
    target_nodes = [n for n in windows if n.get('package') == package]
    values = {n.get('text') for n in target_nodes}
    if 'Unexpected input observed' in values or 'Both test fields match' in values:
        raise RuntimeError('Test app received data during cancellation')
    fields = [n for n in target_nodes if n.get('class') == 'android.widget.EditText']
    print('After cancellation: field count', len(fields), 'target witness',
          'Both test fields untouched' in values)
    if len(fields) != 2 or 'Both test fields untouched' not in values:
        continue
    assert all(n.get('text') in ('', 'Test username', 'Test password') for n in fields)
    print('Canceled without filling')
    break
else:
    raise RuntimeError('Cannot verify both original fields and cancellation witness')
