import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Card, Chip, Divider, FormControlLabel, IconButton, MenuItem, Stack, Switch, Tab, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import UpIcon from '@mui/icons-material/ArrowUpward';
import DownIcon from '@mui/icons-material/ArrowDownward';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';

const ROLE_HINT = 'Leave people empty to let anyone with these roles approve; name people to limit the level to them.';
const blankLevel = () => ({ roles: [], userIds: [], label: '' });
const fmt = (v) => Number(v || 0).toLocaleString();
const CURRENCIES = ['', 'TZS', 'USD', 'KES', 'ZMW', 'EUR'];

function LevelRow({ level, index, count, roles, people, onChange, onMove, onRemove }) {
  const roleOptions = Object.keys(roles);
  // People who hold one of the chosen roles come first; anyone may be named (a Director has no login role).
  const options = useMemo(() => {
    const pick = new Set(level.roles);
    return [...people].sort((a, b) => Number(pick.has(b.role)) - Number(pick.has(a.role)) || a.name.localeCompare(b.name));
  }, [people, level.roles]);
  const chosen = people.filter((p) => level.userIds.includes(p.id));
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'flex-start' }} sx={{ p: 1.25, borderRadius: '10px', bgcolor: 'action.hover' }}>
      <Typography sx={{ fontWeight: 900, minWidth: 64, pt: { md: 1 } }}>{`Level ${index + 1}`}</Typography>
      <Autocomplete
        multiple size="small" sx={{ flex: 1, minWidth: 200 }}
        options={roleOptions} value={level.roles} getOptionLabel={(r) => roles[r] || r}
        onChange={(_, v) => onChange({ ...level, roles: v })}
        renderInput={(p) => <TextField {...p} label="Role(s)" placeholder="e.g. Finance Manager" />}
      />
      <Autocomplete
        multiple size="small" sx={{ flex: 1.3, minWidth: 220 }}
        options={options} value={chosen} getOptionLabel={(p) => p.name} isOptionEqualToValue={(a, b) => a.id === b.id}
        groupBy={(p) => roles[p.role] || p.role.replace(/_/g, ' ').toLowerCase()}
        onChange={(_, v) => onChange({ ...level, userIds: v.map((p) => p.id) })}
        renderInput={(p) => <TextField {...p} label="Named people (optional)" helperText={level.roles.includes('DIRECTOR') && !level.userIds.length ? 'Name the Director(s)' : undefined} error={level.roles.includes('DIRECTOR') && !level.userIds.length} />}
      />
      <TextField size="small" label="Label (optional)" value={level.label || ''} onChange={(e) => onChange({ ...level, label: e.target.value })} sx={{ width: { md: 170 } }} />
      <Stack direction="row">
        <IconButton size="small" aria-label="Move up" disabled={index === 0} onClick={() => onMove(-1)}><UpIcon fontSize="small" /></IconButton>
        <IconButton size="small" aria-label="Move down" disabled={index === count - 1} onClick={() => onMove(1)}><DownIcon fontSize="small" /></IconButton>
        <IconButton size="small" aria-label="Remove level" color="error" disabled={count === 1} onClick={onRemove}><DeleteIcon fontSize="small" /></IconButton>
      </Stack>
    </Stack>
  );
}

const TABS = [
  { key: 'expense', label: 'Trip expenses', what: 'trip expenses' },
  { key: 'payment', label: 'Payment requests', what: 'payment requests sent to Finance (every department without its own chain)' },
  { key: 'COMPLIANCE', label: 'Compliance', what: 'Compliance payment requests (licence, permit and certificate renewals)', department: true },
  { key: 'INSURANCE', label: 'Insurance', what: 'Insurance payment requests (premiums and renewals)', department: true },
  { key: 'purchase', label: 'Purchases', what: 'Workshop & Stores purchase requisitions (before a purchase order is raised)' },
  { key: 'release', label: 'Treasury', what: 'payments a Treasury officer prepared, before they are released (maker-checker: the officer who prepared a payment can never release it)' },
  { key: 'payroll', label: 'HR' },
  { key: 'workshop', label: 'Workshop' },
  { key: 'stores', label: 'Stores' },
  { key: 'ict', label: 'ICT' },
  { key: 'sheq', label: 'SHEQ' },
];
const copy = (x) => (x ? JSON.parse(JSON.stringify(x)) : null);

