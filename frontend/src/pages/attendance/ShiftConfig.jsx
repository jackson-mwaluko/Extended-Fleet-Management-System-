/*
 * Attendance Setup (HR): where staff may clock in (locations with a radius),
 * the working hours (shifts), the work week (which days), who works when
 * (employees on hours and a week from a date) and the attendance rules.
 * Open a tab directly with ?tab=locations | hours | week | people | rules.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Autocomplete, Box, Button, Card, Chip, Skeleton, DialogContent, FormControlLabel, IconButton, MenuItem, Stack, Switch, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import SetupIcon from '@mui/icons-material/TuneRounded';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import HoursIcon from '@mui/icons-material/ScheduleOutlined';
import WeekIcon from '@mui/icons-material/DateRangeOutlined';
import PeopleIcon from '@mui/icons-material/GroupsOutlined';
import RulesIcon from '@mui/icons-material/GavelOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import EditIcon from '@mui/icons-material/EditOutlined';
import EndIcon from '@mui/icons-material/EventBusyOutlined';
import MyLocationIcon from '@mui/icons-material/MyLocationOutlined';
import WifiIcon from '@mui/icons-material/WifiRounded';
import MapIcon from '@mui/icons-material/MapOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { bestPosition } from '../../utils/geo.js';
import { TYPE } from '../../theme/typeScale.js';
import {
  Empty, HrPageHeader, IconTile, Pill, hrButtonSx, hrCard as card, hrTableSx as th,
} from '../../components/hr/hrUi.jsx';

const btn = { ...hrButtonSx, height: 'auto', minHeight: 36 };
/** Every field, switch label and helper line in the dialog at the shared sizes. */
const dialogText = {
  '& .MuiInputBase-root': { fontSize: TYPE.body }, '& .MuiInputLabel-root': { fontSize: TYPE.body },
  '& .MuiFormHelperText-root': { fontSize: TYPE.small }, '& .MuiFormControlLabel-label': { fontSize: TYPE.body },
  '& .MuiOutlinedInput-root': { borderRadius: '10px' }, '& .MuiChip-label': { fontSize: TYPE.small },
};
const GREY = { color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.07) };

const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];
const mapLink = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;
const dateOnly = (v) => (v ? String(v).slice(0, 10) : '');

const HERE_MAX_ACCURACY = 100;
/** "-6.80012, 39.28045" (as Google Maps copies it) → ['-6.80012', '39.28045'], or null. */
export function parseLatLng(text) {
  const m = String(text || '').match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const lat = Number(m[1]); const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [m[1], m[2]] : null;
}

const TABS = [
  { key: 'locations', label: 'Clock-in Locations', icon: PlaceIcon, endpoint: '/attendance/locations', add: 'Add Location', help: 'Staff can clock in and out only inside one of the active locations, with a selfie. Attempts from anywhere else are refused and never counted.' },
  { key: 'hours', label: 'Working Hours', icon: HoursIcon, endpoint: '/attendance/shifts', add: 'Add Working Hours', help: 'The start and end of a working day. Arriving after the start (plus the late allowance) counts as late; hours after the end can count as overtime.' },
  { key: 'week', label: 'Work Week', icon: WeekIcon, endpoint: '/attendance/schedules', add: 'Add Work Week', help: 'Which days are working days. Days that are not working days are off days, and work on them counts as weekend overtime.' },
  { key: 'people', label: 'Who Works When', icon: PeopleIcon, endpoint: '/attendance/assignments', add: 'Assign Employees', help: 'Put employees on working hours and a work week from a date. Someone with nothing assigned follows the company work calendar.' },
  { key: 'rules', label: 'Attendance Rules', icon: RulesIcon, endpoint: '/attendance/policies', add: 'Add Rule Set', help: 'Late allowance, overtime rates and who approves corrections and overtime.' },
];

