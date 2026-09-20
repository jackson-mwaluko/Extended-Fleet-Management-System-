import DashboardIcon from '@mui/icons-material/SpaceDashboardOutlined';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import LocalShippingFleetIcon from '@mui/icons-material/LocalShippingOutlined';
import DirectionsBusIcon from '@mui/icons-material/DirectionsBusOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import ShieldMoonIcon from '@mui/icons-material/ShieldOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import QueryStatsIcon from '@mui/icons-material/QueryStatsOutlined';
import ForumIcon from '@mui/icons-material/ForumOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import CardMembershipIcon from '@mui/icons-material/CardMembershipOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import StorefrontIcon from '@mui/icons-material/StorefrontOutlined';
import MenuBookIcon from '@mui/icons-material/MenuBookOutlined';
import AccountTreeIcon from '@mui/icons-material/AccountTreeOutlined';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUserOutlined';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import BarChartIcon from '@mui/icons-material/BarChartOutlined';
import NotificationsIcon from '@mui/icons-material/NotificationsOutlined';
import GroupIcon from '@mui/icons-material/GroupOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheckOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import StickyNote2Icon from '@mui/icons-material/StickyNote2Outlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import PeopleAltIcon from '@mui/icons-material/PeopleAltOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import PersonRemoveIcon from '@mui/icons-material/PersonRemoveAlt1Outlined';
import ApartmentIcon from '@mui/icons-material/ApartmentOutlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import BeachAccessIcon from '@mui/icons-material/BeachAccessOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import SummarizeIcon from '@mui/icons-material/SummarizeOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import EventNoteIcon from '@mui/icons-material/EventNoteOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLongOutlined';
import RequestQuoteIcon from '@mui/icons-material/RequestQuoteOutlined';
import AccountBalanceIcon from '@mui/icons-material/AccountBalanceOutlined';
import RuleIcon from '@mui/icons-material/RuleOutlined';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import SavingsIcon from '@mui/icons-material/SavingsOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import LockPersonIcon from '@mui/icons-material/LockPersonOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import DifferenceIcon from '@mui/icons-material/DifferenceOutlined';
import DiversityIcon from '@mui/icons-material/Diversity3Outlined';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import DriveFolderUploadIcon from '@mui/icons-material/DriveFolderUploadOutlined';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScannerOutlined';
import ViewKanbanIcon from '@mui/icons-material/ViewKanbanOutlined';
import GroupsIcon from '@mui/icons-material/GroupOutlined';