const operational = (key, label, what, fallback) => ({ key, label, what, operational: true, fallback });
const ictPurchases = { key: 'P:ICT', label: 'Purchases', what: 'ICT purchase requisitions for equipment and software', department: true, parent: 'ictPurchaseDefault', parentLabel: 'default ICT purchase' };
const WORKFLOWS = {
  workshop: [
    operational('workshopParts', 'Parts and tools from Stores', 'parts for job cards and stock requested by drivers', 'Uses the Stores stock withdrawal chain when no Workshop override is saved.'),
    operational('workshopRelease', 'Repair release', 'release of a repaired truck after Workshop completes the job', 'Uses the standard SHEQ testing and release process when no custom chain is saved.'),
  ],
  stores: [operational('stockIssue', 'Stock withdrawals', 'material requisitions before Stores reserves and issues stock', 'Uses the standard manager approval when no custom chain is saved.')],
  ict: [
    operational('ictAsset', 'Asset requests', 'employee requests for devices before ICT assigns an asset and creates the handover', 'Uses the standard ICT review when no custom chain is saved.'),
    ictPurchases,
    { key: 'ICT', label: 'Renewal payments', what: 'ICT payment requests, including subscription renewals', department: true, parent: 'payment', parentLabel: 'Payment requests' },
  ],
  sheq: [
    operational('sheqDocument', 'Controlled documents', 'controlled document revisions before publication', 'A document with an assigned approver uses that approver.'),
    operational('sheqPpe', 'PPE from Stores', 'PPE requisitions before Stores reserves and issues the equipment', 'Uses the Stores stock withdrawal chain when no PPE override is saved.'),
  ],
};
const PAYROLL_DEFAULTS = { requireHrReview: true, requireFinanceReview: true, requireGeneralManagerReview: true, approvalMode: 'ANY_ONE', enforceSeparationOfDuties: true };
const PAYROLL_FINAL = {
  ANY_ONE: 'Any one authorised final approver', GCFO_ONLY: 'Group CFO only', GCEO_ONLY: 'Group CEO only',
  GCFO_THEN_GCEO: 'Group CFO then Group CEO', BOTH_REQUIRED: 'Group CFO and Group CEO, in either order',
};
const PAYROLL_REVIEWS = { requireHrReview: 'HR review', requireFinanceReview: 'Finance review', requireGeneralManagerReview: 'General Manager review' };
// HR approvals: Payroll has its own editor; the others switch their review steps on and off.
const HR_WORKFLOWS = [
  ['payroll', 'Payroll', 'payroll runs, before they are locked and paid'],
  ['leave', 'Leave', 'leave requests, per leave policy'],
  ['advance', 'Salary advances', 'salary advance requests'],
  ['loan', 'Loans', 'employee loans'],
  ['overtime', 'Overtime', 'overtime requests'],
  ['correction', 'Attendance corrections', 'requests to correct an attendance day'],
];
const HR_STEPS = {
  leave: [['requiresManagerApproval', 'Line manager'], ['requiresHrApproval', 'HR'], ['requiresFinalApproval', 'Final approver']],
  advance: [['requireManager', 'Line manager'], ['requireHr', 'HR'], ['requireFinance', 'Finance']],
  loan: [['requireManager', 'Line manager'], ['requireFinance', 'Finance']],
  overtime: [['requireOvertimeManager', 'Manager'], ['requireOvertimeHr', 'HR']],
  correction: [['requireCorrectionSupervisor', 'Supervisor'], ['requireCorrectionHr', 'HR']],
};
const hrFinal = (kind, value) => (kind === 'advance'
  ? `Group CFO${value?.gceoThreshold ? `, or Group CEO above ${fmt(value.gceoThreshold)}` : ''}`
  : kind === 'loan' ? 'Final approver' : null);
const hrPath = (kind, value) => {
  const steps = HR_STEPS[kind].filter(([key]) => value?.[key]).map(([, label]) => label);
  const final = hrFinal(kind, value);
  return [...steps, ...(final ? [final] : [])].join(' → ') || 'Approved on submission';
};

function StepSwitches({ kind, value, onChange }) {
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1}>
      {HR_STEPS[kind].map(([key, label]) => (
        <FormControlLabel key={key} control={<Switch checked={!!value[key]} onChange={(event) => onChange({ ...value, [key]: event.target.checked })} />} label={label} />
      ))}
    </Stack>
  );
}

