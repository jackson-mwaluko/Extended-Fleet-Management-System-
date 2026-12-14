# FleetOps local system test

**Date** 13 December 2026  
**Verdict** The core truck workflow passed on a freshly migrated local database. The original local database is out of sync with the application, two live defects remain, and the automated suites are not all green.

## Environment

- The existing `MWB Test` database was reachable. Prisma reported all 48 repository migrations as unapplied in its migration history. Live API calls also confirmed missing tables and columns. I did not run migrations against that database. A company labeled for QA was created before truck creation exposed the drift.
- All 48 migrations applied successfully to the new local database `fleetops_system_qa_mxm4zfl3`. I created two dedicated test companies and scoped accounts. The main company is `QAM51HIV` and its truck is `QAM51HIV01`.
- The Vite app at http://localhost:5173 now proxies to the API on port 4000, backed by the migrated QA database. I verified login and retrieved the test truck through that proxy. The original environment files and application source were left in place. Outbound provider calls were disabled for the QA API process.
- Live checks below used the HTTP API with PostgreSQL. Browser UI checks were blocked because the browser access host was unavailable and automatic approval review rejected selecting the existing personal Edge window due to potential exposure of unrelated private content. Frontend component tests did run.

## Live workflow results

| Area | Verified outcome |
| --- | --- |
| Fleet and driver | Created and retrieved the test truck, resolved its public Fleet QR, and assigned a dedicated driver. The driver's API returned the assigned truck. Duplicate registration returned HTTP 409. |
| Breakdown and dispatch | Reported a safety-critical roadside breakdown. The truck became `BREAKDOWN`, Fleet readiness identified the linked Workshop job, and a duplicate breakdown was rejected. |
| Workshop and SHEQ release | Job `WJ-2026-000001` appeared in Workshop. The job could not complete before its final inspection. After all eight checks and the road test, it appeared in the SHEQ release queue. The SHEQ Officer released it, the Workshop hold cleared, and Fleet showed the truck as `AVAILABLE`. The Workshop Manager, an early release, and a repeat release were all rejected. |
| Driver report to SHEQ to Workshop | The driver reported a defect on the assigned truck. Report `SR-2026-000001` waited for SHEQ review and remained out of Workshop beforehand. The SHEQ Officer approved it with HTTP 201. Workshop then showed `WJ-2026-000003` with the driver report as its source. |
| Stores and Workshop costs | Received five brake valves at TZS 25,000 each under Stores receipt `SR-2026-00001`. Issued two to the breakdown job. On-hand stock was three units worth TZS 75,000. The issue movement linked back to the job, and a request for four more units returned HTTP 409. The truck statement showed TZS 50,000 in Workshop costs. |
| Emergency procurement | Breakdown generated requisition `PRQ-2026-00001`. Approved it, issued `PO-2026-00001`, recorded service receipt `GRN-2026-00001` for TZS 75,000, and found the receipt and supplier-bill alert in Finance. |
| Finance payables | Created supplier bill `BILL-2026-00001` for TZS 125,000 from the Stores receipt. Duplicate receipt billing and self-approval were rejected. Finance verified it, an independent user approved it, and simulated settlement `PAY-2026-00001` changed the bill to `PAID`. The billed receipt disappeared from the unbilled candidate queue. The reverse view from Stores to Finance failed as described below. |
| Compliance and fuel | Compliance received the new Fleet truck in its intake and raised Workshop job `WJ-2026-000002`. Recorded 10 litres of Workshop fuel on that open job. Finance and truck costing showed the linked TZS 28,000 fuel entry. |
| Finance journal | Six documents balanced at TZS 528,000 debit and credit. The new company initially had unmapped accounts. After configuring synthetic GL codes for the QA company, the preview showed zero missing mappings and the API exported an XLSX journal. No bank settlement or external ERP import occurred. |
| Notifications | Verified in-app breakdown, SHEQ testing, Transport job, and Finance supplier-bill alerts under their recipient accounts. Verified that Finance could mark its alert read. |
| Access checks | Anonymous Fleet access was denied. A standard employee was denied access to Finance bills and to issuing Workshop parts. A Workshop Manager from the second QA company was denied the first company's job and purchase approval. |
| Module smoke checks | Platform and Operations dashboards, Fleet trips, Workshop maintenance and analytics, Stores and Procurement, SHEQ reports and inspections, Finance dashboard and receivables, payroll-to-Finance read endpoint, HR employees, Leave, Attendance exceptions, ICT tickets and assets, Inventory, Insurance, and Approvals all returned HTTP 200 in the migrated database. These were authenticated read checks. |

