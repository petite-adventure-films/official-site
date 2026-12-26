import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../lib/api-client';
import { blank, type Article, type Versions } from './editions';
export function useEditions(existing?: string) {
  const [id] = useState(() => existing ?? crypto.randomUUID());
  const base = '/api/editions/' + id;
  const [value, set] = useState<Article>(() => blank(id));
  const [ready, loaded] = useState(!existing);
  const [status, notify] = useState(''),
    [busy, lock] = useState(false);
  const model = useRef({
    a: value,
    dirty: false,
    flight: null as Promise<void> | null,
    pending: null as null | { body: string; draft: Versions },
  });
  const m = model.current;
  useEffect(() => {
    let active = true;
    if (existing)
      api<Article>(base)
        .then((a) => {
          if (active) {
            m.a = a;
            set(a);
            loaded(true);
          }
        })
        .catch(() => notify('読み込みに失敗しました'));
    const warn = (event: BeforeUnloadEvent) => {
      if (m.dirty || m.flight) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      active = false;
      window.removeEventListener('beforeunload', warn);
    };
  }, [base, existing, m]);
  function change(draft: Versions) {
    m.dirty = true;
    m.a = { ...m.a, draft };
    set(m.a);
  }
  function error(e: unknown) {
    const code = e instanceof ApiError ? e.code : '';
    notify(
      (
        {
          conflict:
            '別の画面で更新されました。入力内容を控えてから再読み込みしてください。',
          translation_limit:
            'タイトル・本文を入力してください。試訳は32ブロックまでです。',
          invalid_slug: 'slugを確認してください。',
          url_reserved: 'このURLは使用できません。',
          check_publication:
            'タイトル・本文・カテゴリと公開対象を確認してください。',
          translation_failed:
            '翻訳に失敗しました。入力内容は保持されています。',
          translation_unavailable: '翻訳サービスに接続できません。',
          translating: '翻訳中です。しばらくお待ちください。',
        } as Record<string, string>
      )[code] ??
        (m.dirty
          ? '自動保存に失敗しました'
          : '操作に失敗しました。再度お試しください。'),
    );
  }
  async function drain() {
    while (m.dirty) {
      notify('自動保存中…');
      m.pending ??= {
        draft: m.a.draft,
        body: JSON.stringify({
          action: 'save',
          operation: crypto.randomUUID(),
          version: m.a.version,
          draft: m.a.draft,
        }),
      };
      const result = await api<Article>(base, {
        method: 'POST',
        body: m.pending.body,
      }).catch((e) => {
        if (e instanceof ApiError && [413, 422].includes(e.status))
          m.pending = null;
        throw e;
      });
      m.dirty = m.a.draft !== m.pending.draft;
      m.a = m.dirty ? { ...result, draft: m.a.draft } : result;
      m.pending = null;
      set(m.a);
      if (!existing)
        history.replaceState(null, '', '/cms/blog/' + id + '/edit');
    }
    notify('');
  }
  async function flush() {
    if (!m.flight)
      m.flight = drain().finally(() => {
        m.flight = null;
      });
    await m.flight;
    return m.a;
  }
  useEffect(() => {
    if (!m.dirty) return;
    const timer = setTimeout(() => void flush().catch(error), 750);
    return () => clearTimeout(timer);
  }, [value.draft]);
  async function run(fn: (a: Article) => Promise<void> | void) {
    if (busy) return;
    lock(true);
    try {
      await fn(await flush());
    } catch (e) {
      error(e);
    } finally {
      lock(false);
    }
  }
  async function action(data: object) {
    const next = await api<Article>(base, {
      method: 'POST',
      body: JSON.stringify({
        ...data,
        version: m.a.version,
        operation: crypto.randomUUID(),
      }),
    });
    set((m.a = next));
    notify('');
  }
  return { value, ready, status, busy, change, run, action };
}
