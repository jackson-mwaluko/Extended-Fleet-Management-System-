# HR & Payroll module: assessment and plan

Status: phases 0–5 built on branch `hr-module` (uncommitted) · 2026-12-09. Before production: apply the migrations, check the statutory rates, settle the decisions in section 7, and run payroll in parallel with the old process for one month.

## 1. What the codebase already has

**Most of the HR and payroll design already exists.** It was built, then removed. Rebuilding it from nothing would throw that work away.

| Piece | State today |
|---|---|
| **Database schema** (`backend/prisma/schema.prisma`) | Still holds the full model: `Employee` with documents, bank accounts, contracts, transfers, promotions and disciplinary records; `Department`, `Position`, `JobGrade`, `CostCentre`; leave; attendance and overtime; `PayrollConfiguration`, `PayrollStatutoryRule`, `PayrollTaxRule` and `PayrollTaxBand` (effective-dated); `PayrollComponent`, `EmployeeSalaryStructure`; `EmployeeLoan` with schedules, guarantors and repayments; salary advances with policy, approval, disbursement and recovery; `PayrollPeriod`, `PayrollRun`, run lines, earnings, deductions and employer contributions; exceptions, approvals, lock, `Payslip`; payment batches; `PayrollLiability`, `PayrollRemittance`, `PayrollJournal`; `DriverTripPayrollInput`. |
| **Backend code** | Removed in commit `581a2d9` (2026-09-21, "Remove HR/payroll/treasury modules"): about 70 files covering routes, controllers and services for HR, leave, attendance, loans, advances, payroll (including `calcEngine.js` and `statutory.service.js`) and treasury. |
| **Web screens** | Removed in the same commit: 44 pages (employees, organisation, onboarding, leave, attendance, loans and advances, payroll runs, salary structures, statutory and bank settings, payslips, driver trips, treasury). |
| **Tests** | 10 HR and leave test files are still in `backend/tests` and fail, because the code they test is gone. Payroll engine tests were deleted with the code. |
| **External HR (Django)** | Still wired in through `services/hrClient.js`, which handles payroll summary, leave and advance submission, payslip download, truck assignment push and work days push. Six places use it, including the driver's "My pay" screen. **To be retired: you decided not to use it.** |

The removed calculation engine already follows your Tanzania spec. It has progressive PAYE bands read from the database, NSSF with alternative arrangements (10/10, 5/15, employer-funded) and a cap, SDL with a headcount threshold and exemption, WCF, five proration methods, and `decimal.js` arithmetic. Statutory rules are resolved by company and effective date, so a company rule overrides the global template.

### Risk found: the database may not match the schema

- The removal commit's migration **dropped** the leave, attendance, loan and advance tables.
- Later, all migrations were squashed into `20261031000000_initial_baseline`, which **creates** them again.
- If the production database was moved onto that baseline by marking it as already applied (the usual way), those tables do not exist in production, but Prisma thinks they do.
- **This must be checked first**, with a read-only query of the real tables, before any HR code goes live.

## 2. Recommendation

1. **Restore the removed code from `581a2d9^` as the starting point, rather than rewriting it.** Then bring it up to your spec and current conventions: grant-based permissions, the Finance UI kit, company scoping and `useApiData`.
2. **Leave Treasury out.** Finance already has cash and bank (`FinAccount`, `FinCashTransaction`), payables and journal export. Payroll pays through Finance.
3. **Retire `hrClient.js`.** Point the driver "My pay" screen and the self-service endpoints at the in-app module, and import the current employee, salary and loan data from the Django system once.

## 3. Module structure

The module follows the structure you gave, with HR around it:

- **People:** employees, organisation (departments, positions, grades, cost centres), contracts, **employee documents** with expiry reminders, onboarding and offboarding.
- **Leave:** types, policies, entitlements and accruals, requests and approvals, balances, team calendar.
- **Attendance:** records, imports, corrections, overtime. This is optional at first: unpaid leave and absences can feed payroll without it.
- **Payroll management:**
  - salary structures; earnings and allowances
  - deductions: statutory, non-statutory, employee deduction assignment, loans and salary advances, deduction history
  - employer contributions
  - tax and statutory settings
  - payroll processing, payslips, statutory returns, payroll reports, payroll approvals