const blank = {
  locations: () => ({ name: '', address: '', gpsLat: '', gpsLng: '', radiusMeters: 200, isActive: true, networks: [] }),
  hours: () => ({ name: '', startTime: '08:00', endTime: '17:00', breakMinutes: 60, graceInMinutes: 10, graceOutMinutes: 10, isNight: false, isActive: true }),
  week: () => ({ name: '', dailyHours: 8, workDays: DAYS.map(([d]) => ({ weekday: d, isWorking: d <= 5, startTime: '08:00', endTime: '17:00', breakMinutes: 60 })) }),
  people: () => ({ employees: [], shiftId: '', scheduleId: '', startDate: new Date().toISOString().slice(0, 10), endDate: '' }),
  rules: () => ({ name: '', graceInMinutes: 10, minHoursHalfDay: 4, overtimeThresholdDailyHours: 8, weekendOvertimeMultiplier: 2, holidayOvertimeMultiplier: 2, nightShiftMultiplier: 1.25, autoCalcOvertime: true, requireCorrectionHr: true, requireOvertimeHr: false }),
};

function Active({ on }) {
  return on === false ? <Pill sx={GREY}>Inactive</Pill> : <Pill tone="success">Active</Pill>;
}

/** Employee search for "Who Works When". */
function EmployeePicker({ value, onChange }) {
  const [input, setInput] = useState('');
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      api.get('/hr/employees', { params: { search: input || undefined, status: 'ACTIVE', limit: 30 } })
        .then((r) => live && setOptions(r.data?.data || []))
        .catch(() => live && setOptions([]))
        .finally(() => live && setLoading(false));
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [input]);
  return (
    <Autocomplete
      multiple options={options} value={value} loading={loading} filterOptions={(x) => x}
      onChange={(_e, v) => onChange(v)} onInputChange={(_e, v) => setInput(v)}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      getOptionLabel={(e) => `${e.firstName} ${e.lastName}${e.employeeNo ? ` · ${e.employeeNo}` : ''}`}
      renderInput={(p) => <TextField {...p} label="Employees" placeholder="Search by name or number" size="small" />}
    />
  );
}

