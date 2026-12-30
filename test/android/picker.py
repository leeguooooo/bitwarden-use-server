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
time.sleep(1)
fields=[n for n in snapshot(adb) if n.get('package')==package and n.get('class')=='android.widget.EditText']
assert len(fields)==2 and all(n.get('text') in ('','Test username','Test password') for n in fields)
print('Canceled without filling')
