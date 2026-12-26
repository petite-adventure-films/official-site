import type { BlogDraft } from '../blog/draft';
import { emptyBlogDraft } from '../blog/draft';
export const languages = ['ja', 'en'] as const;
export type Lang = (typeof languages)[number];
export const names = { ja: '日本語', en: '英語' };
export type Copy = Pick<BlogDraft, 'title' | 'body'>;
export type Fields = Omit<BlogDraft, keyof Copy> & { thumbnail?: string };
export type Edition = Copy & {
  edited: string;
  published?: string;
  source?: string;
};
export type Versions = Partial<Record<Lang, Edition>> & { fields: Fields };
export type Article = {
  id: string;
  version: number;
  draft: Versions;
  live: Versions;
  operation?: string;
};
export const fieldNames = {
  slug: 'URL',
  categoryId: 'カテゴリ',
  isRecommended: 'おすすめ',
  isWorkshopReport: 'ワークショップ報告',
  thumbnail: 'サムネイル',
  filmTagIds: '映画タグ',
  eventTagIds: 'イベントタグ',
};
export const fields = Object.keys(fieldNames) as (keyof Fields)[];
export type Target = Lang | keyof Fields;
export function split({ title, body, ...fields }: BlogDraft) {
  return { copy: { title, body }, fields };
}
export function blank(id: string): Article {
  return {
    id,
    version: 0,
    draft: { fields: split(emptyBlogDraft()).fields },
    live: { fields: split(emptyBlogDraft()).fields },
  };
}
export function copyOf({ title, body }: Copy) {
  return { title, body };
}
export function differs(a: unknown, b: unknown) {
  return JSON.stringify(a) !== JSON.stringify(b);
}
export function changed({ draft, live }: Article): Target[] {
  const initial = !live.ja && !live.en;
  return [
    ...languages.filter(
      (l) =>
        draft[l] && (!live[l] || differs(copyOf(draft[l]), copyOf(live[l]))),
    ),
    ...fields.filter((k) =>
      initial
        ? k === 'slug' ||
          k === 'categoryId' ||
          (Boolean(draft.fields[k]) && differs(draft.fields[k], live.fields[k]))
        : differs(draft.fields[k], live.fields[k]),
    ),
  ];
}
export function release(article: Article, selected: Target[], now: string) {
  const { draft, live } = article;
  if (
    !selected.length ||
    selected.some((key) => !changed(article).includes(key))
  )
    throw Error('invalid_selection');
  const next = structuredClone(live);
  if (!live.ja && !live.en) {
    if (!selected.some((k) => k === 'ja' || k === 'en'))
      throw Error('language_required');
    next.fields = structuredClone(draft.fields);
  }
  for (const k of selected) {
    if (k === 'ja' || k === 'en') {
      const text = draft[k]!;
      if (
        !text.title.trim() ||
        !text.body.doc.content?.some((n) => n.content?.length || n.attrs)
      )
        throw Error('incomplete');
      next[k] = {
        ...copyOf(text),
        edited: text.edited,
        published: live[k]?.published ?? now,
      };
    } else if (draft.fields[k] === undefined) delete next.fields[k];
    else Object.assign(next.fields, { [k]: draft.fields[k] });
  }
  if (!next.fields.categoryId) throw Error('category_required');
  return next;
}
