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
frame_info = {}
def ui(*, windows=False):
    if windows:
        return snapshot(adb, windows=True)
    result = adb('shell','am','instrument','-w','-r','-e','label','picker','org.example.ktobserve/.Observe')
    assert 'INSTRUMENTATION_CODE: 0' in result
    frame_info.update(re.findall(r'^INSTRUMENTATION_RESULT: (missing|hiddenFields|recovered)=(\d+)$', result, re.M))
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
    # A recovered focused input is appended last; restore the visual order.
    fields.sort(key=lambda n:int(re.findall(r'-?\d+',n.get('bounds'))[1]))
    if len(fields)==4 and [n.get('password') for n in fields]==['false','false','true','true']:
        for n,key in zip(fields,('server','email','pass','code')):
            if not n.get('resource-id'):n.set('resource-id',key)
    return elements
def find(predicate,stage,tries=4,scroll=False,frame=False):
    for _ in range(tries):
        nodes=ui(windows=stage in ('offer','fill result'))
        match=next((n for n in nodes if predicate(n)),None)
        if match is not None:return nodes if frame else match
        if scroll and any(n.get('package')==picker for n in nodes):
            # A partial first frame must not scroll the first control away.
            if stage == 'server':
                if any(by_id('email')(n) for n in nodes):
                    adb('shell','input','swipe','500','700','500','1710','400')
                elif any(n.get('text') == 'keytomo-app://'+target+'/sha256/'+sys.argv[1] for n in nodes):
                    # On small viewports the binding consumes the whole screen.
                    adb('shell','input','swipe','500','1100','500','780','350')
            elif any(n.get('class')=='android.widget.EditText' for n in nodes):
                adb('shell','input','swipe','500','1710','500','700','400')
        time.sleep(.6)
    print('Target node count',sum(n.get('package')==target for n in nodes))
    for label in ('Unexpected input observed','Both test fields untouched','Both test fields match'):
        print(label,any(n.get('package')==target and n.get('text')==label for n in nodes))
    print('auth error shown',any('Unable to unlock' in n.get('text','') for n in nodes))
    print(stage,'unavailable',[(n.get('resource-id'),n.get('class')) for n in nodes if n.get('package')==picker][:32])
    raise AssertionError(stage)
