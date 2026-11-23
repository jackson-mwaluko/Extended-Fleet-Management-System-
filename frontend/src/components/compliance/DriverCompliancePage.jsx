/*
 * Compliance → Drivers → one driver: "Driver Details – Compliance".
 *
 * Top: who the driver is (photo or the fleet avatar, ID, phone, email,
 * coordinator, type, date joined) beside the compliance score. Then tabs: an
 * overview (their details, documents, what needs attention, quick actions, the
 * truck and trailer they run), their documents, when those expire, the
 * history, the full compliance of the truck they drive and of the trailer on
 * it, and whether the three together could go on a local or a transit trip.
 *
 * Reads GET /fleet/compliance/assets/DRIVER/:id (documents, history, profile,
 * links to the truck, trailer and coordinator, and the trip readiness), then
 * the truck's and the trailer's own records. Changing a document goes through
 * the Compliance page's dialogs, handed in as callbacks.
 */
import { useEffect, useState } from 'react';
import { Alert, Box, Button, ButtonBase, IconButton, Skeleton, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import MailIcon from '@mui/icons-material/MailOutline';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import WorkIcon from '@mui/icons-material/WorkOutline';
import EventIcon from '@mui/icons-material/EventOutlined';
import PublicIcon from '@mui/icons-material/PublicOutlined';
import CakeIcon from '@mui/icons-material/CakeOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import SteeringIcon from '@mui/icons-material/AirlineSeatReclineNormalOutlined';
import CardIcon from '@mui/icons-material/CreditCardOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import DashboardIcon from '@mui/icons-material/SpaceDashboardOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUserOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import BoltIcon from '@mui/icons-material/BoltOutlined';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import FolderIcon from '@mui/icons-material/FolderOpenOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import BarChartIcon from '@mui/icons-material/BarChartOutlined';
import ChevronIcon from '@mui/icons-material/ChevronRight';
import CheckIcon from '@mui/icons-material/CheckCircle';
import { api } from '../../api/client.js';
import ComplianceDocumentFiles from './ComplianceDocumentFiles.jsx';
import DriverDocumentsCard from '../fleet/DriverDocumentsCard.jsx';
import { Glass } from '../dashboard/commandUi.jsx';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../dashboard/TruckPicture.jsx';
import { DRIVER_AVATAR } from './TruckComplianceBoard.jsx';
import RigReadiness from './RigReadiness.jsx';
import {
  AlertsList, DocumentsTable, OVERALL, Pill, RecentlyUpdated, ScoreCard, Timeline, Title, complianceAlerts,
} from './TruckCompliancePage.jsx';

const DAY = 864e5;
const fmt = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

/** Whole years between a date and now — an age, or years since a licence was issued. */
export function yearsSince(value, now = Date.now()) {
  if (!value) return null;
  const then = new Date(value);
  if (Number.isNaN(then.getTime())) return null;
  return Math.max(0, Math.floor((now - then.getTime()) / (365.25 * DAY)));
}

/** The facts about a driver worth a line each, missing ones shown as a dash. */
export function driverFacts(profile = {}, items = []) {
  const age = yearsSince(profile.dateOfBirth);
  const experience = yearsSince(profile.licenceIssue);
  const medical = items.find((i) => i.typeCode === 'MEDICAL');
  return [
    { key: 'nationality', icon: PublicIcon, label: 'Nationality', value: profile.nationality || '—' },
    { key: 'dob', icon: CakeIcon, label: 'Date of Birth', value: profile.dateOfBirth ? `${fmt(profile.dateOfBirth)}${age != null ? ` (${age} yrs)` : ''}` : '—' },
    { key: 'nida', icon: BadgeIcon, label: 'ID / NIDA', value: profile.nationalId || '—' },
    { key: 'licence', icon: CardIcon, label: 'Licence', value: [profile.licenceNumber, profile.licenceClass && `Class ${profile.licenceClass}`].filter(Boolean).join(' · ') || '—' },
    { key: 'experience', icon: SteeringIcon, label: 'Experience', value: experience != null ? `${experience} year${experience === 1 ? '' : 's'}` : '—' },
    { key: 'medical', icon: VerifiedUserIcon, label: 'Medical Status', value: !medical || medical.status === 'NOT_RECORDED' || medical.status === 'MISSING' ? 'Not on record' : medical.status === 'EXPIRED' ? 'Expired' : 'Fit' },
  ];
}

/** When the driver's documents were last verified, and whether all of them are. */
export function verificationSummary(items = []) {
  const docs = items.map((i) => i.document).filter(Boolean);
  const dates = docs.map((d) => d.verifiedAt).filter(Boolean).map((d) => new Date(d).getTime());
  const unverified = docs.filter((d) => d.verificationStatus && d.verificationStatus !== 'VERIFIED').length;
  return { last: dates.length ? new Date(Math.max(...dates)) : null, status: !docs.length ? 'NONE' : unverified ? 'PENDING' : 'VERIFIED', unverified };
}

const TABS = [
  { key: 'overview', label: 'Overview', icon: DashboardIcon },
  { key: 'documents', label: 'Documents', icon: DescriptionIcon },
  { key: 'timeline', label: 'Expiry Timeline', icon: TimelineIcon },
  { key: 'history', label: 'History & Activities', icon: HistoryIcon },
  { key: 'truck', label: 'Truck', icon: LocalShippingIcon },
  { key: 'trailer', label: 'Trailer', icon: RvHookupIcon },
  { key: 'readiness', label: 'Trip Readiness', icon: VerifiedUserIcon },
];

function Fact({ icon: Icon, label, value }) {
  return (
    <Stack direction="row" spacing={1.2} alignItems="center" sx={{ minWidth: 0 }}>
      <Box sx={{ width: 36, height: 36, borderRadius: 2.25, display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}>
        <Icon sx={{ fontSize: 19 }} />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{label}</Typography>
        <Typography sx={{ fontSize: 14, fontWeight: 750 }} noWrap title={value}>{value}</Typography>
      </Box>
    </Stack>
  );
}

/** The truck or trailer the driver runs, as a card that opens its tab. */
function RigTile({ picture, kind, link, detail, onOpen }) {
  if (!link) {
    return (
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.5, borderRadius: 3, border: '2px dashed', borderColor: 'divider', color: 'text.secondary' }}>
        {kind === 'Truck' ? <LocalShippingIcon /> : <RvHookupIcon />}
        <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{kind === 'Truck' ? 'No truck assigned' : 'No trailer hooked'}</Typography>
      </Stack>
    );
  }
  return (
    <ButtonBase onClick={onOpen} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 1.25, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8), textAlign: 'left', width: '100%', transition: 'border-color .15s ease, transform .15s ease', '&:hover': { borderColor: 'primary.main', transform: 'translateY(-1px)' } }}>
      <Box component="img" src={picture} alt="" aria-hidden sx={{ width: 108, height: 44, objectFit: 'contain', flexShrink: 0 }} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'text.secondary' }}>{kind}</Typography>
        <Typography sx={{ fontSize: 16, fontWeight: 900 }} noWrap>{link.registrationNumber}</Typography>
      </Box>
      {detail ? <Pill status={detail.overallStatus} map={OVERALL} /> : <Skeleton width={70} />}
      <ChevronIcon sx={{ color: 'text.disabled' }} />
    </ButtonBase>
  );
}

