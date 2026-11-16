/*
 * My Workspace → Safety Observation: report what you saw in under a minute.
 *
 * Pick what kind of thing it was (good practice to recognise, or a hazard),
 * how serious if it is a hazard, then say what and where. Drivers are linked
 * to their own active trip by the server.
 */
import { useState } from 'react';
import { alpha } from '@mui/material/styles';
import { Box, Button, ButtonBase, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import ThumbUpAltOutlinedIcon from '@mui/icons-material/ThumbUpAltOutlined';
import EmojiEventsOutlinedIcon from '@mui/icons-material/EmojiEventsOutlined';
import DirectionsRunIcon from '@mui/icons-material/DirectionsRunOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import LightbulbOutlinedIcon from '@mui/icons-material/LightbulbOutlined';
import TrendingUpIcon from '@mui/icons-material/TrendingUpOutlined';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck, Glass } from '../../components/dashboard/commandUi.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import { pretty } from '../fleet/_shared.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';

/** The kinds of observation: good things to recognise first, then hazards. */
export const TYPES = [
  { key: 'SAFE_ACT', icon: ThumbUpAltOutlinedIcon, hex: '#16a34a', hint: 'Someone working safely', good: true },
  { key: 'POSITIVE_PRACTICE', icon: EmojiEventsOutlinedIcon, hex: '#059669', hint: 'A habit worth copying', good: true },
  { key: 'UNSAFE_ACT', icon: DirectionsRunIcon, hex: '#d97706', hint: 'Someone taking a risk' },
  { key: 'UNSAFE_CONDITION', icon: WarningAmberIcon, hex: '#f59e0b', hint: 'Something dangerous left as it is' },
  { key: 'NEAR_MISS', icon: ReportProblemIcon, hex: '#dc2626', hint: 'It nearly went wrong' },
];
const SEV = [['MINOR', '#16a34a'], ['MODERATE', '#0891b2'], ['SERIOUS', '#f59e0b'], ['CRITICAL', '#dc2626']];
const EMPTY = { type: 'UNSAFE_CONDITION', severity: 'MINOR', title: '', description: '', location: '', immediateAction: '', actionRequired: false };
const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };

function Section({ n, title, children }) {
  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.25 }}>
        <Box sx={{ width: 24, height: 24, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 900, color: '#fff', bgcolor: 'primary.main' }}>{n}</Box>
        <Typography sx={{ fontSize: 14.5, fontWeight: 850 }}>{title}</Typography>
      </Stack>
      {children}
    </Box>
  );
}