## Defects and reproduction

### 1. Original local database blocks essential workflows

- On the original database, sign in and call `POST /api/fleet/vehicles` with a valid company and unique registration. It returns HTTP 500 because `Vehicle.engineHours` is missing. `GET /api/fleet/vehicles` also fails.
- Workshop queue and maintenance failed on missing columns. Stores and Procurement failed on missing tables. Finance dashboard, journal, payables, fuel, and Payroll endpoints also failed on missing columns.
- The same application routes worked on a clean migration deployment. The existing database needs its schema and migration history reconciled before it can be used for end-to-end testing.

### 2. Stores receipts list crashes when a receipt exists

- Receive supplier stock in Workshop Stores. Call `GET /api/workshop/stores/receipts?companyId=<test company id>`. The API returns HTTP 500 with `(r.lines || []).forEach is not a function`. I reproduced it when checking the linked bill and again after the bill was paid.
- The grouped receipt exposes `lines` as a count. The common lookup in the controller treats it as an array. This prevents Stores users from loading receipts and viewing the linked bill status.
- Code locations [storesController.js](../backend/src/controllers/workshop/storesController.js#L60) and [accounting.js](../backend/src/services/stores/accounting.js#L127).

### 3. Workshop parts-used report shows the wrong sign

- Receive five parts at TZS 25,000 and issue two to a job. Open the Workshop report for the same company and period.
- The job and Finance truck statement show TZS 50,000. The Workshop report's parts-used cost is **−TZS 50,000** for the same issue. The report uses the inventory movement's negative issue values directly when totaling parts consumed.
- Code location [reports.service.js](../backend/src/services/workshop/reports.service.js#L82).

## Automated tests

| Suite | Result |
| --- | --- |
| Backend full run | 1,699 passed, 45 failed, and 3 skipped. One suite also failed to load. |
| Backend focused rerun | 101 passed and 44 failed across 17 files selected by the retry filters. The Fleet cargo router timeout cleared. Remaining failures include readiness, driver-workspace fixtures, trip and cargo workflows, approval and compliance tests, SHEQ numbering and inspection assertions, and validation tests. These suite failures need individual triage before being classified as product defects. |
| Auth on real PostgreSQL | All 3 previously skipped tests passed when separately enabled against the migrated database. |
| Frontend full run | 899 passed and 10 failed. |
| Frontend focused rerun | 57 passed and 3 failed across the seven originally failing files. The remaining failures were the leadership dashboard's “Needs you” assertion and two driver password navigation assertions. |
| Frontend production build | Passed. |
| Flutter tests | All 120 passed. This includes widget and role smoke coverage. |

## Coverage limits

Live provider delivery through email or Firebase, external HR and webhooks, Supabase storage, Redis queues, external ERP import, and bank rails were not verified. The Flutter suite verified mobile code and widgets. A physical handset or emulator workflow, notification delivery to a device, offline replay in live use, and browser click-through were not verified. The test truck exercised breakdown and driver defect reporting. A complete active trip from dispatch through POD and post-trip inspection was not run live. The remaining modules listed under smoke checks received read-path coverage, with deeper behavior covered only where existing automated tests exercised it.

## Evidence

- [Original local database API checks](../.runlogs/qa-original.txt) and [clean migration output](../.runlogs/qa-migrations.txt)
- [Core live workflow](../.runlogs/qa-live.txt), [Finance and permission checks](../.runlogs/qa-extended.txt), [procurement and driver checks](../.runlogs/qa-additional.txt), and [verified follow-up checks](../.runlogs/qa-final-checks.txt)
- [Driver report and journal](../.runlogs/qa-driver-journal.txt) and [Workshop referral verification](../.runlogs/qa-driver-referral-verification.txt). Early checks used incorrect QR routes and response assertions. The correct QR route returned HTTP 200, the referral correctly returned HTTP 201, and the persisted linked job was verified separately.
- [Backend suite](../.runlogs/qa-backend.txt), [backend rerun](../.runlogs/qa-backend-retry.txt), and [database-backed auth](../.runlogs/qa-auth-db.txt)
- [Frontend suite](../.runlogs/qa-frontend.txt), [frontend rerun](../.runlogs/qa-frontend-retry.txt), [production build](../.runlogs/qa-build.txt), and [Flutter suite](../.runlogs/qa-mobile-approved.txt)
