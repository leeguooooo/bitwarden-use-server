"""Exercise only the disposable, signed test client and the installed KeyTomo picker."""
import os
import re
import subprocess
import sys
import time
import base64
import xml.etree.ElementTree as ET
from snapshot import snapshot

assert os.getenv('GITHUB_ACTIONS') == 'true' and os.getenv('RUNNER_ENVIRONMENT') == 'github-hosted'
assert os.environ['ANDROID_SERIAL'].startswith('emulator-')
one_time = sys.argv[2:]==['--code']
raw = os.environ.pop('KEYTOMO_ANDROID_FIXTURE','')
if os.environ.get('TARGET') == 'provider':
    assert not raw and not os.environ.get('FIXTURE_URL')
    fixture = dict(email='tester@example.invalid', server='https://probe.invalid', **{'pass':'synthetic'})
else:
    parts = re.fullmatch(r'([a-f0-9]{16}):([0-9]{13}):([a-f0-9]{36})',raw)
    if not parts or not 0 < int(parts[2])-int(time.time()*1000) <= 3600000:
        raise SystemExit('Expired or missing synthetic fixture')
    fixture = dict(email='ci-'+parts[1]+'@example.org',server='https://bwu-'+parts[1]+'.leeguooooo.workers.dev',**{'pass':parts[3]})
    if fixture['server'] != os.environ.get('FIXTURE_URL'):
        raise SystemExit('Unexpected fixture origin')
    del raw, parts
target='org.example.keytomotest'
picker='com.leeguooooo.bwupreview'
def adb(*args):
    return subprocess.check_output(['adb',*args],text=True, timeout=20)
def ui(*, windows=False):
    if windows:
        return snapshot(adb, windows=True)
    result = adb('shell','am','instrument','-w','-r','-e','label','picker','org.example.ktobserve/.Observe')
    assert 'INSTRUMENTATION_CODE: 0' in result
    encoded = re.findall(r'^INSTRUMENTATION_RESULT: tree=([A-Za-z0-9+/=]+)$', result, re.M)
    assert len(encoded) == 1
    elements = list(ET.fromstring(base64.b64decode(encoded[0], validate=True)).iter('node'))
    # Android 15's stock WebView may omit HTML IDs. Match only inside the
    # expected package, using each accessible label and its child text field.
    for parent in elements:
        if parent.get('package')!='com.leeguooooo.bwupreview':continue
        labels=[n.get('text') for n in parent if n.get('class')=='android.widget.TextView']
        fields=[n for n in parent if n.get('class')=='android.widget.EditText']
        if len(fields)==1 and len(labels)==1:
            key={'Your HTTPS server':'server','Email':'email','Master password':'pass'}.get(labels[0])
            if key:fields[0].set('resource-id',key)
        if parent.get('text')=='Find matching accounts' and parent.get('class')=='android.widget.Button':
            parent.set('resource-id','unlock')
    fields=[n for n in elements if n.get('package')=='com.leeguooooo.bwupreview' and n.get('class')=='android.widget.EditText']
    if len(fields)==4 and [n.get('password') for n in fields]==['false','false','true','true']:
        for n,key in zip(fields,('server','email','pass','code')):
            if not n.get('resource-id'):n.set('resource-id',key)
    return elements
def find(predicate,stage,tries=4,scroll=False):
    for _ in range(tries):
        nodes=ui(windows=stage in ('offer','fill result'))
        match=next((n for n in nodes if predicate(n)),None)
        if match is not None:return match
        if scroll and any(n.get('package')==picker for n in nodes):
            adb('shell','input','swipe','500','1710','500','700','400')
        time.sleep(.6)
    print('Target node count',sum(n.get('package')==target for n in nodes))
    for label in ('Unexpected input observed','Both test fields untouched','Both test fields match'):
        print(label,any(n.get('package')==target and n.get('text')==label for n in nodes))
    print('auth error shown',any('Unable to unlock' in n.get('text','') for n in nodes))
    print(stage,'unavailable',[(n.get('resource-id'),n.get('class')) for n in nodes if n.get('package')==picker][:32])
    raise AssertionError(stage)
def tap(n):
    x,y,u,v=map(int,re.findall(r'\d+',n.get('bounds')))
    assert u>x and v>y
    adb('shell','input','tap',str((x+u)//2),str((y+v)//2))
    time.sleep(.55)
def owned(n):return n.get('package')==picker
def by_id(key):return lambda n: owned(n) and n.get('resource-id','').split('/')[-1]==key
tap(find(lambda n:n.get('text')=='KeyTomo · '+target,'offer',8))
find(lambda n:owned(n) and n.get('text')=='keytomo-app://'+target+'/sha256/'+sys.argv[1],'binding',6)
for key in ('server','email','pass'):
    tap(find(by_id(key),key,scroll=True))
    field=find(lambda n:by_id(key)(n) and n.get('focused')=='true',key+' focused',2)
    assert key!='pass' or field.get('password')=='true'
    assert re.fullmatch('[a-z0-9@:/.-]+',fixture[key])
    subprocess.run(['adb','shell','-T'],input="input text '"+fixture[key]+"'\n",text=True,check=True)
    time.sleep(.3)
    if 'mInputShown=true' in adb('shell','dumpsys','input_method'):
        adb('shell','input','keyevent','BACK')
        time.sleep(.4)
for node in ui():
    for key in ('server','email'):
        if by_id(key)(node):
            assert node.get('text','').strip()==fixture[key],key+' text mismatch'
            print(key,'input verified')
tap(find(lambda n:by_id('unlock')(n) or (owned(n) and n.get('text')=='Find matching accounts'),'unlock',scroll=True))
choice=find(lambda n:owned(n) and n.get('text')=='Test account · fixture','matching account',6)
assert not any('decoy' in n.get('text','') for n in ui())
tap(choice)
find(lambda n:owned(n) and target in n.get('text','') and 'fixture' in n.get('text',''),'native confirmation')
if one_time:
    find(lambda n:owned(n) and n.get('text')=='Fill only the authenticator code?','code intent')
    # Avoid confirming on a boundary. The target checks only the current window.
    remaining=30-(int(adb('shell','date','+%s').strip())%30)
    if remaining<6: time.sleep(remaining+0.3)
tap(find(lambda n:owned(n) and n.get('resource-id')=='android:id/button1','approve fixture'))
if one_time:
    find(lambda n:n.get('package')==target and n.get('text')=='Test code matched','fill result',6)
    print('Android authenticator code verified independently by the test app')
    sys.exit(0)
print('Confirmed the approved synthetic identity once',flush=True)
find(lambda n:n.get('package')==target and n.get('text')=='Both test fields match','fill result',6)
print('Android Autofill: signed target matched, wrong certificate excluded, both fields confirmed')
