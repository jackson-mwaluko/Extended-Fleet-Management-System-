# FleetOps budget creation assessment

Keep the current **Finance → Budgets** module and add a **Build from FleetOps data** option. The new option should take Finance from historical coverage and editable business assumptions to a calculated draft. AI should help explain, challenge and edit the assumptions through proposals. Existing Finance permissions and approvals should govern the resulting budget.

## Current module and live checks

- The current Finance module already has annual versions, 33 budgetable P&L accounts in the test response, a monthly grid, approved version comparison, and budget versus actual with commitments and a year-end estimate. Users can start blank, copy a version, or use prior-year posted actuals with a uniform percentage change. There is a separate Cash Forecast module. The current budget assessment supersedes the earlier discovery that Finance lacked a wired budget workflow.
- I used existing synthetic data in **FleetOps Repair QA RPMKNS5T**. A 2027 draft seeded from 2026 actuals with a 10% uplift generated two account-month lines, both in December, including **TZS 616,000 in fuel**. The working copy then accepted a January fuel override of TZS 100,000, and the approved baseline stayed at TZS 616,000 while the draft showed TZS 716,000 annual fuel. These are fixture amounts. They illustrate partial coverage and draft comparison.
- Live approval checks passed. Submission locked edits, the submitter was denied self-approval, the GCFO approved the baseline, and copying it produced a separate draft. Both synthetic versions remain available in the QA company.
- **API gap.** A documented lines-only draft update returned HTTP 409, even though the version was a draft. A save with lines and assumptions, as the Finance page sends, succeeded. The draft status guard should work for a lines-only save before imports or AI draft application rely on it. The grid also reconstructs line values without line notes. Preserve provenance and notes end to end before adding generated lines.
- **Planning gaps.** Rows are keyed by account and month. Department, route and cost centre cannot each own a slice of the same account-month in the current model. Missing history and genuine zero activity can look the same. The year-end estimate is actuals plus the larger of remaining budget or commitments. It is a rule-based estimate with no monthly volume, unit-price or scenario model behind it. Its current-year commitment aggregation also does not schedule commitments into individual months.
- **Tests.** 25 targeted backend tests and 12 frontend tests passed for Budgets and Cash Forecast. Live testing used the API and synthetic fixtures. Browser click-through, live AI calls and production budget data were outside this assessment. No product code or environment settings changed.

[Budget service](../backend/src/services/finance/budgets.service.js#L119), [Budget data model](../backend/prisma/schema.prisma#L12255), [Monthly grid](../frontend/src/pages/finance/Budgets.jsx#L30)

## Reuse the data FleetOps already captures

| Budget line | Starting data | Calculation Finance can review |
| --- | --- | --- |
| Freight revenue | Delivered tonnes and trips, client rate cards, booked work and route history | Use planned tonnes × contracted rate for per-tonne jobs, or planned trips × contracted trip rate. Separate contracted work from expected volume. |
| Fuel | Route distances and load states, truck consumption, station and depot prices, and reliable tank readings | For each route and month, multiply loaded and empty kilometres by their respective litres per kilometre, then by the effective fuel price by station or currency. Expose the age of the price and the confidence of the consumption estimate. |
| Driver and payroll | Approved pay structures, payroll runs, staffing plan, and planned driver mileage and allowances | Use monthly aggregate payroll and statutory costs. Assign trip allowances to their correct accounts and reconcile against Payroll where amounts overlap. |
| Workshop and parts | Planned services, usage intervals, job histories, Stores issues and open procurement | Estimate scheduled work from service forecasts, with a separate breakdown reserve based on comparable vehicle history. Distinguish parts consumed from inventory still held and from supplier payments. |
| Insurance, permits and other recurring costs | Premium schedules, renewals, approved requests, contracts and Finance postings | Schedule known costs by month, flag unpriced renewals, and carry payment dates to the cash forecast separately. |

Use journal actuals as the baseline and the reconciliation target. Use operational data to estimate future months. Show the source period, coverage, currency, formula, and links behind each suggested amount. Include a clear data gap state for a corridor or account with insufficient evidence.

## Recommended Budget Builder

1. **Choose scope and baseline.** Pick a company, year, departments and corridors. Show months covered, missing FX rates, missing data, and unusually large items such as a one-off repair. Let Finance mark exclusions and document why.
2. **Enter drivers.** Offer an editable grid for trip volume, tonnes, fuel price, kilometres, headcount and service schedules. Support direct account entry and bulk paste for lines that do not have an operational formula. Keep each assumption's unit, effective month, owner and source.
3. **Review scenarios.** Compare base, downside, and upside by month and in total. Show which changes came from volume, price, timing, or one-off items. Let reviewers drill into the source. Keep annual P&L budgets and the rolling cash forecast distinct, linked through assumptions and timing. A January sale can increase January budgeted income and increase February forecast cash.
4. **Apply and approve.** Preview the lines that will change, let Finance accept selected suggestions, and save a new draft using the existing version workflow. Keep approved baselines locked. Maintain an audit trail of input changes and guard against overwriting a draft that someone else has edited.

## First AI release

Start with **Revenue and Fuel for two established routes**. Let a Finance user ask for a scenario such as “Diesel up 8% from April, reduce May volumes by 10%.” AI proposes structured changes with months and units. FleetOps validates the proposal, calculates the new monthly values, and shows the difference before the user applies it. AI can then draft the assumptions note, explain material variances, and point out missing inputs. If the system has only one month of usable history, the assistant should say that and ask for volume or price assumptions.

Use the existing permissions when fetching source aggregates. Keep the OpenAI key in backend secrets and send account totals, approved assumptions, and source references needed for the request. Keep individual payroll details and bank identifiers out of the AI input. Use structured outputs for the proposed changes and server-side validation for formulas, scope and dates. Keep draft acceptance and approval with the appropriate Finance users. [OpenAI API reference](https://developers.openai.com/api/reference/overview), [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)

Pilot success can be measured by time to prepare a draft, source coverage of material lines, variance explanation accuracy, and differences between forecast and actuals by corridor and month.

## Evidence

- [Live historical seeding and approval](../.runlogs/qa-budget-assess-live.txt)
- [Live draft edit and baseline comparison](../.runlogs/qa-budget-assess-edit.txt)
- [Backend tests](../.runlogs/qa-budget-assess-backend.txt), [frontend tests](../.runlogs/qa-budget-assess-frontend.txt)
