import { useState } from 'react';
import { IconButton, Menu, MenuItem, Tooltip, ListItemText, Chip } from '@mui/material';
import TranslateIcon from '@mui/icons-material/TranslateOutlined';
import CheckIcon from '@mui/icons-material/Check';
import { useI18n } from '../../context/I18nContext.jsx';

export default function LanguageSwitcher() {
  const { lang, setLang, languages } = useI18n();
  const [anchor, setAnchor] = useState(null);
  const current = languages.find((l) => l.code === lang);

  return (
    <>
      <Tooltip title="Language / Lugha">
        <IconButton color="inherit" onClick={(e) => setAnchor(e.currentTarget)} size="small">
          <TranslateIcon fontSize="small" />
          <Chip size="small" label={(lang || 'en').toUpperCase()} sx={{ ml: 0.5, height: 20, fontSize: 11, fontWeight: 700 }} />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        {languages.map((l) => (
          <MenuItem key={l.code} selected={l.code === lang} onClick={() => { setLang(l.code); setAnchor(null); }}>
            <ListItemText primary={l.nativeLabel || l.label} />
            {l.code === lang && <CheckIcon fontSize="small" color="primary" sx={{ ml: 2 }} />}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
