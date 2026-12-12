import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('tcg_service_control', Path(__file__).with_name('tcg-service-control.py'))
control = importlib.util.module_from_spec(spec)
spec.loader.exec_module(control)


class ServiceControlTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.proc = Path(self.temp.name)

    def process(self, pid, parent, args, started=100):
        path = self.proc / str(pid)
        path.mkdir(exist_ok=True)
        fields = ['S', str(parent)] + ['0'] * 17 + [str(started)]
        (path / 'stat').write_text(str(pid) + ' (name with spaces) ' + ' '.join(fields))
        (path / 'cmdline').write_bytes(b'\0'.join(arg.encode() for arg in args) + b'\0')

    def tree(self):
        self.process(10, 1, ['/bin/proot', '--', '/bin/bash', '-c', control.NODE + ' ' + control.SERVER])
        self.process(11, 10, ['/bin/bash'])
        self.process(12, 11, [control.NODE, control.SERVER])
        self.process(20, 1, ['/bin/proot', '--', control.NODE + ' ' + control.SERVER])
        self.process(21, 20, [control.NODE, control.SERVER])  # staging or another service
        self.process(13, 10, ['/bin/python', '/root/kiwiki-lab/app.py'])

    def test_legacy_runit_reads_the_supervised_pid_when_no_argument_is_passed(self):
        pid_file = self.proc / 'pid'
        pid_file.write_text('10\n')
        self.assertEqual(control.service_pid(pid_file=pid_file), 10)
        self.assertEqual(control.service_pid(42, pid_file=pid_file), 42)

    def test_missing_or_invalid_pid_file_does_not_select_a_process(self):
        pid_file = self.proc / 'pid'
        self.assertEqual(control.service_pid(pid_file=pid_file), 0)
        pid_file.write_text('invalid')
        self.assertEqual(control.service_pid(pid_file=pid_file), 0)

    @patch.object(control.os, 'kill')
    def test_only_signals_the_exact_node_descendant(self, kill):
        self.tree()
        self.assertEqual(control.terminate(10, self.proc), 0)
        kill.assert_called_once_with(12, control.signal.SIGTERM)

    @patch.object(control.os, 'kill')
    def test_dry_run_identifies_targets_without_signalling(self, kill):
        self.tree()
        self.assertEqual(control.terminate(10, self.proc, dry_run=True), 0)
        kill.assert_not_called()

    @patch.object(control.os, 'kill')
    def test_invalid_root_never_signals_a_process(self, kill):
        self.tree()
        self.assertEqual(control.terminate(1, self.proc), 1)
        self.assertEqual(control.terminate(13, self.proc), 1)
        self.assertEqual(control.terminate(999, self.proc), 1)
        kill.assert_not_called()

    @patch.object(control.os, 'kill')
    def test_pid_reuse_between_selection_and_signal_is_rejected(self, kill):
        self.tree()
        actual = control.read_process
        calls = 0

        def read(pid, proc):
            nonlocal calls
            if pid == 12:
                calls += 1
                if calls > 1:
                    self.process(12, 11, [control.NODE, control.SERVER], started=200)
            return actual(pid, proc)

        with patch.object(control, 'read_process', side_effect=read):
            self.assertEqual(control.terminate(10, self.proc), 1)
        kill.assert_not_called()

    @patch.object(control.os, 'kill')
    def test_missing_child_allows_default_runit_handling(self, kill):
        self.process(10, 1, ['/bin/proot', control.NODE + ' ' + control.SERVER])
        self.assertEqual(control.terminate(10, self.proc), 1)
        kill.assert_not_called()


if __name__ == '__main__':
    unittest.main()
