function routeLabel(trip, loadingRec) {
  const from = trip.loadingPoint || trip.origin || loadingRec?.location || '';
  const to = trip.offloadingPoint || trip.destination || '';
  if (from && to) return `${from} - ${to}`;
  return from || to || '';
}

export function mapDriverCargoRegisterRow(trip, maps, stage) {
  const loadingRec = trip.loadingRecords?.[0];
  const offloadRec = trip.offloadingRecords?.[0];
  const vehicle = maps.vehicleById.get(trip.vehicleId);
  const trailer = maps.trailerById.get(trip.trailerId);
  const driver = maps.driverById.get(trip.driverId);
  const clientName = maps.clientById.get(trip.clientId)?.name || '';
  const base = {
    id: trip.id,
    truck: vehicle?.registrationNumber || '',
    trailer: trailer?.registrationNumber || '',
    driverName: driver?.operationalName || driver?.externalName || '',
    clientName,
    route: routeLabel(trip, loadingRec),
    direction: trip.direction || '',
    loadingPoint: trip.loadingPoint || trip.origin || loadingRec?.location || '',
    cargoDescription: trip.cargoDescription || maps.cargoTypeById.get(trip.cargoTypeId)?.name || '',
  };

  if (stage === 'offloading') {
    return {
      ...base,
      offloadingPoint: trip.offloadingPoint || trip.destination || '',
      offloadedDate: offloadRec?.offloadedDate || null,
      tonnage: offloadRec?.offloadedTonnes ?? trip.offloadedTonnes ?? null,
      rate: trip.rate ?? null,
      revenue: offloadRec?.actualRevenue ?? trip.actualRevenue ?? null,
    };
  }

  return {
    ...base,
    destination: trip.offloadingPoint || trip.destination || '',
    containerNumber: trip.containerNumber || '',
    containerSize: trip.containerSize || '',
    allocationDate: trip.allocationDate || null,
    loadingDate: loadingRec?.loadedAt || null,
    rate: trip.rate ?? null,
    tonnage: loadingRec?.actualTonnage ?? trip.loadedTonnes ?? null,
    revenue: loadingRec?.expectedRevenue ?? trip.expectedRevenue ?? null,
    subContractor: trip.subContractor || '',
    comment: trip.comment || loadingRec?.remarks || '',
  };
}

export async function loadDriverCargoRegisterMaps(prisma, trips) {
  const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  const trailerIds = [...new Set(trips.map((t) => t.trailerId).filter(Boolean))];
  const driverIds = [...new Set(trips.map((t) => t.driverId).filter(Boolean))];
  const clientIds = [...new Set(trips.map((t) => t.clientId).filter(Boolean))];
  const cargoTypeIds = [...new Set(trips.map((t) => t.cargoTypeId).filter(Boolean))];
  const [vehicles, trailers, drivers, clients, cargoTypes] = await Promise.all([
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
    trailerIds.length ? prisma.trailer.findMany({ where: { id: { in: trailerIds } }, select: { id: true, registrationNumber: true } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, operationalName: true, externalName: true } }) : [],
    clientIds.length ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : [],
    cargoTypeIds.length ? prisma.cargoType.findMany({ where: { id: { in: cargoTypeIds } }, select: { id: true, name: true } }) : [],
  ]);
  return {
    vehicleById: new Map(vehicles.map((v) => [v.id, v])),
    trailerById: new Map(trailers.map((t) => [t.id, t])),
    driverById: new Map(drivers.map((d) => [d.id, d])),
    clientById: new Map(clients.map((c) => [c.id, c])),
    cargoTypeById: new Map(cargoTypes.map((c) => [c.id, c])),
  };
}
