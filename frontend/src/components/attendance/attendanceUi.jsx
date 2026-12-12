/*
 * Attendance pieces shared by My Attendance and Team Attendance: the status
 * names and tones, and the status pill in the HR look.
 */
import { alpha } from '@mui/material/styles';
import { Pill } from '../hr/hrUi.jsx';

/** Status → [label, tone]. `grey` is a quiet neutral pill. */
export const STATUS = {
  PRESENT: ['Present', 'success'], LATE: ['Late', 'warning'], EARLY_DEPARTURE: ['Left early', 'warning'], ABSENT: ['Absent', 'error'],
  HALF_DAY: ['Half day', 'warning'], ON_LEAVE: ['On leave', 'info'], SICK: ['Sick', 'info'], HOLIDAY: ['Holiday', 'secondary'],
  WEEKEND: ['Weekend', 'grey'], OFF_DAY: ['Off day', 'grey'], FIELD_WORK: ['Field work', 'primary'], BUSINESS_TRIP: ['Business trip', 'primary'],
  NOT_IN: ['Not Clocked In', 'grey'],
  // Overtime and correction requests
  DRAFT: ['Draft', 'grey'], SUBMITTED: ['Pending', 'warning'], PENDING_SUPERVISOR: ['Pending supervisor', 'warning'], PENDING_HR: ['Pending HR', 'warning'],
  PENDING_MANAGER: ['Pending manager', 'warning'], APPROVED: ['Approved', 'success'], REJECTED: ['Rejected', 'error'], CANCELLED: ['Cancelled', 'grey'],
};

const GREY = { color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.07) };

/** A tinted pill for an attendance, overtime or correction status. */
export function StatusPill({ status }) {
  const [label, tone] = STATUS[status] || [String(status || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), 'grey'];
  return tone === 'grey' ? <Pill sx={GREY}>{label}</Pill> : <Pill tone={tone}>{label}</Pill>;
}

/** A neutral or toned pill with any label. */
export function TagPill({ tone = 'grey', children }) {
  return tone === 'grey' ? <Pill sx={GREY}>{children}</Pill> : <Pill tone={tone}>{children}</Pill>;
}
