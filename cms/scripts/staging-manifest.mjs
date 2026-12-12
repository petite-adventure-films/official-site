import { createHash } from 'node:crypto';
const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function manifestReleaseHash({ snapshot, blogs, articles = [], assets, redirects, reusedAssets = [], publicationMedia = [], withdrawn = [], buildDate, taxonomy, display }) {
  return hash({ ...(display ? { display } : {}), snapshot, blogs, articles, assets, redirects,
    ...(reusedAssets.length ? { reusedAssets } : {}), ...(publicationMedia.length ? { publicationMedia } : {}),
    ...(withdrawn.length ? { withdrawn } : {}),
    ...(buildDate ? { buildDate } : {}), ...(taxonomy ? { taxonomy } : {}) });
}

function validTerms(terms) {
  return Array.isArray(terms) && terms.every(term => term && typeof term.id === 'string' &&
    term.id.length > 0 && typeof term.name === 'string' && term.name.trim().length > 0) &&
    new Set(terms.map(term => term.id)).size === terms.length;
}

/** Validate the fixed candidate before running the staging build. */
export function validateStagingManifest(manifest, target) {
  const {
    delivery,
    snapshot,
    blogs,
    articles = [],
    assets,
    reusedAssets = [],
    publicationMedia = [],
    redirects,
    taxonomy,
  } = manifest;
  if (
    !/^[a-f0-9-]{36}$/i.test(delivery?.operationId) ||
    !Number.isSafeInteger(delivery.attempt) ||
    delivery.attempt < 1 ||
    !delivery.payload ||
    hash(delivery.payload) !== delivery.hash ||
    ![blogs, articles, assets, redirects].every(Array.isArray)
  )
    throw new Error('Invalid publication manifest');
  if (taxonomy !== undefined) {
    if (target !== 'migration' || !taxonomy || !validTerms(taxonomy.filmTags) || !validTerms(taxonomy.blogCategories))
      throw new Error('Invalid CMS release taxonomy');
    const filmIds = new Set(taxonomy.filmTags.map(term => term.id));
    const categoryIds = new Set(taxonomy.blogCategories.map(term => term.id));
    if ([...blogs, ...articles].some(({ content }) => !Array.isArray(content?.filmTagIds) || content.filmTagIds.some(id => !filmIds.has(id))) ||
        blogs.some(({ content }) => content.categoryId && !categoryIds.has(content.categoryId)))
      throw new Error('Unknown CMS release taxonomy reference');
  }
  if (![reusedAssets, publicationMedia].every(Array.isArray) ||
      ((reusedAssets.length || publicationMedia.length) && target !== 'migration'))
    throw new Error('Invalid reused migration media');
  const assetIds = new Set(assets.map(asset => asset.id));
  for (const asset of [...reusedAssets, ...publicationMedia]) {
    if (!asset || Object.keys(asset).length !== 4 || !/^asset_[a-f0-9]{32}$/.test(asset.id) ||
      !['jpg', 'png', 'gif', 'webp', 'pdf'].includes(asset.extension) ||
      !/^[a-f0-9]{64}$/.test(asset.sha256) ||
      !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 1 ||
      asset.sizeBytes > (asset.extension === 'pdf' ? 20 : 10) * 1024 * 1024 ||
      assetIds.has(asset.id)) throw new Error('Invalid reused migration media');
    assetIds.add(asset.id);
  }
  if (manifest.display !== undefined) {
    const images = new Set(publicationMedia.filter(a => ['jpg','png','webp'].includes(a.extension)).map(a => a.id));
    if (!manifest.display || typeof manifest.display !== 'object' || Array.isArray(manifest.display) ||
        target !== 'migration' || Object.entries(manifest.display).some(([id, digest]) =>
          !images.has(id) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)))
      throw Error('invalid_display_manifest');
  }
  const validPath = (value) =>
    typeof value === 'string' && /^\/(?!\/)[^\s\\?#*]+\/$/.test(value);
  const validRedirectSource = (value) =>
    validPath(value) || (typeof value === 'string' && validPath(value + '/'));
  const path = delivery.routes?.canonicalPath;
  const validCandidate =
    delivery.payload.type === 'news'
      ? /^\/news\/#cms-[a-f0-9-]{36}$/i.test(path) &&
        path === `/news/#cms-${delivery.contentId}`
      : validPath(path);
  let included =
    delivery.payload.type === 'event'
      ? snapshot?.schemaVersion === 'cms-events/v1' &&
        Array.isArray(snapshot.events) &&
        path === `/events/${encodeURIComponent(delivery.payload.slug)}/` &&
        snapshot.events.some(
          (event) =>
            event.id === delivery.contentId &&
            hash(event.payload) === delivery.hash,
        )
      : delivery.payload.type === 'news'
        ? articles.some(
            (entry) =>
              entry.type === 'news' &&
              /^\/news\/(?:(?:page\/(?:[2-9]|[1-9]\d+)|archive\/\d{4})\/)?#cms-[a-f0-9-]{36}$/i.test(
                entry.path,
              ) &&
              entry.path.split('#')[1] === path.split('#')[1] &&
              hash(entry.content) === hash(delivery.payload.content),
          )
        : [...blogs, ...articles].some((entry) => entry.path === path);
  const withdrawn = manifest.withdrawn ?? [];
  if (
    !Array.isArray(withdrawn) ||
    withdrawn.some(
      (w) =>
        !w ||
        !/^[a-f0-9-]{36}$/i.test(w.contentId) ||
        !(
          w.sourceId === null ||
          (Number.isSafeInteger(w.sourceId) && w.sourceId > 0)
        ) ||
        !Array.isArray(w.paths) ||
        w.paths.some(
          (p) =>
            typeof p !== 'string' ||
            !(
              validRedirectSource(p) ||
              /^\/news\/(?:archive\/\d{4}\/)?#(?:cms-[a-f0-9-]{36}|news-\d+)$/i.test(
                p,
              )
            ),
        ),
    )
  )
    throw Error('Invalid withdrawal plan');
  if (delivery.action === 'withdraw') {
    const plan = delivery.routes.withdrawal;
    included = Boolean(
      plan &&
      withdrawn.some(
        (w) =>
          w.contentId === delivery.contentId &&
          w.sourceId === plan.sourceId &&
          JSON.stringify(w.paths) === JSON.stringify(plan.paths),
      ),
    );
    if (
      snapshot.events.some((e) => e.id === delivery.contentId) ||
      [...blogs, ...articles].some(
        (e) => e.path === path || e.imported?.contentId === delivery.contentId,
      )
    )
      included = false;
  } else if (delivery.action && delivery.action !== 'publish')
    throw Error('Invalid publication action');
  if (
    !validCandidate ||
    !included ||
    redirects.some(
      ({ from, to }) => !validRedirectSource(from) || !validPath(to),
    )
  ) {
    throw new Error('Invalid staging site routes');
  }
}
