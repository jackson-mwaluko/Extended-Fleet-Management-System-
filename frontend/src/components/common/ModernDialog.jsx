/*
 * The app's dialog, in the FleetOps design language. Pages import Dialog,
 * DialogTitle and DialogActions from here instead of @mui/material:
 *
 *   <Dialog open onClose={close} maxWidth="sm" fullWidth>
 *     <DialogTitle subtitle="Register a new supplier">Add supplier</DialogTitle>
 *     <DialogContent>…</DialogContent>
 *     <DialogActions><Button onClick={close}>Cancel</Button><Button variant="contained">Save</Button></DialogActions>
 *   </Dialog>
 *
 * A plain-text title becomes the header card: an icon tile (picked from the
 * title's words unless `icon` is given), the title and an optional subtitle, a
 * faint illustration and a round close button. A title with its own layout keeps
 * it on the tinted band. Field labels sit above the fields. In the button row,
 * Cancel-style text buttons are outlined and the main save button gets a check.
 * <DialogSection icon title> heads a group of fields.
 */
import { Children, cloneElement, createContext, forwardRef, isValidElement, useContext, useId } from 'react';
import {
  Box, Button, Dialog as MuiDialog, DialogActions as MuiDialogActions, DialogTitle as MuiTitle, IconButton, InputAdornment, Stack, Typography,
} from '@mui/material';
import { alpha, createTheme, ThemeProvider, useTheme } from '@mui/material/styles';

const FALLBACK_THEME = createTheme();
import CloseIcon from '@mui/icons-material/CloseRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import AddIcon from '@mui/icons-material/AddCircleOutlineRounded';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import StoreIcon from '@mui/icons-material/StorefrontOutlined';
import WarehouseIcon from '@mui/icons-material/WarehouseOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import FuelIcon from '@mui/icons-material/LocalGasStationOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOtherOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import ApproveIcon from '@mui/icons-material/TaskAltRounded';
import BlockIcon from '@mui/icons-material/BlockRounded';
import NoteIcon from '@mui/icons-material/EditNoteRounded';
import TuneIcon from '@mui/icons-material/TuneRounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import ShieldIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import CartIcon from '@mui/icons-material/ShoppingCartOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import QrIcon from '@mui/icons-material/QrCode2Rounded';
import ChatIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import AssignIcon from '@mui/icons-material/AssignmentIndOutlined';
import ArticleIcon from '@mui/icons-material/ArticleOutlined';
import { TYPE } from '../../theme/typeScale.js';

export { DialogContent, DialogContentText } from '@mui/material';

const DialogContext = createContext({ onClose: null, small: false, titleId: undefined });

// The first match wins, so the more specific words come first.
const ICON_RULES = [
  [/\b(delete|remove|discard)\b/i, DeleteIcon],
  [/\b(reject|decline|cancel|block|suspend|revoke)\b/i, BlockIcon],
  [/\b(approv|sign[- ]?off|confirm|verify|accept)/i, ApproveIcon],
  [/\b(supplier|vendor|quot|rfq)/i, StoreIcon],
  [/\b(store|warehouse|yard|bin|stocktake)/i, WarehouseIcon],
  [/\b(stock|item|part|inventory|ppe|toner)/i, InventoryIcon],
  [/\b(purchase|order|requisition|lpo|po\b|procure)/i, CartIcon],
  [/\b(pay|payment|advance|salary|payroll|deduction|loan|cash|bank)/i, PaymentsIcon],
  [/\b(invoice|bill|receipt|expense|charge|journal|budget|cost)/i, ReceiptIcon],
  [/\b(fuel|litre|pump|station)/i, FuelIcon],
  [/\b(truck|vehicle|trailer|fleet|tyre|tire)/i, TruckIcon],
  [/\b(trip|route|cargo|shipment|load|dispatch)/i, RouteIcon],
  [/\b(driver|user|employee|staff|person|member|contact|account|login)/i, PersonIcon],
  [/\b(team|department|group|role)/i, GroupsIcon],
  [/\b(assign|hand ?over|allocate)/i, AssignIcon],
  [/\b(asset|device|laptop|printer|licen|subscription)/i, DevicesIcon],
  [/\b(maintenance|repair|job|service|workshop|inspection)/i, BuildIcon],
  [/\b(incident|hazard|safety|sheq|risk|drill|audit)/i, ShieldIcon],
  [/\b(schedule|calendar|date|leave|shift|period)/i, CalendarIcon],
  [/\b(upload|import|attach|photo)/i, UploadIcon],
  [/\b(document|file|report|certificate|permit|policy|contract)/i, DocIcon],
  [/\b(qr|label|code)\b/i, QrIcon],
  [/\b(note|reason|comment|remark)/i, NoteIcon],
  [/\b(message|chat|reply)/i, ChatIcon],
  [/\b(setting|configure|rule|threshold)/i, TuneIcon],
  [/\b(edit|update|change|rename)\b/i, EditIcon],
  [/\b(new|add|create|register|record)\b/i, AddIcon],
];
const DANGER = /\b(delete|remove|discard|reject|revoke)\b/i;