## 4. Integrations

### Fuel loss recovery
The fuel module already stores each case "ready for HR", with the driver's `employeeId`, the amount, an instalment plan and a recovery ledger.
- When HR accepts a case, it creates an **employee deduction assignment** (non-statutory, by instalments, capped at the outstanding balance).
- Each **approved** payroll run writes the deducted amount back to the case as a `FuelLossRecovery` with source PAYROLL. The case closes itself at a zero balance.
- The HR schedule screen and export already built in the fuel module become this deduction list.

### Fines (to confirm)
Fines where the driver is responsible could follow the same pattern as fuel loss. I need to check the `Fine` model and agree the rule with you.

### Drivers and their trucks
- `DriverProfile.employeeId` already links each driver to an `Employee`. The employee list and employee page will show the driver code, current truck and trailer, driver status, coordinator and licence status. Licences stay in Compliance; HR does not copy them.
- **Driver pay inputs come from fleet data.** Days per truck come from the truck assignment history; this replaces `pushWorkDays` to Django. Trip allowances, per diem and mileage come from `DriverTripPayrollInput`, closed trips and mileage-paid records.
- **Approved leave** sets the driver to on leave, so Fleet cannot allocate them. The HR-locked status history already exists (`DriverStatusSource HR`).

### Finance
- **Payroll journal:** an approved run posts salary expense, statutory liabilities (PAYE, NSSF, HESLB, SDL, WCF, health) and net pay payable. It goes through `FinGlMapping` and the existing accounting export (`journal.service`).
- **Payments:**
  - net pay becomes a bank payment schedule recorded against a Finance bank account
  - statutory remittances become payables to TRA, NSSF, HESLB and WCF, with due dates
  - salary advance disbursements are paid from Finance cash and bank
- **Costing:** driver salary cost is spread over trucks by the days each driver spent on each truck. That makes **truck and trip profitability include driver pay**, which it does not today.
- **Approvals:** HR prepares, Finance reviews, and the CFO approves above a threshold. Approved runs are locked.

### Documents
- `EmployeeDocument` and the existing storage service hold contracts, IDs, certificates and signed policies.
- Generated payslips and statutory returns are kept with the payroll run.
- Expiry reminders go through the existing reminder service.

### Mobile
- The driver's "My pay" screen switches to the in-app payslips.
- New phone screens: leave request and balance, salary advance request, loan balance, and payslip PDF.

## 5. Payroll engine: your spec against the removed code

| Spec item | Removed code | Work needed |
|---|---|---|
| Calculation order (13 steps) | Mostly there, in `run.service` and `calcEngine` | Re-check the order: unpaid leave before statutory, NSSF before taxable income. |
| PAYE bands, resident and primary | Yes, read from the database | Seed the current bands; add non-resident and secondary-employment rules. |
| NSSF 10/10 and alternatives | Yes | Seed the rates. |
| HESLB 15%, stop at zero balance | Rule type exists | Track balances and stop automatically; allow authorised higher rates. |
| Health insurance (NHIF and others) | Partial | Configurable employee and employer rates and calculation base. |
| SDL 3.5% (10+ employees), WCF 0.5% | Yes | Seed and validate the rates. |
| Loans and advances: lesser of instalment and balance | Amortisation service exists | Wire it into the run. |
| Fixed, percentage, recurring, one-time and instalment deductions | Component types exist | Build the employee deduction assignment screen. |
| Rates in the database, with effective dates and history | Yes (effective-dated rules) | Add an edit log; no rates written into code. |
| Duplicate runs blocked, negative net blocked, lock, audit | Workflow, exceptions and lock services exist | Check each and add tests. |
| Payslips and statutory returns in PDF and Excel | Generators service exists (partly) | Payslip PDF; PAYE, NSSF, HESLB, SDL and WCF returns; bank schedule; loan balances; cost by department and company. |

