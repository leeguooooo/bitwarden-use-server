"""Real CLI, private disposable HOME and synthetic loopback owner."""
import json
import os
import re
import shutil
from contextlib import contextmanager
from pathlib import Path
import pty
import secrets
import select
import subprocess
import tempfile
from pty_finish import finish

def exchange(action, value=None):
    server.stdin.write(json.dumps(dict(action=action, value=value)) + '\n')
    server.stdin.flush()
    assert select.select([server.stdout], [], [], 15)[0]
    line = server.stdout.readline().strip()
    assert line
    return line

def drive(args, steps, result):
    reader, writer = pty.openpty()
    executable = [os.environ['TEST_KEYTOMO']] if 'TEST_KEYTOMO' in os.environ else ['node','cli/bwu.mjs']
    process = subprocess.Popen([*executable,'--lang','en','recovery',*args], stdin=writer,stdout=writer,
                               stderr=writer,env={**env,'KEYTOMO_RECOVERY_PREVIEW':'1'})
    os.close(writer)
    transcript = b''
    hidden = []
    try:
        for label, value in steps:
            chunk = b''
            while label.encode() not in chunk:
                assert select.select([reader], [], [], 15)[0], label
                block = os.read(reader, 4096)
                assert block, label
                chunk += block
            transcript += chunk
            if value is None:
                value = exchange('code')
            hidden.append(value.encode())
            os.write(reader, value.encode()+b'\r')
        status, tail = finish(process, reader, 15)
        transcript += tail
        assert status == 0 and result.encode() in transcript
        assert all(x not in transcript for x in hidden if x not in (b'ENABLE', b'RESTORE', b'REVOKE'))
        if kit.exists():
            assert kit.stat().st_mode & 0o777 == 0o600
            material = json.loads(kit.read_bytes())
            for key in ['wrappingKey','signingKey']:
                assert material[key].encode() not in transcript
    finally:
        os.close(reader)
        if process.poll() is None:
            process.kill()
            process.wait()

def inbox_line(receiver):
    assert select.select([receiver.stdout], [], [], 8)[0], 'No independent receipt'
    line = receiver.stdout.readline().decode().strip()
    assert line
    return line

@contextmanager
def inbox(env, resume=None):
    args = ['node','scripts/recovery-inbox.mjs']
    if resume:
        args.extend(['--resume',str(resume)])
    listener = subprocess.Popen(args, stdout=subprocess.PIPE, bufsize=0,
                                env={**env,'KEYTOMO_RECOVERY_PREVIEW':'1','KEYTOMO_LANG':'en'})
    try:
        key, path = inbox_line(listener).split('=',1)
        assert key == 'KEYTOMO_RECOVERY_INBOX'
        assert re.fullmatch(r'/(?:private/)?tmp/keytomo-inbox-[a-zA-Z0-9]{6}',path)
        directory = Path(path)
        assert directory.resolve()==directory and directory.stat().st_uid==os.getuid()
        assert directory.stat().st_mode & 0o777 == 0o700
        assert inbox_line(listener)=='Local recovery inbox · UTC'
        yield listener, directory
    finally:
        listener.terminate()
        listener.wait(timeout=8)

def notice(receiver, expected):
    line = inbox_line(receiver)
    assert re.fullmatch(r'[0-9T:.Z-]+ · '+re.escape(expected),line), 'Unexpected notice format'

def exercise(home,env,receiver,folder):
    global server, kit
    server = subprocess.Popen(['node','test/recovery-fixture.mjs'], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, text=True, env={**env,'KEYTOMO_RECOVERY_INBOX':str(folder)})
    try:
        password, new = secrets.token_hex(20), secrets.token_hex(20)
        config = json.loads(exchange('start', password))
        profile = home/'.bwu-next'/'profile.json'
        profile.parent.mkdir(mode=0o700)
        profile.touch(mode=0o600)
        profile.write_text(json.dumps(config))
        kit = home/'offline-kit.json'
        auth = [('Master password',password),('Authenticator or one-time',None)]
        fresh = ('Enter a fresh six-digit',None)
        drive(['enable',str(kit)], auth+[('Type ENABLE','ENABLE'),fresh], 'read back and activated')
        notice(receiver,'Recovery enabled')
        drive(['status'], auth, 'Vault recovery on')
        drive(['check',str(kit)], auth, 'Active version and signing key match')
        profile.unlink()
        profile.parent.rmdir()
        drive(['restore',str(kit),'--new-device'], [('original server origin',config['origin']),
              ('original account email',config['email']),('New master password',new),
              ('Confirm new master password',new),('Type RESTORE','RESTORE'),fresh], 'Recovery completed')
        assert not profile.exists()
        # No session or local vault profile exists when the alert arrives.
        notice(receiver,'Recovery authorized')
        notice(receiver,'Vault recovered')
        assert exchange('verify',new)=='ok'
        profile.parent.mkdir(mode=0o700)
        profile.touch(mode=0o600)
        profile.write_text(json.dumps(config))
        drive(['status'], [('Master password',new),('Authenticator or one-time',None)], 'Vault recovery off')
        drive(['alerts'], [('Master password',new),('Authenticator or one-time',None)], 'Vault recovery completed')
        print('One-use recovery file, interactive consent, hidden inputs, MFA and original vault verified')
    finally:
        server.stdin.close()
        if server.poll() is None:
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.terminate()
                server.wait()


with tempfile.TemporaryDirectory() as temp:
    home = Path(temp).resolve()
    env = {'PATH':os.environ['PATH'], 'HOME':str(home)}
    folder = None
    try:
        with inbox(env) as (receiver,folder):
            exercise(home,env,receiver,folder)
        with inbox(env,folder) as (viewer,same):
            assert same==folder
            for expected in ['Recovery enabled','Recovery authorized','Vault recovered']:
                notice(viewer,expected)
            assert not select.select([viewer.stdout], [], [], .1)[0]
        print('Separate private receiver notified before sign-in and replayed exactly three stored alerts')
    finally:
        if folder is not None:
            assert folder.resolve()==folder and folder.stat().st_uid==os.getuid()
            assert shutil.rmtree.avoids_symlink_attacks
            shutil.rmtree(folder)
