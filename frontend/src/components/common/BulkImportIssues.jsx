import { Alert, AlertTitle, Box, Button, Stack, Typography } from '@mui/material';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { bulkImportRowLabel, describeBulkImportIssue, isBulkImportRowError } from '../../utils/bulkImport.js';

const PANEL_LIMIT = 4;

export const importErrorRowSx = {
  bgcolor: (t) => (t.palette.mode === 'light' ? '#fef2f2' : 'rgba(239, 68, 68, 0.1)'),
  '& > td:first-of-type': { boxShadow: (t) => `inset 3px 0 0 ${t.palette.error.main}` },
};

/** Summary of blocked rows shown above the preview table. */
export function ImportIssuesPanel({ rows = [], onShowRows }) {
  const issues = rows.filter(isBulkImportRowError);
  if (!issues.length) return null;
  return (
    <Alert
      severity="error"
      sx={{ mb: 2, '& .MuiAlert-message': { width: '100%' } }}
      action={onShowRows && (
        <Button color="inherit" size="small" onClick={onShowRows} sx={{ whiteSpace: 'nowrap' }}>Show these rows</Button>
      )}
    >
      <AlertTitle sx={{ fontWeight: 800 }}>
        {issues.length === 1 ? "1 row can't be imported" : `${issues.length} rows can't be imported`}
      </AlertTitle>
      <Stack spacing={1}>
        {issues.slice(0, PANEL_LIMIT).map((row) => {
          const { problem, fix } = describeBulkImportIssue(row);
          const label = bulkImportRowLabel(row);
          return (
            <Box key={row.row}>
              <Typography variant="body2" fontWeight={700}>
                Row {row.row}{label ? ` · ${label}` : ''}: <Box component="span" fontWeight={500}>{problem}</Box>
              </Typography>
              <Typography variant="caption" display="block" sx={{ opacity: 0.85 }}>How to fix: {fix}</Typography>
            </Box>
          );
        })}
        {issues.length > PANEL_LIMIT && (
          <Typography variant="caption">…and {issues.length - PANEL_LIMIT} more. Use “Show these rows” to see them all.</Typography>
        )}
      </Stack>
    </Alert>
  );
}

/** Message cell: blocked rows get the problem in red plus a fix hint. */
export function ImportRowMessage({ row }) {
  if (!isBulkImportRowError(row)) return <Typography variant="caption">{row.message}</Typography>;
  const { problem, fix } = describeBulkImportIssue(row);
  return (
    <Stack direction="row" spacing={0.75} alignItems="flex-start">
      <ErrorOutlineIcon color="error" sx={{ fontSize: 16, mt: 0.2, flexShrink: 0 }} />
      <Box>
        <Typography variant="caption" display="block" color="error.main" fontWeight={700} lineHeight={1.45}>{problem}</Typography>
        <Typography variant="caption" display="block" color="text.secondary" lineHeight={1.45}>Fix: {fix}</Typography>
      </Box>
    </Stack>
  );
}
