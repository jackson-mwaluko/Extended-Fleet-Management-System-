# Procurement and Stores retest, 15 December 2026

I reran the cross-module regression through the local API proxy using a fresh synthetic company, **FleetOps Procurement QA Dec15 PVNRWUU1**. No product code or environment files changed. Payments, supplier records and accounting mappings were test fixtures.

| Previous finding | Retest |
| --- | --- |
| Fresh ICT issues returned HTTP 400 when linked to a purchase | **Fixed.** Normal ticket intake created unified issue **SR-2026-000012**. Procurement created **PRQ-2026-00007** linked to it. The ICT origin lookup returned the purchase, and the ticket detail API used by the generated link returned the same issue. |
| The Compliance source link opened the general truck list | **Fixed for the tested truck.** **PRQ-2026-00006** linked to the truck’s Compliance page with the exact insurance document ID and type. The Compliance user could retrieve the same document. Targeted frontend tests covered the document highlight. |
| Missing Compliance purchase notifications | **Still passing.** The Compliance requester saw purchase approved, ordered, and goods received in their own in-app inbox. |
| Stores PPE quantities absent from SHEQ | **Still passing.** SHEQ and Stores showed one on hand and one available for the same item after the stocktake. The driver’s issue appeared in both SHEQ issue views. |

The fresh regression also covered the departmental request queue, independent supplier award, rejected-goods return, replacement receipt, and three-way invoice matching. Stores issued **TZS 88,000** in parts to Workshop, and Fleet confirmed handover. The **TZS 350,000** ICT laptop entered Assets and was issued to the HR user. The **TZS 6,000** supplier advance reduced the HR bill to **TZS 18,000** outstanding. The journal balanced at **TZS 1,174,000** on each side. PO and LPO PDFs downloaded from both Stores and ICT Purchasing.

**Automated tests:** 127 backend and 73 frontend checks passed, including 14 Compliance UI checks. Browser click-through, mobile, external supplier messaging, real settlement, and the full Compliance renewal lifecycle were outside this retest.

## Evidence

- [Targeted fixes and PDF downloads](../.runlogs/qa-procurement-dec15-fixes.txt)
- [Departmental requests](../.runlogs/qa-procurement-dec15-departments.txt), [repair purchase and Finance matching](../.runlogs/qa-procurement-dec15-repair.txt)
- [ICT, HR, Compliance and PPE handoffs](../.runlogs/qa-procurement-dec15-ict-hr.txt), [warehouse controls](../.runlogs/qa-procurement-dec15-followup.txt), [Finance readback](../.runlogs/qa-procurement-dec15-finance.txt)
- [Backend suite](../.runlogs/qa-procurement-dec15-backend.txt), [Procurement frontend suite](../.runlogs/qa-procurement-dec15-frontend.txt), [Compliance frontend suite](../.runlogs/qa-procurement-dec15-compliance-ui.txt)
