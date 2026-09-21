import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import CardMembershipIcon from '@mui/icons-material/CardMembershipOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import ErrorIcon from '@mui/icons-material/ErrorOutline';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import NotificationsIcon from '@mui/icons-material/NotificationsNoneOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';

export const NOTIFICATION_ICONS = {
  TICKET: ConfirmationNumberIcon,
  ASSET: DevicesIcon,
  MAINTENANCE: BuildIcon,
  SUBSCRIPTION_RENEWAL: CardMembershipIcon,
  LOW_STOCK: Inventory2Icon,
  LOW_TONER: Inventory2Icon,
  SLA_BREACH: WarningIcon,
  SYSTEM: NotificationsIcon,
  REMINDER: AlarmIcon,
  FLEET: LocalShippingIcon,
  SHEQ: HealthAndSafetyIcon,
};

export const NOTIFICATION_CATEGORIES = {
  CRITICAL: { label: 'Critical', color: 'error', icon: ErrorIcon },
  APPROVAL: { label: 'Approval', color: 'warning', icon: FactCheckIcon },
  INFORMATION: { label: 'Information', color: 'info', icon: InfoIcon },
  SUCCESS: { label: 'Success', color: 'success', icon: CheckCircleIcon },
};

export function categorizeNotification(n) {
  if (n.severity === 'CRITICAL') return 'CRITICAL';
  if (n.severity === 'ACTION_REQUIRED') return 'APPROVAL';
  const t = `${n.title || ''} ${n.message || ''}`.toLowerCase();
  const type = n.type || '';
  if (type === 'SLA_BREACH' || /\b(fail|failed|expired|critical|breach|overdue|error|down)\b/.test(t)) return 'CRITICAL';
  if (/\b(approved|completed|success|joined|paid|resolved|granted|done)\b/.test(t)) return 'SUCCESS';
  if (/\b(approv|awaiting|pending|review|request|sign-off|authoris|authoriz)\b/.test(t)) return 'APPROVAL';
  if (/\b(expir|renew|warranty|due|reminder|low stock|toner)\b/.test(t)) return 'CRITICAL';
  return 'INFORMATION';
}

export function formatNotificationTime(value, locale) {
  if (!value) return '';
  const date = new Date(value);
  const now = new Date();
  const diffMs = now - date;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return date.toLocaleString(locale);
}
