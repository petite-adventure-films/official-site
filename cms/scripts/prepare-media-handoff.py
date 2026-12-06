"""Freeze a private, self-contained media handoff; never writes to D1/R2.

Build: python3 cms/scripts/prepare-media-handoff.py CONFIG.json NEW_DIRECTORY
Verify: python3 cms/scripts/prepare-media-handoff.py --verify DIRECTORY MANIFEST_SHA256
Only counts/digests are printed. Detailed original URLs stay in the private bundle.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
from datetime import datetime, timezone
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[2]


def require(value):
    if not value:
        raise ValueError('handoff_validation_failed')


def digest(path):
    sha = hashlib.sha256()
    size = 0
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            sha.update(chunk)
            size += len(chunk)
    return {'sha256': sha.hexdigest(), 'bytes': size}


def inside(root, path):
    root, path = root.resolve(), path.resolve(strict=True)
    require(path != root and root in path.parents)
    return path


def copy_verified(source, target):
    require(source.is_file() and not source.is_symlink())
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with source.open('rb') as src, target.open('xb') as dst:
        os.chmod(target, 0o600)
        for chunk in iter(lambda: src.read(1024 * 1024), b''):
            dst.write(chunk)
    actual = digest(target)
    require(actual == digest(source))
    return actual


def keyed(rows, key):
    result = {r[key]: r for r in rows}
    require(len(result) == len(rows))
    return result


def media_path(url):
    parsed = urlsplit(url)
    require(parsed.hostname in ['petiteadventurefilms.com', 'www.petiteadventurefilms.com'])
    require(parsed.scheme in ['http', 'https'] and not parsed.query and not parsed.fragment)
    require(not parsed.username and not parsed.password and not parsed.port)
    path = parsed.path
    require(path.startswith('/wp/wp-content/uploads/'))
    require(not re.search(r'%(?![0-9a-fA-F]{2})', path))
    parts = [unquote(part, errors='strict') for part in path.split('/')]
    require(all(p and p not in ['.', '..'] and not re.search(r'[/\\\x00-\x1f\x7f]', p) for p in parts[1:]))
    return '/'.join(parts)


def verify_bundle(root, expected):
    root = root.resolve()
    require(not (root / 'manifest.json').is_symlink())
    require(digest(root / 'manifest.json')['sha256'] == expected)
    manifest = json.loads((root / 'manifest.json').read_text())
    require(manifest['schemaVersion'] == 'wordpress-media-handoff/v1')
    require(len({f['path'] for f in manifest['files']}) == len(manifest['files']))
    for f in manifest['files']:
        relative = Path(f['path'])
        require(not relative.is_absolute() and '..' not in relative.parts)
        path = root / relative
        require(not path.is_symlink())
        require(inside(root, path).is_file())
        require(digest(path) == {'sha256': f['sha256'], 'bytes': f['bytes']})
    actual = {str(p.relative_to(root)) for p in root.rglob('*') if p.is_file()}
    require(actual == {f['path'] for f in manifest['files']} | {'manifest.json'})
    return {'manifestSha256': expected, 'filesVerified': len(manifest['files']), **manifest['summary']}


def build(config, destination):
    local = (ROOT / '.local').resolve()
    require(local in destination.resolve().parents)
    inside(local, destination.parent)
    destination.mkdir(mode=0o700)
    files, inputs = [], {}
    for role, relative in config['inputs'].items():
        require(re.fullmatch(r'[a-z][a-z0-9_]*', role))
        source = inside(ROOT, ROOT / relative)
        # Credentials and arbitrary filesystem files are never selected implicitly.
        require(local in source.parents or source == ROOT / 'specs/011-wordpress-conversion/media-recovery-decisions.json')
        target = destination / 'inputs' / (role + source.suffix)
        record = {'role': role, 'sourcePath': relative, 'path': str(target.relative_to(destination)), **copy_verified(source, target)}
        files.append(record)
        inputs[role] = target
    def load(role):
        return json.loads(inputs[role].read_text())
    def sha(role):
        return digest(inputs[role])['sha256']
    usage, verified, registered, asset_map = [load(k) for k in ['usage', 'verified', 'registered', 'asset_map']]
    intake, converted = load('intake'), load('converted')
    require(usage['inputHashes'] == {'public': sha('public'), 'intake': sha('intake'), 'transfer': sha('transfer')})
    require(verified['usageHash'] == sha('usage') and verified['transferHash'] == sha('transfer') and verified['decisionsHash'] == sha('decisions'))
    require(set(verified['acquisitionHashes']) == {sha('acquisition'), sha('acquisition_retry')})
    require(asset_map['sourceHashes'] == {'registration': sha('registered'), 'verification': sha('verified')})
    require(intake['sourceHashes']['rest'] == sha('rest'))
    require(set(intake['sourceHashes']['wxr']) == {sha('wxr_draft'), sha('wxr_private')})
    require(converted['sourceHashes'] == {'public': sha('public'), 'intake': sha('intake'), 'assetMap': sha('asset_map')})
    require(registered['complete'] is True)
    compact = json.dumps(verified, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
    require(registered['inputHash'] == hashlib.sha256(compact).hexdigest())
    sql = sqlite3.connect(':memory:')
    sql.set_authorizer(lambda action, *_: sqlite3.SQLITE_DENY if action in [sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH] else sqlite3.SQLITE_OK)
    sql.executescript(inputs['database'].read_text())
    require(sql.execute('PRAGMA integrity_check').fetchone()[0] == 'ok')
    require(not sql.execute('PRAGMA foreign_key_check').fetchall())
    sql.row_factory = sqlite3.Row
    rows = lambda query: [dict(r) for r in sql.execute(query)]
    db_assets = keyed(rows('SELECT * FROM wordpress_media_objects'), 'sha256')
    sources = keyed(rows('SELECT * FROM wordpress_media_sources'), 'source_url')
    routes = keyed(rows('SELECT * FROM wordpress_media_routes'), 'path')
    uploads = {r['id']: json.loads(r['asset_json']) for r in rows("SELECT id,asset_json FROM media_uploads WHERE actor='wordpress-migration-v1'")}
    assets = keyed(asset_map['assets'], 'id')
    require(uploads == assets == keyed(registered['assets'], 'id'))
    require(len(db_assets) == len(assets))
    verified_urls, mapped, reg_urls = [keyed(data, key) for data, key in [(verified['urls'], 'url'), (asset_map['entries'], 'sourceUrl'), (registered['urls'], 'url')]]
    require(set(sources) == set(verified_urls) == set(mapped) == set(reg_urls) == set(keyed(usage['urls'], 'url')))
    objects, expected_routes, excluded = {}, {}, []
    for url, entry in mapped.items():
        source, evidence, reg = sources[url], verified_urls[url]['evidence'], reg_urls[url]
        require(source['disposition'] == evidence['state'] == reg['disposition'])
        require(entry['disposition'] == {'verified-local': 'registered', 'recovery-verified-local': 'recovered', 'approved-exclusion': 'excluded'}[source['disposition']])
        require(reg['assetId'] == entry['assetId'])
        path = media_path(url)
        if entry['disposition'] == 'excluded':
            require(source['sha256'] is None and entry['assetId'] is None)
            excluded.append({'sourceUrl': url, 'path': path, 'disposition': entry['disposition']})
            continue
        asset = assets[entry['assetId']]
        original = asset['original']
        require(original['sha256'] == entry['sha256'] == source['sha256'] == evidence['sha256'])
        db_asset = db_assets[entry['sha256']]
        require(db_asset['asset_id'] == asset['id'] and db_asset['state'] == 'confirmed')
        ext = {'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf'}[original['mimeType']]
        require(original['storageKey'] == f"originals/{entry['sha256'][:2]}/{entry['sha256']}.{ext}")
        require(entry['deliveryUrl'] == f"https://paf-cms-migration-media.petiteadventurefilms2.workers.dev/media/{asset['id']}.{ext}")
        require(evidence['mime'] == original['mimeType'] and evidence['sizeBytes'] == original['sizeBytes'])
        require(path not in expected_routes or expected_routes[path] == asset['id'])
        expected_routes[path] = asset['id']
        if asset['id'] not in objects:
            cache = inside(local, Path(evidence['cache']))
            source_file = inside(cache, cache / evidence['localPath'])
            target = destination / 'objects' / original['storageKey']
            copied = copy_verified(source_file, target)
            require(copied == {'sha256': original['sha256'], 'bytes': original['sizeBytes']})
            record = {'role': 'asset', 'path': str(target.relative_to(destination)), **copied}
            files.append(record)
            objects[asset['id']] = {'assetId': asset['id'], 'storageKey': original['storageKey'], 'mimeType': original['mimeType'], **record}
    require(set(routes) == set(expected_routes))
    for path, row in routes.items():
        require(media_path(row['source_url']) == path and mapped[row['source_url']]['assetId'] == expected_routes[path])
    require(not any(e['path'] in routes for e in excluded))
    require(set(objects) == set(assets))
    imports = rows('SELECT source_id,source_row FROM wordpress_article_imports')
    require({str(r['source_id']): json.loads(r['source_row']) for r in imports} == {str(r['legacyId']): r for r in converted['rows']})
    def check_refs(value):
        if isinstance(value, dict):
            if 'assetId' in value:
                require(value['assetId'] in assets)
            for child in value.values():
                check_refs(child)
        elif isinstance(value, list):
            for child in value:
                check_refs(child)
    for row in converted['rows']:
        require(row['publish'] is False and row['candidate'] is not None)
        check_refs(row['candidate'])
    audit, http = load('remote_audit'), load('http_audit')
    require(audit['registrationHash'] == sha('registered'))
    require(audit['summary']['httpFailed'] == 0 and audit['summary']['httpVerified'] == len(assets))
    for result in audit['results']:
        original = assets[result['id']]['original']
        require(result['ok'] and result['sha256'] == original['sha256'] and result['sizeBytes'] == original['sizeBytes'])
    require(len(audit['results']) == len(assets) and len(keyed(audit['results'], 'id')) == len(assets))
    require(http['routes'] == len(sources) and http['assets'] == len(assets) and not http['failures'])
    tool = Path(__file__).resolve()
    target = destination / 'tools' / tool.name
    files.append({'role': 'verifier', 'path': str(target.relative_to(destination)), **copy_verified(tool, target)})
    summary = {'articles': len(imports), 'sourceUrls': len(sources), 'assets': len(assets), 'assetBytes': sum(a['original']['sizeBytes'] for a in assets.values()), 'routes': len(routes), 'excludedUrls': len(excluded)}
    require(summary == config['expected'])
    manifest = {'schemaVersion': 'wordpress-media-handoff/v1', 'createdAt': datetime.now(timezone.utc).isoformat(), 'sourceCommit': config['sourceCommit'], 'target': asset_map['target'], 'summary': summary, 'files': files, 'objects': list(objects.values()), 'urlMappings': asset_map['entries'], 'routes': list(routes.values()), 'excluded': excluded, 'limits': ['Local handoff, not an independent backup.', 'Fixed captured inputs, not cutover-time synchronization.', 'No authentication credentials included; obtain access separately.']}
    path = destination / 'manifest.json'
    with path.open('x') as f:
        os.chmod(path, 0o600)
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write('\n')
    sql.close()
    return verify_bundle(destination, digest(path)['sha256'])


if __name__ == '__main__':
    try:
        if len(sys.argv) == 4 and sys.argv[1] == '--verify':
            result = verify_bundle(Path(sys.argv[2]), sys.argv[3])
        elif len(sys.argv) == 3:
            result = build(json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2]))
        else:
            raise ValueError('usage')
        print(json.dumps(result))
    except Exception:
        print('Media handoff validation failed; incomplete output is not a handoff.', file=sys.stderr)
        sys.exit(1)
