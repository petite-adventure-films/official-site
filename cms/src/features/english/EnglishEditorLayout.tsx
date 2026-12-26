// Figma: https://www.figma.com/design/hk5yiH5HW5Es7RMSzzJIIa?node-id=155-1483
import { useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Switch,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { EditorLayout, Section } from '../../components/Layout';
import { BodyEditor } from '../blog/components/BodyEditor';
import { englishHistory, englishStatus, englishHint, type EnglishText } from './model';
import { EnglishPublicationControls } from './EnglishPublicationControls';
import { useEnglishDraft } from './useEnglishDraft';

function ReadOnlyText({ text }: { text: EnglishText }) {
  return (
    <>
      <Typography variant="subtitle2">{text.title || '（タイトル未入力）'}</Typography>
      <BodyEditor value={text.body.doc} />
    </>
  );
}

export function EnglishEditorLayout({
  children,
  aside,
  contentId,
}: {
  children: ReactNode;
  aside: ReactNode;
  contentId?: string;
}) {
  const [protectRelease, setProtectRelease] = useState(false);
  const [english, setEnglish] = useState(false);
  const draft = useEnglishDraft(contentId);
  const { state, value, locked, history } = draft;
  const enabled = state?.enabled === true;
  const canOpen = enabled || !!state?.history.length;
  const changed = !!state?.draft && state.sourceRevision !== state.publishedRevision;
  const showEnglish = english && canOpen;
  const error = draft.error && (
    <Alert
      severity="error"
      action={
        draft.retry && (
          <Button color="inherit" onClick={draft.retry}>
            再試行
          </Button>
        )
      }
    >
      {draft.error}
    </Alert>
  );

  const settings = (
    <Section label="英語版">
      <FormControlLabel
        label={'英語版 ' + (enabled ? 'あり' : 'なし')}
        control={
          <Switch
            checked={enabled}
            disabled={!state || locked || protectRelease}
            onChange={(_, checked) => draft.change({ action: 'configure', enabled: checked })}
          />
        }
      />
      <Typography variant="body2">{englishHint(!!contentId, state)}</Typography>
      {draft.dirty && !showEnglish && (
        <Typography variant="body2">英訳に未保存の変更があります。</Typography>
      )}
      {!showEnglish && error}
      {showEnglish && enabled && state && contentId && (
        <EnglishPublicationControls
          id={contentId}
          state={state}
          dirty={draft.dirty}
          disabled={locked}
          onBusy={setProtectRelease}
        />
      )}
    </Section>
  );
  const entries = englishHistory(state?.history ?? []);
  const selected = entries.find((entry) => entry.version === history?.version);
  const revisions = state && (
    <Section label="英訳の履歴">
      <Typography variant="subtitle2">英訳の履歴</Typography>
      {!state.history.length && (
        <Typography variant="body2">保存すると履歴が表示されます。</Typography>
      )}
      {entries.map((r) => (
        <div key={r.version}>
          <Button disabled={locked} onClick={() => void draft.inspect(r.version)}>
            第{r.number}版　{r.title || '（タイトル未入力）'}
          </Button>
          <Typography component="p" variant="caption">
            {new Date(r.createdAt).toLocaleString('ja-JP')}　{r.author}
            {r.restoredNumber && '　復元元 第' + r.restoredNumber + '版'}
          </Typography>
        </div>
      ))}
    </Section>
  );
  return (
    <EditorLayout
      aside={
        <>
          {settings}
          {showEnglish ? revisions : aside}
        </>
      }
    >
      {canOpen && (
        <Tabs
          aria-label="記事の言語"
          value={showEnglish ? 'en' : 'ja'}
          onChange={(_, next) => {
            setEnglish(next === 'en');
            if (next === 'en') draft.refresh();
          }}
        >
          <Tab value="ja" label="日本語" />
          <Tab value="en" label="English" />
        </Tabs>
      )}
      {!showEnglish
        ? children
        : state && (
            <>
              {error}
              <div className="flex items-center gap-cms-actions">
                <Typography role="status" variant="body2">
                  {englishStatus(state, draft.busy, draft.dirty)}
                </Typography>
                {enabled && (
                  <Button
                    variant="contained"
                    disabled={locked || (!draft.dirty && !changed)}
                    onClick={() =>
                      draft.change({
                        action: 'save',
                        payload: value,
                        sourceRevision: state.publishedRevision,
                      })
                    }
                  >
                    {changed ? '原文を確認して英訳を下書き保存' : '英訳を下書き保存'}
                  </Button>
                )}
              </div>
              {changed && (
                <Alert severity="warning">
                  原文が更新されています。保存前に英訳を確認してください。
                </Alert>
              )}
              {state.publishedSource ? (
                <details>
                  <summary>日本語の公開版を確認</summary>
                  <ReadOnlyText key={state.publishedRevision} text={state.publishedSource} />
                </details>
              ) : (
                <Typography variant="body2">
                  日本語は未公開です。日本語タブで原文を確認できます。
                </Typography>
              )}
              {changed && state.source && (
                <details>
                  <summary>前回保存時の原文</summary>
                  <ReadOnlyText text={state.source} />
                </details>
              )}
              {enabled ? (
                <div inert={locked || undefined} className="flex flex-col gap-cms-section">
                  <Section label="英語タイトル">
                    <TextField
                      fullWidth
                      label="英語タイトル"
                      value={value.title}
                      onChange={(e) => draft.setEdit({ ...value, title: e.target.value })}
                    />
                  </Section>
                  <Section label="英語本文">
                    <Typography variant="body2">英語本文</Typography>
                    <BodyEditor
                      key={state.version}
                      label="英語本文"
                      value={value.body.doc}
                      change={(doc) => draft.setEdit({ ...value, body: { schemaVersion: 2, doc } })}
                    />
                  </Section>
                </div>
              ) : (
                state.draft && <ReadOnlyText text={state.draft} />
              )}
            </>
          )}
      <Dialog
        open={!!history}
        fullWidth
        maxWidth="md"
        onClose={draft.closeHistory}
        aria-labelledby="english-history-title"
      >
        <DialogTitle id="english-history-title">英訳の履歴　第{selected?.number}版</DialogTitle>
        <DialogContent>
          {history && <ReadOnlyText key={history.version} text={history.payload} />}
        </DialogContent>
        <DialogActions>
          <Button onClick={draft.closeHistory}>閉じる</Button>
          {history && enabled && (
            <Button disabled={locked} onClick={() => draft.restore(history.version)}>
              この版を新しい下書きに復元
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </EditorLayout>
  );
}
