# FleetOps Procurement and Stores integration retest

The live retest used the local API through the frontend proxy and the isolated company **FleetOps Procurement QA PQNPC8RQ**. I exercised the current `/stores` and `/procurement` endpoints with separate departmental, approval and Finance users. Supplier names, stock, assets, receipts and payments were synthetic. The TZS 6,000 advance was a test ledger payment. I populated test-only GL mappings for the journal check. Product code and environment files were unchanged.

## Verified cross-module workflows

| Integration | Live result |
| --- | --- |
| Central requests → Procurement | Requests from Fleet, HR, ICT, Compliance and SHEQ appeared in the Workshop buyer's central queue. Each requester could see their own request. Fleet added a shared comment, and the buyer assigned ownership. |
| SHEQ → Fleet → Workshop → Stores | SHEQ report **SR-2026-000007** and Workshop job **WJ-2026-000012** were linked to test truck **PQNPC8RQ01**. Fleet raised **MR-2026-00001** for two unavailable filters. The approved material shortage prefilled the central purchase **PRQ-2026-00001** at **TZS 90,000**. Workshop's job purchase lookup found it. |
| Purchase and supplier approvals | Workshop approved the need, then Finance approved the spend. Finance could not skip Workshop. **RFQ-2026-00001** compared **TZS 76,000** and **TZS 88,000** offers. The higher-price recommendation required a separate award approval. The buyer could not approve their own recommendation. Department Manager and Finance approved it, producing **PO-2026-00001**. |
| Receiving, rejection, and Workshop issue | Stores inspected two filters and accepted one at **TZS 44,000**. The damaged filter was returned and the PO stayed partially received until replacement. Fleet could not confirm handover early. Stores issued both accepted filters to the job after the replacement, Workshop showed **TZS 88,000** parts cost, and Fleet confirmed handover, closing the request. |
| Finance three-way matching | Finance blocked a **TZS 88,000** invoice against the first **TZS 44,000 accepted receipt**. Finance rejected the mismatch and verified two corrected **TZS 44,000** invoices as `MATCHED`. GCFO approved each independently. The final journal balanced at **TZS 1,174,000** on each side. |
| ICT purchasing → Assets → HR | A technician's central request appeared in ICT Purchasing. ICT Admin and Finance approved it. Receiving **PO-2026-00002** created a **TZS 350,000** serialized laptop in Assets. ICT assigned it to the HR user, who could read their own active assignment. Finance verified and approved the receipt bill and the journal showed a TZS 350,000 IT equipment debit. |
| HR purchasing → Stores → supplier advance | The **TZS 24,000** HR order generated a 25% advance request. Finance and GCFO approved it, and Finance recorded a **synthetic TZS 6,000 payment**. The bill applied the advance automatically and left **TZS 18,000 outstanding**. The goods receipt created a reserved material requisition for HR. HR could confirm only after Stores issued both units. |
| Compliance purchasing | Compliance raised a service purchase in the central queue, Workshop and Finance approved it, and Procurement received and handed it over. The requester confirmed and closed the purchase. No purchase-specific alert appeared in the Compliance user's in-app inbox. |
| SHEQ and Fleet PPE | Stores issued one vest to the specific synthetic driver. Both SHEQ PPE issue views showed the same issue. The separate SHEQ PPE stock list remained empty while the Stores stock page held the remaining units. |
| Warehouse transfer and stocktake | Stores blocked a transfer above free stock and moved one vest from HQ to branch. Each warehouse then showed one unit. The count opener could not post their own count. A Finance Manager posted the branch count of zero, the branch balance moved to zero, and a duplicate post was denied. Dashboard, valuation and analytics loaded. |

## Gaps and priorities

1. **Fix in-app routing for Compliance procurement.** The Compliance account could track and confirm the order, and its inbox contained no related notice. HR and Finance received their corresponding notices. Procurement's notification helper uses the Fleet notification type and the visibility rules give Compliance a Compliance-specific focus. Add procurement-aware notification routing and retain recipient and company checks. Verify request approval, delay, goods received and handover notices by role.
2. **Use one stock balance for PPE.** Stores already writes the driver's issue into the SHEQ register, and the separate SHEQ stock list does not reflect Stores on-hand balances. Point the SHEQ stock view and issue action at centrally managed Stores stock, or explicitly label an independently managed warehouse and define which balance users should use.
3. **Expose purchase status on originating records.** Live generic lookups found the manually linked SHEQ case and employee requests. The frontend currently embeds purchase progress on the Workshop job. Extend it to SHEQ corrective actions, Fleet repair or trip requests, Compliance renewals or permit services, HR onboarding and employee equipment, and ICT requests. Validate the source record and company and generate a link to the specific record. The generic Compliance purchase did not exercise advancing a permit renewal automatically. Keep Compliance verification as a deliberate step after delivery.
4. **Make the buyer role and stocking responsibilities explicit.** The tested flow used Workshop and Department Managers as buyers or approvers, with ICT maintaining its own purchasing skin. If a dedicated Procurement team is expected, define buyer, storekeeper, departmental approver and award approver duties explicitly, with warehouse scopes and clear handover ownership. Preserve self-approval and count separation. [Procurement request service](../backend/src/services/procurement/requests.service.js#L48), [stocktake control](../backend/src/services/stores/stores.service.js#L67)

Initial script errors interpreting the RFQ payload, per-warehouse stock and Treasury amount fields were corrected on readback. Those were test fixture interpretation errors. The Treasury advance was found and applied successfully. The initial attempt to post the count as its opener was an expected separation-of-duties denial.

**Automated coverage:** 111 backend and 52 frontend tests passed. The live scope covered local APIs. Interactive browser click-through, supplier messaging, real payments, and a separate Compliance renewal lifecycle were outside this retest. The SHEQ case-linked purchase was checked in the central queue and source lookup. The PPE issue used a separate Stores requisition.

## Evidence

- [Synthetic fixture](../.runlogs/qa-procurement-full-fixture.txt), [departmental requests](../.runlogs/qa-procurement-full-departments.txt)
- [Shortage approval and RFQ creation](../.runlogs/qa-procurement-full-repair.txt), [supplier award, inspection, returns, matching, and issue](../.runlogs/qa-procurement-full-rfq.txt)
- [ICT, HR, Compliance and SHEQ PPE](../.runlogs/qa-procurement-full-ict-hr.txt)
- [Warehouses and source lookups](../.runlogs/qa-procurement-full-stock.txt), [independent stocktake and notification checks](../.runlogs/qa-procurement-full-followup.txt)
- [Supplier advance, hardware bill and journal](../.runlogs/qa-procurement-full-finance.txt)
- [Backend tests](../.runlogs/qa-procurement-full-backend.txt), [frontend tests](../.runlogs/qa-procurement-full-frontend.txt)
