import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Card, Chip, Divider, IconButton, MenuItem, Stack, Tab, Tabs, TextField, Tooltip, Typography,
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
];
const copy = (x) => (x ? JSON.parse(JSON.stringify(x)) : null);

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
  useEffect(() => {
    if (!res.data?.expense) return;
    const d = res.data;
    setDrafts({
      expense: copy(d.expense), payment: copy(d.payment), COMPLIANCE: copy(d.paymentDepartments?.COMPLIANCE), INSURANCE: copy(d.paymentDepartments?.INSURANCE),
      purchase: copy(d.purchase),
      ...Object.fromEntries(Object.entries(d.purchaseCategories || {}).map(([c, v]) => [`P:${c}`, copy(v)])),
    });
  }, [res.data]);
  useEffect(() => { if (!companyId && meta.data?.companies?.length) setCompanyId(meta.data.companies[0].id); }, [companyId, meta.data]);

  if (user?.role !== 'SUPER_ADMIN') return <Alert severity="warning">Only the Super Admin sets approval chains.</Alert>;
  const roles = res.data?.roles || {};
  const companies = res.data?.companies || meta.data?.companies || [];
  const people = peopleRes.data || [];
  const categoryLabels = res.data?.purchaseCategoryLabels || {};
  const inCategory = tab === 'purchase' && purchaseScope !== 'ALL';
  const current = inCategory
    ? { key: `P:${purchaseScope}`, label: categoryLabels[purchaseScope] || purchaseScope, what: `${categoryLabels[purchaseScope] || purchaseScope} purchase requisitions`, department: true, parent: 'purchase', parentLabel: 'Purchases' }
    : { ...TABS.find((t) => t.key === tab), parent: 'payment', parentLabel: 'Payment requests' };
  const draftKey = current.key;
  const chain = drafts?.[draftKey] || null;
  const setChain = (fn) => setDrafts((d) => ({ ...d, [draftKey]: typeof fn === 'function' ? fn(d[draftKey]) : fn }));
  const clean = (c) => (c ? { ...c, bands: c.bands.map((b, i) => ({ ...b, upTo: i === c.bands.length - 1 ? null : Number(b.upTo) })) } : null);

  const save = async (override) => {
    setSaving(true);
    try {
      const value = override !== undefined ? override : clean(chain);
      const body = inCategory ? { companyId, purchaseCategories: { [purchaseScope]: value } }
        : current.department ? { companyId, paymentDepartments: { [tab]: value } } : { companyId, [tab]: value };
      await api.put('/approvals/chains', body, { _silent: true });
      toast.success(current.department && value === null ? `${current.label} now follows the ${current.parentLabel} chain` : 'Approval chain saved: new submissions follow it');
      res.refresh?.();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); } finally { setSaving(false); }
  };

  return (
    <Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Box sx={{ flex: 1 }}>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>Approval chains</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>
            Who approves, in what order, by amount. Each person is notified when it is their turn.
          </Typography>
        </Box>
        <TextField select size="small" label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)} sx={{ minWidth: 220 }}>
          {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
        </TextField>
        <Button variant="contained" disableElevation disabled={!chain || saving} onClick={() => save()} sx={{ textTransform: 'none', fontWeight: 800 }}>Save</Button>
      </Stack>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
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
          <Typography variant="body2" color="text.secondary">{`This chain approves ${current.what}.`}</Typography>
          {current.department && !chain && (
            <Alert
              severity="info"
              action={<Button color="inherit" size="small" onClick={() => setChain(copy(drafts[current.parent]))} sx={{ textTransform: 'none', fontWeight: 800 }}>{`Give ${current.label} its own chain`}</Button>}
            >
              {`${current.label} ${current.parent === 'purchase' ? 'purchases' : 'payment requests'} follow the ${current.parentLabel} chain.`}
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
          {chain && <ChainEditor chain={chain} setChain={setChain} roles={roles} people={people} noun={tab === 'expense' ? 'an expense' : tab === 'purchase' ? 'a purchase requisition' : 'a payment request'} />}
        </Stack>
      )}
    </Box>
  );
}
