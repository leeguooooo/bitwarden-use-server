"""Read-only checks before Firefox receives a downloaded unsigned add-on."""
import hashlib
import json
import zipfile


def verified_package(root, version, digest):
    package = root / 'keytomo-firefox-unsigned.zip'
    if package.is_symlink() or not package.is_file() or hashlib.sha256(package.read_bytes()).hexdigest() != digest:
        raise ValueError('Firefox candidate missing or changed after download')
    with zipfile.ZipFile(package) as archive:
        names = archive.namelist()
        if len(names) != len(set(names)):
            raise ValueError('Duplicate Firefox ZIP entries')
        manifest = json.loads(archive.read('manifest.json'))
        if (manifest.get('version') != version[1:].split('-')[0] or
                manifest.get('manifest_version') != 3 or
                manifest['browser_specific_settings']['gecko']['id'] != 'keytomo@leeguoo.com'):
            raise ValueError('Unexpected Firefox version or extension ID')
        if manifest.get('permissions') != ['activeTab', 'scripting'] or any(
                manifest.get(key) for key in ('host_permissions', 'optional_host_permissions',
                                              'optional_permissions', 'content_scripts', 'background')):
            raise ValueError('Unexpected Firefox permissions or injection')
        for name in ['extension.js', 'app.js', 'client.js', 'index.html']:
            if archive.read(name) != (root / 'ui' / name).read_bytes():
                raise ValueError('Firefox candidate differs from pinned source: ' + name)
    return package
