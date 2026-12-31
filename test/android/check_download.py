"""Authenticate exactly one preview APK before running any emulator step."""
import hashlib
import json
from pathlib import Path
import re
import sys

from upgrade import verified_code


def match_release(release, version, folder):
    if release.get('tagName') != version:
        raise ValueError('Wrong preview tag')
    files = release['assets']
    candidates = [a for a in files if a['name'].endswith('-android-arm64-preview.apk')]
    manifests = [a for a in files if a['name'] == 'SHA256SUMS']
    if len(candidates) != 1 or len(manifests) != 1:
        raise ValueError('Expected one Android preview APK and one manifest')
    asset = candidates[0]
    name = asset['name']
    if not re.fullmatch(r'KeyTomo-[0-9]+(?:[.][0-9]+){2}-android-arm64-preview[.]apk', name):
        raise ValueError('Unexpected preview APK name')
    apk = folder / name
    if list(folder.glob('KeyTomo-*.apk')) != [apk]:
        raise ValueError('Unexpected local APK set')
    for entry in (manifests[0], asset):
        path = folder / entry['name']
        if path.is_symlink() or not path.is_file() or entry.get('state') != 'uploaded':
            raise ValueError('Expected a regular uploaded asset')
        with path.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        if entry.get('digest') != 'sha256:' + digest:
            raise ValueError('Release digest mismatch')
    apk_digest = asset['digest'].removeprefix('sha256:')
    lines = (folder / 'SHA256SUMS').read_text().splitlines()
    if [line for line in lines if line.endswith('-android-arm64-preview.apk')] != [apk_digest + '  ' + name]:
        raise ValueError('Expected one matching checksum for the signed APK')
    return apk


if __name__ == '__main__':
    selected = match_release(json.load(sys.stdin), sys.argv[1], Path.cwd())
    print('Verified release metadata, APK digest and single preview signer for', verified_code(selected))
