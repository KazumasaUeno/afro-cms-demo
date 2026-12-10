import { Box, Divider, IconButton, Stack, Tooltip } from '@mui/material';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { Placeholder } from '@tiptap/extension-placeholder';
import { Bold, Heading2, Heading3, ImagePlus, Italic, List, ListOrdered, Quote, Redo2, Undo2, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PageType } from '@/types';
import { tokens } from '@/theme/tokens';
import { assetIdOfSrc, cmsExtensions, docToHtml, toCmsDoc } from './cmsDoc';

interface Props {
  /** サーバーと同じ renderCmsHtml の出力（最初の値だけ読む。ページ切替時は key を変えて作り直す前提） */
  content: string;
  /** 変更のたびに、本文を renderCmsHtml の HTML にして渡す（保存前の「変更あり」の判定と保存後の一致のため） */
  onChange: (html: string) => void;
  pageType?: PageType;
  assetUrl: (assetId: string) => string;
  /** 画像の選択（素材ドライブ・アップロード）。呼び出し側が ImagePickerDialogView で描く */
  renderPicker: (p: { open: boolean; pageType?: PageType; onClose: () => void; onPick: (img: { src: string; label: string }) => void }) => ReactNode;
  placeholder?: string;
}

function ToolButton({ icon: Icon, label, active, disabled, onClick, shortcut }: { icon: LucideIcon; label: string; active?: boolean; disabled?: boolean; onClick: () => void; shortcut?: string }) {
  return (
    <Tooltip title={shortcut ? `${label}（${shortcut}）` : label}>
      <span>
        <IconButton
          size="small"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          aria-pressed={active}
          sx={{
            width: 34, height: 34, borderRadius: '9px',
            color: active ? tokens.color.primary : tokens.color.inkSoft,
            bgcolor: active ? tokens.color.primarySoft : 'transparent',
            '&:hover': { bgcolor: active ? tokens.color.primarySoft : tokens.color.bgSubtle },
          }}
        >
          <Icon size={17} strokeWidth={2} />
        </IconButton>
      </span>
    </Tooltip>
  );
}

