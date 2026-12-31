"""Append verified assets to an existing matching draft. Never replace or publish."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

REPO = 'leeguooooo/bitwarden-use-server'


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(path):
    result=hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda:stream.read(1024*1024),b''):
            result.update(block)
    return result.hexdigest()


def inventory(files):
    local={}
    for file in files:
        name=file.name
        require(name not in local and not file.is_symlink() and file.is_file() and file.stat().st_size>0,
                'Expected unique regular files')
        require(name=='SHA256SUMS' or re.fullmatch(
            r'(?:install[.]sh|keytomo-(?:server|(?:linux|darwin)-(?:arm64|x64))[.]tar[.]gz|'
            r'keytomo-(?:extension|firefox-unsigned|win-(?:x64|arm64))[.]zip|'
            r'KeyTomo-(?:Linux-x64-unsigned[.]deb|Windows-x64-unsigned[.]exe)|'
            r'KeyTomo-[0-9][A-Za-z0-9.-]*-aarch64-(?:linux-android|apple-(?:ios(?:-sim)?|darwin))-unsigned[.](?:apk|aab|ipa|tar[.]gz))'
            r'(?:[.]sha256)?',name),
                'Unexpected release filename')
        local[name]=file
    payloads=sorted(n for n in local if n!='SHA256SUMS' and not n.endswith('.sha256'))
    require(payloads and set(local)-{'SHA256SUMS'}==set(payloads)|{n+'.sha256' for n in payloads},
            'Every asset needs its own checksum file')
    hashes={n:digest(p) for n,p in local.items()}
    lines=[]
    for name in payloads:
        line=(hashes[name]+'  '+name+'\n').encode()
        require(local[name+'.sha256'].read_bytes()==line,'Wrong checksum for '+name)
        lines.append(line)
    if 'SHA256SUMS' in local:
        require(local['SHA256SUMS'].read_bytes()==b''.join(lines),'Wrong aggregate checksum file')
    return local,{n:(p.stat().st_size,'sha256:'+hashes[n]) for n,p in local.items()}


def stage(files, tag, commit, read, upload, pause=time.sleep):
    require(re.fullmatch(r'v[0-9]+[.][0-9]+[.][0-9]+(-[a-z0-9.]+)?',tag) and
            re.fullmatch('[a-f0-9]{40}',commit),'Invalid version or revision')
    paths,expected=inventory(files)
    draft=None

    def missing():
        nonlocal draft
        release=read()
        require(release.get('tagName')==tag and release.get('isDraft') is True and
                release.get('targetCommitish')==commit,'Missing draft for this exact revision')
        identity=release.get('databaseId')
        require(type(identity) is int and identity>0 and draft in (None,identity),'Draft changed')
        draft=identity
        remaining=set(expected)
        for asset in release['assets']:
            name=asset['name']
            if name not in expected:
                continue
            require(name in remaining and asset.get('state')=='uploaded' and
                    (asset.get('size'),asset.get('digest'))==expected[name],
                    'Refusing conflicting or incomplete asset: '+name)
            remaining.remove(name)
        return remaining

    pending=missing()
    if not pending:
        return 0
    # Send the aggregate last. A failed batch is inspected, never replayed.
    for group in (pending-{'SHA256SUMS'},pending&{'SHA256SUMS'}):
        if not group:
            continue
        group=group & missing()
        if not group:
            continue
        result=upload([paths[n] for n in sorted(group)])
        for attempt in range(4):
            outstanding=group & missing()
            if not outstanding:
                break
            if attempt<3:
                pause(2)
        require(not outstanding,'Unverified upload. Inspect the draft before resuming.')
        require(result==0,'Upload command failed although files now match. Recheck the draft.')
    require(not missing(),'Draft changed during read-back')
    return len(pending)


def main():
    env=os.environ
    require(env.get('GITHUB_REPOSITORY')==REPO and env.get('GITHUB_REF')=='refs/heads/rewrite',
            'Unexpected repository or branch')
    tag=env['VERSION']
    def read():
        return json.loads(subprocess.check_output(['gh','release','view',tag,'--repo',REPO,'--json',
            'databaseId,isDraft,tagName,targetCommitish,assets']))
    def upload(files):
        return subprocess.run(['gh','release','upload',tag,'--repo',REPO,'--',*[str(p.resolve()) for p in files]]).returncode
    files=[Path(arg) for arg in sys.argv[1:]]
    count=stage(files,tag,env['GITHUB_SHA'],read,upload)
    print('Verified',len(files),'draft assets;',count,'initially absent')


if __name__=='__main__':
    main()
