/*
 * My Work: one place for what needs me. "Office" is my E-Office day (tasks,
 * signing, appointments, notices); "Operations" is the operations desk, which
 * covers every module. Without E-Office there are no tabs. A company without
 * Fleet opens on the office view. ?view=office|operations picks the view (old
 * E-Office workspace links land on the office view).
 */
import { Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box, Stack } from '@mui/material';
import OfficeIcon from '@mui/icons-material/HistoryEduOutlined';
import OpsIcon from '@mui/icons-material/LocalShippingOutlined';
import { useAuth } from '../context/AuthContext.jsx';
import { isModuleEnabled } from '../utils/moduleAccess.js';
import { lazyWithRetry } from '../navigation/lazyWithRetry.js';
import RouteFallback from '../navigation/RouteFallback.jsx';
import { PillTabs } from '../components/design/index.jsx';

const ConnectedMyDesk = lazyWithRetry(() => import('./ConnectedMyDesk.jsx'));
const OfficeWorkspace = lazyWithRetry(() => import('./docCentre/Workspace.jsx'));

export default function MyWork() {
  const { moduleVisibility } = useAuth();
  const [params, setParams] = useSearchParams();
  const officeOn = isModuleEnabled(moduleVisibility, 'documents');
  const first = isModuleEnabled(moduleVisibility, 'fleet') ? 'operations' : 'office';
  const asked = params.get('view');
  const view = !officeOn ? 'operations' : asked === 'office' || asked === 'operations' ? asked : first;
  const Page = view === 'office' ? OfficeWorkspace : ConnectedMyDesk;
  return (
    <Stack spacing={2}>
      {officeOn && (
        <Box>
          <PillTabs value={view} onChange={(v) => setParams(v === first ? {} : { view: v }, { replace: true })}
            tabs={[{ key: 'operations', label: 'Operations', icon: OpsIcon }, { key: 'office', label: 'Office', icon: OfficeIcon }]} />
        </Box>
      )}
      <Suspense fallback={<RouteFallback />}><Page /></Suspense>
    </Stack>
  );
}
