import { useEffect, useState } from 'react';
import { Chip, Tooltip } from '@mui/material';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';

const CLOSED_STATUSES = ['RESOLVED', 'CLOSED'];

function formatDuration(ms) {
  const abs = Math.abs(ms);
  const mins = Math.round(abs / 60000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h`;
}

/**
 * Shows a live "due in Xh" / "overdue by Xh" chip for a ticket's SLA resolution
 * deadline. Ticks every 30s so it stays accurate without needing a refetch.
 * Renders nothing when there's no SLA deadline to show.
 */
export function SlaBadge({ resolutionDueAt, slaBreached, status, size = 'small' }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  if (!resolutionDueAt) return null;

  // Ticket is already done — show whether the SLA was met, as a quiet static chip.
  if (CLOSED_STATUSES.includes(status)) {
    return slaBreached
      ? <Chip size={size} color="error" variant="outlined" icon={<ReportProblemOutlinedIcon />} label="SLA breached" />
      : <Chip size={size} color="success" variant="outlined" icon={<CheckCircleOutlineIcon />} label="Met SLA" />;
  }

  const diff = new Date(resolutionDueAt).getTime() - now;
  const overdue = diff < 0 || slaBreached;
  const urgent = !overdue && diff < 2 * 60 * 60 * 1000; // within 2 hours

  const label = overdue ? `Overdue ${formatDuration(diff)}` : `Due in ${formatDuration(diff)}`;
  const color = overdue ? 'error' : urgent ? 'warning' : 'default';

  return (
    <Tooltip title={`SLA deadline: ${new Date(resolutionDueAt).toLocaleString()}`}>
      <Chip size={size} color={color} variant={overdue || urgent ? 'filled' : 'outlined'} icon={<AlarmIcon />} label={label} />
    </Tooltip>
  );
}

export default SlaBadge;
