import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch


class UpdaterTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = Path(temporary.name)
        (self.home / 'kiwiki-infra/logs').mkdir(parents=True)
        (self.home / 'kiwiki-infra/run').mkdir()
        # fcntl is exercised with the real module on the Android server; Windows
        # runs these isolated cycle tests without the POSIX lock entry point.
        modules = {} if os.name == 'posix' else {'fcntl': types.SimpleNamespace()}
        with patch.object(Path, 'home', return_value=self.home), patch.dict(os.environ, {'PREFIX': str(self.home)}), patch.dict(sys.modules, modules):
            spec = importlib.util.spec_from_file_location('tcg_updater_test', Path(__file__).with_name('tcg-updater.py'))
            self.updater = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(self.updater)
        self.addCleanup(self.updater.handler.close)
        self.addCleanup(self.updater.logger.removeHandler, self.updater.handler)
        self.updater.BASE = self.home / 'tcg'
        self.updater.BASE.mkdir()
        (self.updater.BASE / 'logs').mkdir()
        self.old = 'a' * 40
        self.new = 'b' * 40
        self.third = 'c' * 40
        self.active = self.old
        for revision in (self.old, self.new, self.third):
            release = self.updater.BASE / 'releases' / revision
            release.mkdir(parents=True)
            (release / 'REVISION').write_text(revision)
        current = self.updater.BASE / 'current'
        current.mkdir()
        (current / 'REVISION').write_text(self.old)
        for name in ('smoke_test', 'restart', 'prune'):
            mocked = patch.object(self.updater, name)
            setattr(self, name, mocked.start())
            self.addCleanup(mocked.stop)
        self.link = patch.object(self.updater, 'link_release', side_effect=self.set_active).start()
        self.addCleanup(patch.stopall)
        self.wait_health = patch.object(self.updater, 'wait_health').start()
        self.health = patch.object(self.updater, 'health', return_value=True).start()
        self.run = patch.object(self.updater.subprocess, 'run').start()
        patch.object(self.updater.sys, 'argv', ['tcg-updater.py']).start()

    def set_active(self, revision):
        self.active = revision
        (self.updater.BASE / 'current/REVISION').write_text(revision)

    def response(self, **plan):
        return types.SimpleNamespace(returncode=0, stdout=json.dumps(plan))

    def state(self):
        return json.loads(self.updater.STATE.read_text())

    def test_success_validates_staging_and_runtime_before_recording_deployed(self):
        self.run.return_value = self.response(state='prepared', revision=self.new)
        self.updater.cycle()
        self.smoke_test.assert_called_once_with(self.new)
        self.assertEqual(self.active, self.new)
        self.assertEqual(self.state()['running_revision'], self.new)
        self.assertEqual(self.state()['state'], 'deployed')
        self.assertFalse((self.updater.BASE / 'transaction.json').exists())
        self.assertEqual(self.state()['activation_attempts'], 0)
        self.assertEqual([call.args for call in self.wait_health.call_args_list], [(5051, self.new), (8083, self.new)])

    def test_restart_failure_rolls_back_and_schedules_retry(self):
        self.run.return_value = self.response(state='prepared', revision=self.new)
        self.restart.side_effect = [RuntimeError('restart failed'), None]
        with self.assertRaises(RuntimeError): self.updater.cycle()
        self.assertEqual(self.active, self.old)
        self.assertEqual(self.state()['state'], 'retry_wait')
        self.assertEqual(self.state()['activation_attempts'], 1)
        self.assertTrue((self.updater.BASE / 'releases' / self.new / 'ACTIVATION_FAILED').exists())
        self.assertFalse((self.updater.BASE / 'transaction.json').exists())

    def test_staging_failure_preserves_the_serving_release_without_restart(self):
        self.run.return_value = self.response(state='prepared', revision=self.new)
        self.smoke_test.side_effect = RuntimeError('staging failed')
        with self.assertRaises(RuntimeError): self.updater.cycle()
        self.assertEqual(self.active, self.old)
        self.restart.assert_not_called()
        self.assertEqual(self.state()['state'], 'retry_wait')

    def test_transient_activation_failure_is_retried_without_a_new_commit(self):
        self.updater.write_state(activation_revision=self.new, activation_attempts=1, next_retry_epoch=0)
        self.run.side_effect = [self.response(state='failed', revision=self.new, error='activation_failed_requires_new_commit_or_retry'), self.response(state='prepared', revision=self.new)]
        self.updater.cycle()
        self.assertIn('--retry', self.run.call_args_list[1].args[0])
        self.assertEqual(self.state()['state'], 'deployed')

    def test_retry_backoff_does_not_restart_a_healthy_old_release(self):
        self.updater.write_state(activation_revision=self.new, activation_attempts=1, next_retry_epoch=self.updater.time.time() + 300)
        self.run.return_value = self.response(state='failed', revision=self.new, error='activation_failed_requires_new_commit_or_retry')
        self.updater.cycle()
        self.run.assert_called_once()
        self.restart.assert_not_called()
        self.assertEqual(self.state()['state'], 'retry_wait')

    def test_retry_limit_does_not_block_a_later_commit(self):
        self.updater.write_state(activation_revision=self.new, activation_attempts=3)
        self.run.side_effect = [self.response(state='failed', revision=self.new, error='activation_failed_requires_new_commit_or_retry'), self.response(state='prepared', revision=self.third)]
        self.updater.cycle()
        self.restart.assert_not_called()
        self.updater.cycle()
        self.assertEqual(self.active, self.third)

    def test_build_failure_does_not_activate_or_rebuild_in_a_loop(self):
        self.run.return_value = self.response(state='failed', revision=self.new, error='build_failed_requires_new_commit_or_retry')
        self.updater.cycle()
        self.run.assert_called_once()
        self.restart.assert_not_called()
        self.assertEqual(self.active, self.old)

    def test_current_files_with_an_old_runtime_trigger_service_recovery(self):
        self.run.return_value = self.response(state='current', revision=self.old)
        self.health.return_value = False
        self.updater.cycle()
        self.restart.assert_called_once()
        self.assertEqual(self.state()['running_revision'], self.old)

    def test_failed_rollback_keeps_the_transaction_for_recovery_next_cycle(self):
        self.run.return_value = self.response(state='prepared', revision=self.new)
        self.restart.side_effect = RuntimeError('restart failed')
        with self.assertRaises(RuntimeError): self.updater.cycle()
        self.assertTrue((self.updater.BASE / 'transaction.json').exists())
        self.assertEqual(self.state()['state'], 'recovery_required')
        self.restart.side_effect = None
        self.run.return_value = self.response(state='current', revision=self.old)
        self.updater.cycle()
        self.assertFalse((self.updater.BASE / 'transaction.json').exists())
        self.assertEqual(self.state()['running_revision'], self.old)


if __name__ == '__main__':
    unittest.main()
