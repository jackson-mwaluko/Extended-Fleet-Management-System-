import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Box, Drawer, List, ListItemButton, ListItemIcon, ListItemText,
  Typography, Toolbar, Tooltip, useTheme, alpha, Collapse, Chip, InputBase, IconButton,
  Popover, Stack,
} from '@mui/material';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import HubIcon from '@mui/icons-material/Hub';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import QueryStatsIcon from '@mui/icons-material/QueryStatsOutlined';
import { dynamicLabel } from './navConfig.js';
import { useNavigationExperience } from '../../utils/navigationExperience.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { prefetchModuleGroup, prefetchRoute } from '../../utils/prefetchRoute.js';

export const DRAWER_WIDTH = 272;
export const COLLAPSED_WIDTH = 76;
const MOTION = '180ms';

const GROUP_LABELS = {
  'Workshop and Maintenance': 'Workshop',
  'Fleet and Transport': 'Fleet & Transport',
};

const FEATURED_SECTIONS = new Set(['Intelligence & Reports']);

const groupLabel = (name) => GROUP_LABELS[name] || name;

function itemIsActive(pathname, it, search = '') {
  const [rawPath, rawQuery = ''] = String(it.path || '').split('?');
  const itemPath = rawPath.split('#')[0];
  const pathActive = it.exact || itemPath === '/' ? pathname === itemPath : pathname.startsWith(itemPath);
  if (!pathActive) return false;
  if (it.queryExact && !rawQuery && search) return false;
  const queryText = rawQuery.split('#')[0];
  if (!queryText) return true;
  const wanted = new URLSearchParams(queryText);
  const current = new URLSearchParams(search || '');
  for (const [key, value] of wanted.entries()) if (current.get(key) !== value) return false;
  return true;
}

function NavigationSearch({ value, onChange }) {
  const { lang } = useI18n();
  return (
    <Box
      sx={{
        mx: 1.5, mb: 1, px: 1.15, minHeight: 40, display: 'flex', alignItems: 'center', gap: 0.75,
        border: '1px solid', borderColor: value ? 'primary.main' : 'divider',
        borderRadius: 2.5, bgcolor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.03 : 0.06),
        transition: `border-color ${MOTION} ease, box-shadow ${MOTION} ease`,
        boxShadow: value ? (t) => `0 0 0 3px ${alpha(t.palette.primary.main, 0.12)}` : 'none',
      }}
    >
      <SearchIcon sx={{ fontSize: 17, color: 'text.secondary' }} />
      <InputBase
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={fleetDriverText(lang, 'Find a page')}
        inputProps={{ 'aria-label': fleetDriverText(lang, 'Search navigation') }}
        sx={{ flex: 1, minWidth: 0, fontSize: (t) => t.typography.pxToRem(12.5), fontWeight: 500 }}
      />
      {value && (
        <IconButton size="small" aria-label={fleetDriverText(lang, 'Clear navigation search')} onClick={() => onChange('')} sx={{ p: 0.25 }}>
          <CloseIcon sx={{ fontSize: 16 }} />
        </IconButton>
      )}
    </Box>
  );
}

function Brand({ collapsed }) {
  const { lang } = useI18n();
  return (
    <Toolbar sx={{ px: collapsed ? 0 : 2, minHeight: '64px !important', gap: 1.25, justifyContent: collapsed ? 'center' : 'flex-start' }}>
      <Box sx={{
        width: 36, height: 36, borderRadius: 2, display: 'grid', placeItems: 'center', flexShrink: 0,
        color: (t) => t.palette.primary.contrastText,
        bgcolor: 'primary.main',
        boxShadow: (t) => `0 6px 14px ${alpha(t.palette.primary.main, 0.28)}`,
      }}>
        <HubIcon sx={{ fontSize: 18 }} />
      </Box>
      {!collapsed && (
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: (t) => t.typography.pxToRem(14.5), fontWeight: 800, letterSpacing: '-0.03em', lineHeight: 1.15 }}>
            {fleetDriverText(lang, 'Fleet Management')}
          </Typography>
          <Typography sx={{ fontSize: (t) => t.typography.pxToRem(10.5), color: 'text.secondary', fontWeight: 600, letterSpacing: '0.01em' }}>
            {fleetDriverText(lang, 'Enterprise Operations Platform')}
          </Typography>
        </Box>
      )}
    </Toolbar>
  );
}

