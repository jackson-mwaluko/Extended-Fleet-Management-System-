/*
 * Organisation chart: who reports to whom (Employee.managerId), for everyone
 * still employed. People with reports form the tree; people without a
 * manager on file are listed by department so they are easy to place.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar, Box, ButtonBase, Chip, Collapse, IconButton, InputAdornment, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/Search';
import ExpandIcon from '@mui/icons-material/ExpandMoreRounded';
import CollapseIcon from '@mui/icons-material/ChevronRightRounded';
import { useApiData } from '../../api/useApiData.js';
import { TYPE } from '../../theme/typeScale.js';
import { Empty, hrFieldSx } from '../../components/hr/hrUi.jsx';

const initials = (p) => `${p.firstName?.[0] || ''}${p.lastName?.[0] || ''}`.toUpperCase();
const nameOf = (p) => `${p.firstName} ${p.lastName}`;

/** { roots, children: Map(id → [people]), unplaced: [[department, people]] } */
export function buildOrgTree(people) {
  const byId = new Map(people.map((p) => [p.id, p]));
  const children = new Map();
  for (const p of people) {
    if (p.managerId && byId.has(p.managerId) && p.managerId !== p.id) {
      if (!children.has(p.managerId)) children.set(p.managerId, []);
      children.get(p.managerId).push(p);
    }
  }
  const top = people.filter((p) => !p.managerId || !byId.has(p.managerId) || p.managerId === p.id);
  const roots = top.filter((p) => children.has(p.id));
  const groups = new Map();
  for (const p of top.filter((x) => !children.has(x.id))) {
    const d = p.department?.name || 'No department';
    if (!groups.has(d)) groups.set(d, []);
    groups.get(d).push(p);
  }
  const unplaced = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  return { roots, children, unplaced };
}

const countUnder = (id, children) => (children.get(id) || []).reduce((n, c) => n + 1 + countUnder(c.id, children), 0);

function PersonCard({ person, reports, open, onToggle, highlight }) {
  const navigate = useNavigate();
  return (
    <Stack direction="row" alignItems="center" spacing={0.5}>
      <IconButton size="small" onClick={onToggle} disabled={!reports} aria-label={open ? `Hide ${nameOf(person)}'s team` : `Show ${nameOf(person)}'s team`} sx={{ visibility: reports ? 'visible' : 'hidden' }}>
        {open ? <ExpandIcon fontSize="small" /> : <CollapseIcon fontSize="small" />}
      </IconButton>
      <ButtonBase onClick={() => navigate(`/hr/employees/${person.id}`)} sx={{
        justifyContent: 'flex-start', textAlign: 'left', borderRadius: '12px', px: 1.25, py: 0.9, minWidth: 'min(100%, 260px)', maxWidth: '100%', border: '1px solid',
        borderColor: highlight ? 'primary.main' : (t) => alpha(t.palette.text.primary, 0.09), bgcolor: highlight ? (t) => alpha(t.palette.primary.main, 0.06) : 'background.paper', boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04)' : 'none'),
        '&:hover': { borderColor: 'primary.light' },
      }}>
        <Avatar src={person.profilePhotoUrl || undefined} sx={{ width: 34, height: 34, mr: 1.25, fontSize: TYPE.lede, fontWeight: 700, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}>{initials(person)}</Avatar>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 750, lineHeight: 1.3 }}>{nameOf(person)}</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.small, lineHeight: 1.35 }}>
            {[person.position?.title || (person.staffType === 'DRIVER' ? 'Driver' : null), person.department?.name].filter(Boolean).join(' · ') || person.employeeNo}
          </Typography>
        </Box>
        {reports > 0 && <Chip size="small" label={reports} sx={{ ml: 1.5, fontWeight: 800, height: 22, fontSize: TYPE.tiny, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }} aria-label={`${reports} people report here`} />}
      </ButtonBase>
    </Stack>
  );
}

function Branch({ person, children, depth, expanded, toggle, match }) {
  const kids = children.get(person.id) || [];
  const open = expanded.has(person.id);
  return (
    <Box sx={{ ml: depth ? 3.5 : 0, pl: depth ? 1.5 : 0, borderLeft: depth ? '1px dashed' : 'none', borderColor: 'divider' }}>
      <Box sx={{ py: 0.5 }}><PersonCard person={person} reports={countUnder(person.id, children)} open={open} onToggle={() => toggle(person.id)} highlight={match(person)} /></Box>
      <Collapse in={open} unmountOnExit>
        {kids.map((k) => <Branch key={k.id} person={k} children={children} depth={depth + 1} expanded={expanded} toggle={toggle} match={match} />)}
      </Collapse>
    </Box>
  );
}

