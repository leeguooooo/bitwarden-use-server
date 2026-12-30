"""Use disposable credentials and a real PTY. The echo helper's output must stay private."""
import hashlib
import json
import os
import pty
import re
import secrets
import select
import subprocess
import tempfile
from pathlib import Path

password = secrets.token_hex(16)
master = secrets.token_hex(20)


def drive(argv, steps, success=True):
    reader, writer = pty.openpty()
    proc = subprocess.Popen(['node', 'cli/bwu.mjs', '--lang', 'en', *argv],
                            stdin=writer, stdout=writer, stderr=writer,
                            env={'PATH': os.environ['PATH'], 'HOME': str(home)})
    os.close(writer)
    transcript = b''
    try:
        for prompt, answer in steps:
            chunk = b''
            while True:
                assert select.select([reader], [], [], 20)[0], prompt
                data = os.read(reader, 4096)
                assert data, prompt
                chunk += data
                match = re.search(prompt, chunk)
                if match:
                    break
            transcript += chunk
            if answer is not None:
                os.write(reader, (answer(match) if callable(answer) else answer).encode() + b'\r')
        assert (proc.wait(timeout=10) == 0) == success
        assert password.encode() not in transcript
        assert master.encode() not in transcript
        return transcript
    finally:
        os.close(reader)
        if proc.poll() is None:
            proc.kill()
            proc.wait()


with tempfile.TemporaryDirectory() as folder:
    home = Path(folder).resolve()
    server = subprocess.Popen(['node', 'test/local.mjs'], stdout=subprocess.PIPE, text=True)
    try:
        _, _, _, url, _, code = server.stdout.readline().split()
        drive(['setup'], [(b'Choose 1 / 2 / 3', '1'), (b'Server root URL', url),
                          (b'Email', 'test@example.org'), (b'One-time setup code', code),
                          (b'Master password', master), (b'Confirm master password', master),
                          (b'Connected', None)])
        added = drive(['add'], [(b'Master password', master), (b'Name', 'Fixture'),
                                (b'URL', 'https://example.org'), (b'Username', 'synthetic'),
                                (b'blank to generate', password), (br'[\da-f-]{36}', None)])
        item = re.search(br'[\da-f-]{36}', added)[0].decode()
        helper = Path('/bin/cat').resolve()
        policy = home / '.bwu-next' / 'agents.json'
        policy.touch(mode=0o600)
        policy.write_text(json.dumps([dict(item=item, executable=str(helper), argv=[],
                                         sha256=hashlib.sha256(helper.read_bytes()).hexdigest(),
                                         email='test@example.org', origin=url)]))
        argv = ['run', item, '--', str(helper)]
        challenge = br'enter ([a-f0-9]{8}) within'
        drive(argv, [(b'Master password', master), (challenge, 'yes'), (b'Canceled', None)], success=False)
        drive(argv, [(b'Master password', master), (challenge, lambda m: m[1].decode()),
                     (b'Helper exited successfully', None)])
        print('Interactive approval, cancellation, stdout suppression and password input OK')
    finally:
        server.terminate()
        server.wait()
