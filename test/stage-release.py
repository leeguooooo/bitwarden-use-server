"""Local fake draft API. No tokens, network or existing releases."""
import hashlib
from pathlib import Path
import runpy
import tempfile
import unittest

stage=runpy.run_path(str(Path(__file__).resolve().parents[1]/'scripts/stage-release.py'))['stage']
tag='v1.2.3-preview.1'
sha='a'*40


class DraftTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        artifact=self.root/'keytomo-extension.zip'
        artifact.write_bytes(b'synthetic build')
        line=hashlib.sha256(artifact.read_bytes()).hexdigest()+'  '+artifact.name+'\n'
        self.side=self.root/(artifact.name+'.sha256')
        self.side.write_text(line)
        (self.root/'SHA256SUMS').write_text(line)
        self.files=list(self.root.iterdir())
        self.draft=dict(isDraft=True,tagName=tag,targetCommitish=sha,databaseId=32,assets=[])
        self.calls=[]

    def upload(self,files):
        self.calls.append([p.name for p in files])
        for file in files:
            self.assertNotIn(file.name,[a['name'] for a in self.draft['assets']])
            self.draft['assets'].append(dict(name=file.name,size=file.stat().st_size,state='uploaded',
                digest='sha256:'+hashlib.sha256(file.read_bytes()).hexdigest()))
        return 0

    def exercise(self,send=None):
        return stage(self.files,tag,sha,lambda:self.draft,send or self.upload,lambda _:None)

    def test_repeating_and_resuming(self):
        self.assertEqual(self.exercise(),3)
        self.assertEqual(self.calls[-1],['SHA256SUMS'])
        self.assertEqual(self.exercise(),0)
        self.assertEqual(len(self.calls),2)
        self.draft['assets'].pop(0)
        self.assertEqual(self.exercise(),1)
        self.assertEqual(self.calls[-1],['keytomo-extension.zip'])

    def test_no_clobber_or_incorrect_target(self):
        self.upload([self.side])
        self.calls.clear()
        for change in [dict(isDraft=False),dict(targetCommitish='b'*40),dict(tagName='v2.1.0')]:
            with self.subTest(change=change),self.assertRaises(ValueError):
                stage(self.files,tag,sha,lambda:{**self.draft,**change},self.upload)
        self.draft['assets'][0]['digest']='sha256:'+'0'*64
        with self.assertRaisesRegex(ValueError,'conflicting'):
            self.exercise()
        self.assertFalse(self.calls)

    def test_local_errors_stop_before_network(self):
        self.side.write_text('broken')
        with self.assertRaisesRegex(ValueError,'Wrong checksum'):
            stage(self.files,tag,sha,lambda:self.fail('unexpected API call'),self.upload)
        self.files.append(self.root/'credentials.json')
        self.files[-1].write_text('example')
        with self.assertRaisesRegex(ValueError,'Unexpected release filename'):
            self.exercise()
        self.assertFalse(self.calls)

    def test_interrupted_upload_not_replayed(self):
        def partial(files):
            self.upload(files[:1])
            return 1
        with self.assertRaisesRegex(ValueError,'Unverified'):
            self.exercise(partial)
        self.assertEqual(len(self.calls),1)
        self.assertEqual(self.exercise(),2)
        self.assertEqual(self.calls[-2:],[[self.side.name],['SHA256SUMS']])

    def test_changed_draft_or_wrong_remote_bytes_stop_before_manifest(self):
        for bad in ['identity','size']:
            self.draft.update(databaseId=32,assets=[])
            self.calls.clear()
            def changed(files):
                self.upload(files)
                if bad=='identity':
                    self.draft['databaseId']=33
                else:
                    self.draft['assets'][0]['size']+=1
                return 0
            with self.subTest(fault=bad),self.assertRaises(ValueError):
                self.exercise(changed)
            self.assertEqual(len(self.calls),1)


if __name__=='__main__':
    unittest.main()
