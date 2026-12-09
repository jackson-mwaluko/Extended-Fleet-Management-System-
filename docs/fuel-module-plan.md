# Fuel Module — Build Plan

One top-level **Fuel** module (`/fuel`) with tabs. It replaces `/fleet/fuel` and `/finance/fuel`,
links every place fuel is recorded today, and adds fuel preparation for booked trucks, station
and price management, efficiency tracking, and **fuel loss recovery** handed to HR.

Main users: **Fuel Manager** and **Fuel Officer**. Finance, HR, Operations, TCs and drivers each
see their own part.

---

## 1. What exists today, and what changes

| Exists | Where | What happens to it |
|---|---|---|
| Fuel requests → approve → issue (`FuelRequest`, `FuelTransaction`) | `controllers/fleet/fuelController.js`, `pages/fleet/Fuel.jsx` | Becomes the **Requests** and **Issues** tabs |
| Fuel profiles, trip allocation, reconcile | `controllers/finance/fuelController.js`, `services/finance/fuelPlan.service.js` | **Profiles & Settings** tab and **Fuel Prep** |
| Cards, vouchers, statements, depots, GPS sweep | `controllers/finance/integrationsController.js`, `pages/finance/FuelIntegrations.jsx` | **Cards & Vouchers**, **Depots**, **Statements** tabs |
| Route refuel points with price (`RouteRefuelPoint`) | `routeController.js` | Linked to **Stations** and the **Prices** list |
| Trip fuel points (`TripFuelPoint`) | `myFleetController.js` | Linked to stations; drives **On-Route Refuels** |
| Logbook fuel entries (`VehicleLogbookEntry.fuel*`) | `logbookController.js` | Points to a `FuelTransaction`; stops being a second record |
| Daily update `fuelLevel`, post-trip `FUEL_LITRES` reading | trips / inspections | Gives start and end tank levels for the loss calculation |
| `DriverProfile.fuelScore`, `FUEL_EFFICIENCY_BONUS` | driver / earnings | Fed from **Efficiency** results |
| Dashboards (executive, GM, CFO, ops) | various | Read from one `fuel.summary` service |

---

## 2. Module layout (tabs)

| # | Tab | Purpose | Main users |
|---|---|---|---|
| 1 | **Overview** | Litres and cost this period, open requests, trucks loaded with no fuel, open loss cases and amounts, station credit used, price changes | Fuel Manager, leadership |
| 2 | **Fuel Prep** | Booked and allocated trucks that need fuel prepared before loading or departure | Fuel Officer |
| 3 | **Loaded – No Fuel** | Trucks that are loaded or departed but have no fuel request, allocation or issue | Fuel Officer, Fuel Manager, TC |
| 4 | **On-Route Refuels** | Trucks on the road: next expected refuel stop, litres, station price, credit or cash | Fuel Officer, TC |
| 5 | **Requests** | Driver and TC requests, approve or reject (existing flow) | Fuel Manager, Fuel Officer |
| 6 | **Issues** | The single ledger of every litre issued (card, voucher, cash, depot, credit account) | Fuel Officer, Finance |
| 7 | **Stations & Suppliers** | Petrol stations the company works with: terms, credit, contacts, routes | Fuel Manager |
| 8 | **Prices** | Price per litre per station, depot or region, with effective dates | Fuel Manager |
| 9 | **Cards & Vouchers** | Existing feature, now linked to stations and suppliers | Fuel Manager, Finance |
| 10 | **Depots** | Existing tanks: receive, issue, dip readings | Fuel Officer |
| 11 | **Statements & Reconciliation** | Provider statement import and matching, existing reconcile | Finance, Fuel Manager |
| 12 | **Efficiency** | km/L and L/100km per truck, driver and route against expected; ranking by over-ratio | Fuel Manager, Ops |
| 13 | **Loss & Recovery** | Excess fuel cases per trip and driver, review, send to HR, track recovery | Fuel Manager, HR |
| 14 | **Reports** | Exports (xlsx/pdf) for every tab | All with access |
| 15 | **Settings** | Fuel profiles, tolerances, alert hours, recovery rules | Fuel Manager |

