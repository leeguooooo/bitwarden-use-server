"""No APK, SDK, emulator, user files or network needed."""
import unittest
import xml.etree.ElementTree as ET

from verify_apk import A, APP, PICKERS, SERVICES, verify_manifest, compiled_picker_tasks


def fixture():
    root = ET.Element('manifest',package=APP)
    for name in ['INTERNET','USE_BIOMETRIC','HIDE_OVERLAY_WINDOWS']:
        ET.SubElement(root,'uses-permission',{A+'name':'android.permission.'+name})
    app = ET.SubElement(root,'application',{A+'allowBackup':'false',A+'usesCleartextTraffic':'false'})
    ET.SubElement(app,'activity',{A+'name':APP+'.MainActivity',A+'exported':'true'})
    for name in PICKERS:
        ET.SubElement(app,'activity',{A+'name':name,A+'exported':'false',A+'taskAffinity':'',
            A+'allowTaskReparenting':'false',A+'excludeFromRecents':'true',A+'noHistory':'true',
            A+'stateNotNeeded':'true'})
    for node in app.findall('activity'):
        if node.get(A+'name') == 'dev.keytomo.passkeys.PasskeyActivity':
            node.attrib.pop(A+'noHistory')
    for name,(permission,action,metadata) in SERVICES.items():
        service = ET.SubElement(app,'service',{A+'name':name,A+'exported':'true',A+'permission':permission})
        ET.SubElement(ET.SubElement(service,'intent-filter'),'action',{A+'name':action})
        ET.SubElement(service,'meta-data',{A+'name':metadata,A+'resource':'@xml/example'})
    return root,app


class ManifestTests(unittest.TestCase):
    def test_expected(self):
        root,_ = fixture()
        verify_manifest(ET.tostring(root))

    def test_provider_permissions_and_intent_filters_are_scoped(self):
        for index in (0,1):
            for part in ('permission','intent-filter','meta-data'):
                root,app = fixture()
                service = app.findall('service')[index]
                if part=='permission':
                    service.set(A+part,app.findall('service')[1-index].get(A+part))
                else:
                    service.remove(service.find(part))
                with self.subTest(index=index,part=part), self.assertRaises(ValueError):
                    verify_manifest(ET.tostring(root))

    def test_unsafe_visibility_and_unexpected_components(self):
        for name in PICKERS:
            for key in ('noHistory','stateNotNeeded','excludeFromRecents','exported','allowTaskReparenting','taskAffinity'):
                if key=='noHistory' and name=='dev.keytomo.passkeys.PasskeyActivity':
                    continue
                root,app = fixture()
                picker=next(node for node in app if node.get(A+'name')==name)
                picker.set(A+key,'false' if picker.get(A+key)=='true' else 'true')
                with self.subTest(name=name,key=key), self.assertRaises(ValueError):
                    verify_manifest(ET.tostring(root))
        root,app=fixture()
        ET.SubElement(app,'activity-alias',{A+'name':'other',A+'exported':'true'})
        with self.assertRaises(ValueError):
            verify_manifest(ET.tostring(root))

    def test_binary_picker_task_settings(self):
        def block(name):
            prefix='    A: http://schemas.android.com/apk/res/android:'
            return ('  E: activity (line=12)\n'+prefix+'name(0x01010003)="'+name+'" (Raw: "'+name+'")\n'+
                    prefix+'taskAffinity(0x01010012)=""\n'+prefix+'allowTaskReparenting(0x01010204)=false\n')
        tree=''.join(block(name) for name in PICKERS)
        root,app=fixture()
        for node in app.findall('activity'):
            if node.get(A+'name') in PICKERS:
                node.attrib.pop(A+'taskAffinity')
        with self.assertRaises(ValueError):
            verify_manifest(ET.tostring(root))
        verify_manifest(ET.tostring(root),compiled_picker_tasks(tree))
        for invalid in [tree+tree,block(next(iter(PICKERS))),tree.replace('=""','="other"',1),
                        tree.replace('=false','=true',1),tree.replace('0x01010012','0x01010013',1),
                        tree.replace('taskAffinity','other',1),tree.replace('allowTaskReparenting','other',1)]:
            with self.assertRaises(ValueError):
                compiled_picker_tasks(invalid)

    def test_release_policy(self):
        for flag in ('allowBackup','usesCleartextTraffic','debuggable','testOnly'):
            root,app=fixture()
            app.set(A+flag,'true')
            with self.subTest(flag=flag), self.assertRaises(ValueError):
                verify_manifest(ET.tostring(root))
        root,_=fixture()
        ET.SubElement(root,'uses-permission-sdk-23',{A+'name':'android.permission.QUERY_ALL_PACKAGES'})
        with self.assertRaises(ValueError):
            verify_manifest(ET.tostring(root))


if __name__ == '__main__':
    unittest.main()