/** The icon for a dialog title (pure). */
export function iconForTitle(text) {
  const t = String(text || '');
  return (ICON_RULES.find(([re]) => re.test(t)) || [null, ArticleIcon])[1];
}

/** The text of a title made only of strings and numbers, else null (pure). */
export function plainText(children) {
  const parts = Children.toArray(children);
  if (!parts.length || parts.some((p) => typeof p !== 'string' && typeof p !== 'number')) return null;
  return parts.join('').trim() || null;
}

/** Field labels sit above the field, never inside it; the field shows its placeholder. */
export const labelsAbove = (given) => {
  // Outside the app theme (as in tests) MUI passes an empty outer theme.
  const outer = given && given.palette ? given : FALLBACK_THEME;
  const own = outer.components || {};
  return {
    ...outer,
    components: {
      ...own,
      MuiInputLabel: {
        ...own.MuiInputLabel,
        defaultProps: { ...own.MuiInputLabel?.defaultProps, shrink: true },
        styleOverrides: {
          ...own.MuiInputLabel?.styleOverrides,
          root: (args) => {
            const base = own.MuiInputLabel?.styleOverrides?.root;
            return {
              ...(typeof base === 'function' ? base(args) : base),
              fontSize: outer.typography.body2.fontSize,
              fontWeight: 700,
              color: outer.palette.text.primary,
              '&.MuiInputLabel-outlined.MuiInputLabel-shrink': { transform: 'translate(2px, -24px) scale(1)' },
                  '&.Mui-focused': { color: outer.palette.primary.main },
              '&.Mui-error': { color: outer.palette.error.main },
            };
          },
        },
      },
      MuiOutlinedInput: {
        ...own.MuiOutlinedInput,
        defaultProps: { ...own.MuiOutlinedInput?.defaultProps, notched: false },
      },
      MuiInputBase: {
        ...own.MuiInputBase,
        styleOverrides: {
          ...own.MuiInputBase?.styleOverrides,
          // The label is always shown, so an example inside an empty field is too:
          // keep it faint so it never reads as a value already filled in.
          input: {
            ...own.MuiInputBase?.styleOverrides?.input,
            '&::placeholder': { color: outer.palette.text.primary, opacity: outer.palette.mode === 'dark' ? 0.3 : 0.34 },
          },
        },
      },
      MuiFormControl: {
        ...own.MuiFormControl,
        styleOverrides: {
          ...own.MuiFormControl?.styleOverrides,
          // Room above an outlined field for its label.
          root: { '&:has(> .MuiInputLabel-outlined)': { marginTop: 24 } },
        },
      },
    },
  };
};

