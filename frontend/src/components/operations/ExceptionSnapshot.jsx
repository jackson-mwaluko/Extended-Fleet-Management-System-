import { useEffect, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Skeleton, Stack, Typography, alpha, useTheme } from '@mui/material';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip as ReTooltip, XAxis, YAxis } from 'recharts';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { MiniStatTile } from '../common/ui.jsx';

export default function ExceptionSnapshot({ compact = false }) {
  const navigate = useNavigate(); const theme = useTheme(); const [data, setData] = useState(null); const { lang } = useI18n();
  useEffect(() => { api.get('/operations/desk', { params: { touch: 0 }, _silent: true }).then(r => setData(r.data?.data || {})).catch(() => setData({ summary: {} })); }, []);
  if (!data) return <Skeleton variant="rounded" height={compact ? 62 : 150} sx={{ mb: 2.5, borderRadius: 4 }} />;
  const s = data.summary || {};
  const openDesk = () => navigate('/my-desk');
  const items = [
    { label: fleetDriverText(lang, 'My action'), value: s.needsAction || 0, Icon: InboxIcon, color: s.needsAction ? 'warning' : 'default' },
    { label: fleetDriverText(lang, 'My dept blockers'), value: s.blockedByMyDepartment || 0, Icon: WarningIcon, color: s.blockedByMyDepartment ? 'error' : 'default' },
    { label: fleetDriverText(lang, 'Coming next'), value: s.comingNext || 0, Icon: ScheduleIcon, color: 'default' },
    { label: fleetDriverText(lang, 'Changed 24h'), value: s.changedSinceYesterday || 0, Icon: HistoryIcon, color: 'default' },
  ];
  const barData = items.map((i) => ({ label: i.label, value: i.value, color: i.color === 'default' ? theme.palette.grey[400] : theme.palette[i.color].main }));
  const anyValue = barData.some((d) => d.value > 0);

  return (
    <Card sx={{ mb: 2.5, borderRadius: 4, overflow: 'hidden', border: '1px solid', borderColor: s.needsAction ? alpha(theme.palette.warning.main, 0.4) : 'divider' }}>
      <CardContent sx={{ p: 2.4 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 2 }}>
          <Box>
            <Typography variant="subtitle1" fontWeight={900}>{fleetDriverText(lang, s.quiet ? 'Everything is under control' : 'Your operational focus')}</Typography>
            <Typography variant="caption" color="text.secondary">{fleetDriverText(lang, 'What requires my action · what my department blocks · what comes next · what changed since yesterday.')}</Typography>
          </Box>
          <Button size="small" endIcon={<ArrowForwardIcon sx={{ fontSize: 15 }} />} onClick={openDesk} sx={{ fontWeight: 700, borderRadius: 2.5, whiteSpace: 'nowrap' }}>
            {fleetDriverText(lang, 'Open My Desk')}
          </Button>
        </Stack>

        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 1.1, flex: 1.4, width: '100%' }}>
            {items.map((it) => (
              <MiniStatTile key={it.label} label={it.label} value={it.value} icon={it.Icon} color={it.color} onClick={openDesk} />
            ))}
          </Box>
          {!compact && anyValue && (
            <Box sx={{ height: 120, flex: 1, width: '100%', minWidth: 0 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} layout="vertical" margin={{ top: 4, right: 20, left: 4, bottom: 4 }}>
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="label" width={112} tick={{ fontSize: 11, fill: theme.palette.text.secondary }} axisLine={false} tickLine={false} />
                  <ReTooltip cursor={{ fill: alpha(theme.palette.text.primary, 0.04) }} />
                  <Bar dataKey="value" radius={[0, 6, 6, 0]} barSize={14} onClick={openDesk} style={{ cursor: 'pointer' }}>
                    {barData.map((d) => <Cell key={d.label} fill={d.color} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Box>
          )}
        </Stack>

        {s.quiet && !compact && <Alert severity="success" sx={{ mt: 2, borderRadius: 3 }}>{fleetDriverText(lang, 'MS is intentionally quiet — there is no urgent exception waiting for you.')}</Alert>}
      </CardContent>
    </Card>
  );
}
