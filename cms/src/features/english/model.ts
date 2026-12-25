import type { BlogDraft } from '../blog/draft';

export type EnglishText = Pick<BlogDraft, 'title' | 'body'>;
export type EnglishChange =
  | { action: 'configure'; enabled: boolean }
  | { action: 'save'; payload: EnglishText; sourceRevision: string | null }
  | { action: 'restore'; from: number };
export type EnglishRequest = EnglishChange & { operationId: string; expectedVersion: number };
export type EnglishRevision = {
  version: number;
  createdAt: string;
  author: string;
  title: string;
  restoredFrom: number | null;
};
export type EnglishState = {
  enabled: boolean;
  version: number;
  draft: EnglishText | null;
  sourceRevision: string | null;
  source: EnglishText | null;
  publishedSource: EnglishText | null;
  publishedRevision: string | null;
  history: EnglishRevision[];
};

// Keep the visible revision number independent of the optimistic locking token.
export function englishHistory(entries: EnglishRevision[]) {
  const numbers = new Map(entries.map((row, index) => [row.version, entries.length - index]));
  return entries.map((row) => ({
    ...row,
    number: numbers.get(row.version)!,
    restoredNumber: row.restoredFrom == null ? undefined : numbers.get(row.restoredFrom),
  }));
}

export function englishStatus(state: EnglishState, busy: boolean, dirty: boolean) {
  if (busy) return '処理中…';
  if (dirty) return '英訳は未保存です';
  return state.draft ? '英訳は保存済みです' : '英訳は未作成です';
}

export function englishHint(hasArticle: boolean, state?: EnglishState) {
  if (!hasArticle) return '日本語の記事を保存すると選択できます。';
  if (!state) return '英語版の設定を確認中です。';
  if (state.enabled) return 'English タブで英訳の編集と公開ができます。';
  if (state.draft) return '保存済みの英訳と履歴は残っています。';
  return '英語版を作成する場合は「あり」にします。';
}

export type EnglishReleaseState = {
  live: { id: string; revision: number; source: string; url: string } | null;
  operation: {
    id: string;
    state: 'pending' | 'failed' | 'succeeded';
    action: 'publish' | 'withdraw';
  } | null;
};
export type EnglishReleaseRequest = {
  action: 'publish' | 'withdraw';
  operationId: string;
  expectedVersion: number;
  sourceRevision: string;
  previousId: string | null;
};
