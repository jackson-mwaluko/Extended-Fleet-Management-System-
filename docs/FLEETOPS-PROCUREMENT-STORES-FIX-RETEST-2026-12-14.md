# FleetOps Procurement and Stores fix retest

I reran the workflows against the local application with the new synthetic company **FleetOps Procurement Retest QA PTNR0UX4**. Writes were isolated to the test company. Supplier payments and GL mappings were synthetic. The latest behaviors were verified through local APIs, source review, and automated tests. Product code and environment settings were unchanged.

## Previous findings

| Finding | Retest result |
| --- | --- |
| Compliance purchase notifications were absent | **Fixed.** The Compliance requester received purchase-approved, ordered, and goods-received notices in their own inbox and confirmed handover. |
| SHEQ PPE stock was separate from Stores stock | **Fixed for Stores-managed PPE.** The same item showed one on hand and one available in each view after a warehouse transfer and independently posted stocktake. The earlier issue also appeared on the Fleet driver's SHEQ issue history. The code still displays positive legacy PPE balances separately and labels them as held outside Stores. |
| Purchases lacked direct links to their originating record | **Partly fixed.** Requests returned exact links to the test Fleet truck, SHEQ case, and HR employee. A nonexistent source was rejected with HTTP 400. The Compliance purchase accepted a real document ID and opened the Compliance truck list. A new ICT issue failed to link as described below. |
| Buyer and handover responsibilities | The default flow still uses the tested Workshop, Department, ICT and Finance roles. Handover remained restricted to the requester after receipt or issue. A dedicated Procurement-officer role remains a design decision if Procurement will be staffed separately. |

## Remaining issues

1. **New ICT issues cannot be attached as procurement sources.** The ICT Technician created **SR-2026-000009** through `/tickets` and retrieved it from Unified Issues. Creating the linked requisition with `ICT_TICKET` and the same ID returned HTTP 400, “The record this purchase is for was not found.” The resolver for that source type looks up legacy tickets. Update it to recognize the current Unified Issues record and generate the matching detail link. General ICT purchasing, hardware receiving, and the asset handover passed separately. [Source resolver](../backend/src/services/procurement/sources.service.js)
2. **Compliance needs a document-specific destination.** The stored source ID is correct and its generated link opens `/compliance/trucks`. Link to the selected asset with the document opened or highlighted. The specific permit-renewal completion workflow after purchase remains unverified.

## Regression evidence

- Central Procurement accepted and listed requests from Fleet, HR, ICT, SHEQ and Compliance. For the linked Workshop repair, a TZS 88,000 supplier award against a lower quote required independent approval. Stores rejected one damaged item and accepted the replacement. Finance blocked the bill that included rejected goods. The two matched bills and the Stores issue tied to **TZS 88,000** in Workshop parts. Fleet closed the handover.
- The **TZS 350,000** serialized ICT asset entered the asset register and was assigned to the HR user. The **TZS 24,000** HR order generated a **TZS 6,000** test advance, which Finance applied to the approved bill, leaving **TZS 18,000** outstanding.
- Warehouse transfer, independent stocktake posting, duplicate-post rejection, and Finance valuation worked. The journal balanced at **TZS 1,174,000** on each side. Stores and ICT both generated PO and LPO PDFs.
- **123 backend and 59 frontend automated tests passed.** The Flutter procurement test produced no output before I stopped it, so mobile remains unverified. Browser click-through, external supplier messaging and real settlement were outside this retest. The initial stock and advance replay checks used the previous response assumptions and the stocktake opener role. The follow-up verified the actual stock balances, independent posting and linked advance.

## Evidence

- [Test company and departmental requests](../.runlogs/qa-procurement-retest-departments.txt)
- [Workshop shortage, award, inspection and Finance matching](../.runlogs/qa-procurement-retest-repair.txt)
- [ICT and HR, Compliance handover, and SHEQ PPE issue](../.runlogs/qa-procurement-retest-ict-hr.txt)
- [Warehouse controls and notifications](../.runlogs/qa-procurement-retest-followup.txt), [supplier advance and GL](../.runlogs/qa-procurement-retest-finance.txt)
- [Focused fix checks and PDFs](../.runlogs/qa-procurement-retest-fixes.txt), [ICT linked-source reproduction](../.runlogs/qa-procurement-retest-ict-source.txt)
- [Backend suite](../.runlogs/qa-procurement-retest-backend.txt), [frontend suite](../.runlogs/qa-procurement-retest-frontend.txt)
