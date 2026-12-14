# FleetOps Finance-only retest

The local Finance route and API proxy returned HTTP 200. I used the proxy and synthetic company **FleetOps Finance QA FJN0ETEF** for live writes, with separate Finance Officer, Finance Manager and GCFO accounts. All receipts, supplier payments and Treasury movements were test ledger entries. I applied synthetic GL mappings for the export check. Product code and environment files were unchanged. The interactive browser host was unavailable. Frontend verification used component tests and source review.

## Manual journal verified

| Check | Result |
| --- | --- |
| Account list and validation | The test company had 67 selectable accounts including its synthetic cash account. The API rejected unbalanced amounts, a debit and credit on the same line, negative amounts, unknown accounts, a cash account currency mismatch, and a blank journal memo. |
| Preparation and approval | Capital journal **JV-2026-00001** submitted for **TZS 250,000** and left Cash & Bank and the trial balance unchanged before approval. The officer lacked posting authority and the manager who prepared the journal could not post it. The GCFO posted it independently, and a repeat posting was denied. |
| Posting and reversal | Posting created one TZS 250,000 cash receipt and a matching equity credit. Reversal required a reason, created one offset, restored cash to zero for that entry, and refused another reversal. The manual journal list kept the reversal audit status. |
| Cross-period adjustment | **JV-2026-00002** booked **TZS 50,000** November depreciation. After closing November, the API rejected new backdated entries. The December reversal preserved November's original entry and appeared in the December P&L. GCFO could reopen the synthetic period with a reason. |
| Rejection | An independent approver rejected accrual **JV-2026-00003** with a reason. The rejected entry could not be posted. |

## Other Finance coverage

| Area | Result |
| --- | --- |
| Accounts receivable | The TZS 120,000 invoice passed approval, issue, PDF generation, partial receipt, reversal and corrected receipt. Duplicate receipt reference and overpayment were denied. The final outstanding balance was zero. |
| Accounts payable and expenses | The TZS 60,000 supplier bill passed verification, independent approval, partial payment, reversal and final settlement. Duplicate supplier reference and overpayment were denied. The TZS 10,000 expense required independent verification before approval, then moved cash once. |
| Bank reconciliation | The worksheet matched synthetic closing cash of **TZS 50,000**. The API rejected a one-shilling difference, accepted a matching statement for nine movements, and restored all nine lines to the worksheet after undo. |
| Treasury and forecasts | A TZS 20,000 request passed both approval stages and scheduling. It appeared in the commitment and rolling 13-week forecasts. A TZS 10,000 part-payment and reversal restored the full unpaid amount, then the test request was cancelled. A two-week recurring cash scenario was recorded and read back. |
| Budgets | Prior-year seeding, lines-only draft editing, Builder baseline and preview, controlled application, stale-write rejection and independent approval worked. The previously reported lines-only HTTP 409 did not recur. The Builder refused to modify the approved version. |
| Books and export | Trial balance and balance sheet balanced. The accounting journal contained **17 documents** and tied at **TZS 1,180,000 debit and credit**. CSV export created one batch, a repeat standard export was declined, and the XLSX reprint reused that batch. P&L PDF and trial balance XLSX downloaded. |
| Finance read checks | Dashboard, business overview, transaction feed, ageing, expenses, alerts, payroll payables and insights, trip and truck costing, route profitability, reconciliation, fuel cards, vouchers, depots, fuel statements, FX status, periods, and payment posting settings responded successfully. Operational screens with no matching records in the new company were smoke checks. External providers, real bank feeds, and payroll or fuel settlement end to end were outside the tested scope. |
| Automated regression | **194 backend checks across 23 files and 90 frontend checks across 14 files passed.** |

## Findings and improvements

1. **Posting suggestions are limited to seven presets.** The New Manual Journal form has static templates for depreciation, accrual, prepayment, loans, capital and truck purchase. They fill the account fields and highlight the expected amounts. The form has no contextual suggestion from the memo, source document, or company posting history. The separate Payment Requests screen has category-to-account mappings.
2. **Cash templates can choose the wrong account.** Source review shows they pick the first returned cash or bank account, regardless of selected currency. The API correctly rejects a currency mismatch. Require an explicit cash or bank selection with currency filtering and show the account and currency before submission.
3. **The journal form needs a better preparation and review step.** A valid submission goes straight into the waiting-to-post queue. The form has no saved draft, supporting attachment input or posting impact preview. Add a draft and a review panel with date and period, account effects, balance, source and duplicate reference checks. Keep the independent posting control. Show whether the originating invoice, bill, cash movement or other module has already booked the transaction.
4. **A missing operational baseline can clear an existing draft budget line.** Applying calculated Revenue in a company with no route data removed the copied January **TZS 120,000** Revenue line from the draft. The approved baseline stayed intact. An explicit manual input restored the draft line. Add a clear warning when missing inputs produce zero and require explicit confirmation before clearing a nonzero line.

### Suggested first release for manual journals

Add **Suggest posting** beside the current templates. Let Finance choose a source or enter a description. Start with Finance-maintained posting rules and confirmed precedents. Show a proposed debit and credit, why each account fits, the source record, and any missing information. Use AI to interpret descriptions and explain choices once the rules and source links are in place. Have the server validate company, currency, balance, period and source duplication. Keep suggestions editable and preserve independent approval. A synthetic example from this retest is a TZS 50,000 monthly depreciation suggestion that debits Depreciation and credits Accumulated Depreciation.

[Manual journal form](../frontend/src/pages/finance/ManualJournals.jsx#L25), [posting and reversal controls](../backend/src/controllers/finance/journalsController.js#L104), [Budget Builder apply behavior](../backend/src/services/finance/budgetBuilder.service.js#L454)

## Evidence

- [Manual journal lifecycle](../.runlogs/qa-finance-full-journal.txt)
- [Invoice, supplier bill and initial expense role checks](../.runlogs/qa-finance-full-books.txt), [completed expense and bank reconciliation](../.runlogs/qa-finance-full-reconcile.txt)
- [Treasury, forecasts, budgets and Finance smoke checks](../.runlogs/qa-finance-full-planning.txt)
- [Export and Builder application](../.runlogs/qa-finance-full-exports.txt), [zero-line follow-up and draft restoration](../.runlogs/qa-finance-full-budget-followup.txt)
- [Backend suite](../.runlogs/qa-finance-full-backend.txt), [frontend suite](../.runlogs/qa-finance-full-frontend.txt)
