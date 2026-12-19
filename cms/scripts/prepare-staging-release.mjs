import { mediaIndex, publicationMediaIndexPath, publicationMediaVersion } from '../../packages/content-schema/publication-media.ts';
import { publicationTarget } from './publication-target.mjs';
import { manifestReleaseHash, validateStagingManifest } from './staging-manifest.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeNumberedListRedirects } from '../../astro/scripts/write-numbered-list-redirects.mjs';
import { checkBlogPaths, checkArticlePaths, writeBlogAssets, checkWithdrawnPaths } from './publication-runner.mjs';
import { combinePublicationArtifacts, readPublicationBase, verifyRebuiltAssets, writePublicationState } from './publication-artifacts.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const astro = join(root, 'astro');
const target = publicationTarget(process.env.PUBLICATION_TARGET);
const output = resolve(process.env.PAF_RELEASE_OUTPUT || join(astro, target.outputDirectory));
const siteOrigin = target.siteOrigin;
const manifestPath = process.argv[2];
if (!manifestPath || process.argv.length !== 3) throw new Error('Usage: node cms/scripts/prepare-staging-release.mjs <manifest.json>');

let manifest;
try {
  manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  validateStagingManifest(manifest, process.env.PUBLICATION_TARGET);
} catch (cause) {
  throw Error('invalid_publication_input', { cause });
}
const { delivery, snapshot, blogs, articles = [], assets, reusedAssets = [], publicationMedia = [], redirects, withdrawn = [], taxonomy } = manifest;
const publicationDate = manifest.buildDate ?? new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
}).format();
if (!/^\d{4}-\d{2}-\d{2}$/.test(publicationDate) || !Number.isFinite(Date.parse(publicationDate)))
  throw Error('invalid_publication_input');

async function codeIdentity() {
  const paths = ['astro/worker', 'astro/src', 'astro/data', 'astro/public', 'astro/scripts', 'astro/astro.config.mjs',
    'astro/package.json', 'astro/pnpm-lock.yaml', 'packages/content-schema', 'cms/scripts'];
  const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths], { cwd: root });
  const hash = createHash('sha256').update(siteOrigin);
  const sourceFiles = output.toString().split('\0').filter(file => file && !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file));
  for (const file of [...new Set(sourceFiles)].sort()) {
    hash.update(file + '\0');
    hash.update(createHash('sha256').update(await readFile(join(root, file))).digest());
  }
  return hash.digest('hex');
}

const base = process.env.PAF_RELEASE_BASE ? resolve(process.env.PAF_RELEASE_BASE) : null;
const expected = process.env.PAF_RELEASE_BASE_MARKER ? JSON.parse(process.env.PAF_RELEASE_BASE_MARKER) : null;
if (Boolean(base) !== Boolean(expected) || base === output) throw Error('invalid_publication_base_arguments');

