# FleetOps regression retest

**Date** 13 December 2026  
**Result** All seven previously reported defects passed their live regression checks. Broader automated suites still have failures, so this is a targeted verification result.

The retest used the current checkout and the corrected local PostgreSQL database. Prisma reported all 48 migrations applied. I regenerated the Prisma client, restarted the local API, and verified it through the web proxy at http://localhost:5173. Live writes were confined to a new synthetic test company, **FleetOps Regression QA RGM8OQMS**. No product source or environment file was changed. Browser click-through and live external providers were outside this run. Financial entries and payroll postings were local simulations with no bank settlement.

## Previously reported defects

| Regression | Live result |
| --- | --- |
| Payroll accepted fines before approval | A new fine in `SUBMITTED` status was absent from the recoverable-fines list. Creating a recovery plan returned HTTP 400 and required manager and final approval. A fully approved fine still entered Payroll and posted a TZS 15,000 instalment. |
| Unplanned facilitation payment returned HTTP 500 | The TZS 8,000 expense went through Transport Coordinator, Operations Manager, and Finance Manager approvals. Finance's payment action returned HTTP 200 and Fleet subsequently showed the expense as `PAID`. An early payment attempt was rejected. The separate fixed TZS 22,000 route charge still posted and rejected duplicate posting. |
| Driver did not receive fuel-loss alert | The driver's own in-app inbox contained the notice linking to the new fuel-loss case, and the driver could submit an explanation. |
| Stores receipts crashed | A receipt containing one line and TZS 50,000 in stock loaded successfully. After verification, independent approval, and synthetic settlement of supplier bill `BILL-2026-00001`, the Stores receipt showed its linked bill as `PAID`. |
| Workshop parts-used report showed a negative cost | Consuming one filter returned positive TZS 25,000 in parts-used reporting. Finance also showed the full TZS 60,000 repair on the originating trip and truck. |
| Driver could depart with a failed safety inspection | On new standard trip `TRIP-2026-000014`, both the driver's start and the coordinator's on-behalf start returned HTTP 400 because safety was uncleared. The trip remained `LOADED` with no departure timestamp. After SHEQ passed the inspection, the coordinator's on-behalf start succeeded and Fleet showed `IN_TRANSIT`. A separate fixture also confirmed valid direct driver departure after safety clearance and a normal post-trip inspection and SHEQ release. |
| Simultaneous customer receipts corrupted the invoice balance | Ran three races on separate TZS 100,000 invoices. In every race, one TZS 60,000 receipt was saved and the second returned HTTP 409. Simultaneous reversals also allowed one reversal each. All three invoices returned to zero paid and `ISSUED` with one reversed receipt each. |

## Operational replay

- Allocated and closed two new cargo shipments, `RGM8OQMS-C1` and `RGM8OQMS-C2`. The first carried 25 t at TZS 20,000 per tonne. Additional fuel was routed through its request and approval flow. The trip recorded **100 L**, including **40 L additional**, and **TZS 280,000** in fuel cost.
- The second trip's two gauge readings and 180 km odometer change triggered automatic loss detection at **1.667× expected consumption** and **37.01 L** above tolerance. Its mechanical case went to Workshop and remained outside Payroll. The repair cost **TZS 60,000** and SHEQ released the job after inspection.
- The driver's new road accident was reported against the second trip. SHEQ received a **CRITICAL** in-app notification, Fleet marked the truck `ACCIDENT`, and a fresh allocation was rejected while the hold was active. SHEQ opened an investigation, added a corrective action, and released the hold. A repeated fixture attempted to recheck the hold after it was released and was excluded from the active-hold result. The additional unstarted QA shipment it created was cancelled.
- The maintenance scan created one job for an overdue service and zero on repeat. The completed plan advanced the service thresholds to **11,180 km and 610 engine hours**.
- The locked synthetic payroll run recorded **TZS 51,800 of fuel recovery** and **TZS 15,000 of fine recovery**. The fuel balance fell to **TZS 51,800** and appeared in January's schedule. The Finance liability remained pending.
- Finance showed **TZS 500,000 revenue**, **TZS 315,000 operating cost**, and **TZS 185,000 contribution** on the first trip. The approved company fine entered costs and the driver fine stayed out of company costs. Finance's operational journal balanced at **TZS 1,460,000** on each side across 21 documents in the final readback.

## Automated checks

| Check | Result |
| --- | --- |
| Full backend | 1,711 passed, 44 failed, and 3 skipped |
| Database-backed auth | All 3 passed on a separate rerun after the initial concurrent run hit its setup timeout |
| Full frontend | 905 passed and 4 failed. Failures covered leadership dashboard, driver password navigation, and one Salary Advance view test. |
| Frontend production build | Passed |
| Flutter tests | All 120 passed |

## Evidence

- [Main regression checks](../.runlogs/qa-r4-defects.txt), [departure gate on-behalf and direct checks](../.runlogs/qa-r4-safety-on-behalf.txt), and [invoice concurrency](../.runlogs/qa-r4-race.txt)
- [Additional fuel and cargo](../.runlogs/qa-r4-fuel.txt), [fuel-loss and expense workflows](../.runlogs/qa-r4-recover.txt), and [automatic loss and initial accident checks](../.runlogs/qa-r4-auto-accident.txt)
- [Workshop and maintenance](../.runlogs/qa-r4-maintenance-accident.txt), [posted Payroll](../.runlogs/qa-r4-payroll-post.txt), and [Finance readback](../.runlogs/qa-r4-final.txt)
- [Backend](../.runlogs/qa-r4-backend.txt), [auth rerun](../.runlogs/qa-r4-auth-retry.txt), [frontend](../.runlogs/qa-r4-frontend.txt), [production build](../.runlogs/qa-r4-build.txt), and [Flutter](../.runlogs/qa-r4-mobile.txt)
