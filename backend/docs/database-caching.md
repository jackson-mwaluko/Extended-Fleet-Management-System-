# Database load: what was optimised and how

December 2026. Ported from Project V34 (commits `cc21c7b` and `04b734d`) as one patch; the only hand change was keeping both sets of imports in `src/index.js` (MWB also installs the trip calibration and mileage hooks).

## 1. What the database was spending its time on

The Supabase **Query Performance** report (pg_stat_statements) showed:

| Query (simplified) | Calls | Mean | Max | Share of DB time |
|---|---|---|---|---|
| `SELECT * FROM "ComplianceDocument" WHERE companyId=$1 AND ownerType=$2 AND isCurrent=$3 ORDER BY updatedAt DESC` (no LIMIT) | 1,107 | 1.6 s | 24.6 s | 18.9% |
| Same table, `… AND (ownerType='VEHICLE' AND vehicleId IN (≈595 ids)) OR (ownerType='TRAILER' AND trailerId IN (≈580 ids))` | 303 | 3.3 s | 57.0 s | 11.0% |
| ~12 more variants of the two above (different id-list lengths) | 2,900+ | 0.3–2.9 s | up to 58 s | ≈55% |
| `ComplianceDocument … ORDER BY expiryDate, updatedAt LIMIT 2000` | 204 | 1.3 s | 30 s | 2.8% |
| `UPDATE "Vehicle" SET complianceRemarks, ownerName …` | 1,088 | 338 ms | 1.6 s | 4.0% |
| `SELECT * FROM "Vehicle" WHERE companyId=$1 AND deletedAt IS NULL ORDER BY registrationNumber LIMIT/OFFSET` (2 rows) | 2,459 | 170–240 ms | 9 s | 5.3% |
| Supabase's own schema introspection (`pg_type`/`pg_class`, role `authenticator`) | 3,360 | 71 ms | 1 s | 2.6% |

**About 85% of all database time was one thing:** reading *every* current truck and trailer
compliance document of a company (~2,500 rows, all 28 columns, sorted) on every page view.

### Where those queries came from

* `buildComplianceAssetRows()` in `src/services/fleet/compliance.service.js`, called with no
  search by: the compliance dashboard and register (`complianceController.js`, 5 places), the
  executive dashboard (`executiveController.js`), missing-documents
  (`missingDocuments.service.js`), compliance combinations (`complianceCombinations.service.js`)
  and connected operations (`connectedOperations.service.js`).
* `loadComplianceReadinessContext()` (same file), which built the 600-id `IN (…)` lists from
  the whole fleet — the same rows, asked for differently.
* None of it was cached, so every viewer of every one of those pages re-read the same rows.
  Under concurrent use the reads queued behind each other, giving the 24–58 s spikes.

## 2. What was changed

### 2.1 One shared read of a company's current compliance documents — `cc21c7b`

`src/services/fleet/compliance.service.js`

* New `currentAssetDocs(companyId)`: one query —
  `WHERE companyId AND isCurrent AND ownerType IN ('VEHICLE','TRAILER') ORDER BY updatedAt DESC`
  — grouped into a `Map("VEHICLE:<id>" | "TRAILER:<id>" → docs[])` and cached
  (`TTL.COMPLIANCE_DOCS`, 2 minutes).