Old URLs `/fleet/fuel` and `/finance/fuel` redirect to `/fuel` and open the matching tab.

---

## 3. New and changed data

### 3.1 Fuel stations and suppliers (new)

`FuelStation`
- `name`, `brand` (Puma, TotalEnergies, Oryx…), `supplierId` (link to `Vendor` for the payables side)
- `country`, `region`, `town`, `gpsLat`, `gpsLng`, `address`
- `paymentTerms`: `CREDIT | CASH | CARD | VOUCHER` (several allowed, plus a default)
- Credit: `creditLimit`, `creditDays`, `accountNumber`, `currency`, `contractRef`, `contractStart`, `contractEnd`
- Calculated, not stored: `creditUsed` (unbilled plus unpaid credit issues) and `creditAvailable`
- `fuelTypes` (FuelKind[]), `contacts` (name, phone, role), `bankOrMobileMoney` for cash payments
- `isActive`, `rating`, `notes`
- Links: `routeRefuelPoints`, `tripFuelPoints`, `transactions`, `vouchers`, `prices`

Credit stations: monthly statement → matched → one `FinSupplierBill` for the month.
Cash stations: the issue is tied to the trip's cash advance or petty cash.

### 3.2 Fuel prices (new)

`FuelPrice`: `stationId?`, `depotId?`, `region?`, `country?`, `fuelType`, `pricePerLitre`,
`currency`, `effectiveFrom`, `effectiveTo?`, `source` (`MANUAL | STATEMENT | REGULATOR_CAP | DEPOT_AVG`), `enteredById`.

`fuelPrice.service.getPrice({ stationId, region, fuelType, date })` is the **only** source of price for:
route economics, trip calibration, `TripCostEstimate`, On-Route Refuels, and loss amounts.
`RouteRefuelPoint.pricePerLitre` becomes a fallback until it is moved into `FuelPrice` (Phase 1 migration).

### 3.3 Loss & recovery (new)

`FuelLossCase`, one per trip (or per driver per trip, if the driver changed mid-trip):

