from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
import unittest

audit = run_path(str(Path(__file__).with_name('audit-public-html.py')))['audit']


class AuditTest(unittest.TestCase):
    def scan(self, markup):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'index.html').write_text(markup, encoding='utf-8')
            return audit(root)

    def test_ignores_json_as_visible_text(self):
        result = self.scan('''<link rel="canonical" href="https://example.org/other/">
            <main><script type="application/ld+json">
            {"@type":"Article","headline":"Invisible"}</script></main>''')
        self.assertEqual(result['findings']['structuredNameNotInMain']['routes'], {'/': 'Article'})
        self.assertIn('canonicalPathMismatch', result['findings'])

    def test_normalizes_text_and_reports_bad_json(self):
        result = self.scan('''<link rel="canonical" href="https://example.org/">
            <main>A <em>&amp;</em> B</main>
            <script type="application/ld+json">{"@type":"Movie","name":"A&B"}</script>
            <script type="application/ld+json">[]</script>
            <script type="application/ld+json">{</script>''')
        self.assertEqual(result['total']['comparedNames'], 1)
        self.assertNotIn('structuredNameNotInMain', result['findings'])
        self.assertNotIn('canonicalPathMismatch', result['findings'])
        self.assertIn('invalidJsonLd', result['findings'])


if __name__ == '__main__':
    unittest.main()
