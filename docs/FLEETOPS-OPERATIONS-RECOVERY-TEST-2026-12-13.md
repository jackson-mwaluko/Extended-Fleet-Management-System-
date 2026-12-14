# FleetOps operations and recovery integration test

**Date** 13 December 2026  
**Result** Allocation, additional fuel, automatic loss detection, accident reporting, maintenance, trip costing, and approved Payroll recovery worked on the corrected local database. The test reproduced defects in the fine approval gate, facilitation payments, driver fuel-loss alerts, and two Workshop and Stores reports.

The live checks used dedicated company **FleetOps Loss and Cost QA OPM6HC22**, truck **OPM6HC2201**, and synthetic driver, approver, financial, and accident records. FleetOps remains available at http://localhost:5173. The payroll test used company-scoped access grants for synthetic approvers and test-only statutory settings. The run was locked to verify accounting entries and balances. No bank file, real payment, live outbound notification delivery, or external provider settlement was tested. Application source was not changed.

## Allocation, fuel and loss calculation

| Check | Result |
| --- | --- |
| Truck and trailer allocation | Created truck, trailer, customer, route and tariff. Added and verified seven synthetic compliance documents. The Transport Manager allocated shipments `OPM6HC22-C1` and `OPM6HC22-C2`, and both closed. The second shipment explicitly passed through transit, arrival and delivery. Initial transit and arrive requests for the first shipment used a test caller that had not signed in. They returned HTTP 401. The separate second shipment verified those same transitions. |
| Additional fuel | Allocated 60 L and recorded the 60 L initial fill. The driver requested another 40 L. The request was flagged as additional, issuing through the request decision endpoint was rejected before approval, and the approved extra fill linked to the request. Duplicate voucher submission was rejected. Finance reconciled both fills. Total was **100 L and TZS 280,000**, including **40 additional L and TZS 112,000**. |
| Allocation variance | Finance showed **34.01 L above the 65.99 L route estimate including reserve**, or **51.54%**. This is a different basis from the 60 L manual allocation and from the loss calculation. |
| Automatic fuel loss | On `TRIP-2026-000007`, matching opening and closing tank readings of 20 L and a 180 km odometer change let the system calculate **100 L used**, **59.99 L expected**, **3 L tolerance**, and **37.01 L recoverable excess before any responsibility decision**. It opened `FLR-2026-0002` at an over-ratio of **1.667×** and a calculated **TZS 103,617.64**. The first scan, with only one driver gauge reading and different fill readings, did not open a case. |
| Mechanical classification | The system rejected confirming the mechanical loss against the driver. Sending it to Workshop created `WJ-2026-000006`, linked back to the trip and loss case. The mechanical case had zero payroll recovery. |

## Accident, maintenance and cost

- A driver filed simulated Fleet road accident `SR-2026-000001` against `TRIP-2026-000007`, uploaded local evidence, and SHEQ received an inbox item. Fleet marked the truck `ACCIDENT`, readiness showed truck, trailer, and driver blockers, and a fresh allocation was rejected with the accident hold cited. SHEQ opened investigation `INV-2026-000001`, added corrective action `CA-2026-000001`, and released the accident-specific hold after simulated review. The inbox alert displayed notification severity `INFO` even though the underlying report was `CRITICAL`.
- Workshop used one **TZS 25,000** filter and recorded **TZS 35,000** labour. It completed the inspection and SHEQ released the job. Finance showed **TZS 60,000** against both the originating trip and the truck. Fuel plus repair totaled **TZS 340,000** on the second trip.
- Scheduled maintenance became overdue at **10,180 km** and **560 engine hours**. The due scan raised one job. A repeat scan raised zero. Completing the service plan using those meters advanced the next thresholds to **11,180 km** and **610 hours**.

## Facilitation, fines and payroll

