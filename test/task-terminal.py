"""Disposable PTY and in-memory server. No real credentials or account files."""
import json
import os
from pathlib import Path
import pty
import re
import secrets
import select
import subprocess
import tempfile
from pty_finish import finish

def exchange(**message):
    server.stdin.write(json.dumps(message)+'\n')
    server.stdin.flush()
    assert select.select([server.stdout], [], [], 12)[0]
    reply=server.stdout.readline().strip()
    assert reply
    return reply

def drive(args, steps, final, ok=True, command_name='task'):
    fd, terminal=pty.openpty()
    command=[os.environ['TEST_KEYTOMO']] if 'TEST_KEYTOMO' in os.environ else ['node','cli/bwu.mjs']
    member = args[0] in ('inbox','request')
    child_env = {**env,'HOME':str(requester)} if member else env
    child=subprocess.Popen([*command,'--lang','en',command_name,*args],env=child_env,
                           stdin=terminal,stdout=terminal,stderr=terminal)
    os.close(terminal)
    transcript=b''
    try:
        prompts = [(b'Expected server origin',data['origin']),(b'Member invitation link',data['link'])] if member else [(b'Master password',master)]
        for pattern,answer in [*prompts,*steps]:
            part=b''
            while not (match:=re.search(pattern,part)):
                assert select.select([fd],[],[],12)[0]
                chunk=os.read(fd,4096)
                assert chunk
                part+=chunk
            transcript+=part
            response=answer(match) if callable(answer) else answer
            os.write(fd,response.encode()+b'\r')
        status, tail=finish(child,fd,12)
        transcript+=tail
        for bad in [master,value,other,'SELECTED_FIELD','SECOND_FIELD',*data['link'].split('.')[-2:]]:
            assert bad.encode() not in transcript
        assert (status==0)==ok and final in transcript
        return transcript
    finally:
        os.close(fd)
        if child.poll() is None:
            child.kill()
            child.wait()

with tempfile.TemporaryDirectory() as temp:
    home=Path(temp).resolve()
    env={'PATH':os.environ['PATH'],'HOME':str(home)}
    master=secrets.token_hex(24)
    value='synthetic-'+secrets.token_hex(18)
    other=secrets.token_hex(12)
    requester=home/'requester'
    requester.mkdir(mode=0o700)
    server=subprocess.Popen(['node','test/task-fixture.mjs'],stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE,text=True,env=env)
    try:
        data=json.loads(exchange(action='start',master=master,value=value,other=other))
        profile=home/'.bwu-next'/'profile.json'
        profile.parent.mkdir(mode=0o700)
        profile.touch(mode=0o600)
        profile.write_text(json.dumps({k:data[k] for k in ('origin','email')}))
        result=drive(['grant',data['resource'],data['member'],'check-status','10'],
                     [(b'Type grant','grant')],b'One request allowed')
        task=re.search(rb'One request allowed. Use task ID ([a-f0-9-]{36})',result)[1].decode()
        helper=str(Path('/usr/bin/grep').resolve())
        drive(['bind',task,'--',helper,'-Exq','^[{]"[A-Z_]+":"synthetic-[a-f0-9]+"[}]$'],
              [(b'Variable names','SELECTED_FIELD'),(b'Type bind','bind')],b'Local helper bound')
        assert exchange(action='status',id=task)=='ready'
        drive(['inbox'],[],task.encode())
        drive(['request',task],[(b'Type request','request')],b'Request submitted')
        assert exchange(action='status',id=task)=='requested'
        assert not list(requester.iterdir())
        action=['approve',task]
        prompt=br'Enter ([a-f0-9]{8}) to confirm'
        drive(action,[(prompt,'no')],b'Canceled',False)
        assert exchange(action='status',id=task)=='requested'
        drive(action,[(prompt,lambda match:match[1].decode())],b'local program succeeded')
        assert exchange(action='status',id=task)=='succeeded'
        drive(['inbox'],[],b'Succeeded')
        drive(['review',data['member']],[],b'1 / 1 / 1 / 0',command_name='team')
        drive(action,[],b'Task not authorized',False)
        issued=drive(['issue',data['resource'],data['member'],'nightly','10','1','--',helper,
                      '-Exq','^[{]"[A-Z_]+":"synthetic-[a-f0-9]+"[}]$'],
                     [(b'Variable names','SELECTED_FIELD'),(prompt,lambda match:match[1].decode())],
                     b'Issued scheduled grant',command_name='machine')
        grant=re.search(rb'Issued scheduled grant ([a-f0-9-]{36})',issued)[1].decode()
        command=[env_bin] if (env_bin:=os.environ.get('TEST_KEYTOMO')) else ['node','cli/bwu.mjs']
        for expected in (True,False):
            run=subprocess.run([*command,'--lang','en','machine','run',grant],env=env,
                               stdin=subprocess.DEVNULL,capture_output=True,timeout=12)
            output=run.stdout+run.stderr
            assert (run.returncode==0)==expected and (b'Program ran once' in output)==expected
            for hidden in [master,value,other,'SELECTED_FIELD','SECOND_FIELD','Master password']:
                assert hidden.encode() not in output
        drive(['history',grant],[],b'Succeeded',command_name='machine')
        print('Machine consent, noninteractive delivery, usage limit and receipt verified')
        print('Real terminal grant, local binding, cancellation, single delivery and no member read verified')
    finally:
        server.stdin.close()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.terminate()
            server.wait()
