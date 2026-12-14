# FleetOps system retest after database correction

**Date** 13 December 2026  
**Verdict** The database correction restored the affected routes. Cargo delivery and customer settlement completed end to end in the normal workflow. A driver safety gate and concurrent customer receipts failed under separate test scenarios, and the two original Workshop and Stores defects remain open.

## Environment and records

- Prisma reported all 48 migrations up to date on the configured `MWB Test` database. The service used that database for this retest. The local web app at http://localhost:5173 was verified against the corrected database through its API proxy.
- All writes used the dedicated company **FleetOps Delivery Retest RTM5SD32** and synthetic accounts, vehicles, payments, and documents. Outbound providers were disabled for the test process. Application source and environment files were unchanged.
- Main truck `RTM5SD3201`, trailer `RTM5SD3202`, cargo shipment `RTM5SD32-C1` / `TRIP-2026-000003`, and standard driver trip `TRIP-2026-000004`.
- The separate safety defect fixture `TRIP-2026-000005` was moved to `SUSPENDED` after verification. The separate invoice `INV-2026-00002` retains the receipt and reversal evidence. The normal cargo invoice `INV-2026-00001` is paid.

## Verified workflows

| Workflow | Live result |
| --- | --- |
| Allocation and compliance | The application rejected the initial shipment because truck, trailer, and driver documents were missing. Added and verified seven synthetic compliance records. The Transport Manager allocated the shipment successfully. The system rejected double allocation, starting transit before loading, and invoicing before delivery. The standard driver trip also required a licence number in the driver's master profile. |
| Fuel planning and stock | Finance set 65 L of allocated fuel. The route model estimated 65.99 L with reserve for a 180 km route. Received 100 L at TZS 2,800/L, rejected an issue above stock, and issued 60 L for TZS 168,000. The depot balance was 40 L. Finance reconciled the issue and the trip fuel plan showed zero unreconciled issues. In a separate driver flow, a 35 L request was linked to the safari and moved through approval to issued status. A duplicate approval was rejected. The 60 L depot movement is the separately verified physical-inventory equivalent in this test. |
| Mileage and cargo delivery | Departure was blocked while the driver's TZS 15,000 mileage was pending. Finance released it, and transit then began. Loaded 28 t at TZS 20,000/t and delivered 27 t. Expected revenue was TZS 560,000 and actual revenue was TZS 540,000. The shortage triggered review. The proof of delivery was uploaded, attached, downloaded, and checked before the cargo workflow was signed off. Cargo closed as `CLOSED`. |
| Standard driver trip and SHEQ | Driver received and accepted the offer. The standard departure endpoint rejected the unresolved failed pre-trip inspection, then succeeded after SHEQ passed the inspection. The driver recorded 22.5 t loaded and 22 t offloaded. Regression to an earlier stage, missing tonnage, missing POD, and an incomplete inspection were rejected. The driver uploaded POD, recorded delivery, and closed the trip. The truck was held in `INSPECTION_PENDING`. SHEQ received an alert, reviewed the report, and cleared the truck to `AVAILABLE`. The logbook recorded 10,000 to 10,180 km. |
| Customer invoice and cash | Created `INV-2026-00001` for 27 t and TZS 540,000. Duplicate invoicing and self-approval were rejected. Independent approval, invoice issue, and PDF download passed. Recorded TZS 200,000 then TZS 340,000, verified `PAID`, reversed the second receipt, verified TZS 340,000 outstanding, and settled the balance again. Cash transactions reconciled to TZS 540,000 net inflow. |
| Trip costing and journal | Finance linked the invoice to the shipment and showed TZS 540,000 revenue, TZS 168,000 fuel, TZS 15,000 mileage, TZS 183,000 total cost, and TZS 357,000 contribution. The trip reconciled successfully. The test journal balanced at TZS 2,398,000 on each side across 10 documents with synthetic GL mappings, and XLSX export succeeded. That journal snapshot preceded the separate defect fixtures. |
| Wider module smoke | All 28 authenticated read checks returned HTTP 200, covering dashboards, Fleet, Cargo, Compliance, Workshop, Stores, Procurement, SHEQ, Finance, Fuel, Payables, Insurance, Approvals, HR, Leave, Payroll, Attendance, ICT, Inventory, and Notifications. |

## Confirmed defects

### Critical — Driver journey start accepts a failed safety inspection