def tap(n):
    x,y,u,v=map(int,re.findall(r'-?\d+',n.get('bounds')))
    assert u>x>=0 and v>y>=0
    adb('shell','input','tap',str((x+u)//2),str((y+v)//2))
    time.sleep(.25)
def owned(n):return n.get('package')==picker
def by_id(key):return lambda n: owned(n) and n.get('resource-id','').split('/')[-1]==key
if one_time:
    for attempt in range(6):
        form = ui(windows=True)
        fields = [n for n in form if n.get('package') == target and n.get('class') == 'android.widget.EditText']
        if len(fields) == 1 and fields[0].get('resource-id') == target + ':id/login_code' and any(
            n.get('package') == target and n.get('text') == 'Waiting for code' for n in form
        ):
            break
        time.sleep(.5)
    else:
        print('Code fixture controls', [(n.get('class'), n.get('resource-id')) for n in form if n.get('package') == target])
        raise AssertionError('Missing isolated code field')
    if fields[0].get('focused') != 'true' and not any(n.get('text') == 'KeyTomo · '+target for n in form):
        tap(fields[0])
        print('Tapped the isolated authenticator field')
offer = find(lambda n:n.get('text')=='KeyTomo · '+target,'offer',8)
opened = time.monotonic()
tap(offer)
initial = find(lambda n:owned(n) and n.get('text')=='keytomo-app://'+target+'/sha256/'+sys.argv[1],'binding',6,frame=True)
def focus_field(key):
    # Traverse the WebView's focus order. Never type based on position:
    # require a single visible edit with the expected verified form label.
    for attempt in range(6):
        nodes = initial if key == 'server' and attempt == 0 else ui()
        fields = [n for n in nodes if owned(n) and n.get('class') == 'android.widget.EditText']
        focused = [n for n in fields if n.get('focused')=='true']
        if frame_info.get('recovered') == '1':
            print('Recovered the focused input missing from the WebView tree')
        if len(focused) == 1 and by_id(key)(focused[0]):
            assert focused[0].get('password') == ('true' if key=='pass' else 'false')
            return
        matches = [n for n in fields if by_id(key)(n)]
        assert any(owned(n) and n.get('class')=='android.webkit.WebView' for n in nodes)
        if not matches and fields:
            # The WebView sometimes omits one input from the accessibility
            # tree. Scroll slightly to refresh it; TAB would skip the input.
            start,end = ('700','560') if attempt%2==0 else ('560','700')
            adb('shell','input','swipe','500',start,'500',end,'300')
            time.sleep(.5)
        elif len(matches)==1 and attempt%2==0:
            tap(matches[0])
        else:
            adb('shell','input','keyevent','TAB')
            time.sleep(.35)
    print('Incomplete frame',frame_info)
    print('Fields and focus',[(n.get('resource-id'),n.get('focused'),n.get('bounds')) for n in fields])
    raise AssertionError('Could not confirm focus on '+key)

for key in ('server','email','pass'):
    focus_field(key)
    assert re.fullmatch('[a-z0-9@:/.-]+',fixture[key])
    subprocess.run(['adb','shell','-T'],input="input text '"+fixture[key]+"'\n",text=True,check=True)
    time.sleep(.2)
    if key != 'pass':
        adb('shell','input','keyevent','TAB')
        time.sleep(.2)
    elif 'mInputShown=true' in adb('shell','dumpsys','input_method'):
        adb('shell','input','keyevent','BACK')
        time.sleep(.4)
buttons = find(lambda n:by_id('unlock')(n) or (owned(n) and n.get('text')=='Find matching accounts'),'unlock',scroll=True,frame=True)
for node in buttons:
    for key in ('server','email'):
        if by_id(key)(node):
            assert node.get('text','').strip()==fixture[key],key+' text mismatch'
            print(key,'input verified')
[unlock] = [n for n in buttons if by_id('unlock')(n) or (owned(n) and n.get('text')=='Find matching accounts')]
tap(unlock)
def selected_account(n):
    return owned(n) and n.get('text') == 'Test account · fixture'

accounts = find(selected_account, 'matching account', 6, frame=True)
assert not any('decoy' in n.get('text','') for n in accounts)
choices = [n for n in accounts if selected_account(n)]
assert len(choices) == 1
tap(choices[0])
question = 'Fill only the authenticator code?' if one_time else 'Fill username and password?'
confirmation = find(lambda n: owned(n) and n.get('text') == question, 'native confirmation', frame=True)
if one_time:
    # Avoid confirming on a boundary. The target checks only the current window.
    remaining=30-(int(adb('shell','date','+%s').strip())%30)
    if remaining<6:
        time.sleep(remaining+0.3)
        confirmation = ui()
# Recheck action, target, identity and button in the same frame after waiting.
dialog = [node for node in confirmation if owned(node)]
assert sum(n.get('text') == question for n in dialog) == 1, 'Unexpected confirmation action'
assert sum(n.get('text') == target + '\n\nfixture' for n in dialog) == 1, 'Unexpected recipient'
approve = [n for n in dialog if n.get('resource-id') == 'android:id/button1']
assert len(approve) == 1, 'Ambiguous confirmation control'
print('Seconds between offer and approval',round(time.monotonic()-opened,1))
tap(approve[0])
if one_time:
    find(lambda n:n.get('package')==target and n.get('text')=='Test code matched','fill result',6)
    print('Android authenticator code verified independently by the test app')
    sys.exit(0)
print('Confirmed the approved synthetic identity once',flush=True)
find(lambda n:n.get('package')==target and n.get('text')=='Both test fields match','fill result',6)
print('Android Autofill: signed target matched, wrong certificate excluded, both fields confirmed')
