/*
 * E-Office Settings (spec §17 and §20): which E-Office parts the company uses,
 * the escalation rules (Workflow Configuration: after how long, to whom, how
 * often) and the daily action summary. Saved per company and audited; menus
 * follow at once. Only the Super Admin, Group CEO, General Manager and HR
 * Manager change them (the backend checks).
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Checkbox, CircularProgress, Divider, FormControlLabel, Grid, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import SettingsIcon from '@mui/icons-material/TuneOutlined';
import FeatureIcon from '@mui/icons-material/ToggleOnOutlined';
import WorkflowIcon from '@mui/icons-material/AccountTreeOutlined';
import SummaryIcon from '@mui/icons-material/WbSunnyOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ActionButton, PageHero, Panel, PillTabs } from '../../components/design/index.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { ROLE_LABELS } from '../../utils/roleLadder.js';
import { refreshOfficeFeatures } from '../../utils/officeFeatures.js';

const TABS = [
  { key: 'features', label: 'Features', icon: FeatureIcon },
  { key: 'escalation', label: 'Escalation rules', icon: WorkflowIcon },
  { key: 'summary', label: 'Daily summary', icon: SummaryIcon },
];
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const roleLabel = (r) => ROLE_LABELS[r] || r.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

function RuleCard({ kind, label, rule, targets, canEdit, onChange }) {
  const set = (patch) => onChange({ ...rule, ...patch });
  const toggleTarget = (t) => set({ to: rule.to.includes(t) ? rule.to.filter((x) => x !== t) : [...rule.to, t] });
  const allowed = Object.entries(targets).filter(([t]) => t !== 'DEPARTMENT_HEAD' || kind === 'SERVICE');
  return (
    <Box sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 3 }}>
      <FormControlLabel control={<Switch checked={rule.enabled} disabled={!canEdit} onChange={(e) => set({ enabled: e.target.checked })} />} label={<Typography fontWeight={800}>{label}</Typography>} />
      {rule.enabled && (
        <Stack spacing={1.5} sx={{ mt: 1 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField size="small" type="number" label="Raise it after (hours overdue)" value={rule.afterHours} disabled={!canEdit}
              onChange={(e) => set({ afterHours: Math.max(0, Number(e.target.value) || 0) })} inputProps={{ min: 0, max: 720 }} sx={{ maxWidth: 240 }} />
            <TextField size="small" type="number" label="Repeat every (hours, 0 = once)" value={rule.repeatHours} disabled={!canEdit}
              onChange={(e) => set({ repeatHours: Math.max(0, Number(e.target.value) || 0) })} inputProps={{ min: 0, max: 720 }} sx={{ maxWidth: 240 }} />
            <TextField size="small" type="number" label="At most (times)" value={rule.maxTimes} disabled={!canEdit || !rule.repeatHours}
              onChange={(e) => set({ maxTimes: Math.min(10, Math.max(1, Number(e.target.value) || 1)) })} inputProps={{ min: 1, max: 10 }} sx={{ maxWidth: 160 }} />
          </Stack>
          <Box>
            <Typography variant="body2" fontWeight={800}>Tell</Typography>
            <Stack direction="row" useFlexGap flexWrap="wrap">
              {allowed.map(([t, l]) => (
                <FormControlLabel key={t} control={<Checkbox size="small" checked={rule.to.includes(t)} disabled={!canEdit} onChange={() => toggleTarget(t)} />} label={<Typography variant="body2">{l}</Typography>} />
              ))}
            </Stack>
            {!rule.to.length && <Typography variant="caption" color="error.main">Choose who it goes to.</Typography>}
          </Box>
          {rule.to.includes('ROLES') && (
            <Autocomplete multiple size="small" options={Object.keys(ROLE_LABELS)} value={rule.roles} disabled={!canEdit} getOptionLabel={roleLabel}
              onChange={(_, v) => set({ roles: v })} renderInput={(p) => <TextField {...p} label="Roles to tell" placeholder="Add a role" />} />
          )}
          <Typography variant="caption" color="text.secondary">The person responsible is told each time it is raised.</Typography>
        </Stack>
      )}
    </Box>
  );
}

export default function OfficeSettings() {
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'features';
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get('/doc-centre/office-settings', { _silent: true })
      .then((r) => { setData(r.data.data); setDraft(r.data.data.settings); })
      .catch((e) => setError(errorText(e, 'Could not load E-Office Settings.')));
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put('/doc-centre/office-settings', { companyId: data.companyId, ...draft });
      setData((d) => ({ ...d, settings: r.data.data.settings }));
      setDraft(r.data.data.settings);
      refreshOfficeFeatures(r.data.data.settings.features);
      toast.success('E-Office Settings saved.');
    } catch (e) {
      toast.error(errorText(e, 'Could not save.'));
    } finally { setSaving(false); }
  };

  if (!data || !draft) {
    return (
      <Stack spacing={2.5}>
        <PageHero icon={SettingsIcon} title="E-Office Settings" subtitle="Features, escalation rules and the daily summary for your company." art="document" />
        {error ? <Alert severity="error">{error}</Alert> : <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>}
      </Stack>
    );
  }

  const { labels, canEdit } = data;
  const changed = JSON.stringify(draft) !== JSON.stringify(data.settings);

  return (
    <Stack spacing={2.5}>
      <PageHero icon={SettingsIcon} title="E-Office Settings" subtitle="Features, escalation rules and the daily summary for your company." art="document"
        actions={canEdit ? <ActionButton onClick={save} disabled={saving || !changed}>{saving ? 'Saving…' : 'Save changes'}</ActionButton> : null} />
      {!canEdit && <Alert severity="info">Only the Super Admin, Group CEO, General Manager or HR Manager change these settings.</Alert>}
      <PillTabs value={tab} onChange={(k) => setParams(k === 'features' ? {} : { tab: k }, { replace: true })} tabs={TABS} />

      {tab === 'features' && (
        <Panel icon={FeatureIcon} title="Features" subtitle="Switched-off parts leave the menus, the Action Centre and search, and their pages refuse to open. Signing, writing documents and records always stay on.">
          <Grid container spacing={1}>
            {Object.entries(labels.features).map(([k, l]) => (
              <Grid item xs={12} sm={6} md={4} key={k}>
                <FormControlLabel control={<Switch checked={draft.features[k] !== false} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, features: { ...draft.features, [k]: e.target.checked } })} />} label={l} />
              </Grid>
            ))}
          </Grid>
        </Panel>
      )}

      {tab === 'escalation' && (
        <Panel icon={WorkflowIcon} title="Escalation rules" subtitle="Checked every hour. When something is overdue by the hours set, the chosen people are told; each record is raised at most the number of times set.">
          <Stack spacing={1.5}>
            {Object.entries(labels.escalation).map(([k, l]) => (
              <RuleCard key={k} kind={k} label={l} rule={draft.escalation[k]} targets={labels.targets} canEdit={canEdit}
                onChange={(rule) => setDraft({ ...draft, escalation: { ...draft.escalation, [k]: rule } })} />
            ))}
          </Stack>
        </Panel>
      )}

      {tab === 'summary' && (
        <Panel icon={SummaryIcon} title="Daily action summary" subtitle="Once a day, everyone with something waiting gets one notification listing it: documents to sign and review, approvals, tasks, letters, notices and appointment requests.">
          <Stack spacing={1.5}>
            <FormControlLabel control={<Switch checked={draft.dailySummary.enabled} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, dailySummary: { ...draft.dailySummary, enabled: e.target.checked } })} />} label="Send the daily summary" />
            {draft.dailySummary.enabled && (
              <>
                <TextField select size="small" label="Send it at" value={draft.dailySummary.hour} disabled={!canEdit} sx={{ maxWidth: 200 }}
                  onChange={(e) => setDraft({ ...draft, dailySummary: { ...draft.dailySummary, hour: Number(e.target.value) } })}>
                  {HOURS.map((h) => <MenuItem key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</MenuItem>)}
                </TextField>
                <FormControlLabel control={<Checkbox checked={draft.dailySummary.email} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, dailySummary: { ...draft.dailySummary, email: e.target.checked } })} />} label="Also send it by email" />
              </>
            )}
            <Divider />
            <Typography variant="caption" color="text.secondary">Times are East Africa time. People with nothing waiting get nothing.</Typography>
          </Stack>
        </Panel>
      )}
    </Stack>
  );
}
