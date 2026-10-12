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
  if (family.length < 2) return null;

  return (
    <Box
      aria-label="Related pages"
      sx={{
        display: 'flex', alignItems: 'center', alignContent: 'flex-start', flexWrap: 'wrap',
        columnGap: 0.75, rowGap: 1.25, mb: 2, width: '100%', minWidth: 0,
        height: 'auto', minHeight: 44, py: 0.75, overflow: 'visible', position: 'relative',
        flex: '0 0 auto', isolation: 'isolate',
      }}
    >
      {family.map((page) => {
        const current = pathIsActive(pathname, page, search);
        const label = fleetDriverText(lang, dynamicLabel(page.path, isStaff) || page.label);
        return (
          <Box
            key={page.path}
            component={NavLink}
            to={page.path}
            aria-current={current ? 'page' : undefined}
            onPointerEnter={() => prefetchRoute(page.path)}
            sx={{
              boxSizing: 'border-box', flexShrink: 0, height: 38, px: 1.35, borderRadius: 999, display: 'inline-flex', alignItems: 'center',
              textDecoration: 'none', fontSize: 12.5, lineHeight: 1.25, fontWeight: 700, letterSpacing: '-0.01em', whiteSpace: 'nowrap',
              color: current ? 'primary.main' : 'text.secondary',
              bgcolor: (t) => (current ? alpha(t.palette.primary.main, 0.12) : alpha(t.palette.text.primary, 0.04)),
              '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, current ? 0.16 : 0.08), color: 'text.primary' },
            }}
          >
            {label}
          </Box>
        );
      })}
    </Box>
  );
}