function WorkspaceMode({ collapsed }) {
  const { moduleCount, complexNavigation, isSuperAdmin } = useNavigationExperience();
  const { lang } = useI18n();
  if (collapsed) return null;
  const titleRaw = isSuperAdmin ? 'System Control' : complexNavigation ? 'Cross-module workspace' : 'Focused workspace';
  const title = fleetDriverText(lang, titleRaw);
  const detail = isSuperAdmin ? 'All permitted modules' : `${moduleCount} ${fleetDriverText(lang, moduleCount === 1 ? 'operational module' : 'operational modules')}`;
  return (
    <Box sx={{ mx: 1.5, mb: 1, px: 1.25, py: 0.85, borderRadius: 2, bgcolor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.03 : 0.05) }}>
      <Typography sx={{ fontSize: (t) => t.typography.pxToRem(11.5), fontWeight: 750, color: 'text.primary', lineHeight: 1.2 }}>{title}</Typography>
      <Typography sx={{ mt: 0.15, fontSize: (t) => t.typography.pxToRem(10), color: 'text.secondary', lineHeight: 1.2 }}>{detail}</Typography>
    </Box>
  );
}

function ItemButton({ it, collapsed, onNavigate, isStaff, nested, badges }) {
  const { pathname, search } = useLocation();
  const { lang } = useI18n();
  const active = itemIsActive(pathname, it, search);
  const Icon = it.icon;
  const label = fleetDriverText(lang, dynamicLabel(it.path, isStaff) || it.label);
  const count = it.badge && badges ? Number(badges[it.badge] || 0) : 0;
  const quietChild = nested && !collapsed;
  const button = (
    <ListItemButton
      component={NavLink}
      to={it.path}
      onClick={onNavigate}
      onPointerEnter={() => prefetchRoute(it.path)}
      onFocus={() => prefetchRoute(it.path)}
      selected={active}
      aria-current={active ? 'page' : undefined}
      sx={{
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 1.6,
        mb: 0.05,
        py: quietChild ? 0.45 : 0.55,
        minHeight: quietChild ? 32 : 36,
        justifyContent: collapsed ? 'center' : 'flex-start',
        px: collapsed ? 1 : (quietChild ? 1.35 : 1.35),
        color: active ? 'text.primary' : 'text.secondary',
        backgroundImage: 'none !important',
        transition: `background-color ${MOTION} ease, color ${MOTION} ease`,
        '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.05), color: 'text.primary', backgroundImage: 'none' },
        '&.Mui-selected': {
          bgcolor: (t) => alpha(t.palette.primary.main, 0.08),
          color: 'text.primary',
          backgroundImage: 'none !important',
          '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.12), backgroundImage: 'none' },
          '&::before': quietChild ? {
            content: '""', position: 'absolute', insetInlineStart: 6, top: 9, bottom: 9, width: 2.5, borderRadius: 999, bgcolor: 'primary.main',
          } : {
            content: '""', position: 'absolute', insetInlineStart: 0, top: 8, bottom: 8, width: 3, borderRadius: 999, bgcolor: 'primary.main',
          },
        },
        '&.Mui-focusVisible': { outline: (t) => `2px solid ${alpha(t.palette.primary.main, 0.45)}`, outlineOffset: 1 },
      }}
    >
      {collapsed && (
        <ListItemIcon sx={{ minWidth: 0, justifyContent: 'center', color: active ? 'primary.main' : 'text.secondary' }}>
          <Icon sx={{ fontSize: 19 }} />
        </ListItemIcon>
      )}
      {quietChild && (
        <Box sx={{
          width: 5, height: 5, borderRadius: '50%', flexShrink: 0, mr: 1.15, ml: 0.35,
          bgcolor: active ? 'primary.main' : 'transparent',
          border: (t) => `1.5px solid ${active ? t.palette.primary.main : alpha(t.palette.text.secondary, 0.35)}`,
        }} />
      )}
      {!collapsed && !quietChild && (
        <ListItemIcon sx={{ minWidth: 32, justifyContent: 'center', color: active ? 'primary.main' : 'text.secondary' }}>
          <Icon sx={{ fontSize: 18 }} />
        </ListItemIcon>
      )}
      {!collapsed && (
        <ListItemText
          primary={label}
          primaryTypographyProps={{
            noWrap: true,
            sx: {
              fontSize: (t) => t.typography.pxToRem(quietChild ? 12.25 : 12.75),
              lineHeight: 1.25,
              fontWeight: active ? 720 : (quietChild ? 500 : 600),
              letterSpacing: quietChild ? 0 : '-0.01em',
            },
          }}
        />
      )}
      {!collapsed && count > 0 && (
        <Chip
          size="small"
          label={count > 99 ? '99+' : count}
          color={active ? 'default' : 'error'}
          sx={{ height: 18, minWidth: 18, '& .MuiChip-label': { px: 0.6, fontSize: (t) => t.typography.pxToRem(10.5), fontWeight: 750 } }}
        />
      )}
    </ListItemButton>
  );
  return collapsed
    ? <Tooltip title={label} placement="right">{button}</Tooltip>
    : <Box>{button}</Box>;
}

