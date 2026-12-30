"""Exercise setup option 3 with real bitwarden-use and no existing user state."""
import json
import os
from pathlib import Path
import pty
import re
import select
import subprocess
import tempfile


def configure(env, language, region, prompts):
    reader, writer = pty.openpty()
    proc = subprocess.Popen(['./bin/keytomo', '--lang', language, 'setup'],
                            stdin=writer, stdout=writer, stderr=writer, env=env)
    os.close(writer)
    try:
        for prompt, answer in zip(['1 / 2 / 3', *prompts, 'bwu sync'],
                                  ['3', region, 'fixture@example.org', None]):
            output = b''
            while prompt.encode() not in output:
                assert select.select([reader], [], [], 12)[0], prompt
                chunk = os.read(reader, 4096)
                assert chunk, prompt
                output += chunk
            if answer is not None:
                os.write(reader, answer.encode() + b'\r')
        assert proc.wait(timeout=5) == 0
        return re.search(rb'export RBW_PROFILE=(bwu-[a-f0-9-]+)', output)[1].decode()
    finally:
        os.close(reader)
        if proc.poll() is None:
            proc.kill()
            proc.wait()


with tempfile.TemporaryDirectory() as home:
    env = dict(HOME=home, PATH=os.environ['PATH'], LANG='en_US.UTF-8', RBW_PROFILE='legacy')

    def config(profile):
        output = subprocess.check_output(['bwu', 'config', 'show'], env=dict(env, RBW_PROFILE=profile))
        return json.loads(output)

    subprocess.run(['bwu', 'config', 'set', 'email', 'legacy@example.org'], env=env, check=True)
    previous = config('legacy')
    assert previous['email'] == 'legacy@example.org'
    active = Path(home, '.bwu-next', 'profile.json')
    active.parent.mkdir()
    active.write_text('{"origin":"https://previous.example.org","email":"old@example.org"}')
    original = active.read_bytes()
    profiles = {}
    for language, region, expected, prompts in [
        ('en', 'us', None, ['Enter us, eu', 'Email']),
        ('ja', 'eu', 'https://api.bitwarden.eu', ['セルフホスト', 'メールアドレス']),
        ('zh-CN', 'https://vault.example.org/', 'https://vault.example.org', ['自建输入', '邮箱']),
    ]:
        name = configure(env, language, region, prompts)
        assert name not in profiles
        profiles[name] = expected
        assert config('legacy') == previous and active.read_bytes() == original
        for profile, url in profiles.items():
            state = config(profile)
            assert state['email'] == 'fixture@example.org' and state['base_url'] == url
    print('US, EU and self-hosted profiles are distinct. Both previous configurations preserved.')
