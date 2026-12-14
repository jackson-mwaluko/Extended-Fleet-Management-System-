const SEVERITY_TO_PRIORITY = {
  MINOR: 'LOW',
  MODERATE: 'MEDIUM',
  SERIOUS: 'HIGH',
  CRITICAL: 'CRITICAL',
};

export const CLOSED_ISSUE_STATUSES = new Set(['RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED']);

export function normalizeLegacyIctIssue(ticket) {
  return {
    ...ticket,
    _recordType: 'LEGACY_ICT',
    ticketNo: ticket.ticketNo,
    subject: ticket.subject,
    description: ticket.description,
    category: ticket.category,
    priority: ticket.priority,
    resolutionDueAt: ticket.resolutionDueAt,
    slaBreached: !!ticket.slaBreached,
  };
}

export function normalizeServiceReport(report) {
  const due = report.slaResolveBy || null;
  const slaBreached = !!due && !CLOSED_ISSUE_STATUSES.has(report.status) && new Date(due).getTime() < Date.now();
  const subject = report.categoryLabel || report.categoryCode || report.description?.slice(0, 90) || 'ICT issue';
  return {
    id: report.id,
    _recordType: 'SERVICE_REPORT',
    ticketNo: report.reportNumber,
    subject,
    description: report.description,
    category: report.categoryCode || report.categoryLabel || 'OTHER',
    priority: SEVERITY_TO_PRIORITY[report.severity] || 'MEDIUM',
    status: report.status,
    resolutionDueAt: due,
    slaBreached,
    requester: report.reporter || null,
    assignee: report.assignee || null,
    asset: null,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    resolvedAt: report.resolvedAt || null,
    closedAt: report.closedAt || null,
    raw: report,
  };
}

export function issueDetailPath(issue) {
  return issue?._recordType === 'SERVICE_REPORT' ? `/issues/${issue.id}` : `/ict/issues/${issue.id}`;
}

export function matchesIssueFilters(issue, filters = {}) {
  const search = String(filters.search || '').trim().toLowerCase();
  if (search) {
    const haystack = [issue.ticketNo, issue.subject, issue.description, issue.category]
      .filter(Boolean).join(' ').toLowerCase();
    if (!haystack.includes(search)) return false;
  }
  if (filters.status && issue.status !== filters.status) return false;
  if (filters.priority && issue.priority !== filters.priority) return false;
  if (filters.category && issue.category !== filters.category) return false;
  return true;
}
