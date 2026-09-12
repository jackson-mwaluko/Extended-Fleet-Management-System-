# IOMS V31.0.9 — TC Driver Performance & Post-Trip Visibility

## Driver post-trip checklist confirmed

The mandatory post-trip truck condition workflow remains enabled from the earlier Workshop release:

- Completing a safari creates a `PostTripInspection` in `PENDING` state.
- The truck moves to `INSPECTION_PENDING` instead of immediately becoming `AVAILABLE`.
- The driver must submit the full condition checklist (rating 1–5 plus Works / Doesn't Work).
- Ratings 1–2 or non-working items become maintenance findings.
- Critical brake/steering/unsafe findings can ground the truck and create a Workshop Job Card.
- A clean checklist clears the post-trip hold when there are no other Workshop jobs or operational holds.

## TC Driver Performance scorecards

My Transport Desk and My Fleet Reports now calculate driver scorecards for **only drivers currently attached to trucks under the logged-in TC's operational responsibility**. This includes accepted incoming temporary handovers and excludes trucks temporarily handed to another TC.

The score is derived from existing operational records; no duplicate performance table or manual score entry is introduced.

### Score components

- Safety — 35%
  - Trip violations
  - Road Patrol findings / holds / escalations
  - SHEQ/Fleet safety-related reports
  - Driver-linked fines
- Reliability — 25%
  - Delay events
  - Late completed safaris
  - Current route overstay
- Post-trip checklist compliance — 15%
  - Submitted vs pending mandatory post-trip checks
- Delivery reconciliation — 15%
  - Loaded vs offloaded tonnage variance when both weights exist
- Fuel efficiency — 10%
  - Driver/trip fuel records compared with the TC fleet-period efficiency baseline when enough data exists

Missing score components are excluded from the weighted result instead of being treated as failures.

Truck defects identified during the post-trip checklist are displayed as vehicle-care findings but are **not automatically treated as driver fault**.

## TC dashboard changes

- Driver score badge beside each assigned driver.
- Driver performance dashboard card with chart and attention list.
- Average driver score KPI.
- Count of drivers needing review.
- Direct link to Driver 360 and Driver Scorecards.

## My Fleet Reports changes

New **Drivers** tab with:

- Driver / Truck / Trailer
- Overall operational score
- Safety score
- Reliability score
- Post-trip checklist compliance
- Delivery reconciliation score
- Fuel efficiency / fuel score
- Completed safaris
- Fines
- Road Patrol findings
- SHEQ/Fleet reports
- Trip violations
- Average tonnage variance
- Driver/document alerts

The driver report supports the existing Print and CSV/Excel-compatible export functions.

## Needs Your Attention additions

TC now receives operational actions for:

- Low driver performance score
- Missing driving licence details
- Expired driving licence
- Driving licence expiring within 30 days
- Pending post-trip checklist after a completed safari

## Scope / security

All queries begin from the TC's current operational trucks. Driver data cannot expand the TC's Fleet scope.

## Database

No new Prisma migration is required specifically for V31.0.9.