/** The dialog: a rounded card with the app's header, labels above fields and a styled button row. */
export const Dialog = forwardRef(function Dialog({ children, onClose, PaperProps, maxWidth = 'sm', ...props }, ref) {
  const small = maxWidth === 'xs';
  // The title names the dialog, as MUI's own DialogTitle does.
  const ownId = useId();
  const titleId = props['aria-labelledby'] || ownId;
  return (
    <DialogContext.Provider value={{ onClose, small, titleId }}>
      <MuiDialog
        ref={ref}
        onClose={onClose}
        maxWidth={maxWidth}
        {...props}
        aria-labelledby={titleId}
        PaperProps={{
          ...PaperProps,
          sx: [
            { '& .MuiDialogContent-root': { px: { xs: 2.25, md: small ? 2.75 : 3.5 } }, '& .MuiDialogActions-root': { px: { xs: 2.25, md: small ? 2.75 : 3.5 } } },
            ...(Array.isArray(PaperProps?.sx) ? PaperProps.sx : [PaperProps?.sx]),
          ],
        }}
      >
        <ThemeProvider theme={labelsAbove}>{children}</ThemeProvider>
      </MuiDialog>
    </DialogContext.Provider>
  );
});

/** A soft wave and a large faint copy of the icon, drawn on the right of the header. */
export function HeaderArt({ icon: Icon, color }) {
  return (
    <Box aria-hidden sx={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', display: { xs: 'none', sm: 'block' } }}>
      <Box component="svg" viewBox="0 0 400 120" preserveAspectRatio="none" sx={{ position: 'absolute', right: 0, bottom: 0, width: '55%', height: '100%' }}>
        <path d="M0 120 C 90 116, 150 108, 230 88 S 360 60, 400 74 L 400 120 Z" fill={alpha(color, 0.10)} />
        <path d="M90 120 C 170 114, 230 116, 300 98 S 380 84, 400 92 L 400 120 Z" fill={alpha(color, 0.12)} />
      </Box>
      <Icon sx={{ position: 'absolute', right: { sm: 72, md: 92 }, bottom: -14, fontSize: 118, color: alpha(color, 0.13) }} />
    </Box>
  );
}

/**
 * The dialog header. Plain text becomes the header card; anything else keeps its
 * own layout on the tinted band. `icon` and `subtitle` are optional.
 */
export function DialogTitle({ children, icon, subtitle, tone, sx, id, ...props }) {
  const theme = useTheme();
  const { onClose, small, titleId: ctxTitleId } = useContext(DialogContext);
  const ownTitleId = useId();
  const titleId = id || ctxTitleId || ownTitleId;
  const text = plainText(children);
  if (!text) {
    // A custom title layout (often with its own close button): keep it as it is.
    return <MuiTitle sx={sx} id={id} {...props}>{children}</MuiTitle>;
  }
  const Icon = icon || iconForTitle(text);
  const danger = tone === 'danger' || (!tone && DANGER.test(text));
  const c = danger ? theme.palette.error.main : theme.palette.primary.main;
  const dark = danger ? theme.palette.error.dark : theme.palette.primary.dark;
  return (
    <Box {...props} component="header"
      sx={{ position: 'relative', px: { xs: 2.25, md: small ? 2.75 : 3.5 }, py: small ? 1.75 : 2.25, backgroundImage: `linear-gradient(110deg, ${alpha(c, 0.13)} 0%, ${alpha(c, 0.05)} 55%, ${alpha(c, 0.16)} 100%)`, borderBottom: 1, borderColor: alpha(theme.palette.text.primary, 0.07) }}>
      <HeaderArt icon={Icon} color={c} />
      <Stack direction="row" spacing={small ? 1.5 : 2} alignItems="center" sx={{ position: 'relative', pr: onClose ? 6 : 0 }}>
        <Box sx={{ width: small ? 42 : 52, height: small ? 42 : 52, borderRadius: small ? '13px' : '15px', display: 'grid', placeItems: 'center', color: '#fff', backgroundImage: `linear-gradient(135deg, ${c}, ${dark})`, boxShadow: `0 8px 18px ${alpha(c, 0.3)}`, flexShrink: 0 }}>
          <Icon sx={{ fontSize: small ? 22 : 28 }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h2" id={titleId} sx={{ fontSize: small ? TYPE.section + 3 : TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{text}</Typography>
          {subtitle && <Typography color="text.secondary" sx={{ fontSize: TYPE.body, mt: 0.25 }}>{subtitle}</Typography>}
        </Box>
      </Stack>
      {onClose && (
        <IconButton aria-label="Close dialog" onClick={(e) => onClose(e, 'closeButton')} size={small ? 'small' : 'medium'}
          sx={{ position: 'absolute', top: small ? 12 : 16, right: small ? 12 : 16, bgcolor: 'background.paper', boxShadow: 2, '&:hover': { bgcolor: 'background.paper' } }}>
          <CloseIcon fontSize={small ? 'small' : 'medium'} />
        </IconButton>
      )}
    </Box>
  );
}

const SAVE_WORDS = /^(save|create|add|submit|confirm|approve|record|update|done|apply|assign|register|post|issue|send|book|schedule|close|complete|mark|accept|receive|transfer|generate)\b/i;
const textOf = (node) => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(textOf).join('') : isValidElement(node) ? textOf(node.props.children) : '');

/** The button row: Cancel-style text buttons outlined, and a check on the main save button. */
export function DialogActions({ children, sx, ...props }) {
  const theme = useTheme();
  const p = theme.palette.primary.main;
  const styled = Children.map(children, (child) => {
    if (!isValidElement(child) || child.type !== Button) return child;
    const { variant, color, startIcon, endIcon, disabled } = child.props;
    if (variant === 'contained' && (!color || color === 'primary') && !startIcon && !endIcon && SAVE_WORDS.test(textOf(child.props.children).trim())) {
      return cloneElement(child, { startIcon: <CheckIcon /> });
    }
    if ((!variant || variant === 'text') && (!color || color === 'primary' || color === 'inherit') && !disabled) {
      return cloneElement(child, { variant: 'outlined' });
    }
    return child;
  });
  return (
    <MuiDialogActions {...props}
      sx={[{
        '& .MuiButton-outlined': { borderWidth: 1.5, '&:hover': { borderWidth: 1.5 } },
        '& .MuiButton-containedPrimary:not(.Mui-disabled)': { backgroundImage: `linear-gradient(135deg, ${alpha(theme.palette.primary.light || p, 0.95)}, ${p} 45%, ${theme.palette.primary.dark})`, boxShadow: `0 8px 18px ${alpha(p, 0.28)}` },
      }, ...(Array.isArray(sx) ? sx : [sx])]}>
      {styled}
    </MuiDialogActions>
  );
}

/** A heading for a group of fields inside a dialog: an icon tile and a title, with a line above after the first. */
/** An icon at the start of a field: `InputProps={{ startAdornment: fieldIcon(PhoneIcon) }}`. */
export function fieldIcon(Icon) {
  return (
    <InputAdornment position="start">
      <Icon aria-hidden sx={{ fontSize: 20, color: 'text.secondary' }} />
    </InputAdornment>
  );
}

export function DialogSection({ icon: Icon, title, children, first = false }) {
  return (
    <Box sx={{ ...(first ? {} : { mt: 2.5, pt: 2.5, borderTop: 1, borderColor: 'divider' }) }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 0.5 }}>
        {Icon && <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon fontSize="small" /></Box>}
        <Typography component="h3" sx={{ fontSize: TYPE.section + 2, fontWeight: 850, color: (t) => (t.palette.mode === 'light' ? t.palette.primary.dark : t.palette.text.primary) }}>{title}</Typography>
      </Stack>
      {children}
    </Box>
  );
}