export default function ShiftConfig() {
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const tabKey = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'locations';
  const tab = TABS.find((t) => t.key === tabKey);
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dlg, setDlg] = useState(null);
  const [saving, setSaving] = useState(false);
  const [shifts, setShifts] = useState([]);
  const [weeks, setWeeks] = useState([]);

  const load = useCallback(() => {
    setLoading(true);
    api.get(tab.endpoint).then((r) => setData(r.data?.data || [])).catch(() => setData([])).finally(() => setLoading(false));
  }, [tab.endpoint]);
  useEffect(load, [load]);
  useEffect(() => {
    if (tabKey !== 'people') return;
    api.get('/attendance/shifts').then((r) => setShifts(r.data?.data || [])).catch(() => {});
    api.get('/attendance/schedules').then((r) => setWeeks(r.data?.data || [])).catch(() => {});
  }, [tabKey]);

  const set = (k) => (e) => {
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setDlg((d) => ({ ...d, [k]: v }));
  };
  const setDay = (weekday, patch) => setDlg((d) => ({ ...d, workDays: d.workDays.map((w) => (w.weekday === weekday ? { ...w, ...patch } : w)) }));

  const save = async () => {
    setSaving(true);
    try {
      if (tabKey === 'people') {
        for (const e of dlg.employees) {
          await api.post('/attendance/assignments', { employeeId: e.id, shiftId: dlg.shiftId, scheduleId: dlg.scheduleId || null, startDate: dlg.startDate, endDate: dlg.endDate || null }, { _silent: true });
        }
        toast.success(`${dlg.employees.length} ${dlg.employees.length === 1 ? 'employee' : 'employees'} assigned`);
      } else {
        // Only the fields of the form go to the server.
        const { id, createdAt, updatedAt, companyId, createdById, devices, records, assignments, ...body } = dlg; // eslint-disable-line no-unused-vars
        if (id) await api.patch(`${tab.endpoint}/${id}`, body, { _silent: true });
        else await api.post(tab.endpoint, body, { _silent: true });
        toast.success('Saved');
      }
      setDlg(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Save failed'); }
    finally { setSaving(false); }
  };

  const endAssignment = async (a) => {
    try { await api.delete(`/attendance/assignments/${a.id}`, { _silent: true }); toast.success('Assignment ended'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not end it'); }
  };

  const [locating, setLocating] = useState(false);
  const hereNow = async () => {
    setLocating(true);
    try {
      const p = await bestPosition({ target: 20, maxWait: 15000 });
      // A rough position (a computer guessing from its connection) would put the centre kilometres away: never save it.
      if (p.accuracy > HERE_MAX_ACCURACY) {
        toast.error(`This device only knows its position to ±${Math.round(p.accuracy).toLocaleString()} m, too rough to set a clock-in point. Use a phone standing at the place, or paste the coordinates from Google Maps.`);
        return;
      }
      setDlg((d) => ({ ...d, gpsLat: p.lat.toFixed(7), gpsLng: p.lng.toFixed(7) }));
      toast.success(`Location set (±${Math.round(p.accuracy)} m)`);
    } catch (e) { toast.error(e.message); } finally { setLocating(false); }
  };
  // "-6.8, 39.28" pasted from Google Maps fills both boxes.
  const setCoord = (k) => (e) => {
    const pair = parseLatLng(e.target.value);
    if (pair) setDlg((d) => ({ ...d, gpsLat: pair[0], gpsLng: pair[1] }));
    else setDlg((d) => ({ ...d, [k]: e.target.value }));
  };
  const [netInput, setNetInput] = useState('');
  const addNetwork = (value) => {
    const v = String(value || '').trim();
    if (!v) return;
    setDlg((d) => ({ ...d, networks: [...new Set([...(d.networks || []), v])] }));
    setNetInput('');
  };
  const addThisNetwork = async () => {
    try {
      const { data } = await api.get('/attendance/network/mine');
      if (!data?.data?.ip) throw new Error('none');
      addNetwork(data.data.ip);
      toast.success(`Added ${data.data.ip}. Do this while connected to the office Wi-Fi or cable.`);
    } catch { toast.error('Could not read this connection’s address'); }
  };

  const canSave = useMemo(() => {
    if (!dlg) return false;
    if (tabKey === 'people') return dlg.employees.length > 0 && !!dlg.shiftId && !!dlg.startDate;
    if (tabKey === 'locations') return !!dlg.name?.trim() && dlg.gpsLat !== '' && dlg.gpsLng !== '';
    return !!dlg.name?.trim();
  }, [dlg, tabKey]);

  const openEdit = (row) => {
    if (tabKey === 'locations') { setNetInput(''); setDlg({ ...row, gpsLat: row.gpsLat ?? '', gpsLng: row.gpsLng ?? '', networks: row.networks || [] }); }
    else if (tabKey === 'week') {
      setDlg({
        ...row,
        dailyHours: Number(row.dailyHours || 8),
        workDays: DAYS.map(([d]) => {
          const w = (row.workDays || []).find((x) => x.weekday === d);
          return w ? { weekday: d, isWorking: w.isWorking, startTime: w.startTime || '', endTime: w.endTime || '', breakMinutes: w.breakMinutes || 0 } : { weekday: d, isWorking: false, startTime: '', endTime: '', breakMinutes: 0 };
        }),
      });
    } else setDlg({ ...row });
  };

  return (
    <Box>
      <HrPageHeader icon={SetupIcon} title="Attendance Setup" subtitle="Where staff may clock in, the working hours and work week, who works when, and the attendance rules." />

      <Card sx={{ ...card, p: 0, overflow: 'hidden' }}>
        <Tabs
          value={tabKey} onChange={(_e, v) => setParams({ tab: v }, { replace: true })} variant="scrollable" allowScrollButtonsMobile
          sx={{ px: 1.5, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { minHeight: 50, textTransform: 'none', fontWeight: 800, fontSize: TYPE.body } }}
        >
          {TABS.map((t) => <Tab key={t.key} value={t.key} label={t.label} icon={<t.icon fontSize="small" />} iconPosition="start" />)}
        </Tabs>

        <Box sx={{ p: { xs: 2, md: 2.5 } }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
            <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ maxWidth: 760, minWidth: 0 }}>
              <IconTile icon={tab.icon} size={32} />
              <Box sx={{ minWidth: 0 }}>
                <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 850, lineHeight: 1.3 }}>{tab.label}</Typography>
                <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{tab.help}</Typography>
              </Box>
            </Stack>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDlg(blank[tabKey]())} sx={{ ...btn, flexShrink: 0, alignSelf: { xs: 'flex-start', sm: 'center' } }}>{tab.add}</Button>
          </Stack>

          {loading ? <Stack spacing={1}>{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} variant="rounded" height={40} sx={{ borderRadius: '10px' }} />)}</Stack>
            : !data.length ? (
              <Stack alignItems="center" spacing={0.5} sx={{ pt: 3 }}>
                <IconTile icon={tab.icon} size={52} />
                <Empty>Nothing here yet. Use “{tab.add}” to start.</Empty>
              </Stack>
            ) : (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={{ minWidth: 720, ...th }}>
                  {tabKey === 'locations' && (
                    <>
                      <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Address</TableCell><TableCell>Position</TableCell><TableCell>Allowed radius</TableCell><TableCell>Office networks</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                      <TableBody>{data.map((l) => (
                        <TableRow key={l.id} hover>
                          <TableCell sx={{ fontWeight: 750 }}>{l.name}</TableCell>
                          <TableCell>{l.address || '—'}</TableCell>
                          <TableCell>{l.gpsLat != null ? <a href={mapLink(l.gpsLat, l.gpsLng)} target="_blank" rel="noopener noreferrer">{Number(l.gpsLat).toFixed(5)}, {Number(l.gpsLng).toFixed(5)}</a> : <Pill tone="warning">Not set</Pill>}</TableCell>
                          <TableCell>{l.radiusMeters} m</TableCell>
                          <TableCell>{l.networks?.length ? l.networks.join(', ') : '—'}</TableCell>
                          <TableCell><Active on={l.isActive} /></TableCell>
                          <TableCell align="right"><Tooltip title="Edit"><IconButton size="small" aria-label={`Edit ${l.name}`} onClick={() => openEdit(l)}><EditIcon fontSize="small" /></IconButton></Tooltip></TableCell>
                        </TableRow>
                      ))}</TableBody>
                    </>
                  )}
                  {tabKey === 'hours' && (
                    <>
                      <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Hours</TableCell><TableCell>Break</TableCell><TableCell>Late after</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                      <TableBody>{data.map((s) => (
                        <TableRow key={s.id} hover>
                          <TableCell sx={{ fontWeight: 750 }}>{s.name}{s.isNight && <Pill tone="primary" sx={{ ml: 1 }}>Night</Pill>}</TableCell>
                          <TableCell>{s.startTime} – {s.endTime}{s.crossesMidnight && <Pill sx={{ ...GREY, ml: 0.75 }}>next day</Pill>}</TableCell>
                          <TableCell>{s.breakMinutes} min</TableCell>
                          <TableCell>{s.graceInMinutes} min</TableCell>
                          <TableCell><Active on={s.isActive} /></TableCell>
                          <TableCell align="right"><Tooltip title="Edit"><IconButton size="small" aria-label={`Edit ${s.name}`} onClick={() => openEdit(s)}><EditIcon fontSize="small" /></IconButton></Tooltip></TableCell>
                        </TableRow>
                      ))}</TableBody>
                    </>
                  )}
                  {tabKey === 'week' && (
                    <>
                      <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Working days</TableCell><TableCell>Hours a day</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                      <TableBody>{data.map((w) => (
                        <TableRow key={w.id} hover>
                          <TableCell sx={{ fontWeight: 750 }}>{w.name}</TableCell>
                          <TableCell>
                            <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
                              {DAYS.map(([d, l]) => { const on = (w.workDays || []).some((x) => x.weekday === d && x.isWorking); return on ? <Pill key={d} tone="primary">{l}</Pill> : <Pill key={d} sx={{ ...GREY, bgcolor: 'transparent', border: '1px solid', borderColor: 'divider' }}>{l}</Pill>; })}
                            </Stack>
                          </TableCell>
                          <TableCell>{Number(w.dailyHours)} h</TableCell>
                          <TableCell><Active on={w.isActive} /></TableCell>
                          <TableCell align="right"><Tooltip title="Edit"><IconButton size="small" aria-label={`Edit ${w.name}`} onClick={() => openEdit(w)}><EditIcon fontSize="small" /></IconButton></Tooltip></TableCell>
                        </TableRow>
                      ))}</TableBody>
                    </>
                  )}
                  {tabKey === 'people' && (
                    <>
                      <TableHead><TableRow><TableCell>Employee</TableCell><TableCell>Working hours</TableCell><TableCell>Work week</TableCell><TableCell>From</TableCell><TableCell>To</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                      <TableBody>{data.map((a) => (
                        <TableRow key={a.id} hover>
                          <TableCell sx={{ fontWeight: 750 }}>{a.employee?.firstName} {a.employee?.lastName}{a.employee?.employeeNo ? <Typography component="span" sx={{ fontSize: TYPE.small, color: 'text.secondary', ml: 0.75 }}>{a.employee.employeeNo}</Typography> : null}</TableCell>
                          <TableCell>{a.shift ? `${a.shift.name} (${a.shift.startTime} – ${a.shift.endTime})` : '—'}</TableCell>
                          <TableCell>{a.schedule?.name || 'Company calendar'}</TableCell>
                          <TableCell>{dateOnly(a.startDate)}</TableCell>
                          <TableCell>{dateOnly(a.endDate) || '—'}</TableCell>
                          <TableCell><Active on={a.isActive} /></TableCell>
                          <TableCell align="right">{a.isActive && <Tooltip title="End this assignment"><IconButton size="small" aria-label={`End assignment for ${a.employee?.firstName}`} onClick={() => endAssignment(a)}><EndIcon fontSize="small" /></IconButton></Tooltip>}</TableCell>
                        </TableRow>
                      ))}</TableBody>
                    </>
                  )}
                  {tabKey === 'rules' && (
                    <>
                      <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Late allowance</TableCell><TableCell>Overtime after</TableCell><TableCell>Weekend ×</TableCell><TableCell>Holiday ×</TableCell><TableCell /></TableRow></TableHead>
                      <TableBody>{data.map((p) => (
                        <TableRow key={p.id} hover>
                          <TableCell sx={{ fontWeight: 750 }}>{p.name}{p.companyId ? '' : ' (all companies)'}</TableCell>
                          <TableCell>{p.graceInMinutes} min</TableCell>
                          <TableCell>{Number(p.overtimeThresholdDailyHours)} h</TableCell>
                          <TableCell>{Number(p.weekendOvertimeMultiplier)}</TableCell>
                          <TableCell>{Number(p.holidayOvertimeMultiplier)}</TableCell>
                          <TableCell align="right"><Tooltip title="Edit"><IconButton size="small" aria-label={`Edit ${p.name}`} onClick={() => openEdit(p)}><EditIcon fontSize="small" /></IconButton></Tooltip></TableCell>
                        </TableRow>
                      ))}</TableBody>
                    </>
                  )}
                </Table>
              </Box>
            )}
        </Box>
      </Card>

      <Dialog open={!!dlg} onClose={() => setDlg(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
        <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{dlg?.id ? 'Edit' : tab.add}</DialogTitle>
        <DialogContent dividers sx={dialogText}>
          {dlg && tabKey === 'locations' && (
            <Stack spacing={2}>
              <TextField label="Name" required size="small" value={dlg.name} onChange={set('name')} fullWidth placeholder="e.g. Head Office" />
              <TextField label="Address" size="small" value={dlg.address || ''} onChange={set('address')} fullWidth />
              <Stack direction="row" spacing={2}>
                <TextField label="Latitude" required size="small" value={dlg.gpsLat} onChange={setCoord('gpsLat')} fullWidth />
                <TextField label="Longitude" required size="small" value={dlg.gpsLng} onChange={setCoord('gpsLng')} fullWidth />
              </Stack>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <Button size="small" variant="outlined" startIcon={<MyLocationIcon />} onClick={hereNow} disabled={locating} sx={btn}>{locating ? 'Finding a precise position…' : 'Use my current location'}</Button>
                {dlg.gpsLat !== '' && dlg.gpsLng !== '' && <Button size="small" startIcon={<MapIcon />} href={mapLink(dlg.gpsLat, dlg.gpsLng)} target="_blank" rel="noopener noreferrer" sx={btn}>Check on map</Button>}
              </Stack>
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>Tip: stand at the place with a phone and press “Use my current location”, or right-click the spot in Google Maps, copy the numbers and paste them into Latitude. A computer’s position is too rough for this.</Typography>
              <Box sx={{ p: 1.5, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>Office networks (for computers)</Typography>
                <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', mb: 1 }}>
                  Computers have no GPS. Anyone clocking in from one of these internet connections counts as at this location. While connected to the office Wi-Fi or cable, press “Add this network”.
                </Typography>
                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                  {(dlg.networks || []).map((n) => (
                    <Chip key={n} label={n} size="small" onDelete={() => setDlg((d) => ({ ...d, networks: d.networks.filter((x) => x !== n) }))} />
                  ))}
                  {!dlg.networks?.length && <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>None yet: only phones with GPS can clock in here.</Typography>}
                </Stack>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  <Button size="small" variant="outlined" startIcon={<WifiIcon />} onClick={addThisNetwork} sx={btn}>Add this network</Button>
                  <TextField size="small" label="Or type an address" placeholder="41.59.10.20 or 41.59.10.0/24" value={netInput}
                    onChange={(e) => setNetInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addNetwork(netInput); } }}
                    sx={{ flex: 1, minWidth: 200 }} InputProps={{ endAdornment: netInput ? <Button size="small" onClick={() => addNetwork(netInput)}>Add</Button> : null }} />
                </Stack>
              </Box>
              <TextField label="Allowed radius (metres)" type="number" size="small" value={dlg.radiusMeters} onChange={set('radiusMeters')} inputProps={{ min: 20, max: 5000 }} helperText="How far from this point staff may clock in (20 – 5,000 m)." fullWidth />
              <FormControlLabel control={<Switch checked={dlg.isActive !== false} onChange={set('isActive')} />} label="Active" />
            </Stack>
          )}
          {dlg && tabKey === 'hours' && (
            <Stack spacing={2}>
              <TextField label="Name" required size="small" value={dlg.name} onChange={set('name')} fullWidth placeholder="e.g. Day shift" />
              <Stack direction="row" spacing={2}>
                <TextField label="Starts" type="time" size="small" value={dlg.startTime} onChange={set('startTime')} InputLabelProps={{ shrink: true }} fullWidth />
                <TextField label="Ends" type="time" size="small" value={dlg.endTime} onChange={set('endTime')} InputLabelProps={{ shrink: true }} fullWidth helperText={dlg.endTime && dlg.startTime && dlg.endTime <= dlg.startTime ? 'Ends the next day' : ' '} />
              </Stack>
              <Stack direction="row" spacing={2}>
                <TextField label="Break (minutes)" type="number" size="small" value={dlg.breakMinutes} onChange={set('breakMinutes')} fullWidth />
                <TextField label="Late after (minutes)" type="number" size="small" value={dlg.graceInMinutes} onChange={set('graceInMinutes')} fullWidth />
                <TextField label="Early leave allowed (minutes)" type="number" size="small" value={dlg.graceOutMinutes} onChange={set('graceOutMinutes')} fullWidth />
              </Stack>
              <Stack direction="row" spacing={2}>
                <FormControlLabel control={<Switch checked={!!dlg.isNight} onChange={set('isNight')} />} label="Night shift" />
                <FormControlLabel control={<Switch checked={dlg.isActive !== false} onChange={set('isActive')} />} label="Active" />
              </Stack>
            </Stack>
          )}
          {dlg && tabKey === 'week' && (
            <Stack spacing={2}>
              <Stack direction="row" spacing={2}>
                <TextField label="Name" required size="small" value={dlg.name} onChange={set('name')} fullWidth placeholder="e.g. Monday to Friday" />
                <TextField label="Hours a day" type="number" size="small" value={dlg.dailyHours} onChange={set('dailyHours')} sx={{ width: 140 }} />
              </Stack>
              <Box>
                {DAYS.map(([d, l]) => {
                  const w = dlg.workDays.find((x) => x.weekday === d);
                  return (
                    <Stack key={d} direction="row" spacing={1.5} alignItems="center" sx={{ py: 0.75, borderBottom: '1px solid', borderColor: 'divider' }}>
                      <FormControlLabel sx={{ width: 110, m: 0 }} label={l} control={<Switch size="small" checked={!!w.isWorking} onChange={(e) => setDay(d, { isWorking: e.target.checked, startTime: w.startTime || '08:00', endTime: w.endTime || '17:00' })} inputProps={{ 'aria-label': `${l} is a working day` }} />} />
                      {w.isWorking ? (
                        <>
                          <TextField type="time" size="small" label="From" value={w.startTime} onChange={(e) => setDay(d, { startTime: e.target.value })} InputLabelProps={{ shrink: true }} />
                          <TextField type="time" size="small" label="To" value={w.endTime} onChange={(e) => setDay(d, { endTime: e.target.value })} InputLabelProps={{ shrink: true }} />
                          <TextField type="number" size="small" label="Break min" value={w.breakMinutes} onChange={(e) => setDay(d, { breakMinutes: e.target.value })} sx={{ width: 110 }} />
                        </>
                      ) : <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>Off day</Typography>}
                    </Stack>
                  );
                })}
              </Box>
            </Stack>
          )}
          {dlg && tabKey === 'people' && (
            <Stack spacing={2}>
              <EmployeePicker value={dlg.employees} onChange={(v) => setDlg((x) => ({ ...x, employees: v }))} />
              <TextField select required label="Working hours" size="small" value={dlg.shiftId} onChange={set('shiftId')} fullWidth helperText={!shifts.length ? 'Add working hours first, in the Working Hours tab.' : ' '}>
                {shifts.filter((s) => s.isActive !== false).map((s) => <MenuItem key={s.id} value={s.id} sx={{ fontSize: TYPE.body }}>{s.name} ({s.startTime} – {s.endTime})</MenuItem>)}
              </TextField>
              <TextField select label="Work week" size="small" value={dlg.scheduleId} onChange={set('scheduleId')} fullWidth SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
                <MenuItem value="" sx={{ fontSize: TYPE.body }}>Company work calendar</MenuItem>
                {weeks.filter((w) => w.isActive !== false).map((w) => <MenuItem key={w.id} value={w.id} sx={{ fontSize: TYPE.body }}>{w.name}</MenuItem>)}
              </TextField>
              <Stack direction="row" spacing={2}>
                <TextField label="From" type="date" required size="small" value={dlg.startDate} onChange={set('startDate')} InputLabelProps={{ shrink: true }} fullWidth />
                <TextField label="To (optional)" type="date" size="small" value={dlg.endDate} onChange={set('endDate')} InputLabelProps={{ shrink: true }} fullWidth />
              </Stack>
            </Stack>
          )}
          {dlg && tabKey === 'rules' && (
            <Stack spacing={2}>
              <TextField label="Name" required size="small" value={dlg.name} onChange={set('name')} fullWidth />
              <Stack direction="row" spacing={2}>
                <TextField label="Late allowance (min)" type="number" size="small" value={dlg.graceInMinutes} onChange={(e) => setDlg({ ...dlg, graceInMinutes: Number(e.target.value) })} fullWidth />
                <TextField label="Overtime after (hours a day)" type="number" size="small" value={dlg.overtimeThresholdDailyHours} onChange={(e) => setDlg({ ...dlg, overtimeThresholdDailyHours: Number(e.target.value) })} fullWidth />
              </Stack>
              <Stack direction="row" spacing={2}>
                <TextField label="Weekend ×" type="number" size="small" value={dlg.weekendOvertimeMultiplier} onChange={(e) => setDlg({ ...dlg, weekendOvertimeMultiplier: Number(e.target.value) })} fullWidth />
                <TextField label="Holiday ×" type="number" size="small" value={dlg.holidayOvertimeMultiplier} onChange={(e) => setDlg({ ...dlg, holidayOvertimeMultiplier: Number(e.target.value) })} fullWidth />
                <TextField label="Night ×" type="number" size="small" value={dlg.nightShiftMultiplier} onChange={(e) => setDlg({ ...dlg, nightShiftMultiplier: Number(e.target.value) })} fullWidth />
              </Stack>
              <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                <FormControlLabel control={<Switch checked={!!dlg.autoCalcOvertime} onChange={set('autoCalcOvertime')} />} label="Work out overtime automatically" />
                <FormControlLabel control={<Switch checked={!!dlg.requireCorrectionHr} onChange={set('requireCorrectionHr')} />} label="HR approves corrections" />
                <FormControlLabel control={<Switch checked={!!dlg.requireOvertimeHr} onChange={set('requireOvertimeHr')} />} label="HR approves overtime" />
              </Stack>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          <Button onClick={() => setDlg(null)} sx={btn}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={!canSave || saving} sx={btn}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
