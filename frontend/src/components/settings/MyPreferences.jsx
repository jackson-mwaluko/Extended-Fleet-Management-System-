/*
 * My preferences: what each person sets for themselves, on their own screen.
 *
 *   Appearance     light or dark
 *   Text size      smaller → largest, with a live preview
 *   Language       English or Kiswahili
 *   Notifications  all / in-app / email (saved to their profile)
 *
 * Shown to everyone at the top of Settings; company settings stay below, for admins.
 */
import { useEffect, useState } from 'react';
import { Box, Button, ButtonBase, IconButton, Slider, Stack, Switch, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import LightModeIcon from '@mui/icons-material/LightModeOutlined';
import DarkModeIcon from '@mui/icons-material/DarkModeOutlined';
import TextFieldsIcon from '@mui/icons-material/TextFields';
import TranslateIcon from '@mui/icons-material/Translate';
import NotificationsIcon from '@mui/icons-material/NotificationsActiveOutlined';
import PaletteIcon from '@mui/icons-material/PaletteOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RemoveIcon from '@mui/icons-material/Remove';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';
import { useColorMode } from '../../context/ColorModeContext.jsx';
import { useI18n } from '../../context/I18nContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { fleetDriverText } from '../../i18n/fleetDriverCopy.js';

/*
 * Text size as a number from 1 to 10, each step is 10%: 1 = 60%, 10 = 150%.
 * 3 (80%) is the default. Exported for the tests.
 */
export const DEFAULT_LEVEL = 3;
export const scaleForLevel = (level) => Math.round((0.6 + (Math.min(10, Math.max(1, level)) - 1) * 0.1) * 100) / 100;
/** One-tap shortcuts onto the 1–10 scale. */
export const QUICK_SIZES = [
  { level: 2, label: 'Smaller' },
  { level: 3, label: 'Normal' },
  { level: 5, label: 'Larger' },
  { level: 7, label: 'Largest' },
];
export const levelForScale = (scale = 1) => Math.min(10, Math.max(1, Math.round((Number(scale) - 0.6) / 0.1) + 1));

function Card({ icon: Icon, color, title, sub, children }) {
  return (
    <Box sx={{ p: 2.25, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)', height: '100%', boxSizing: 'border-box' }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
        <Box sx={{ width: 42, height: 42, borderRadius: '13px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, 0.12) }}><Icon /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 850 }}>{title}</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{sub}</Typography>
        </Box>
      </Stack>
      {children}
    </Box>
  );
}

/** A choice tile: outlined, filled with the brand colour when picked. */
function Choice({ on, onClick, children, label, sx }) {
  return (
    <ButtonBase onClick={onClick} aria-pressed={on} aria-label={label}
      sx={{ position: 'relative', flexDirection: 'column', alignItems: 'stretch', textAlign: 'left', p: 1.25, borderRadius: '14px', border: '2px solid', borderColor: on ? 'primary.main' : 'divider', bgcolor: (t) => (on ? alpha(t.palette.primary.main, 0.06) : 'background.paper'), transition: 'border-color .15s, background-color .15s', '&:hover': { borderColor: on ? 'primary.main' : (t) => alpha(t.palette.primary.main, 0.4) }, ...sx }}>
      {on && <CheckCircleIcon sx={{ position: 'absolute', top: 8, right: 8, fontSize: 18, color: 'primary.main' }} />}
      {children}
    </ButtonBase>
  );
}

/** A tiny drawing of the app in light or dark. */
function ThemePreview({ dark }) {
  const bg = dark ? '#0b1220' : '#f4f6fb';
  const card = dark ? '#162033' : '#ffffff';
  const line = dark ? '#334155' : '#e2e8f0';
  return (
    <Box sx={{ height: 74, borderRadius: '10px', bgcolor: bg, border: '1px solid', borderColor: line, p: 0.9, display: 'flex', gap: 0.75, mb: 1 }}>
      <Box sx={{ width: 18, borderRadius: '6px', bgcolor: card }} />
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 0.6 }}>
        <Box sx={{ height: 10, width: '55%', borderRadius: 99, bgcolor: 'primary.main', opacity: 0.85 }} />
        <Box sx={{ flex: 1, borderRadius: '6px', bgcolor: card }} />
        <Box sx={{ height: 8, width: '80%', borderRadius: 99, bgcolor: line }} />
      </Box>
    </Box>
  );
}

export default function MyPreferences() {
  const { mode, toggle, prefs, setPrefs } = useColorMode();
  const { lang, setLang, languages } = useI18n();
  const { toast } = useToast();
  const T = (text) => fleetDriverText(lang, text);
  const [profile, setProfile] = useState(null);
  const [busy, setBusy] = useState(false);
  const level = levelForScale(prefs?.fontScale || scaleForLevel(DEFAULT_LEVEL));
  const setLevel = (n) => setPrefs({ fontScale: scaleForLevel(n) });

  useEffect(() => {
    api.get('/profile', { _silent: true }).then(({ data }) => setProfile(data.data)).catch(() => setProfile(null));
  }, []);

  const setNotify = async (patch) => {
    setBusy(true);
    try {
      const { data } = await api.patch('/profile/notifications', patch, { _silent: true });
      setProfile(data.data);
    } catch (e) {
      toast.error(e.response?.data?.message || T('Could not update your notifications'));
    } finally { setBusy(false); }
  };

  const langs = (languages?.length ? languages : [{ code: 'en', nativeLabel: 'English' }, { code: 'sw', nativeLabel: 'Kiswahili' }]);

  return (
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
      {/* ── Appearance ── */}
      <Card icon={PaletteIcon} color="#7c3aed" title={T('Appearance')} sub={T('Light or dark, on this device.')}>
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: '1fr 1fr' }}>
          {[['light', 'Light', LightModeIcon], ['dark', 'Dark', DarkModeIcon]].map(([key, label, Icon]) => (
            <Choice key={key} on={mode === key} onClick={() => { if (mode !== key) toggle(); }} label={T(`${label} mode`)}>
              <ThemePreview dark={key === 'dark'} />
              <Stack direction="row" spacing={0.75} alignItems="center"><Icon sx={{ fontSize: 18 }} /><Typography sx={{ fontSize: 14, fontWeight: 800 }}>{T(label)}</Typography></Stack>
            </Choice>
          ))}
        </Box>
      </Card>

      {/* ── Text size: a number from 1 to 10 ── */}
      <Card icon={TextFieldsIcon} color="#db2777" title={T('Text size')} sub={T('Tap a size, or pick any number from 1 (smallest) to 10 (largest). 3 is normal.')}>
        {/* Quick sizes: one tap each */}
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(4, minmax(0,1fr))', mb: 1.75 }}>
          {QUICK_SIZES.map((q) => (
            <Choice key={q.level} on={level === q.level} onClick={() => setLevel(q.level)} label={`${q.label} text`} sx={{ alignItems: 'center', textAlign: 'center', py: 1.25 }}>
              <Typography sx={{ fontSize: Math.round(12 * scaleForLevel(q.level)) + 8, fontWeight: 900, lineHeight: 1 }}>Aa</Typography>
              <Typography sx={{ fontSize: 12, fontWeight: 750, mt: 0.6 }}>{T(q.label)}</Typography>
            </Choice>
          ))}
        </Box>
        {/* Or any number from 1 to 10 */}
        <Stack direction="row" alignItems="center" spacing={1.5}>
          <IconButton aria-label={T('One size smaller')} onClick={() => setLevel(level - 1)} disabled={level <= 1} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px' }}><RemoveIcon /></IconButton>
          <Box sx={{ flex: 1, textAlign: 'center' }}>
            <Typography aria-live="polite" sx={{ fontSize: 34, fontWeight: 900, lineHeight: 1, color: 'primary.main' }}>{level}</Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.25 }}>{T(level === DEFAULT_LEVEL ? 'Normal' : level < DEFAULT_LEVEL ? 'Smaller than normal' : 'Larger than normal')} · {Math.round(scaleForLevel(level) * 100)}%</Typography>
          </Box>
          <IconButton aria-label={T('One size bigger')} onClick={() => setLevel(level + 1)} disabled={level >= 10} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px' }}><AddIcon /></IconButton>
        </Stack>
        <Box sx={{ px: 1, mt: 1 }}>
          <Slider
            value={level} min={1} max={10} step={1}
            marks={Array.from({ length: 10 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))}
            onChange={(_e, v) => setLevel(v)}
            aria-label={T('Text size from 1 to 10')}
          />
        </Box>
        <Box sx={{ mt: 1, p: 1.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
          <Typography sx={{ fontWeight: 850 }}>{T('Truck T123ABC is on its way')}</Typography>
          <Typography sx={{ color: 'text.secondary' }}>{T('This is how text will look across the app.')}</Typography>
        </Box>
        {level !== DEFAULT_LEVEL && <Button size="small" onClick={() => setLevel(DEFAULT_LEVEL)} sx={{ mt: 1, textTransform: 'none', fontWeight: 800 }}>{T('Back to normal (3)')}</Button>}
      </Card>

      {/* ── Language ── */}
      <Card icon={TranslateIcon} color="#0891b2" title={T('Language')} sub={T('The language of menus and labels.')}>
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: '1fr 1fr' }}>
          {langs.map((l) => (
            <Choice key={l.code} on={lang === l.code} onClick={() => setLang?.(l.code)} label={l.nativeLabel || l.code}>
              <Typography sx={{ fontSize: 22, fontWeight: 900, color: 'primary.main', lineHeight: 1.1 }}>{String(l.code).toUpperCase()}</Typography>
              <Typography sx={{ fontSize: 14, fontWeight: 800, mt: 0.5 }}>{l.nativeLabel || l.label || l.code}</Typography>
            </Choice>
          ))}
        </Box>
      </Card>

      {/* ── Notifications ── */}
      <Card icon={NotificationsIcon} color="#16a34a" title={T('Notifications')} sub={profile?.email ? `${T('Email goes to')} ${profile.email}` : T('How the app tells you about things.')}>
        <Stack spacing={0.5}>
          {[
            ['All notifications', 'Turns everything below on or off', Boolean(profile?.notifyInApp && profile?.notifyEmail), (v) => setNotify({ notifyInApp: v, notifyEmail: v })],
            ['In the app', 'The bell and live alerts while you use FleetOps', Boolean(profile?.notifyInApp), (v) => setNotify({ notifyInApp: v })],
            ['By email', 'A copy of important alerts in your inbox', Boolean(profile?.notifyEmail), (v) => setNotify({ notifyEmail: v })],
          ].map(([label, hint, on, set], i) => (
            <Stack key={label} direction="row" alignItems="center" spacing={1} sx={{ py: 0.75, borderTop: i ? '1px solid' : 'none', borderColor: 'divider' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 14, fontWeight: i ? 700 : 850 }}>{T(label)}</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{T(hint)}</Typography>
              </Box>
              <Switch checked={on} disabled={!profile || busy} onChange={(e) => set(e.target.checked)} inputProps={{ 'aria-label': T(label) }} />
            </Stack>
          ))}
        </Stack>
      </Card>
    </Box>
  );
}