function SectionBlock({ section, items, collapsed, onNavigate, isStaff, nested, badges, hideLabel = false }) {
  const { lang } = useI18n();
  if (!items.length) return null;
  const featured = FEATURED_SECTIONS.has(section);
  const sectionLabel = fleetDriverText(lang, section);
  return (
    <Box sx={{
      mt: nested && !hideLabel ? 0.85 : (nested ? 0.15 : 1.1),
      ...(featured && !collapsed && {
        mx: nested ? 0.35 : 0.25,
        px: nested ? 0.65 : 0.55,
        py: nested ? 0.55 : 0.65,
        borderRadius: 2.5,
        bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.05 : 0.08),
        border: '1px solid',
        borderColor: (t) => alpha(t.palette.primary.main, 0.14),
        boxShadow: (t) => `0 10px 24px -20px ${alpha(t.palette.primary.main, 0.55)}`,
      }),
    }}>
      {!collapsed && !hideLabel && (
        featured ? (
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ px: nested ? 0.85 : 0.65, mb: 0.45 }}>
            <Box sx={{
              width: 22, height: 22, borderRadius: 1.5, display: 'grid', placeItems: 'center', flexShrink: 0,
              color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12),
            }}>
              <QueryStatsIcon sx={{ fontSize: 14 }} />
            </Box>
            <Typography sx={{
              fontSize: (t) => t.typography.pxToRem(10.5),
              color: 'primary.main', fontWeight: 850, letterSpacing: '0.1em', textTransform: 'uppercase',
            }}>
              {sectionLabel}
            </Typography>
          </Stack>
        ) : (
          <Typography sx={{
            px: nested ? 1.5 : 1.2, mb: 0.25,
            fontSize: (t) => t.typography.pxToRem(10),
            color: 'text.disabled', fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase',
          }}>
            {sectionLabel}
          </Typography>
        )
      )}
      <List dense disablePadding>
        {items.map((it) => (
          <ItemButton key={it.path} it={it} collapsed={collapsed} onNavigate={onNavigate} isStaff={isStaff} nested={nested} badges={badges} />
        ))}
      </List>
    </Box>
  );
}

