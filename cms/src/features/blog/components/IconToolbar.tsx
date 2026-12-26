import type { Editor } from '@tiptap/react';
import { Divider, IconButton, Tooltip } from '@mui/material';
import Title from '@mui/icons-material/Title';
import FormatBold from '@mui/icons-material/FormatBold';
import List from '@mui/icons-material/FormatListBulleted';
import Numbered from '@mui/icons-material/FormatListNumbered';
import Quote from '@mui/icons-material/FormatQuote';
import Link from '@mui/icons-material/Link';
import Image from '@mui/icons-material/Image';
import Pdf from '@mui/icons-material/PictureAsPdf';
import Movie from '@mui/icons-material/Videocam';
import More from '@mui/icons-material/MoreHoriz';
import Undo from '@mui/icons-material/Undo';
import Redo from '@mui/icons-material/Redo';
type Props = {
  editor: Editor | null;
  menu: (el: HTMLElement) => void;
  more: (el: HTMLElement) => void;
  link: () => void;
  image: () => void;
  pdf: () => void;
  video: () => void;
};
export function IconToolbar({ editor: e, ...open }: Props) {
  const button = (
    label: string,
    Icon: typeof Title,
    click: (el: HTMLElement) => void,
    mark?: string,
    disabled = false,
  ) => (
    <Tooltip title={label}>
      <span>
        <IconButton
          aria-label={label}
          aria-pressed={mark ? !!e?.isActive(mark) : undefined}
          disabled={!e || disabled}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={(ev) => click(ev.currentTarget)}
        >
          <Icon sx={{ fontSize: 22 }} />
        </IconButton>
      </span>
    </Tooltip>
  );
  return (
    <div className="edition-tools" role="group" aria-label="本文の操作">
      {button('段落・見出し', Title, open.menu)}
      {button(
        '太字',
        FormatBold,
        () => e?.chain().focus().toggleBold().run(),
        'bold',
      )}
      <Divider orientation="vertical" sx={{ height: 20 }} />
      {button(
        '箇条書き',
        List,
        () => e?.chain().focus().toggleBulletList().run(),
        'bulletList',
      )}
      {button(
        '番号付き',
        Numbered,
        () => e?.chain().focus().toggleOrderedList().run(),
        'orderedList',
      )}
      {button(
        '引用',
        Quote,
        () => e?.chain().focus().toggleBlockquote().run(),
        'blockquote',
      )}
      <Divider orientation="vertical" sx={{ height: 20 }} />
      {button('リンク', Link, open.link, 'link')}
      {button('画像', Image, open.image)}
      {button('PDF', Pdf, open.pdf)}
      {button('動画', Movie, open.video)}
      {button('その他', More, open.more)}
      <span className="flex-1" />
      {button(
        '元に戻す',
        Undo,
        () => e?.chain().focus().undo().run(),
        undefined,
        !e?.can().undo(),
      )}
      {button(
        'やり直す',
        Redo,
        () => e?.chain().focus().redo().run(),
        undefined,
        !e?.can().redo(),
      )}
    </div>
  );
}
