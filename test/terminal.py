"""Drive the CLI via a real pseudo-terminal with a disposable vault and HOME."""
import os
from pty_finish import finish
import json
import zipfile
import re
import pty
import secrets
import select
import subprocess
import tempfile
import sys
from pathlib import Path

master = secrets.token_hex(16)
value = secrets.token_hex(10)


def drive(args, pairs, expected, *, output=None):
    reader, writer = pty.openpty()
    transcript = b''
    command = [os.environ['TEST_KEYTOMO']] if 'TEST_KEYTOMO' in os.environ else ['node', 'cli/bwu.mjs']
    proc = subprocess.Popen([*command, *args], stdin=writer,
                            stdout=output if output is not None else writer, stderr=writer, env={**os.environ, 'HOME': home, 'KEYTOMO_LANG':'zh-CN'})
    os.close(writer)
    try:
        for prompt, response in [*pairs, *([(expected, None)] if expected else [])]:
            part = b''
            while prompt.encode() not in part:
                assert select.select([reader], [], [], 10)[0], prompt
                block = os.read(reader, 4096)
                assert block, prompt
                part += block
            transcript += part
            if response is not None:
                os.write(reader, response.encode() + b'\r')
        status, tail = finish(proc, reader)
        transcript += tail
        assert status == 0
        assert master.encode() not in transcript
        if args[:1] == ['restore'] or args[:2] == ['server', 'restore']:
            assert re.search('备份创建时间 '.encode() + rb'\d{4}-\d{2}-\d{2}T[0-9:.]+Z', transcript)
        for prompt,secret in pairs:
            if '密码' in prompt or '初始化码' in prompt:
                assert secret.encode() not in transcript
        if '--reveal' not in args:
            assert value.encode() not in transcript
        return transcript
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
        drive(['server','status'], [], '已初始化')
        drive(['server','doctor'], [], '服务检查通过')
        drive(['--lang','en','server','doctor'], [], 'Health checks passed')
        drive(['--lang','ja','server','doctor'], [], '正常に動作しています')
        auth = [('主密码', master)]
        drive(['add'], auth + [('名称', 'Demo'), ('网址', 'https://example.org'),
                              ('账号', 'demo'), ('自动生成）', value)], '-')
        drive(['get', 'Demo'], auth, '[redacted]')
        drive(['get', 'Demo', '--reveal'], auth, value)
        if '--account' in sys.argv:
            def identifier(transcript):
                return re.search(rb'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', transcript)[0].decode()
            item = identifier(drive(['list'], auth, 'Demo'))
            created = drive(['team', 'create'], auth + [('项目 ID', 'example'),('环境（服务端可见）','stage'),
                ('变量名（隐藏输入）','DEMO_KEY'),('新值（隐藏输入）',value),('再次输入新值',value),
                ('确认请输入 create','create')], '已完成')
            resource = identifier(created)
            assert b'DEMO_KEY' not in created
            drive(['team','list'],auth,resource)
            group = identifier(drive(['team','group-create'],auth+[('组名（隐藏输入）','Example'),('确认请输入 group-create','group-create')],'已完成'))
            drive(['team','group-attach',group,resource],auth+[('确认请输入 group-attach','group-attach')],'已完成')
            drive(['team','group-list'],auth,resource)
            drive(['team','group-delete',group],auth+[('确认请输入 group-delete','group-delete')],'已完成')
            drive(['team','remove',resource],auth+[('确认请输入 remove','remove')],'已完成')
            for bucket in ('archive','trash'):
                drive([bucket, 'move', item], auth + [('输入 '+bucket+' 确认',bucket)], '已将')
                drive([bucket, 'list'], auth, 'Demo')
                drive([bucket, 'restore', item], auth + [('输入 restore 确认','restore')], '已恢复')
                drive(['get', 'Demo', '--reveal'], auth, value)
            drive(['versions','enable',item], auth + [('输入 enable 确认','enable')], '条目版本已更新')
            drive(['versions','disable',item], auth + [('输入 disable 确认','disable')], '条目版本已更新')
            path = Path(home, 'test file.bin')
            path.write_bytes(bytes(range(256)))
            result = drive(['attachment', 'upload', item, str(path)], auth, '已上传附件')
            file_id = identifier(result)
            drive(['attachment', 'list', item], auth, 'test file.bin')
            output = Path(home, 'download.bin')
            drive(['attachment', 'download', item, file_id, str(output)], auth, '已保存明文附件')
            assert output.stat().st_mode & 0o077 == 0 and output.read_bytes() == path.read_bytes()
            drive(['attachment', 'remove', item, file_id], auth + [('输入 remove 确认','remove')], '附件已删除')
            drive(['attachment', 'list', item], auth, '没有附件')
            print('CLI attachment round trip OK')
        if '--account' in sys.argv:
            csv = Path(home, 'apple.csv')
            csv.write_text('Title,URL,Username,Password,Notes,OTPAuth\nAppleDemo,https://example.org,user,'+value+',,')
            drive(['import', str(csv), '--preview'], auth, '拟导入 1 条')
            drive(['import', str(csv)], auth + [('输入 import 确认','import')], '已导入 1 条')
            drive(['import', str(csv), '--preview'], auth, '疑似重复 1 条')
            drive(['get', 'AppleDemo', '--reveal'], auth, value)
            archive = Path(home, 'vault.1pux')
            login = dict(categoryUuid='001',state='active',overview=dict(title='OneDemo'),
                         details=dict(loginFields=[dict(designation='password',fieldType='P',value=value)]))
            login['details']['sections']=[dict(title='Files',fields=[dict(title='Ticket',value=dict(file=dict(documentId='extra',fileName='ticket.txt',decryptedSize=6)))])]
            doc = dict(categoryUuid='006',state='active',overview=dict(title='OneFile'),
                       details=dict(documentAttributes=dict(documentId='example',fileName='sample.bin',decryptedSize=4)))
            with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
                z.writestr('files/example___sample.bin',b'test')
                z.writestr('files/extra___ticket.txt',b'ticket')
                z.writestr('export.attributes',json.dumps(dict(version=3)))
                z.writestr('export.data',json.dumps(dict(accounts=[dict(vaults=[dict(items=[login,doc])])])))
            report=drive(['import',str(archive),'--preview'], auth, '含独立文档 1 个')
            assert '含条目附件 1 个'.encode() in report and b'ticket.txt' not in report
            drive(['import',str(archive)], auth + [('输入 import 确认','import')], '已导入 2 条')
            drive(['import',str(archive),'--preview'],auth,'疑似重复 2 条')
            drive(['get','OneDemo','--reveal'], auth, value)
            source = identifier(drive(['search','OneDemo'], auth, 'OneDemo'))
            target = identifier(drive(['search','AppleDemo'], auth, 'AppleDemo'))
            drive(['versions','enable',source], auth + [('输入 enable 确认','enable')], '条目版本已更新')
            drive(['links','add',source,target], auth + [('输入 add 确认','add')], '关联已更新')
            history=drive(['versions','list',source],auth,'-')
            version=re.search(rb'\b[0-9a-f]{32}\b',history)[0].decode()
            drive(['versions','restore',source,version,'--with-folder'],
                  auth + [('还原字段和原位置，保留当前附件。输入 restore 确认','restore')], '条目版本已更新')
            drive(['versions','disable',source], auth + [('输入 disable 确认','disable')], '条目版本已更新')
            print('CLI version selection and original location confirmation OK')
            drive(['links','add',source,target], auth + [('输入 add 确认','add')], '关联已更新')
            drive(['links','list',target], auth, '<- '+source)
            print('CLI Apple CSV and 1Password 1PUX import, preview and duplicate detection OK')
            second_path=Path(home,'second-file.bin')
            second_path.write_bytes(b'synthetic-second')
            for entry_path in [path,second_path]:
                drive(['attachment','upload',source,str(entry_path)],auth,'已上传附件')
        backup_key = secrets.token_hex(16)
        backup = Path(home, 'encrypted.json')
        drive(['server','backup', str(backup)], auth + [('独立备份密码', backup_key), ('确认备份密码', backup_key)], '已备份')
        assert backup.stat().st_mode & 0o077 == 0 and value not in backup.read_text()
        drive(['restore', str(backup)], auth + [('备份密码', backup_key)], '待恢复 0 条')
        server.terminate()
        server.wait()
        server = subprocess.Popen(['node', 'test/local.mjs'], stdout=subprocess.PIPE, text=True)
        _, _, _, dest, _, setup = server.stdout.readline().split()
        drive(['setup'], [('1 / 2 / 3','1'),('服务根地址',dest),('邮箱','target@example.org'),
                         ('一次性初始化码',setup),('主密码',master),('再输入一次主密码',master)],'已连接')
        drive(['server','restore', str(backup)], auth + [('备份密码', backup_key), ('输入 restore 确认新增', 'restore')], '已恢复并核验')
        drive(['get','Demo','--reveal'], auth, value)
        if '--account' in sys.argv:
            restored_source = identifier(drive(['search','OneDemo'], auth, 'OneDemo'))
            restored_target = identifier(drive(['search','AppleDemo'], auth, 'AppleDemo'))
            attachment_rows=drive(['attachment','list',restored_source],auth,'second-file.bin')
            assert b'test file.bin' in attachment_rows and b'ticket.txt' in attachment_rows
            filtered=drive(['search','file:"test file"','has:file','-type:note','sort:recent'],auth,'OneDemo')
            assert restored_source.encode() in filtered and restored_target.encode() not in filtered
            assert b'test file.bin' not in filtered and b'ticket.txt' not in filtered
            drive(['restore',str(backup)],auth+[('备份密码',backup_key)],'待恢复 0 条')
            print('CLI multi-file restore and idempotent preview OK')
            assert source != restored_source and target != restored_target
            drive(['links','list',restored_source], auth, '-> '+restored_target)
            drive(['links','remove',restored_source,restored_target], auth + [('输入 remove 确认','remove')], '关联已更新')
            drive(['get','AppleDemo','--reveal'], auth, value)
            print('CLI cross-vault reference remap and unlink OK')
            drive(['add'],auth+[('名称','Guide'),('网址','https://github.com/login?next=sensitive-example'),
                                 ('账号','nobody'),('自动生成）',value)],'-')
            guide = drive(['review','--options'],auth,'https://docs.github.com/')
            assert b'sensitive-example' not in guide and b'nobody' not in guide
            print('CLI fixed sign-in guide and privacy check OK')
            logs=drive(['activity'],auth,'登录成功')
            assert '会话已移除'.encode() in logs and master.encode() not in logs
            assert b'example.org' not in logs
            with tempfile.TemporaryFile() as out:
                prompts=drive(['activity','--json','--after','0'],auth,None,output=out)
                out.seek(0)
                report=out.read()
            events=json.loads(report)
            assert set(events)=={'through','droppedThrough','gap','data'}
            assert any(e['kind']=='signed_in' and e['current'] for e in events['data'])
            assert dest.encode() in prompts and dest.encode() not in report
            for private in (master.encode(),value.encode(),b'example.org',b'BW_SESSION'):
                assert private not in report and private not in prompts
            with tempfile.TemporaryFile() as out:
                drive(['activity','--failures','--json'],auth,None,output=out)
                out.seek(0)
                denials=json.load(out)
            assert denials['intervalMs']==900000 and denials['cap']==64 and denials['data']==[]
            print('Session history, private prompts and parseable JSON OK')
            drive(['security'], auth, '两步验证')
            drive(['reset-access'],auth + [('输入 RESET 确认','RESET')], '全部链接和会话已撤销')
            drive(['get','Demo','--reveal'], auth, value)
            folder=identifier(drive(['folder','create'], auth + [('文件夹名称','Fixture')], '-'))
            drive(['folder','list'], auth, 'Fixture')
            document=Path(home,'isolated document.bin')
            document.write_bytes(bytes(range(32)))
            title='title-'+secrets.token_hex(12)
            receipt=drive(['document','add',str(document),'--folder',folder],
                          auth + [('文档标题',title),('输入 add 确认','add')],'-')
            assert title.encode() not in receipt and document.name.encode() not in receipt
            doc_id,doc_file=re.findall(rb'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',receipt)
            dest_file=Path(home,'document-copy.bin')
            drive(['attachment','download',doc_id.decode(),doc_file.decode(),str(dest_file)],auth,'已保存明文附件')
            assert dest_file.read_bytes()==document.read_bytes()
            print('Encrypted standalone document and returned file ID verified')
            drive(['revoke-sessions'], auth + [('输入 revoke 确认','revoke')], '所有会话已注销')
            new = secrets.token_hex(16)
            drive(['change-password'],auth + [('新主密码',new), ('确认新主密码',new), ('输入 change 确认','change')], '主密码已更改')
            drive(['--lang','en','get','Demo','--reveal'], [('Master password', new)], value)
            drive(['--lang','ja','get','Demo'], [('マスターパスワード', new)], '[redacted]')
            print('CLI account, folders and locale overrides OK')
        print('CLI encrypted backup and cross-account restore OK')
        print('CLI setup, hidden input, add, redaction and reveal OK')
    finally:
        server.terminate()
        server.wait()