await mkdir(join(output, '..'), { recursive: true });
const lock = output + '.lock';
await mkdir(lock);
let scratch;
try {
  const code = await codeIdentity();
  const baseline = base ? await readPublicationBase(base, expected, code, {
    allowRebuild: process.env.PUBLICATION_TARGET === 'migration' &&
      process.env.PAF_VERIFIED_DELTA === '1',
  }) : null;
  const rebuilt = baseline?.rebuild ?? false;
  if (rebuilt) process.stderr.write('PAF_RENDER_FULL\n');
  const previous = rebuilt ? null : baseline;
  scratch = await mkdtemp(join(output, '..', '.paf-stage-release-'));
  const eventFile = join(scratch, 'events.json');
  const blogFile = join(scratch, 'blogs.json');
  const planFile = join(scratch, 'plan.json');
  await writeFile(eventFile, JSON.stringify(snapshot), { mode: 0o600 });
  await writeFile(blogFile, JSON.stringify({ withdrawn, blogs, articles, taxonomy,
    assets: [...assets, ...reusedAssets, ...publicationMedia].map(({ id, extension }) => ({ id, extension, display: manifest.display?.[id] })) }), { mode: 0o600 });
  await writeFile(planFile, JSON.stringify({ previous: previous?.routes ?? null }), { mode: 0o600 });
  const buildOutput = join(scratch, 'rendered');
  try {
    execFileSync(process.execPath, ['scripts/build-staging.mjs'], {
      cwd: astro, stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, PAF_CMS_ONLY: taxonomy ? '1' : '', CMS_EVENT_SNAPSHOT: '', CMS_RELEASE_SNAPSHOT: eventFile,
        CMS_BLOG_RELEASE_SNAPSHOT: blogFile, CMS_SITE_ORIGIN: siteOrigin, TZ: 'Asia/Tokyo',
        PAF_PUBLICATION_PLAN: planFile, PAF_PUBLICATION_DATE: publicationDate, PAF_STAGING_OUTPUT: buildOutput,
        PAF_INCREMENTAL_VIDEO: previous ? '1' : '' },
    });
  } catch (cause) {
    throw Error('publication_build_failed', { cause });
  }
  const plan = JSON.parse(await readFile(planFile, 'utf8'));
  let assembled = buildOutput;
  if (previous) {
    assembled = join(scratch, 'assembled');
    await combinePublicationArtifacts(base, buildOutput, assembled, previous, plan);
    for (const { id, extension, bytes } of assets) {
      const path = `__cms-media/${id}.${extension}`;
      if (!/^__cms-media\/asset_[a-f0-9]{32}\.(jpg|png|gif|webp|pdf)$/.test(path) ||
        createHash('sha256').update(Buffer.from(bytes, 'base64')).digest('hex') !== previous.files[path])
        throw Error('publication_asset_compatibility_required');
    }
  } else {
    await writeBlogAssets(assembled, assets);
  }
  if (process.env.PUBLICATION_TARGET === 'migration') {
    const index = join(assembled, publicationMediaIndexPath);
    await mkdir(join(index, '..'), { recursive: true });
    await writeFile(index, JSON.stringify(mediaIndex(publicationMedia, manifest.display)));
  }
  const codeAssets = rebuilt ? await verifyRebuiltAssets(baseline.files, assembled, base) : [];
  try {
    await writeNumberedListRedirects(assembled);
  } catch (cause) {
    throw Error('publication_output_invalid', { cause });
  }
  if (redirects.length) {
    await writeFile(join(assembled, '_redirects'), redirects.map(({ from, to }) => `${from} ${to} 301\n`).join(''), { flag: 'a' });
  }
  try {
    await checkWithdrawnPaths(assembled, withdrawn);
    await checkBlogPaths(assembled, blogs, redirects);
    await checkArticlePaths(assembled, articles);
  } catch (cause) {
    throw Error('publication_output_invalid', { cause });
  }
  const releaseId = `${delivery.operationId}-${delivery.attempt}`;
  const releaseHash = manifestReleaseHash(manifest);
  const displayHash = manifest.display
    ? createHash('sha256').update(JSON.stringify(manifest.display)).digest('hex') : undefined;
  const { artifactsHash } = await writePublicationState(assembled, {
    releaseId, hash: releaseHash,
    ...(process.env.PUBLICATION_TARGET === 'migration' ? { publicationMediaVersion, displayVersion: 1, displayHash } : {}),
  }, code, plan.routes);
  await rm(output, { recursive: true, force: true });
  await rename(assembled, output);
  await rename(assembled + '.publication.json', output + '.publication.json');
  console.log(JSON.stringify({ releaseId, releaseHash, artifactsHash, displayHash, output, rebuilt, codeAssets, rendered: plan.rendered, removed: plan.removed }));
} finally {
  if (scratch) await rm(scratch, { recursive: true, force: true });
  await rm(lock, { recursive: true, force: true });
}
