# Workshop Job Card & Post-Trip Inspection Update

This build extends the existing Workshop lifecycle without replacing it.

## Added workflows

- SHEQ can approve a vehicle-linked case and create a Workshop Job Card directly.
- Driver maintenance reports are routed to SHEQ for review before a Job Card is created.
- Transport Manager, Operations Manager, Transport Coordinator, SHEQ and management roles can create Job Cards from the Workshop Issue Queue.
- Workshop Job Cards now retain their source, source report/trip/driver, category, defect, severity and bulk-import batch reference.
- Bulk Job Card creation supports Excel (`.xlsx`) and CSV uploads and includes a downloadable Excel template.
- Completing a trip now places the truck in `INSPECTION_PENDING` and creates a mandatory post-trip inspection for the assigned driver.
- The driver checklist captures component ratings (1–5), working/not-working status and notes.
- Checklist ratings 1–2 or items marked not working automatically create a Workshop Job Card.
- Critical checklist failures (rating 1, or failed brakes/parking brake/steering) ground the truck and require SHEQ release before Workshop release.
- A truck cannot be assigned while `INSPECTION_PENDING`.
- Workshop release recalculates availability and will not bypass another open job or a pending post-trip inspection.

## Database deployment

Run the normal backend deployment commands so the new Prisma migration is applied and the Prisma client is regenerated:

```bash
npm install
npx prisma generate
npx prisma migrate deploy
```

New migration:

`backend/prisma/migrations/20260915000000_workshop_intake_posttrip/migration.sql`

## Validation performed for this package

- Changed backend JavaScript files passed `node --check`.
- Changed frontend JavaScript/JSX files passed a syntax parse check.
- The full npm/Vite/Prisma build could not be run in the packaging environment because the required npm dependency tarballs were not available in its offline cache.
