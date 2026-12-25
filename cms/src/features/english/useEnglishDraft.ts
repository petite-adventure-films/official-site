import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../lib/api-client';
import { emptyBlogDraft } from '../blog/draft';
import type { EnglishState, EnglishText, EnglishChange, EnglishRequest } from './model';

export function useEnglishDraft(id?: string) {
  const path = '/api/contents/' + id + '/english';
  const [state, setState] = useState<EnglishState>();
  const [edit, setEdit] = useState<EnglishText>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState<EnglishRequest>();
  const [history, setHistory] = useState<{ version: number; payload: EnglishText }>();
  const saving = useRef(false);
  const dirty = !!edit;

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    setBusy(true);
    setError('');
    api<EnglishState>(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('英語版を読み込めませんでした。');
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [path, id, reload]);

  useEffect(() => {
    if (!dirty && !pending) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, pending]);

  async function write(request: EnglishRequest) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setPending(request);
    try {
      const receipt = await api<{ version: number }>(path, {
        method: 'POST',
        body: JSON.stringify(request),
      });
      const latest = await api<EnglishState>(path);
      if (latest.version !== receipt.version) throw new ApiError(409, 'english_draft_conflict');
      setState(latest);
      setHistory(undefined);
      setEdit(undefined);
      setPending(undefined);
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) {
        setPending(undefined);
        setError(
          e.code === 'english_withdraw_required'
            ? 'English タブで英語版を非公開にしてから「なし」にしてください。'
            : e.status === 409
              ? '原文または英訳が更新されました。入力内容を控えてから再読み込みしてください。'
              : '保存できませんでした。入力内容とログイン状態を確認してください。',
        );
      } else setError('保存結果を確認できませんでした。同じ操作を再試行してください。');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function change(input: EnglishChange) {
    if (!state || busy || pending) return;
    if (input.action !== 'save' && dirty && !window.confirm('未保存の英訳を破棄して続けますか？'))
      return;
    setHistory(undefined);
    void write({ ...input, operationId: crypto.randomUUID(), expectedVersion: state.version });
  }

  async function inspect(version: number) {
    setBusy(true);
    setError('');
    try {
      setHistory({ version, payload: await api<EnglishText>(path + '?version=' + version) });
    } catch {
      setError('履歴を読み込めませんでした。');
    } finally {
      setBusy(false);
    }
  }

  const value = edit ?? state?.draft ?? { title: '', body: emptyBlogDraft().body };
  return {
    state,
    value,
    setEdit,
    dirty,
    change,
    busy,
    error,
    history,
    inspect,
    closeHistory: () => setHistory(undefined),
    restore: (from: number) => change({ action: 'restore', from }),
    locked: busy || !!pending,
    retry: pending ? () => void write(pending) : !state ? () => setReload((n) => n + 1) : undefined,
    refresh: () => {
      if (!dirty && !pending && !busy) setReload((n) => n + 1);
    },
  };
}
