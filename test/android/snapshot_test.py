import subprocess
import unittest
from unittest.mock import patch
from snapshot import snapshot


class SnapshotTests(unittest.TestCase):
    @patch('snapshot.time.sleep')
    def test_crash_then_bad_xml_then_fresh_result(self, sleep):
        calls = []
        paths = []
        def fake(*args):
            calls.append(args)
            if args[1] == 'uiautomator':
                paths.append(args[-1])
                if len(paths) == 1:
                    raise subprocess.CalledProcessError(137, ['uiautomator'])
            if args[1] == 'cat':
                return '<invalid' if len(paths) == 2 else '<hierarchy><node text="verified"/></hierarchy>'
        result = snapshot(fake, windows=True)
        self.assertEqual(result[0].get('text'), 'verified')
        self.assertEqual(len(set(paths)), 3)
        self.assertEqual([a[-1] for a in calls if a[1]=='rm'], paths)
        self.assertEqual([a[-1] for a in calls if a[1]=='cat'], paths[1:])
        self.assertFalse(any('input' in a for a in calls))

    @patch('snapshot.time.sleep')
    def test_cold_start_retries_read_only_without_replaying_input(self,sleep):
        paths=[]
        def fake(*args):
            self.assertNotIn('input',args)
            if args[1]=='uiautomator':
                paths.append(args[-1])
            if args[1]=='cat':
                return '' if len(paths)<4 else '<hierarchy><node text="ready"/></hierarchy>'
        result=snapshot(fake,cold_start=True)
        self.assertEqual(result[0].get('text'),'ready')
        self.assertEqual(len(set(paths)),4)
        self.assertEqual(sleep.call_count,3)

    @patch('snapshot.time.sleep')
    def test_permanent_failure_never_fakes_an_empty_window(self, sleep):
        def fake(*args):
            if args[1]=='uiautomator':
                self.assertNotIn('--windows',args)
                raise subprocess.CalledProcessError(137, ['uiautomator'])
        with self.assertRaises(RuntimeError):
            snapshot(fake)
        self.assertEqual(sleep.call_count, 2)


if __name__=='__main__':
    unittest.main()
