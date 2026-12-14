import { useState } from 'react';
import { Avatar, IconButton, Tooltip, Box } from '@mui/material';
import AddPhotoIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import CardMembershipIcon from '@mui/icons-material/CardMembershipOutlined';
import StorefrontIcon from '@mui/icons-material/StorefrontOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import EventBusyIcon from '@mui/icons-material/EventBusyOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';

const DAY = 86400000;
/** Subscription figures from the loaded rows: active, renewing within 30 days, expired, and seats. */
export function subscriptionTiles(rows, now = Date.now()) {
  const live = rows.filter((r) => r.status !== 'CANCELLED' && r.status !== 'EXPIRED');
  const soon = live.filter((r) => r.renewalDate && new Date(r.renewalDate).getTime() - now <= 30 * DAY);
  return [
    { label: 'Active', value: live.length, icon: CheckCircleIcon, color: 'success', sub: 'Subscriptions and licences' },
    { label: 'Renewing in 30 days', value: soon.length, icon: EventIcon, color: 'warning', sub: 'Or overdue' },
    { label: 'Expired', value: rows.filter((r) => r.status === 'EXPIRED').length, icon: EventBusyIcon, color: 'error' },
    { label: 'Seats', value: live.reduce((n, r) => n + (Number(r.seats) || 0), 0).toLocaleString(), icon: GroupsIcon, color: 'info', sub: 'Across active licences' },
  ];
}
import { api } from '../api/client.js';
import { StatusChip } from '../components/common/ui.jsx';

// Keep these light column definitions beside the configs. Importing them from
// ResourcePage pulled the entire DataGrid CRUD screen into the startup bundle
// and defeated that page's lazy route boundary.
const chipCol = (field, headerName, opts = {}) => ({
  field, headerName, width: opts.width || 140,
  renderCell: (p) => <StatusChip value={p.value} type={opts.type} />,
});
const dateCol = (field, headerName, width = 130) => ({
  field, headerName, width, valueFormatter: (v) => (v ? new Date(v).toLocaleDateString() : '—'),
});
const moneyCol = (field, headerName, width = 120) => ({
  field, headerName, width, valueFormatter: (v) => (v != null ? `$${Number(v).toLocaleString()}` : '—'),
});

const nameCol = (field = 'name', headerName = 'Name', flex = 1) => ({ field, headerName, flex, minWidth: 180 });

// Inline company-logo cell: shows the current logo (or initials) and lets an
// admin upload/replace it. Uploads to the company-logo Supabase bucket.
function LogoCell({ row }) {
  const [url, setUrl] = useState(row.logoUrl || '');
  const [busy, setBusy] = useState(false);
  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('logo', file);
      const { data } = await api.post(`/companies/${row.id}/logo`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setUrl(data.data.logoUrl);
    } catch { /* toast handled globally */ } finally { setBusy(false); }
  };
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }} onClick={(e) => e.stopPropagation()}>
      <Avatar src={url || undefined} variant="rounded" sx={{ width: 34, height: 34, bgcolor: 'action.hover', color: 'text.secondary', fontSize: 13, '& img': { objectFit: 'contain' } }}>
        {(row.shortName || row.name || '?').slice(0, 2).toUpperCase()}
      </Avatar>
      <Tooltip title={url ? 'Replace logo' : 'Upload logo'}>
        <IconButton size="small" component="label" disabled={busy}>
          <AddPhotoIcon fontSize="small" />
          <input type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" onChange={upload} />
        </IconButton>
      </Tooltip>
    </Box>
  );
}

