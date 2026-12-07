"""Inventory markup in a generated public site without making network requests.

Run from the repository root:
    python3 astro/scripts/audit-public-html.py PATH_TO_RELEASE > audit.json
"""
from collections import Counter, defaultdict
from html.parser import HTMLParser
import json
from pathlib import Path
import sys


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = defaultdict(list)
        self.titles = []
        self.in_title = False
        self.main_depth = 0
        self.headings_in_main = Counter()

    def handle_starttag(self, tag, attrs):
        self.tags[tag].append(dict(attrs))
        if tag == 'title':
            self.in_title = True
            self.titles.append('')
        if tag == 'main':
            self.main_depth += 1
        if self.main_depth and tag in ('h1', 'h2', 'h3', 'h4', 'h5', 'h6'):
            self.headings_in_main[tag] += 1

    def handle_data(self, data):
        if self.in_title:
            self.titles[-1] += data

    def handle_endtag(self, tag):
        if tag == 'title':
            self.in_title = False
        if tag == 'main':
            self.main_depth = max(0, self.main_depth - 1)


def audit(root):
    pages = sorted(root.rglob('*.html'))
    if not pages:
        raise ValueError('No HTML files found in the release directory')
    total = Counter(pages=len(pages))
    findings = defaultdict(dict)

    for file in pages:
        page = Page()
        page.feed(file.read_text(encoding='utf-8'))
        page.close()
        tags = page.tags
        relative = file.relative_to(root)
        route = '/' + relative.as_posix()
        if relative.name == 'index.html':
            route = route[:-len('index.html')]
        total['images'] += len(tags['img'])
        ids = Counter(attrs['id'] for group in tags.values()
                      for attrs in group if attrs.get('id'))
        checks = {
            'missingTitle': not any(title.strip() for title in page.titles),
            'missingLanguage': not any((tag.get('lang') or '').strip()
                                       for tag in tags['html']),
            'missingImageAlt': sum('alt' not in tag for tag in tags['img']),
            'emptyImageAlt': sum('alt' in tag and not (tag['alt'] or '').strip()
                                 for tag in tags['img']),
            'pageH1CountOtherThanOne': len(tags['h1']) != 1,
            'mainWithoutH1': bool(tags['main']) and not page.headings_in_main['h1'],
            'mainCountOtherThanOne': len(tags['main']) != 1,
            'missingDescription': not any(tag.get('name') == 'description'
                                          and (tag.get('content') or '').strip()
                                          for tag in tags['meta']),
            'missingCanonical': not any('canonical' in (tag.get('rel') or '').split()
                                        and (tag.get('href') or '').strip()
                                        for tag in tags['link']),
            'duplicateIds': sorted(key for key, count in ids.items() if count > 1),
        }
        for check, value in checks.items():
            if value:
                findings[check][route] = value

    return {
        'total': total,
        'findings': {
            check: {'pages': len(routes), 'routes': routes}
            for check, routes in sorted(findings.items())
        },
    }


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Usage: audit-public-html.py PATH_TO_RELEASE')
    print(json.dumps(audit(Path(sys.argv[1])), ensure_ascii=False, indent=2))