/** Leave, salary advances, loans, overtime and attendance corrections: which review steps each passes through. */
function HrStepsEditor({ kind, value, onChange }) {
  const label = HR_WORKFLOWS.find(([key]) => key === kind)[1];
  if (kind === 'leave') {
    if (!value.length) return <Alert severity="info">No leave policies yet. Set them up under Leave → Setup.</Alert>;
    return (
      <Card variant="outlined" sx={{ p: 2, borderRadius: '12px' }}>
        <Stack spacing={1.5}>
          <Typography fontWeight={850}>Leave approval steps, per leave policy</Typography>
          {value.map((policy, i) => (
            <Box key={policy.id} sx={{ p: 1.25, borderRadius: '10px', bgcolor: 'action.hover' }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                <Typography fontWeight={800}>{policy.name}</Typography>
                {policy.leaveType && policy.leaveType !== policy.name && <Typography variant="body2" color="text.secondary">{policy.leaveType}</Typography>}
                {policy.shared && <Chip size="small" label="Shared by all companies" />}
              </Stack>
              <StepSwitches kind="leave" value={policy} onChange={(next) => onChange(value.map((p, j) => (j === i ? next : p)))} />
              <Typography variant="body2" color="text.secondary">{hrPath('leave', policy)}</Typography>
            </Box>
          ))}
          <Typography variant="caption" color="text.secondary">The final approver of each policy is chosen in Leave → Setup. A request with no steps is approved when it is sent.</Typography>
        </Stack>
      </Card>
    );
  }
  if (!value) {
    return <Alert severity="info">{kind === 'advance' ? 'No salary advance policy yet. Set one up under HR & Payroll → Salary advances.' : 'No attendance policy yet. Set one up under Attendance → Setup.'}</Alert>;
  }
  return (
    <Card variant="outlined" sx={{ p: 2, borderRadius: '12px' }}>
      <Stack spacing={1.5}>
        <Typography fontWeight={850}>{`${label} approval steps`}</Typography>
        <StepSwitches kind={kind} value={value} onChange={onChange} />
        <Typography variant="body2" color="text.secondary">{hrPath(kind, value)}</Typography>
        {value.source === 'shared' && <Alert severity="info">This company uses the policy shared by all companies. Saving gives this company its own copy; the others keep theirs.</Alert>}
        <Typography variant="caption" color="text.secondary">
          {kind === 'overtime' || kind === 'correction' ? 'At least one step is needed. ' : ''}
          {kind === 'advance' || kind === 'loan' ? 'Final approval always stays. ' : ''}
          Requests already waiting keep the steps they were sent with.
        </Typography>
      </Stack>
    </Card>
  );
}

const EXTRA_ROLES = { SUPER_ADMIN: 'Super Admin', SHEQ_OFFICER: 'SHEQ Officer', ICT_TECHNICIAN: 'ICT Technician' };

function PayrollEditor({ config, onChange }) {
  const toggle = (key, label) => <FormControlLabel key={key} control={<Switch checked={config[key]} onChange={(event) => onChange({ ...config, [key]: event.target.checked })} />} label={label} />;
  const path = Object.entries(PAYROLL_REVIEWS).filter(([key]) => config[key]).map(([, label]) => label);
  return (
    <Card variant="outlined" sx={{ p: 2, borderRadius: '12px' }}>
      <Stack spacing={2}>
        <Typography fontWeight={850}>Payroll review and final approval</Typography>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1}>
          {Object.entries(PAYROLL_REVIEWS).map(([key, label]) => toggle(key, label))}
        </Stack>
        <TextField select size="small" label="Final approval mode" value={config.approvalMode} onChange={(event) => onChange({ ...config, approvalMode: event.target.value })} sx={{ maxWidth: 400 }}>
          {Object.entries(PAYROLL_FINAL).map(([key, label]) => <MenuItem key={key} value={key}>{label}</MenuItem>)}
        </TextField>
        {toggle('enforceSeparationOfDuties', 'Require a different person at each review stage')}
        <Typography variant="body2" color="text.secondary">{[...path, PAYROLL_FINAL[config.approvalMode]].join(' → ')}</Typography>
        <Typography variant="caption" color="text.secondary">Reviewers use the company’s Payroll access grants. Final approval comes before locking and payment.</Typography>
      </Stack>
    </Card>
  );
}

