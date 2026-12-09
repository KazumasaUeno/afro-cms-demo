import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import type { PageType } from '@/types';
import { assetsOf, assetSrc } from '@/data/assets';
import { assetFolderList } from '@/data/assetFolders';
import { areaOf } from '@/components/layout/nav';
import { useDemo } from '@/store/DemoStore';
import { useDevUser } from '@/features/dev/useDevUser';
import { useAssetUpload } from '@/features/assets/useAssetUpload';
import { ImagePickerDialogView } from './ImagePickerDialogView';

interface Props {
  open: boolean;
  title?: string;
  selected?: string;
  /** 編集中のページの種類（アップロード先のカテゴリーの既定に使う。お知らせ → 「お知らせ」） */
  pageType?: PageType;
  onClose: () => void;
  onPick: (img: { src: string; label: string }) => void;
}

/**
 * 素材ドライブ（選んでいる案件の画像）から選ぶ。demo の配線だけ（見た目は ImagePickerDialogView）。
 * アップロードは開発者画面とお客様ポータルだけ（管理者画面は見るだけ）
 */
export function ImagePickerDialog(props: Props) {
  const { state } = useDemo();
  const area = areaOf(useLocation().pathname);
  const me = useDevUser();
  const canUpload = area !== 'admin';
  const { upload, busy } = useAssetUpload(area === 'dev' ? { devBy: me.id } : { by: 'client' }, { imagesOnly: true });
  const drive = assetsOf(state);
  const images = useMemo(
    () => drive.items.flatMap((a) => {
      const src = a.kind === 'image' ? assetSrc(a) : undefined;
      return src ? [{ id: a.id, label: a.name, src, folder: a.folder }] : [];
    }),
    [drive],
  );
  // 画像の入っているカテゴリーだけ絞り込みに出す
  const folders = useMemo(() => assetFolderList(drive).filter((f) => images.some((i) => i.folder === f)), [drive, images]);
  return <ImagePickerDialogView {...props} images={images} folders={folders} canUpload={canUpload} busy={busy} upload={upload} />;
}