export default function SheqQuickObservation() {
  const { toast } = useToast();
  const { lang } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const C = (code) => fleetDriverCode(lang, code, pretty(code));
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState(EMPTY);
  const [last, setLast] = useState(null);
  const type = TYPES.find((t) => t.key === f.type) || TYPES[3];

  const submit = async () => {
    if (!f.title.trim() || !f.description.trim()) { toast.error(L('Title and description are required')); return; }
    setBusy(true);
    try {
      // Good practice has no severity to rate; send the lowest so the record stays valid.
      const r = await api.post('/sheq/observations', { ...f, severity: type.good ? 'MINOR' : f.severity }, { _silent: true });
      toast.success(`${L('Observation')} ${r.data.data.observationNumber} ${L('submitted')}`);
      setLast(r.data.data.observationNumber);
      setF(EMPTY);
    } catch (e) { toast.error(e.response?.data?.message || L('Could not submit observation')); }
    finally { setBusy(false); }
  };

  return (
    <Box>
      <Deck label={L('Quick Safety Observation')}>
        <PageTitle icon={VisibilityIcon} title={L('Safety Observation')} lede={L('Report a safe act, good practice, unsafe act or condition, or a near miss. It takes under a minute.')} />

        <Box sx={{ display: 'grid', gap: 1.75, alignItems: 'start', gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,1fr) 340px' } }}>
          <Glass sx={{ p: { xs: 2, md: 2.5 } }}>
            {last && (
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2, px: 1.5, py: 1, borderRadius: '12px', bgcolor: alpha('#16a34a', 0.08), border: '1px solid', borderColor: alpha('#16a34a', 0.3) }}>
                <ThumbUpAltOutlinedIcon sx={{ color: '#16a34a', fontSize: 20 }} />
                <Typography sx={{ fontSize: 13, fontWeight: 700, color: '#15803d' }}>Thank you — observation {last} is with SHEQ. You can report another below.</Typography>
              </Stack>
            )}
            <Stack spacing={2.5}>
              <Section n={1} title={L('What did you see?')}>
                <Box role="radiogroup" aria-label={L('Observation type')} sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', md: 'repeat(5, minmax(0,1fr))' } }}>
                  {TYPES.map((t) => {
                    const on = f.type === t.key;
                    const Icon = t.icon;
                    return (
                      <ButtonBase key={t.key} role="radio" aria-checked={on} onClick={() => setF({ ...f, type: t.key })}
                        sx={{ flexDirection: 'column', alignItems: 'flex-start', gap: 0.75, p: 1.25, borderRadius: '14px', textAlign: 'left', border: '1.5px solid', borderColor: on ? t.hex : 'divider', bgcolor: on ? alpha(t.hex, 0.08) : 'background.paper', boxShadow: on ? `0 10px 22px -16px ${t.hex}` : 'none', transition: '.15s ease', '&:hover': { borderColor: alpha(t.hex, 0.6) } }}>
                        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: on ? '#fff' : t.hex, bgcolor: on ? t.hex : alpha(t.hex, 0.12) }}><Icon sx={{ fontSize: 19 }} /></Box>
                        <Box>
                          <Typography sx={{ fontSize: 13, fontWeight: 850, lineHeight: 1.2 }}>{C(t.key)}</Typography>
                          <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.3, mt: 0.25 }}>{t.hint}</Typography>
                        </Box>
                      </ButtonBase>
                    );
                  })}
                </Box>
                {!type.good && (
                  <Box sx={{ mt: 1.5 }}>
                    <Typography sx={{ fontSize: 12.5, fontWeight: 750, color: 'text.secondary', mb: 0.6 }}>{L('Severity')}</Typography>
                    <Box role="radiogroup" aria-label={L('Severity')} sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 0.75, maxWidth: 520 }}>
                      {SEV.map(([key, hex]) => {
                        const on = f.severity === key;
                        return (
                          <ButtonBase key={key} role="radio" aria-checked={on} onClick={() => setF({ ...f, severity: key })}
                            sx={{ py: 0.9, borderRadius: '10px', fontSize: 12.5, fontWeight: 800, gap: 0.6, border: '1.5px solid', borderColor: on ? hex : 'divider', color: on ? '#fff' : 'text.primary', bgcolor: on ? hex : 'background.paper' }}>
                            {!on && <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: hex }} />}{C(key)}
                          </ButtonBase>
                        );
                      })}
                    </Box>
                  </Box>
                )}
              </Section>

              <Section n={2} title={L('What happened')}>
                <Stack spacing={1.5}>
                  <TextField sx={fieldSx} label={L('Short title')} placeholder={type.good ? 'e.g. Driver did a full walk-round before leaving' : 'e.g. Oil spill at the wash bay'} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} InputLabelProps={{ shrink: true }} />
                  <TextField sx={fieldSx} multiline minRows={4} label={L('What did you observe?')} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
                  <TextField sx={fieldSx} label={L('Location')} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })}
                    InputProps={{ startAdornment: <PlaceOutlinedIcon sx={{ fontSize: 19, color: 'text.secondary', mr: 0.75 }} /> }} />
                </Stack>
              </Section>

              {!type.good && (
                <Section n={3} title={L('What was done')}>
                  <Stack spacing={1.25}>
                    <TextField sx={fieldSx} multiline minRows={2} label={L('Immediate action taken (if any)')} value={f.immediateAction} onChange={(e) => setF({ ...f, immediateAction: e.target.value })} />
                    <FormControlLabel control={<Switch checked={!!f.actionRequired} onChange={(e) => setF({ ...f, actionRequired: e.target.checked })} />}
                      label={<Typography sx={{ fontSize: 13.5 }}>{L('Still needs fixing')} <Box component="span" sx={{ color: 'text.secondary' }}>— SHEQ will follow it up</Box></Typography>} />
                  </Stack>
                </Section>
              )}

              {/* The submit bar stays in reach on a phone. */}
              <Box sx={{ position: 'sticky', bottom: 12, zIndex: 2, p: 1.25, borderRadius: '16px', border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.background.paper, 0.92), backdropFilter: 'blur(10px)', boxShadow: (t) => `0 18px 40px -24px ${alpha(t.palette.common.black, 0.5)}` }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between">
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                    <Box sx={{ width: 28, height: 28, borderRadius: '9px', display: 'grid', placeItems: 'center', color: type.hex, bgcolor: alpha(type.hex, 0.12), flexShrink: 0 }}><type.icon sx={{ fontSize: 16 }} /></Box>
                    <Typography sx={{ fontSize: 13, fontWeight: 750 }} noWrap>{C(type.key)}{!type.good ? ` · ${C(f.severity)}` : ''}</Typography>
                  </Stack>
                  <Button disabled={busy || !f.title.trim() || !f.description.trim()} variant="contained" disableElevation endIcon={<SendRoundedIcon />} onClick={submit}
                    sx={{ borderRadius: '12px', fontWeight: 800, textTransform: 'none', px: 3, height: 42 }}>
                    {busy ? L('Submitting…') : L('Submit observation')}
                  </Button>
                </Stack>
              </Box>
            </Stack>
          </Glass>

          <Stack spacing={1.5}>
            <Glass sx={{ p: 2 }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#d97706', bgcolor: alpha('#f59e0b', 0.12) }}><LightbulbOutlinedIcon sx={{ fontSize: 18 }} /></Box>
                <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{L('Use this for')}</Typography>
              </Stack>
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                {['Safe behaviour', 'Unsafe acts', 'Unsafe conditions', 'Near misses', 'Housekeeping', 'PPE use', 'Traffic behaviour', 'Workshop hazards'].map((x) => (
                  <Box key={x} component="span" sx={{ px: 1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 700, bgcolor: alpha('#4f46e5', 0.07), color: '#4338ca' }}>{L(x)}</Box>
                ))}
              </Stack>
            </Glass>
            <Glass sx={{ p: 2 }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#0891b2', bgcolor: alpha('#0891b2', 0.12) }}><TrendingUpIcon sx={{ fontSize: 18 }} /></Box>
                <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{L('What happens next')}</Typography>
              </Stack>
              <Stack spacing={1}>
                {[
                  ['1', 'SHEQ reads every observation.'],
                  ['2', 'Good practice is recognised and shared.'],
                  ['3', 'A serious or critical hazard can become a formal case — no need to report it twice.'],
                ].map(([n, text]) => (
                  <Stack key={n} direction="row" spacing={1} alignItems="flex-start">
                    <Box sx={{ width: 20, height: 20, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 900, color: '#0891b2', bgcolor: alpha('#0891b2', 0.12), mt: 0.1 }}>{n}</Box>
                    <Typography sx={{ fontSize: 13, color: 'text.secondary', lineHeight: 1.45 }}>{L(text)}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Glass>
          </Stack>
        </Box>
      </Deck>
    </Box>
  );
}
