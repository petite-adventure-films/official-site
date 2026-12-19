import { publicationCode } from '../../packages/content-schema/publication-code.ts';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

export async function hashPublicationFiles(root, filter = () => true) {
  const files = {};
  async function walk(directory) {
    const entries = await readdir(join(root, directory), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (filter(path, true)) await walk(path);
      } else if (entry.isFile()) {
        if (filter(path, false))
          Object.defineProperty(files, path, { value: await fileHash(join(root, path)), enumerable: true });
      } else {
        throw Error('unsupported_publication_file');
      }
    }
  }
  await walk('');
  return files;
}

function renderedFile(path) {
  if (!path.startsWith('/')) throw Error('invalid_publication_route');
  const segments = path.slice(1).split('/').filter(Boolean).map(decodeURIComponent);
  if (segments.some(part => part === '.' || part === '..' || /[/\\\0]/.test(part)))
    throw Error('invalid_publication_route');
  return join(...segments, ...(path.endsWith('/') ? ['index.html'] : []));
}

export async function readPublicationBase(directory, expected, code, { allowRebuild = false } = {}) {
  const state = JSON.parse(await readFile(directory + '.publication.json', 'utf8'));
  const marker = JSON.parse(await readFile(join(directory, '__release.json'), 'utf8'));
  if (state.schemaVersion !== 'publication-artifacts/v1' || !/^[a-f0-9]{64}$/.test(state.code) ||
      !/^[a-f0-9]{64}$/.test(code) ||
      !state.routes || !state.files || marker.releaseId !== expected.releaseId || marker.hash !== expected.hash ||
      marker.artifactsHash !== expected.artifactsHash || marker.artifactsHash !== digest({
        code: state.code, routes: state.routes, files: Object.entries(state.files).filter(([path]) => path !== '__release.json'),
      }) ||
      state.releaseId !== expected.releaseId || state.releaseHash !== expected.hash)
    throw Error('incompatible_publication_base');
  const files = await hashPublicationFiles(directory);
  if (digest(Object.entries(files)) !== digest(Object.entries(state.files)))
    throw Error('publication_base_integrity_failed');
  // Only a verified baseline with different build inputs can request a full render.
  if (state.code !== code) {
    if (!allowRebuild) throw Error('incompatible_publication_base');
    return { ...state, rebuild: true };
  }
  return { ...state, rebuild: false };
}

export async function combinePublicationArtifacts(base, partial, output, state, plan) {
  await cp(base, output, { recursive: true, errorOnExist: true, force: false });
  for (const route of plan.removed) {
    const file = join(output, renderedFile(route));
    await rm(file);
    let directory = dirname(file);
    while (directory !== output && (await readdir(directory)).length === 0) {
      await rmdir(directory);
      directory = dirname(directory);
    }
  }
  const rendered = new Set(plan.rendered.map(renderedFile));
  const generated = await hashPublicationFiles(partial);
  for (const file of rendered)
    if (!Object.hasOwn(generated, file)) throw Error('missing_rendered_publication_file');
  const localAssetReferences = new Set();
  for (const file of Object.keys(generated).filter(path => /\.(?:html|css|m?js)$/.test(path))) {
    const source = await readFile(join(partial, file), 'utf8');
    for (const match of source.matchAll(/(?:^|[/"'\s(])([^/"'\s(),]+\.[A-Za-z0-9]+)(?=$|["'\s),?#])/g))
      localAssetReferences.add(match[1]);
  }
  const optimizedImagePrefixes = new Set(Object.keys(state.files)
    .filter(file => /^_astro\/.+_[A-Za-z0-9]+\.(?:avif|gif|jpe?g|png|webp)$/.test(file))
    .map(file => file.slice(0, file.lastIndexOf('_'))));
  for (const [file, sha] of Object.entries(generated)) {
    if (state.files[file] === sha) continue;
    if (!rendered.has(file) && !/^sitemap-(?:index|\d+)\.xml$/.test(file)) {
      // The current rollout is limited to reusable assets. A new or modified
      // asset still needs the cross-version compatibility gate.
      // Astro removes imported originals after optimizing rendered images.
      // Unrendered routes can leave those originals in the partial directory.
      const rawUnusedImage = !Object.hasOwn(state.files, file) &&
        /^_astro\/.+\.(?:avif|gif|jpe?g|png|webp)$/.test(file) &&
        optimizedImagePrefixes.has(file.slice(0, file.lastIndexOf('.'))) &&
        !localAssetReferences.has(file.slice('_astro/'.length));
      if (file === 'assets/video/home.mp4' || rawUnusedImage) continue;
      throw Error('publication_asset_compatibility_required:' + file);
    }
    const destination = join(output, file);
    await mkdir(join(destination, '..'), { recursive: true });
    await cp(join(partial, file), destination);
  }
  await rm(join(output, '__release.json'));
  await rm(join(output, '_redirects'));
}

export async function writePublicationState(output, release, code, routes) {
  const contents = await hashPublicationFiles(output);
  const artifactsHash = digest({ code, routes, files: Object.entries(contents) });
  const marker = { ...release, artifactsHash };
  await writeFile(join(output, '__release.json'), JSON.stringify(marker), { flag: 'wx' });
  const files = await hashPublicationFiles(output);
  await writeFile(output + '.publication.json', JSON.stringify({
    schemaVersion: 'publication-artifacts/v1', code, releaseId: release.releaseId,
    releaseHash: release.hash, routes, files,
  }), { mode: 0o600 });
  return marker;
}

// A full render cannot make newly named static assets available on the old
// Worker. Keep old chunks and require a successful live probe for new ones.
export async function verifyRebuiltAssets(previous, output, base) {
  const additions = [];
  const current = await hashPublicationFiles(output);
  for (const path of new Set([...Object.keys(previous), ...Object.keys(current)])) {
    if (path === '__release.json' || path === '_redirects' || path === '__cms-media/publication.json' ||
        path.endsWith('.html') || /^sitemap-(?:index|\d+)\.xml$/.test(path)) continue;
    if (previous[path] === current[path]) continue;
    if (!base || !publicationCode(path) || (previous[path] && current[path]))
      throw Error('publication_asset_compatibility_required');
    if (current[path]) {
      additions.push({ path, hash: current[path] });
    } else {
      await cp(join(base, path), join(output, path), { errorOnExist: true, force: false });
      if (await fileHash(join(output, path)) !== previous[path]) throw Error('publication_base_integrity_failed');
    }
  }
  return additions;
}
