import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Box, Button, Dialog, DialogTitle, DialogContent, DialogActions, Grid,
  TextField, MenuItem, Chip, Stack, Typography, Divider, Alert, Autocomplete, IconButton,
  Collapse, InputAdornment,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import AccountBalanceIcon from '@mui/icons-material/AccountBalanceOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutlined';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLongOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import AttachFileIcon from '@mui/icons-material/AttachFileOutlined';
import ImageIcon from '@mui/icons-material/ImageOutlined';
import CloseIcon from '@mui/icons-material/Close';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import SearchIcon from '@mui/icons-material/Search';
import { alpha } from '@mui/material/styles';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty, money } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';
import ReasonDialog from '../../components/common/ReasonDialog.jsx';

const CATEGORIES = ['OVERSPEEDING', 'OVERLOADING', 'PARKING', 'DOCUMENTATION', 'DANGEROUS_DRIVING', 'WEIGHBRIDGE', 'PERMIT', 'OTHER'];
// First approval is the Operations Manager's (TMs no longer approve; backend
// financeController FINE_MANAGER_ROLES).
const MANAGER_ROLES = ['OPERATIONS_MANAGER', 'SUPER_ADMIN'];
const GM_ROLES = ['SUPER_ADMIN'];

const approvalMeta = (s) => ({
  DRAFT: { color: 'default', label: 'Draft' },
  SUBMITTED: { color: 'warning', label: 'Awaiting TM/OM approval' },
  MANAGER_APPROVED: { color: 'info', label: 'Awaiting GM approval' },
  GM_APPROVED: { color: 'primary', label: 'GM approved' },
  SENT_TO_TREASURY: { color: 'secondary', label: 'Awaiting payment' },
  PAID: { color: 'success', label: 'Paid' },
  REJECTED: { color: 'error', label: 'Rejected' },
}[s] || { color: 'default', label: pretty(s) });

const emptyForm = { category: 'OVERSPEEDING', authority: '', reference: '', controlNumber: '', amount: '', fineDate: '', location: '', driverId: '', vehicleId: '', responsibleParty: 'DRIVER', description: '', attachments: [] };

