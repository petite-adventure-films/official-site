import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyGeneration } from './generations.mjs';

// Offline export of a frozen, secret-free generation. Never archive the store itself.
export async function exportPortable(store, id, output) {
  const root = await realpath(store);
  const dir = await realpath(output);
  if (root === dir || dir.startsWith(root + sep))
    throw new Error('overlapping_paths');
  const verified = verifyGeneration(root, id);
  const manifest = 'generations/' + id + '.json';
  const bytes = await readFile(join(root, manifest));
  if (createHash('sha256').update(bytes).digest('hex') !== id)
    throw new Error('manifest_mismatch');
  const { files, createdAt } = JSON.parse(bytes);
  const hashes = new Set(files.map((f) => f.sha256));
  const entries = [
    manifest,
    ...Array.from(hashes, (h) => 'blobs/' + h.slice(0, 2) + '/' + h),
  ];
  const exportedAt = new Date().toISOString();
  const filename = 'paf-' + createdAt.slice(0, 10) + '-' + id + '.tar';
  const temp = await mkdtemp(join(dir, '.paf-'));
  try {
    const archive = join(temp, filename);
    const has = (prefix) => files.some((f) => f.key.startsWith(prefix));
    const summary = {
      generation: id,
      generationCreatedAt: createdAt,
      exportedAt,
      files: verified.files,
      uniqueObjects: hashes.size,
      hasObjects: has('objects/'),
      hasArtifacts: has('artifacts/'),
      hasSettings: has('settings/'),
    };
    await writeFile(
      join(temp, 'backup.json'),
      JSON.stringify(summary, null, 2) + '\n',
      { mode: 0o600 },
    );
    await writeFile(
      join(temp, 'RESTORE.txt'),
      [
        'PAF バックアップ復元案内（技術担当者向け）',
        '非公開情報を含むため保管先を限定し、公開サーバーへ置かないでください。',
        '別途記録したtarのSHA-256を照合し、空の専用ディレクトリに展開します。',
        'backup.json の日時は世代の作成と書き出しのUTCです。DBの取得時点や全データの網羅性を保証しません。',
        '展開先で信頼できる #509 の generations.mjs を使用します。復元先は存在しない絶対パスに置き換えます。',
        'node /path/to/generations.mjs verify . ' + id,
        'node /path/to/generations.mjs restore . ' +
          id +
          ' /path/to/new-directory',
        '目録は ' +
          manifest +
          ' です。各keyの内容は blobs/ハッシュ先頭2文字/sha256 にあり、サイズとSHA-256を照合できます。',
        '別環境のDB・添付・生成入力と成果物を検査し、公開・決済・メールを自動再開しないでください。',
        '',
      ].join('\n'),
      { mode: 0o600 },
    );
    // Only validated, hash-derived paths go into the list. Keep lists off argv.
    const list = join(temp, 'files');
    await writeFile(list, entries.join('\n') + '\n', { mode: 0o600 });
    const options = {
      env: { PATH: process.env.PATH, COPYFILE_DISABLE: '1' },
      stdio: 'ignore',
    };
    execFileSync('tar', ['-cf', archive, '-T', list], {
      ...options,
      cwd: root,
    });
    execFileSync('tar', ['-rf', archive, 'backup.json', 'RESTORE.txt'], {
      ...options,
      cwd: temp,
    });
    await chmod(archive, 0o600);
    const check = join(temp, 'check');
    await mkdir(check, { mode: 0o700 });
    execFileSync('tar', ['-xf', archive, '-C', check], options);
    verifyGeneration(check, id);
    for (const file of ['backup.json', 'RESTORE.txt']) {
      if (
        !(await readFile(join(check, file))).equals(
          await readFile(join(temp, file)),
        )
      )
        throw new Error('metadata_mismatch');
    }
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(archive)) hash.update(chunk);
    const size = (await stat(archive)).size;
    await link(archive, join(dir, filename));
    return { ...summary, filename, size, sha256: hash.digest('hex') };
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    if (process.argv.length !== 5) throw new Error('invalid_arguments');
    console.log(JSON.stringify(await exportPortable(...process.argv.slice(2))));
  } catch (error) {
    console.error(
      error.code ??
        (/^[a-z_]+$/.test(error.message) ? error.message : 'export_failed'),
    );
    process.exitCode = 1;
  }
}
