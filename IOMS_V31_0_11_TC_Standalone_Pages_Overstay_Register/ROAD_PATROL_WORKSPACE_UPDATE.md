# IOMS V31.0.4 — Road Patrol / My Patrol Workspace

## What changed

### My Patrol is now shift-driven
- Road Patrol officers start and end a real patrol shift.
- Shift stores assigned coverage, start/end timestamps, GPS positions, end-of-shift remarks and summary counts.
- Inspections and Road Patrol assistance handled during the shift are linked to that shift.

### Coverage-first dashboard
- Removed the old My Patrol emphasis on the whole Fleet and idle trucks.
- My Patrol now prioritizes active trips matching the officer's active Road Patrol assignment.
- ROUTE assignments match the Fleet route directly.
- CORRIDOR/REGION assignments use route/origin/destination text when a fixed route is not linked.
- When no assignment exists, the dashboard warns the officer and falls back to active journeys so existing operations are not hidden.

### Priority queue
Trucks in the officer's coverage are automatically prioritized when they have:
- open roadside assistance,
- active operational holds, or
- a delayed active trip.

Direct actions are available from My Patrol: truck details, inspect, assist, call driver and map location.

### Search Fleet retained for exceptions
The previous `Road Patrol — All Fleet` page remains available but is renamed `Search Fleet`. It is no longer the primary Road Patrol workflow.

### Better operational visibility
My Patrol now shows:
- current coverage / corridor / route,
- shift schedule and duty status,
- trucks in coverage,
- priority trucks,
- open assistance and emergencies,
- the officer's follow-ups,
- inspections completed today,
- quick QR / Search Fleet / Map actions.

## Database migration
Run:

```bash
cd backend
npm install
npx prisma generate
npx prisma migrate deploy
```

New migration:
`20260917000000_road_patrol_shift_workspace`

It adds:
- `RoadPatrolShift`
- `RoadPatrolInspection.patrolShiftId`
- `RoadPatrolAssistanceCase.patrolShiftId`

## Validation performed
- All backend source JavaScript files passed `node --check`.
- All frontend JS/JSX source files passed syntax parsing.
- Full dependency-based Vite/Prisma execution was not run because node_modules are not bundled in this project package.
