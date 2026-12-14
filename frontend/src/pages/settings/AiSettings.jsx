/*
 * Settings → AI Assistant (Super Admin): turn the AI on or off for everyone,
 * a company, or a module, set how many questions a person may ask per day in
 * each module, and choose which Claude model answers (cost against quality). A level left empty follows the one above it; the server
 * applies the same rule (backend services/ai/aiSettings.service.js).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, MenuItem, Stack, Switch, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import SparkIcon from '@mui/icons-material/AutoAwesomeOutlined';
import SaveIcon from '@mui/icons-material/CheckRounded';
import UndoIcon from '@mui/icons-material/UndoRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { FieldTheme } from '../../components/common/FormShell.jsx';

export const EVERYONE = 'all';

/** Whether AI is on, and the daily limit, for a company and module: the server's rule, kept in step (pure). */
export function resolveAiPolicy(settings = {}, companyId = null, module = 'overview', defaultLimit = 20, defaultModel = 'claude-opus-5-5') {
  const s = settings || {};
  const company = (companyId && s.companies?.[companyId]) || {};
  const mod = s.modules?.[module] || {};
  const companyMod = company.modules?.[module] || {};
  let offAt = null;
  if (s.enabled === false) offAt = 'all';
  else if (company.enabled === false) offAt = 'company';
  else if (mod.enabled === false) offAt = 'module';
  else if (companyMod.enabled === false) offAt = 'companyModule';
  const dailyLimit = companyMod.dailyLimit ?? company.dailyLimit ?? mod.dailyLimit ?? s.dailyLimit ?? defaultLimit;
  const model = companyMod.model ?? company.model ?? mod.model ?? s.model ?? defaultModel;
  return { enabled: !offAt, dailyLimit, model, offAt };
}

const clone = (v) => JSON.parse(JSON.stringify(v || {}));
const prune = (o) => {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object') { prune(v); if (!Object.keys(v).length) delete o[k]; }
    else if (v === undefined) delete o[k];
  }
  return o;
};

/** A copy of the settings with one level's field set (undefined clears it, so it follows the level above) (pure). */
export function setField(settings, scope, module, field, value) {
  const next = clone(settings);
  let level = next;
  if (scope !== EVERYONE) { next.companies ||= {}; level = (next.companies[scope] ||= {}); }
  if (module) { level.modules ||= {}; level = (level.modules[module] ||= {}); }
  if (value === undefined) delete level[field]; else level[field] = value;
  return prune(next);
}

/** Add up a usage map ({ module: { questions, … } }) across companies, or pick one company (pure). */
export function usageFor(usage, scope) {
  const byCompany = usage?.byCompany || {};
  const sources = scope === EVERYONE ? Object.values(byCompany) : [byCompany[scope] || {}];
  const out = {};
  for (const modules of sources) {
    for (const [key, u] of Object.entries(modules)) {
      const slot = (out[key] ||= { questions: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, costUnknown: 0 });
      for (const f of Object.keys(slot)) slot[f] += Number(u[f]) || 0;
    }
  }
  return out;
}

const fmtTokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const fmtUsd = (n) => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString('en-US')}`;

function Figure({ label, value, sub }) {
  return (
    <Box sx={{ flex: 1, minWidth: 150, p: 1.75, borderRadius: '16px', border: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', fontWeight: 700 }}>{label}</Typography>
      <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1.2 }}>{value}</Typography>
      {sub && <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{sub}</Typography>}
    </Box>
  );
}

const shortName = (models, id) => (models.find((m) => m.id === id)?.label || id || '').replace(/^Claude /, '');

function ModelField({ models, value, followsLabel, onChange, label, width = 190 }) {
  return (
    <TextField
      select size="small" value={value || ''} onChange={(e) => onChange(e.target.value || undefined)}
      SelectProps={{ displayEmpty: true, renderValue: (v) => (v ? shortName(models, v) : `Follows: ${followsLabel}`) }}
      inputProps={{ 'aria-label': label }}
      sx={{ width, '& .MuiSelect-select': { fontSize: TYPE.body, color: value ? 'text.primary' : 'text.secondary' } }}
    >
      <MenuItem value="" sx={{ fontSize: TYPE.body }}>{`Follow the level above (${followsLabel})`}</MenuItem>
      {models.map((m) => (
        <MenuItem key={m.id} value={m.id} sx={{ display: 'block', whiteSpace: 'normal', maxWidth: 360 }}>
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{m.label}</Typography>
          <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>
            {m.note}{m.price ? ` · $${m.price[0]} / $${m.price[1]} per million tokens in / out` : ''}
          </Typography>
        </MenuItem>
      ))}
    </TextField>
  );
}

function LimitField({ value, placeholder, onChange, label, max, disabled }) {
  return (
    <TextField
      size="small" type="number" value={value ?? ''} placeholder={placeholder} disabled={disabled}
      onChange={(e) => onChange(e.target.value === '' ? undefined : Math.max(1, Math.min(max, Math.round(Number(e.target.value)) || 1)))}
      inputProps={{ min: 1, max, 'aria-label': label, style: { fontSize: TYPE.body } }}
      sx={{ width: 130 }}
    />
  );
}

export default function AiSettings() {
  const theme = useTheme();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState({});
  const [scope, setScope] = useState(EVERYONE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    setError(null);
    api.get('/settings/ai', { _silent: true })
      .then((r) => { setData(r.data.data); setDraft(clone(r.data.data.settings)); })
      .catch((e) => setError(e?.response?.data?.message || 'Could not load the AI settings'));
  }, []);
  useEffect(() => { load(); }, [load]);

  const dirty = useMemo(() => data && JSON.stringify(prune(clone(draft))) !== JSON.stringify(prune(clone(data.settings))), [data, draft]);
  const usage = useMemo(() => usageFor(data?.usage, scope), [data, scope]);

  if (error) return <Alert severity="error" action={<Button onClick={load}>Try again</Button>} sx={{ borderRadius: '12px' }}>{error}</Alert>;
  if (!data) return <Stack alignItems="center" sx={{ py: 6 }}><CircularProgress size={28} /></Stack>;

  const company = scope === EVERYONE ? null : scope;
  const companyName = company ? data.companies.find((c) => c.id === company)?.name : null;
  const def = data.defaultLimit;
  const level = company ? (draft.companies?.[company] || {}) : draft;
  const set = (module, field, value) => setDraft((d) => setField(d, scope, module, field, value));
  const allOff = draft.enabled === false;

  const totals = Object.values(usage).reduce((a, u) => ({
    questions: a.questions + u.questions, tokens: a.tokens + u.inputTokens + u.outputTokens, cost: a.cost + u.costUsd, unknown: a.unknown + u.costUnknown,
  }), { questions: 0, tokens: 0, cost: 0, unknown: 0 });

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put('/settings/ai', { settings: prune(clone(draft)) }, { _silent: true });
      setData(r.data.data); setDraft(clone(r.data.data.settings));
      toast.success('AI settings saved');
    } catch (e) {
      toast.error(e?.response?.data?.message || 'Could not save the AI settings');
    } finally { setSaving(false); }
  };

  // What a field would be if left empty: the same rule with that field removed.
  const followed = (module, field) => {
    const without = setField(draft, scope, module, field, undefined);
    if (!module && company) return 'Each module';
    if (!module) return `Default ${def}`;
    return `${resolveAiPolicy(without, company, module, def).dailyLimit}`;
  };
  const models = data.models || [];
  const followedModel = (module) => {
    if (!module) return company ? 'each module' : shortName(models, data.defaultModel);
    return shortName(models, resolveAiPolicy(setField(draft, scope, module, 'model', undefined), company, module, def, data.defaultModel).model);
  };

  const topOn = level.enabled !== false;
  const offText = { all: 'Off for everyone', company: `Off for ${companyName}`, module: 'Off for everyone', companyModule: 'Off' };

  return (
    <Stack spacing={2}>
      <Box sx={{ p: { xs: 2, md: 2.5 }, borderRadius: '20px', border: 1, borderColor: 'divider', backgroundImage: `linear-gradient(110deg, ${alpha(theme.palette.primary.main, 0.12)}, ${alpha(theme.palette.primary.main, 0.03)})` }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between">
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', color: '#fff', backgroundImage: `linear-gradient(135deg, ${theme.palette.primary.main}, ${theme.palette.primary.dark})` }}><SparkIcon /></Box>
            <Box>
              <Typography component="h2" sx={{ fontSize: TYPE.section + 2, fontWeight: 900 }}>AI Assistant</Typography>
              <Typography sx={{ fontSize: TYPE.lede, color: 'text.secondary' }}>
                Turn the Ask AI button on or off, set how many questions each person may ask per day, and choose which Claude answers. Anything left empty follows the level above.
              </Typography>
            </Box>
          </Stack>
          <FieldTheme>
          <TextField select size="small" label="Settings for" value={scope} onChange={(e) => setScope(e.target.value)} sx={{ minWidth: 240, '& .MuiSelect-select': { fontSize: TYPE.body } }}>
            <MenuItem value={EVERYONE}>Every company</MenuItem>
            {data.companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
          </TextField>
          </FieldTheme>
        </Stack>
      </Box>

      {!data.keySet && (
        <Alert severity="warning" sx={{ borderRadius: '12px' }}>
          The server has no AI key (ANTHROPIC_API_KEY), so the Ask AI button stays hidden everywhere until it is added. You can still set the switches and limits now.
        </Alert>
      )}

      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap">
        <Figure label={`Questions this month${companyName ? ` · ${companyName}` : ''}`} value={totals.questions.toLocaleString('en-US')} />
        <Figure label="Tokens used" value={fmtTokens(totals.tokens)} sub="Input and output" />
        <Figure label="Estimated cost" value={fmtUsd(totals.cost)} sub={totals.unknown ? `At list prices; ${totals.unknown} on a model with no price here` : 'At Claude list prices, before any discount'} />
      </Stack>

      <Box sx={{ borderRadius: '18px', border: 1, borderColor: 'divider', bgcolor: 'background.paper', overflow: 'hidden' }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ px: 2.25, py: 1.75, borderBottom: 1, borderColor: 'divider' }}>
          <Box>
            <Typography sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{company ? `AI for ${companyName}` : 'AI for every company'}</Typography>
            <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>
              {company ? 'Turning it off here hides the Ask AI button for everyone in this company.' : 'Turning it off here hides the Ask AI button everywhere.'}
            </Typography>
          </Box>
          <Stack direction="row" spacing={2} alignItems="center">
            <Stack spacing={0.25}>
              <Typography sx={{ fontSize: TYPE.tiny, fontWeight: 700, color: 'text.secondary' }}>Model</Typography>
              <ModelField models={models} value={level.model} followsLabel={followedModel(null)} label={company ? `Model for ${companyName}` : 'Model for every company'} onChange={(v) => set(null, 'model', v)} />
            </Stack>
            <Stack spacing={0.25}>
              <Typography sx={{ fontSize: TYPE.tiny, fontWeight: 700, color: 'text.secondary' }}>Questions per person per day</Typography>
              <LimitField value={level.dailyLimit} placeholder={followed(null, 'dailyLimit')} label="Questions per person per day" max={data.maxLimit} onChange={(v) => set(null, 'dailyLimit', v)} />
            </Stack>
            <Stack direction="row" alignItems="center">
              <Switch checked={topOn && !(company && allOff)} disabled={!!company && allOff} onChange={(e) => set(null, 'enabled', e.target.checked ? undefined : false)} inputProps={{ 'aria-label': company ? `AI for ${companyName}` : 'AI for every company' }} />
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{company && allOff ? 'Off for everyone' : topOn ? 'On' : 'Off'}</Typography>
            </Stack>
          </Stack>
        </Stack>

        <TableContainer>
          <Table size="small" aria-label="AI by module">
            <TableHead>
              <TableRow sx={{ '& th': { fontSize: TYPE.small, fontWeight: 800, color: 'text.secondary', whiteSpace: 'nowrap' } }}>
                <TableCell>Module</TableCell>
                <TableCell>On</TableCell>
                <TableCell>Questions per person per day</TableCell>
                <TableCell>Model</TableCell>
                <TableCell>Applies</TableCell>
                <TableCell align="right">This month</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.modules.map((m) => {
                const own = level.modules?.[m.key] || {};
                const policy = resolveAiPolicy(draft, company, m.key, def, data.defaultModel);
                // A company can only turn a module off; when a higher level has it off, its switch shows that.
                const blockedAbove = policy.offAt && policy.offAt !== (company ? 'companyModule' : 'module');
                const u = usage[m.key];
                return (
                  <TableRow key={m.key} hover sx={{ '& td': { fontSize: TYPE.body, py: 1.1 } }}>
                    <TableCell>
                      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                        <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>{m.label}</Typography>
                        {!m.assistant && <Chip size="small" label="No assistant yet" sx={{ fontSize: TYPE.tiny, height: 22, borderRadius: '8px' }} />}
                      </Stack>
                      {m.note && <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{m.note}</Typography>}
                    </TableCell>
                    <TableCell>
                      <Switch
                        size="small" checked={own.enabled !== false && !blockedAbove} disabled={!!blockedAbove}
                        onChange={(e) => set(m.key, 'enabled', e.target.checked ? undefined : false)}
                        inputProps={{ 'aria-label': `AI in ${m.label}` }}
                      />
                    </TableCell>
                    <TableCell>
                      <LimitField value={own.dailyLimit} placeholder={followed(m.key, 'dailyLimit')} label={`Daily limit in ${m.label}`} max={data.maxLimit} onChange={(v) => set(m.key, 'dailyLimit', v)} />
                    </TableCell>
                    <TableCell>
                      <ModelField models={models} value={own.model} followsLabel={followedModel(m.key)} label={`Model in ${m.label}`} width={170} onChange={(v) => set(m.key, 'model', v)} />
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {policy.enabled
                        ? <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{`${policy.dailyLimit} a day · ${shortName(models, policy.model)}`}</Typography>
                        : <Chip size="small" color="default" label={offText[policy.offAt]} sx={{ fontSize: TYPE.tiny, height: 22, borderRadius: '8px' }} />}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap', color: 'text.secondary' }}>
                      {u ? `${u.questions} · ${fmtTokens(u.inputTokens + u.outputTokens)} tokens · ${fmtUsd(u.costUsd)}` : '—'}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>

        <Stack direction="row" spacing={1.25} justifyContent="flex-end" sx={{ px: 2.25, py: 1.5, borderTop: 1, borderColor: 'divider', bgcolor: alpha(theme.palette.primary.main, 0.03) }}>
          <Button variant="outlined" startIcon={<UndoIcon />} disabled={!dirty || saving} onClick={() => setDraft(clone(data.settings))} sx={{ borderRadius: '12px' }}>Undo changes</Button>
          <Button variant="contained" startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <SaveIcon />} disabled={!dirty || saving} onClick={save} sx={{ borderRadius: '12px' }}>Save AI settings</Button>
        </Stack>
      </Box>
    </Stack>
  );
}