export default function OrgChart() {
  const { data, loading } = useApiData('/hr/employees/org-chart', { fallback: [] });
  const people = useMemo(() => data || [], [data]);
  const tree = useMemo(() => buildOrgTree(people), [people]);
  const [expanded, setExpanded] = useState(() => new Set());
  const [openGroups, setOpenGroups] = useState(() => new Set());
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const match = (p) => !!query && `${nameOf(p)} ${p.employeeNo} ${p.position?.title || ''}`.toLowerCase().includes(query);

  // Searching opens the path down to every match.
  const searchOpen = useMemo(() => {
    if (!query) return null;
    const byId = new Map(people.map((p) => [p.id, p]));
    const open = new Set();
    for (const p of people.filter(match)) {
      let m = byId.get(p.managerId);
      const seen = new Set();
      while (m && !seen.has(m.id)) { open.add(m.id); seen.add(m.id); m = byId.get(m.managerId); }
    }
    return open;
  }, [query, people]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id) => setExpanded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const shown = searchOpen ? new Set([...expanded, ...searchOpen]) : expanded;

  if (loading && !people.length) return <Stack spacing={1}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={52} sx={{ borderRadius: '12px' }} />)}</Stack>;

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <TextField size="small" placeholder="Find someone…" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...hrFieldSx, minWidth: { sm: 280 }, '& .MuiInputBase-input': { fontSize: TYPE.body } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} inputProps={{ 'aria-label': 'Find someone in the chart' }} />
        <Typography variant="body2" color="text.secondary" sx={{ fontSize: TYPE.small }}>{people.length} people · {tree.roots.length} team lead{tree.roots.length === 1 ? '' : 's'} at the top</Typography>
        <Box sx={{ flex: 1 }} />
        <ButtonBase onClick={() => setExpanded(new Set(tree.children.keys()))} sx={{ fontSize: TYPE.small, fontWeight: 800, color: 'primary.main', px: 1, py: 0.5, borderRadius: '8px', '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.08) } }}>Expand all</ButtonBase>
        <ButtonBase onClick={() => setExpanded(new Set())} sx={{ fontSize: TYPE.small, fontWeight: 800, color: 'primary.main', px: 1, py: 0.5, borderRadius: '8px', '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.08) } }}>Collapse all</ButtonBase>
      </Stack>

      {!people.length && <Empty>No employees yet.</Empty>}
      {tree.roots.map((r) => <Branch key={r.id} person={r} children={tree.children} depth={0} expanded={shown} toggle={toggle} match={match} />)}

      {tree.unplaced.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 850, mb: 0.25 }}>No manager on file</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.small, mb: 1.5 }}>Set “Reports To” on these people to place them in the chart.</Typography>
          {tree.unplaced.map(([dept, list]) => {
            const open = openGroups.has(dept) || (query && list.some(match));
            return (
              <Box key={dept} sx={{ mb: 1 }}>
                <ButtonBase onClick={() => setOpenGroups((s) => { const n = new Set(s); if (n.has(dept)) n.delete(dept); else n.add(dept); return n; })} aria-expanded={!!open}
                  sx={{ width: '100%', justifyContent: 'flex-start', gap: 1, px: 1, py: 0.75, borderRadius: '10px', '&:hover': { bgcolor: 'action.hover' } }}>
                  {open ? <ExpandIcon fontSize="small" /> : <CollapseIcon fontSize="small" />}
                  <Typography sx={{ fontSize: TYPE.body, fontWeight: 750 }}>{dept}</Typography>
                  <Chip size="small" label={list.length} sx={{ height: 20, fontWeight: 800, fontSize: TYPE.tiny }} />
                </ButtonBase>
                <Collapse in={!!open} unmountOnExit>
                  <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))', gap: 0.75, pl: { xs: 0, sm: 3 }, pt: 0.5 }}>
                    {list.map((p) => <PersonCard key={p.id} person={p} reports={0} open={false} onToggle={() => {}} highlight={match(p)} />)}
                  </Box>
                </Collapse>
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