**Record** `TRIP-2026-000005`. SHEQ submitted one critical failure and the safety inspection showed `BLOCKED`. The driver journey-start action returned HTTP 201 and persisted `IN_TRANSIT` and a departure timestamp, while the trip still showed `safetyCleared: false`. The standard staff departure action had rejected the same safety condition on the normal test trip. Both entry points should enforce the same departure safety checks. The defect fixture is now suspended.

[Driver journey controller](../backend/src/controllers/fleet/dailyUpdateController.js#L298) · [Standard trip transition](../backend/src/services/fleet/trip.service.js#L273)

### High — Simultaneous receipts over-record payment and leave the invoice out of balance

**Record** `INV-2026-00002`. Two distinct simultaneous TZS 60,000 receipts on a TZS 100,000 invoice both returned HTTP 201. Receipt rows totaled TZS 120,000, but invoice `amountPaid` was TZS 60,000. Reversing both receipts through the normal Finance flow left `amountPaid` at **−TZS 60,000** with both receipts marked reversed. Expected behavior is one accepted receipt, one rejected receipt, and an invoice total that agrees with the sum of non-reversed receipts. The normal sequential invoice was separate and settled correctly.

[Finance receipts controller](../backend/src/controllers/finance/receivablesController.js#L364)

### High — Stores receipts still returns HTTP 500

Receive stock and link a supplier bill, then open the Stores receipts list for the same company. The endpoint returns `(r.lines || []).forEach is not a function`. The receipt grouping supplies `lines` as a count, while the Stores lookup treats it as an array. Finance created the bill successfully, but Stores could not display the linked state.

[Stores receipts controller](../backend/src/controllers/workshop/storesController.js#L289) · [Receipt grouping](../backend/src/services/stores/accounting.js#L127)

### Medium — Workshop parts-used report still reverses the cost sign

Issuing two parts at TZS 25,000 each produced **−TZS 50,000** for parts used in the Workshop report. The issue consumed parts worth TZS 50,000. The report carries the signed stock-out movement into its consumption total.

[Workshop reporting service](../backend/src/services/workshop/reports.service.js#L82)

## Visibility gaps observed

- The driver's My Truck API did not return the shipment while it was `ALLOCATED`. The standard safari appeared after acceptance. The My Truck active-status list excludes `ALLOCATED`. The code and API response confirm the current behavior. Whether drivers should see allocated cargo before loading needs a product decision.
- Finance trip detail exposed the issued invoice number. The general Fleet trip detail API did not expose it in its response. I did not verify whether the Fleet UI retrieves it separately.
- A first fixture attempt used an incorrect TC directory route. The correct directory and the TC's standard trip creation both succeeded on follow-up.

## Automated checks and coverage limits

| Suite | Retest result |
| --- | --- |
| Backend | 1,700 passed, 44 failed, 3 skipped. The 3 database-backed auth tests passed when separately enabled on the corrected database. |
| Frontend | 906 passed, 3 failed. The remaining failures were the leadership “Needs you” assertion and two driver password navigation assertions. The rerun used a 20-second timeout. |
| Frontend production build | Passed. |
| Flutter | All 120 passed. |

The live workflows used authenticated HTTP APIs, including the same endpoints used by the driver app. Browser click-through, a real phone or emulator workflow, externally delivered email and push, external HR and webhooks, cloud storage, ERP imports, and live bank rails remain unverified. The local POD storage path, in-app alerts, and simulated payment records were verified. The wider module checks were authenticated smoke reads.

## Evidence

- [Allocation setup](../.runlogs/qa-r2-fixture.txt), [cargo, fuel and delivery](../.runlogs/qa-r2-cargo.txt), and [standard driver trip and SHEQ](../.runlogs/qa-r2-safari-retry.txt)
- [Finance and Workshop regressions](../.runlogs/qa-r2-finance.txt) and [receipt concurrency and safety gate](../.runlogs/qa-r2-integrity.txt)
- [Local proxy and fixture status](../.runlogs/qa-r2-proxy.txt) and [module smoke checks](../.runlogs/qa-r2-smoke.txt)
- [Backend](../.runlogs/qa-round2-backend.txt), [database-backed auth](../.runlogs/qa-round2-auth.txt), [frontend](../.runlogs/qa-round2-frontend.txt), [build](../.runlogs/qa-round2-build.txt), and [Flutter](../.runlogs/qa-round2-mobile.txt)
- [Previous system report](FLEETOPS-SYSTEM-TEST-2026-12-13.md)