**Phase 3, as built (2026-12-09):**
- Migration `20261209140000_payroll_engine` seeds the Tanzania mainland templates (shared rows with no company): resident PAYE bands from 2022-07-01, non-resident PAYE 15%, secondary employment 30%, NSSF 10/10, SDL 3.5% (10+ employees), WCF 0.5%, HESLB 15% of basic, NHIF 3/3. Each row is inserted only if no shared rule of that kind exists. **Check every rate and effective date against current official sources before the first live run.**
- The engine follows the 13 steps, takes every rate from the database, and blocks the run (instead of assuming a rate) when a rule is missing. Net pay is never negative; deductions that do not fit are cut and reported.
- A rule already in effect cannot be edited in place: a change is a new version from a date (supersede). Editing a shared template makes the company's own version. Every change is in the settings history with before and after values.
- HESLB stops at the balance owed and the balance goes down when a run is locked. Reversal puts it back.
- Assigned deductions (fixed, % of basic, % of gross; every period, once, or instalments up to a total) and a configurable cap on voluntary deductions (`maxDeductionPercent`, blank by default until the legal limit is confirmed).
- Runs cover the whole company, a category, a department or named employees. An employee already in another live run for the period is left out.
- Payslip PDF (owner, or the view-all grant), generated only after lock.

**Phase 4, as built (2026-12-09):** migration `20261209160000_payroll_finance`.
- **Fuel loss:** a case HR accepted (status RECOVERING) is deducted automatically from its start month, matched by employee or by their driver profile. The amount is the monthly instalment, less any cash recovered that month, and never more than the balance. Locking the run writes a `FuelLossRecovery` (source PAYROLL, reference `PAYROLL:<run id>`) and closes the case at zero. Reversal puts the balance back and reopens the case.
- **Fines:** nothing is taken automatically. Under Payroll → Deductions → Driver fines, HR raises a recovery plan for a driver-responsible fine: once, or up to 24 monthly instalments. It becomes an assigned deduction linked to the fine, one plan per fine. This answers decision 6 as "opt-in, fine by fine" until you decide otherwise.
- **Trip allowances:** "Import from fleet" on Driver Trips copies fleet earnings into payroll trip inputs. It takes earnings that are FINANCE_APPROVED or APPROVED, paid via PAYROLL, in TZS, for drivers linked to an employee. Each earning is marked `payrollExported` so it is never imported twice, and Fleet's "mark paid" refuses it. Locking marks those earnings PAID; reversal sets them back to APPROVED.
- **Driver days per truck** come from the truck assignment history. When a driver is on two trucks on one day, the later assignment counts. They are used for cost allocation. `pushWorkDays` to Django is not called by the new flow; it is retired in Phase 5.
- **On lock, inside the same transaction:**
  - **Journal:** a balanced payroll journal on Finance posting keys: salaries, employer contributions, PAYE / NSSF / SDL / WCF / HESLB / health payables, net pay payable, staff loans and advances, and staff recoveries. Gross that pays fleet earnings debits `FLEET_PAYABLE`, because Finance already expensed those as `COST:DRIVER` when they were approved.
  - **Statutory payables:** PAYE, SDL, NSSF, WCF, HESLB and health, each with a payee and due date. The due date comes from the authority's `remittanceDeadlineDay`. Without one, the defaults are PAYE and SDL on the 7th, HESLB and health on the 15th, and NSSF and WCF at the end of the following month. **Confirm these defaults.**
  - **Truck cost:** each driver's employer cost, less the fleet earnings already counted on the truck, is shared over trucks by days. Days on no truck stay unallocated.
- **Finance:**
  - The accounting export (`journal.service`) includes payroll journals on the period end date, reversals on the reversal date, and payments as they are made. The new posting keys appear in GL mapping.
  - Finance → Payables → Payroll lists the open statutory payables and net pay batches. Paying one records the cash movement out of a Finance account and respects closed financial periods. The run becomes PAID when its batches cover the net pay.
  - Truck profitability now includes driver payroll cost, as cost lines with source PAYROLL in the DRIVER group. Trip costing does not include it yet; it would need a rule for splitting a month across trips.