| Group | Fields |
|---|---|
| Identity | `number` (FLR-2026-0001), `status`, `detectedBy` (`AUTO_TRIP_CLOSE | MANUAL | STATEMENT | DIP | GPS`) |
| Who | `driverId`, `employeeId` (from `DriverProfile.employeeId`), `driverName` (copied at the time), `coordinatorId`, `tcId` |
| What | `tripId`, `tripNumber`, `vehicleId`, `horseReg`, `trailerReg`, `loadState`, `operation` (LOCAL/TRANSIT) |
| Route | `routeId`, `routeName`, `origin`, `destination`, `subRouteIds` |
| Distance | `plannedKm`, `actualKm` (odometer, else GPS), `kmSource` |
| Fuel | `allocatedLitres`, `issuedLitres`, `tankStartLitres`, `tankEndLitres`, `expectedLitres`, `toleranceLitres`, **`excessLitres`** |
| Ratio | `expectedLPer100`, `actualLPer100`, **`overRatio`** (actual ÷ expected) |
| Money | `pricePerLitre` (weighted average of the trip's issues), **`excessAmount`**, `currency` |
| Cause | `cause` (`OVER_CONSUMPTION | SIPHONING | UNAUTHORISED_FILL | ROUTE_DEVIATION | EXCESS_IDLING | MECHANICAL | DATA_ERROR | OTHER`) |
| Evidence | `evidence` (JSON: receipts, gauge photos, GPS gaps, dip readings), linked transactions |
| Driver side | `driverExplanation`, `driverNotifiedAt`, `driverAcknowledgedAt` |
| Decision | `reviewedById`, `confirmedById` (Fuel Manager), `waivedById` + `waiveReason`, `approvedById` (OM/GM above a set amount) |
| HR | `sentToHrAt`, `hrAcceptedById`, `recoveryAmount` (may be less than the excess), `instalments`, `monthlyAmount`, `startPeriod`, `balance` |

`FuelLossCaseTransaction`: links a case to the `FuelTransaction`s it covers.

`FuelLossRecovery`, one row per amount recovered (same shape as `SalaryAdvanceRecovery`):
`caseId`, `payrollRunId?`, `period` (YYYY-MM), `amount`, `balanceAfter`, `source` (`PAYROLL | CASH | MANUAL`), `recordedById`.

**Case statuses:**

```
DETECTED → UNDER_REVIEW → DRIVER_NOTIFIED → CONFIRMED → SENT_TO_HR → RECOVERING → RECOVERED
                                       ↘ WAIVED   (data error, mechanical, approved reason)
                    MECHANICAL cause  → passed to Workshop, never charged to the driver
                                         RECOVERING → WRITTEN_OFF (driver left, approved)
```

### 3.4 Fuel preparation (new)

`FuelPrep`: `bookingId?`, `tripId?`, `vehicleId`, `plannedLitres`, `planBasis` (profile, route, sub-routes),
`method` (`DEPOT | VOUCHER | CARD | CREDIT_STATION | CASH`), `stationId?`, `depotId?`, `voucherId?`,
`status` (`TO_PREPARE | PREPARED | ISSUED | CANCELLED`), `preparedById`, `preparedAt`.
Once issued it points to the `FuelTransaction`, and the trip allocation is filled from it.

### 3.5 Changes to existing tables

- **Real relations** (currently plain text IDs) on `FuelTransaction` (`tripId`, `vehicleId`, `driverId`,
  `fuelCardId`, `voucherId`, `depotId`, `fuelPointId`, new `stationId`), `FuelRequest`, `FuelVoucher`,
  `FuelDepotMovement`, `FuelCard`, `TripFuelPoint`. Run a clean-up script first for IDs that point at nothing.
- `RouteRefuelPoint.stationId`, `TripFuelPoint.stationId` and `routeRefuelPointId`.
- `VehicleLogbookEntry.fuelTransactionId` (unique). A logbook fuel entry is created **from** the transaction.
- `Vehicle.tankCapacityL`. `FuelProfile.tankCapacityL` stays as an override only.
- `FuelProfile.fuelType` and `FuelDepot.fuelType` change from text to the `FuelKind` list.
- `FuelTransaction.tankLevelBefore`, `tankLevelAfter` (optional, from the gauge photo or driver entry).

---

## 4. How the main screens work

### 4.1 Fuel Prep: booked trucks
- Lists `TruckBooking` with status `BOOKED | CONFIRMED | ALLOCATED`, and trips that are allocated but not yet departed.
- For each one: truck, trailer, driver, client, route, ETA, compliance status, **planned litres**
  (fuel profile for that truck, route, load state and operation, plus sub-route extras and the reserve %),
  litres already in the tank (latest reading), **litres to issue**, suggested station or depot and price, estimated cost.
- Actions: prepare (choose method, issue voucher, reserve depot litres), mark prepared, issue.
- Flags: tank capacity exceeded, card limit reached, station credit limit reached, depot stock low.

### 4.2 Loaded – No Fuel
- Trips where `loadedAt` is set, or status is `LOADED`/in transit, with **no** fuel issue since allocation
  and no prepared `FuelPrep`.
- Shows hours since loading, truck, driver, TC, route, location (last ping), next refuel stop.
- Colour by age (setting: e.g. amber after 4 h, red after 12 h). Notifies Fuel Officer, TC and Fuel Manager.
- Also lists trucks moving with **no fuel update for X km or X hours** (from pings and the odometer).

### 4.3 On-Route Refuels
- Every trip on the road, with its `TripFuelPoint` list: stop name, station, distance, expected litres,
  **current price** (from `FuelPrice`), payment terms (credit or cash), station credit available.
- Status per stop: upcoming / due / done (matched to an issue) / missed / off-plan fill.
- TCs and the Fuel Officer can issue directly against a stop.

### 4.4 Efficiency
- Per truck, driver and route for a chosen period: trips, km, litres, expected litres, L/100km, km/L,
  **over-ratio**, excess litres, excess amount.
- Ranked list of drivers by over-ratio, with open and recovered loss totals.
- Results feed `DriverProfile.fuelScore` and the `FUEL_EFFICIENCY_BONUS` rule.

### 4.5 Loss detection
Runs when a trip is closed (and nightly for trips closed late):

```
fuel used    = tankStart + issued during trip − tankEnd
expected     = actualKm × profile L/100km ÷ 100
               + sub-route extra litres + allowance for border/idle days (setting)
tolerance    = expected × tolerance % (setting, e.g. 5%)
excess       = fuel used − expected − tolerance        → a case is opened if excess > minimum litres (setting)
overRatio    = (fuel used ÷ actualKm × 100) ÷ profile L/100km
excessAmount = excess × weighted price of the trip's issues
```

If the end tank reading is missing, the case opens as `UNDER_REVIEW` and is marked "reading missing".
Fuel Managers can also open cases by hand: from a statement line, a depot dip difference, or a GPS gap.

### 4.6 Hand-off to HR
- The Fuel Manager confirms → (OM/GM approval above the amount threshold) → **Send to HR**.
- HR gets a queue in the HR module: case details, evidence, driver's explanation.
- HR accepts and sets the recovery plan (amount, instalments, start month), or sends it back.
- Payroll run: accepted instalments become a `PayrollDeduction` with code `FUEL_LOSS`, and a
  `FuelLossRecovery` row is written with the run ID. Cash repayments are recorded by hand.
- Nothing is deducted automatically without HR acceptance, in line with the existing Fine policy.

---

## 5. One fuel service (connecting the existing code)

New `services/fuel/` package:

| Service | Does |
|---|---|
| `fuelIssue.service` | `recordIssue()`: the only place a `FuelTransaction` is created. Fills the station, price, voucher, card, depot, trip point and logbook entry, then checks for duplicates |
| `fuelPrice.service` | Price lookup and history |
| `fuelPrep.service` | Planning for booked and allocated trucks |
| `fuelWatch.service` | Loaded-no-fuel and no-update lists, alerts |
| `fuelEfficiency.service` | Per truck, driver and route figures |
| `fuelLoss.service` | Detection, case workflow, HR hand-off, recovery |
| `fuelSummary.service` | Figures for every dashboard |

Code paths moved onto `recordIssue()`:
- `controllers/fleet/fuelController.js` (issue against a request)
- `controllers/finance/integrationsController.js` (voucher redemption)
- `services/finance/fuelDepot.service.js` (depot issue)
- `controllers/fleet/logbookController.js` (logbook fuel entry)
- mobile driver `fuel_form.dart` and TC `tc_tools.dart` / `tc_tasks_tab.dart` (through the same API)

Readers moved onto `fuelPrice` / `fuelSummary`: `routeEconomics.service`, `tripCalibration.service`,
`tripFinance.service`, `truckProfileReport.service`, `connectedOperations.service`,
`executiveController`, `gmOverview.service`, `cfoPeriod.service`, `profitability.service`.

---

## 6. Permissions and roles

New keys (`fuel.*`), with the old ones mapped so nobody loses access:

| Key | Fuel Officer | Fuel Manager | Finance | HR | TC | Driver | OM/GM |
|---|---|---|---|---|---|---|---|
| `fuel.view` | ✓ | ✓ | ✓ | | ✓ | own | ✓ |
| `fuel.request` | ✓ | ✓ | | | ✓ | ✓ | |
| `fuel.prep` | ✓ | ✓ | | | | | |
| `fuel.issue` | ✓ | ✓ | | | ✓ | | |
| `fuel.approve` | | ✓ | | | | | ✓ |
| `fuel.station.manage` / `fuel.price.manage` | | ✓ | view | | | | |
| `fuel.depot.manage` | ✓ | ✓ | view | | | | |
| `fuel.reconcile` | ✓ | ✓ | ✓ | | | | |
| `fuel.loss.open` | ✓ | ✓ | ✓ | | | | |
| `fuel.loss.decide` (confirm, waive) | | ✓ | | | | | ✓ above threshold |
| `fuel.loss.explain` | | | | | | own | |
| `fuel.recovery.manage` | | | | ✓ | | | |
| `fuel.settings` | | ✓ | | | | | |

- New role **FUEL_MANAGER**. The existing **FUEL_OFFICER** is extended.
- `fleet.fuel.*` → `fuel.*` mapping kept for a release. Finance `FUEL_MANAGE`/`COSTING`/`VERIFY` role lists are replaced by the keys.
- Update `config/fleetPermissions.js`, `RolePermissionMatrix`, `navConfig.js`, `moduleAccess.js`, and the mobile menus.

---

## 7. Alerts

| Event | Who is notified |
|---|---|
| Truck loaded with no fuel after X h | Fuel Officer, TC, Fuel Manager |
| Refuel stop missed or off-plan fill | Fuel Officer, TC |
| Station credit above 80% / 100% of limit | Fuel Manager, Finance |
| Price change above X% | Fuel Manager |
| Depot below minimum, or a dip difference | Fuel Officer, Fuel Manager |
| Loss case opened / needs explanation | Fuel Manager / Driver |
| Case sent to HR, accepted, fully recovered | HR / Fuel Manager |

---

## 8. Build order

| Phase | Work | Done when |
|---|---|---|
| **0. Audit** | Scripts: IDs that point at nothing, logbook entries duplicating transactions, station-name spellings, fuel-type text values. Report counts before changing anything | Clean-up list agreed |
| **1. Database** | `FuelStation`, `FuelPrice`, `FuelPrep`, `FuelLossCase`, `FuelLossCaseTransaction`, `FuelLossRecovery`; relations on existing tables; `FuelKind` everywhere; `Vehicle.tankCapacityL`; move route refuel prices into `FuelPrice`; create stations from existing names | Migration runs on a copy of production |
| **2. Fuel service** | `services/fuel/*`; move the 3 create paths, logbook and mobile onto `recordIssue()`; move price readers | Existing tests pass; no duplicate fills |
| **3. Module shell** | `/fuel` page with tabs; move the existing Fleet and Finance fuel screens in; redirects; permissions; nav | Old features work in the new module |
| **4. Operations tabs** | Fuel Prep, Loaded – No Fuel, On-Route Refuels, alerts | Fuel Officer can work from these tabs alone |
| **5. Stations & Prices** | Station master, credit tracking, price history, monthly credit bill to Finance | Every issue has a station and a price from the list |
| **6. Efficiency & Loss** | Efficiency figures, detection at trip close, case workflow, driver explanation (web and mobile) | Cases open correctly on test trips |
| **7. HR recovery** | HR queue, recovery plan, `FUEL_LOSS` payroll deduction, recovery records | A case goes from detection to recovered in a test payroll run |
| **8. Dashboards, mobile, reports** | `fuelSummary` on all dashboards; mobile Fuel Officer screens; exports; Swahili text | Leadership figures match the Fuel module |
| **9. Retire old pages** | Remove old fuel pages and routes once the redirects have been used for a release | No code path writes fuel outside `services/fuel` |

Tests per phase: backend tests next to the existing `fleet.*` / `finance.*` tests (loss calculation cases:
missing readings, sub-routes, driver change mid-trip, mixed currencies), and frontend tests per tab.

---

## 9. Decisions still needed

1. **Tolerance**: default % over expected before a case opens, and the minimum litres (e.g. 5% and 20 L).
2. **Tank readings**: should the end-of-trip fuel reading be **required** in the post-trip inspection? Loss figures depend on it.
3. **Approval threshold**: the amount above which OM/GM must approve a confirmed case, and who approves write-offs.
4. **Deduction rules**: HR and legal to confirm what labour law requires (written driver acknowledgement, maximum % of monthly pay per deduction).
5. **Currency**: transit trips paying in USD or other currencies. Should cases be recovered in TZS at the trip-date rate?
6. **Driver change mid-trip**: split the excess by km driven by each driver?
7. **Regulator cap prices**: should the monthly cap price be entered as a reference so station prices above it are flagged?
