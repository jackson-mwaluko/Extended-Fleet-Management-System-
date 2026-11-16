/*
 * SHEQ writes the checklists drivers fill in.
 *
 * The post-trip truck condition list used to live in code, repeated in three
 * places, so adding one question meant a release. Here it is a list you edit:
 * add, remove, reorder, rename, mark an item critical, or force a note when
 * something is reported broken.
 *
 * Saving and activating are deliberately separate. You can work on next
 * season's checklist without changing what drivers are being handed right now,
 * and the banner always says which list is live.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, Divider, FormControlLabel, IconButton,
  MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import ArrowUpIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownIcon from '@mui/icons-material/ArrowDownwardRounded';
import ChecklistIcon from '@mui/icons-material/ChecklistRounded';
import PlayIcon from '@mui/icons-material/PlayCircleOutlineRounded';
import RestoreIcon from '@mui/icons-material/RestartAltRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck, Glass, MiniStat, SlimHeader, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { pageSx } from '../fleet/_ui.jsx';
import { DEFAULT_TWIN } from '../../components/fleet/truckComponents.js';

// The parts of the 3D truck a question can check, tractor first.
const PART_OPTIONS = [...DEFAULT_TWIN.components].sort((a, b) => (a.section === b.section ? a.name.localeCompare(b.name) : a.section === 'Tractor' ? -1 : 1));

const KINDS = [
  ['POST_TRIP', 'After the trip', 'Truck condition, reviewed by SHEQ before the truck goes out again'],
  ['PRE_TRIP', 'Before the trip', 'Safety check the driver completes at the start'],
];

const blankItem = () => ({ section: 'General', code: '', label: '', critical: false, requiresNote: false, componentCodes: [], answerType: 'RATING' });

/*
 * What a question asks the driver for. A rating is the 1-5 condition check;
 * the readings are numbers, and on the post-trip checklist they are written
 * into the vehicle logbook for the trip (odometer gives the distance).
 */
const ANSWERS = [
  ['RATING', 'Rating 1–5'],
  ['ODOMETER', 'Odometer (km) → logbook'],
  ['FUEL_LITRES', 'Fuel litres → logbook'],
  ['OIL_LITRES', 'Oil litres → logbook'],
  ['READING', 'Other number'],
];
const isReading = (item) => (item.answerType || 'RATING') !== 'RATING';

