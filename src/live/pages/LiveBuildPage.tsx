import { Box } from '@mui/material';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { PageHeader } from '@/components/ui';
import { Hammer } from 'lucide-react';
import { useLiveProjects } from '../repositories';
import { useLiveSession } from '../session';
import { LiveBuildPanel } from './LiveBuildPanel';
import { EmptyState, LoadError } from './shared';

/** お客様の「制作の完了」の確認・承認（/portal/build。確認・承認の「制作の完了」から開く。担当の 1 案件だけ） */
export default function LiveBuildPage() {
  const { account } = useLiveSession();
  const { data: list, loading, error } = useLiveProjects();
  const doc = list[0];
  if (loading) return <RouteLoader label="制作の完了" />;
  if (error) return <LoadError what="制作の完了" />;
  if (!doc) return <EmptyState title="確認できるプロジェクトがありません" action={{ to: '/portal/approvals', label: '確認・承認へ' }} />;
  return (
    <Box>
      <PageHeader eyebrow="お客様ポータル" icon={<Hammer size={15} />} title="制作の完了" description="できあがったサイトの仕上がりをご確認ください。" />
      <LiveBuildPanel pid={doc.id} role={account.role} />
    </Box>
  );
}
