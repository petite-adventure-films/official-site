import { createHash } from 'node:crypto';
import { publicationMediaVersion } from '../../packages/content-schema/publication-media.ts';
import { bodyAssetReferences } from '../../packages/content-schema/body-media.ts';
import { manifestReleaseHash, validateStagingManifest } from './staging-manifest.mjs';

const identity = path => path?.includes('#') ? path.split('#')[1] : path;

export function applyPublicationDelta(previous, change, marker) {
  const { delta, delivery, snapshot } = change;
  if (!delta || delta.base.releaseId !== marker.releaseId || delta.base.hash !== marker.hash ||
    manifestReleaseHash(previous) !== marker.hash ||
    `${previous.delivery.operationId}-${previous.delivery.attempt}` !== marker.releaseId)
    throw Error('invalid_publication_delta_base');
  validateStagingManifest({ ...change, assets: change.assets ?? [] }, 'migration');
  if (previous.taxonomy && !change.taxonomy) throw Error('missing_publication_delta_taxonomy');

  const withdrawn = (previous.withdrawn ?? []).filter(item => item.contentId !== delivery.contentId);
  withdrawn.push(...(change.withdrawn ?? []));
  const priorPath = identity(delta.previousPath);
  const otherArticles = entries => entries.filter(entry =>
    entry.imported?.contentId !== delivery.contentId && identity(entry.path) !== priorPath);
  const events = previous.snapshot.events.filter(event => event.id !== delivery.contentId).concat(snapshot.events);
  const blogs = otherArticles(previous.blogs).concat(change.blogs);
  const articles = otherArticles(previous.articles ?? []).concat(change.articles ?? []);
  const previousCount = previous.snapshot.events.length + previous.blogs.length + (previous.articles?.length ?? 0);
  const candidateCount = snapshot.events.length + change.blogs.length + change.articles.length;
  const count = events.length + blogs.length + articles.length;
  if (previousCount + candidateCount - count !== (priorPath ? 1 : 0) ||
      candidateCount !== (delivery.action === 'withdraw' ? 0 : 1))
    throw Error('invalid_publication_delta_content_count');

  const oldSources = new Set(delivery.routes.redirects.map(route => route.from));
  const redirects = previous.redirects.filter(route => {
    if (priorPath && identity(route.to) === priorPath) return false;
    if (oldSources.has(route.from)) throw Error('invalid_publication_delta_redirect_owner');
    return true;
  });
  redirects.push(...change.redirects);
  const owners = new Map();
  for (const { from, to } of redirects) {
    if (from === to || (owners.has(from) && owners.get(from) !== to)) throw Error('invalid_publication_delta_redirects');
    owners.set(from, to);
  }

  const references = ({ blogs, articles = [] }) => {
    const ids = new Set();
    for (const { content } of [...blogs, ...articles]) {
      for (const body of [content.body, content.articleBody].filter(Boolean))
        for (const { id } of bodyAssetReferences(body.doc)) ids.add(id);
      for (const id of content.attachmentAssetIds ?? []) ids.add(id);
    }
    return ids;
  };
  const requestedAssets = references({ blogs, articles });
  const candidateAssets = references(change);
  // Keep previously published immutable addresses, even when an article is withdrawn.
  const assets = previous.assets;
  const reusedAssets = [...(previous.reusedAssets ?? [])];
  const publicationMedia = [...(previous.publicationMedia ?? [])];
  const known = new Map([...assets, ...reusedAssets, ...publicationMedia].map(asset => [asset.id, asset]));
  if (change.assets?.length) throw Error('publication_asset_compatibility_required');
  for (const [incoming, destination] of [
    [change.reusedAssets ?? [], reusedAssets],
    [change.publicationMedia ?? [], publicationMedia],
  ]) {
    for (const asset of incoming) {
      if (!candidateAssets.has(asset.id)) throw Error('publication_asset_not_referenced');
      const existing = known.get(asset.id);
      if (existing) {
        const bytes = 'bytes' in existing ? Buffer.from(existing.bytes, 'base64') : null;
        const sha256 = bytes ? createHash('sha256').update(bytes).digest('hex') : existing.sha256;
        const sizeBytes = bytes ? bytes.length : existing.sizeBytes;
        if (sha256 !== asset.sha256 || existing.extension !== asset.extension || sizeBytes !== asset.sizeBytes)
          throw Error('publication_asset_identity_changed');
        continue;
      }
      if (destination === publicationMedia && marker.publicationMediaVersion !== publicationMediaVersion)
        throw Error('publication_asset_compatibility_required');
      destination.push(asset);
      known.set(asset.id, asset);
    }
  }
  for (const id of known.keys()) requestedAssets.delete(id);
  if (requestedAssets.size) throw Error('publication_asset_compatibility_required');

  const filmIds = new Set(events.flatMap(event => event.payload.filmTagIds));
  const eventIds = new Set(events.flatMap(event => event.payload.eventTagIds));
  const manifest = {
    ...(previous.display ? { display: previous.display } : {}),
    delivery, blogs, articles, redirects, assets, reusedAssets, publicationMedia, withdrawn, buildDate: delta.buildDate,
    ...(change.taxonomy ? { taxonomy: change.taxonomy } : {}),
    snapshot: {
      schemaVersion: snapshot.schemaVersion, events,
      filmTags: snapshot.filmTags.filter(tag => filmIds.has(tag.id)),
      eventTags: snapshot.eventTags.filter(tag => eventIds.has(tag.id)),
    },
  };
  validateStagingManifest(manifest, 'migration');
  return manifest;
}
