import { NavLink, useLocation } from 'react-router-dom';
import { Box } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useNavigationExperience } from '../../utils/navigationExperience.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { dynamicLabel } from './navConfig.js';
import { navFamily, pathIsActive } from './navItems.js';
import { prefetchRoute } from '../../utils/prefetchRoute.js';

export default function RelatedPages() {
  const { pathname, search } = useLocation();
  const { filteredNav, isStaff } = useNavigationExperience();
  const { lang } = useI18n();
  const family = navFamily(filteredNav, pathname, search);
  if (family.length < 2 || family[0].hideRelatedPages) return null;
  // Only the closest match is current: on /workshop/maintenance-plans the /workshop tab must not light up too.
  const matches = family.filter((page) => pathIsActive(pathname, page, search));
  const best = matches.reduce((a, b) => (String(b.path).split('?')[0].length > String(a?.path || '').split('?')[0].length ? b : a), null);

  return (
    <Box
      component="nav"
      aria-label="Related pages"
      sx={{
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.5, mb: 1.5, p: 0.5, width: 'fit-content', maxWidth: '100%', minWidth: 0,
        borderRadius: '12px', border: '1px solid', borderColor: 'divider',
        bgcolor: (t) => alpha(t.palette.text.primary, 0.025), flex: '0 0 auto',
      }}
    >
      {family.map((page) => {
        const current = best === page;
        // A sidebar entry can go by a shorter name as a tab ("Trip Setup" is the Clients tab).
        const label = fleetDriverText(lang, page.tabLabel || dynamicLabel(page.path, isStaff) || page.label);
        const Icon = page.icon;
        return (
          <Box
            key={page.path}
            component={NavLink}
            to={page.path}
            aria-current={current ? 'page' : undefined}
            onPointerEnter={() => prefetchRoute(page.path)}
            sx={{
              boxSizing: 'border-box', flexShrink: 0, height: 30, px: 1.1, gap: 0.6, borderRadius: '8px', display: 'inline-flex', alignItems: 'center',
              textDecoration: 'none', fontSize: 12.5, lineHeight: 1, fontWeight: current ? 700 : 600, whiteSpace: 'nowrap',
              color: current ? 'primary.main' : 'text.secondary',
              bgcolor: current ? 'background.paper' : 'transparent',
              boxShadow: (t) => (current ? `0 1px 3px ${alpha(t.palette.common.black, 0.12)}` : 'none'),
              transition: 'background-color .15s ease, color .15s ease',
              '&:hover': { color: 'text.primary', bgcolor: (t) => (current ? t.palette.background.paper : alpha(t.palette.text.primary, 0.05)) },
            }}
          >
            {Icon && <Icon sx={{ fontSize: 15 }} />}
            {label}
          </Box>
        );
      })}
    </Box>
  );
}
