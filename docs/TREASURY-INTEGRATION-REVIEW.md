# Treasury integration review

## How payments move through Treasury

1. An originating department submits a request. Its own approval process still applies. Finance checks and schedules approved payment requests, and verifies and approves supplier bills.
2. Eligible unpaid items appear in **Treasury → Payment Queue**. An officer selects a funding account and prepares a single payment or batch. A batch uses one company and currency. Required beneficiary details, unpaid balances, existing instructions, and available cash are checked.
3. The officer sends the instruction for release. The default chain goes to the Treasury Manager, then the Group CFO. Companies can configure the chain in Approval Chains. The person who prepared the payment cannot release it. Approvers can act from the shared Approvals inbox.
4. After release, Treasury can download a bank instruction or bank file, execute the payment outside the app, and confirm it with the relevant reference. The source record, cash movement and accounting entries update when confirmation succeeds. A line the bank rejects can be marked failed and returned to the queue.

Treasury is controlled by the company module setting. A company without an override inherits the global setting, which is enabled in the local test database. With Treasury enabled, ordinary Finance direct-payment actions for those sources are blocked. With Treasury disabled, Finance retains its direct-payment workflow.

## Module links

| Module | What flows into Treasury | What comes back |
| --- | --- | --- |
| Finance and departmental requests | Approved, checked and scheduled requests from departments such as Compliance. Approved Finance expenses with no funded cash account also enter the queue. | Payment status, cash movements and Finance postings. |
| Procurement, Stores and Workshop | Supplier bills after Finance verification and approval. Where a bill has a purchase order or receipt, Finance applies its matching rules before the handoff. | Supplier balances update. A settled bill linked to a workshop job can notify Workshop. |
| HR and Payroll | Approved salary advances, staff loans, payroll net-pay batches and statutory liabilities. | Advances are marked disbursed, loans activate their repayment schedules, and payroll payments use the existing Payroll posting paths. |
| Fleet and Transport | Approved trip expenses and driver earnings that qualify for the queue. Workshop and route-charge items follow their source workflows. | Fleet payment state and claims payable update. |
| Cash, Bank and Financing | Cash restrictions, minimum balances, internal and intercompany transfers, borrowing, guarantees, facility instalments, petty cash and recurring payments. | Cash balances, commitments, forecast, reports and accounting entries reflect completed transactions. Recurring templates raise ordinary payment requests for approval. |
| Approvals, Notifications and Document Centre | Payment and transfer releases appear in Approvals. Released bank instructions can be sent to Document Centre for signature. | Treasury receives alerts and decisions. Web supports vouchers, instructions and exports. Mobile supports the cash overview, alerts, in-flight payments, vouchers and release decisions. |

## Verification and fixes

The targeted runs passed 123 backend, 75 web, and 20 mobile tests.

- Ran two scenarios against the **local MWB Test PostgreSQL database** through the real API routes. Both used temporary companies, users and mock payment references. The test fixtures were removed after each run.
- The payment scenario verified a scheduled request and a supplier bill from Finance through the queue, separate release approvals, bank-file generation, and confirmation. It checked that direct Finance payment was blocked, the queue cleared, two cash movements were recorded, and the Finance journal balanced.
- The transfer scenario verified that a cash restriction blocked an unaffordable transfer. It then checked the commitment, release chain, instruction PDF, both cash movements and release of the restriction on a smaller transfer.
- The broader automated scenarios covered payroll and statutory payments, advances and loans, Fleet claims, petty cash, recurring requests, forecasting, financing, intercompany accounting, role-based navigation, web and mobile approvals, and document generation. These used fixtures. The local Finance suite also exercises the direct-payment workflow with Treasury explicitly off.
- Corrected Treasury notification links to open the payment queue. Restricted standalone payment-status lookups to authorized users and their permitted companies. Payment requests now report Treasury status only after Finance schedules them or when they have already been paid.
- An in-progress confirmation now prevents a second officer from claiming, failing, or cancelling the same payment line. The web screen offers confirmation and failure actions only for pending lines.

The test did not send a real bank instruction, transfer money externally, or validate a real bank's CSV import.

## Reversal retest

- Reversing a supplier bill payment or payment-request execution now marks its Treasury line **Reversed** in the same transaction. The unpaid balance returns to the queue. Treasury history retains the original line and the reason, while bank documents omit it and paid totals exclude it from the reversal date onward.
- Reversing a Treasury-paid Finance expense records the compensating movement in the account Treasury actually paid from. The journal retains the original payment and posts the opposite entry on the reversal date.
- The migration links recorded supplier bill and payment-request reversals back to their Treasury lines. It does not create cash movements for expenses reversed before the fix. The local test database had no such expense reversals. Existing cases elsewhere require reconciliation against the original payment and bank record.
- The local API tests verified all three reversals, repeat-reversal rejection, the Treasury report and CSV, and the Finance expense journal. For these three payment sources, Treasury now records the paid line in the same transaction as the source payment. Other sources still need reconciliation if confirmation stops after the source payment commits.

## Reproduce the local Treasury scenarios

From the `backend` directory in PowerShell, with the local MWB Test database available and migrated:

```powershell
$env:RUN_LOCAL_TREASURY_INTEGRATION = '1'
npm.cmd test -- treasury.local.integration
```
