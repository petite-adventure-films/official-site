import type { BodyNode } from '../../src/features/blog/draft';
import type { Copy } from '../../src/features/english/editions';
import { fingerprint, type Database } from '../repositories/content-drafts';
import { HttpError } from '../auth';
export type TranslationAI = {
  run(
    model: string,
    input: { text: string; source_lang: string; target_lang: string },
  ): Promise<{ translated_text: string }>;
};
const model = '@cf/meta/m2m100-1.2b';
export async function translateBlog(
  db: Database,
  ai: TranslationAI | undefined,
  copy: Copy,
) {
  const source = await fingerprint([model, 'v1', copy]);
  const cached = await db
    .prepare('SELECT result FROM blog_translation_requests WHERE source=?')
    .bind(source)
    .first<{ result: string | null }>();
  if (cached?.result) return JSON.parse(cached.result) as Copy;
  if (!ai) throw new HttpError(503, 'translation_unavailable');
  const result = structuredClone(copy);
  const nodes: BodyNode[] = [];
  function walk(node: BodyNode) {
    if (node.text?.trim()) nodes.push(node);
    node.content?.forEach(walk);
  }
  walk(result.body.doc);
  const parts = [result.title, ...nodes.map((n) => n.text!)].map(
    (t) => t.match(/[\s\S]{1,450}/gu) ?? [],
  );
  if (!result.title.trim() || !nodes.length || parts.flat().length > 32)
    throw new HttpError(422, 'translation_limit');
  const now = Date.now();
  const lock = await db
    .prepare(
      'INSERT INTO blog_translation_requests VALUES(?,?,NULL) ON CONFLICT(source) DO UPDATE SET started=excluded.started WHERE result IS NULL AND started<? RETURNING source',
    )
    .bind(source, now, now - 120000)
    .first();
  if (!lock) throw new HttpError(409, 'translating');
  try {
    const output: string[] = [];
    for (const chunks of parts) {
      const words: string[] = [];
      for (const text of chunks) {
        const { translated_text } = await ai.run(model, {
          text,
          source_lang: 'japanese',
          target_lang: 'english',
        });
        if (!translated_text?.trim()) throw Error('empty_translation');
        words.push(translated_text);
      }
      output.push(words.join(' '));
    }
    result.title = output.shift()!;
    nodes.forEach((n, i) => {
      n.text = output[i];
    });
    await db
      .prepare(
        'UPDATE blog_translation_requests SET result=? WHERE source=? AND started=?',
      )
      .bind(JSON.stringify(result), source, now)
      .run();
    return result;
  } catch {
    await db
      .prepare(
        'DELETE FROM blog_translation_requests WHERE source=? AND started=?',
      )
      .bind(source, now)
      .run();
    throw new HttpError(503, 'translation_failed');
  }
}
