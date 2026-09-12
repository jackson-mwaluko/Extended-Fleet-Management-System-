# IOMS V31.0.7 — TC Fleet, Tonnage & Issue Identity Update

## 1. Service/SHEQ reports now identify the affected Fleet set
- Service report list/detail responses are enriched with Truck, Trailer, Driver and Safari context.
- Historical reports prefer the trailer/driver recorded on the linked safari.
- If a vehicle issue has no linked safari, the current hooked trailer is used as a fallback.
- Workshop-pending reports receive the same Fleet identity enrichment.
- The Issues list now has a dedicated Truck / Trailer column.
- Issue detail and the SHEQ Desk/Case view visibly show Truck, Trailer and Safari information.

## 2. One loaded tonnage + one offloaded tonnage
- Existing departure Loaded Tonnes remains the canonical departure weight.
- Driver/TC must record Offloaded Tonnes at OFFLOADING / DELIVERY COMPLETED.
- Completed safari validation requires Offloaded Tonnes.
- Trip, TripDailyUpdate and OffloadingRecord retain the destination tonnage for audit/reporting.
- Difference is calculated as: Loaded Tonnes - Offloaded Tonnes.

## 3. TC My Transport Desk improvements
- Truck registration is more prominent and the hooked trailer is displayed as a clear identity badge.
- Active safari cards show Loaded Tonnes, Offloaded Tonnes and Difference when available.
- Added fast Fleet-stage filters: All, On Road, At Border, Destination/Offloading, Available, Need Attention.
- Truck 360 is promoted to the main TC truck actions for richer Fleet control without opening the whole Fleet register.
- Existing scope protections remain: TC sees/operates only trucks currently under their operational responsibility.

## 4. Modern TC Fleet & Safari Report
The TC Fleet Report now contains:
- Current Truck / Trailer / Driver / Safari / Location / Readiness summary.
- Safari milestone history including:
  - Loaded date
  - Journey start
  - Border arrival
  - Border exit
  - Destination arrival
  - Offloading date
- Loaded tonnes
- Offloaded tonnes
- Tonnage difference
- Safari status
- Summary totals for loaded/offloaded/difference tonnes.

The report is scoped by the backend to the TC's operational trucks and prints in A4 landscape format.

## 5. Database migration
Run:

```bash
cd backend
npm install
npx prisma generate
npx prisma migrate deploy
```

Migration included:
`20260918000000_offloading_tonnage_tc_reporting`
