# FleetOps smart routing and fuel assessment

## What the local retest showed

I tested the running local application with synthetic routes, fuel stations, rates, trucks, trailers, drivers and shipments under **FleetOps Regression QA RGM8OQMS**. I reused a previously delivered synthetic trip and fuel-loss case for live readback. Newly allocated shipments were cancelled before departure. Route prices and savings below are test inputs and outputs. No application code changes, external routing calls or AI calls were part of this assessment.

| Check | Result |
| --- | --- |
| Fleet, route economics and route fuel automated tests | **45 backend and 13 frontend tests passed**. Covered economics, fuel plans, route matching, borders, rest stops, allocation form and trip overview. |
| Dispatch availability | Fleet rejected a truck, trailer and driver tied up on a suspended trip. The Transport Manager could allocate an eligible set of resources to the chosen route. |
| Saved-route ranking | **Failed.** The saved-route recommendation ignored configured route fuel volumes and station prices. The detailed route economics endpoint calculated both correctly when those inputs were supplied. |
| Cargo allocation → Fuel | **Failed twice.** New shipments had the correct route, an empty fuel allocation and no trip refuel points. Saving an updated route plan populated 85 L and the stop in Finance. A subsequent route update refreshed the stop to 88 L and preserved the manually set 90 L trip allocation. Fuel rejected stops whose planned litres exceeded the route total. |
| Actual Fleet fuel and Finance readback | The delivered comparison trip still recorded **100 L issued, including 40 L additional, costing TZS 280,000**. Finance showed **TZS 185,000 contribution**. The separate loss case still showed **37.01 L** excess after tolerance and status `SENT_TO_WORKSHOP`. |

### Why the recommendation matters

Both options used the same **TZS 600,000** freight revenue and **TZS 10,000** toll.

| Saved option | Distance and time | Fuel plan | Cost using saved inputs | Contribution |
| --- | ---: | ---: | ---: | ---: |
| Lower-price station | 240 km, 6 h | 80 L × TZS 2,000 | TZS 170,000 | TZS 430,000 |
| Higher-price station | 180 km, 4 h | 60 L × TZS 4,000 | TZS 250,000 | TZS 350,000 |

The saved-route ranking selected the 180 km route and listed zero station prices for both candidates. On these inputs the 240 km route saves **TZS 80,000 in direct trip costs** at the expense of **two additional hours**. Dispatch still needs to assess the delivery window and the value of tying up the truck for those hours.

The recommendation service passes saved distance, duration, driver rates and charges into the cost calculator. The call omits the saved fuel litres and refuel points. Ranking uses contribution per trip, with time as a tiebreaker. Historical routes can switch to historical contribution after three trips. The regular trip creation service already contains route fuel inheritance. The Cargo allocation endpoint uses a different service, which is the starting point for fixing the missing plan. [Route recommendation service](../backend/src/services/finance/routeEconomics.service.js#L237), [regular trip creation](../backend/src/services/fleet/trip.service.js#L190), [cargo allocation](../backend/src/services/fleet/cargoMovement.service.js#L186)

## What to build first

1. **Use one cost and fuel plan from route comparison through dispatch.** Read the saved litres, stop volumes, explicit station prices, and timestamped station or depot prices using the existing Fuel price resolver. Use the selected client's rate and payload when comparing options for a shipment. Snapshot the selected inputs onto the trip when allocating it, preserve manual overrides and audit changes. Flag missing prices or fees as incomplete data and identify estimates. Keep the two live failures above as regression checks.
2. **Put route comparison in the Cargo allocation screen.** Start with one domestic corridor and one cross-border corridor your team knows well. Show lowest cost and earliest arrival with litres, fuel stations, delivery window, contribution per truck-day and the cost difference. Apply existing dispatch gates for driver, trailer, truck readiness and documents. Add verified truck height, weight and axle limits, road restrictions, approved border crossings, rest stops and reserve fuel as constraints. Use a truck-routing provider when approved alternatives need real road distance, travel time and geometry. HERE is one candidate to benchmark with dispatch records on your actual corridors. [HERE Routing documentation](https://docs.here.com/routing/docs/routing-v8-reference-client)
3. **Optimize fuel across the trip.** Choose eligible stations or depots by effective cost including detour distance, time, price currency, credit availability and opening hours. Check tank capacity and minimum reserve at every leg. Use opening fuel + issues − closing fuel for consumption where both readings are reliable. The current route economics fallback uses fleet litres issued, and Finance also presents an issued-litres-based consumption metric. Treat these measures as issued fuel when a reliable tank balance is missing. Segment the forecast by truck, corridor and loaded or empty leg as enough clean trips accumulate.
4. **Use AI to explain route choices and triage fuel exceptions.** Start with a Fleet comparison explanation and a Fuel variance summary in the existing screens. Pass structured, authorized FleetOps values and record IDs. Ask the model to identify likely causes and missing evidence, and to link each explanation to the source. Keep the cost calculation, detour and fuel feasibility checks and dispatch approval in FleetOps code. Keep fuel-loss decisions, driver recovery and payroll postings in their existing approval workflows. Structured outputs can enforce the response shape. [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
5. **Pilot before expanding.** Show suggestions alongside dispatcher choices for the two pilot corridors. Track cost per delivered tonne-km, litres per 100 km split by loaded and empty, empty kilometres, ETA error, on-time deliveries, cost per truck-day, and the percentage of suggestions dispatchers override. Compare costs on similar trips and record why a suggestion was overridden. Add multi-truck backhaul or stop optimization when the single-trip data is reliable. OR-Tools supports capacity and time-window constraints for that phase. [Google OR-Tools vehicle routing](https://developers.google.com/optimization/routing/vrp)

For a first OpenAI integration, set `OPENAI_API_KEY` in the backend environment or secret manager. Enable the read-only assistant in the test company and call it on demand with a request budget. Show the FleetOps calculation even when the AI service is unavailable. A routing provider has its own credential. Confirm its corridor coverage and how its terms handle caching before committing to a provider. [OpenAI API reference](https://developers.openai.com/api/reference/overview)

## Evidence

- [Live route and fuel price comparison](../.runlogs/qa-smart-route-live.txt)
- [Repeated dispatch and fuel handoff, manual override, and loss readback](../.runlogs/qa-smart-route-dispatch-verified.txt)
- [Backend tests](../.runlogs/qa-smart-route-backend.txt) and [frontend tests](../.runlogs/qa-smart-route-frontend.txt)
