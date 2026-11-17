/*
 * Compliance Reports: branded PDF, Word and Excel reports for Compliance,
 * with the same letterhead, logo and brand colour as the Fleet reports.
 *
 * All-in-one reports (trucks, trailers and drivers together) come from
 * /fleet/compliance/reports/export; the detailed registers (every document
 * as a column) from /fleet/compliance/export.{format}.
 */
import { useState } from 'react';
import { Box, ButtonBase, CircularProgress, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import ReportIcon from '@mui/icons-material/ReportProblemOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import NewReleasesIcon from '@mui/icons-material/NewReleasesOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import TableChartIcon from '@mui/icons-material/TableChartOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { blobErrorMessage, downloadBlob } from '../../utils/downloadBlob.js';
import { useBrand } from '../../theme/brand.js';
import { pageSx } from '../fleet/_ui.jsx';

export const COMPLIANCE_REPORTS = [
  { key: 'complete', group: 'All in one', title: 'Complete Compliance Report', icon: LayersIcon, about: 'Every truck, trailer and driver in one report: compliance %, expired, expiring and missing documents, next expiry and whether it blocks dispatch.' },
  { key: 'noncompliant', group: 'All in one', title: 'Non-Compliant Trucks, Trailers & Drivers', icon: ReportIcon, about: 'Only those that are not fully compliant, each with what needs doing (which document is expired, missing or not verified).' },
  { key: 'expiry', group: 'All in one', title: 'Document Expiry Schedule', icon: EventIcon, horizon: true, about: 'Every document already expired or expiring soon, soonest first: whose it is, its number and expiry date.' },
  { key: 'new', group: 'All in one', title: 'New Without Documents', icon: NewReleasesIcon, about: 'Trucks, trailers and drivers added recently that have no compliance documents yet.' },
  { key: 'register-VEHICLE', owner: 'VEHICLE', group: 'Registers', title: 'Truck Compliance Register', icon: LocalShippingIcon, about: 'Every truck with each document\'s expiry date as its own column, as on the control sheets.' },
  { key: 'register-TRAILER', owner: 'TRAILER', group: 'Registers', title: 'Trailer Compliance Register', icon: RvHookupIcon, about: 'Every trailer with each document\'s expiry date as its own column.' },
  { key: 'register-DRIVER', owner: 'DRIVER', group: 'Registers', title: 'Driver Compliance Register', icon: BadgeIcon, about: 'Every driver with their truck, coordinator and each document\'s expiry date.' },
];
const GROUPS = [
  ['All in one', 'Trucks, trailers and drivers together', LayersIcon, '#4f46e5'],
  ['Registers', 'One register in full detail', AssessmentIcon, '#0891b2'],
];
const FORMATS = [['pdf', 'PDF', PictureAsPdfIcon, '#dc2626'], ['docx', 'Word', DescriptionIcon, '#2563eb'], ['xlsx', 'Excel', TableChartIcon, '#16a34a']];
const HORIZONS = [30, 60, 90];

/** Where a report downloads from. Exported for the tests. */
export function reportRequest(report, format, days = 30) {
  if (report.owner) return { url: `/fleet/compliance/export.${format}`, params: { ownerType: report.owner } };
  return { url: '/fleet/compliance/reports/export', params: { report: report.key, format, ...(report.horizon ? { days } : {}) } };
}

export default function ComplianceReports() {
  const B = useBrand();
  const { toast } = useToast();
  const [busy, setBusy] = useState('');
  const [days, setDays] = useState(30);

  const download = async (report, format) => {
    setBusy(`${report.key}-${format}`);
    try {
      const { url, params } = reportRequest(report, format, days);
      const response = await api.get(url, { params, responseType: 'blob', _silent: true });
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(response.data, `${report.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${stamp}.${format}`);
      toast.success(`${report.title} downloaded`);
    } catch (error) {
      toast.error(await blobErrorMessage(error, 'Could not create the report'));
    } finally {
      setBusy('');
    }
  };

  return (
    <Box sx={pageSx}>
      {/* ── Banner ── */}
      <Box sx={{ position: 'relative', overflow: 'hidden', mb: 2, px: { xs: 2, md: 2.5 }, py: { xs: 2, md: 2.25 }, borderRadius: '24px', color: '#fff', background: B.banner, boxShadow: `0 22px 44px -30px ${B.deep}` }}>
        <AssessmentIcon aria-hidden sx={{ display: { xs: 'none', md: 'block' }, position: 'absolute', right: 40, top: -24, fontSize: 180, opacity: 0.1 }} />
        <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative' }}>
          <Box sx={{ width: 62, height: 62, borderRadius: '18px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.25)', flexShrink: 0 }}><AssessmentIcon sx={{ fontSize: 32 }} /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: { xs: 24, md: 30 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>Compliance Reports</Typography>
            <Typography sx={{ fontSize: 14.5, opacity: 0.88, mt: 0.25 }}>{COMPLIANCE_REPORTS.length} reports on your letterhead, each as a PDF, Word document or Excel sheet. All show the position as of today.</Typography>
          </Box>
        </Stack>
      </Box>

      <Stack spacing={2.5}>
        {GROUPS.map(([group, sub, GIcon, color]) => (
          <Box key={group}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.25, px: 0.5 }}>
              <Box sx={{ width: 30, height: 30, borderRadius: '9px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12) }}><GIcon sx={{ fontSize: 18 }} /></Box>
              <Typography sx={{ fontSize: 16, fontWeight: 850 }}>{group}</Typography>
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>· {sub}</Typography>
            </Stack>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, minmax(0,1fr))', xl: group === 'All in one' ? 'repeat(4, minmax(0,1fr))' : 'repeat(3, minmax(0,1fr))' } }}>
              {COMPLIANCE_REPORTS.filter((r) => r.group === group).map((r) => (
                <Box key={r.key} sx={{ p: 2, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 1.25, boxShadow: '0 14px 30px -28px rgba(15,23,42,.5)', transition: 'transform .15s, box-shadow .15s, border-color .15s', '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(color, 0.4), boxShadow: `0 18px 34px -26px ${color}` } }}>
                  <Stack direction="row" spacing={1.25} alignItems="flex-start">
                    <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.1), flexShrink: 0 }}><r.icon /></Box>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography sx={{ fontSize: 14.5, fontWeight: 850, lineHeight: 1.3 }}>{r.title}</Typography>
                      <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.25 }}>{r.about}</Typography>
                    </Box>
                  </Stack>
                  {r.horizon && (
                    <Stack direction="row" spacing={0.6} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography sx={{ fontSize: 12, fontWeight: 750, color: 'text.secondary', mr: 0.25 }}>Expiring within</Typography>
                      {HORIZONS.map((d) => (
                        <ButtonBase key={d} onClick={() => setDays(d)} aria-pressed={days === d}
                          sx={{ px: 1.1, height: 28, borderRadius: 99, fontSize: 12.5, fontWeight: 800, border: '1px solid', borderColor: days === d ? B.main : 'divider', bgcolor: days === d ? B.main : 'transparent', color: days === d ? '#fff' : 'text.primary' }}>
                          {d} days
                        </ButtonBase>
                      ))}
                    </Stack>
                  )}
                  <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 0.75, mt: 'auto' }}>
                    {FORMATS.map(([fmt, label, FIcon, c]) => {
                      const running = busy === `${r.key}-${fmt}`;
                      return (
                        <ButtonBase key={fmt} disabled={!!busy} onClick={() => download(r, fmt)} aria-label={`Download ${r.title} as ${label}`}
                          sx={{ gap: 0.6, height: 38, borderRadius: '11px', fontSize: 13, fontWeight: 800, color: c, bgcolor: alpha(c, 0.08), border: '1px solid', borderColor: alpha(c, 0.2), opacity: busy && !running ? 0.5 : 1, '&:hover': { bgcolor: alpha(c, 0.14) } }}>
                          {running ? <CircularProgress size={15} sx={{ color: c }} /> : <FIcon sx={{ fontSize: 17 }} />}{label}
                        </ButtonBase>
                      );
                    })}
                  </Box>
                </Box>
              ))}
            </Box>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}
