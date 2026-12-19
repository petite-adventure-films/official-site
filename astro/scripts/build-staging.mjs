import { publicationTarget } from '../../cms/scripts/publication-target.mjs';
import { execFileSync } from 'node:child_process';
import { renameSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const target = publicationTarget(process.env.PUBLICATION_TARGET);
const out = process.env.PAF_STAGING_OUTPUT || fileURLToPath(new URL(target.outputDirectory + '/', root));
const video = join(out, 'assets/video/home.mp4');
const temporary = video + '.staging.mp4';
const limit = 25 * 1024 * 1024;

execFileSync(process.execPath, ['node_modules/astro/bin/astro.mjs', 'build', '--outDir', out], {
  cwd: root,
  stdio: 'inherit',
});
if (!process.env.PAF_INCREMENTAL_VIDEO && statSync(video).size > limit) {
  try {
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', video,
      '-c:v', 'libx264', '-preset', 'fast', '-b:v', '2200k', '-maxrate', '2350k', '-bufsize', '4700k',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', temporary,
    ], { stdio: 'inherit' });
    if (statSync(temporary).size > limit) throw new Error('Staging home video exceeds the Workers asset limit');
    renameSync(temporary, video);
  } finally {
    rmSync(temporary, { force: true });
  }
}
if (!process.env.PAF_INCREMENTAL_VIDEO) console.log(`Staging home video: ${statSync(video).size} bytes`);