// One navigation definition for the consolidated FleetOps app. General employees use
// My Workspace and one Report an Issue flow. Departmental tools live inside
// collapsible module groups, matching the Treasury navigation behaviour.
export const NAV = [
  { group: 'My Workspace', icon: DashboardIcon, defaultOpen: true, children: [
    { section: 'Daily Work', items: [
      { label: 'My Dashboard', path: '/', icon: DashboardIcon, exact: true, hideForRoles: ['TRANSPORT_COORDINATOR'] },
      // Drivers get one home: My Dashboard (their truck + trip). The generic
      // cross-department My Desk inbox doesn't apply to a single-truck role.
      { label: 'My Desk', path: '/my-desk', icon: PlaylistAddCheckIcon, hideForRoles: ['TRANSPORT_COORDINATOR', 'DRIVER'] },
      // Core job workspaces are role-owned and must never disappear just because
      // an older account is missing a newly introduced FleetAccessGrant row.
      { label: 'My Transport Desk', path: '/fleet/my-fleet', icon: LocalShippingFleetIcon, roles: ['TRANSPORT_COORDINATOR'], exact: true, queryExact: true },
      { label: 'My Trucks', path: '/fleet/my-trucks', icon: LocalShippingFleetIcon, roles: ['TRANSPORT_COORDINATOR'] },
      { label: 'Fines', path: '/fleet/fines', icon: GavelIcon, roles: ['TRANSPORT_COORDINATOR'] },
      { label: 'Overstay', path: '/fleet/my-overstay', icon: HourglassTopIcon, roles: ['TRANSPORT_COORDINATOR'] },
      { label: 'Fleet Reports', path: '/fleet/reports', icon: SummarizeIcon, roles: ['TRANSPORT_COORDINATOR'] },
      // Trip history: a driver gets their own truck's history; a TC gets the
      // safari milestone/tonnage register already built for their fleet.
      { label: 'Trip History', path: '/fleet/driver/trip-history', icon: HistoryIcon, roles: ['DRIVER'] },
      { label: 'Trip History', path: '/fleet/my-fleet/reports?tab=SAFARIS', icon: HistoryIcon, roles: ['TRANSPORT_COORDINATOR'] },
      // 'My Truck' (/fleet/driver) renders the exact same DriverWorkspace page
      // as My Dashboard for a DRIVER — one nav entry only, no duplicate menu item.
      { label: 'Report an Issue', path: '/report', icon: ReportProblemIcon },
      { label: 'Safety Observation', path: '/sheq/observe', icon: HealthAndSafetyIcon },
      { label: 'My Reported Issues', path: '/issues/my', icon: FactCheckIcon },
    ]},
    { section: 'Self Service', items: [
      { label: 'My Assets', path: '/assets', icon: DevicesIcon, hideForStaff: true },
      { label: 'My Requests', path: '/requests', icon: InboxIcon, hideForStaff: true },
      { label: 'My Attendance', path: '/attendance', icon: HistoryIcon, hrPerm: 'attendance.self.view', hideForRoles: ['DRIVER'] },
      { label: 'My Leave', path: '/leave/my', icon: BeachAccessIcon, hrPerm: 'leave.self.view' },
      { label: 'My Payslips', path: '/payroll/payslips', icon: ReceiptLongIcon },
      { label: 'Salary Advance', path: '/advances', icon: PaymentsIcon, hrPerm: 'advance.self.view' },
      { label: 'Employee Loans', path: '/loans', icon: AccountBalanceIcon, hrPerm: 'advance.self.view' },
    ]},
    { section: 'Personal', items: [
      { label: 'My Notes', path: '/notes', icon: StickyNote2Icon },
      { label: 'Notifications', path: '/notifications', icon: NotificationsIcon },
    ]},
  ]},

  { group: 'ICT Operations', icon: DevicesIcon, defaultOpen: false, children: [
    { section: 'Overview & Support', items: [
      { label: 'ICT Dashboard', path: '/ict', icon: InsightsIcon, permission: 'ict.dashboard.view', exact: true },
      { label: 'ICT Issue Queue', path: '/ict/issues', icon: ConfirmationNumberIcon, permission: 'ict.ticket.view' },
      { label: 'My ICT Queue', path: '/ict/my-queue', icon: PlaylistAddCheckIcon, permission: 'ict.ticket.view' },
    ]},
    { section: 'Assets & Inventory', items: [
      { label: 'Asset Management', path: '/assets', icon: DevicesIcon, permission: 'ict.asset.view' },
      { label: 'Asset Assignments', path: '/assignments', icon: AssignmentIndIcon, permission: 'ict.asset.manage' },
      { label: 'Asset Requests', path: '/requests', icon: InboxIcon, anyPermission: ['ict.asset.view', 'ict.asset.manage'] },
      { label: 'Asset Categories', path: '/asset-categories', icon: CategoryIcon, permission: 'ict.asset.manage' },
      { label: 'Inventory', path: '/inventory', icon: Inventory2Icon, permission: 'ict.inventory.manage' },
      { label: 'Printers and Toners', path: '/printers', icon: PrintIcon, anyPermission: ['ict.asset.manage', 'ict.inventory.manage'] },
      { label: 'Preventive Maintenance', path: '/maintenance', icon: BuildIcon, anyPermission: ['ict.asset.manage', 'ict.dashboard.view'] },
    ]},
    { section: 'Services & Knowledge', items: [
      { label: 'Subscriptions and Licences', path: '/subscriptions', icon: CardMembershipIcon, permission: 'ict.dashboard.view' },
      { label: 'Vendors', path: '/vendors', icon: StorefrontIcon, permission: 'ict.dashboard.view' },
      { label: 'ICT Projects', path: '/projects', icon: AccountTreeIcon, permission: 'ict.dashboard.view' },
      { label: 'Knowledge Base', path: '/knowledge', icon: MenuBookIcon, permission: 'ict.dashboard.view' },
      { label: 'ICT Documents', path: '/portal', icon: StickyNote2Icon, permission: 'ict.dashboard.view' },
    ]},
    { section: 'Reporting', items: [
      { label: 'ICT Reports', path: '/reports', icon: BarChartIcon, permission: 'ict.dashboard.view' },
    ]},
  ]},

  { group: 'SHEQ', icon: HealthAndSafetyIcon, defaultOpen: false, children: [
    { section: 'Overview', items: [
      { label: 'SHEQ Dashboard', path: '/sheq', icon: InsightsIcon, moduleDashboard: true, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'], exact: true },
      { label: 'My SHEQ Desk', path: '/sheq/desk', icon: InboxIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
    ]},
    { section: 'Safety', items: [
      { label: 'Incident & Near Miss Cases', path: '/sheq/issues?scope=team&areas=SAFETY,HEALTH,ENVIRONMENT,QUALITY,SECURITY', icon: ReportProblemIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Safety Observations', path: '/sheq/observations', icon: HealthAndSafetyIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Corrective Actions (CAPA)', path: '/sheq/actions', icon: PlaylistAddCheckIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
    ]},
    { section: 'Fleet Safety', items: [
      { label: 'Driver & Truck Safety', path: '/sheq/fleet-safety', icon: LocalShippingIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Driver Safety Coaching', path: '/sheq/driver-coaching', icon: DiversityIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Emergency Reports', path: '/fleet/emergencies', icon: ReportProblemIcon, fleetPerm: 'fleet.emergency.manage' },
    ]},
    { section: 'Risk & Inspections', items: [
      { label: 'Hazards & Risk', path: '/sheq/risk-register', icon: HealthAndSafetyIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Permit to Work', path: '/sheq/permits', icon: GavelIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Inspections', path: '/sheq/inspections', icon: FactCheckIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
    ]},
    { section: 'Assurance', items: [
      { label: 'Toolbox Talks', path: '/sheq/toolbox-talks', icon: DiversityIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Environment', path: '/sheq/environment', icon: HealthAndSafetyIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Quality & NCR', path: '/sheq/quality', icon: VerifiedUserIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Assurance Centre', path: '/sheq/assurance', icon: ShieldMoonIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Governance & Readiness', path: '/sheq/governance', icon: GroupsIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'SHEQ Registers', path: '/sheq/registers', icon: EventNoteIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
    ]},
    { section: 'Reports & Admin', items: [
      { label: 'SHEQ Reports', path: '/sheq/reports', icon: SummarizeIcon, roles: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'SHEQ Settings', path: '/sheq/settings', icon: TuneIcon, roles: ['SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
    ]},
  ]},

  { group: 'Workshop and Maintenance', icon: BuildIcon, defaultOpen: false, children: [
    { section: 'Overview & Control', items: [
      { label: 'Workshop Dashboard', path: '/workshop', icon: DashboardIcon, roles: ['DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Workshop Issue Queue', path: '/workshop/issues', icon: PlaylistAddCheckIcon, roles: ['DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_COORDINATOR', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
    ]},
    { section: 'Maintenance & Insights', items: [
      { label: 'Maintenance Plans', path: '/workshop/maintenance-plans', icon: CalendarMonthIcon, roles: ['DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Workshop Assets', path: '/workshop/assets', icon: Inventory2Icon, roles: ['DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Workshop Analytics', path: '/workshop/analytics', icon: QueryStatsIcon, roles: ['DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
    ]},
  ]},

  { group: 'People and Payroll', icon: DiversityIcon, defaultOpen: false, children: [
    { section: 'Human Resources', items: [
      { label: 'HR Dashboard', path: '/hr/dashboard', icon: InsightsIcon, roles: ['HR_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Employees', path: '/hr/employees', icon: PeopleAltIcon, hrAnyPerm: ['hr.employee.create', 'hr.employee.edit', 'hr.employee.export'] },
      { label: 'Onboarding', path: '/hr/onboarding', icon: PersonAddIcon, hrPerm: 'hr.onboarding.manage' },
      { label: 'Offboarding', path: '/hr/offboarding', icon: PersonRemoveIcon, hrPerm: 'hr.offboarding.manage' },
      { label: 'Organization', path: '/hr/organization', icon: ApartmentIcon, hrPerm: 'hr.organization.manage' },
    ]},
    { section: 'Leave', items: [
      { label: 'Leave Approvals', path: '/leave/approvals', icon: FactCheckIcon, hrAnyPerm: ['leave.team.approve', 'leave.hr.manage'] },
      { label: 'Team Calendar', path: '/leave/calendar', icon: CalendarMonthIcon, hrPerm: 'leave.team.view' },
      { label: 'Leave Reports', path: '/leave/reports', icon: SummarizeIcon, hrPerm: 'leave.report.view' },
      { label: 'Leave Configuration', path: '/leave/config', icon: EventNoteIcon, hrPerm: 'leave.policy.manage' },
    ]},
    { section: 'Payroll', items: [
      { label: 'Payroll Dashboard', path: '/payroll', icon: PaymentsIcon, moduleDashboard: true, roles: ['HR_MANAGER', 'FINANCE_MANAGER', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Payroll Runs', path: '/payroll/runs', icon: FactCheckIcon, roles: ['HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO', 'SUPER_ADMIN'], payrollAnyPerm: ['payroll.run.review','payroll.run.create'] },
      { label: 'Salary Structures', path: '/payroll/salary', icon: RequestQuoteIcon, roles: ['HR_MANAGER', 'FINANCE_MANAGER', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO', 'SUPER_ADMIN'], payrollAnyPerm: ['payroll.salary.view','payroll.salary.manage'] },
      { label: 'Loans and Advances', path: '/payroll/loans', icon: DifferenceIcon, roles: ['HR_MANAGER', 'FINANCE_MANAGER', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO', 'SUPER_ADMIN'], payrollAnyPerm: ['payroll.salary.view','payroll.salary.manage'] },
      { label: 'Driver Trips', path: '/payroll/driver-trips', icon: LocalShippingIcon, roles: ['HR_MANAGER', 'FINANCE_MANAGER', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO', 'SUPER_ADMIN'], payrollAnyPerm: ['payroll.driverinput.manage','payroll.tripinput.approve'] },
      { label: 'Statutory and Bank', path: '/payroll/statutory', icon: AccountBalanceIcon, roles: ['HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO', 'SUPER_ADMIN'], payrollAnyPerm: ['payroll.statutorystatement.generate','payroll.bank.view','payroll.statutory.configure'] },
      { label: 'Payroll Configuration', path: '/payroll/config', icon: TuneIcon, roles: ['HR_MANAGER', 'FINANCE_MANAGER', 'SUPER_ADMIN'], payrollPerm: 'payroll.configure' },
      { label: 'Payroll Access', path: '/payroll/access', icon: LockPersonIcon, roles: ['ICT_ADMIN', 'SUPER_ADMIN'] },
    ]},
    { section: 'Advances and Loans', items: [
      { label: 'Advance Approvals', path: '/advances/approvals', icon: FactCheckIcon, hrAnyPerm: ['advance.team.review', 'advance.hr.review', 'advance.finance.review', 'advance.final.approve', 'advance.disburse'] },
      { label: 'Advance Policy', path: '/advances/policy', icon: TuneIcon, hrPerm: 'advance.configure' },
      { label: 'Management Dashboard', path: '/management/dashboard', icon: InsightsIcon, moduleDashboard: true, roles: ['HR_MANAGER', 'FINANCE_MANAGER', 'GENERAL_MANAGER', 'GCFO', 'GCEO', 'SUPER_ADMIN'] },
    ]},
    { section: 'Attendance', items: [
      { label: 'Team Attendance', path: '/attendance/team', icon: FactCheckIcon, hrPerm: 'attendance.team.view' },
      { label: 'Attendance Dashboard', path: '/attendance/dashboard', icon: InsightsIcon, moduleDashboard: true, hrPerm: 'attendance.report.view' },
      { label: 'Shift Configuration', path: '/attendance/config', icon: TuneIcon, hrPerm: 'attendance.shift.manage' },
    ]},
  ]},

  { group: 'Treasury', icon: AccountBalanceWalletIcon, defaultOpen: false, children: [
    { section: 'Overview & Queues', items: [
      { label: 'Treasury Dashboard', path: '/treasury', icon: InsightsIcon, perm: 'treasury.dashboard.view', exact: true, moduleDashboard: true },
      { label: 'Payment Queue', path: '/treasury/queue', icon: PlaylistAddCheckIcon, perm: 'treasury.dashboard.view', badge: 'pendingTreasury' },
      { label: 'Payroll Queue', path: '/treasury/payroll-queue', icon: PaymentsIcon, perm: 'treasury.payroll.receive', badge: 'payrollAwaiting' },
    ]},
    { section: 'Payments & Banking', items: [
      { label: 'Payment Requests', path: '/treasury/payments', icon: ReceiptLongIcon, perm: 'treasury.payment.create' },
      { label: 'Payment Batches', path: '/treasury/batches', icon: LayersIcon, perm: 'treasury.paymentbatch.create' },
      { label: 'Petty Cash', path: '/treasury/petty-cash', icon: SavingsIcon, perm: 'treasury.pettycash.manage' },
      { label: 'Beneficiaries', path: '/treasury/beneficiaries', icon: DiversityIcon, perm: 'treasury.beneficiary.view' },
      { label: 'Bank Accounts', path: '/treasury/bank-accounts', icon: AccountBalanceIcon, perm: 'treasury.bankaccount.view' },
    ]},
    { section: 'Planning & Control', items: [
      { label: 'Cash Flow', path: '/treasury/cash-flow', icon: TimelineIcon, perm: 'treasury.cashflow.view' },
      { label: 'Reconciliation', path: '/treasury/reconciliation', icon: RuleIcon, perm: 'treasury.reconciliation.manage' },
    ]},
    { section: 'Administration', items: [
      { label: 'Treasury Access', path: '/treasury/access', icon: LockPersonIcon, perm: 'treasury.configuration.manage' },
    ]},
  ]},

  { group: 'Fleet and Transport', icon: LocalShippingFleetIcon, defaultOpen: false, children: [
    { section: 'Overview', items: [
      { label: 'Fleet Dashboard', path: '/fleet', icon: InsightsIcon, fleetPerm: 'fleet.dashboard.view', exact: true, moduleDashboard: true },
      { label: 'Operations Control Centre', path: '/fleet/control-centre', icon: ViewKanbanIcon, fleetPerm: 'fleet.dashboard.view' },
      { label: 'Operations Control Tower', path: '/fleet/operations-control-tower', icon: InsightsIcon, fleetPerm: 'fleet.controltower.view' },
    ]},
    // The four things done daily — create a trip, assign a driver, assign a
    // TC, hook a truck to a trailer — grouped together and promoted right
    // after the dashboards, instead of split across "Fleet Assets & People"
    // and "Trips & Routes" further down the sidebar.
    { section: 'Dispatch & Assignments', items: [
      { label: 'Trips', path: '/fleet/trips', icon: RouteIcon, fleetPerm: 'fleet.trip.view' },
      { label: 'Drivers and Coordinators', path: '/fleet/drivers', icon: BadgeIcon, fleetPerm: 'fleet.driver.view' },
      { label: 'TC Capacity and Handovers', path: '/fleet/handovers', icon: SwapHorizIcon, fleetPerm: 'fleet.handover.view' },
      { label: 'Bulk Import and Hooking', path: '/fleet/import', icon: DriveFolderUploadIcon, fleetPerm: 'fleet.data.import' },
    ]},
    { section: 'Fleet Assets', items: [
      { label: 'Vehicles', path: '/fleet/vehicles', icon: DirectionsBusIcon, fleetPerm: 'fleet.vehicle.view' },
      { label: 'Trailers', path: '/fleet/trailers', icon: RvHookupIcon, fleetPerm: 'fleet.trailer.view' },
      { label: 'Fleet QR Scanner', path: '/fleet/qr-scanner', icon: QrCodeScannerIcon, fleetAnyPerm: ['fleet.vehicle.view', 'fleet.trailer.view', 'fleet.trip.view', 'fleet.qr.manage'], hideForRoles: ['DRIVER'] },
    ]},
    { section: 'Routes & Trip Tracking', items: [
      { label: 'Routes and Refuelling Points', path: '/fleet/routes', icon: RouteIcon, fleetPerm: 'fleet.route.view' },
      { label: 'Trip Overstay', path: '/fleet/overstay', icon: HourglassTopIcon, fleetAnyPerm: ['fleet.trip.view', 'fleet.dashboard.view', 'fleet.route.view'] },
    ]},
    { section: 'Fuel & Costs', items: [
      { label: 'Fuel', path: '/fleet/fuel', icon: LocalGasStationIcon, fleetAnyPerm: ['fleet.fuel.request', 'fleet.fuel.allocate', 'fleet.fuel.approve', 'fleet.fuel.issue', 'fleet.fuel.reconcile'] },
      { label: 'Mileage and Expenses', path: '/fleet/finance', icon: PaidIcon, fleetAnyPerm: ['fleet.mileage.request', 'fleet.mileage.review', 'fleet.mileage.approve', 'fleet.expense.submit', 'fleet.expense.review', 'fleet.expense.approve'] },
      { label: 'Fines', path: '/fleet/fines', icon: GavelIcon, fleetAnyPerm: ['fleet.fine.manage', 'fleet.fine.create', 'fleet.fine.review', 'fleet.fine.approve'] },
      { label: 'Trip Closeout & Compliance', path: '/fleet/closeout', icon: FactCheckIcon, fleetAnyPerm: ['fleet.compliance.view', 'fleet.compliance.review', 'fleet.tracking.verify', 'fleet.compliance.close'] },
    ]},
    { section: 'Operations & Safety', items: [
      { label: 'Vehicle Logbook', path: '/fleet/logbook', icon: MenuBookIcon, fleetAnyPerm: ['fleet.logbook.view', 'fleet.logbook.submit'] },
      { label: 'Safety Rules', path: '/fleet/safety-rules', icon: TuneIcon, fleetPerm: 'fleet.safetyrules.manage' },
      { label: 'Messages', path: '/fleet/messages', icon: ForumIcon, fleetPerm: 'fleet.message.view' },
      { label: 'Emergency Reports', path: '/fleet/emergencies', icon: ReportProblemIcon, fleetPerm: 'fleet.emergency.manage' },
    ]},
    { section: 'Road Patrol', items: [
      { label: 'My Patrol', path: '/fleet/roadpatrol', icon: ShieldMoonIcon, fleetPerm: 'fleet.roadpatrol.inspect', exact: true },
      { label: 'Search Fleet', path: '/fleet/roadpatrol/fleet', icon: LocalShippingIcon, fleetPerm: 'fleet.roadpatrol.inspect' },
      { label: 'Road Patrol Emergencies', path: '/fleet/roadpatrol/emergencies', icon: ReportProblemIcon, fleetPerm: 'fleet.roadpatrol.inspect' },
      { label: 'Roadside Assistance', path: '/fleet/roadpatrol/assistance', icon: ReportProblemIcon, fleetPerm: 'fleet.roadpatrol.inspect' },
      { label: 'Patrol Inspections', path: '/fleet/roadpatrol/inspections', icon: FactCheckIcon, fleetPerm: 'fleet.roadpatrol.inspect' },
      { label: 'Patrol Map', path: '/fleet/roadpatrol/map', icon: RouteIcon, fleetPerm: 'fleet.roadpatrol.inspect' },
      { label: 'My Patrol Reports', path: '/fleet/roadpatrol/reports', icon: SummarizeIcon, fleetPerm: 'fleet.roadpatrol.inspect' },
      { label: 'Patrol Coverage & Officers', path: '/fleet/roadpatrol/assignments', icon: BadgeIcon, fleetAnyPerm: ['fleet.roadpatrol.inspect', 'fleet.roadpatrol.manage'] },
    ]},
    { section: 'Intelligence & Reports', items: [
      { label: 'Fleet Intelligence', path: '/fleet/analytics', icon: QueryStatsIcon, fleetPerm: 'fleet.analytics.view' },
      { label: 'Fleet Reports', path: '/fleet/reports', icon: SummarizeIcon, fleetPerm: 'fleet.report.view' },
    ]},
  ]},


  { group: 'Compliance', icon: VerifiedUserIcon, defaultOpen: false, children: [
    { section: 'Compliance Command', items: [
      { label: 'Fleet Compliance Dashboard', path: '/compliance', icon: InsightsIcon, fleetPerm: 'fleet.compliance.view', exact: true, moduleDashboard: true, focusedDashboard: true },
      { label: 'Compliance Action Desk', path: '/compliance/actions', icon: PlaylistAddCheckIcon, fleetPerm: 'fleet.compliance.view' },
      { label: 'Dispatch Readiness', path: '/compliance/dispatch', icon: RouteIcon, fleetPerm: 'fleet.compliance.view' },
    ]},
    { section: 'Compliance Registers', items: [
      { label: 'Truck Compliance', path: '/compliance/trucks', icon: DirectionsBusIcon, fleetPerm: 'fleet.compliance.view' },
      { label: 'Trailer Compliance', path: '/compliance/trailers', icon: RvHookupIcon, fleetPerm: 'fleet.compliance.view' },
      { label: 'Driver Compliance', path: '/compliance/drivers', icon: BadgeIcon, fleetPerm: 'fleet.compliance.view' },
      { label: 'Document Register', path: '/compliance/documents', icon: ReceiptLongIcon, fleetPerm: 'fleet.compliance.view' },
      { label: 'Bulk Import', path: '/compliance/import', icon: DriveFolderUploadIcon, fleetPerm: 'fleet.compliance.manage' },
    ]},
    { section: 'Compliance Configuration', items: [
      { label: 'Compliance Types', path: '/compliance/types', icon: CategoryIcon, fleetPerm: 'fleet.compliance.manage' },
      { label: 'Policy & Requirements', path: '/compliance/policy', icon: TuneIcon, fleetPerm: 'fleet.compliance.manage' },
    ]},
  ]},

  { group: 'Governance', icon: AdminPanelSettingsIcon, defaultOpen: false, children: [
    { section: 'Oversight', items: [
      { label: 'Audit and Compliance', path: '/audits', icon: VerifiedUserIcon, roles: ['GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Activity Log', path: '/activity', icon: HistoryIcon, roles: ['GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] },
      { label: 'Fleet Data Quality', path: '/fleet/data-quality', icon: FactCheckIcon, fleetPerm: 'fleet.dataquality.view' },
    ]},
    { section: 'Administration', items: [
      { label: 'Users and Roles', path: '/users', icon: GroupIcon, roles: ['ICT_ADMIN', 'SUPER_ADMIN'] },
      { label: 'Companies', path: '/companies', icon: BusinessIcon, roles: ['ICT_ADMIN', 'SUPER_ADMIN'] },
      { label: 'Settings', path: '/settings', icon: TuneIcon },
    ]},
  ]},
];

export const dynamicLabel = (path, isStaff) => {
  if (path === '/assets') return isStaff ? 'Asset Management' : 'My Assets';
  if (path === '/requests') return isStaff ? 'Asset Requests and Approvals' : 'My Requests';
  return null;
};
