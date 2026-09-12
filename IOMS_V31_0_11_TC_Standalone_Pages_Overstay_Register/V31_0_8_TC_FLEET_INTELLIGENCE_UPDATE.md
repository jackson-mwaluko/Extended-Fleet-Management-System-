# IOMS V31.0.8 — Transport Coordinator Fleet Intelligence

## Purpose
This release expands the Transport Coordinator (TC) workspace without turning the role into a company-wide Fleet Manager. Every TC dashboard, report, fine, mileage, expense, overstay and route/refuelling view is resolved from the trucks currently under that coordinator's operational responsibility.

Operational responsibility means:
- Trucks permanently assigned to the TC;
- Plus trucks received through an accepted temporary handover;
- Minus trucks the TC has temporarily handed to another coordinator.

Other coordinators' fleet capacity and operational data remain outside the TC workspace.

## Modern My Transport Desk
The My Transport Desk now includes a modern analytics section with:
- Fleet status chart;
- Mileage trend chart;
- Operating-cost breakdown chart;
- Current-period mileage, fuel, operating cost, fines and overstay KPIs;
- A ranked **Needs Your Attention / Next Action** queue.

The operational truck cards remain below the analytics so the TC can move directly from an alert to the truck or safari action.

## Next Action engine
IOMS now produces practical TC follow-ups from live fleet data, including:
- Safari overstay / approaching overstay;
- Loaded truck waiting to start journey;
- Missing loaded tonnes;
- Border exit update required;
- Destination/offloaded tonnes required;
- Missing refuelling plan;
- Stale truck location;
- Open fine requiring follow-up;
- Available truck ready for next assignment.

## My Fleet Reports
A new **My Fleet Reports** workspace is available to Transport Coordinators with these views:

### Fines
- Fines for current TC trucks only;
- Truck, trailer, driver and safari context;
- Fine category, location, control/reference, amount and status;
- TC can record a fine only against a truck currently under their responsibility.

### Mileage
- Period mileage by truck;
- Current odometer;
- Fuel litres and fuel cost;
- KM/L efficiency;
- Fuel cost per KM.

Mileage uses odometer deltas and ignores implausible single-step jumps when calculating the dashboard KPI.

### Expenses
- Trip expenses associated with the TC's trucks/safaris;
- Operating-cost KPI combines trip expenses, fuel transactions and fines;
- Cost per KM is calculated when mileage is available.

### Overstay
- Only active safaris belonging to the TC's current trucks;
- Route overstay/warning status;
- Start time, deadline, hours overstay and review/reason context.

### Routes & Refuelling
- Routes actually used by the TC's safaris during the selected period;
- Route distance and active safari count;
- Master route refuelling points and planned litres;
- Active safari refuel plans remain available through My Transport Desk.

### Safari / Tonnage
- Truck and trailer;
- Driver;
- Safari and route;
- Loaded date;
- Border arrival/exit;
- Destination arrival;
- Offloading date;
- Loaded tonnes;
- Offloaded tonnes;
- Calculated tonnage difference;
- Safari status.

Reports can be printed and exported to CSV for Excel.

## TC finance/API scope hardening
The older generic Fleet finance endpoints were also tightened for Transport Coordinators:
- Fines are vehicle-responsibility scoped;
- Mileage/earnings exposed to a TC must be linked to a safari belonging to a currently responsible truck;
- Trip expenses must be linked to the TC's current truck or its safari;
- A TC cannot create or move a fine onto another coordinator's truck.

This prevents direct URL/API access from bypassing the My Transport Desk ownership rules.

## Navigation
The TC navigation stays intentionally small:
- My Transport Desk
- My Fleet Reports
- Messages / other already-approved operational shortcuts

Fleet-wide management screens are not reintroduced for the TC role.

## Database
No new Prisma schema migration is required specifically for V31.0.8. This release uses the Fleet, fine, fuel, mileage, route/refuelling, trip expense, handover and overstay data already present in the project.

## Validation
- Backend JavaScript source syntax checked with Node.
- Frontend JavaScript/JSX parsed with TypeScript's JSX parser.
- Full npm dependency installation/build may still need to be run in the deployment environment if dependencies are not already installed.
