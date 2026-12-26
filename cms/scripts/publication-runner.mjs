import { validateStagingManifest } from './staging-manifest.mjs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, mkdir, readFile, writeFile, rename, stat, readdir } from 'node:fs/promises';
import { resolve, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
const astro = fileURLToPath(new URL('../../site/', import.meta.url));
const digest = value => createHash('sha256').update(value).digest('hex');
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
async function atomic(path, value) { await writeFile(`${path}.tmp`, JSON.stringify(value), { mode: 0o600 }); await rename(`${path}.tmp`, path); }
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.xml': 'application/xml', '.pdf': 'application/pdf', '.gif': 'image/gif' };
export async function checkWithdrawnPaths(out, withdrawn = []) {
  // News appears on archive and paginated lists as well as its canonical anchor.
  const news=withdrawn.filter(item=>item.paths.some(path=>path.startsWith('/news/')));
  if(news.length) {
    const root=join(out,'news');
    let files=[];try {files=await readdir(root,{recursive:true});} catch(error) {if(error.code!=='ENOENT')throw error;}
    for(const file of files.filter(file=>file.endsWith('.html'))) {
      const html=await readFile(join(root,file),'utf8');
      for(const item of news) for(const anchor of [`cms-${item.contentId}`,...(item.sourceId===null?[]:[`news-${item.sourceId}`])]) {
        if(html.includes(`id="${anchor}"`)||html.includes(`id='${anchor}'`)) throw Error('withdrawn_news_still_present');
      }
    }
  }
  for (const item of withdrawn) for (const path of item.paths) {
    const [pathname,anchor]=path.split('#');
    const file=resolve(out, `.${decodeURIComponent(pathname)}`, 'index.html');
    if(!file.startsWith(resolve(out)+'/')) throw Error('invalid_withdrawn_path');
    let html; try { html=await readFile(file,'utf8'); } catch(error) { if(error.code==='ENOENT') continue; throw error; }
    if(!anchor || html.includes(`id="${anchor}"`) || html.includes(`id='${anchor}'`)) throw Error('withdrawn_path_still_present');
  }
}
export async function writeBlogAssets(out, assets) {
  if (!assets.length) return;
  const dir = join(out, '__cms-media');
  await mkdir(dir);
  for (const { id, extension, bytes } of assets) {
    if (!/^asset_[a-f0-9]{32}$/.test(id) || !['png', 'jpg', 'gif', 'webp', 'pdf'].includes(extension)) throw new Error('invalid_blog_asset');
    await writeFile(join(dir, `${id}.${extension}`), Buffer.from(bytes, 'base64'), { flag: 'wx' });
  }
}
async function checkEnglish(out,body){
  const expected=new Set((body.blogs??[]).filter(blog=>blog.english).map(blog=>decodeURIComponent(blog.path.slice(1,-1))));
  const actual=await readdir(join(out,'en'),{withFileTypes:true});
  for(const entry of actual) if(entry.isDirectory() && entry.name!=='blog' && !expected.has(entry.name))throw Error('unexpected_english_page');
  const list=await readFile(join(out,'en/blog/index.html'),'utf8');
  for(const blog of body.blogs??[]){
    const slug=decodeURIComponent(blog.path.slice(1,-1));
    if(!slug || /[/\\]/.test(slug) || slug==='.' || slug==='..') throw Error('invalid_english_path');
    const original=await readFile(join(out,slug,'index.html'),'utf8');
    if(original.includes('hreflang="en"')!==!!blog.english) throw Error('english_link_mismatch');
    if(blog.english){
      const html=await readFile(join(out,'en',slug,'index.html'),'utf8');
      if(!html.includes('hreflang="ja"') || (!list.includes('href="/en/'+slug+'/"') && !list.includes('href="/en'+blog.path+'"')))throw Error('english_article_missing');
    }
  }
  const change=body.englishChange;
  if(change && expected.has(decodeURIComponent(change.path.slice(4,-1)))!==change.visible) throw Error('english_publication_mismatch');
}
export async function checkBlogPaths(out, blogs, redirects) {
  for (const { path } of blogs) {
    const slug = path.slice(1, -1);
    const decoded = decodeURIComponent(slug);
    if (!path.startsWith('/') || !path.endsWith('/') || !decoded || decoded === '.' || decoded === '..' || /[/\\]/.test(decoded)) throw new Error('invalid_blog_path');
    const html = await readFile(join(out, decoded, 'index.html'), 'utf8');
    const marker = Buffer.from(decoded).toString('hex');
    if (!html.includes(`data-cms-blog="${marker}"`)) throw new Error('blog_url_reserved');
  }
  for (const { from } of redirects) {
    if (from.startsWith('/events/')) continue;
    const path = resolve(out, `.${decodeURIComponent(from)}`);
    if (!path.startsWith(out + '/')) throw new Error('invalid_blog_path');
    const existing = await stat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (existing) throw new Error('blog_redirect_url_reserved');
  }
}
export async function checkArticlePaths(out, articles) {
  for (const { type, path, imported } of articles) {
    const newsMatch = type === 'news' && typeof path === 'string' ? path.match(/^(\/news\/(?:(?:page\/[1-9][0-9]*|archive\/\d{4})\/)?)#cms-([a-f0-9-]{36})$/i) : null;
    if (type === 'news' && !newsMatch) throw new Error('invalid_article_path');
    const prefix = type === 'news' ? newsMatch?.[1] + '#cms-' : { pressCoverage: '/media/', video: '/channel/' }[type];
    if (!prefix || typeof path !== 'string' || !path.startsWith(prefix)) throw new Error('invalid_article_path');
    const part = type === 'news' ? path.slice(prefix.length) : path.slice(prefix.length, -1);
    const decoded = decodeURIComponent(part);
    if (!decoded || /[/\\?#\s]/.test(decoded) || decoded === '.' || decoded === '..' || (type !== 'news' && !path.endsWith('/'))) throw new Error('invalid_article_path');
    const pathname = type === 'news' ? newsMatch[1].slice(1) : prefix.slice(1) + decoded;
    const html = await readFile(join(out, pathname, 'index.html'), 'utf8');
    if (!html.includes(`data-cms-article="${Buffer.from(path).toString('hex')}"`)) throw new Error('article_url_reserved');
    if (imported?.anchor && html.split(`id="${imported.anchor}"`).length !== 2) throw new Error('imported_anchor_missing_or_duplicate');
  }
}
export async function readStaticRedirects(out) {
  return (await readFile(join(out, '_redirects'), 'utf8')).trim().split('\n').filter(Boolean).map(line => {
    const [from, to, status, extra] = line.split(/\s+/);
    if (status !== '301' || extra || !from?.startsWith('/') || !to?.startsWith('/')) throw new Error('invalid_listing_redirect');
    // URL.pathname and Location use encoded paths, including Japanese categories.
    return { from, to };
  });
}
/** Local static hosting. Releases survive restart; incomplete builds never become visible. */
export async function startPublicationRunner(root, { controlPort = 8789, sitePort = 4327 } = {}) {
  let siteOrigin = `http://127.0.0.1:${sitePort}`;
  await mkdir(root, { recursive: true });
  let active = await readJson(join(root, 'active.json')).catch(() => null);
  let building = false;
  let child;
  const running = new Set();
  const keyOf = d => {
    if (!/^[0-9a-f-]{36}$/i.test(d?.operationId) || !Number.isSafeInteger(d.attempt) || d.attempt < 1 || !/^[0-9a-f]{64}$/.test(d.hash)) throw new Error('invalid_delivery');
    return `${d.operationId}-${d.attempt}`;
  };
  const result = (d, status, hash) => ({ status, operationId: d.operationId, attempt: d.attempt, hash: d.hash, receipt: `${keyOf(d)}:${hash}` });
  async function inspect(d,english=false) {
    const key = keyOf(d);
    const record = await readJson(join(root, key, 'record.json')).catch(() => null);
    if(!record && english && !running.has(key))return {status:'missing'};
    if (record && record.hash !== d.hash) throw new Error('delivery_mismatch');
    if (record?.status === 'succeeded' || active?.key === key) return result(d, 'succeeded', record.releaseHash);
    if (record?.status === 'failed' || (record && !running.has(key))) return result(d, 'failed', record.releaseHash);
    return { status: 'unknown' };
  }
  async function renderSite(dir,out) {
      await new Promise((res, rej) => {
        child = spawn(process.execPath, [join(astro, 'node_modules/astro/bin/astro.mjs'), 'build', '--outDir', out], {
          cwd: astro, env: { ...process.env, CMS_LOCAL_ENGLISH: '1', PAF_EN_REVIEW: '', CMS_EVENT_SNAPSHOT: '', CMS_RELEASE_SNAPSHOT: join(dir, 'snapshot.json'), CMS_BLOG_RELEASE_SNAPSHOT: join(dir, 'blogs.json'), CMS_SITE_ORIGIN: siteOrigin, TZ: 'Asia/Tokyo' },
          stdio: ['ignore', 'ignore', 'pipe'],
        });
        let error = ''; child.stderr.on('data', chunk => { error = (error + chunk).slice(-3000); });
        child.on('error', rej); child.on('exit', code => code === 0 ? res() : rej(new Error(`Astro build failed (${code}): ${error}`)));
      });
  }
  // Temporary drafts never become the active site and are not served from the site port.
  async function preview({text,assets}) {
    const dir=await mkdtemp(join(root,'preview-'));
    try {
      const out=join(dir,'site');
      await atomic(join(dir,'snapshot.json'),{schemaVersion:'cms-events/v1',events:[],filmTags:[],eventTags:[]});
      await atomic(join(dir,'blogs.json'),{preview:text,blogs:[],assets:assets.map(({id,extension})=>({id,extension}))});
      await renderSite(dir,out);
      let html=await readFile(join(out,'en/cms-preview/index.html'),'utf8');
      // Inline only the generated local styles and referenced images for the sandboxed frame.
      for(const [tag,file] of html.matchAll(/<link[^>]*href="\/(_astro\/[a-z0-9._-]+\.css)"[^>]*>/gi)){
        const css=await readFile(join(out,file),'utf8');
        html=html.replace(tag,()=>'<style>'+css+'</style>');
      }
      for(const {id,extension,bytes} of assets) {
        if(mime['.'+extension]?.startsWith('image/')) {
          html=html.replaceAll('src="/__cms-media/'+id+'.'+extension+'"','src="data:'+mime['.'+extension]+';base64,'+bytes+'"');
        }
      }
      // No external requests, inline script execution or navigation from private copy.
      html=html.replace(/<head[^>]*>/i,tag=>tag+`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`)
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'')
        .replace(/<a\b[^>]*>/gi,'<a>');
      return {html};
    }finally{await rm(dir,{recursive:true,force:true});}
  }
  async function build(body, key, dir, releaseHash) {
    const { delivery: d, redirects } = body;
    try {
      const out = join(dir, 'site');
      await renderSite(dir,out);

      await checkWithdrawnPaths(out, body.withdrawn ?? []);
      await checkBlogPaths(out, body.blogs ?? [], redirects);
      await checkEnglish(out,body);
      await checkArticlePaths(out, body.articles ?? []);
      await writeBlogAssets(out, body.assets ?? []);
      const target = resolve(out, `.${decodeURIComponent(d.routes.canonicalPath.split('#')[0])}`, 'index.html');
      if (!target.startsWith(out + '/')) throw new Error('invalid_path');
      if(d.action!=='withdraw') await stat(target);
      await atomic(join(out, '__release.json'), { releaseId: key, hash: releaseHash });
      const listingRedirects = await readStaticRedirects(out);
      const next = { key, releaseHash, redirects: [...redirects, ...listingRedirects] };
      await atomic(join(root, 'active.json'), next);
      active = next;
      await atomic(join(dir, 'record.json'), { hash: d.hash, releaseHash, status: 'succeeded' });
    } catch (error) {
      if (active?.key !== key) await atomic(join(dir, 'record.json'), { hash: d.hash, releaseHash, status: 'failed' });
      console.error('Local publication:', error.message);
    } finally { running.delete(key); building = false; child = undefined; }
  }
  const control = createServer(async (req, res) => {
    try {
      // No browser or cross-origin calls: only the loopback Worker may submit JSON.
      if (req.method !== 'POST' || req.headers.origin || req.headers['x-cms-runner'] !== 'local-publication' || req.headers['content-type'] !== 'application/json') { res.writeHead(403).end(); return; }
      let input = ''; for await (const chunk of req) { input += chunk; if (input.length > 64 * 1024 * 1024) throw new Error('too_large'); }
      const body = JSON.parse(input);
      if(req.url==='/english-preview'){
        if(building){res.writeHead(409).end();return;}
        building=true;
        try {
          const page=await preview(body);
          res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(page));
        }finally{building=false;child=undefined;}
        return;
      }
      const d = body.delivery; const key = keyOf(d);
      if (req.url !== '/deploy' && req.url !== '/inspect') { res.writeHead(404).end(); return; }
      if (req.url === '/deploy') {
        const dir = join(root, key);
        const prior = await readJson(join(dir, 'record.json')).catch(() => null);
        if (!prior) {
          if (building) {
            const outcome = running.has(key) ? {status:'unknown'} : result(d,'failed','busy');
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(outcome));
            return;
          }
          if (digest(JSON.stringify(d.payload)) !== d.hash || !Array.isArray(body.redirects)) throw new Error('invalid_payload');
          if(d.action==='withdraw') validateStagingManifest(body);
          building = true; running.add(key);
          try {
            await mkdir(dir, { recursive: true });
            const releaseHash = digest(JSON.stringify({ snapshot: body.snapshot, redirects: body.redirects, blogs: body.blogs ?? [], articles: body.articles ?? [], assets: body.assets ?? [], ...(body.withdrawn?.length ? {withdrawn:body.withdrawn} : {}) }));
            await atomic(join(dir, 'snapshot.json'), body.snapshot);
            await atomic(join(dir, 'blogs.json'), { withdrawn:body.withdrawn ?? [], blogs: body.blogs ?? [], articles: body.articles ?? [], assets: (body.assets ?? []).map(({ id, extension }) => ({ id, extension })) });
            await atomic(join(dir, 'record.json'), { hash: d.hash, releaseHash, status: 'building' });
            void build(body, key, dir, releaseHash);
          } catch (error) {
            running.delete(key);
            building = false;
            throw error;
          }
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(await inspect(d,body.english)));
    } catch (error) { console.error('Local runner request:', error.message); res.writeHead(503).end(); }
  });
  const site = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
    try {
      const release = active;
      if (!release) { res.writeHead(404).end(); return; }
      const url = new URL(req.url, siteOrigin);
      const redirect = release.redirects.find(r => r.from === url.pathname);
      if (redirect) { res.writeHead(301, { Location: redirect.to }).end(); return; }
      const base = join(root, release.key, 'site');
      let path = resolve(base, `.${decodeURIComponent(url.pathname)}`);
      if (!path.startsWith(base + '/') && path !== base) throw new Error('invalid_path');
      if ((await stat(path)).isDirectory()) path = join(path, 'index.html');
      const bytes = await readFile(path);
      res.writeHead(200, { 'X-Content-Type-Options': 'nosniff', 'Content-Type': mime[extname(path)] ?? 'application/octet-stream', 'X-Publication-Release': release.key });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch { res.writeHead(404).end(); }
  });
  await Promise.all([new Promise((res, rej) => control.once('error', rej).listen(controlPort, '127.0.0.1', res)), new Promise((res, rej) => site.once('error', rej).listen(sitePort, '127.0.0.1', res))]);
  siteOrigin = `http://127.0.0.1:${site.address().port}`;
  const controlOrigin = `http://127.0.0.1:${control.address().port}`;
  console.log(`Published site: ${siteOrigin}`);
  return { siteOrigin, controlOrigin, async close() { child?.kill('SIGTERM'); await Promise.all([new Promise(resolve => control.close(resolve)), new Promise(resolve => site.close(resolve))]); } };
}
