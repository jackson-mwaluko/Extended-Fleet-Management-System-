# FleetOps trip, SHEQ, repair, Stores and Finance retest

I used the local application and fresh synthetic company **FleetOps Repair QA RPMKNS5T**. The main fixture was truck **RPMKNS5T01** and trip **TRIP-2026-000017**. Evidence and road-test entries were synthetic. The supplier payment was recorded locally without bank settlement. I used separate test users for the main role handoffs, Super Admin for setup, some operational test actions and independent supplier bill approval, and synthetic GL mappings for the journal readback. Application code and environment files were unchanged.

## Main workflow

| Step | Verified outcome |
| --- | --- |
| Truck, driver and trailer assignment | The Transport Manager allocated the test truck, driver, and trailer on the 180 km shipment. All three appeared on the recorded trip. |
| Compliance and pre-trip SHEQ | The dispatch compliance preview passed with verified truck insurance, LATRA and safety sticker, trailer documents and the driver's licence in the fixture. A separate truck missing all three truck documents was ineligible in the preview. The main trip's pre-trip SHEQ checklist passed with zero critical failures. |
| Fuel and delivery | Finance set a 60 L allocation. An extra 40 L could be issued after approval. The preapproval issue attempt and repeat voucher were rejected. Finance reconciled two fills for **100 L / TZS 280,000**, including **40 L / TZS 112,000** additional. The trip closed with 25 tonnes delivered and proof of delivery attached. |
| Driver incident report and SHEQ | The driver reported a synthetic incident after delivery against the same trip and uploaded evidence. SHEQ received a critical in-app alert. A new allocation was rejected while the incident held the driver, and the truck was ineligible. SHEQ opened investigation and corrective action records. |
| SHEQ to Workshop | SHEQ report **SR-2026-000006** created Workshop job **WJ-2026-000011**, linked to the same truck and trip. Workshop could open the job. The local setting took the direct SHEQ-to-Workshop path. The optional Compliance insurance or cost responsibility approval stage remains unverified. |
| Stores shortage to Finance purchase approval | Material requisition **MR-2026-00001** requested two out-of-stock brake hoses. Stores rejected issue before approval and while stock was unavailable. The shortage populated **PRQ-2026-00001** at **TZS 84,000**. Workshop approved first and Finance Manager approved second. Finance could not skip the first stage, and Stores could not order before approval. |
| Order, goods receipt and stock issue | **PO-2026-00001** ordered two hoses at **TZS 42,000** each. A TZS 120,000 order exceeded the allowed tolerance and was rejected. Stores rejected over-receipt and duplicate receipt. **GRN-2026-00001** appeared in Finance's unbilled queue and notified Finance. Stores issued both hoses. Stock movements matched **+2 received and −2 issued**, and Workshop automatically booked **TZS 84,000** in parts. |
| Supplier bill | Finance verified inventory bill **BILL-2026-00001** against the goods receipt. Payment before approval and approval by the bill creator were denied. An independent approver approved the bill. Finance recorded a synthetic **TZS 84,000** payment. Finance and Stores both showed **PAID**, with **TZS 0** outstanding in Finance. |
| Repair inspection and return to service | Workshop added **TZS 46,000** labour and completed the final checklist and simulated road test. Early completion, release before repair and Workshop Manager release were rejected. SHEQ released the job at **TZS 130,000**. Fleet received a release alert. The driver's case restriction remained until SHEQ resolved the incident. SHEQ independently verified the corrective action and closed the investigation and case. Fleet then showed the driver available and the truck eligible, and the Transport Manager allocated and started another trip. |

## Finance readback for the original trip

| Line | TZS |
| --- | ---: |
| Freight revenue | 500,000 |
| Fuel | 280,000 |
| Repair parts | 84,000 |
| Repair labour | 46,000 |
| Total operating cost | 410,000 |
| Trip contribution | **90,000** |

Finance showed one **TZS 130,000** Workshop cost tied to the original truck and trip. The TZS 84,000 inventory bill did not create a second trip expense for the parts. The journal readback balanced at **TZS 616,000** on each side after applying test-only GL mappings.

## Findings and fuel follow-up

1. **Fuel duplicate control rejected distinct fills on a later trip.** On **TRIP-2026-000019**, new 60 L and 40 L vouchers for the same truck returned HTTP 409 after the previous trip had used those litre amounts. The implementation treats same truck and same litres within ten minutes as a duplicate across trips, even with different voucher numbers. Duplicate resubmission of the same voucher was also correctly rejected on the original trip. The broad match can interfere with legitimate repeat fills under those conditions.
2. **An unsupported SHEQ root-cause category returns HTTP 500.** The API returned a Prisma validation error for a category outside the enum. The supported equipment failure category saved successfully. SHEQ correctly refused to close a serious case without a primary root cause and closed this case after the valid entry was recorded.
3. **Workshop release and dispatch clearance have separate effects.** The release cleared the vehicle's Workshop blocker while the driver's incident restriction stayed active. Resolution of the SHEQ case restored the driver's eligibility. Fleet returned the driver to available and accepted a new allocation. The initial readiness assertion looked for an exact report ID in the blockers. The allocation response and separate driver and vehicle reads established the restriction and its eventual clearance.
4. **Fuel variance succeeded with complete measurements.** The original trip had only one recorded daily gauge/odometer update and produced no case in the scan. On the controlled **TRIP-2026-000020**, opening and closing readings were 20 L, with two odometer readings 180 km apart and two synthetic issues totalling 100 L. The scan opened **FLR-2026-0001** with **59.99 L expected**, **100 L used**, and **37.01 L excess after tolerance**. The case remained in review with no driver recovery posted.

**Automated checks:** 88 passed across six targeted suites for procurement, Workshop lifecycle and integrations, SHEQ inspection workflow, Finance integrations, and Fuel route plans. The run used local APIs and automated tests. Browser interaction, physical inspections, real payment and the optional separate Compliance approval were outside the verified scope.

## Evidence

- [New test company and assignment](../.runlogs/qa-repair-fixture.txt), [compliance, trip, fuel and delivery](../.runlogs/qa-repair-trip.txt)
- [Incident evidence, SHEQ and Workshop referral](../.runlogs/qa-repair-sheq.txt), [Stores shortage and approval chain](../.runlogs/qa-repair-procurement.txt)
- [Goods receipt, stock issue and Finance payment](../.runlogs/qa-repair-procurement-receipt.txt), [repair release and trip costing](../.runlogs/qa-repair-release.txt)
- [SHEQ case and driver reinstatement](../.runlogs/qa-repair-clearance.txt), [fuel duplicate comparison](../.runlogs/qa-repair-fuel-recheck.txt), [negative compliance and successful measured fuel case](../.runlogs/qa-repair-fuel-measured.txt)
- [Automated suite results](../.runlogs/qa-repair-automated.txt)
