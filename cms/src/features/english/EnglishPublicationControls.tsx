// Figma: https://www.figma.com/design/hk5yiH5HW5Es7RMSzzJIIa?node-id=155-1483
import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  Typography,
} from '@mui/material';
import { Section } from '../../components/Layout';
import { api, ApiError } from '../../lib/api-client';
import type { EnglishReleaseRequest, EnglishReleaseState, EnglishState } from './model';

export function EnglishPublicationControls({
  id,
  state,
  dirty,
  disabled,
  onBusy,
}: {
  id: string;
  state: EnglishState;
  dirty: boolean;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const base = '/api/contents/' + id + '/english';
  const path = base + '/publication';
  const [release, setRelease] = useState<EnglishReleaseState>();
  const [refresh, setRefresh] = useState(0);
  const [working, setWorking] = useState<'preview' | 'publish' | 'withdraw'>();
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const pending = release?.operation?.state === 'pending';
  const live = release?.live;
  const updated = live && state.history[0]?.version !== live.revision;
  const changed = state.sourceRevision !== state.publishedRevision;
  const blocked = disabled || !!working || pending || !release || unavailable;
  const poll = () => setRefresh((n) => n + 1);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const status = await api<EnglishReleaseState>(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setRelease(status);
        setUnavailable(false);
        if (status.operation?.state === 'pending') timer = setTimeout(read, 900);
      } catch {
        if (!controller.signal.aborted) setUnavailable(true);
      }
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, refresh, state.version]);
  useEffect(() => {
    onBusy(!!working || pending || !!live);
    return () => onBusy(false);
  }, [onBusy, working, pending, live]);

  async function preview() {
    setWorking('preview');
    setError('');
    try {
      const result = await api<{ html: string }>(base + '/preview', {
        method: 'POST',
        body: JSON.stringify({ expectedVersion: state.version }),
      });
      setHtml(result.html);
    } catch {
      setError('プレビューを生成できませんでした。保存状態を確認し、再試行してください。');
    } finally {
      setWorking(undefined);
    }
  }
  async function submit(action: EnglishReleaseRequest['action']) {
    if (!state.publishedRevision || blocked) return;
    const prompt =
      action === 'withdraw'
        ? '英語版だけを非公開にします。日本語版と英訳の履歴は残ります。'
        : '保存済みの英訳をローカルの英語サイトに公開します。';
    if (!window.confirm(prompt)) return;
    const input: EnglishReleaseRequest = {
      action,
      operationId: crypto.randomUUID(),
      expectedVersion: state.version,
      sourceRevision: state.publishedRevision,
      previousId: live?.id ?? null,
    };
    setWorking(action);
    setError('');
    try {
      await api(path, { method: 'POST', body: JSON.stringify(input) });
      setRelease(undefined);
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === 'english_incomplete'
          ? '英語タイトルと本文を入力して保存してください。'
          : e instanceof ApiError && e.status === 409
            ? '別の変更または公開処理があります。最新の状態を確認してください。'
            : '受付結果を確認できませんでした。公開状態を確認してください。',
      );
    } finally {
      setWorking(undefined);
      poll();
    }
  }
  return (
    <Section label="英語版の公開管理">
      <Typography variant="subtitle2">英語版の公開管理（ローカル）</Typography>
      {unavailable ? (
        <Alert severity="warning" action={<Button onClick={poll}>再確認</Button>}>
          公開状態を確認できません。
        </Alert>
      ) : (
        <Typography variant="body2" aria-live="polite">
          {!release
            ? '公開状態を確認中…'
            : pending
              ? release.operation?.action === 'withdraw'
                ? '取り下げ中…'
                : '公開処理中…'
              : live
                ? updated
                  ? '公開中・修正下書きあり'
                  : '公開中'
                : '非公開'}
        </Typography>
      )}
      {live && (
        <Link href={live.url} target="_blank" rel="noopener">
          公開中の英語版を見る
        </Link>
      )}
      {live && live.source !== state.publishedRevision && (
        <Alert severity="warning">公開中の英訳は以前の原文に基づいています。</Alert>
      )}
      {release?.operation?.state === 'failed' && (
        <Alert severity="error">前回の反映に失敗しました。公開状態は変更されていません。</Alert>
      )}
      {error && <Alert severity="error">{error}</Alert>}
      <Button
        variant="outlined"
        disabled={blocked || dirty || !state.draft}
        onClick={() => void preview()}
      >
        {working === 'preview' ? 'プレビュー生成中…' : '英語版をプレビュー'}
      </Button>
      <Button
        variant="contained"
        disabled={
          blocked ||
          dirty ||
          !state.draft ||
          !state.publishedRevision ||
          changed ||
          (!!live && !updated)
        }
        onClick={() => void submit('publish')}
      >
        {live ? '英語版を更新' : '英語版を公開'}
      </Button>
      {live && (
        <Button color="error" disabled={blocked} onClick={() => void submit('withdraw')}>
          英語版を非公開にする
        </Button>
      )}
      {(!state.draft || dirty) && (
        <Typography variant="caption">先に英訳を下書き保存してください。</Typography>
      )}
      {!state.publishedRevision && (
        <Typography variant="caption">日本語版の公開後に英語版を公開できます。</Typography>
      )}
      {live && (
        <Typography variant="caption">「なし」にする前に英語版を非公開にしてください。</Typography>
      )}
      <Dialog
        open={!!html}
        fullWidth
        maxWidth="lg"
        onClose={() => setHtml('')}
        aria-labelledby="english-preview-title"
      >
        <DialogTitle id="english-preview-title">英語版のプレビュー（保存済み下書き）</DialogTitle>
        <DialogContent>
          <Typography variant="body2">表示確認用です。リンクや外部動画は無効です。</Typography>
          {html && (
            <iframe
              className="w-full h-[70vh]"
              title="英語版の下書き"
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={html}
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setHtml('')}>閉じる</Button>
        </DialogActions>
      </Dialog>
    </Section>
  );
}
