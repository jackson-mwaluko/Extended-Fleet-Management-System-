# FleetOps Mobile

Flutter app for the FleetOps backend in `../backend`. One app, role-based: each user gets the tabs for their role, filtered by the permissions `/auth/me` returns.

## Run

```bash
cd mobile
flutter pub get
# Use the production FleetOps backend (default)
flutter run
# Use a backend running on the host from the Android emulator
flutter run --dart-define=API_URL=http://10.0.2.2:4000/api
```

Debug builds allow plain HTTP for local development. Release builds require HTTPS.

Drivers sign in with their **truck registration number** and the temporary password from their Transport Coordinator, and must change it on first sign-in.

## Roles

| Role | Tabs |
|---|---|
| Driver | Journey · History · Issues · Me |
| Transport Coordinator | My Fleet (truck board, on-behalf updates, **handovers**, driver allocation) · Approvals (fuel, delays, handover invites) · Issues · Me |
| Transport / Operations Manager | Overview · Fleet (assign driver / TC per truck, end handovers) · Approvals · Issues (team queue) · Me |
| GCEO / GM / Super Admin | Pulse (executive dashboard, company comparison) · Fleet* · Approvals* or Desk · Issues · Me |
| GCFO / Finance Manager | Finance (MTD P&L, Trends from the header) · Pulse (GCFO) · Approvals* · Issues · Me |
| SHEQ Officer / Manager | Desk · Observe · Actions (CAPA) · Issues · Me |
| Workshop (Department Manager or WORKSHOP_MANAGER bundle) | Workshop · Jobs · Requests · Issues · Me |
| Everyone else | Desk · Observe · Issues · Me |

\* shown only when the user holds the matching permission. Role → tabs lives in `lib/features/shell/role_home.dart`.

**Procurement** (every role, under **Me**, while Stores & Procurement is on): *My purchase requests* — ask Procurement to buy something (department, category, items, why, urgency), follow its five statuses (approval, procurement, delivery, payment, handover), the officer, the next step and who has it, comment, and confirm receipt. Buyers and Stores also get the *Procurement queue* (every department's requests; filter late or not assigned; **Take it**). Supplier choices waiting for the second approval appear in **Approvals** with the recommended supplier and why approval is needed. Procurement notices open the request. Buyers and store keepers also get *Receive goods*: the open orders (late ones flagged), and for each order what was **delivered** and what was **rejected** per line, with the reason (damaged, wrong item, poor quality, expired, not genuine, used, other), the delivery note number, inspection notes and a photo. Only the accepted quantity goes into stock and can be billed; rejected goods stay due on the order. The photo goes on the purchase request's timeline. Earlier receipts show their inspection, and rejected goods can be recorded as **returned to the supplier**. Receiving is online-only (the server checks it against the order). ICT orders (serial numbers) are received on the web. Endpoints: `/stores/procurement/overview`, `/stores/purchase-orders?status=OPEN`, `/stores/purchase-orders/:id` (+ `/receive`), `/stores/goods-receipts/:id/returned`. Quotes and orders stay on the web. Endpoints: `/procurement/meta`, `/procurement/requests/mine`, `/procurement/queue`, `/procurement/requests/:id` (+ `/assign`, `/confirm-receipt`, `/comments`); screens in `lib/features/procurement/`.

Alerts open from the bell on each home screen. **Issues** = report an issue (area, category, severity, photo, GPS), track my issues, and for the responsible team: assigned/team queues, take ownership, move status, reply, comment.

Multi-company users can switch company focus from **Me**; it sets `X-Acting-Company` exactly like the web top bar.

## Offline

Local storage is **Isar** (`isar_community`, the maintained fork — the original `isar` package stopped at 3.1 in 2023). Two collections in `lib/core/local_db.dart`:

- **CachedResponse** — every GET is saved per user and company. With no connection the last saved copy is shown and a pill above the nav bar says how old it is. Pull-to-refresh asks the server for fresh numbers (`?fresh=1`, like the web refresh buttons).
- **OutboxEntry** — writes made without signal (journey steps, fuel/odometer/workshop requests, road assistance, delay explanations, post-trip checks, issues, comments, observations, on-behalf updates). Photos are copied into app storage. `lib/core/sync.dart` replays them oldest-first when the phone reconnects, on app resume, every 45 s, or from **Waiting to send**. Anything the server rejects stays visible with the reason, to retry or discard.

Journey updates carry `recordedAt` (the time the driver tapped); the backend uses it for the update time when it is within the last 7 days, so milestones and TAT stay correct after a late sync.

Decisions (approvals, status moves, handovers, allocation) stay online-only: the server validates them against the current state.

After changing `local_db.dart`, regenerate: `dart run build_runner build`.

## What the driver can do

| Area | Backend endpoint |
|---|---|
| Accept / decline a trip offer | `POST /fleet/trips/offers/:id/respond` |
| One-tap journey steps: Loading → Loaded (tonnes) → Start Journey → At Border → Exit Border → At Offloading → Offloading (tonnes) → Delivered (POD photo) → Close trip | `POST /fleet/trips/:id/updates` |
| Road events: checkpoint, refuelling, waiting for client, delayed, breakdown | `POST /fleet/trips/:id/updates` |
| Post-trip truck condition check (blocks the next dispatch) | `GET/POST /fleet/me/post-trip-inspection` |
| Fuel request, road patrol assistance, mileage, workshop item, delay explanation | `/fleet/fuel/requests`, `/fleet/roadpatrol/assistance`, `/fleet/vehicles/:id/odometer`, `/fleet/workshop/stock-requests`, `/fleet/trips/:id/overstay-explanation` |
| Trip history and timeline, notifications, profile, English / Kiswahili | `/fleet/me/my-truck`, `/notifications`, `/fleet/me/driver-operational-profile` |

Every journey update carries GPS (when available) and `source: MOBILE_APP`.

## Translations

Kiswahili text comes from the web app's `frontend/src/i18n/fleetDriverCopy.js`. After changing that file, run:

```bash
node tool/export_sw.mjs
```

Phrases used only by the mobile app are in `lib/core/i18n.dart`.

## Layout

```
lib/
  core/       API client (token refresh, company header), session, i18n, theme
  features/
    auth/        login, change password
    driver/      shell, home (journey), history, me, forms, post-trip inspection
    ops/         fleet board, truck detail, manager overview, approvals inbox
    leadership/  executive pulse, CFO finance + trends
    sheq/        desk, quick observation, CAPA actions
    workshop/    overview, job cards, parts/issue requests
    common/      personal desk, staff profile + company switcher
    shell/       role → tabs, animated floating nav bar
    notifications/
  widgets/    shared UI kit (KPI tiles, hero header, skeletons, approval buttons)
```

UI: Iconsax icons (`iconsax_flutter`), `flutter_animate` for entrance/press animations, `fl_chart` for finance charts, Plus Jakarta Sans via `google_fonts` (pinned to 8.x — 9.x moved to the separate `material_ui` package).

## Tests

```bash
flutter test
```

`test/screens_smoke_test.dart` renders every role's main screens with sample data on a phone-sized viewport and scrolls through them, failing on any overflow or layout error.
