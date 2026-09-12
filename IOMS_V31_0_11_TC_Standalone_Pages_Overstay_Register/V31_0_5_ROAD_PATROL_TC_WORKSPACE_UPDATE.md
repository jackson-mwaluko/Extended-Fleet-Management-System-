# IOMS V31.0.5 — Structured Road Patrol + Transport Coordinator Workspace

## 1) Road Patrol — Structured Roadside Inspection

The old free-text/manual-outcome roadside inspection has been replaced with a structured operational checklist.

### Checklist sections
- Driver: identity, licence, fitness/fatigue, PPE
- Truck: tyres, brakes, steering, lights, engine/noise, leaks, visible damage
- Trailer: tyres, lights/reflectors, coupling/fifth wheel, air/electrical connections, body/landing gear, load security
- Safety equipment: extinguisher, triangles, first aid kit, reflective vest
- Documents: truck, driver and cargo documents
- Cargo/load: load security and seal condition

Each applicable item is rated:
- GOOD
- ATTENTION
- UNSAFE
- NOT APPLICABLE

### System decision
The officer no longer manually chooses the final outcome or which department receives the problem.

IOMS calculates:
- CLEAR / SAFE TO CONTINUE
- OBSERVATION / CONTINUE WITH ATTENTION
- HELD / STOP & ESCALATE

Routing is automatic:
- Mechanical findings -> Workshop
- Document/licence/compliance findings -> Compliance
- Safety findings / any unsafe finding -> SHEQ

Unsafe findings create the existing Road Patrol operational hold and retain the existing corrective-action / follow-up workflow.

The inspection screen also shows the current truck, trailer, driver, safari/route and the single Loaded Tonnes value recorded at journey start. Road Patrol does not re-enter tonnage.

## 2) Transport Coordinator — My Transport Desk

The TC login is simplified around one operational workspace instead of overlapping My Dashboard / My Desk / My Fleet screens.

### New TC home
- `/` opens **My Transport Desk** for TRANSPORT_COORDINATOR.
- **My Dashboard** and **My Desk** are hidden for TC.
- **My Fleet** is renamed **My Transport Desk**.
- Management-style Fleet navigation is hidden from TC.
- Workshop access for TC is reduced to the Workshop Issue Queue where they can raise/monitor maintenance issues.

### What the TC sees first
Four focused KPIs:
- My Trucks
- My Drivers
- Current Safaris
- Need Attention

The working list contains only trucks currently under the TC's operational responsibility and shows:
- truck + trailer
- current driver and phone
- current safari, status and route
- Loaded Tonnes
- latest location
- readiness / operational alerts

Primary actions are kept visible:
- Chat Driver
- Call Driver
- View Safari
- Start Journey
- Complete Safari
- Maintenance

Less-frequent controls (odometer, fuel points, Truck 360, QR, driver details, reports, etc.) are grouped under **More truck & safari controls**.

## 3) TC assignment/capacity restrictions

A Transport Coordinator can no longer:
- assign a truck to another TC
- change permanent coordinator ownership
- create/restore coordinator handovers
- bulk reassign trucks between TCs
- reassign a driver's/truck's coordinator to another TC
- view other coordinators' capacity

The capacity endpoint returns only the logged-in TC's own capacity row when accessed by a TC. Management roles retain the full capacity/assignment tools.

During an active temporary handover, the original TC no longer sees or controls that handed-out truck/driver as an operational asset until the cover ends. The receiving TC sees the asset as temporary operational responsibility.

## 4) TC-to-driver chat privacy

**Chat Driver** opens or creates a direct Fleet message thread with the driver currently assigned to that TC's operational truck.

For TRANSPORT_COORDINATOR and DRIVER roles, Fleet message thread/message access is participant-scoped. A TC cannot browse another TC's driver conversations.

## Database

V31.0.5 introduces no new Prisma schema migration. It keeps all migrations already shipped in V31.0.4 and earlier.

## Deployment

Backend:
```bash
cd backend
npm install
npx prisma generate
npx prisma migrate deploy
npm start
```

Frontend:
```bash
cd frontend
npm install
npm run build
```

## Validation

Source validation performed before packaging:
- all backend JavaScript source files: Node syntax check
- all frontend JS/JSX source files: parser validation
- package JSON / lock files: JSON validation
- targeted Road Patrol / TC route wiring checks
