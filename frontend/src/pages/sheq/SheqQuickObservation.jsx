import { useState } from 'react';
import { alpha } from '@mui/material/styles';
import { Alert, Box, Button, Card, CardContent, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import LightbulbOutlinedIcon from '@mui/icons-material/LightbulbOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck, Hero, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { pretty } from '../fleet/_shared.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';

const TYPES = ['SAFE_ACT', 'POSITIVE_PRACTICE', 'UNSAFE_ACT', 'UNSAFE_CONDITION', 'NEAR_MISS'];
const SEV = ['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'];
const TYPE_COLOR = { SAFE_ACT: 'success', POSITIVE_PRACTICE: 'success', UNSAFE_ACT: 'warning', UNSAFE_CONDITION: 'warning', NEAR_MISS: 'error' };
const SEV_COLOR = { MINOR: 'success', MODERATE: 'info', SERIOUS: 'warning', CRITICAL: 'error' };

const fieldSx = {
  '& .MuiOutlinedInput-root': { borderRadius: 2.5, transition: 'background-color .18s ease' },
  '& .MuiOutlinedInput-root:hover .MuiOutlinedInput-notchedOutline': { borderColor: (t) => alpha(t.palette.primary.main, 0.4) },
};

function Dot({ color }) {
  return <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: `${color}.main`, flexShrink: 0, display: 'inline-block' }} />;
}

function SectionLabel({ icon: Icon, children }) {
  return (
    <Stack direction="row" spacing={1.1} alignItems="center" sx={{ mb: 1.5 }}>
      <Box sx={{ width: 30, height: 30, borderRadius: 2, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), flexShrink: 0 }}>
        <Icon sx={{ fontSize: 17 }} />
      </Box>
      <Typography variant="subtitle2" fontWeight={900}>{children}</Typography>
    </Stack>
  );
}

export default function SheqQuickObservation() {
  const { toast } = useToast();
  const { lang } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const C = (code) => fleetDriverCode(lang, code, pretty(code));
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ type: 'UNSAFE_CONDITION', severity: 'MINOR', title: '', description: '', location: '', immediateAction: '', actionRequired: false });

  const submit = async () => {
    if (!f.title.trim() || !f.description.trim()) { toast.error(L('Title and description are required')); return; }
    setBusy(true);
    try {
      const r = await api.post('/sheq/observations', f, { _silent: true });
      toast.success(`${L('Observation')} ${r.data.data.observationNumber} ${L('submitted')}`);
      setF({ type: 'UNSAFE_CONDITION', severity: 'MINOR', title: '', description: '', location: '', immediateAction: '', actionRequired: false });
    } catch (e) { toast.error(e.response?.data?.message || L('Could not submit observation')); }
    finally { setBusy(false); }
  };

  return (
    <Box>
      <Deck label={L('Quick Safety Observation')}>
      <Hero
        compact
        kicker="SHEQ"
        title={L('Quick Safety Observation')}
        lede={L('Report a safe act, positive practice, unsafe act/condition or near miss. Drivers are automatically linked to their own active Fleet context.')}
        status={<StatusPill label={L('Ready')} tone="info" />}
      />
      <Grid container spacing={2.5}>
        <Grid item xs={12} lg={8}>
          <Card sx={{ borderRadius: 4, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`, backgroundImage: 'none' }}>
            <CardContent sx={{ p: { xs: 2.25, sm: 3 } }}>
              <Stack spacing={3}>
                <Box>
                  <SectionLabel icon={FactCheckOutlinedIcon}>{L('Observation')}</SectionLabel>
                  <Stack spacing={2}>
                    <Grid container spacing={1.5}>
                      <Grid item xs={12} sm={7}>
                        <TextField fullWidth select sx={fieldSx} label={L('Observation type')} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
                          {TYPES.map((x) => (
                            <MenuItem key={x} value={x}><Stack direction="row" spacing={1.1} alignItems="center"><Dot color={TYPE_COLOR[x]} />{C(x)}</Stack></MenuItem>
                          ))}
                        </TextField>
                      </Grid>
                      <Grid item xs={12} sm={5}>
                        <TextField fullWidth select sx={fieldSx} label={L('Severity')} value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>
                          {SEV.map((x) => (
                            <MenuItem key={x} value={x}><Stack direction="row" spacing={1.1} alignItems="center"><Dot color={SEV_COLOR[x]} />{C(x)}</Stack></MenuItem>
                          ))}
                        </TextField>
                      </Grid>
                    </Grid>
                    <TextField sx={fieldSx} label={L('Short title')} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
                  </Stack>
                </Box>

                <Box>
                  <SectionLabel icon={DescriptionOutlinedIcon}>{L('What happened')}</SectionLabel>
                  <Stack spacing={2}>
                    <TextField sx={fieldSx} multiline minRows={4} label={L('What did you observe?')} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
                    <TextField sx={fieldSx} label={L('Location')} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
                    <TextField sx={fieldSx} multiline minRows={2} label={L('Immediate action taken (if any)')} value={f.immediateAction} onChange={(e) => setF({ ...f, immediateAction: e.target.value })} />
                  </Stack>
                </Box>

                <Button
                  disabled={busy} variant="contained" disableElevation startIcon={<VisibilityIcon />} onClick={submit}
                  sx={{
                    borderRadius: 3, fontWeight: 800, textTransform: 'none', py: 1.25, alignSelf: { xs: 'stretch', sm: 'flex-start' }, px: 4,
                    background: (t) => `linear-gradient(120deg, ${t.palette.primary.main}, ${t.palette.primary.dark})`,
                    boxShadow: (t) => `0 14px 28px -14px ${alpha(t.palette.primary.main, 0.65)}`,
                    transition: '.2s ease',
                    '&:hover': { boxShadow: (t) => `0 18px 32px -12px ${alpha(t.palette.primary.main, 0.75)}`, transform: 'translateY(-1px)' },
                  }}
                >
                  {busy ? L('Submitting…') : L('Submit observation')}
                </Button>
              </Stack>
            </CardContent>
          </Card>
        </Grid>

        <Grid item xs={12} lg={4}>
          <Stack spacing={2}>
            <Box sx={{
              p: 2.25, borderRadius: 3.5, border: '1px solid',
              borderColor: (t) => alpha(t.palette.info.main, 0.3), bgcolor: (t) => alpha(t.palette.info.main, 0.08),
            }}>
              <Stack direction="row" spacing={1.25} alignItems="flex-start">
                <Box sx={{ width: 30, height: 30, borderRadius: 2, display: 'grid', placeItems: 'center', color: 'info.main', bgcolor: (t) => alpha(t.palette.info.main, 0.16), flexShrink: 0, mt: 0.15 }}>
                  <InfoOutlinedIcon sx={{ fontSize: 17 }} />
                </Box>
                <Typography variant="body2" sx={{ lineHeight: 1.6 }}>
                  {L('A safety observation is a leading indicator. Serious or critical unsafe observations can be escalated by SHEQ into a formal case without creating a duplicate record.')}
                </Typography>
              </Stack>
            </Box>

            <Card sx={{ borderRadius: 4, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`, backgroundImage: 'none' }}>
              <CardContent sx={{ p: 2.5 }}>
                <SectionLabel icon={LightbulbOutlinedIcon}>{L('Use this for')}</SectionLabel>
                <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.6 }}>
                  {L('Safe behaviour worth recognising, unsafe acts, unsafe conditions, near misses, housekeeping, PPE use, traffic behaviour, workshop hazards and similar observations.')}
                </Typography>
              </CardContent>
            </Card>
          </Stack>
        </Grid>
      </Grid>
      </Deck>
    </Box>
  );
}
