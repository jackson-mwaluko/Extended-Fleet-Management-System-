import { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  Box, Container, Card, CardContent, Grid, Typography, Stack, Button, Chip, Avatar, Divider, Skeleton, DialogContent, TextField, MenuItem, IconButton, Alert, Tooltip,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import QrCode2Icon from '@mui/icons-material/QrCode2';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import LockIcon from '@mui/icons-material/LockOutlined';
import LoginIcon from '@mui/icons-material/LoginOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import DevicesOtherIcon from '@mui/icons-material/DevicesOther';
import { svgFor } from '../assets/categoryIcons.js';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import ShieldIcon from '@mui/icons-material/GppGoodOutlined';
import EmailIcon from '@mui/icons-material/EmailOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import PersonOffIcon from '@mui/icons-material/PersonOffOutlined';
import LogoutIcon from '@mui/icons-material/LogoutOutlined';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

const STATUS_COLOR = { IN_STOCK: 'info', ASSIGNED: 'success', IN_REPAIR: 'warning', RETIRED: 'default', DISPOSED: 'default' };
const label = (s) => (s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : '—');
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default function PublicAsset() {
  const { code } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const { toast } = useToast();

  const [asset, setAsset] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const qrRef = useRef(null);

  // action gating
  const [loginPrompt, setLoginPrompt] = useState(null); // { action, adminOnly }
  const [reportOpen, setReportOpen] = useState(false);
  const [report, setReport] = useState({ description: '', reporterName: '', reporterContact: '', priority: 'MEDIUM' });
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const { data } = await api.get(`/public/assets/${encodeURIComponent(code)}`, { _silent: true });
      setAsset(data.data);
    } catch (e) {
      setError(e.response?.data?.message || 'This asset could not be found.');
    } finally {
      setLoading(false);
    }
  }, [code]);
  useEffect(() => { load(); }, [load]);

  // If the user just returned from login (with a pending action stashed in
  // navigation state), resume it once the asset has loaded and we're signed in.
  const resumedRef = useRef(false);
  useEffect(() => {
    const resume = location.state?.resume;
    if (resume && user && asset && !resumedRef.current) {
      resumedRef.current = true;
      // Clear the state so a refresh doesn't re-trigger it.
      navigate(location.pathname + location.search, { replace: true, state: {} });
      setTimeout(() => gate(resume.action, resume.adminOnly), 250);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, asset, location.state]);

  // Render the QR (loads the tiny qrcode lib from CDN once).
  useEffect(() => {
    if (!asset || !qrRef.current) return;
    const publicUrl = window.location.href;
    const draw = () => {
      if (!window.QRCode || !qrRef.current) return;
      qrRef.current.innerHTML = '';
      // eslint-disable-next-line no-new
      new window.QRCode(qrRef.current, {
        text: publicUrl, width: 176, height: 176,
        colorDark: '#0b2b4a', colorLight: '#ffffff',
        correctLevel: window.QRCode.CorrectLevel.H,
      });
    };
    if (window.QRCode) { draw(); return; }
    const existing = document.getElementById('qrcode-cdn');
    if (existing) { existing.addEventListener('load', draw); return; }
    const s = document.createElement('script');
    s.id = 'qrcode-cdn';
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
    s.onload = draw;
    document.body.appendChild(s);
  }, [asset]);

  // Any data-modifying action funnels through here. Signed in → do it;
  // otherwise show a login prompt that returns here and resumes the action.
  const gate = (action, adminOnly = false) => {
    if (!user) { setLoginPrompt({ action, adminOnly }); return; }
    if (adminOnly && !['ICT_ADMIN', 'SUPER_ADMIN'].includes(user.role)) {
      toast.error('Only ICT Administrators can do that. You are signed in as a staff user.');
      return;
    }
    runAction(action);
  };

  const runAction = (action) => {
    if (action === 'report') { setReportOpen(true); return; }
    if (action === 'transfer') { navigate('/assets', { state: { transferCode: asset?.code } }); return; }
    if (action === 'manage') { navigate(`/assets?q=${encodeURIComponent(asset?.code || '')}`); return; }
  };

  const goLogin = () => {
    // Return here after login; App reads this and resumes.
    const returnTo = window.location.pathname + window.location.search;
    navigate('/login', { state: { from: returnTo, resume: loginPrompt } });
  };

  const submitReport = async () => {
    if (report.description.trim().length < 5) { toast.error('Please describe the issue (a sentence is fine).'); return; }
    setSubmitting(true);
    try {
      const { data } = await api.post(`/public/assets/${encodeURIComponent(code)}/report`, report, { _silent: true });
      toast.success(`${data.message} (Ref ${data.data.issueNumber || data.data.reportNumber || data.data.ticketNo})`);
      setReportOpen(false);
      setReport({ description: '', reporterName: '', reporterContact: '', priority: 'MEDIUM' });
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not send your report.');
    } finally {
      setSubmitting(false);
    }
  };

  const printQR = () => {
    const inner = qrRef.current?.innerHTML || '';
    const w = window.open('', '_blank', 'width=420,height=560');
    if (!w) { toast.error('Allow pop-ups to print the QR label.'); return; }
    w.document.write(
      `<html><head><title>QR ${asset.code}</title><style>
      body{font-family:Segoe UI,Arial,sans-serif;text-align:center;padding:30px;color:#0b2b4a}
      .tag{border:2px solid #0b2b4a;border-radius:14px;padding:22px;display:inline-block}
      h2{margin:0 0 4px}.sub{color:#555;font-size:13px;margin-bottom:14px}
      .code{font-family:monospace;font-weight:700;letter-spacing:1px;margin-top:14px;font-size:16px}
      img,canvas{width:220px;height:220px}</style></head><body>
      <div class="tag"><h2>${escapeHtml(asset?.company?.name || 'Company asset')}</h2><div class="sub">ICT Asset Management</div>
      ${inner}<div class="code">${asset.code}</div>
      <div class="sub" style="margin-top:8px">${asset.name} · ${label(asset.type)}</div></div>
      <scr${''}ipt>window.onload=function(){setTimeout(function(){window.print()},300)}</scr${''}ipt>
      </body></html>`
    );
    w.document.close();
  };

  const isAdmin = user && ['ICT_ADMIN', 'SUPER_ADMIN'].includes(user.role);

  // Brand the whole public page with the asset's company colours (falling back
  // to the default blue when a company hasn't set any).
  const brand = {
    primary: asset?.company?.brandPrimary || '#0a4d8c',
    secondary: asset?.company?.brandSecondary || '#1565c0',
    accent: asset?.company?.brandAccent || '#2196f3',
  };
  const headerGradient = `linear-gradient(120deg, ${shadeHex(brand.primary, -0.28)}, ${brand.primary} 55%, ${brand.secondary})`;
  const tintBg = hexToRgba(brand.primary, 0.07);
  const tintBorder = hexToRgba(brand.primary, 0.18);

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#eef2f8' }}>
      {/* App bar */}
      <Box sx={{ background: headerGradient, color: '#fff', boxShadow: 3, position: 'sticky', top: 0, zIndex: 20 }}>
        <Container maxWidth="lg">
          <Stack direction="row" alignItems="center" spacing={2} sx={{ height: 64 }}>
            <Avatar variant="rounded" src={asset?.company?.logoUrl || undefined} sx={{ bgcolor: 'rgba(255,255,255,0.18)', border: '1px solid rgba(255,255,255,0.3)', fontWeight: 800, width: 42, height: 42, '& img': { objectFit: 'contain' } }}>
              {(asset?.company?.shortName || 'SCG').slice(0, 3).toUpperCase()}
            </Avatar>
            <Box sx={{ flex: 1 }}>
              <Typography fontWeight={800} lineHeight={1.1}>{asset?.company?.name || 'Company asset'}</Typography>
              <Typography variant="caption" sx={{ opacity: 0.85, letterSpacing: 0.5 }}>ICT ASSET MANAGEMENT</Typography>
            </Box>
            {user ? (
              <Stack direction="row" spacing={1} alignItems="center">
                <Chip
                  onClick={() => navigate('/')}
                  avatar={<Avatar src={user.avatarUrl || undefined} sx={{ bgcolor: '#fff', color: brand.primary }}>{(user.firstName?.[0] || '') + (user.lastName?.[0] || '')}</Avatar>}
                  label={`${user.firstName} ${user.lastName}`}
                  sx={{ bgcolor: 'rgba(255,255,255,0.16)', color: '#fff', fontWeight: 600, cursor: 'pointer' }}
                />
                <Tooltip title="Sign out">
                  <Button onClick={handleSignOut} startIcon={<LogoutIcon />} size="small" sx={{ color: '#fff', border: '1px solid rgba(255,255,255,0.35)' }}>
                    Sign out
                  </Button>
                </Tooltip>
              </Stack>
            ) : (
              <Button onClick={goLoginPlain} startIcon={<LoginIcon />} sx={{ color: '#fff', border: '1px solid rgba(255,255,255,0.35)' }}>Sign in</Button>
            )}
          </Stack>
        </Container>
      </Box>

      {/* Public scan banner */}
      {!user && (
        <Box sx={{ bgcolor: tintBg, borderBottom: `1px solid ${tintBorder}` }}>
          <Container maxWidth="lg">
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ py: 1.1, color: '#073763', fontSize: 13.5 }}>
              <QrCode2Icon fontSize="small" />
              <Typography variant="body2">You're viewing this asset via a public QR scan. Sign in to report issues, request transfers, or manage the asset.</Typography>
            </Stack>
          </Container>
        </Box>
      )}

      <Container maxWidth="lg" sx={{ py: 4 }}>
        {loading ? (
          <Grid container spacing={3}>
            <Grid item xs={12} md={8}><Skeleton variant="rounded" height={280} sx={{ mb: 3 }} /><Skeleton variant="rounded" height={220} /></Grid>
            <Grid item xs={12} md={4}><Skeleton variant="rounded" height={300} /></Grid>
          </Grid>
        ) : error ? (
          <Card sx={{ maxWidth: 460, mx: 'auto', mt: 6, textAlign: 'center' }}>
            <CardContent sx={{ py: 5 }}>
              <DevicesOtherIcon sx={{ fontSize: 56, color: 'text.disabled', mb: 1 }} />
              <Typography variant="h6" gutterBottom>Asset not found</Typography>
              <Typography color="text.secondary" sx={{ mb: 3 }}>{error}</Typography>
              <Button variant="contained" onClick={() => navigate('/')}>Go to MS</Button>
            </CardContent>
          </Card>
        ) : asset ? (
          <>
            {/* Title */}
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-end' }} spacing={2} sx={{ mb: 3 }}>
              <Box>
                <Typography variant="caption" color="text.secondary">Assets · {label(asset.type)} · {asset.code}</Typography>
                <Typography variant="h4" fontWeight={800} sx={{ letterSpacing: '-0.5px' }}>{asset.name}</Typography>
                <Typography color="text.secondary">Asset Code · <b>{asset.code}</b></Typography>
              </Box>
              <Stack direction="row" spacing={1}>
                <Chip color={STATUS_COLOR[asset.status] || 'default'} label={label(asset.status)} />
                {asset.condition && <Chip variant="outlined" color="primary" label={asset.condition} />}
              </Stack>
            </Stack>

            <Grid container spacing={3} alignItems="flex-start">
              {/* LEFT */}
              <Grid item xs={12} md={8}>
                <Stack spacing={3}>
                  {/* Hero */}
                  <Card>
                    <Box sx={{ height: 360, background: `linear-gradient(135deg, ${hexToRgba(brand.primary,0.06)}, ${hexToRgba(brand.secondary,0.12)})`, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', overflow: 'hidden' }}>
                      <Chip size="small" icon={<CheckCircleIcon />} label={label(asset.status)} sx={{ position: 'absolute', top: 14, left: 14, bgcolor: '#fff', zIndex: 2, fontWeight: 700 }} />
                      {asset.category && (
                        <Chip size="small" label={asset.category.name} sx={{ position: 'absolute', top: 14, right: 14, bgcolor: '#fff', zIndex: 2, fontWeight: 700 }} />
                      )}
                      {asset.imageUrl ? (
                        <>
                          {/* Blurred fill so the frame never looks empty around a contained photo */}
                          <Box aria-hidden component="img" src={asset.imageUrl.replace(/^\/api/, '/api')}
                            sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(28px) saturate(1.2)', transform: 'scale(1.15)', opacity: 0.5 }}
                            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                          <Box component="img" src={asset.imageUrl.replace(/^\/api/, '/api')} alt={asset.name}
                            sx={{ position: 'relative', maxWidth: '92%', maxHeight: '92%', width: 'auto', height: 'auto', objectFit: 'contain', zIndex: 1, filter: 'drop-shadow(0 8px 20px rgba(0,0,0,0.18))' }}
                            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                        </>
                      ) : (
                        <Box sx={{ width: 130, height: 130, color: brand.primary, opacity: 0.85 }} dangerouslySetInnerHTML={{ __html: svgFor(asset.category) }} />
                      )}
                    </Box>
                  </Card>

                  {/* Info */}
                  <Card>
                    <CardContent>
                      <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 2 }}>Asset Information</Typography>
                      <Grid container spacing={2}>
                        <Info label="Asset Name" value={asset.name} />
                        <Info label="Asset Code" value={asset.code} mono />
                        {asset.serialNumber && <Info label="Serial Number" value={asset.serialNumber} mono />}
                        <Info label="Category" value={asset.category?.name || label(asset.type)} />
                        <Info label="Model" value={asset.model || '—'} />
                        <Info label="Manufacturer" value={asset.manufacturer || '—'} />
                        <Info label="Location" value={asset.location || '—'} />
                        <Info label="Company" value={asset.company?.name || '—'} />
                        <Info label="In service since" value={fmtDate(asset.inServiceSince)} />
                        <Info label="Warranty ends" value={fmtDate(asset.warrantyEnd)} />
                      </Grid>
                    </CardContent>
                  </Card>

                  {/* Actions */}
                  <Card>
                    <CardContent>
                      <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 2 }}>Actions</Typography>
                      <Grid container spacing={1.5}>
                        <Act icon={<ReportProblemIcon />} label="Report Issue" color="error" onClick={() => gate('report')} />
                        <Act icon={<SwapHorizIcon />} label="Request Transfer" onClick={() => gate('transfer')} />
                        <Act icon={<BuildIcon />} label="Maintenance History" onClick={() => document.getElementById('tl')?.scrollIntoView({ behavior: 'smooth', block: 'center' })} />
                        <Act icon={<TimelineIcon />} label="Asset Timeline" onClick={() => document.getElementById('tl')?.scrollIntoView({ behavior: 'smooth', block: 'center' })} />
                        <Act icon={<PrintIcon />} label="Print QR Code" variant="contained" onClick={printQR} />
                        {isAdmin && <Act icon={<BuildIcon />} label="Manage in MS" onClick={() => gate('manage', true)} />}
                      </Grid>
                    </CardContent>
                  </Card>

                  {/* Timeline */}
                  <Card id="tl">
                    <CardContent>
                      <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 2 }}>Asset Timeline</Typography>
                      {asset.history.length === 0 ? (
                        <Typography color="text.secondary" variant="body2">No history recorded yet.</Typography>
                      ) : (
                        <Box sx={{ position: 'relative', pl: 1 }}>
                          {asset.history.map((h, i) => (
                            <Stack key={i} direction="row" spacing={2} sx={{ pb: i === asset.history.length - 1 ? 0 : 2.5, position: 'relative' }}>
                              <Box sx={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                <Box sx={{ width: 14, height: 14, borderRadius: '50%', bgcolor: 'success.main', mt: 0.5, zIndex: 1 }} />
                                {i !== asset.history.length - 1 && <Box sx={{ width: 2, flex: 1, bgcolor: 'divider', mt: 0.5 }} />}
                              </Box>
                              <Box>
                                <Typography variant="body2" fontWeight={600}>{label(h.action)}</Typography>
                                {h.details && <Typography variant="caption" color="text.secondary">{h.details}</Typography>}
                                <Typography variant="caption" color="text.secondary" display="block">{fmtDate(h.at)}</Typography>
                              </Box>
                            </Stack>
                          ))}
                        </Box>
                      )}
                    </CardContent>
                  </Card>
                </Stack>
              </Grid>

              {/* RIGHT */}
              <Grid item xs={12} md={4}>
                <Stack spacing={3}>
                  {/* QR */}
                  <Card>
                    <CardContent sx={{ textAlign: 'center' }}>
                      <Stack direction="row" spacing={1} alignItems="center" justifyContent="center" sx={{ mb: 2 }}>
                        <QrCode2Icon color="primary" /><Typography variant="subtitle1" fontWeight={700}>Asset QR Code</Typography>
                      </Stack>
                      <Box ref={qrRef} sx={{ width: 200, height: 200, mx: 'auto', p: 1.5, bgcolor: '#fff', border: '1px solid', borderColor: 'divider', borderRadius: 2, display: 'grid', placeItems: 'center', '& img, & canvas': { width: '100%', height: '100%' } }} />
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>Scan to view this asset</Typography>
                      <Typography sx={{ fontFamily: 'monospace', fontWeight: 700, color: '#073763', my: 1 }}>{asset.code}</Typography>
                      <Button fullWidth variant="contained" startIcon={<PrintIcon />} onClick={printQR}>Print QR Code</Button>
                    </CardContent>
                  </Card>

                  {/* Assigned */}
                  <Card>
                    <CardContent>
                      <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 2 }}>Assigned To</Typography>
                      {asset.assignedTo ? (
                        <>
                          <Stack direction="row" spacing={2} alignItems="center">
                            <Avatar src={asset.assignedTo.avatarUrl || undefined} sx={{ width: 60, height: 60, background: `linear-gradient(135deg, ${brand.primary}, ${brand.accent})`, fontSize: 22, fontWeight: 700 }}>
                              {asset.assignedTo.name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('')}
                            </Avatar>
                            <Box sx={{ minWidth: 0 }}>
                              <Typography fontWeight={700}>{asset.assignedTo.name}</Typography>
                              {asset.assignedTo.role && <Typography variant="body2" color="primary" fontWeight={600}>{asset.assignedTo.role}</Typography>}
                              {asset.assignedTo.department && <Typography variant="caption" color="text.secondary">{asset.assignedTo.department}</Typography>}
                            </Box>
                          </Stack>
                          <Divider sx={{ my: 2 }} />
                          <Stack spacing={1}>
                            {user ? (
                              <>
                                <MetaRow icon={<EmailIcon fontSize="small" />} text={asset.assignedTo.email || 'No email on file'} />
                                <MetaRow icon={<PhoneIcon fontSize="small" />} text={asset.assignedTo.phone || 'No phone number added'} />
                              </>
                            ) : (
                              <Alert severity="info" icon={<LockIcon fontSize="inherit" />}>Sign in to view custodian contact details.</Alert>
                            )}
                            <MetaRow icon={<PlaceIcon fontSize="small" />} text={asset.location || '—'} />
                            <MetaRow icon={<BusinessIcon fontSize="small" />} text={`Assigned ${fmtDate(asset.assignedTo.since)}${asset.assignedTo.handoverNo ? ` · ${asset.assignedTo.handoverNo}` : ''}`} />
                          </Stack>
                        </>
                      ) : (
                        <Stack spacing={1} alignItems="center" sx={{ py: 2, textAlign: 'center' }}>
                          <Avatar sx={{ bgcolor: 'action.hover', color: 'text.secondary', width: 52, height: 52 }}><PersonOffIcon /></Avatar>
                          <Typography variant="body2" fontWeight={600}>Not currently assigned</Typography>
                          <Typography variant="caption" color="text.secondary">This asset is in stock / unassigned — no custodian on record.</Typography>
                        </Stack>
                      )}
                    </CardContent>
                  </Card>

                  {/* Verified tag */}
                  <Card sx={{ bgcolor: brand.primary, color: '#fff' }}>
                    <CardContent>
                      <Stack direction="row" spacing={1.5} alignItems="center">
                        {asset.company?.logoUrl ? (
                          <Avatar src={asset.company.logoUrl} variant="rounded" sx={{ bgcolor: '#fff', width: 40, height: 40, '& img': { objectFit: 'contain' } }} />
                        ) : (
                          <ShieldIcon sx={{ color: '#7fd1a3' }} />
                        )}
                        <Box>
                          <Typography fontWeight={700} variant="body2">Verified asset</Typography>
                          <Typography variant="caption" sx={{ opacity: 0.85 }}>Property of {asset.company?.name || 'the company'}</Typography>
                        </Box>
                      </Stack>
                    </CardContent>
                  </Card>
                </Stack>
              </Grid>
            </Grid>
          </>
        ) : null}
      </Container>

      {/* Login-required prompt */}
      <Dialog open={!!loginPrompt} onClose={() => setLoginPrompt(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ textAlign: 'center', pt: 3 }}>
          <Avatar sx={{ bgcolor: 'primary.main', mx: 'auto', mb: 1 }}><LockIcon /></Avatar>
          Sign in required
        </DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mb: 1 }}>
            You need to sign in to {loginPrompt?.action === 'report' ? 'report an issue' : loginPrompt?.action === 'transfer' ? 'request a transfer' : 'manage this asset'}
            {loginPrompt?.adminOnly ? ' (ICT Administrator access)' : ''}. Public visitors can view details without an account.
          </Alert>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setLoginPrompt(null)}>Cancel</Button>
          <Button variant="contained" startIcon={<LoginIcon />} onClick={goLogin}>Sign in</Button>
        </DialogActions>
      </Dialog>

      {/* Report issue */}
      <Dialog open={reportOpen} onClose={() => setReportOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Report an issue</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">{asset?.name} · {asset?.code}</Typography>
            <TextField select label="Priority" value={report.priority} onChange={(e) => setReport({ ...report, priority: e.target.value })}>
              {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((p) => <MenuItem key={p} value={p}>{label(p)}</MenuItem>)}
            </TextField>
            <TextField label="Describe the issue" multiline rows={3} value={report.description} onChange={(e) => setReport({ ...report, description: e.target.value })} required />
            <TextField label="Your name (optional)" value={report.reporterName} onChange={(e) => setReport({ ...report, reporterName: e.target.value })} />
            <TextField label="Your contact (optional)" value={report.reporterContact} onChange={(e) => setReport({ ...report, reporterContact: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setReportOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={submitReport} disabled={submitting || report.description.trim().length < 5}>
            {submitting ? 'Sending…' : 'Submit report'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );

  function goLoginPlain() {
    const returnTo = window.location.pathname + window.location.search;
    navigate('/login', { state: { from: returnTo } });
  }

  async function handleSignOut() {
    await logout();
    // Stay on this public page — it remains fully viewable when signed out.
    toast.success('Signed out. You can still view this asset.');
  }
}

function Info({ label: l, value, mono }) {
  return (
    <Grid item xs={6}>
      <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 0.4, fontWeight: 600 }}>{l}</Typography>
      <Typography variant="body2" fontWeight={600} sx={{ fontFamily: mono ? 'monospace' : 'inherit' }}>{value}</Typography>
    </Grid>
  );
}
function Act({ icon, label: l, onClick, color, variant = 'outlined' }) {
  return (
    <Grid item xs={6}>
      <Button fullWidth variant={variant} color={color || 'inherit'} startIcon={icon} onClick={onClick}
        sx={{ justifyContent: 'flex-start', color: variant === 'contained' ? undefined : 'text.primary', borderColor: 'divider' }}>
        {l}
      </Button>
    </Grid>
  );
}
function MetaRow({ icon, text }) {
  return (
    <Stack direction="row" spacing={1.2} alignItems="center">
      <Box sx={{ color: 'primary.main', display: 'flex' }}>{icon}</Box>
      <Typography variant="body2">{text}</Typography>
    </Stack>
  );
}

// ── Colour helpers for company branding on the public page ──────────────
function normalizeHex(hex) {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return h.length === 6 ? h : '0a4d8c';
}
function shadeHex(hex, amt) {
  const h = normalizeHex(hex);
  const num = parseInt(h, 16);
  let r = (num >> 16) & 0xff, g = (num >> 8) & 0xff, b = num & 0xff;
  const t = amt < 0 ? 0 : 255;
  const p = Math.abs(amt);
  r = Math.round((t - r) * p) + r;
  g = Math.round((t - g) * p) + g;
  b = Math.round((t - b) * p) + b;
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}
function hexToRgba(hex, alpha) {
  const h = normalizeHex(hex);
  const num = parseInt(h, 16);
  return `rgba(${(num >> 16) & 0xff}, ${(num >> 8) & 0xff}, ${num & 0xff}, ${alpha})`;
}
