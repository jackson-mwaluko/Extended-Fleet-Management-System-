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
import { Box, ButtonBase, Stack, Switch, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import LightModeIcon from '@mui/icons-material/LightModeOutlined';
import DarkModeIcon from '@mui/icons-material/DarkModeOutlined';
import TextFieldsIcon from '@mui/icons-material/TextFields';
import TranslateIcon from '@mui/icons-material/Translate';
import NotificationsIcon from '@mui/icons-material/NotificationsActiveOutlined';
import PaletteIcon from '@mui/icons-material/PaletteOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { api } from '../../api/client.js';
import { useColorMode } from '../../context/ColorModeContext.jsx';
import { useI18n } from '../../context/I18nContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';

export const TEXT_SIZES = [
  { value: 0.85, label: 'Smaller', sample: 13 },
  { value: 1, label: 'Default', sample: 15 },
  { value: 1.15, label: 'Larger', sample: 17 },
  { value: 1.3, label: 'Largest', sample: 19 },
];
/** The size option closest to a saved scale. Exported for the tests. */
export const nearestSize = (scale = 1) => TEXT_SIZES.reduce((best, s) => (Math.abs(s.value - scale) < Math.abs(best.value - scale) ? s : best), TEXT_SIZES[1]);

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
  const [profile, setProfile] = useState(null);
  const [busy, setBusy] = useState(false);
  const size = nearestSize(prefs?.fontScale || 1);

  useEffect(() => {
    api.get('/profile', { _silent: true }).then(({ data }) => setProfile(data.data)).catch(() => setProfile(null));
  }, []);

  const setNotify = async (patch) => {
    setBusy(true);
    try {
      const { data } = await api.patch('/profile/notifications', patch, { _silent: true });
      setProfile(data.data);
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not update your notifications');
    } finally { setBusy(false); }
  };

  const langs = (languages?.length ? languages : [{ code: 'en', nativeLabel: 'English' }, { code: 'sw', nativeLabel: 'Kiswahili' }]);

  return (
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
      {/* ── Appearance ── */}
      <Card icon={PaletteIcon} color="#7c3aed" title="Appearance" sub="Light or dark, on this device.">
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: '1fr 1fr' }}>
          {[['light', 'Light', LightModeIcon], ['dark', 'Dark', DarkModeIcon]].map(([key, label, Icon]) => (
            <Choice key={key} on={mode === key} onClick={() => { if (mode !== key) toggle(); }} label={`${label} mode`}>
              <ThemePreview dark={key === 'dark'} />
              <Stack direction="row" spacing={0.75} alignItems="center"><Icon sx={{ fontSize: 18 }} /><Typography sx={{ fontSize: 14, fontWeight: 800 }}>{label}</Typography></Stack>
            </Choice>
          ))}
        </Box>
      </Card>

      {/* ── Text size ── */}
      <Card icon={TextFieldsIcon} color="#db2777" title="Text size" sub="Makes every page's text smaller or bigger.">
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(4, minmax(0,1fr))' }}>
          {TEXT_SIZES.map((s) => (
            <Choice key={s.value} on={size.value === s.value} onClick={() => setPrefs({ fontScale: s.value })} label={`${s.label} text`} sx={{ alignItems: 'center', textAlign: 'center', py: 1.5 }}>
              <Typography sx={{ fontSize: s.sample + 6, fontWeight: 900, lineHeight: 1 }}>Aa</Typography>
              <Typography sx={{ fontSize: 12.5, fontWeight: 750, mt: 0.75 }}>{s.label}</Typography>
            </Choice>
          ))}
        </Box>
        <Box sx={{ mt: 1.75, p: 1.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
          <Typography sx={{ fontWeight: 850 }}>Truck T123ABC is on its way</Typography>
          <Typography sx={{ color: 'text.secondary' }}>This is how text will look across the app.</Typography>
        </Box>
      </Card>

      {/* ── Language ── */}
      <Card icon={TranslateIcon} color="#0891b2" title="Language" sub="The language of menus and labels.">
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
      <Card icon={NotificationsIcon} color="#16a34a" title="Notifications" sub={profile?.email ? `Email goes to ${profile.email}` : 'How the app tells you about things.'}>
        <Stack spacing={0.5}>
          {[
            ['All notifications', 'Turns everything below on or off', Boolean(profile?.notifyInApp && profile?.notifyEmail), (v) => setNotify({ notifyInApp: v, notifyEmail: v })],
            ['In the app', 'The bell and live alerts while you use FleetOps', Boolean(profile?.notifyInApp), (v) => setNotify({ notifyInApp: v })],
            ['By email', 'A copy of important alerts in your inbox', Boolean(profile?.notifyEmail), (v) => setNotify({ notifyEmail: v })],
          ].map(([label, hint, on, set], i) => (
            <Stack key={label} direction="row" alignItems="center" spacing={1} sx={{ py: 0.75, borderTop: i ? '1px solid' : 'none', borderColor: 'divider' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 14, fontWeight: i ? 700 : 850 }}>{label}</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{hint}</Typography>
              </Box>
              <Switch checked={on} disabled={!profile || busy} onChange={(e) => set(e.target.checked)} inputProps={{ 'aria-label': label }} />
            </Stack>
          ))}
        </Stack>
      </Card>
    </Box>
  );
}