| Item | Verified accounting effect |
| --- | --- |
| Fixed facilitation | The exact **TZS 22,000** planned clearing charge posted as `PAID`. A repeat posting was rejected. |
| Unplanned facilitation | The **TZS 8,000** documented test charge passed Transport Coordinator, Operations Manager, and Finance Manager approval. It appeared in the trip's Finance costs as an approved expense. Recording payment failed and the expense remained `APPROVED`. Neither charge appeared as a driver payroll deduction. |
| Company fine | An independently approved **TZS 5,000** company-responsible fine appeared in trip costs. The system rejected scheduling it against driver pay. |
| Driver fine | An independently approved **TZS 30,000** driver-responsible fine was allowed into Payroll in two instalments of **TZS 15,000**. The duplicate plan, self-approval, and same-person final approval were rejected. The driver fine did not enter company trip operating costs. |
| Approved fuel recovery | Separate manual case `FLR-2026-0001` had **TZS 103,600** under test. The driver submitted an explanation. Management approval was required because the loss exceeded the company's synthetic TZS 50,000 threshold. HR accepted two **TZS 51,800** instalments. An attempt to schedule more than the approved amount failed. |
| Posted payroll | Payroll `PR-2026-12-8589` was independently reviewed and locked. It booked **TZS 51,800 fuel loss + TZS 15,000 fine = TZS 66,800 voluntary recovery**. The fuel balance fell to **TZS 51,800** and the second instalment appeared in January's schedule. The fine plan showed **TZS 15,000 recovered** of TZS 30,000. Gross was **TZS 1,000,000**, with **TZS 100,000 employee NSSF** under the synthetic profile's configured arrangement, giving **TZS 833,200 net**. Finance showed a pending payroll liability. No payment batch was settled. |
| General journal | With synthetic GL mappings, the Finance journal balanced at **TZS 707,000** on each side across 11 documents. This is the journal result. Trip contribution is calculated separately. |

**First trip reconciliation, `TRIP-2026-000006`**  
Revenue **TZS 500,000** less fuel **TZS 280,000**, clearing charges **TZS 30,000**, and company fine **TZS 5,000** gave **TZS 185,000 contribution**. The driver-responsible fine and salary recovery sat in Payroll.

## Confirmed defects

1. **High — Payroll accepts an unapproved driver fine.** A fine still at `SUBMITTED`, with no manager or final review, returned HTTP 201 when a Payroll recovery plan was created. The QA plan was immediately deactivated and excluded from the locked run. [Payroll fine recovery](../backend/src/controllers/payroll/deductionController.js#L124)
2. **High — Approved unplanned facilitation cannot be paid through Fleet.** The normal payment action returned HTTP 500. The shared payable update sends `payrollExported` to `TripExpense`, which does not have that field. Finance still includes the approved cost. [Fleet payable service](../backend/src/services/fleet/payables.service.js#L28)
3. **High — Fuel-loss explanation notice does not reach the driver.** The action saved `DRIVER_NOTIFIED`, but nothing matching the case appeared in the driver's inbox. The server log showed that `FUEL_LOSS` is not an accepted `NotificationType`. The case itself accepted the driver's explanation when opened directly. [Fuel-loss workflow](../backend/src/services/fuel/loss.service.js#L427) · [Notification enum](../backend/prisma/schema.prisma#L183)
4. **Existing — Stores receipt listing still fails.** It returns HTTP 500 after receiving stock because a receipt's line count is treated as an array. [Stores controller](../backend/src/controllers/workshop/storesController.js#L289)
5. **Existing — Workshop parts-used reporting still has the wrong sign.** The actual filter issue cost **TZS 25,000**, but the Workshop parts-used report showed **−TZS 25,000**. The linked job and Finance costing were correct. [Workshop reports](../backend/src/services/workshop/reports.service.js#L82)

## Automated checks and evidence

Targeted backend suites returned **312 passed and 1 failed**. The failing assertion was the existing SHEQ inspection finding-to-case and corrective-action test. The live accident investigation and corrective action were exercised independently. Browser click-through and the broader full suites were outside this run. The previous [system retest](FLEETOPS-SYSTEM-RETEST-2026-12-13.md) contains last run's broader failures, including the departure safety gate and simultaneous invoice receipts.

- [Allocation fixture](../.runlogs/qa-r3-fixture.txt) and [additional fuel](../.runlogs/qa-r3-fuel.txt)
- [Loss, fines and facilitation approvals](../.runlogs/qa-r3-recover.txt) and [automatic loss](../.runlogs/qa-r3-auto-accident.txt)
- [Accident, Workshop and maintenance](../.runlogs/qa-r3-maintenance-accident.txt)
- [Payroll approval-gate probe](../.runlogs/qa-r3-payroll.txt) and [locked Payroll run](../.runlogs/qa-r3-payroll-post.txt)
- [Finance reconciliation and journal](../.runlogs/qa-r3-final.txt), [regression readbacks](../.runlogs/qa-r3-regression.txt), and [targeted backend tests](../.runlogs/qa-r3-automated.txt)

Some initial harness requests used the wrong category, permission setup, or condition. The results above use the final authenticated calls and persisted records. In particular, driver road accidents use service area `FLEET`, route charge creation expects `code`, and payroll approvals need company-scoped grants.