- **Reversal and bank files:**
  - A run cannot be reversed once Finance has paid any of it.
  - Reversal deletes unpaid payables and the truck allocation, and cancels unpaid batches.
  - The journal stays, so the export can post the reversing entry.
  - Regenerating a bank file replaces an unpaid batch and is refused once one is paid.
  - The old "Journal" button is gone. The journal is written once at lock, because rewriting an exported journal would never reach the GL.

**Phase 5, as built (2026-12-09):**
- **Reports:** Payroll → Payroll Reports (`/payroll/reports`, needs `payroll.report.view`).
  - Covers one company and one month (`GET /payroll/reports/:kind?periodCode=YYYY-MM`), across every locked run of that month. Reversed, cancelled and unlocked runs are left out.
  - An employee paid in two runs of the month appears as one row.
  - Kinds:
    - PAYE return (TIN, gross, taxable, PAYE)
    - NSSF contributions (NSSF number, employee and employer amounts)
    - SDL return
    - WCF return
    - HESLB repayments
    - cost by department
    - company payroll cost
    - loan balances (as of today)
  - Each report has a total row and exports to Excel (`&export=xlsx`).
  - Per-run reports (`/runs/:id/reports/:kind`) are unchanged.
- **Driver self-service now reads the in-app module.**
  - `GET /self/payroll` returns:
    - salary structure
    - payslips (not from reversed or cancelled runs)
    - loans, advances and loan types
    - leave balances, types and requests
  - `GET /self/payslips/:id/download` serves the employee's own PDF only.
  - `POST /self/leave-requests`, `/self/advances` and `/self/loans` create and submit into the normal approval workflows. An advance that fails the eligibility check is cancelled, not left as a draft.
  - These endpoints need the 'hr' module. With it off, `/self/payroll` returns no data and the requests are refused.
- **Mobile:** My Salary & Loans opens the payslip PDF and has "Request advance" and "Apply for loan" forms. The HR integration settings screen is gone.
- **Django switched off:** removed:
  - `hrClient.js` and `/hr-webhook`
  - `driverPayrollSync`
  - the integration settings (API, web and mobile)
  - the driver/truck/status pushes from Fleet, the enrolment queue, and "Sync with HR" on Drivers

  Nothing calls the Django service now.
- **Impact:** once deployed, drivers see only payslips produced by this module. Django payslip history is not shown unless it is imported (decision 3).

**Legal checks before production:**
- Validate every statutory rate against current official Tanzanian regulations, as your spec says.
- Confirm the legal cap on total deductions per month. Fuel loss and fine recoveries must stay within what the Employment and Labour Relations Act allows. Make this cap a setting.

## 6. Phases

0. **Ground truth.**
   - Read-only check of which HR tables exist in the database; a migration for any that are missing.
   - Restore the code from `581a2d9^` on a branch.
   - Bring the 10 orphaned test files back to green.
   - Agree how to import the data from Django.
1. **People and documents.** Employees, organisation, documents, the driver and truck view, user provisioning.
2. **Leave and attendance.** Restore and update; leave to driver status sync; mobile leave screens.
3. **Payroll engine to spec.** Statutory settings, salary structures, deduction assignment, loans and advances, run, approve and lock, payslips. Tests at every PAYE band edge, plus loans, proration and exemptions.
4. **Integrations.** Fuel loss and fine deductions; driver days and trip allowances; Finance journal, payables, bank schedule and truck cost allocation.
5. **Reports, mobile and switch-off.** Statutory returns and payroll reports; mobile payslips and advances; retire `hrClient.js` and the Django webhook.

Each phase is usable on its own, and payroll runs in parallel with the old process for at least one month before it becomes the official payroll.

## 7. Decisions needed

1. **Restore or rebuild?** I recommend restoring the removed code and upgrading it.
2. **Treasury:** pay through Finance (recommended), or bring Treasury back?
3. **Data from Django:** can you get an export of employees, current salary structures, loan and advance balances, and leave balances?
4. **Approval chain:** HR Manager, then Finance Manager, then CFO above an amount? Which amount?
5. **Driver pay:** what makes up a driver's pay: basic salary, days on truck, trip allowances or per diem, mileage? This decides which fleet data feeds payroll.
6. **Fines:** recover driver-responsible fines through payroll, like fuel loss?
7. **Which companies run payroll here?** All group companies, or some first?