function Toolbar({ editor, onImage }: { editor: Editor; onImage: () => void }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      quote: e.isActive('blockquote'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();
  return (
    <Stack
      direction="row"
      role="toolbar"
      aria-label="書式"
      sx={{
        // 外枠は overflow: clip（hidden だとスクロールコンテナになり sticky が効かない）。上部バーの下に貼り付く
        position: 'sticky', top: tokens.layout.topbar, zIndex: 2, alignItems: 'center', gap: 0.25, p: 0.75, flexWrap: 'wrap',
        bgcolor: `color-mix(in srgb, ${tokens.color.surface} 92%, transparent)`, backdropFilter: 'blur(8px)', borderBottom: `1px solid ${tokens.color.border}`,
      }}
    >
      <ToolButton icon={Heading2} label="見出し（大）" active={s.h2} onClick={() => chain().toggleHeading({ level: 2 }).run()} />
      <ToolButton icon={Heading3} label="見出し（小）" active={s.h3} onClick={() => chain().toggleHeading({ level: 3 }).run()} />
      <Divider orientation="vertical" flexItem sx={{ mx: 0.5, my: 0.75 }} />
      <ToolButton icon={Bold} label="太字" shortcut="Ctrl+B" active={s.bold} onClick={() => chain().toggleBold().run()} />
      <ToolButton icon={Italic} label="斜体" shortcut="Ctrl+I" active={s.italic} onClick={() => chain().toggleItalic().run()} />
      <Divider orientation="vertical" flexItem sx={{ mx: 0.5, my: 0.75 }} />
      <ToolButton icon={List} label="箇条書き" active={s.bullet} onClick={() => chain().toggleBulletList().run()} />
      <ToolButton icon={ListOrdered} label="番号付きリスト" active={s.ordered} onClick={() => chain().toggleOrderedList().run()} />
      <ToolButton icon={Quote} label="引用" active={s.quote} onClick={() => chain().toggleBlockquote().run()} />
      <ToolButton icon={ImagePlus} label="画像を挿入" onClick={onImage} />
      <Box sx={{ flex: 1 }} />
      <ToolButton icon={Undo2} label="元に戻す" shortcut="Ctrl+Z" disabled={!s.canUndo} onClick={() => chain().undo().run()} />
      <ToolButton icon={Redo2} label="やり直す" shortcut="Ctrl+Shift+Z" disabled={!s.canRedo} onClick={() => chain().redo().run()} />
    </Stack>
  );
}

/**
 * Tiptap による本文編集（live）。見た目・操作は demo の RichEditor と同じ。保存の形は Tiptap JSON の許可リスト（toCmsDoc）で、
 * 画像は assetId で持つ（src は表示だけ）。HTML の貼り付けは Tiptap のスキーマに合うものだけが残り、保存前にサーバーと同じ許可リストでさらに絞る
 */
export function LiveRichEditor({ content, onChange, pageType, assetUrl, renderPicker, placeholder = '本文を入力…  「/」ではなく上のツールバーから見出しや画像を追加できます' }: Props) {
  const [picker, setPicker] = useState(false);
  const changeRef = useRef(onChange);
  const urlRef = useRef(assetUrl);
  useEffect(() => {
    changeRef.current = onChange;
    urlRef.current = assetUrl;
  }, [onChange, assetUrl]);
  const editor = useEditor({
    extensions: [...cmsExtensions(), Placeholder.configure({ placeholder })],
    content,
    immediatelyRender: true,
    editorProps: { attributes: { 'aria-label': '本文', role: 'textbox', 'aria-multiline': 'true', class: 'afro-prose' } },
    onUpdate: ({ editor: e }) => changeRef.current(docToHtml(toCmsDoc(e.getJSON()), (id) => urlRef.current(id))),
  });

  if (!editor) return null;
  return (
    <Box
      sx={{
        borderRadius: '16px', border: `1px solid ${tokens.color.border}`, bgcolor: tokens.color.surface, overflow: 'clip',
        '&:focus-within': { borderColor: tokens.color.primary, boxShadow: tokens.shadow.focus },
        transition: 'border-color .16s, box-shadow .16s',
      }}
    >
      <Toolbar editor={editor} onImage={() => setPicker(true)} />
      <Box
        sx={{
          px: { xs: 2, md: 3.5 }, py: { xs: 2, md: 3 }, minHeight: { xs: 240, md: 320 },
          '& .ProseMirror': { outline: 'none', minHeight: { xs: 200, md: 280 }, fontSize: 16, lineHeight: 1.85, color: tokens.color.ink },
          '& .ProseMirror:focus-visible': { boxShadow: 'none' },
          '& .ProseMirror > * + *': { mt: 1.5 },
          '& .ProseMirror h2': { fontSize: 24, fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.35, mt: 3 },
          '& .ProseMirror h3': { fontSize: 19, fontWeight: 680, lineHeight: 1.4, mt: 2.5 },
          '& .ProseMirror ul, & .ProseMirror ol': { pl: 3 },
          '& .ProseMirror blockquote': { borderLeft: `3px solid ${tokens.color.accent}`, pl: 2, color: tokens.color.inkSoft, ml: 0 },
          '& .ProseMirror img': { display: 'block', maxWidth: '100%', borderRadius: '14px', my: 2 },
          '& .ProseMirror img.ProseMirror-selectednode': { outline: `3px solid ${tokens.color.primary}`, outlineOffset: 2 },
          '& .ProseMirror p.is-editor-empty:first-of-type::before': {
            content: 'attr(data-placeholder)', color: tokens.color.faint, float: 'left', height: 0, pointerEvents: 'none',
          },
        }}
      >
        <EditorContent editor={editor} />
      </Box>
      {renderPicker({
        open: picker,
        pageType,
        onClose: () => setPicker(false),
        onPick: (img) => {
          const assetId = assetIdOfSrc(img.src);
          if (assetId) editor.chain().focus().insertContent({ type: 'image', attrs: { src: img.src, alt: img.label, assetId } }).run();
          setPicker(false);
        },
      })}
    </Box>
  );
}
