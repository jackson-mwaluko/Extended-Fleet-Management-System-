import { useState } from 'react';
import { Button } from '@mui/material';
import AccountTreeIcon from '@mui/icons-material/AccountTreeOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import { Link } from 'react-router-dom';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { PageHeader, actionButtonSx } from './modernUi.jsx';
import GlCodeEditor from './GlCodeEditor.jsx';
import PaymentPostingDialog from './PaymentPostingDialog.jsx';
import { canEditAccountingSetup } from './accountingAccess.js';

export default function PostingSetup() {
  const { user } = useAuth();
  const canEdit = canEditAccountingSetup(user);
  const gl = useApiData('/finance/gl-mappings');
  const [showPaymentAccounts, setShowPaymentAccounts] = useState(false);
  const [onlyMissing, setOnlyMissing] = useState(false);

  return (
    <Deck label="Posting setup">
      <PageHeader icon={TuneIcon} title="Posting Setup" subtitle="Map system postings to G/L codes and review the accounts used by payment requests." fx={false}
        actions={(
          <>
            <Button component={Link} to="/finance/chart-of-accounts" variant="outlined" startIcon={<AccountTreeIcon />} sx={actionButtonSx}>Chart of Accounts</Button>
            <Button variant="outlined" startIcon={<PaymentsIcon />} onClick={() => setShowPaymentAccounts(true)} sx={actionButtonSx}>Payment posting accounts</Button>
          </>
        )}
      />
      <GlCodeEditor gl={gl} canEdit={canEdit} onlyMissing={onlyMissing} setOnlyMissing={setOnlyMissing} />
      {showPaymentAccounts && <PaymentPostingDialog canEdit={canEdit} onClose={() => setShowPaymentAccounts(false)} />}
    </Deck>
  );
}