export default function SheqChecklists() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [kind, setKind] = useState('POST_TRIP');
  const [templates, setTemplates] = useState([]);
  const [live, setLive] = useState({});
  const [draft, setDraft] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/sheq/checklists');
      setTemplates(data.data.templates || []);
      setLive(data.data.live || {});
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load the checklists');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const forKind = useMemo(() => templates.filter((t) => t.kind === kind), [templates, kind]);
  const liveList = live[kind];

  const startFromBuiltIn = async () => {
    try {
      const { data } = await api.get('/sheq/checklists/starter', { params: { kind } });
      setDraft({
        id: null,
        name: `${data.data.name} (edited)`,
        description: '',
        kind,
        items: data.data.items.map((i) => ({ ...i, code: i.code || '' })),
      });
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load the standard list');
    }
  };

  const editTemplate = (template) => setDraft({
    id: template.id,
    name: template.name,
    description: template.description || '',
    kind: template.kind,
    items: template.items.map((i) => ({ ...i })),
  });

  const setItem = (index, patch) => setDraft((d) => ({ ...d, items: d.items.map((it, i) => (i === index ? { ...it, ...patch } : it)) }));
  const addItem = () => setDraft((d) => ({ ...d, items: [...d.items, blankItem()] }));
  const removeItem = (index) => setDraft((d) => ({ ...d, items: d.items.filter((_, i) => i !== index) }));
  const move = (index, delta) => setDraft((d) => {
    const next = [...d.items];
    const target = index + delta;
    if (target < 0 || target >= next.length) return d;
    [next[index], next[target]] = [next[target], next[index]];
    return { ...d, items: next };
  });

  const save = async (activate) => {
    if (!draft?.name?.trim()) return toast.error('Give the checklist a name');
    if (!draft.items.length) return toast.error('A checklist needs at least one item');
    const blank = draft.items.findIndex((i) => !String(i.label || '').trim());
    if (blank >= 0) return toast.error(`Item ${blank + 1} needs a question or label`);

    setSaving(true);
    try {
      // An emptied part list is sent as NONE, so "checks no part" is kept rather
      // than falling back to the standard mapping for the question.
      const items = draft.kind === 'POST_TRIP'
        ? draft.items.map((item) => ({ ...item, componentCodes: (item.componentCodes || []).length ? item.componentCodes : ['NONE'] }))
        : draft.items;
      const payload = { name: draft.name, description: draft.description, kind: draft.kind, items, activate };
      const { data } = draft.id
        ? await api.put(`/sheq/checklists/${draft.id}`, payload)
        : await api.post('/sheq/checklists', payload);
      toast.success(activate
        ? `Saved and live — drivers now get "${data.data.name}"`
        : 'Saved as a draft. Activate it when you are ready for drivers to see it.');
      setDraft(null);
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save the checklist');
    } finally {
      setSaving(false);
    }
  };

  const activate = async (template) => {
    try {
      await api.post(`/sheq/checklists/${template.id}/activate`);
      toast.success(`Drivers now get "${template.name}"`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not activate that checklist');
    }
  };

  const remove = async (template) => {
    try {
      await api.delete(`/sheq/checklists/${template.id}`);
      toast.success('Checklist deleted. Past inspections keep their own copy.');
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not delete that checklist');
    }
  };

  return (
    <Box sx={pageSx}>
      <Deck label="Checklists">
        <SlimHeader
          icon={ChecklistIcon}
          title="Driver checklists"
          lede="What drivers are asked before and after a trip. Edit the questions here instead of asking for a release."
          status={<StatusPill label={liveList?.source === 'TEMPLATE' ? 'Your own list' : 'Standard list'} tone={liveList?.source === 'TEMPLATE' ? 'success' : 'info'} />}
          refreshing={loading}
          onRefresh={load}
          refreshLabel="Refresh checklists"
          actions={!draft ? (
            <Stack direction="row" spacing={1}>
              <Button size="small" variant="outlined" startIcon={<RestoreIcon />} onClick={startFromBuiltIn}
                sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, height: 32 }}>
                Start from standard
              </Button>
              <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />}
                onClick={() => setDraft({ id: null, name: '', description: '', kind, items: [blankItem()] })}
                sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, height: 32 }}>
                New checklist
              </Button>
            </Stack>
          ) : undefined}
        />

        <TextField select size="small" value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 260, mb: 1.5 }} disabled={!!draft}>
          {KINDS.map(([value, label, hint]) => (
            <MenuItem key={value} value={value}>
              <Box>
                <Typography variant="body2" fontWeight={700}>{label}</Typography>
                <Typography variant="caption" color="text.secondary">{hint}</Typography>
              </Box>
            </MenuItem>
          ))}
        </TextField>

        {!draft && (
          <>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0, 1fr))' }, gap: 1.25, mb: 1.25 }}>
              <MiniStat icon={ChecklistIcon} label="Questions live" hint="What drivers see now" value={liveList?.items?.length ?? '—'} />
              <MiniStat icon={PlayIcon} label="Critical items" hint="Failing one grounds the truck" value={liveList?.items?.filter((i) => i.critical).length ?? '—'} />
              <MiniStat icon={AddIcon} label="Saved lists" hint="Drafts and past versions" value={forKind.length} />
            </Box>

            {liveList?.source === 'BUILT_IN' && (
              <Alert severity="info" sx={{ mb: 1.5 }}>
                Drivers are on the standard list ({liveList.items.length} questions). Nothing is broken —
                this is the list that has always been used. Press <strong>Start from standard</strong> to
                copy it and begin changing it.
              </Alert>
            )}

            <Glass sx={{ p: 2, borderRadius: '14px' }}>
              {forKind.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  No saved checklists for this stage yet.
                </Typography>
              ) : (
                <Stack divider={<Divider flexItem />} spacing={0}>
                  {forKind.map((template) => (
                    <Stack key={template.id} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ py: 1.25 }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Typography variant="subtitle2" fontWeight={800}>{template.name}</Typography>
                          {template.isActive && <Chip size="small" color="success" label="Live" sx={{ fontWeight: 800, height: 20 }} />}
                          <Chip size="small" variant="outlined" label={`${template.itemCount} questions`} sx={{ fontWeight: 700, height: 20 }} />
                          {!!template.criticalCount && <Chip size="small" color="error" variant="outlined" label={`${template.criticalCount} critical`} sx={{ fontWeight: 700, height: 20 }} />}
                        </Stack>
                        {template.description && <Typography variant="caption" color="text.secondary">{template.description}</Typography>}
                      </Box>
                      <Stack direction="row" spacing={0.5}>
                        <Button size="small" onClick={() => editTemplate(template)} sx={{ textTransform: 'none', fontWeight: 700 }}>Edit</Button>
                        {!template.isActive && (
                          <Button size="small" variant="outlined" startIcon={<PlayIcon />} onClick={() => activate(template)} sx={{ textTransform: 'none', fontWeight: 700 }}>
                            Make live
                          </Button>
                        )}
                        <Tooltip title={template.isActive ? 'Activate another checklist first' : 'Delete'}>
                          <span>
                            <IconButton size="small" disabled={template.isActive} onClick={() => remove(template)}><DeleteIcon fontSize="small" /></IconButton>
                          </span>
                        </Tooltip>
                      </Stack>
                    </Stack>
                  ))}
                </Stack>
              )}
            </Glass>
          </>
        )}

        {draft && (
          <Glass sx={{ p: 2, borderRadius: '14px' }}>
            <Stack spacing={1.5}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                <TextField size="small" fullWidth label="Checklist name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                <TextField select size="small" label="Stage" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })} sx={{ minWidth: 180 }}>
                  {KINDS.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
                </TextField>
              </Stack>
              <TextField size="small" fullWidth label="Description (optional)" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />

              <Alert severity="info">
                <strong>Critical</strong> means failing that item grounds the truck rather than just
                noting it. <strong>Note required</strong> stops a driver reporting it broken without
                saying how. <strong>Truck parts</strong> is where a failed answer shows on the 3D truck.
                {draft.kind === 'POST_TRIP' && <> <strong>Answer</strong>: a reading asks for a number instead of a rating —
                the odometer, fuel and oil readings go straight into the Vehicle Logbook for the trip.</>}
              </Alert>

              {draft.items.map((item, index) => (
                <Box key={index} sx={{ p: 1.25, borderRadius: 2, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8) }}>
                  <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }}>
                    <Typography variant="caption" color="text.secondary" sx={{ width: 24, fontWeight: 800 }}>{index + 1}</Typography>
                    <TextField size="small" label="Section" value={item.section || ''} onChange={(e) => setItem(index, { section: e.target.value })} sx={{ width: { xs: '100%', md: 170 } }} />
                    <TextField size="small" fullWidth label="Question" value={item.label} onChange={(e) => setItem(index, { label: e.target.value })} />
                    {draft.kind === 'POST_TRIP' && (
                      <TextField select size="small" label="Answer" value={item.answerType || 'RATING'} sx={{ width: { xs: '100%', md: 210 }, flexShrink: 0 }}
                        onChange={(e) => setItem(index, e.target.value === 'RATING' ? { answerType: 'RATING' } : { answerType: e.target.value, critical: false, requiresNote: false, componentCodes: [] })}>
                        {ANSWERS.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
                      </TextField>
                    )}
                    <Stack direction="row" spacing={0.5} alignItems="center">
                      {!isReading(item) && (
                        <>
                          <FormControlLabel
                            control={<Checkbox size="small" checked={!!item.critical} onChange={(e) => setItem(index, { critical: e.target.checked })} />}
                            label={<Typography variant="caption" fontWeight={700}>Critical</Typography>}
                          />
                          <FormControlLabel
                            control={<Checkbox size="small" checked={!!item.requiresNote} onChange={(e) => setItem(index, { requiresNote: e.target.checked })} />}
                            label={<Typography variant="caption" fontWeight={700}>Note required</Typography>}
                          />
                        </>
                      )}
                      <IconButton size="small" onClick={() => move(index, -1)} disabled={index === 0}><ArrowUpIcon fontSize="small" /></IconButton>
                      <IconButton size="small" onClick={() => move(index, 1)} disabled={index === draft.items.length - 1}><ArrowDownIcon fontSize="small" /></IconButton>
                      <IconButton size="small" onClick={() => removeItem(index)}><DeleteIcon fontSize="small" /></IconButton>
                    </Stack>
                  </Stack>
                  {/* A failed post-trip answer shows on these parts of the 3D truck. */}
                  {draft.kind === 'POST_TRIP' && !isReading(item) && (
                    <Autocomplete
                      multiple
                      size="small"
                      sx={{ mt: 1, ml: { md: 4 } }}
                      options={PART_OPTIONS}
                      groupBy={(part) => part.section}
                      getOptionLabel={(part) => part.name}
                      isOptionEqualToValue={(a, b) => a.code === b.code}
                      value={(item.componentCodes || []).map((code) => PART_OPTIONS.find((p) => p.code === code)).filter(Boolean)}
                      onChange={(_e, parts) => setItem(index, { componentCodes: parts.map((p) => p.code) })}
                      renderInput={(params) => <TextField {...params} label="Truck parts it checks" placeholder={(item.componentCodes || []).length ? '' : 'None — not a part of the truck'} />}
                      renderTags={(parts, getTagProps) => parts.map((part, i) => <Chip {...getTagProps({ index: i })} key={part.code} size="small" label={part.name} />)}
                    />
                  )}
                </Box>
              ))}

              <Button startIcon={<AddIcon />} onClick={addItem} sx={{ alignSelf: 'flex-start', textTransform: 'none', fontWeight: 700 }}>
                Add a question
              </Button>

              <Divider />
              <Stack direction="row" spacing={1} justifyContent="flex-end">
                <Button onClick={() => setDraft(null)} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
                <Button variant="outlined" disabled={saving} onClick={() => save(false)} sx={{ textTransform: 'none', fontWeight: 700 }}>
                  Save as draft
                </Button>
                <Button variant="contained" disableElevation disabled={saving} onClick={() => save(true)} sx={{ textTransform: 'none', fontWeight: 700 }}>
                  {saving ? 'Saving…' : 'Save and make live'}
                </Button>
              </Stack>
            </Stack>
          </Glass>
        )}
      </Deck>
    </Box>
  );
}