function DepartmentChildren({ children, onNavigate, isStaff, badges, searching }) {
  if (searching) {
    const items = children.flatMap((child) => child.items);
    return <SectionBlock section="" items={items} hideLabel collapsed={false} onNavigate={onNavigate} isStaff={isStaff} nested badges={badges} />;
  }
  return children.map((child) => (
    <SectionBlock
      key={child.section}
      {...child}
      hideLabel={children.length === 1}
      collapsed={false}
      onNavigate={onNavigate}
      isStaff={isStaff}
      nested
      badges={badges}
    />
  ));
}

function CollapsedDepartment({ entry, active, displayGroup, onNavigate, isStaff, badges }) {
  const [anchor, setAnchor] = useState(null);
  const GIcon = entry.icon;
  const open = Boolean(anchor);
  const close = () => setAnchor(null);
  return (
    <>
      <Tooltip title={displayGroup} placement="right" disableHoverListener={open}>
        <ListItemButton
          aria-label={displayGroup}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={(event) => setAnchor(open ? null : event.currentTarget)}
          selected={active}
          sx={{
            minHeight: 44, mb: 0.45, px: 0, justifyContent: 'center', borderRadius: 2.2,
            backgroundImage: 'none !important',
            '&.Mui-selected': { bgcolor: (t) => alpha(t.palette.primary.main, 0.12), backgroundImage: 'none !important' },
          }}
        >
          <ListItemIcon sx={{ minWidth: 0, justifyContent: 'center', color: active ? 'primary.main' : 'text.secondary' }}>
            <GIcon sx={{ fontSize: 20 }} />
          </ListItemIcon>
        </ListItemButton>
      </Tooltip>
      <Popover
        open={open}
        anchorEl={anchor}
        onClose={close}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{ paper: { sx: { ml: 1, width: 248, maxHeight: '78vh', borderRadius: 2.5, py: 1, px: 0.75, overflowY: 'auto' } } }}
      >
        <Typography sx={{ px: 1.5, py: 0.75, fontSize: (t) => t.typography.pxToRem(11), fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }}>
          {displayGroup}
        </Typography>
        <DepartmentChildren children={entry.children} onNavigate={() => { close(); onNavigate?.(); }} isStaff={isStaff} badges={badges} />
      </Popover>
    </>
  );
}

function prefetchDepartmentRoutes(entry) {
  const paths = entry.children?.flatMap((section) => section.items.map((item) => item.path)) || [];
  paths.slice(0, 6).forEach((path) => prefetchRoute(path));
}

