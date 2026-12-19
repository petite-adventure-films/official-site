"""Read-only PDF inventory using Poppler. Run from repository root.
Usage: python3 .../pdf-audit.py [additional PDF directories ...]
Text extraction and Tagged status do not establish reading-order conformance.
"""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

roots = [Path('astro/public/assets/documents/takahatadai73'), *map(Path, sys.argv[1:])]
for path in sorted({p for root in roots for p in root.glob('*.pdf')}):
    info = subprocess.run(['pdfinfo', str(path)], capture_output=True, text=True, check=True).stdout
    fields = dict(line.split(':', 1) for line in info.splitlines() if ':' in line)
    text = subprocess.run(['pdftotext', '-layout', str(path), '-'], capture_output=True, text=True, check=True).stdout
    pages = text.split('\f')
    if pages and not pages[-1].strip():
        pages.pop()
    print(json.dumps({
        'path': str(path), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest(),
        'pages': int(fields['Pages'].strip()), 'tagged': fields.get('Tagged', '').strip(),
        'characters': len(''.join(text.split())),
        'empty_text_pages': [i + 1 for i, page in enumerate(pages) if not page.strip()],
    }, ensure_ascii=False))
