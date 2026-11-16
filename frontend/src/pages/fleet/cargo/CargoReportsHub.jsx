/*
 * Cargo → Reports: one page, four reports. Replaces the separate Loading,
 * Offloading, Detention and Repeat Trucks tabs. The report itself is the same
 * CargoReports screen; this only picks which one (?report=loading|offloading|detention|repeat-trucks).
 */
import { useSearchParams } from 'react-router-dom';
import { Box, ButtonBase, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import SummarizeIcon from '@mui/icons-material/SummarizeOutlined';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLongOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import RepeatIcon from '@mui/icons-material/RepeatRounded';
import CargoReports from './CargoReports.jsx';

export const REPORTS = [
  { key: 'loading', label: 'Loading', hint: 'Tonnage, seal and expected revenue per load', icon: SummarizeIcon, color: '#2563eb' },
  { key: 'offloading', label: 'Offloading', hint: 'Delivered tonnage, variance and revenue', icon: ReceiptLongIcon, color: '#16a34a' },
  { key: 'detention', label: 'Detention', hint: 'Days held and charges by shipment', icon: PaidIcon, color: '#ea580c' },
  { key: 'repeat-trucks', label: 'Repeat trucks', hint: 'Trucks loaded or offloaded 2+ times', icon: RepeatIcon, color: '#7c3aed' },
];

export default function CargoReportsHub() {
  const [params, setParams] = useSearchParams();
  const report = REPORTS.find((r) => r.key === params.get('report')) || REPORTS[0];
  return (
    <Box sx={{ containerType: 'inline-size' }}>
      <Box
        role="tablist" aria-label="Report"
        sx={{
          display: 'grid', gap: 1.1, mb: 1.75, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          '@container (min-width: 900px)': { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
        }}
      >
        {REPORTS.map((r) => {
          const on = r.key === report.key;
          const Icon = r.icon;
          return (
            <ButtonBase
              key={r.key} role="tab" aria-selected={on}
              onClick={() => setParams({ report: r.key }, { replace: true })}
              sx={{
                display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 1.2, textAlign: 'left', px: 1.4, py: 1.2,
                borderRadius: '14px', border: '1.5px solid', bgcolor: alpha(r.color, on ? 0.1 : 0.04),
                borderColor: on ? alpha(r.color, 0.6) : alpha(r.color, 0.14), transition: 'border-color .15s ease',
                '&:hover': { borderColor: alpha(r.color, 0.45) },
              }}
            >
              <Box sx={{ width: 38, height: 38, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: r.color, bgcolor: alpha(r.color, 0.14) }}><Icon sx={{ fontSize: 20 }} /></Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{r.label}</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{r.hint}</Typography>
              </Box>
            </ButtonBase>
          );
        })}
      </Box>
      <CargoReports key={report.key} pathname={`/fleet/cargo/reports/${report.key}`} hideSubtitle />
    </Box>
  );
}