function DepartmentMenu({ entry, collapsed, opened, searching, groupsCollapsible, activeGroup, displayGroup, onToggle, onNavigate, isStaff, badges }) {
  const GIcon = entry.icon;
  const children = entry.children;

  if (collapsed) {
    return (
      <CollapsedDepartment
        entry={entry}
        active={activeGroup}
        displayGroup={displayGroup}
        onNavigate={onNavigate}
        isStaff={isStaff}
        badges={badges}
      />
    );
  }

  if (!groupsCollapsible) {
    return (
      <Box sx={{ mt: 0.6 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.25, py: 0.55 }}>
          <Box sx={{ width: 26, height: 26, borderRadius: 1.5, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.text.primary, 0.05), color: 'text.secondary' }}>
            <GIcon sx={{ fontSize: 16 }} />
          </Box>
          <Typography sx={{ fontSize: (t) => t.typography.pxToRem(10.5), fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }}>
            {displayGroup}
          </Typography>
        </Box>
        <DepartmentChildren children={children} onNavigate={onNavigate} isStaff={isStaff} badges={badges} searching={searching} />
      </Box>
    );
  }

  return (
    <Box sx={{ mt: 0.35 }}>
      <ListItemButton
        onClick={() => {
          if (!opened) {
            prefetchDepartmentRoutes(entry);
            prefetchModuleGroup(entry);
          }
          onToggle(entry.group, opened);
        }}
        onPointerEnter={() => {
          if (!opened) {
            prefetchDepartmentRoutes(entry);
            prefetchModuleGroup(entry);
          }
        }}
        aria-expanded={opened}
        sx={{
          borderRadius: 2.2, py: 0.7, px: 0.9, minHeight: 44,
          bgcolor: activeGroup || opened ? (t) => alpha(t.palette.primary.main, activeGroup ? 0.08 : 0.045) : 'transparent',
          backgroundImage: 'none !important',
          transition: `background-color ${MOTION} ease`,
          '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.07) },
          '&.Mui-selected': { backgroundImage: 'none' },
        }}
      >
        <ListItemIcon sx={{ minWidth: 36 }}>
          <Box sx={{
            width: 28, height: 28, borderRadius: 1.6, display: 'grid', placeItems: 'center',
            color: activeGroup || opened ? 'primary.main' : 'text.secondary',
            bgcolor: (t) => alpha(activeGroup || opened ? t.palette.primary.main : t.palette.text.primary, activeGroup || opened ? 0.12 : 0.05),
            transition: `background-color ${MOTION} ease, color ${MOTION} ease`,
          }}>
            <GIcon sx={{ fontSize: 17 }} />
          </Box>
        </ListItemIcon>
        <ListItemText
          primary={displayGroup}
          primaryTypographyProps={{
            noWrap: true,
            sx: {
              fontSize: (t) => t.typography.pxToRem(12.6),
              fontWeight: activeGroup || opened ? 800 : 700,
              letterSpacing: '-0.01em',
              color: activeGroup ? 'primary.main' : 'text.primary',
            },
          }}
        />
        <ChevronRightIcon sx={{
          fontSize: 18,
          color: activeGroup || opened ? 'primary.main' : 'text.disabled',
          transform: opened ? 'rotate(90deg)' : 'rotate(0deg)',
          transition: `transform ${MOTION} ease`,
        }} />
      </ListItemButton>
      <Collapse in={opened} timeout={180} unmountOnExit>
        <Box sx={{ ml: 2.35, pl: 0.9, borderLeft: (t) => `1px solid ${alpha(t.palette.primary.main, 0.16)}`, mt: 0.15, mb: 0.7 }}>
          <DepartmentChildren children={children} onNavigate={onNavigate} isStaff={isStaff} badges={badges} searching={searching} />
        </Box>
      </Collapse>
    </Box>
  );
}