/** A truck's or trailer's full compliance inside the driver's page. */
function AssetCompliance({ kind, link, detail, onRenew, onAdd, onManage, onOpenPage }) {
  if (!link) return <Alert severity="info" sx={{ borderRadius: 3 }}>{kind === 'truck' ? 'This driver has no truck assigned right now.' : 'No trailer is hooked to the driver’s truck right now.'}</Alert>;
  if (!detail) return <Skeleton variant="rounded" height={320} />;
  const ownerType = kind === 'truck' ? 'VEHICLE' : 'TRAILER';
  const renew = onRenew ? (doc) => onRenew(ownerType, link.id, doc) : null;
  const add = onAdd ? (code) => onAdd(ownerType, link.id, code) : null;
  return (
    <>
      <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2.2fr) minmax(320px, 1fr)' } }}>
        <Glass sx={{ p: 2.2 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
            <Box component="img" src={kind === 'truck' ? TRACTOR_PICTURE : TRAILER_PICTURE} alt={`${kind === 'truck' ? 'Truck' : 'Trailer'} ${link.registrationNumber}`} sx={{ width: 150, height: 56, objectFit: 'contain' }} />
            <Box sx={{ px: 2, py: 0.5, borderRadius: 3, border: '2px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.3), fontSize: 22, fontWeight: 900 }}>{link.registrationNumber}</Box>
            <Pill status={detail.overallStatus} map={OVERALL} />
            <Box sx={{ flex: 1 }} />
            {onOpenPage && <Button size="small" onClick={() => onOpenPage(ownerType, link.id)} sx={{ textTransform: 'none', fontWeight: 700 }}>Open {kind} page →</Button>}
            {onManage && <Button size="small" variant="outlined" onClick={() => onManage(ownerType, link.id)} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}>Manage Documents</Button>}
          </Stack>
          <DocumentsTable items={detail.items} onRenew={renew} onAdd={add} />
        </Glass>
        <ScoreCard detail={detail} subject={kind} />
      </Box>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
        <Glass sx={{ p: 2.2 }}><Title>Expiry Timeline</Title><Timeline items={detail.items} /></Glass>
        <Glass sx={{ p: 2.2 }}><Title>Alerts & Actions</Title><AlertsList items={detail.items} subject={link.registrationNumber} onRenew={renew} onAdd={add} /></Glass>
      </Box>
    </>
  );
}

/**
 * @param driverId   the driver
 * @param version    changes whenever the Compliance page reloads (after a save), so this re-reads
 * @param onBack     back to the drivers list
 * @param onManage   (ownerType, id) → the record's document dialog
 * @param onRenew    (ownerType, id, document) → renew it
 * @param onAdd      (ownerType, id, typeCode?) → add a document
 * @param onOpenPage (ownerType, id) → a truck's or trailer's own compliance page
 * @param onOpenProfile (driverId) → the driver's fleet profile, where details are edited
 */
export default function DriverCompliancePage({ driverId, version, canManage, onBack, onManage, onRenew, onAdd, onOpenPage, onOpenProfile }) {
  const [reread, setReread] = useState(0);
  const [data, setData] = useState(null);
  const [truck, setTruck] = useState(null);
  const [trailer, setTrailer] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('overview');

  useEffect(() => {
    let live = true;
    setError('');
    api.get(`/fleet/compliance/assets/DRIVER/${driverId}`)
      .then((r) => {
        if (!live) return;
        const d = r.data?.data;
        setData(d);
        const load = (type, id, set) => {
          if (!id) { set(null); return; }
          api.get(`/fleet/compliance/assets/${type}/${id}`, { _silent: true }).then((x) => { if (live) set(x.data?.data || null); }).catch(() => { if (live) set(null); });
        };
        load('VEHICLE', d?.links?.truck?.id, setTruck);
        load('TRAILER', d?.links?.trailer?.id, setTrailer);
      })
      .catch((e) => { if (live) setError(e?.response?.data?.message || 'Could not load this driver'); });
    return () => { live = false; };
  }, [driverId, version, reread]);

  if (error) return <Alert severity="error" action={<Button color="inherit" onClick={onBack}>Back to drivers</Button>}>{error}</Alert>;
  if (!data) return <Stack spacing={2}><Skeleton variant="rounded" height={190} /><Skeleton variant="rounded" height={56} /><Skeleton variant="rounded" height={320} /></Stack>;

  const profile = data.profile || {};
  const links = data.links || {};
  const items = data.items || [];
  const name = profile.name || data.asset?.name || 'Driver';
  const renew = canManage ? (doc) => onRenew?.('DRIVER', driverId, doc) : null;
  const add = canManage ? (code) => onAdd?.('DRIVER', driverId, code) : null;
  const alerts = complianceAlerts(items);
  const verification = verificationSummary(items);
  const facts = driverFacts(profile, items);
  const recorded = items.filter((i) => i.document).length;

  const header = [
    [PhoneIcon, profile.phone || '—'],
    [MailIcon, profile.email || '—'],
  ];
  const meta = [
    [SupportAgentIcon, 'Transport Coordinator', links.coordinator?.name || '—'],
    [WorkIcon, 'Driver Type', profile.category ? pretty(profile.category) : '—'],
    [EventIcon, 'Date Joined', fmt(profile.joinedAt)],
  ];

  return (
    <Box>
      {/* ── Who the driver is, and their score ───────────────────────── */}
      <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2.2fr) minmax(320px, 1fr)' } }}>
        <Glass sx={{ p: 2.25 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.25} alignItems={{ xs: 'flex-start', sm: 'center' }}>
            <Stack direction="row" spacing={1.5} alignItems="flex-start">
              <IconButton aria-label="Back to drivers" onClick={onBack} sx={{ border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}><ArrowBackIcon /></IconButton>
              <Box
                component="img" src={profile.photoUrl || DRIVER_AVATAR} alt={`Driver ${name}`}
                sx={{ width: 148, height: 148, borderRadius: profile.photoUrl ? 4 : '50%', objectFit: 'cover', flexShrink: 0, boxShadow: (t) => `0 14px 30px -18px ${alpha(t.palette.common.black, 0.6)}` }}
              />
            </Stack>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography component="h1" sx={{ fontSize: { xs: 22, md: 26 }, fontWeight: 900, letterSpacing: '-0.02em' }}>{name}</Typography>
                <Pill status={data.overallStatus} map={OVERALL} />
              </Stack>
              <Typography sx={{ fontSize: 14.5, color: 'text.secondary', mt: 0.25 }}>
                Driver ID: <Box component="b" sx={{ color: 'text.primary' }}>{profile.employeeNumber || '—'}</Box>
                {profile.external && <Box component="span" sx={{ ml: 1, px: 0.8, py: 0.1, borderRadius: 1, fontSize: 11.5, fontWeight: 800, color: 'info.dark', bgcolor: (t) => alpha(t.palette.info.main, 0.12) }}>External driver</Box>}
              </Typography>
              <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mt: 1.25 }}>
                {header.map(([Icon, value], i) => (
                  <Stack key={i} direction="row" spacing={0.9} alignItems="center"><Icon sx={{ fontSize: 19, color: 'primary.main' }} /><Typography sx={{ fontSize: 14 }}>{value}</Typography></Stack>
                ))}
              </Stack>
              <Box sx={{ display: 'grid', gap: 1.5, mt: 1.75, pt: 1.5, borderTop: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 1fr))' } }}>
                {meta.map(([Icon, label, value]) => <Fact key={label} icon={Icon} label={label} value={value} />)}
              </Box>
            </Box>
          </Stack>
        </Glass>
        <ScoreCard detail={data} subject="driver" />
      </Box>

      {/* ── Tabs ── */}
      <Stack direction="row" spacing={1} sx={{ mb: 2, overflowX: 'auto', pb: 0.5 }}>
        {TABS.map(({ key, label, icon: Icon }) => {
          const active = tab === key;
          const text = key === 'documents' ? `${label} (${recorded})`
            : key === 'truck' ? `Truck${links.truck ? ` · ${links.truck.registrationNumber}` : ''}`
              : key === 'trailer' ? `Trailer${links.trailer ? ` · ${links.trailer.registrationNumber}` : ''}` : label;
          return (
            <ButtonBase
              key={key} onClick={() => setTab(key)} aria-pressed={active}
              sx={{
                flexShrink: 0, px: 1.8, py: 1, borderRadius: 2.5, gap: 0.8, fontSize: 14, fontWeight: 700,
                color: active ? '#fff' : 'text.primary', bgcolor: active ? 'primary.main' : 'background.paper',
                border: '1px solid', borderColor: active ? 'primary.main' : 'divider',
              }}
            >
              <Icon sx={{ fontSize: 19 }} />{text}
            </ButtonBase>
          );
        })}
      </Stack>

      {tab === 'overview' && (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2.4fr) minmax(300px, 1fr)' }, alignItems: 'start' }}>
          <Stack spacing={2} sx={{ minWidth: 0 }}>
            <Glass sx={{ p: 2.2 }}>
              <Title><Stack direction="row" spacing={1} alignItems="center" component="span"><InfoIcon sx={{ color: 'primary.main' }} /><span>Driver Information</span></Stack></Title>
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))' } }}>
                {facts.map((f) => <Fact key={f.key} icon={f.icon} label={f.label} value={f.value} />)}
              </Box>
            </Glass>
            <Glass sx={{ p: 2.2 }}>
              <Title action={canManage && <Button size="small" variant="outlined" onClick={() => onManage?.('DRIVER', driverId)} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}>Manage Documents</Button>}>
                <Stack direction="row" spacing={1} alignItems="center" component="span"><DescriptionIcon sx={{ color: 'primary.main' }} /><span>Compliance Documents</span></Stack>
              </Title>
              <DocumentsTable items={items} onRenew={renew} onAdd={add} />
            </Glass>
            <Glass sx={{ p: 2.2 }}>
              <Title action={<Button size="small" onClick={() => setTab('readiness')} sx={{ textTransform: 'none', fontWeight: 700 }}>Trip readiness →</Button>}>
                <Stack direction="row" spacing={1} alignItems="center" component="span"><LocalShippingIcon sx={{ color: 'primary.main' }} /><span>Truck & Trailer</span></Stack>
              </Title>
              <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
                <RigTile picture={TRACTOR_PICTURE} kind="Truck" link={links.truck} detail={truck} onOpen={() => setTab('truck')} />
                <RigTile picture={TRAILER_PICTURE} kind="Trailer" link={links.trailer} detail={trailer} onOpen={() => setTab('trailer')} />
              </Box>
            </Glass>
          </Stack>

          <Stack spacing={2}>
            {/* What needs doing */}
            {alerts.length > 0 ? (
              <ButtonBase onClick={() => setTab('documents')} sx={{ display: 'block', textAlign: 'left', p: 2, borderRadius: 4, border: '1px solid', borderColor: (t) => alpha(t.palette.warning.main, 0.4), bgcolor: (t) => alpha(t.palette.warning.main, 0.08) }}>
                <Stack direction="row" spacing={1.25} alignItems="flex-start">
                  <WarningIcon sx={{ color: 'warning.main', mt: 0.2 }} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 850, fontSize: 16, color: 'warning.dark' }}>Attention Required</Typography>
                    <Typography sx={{ fontSize: 13, mb: 0.5 }}>{alerts.length} document{alerts.length === 1 ? ' needs' : 's need'} action.</Typography>
                    {alerts.slice(0, 3).map((a) => (
                      <Typography key={a.key} sx={{ fontSize: 12.5, fontWeight: 700 }}>• {a.message}</Typography>
                    ))}
                  </Box>
                  <ChevronIcon sx={{ color: 'text.secondary' }} />
                </Stack>
              </ButtonBase>
            ) : (
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 2, borderRadius: 4, bgcolor: (t) => alpha(t.palette.success.main, 0.08), border: '1px solid', borderColor: (t) => alpha(t.palette.success.main, 0.3) }}>
                <CheckIcon sx={{ color: 'success.main' }} />
                <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>Nothing needs attention on this driver&apos;s documents.</Typography>
              </Stack>
            )}

            {/* Quick actions — only those the system can do */}
            <Glass sx={{ p: 2.2 }}>
              <Title><Stack direction="row" spacing={1} alignItems="center" component="span"><BoltIcon sx={{ color: 'primary.main' }} /><span>Quick Actions</span></Stack></Title>
              <Stack spacing={1}>
                {canManage && <Button variant="contained" disableElevation startIcon={<UploadIcon />} onClick={() => onAdd?.('DRIVER', driverId)} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: 2.5 }}>Upload Document</Button>}
                {canManage && <Button variant="outlined" startIcon={<FolderIcon />} onClick={() => onManage?.('DRIVER', driverId)} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: 2.5 }}>Manage Documents</Button>}
                {onOpenProfile && <Button variant="outlined" startIcon={<PersonIcon />} onClick={() => onOpenProfile(driverId)} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: 2.5 }}>Open Driver Profile</Button>}
                <Button variant="outlined" startIcon={<VerifiedUserIcon />} onClick={() => setTab('readiness')} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: 2.5 }}>Check Trip Readiness</Button>
              </Stack>
            </Glass>

            {/* Summary */}
            <Glass sx={{ p: 2.2 }}>
              <Title><Stack direction="row" spacing={1} alignItems="center" component="span"><BarChartIcon sx={{ color: 'primary.main' }} /><span>Compliance Summary</span></Stack></Title>
              {[
                ['Last Verification', verification.last ? fmt(verification.last) : '—'],
                ['Next Renewal', fmt(data.nextExpiryDate)],
                ['Documents on Record', `${recorded} of ${items.length}`],
              ].map(([label, value]) => (
                <Stack key={label} direction="row" justifyContent="space-between" sx={{ py: 0.75 }}>
                  <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>{label}</Typography>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>{value}</Typography>
                </Stack>
              ))}
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ py: 0.75 }}>
                <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>Verification Status</Typography>
                <Pill
                  status={verification.status}
                  map={{ VERIFIED: { label: 'Verified', tone: 'success' }, PENDING: { label: `${verification.unverified} awaiting`, tone: 'warning' }, NONE: { label: 'Nothing to verify', tone: 'info' } }}
                />
              </Stack>
            </Glass>
          </Stack>
        </Box>
      )}

      {tab === 'documents' && (
        <Glass sx={{ p: 2.2 }}>
          <Title action={canManage && <Button size="small" variant="outlined" onClick={() => onManage?.('DRIVER', driverId)} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}>Manage Documents</Button>}>Documents</Title>
          <ComplianceDocumentFiles
            items={items} history={data.history || []} subject={name} onRenew={renew} onAdd={add} canUpload={!!canManage} onChanged={() => setReread((n) => n + 1)}
            top={<DriverDocumentsCard driverId={driverId} driverName={name} />}
          />
          <Box sx={{ mt: 2.5 }}><Title>All documents in a table</Title><DocumentsTable items={items} onRenew={renew} onAdd={add} /></Box>
          <Box sx={{ mt: 2 }}><Title>Alerts & Actions</Title><AlertsList items={items} subject={name} onRenew={renew} onAdd={add} /></Box>
        </Glass>
      )}

      {tab === 'timeline' && (
        <Glass sx={{ p: 2.2 }}>
          <Title>Expiry Timeline <Box component="span" sx={{ fontWeight: 600, fontSize: 13, color: 'text.secondary' }}>(all documents)</Box></Title>
          <Timeline items={items} days={3650} />
        </Glass>
      )}

      {tab === 'history' && (
        <Glass sx={{ p: 2.2 }}>
          <Title>History & Activities</Title>
          <RecentlyUpdated history={data.history} limit={200} />
        </Glass>
      )}

      {tab === 'truck' && <AssetCompliance kind="truck" link={links.truck} detail={truck} onRenew={canManage ? onRenew : null} onAdd={canManage ? onAdd : null} onManage={canManage ? onManage : null} onOpenPage={onOpenPage} />}
      {tab === 'trailer' && <AssetCompliance kind="trailer" link={links.trailer} detail={trailer} onRenew={canManage ? onRenew : null} onAdd={canManage ? onAdd : null} onManage={canManage ? onManage : null} onOpenPage={onOpenPage} />}

      {tab === 'readiness' && (
        <RigReadiness
          readiness={data.readiness || null}
          driver={{ id: driverId, reg: name, detail: data }}
          truck={{ id: links.truck?.id, reg: links.truck?.registrationNumber, detail: truck }}
          trailer={{ id: links.trailer?.id, reg: links.trailer?.registrationNumber, detail: trailer }}
          onRenew={canManage ? (type, id, doc) => onRenew?.(type, id, doc) : null}
          onAdd={canManage ? (type, id, code) => onAdd?.(type, id, code) : null}
        />
      )}
    </Box>
  );
}
