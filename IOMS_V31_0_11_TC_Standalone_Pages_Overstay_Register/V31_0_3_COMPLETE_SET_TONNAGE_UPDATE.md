# IOMS V31.0.3 — Complete Set Update + Journey Tonnage

This build includes all V31.0.2 Workshop/SHEQ/Post-Trip changes and adds the requested Fleet refinements.

## 1. One actual loaded-tonnes value at Start Journey

- There is **no new expected-tonnage field**.
- Normal trip creation/bulk trip preparation no longer asks for cargo weight as a second planning input.
- When the Driver taps **Start Journey**, a mandatory **Loaded tonnes** dialog appears.
- A TC/TM/OM starting the journey from Fleet Operations is also asked for the same single tonnage value.
- A Transport Coordinator can submit `STARTED_JOURNEY` on behalf of the driver and enter the tonnage in the normal Journey Update screen.
- The value is stored on the Trip as `loadedTonnes`, with who entered it, their role, and the entry timestamp.
- The Start Journey timeline entry also retains the tonnage.
- Validation prevents zero/negative values and catches likely kg-vs-tonnes mistakes (>200 tonnes).

## 2. Complete Set import is update-first, not duplicate-reject-first

The existing Truck / Trailer / Complete Set design is retained.

For Complete Set bulk uploads:

- Existing trucks are matched by **normalized registration number**.
- Existing trailers are matched by **normalized registration number**.
- Matching also works for older records created before the Fleet identity index was introduced.
- Existing matching assets are **not recreated**.
- Missing Truck/Trailer/Driver details from the spreadsheet are filled in.
- Existing non-empty master data is not silently overwritten.
- A conflicting uploaded chassis value does not reject an otherwise valid existing Complete Set; the unsafe chassis update is skipped and reported as a note while the rest of the set continues.
- Trailer hooking is updated to the uploaded truck, including reassignment from a previous truck where required.
- Driver assignment is updated to the uploaded truck, including reassignment where required.
- Existing external drivers can be matched by licence number, phone, or name instead of being duplicated.
- Driver documents are matched/updated instead of blindly duplicated.

### Import result summary

The importer now reports counts including:

- Rows processed
- Trucks created / matched / updated / fields filled
- Trailers created / matched / updated / fields filled
- Drivers created / matched / updated / fields filled
- Complete Sets created / updated / unchanged
- Trailers hooked / reassigned
- Driver assignments / reassignments
- Driver documents created / updated
- Warnings and true row errors

## Database migration

New migration:

`backend/prisma/migrations/20260916000000_journey_tonnage_complete_set_update/migration.sql`

Deploy with your normal backend sequence:

```bash
npm install
npx prisma generate
npx prisma migrate deploy
```

Then rebuild the frontend:

```bash
npm install
npm run build
```

## Validation performed while packaging

- Every JavaScript file under `backend/src` passed `node --check`.
- All 210 JavaScript/JSX source files under `frontend/src` parsed successfully with a JavaScript/JSX parser.
- A full `npm ci` / Vite production build was not available in the packaging environment because dependency installation could not complete, so the generated `frontend/dist` directory is intentionally excluded from this source package. Rebuild it after installing dependencies.
