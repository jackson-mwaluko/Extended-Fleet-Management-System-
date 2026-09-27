# Executive access

GCEO and GCFO use explicit oversight permissions. Neither title supplies a
wildcard, ICT administrator privileges, operational writes or fine approval.

GCEO defaults emphasize readiness, delivery performance, control-tower oversight
and data quality. GCFO defaults emphasize fuel, mileage, expenses, fines,
insurance review and cargo exports. Both can view workshop, compliance, SHEQ,
ICT summaries/assets and audit history within their assigned companies.
Legacy audit/activity records have no company field, so those two global views
require explicit group-wide company access and are hidden for company-only executives.

Manage these defaults in **Settings → Role Permission Matrix → Executives**.
The matrix includes read-only cost permissions and executive cross-module
permissions. Search and access-type filters separate viewing, operations and
approval capabilities. Cross-module rows apply only to GCEO and GCFO; normal
self-service is retained separately.

Existing executive snapshots gain new default viewing permissions while explicit
matrix enables/disables remain authoritative. Existing automatic grants with
`HR GCEO/GCFO access bundle` or `Role matrix sync: GCEO/GCFO` provenance cannot
restore a permission removed from the role. Deliberate individual grants remain
additive; review those in Fleet Access when revoking a person's access. Sync
previews and reconciles existing Fleet grants; platform permissions resolve
directly from the matrix.

No schema migration or database reseed is required. Deploy the backend and
frontend together and refresh signed-in sessions to reload permissions. The
backend invalidates resolved permission caches after matrix updates. Browser
Fleet permission caches are isolated by user and acting company.

The sidebar and known direct routes share permission checks. Executive module
API reads and cached dashboard responses enforce the corresponding permissions.
Approval remains a separate grant; this change does not invent monetary approval
limits. Fine approval also rejects self-approval and using the same person for
both approval stages.

HR and Treasury remain retired modules in this application.

## General Manager

GM now uses an explicit matrix-owned oversight bundle for assigned companies: fleet operations, drivers, trips, workshop, SHEQ, compliance and costs. GM appears alongside GCEO and GCFO in the leadership matrix. Group/all-companies flags do not expand GM access; specific company assignments are required. Global audit history is excluded because those records cannot be company-filtered.

Fine approval is no longer inherited from the GM title or old automatic HR/sync grants. Grant approval explicitly through the matrix or an individual Fleet grant. Existing explicit matrix choices remain authoritative. Sensitive payroll, payment execution and role administration are excluded from defaults. Cross-module revocations apply to sidebar, direct routes and API access. Refresh sessions after deploying frontend and backend; no schema migration is needed.
