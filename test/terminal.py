"""Drive the CLI via a real pseudo-terminal with a disposable vault and HOME."""
import os
import pty
import secrets
import select
import subprocess
import tempfile
from pathlib import Path

master = secrets.token_hex(16)
value = secrets.token_hex(10)


def drive(args, pairs, expected):
    reader, writer = pty.openpty()
    transcript = b''
    proc = subprocess.Popen(['node', 'cli/bwu.mjs', *args], stdin=writer,
                            stdout=writer, stderr=writer, env={**os.environ, 'HOME': home})
    os.close(writer)
    try:
        for prompt, response in [*pairs, (expected, None)]:
            part = b''
            while prompt.encode() not in part:
                assert select.select([reader], [], [], 10)[0], prompt
                block = os.read(reader, 4096)
                assert block, prompt
                part += block
            transcript += part
            if response is not None:
                os.write(reader, response.encode() + b'\r')
        assert proc.wait(timeout=5) == 0
        assert master.encode() not in transcript
        if '--reveal' not in args:
            assert value.encode() not in transcript
    finally:
        os.close(reader)
        if proc.poll() is None:
            proc.kill()
            proc.wait()


with tempfile.TemporaryDirectory() as home:
    server = subprocess.Popen(['node', 'test/local.mjs'], stdout=subprocess.PIPE, text=True)
    try:
        _, _, _, url, _, code = server.stdout.readline().split()
        drive(['setup'], [('1 / 2 / 3', '1'), ('服务根地址', url), ('邮箱', 'test@example.org'),
                          ('一次性初始化码', code), ('主密码', master), ('再输入一次主密码', master)], '已连接')
        cfg = Path(home, '.bwu-next', 'profile.json')
        assert cfg.stat().st_mode & 0o077 == 0
        assert master not in cfg.read_text() and code not in cfg.read_text()
        auth = [('主密码', master)]
        drive(['add'], auth + [('名称', 'Demo'), ('网址', 'https://example.org'),
                              ('账号', 'demo'), ('自动生成）', value)], '-')
        drive(['get', 'Demo'], auth, '[redacted]')
        drive(['get', 'Demo', '--reveal'], auth, value)
        print('CLI setup, hidden input, add, redaction and reveal OK')
    finally:
        server.terminate()
        server.wait()
