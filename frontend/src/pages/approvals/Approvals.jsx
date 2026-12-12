import { Button } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import ApprovalIcon from '@mui/icons-material/FactCheckOutlined';
import ChainIcon from '@mui/icons-material/AccountTreeOutlined';
import { ApprovalCases } from '../../components/approvals/ApprovalChain.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageHeader, actionButtonSx } from '../finance/modernUi.jsx';

/** Everything on an approval chain: what waits for you, and where the rest stands. */
export default function Approvals() {
  const { user } = useAuth();
  const navigate = useNavigate();
  return (
    <>
      <PageHeader
        icon={ApprovalIcon}
        title="Approvals"
        subtitle="Trip expenses waiting for approval. Open a case to see who has approved, when, and who is left in the chain."
        fx={false}
        actions={user?.role === 'SUPER_ADMIN' && (
          <Button variant="outlined" startIcon={<ChainIcon />} onClick={() => navigate('/settings/approval-chains')} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Approval chains</Button>
        )}
      />
      <ApprovalCases />
    </>
  );
}
