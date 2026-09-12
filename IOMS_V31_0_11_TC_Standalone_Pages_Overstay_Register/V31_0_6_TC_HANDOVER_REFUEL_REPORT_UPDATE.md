# IOMS V31.0.6 — Transport Coordinator Operational Tools

This update builds on V31.0.5 and keeps the Transport Coordinator workspace focused on the trucks and drivers currently under that coordinator's operational responsibility.

## Added / changed

### My Trucks printable report
- `My Transport Desk` now has **Print My Trucks**.
- The printable report contains only trucks in the logged-in TC's current operational responsibility.
- It includes truck/trailer, driver, safari, loaded tonnes, fuel, current location, readiness and attention flags.
- Individual **Truck report** and **Safari history** reports remain available per truck.

### Temporary TC handovers restored — without permanent reassignment
- A TC may create a **temporary handover request** for trucks permanently assigned to that TC.
- A TC cannot permanently reassign truck/driver ownership to another TC.
- Recipient selection shows coordinator identity only; **other coordinators' capacity is not exposed**.
- The receiving TC may **Accept** or **Decline** the handover directly from `My Transport Desk`.
- On acceptance, temporary operational responsibility is applied through the existing Fleet handover records. Permanent truck/driver coordinator ownership remains unchanged.
- During accepted cover, the truck appears in the receiving TC's operational desk and is removed from the source TC's active working desk until the cover ends.
- Existing capacity rules are still enforced server-side even though the TC cannot see other coordinators' capacity values.

### Driver password reset promoted
- **Reset Password** is now a visible truck-card action for the assigned driver.
- Backend scope enforcement ensures a TC can reset passwords only for drivers currently under that TC's operational responsibility.
- The reset produces a one-time **Temporary Driver Login** dialog with username and temporary password.
- The driver's existing sessions are revoked and `mustChangePassword` is enabled.

### Refuelling plan made operational
- **Refuel Plan** is now visible beside the active safari controls.
- TC can define ordered trip refuelling points with location, station, litres and notes.
- The same trip fuel-point records are shown in Driver Workspace — no duplicate refuel-plan data.
- Driver Workspace now highlights the **Next Refuelling Point** and keeps the full ordered plan under Actions.

### Truck operational tools retained
- Chat / Call Driver
- View Safari / Start Journey / Complete Safari
- Maintenance
- Truck 360
- Driver operational details
- Odometer update
- Truck QR
- Individual truck report
- Safari history

## Security / role behavior
- TC still cannot permanently assign/reassign trucks or drivers to another TC.
- TC still cannot see other coordinators' capacity.
- TC handover creation is limited to the TC's own permanently assigned, currently available trucks.
- Handover recipients are same-company active Transport Coordinators only.
- Driver password reset remains operational-responsibility scoped.

## Database
No new Prisma migration is required specifically for V31.0.6. Existing migrations from the previous versions remain included.
