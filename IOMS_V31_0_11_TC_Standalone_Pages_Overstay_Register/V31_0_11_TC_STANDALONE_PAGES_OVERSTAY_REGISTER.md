# IOMS V31.0.11 — TC Standalone Pages & Overstay Register

## Transport Coordinator navigation correction
The TC sidebar now opens real standalone operational pages instead of scrolling/jumping into My Transport Desk:

- **My Transport Desk** → `/fleet/my-fleet`
- **My Trucks** → `/fleet/my-trucks`
- **Fines** → `/fleet/fines`
- **Overstay** → `/fleet/my-overstay`
- **Fleet Reports** → `/fleet/reports`

## My Trucks
A dedicated full-page TC truck board showing only trucks currently under the coordinator's operational responsibility (permanent trucks plus accepted incoming temporary handovers, excluding trucks currently handed out).

Includes truck + trailer identity, driver contact, active safari, location, readiness, tonnage, attention state, Truck 360, Safari, Chat and Call actions.

## Fines
TC now opens the full Fines page. Truck/driver selectors are populated from `/fleet/my-fleet`, so the coordinator can only select trucks and drivers currently under their operational responsibility. Backend fine scoping remains enforced.

## New TC Overstay Register
The previous overstay view was only a calculated route-duration status and therefore had no way to add a real operational overstay record.

V31.0.11 adds a dedicated register with:
- Add Overstay Record
- Open records
- System-detected route overstay/warnings
- Resolved records
- Resolve action + resolution notes

Supported operational types:
- Border
- Loading
- Destination
- Offloading
- Workshop
- Idle / no movement
- Documents
- Customer delay
- Other

Each manual record stores truck, trailer, active safari when available, location, start time, expected clear time, reason, notes and resolution information.

## Security
All TC overstay CRUD actions re-check current operational responsibility in the backend. A TC cannot add or resolve an overstay record for another coordinator's truck. Accepted temporary handover trucks are included while active; trucks handed out are excluded.

## Dashboard navigation
Dashboard cards now act as navigation:
- My Trucks → full My Trucks page
- Current Safaris → My Trucks filtered to active safaris
- Need Attention → My Trucks filtered to attention
- Fines → full Fines page
- Overstay → full Overstay page
- Fleet Reports remains the standardized report centre

## Database migration
Run migration:
`20260919000000_tc_overstay_register`

Deployment:
```bash
cd backend
npm install
npx prisma generate
npx prisma migrate deploy
```
