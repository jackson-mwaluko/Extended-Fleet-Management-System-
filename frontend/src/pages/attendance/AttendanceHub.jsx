/**
 * Attendance (HR): one place for the attendance dashboard, the team's day
 * board and the attendance setup. Each keeps its own address
 * (/attendance/dashboard, /attendance/team, /attendance/config) so links and
 * bookmarks still work; people see only the tabs their permissions allow, and
 * a tab they can't use sends them to the first one they can.
 */
import { Navigate, useNavigate } from 'react-router-dom';
import { Box, ToggleButton, ToggleButtonGroup, alpha } from '@mui/material';
import DashboardIcon from '@mui/icons-material/InsightsOutlined';
import TeamIcon from '@mui/icons-material/EventAvailableOutlined';
import SetupIcon from '@mui/icons-material/TuneOutlined';
import { useAuth } from '../../context/AuthContext.jsx';
import { can } from '../../utils/attendancePermissions.js';
import { TYPE } from '../../theme/typeScale.js';
import AttendanceDashboard from './AttendanceDashboard.jsx';
import TeamAttendance from './TeamAttendance.jsx';
import ShiftConfig from './ShiftConfig.jsx';

export const ATTENDANCE_TABS = [
  { key: 'dashboard', label: 'Dashboard', path: '/attendance/dashboard', perm: 'attendance.report.view', icon: DashboardIcon, Page: AttendanceDashboard },
  { key: 'team', label: 'Team', path: '/attendance/team', perm: 'attendance.team.view', icon: TeamIcon, Page: TeamAttendance },
  { key: 'setup', label: 'Setup', path: '/attendance/config', perm: 'attendance.shift.manage', icon: SetupIcon, Page: ShiftConfig },
];

export default function AttendanceHub({ tab }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const allowed = ATTENDANCE_TABS.filter((t) => can(user, t.perm));
  const current = ATTENDANCE_TABS.find((t) => t.key === tab) || ATTENDANCE_TABS[0];
  // Not allowed here: go to the first tab this person can use (the page itself
  // would only show a permission error).
  if (allowed.length && !allowed.includes(current)) return <Navigate to={allowed[0].path} replace />;
  const { Page } = current;
  return (
    <Box>
      {allowed.length > 1 && (
        <ToggleButtonGroup
          exclusive
          value={current.key}
          aria-label="Attendance sections"
          onChange={(_, key) => {
            const next = ATTENDANCE_TABS.find((t) => t.key === key);
            if (next) navigate(next.path);
          }}
          sx={{
            mb: 2, p: 0.5, borderRadius: '12px', flexWrap: 'wrap',
            bgcolor: (th) => alpha(th.palette.text.primary, 0.04),
            '& .MuiToggleButton-root': { border: 0, borderRadius: '9px !important', textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, px: 2, py: 0.85, gap: 0.85 },
            '& .Mui-selected': { bgcolor: 'background.paper !important', color: 'primary.main', boxShadow: '0 1px 3px rgba(16,24,40,.12)' },
          }}
        >
          {allowed.map((t) => (
            <ToggleButton key={t.key} value={t.key} aria-label={t.label}>
              <t.icon fontSize="small" />{t.label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      )}
      <Page key={current.key} />
    </Box>
  );
}