function NavList({ onNavigate, collapsed, groupsCollapsible = true, query = '' }) {
  const { pathname, search } = useLocation();
  const { lang } = useI18n();
  const { filteredNav, isStaff } = useNavigationExperience();
  const badges = null;
  const needle = query.trim().toLocaleLowerCase();
  const searching = Boolean(needle);
  const visibleNav = searching ? filteredNav.map((entry) => {
    if (!entry.group) {
      const groupMatch = String(entry.section || '').toLocaleLowerCase().includes(needle);
      const items = groupMatch ? entry.items : entry.items.filter((item) => String(dynamicLabel(item.path, isStaff) || item.label).toLocaleLowerCase().includes(needle));
      return { ...entry, items };
    }
    const groupMatch = String(entry.group).toLocaleLowerCase().includes(needle) || String(groupLabel(entry.group)).toLocaleLowerCase().includes(needle);
    const children = entry.children.map((child) => {
      const sectionMatch = String(child.section || '').toLocaleLowerCase().includes(needle);
      const items = groupMatch || sectionMatch ? child.items : child.items.filter((item) => String(dynamicLabel(item.path, isStaff) || item.label).toLocaleLowerCase().includes(needle));
      return { ...child, items };
    }).filter((child) => child.items.length);
    return { ...entry, children };
  }).filter((entry) => entry.group ? entry.children.length : entry.items.length) : filteredNav;

  const groupHasActive = (group) => group.children?.some((c) => c.items.some((it) => itemIsActive(pathname, it, search)));
  const readOpen = () => { try { return JSON.parse(localStorage.getItem('nav.groups') || '{}'); } catch { return {}; } };
  const [open, setOpen] = useState(readOpen);
  const toggle = (name, currentValue) => setOpen((prev) => {
    const next = { ...prev, [name]: !currentValue };
    try { localStorage.setItem('nav.groups', JSON.stringify(next)); } catch { /* ignore */ }
    return next;
  });

  let modulesDividerShown = false;

  return (
    <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', px: collapsed ? 1 : 1.15, pt: 0.15, pb: 3, overscrollBehavior: 'contain' }}>
      {visibleNav.map((entry) => {
        const showModulesDivider = !collapsed && !searching && !modulesDividerShown && entry.group && entry.group !== 'My Workspace';
        if (showModulesDivider) modulesDividerShown = true;
        if (entry.group) {
          const storedOpen = entry.group in open ? open[entry.group] : (entry.defaultOpen || groupHasActive(entry));
          const opened = searching ? true : (groupsCollapsible ? storedOpen : true);
          return (
            <Box key={entry.group}>
              {showModulesDivider && (
                <Typography sx={{
                  px: 1.25, pt: 1.1, pb: 0.35,
                  fontSize: (t) => t.typography.pxToRem(10),
                  color: 'text.disabled', fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase',
                }}>
                  {fleetDriverText(lang, 'Modules')}
                </Typography>
              )}
              <DepartmentMenu
                entry={entry}
                collapsed={collapsed}
                opened={opened}
                searching={searching}
                groupsCollapsible={groupsCollapsible}
                activeGroup={groupHasActive(entry)}
                displayGroup={fleetDriverText(lang, groupLabel(entry.group))}
                onToggle={toggle}
                onNavigate={onNavigate}
                isStaff={isStaff}
                badges={badges}
              />
            </Box>
          );
        }
        return <SectionBlock key={entry.section} section={entry.section} items={entry.items} collapsed={collapsed} onNavigate={onNavigate} isStaff={isStaff} badges={badges} />;
      })}
      {searching && visibleNav.length === 0 && !collapsed && (
        <Box sx={{ px: 1.5, py: 3, textAlign: 'center' }}>
          <Typography variant="body2" fontWeight={700}>{fleetDriverText(lang, 'No pages found')}</Typography>
          <Typography variant="caption" color="text.secondary">{fleetDriverText(lang, 'Try another module or page name.')}</Typography>
        </Box>
      )}
    </Box>
  );
}

export default function Sidebar({ mobileOpen, onClose, collapsed = false, collapsible = true }) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const width = collapsed ? COLLAPSED_WIDTH : DRAWER_WIDTH;
  const sidebarBg = theme.palette.mode === 'light' ? '#fbfcfe' : '#0e1422';

  const paper = (w) => ({
    width: w,
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    borderRight: `1px solid ${theme.palette.divider}`,
    bgcolor: sidebarBg,
    overflowX: 'hidden',
    transition: theme.transitions.create('width', { duration: 180 }),
  });

  const chrome = (isCollapsed, navigateAway) => (
    <>
      <Box sx={{ flexShrink: 0, pt: 0.5, pb: 0.25 }}>
        <Brand collapsed={isCollapsed} />
        <WorkspaceMode collapsed={isCollapsed} />
        {!isCollapsed && <NavigationSearch value={query} onChange={setQuery} />}
      </Box>
      <NavList collapsed={isCollapsed} groupsCollapsible={collapsible} query={isCollapsed ? '' : query} onNavigate={navigateAway} />
    </>
  );

  return (
    <Box component="nav" sx={{ width: { md: width }, flexShrink: { md: 0 }, transition: theme.transitions.create('width', { duration: 180 }) }}>
      <Drawer
        variant="temporary" open={mobileOpen} onClose={onClose}
        ModalProps={{ keepMounted: true }}
        sx={{ display: { xs: 'block', md: 'none' }, '& .MuiDrawer-paper': paper(DRAWER_WIDTH) }}
      >
        {chrome(false, onClose)}
      </Drawer>
      <Drawer variant="permanent" open sx={{ display: { xs: 'none', md: 'block' }, '& .MuiDrawer-paper': paper(width) }}>
        {chrome(collapsed)}
      </Drawer>
    </Box>
  );
}
