"""Read an encrypted file with no configured vault, no network and an isolated PTY."""
import os
from pathlib import Path
import pty
import secrets
import select
import subprocess
import tempfile
from pty_finish import finish

with tempfile.TemporaryDirectory() as tmp:
    home=Path(tmp)
    env={'HOME':tmp,'PATH':os.environ['PATH'],'KEYTOMO_LANG':'en'}
    password=secrets.token_hex(20)
    data=subprocess.run(['node','--input-type=module','-e',"""
      import {createBackup} from './ui/backup.js'
      import {readFileSync} from 'node:fs'
      const source={type:1,name:'private-label',login:{password:'hidden-value'}}
      process.stdout.write(await createBackup([source,source],readFileSync(0,'utf8')))
    """],input=password.encode(),capture_output=True,check=True,env=env).stdout
    path=home/'vault.json'
    path.write_bytes(data)
    # Fail even if a future network call swallows its exception.
    hook=home/'offline.cjs'
    hook.write_text("global.fetch=()=>process.exit(92);require('node:net').Socket.prototype.connect=()=>process.exit(93)")
    command=['node','--require',str(hook),'cli/bwu.mjs','verify-backup',str(path)]
    for supplied,ok in [(password,True),(password+'x',False)]:
        r,w=pty.openpty()
        child=subprocess.Popen(command,stdin=w,stderr=w,stdout=subprocess.PIPE,env=env)
        os.close(w)
        try:
            prompt=b''
            while b'Backup password' not in prompt:
                assert select.select([r],[],[],5)[0]
                prompt+=os.read(r,1024)
            os.write(r,supplied.encode()+b'\r')
            status,tail=finish(child,r,12)
            output=child.stdout.read()
            assert all(x not in prompt+tail+output for x in (password.encode(),b'private-label',b'hidden-value',b'vault.json'))
            if ok:
                assert status==0 and b'Items 2, attachments 0' in output and b'Nothing restored' in output
            else:
                assert status==1 and not output
        finally:
            os.close(r)
            if child.poll() is None:
                child.kill()
                child.wait()
            child.stdout.close()
    for extra in [[],['--password','disallowed']]:
        result=subprocess.run(command+extra,input=b'not from a terminal\n',capture_output=True,env=env)
        assert result.returncode==1 and not result.stdout
    assert path.read_bytes()==data and set(home.iterdir())=={hook,path}
    print('No-profile backup verification, hidden prompts, wrong password and non-TTY denial OK')
