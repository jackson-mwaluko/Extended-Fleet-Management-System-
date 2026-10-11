import { Box, Card, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { Deck, Hero } from '../../components/dashboard/commandUi.jsx';
import { settingsPanelGrey, settingsHeaderGrey } from '../settings/_ui.jsx';

export const workshopPageSx = {
  '& .MuiCard-root:not(.fleetops-hero)': {
    borderRadius: 3,
    border: '1px solid',
    borderColor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.08 : 0.12),
    boxShadow: (t) => t.fleetops?.shadow?.low || 'none',
    backgroundImage: 'none',
  },
  '& .MuiOutlinedInput-root': { borderRadius: '12px' },
  '& .MuiButton-root': { borderRadius: '12px', textTransform: 'none', fontWeight: 700 },
  '& .MuiChip-root': { borderRadius: '9px' },
};

export const workshopTableSx = {
  '& .MuiTableHead-root .MuiTableCell-root': {
    position: 'sticky',
    top: 0,
    zIndex: 2,
    fontWeight: 800,
    fontSize: 12.5,
    py: 1,
    bgcolor: (t) => alpha(t.palette.info.main, t.palette.mode === 'light' ? 0.15 : 0.24),
    boxShadow: (t) => `0 1px 0 ${alpha(t.palette.info.main, 0.2)}`,
  },
  '& .MuiTableBody-root .MuiTableCell-root': {
    py: 0.85,
    borderColor: (t) => alpha(t.palette.divider, 0.55),
  },
};

export const workshopDialogTitleSx = {
  background: (t) => settingsHeaderGrey(t),
  borderBottom: 1,
  borderColor: 'divider',
  fontWeight: 850,
};

export function WorkshopShell({ title, subtitle, action, status, refreshing, onRefresh, refreshLabel, children }) {
  return (
    <Deck label={title}>
      <Hero
        kicker="Workshop"
        title={title}
        lede={subtitle}
        status={status}
        actions={action}
        refreshing={refreshing}
        onRefresh={onRefresh}
        refreshLabel={refreshLabel}
      />
      <Box sx={workshopPageSx}>{children}</Box>
    </Deck>
  );
}

export function WorkshopSection({ title, action, children, dense = false }) {
  return (
    <Card sx={{ mb: 2, overflow: 'hidden' }}>
      <Box sx={{ px: dense ? 1.75 : 2, py: dense ? 1.1 : 1.25, background: (t) => settingsHeaderGrey(t), borderBottom: 1, borderColor: 'divider' }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
          <Typography fontWeight={850} variant="subtitle2">{title}</Typography>
          {action}
        </Stack>
      </Box>
      <Box>{children}</Box>
    </Card>
  );
}

const quietTableSx = {
  '& .MuiTableHead-root .MuiTableCell-root': {
    position: 'sticky',
    top: 0,
    zIndex: 2,
    fontWeight: 700,
    fontSize: 12,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    color: 'text.secondary',
    py: 1.15,
    bgcolor: 'background.paper',
    boxShadow: (t) => `0 1px 0 ${t.palette.divider}`,
  },
  '& .MuiTableBody-root .MuiTableCell-root': {
    py: 1,
    borderColor: (t) => alpha(t.palette.divider, 0.55),
  },
};

export function WorkshopRegisterTable({ headers, rows, renderRow, emptyMessage = 'No records found.', maxHeight = 480, onRowClick, quiet = false }) {
  return (
    <TableContainer sx={{ maxHeight, bgcolor: quiet ? 'transparent' : (t) => settingsPanelGrey(t) }}>
      <Table stickyHeader size="small" sx={quiet ? quietTableSx : workshopTableSx}>
        <TableHead>
          <TableRow>{headers.map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id} hover onClick={onRowClick ? () => onRowClick(row) : undefined} sx={onRowClick ? { cursor: 'pointer' } : undefined}>
              {renderRow(row).map((cell, i) => <TableCell key={`${row.id}-${i}`}>{cell}</TableCell>)}
            </TableRow>
          ))}
          {!rows.length && (
            <TableRow>
              <TableCell colSpan={headers.length}>
                <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>{emptyMessage}</Typography>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

export function WorkshopSubTabs({ tabs, value, onChange }) {
  return (
    <Paper variant="outlined" sx={{ mb: 2, borderRadius: 2.5, overflow: 'hidden' }}>
      <Stack direction="row" spacing={0.5} sx={{ px: 0.75, py: 0.5, overflowX: 'auto', bgcolor: (t) => settingsPanelGrey(t) }}>
        {tabs.map((tab) => {
          const active = value === tab.value;
          return (
            <Box
              key={tab.value}
              component="button"
              type="button"
              onClick={() => onChange(tab.value)}
              sx={{
                border: 0, cursor: 'pointer', bgcolor: active ? 'background.paper' : 'transparent',
                color: active ? 'primary.main' : 'text.secondary',
                borderRadius: 2, px: 1.5, py: 0.85, minWidth: 'max-content', font: 'inherit',
                boxShadow: active ? 1 : 0,
                '&:hover': { bgcolor: active ? 'background.paper' : 'action.hover' },
              }}
            >
              <Typography variant="body2" fontWeight={active ? 800 : 600}>{tab.label}</Typography>
            </Box>
          );
        })}
      </Stack>
    </Paper>
  );
}