function OperationalEditor({ levels, setLevels, roles, people }) {
  return (
    <Card variant="outlined" sx={{ p: 2, borderRadius: '12px' }}>
      <Stack spacing={1}>
        <Typography fontWeight={850}>Approval order</Typography>
        <Typography variant="body2" color="text.secondary">Choose roles, named people, or both to limit each level. The requester and anyone who has already approved cannot approve the next level.</Typography>
        {levels.map((level, i) => <LevelRow key={i} level={level} index={i} count={levels.length} roles={roles} people={people}
          onChange={(next) => setLevels(levels.map((item, index) => index === i ? next : item))}
          onRemove={() => setLevels(levels.filter((_, index) => index !== i))}
          onMove={(direction) => {
            const next = [...levels];
            [next[i], next[i + direction]] = [next[i + direction], next[i]];
            setLevels(next);
          }} />)}
        <Box><Button size="small" startIcon={<AddIcon />} disabled={levels.length >= 12} onClick={() => setLevels([...levels, blankLevel()])} sx={{ textTransform: 'none' }}>Add level</Button></Box>
      </Stack>
    </Card>
  );
}

/** Amount bands, their levels and the emergency approvers of one chain. */
function ChainEditor({ chain, setChain, roles, people, noun }) {
  const nameOf = (id) => people.find((p) => p.id === id)?.name || 'someone';
  const setBand = (i, band) => setChain((c) => ({ ...c, bands: c.bands.map((b, j) => (j === i ? band : b)) }));
  const addBand = () => setChain((c) => {
    const bands = [...c.bands];
    const top = bands.pop();
    const prev = bands.length ? Number(bands[bands.length - 1].upTo) : 0;
    return { ...c, bands: [...bands, { upTo: prev ? prev * 10 : 100000, levels: [blankLevel()] }, top] };
  });
  return (
    <Stack spacing={2}>
      <Alert severity="info">
        {ROLE_HINT} {`Nobody approves ${noun} they raised, or two levels of the same one. Each keeps the chain it was submitted under.`}
      </Alert>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
        <TextField select size="small" label="Amounts in" value={chain.currency || ''} onChange={(e) => setChain({ ...chain, currency: e.target.value || null })} sx={{ width: 200 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
          {CURRENCIES.map((c) => <MenuItem key={c} value={c}>{c || 'Company currency'}</MenuItem>)}
        </TextField>
        <TextField
          size="small" type="number" label="Escalate after (hours)" value={chain.escalateAfterHours ?? ''}
          onChange={(e) => setChain({ ...chain, escalateAfterHours: e.target.value === '' ? null : Number(e.target.value) })}
          helperText="Empty: never" sx={{ width: 190 }} inputProps={{ min: 1, max: 720 }}
        />
        <Typography variant="caption" color="text.secondary">Other currencies are converted at Finance’s rate (with no rate, the top band applies). A level that waits longer than the escalation time is reminded, with the emergency approvers.</Typography>
      </Stack>

      {chain.bands.map((band, i) => {
        const last = i === chain.bands.length - 1;
        const from = i === 0 ? 0 : Number(chain.bands[i - 1].upTo || 0);
        return (
          <Card key={i} variant="outlined" sx={{ p: 2, borderRadius: '12px' }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
              <Typography sx={{ fontWeight: 850, fontSize: TYPE.section, flex: 1 }}>
                {last ? (i === 0 ? 'Every amount' : `Above ${fmt(from)}`) : `${i === 0 ? 'Up to' : `Above ${fmt(from)}, up to`} ${fmt(band.upTo)}`}
              </Typography>
              {!last && <TextField size="small" type="number" label="Up to" value={band.upTo ?? ''} onChange={(e) => setBand(i, { ...band, upTo: e.target.value })} sx={{ width: 170 }} />}
              {!last && <Tooltip title="Remove this band"><IconButton color="error" aria-label="Remove band" onClick={() => setChain((c) => ({ ...c, bands: c.bands.filter((_, j) => j !== i) }))}><DeleteIcon /></IconButton></Tooltip>}
            </Stack>
            <Stack spacing={1}>
              {band.levels.map((lvl, k) => (
                <LevelRow
                  key={k} level={lvl} index={k} count={band.levels.length} roles={roles} people={people}
                  onChange={(v) => setBand(i, { ...band, levels: band.levels.map((x, j) => (j === k ? v : x)) })}
                  onMove={(d) => { const l = [...band.levels]; [l[k], l[k + d]] = [l[k + d], l[k]]; setBand(i, { ...band, levels: l }); }}
                  onRemove={() => setBand(i, { ...band, levels: band.levels.filter((_, j) => j !== k) })}
                />
              ))}
            </Stack>
            <Button size="small" startIcon={<AddIcon />} onClick={() => setBand(i, { ...band, levels: [...band.levels, blankLevel()] })} sx={{ mt: 1, textTransform: 'none' }}>Add level</Button>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
              {`Path: ${band.levels.map((l) => l.label || (l.userIds.length ? l.userIds.map(nameOf).join(' or ') : l.roles.map((r) => roles[r] || r).join(' or ')) || '—').join(' → ')}`}
            </Typography>
          </Card>
        );
      })}
      <Box><Button startIcon={<AddIcon />} onClick={addBand} sx={{ textTransform: 'none', fontWeight: 800 }}>Add amount band</Button></Box>

      <Divider />
      <Card variant="outlined" sx={{ p: 2, borderRadius: '12px' }}>
        <Typography sx={{ fontWeight: 850, fontSize: TYPE.section }}>Emergency approvers</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          They may approve, return or reject at any level when the usual approver is away. Their approvals are marked “Emergency”; on a request marked emergency, their approval completes the chain and the skipped levels are told.
        </Typography>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25}>
          <Autocomplete
            multiple size="small" sx={{ flex: 1 }}
            options={Object.keys(roles).filter((r) => r !== 'DIRECTOR')} value={chain.emergency?.roles || []} getOptionLabel={(r) => roles[r] || r}
            onChange={(_, v) => setChain({ ...chain, emergency: { ...chain.emergency, roles: v } })}
            renderInput={(p) => <TextField {...p} label="By role" />}
          />
          <Autocomplete
            multiple size="small" sx={{ flex: 1 }}
            options={people} value={people.filter((p) => (chain.emergency?.userIds || []).includes(p.id))} getOptionLabel={(p) => `${p.name} (${roles[p.role] || p.role.replace(/_/g, ' ').toLowerCase()})`} isOptionEqualToValue={(a, b) => a.id === b.id}
            onChange={(_, v) => setChain({ ...chain, emergency: { ...chain.emergency, userIds: v.map((p) => p.id) } })}
            renderInput={(p) => <TextField {...p} label="Named people" />}
            renderTags={(v, getTagProps) => v.map((p, i) => <Chip size="small" label={p.name} {...getTagProps({ index: i })} key={p.id} />)}
          />
        </Stack>
      </Card>
    </Stack>
  );
}

/**
 * Super Admin: who approves what. Trip expenses have their chain; payment
 * requests to Finance have one, and Compliance or Insurance may have their own.
 */
export default function ApprovalChains() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [companyId, setCompanyId] = useState(user?.companyId || '');
  const [tab, setTab] = useState('expense');
  const res = useApiData('/approvals/chains', { params: companyId ? { companyId } : null, enabled: user?.role === 'SUPER_ADMIN' && !!companyId });
  const meta = useApiData('/approvals/chains', { enabled: user?.role === 'SUPER_ADMIN' && !companyId, params: { companyId: '__none__' } });
  const peopleRes = useApiData('/approvals/people', { params: { companyId }, enabled: user?.role === 'SUPER_ADMIN' && !!companyId });
  // One draft per tab; a department's draft is null while it follows the payment-request chain.
  const [drafts, setDrafts] = useState(null);
  const [saving, setSaving] = useState(false);
  // Purchases: the shared purchase chain, or one purchase category's own chain.
  const [purchaseScope, setPurchaseScope] = useState('ALL');
  const [workflowKey, setWorkflowKey] = useState(null);
  const [hrWorkflow, setHrWorkflow] = useState('payroll');
  useEffect(() => {
    if (!res.data?.expense || (res.data.companyId && res.data.companyId !== companyId)) return;
    const d = res.data;
    setDrafts({
      expense: copy(d.expense), payment: copy(d.payment), COMPLIANCE: copy(d.paymentDepartments?.COMPLIANCE), INSURANCE: copy(d.paymentDepartments?.INSURANCE),
      purchase: copy(d.purchase),
      release: copy(d.release),
      ictPurchaseDefault: copy(d.ictPurchaseDefault), ICT: copy(d.paymentDepartments?.ICT),
      payroll: { ...PAYROLL_DEFAULTS, ...d.payroll },
      hr: copy(d.hr) || {},
      ...d.operational,
      ...Object.fromEntries(Object.entries(d.purchaseCategories || {}).map(([c, v]) => [`P:${c}`, copy(v)])),
    });
  }, [res.data, companyId]);
  useEffect(() => { if (!companyId && meta.data?.companies?.length) setCompanyId(meta.data.companies[0].id); }, [companyId, meta.data]);

  if (user?.role !== 'SUPER_ADMIN') return <Alert severity="warning">Only the Super Admin sets approval chains.</Alert>;
  const roles = res.data?.roles || {};
  const companies = res.data?.companies || meta.data?.companies || [];
  const people = peopleRes.data || [];
  const categoryLabels = res.data?.purchaseCategoryLabels || {};
  const workflows = WORKFLOWS[tab];
  const inCategory = tab === 'purchase' && purchaseScope !== 'ALL';
  const current = inCategory
    ? purchaseScope === 'ICT' ? ictPurchases : { key: `P:${purchaseScope}`, label: categoryLabels[purchaseScope] || purchaseScope, what: `${categoryLabels[purchaseScope] || purchaseScope} purchase requisitions`, department: true, parent: 'purchase', parentLabel: 'Purchases' }
    : workflows ? workflows.find((choice) => choice.key === workflowKey) || workflows[0]
      : { ...TABS.find((t) => t.key === tab), parent: 'payment', parentLabel: 'Payment requests' };
  const draftKey = current.key;
  // HR workflows other than Payroll edit their own steps (drafts.hr[workflow]).
  const hrSteps = tab === 'payroll' && hrWorkflow !== 'payroll';
  const hrValue = hrSteps ? drafts?.hr?.[hrWorkflow] : undefined;
  const chain = hrSteps ? (hrWorkflow === 'leave' ? (hrValue?.length ? hrValue : null) : hrValue || null) : drafts?.[draftKey] || null;
  const operationalRoles = Object.fromEntries((res.data?.operationalRoles?.[draftKey] || []).map((role) => [role, roles[role] || EXTRA_ROLES[role] || role]));
  const setChain = (fn) => setDrafts((d) => ({ ...d, [draftKey]: typeof fn === 'function' ? fn(d[draftKey]) : fn }));
  const clean = (c) => (c ? { ...c, bands: c.bands.map((b, i) => ({ ...b, upTo: i === c.bands.length - 1 ? null : Number(b.upTo) })) } : null);

  const save = async (override) => {
    setSaving(true);
    try {
      if (hrSteps) {
        const pickSteps = (v) => Object.fromEntries(HR_STEPS[hrWorkflow].map(([key]) => [key, !!v[key]]));
        const payload = hrWorkflow === 'leave' ? Object.fromEntries(chain.map((p) => [p.id, pickSteps(p)])) : pickSteps(chain);
        const { data } = await api.put('/approvals/chains', { companyId, hr: { [hrWorkflow]: payload } }, { _silent: true });
        if (data?.data?.hr) setDrafts((d) => ({ ...d, hr: copy(data.data.hr) }));
        toast.success('Approval steps saved');
        return;
      }
      const value = override !== undefined ? override : current.operational || tab === 'payroll' ? chain : clean(chain);
      const body = draftKey.startsWith('P:') ? { companyId, purchaseCategories: { [draftKey.slice(2)]: value } }
        : current.operational ? { companyId, operational: { [draftKey]: value } }
          : current.department ? { companyId, paymentDepartments: { [draftKey]: value } } : { companyId, [tab]: value };
      await api.put('/approvals/chains', body, { _silent: true });
      if (value === null) setChain(null);
      toast.success(value === null ? 'Default approval rules restored' : 'Approval chain saved');
      res.refresh?.();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); } finally { setSaving(false); }
  };

  return (
    <Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Box sx={{ flex: 1 }}>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>Approval chains</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>
            Choose who approves each workflow and in what order.
          </Typography>
        </Box>
        <TextField select size="small" label="Company" value={companyId} disabled={saving} onChange={(e) => { setDrafts(null); setCompanyId(e.target.value); }} sx={{ minWidth: 220 }}>
          {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
        </TextField>
        <Button variant="contained" disableElevation disabled={!chain || saving} onClick={() => save()} sx={{ textTransform: 'none', fontWeight: 800 }}>Save</Button>
      </Stack>
      <Tabs value={tab} onChange={(_, v) => { setWorkflowKey(null); setTab(v); }} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        {TABS.map((t) => <Tab key={t.key} value={t.key} label={t.label} sx={{ textTransform: 'none', fontWeight: 800 }} />)}
      </Tabs>

      {res.error && <Alert severity="error" sx={{ mb: 2 }}>{res.error}</Alert>}
      {!companyId && <Alert severity="info">Choose a company.</Alert>}
      {drafts && (
        <Stack spacing={2}>
          {tab === 'purchase' && (
            <TextField select size="small" label="Chain for" value={purchaseScope} onChange={(e) => setPurchaseScope(e.target.value)} sx={{ maxWidth: 320 }}>
              <MenuItem value="ALL">All purchases (shared chain)</MenuItem>
              {Object.entries(categoryLabels).map(([c, label]) => <MenuItem key={c} value={c}>{`${label}${drafts[`P:${c}`] ? ' · own chain' : ''}`}</MenuItem>)}
            </TextField>
          )}
          {workflows?.length > 1 && <TextField select size="small" label="Workflow" value={draftKey} onChange={(e) => setWorkflowKey(e.target.value)} sx={{ maxWidth: 340 }}>
            {workflows.map((workflow) => <MenuItem key={workflow.key} value={workflow.key}>{workflow.label}</MenuItem>)}
          </TextField>}
          {tab === 'payroll' && (
            <TextField select size="small" label="Workflow" value={hrWorkflow} onChange={(e) => setHrWorkflow(e.target.value)} sx={{ maxWidth: 340 }}>
              {HR_WORKFLOWS.map(([key, label]) => <MenuItem key={key} value={key}>{label}</MenuItem>)}
            </TextField>
          )}
          {tab === 'payroll' && <Typography variant="body2" color="text.secondary">{`These steps approve ${HR_WORKFLOWS.find(([key]) => key === hrWorkflow)[2]}.`}</Typography>}
          {current.what && <Typography variant="body2" color="text.secondary">{`This chain approves ${current.what}.`}</Typography>}
          {tab === 'payroll' && hrWorkflow === 'payroll' && chain && <PayrollEditor config={chain} onChange={setChain} />}
          {hrSteps && <HrStepsEditor kind={hrWorkflow} value={hrValue ?? (hrWorkflow === 'leave' ? [] : null)} onChange={(next) => setDrafts((d) => ({ ...d, hr: { ...d.hr, [hrWorkflow]: next } }))} />}
          {current.operational && !chain && <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => setChain([blankLevel()])} sx={{ textTransform: 'none' }}>Set approval chain</Button>}>{current.fallback}</Alert>}
          {current.operational && chain && <>
            <OperationalEditor levels={chain} setLevels={setChain} roles={operationalRoles} people={people.filter((person) => operationalRoles[person.role])} />
            <Box><Button color="inherit" size="small" onClick={() => save(null)} disabled={saving} sx={{ textTransform: 'none' }}>Restore default rules</Button></Box>
          </>}
          {current.department && !chain && (
            <Alert
              severity="info"
              action={<Button color="inherit" size="small" onClick={() => setChain(copy(drafts[current.parent]))} sx={{ textTransform: 'none', fontWeight: 800 }}>{`Give ${current.label} its own chain`}</Button>}
            >
              {current.parent === 'ictPurchaseDefault' ? 'ICT purchases follow the default ICT purchase chain.' : `${current.label} ${current.parent === 'purchase' ? 'purchases' : 'payment requests'} follow the ${current.parentLabel} chain.`}
            </Alert>
          )}
          {current.department && chain && (
            <Alert
              severity="warning"
              action={<Button color="inherit" size="small" disabled={saving} onClick={() => save(null)} sx={{ textTransform: 'none', fontWeight: 800 }}>{`Use the ${current.parentLabel} chain`}</Button>}
            >
              {`${current.label} has its own chain. Save to apply changes, or go back to the shared chain.`}
            </Alert>
          )}
          {chain && tab !== 'payroll' && !current.operational && <ChainEditor chain={chain} setChain={setChain} roles={roles} people={people} noun={tab === 'expense' ? 'an expense' : tab === 'purchase' || draftKey.startsWith('P:') ? 'a purchase requisition' : 'a payment request'} />}
        </Stack>
      )}
    </Box>
  );
}
