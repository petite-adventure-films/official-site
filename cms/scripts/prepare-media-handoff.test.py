import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('handoff', Path(__file__).with_name('prepare-media-handoff.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class HandoffTests(unittest.TestCase):
    def fixture(self, root):
        source = root / 'original'
        source.write_bytes(b'synthetic original bytes')
        target = root / 'bundle'
        target.mkdir()
        proof = module.copy_verified(source, target / 'inputs/source.bin')
        manifest = {'schemaVersion': 'wordpress-media-handoff/v1', 'summary': {'assets': 1}, 'files': [{'path': 'inputs/source.bin', **proof}]}
        (target / 'manifest.json').write_text(json.dumps(manifest))
        return target, module.digest(target / 'manifest.json')['sha256']

    def test_copy_and_portable_verification_reject_byte_changes(self):
        with tempfile.TemporaryDirectory() as path:
            root, sha = self.fixture(Path(path))
            self.assertEqual(module.verify_bundle(root, sha)['filesVerified'], 1)
            (root / 'inputs/source.bin').write_bytes(b'changed')
            with self.assertRaises(ValueError):
                module.verify_bundle(root, sha)

    def test_missing_extra_and_untrusted_manifest_are_rejected(self):
        for change in ['missing', 'extra', 'manifest']:
            with self.subTest(change=change), tempfile.TemporaryDirectory() as path:
                root, sha = self.fixture(Path(path))
                if change == 'missing':
                    (root / 'inputs/source.bin').unlink()
                elif change == 'extra':
                    (root / 'credential.txt').write_text('should never be silently included')
                else:
                    (root / 'manifest.json').write_text('{}')
                with self.assertRaises((ValueError, FileNotFoundError)):
                    module.verify_bundle(root, sha)

    def test_escape_and_symlink_cannot_substitute_an_original(self):
        with tempfile.TemporaryDirectory() as path:
            base = Path(path)
            root, sha = self.fixture(base)
            (root / 'inputs/source.bin').unlink()
            (root / 'inputs/source.bin').symlink_to(base / 'original')
            with self.assertRaises(ValueError):
                module.verify_bundle(root, sha)
            with self.assertRaises(ValueError):
                module.inside(root, base / 'original')
            with self.assertRaises(ValueError):
                module.copy_verified(root / 'inputs/source.bin', root / 'new')

    def test_url_aliases_and_duplicate_records_fail_closed(self):
        base = 'https://www.petiteadventurefilms.com/wp/wp-content/uploads/'
        self.assertEqual(module.media_path(base + '%E8%B3%87%E6%96%99.pdf'), '/wp/wp-content/uploads/資料.pdf')
        for tail in ['a%2fb.jpg', 'a%5cb.jpg', '%zz', '../a.jpg', 'a.jpg?size=2']:
            with self.subTest(tail=tail), self.assertRaises(ValueError):
                module.media_path(base + tail)
        with self.assertRaises(ValueError):
            module.keyed([{'id': 'same'}, {'id': 'same'}], 'id')


if __name__ == '__main__':
    unittest.main()