// Each entry maps a route to a ResourcePage config.
export const MODULE_CONFIGS = {
  subscriptions: {
    endpoint: 'subscriptions', title: 'Subscriptions and Licences', createLabel: 'New Subscription',
    subtitle: 'WiFi, internet, domains, hosting, Microsoft 365, Google Workspace and antivirus, with renewal reminders',
    ict: true, icon: CardMembershipIcon, tiles: (rows) => subscriptionTiles(rows),
    columns: [
      nameCol(),
      chipCol('type', 'Type', { width: 160 }),
      { field: 'provider', headerName: 'Provider', width: 150 },
      moneyCol('cost', 'Cost'),
      dateCol('renewalDate', 'Renews'),
      chipCol('status', 'Status'),
    ],
    formFields: [
      { name: 'name', label: 'Name', required: true, full: true },
      { name: 'type', label: 'Type', options: ['WIFI', 'INTERNET', 'DOMAIN', 'HOSTING', 'MICROSOFT_365', 'GOOGLE_WORKSPACE', 'ANTIVIRUS', 'OTHER_LICENSE'], default: 'MICROSOFT_365' },
      { name: 'provider', label: 'Provider' },
      { name: 'seats', label: 'Seats', type: 'number' },
      { name: 'cost', label: 'Cost', type: 'number' },
      { name: 'renewalDate', label: 'Renewal date', type: 'date' },
      { name: 'reminderDaysBefore', label: 'Remind (days before)', type: 'number', default: 30 },
    ],
  },

  maintenance: {
    endpoint: 'maintenance', title: 'Preventive Maintenance', createLabel: 'Schedule Maintenance',
    subtitle: 'Schedule recurring maintenance, track completion, and get automated reminders.',
    columns: [
      { field: 'title', headerName: 'Task', flex: 1, minWidth: 200 },
      chipCol('frequency', 'Frequency', { width: 140 }),
      dateCol('scheduledDate', 'Scheduled'),
      dateCol('nextDueDate', 'Next due'),
      chipCol('status', 'Status'),
    ],
    formFields: [
      { name: 'title', label: 'Title', required: true, full: true },
      { name: 'description', label: 'Description', full: true, multiline: true },
      { name: 'frequency', label: 'Frequency', options: ['ONE_TIME', 'DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL'], default: 'MONTHLY' },
      { name: 'scheduledDate', label: 'Scheduled date', type: 'date', required: true },
    ],
  },

  inventory: {
    endpoint: 'inventory', title: 'Inventory', createLabel: 'New Item',
    subtitle: 'ICT consumables and spare parts with stock levels and low-stock alerts.',
    columns: [
      { field: 'sku', headerName: 'SKU', width: 150 },
      nameCol(),
      { field: 'category', headerName: 'Category', width: 140 },
      { field: 'quantity', headerName: 'Qty', width: 90, type: 'number' },
      { field: 'reorderLevel', headerName: 'Reorder at', width: 110, type: 'number' },
    ],
    formFields: [
      { name: 'sku', label: 'SKU', required: true },
      { name: 'name', label: 'Name', required: true },
      { name: 'category', label: 'Category', options: ['CONSUMABLE', 'SPARE_PART', 'ACCESSORY'], default: 'CONSUMABLE' },
      { name: 'quantity', label: 'Quantity', type: 'number', default: 0 },
      { name: 'reorderLevel', label: 'Reorder level', type: 'number', default: 5 },
      { name: 'unitCost', label: 'Unit cost', type: 'number' },
    ],
  },

  assetCategories: {
    endpoint: 'asset-categories', title: 'Asset Categories', createLabel: 'New Category',
    subtitle: 'Furniture and equipment types — Chair, Cabinet, Table, Office Pool, Electronics, and more. Used to group and filter assets.',
    columns: [
      nameCol(),
      { field: 'icon', headerName: 'Icon key', width: 160, valueGetter: (v) => v || '—' },
      { field: '_count', headerName: 'Assets', width: 100, valueGetter: (v) => v?.assets ?? 0 },
    ],
    formFields: [
      { name: 'name', label: 'Category name', required: true, full: true },
      { name: 'icon', label: 'Icon key (optional, e.g. chair)', full: true },
    ],
  },

  companies: {
    endpoint: 'companies', title: 'Companies', createLabel: 'New Company', logoUpload: true,
    subtitle: 'The group companies. Assets and users are tagged to a company; the public asset page shows "Property of {company}".',
    columns: [
      { field: 'logo', headerName: 'Logo', width: 100, sortable: false, filterable: false, renderCell: (p) => <LogoCell row={p.row} /> },
      nameCol(),
      { field: 'shortName', headerName: 'Short name', width: 140 },
      { field: 'code', headerName: 'Code', width: 120 },
      { field: '_count', headerName: 'Users', width: 90, valueGetter: (v) => v?.users ?? 0 },
      { field: '_countAssets', headerName: 'Assets', width: 90, valueGetter: (_v, row) => row?._count?.assets ?? 0 },
    ],
    formFields: [
      { name: 'name', label: 'Company name', required: true, full: true },
      { name: 'shortName', label: 'Short name (e.g. SCG)' },
      { name: 'code', label: 'Code' },
    ],
  },

  vendors: {
    endpoint: 'vendors', title: 'Vendors', createLabel: 'New Vendor',
    subtitle: 'ICT suppliers: contacts, contracts and service agreements',
    ict: true, icon: StorefrontIcon,
    columns: [
      nameCol(),
      { field: 'category', headerName: 'Category', width: 150 },
      { field: 'email', headerName: 'Email', flex: 1, minWidth: 180 },
      { field: 'phone', headerName: 'Phone', width: 150 },
    ],
    formFields: [
      { name: 'name', label: 'Name', required: true, full: true },
      { name: 'category', label: 'Category' },
      { name: 'email', label: 'Email' },
      { name: 'phone', label: 'Phone' },
      { name: 'website', label: 'Website', full: true },
    ],
  },

  printers: {
    endpoint: 'printers', title: 'Printer & Toner', createLabel: 'New Printer',
    subtitle: 'Track printer models, toner installations, expected yield, and depletion estimates.',
    columns: [
      { field: 'modelName', headerName: 'Model', flex: 1, minWidth: 200 },
      { field: 'monthlyDutyCycle', headerName: 'Duty cycle', width: 140, type: 'number' },
      { field: 'toners', headerName: 'Toners', width: 110, valueGetter: (v) => v?.length ?? 0 },
    ],
    formFields: [],
  },

  knowledge: {
    endpoint: 'knowledge', title: 'Knowledge Base', createLabel: 'New Article',
    subtitle: 'Searchable solutions and troubleshooting guides organized by category and tags.',
    columns: [
      { field: 'title', headerName: 'Title', flex: 1, minWidth: 240 },
      { field: 'category', headerName: 'Category', width: 160 },
      { field: 'views', headerName: 'Views', width: 100, type: 'number' },
      dateCol('updatedAt', 'Updated'),
    ],
    formFields: [
      { name: 'title', label: 'Title', required: true, full: true },
      { name: 'slug', label: 'Slug', required: true },
      { name: 'category', label: 'Category', required: true },
      { name: 'body', label: 'Body', full: true, multiline: true, required: true },
    ],
  },

  projects: {
    endpoint: 'projects', title: 'ICT Projects', createLabel: 'New Project',
    subtitle: 'Tasks, milestones, deadlines, and progress tracking for ICT initiatives.',
    columns: [
      nameCol(),
      { field: 'code', headerName: 'Code', width: 130 },
      chipCol('status', 'Status'),
      { field: 'progress', headerName: 'Progress', width: 120, valueFormatter: (v) => `${v ?? 0}%` },
      dateCol('endDate', 'Deadline'),
    ],
    formFields: [
      { name: 'name', label: 'Name', required: true, full: true },
      { name: 'code', label: 'Code' },
      { name: 'status', label: 'Status', options: ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED'], default: 'PLANNING' },
      { name: 'startDate', label: 'Start date', type: 'date' },
      { name: 'endDate', label: 'Deadline', type: 'date' },
    ],
  },

  audits: {
    endpoint: 'audits', title: 'Audit & Compliance', createLabel: 'New Audit', command: true, kicker: 'Governance',
    subtitle: 'Asset audits, warranty audits, license compliance checks, and security reviews.',
    columns: [
      { field: 'title', headerName: 'Title', flex: 1, minWidth: 220 },
      chipCol('type', 'Type', { width: 180 }),
      chipCol('result', 'Result', { width: 140 }),
      dateCol('conductedAt', 'Conducted'),
    ],
    formFields: [
      { name: 'title', label: 'Title', required: true, full: true },
      { name: 'type', label: 'Type', options: ['ASSET_AUDIT', 'WARRANTY_AUDIT', 'LICENSE_COMPLIANCE', 'SECURITY_REVIEW'], default: 'ASSET_AUDIT' },
      { name: 'scope', label: 'Scope', full: true },
      { name: 'findings', label: 'Findings', full: true, multiline: true },
    ],
  },

  users: {
    endpoint: 'users', title: 'Users', createLabel: null,
    subtitle: 'Manage accounts, roles, and department assignments.',
    columns: [
      { field: 'firstName', headerName: 'First name', width: 140 },
      { field: 'lastName', headerName: 'Last name', width: 140 },
      { field: 'email', headerName: 'Email', flex: 1, minWidth: 200 },
      chipCol('role', 'Role', { width: 170 }),
      { field: 'department', headerName: 'Department', width: 150, valueGetter: (v) => v?.name || '—' },
    ],
    formFields: [],
  },

  activity: {
    endpoint: 'activity', title: 'Activity Log', createLabel: null,
    subtitle: 'Full audit trail of create, update, and delete actions across the system.',
    columns: [
      { field: 'createdAt', headerName: 'When', width: 180, valueFormatter: (v) => new Date(v).toLocaleString() },
      { field: 'user', headerName: 'User', width: 180, valueGetter: (v) => (v ? `${v.firstName} ${v.lastName}` : 'System') },
      chipCol('action', 'Action', { width: 120 }),
      { field: 'entity', headerName: 'Entity', width: 160 },
      { field: 'entityId', headerName: 'Entity ID', flex: 1, minWidth: 160 },
    ],
    formFields: [],
  },
};
