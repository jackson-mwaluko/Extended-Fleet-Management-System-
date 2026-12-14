# FleetOps coverage gap retest

This pass used the running local FleetOps backend on port 4000 and the frontend on port 5173. All live writes used the synthetic company **FleetOps Coverage QA GPMA4HFQ**. Trucks **GPMA4HFQ01** and **GPMA4HFQ02** were created for insurance and patrol respectively. I used separate test accounts for the role handoffs and Super Admin for initial configuration and clearly identified fallback checks. The local backend, frontend, and frontend API proxy each returned HTTP 200 at the end. External delivery and banking services were disabled for this local run. Product source and environment files were unchanged.

## Integration results

| Workflow | Verified outcome |
| --- | --- |
| Insurance → Fleet Compliance | Activated motor policy `INS-2026-00001` for TZS 240,000. Fleet showed the verified cover document on the truck. The policy had two TZS 120,000 instalments. The draft-policy request and duplicate request were rejected. |
| Insurance premium → Treasury → Finance cash ledger | `PR-2026-00001` moved through Finance Manager and GCFO approval, then appeared in the Treasury pay queue and was scheduled. Finance recorded TZS 70,000, followed by TZS 50,000 and a TZS 1,000 fee. Reversing the second payment and fee reopened TZS 50,000 and left a net TZS 70,000 cash outflow. A duplicate reversal and an overpayment were rejected. After repayment, the first instalment showed `PAID` in Insurance and the second remained unrequested. |
| SHEQ accident → Insurance claim → Finance cash receipts | `CLM-2026-00001` linked the accident and policy. A TZS 180,000 assessment led to an approved TZS 160,000 settlement. Finance recorded TZS 90,000 and TZS 70,000. After reversal of the second receipt, Finance showed TZS 90,000 net. Re-recording it allowed the claim to close. Duplicate claims, draft and excessive settlements, and settlement by the Compliance role were rejected. |
| Road Patrol → Fleet readiness → Workshop and SHEQ | A roadside stop entered the truck's readiness holds, routed to both Workshop and SHEQ, and created Workshop job `WJ-2026-000010` and SHEQ report `SR-2026-000005`. The follow-up persisted as `VERIFIED_FIXED`. The patrol shift closed with one inspection and one follow-up. Super Admin ran this test and the repair follow-up used synthetic evidence. |
| Salary Advance → payroll calculation | The employee's preview masked salary before reauthentication. A TZS 1,000,000 basic salary gave a TZS 500,000 limit under the test policy. HR, Finance, and GCFO approved a TZS 100,000 advance. The 2% fee reduced the recorded disbursement to TZS 98,000. The January 2027 payroll preview moved from **TZS 0 → 100,000 → 70,000 → 0** as the advance was disbursed, partly repaid manually, then settled. |
| Leave → employee balance and form | A test policy awarded four days. Friday through Monday counted as two working days. Super Admin approval reduced available leave to two days. The employee could view the approval and download an XLSX form. The intended role handoff needs review as described below. |
| ICT asset custody and in-app alert controls | ICT could assign a laptop to a driver account, reject a duplicate assignment, and return it to stock. The driver could see the assigned laptop. The assignment alert was absent from the driver's in-app inbox, while the separate advance workflow generated four alerts and the driver could mark the disbursement alert as read. |

## Findings

1. **ICT ticket API breaks on newly created tickets.** As the test driver, create a ticket with `POST /api/tickets`. New ticket `SR-2026-000004` returned HTTP 201. Using that ID with legacy ticket detail, status update, or comment returned HTTP 404. Unified Issues could load the ticket and the assigned ICT Technician could add a comment. The unified status route returned HTTP 403 for the technician. Super Admin moved the same report through `IN_PROGRESS` and `RESOLVED`.
2. **The default HR leave approval permission goes to ICT roles.** With two test requests at `PENDING_HR`, HR Manager received HTTP 403 for both the approvals inbox and the decision endpoint. The default ICT Technician account could see the second request and approve it. The source grants `leave.hr.manage` to ICT Technician and ICT Admin. Confirm the intended role mapping before relying on HR-stage approvals.
3. **No in-app alert for the driver's ICT asset assignment.** The driver could open their own active laptop assignment and their inbox lacked the assignment alert. The current notification code classifies links under `/assignments` as ICT and limits the driver's module alerts to Fleet. Salary advance alerts and their read status worked for the same driver.
4. **Two invalid API inputs returned HTTP 500 instead of a validation response.** Creating a payroll period without its required `name`, or including unsupported `year` and `month` properties, produced Prisma errors. The valid period payload worked. The asset assignment field named `employeeId` expects the user's account ID. Supplying the HR employee record ID returned a foreign-key error. The normal assignment using the selected account ID worked.

The initial Finance queue lookup ran before the premium had approval. The default Treasury queue intentionally starts at approved items, and the same request appeared there after approval. An unauthenticated insurance follow-up also returned the expected HTTP 401 and was superseded by the authenticated payment status check.

## Automated and pending coverage

- All **25 tests in 3 targeted frontend files** passed. This included the four frontend failures from the preceding full regression in leadership dashboards, My Profile navigation, and advances. The earlier 44 backend failures were outside this targeted rerun. [Frontend test output](../.runlogs/qa-gap-frontend.txt)
- The browser host was unavailable. Interactive browser validation, mobile device and offline flows, provider email/SMS/push delivery, real insurer and bank settlement, and production deployment remain unverified.
- A locked payroll run for the salary advance and Finance general ledger journals for these premium and claim transactions remain unverified. The preview covered the salary advance deductions. The Road Patrol test used Super Admin. The dedicated patrol officer experience and separate release of the patrol hold remain unverified.

## Evidence

- [Fixture](../.runlogs/qa-gap-fixture.txt), [insurance and claim](../.runlogs/qa-gap-insurance.txt), [Treasury payment and reversal](../.runlogs/qa-gap-payment.txt)
- [ICT and leave](../.runlogs/qa-gap-ict-leave.txt), [authenticated insurance, ICT asset and leave follow-up](../.runlogs/qa-gap-followup.txt)
- [Salary advance approval and disbursement](../.runlogs/qa-gap-advance.txt), [payroll preview comparison](../.runlogs/qa-gap-payroll.txt)
- [Patrol, hold and follow-up](../.runlogs/qa-gap-patrol.txt), [Workshop and SHEQ handoff and notification read status](../.runlogs/qa-gap-final.txt)