export default function Fines() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { can } = useFleetPermissions();
  const [rows, setRows] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [dialog, setDialog] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [refreshing, setRefreshing] = useState(false);

  const isDriver = user?.role === 'DRIVER';
  const canCreate = can('fleet.fine.create') || can('fleet.fine.manage');
  // Approver visibility is standardised: a person can act on a fine if their
  // role OR an explicit fleet permission puts them on that rung of the ladder.
  const isManager = MANAGER_ROLES.includes(user?.role) || can('fleet.fine.review') || can('fleet.fine.manage');
  const isGm = GM_ROLES.includes(user?.role) || can('fleet.fine.approve');

  const load = useCallback(async () => {
    setRefreshing(true);
    try { const { data } = await api.get('/fleet/fines', { _silent: true }); setRows(data.data || []); } catch { setRows([]); }
    finally { setRefreshing(false); }
  }, []);
  useEffect(() => {
    load();
    if (user?.role === 'TRANSPORT_COORDINATOR') {
      api.get('/fleet/my-fleet', { _silent: true }).then((r) => {
        const deskRows = r.data?.data?.rows || [];
        setVehicles(deskRows.map((x) => ({ ...x.vehicle, assignedDriverId: x.driver?.id || null })));
        setDrivers(deskRows.filter((x) => x.driver).map((x) => ({
          id: x.driver.id,
          displayName: x.driver.displayName,
          operationalName: x.driver.displayName,
          assignedVehicle: x.vehicle,
          employee: { firstName: x.driver.displayName, lastName: '', user: null },
        })));
      }).catch(() => { setDrivers([]); setVehicles([]); });
    } else {
      api.get('/fleet/drivers', { _silent: true }).then((r) => setDrivers(r.data.data || [])).catch(() => {});
      api.get('/fleet/vehicles', { _silent: true }).then((r) => setVehicles(r.data.data || [])).catch(() => {});
    }
  }, [load, user?.role]);

  // Quick lookup maps for showing the truck number on each fine card and for the
  // driver ⇄ truck auto-pairing in the form.
  const driversById = useMemo(() => Object.fromEntries(drivers.map((d) => [d.id, d])), [drivers]);
  const vehiclesById = useMemo(() => Object.fromEntries(vehicles.map((v) => [v.id, v])), [vehicles]);
  const driverLabel = (d) => d?.displayName || d?.externalName || [d?.employee?.firstName, d?.employee?.lastName].filter(Boolean).join(' ') || 'Driver';

  // The driver's own profile (for the self-service "record my fine" flow).
  const ownDriver = useMemo(() => drivers.find((d) => d?.employee?.user?.id === user?.id) || null, [drivers, user]);

  const canApproveNow = (r) => ![r.createdById, r.submittedById].includes(user?.id)
    && ((r.approvalStatus === 'SUBMITTED' && isManager)
      || (r.approvalStatus === 'MANAGER_APPROVED' && isGm && r.managerApprovedById !== user?.id));

  const stats = useMemo(() => ({
    total: rows.length,
    awaiting: rows.filter((r) => ['SUBMITTED', 'MANAGER_APPROVED'].includes(r.approvalStatus)).length,
    treasury: rows.filter((r) => r.approvalStatus === 'SENT_TO_TREASURY').length,
    paid: rows.filter((r) => r.approvalStatus === 'PAID').length,
  }), [rows]);

  // Fines specifically waiting on THIS signed-in person, so an approver always
  // lands on a clear "here is what you must action" cue.
  const mineToApprove = useMemo(() => rows.filter(canApproveNow), [rows, isManager, isGm]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => {
      const vehicle = vehiclesById[r.vehicleId];
      const driver = driversById[r.driverId];
      return [
        r.controlNumber, r.authority, r.category, r.amount, r.currency, r.approvalStatus,
        vehicle?.registrationNumber, driverLabel(driver), r.description,
      ].filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }, [rows, search, vehiclesById, driversById]);

  const toggleCollapsed = (id) => setCollapsed((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const openCreate = () => {
    // Driver self-service: their own name + assigned truck are chosen for them.
    if (isDriver && ownDriver) {
      setForm({ ...emptyForm, driverId: ownDriver.id, vehicleId: ownDriver.assignedVehicle?.id || '', responsibleParty: 'DRIVER' });
    } else {
      setForm(emptyForm);
    }
    setDialog(true);
  };

  // Picking a driver auto-selects their assigned truck (and vice-versa) so the
  // TC/TM/OM never has to remember the pairing.
  const pickDriver = (driverId) => {
    const d = driversById[driverId];
    setForm((f) => ({ ...f, driverId, vehicleId: d?.assignedVehicle?.id || f.vehicleId }));
  };
  const pickVehicle = (vehicleId) => {
    const v = vehiclesById[vehicleId];
    setForm((f) => ({ ...f, vehicleId, driverId: v?.assignedDriverId || f.driverId }));
  };

  const addAttachments = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setUploading(true);
    try {
      const uploaded = [];
      for (const file of files) {
        const fd = new FormData();
        fd.append('file', file);
        const { data } = await api.post('/fleet/uploads/fine-evidence', fd, { _silent: true, headers: { 'Content-Type': 'multipart/form-data' } });
        const a = data?.data;
        if (a?.key) uploaded.push({ key: a.key, url: a.url, name: a.fileName, mimeType: a.mimeType });
      }
      setForm((f) => ({ ...f, attachments: [...f.attachments, ...uploaded] }));
      if (uploaded.length) toast.success(`${uploaded.length} file${uploaded.length > 1 ? 's' : ''} attached`);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not upload evidence'); }
    finally { setUploading(false); }
  };
  const removeAttachment = (key) => setForm((f) => ({ ...f, attachments: f.attachments.filter((a) => a.key !== key) }));

  const create = async () => {
    setSaving(true);
    try {
      await api.post('/fleet/fines', {
        ...form,
        amount: Number(form.amount),
        driverId: form.driverId || undefined,
        vehicleId: form.vehicleId || undefined,
        attachments: form.attachments,
      }, { _silent: true });
      toast.success('Fine recorded and sent for approval');
      setDialog(false); setForm(emptyForm); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record fine'); }
    finally { setSaving(false); }
  };

  const act = async (row, action, reason) => {
    setBusyId(row.id);
    try {
      await api.post(`/fleet/fines/${row.id}/transition`, { action, reason }, { _silent: true });
      toast.success(action === 'APPROVE' ? 'Fine approved' : 'Fine rejected');
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Action failed'); }
    finally { setBusyId(null); }
  };
  const confirmReject = async (reason) => {
    const row = rejecting; if (!row) return;
    setRejecting(null);
    await act(row, 'REJECT', reason);
  };

  const quiet = stats.awaiting === 0 && stats.treasury === 0;
  const fineTitle = user?.role === 'TRANSPORT_COORDINATOR' ? 'My Truck Fines' : 'Fines';

  return (
    <Box sx={pageSx}>
      <Deck label={fineTitle}>
      <Hero
        compact
        kicker="Fleet"
        title={fineTitle}
        lede={quiet ? 'No fines are waiting for approval or payment.' : 'Fines still moving through approval or payment.'}
        status={<StatusPill label={quiet ? 'All clear' : 'Needs a look'} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
        refreshing={refreshing}
        onRefresh={load}
        refreshLabel="Refresh fines"
        actions={canCreate ? <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32, px: 1.6 }}>Record fine</Button> : undefined}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
        <Stat icon={GavelIcon} label="Total fines" value={stats.total} tone="info" />
        <Stat icon={HourglassTopIcon} label="Awaiting approval" value={stats.awaiting} tone={stats.awaiting > 0 ? 'warning' : 'info'} />
        <Stat icon={AccountBalanceIcon} label="Awaiting payment" value={stats.treasury} tone={stats.treasury > 0 ? 'warning' : 'info'} />
        <Stat icon={PaidIcon} label="Paid" value={stats.paid} tone={stats.paid > 0 ? 'success' : 'info'} />
      </Box>

      {mineToApprove.length > 0 && (
        <Alert severity="warning" icon={<HourglassTopIcon />} sx={{ mb: 1.5, borderRadius: '16px', fontWeight: 700 }}>
          {mineToApprove.length} awaiting your approval.
        </Alert>
      )}

      {rows.length > 0 && (
        <Glass sx={{ mb: 1.5, px: { xs: 1.5, sm: 2 }, py: 1.6 }}>
          <TextField
            fullWidth size="small"
            placeholder="Search amount, control number, truck or driver…"
            value={search} onChange={(e) => setSearch(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            sx={{ '& .MuiOutlinedInput-root': { borderRadius: 999 } }}
          />
        </Glass>
      )}

      {!rows.length ? (
        <Glass sx={{ py: 6, px: 3, textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>No fines recorded</Typography>
          <Typography sx={{ mt: 0.6, color: 'text.secondary', fontSize: 13.5, maxWidth: 420, mx: 'auto' }}>When a fine is incurred, record it with its control number and it will move through the approval chain.</Typography>
        </Glass>
      ) : (
        <Grid container spacing={2}>
          {visible.map((r) => {
            const meta = approvalMeta(r.approvalStatus);
            const driver = driversById[r.driverId];
            const vehicle = vehiclesById[r.vehicleId];
            const truckNo = vehicle?.registrationNumber || (r.vehicleId ? '—' : null);
            const attachments = Array.isArray(r.attachments) ? r.attachments : [];
            const actionable = canApproveNow(r);
            const open = !collapsed.has(r.id);
            return (
              <Grid item xs={12} md={6} lg={4} key={r.id}>
                <Glass sx={{
                  height: '100%', display: 'flex', flexDirection: 'column',
                  ...(actionable && { borderColor: 'warning.main' }),
                }}>
                  <Box sx={{ flex: 1, p: 2 }}>
                    <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1}>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                        <Box sx={{ width: 34, height: 34, borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'error.main', bgcolor: (t) => alpha(t.palette.error.main, 0.1) }}><ReceiptLongIcon sx={{ fontSize: 18 }} /></Box>
                        <Chip size="small" color={meta.color} label={meta.label} sx={{ fontWeight: 700 }} />
                      </Stack>
                      <IconButton size="small" aria-label={open ? 'Hide details' : 'Show details'} onClick={() => toggleCollapsed(r.id)} sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }}>
                        <ExpandMoreIcon fontSize="small" />
                      </IconButton>
                    </Stack>

                    <Typography sx={{
                      mt: 1.5, fontWeight: 950, lineHeight: 1.1, letterSpacing: '-0.03em',
                      fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
                      fontSize: '1.75rem',
                    }}>
                      <Box component="span" sx={{ fontSize: '0.55em', fontWeight: 800, color: 'text.secondary', mr: 0.85, letterSpacing: 0 }}>{r.currency || 'TZS'}</Box>
                      {Number(r.amount).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" fontWeight={800} sx={{ letterSpacing: '0.06em' }}>{pretty(r.category)}</Typography>

                    {!open && (
                      <Typography variant="body2" fontWeight={700} sx={{ mt: 0.75, fontVariantNumeric: 'tabular-nums' }}>
                        {[truckNo, r.controlNumber].filter((x) => x && x !== '—').join(' · ') || '—'}
                      </Typography>
                    )}

                    {actionable && (
                      <Chip size="small" color="warning" icon={<HourglassTopIcon />} label="Needs your approval" sx={{ mt: 1, fontWeight: 800 }} />
                    )}

                    <Collapse in={open} timeout="auto" unmountOnExit>
                      <Divider sx={{ my: 1.5 }} />
                      <Stack spacing={0.6}>
                        <Row label="Control No." value={r.controlNumber || '—'} mono />
                        <Row label="Authority" value={r.authority || '—'} />
                        {truckNo && <Row label="Truck" value={truckNo} mono />}
                        <Row label="Driver" value={driverLabel(driver) !== 'Driver' ? driverLabel(driver) : (r.driverId ? '—' : 'Company')} />
                        <Row label="Responsible" value={pretty(r.responsibleParty)} />
                        {r.approvalStatus === 'PAID' && <Row label="Payment" value="Marked paid" />}
                      </Stack>
                      {attachments.length > 0 && (
                        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1.25 }}>
                          {attachments.map((a) => (
                            <Chip
                              key={a.key}
                              size="small"
                              variant="outlined"
                              icon={/^image\//i.test(a.mimeType || '') ? <ImageIcon /> : <AttachFileIcon />}
                              label={a.name || 'Evidence'}
                              component="a"
                              href={a.url}
                              target="_blank"
                              rel="noopener"
                              clickable
                              sx={{ maxWidth: 180 }}
                            />
                          ))}
                        </Stack>
                      )}
                      {r.approvalStatus === 'REJECTED' && r.rejectionReason && (
                        <Alert severity="error" sx={{ mt: 1.5, py: 0.2 }}>{r.rejectionReason}</Alert>
                      )}
                      {r.description && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>{r.description}</Typography>}
                    </Collapse>
                  </Box>
                  {canApproveNow(r) && (
                    <Stack direction="row" spacing={1} sx={{ px: 2, pb: 2 }}>
                      <Button size="small" fullWidth variant="contained" color="success" startIcon={<CheckCircleIcon />} disabled={busyId === r.id} onClick={() => act(r, 'APPROVE')}>
                        {r.approvalStatus === 'SUBMITTED' ? 'Approve (first)' : 'GM approve'}
                      </Button>
                      <Button size="small" fullWidth variant="outlined" color="error" startIcon={<CancelIcon />} disabled={busyId === r.id} onClick={() => setRejecting(r)}>Reject</Button>
                    </Stack>
                  )}
                </Glass>
              </Grid>
            );
          })}
        </Grid>
      )}
      </Deck>

      <Dialog open={dialog} onClose={() => !saving && setDialog(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={{ fontWeight: 850 }}>Record a fine</DialogTitle>
        <DialogContent dividers>
          {isDriver ? (
            <Alert severity="info" sx={{ mb: 2 }}>Recording a fine against yourself. Your name and assigned truck are filled in automatically — just add the control number, amount and evidence.</Alert>
          ) : (
            <Alert severity="info" sx={{ mb: 2 }}>Pick the truck or the driver — the other is filled in automatically from the current assignment. Enter the control number for payment reference.</Alert>
          )}
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label="Category" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>{CATEGORIES.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Control number" value={form.controlNumber} onChange={(e) => setForm((f) => ({ ...f, controlNumber: e.target.value }))} placeholder="e.g. 991234567890" /></Grid>

            {/* Truck + driver, searchable, with automatic pairing */}
            <Grid item xs={12} sm={6}>
              <Autocomplete
                options={vehicles}
                getOptionLabel={(v) => v?.registrationNumber || ''}
                isOptionEqualToValue={(o, v) => o.id === v.id}
                value={vehiclesById[form.vehicleId] || null}
                onChange={(_e, v) => pickVehicle(v?.id || '')}
                disabled={isDriver}
                renderInput={(params) => (
                  <TextField {...params} size="small" label="Truck number"
                    helperText={isDriver ? 'Your assigned truck' : 'Type to search; driver fills in automatically'}
                    InputProps={{ ...params.InputProps, startAdornment: (<><LocalShippingIcon fontSize="small" sx={{ ml: 0.5, mr: 0.5, color: 'text.disabled' }} />{params.InputProps.startAdornment}</>) }}
                  />
                )}
                renderOption={(props, v) => (
                  <li {...props} key={v.id}>
                    <Stack>
                      <Typography variant="body2" fontWeight={700}>{v.registrationNumber}</Typography>
                      <Typography variant="caption" color="text.secondary">{[v.make, v.model].filter(Boolean).join(' ') || 'Truck'}</Typography>
                    </Stack>
                  </li>
                )}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <Autocomplete
                options={drivers}
                getOptionLabel={(d) => driverLabel(d)}
                isOptionEqualToValue={(o, v) => o.id === v.id}
                value={driversById[form.driverId] || null}
                onChange={(_e, d) => pickDriver(d?.id || '')}
                disabled={isDriver}
                renderInput={(params) => (
                  <TextField {...params} size="small" label="Driver"
                    helperText={isDriver ? 'You' : 'Type to search; truck fills in automatically'} />
                )}
                renderOption={(props, d) => (
                  <li {...props} key={d.id}>
                    <Stack>
                      <Typography variant="body2" fontWeight={700}>{driverLabel(d)}</Typography>
                      <Typography variant="caption" color="text.secondary">{d.assignedVehicle?.registrationNumber ? `Truck ${d.assignedVehicle.registrationNumber}` : (d.externalName ? 'External driver' : 'No truck assigned')}</Typography>
                    </Stack>
                  </li>
                )}
              />
            </Grid>

            <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="number" label="Amount" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Issuing authority" value={form.authority} onChange={(e) => setForm((f) => ({ ...f, authority: e.target.value }))} placeholder="e.g. Traffic Police" /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Notice reference" value={form.reference} onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="date" label="Fine date" InputLabelProps={{ shrink: true }} value={form.fineDate} onChange={(e) => setForm((f) => ({ ...f, fineDate: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label="Responsible party" value={form.responsibleParty} onChange={(e) => setForm((f) => ({ ...f, responsibleParty: e.target.value }))}>{['DRIVER', 'COMPANY', 'CLIENT', 'OTHER'].map((p) => <MenuItem key={p} value={p}>{pretty(p)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={12}><TextField fullWidth size="small" label="Location / description" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} /></Grid>

            {/* Optional evidence attachments */}
            <Grid item xs={12}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="subtitle2" fontWeight={800}>Evidence (optional)</Typography>
                <Typography variant="caption" color="text.secondary">Photos of the ticket, weighbridge slip, etc.</Typography>
              </Stack>
              <Button component="label" variant="outlined" size="small" startIcon={<AttachFileIcon />} disabled={uploading}>
                {uploading ? 'Uploading…' : 'Add evidence'}
                <input hidden type="file" accept="image/*,application/pdf" multiple onChange={(e) => { addAttachments(e.target.files); e.target.value = ''; }} />
              </Button>
              {form.attachments.length > 0 && (
                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1.25 }}>
                  {form.attachments.map((a) => (
                    <Chip
                      key={a.key}
                      size="small"
                      icon={/^image\//i.test(a.mimeType || '') ? <ImageIcon /> : <AttachFileIcon />}
                      label={a.name || 'Evidence'}
                      onDelete={() => removeAttachment(a.key)}
                      deleteIcon={<CloseIcon />}
                      sx={{ maxWidth: 200 }}
                    />
                  ))}
                </Stack>
              )}
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          <Button onClick={() => setDialog(false)} disabled={saving}>Cancel</Button>
          <Button variant="contained" disabled={saving || !form.amount || !form.controlNumber} onClick={create}>{saving ? 'Recording…' : 'Record & submit'}</Button>
        </DialogActions>
      </Dialog>
      <ReasonDialog
        open={!!rejecting}
        title="Reject fine"
        description={rejecting ? `You are rejecting the ${money(rejecting.amount, rejecting.currency)} fine (${rejecting.controlNumber || 'no control number'}). The reason is saved and shown to whoever recorded it.` : undefined}
        label="Reason for rejection"
        confirmLabel="Reject fine"
        loading={busyId === rejecting?.id}
        onCancel={() => setRejecting(null)}
        onConfirm={confirmReject}
      />
    </Box>
  );
}

function Row({ label, value, mono }) {
  return (
    <Stack direction="row" justifyContent="space-between" spacing={1}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="caption" fontWeight={700} sx={{ fontFamily: mono ? 'monospace' : undefined, textAlign: 'right', wordBreak: 'break-word', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
    </Stack>
  );
}