* `buildComplianceAssetRows()` uses it for the whole-fleet case. A **search** or an **id list**
  (one truck's page) still reads just those assets live.
* `loadComplianceReadinessContext()` uses it and cuts it down to the ids asked for; the 600-id
  `IN` lists are gone.
* **Correctness:** `installComplianceDocCache(prisma)` (Prisma `$use` middleware, registered in
  `src/index.js`) clears the copy after every successful `ComplianceDocument` write
  (create/createMany/update/updateMany/upsert/delete/deleteMany), and again 3 s later so a page
  that read the old rows while the write's transaction was still open does not keep them.
  A failed write does not clear it.
* **Dispatch stays live:** `evaluateTripCompliance()` without a context (the dispatch / audit
  gate) still reads the documents directly. Only boards and registers use the shared copy.
* The copy is shared between callers, so it must not be mutated (checked: the helpers only
  `filter` and sort the filtered copy).
* **Index** (migration `20261209100000_compliance_current_docs_index`):
  `ComplianceDocument(companyId, isCurrent, ownerType, updatedAt DESC)` — the shared read comes
  back already in order, without a sort step. Apply with `npx prisma migrate deploy`.

Result: instead of thousands of 0.3–3 s reads, one read per company per document change
(at most every 2 minutes).

### 2.2 Dashboards shared by scope, refreshed on writes — `04b734d`

#### a) One copy per scope instead of one per user

Twelve dashboards were cached under the viewer's **user id**, so 40 managers of one company
meant 40 rebuilds. Each builder was checked: it uses the user *only* to resolve a scope (and
the executive dashboard also the role). The cache key is now a fingerprint of that scope —
`scopeKey(...)` in `src/utils/ttlCache.js` (SHA-1 of stable, key-sorted JSON, 22 chars).

| Cache key | File | Key is built from |
|---|---|---|
| `dashstats:` | `controllers/dashboardController.js` | the 4 resolved scopes (assets, tickets, requests, maintenance) |
| `fleet:dash:` | `controllers/fleet/dashboardController.js` | `fleetScopeWhere(user, acting)` |
| `gm:overview:` | `controllers/gmOverviewController.js` | `fleetScopeWhere` |
| `fleet:journeys:` | `controllers/fleet/journeyBoardController.js` | `fleetScopeWhere` |
| `sheq:dash:`, `sheq:spotlight:` | `controllers/sheq/dashboardController.js` | `accessibleCompanyIds(user)` |
| `controltower:` | `services/connectedOperations.service.js` | `scopeCompanyIds(user, acting)` |
| `fleetstatus:` | `services/fleet/fleetStatus.service.js` | `scope(user, acting)` (includes a TC's own trucks and coordinator id) |
| `exec:dash:` | `controllers/executiveController.js` | role + `resolveExecutiveScope` + panels + display currency |
| `cfo:dash:`, `cfo:analytics:` | `controllers/executiveController.js` | `resolveExecutiveScope` + display currency (+ months) |
| `compliance:dash:` | `controllers/fleet/complianceController.js` | company id only |

A TC's scope contains their own trucks, so TCs never share with managers. **Left per user on
purpose** (personal content): `mydesk:`, `fleet:my-journeys:`, `desk:`, `brief:`,
`exec:period:`, `perm:`, `companyaccess:`.

#### b) Dashboards follow the data; TTL 45 s → 10 min

* `DASHBOARD_CACHE` now carries `refreshOnWrites: true`.
* `src/services/cacheWatch.js` → `installCacheWatch(prisma)` (registered in `src/index.js`):
  after any successful write to a table **not** in `QUIET_TABLES`, it calls
  `markDashboardsStale()` (and once more 3 s later, one timer per burst).
* A stale-marked dashboard is **not thrown away**: the next viewer gets the copy immediately and
  one rebuild runs behind them, at most every `MIN_REBUILD_MS` (30 s) while writes continue.
  A write that lands *during* a rebuild leaves the new copy marked, so it rebuilds once more.
* `QUIET_TABLES` (writes never refresh dashboards): `LocationPing, ActivityLog, Notification,
  DeviceToken, RefreshToken, Message, MessageThread, MessageThreadRead, OperationalUserState,
  DashboardPreference, Note, SheqReportNumberSequence, ShipmentNumberSequence, Setting`.
  It is a deny-list on purpose: a new table refreshes dashboards by default (safe), and only
  known-noisy tables are excluded.
* `TTL.DASHBOARD` 45 s → **10 minutes** (it now only bounds clock-driven figures such as
  "overdue" / "today", and other server instances).

#### c) The access lookups the scope keys need

Resolving a scope on every dashboard request would have added 2–3 queries per request, so:

* `src/utils/fleetAccess.js`: the `FleetAccessGrant` + `FleetAccessDelegation` reads behind
  `accessibleFleetCompanyIds()` are cached per user (`fleetaccess:<userId>`, 30 s, the same as
  permissions). Rows whose `effectiveTo` has passed since are filtered out on use.
* `src/utils/companyScope.js`: the `User` read in `accessibleCompanyIds()` is cached
  (`useraccess:<userId>`, 30 s).
* `cacheWatch.js` clears them immediately on writes to `FleetAccessGrant`,
  `FleetAccessDelegation`, `User`, `UserCompanyAccess`, `Employee`.

#### d) The status poll

Every open browser tab and phone calls `GET /api/public/system-status` every 60 s, and each call
read the user from the database. `src/middleware/auth.js` now exports `cachedAuthUser(userId)`
(the same 15 s identity cache every authenticated request uses) and `settingsController.systemStatus`
uses it.

#### e) Measuring it — `GET /api/dashboard/cache-stats` (Super Admin)

Since the server process started:

* `summary`: served from cache vs rebuilt from the database, and the hit percentage.
* `cache.groups`: per key group — `hits`, `stale` (served old while refreshing), `waits`
  (someone waited for a build), `rebuilds`, `writeRefreshes`.
* `database.tables`: reads, writes, total and average ms per Prisma model, busiest first.

Counters are per process and reset on restart.

### 2.3 Switches and limits

* `DISABLE_QUERY_CACHE=true` turns every cache off (escape hatch, no deploy needed).
* The cache is off under tests unless a test sets `FORCE_QUERY_CACHE=true` before import.
* All of this is **in-process memory**. With one server instance that is exact. With two or more
  instances each keeps its own copy and a write on one does not mark the others — that is the
  point to add Redis (a shared second layer behind the same `cached()` / `invalidate()` /
  `markDashboardsStale()`; `services/eventBus.js` already publishes through Redis when
  `REDIS_URL` is set).

## 3. Not done (yet)

* **Vehicle list** (`Vehicle … ORDER BY registrationNumber LIMIT/OFFSET`, 5.3%): could share a
  cached page per scope the same way.
* **Compliance bulk import** (`UPDATE "Vehicle"` one row at a time, 4%): only during imports;
  batching would shorten the import.
* `exec:period:` is still per user (not analysed).
* Supabase's own introspection query cannot be changed from the app.

## 4. Tests

* `tests/complianceDocCache.test.js` — grouping, cleared by every write type only, not on a failed write.
* `tests/ttlCache.dashboards.test.js` — 10-minute hold with no writes; refresh behind the viewer
  after a write (≤ every 30 s); a write during a rebuild; permissions not affected; stats;
  `scopeKey` (order-independent, TC ≠ manager, role-sensitive); which tables refresh;
  access caches cleared on grant/user writes.
* Full suite: no new failures against the baseline.

## 5. Deploying

1. Push. Render redeploys.
2. Render's build command must apply migrations (the service runs plain Node, no Docker):
   `npm install && npx prisma generate && npx prisma migrate deploy`
3. A day later, check `/api/dashboard/cache-stats` and export Query Performance again;
   `ComplianceDocument` should have dropped away and the new top rows are the next targets.

## 6. Reusing this on another copy of the code (e.g. MWB)

If the files match the pre-change versions, apply the two commits as a patch:

```
# in Project V34
git diff b58cd47 04b734d > optimizations.patch
# in the other repo
git apply --3way optimizations.patch
```

Otherwise, give an engineer or an AI coding agent this instruction:

> Reduce database load in `backend/` the way Project V34 did (see `backend/docs/database-caching.md`):
> 1. Find every query that reads a whole company's `ComplianceDocument` rows (in
>    `buildComplianceAssetRows` and `loadComplianceReadinessContext`) and replace them with one
>    cached per-company read (`currentAssetDocs`), cleared by a Prisma `$use` middleware on every
>    `ComplianceDocument` write and again 3 s later. Keep dispatch/audit checks live. Add the index
>    `(companyId, isCurrent, ownerType, updatedAt DESC)` as a migration.
> 2. For every `cached(...)` key that contains `req.user.id` / `user.id`, read the builder and list
>    every use of the user. If the user is only used to resolve a scope (and role), key the cache
>    by `scopeKey(role?, resolvedScope)` instead; leave personal dashboards per user.
> 3. Add `refreshOnWrites` + `markDashboardsStale()` to `ttlCache.js` (serve the copy, rebuild
>    behind, at most every 30 s, keep a write that lands mid-rebuild), a `cacheWatch.js` Prisma
>    middleware that marks dashboards stale on writes to any table except a quiet deny-list, and
>    raise `TTL.DASHBOARD` to 10 minutes.
> 4. Cache the per-user access reads behind scope resolution (fleet grants/delegations, company
>    access) for 30 s, cleared on writes to those tables; make the system-status poll use the
>    cached sign-in identity.
> 5. Add `GET /api/dashboard/cache-stats` (Super Admin) with cache hits/rebuilds and per-table
>    database reads/writes.
> 6. Write tests for each, run the full suite before and after, and report only new failures.
