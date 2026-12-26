// Figma 307:7202
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import {
  changed,
  differs,
  fieldNames,
  languages,
  names,
  type Article,
  type Lang,
  type Target,
  type Fields,
} from './editions';
import type { Tags, Tag } from '../../lib/api-client';
export function ReleaseDialog({
  article,
  lang,
  tags,
  categories,
  close,
  confirm,
  busy,
}: {
  article: Article;
  lang: Lang;
  tags: Tags;
  categories: Tag[];
  close: () => void;
  confirm: (keys: Target[]) => void;
  busy: boolean;
}) {
  const { draft, live } = article,
    initial = !live.ja && !live.en;
  const changes = changed(article);
  const shared = changes.filter(
    (k): k is keyof Fields => k !== 'ja' && k !== 'en',
  );
  const [keys, select] = useState<Target[]>(() =>
    changes.filter((k) => k === lang || shared.some((v) => v === k)),
  );
  const applying = shared.some((k) => keys.includes(k));
  const affected = languages
    .filter((l) => live[l] || keys.includes(l))
    .map((l) => names[l] + '版')
    .join('と');
  function describe(k: keyof Fields, v: Fields) {
    const x = v[k];
    if (k === 'categoryId')
      return categories.find((c) => c.id === x)?.name ?? 'なし';
    if (k === 'slug') return v.slug ?? article.id;
    if (k === 'thumbnail') return x ? '選択済み' : 'なし';
    if (typeof x === 'boolean') return x ? 'オン' : 'オフ';
    if (Array.isArray(x))
      return (
        x
          .map(
            (id) =>
              (k === 'filmTagIds' ? tags.filmTags : tags.eventTags).find(
                (t) => t.id === id,
              )?.name ?? id,
          )
          .join('、') || 'なし'
      );
    return 'なし';
  }
  function item(
    label: string,
    detail: string,
    targets: Target[],
    required = false,
  ) {
    const checked =
        targets.length > 0 && targets.every((k) => keys.includes(k)),
      disabled = required || !targets.length;
    return (
      <Box
        component="label"
        key={label}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          py: 1.5,
          borderTop: 1,
          borderColor: 'divider',
          bgcolor: checked ? '#f3f8ff' : undefined,
          cursor: disabled ? 'default' : 'pointer',
        }}
      >
        <Checkbox
          checked={checked}
          disabled={disabled}
          onChange={() =>
            select(
              checked
                ? keys.filter((k) => !targets.includes(k))
                : [...keys, ...targets],
            )
          }
        />
        <div>
          <Typography
            sx={{ fontWeight: 500 }}
            color={disabled && !required ? 'text.disabled' : 'text.primary'}
          >
            {label}
          </Typography>
          <Typography
            variant="body2"
            sx={{ overflowWrap: 'anywhere' }}
            color="text.secondary"
          >
            {detail}
          </Typography>
        </div>
      </Box>
    );
  }
  return (
    <Dialog
      open
      onClose={busy ? undefined : close}
      fullWidth
      sx={{ '& .MuiDialog-paper': { maxWidth: 560, borderRadius: 2 } }}
    >
      <DialogTitle>公開内容の確認</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 2 }}>
          {initial
            ? '初回公開時は、URL・カテゴリ・タグも一緒に反映されます。'
            : '公開する変更を選んでください。選ばなかった変更は下書きに残ります。'}
        </Typography>
        {languages.map((l) =>
          item(
            names[l],
            !draft[l]
              ? '未作成'
              : !changes.includes(l)
                ? '変更なし'
                : [
                    draft[l].title !== live[l]?.title ? 'タイトル' : '',
                    differs(draft[l].body, live[l]?.body) ? '本文' : '',
                  ]
                    .filter(Boolean)
                    .join('・'),
            changes.includes(l) ? [l] : [],
          ),
        )}
        {initial
          ? item(
              'URL・カテゴリ・タグ（必須）',
              'もう一方の言語でも同じ内容が使われます。',
              shared,
              true,
            )
          : shared.map((k) =>
              item(
                fieldNames[k],
                k === 'thumbnail' &&
                  draft.fields.thumbnail &&
                  live.fields.thumbnail
                  ? '画像を変更'
                  : '「' +
                      describe(k, live.fields) +
                      '」から「' +
                      describe(k, draft.fields) +
                      '」に変更',
                [k],
              ),
            )}
        <Typography role="status" variant="body2" sx={{ mt: 2 }}>
          {!keys.length || !affected
            ? '公開する内容を選んでください。'
            : initial
              ? affected + 'を公開します。'
              : applying
                ? affected +
                  'に反映されます。' +
                  (!keys.some((k) => k === 'ja' || k === 'en')
                    ? 'タイトルと本文は変わりません。'
                    : '')
                : '選んだ言語のタイトルと本文だけを反映します。'}
        </Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3 }}>
        <Button disabled={busy} onClick={close}>
          キャンセル
        </Button>
        <Button
          variant="contained"
          disabled={busy || !keys.length || !affected}
          onClick={() => confirm(keys)}
        >
          公開する
        </Button>
      </DialogActions>
    </Dialog>
  );
}
