// Figma 307:6851, 307:7535
import { useState, type ReactNode } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import ChevronLeft from '@mui/icons-material/ChevronLeft';
import { EditorLayout, Section } from '../../components/Layout';
import { api, type Tag, type Tags } from '../../lib/api-client';
import { BodyEditor } from '../blog/components/BodyEditor';
import { MediaPicker } from '../blog/components/MediaPicker';
import { emptyBlogDraft, type BlogDraft } from '../blog/draft';
import { slugIssue } from '../content/slug';
import {
  changed,
  languages,
  names,
  split,
  type Article,
  type Fields,
  type Lang,
  type Copy,
} from './editions';
import { ReleaseDialog } from './ReleaseDialog';
import { useEditions } from './useEditions';
const format = (date: string) =>
  new Date(date).toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Tokyo',
  });
type Props = {
  id?: string;
  categories: Tag[];
  tags: Tags;
  settings: (
    v: BlogDraft,
    change: (v: BlogDraft) => void,
    thumbnail: ReactNode,
  ) => ReactNode;
};
export function EditionEditor({ id, categories, tags, settings }: Props) {
  const {
    value: a,
    change,
    ready,
    status,
    run,
    busy,
    action,
  } = useEditions(id);
  const [selected, select] = useState<Lang>(),
    [manual, write] = useState(false);
  const [translated, refresh] = useState(0);
  const [dialog, show] = useState<
    'publish' | 'withdraw' | 'preview' | 'translate' | 'image'
  >();
  const { draft, live } = a;
  const lang = selected ?? (id && !draft.ja && draft.en ? 'en' : 'ja'),
    text = draft[lang],
    published = live[lang];
  const label = lang === 'en' ? '英語' : '';
  if (!ready)
    return status ? (
      <Alert severity="error">{status}</Alert>
    ) : (
      <CircularProgress />
    );
  const fields = draft.fields;
  const update = (patch: Partial<Fields>) =>
    change({ ...draft, fields: { ...fields, ...patch } });
  const edit = (patch: Partial<Copy>) =>
    change({
      ...draft,
      [lang]: {
        ...split(emptyBlogDraft()).copy,
        edited: '',
        ...text,
        ...patch,
      },
    });
  const close = () => show(undefined);
  const commit = (data: object) => {
    close();
    void run(() => action(data));
  };
  const translate = () => {
    close();
    void run(async () => {
      await action({ action: 'translate', replace: !!draft.en });
      refresh((v) => v + 1);
    });
  };
  const slug = fields.slug ?? (a.version || id ? a.id : '');
  const issue = fields.slug === undefined ? undefined : slugIssue(slug);
  const choose = lang === 'en' && !text && !manual;
  const canTranslate = Boolean(
    draft.ja?.title.trim() &&
    draft.ja.body.doc.content?.some((n) => n.content?.length),
  );
  const thumb = (
    <>
      <Button variant="outlined" fullWidth onClick={() => show('image')}>
        サムネイルを選択
      </Button>
      {fields.thumbnail && (
        <>
          <img
            alt="サムネイル"
            src={'/api/media/' + fields.thumbnail + '/file'}
          />
          <Button onClick={() => update({ thumbnail: undefined })}>
            選択を解除
          </Button>
        </>
      )}
    </>
  );
  function duplicate() {
    void run(async (current) => {
      const next = structuredClone(current.draft);
      delete next.fields.slug;
      const newId = crypto.randomUUID();
      await api<Article>('/api/editions/' + newId, {
        method: 'POST',
        body: JSON.stringify({
          operation: crypto.randomUUID(),
          version: 0,
          draft: next,
          action: 'save',
        }),
      });
      location.assign('/cms/blog/' + newId + '/edit');
    });
  }
  return (
    <div className="edition-layout" aria-busy={busy} inert={busy || undefined}>
      <EditorLayout
        aside={
          <>
            <TextField
              label="slug"
              value={slug}
              error={!!issue}
              helperText={issue}
              slotProps={{ inputLabel: { shrink: true } }}
              onChange={(e) => update({ slug: e.target.value })}
            />
            {settings(
              { ...emptyBlogDraft(), ...fields },
              (v) => update(split(v).fields),
              thumb,
            )}
            <div className="border-t border-cms-divider pt-cms-content">
              <Button onClick={duplicate}>複製</Button>
              <Button disabled>ゴミ箱へ移動</Button>
            </div>
          </>
        }
      >
        <div className="flex flex-col gap-cms-content">
          <div className="flex flex-wrap gap-3 items-center">
            <Button
              startIcon={<ChevronLeft />}
              color="inherit"
              onClick={() => void run(() => location.assign('/cms/blog'))}
            >
              ブログ一覧
            </Button>
            <span className="flex-1" />
            <Typography
              component="span"
              variant="body2"
              role="status"
              color={
                status && status !== '自動保存中…' ? 'error' : 'text.secondary'
              }
            >
              {busy && !status ? '処理中…' : status}
            </Typography>
            {status === '自動保存に失敗しました' && (
              <Button onClick={() => void run(() => {})}>再試行</Button>
            )}
            {published && (
              <Button color="inherit" onClick={() => show('withdraw')}>
                公開停止
              </Button>
            )}
            {!choose && (
              <>
                <Button
                  variant="outlined"
                  disabled={!text}
                  onClick={() => void run(() => show('preview'))}
                >
                  プレビュー
                </Button>
                <Button
                  variant="contained"
                  sx={{ minWidth: 88 }}
                  disabled={(!draft.ja && !draft.en) || !changed(a).length}
                  onClick={() => void run(() => show('publish'))}
                >
                  公開
                </Button>
              </>
            )}
          </div>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              borderBottom: 1,
              borderColor: 'divider',
            }}
          >
            <Tabs
              value={lang}
              onChange={(_, l) => select(l)}
              aria-label="編集言語"
              sx={{ '& .MuiTabs-indicator': { height: 3, borderRadius: 0 } }}
            >
              {languages.map((l) => (
                <Tab
                  key={l}
                  value={l}
                  sx={{ minWidth: 138, fontSize: 16, borderRadius: 0 }}
                  label={
                    <span>
                      {names[l]}
                      <Typography
                        variant="caption"
                        sx={{ ml: 1.5 }}
                        className={live[l] ? 'live-status' : undefined}
                      >
                        {live[l] ? '公開中' : draft[l] ? '下書き' : '未作成'}
                      </Typography>
                    </span>
                  }
                />
              ))}
            </Tabs>
            <Typography variant="caption" color="text.secondary">
              {published?.published && (
                <>
                  <a
                    href={
                      '/' +
                      lang +
                      '/' +
                      encodeURIComponent(live.fields.slug ?? a.id) +
                      '/'
                    }
                    style={{ marginRight: 16 }}
                    target="_blank"
                    rel="noopener"
                  >
                    公開 {format(published.published)}
                  </a>
                </>
              )}
              {text?.edited && '最終編集 ' + format(text.edited)}
            </Typography>
          </Box>
        </div>
        {choose ? (
          <Section label="英語版の作成">
            {canTranslate && (
              <Typography variant="body2">
                日本語記事「{draft.ja?.title}」から英語の下書きを作成できます。
              </Typography>
            )}
            <div className="flex gap-cms-actions">
              <Button
                variant="contained"
                disabled={!canTranslate}
                onClick={translate}
              >
                日本語から自動翻訳
              </Button>
              <Button variant="outlined" onClick={() => write(true)}>
                英語で書く
              </Button>
            </div>
          </Section>
        ) : (
          <>
            <TextField
              label={label + 'タイトル'}
              required
              fullWidth
              value={text?.title ?? ''}
              onChange={(e) => edit({ title: e.target.value })}
              slotProps={{
                inputLabel: { shrink: true },
                htmlInput: { required: false, 'aria-required': true },
              }}
              sx={{ '& input': { fontSize: 22, fontWeight: 500, py: 1.5 } }}
            />
            {lang === 'en' && text && canTranslate && (
              <div className="flex items-center gap-cms-actions">
                <Typography variant="body2">
                  {text.source && text.source !== draft.ja?.edited
                    ? '日本語の原文が変更されました。'
                    : text.source
                      ? '自動翻訳した内容を確認し、必要に応じて修正してください。'
                      : ''}
                </Typography>
                <Button onClick={() => show('translate')}>
                  日本語から再翻訳
                </Button>
              </div>
            )}
            <div className="flex flex-col gap-cms-heading">
              <Typography variant="body2">{label}本文</Typography>
              <BodyEditor
                icons
                key={lang + translated}
                label={label + '本文'}
                value={text?.body.doc ?? emptyBlogDraft().body.doc}
                change={(doc) => edit({ body: { schemaVersion: 2, doc } })}
              />
            </div>
          </>
        )}
      </EditorLayout>
      {dialog === 'publish' && (
        <ReleaseDialog
          article={a}
          lang={lang}
          tags={tags}
          categories={categories}
          busy={busy}
          close={close}
          confirm={(selected) => commit({ action: 'publish', selected })}
        />
      )}
      {dialog === 'image' && (
        <MediaPicker
          kind="image"
          close={close}
          insert={(thumbnail) => {
            update({ thumbnail });
            close();
          }}
        />
      )}
      {dialog === 'preview' && text && (
        <Dialog open onClose={close} fullWidth maxWidth="md">
          <DialogTitle>{names[lang]}版のプレビュー</DialogTitle>
          <DialogContent>
            <iframe
              title={names[lang] + '版のプレビュー'}
              sandbox=""
              src={'/' + lang + '/preview/?draft=' + a.id}
              style={{ width: '100%', height: '70vh', border: 0 }}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={close}>閉じる</Button>
          </DialogActions>
        </Dialog>
      )}
      {(dialog === 'withdraw' || dialog === 'translate') && (
        <Dialog open onClose={close}>
          <DialogTitle>
            {dialog === 'withdraw'
              ? names[lang] + '版の公開を停止しますか？'
              : '英語の下書きを再翻訳しますか？'}
          </DialogTitle>
          <DialogContent>
            {dialog === 'withdraw'
              ? 'この言語だけを非公開にします。下書きは残ります。'
              : '現在の英語の下書きが新しい翻訳に置き換わります。公開版は維持されます。'}
          </DialogContent>
          <DialogActions>
            <Button onClick={close}>キャンセル</Button>
            {dialog === 'withdraw' ? (
              <Button
                color="error"
                onClick={() => commit({ action: 'withdraw', lang })}
              >
                公開停止
              </Button>
            ) : (
              <Button onClick={translate}>再翻訳</Button>
            )}
          </DialogActions>
        </Dialog>
      )}
    </div>
  );
}
