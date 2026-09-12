# IOMS V31.0.10 — TC Navigation & Standard Fleet Reports

## Transport Coordinator sidebar
The focused TC sidebar now includes:
- My Transport Desk
- My Trucks
- Fines
- Overstay
- Fleet Reports

The general Fleet & Transport management navigation remains hidden for the Transport Coordinator role, so the role stays focused and does not receive duplicate management menus.

## Clickable Transport Desk cards
The Transport Coordinator dashboard KPI cards are now navigation controls:
- My Trucks -> jumps to the TC truck board
- My Drivers -> Driver Performance / Fleet Intelligence
- Current Safaris -> filters the truck board to active/on-road trucks
- Need Attention -> filters to trucks requiring action
- Mileage -> Mileage report
- Fuel -> Routes & Refuelling view
- Operating Cost -> Expenses report
- Fines -> Fines report
- Overstay -> Overstay report

The cards include keyboard focus/activation for accessibility.

## Fleet Intelligence vs Fleet Reports
To avoid two pages with the same name:
- `Fleet Intelligence` is the TC operational analytics workspace (fines, mileage, expenses, overstay, routes/refuelling, driver scorecards and safari/tonnage analytics).
- `Fleet Reports` is the formal standardized report centre using the same branded PDF, Word and Excel templates available to Fleet management.

## Standard Fleet Reports for TC
The TC can generate standardized reports such as:
- Trip Safety & Driver Performance
- Truck Compliance Register
- Trailer Compliance Register
- Driver / Truck Violation summaries
- Road Patrol Findings
- Vehicle Fuel, Oil & Repair Logbook
- Fuel Efficiency
- Repair Cost
- Maintenance History
- Fleet Vehicle Register
- Trip Operations Report
- Responsibility Handover Report

The company-wide TC Capacity report is hidden from the TC catalogue.

## Server-side report scoping
Formal report export security is enforced in the backend, not only in the UI.
For a Transport Coordinator, report scope is:

`permanent assigned trucks + accepted incoming handover trucks - trucks currently handed out`

The same scope is applied to:
- Vehicle register
- Trips / trip safety
- Violations
- Fuel / logbook / efficiency
- Repair and maintenance
- Road Patrol findings
- Compliance exports
- Handover reporting

A TC requesting the capacity report directly receives only their own capacity row; other coordinators are never exposed.

## Database
No new Prisma migration is required for V31.0.10.
