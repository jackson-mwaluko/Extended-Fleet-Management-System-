import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany, hasFleetPermission } from '../../utils/fleetAccess.js';
import { getOperationalReadiness } from '../../services/connectedOperations.service.js';
import { evaluateTripCompliance, docStatus, COMPLIANCE_LABELS } from '../../services/fleet/compliance.service.js';
import { createActionRequest } from '../../services/operationalFlow.service.js';
import { notify } from '../../services/notification.service.js';
import { periodsFrom } from '../workshop/analyticsController.js';
import { periodFigures, coverageSeries, todayBreakdown, followUpSplit, truckPatrolFacts, pctChange, ppChange } from '../../services/fleet/roadPatrolPeriod.service.js';

const ACTIVE_TRIP_STATUSES = ['OFFERED_TO_DRIVER','ACCEPTED','PRE_TRIP_INSPECTION','READY_FOR_LOADING','LOADING','LOADED','DEPARTED','IN_TRANSIT','DELAYED','AT_BORDER','ARRIVED','OFFLOADING','DELIVERED','RETURN_JOURNEY'];
const OPEN_ASSISTANCE = ['REQUESTED','ACKNOWLEDGED','EN_ROUTE','ON_SCENE','IN_PROGRESS','WAITING_SUPPORT'];
const INTERNATIONAL_OPERATIONS = new Set(['CROSS_BORDER','TRANSIT']);
const ASSISTANCE_TYPES = new Set(['BREAKDOWN','TYRE','ACCIDENT','FUEL','POLICE_AUTHORITY','BORDER','COMPLIANCE','DRIVER_ILLNESS','CARGO','SECURITY','ROAD_CLOSURE','MECHANICAL','OTHER']);
const ASSISTANCE_STATUSES = new Set(['REQUESTED','ACKNOWLEDGED','EN_ROUTE','ON_SCENE','IN_PROGRESS','WAITING_SUPPORT','RESOLVED','CLOSED','CANCELLED']);

const fullName = (e) => e ? [e.firstName,e.middleName,e.lastName].filter(Boolean).join(' ') : null;
const num = (v) => v == null ? null : Number(v);
const reference = () => `RPA-${new Date().getFullYear()}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
const shiftReference = () => `RPS-${new Date().getFullYear()}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
const norm = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
const includesText = (hay, needle) => !!needle && norm(hay).includes(norm(needle));

async function currentTrailer(companyId, vehicleId) {
  return prisma.trailer.findFirst({ where:{ companyId, assignedVehicleId:vehicleId, deletedAt:null }, orderBy:{updatedAt:'desc'} }).catch(()=>null);
}
async function activeTrip(companyId, vehicleId) {
  return prisma.trip.findFirst({ where:{ companyId, vehicleId, status:{in:ACTIVE_TRIP_STATUSES}, deletedAt:null }, orderBy:{updatedAt:'desc'} }).catch(()=>null);
}
async function ensureRoadPatrolCompany(req, companyId) {
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('This vehicle is outside your Road Patrol company access');
}
async function officerAssignments(req) {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const now = new Date();
  return prisma.roadPatrolAssignment.findMany({
    where:{ AND:[scope,{officerId:req.user.id,isActive:true},{OR:[{startsAt:null},{startsAt:{lte:now}}]},{OR:[{endsAt:null},{endsAt:{gte:now}}]}] },
    orderBy:{createdAt:'desc'}
  }).catch(()=>[]);
}

async function currentPatrolShift(req, companyId = null) {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const filters = [scope, { officerId:req.user.id, status:'ON_DUTY' }];
  if (companyId) filters.push({ companyId });
  return prisma.roadPatrolShift.findFirst({ where:{ AND:filters }, orderBy:{startedAt:'desc'} }).catch(()=>null);
}

function rowMatchesAssignment(row, assignment) {
  if (!row?.trip || !assignment) return false;
  if (assignment.routeId) return row.trip?.route?.id === assignment.routeId;
  const tripText = [row.trip.origin,row.trip.destination,row.trip.route?.name,row.trip.route?.origin,row.trip.route?.destination].filter(Boolean).join(' | ');
  if (assignment.corridorStart || assignment.corridorEnd) {
    const a = assignment.corridorStart;
    const b = assignment.corridorEnd;
    if (a && b) {
      const forward = includesText(row.trip.origin || row.trip.route?.origin, a) && includesText(row.trip.destination || row.trip.route?.destination, b);
      const reverse = includesText(row.trip.origin || row.trip.route?.origin, b) && includesText(row.trip.destination || row.trip.route?.destination, a);
      if (forward || reverse) return true;
    }
    if ((a && includesText(tripText,a)) || (b && includesText(tripText,b))) return true;
  }
  if (assignment.region && includesText(tripText,assignment.region)) return true;
  // A title-only/zone assignment has no machine-readable route constraint yet;
  // keep active on-road trucks visible rather than producing an empty patrol desk.
  return !assignment.routeId && !assignment.corridorStart && !assignment.corridorEnd && !assignment.region;
}

async function enrichAssignments(assignments) {
  const routeIds=[...new Set(assignments.map(a=>a.routeId).filter(Boolean))];
  const routes=routeIds.length?await prisma.route.findMany({where:{id:{in:routeIds}},select:{id:true,name:true,origin:true,destination:true}}).catch(()=>[]):[];
  const routeMap=new Map(routes.map(r=>[r.id,r]));
  return assignments.map(a=>({...a,route:a.routeId?routeMap.get(a.routeId)||null:null}));
}

async function decorateVehicleRows(req, vehicles) {
  if (!vehicles.length) return [];
  const ids=vehicles.map(v=>v.id);
  const driverIds=[...new Set(vehicles.map(v=>v.assignedDriverId).filter(Boolean))];
  const tcIds=[...new Set(vehicles.map(v=>v.assignedCoordinatorId).filter(Boolean))];
  const [trailers,trips,pings,drivers,tcs,assistance,holds] = await Promise.all([
    prisma.trailer.findMany({where:{assignedVehicleId:{in:ids},deletedAt:null},orderBy:{updatedAt:'desc'}}).catch(()=>[]),
    prisma.trip.findMany({where:{vehicleId:{in:ids},status:{in:ACTIVE_TRIP_STATUSES},deletedAt:null},orderBy:{updatedAt:'desc'}}).catch(()=>[]),
    prisma.locationPing.findMany({where:{vehicleId:{in:ids}},orderBy:{createdAt:'desc'},take:Math.min(ids.length*8,4000)}).catch(()=>[]),
    driverIds.length?prisma.driverProfile.findMany({where:{id:{in:driverIds},deletedAt:null}}).catch(()=>[]):[],
    tcIds.length?prisma.employee.findMany({where:{id:{in:tcIds},deletedAt:null},select:{id:true,firstName:true,middleName:true,lastName:true,personalPhone:true}}).catch(()=>[]):[],
    prisma.roadPatrolAssistanceCase.findMany({where:{vehicleId:{in:ids},status:{in:OPEN_ASSISTANCE}},orderBy:{createdAt:'desc'}}).catch(()=>[]),
    prisma.operationalHold.findMany({where:{vehicleId:{in:ids},status:'ACTIVE',OR:[{expiresAt:null},{expiresAt:{gt:new Date()}}]},orderBy:{openedAt:'desc'}}).catch(()=>[]),
  ]);
  const employeeIds=[...new Set(drivers.map(d=>d.employeeId).filter(Boolean))];
  const employees=employeeIds.length?await prisma.employee.findMany({where:{id:{in:employeeIds},deletedAt:null},select:{id:true,firstName:true,middleName:true,lastName:true,personalPhone:true,profilePhotoUrl:true}}).catch(()=>[]):[];
  const empMap=new Map(employees.map(e=>[e.id,e]));
  const drvMap=new Map(drivers.map(d=>[d.id,d])); const tcMap=new Map(tcs.map(e=>[e.id,e]));
  const trailerMap=new Map(); for(const t of trailers) if(!trailerMap.has(t.assignedVehicleId)) trailerMap.set(t.assignedVehicleId,t);
  const tripMap=new Map(); for(const t of trips) if(!tripMap.has(t.vehicleId)) tripMap.set(t.vehicleId,t);
  const pingMap=new Map(); for(const p of pings) if(!pingMap.has(p.vehicleId)) pingMap.set(p.vehicleId,p);
  const assistMap=new Map(); for(const a of assistance){if(!assistMap.has(a.vehicleId)) assistMap.set(a.vehicleId,[]);assistMap.get(a.vehicleId).push(a)}
  const holdMap=new Map(); for(const h of holds){if(!holdMap.has(h.vehicleId)) holdMap.set(h.vehicleId,[]);holdMap.get(h.vehicleId).push(h)}
  const routeIds=[...new Set(trips.map(t=>t.routeId).filter(Boolean))]; const clientIds=[...new Set(trips.map(t=>t.clientId).filter(Boolean))];
  const [routes,clients]=await Promise.all([
    routeIds.length?prisma.route.findMany({where:{id:{in:routeIds}},select:{id:true,name:true,origin:true,destination:true,distanceKm:true,complianceOperation:true}}).catch(()=>[]):[],
    clientIds.length?prisma.client.findMany({where:{id:{in:clientIds}},select:{id:true,name:true}}).catch(()=>[]):[],
  ]);
  const routeMap=new Map(routes.map(r=>[r.id,r])); const clientMap=new Map(clients.map(c=>[c.id,c]));
  return vehicles.map(v=>{
    const d=drvMap.get(v.assignedDriverId); const e=d?.employeeId?empMap.get(d.employeeId):null; const t=tripMap.get(v.id); const p=pingMap.get(v.id); const tc=tcMap.get(v.assignedCoordinatorId); const trailer=trailerMap.get(v.id); const openA=assistMap.get(v.id)||[]; const activeH=holdMap.get(v.id)||[];
    return {
      id:v.id,companyId:v.companyId,registrationNumber:v.registrationNumber,make:v.make,model:v.model,status:v.status,isActive:v.isActive,currentOdometer:num(v.currentOdometer),primaryPhotoUrl:v.primaryPhotoUrl,
      operationalState:t?'ON_TRIP':(v.status==='AVAILABLE'?'IDLE':v.status),
      trailer:trailer?{id:trailer.id,registrationNumber:trailer.registrationNumber,status:trailer.status}:null,
      driver:d?{id:d.id,name:d.operationalName||fullName(e)||d.externalName||'Driver',phone:d.operationalPhone||e?.personalPhone||d.externalPhone||null,opStatus:d.opStatus,photoUrl:d.profilePhotoUrl||e?.profilePhotoUrl||null}:null,
      coordinator:tc?{id:tc.id,name:fullName(tc),phone:tc.personalPhone||null}:null,
      trip:t?{id:t.id,number:t.number,status:t.status,origin:t.origin,destination:t.destination,cargo:t.cargoDescription,expectedArrival:t.expectedArrival,route:routeMap.get(t.routeId)||null,client:clientMap.get(t.clientId)||null}:null,
      lastLocation:p?{lat:num(p.gpsLat),lng:num(p.gpsLng),speed:num(p.speed),source:p.source,at:p.createdAt}:null,
      openAssistance:openA.length,holds:activeH.map(h=>({source:h.sourceModule,type:h.holdType,severity:h.severity,reason:h.reason}))
    };
  });
}

export const dashboard = asyncHandler(async(req,res)=>{
  const scope=await fleetScopeWhere(req.user,req.actingCompanyId); const start=new Date(); start.setHours(0,0,0,0);
  const [vehicles,rawAssignments,activeShift,inspectionsToday,openAssistance,emergencies,followUps]=await Promise.all([
    prisma.vehicle.findMany({where:{...scope,deletedAt:null,isActive:true},select:{id:true,companyId:true,registrationNumber:true,status:true,isActive:true,assignedDriverId:true,assignedCoordinatorId:true,make:true,model:true,currentOdometer:true,primaryPhotoUrl:true},orderBy:{registrationNumber:'asc'},take:1000}),
    officerAssignments(req),
    currentPatrolShift(req),
    prisma.roadPatrolInspection.count({where:{...scope,officerId:req.user.id,createdAt:{gte:start}}}).catch(()=>0),
    prisma.roadPatrolAssistanceCase.findMany({where:{...scope,status:{in:OPEN_ASSISTANCE}},orderBy:{createdAt:'desc'},take:100}).catch(()=>[]),
    prisma.emergencyReport.findMany({where:{...scope,status:{in:['NEW','ACKNOWLEDGED','IN_REVIEW']}},orderBy:{createdAt:'desc'},take:100}).catch(()=>[]),
    prisma.roadPatrolInspection.findMany({where:{...scope,officerId:req.user.id,followUpRequired:true,OR:[{followUpStatus:null},{followUpStatus:{in:['OPEN','STILL_OPEN']}}]},orderBy:{followUpDueAt:'asc'},take:50}).catch(()=>[]),
  ]);
  const assignments=await enrichAssignments(rawAssignments);
  const rows=await decorateVehicleRows(req,vehicles);
  const onRoad=rows.filter(r=>!!r.trip);
  const coverage=assignments.length?onRoad.filter(r=>assignments.some(a=>rowMatchesAssignment(r,a))):onRoad;
  const coverageIds=new Set(coverage.map(r=>r.id));
  const relevantAssistance=openAssistance.filter(a=>a.assignedOfficerId===req.user.id || !assignments.length || coverageIds.has(a.vehicleId));
  const relevantEmergencies=emergencies.filter(e=>!assignments.length || !e.vehicleId || coverageIds.has(e.vehicleId));
  const priorityScore=(r)=> (r.openAssistance?100:0)+(r.holds?.length?80:0)+(r.trip?.status==='DELAYED'?45:0)+(r.lastLocation?0:5);
  const priority=coverage.filter(r=>r.openAssistance||r.holds?.length||r.trip?.status==='DELAYED').sort((a,b)=>priorityScore(b)-priorityScore(a));
  // The chosen period (default the last 30 days) beside the one before it.
  // A supervisor sees the team; an officer sees their own patrols.
  const team=await hasFleetPermission(req.user,'fleet.roadpatrol.manage').catch(()=>false);
  const now=new Date();
  const {from,to,prevFrom,prevTo}=periodsFrom({from:req.query.from||new Date(now.getTime()-29*864e5).toISOString().slice(0,10),to:req.query.to},now);
  const [periodInspections,periodCases]=await Promise.all([
    prisma.roadPatrolInspection.findMany({where:{...scope,...(team?{}:{officerId:req.user.id}),createdAt:{gte:prevFrom<start?prevFrom:start}},select:{vehicleId:true,createdAt:true,outcome:true,escalated:true,complianceConcern:true},take:20000}).catch(()=>[]),
    prisma.roadPatrolAssistanceCase.findMany({where:{...scope,createdAt:{gte:prevFrom,lt:to}},select:{vehicleId:true,assignedOfficerId:true,createdAt:true,acknowledgedAt:true,arrivedAt:true},take:20000}).catch(()=>[]),
  ]);
  // Incidents in my coverage (or assigned to me); everything in scope when no coverage is set.
  const myCases=periodCases.filter(c=>team||!assignments.length||c.assignedOfficerId===req.user.id||coverageIds.has(c.vehicleId));
  const nowFig=periodFigures({inspections:periodInspections,cases:myCases,coverageIds,from,to});
  const prevFig=periodFigures({inspections:periodInspections,cases:myCases,coverageIds,from:prevFrom,to:prevTo});
  const facts=truckPatrolFacts(periodInspections,from);
  const period={
    from:from.toISOString(),to:to.toISOString(),prevFrom:prevFrom.toISOString(),prevTo:prevTo.toISOString(),scope:team?'TEAM':'MINE',
    now:{...nowFig,trucksUnderPatrol:coverage.length},before:prevFig,
    change:{patrols:pctChange(nowFig.patrols,prevFig.patrols),incidents:pctChange(nowFig.incidents,prevFig.incidents),complianceIssues:pctChange(nowFig.complianceIssues,prevFig.complianceIssues),responseMinutes:pctChange(nowFig.responseMinutes,prevFig.responseMinutes),coveragePercent:ppChange(nowFig.coveragePercent,prevFig.coveragePercent)},
    coverageTrend:coverageSeries({inspections:periodInspections,coverageIds,from,to}),
    today:todayBreakdown({inspections:periodInspections,coverageIds,since:start}),
    followUps:followUpSplit(followUps,now),
  };
  const shiftMetrics=activeShift?{
    inspections:await prisma.roadPatrolInspection.count({where:{officerId:req.user.id,patrolShiftId:activeShift.id}}).catch(()=>0),
    assistance:await prisma.roadPatrolAssistanceCase.count({where:{assignedOfficerId:req.user.id,patrolShiftId:activeShift.id}}).catch(()=>0),
  }:null;
  res.json({success:true,data:{
    summary:{companyOnRoad:onRoad.length,inMyArea:coverage.length,needsAttention:priority.length,emergencies:relevantEmergencies.length,inspectionsToday,assistanceOpen:relevantAssistance.length,followUps:followUps.length},
    shift:activeShift?{...activeShift,metrics:shiftMetrics}:null,
    period,
    coverage:coverage.slice(0,60).map(r=>({...r,lastPatrolAt:facts.get(r.id)?.lastPatrolAt||null,findings:facts.get(r.id)?.findings||0})),priority:priority.slice(0,16),attention:priority.slice(0,16),
    assistance:relevantAssistance.slice(0,10),emergencies:relevantEmergencies.slice(0,10),followUps:followUps.slice(0,10),assignments,
    meta:{coverageMode:assignments.length?'ASSIGNED':'FALLBACK_ON_ROAD',message:assignments.length?null:'No active Road Patrol coverage is assigned. My Patrol is temporarily showing all active trips until TM/OM assigns a route or corridor.'}
  }});
});

export const listTrucks = asyncHandler(async(req,res)=>{
  const scope=await fleetScopeWhere(req.user,req.actingCompanyId); const filters=[scope,{deletedAt:null}];
  if(req.query.active!=='all') filters.push({isActive:true});
  if(req.query.status) filters.push({status:req.query.status});
  const q=String(req.query.q||'').trim().toLowerCase();
  const vehicles=await prisma.vehicle.findMany({where:{AND:filters},orderBy:{registrationNumber:'asc'},take:1000});
  let rows=await decorateVehicleRows(req,vehicles);
  if(q) rows=rows.filter(r=>[
    r.registrationNumber,r.make,r.model,r.status,r.operationalState,
    r.trailer?.registrationNumber,r.driver?.name,r.driver?.phone,
    r.coordinator?.name,r.coordinator?.phone,r.trip?.number,r.trip?.origin,
    r.trip?.destination,r.trip?.cargo,r.trip?.route?.name,r.trip?.client?.name
  ].filter(Boolean).join(' ').toLowerCase().includes(q));
  if(req.query.operationalState) rows=rows.filter(r=>r.operationalState===req.query.operationalState);
  if(req.query.tripStatus) rows=rows.filter(r=>r.trip?.status===req.query.tripStatus);
  res.json({success:true,data:rows,meta:{count:rows.length,includesAllOperationalStates:true,searches:['truck','trailer','driver','driver phone','TC','trip','route','client','cargo']}});
});

export const truckDetail = asyncHandler(async(req,res)=>{
  const vehicle=await prisma.vehicle.findUnique({where:{id:req.params.vehicleId}}); if(!vehicle||vehicle.deletedAt)throw ApiError.notFound('Truck not found'); await ensureRoadPatrolCompany(req,vehicle.companyId);
  const trailer=await currentTrailer(vehicle.companyId,vehicle.id); const trip=await activeTrip(vehicle.companyId,vehicle.id);
  const driver=vehicle.assignedDriverId?await prisma.driverProfile.findUnique({where:{id:vehicle.assignedDriverId}}).catch(()=>null):null;
  const [driverEmployee,tc,route,client,lastLocation,lastSafety,inspections,assistance,readiness,docs]=await Promise.all([
    driver?.employeeId?prisma.employee.findUnique({where:{id:driver.employeeId},select:{id:true,employeeNo:true,firstName:true,middleName:true,lastName:true,personalPhone:true,profilePhotoUrl:true}}).catch(()=>null):null,
    vehicle.assignedCoordinatorId?prisma.employee.findUnique({where:{id:vehicle.assignedCoordinatorId},select:{id:true,firstName:true,middleName:true,lastName:true,personalPhone:true}}).catch(()=>null):null,
    trip?.routeId?prisma.route.findUnique({where:{id:trip.routeId}}).catch(()=>null):null,
    trip?.clientId?prisma.client.findUnique({where:{id:trip.clientId},select:{id:true,name:true,phone:true}}).catch(()=>null):null,
    prisma.locationPing.findFirst({where:{vehicleId:vehicle.id},orderBy:{createdAt:'desc'}}).catch(()=>null),
    prisma.safetyInspection.findFirst({where:{vehicleId:vehicle.id},orderBy:{createdAt:'desc'},select:{id:true,status:true,criticalFailures:true,createdAt:true}}).catch(()=>null),
    prisma.roadPatrolInspection.findMany({where:{companyId:vehicle.companyId,vehicleId:vehicle.id},orderBy:{createdAt:'desc'},take:15}).catch(()=>[]),
    prisma.roadPatrolAssistanceCase.findMany({where:{companyId:vehicle.companyId,vehicleId:vehicle.id,status:{in:OPEN_ASSISTANCE}},orderBy:{createdAt:'desc'},take:10}).catch(()=>[]),
    getOperationalReadiness({companyId:vehicle.companyId,vehicleId:vehicle.id,trailerId:trailer?.id,driverId:driver?.id,routeId:trip?.routeId,operation:trip?.complianceOperation,expectedArrival:trip?.expectedArrival}).catch(()=>null),
    prisma.complianceDocument.findMany({where:{companyId:vehicle.companyId,isCurrent:true,OR:[{vehicleId:vehicle.id},...(trailer?.id?[{trailerId:trailer.id}]:[]),...(driver?.id?[{driverId:driver.id}]:[])]},orderBy:{expiryDate:'asc'}}).catch(()=>[]),
  ]);
  const compliance=await evaluateTripCompliance({companyId:vehicle.companyId,vehicleId:vehicle.id,trailerId:trailer?.id,driverId:driver?.id,routeId:trip?.routeId,operation:trip?.complianceOperation,expectedArrival:trip?.expectedArrival,gate:'PREVIEW'}).catch(()=>null);
  const passportRequired=!!trip&&INTERNATIONAL_OPERATIONS.has(trip.complianceOperation);
  res.json({success:true,data:{
    vehicle:{...vehicle,currentOdometer:num(vehicle.currentOdometer)},trailer,
    driver:driver?{id:driver.id,name:driver.operationalName||fullName(driverEmployee)||driver.externalName,phone:driver.operationalPhone||driverEmployee?.personalPhone||driver.externalPhone,photoUrl:driver.profilePhotoUrl||driverEmployee?.profilePhotoUrl,opStatus:driver.opStatus,licenceNumber:driver.licenceNumber,licenceClass:driver.licenceClass,licenceExpiry:driver.licenceExpiry,passportNumber:passportRequired?driver.passportNumber:null,passportExpiry:passportRequired?driver.passportExpiry:null,passportRequired,emergencyContact:null}:null,
    coordinator:tc?{id:tc.id,name:fullName(tc),phone:tc.personalPhone}:null,
    trip:trip?{...trip,route,client}:null,lastLocation:lastLocation?{lat:num(lastLocation.gpsLat),lng:num(lastLocation.gpsLng),speed:num(lastLocation.speed),source:lastLocation.source,at:lastLocation.createdAt}:null,lastSafety,readiness,compliance,
    documents:docs.map(d=>({...d,label:COMPLIANCE_LABELS[d.typeCode || d.kind]||String(d.typeCode || d.kind).replace(/_/g,' '),...docStatus(d.expiryDate)})),
    recentInspections:inspections,openAssistance:assistance,
    followUps:inspections.filter(i=>i.followUpRequired&&!['VERIFIED_FIXED'].includes(i.followUpStatus||''))
  }});
});

export const listInspections = asyncHandler(async(req,res)=>{
  const scope=await fleetScopeWhere(req.user,req.actingCompanyId); const where={...scope}; if(req.query.mine==='1')where.officerId=req.user.id; if(req.query.followUp==='1')Object.assign(where,{followUpRequired:true,OR:[{followUpStatus:null},{followUpStatus:{in:['OPEN','STILL_OPEN']}}]});
  const rows=await prisma.roadPatrolInspection.findMany({where,orderBy:{createdAt:'desc'},take:500}); const ids=[...new Set(rows.map(r=>r.vehicleId).filter(Boolean))]; const vehicles=ids.length?await prisma.vehicle.findMany({where:{id:{in:ids}},select:{id:true,registrationNumber:true}}):[]; const map=new Map(vehicles.map(v=>[v.id,v.registrationNumber]));
  res.json({success:true,data:rows.map(r=>({...r,registrationNumber:map.get(r.vehicleId)||null}))});
});


const STRUCTURED_PATROL_CHECKLIST = {
  driver: ['identity','licence','fitness','ppe'],
  truck: ['frontLeftTyre','frontRightTyre','rearTyres','brakes','steering','lights','engine','leaks','visibleDamage'],
  trailer: ['tyres','lights','coupling','airElectrical','body','loadSecurity'],
  safety: ['fireExtinguisher','triangles','firstAid','reflectiveVest'],
  documents: ['truckDocuments','driverDocuments','cargoDocuments'],
  cargo: ['secured','seal'],
};
const CHECK_VALUES = new Set(['GOOD','ATTENTION','UNSAFE','NOT_APPLICABLE']);
const CHECK_LABELS = {
  'driver.identity':'Driver identity', 'driver.licence':'Driving licence', 'driver.fitness':'Driver fitness', 'driver.ppe':'Driver PPE',
  'truck.frontLeftTyre':'Front-left tyre', 'truck.frontRightTyre':'Front-right tyre', 'truck.rearTyres':'Rear tyres', 'truck.brakes':'Brakes',
  'truck.steering':'Steering', 'truck.lights':'Truck lights', 'truck.engine':'Engine / abnormal noise', 'truck.leaks':'Oil / coolant / air leaks', 'truck.visibleDamage':'Visible truck damage',
  'trailer.tyres':'Trailer tyres', 'trailer.lights':'Trailer lights / reflectors', 'trailer.coupling':'Coupling / fifth wheel', 'trailer.airElectrical':'Air / electrical connections',
  'trailer.body':'Trailer body / landing gear', 'trailer.loadSecurity':'Trailer load security',
  'safety.fireExtinguisher':'Fire extinguisher', 'safety.triangles':'Warning triangles', 'safety.firstAid':'First-aid kit', 'safety.reflectiveVest':'Reflective vest',
  'documents.truckDocuments':'Truck documents', 'documents.driverDocuments':'Driver documents', 'documents.cargoDocuments':'Cargo documents',
  'cargo.secured':'Cargo secured', 'cargo.seal':'Cargo / seal condition',
};
const MECHANICAL_CHECKS = new Set([
  'truck.frontLeftTyre','truck.frontRightTyre','truck.rearTyres','truck.brakes','truck.steering','truck.lights','truck.engine','truck.leaks','truck.visibleDamage',
  'trailer.tyres','trailer.lights','trailer.coupling','trailer.airElectrical','trailer.body','trailer.loadSecurity',
]);
const COMPLIANCE_CHECKS = new Set(['driver.licence','documents.truckDocuments','documents.driverDocuments','documents.cargoDocuments','cargo.seal']);
const SAFETY_CHECKS = new Set(['driver.identity','driver.fitness','driver.ppe','safety.fireExtinguisher','safety.triangles','safety.firstAid','safety.reflectiveVest','cargo.secured']);

function evaluateStructuredInspection(details, { hasTrailer = false } = {}) {
  if (!details || Number(details.version || 0) < 2 || !details.checklist) return null;
  const checklist = details.checklist;
  const entries = [];
  const missing = [];
  for (const [section, keys] of Object.entries(STRUCTURED_PATROL_CHECKLIST)) {
    if (section === 'trailer' && !hasTrailer) continue;
    for (const key of keys) {
      const value = String(checklist?.[section]?.[key] || '').toUpperCase();
      const path = `${section}.${key}`;
      if (!CHECK_VALUES.has(value)) missing.push(CHECK_LABELS[path] || path);
      else entries.push({ path, value, label: CHECK_LABELS[path] || path });
    }
  }
  if (missing.length) throw ApiError.badRequest(`Complete the Road Patrol checklist before submitting. Missing: ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? '…' : ''}`);
  const issues = entries.filter((x) => ['ATTENTION','UNSAFE'].includes(x.value));
  const unsafe = issues.filter((x) => x.value === 'UNSAFE');
  const attention = issues.filter((x) => x.value === 'ATTENTION');
  const mechanicalIssues = issues.filter((x) => MECHANICAL_CHECKS.has(x.path));
  const complianceIssues = issues.filter((x) => COMPLIANCE_CHECKS.has(x.path));
  const safetyIssues = issues.filter((x) => SAFETY_CHECKS.has(x.path));
  const outcome = unsafe.length ? 'HELD' : attention.length ? 'OBSERVATION' : 'CLEAR';
  const recommendation = unsafe.length ? 'STOP_ESCALATE' : attention.length ? 'CONTINUE_WITH_ATTENTION' : 'SAFE_TO_CONTINUE';
  const issueText = issues.map((x) => `${x.label}: ${x.value === 'UNSAFE' ? 'Unsafe' : 'Attention'}`).join('; ');
  const allDocs = entries.filter((x) => x.path.startsWith('documents.'));
  const tyreRows = entries.filter((x) => /Tyre|tyres/i.test(x.label));
  const trailerRows = entries.filter((x) => x.path.startsWith('trailer.'));
  const safetyRows = entries.filter((x) => x.path.startsWith('safety.'));
  const aggregate = (rows) => rows.some((x) => x.value === 'UNSAFE') ? 'UNSAFE' : rows.some((x) => x.value === 'ATTENTION') ? 'ATTENTION' : 'GOOD';
  return {
    outcome, recommendation,
    roadworthy: !unsafe.some((x) => MECHANICAL_CHECKS.has(x.path)),
    tyreCondition: aggregate(tyreRows),
    trailerCondition: hasTrailer ? aggregate(trailerRows) : 'NOT_APPLICABLE',
    safetyEquipmentCondition: aggregate(safetyRows),
    cargoSealCondition: checklist?.cargo?.seal || null,
    documentsVerified: allDocs.every((x) => ['GOOD','NOT_APPLICABLE'].includes(x.value)),
    driverVerified: checklist?.driver?.identity === 'GOOD',
    licenceValid: checklist?.driver?.licence === 'GOOD',
    mechanicalConcern: mechanicalIssues.length > 0,
    complianceConcern: complianceIssues.length > 0,
    safetyConcern: safetyIssues.length > 0 || unsafe.length > 0,
    followUpRequired: issues.length > 0,
    issueText,
    issues,
    unsafeCount: unsafe.length,
    attentionCount: attention.length,
  };
}

async function routeEscalations(req,insp,vehicle,trip) {
  const base={user:req.user,companyId:vehicle.companyId,sourceModule:'FLEET',sourceType:'ROAD_PATROL_INSPECTION',sourceId:insp.id,vehicleId:vehicle.id,trailerId:insp.trailerId||null,driverId:insp.driverId||null,tripId:trip?.id||null,priority:insp.recommendation==='STOP_ESCALATE'?'CRITICAL':'HIGH',verificationRequired:true};
  const tasks=[];
  // The repair itself: a job card (once per inspection); Compliance hears when it is released.
  if(insp.mechanicalConcern||insp.roadworthy===false)tasks.push(import('../../services/workshop/integrations.service.js').then((m)=>m.roadPatrolToWorkshop(insp,vehicle,trip,req.user)));
  if(insp.mechanicalConcern||insp.roadworthy===false)tasks.push(createActionRequest({...base,targetModule:'WORKSHOP',actionCode:'ROAD_PATROL_MECHANICAL',title:`Road Patrol mechanical finding · ${vehicle.registrationNumber}`,description:insp.observedViolation||insp.observations||'Road Patrol requires Workshop review.',actionLink:'/workshop/issues',dedupeKey:`rp:${insp.id}:WORKSHOP`}));
  if(insp.complianceConcern)tasks.push(createActionRequest({...base,targetModule:'COMPLIANCE',actionCode:'ROAD_PATROL_COMPLIANCE',title:`Road Patrol compliance finding · ${vehicle.registrationNumber}`,description:insp.observedViolation||insp.observations||'Road Patrol requires Compliance review.',actionLink:'/compliance',dedupeKey:`rp:${insp.id}:COMPLIANCE`}));
  if(insp.safetyConcern||insp.recommendation==='STOP_ESCALATE'||insp.outcome==='ESCALATED')tasks.push(createActionRequest({...base,targetModule:'SHEQ',actionCode:'ROAD_PATROL_SAFETY',title:`Road Patrol safety finding · ${vehicle.registrationNumber}`,description:insp.observedViolation||insp.observations||'Road Patrol requires SHEQ review.',actionLink:'/sheq/desk',dedupeKey:`rp:${insp.id}:SHEQ`}));
  if(!tasks.length&&['HELD','ESCALATED'].includes(insp.outcome))tasks.push(createActionRequest({...base,targetModule:'FLEET',actionCode:'ROAD_PATROL_REVIEW',title:`Road Patrol stop/review · ${vehicle.registrationNumber}`,description:insp.observations||'Road Patrol requested operational review.',actionLink:'/fleet/control-centre',dedupeKey:`rp:${insp.id}:FLEET`}));
  await Promise.allSettled(tasks);
}

export const createInspection = asyncHandler(async(req,res)=>{
  const vehicle=await prisma.vehicle.findUnique({where:{id:req.params.vehicleId}}); if(!vehicle||vehicle.deletedAt)throw ApiError.notFound('Truck not found');
  await ensureRoadPatrolCompany(req,vehicle.companyId);
  const trailer=await currentTrailer(vehicle.companyId,vehicle.id); const trip=await activeTrip(vehicle.companyId,vehicle.id); const b=req.body;
  const structured=evaluateStructuredInspection(b.inspectionDetails,{hasTrailer:!!trailer});
  const outcome=structured?.outcome||String(b.outcome||'CLEAR').toUpperCase();
  const recommendation=structured?.recommendation||String(b.recommendation||'SAFE_TO_CONTINUE').toUpperCase();
  if(!['CLEAR','OBSERVATION','HELD','ESCALATED'].includes(outcome))throw ApiError.badRequest('Invalid Road Patrol outcome');
  if(!['SAFE_TO_CONTINUE','CONTINUE_WITH_ATTENTION','STOP_ESCALATE'].includes(recommendation))throw ApiError.badRequest('Invalid Road Patrol recommendation');
  const findingText=[structured?.issueText,b.observedViolation].filter(Boolean).join(structured?.issueText&&b.observedViolation?' | ':'')||null;
  const followUpRequired=structured?structured.followUpRequired:!!b.followUpRequired;
  const insp=await prisma.roadPatrolInspection.create({data:{
    companyId:vehicle.companyId,qrToken:b.qrToken||null,tripId:trip?.id||null,vehicleId:vehicle.id,trailerId:trailer?.id||null,driverId:trip?.driverId||vehicle.assignedDriverId||null,
    officerId:req.user.id,officerName:`${req.user.firstName||''} ${req.user.lastName||''}`.trim()||null,checkpoint:b.checkpoint||b.locationText||null,gpsLat:b.gpsLat??null,gpsLng:b.gpsLng??null,
    outcome,roadworthy:structured?.roadworthy??b.roadworthy??null,tyreCondition:structured?.tyreCondition||b.tyreCondition||null,canvasCondition:b.canvasCondition||null,
    trailerCondition:structured?.trailerCondition||b.trailerCondition||null,visibleDamage:b.visibleDamage||null,documentsVerified:structured?.documentsVerified??!!b.documentsVerified,
    driverVerified:structured?.driverVerified??b.driverVerified??null,safetyEquipmentCondition:structured?.safetyEquipmentCondition||b.safetyEquipmentCondition||null,
    licenceValid:structured?.licenceValid??b.licenceValid??null,cargoSealCondition:structured?.cargoSealCondition||b.cargoSealCondition||null,observedViolation:findingText,
    observations:b.observations||null,photos:b.photos||null,escalated:['HELD','ESCALATED'].includes(outcome)||recommendation==='STOP_ESCALATE',recommendation,
    inspectionDetails:b.inspectionDetails||null,mechanicalConcern:structured?.mechanicalConcern??!!b.mechanicalConcern,complianceConcern:structured?.complianceConcern??!!b.complianceConcern,
    safetyConcern:structured?.safetyConcern??!!b.safetyConcern,followUpRequired,followUpDueAt:b.followUpDueAt?new Date(b.followUpDueAt):null,followUpStatus:followUpRequired?'OPEN':null,
    parentInspectionId:b.parentInspectionId||null,assistanceCaseId:b.assistanceCaseId||null,patrolShiftId:(await currentPatrolShift(req,vehicle.companyId))?.id||null
  }});
  if(insp.escalated){
    await prisma.operationalHold.create({data:{companyId:vehicle.companyId,vehicleId:vehicle.id,trailerId:trailer?.id||null,driverId:insp.driverId||null,sourceModule:'FLEET',sourceId:insp.id,holdType:'TRIP_HOLD',severity:'CRITICAL',reason:`Road Patrol stop/escalate: ${insp.observedViolation||insp.observations||'roadside safety review required'}`,blocksTrip:true,status:'ACTIVE',openedById:req.user.id,expiresAt:new Date(Date.now()+24*60*60*1000),metadata:{roadPatrol:true,inspectionId:insp.id,recommendation,structuredChecklist:!!structured}}}).catch(()=>null);
    try{const {autoEscalateRoadPatrol}=await import('../../services/sheq/autoEscalation.service.js'); await autoEscalateRoadPatrol(insp);}catch{}
  }
  await routeEscalations(req,insp,vehicle,trip);
  if(trip?.coordinatorId){const tc=await prisma.employee.findUnique({where:{id:trip.coordinatorId},select:{userId:true}}).catch(()=>null);if(tc?.userId)await notify({userId:tc.userId,type:'FLEET',title:`Road Patrol · ${vehicle.registrationNumber}`,message:`${outcome}: ${insp.observedViolation||insp.observations||'Roadside inspection recorded.'}`,link:'/fleet/my-fleet',severity:insp.escalated?'CRITICAL':'INFO',requiresAcknowledgement:insp.escalated,groupKey:`roadpatrol:${vehicle.id}`}).catch(()=>null)}
  await logActivity({userId:req.user.id,action:'ROAD_PATROL_INSPECTION',entity:'RoadPatrolInspection',entityId:insp.id,metadata:{companyId:vehicle.companyId,vehicleId:vehicle.id,tripId:trip?.id||null,outcome,recommendation,structured:!!structured,unsafeCount:structured?.unsafeCount||0,attentionCount:structured?.attentionCount||0},ipAddress:req.ip});
  res.status(201).json({success:true,data:insp,meta:structured?{systemDecision:true,outcome,recommendation,unsafeCount:structured.unsafeCount,attentionCount:structured.attentionCount}:undefined});
});

export const verifyFollowUp = asyncHandler(async(req,res)=>{
  const row=await prisma.roadPatrolInspection.findUnique({where:{id:req.params.id}}); if(!row)throw ApiError.notFound('Road Patrol finding not found'); await ensureRoadPatrolCompany(req,row.companyId); const status=String(req.body.status||'').toUpperCase(); if(!['VERIFIED_FIXED','STILL_OPEN','ESCALATED'].includes(status))throw ApiError.badRequest('Use VERIFIED_FIXED, STILL_OPEN or ESCALATED');
  const updated=await prisma.roadPatrolInspection.update({where:{id:row.id},data:{followUpStatus:status,resolvedAt:status==='VERIFIED_FIXED'?new Date():null,observations:req.body.note?`${row.observations||''}\nFollow-up: ${req.body.note}`.trim():row.observations}});
  if(status==='ESCALATED'){const v=row.vehicleId?await prisma.vehicle.findUnique({where:{id:row.vehicleId}}):null;if(v)await routeEscalations(req,{...updated,escalated:true,recommendation:'STOP_ESCALATE',safetyConcern:true},v,row.tripId?await prisma.trip.findUnique({where:{id:row.tripId}}):null)}
  await logActivity({userId:req.user.id,action:'ROAD_PATROL_FOLLOW_UP',entity:'RoadPatrolInspection',entityId:row.id,metadata:{companyId:row.companyId,status,note:req.body.note||null}}); res.json({success:true,data:updated});
});

export const listAssistance = asyncHandler(async(req,res)=>{
  const scope=await fleetScopeWhere(req.user,req.actingCompanyId); const where={...scope}; if(req.query.status)where.status=req.query.status; else if(req.query.open==='1')where.status={in:OPEN_ASSISTANCE}; if(req.query.mine==='1')where.assignedOfficerId=req.user.id;
  const rows=await prisma.roadPatrolAssistanceCase.findMany({where,orderBy:{createdAt:'desc'},take:500}); const vehicleIds=[...new Set(rows.map(r=>r.vehicleId).filter(Boolean))]; const driverIds=[...new Set(rows.map(r=>r.driverId).filter(Boolean))]; const vehicles=vehicleIds.length?await prisma.vehicle.findMany({where:{id:{in:vehicleIds}},select:{id:true,registrationNumber:true}}):[]; const drivers=driverIds.length?await prisma.driverProfile.findMany({where:{id:{in:driverIds}}}):[]; const empIds=[...new Set(drivers.map(d=>d.employeeId).filter(Boolean))]; const emps=empIds.length?await prisma.employee.findMany({where:{id:{in:empIds}},select:{id:true,firstName:true,middleName:true,lastName:true,personalPhone:true}}):[]; const em=new Map(emps.map(e=>[e.id,e])); const dm=new Map(drivers.map(d=>[d.id,d])); const vm=new Map(vehicles.map(v=>[v.id,v.registrationNumber]));
  res.json({success:true,data:rows.map(r=>{const d=dm.get(r.driverId);const e=d?.employeeId?em.get(d.employeeId):null;return{...r,registrationNumber:vm.get(r.vehicleId)||null,driverName:d?(d.operationalName||fullName(e)||d.externalName):null,driverPhone:d?(d.operationalPhone||e?.personalPhone||d.externalPhone):null}})});
});

export const createAssistance = asyncHandler(async(req,res)=>{
  const b=req.body; let vehicle=null; let source='ROAD_PATROL'; const roadPatrol=await hasFleetPermission(req.user,'fleet.roadpatrol.inspect');
  if(req.user.role==='DRIVER'&&!roadPatrol){const emp=await prisma.employee.findFirst({where:{userId:req.user.id,deletedAt:null},select:{id:true}}); const dp=emp?await prisma.driverProfile.findFirst({where:{employeeId:emp.id,deletedAt:null}}):null; if(!dp?.assignedVehicleId)throw ApiError.badRequest('No truck is currently assigned to your driver profile'); if(b.vehicleId&&b.vehicleId!==dp.assignedVehicleId)throw ApiError.forbidden('You can request roadside assistance only for your assigned truck'); vehicle=await prisma.vehicle.findUnique({where:{id:dp.assignedVehicleId}}); source='DRIVER'; }
  else {vehicle=await prisma.vehicle.findUnique({where:{id:b.vehicleId}}); if(!vehicle||vehicle.deletedAt)throw ApiError.notFound('Truck not found'); await ensureRoadPatrolCompany(req,vehicle.companyId);}
  if(!vehicle)throw ApiError.notFound('Truck not found'); const assistanceType=String(b.assistanceType||'OTHER').toUpperCase(); if(!ASSISTANCE_TYPES.has(assistanceType))throw ApiError.badRequest('Unsupported roadside assistance type'); const trailer=await currentTrailer(vehicle.companyId,vehicle.id); const trip=await activeTrip(vehicle.companyId,vehicle.id); const driverId=trip?.driverId||vehicle.assignedDriverId||null; const patrolShift=roadPatrol?await currentPatrolShift(req,vehicle.companyId):null;
  const row=await prisma.roadPatrolAssistanceCase.create({data:{reference:reference(),companyId:vehicle.companyId,vehicleId:vehicle.id,trailerId:trailer?.id||null,driverId,tripId:trip?.id||null,requestedById:req.user.id,assignedOfficerId:roadPatrol?req.user.id:null,patrolShiftId:patrolShift?.id||null,source,assistanceType,severity:String(b.severity||'MODERATE').toUpperCase(),status:roadPatrol?'ACKNOWLEDGED':'REQUESTED',description:b.description||null,locationText:b.locationText||null,gpsLat:b.gpsLat??null,gpsLng:b.gpsLng??null,driverCanContinue:b.driverCanContinue??null,photos:b.photos||null,acknowledgedAt:roadPatrol?new Date():null}});
  const patrolGrants=await prisma.fleetAccessGrant.findMany({where:{permission:'fleet.roadpatrol.inspect',isActive:true,OR:[{companyId:null},{companyId:vehicle.companyId}]},select:{userId:true},distinct:['userId']}).catch(()=>[]); for(const g of patrolGrants.slice(0,20))if(g.userId!==req.user.id)await notify({userId:g.userId,type:'FLEET',title:`Road assistance · ${vehicle.registrationNumber}`,message:`${assistanceType}: ${b.description||'Driver/operations requested roadside assistance.'}`,link:'/fleet/roadpatrol/assistance',severity:['SERIOUS','CRITICAL'].includes(String(b.severity||'').toUpperCase())?'CRITICAL':'ACTION_REQUIRED',requiresAcknowledgement:String(b.severity||'').toUpperCase()==='CRITICAL',groupKey:`roadassist:${row.id}`}).catch(()=>null);
  // A breakdown, tyre or mechanical call opens a breakdown job card tied to the trip.
  let workshopJob=null;
  if(['BREAKDOWN','TYRE','MECHANICAL'].includes(assistanceType)){try{const m=await import('../../services/workshop/integrations.service.js');const out=await m.assistanceToWorkshop(row,vehicle,trip,req.user);if(out?.job)workshopJob={id:out.job.id,jobNumber:out.job.jobNumber,status:out.job.status,created:out.created};}catch{}}
  if(['BREAKDOWN','TYRE','MECHANICAL'].includes(assistanceType))await createActionRequest({user:req.user,companyId:vehicle.companyId,sourceModule:'FLEET',targetModule:'WORKSHOP',actionCode:'ROADSIDE_ASSISTANCE',sourceType:'ROAD_PATROL_ASSISTANCE',sourceId:row.id,vehicleId:vehicle.id,trailerId:trailer?.id||null,driverId,tripId:trip?.id||null,title:`Roadside support · ${vehicle.registrationNumber}`,description:b.description||assistanceType,priority:row.severity==='CRITICAL'?'CRITICAL':'HIGH',actionLink:'/workshop/issues',dedupeKey:`rpa:${row.id}:workshop`}).catch(()=>null);
  if(['ACCIDENT','DRIVER_ILLNESS','SECURITY'].includes(assistanceType))await createActionRequest({user:req.user,companyId:vehicle.companyId,sourceModule:'FLEET',targetModule:'SHEQ',actionCode:'ROADSIDE_ASSISTANCE',sourceType:'ROAD_PATROL_ASSISTANCE',sourceId:row.id,vehicleId:vehicle.id,trailerId:trailer?.id||null,driverId,tripId:trip?.id||null,title:`Roadside safety support · ${vehicle.registrationNumber}`,description:b.description||assistanceType,priority:'CRITICAL',actionLink:'/sheq/desk',dedupeKey:`rpa:${row.id}:sheq`}).catch(()=>null);
  if(['COMPLIANCE','BORDER','POLICE_AUTHORITY'].includes(assistanceType))await createActionRequest({user:req.user,companyId:vehicle.companyId,sourceModule:'FLEET',targetModule:'COMPLIANCE',actionCode:'ROADSIDE_ASSISTANCE',sourceType:'ROAD_PATROL_ASSISTANCE',sourceId:row.id,vehicleId:vehicle.id,trailerId:trailer?.id||null,driverId,tripId:trip?.id||null,title:`Roadside compliance support · ${vehicle.registrationNumber}`,description:b.description||assistanceType,priority:row.severity==='CRITICAL'?'CRITICAL':'HIGH',actionLink:'/compliance',dedupeKey:`rpa:${row.id}:compliance`}).catch(()=>null);
  await logActivity({userId:req.user.id,action:'ROAD_PATROL_ASSISTANCE_REQUEST',entity:'RoadPatrolAssistanceCase',entityId:row.id,metadata:{companyId:vehicle.companyId,vehicleId:vehicle.id,tripId:trip?.id||null,source,assistanceType}}); res.status(201).json({success:true,data:{...row,workshopJob}});
});

export const updateAssistance = asyncHandler(async(req,res)=>{
  const row=await prisma.roadPatrolAssistanceCase.findUnique({where:{id:req.params.id}}); if(!row)throw ApiError.notFound('Assistance case not found'); await ensureRoadPatrolCompany(req,row.companyId);
  const status=String(req.body.status||row.status).toUpperCase(); if(!ASSISTANCE_STATUSES.has(status))throw ApiError.badRequest('Unsupported assistance status'); const now=new Date();
  const assignedOfficerId=req.body.assignedOfficerId||row.assignedOfficerId||req.user.id;
  const data={status,responseNote:req.body.responseNote??row.responseNote,resolutionNote:req.body.resolutionNote??row.resolutionNote,assignedOfficerId};
  if(!row.patrolShiftId&&assignedOfficerId===req.user.id){const shift=await currentPatrolShift(req,row.companyId);if(shift)data.patrolShiftId=shift.id;}
  if(status==='ACKNOWLEDGED')data.acknowledgedAt=row.acknowledgedAt||now;if(status==='ON_SCENE')data.arrivedAt=row.arrivedAt||now;if(status==='RESOLVED')data.resolvedAt=now;if(status==='CLOSED')data.closedAt=now;
  const updated=await prisma.roadPatrolAssistanceCase.update({where:{id:row.id},data}); await logActivity({userId:req.user.id,action:'ROAD_PATROL_ASSISTANCE_UPDATE',entity:'RoadPatrolAssistanceCase',entityId:row.id,metadata:{companyId:row.companyId,status,patrolShiftId:data.patrolShiftId||row.patrolShiftId||null}}); res.json({success:true,data:updated});
});

export const requestEmergencyCost = asyncHandler(async(req,res)=>{
  const row=await prisma.roadPatrolAssistanceCase.findUnique({where:{id:req.params.id}}); if(!row)throw ApiError.notFound('Assistance case not found'); await ensureRoadPatrolCompany(req,row.companyId); const amount=Number(req.body.amount||0); if(!(amount>0))throw ApiError.badRequest('Amount must be greater than zero'); const vehicle=await prisma.vehicle.findUnique({where:{id:row.vehicleId},select:{registrationNumber:true}}); const action=await createActionRequest({user:req.user,companyId:row.companyId,sourceModule:'FLEET',targetModule:'TREASURY',actionCode:'ROADSIDE_EMERGENCY_COST',sourceType:'ROAD_PATROL_ASSISTANCE',sourceId:row.id,vehicleId:row.vehicleId,trailerId:row.trailerId,driverId:row.driverId,tripId:row.tripId,title:`Emergency roadside cost · ${vehicle?.registrationNumber||row.reference}`,description:req.body.reason||`Road Patrol emergency support request for ${row.reference}`,priority:String(req.body.priority||'HIGH').toUpperCase(),actionLink:'/treasury/queue',verificationRequired:true,metadata:{amount,currency:req.body.currency||'TZS',recipient:req.body.recipient||null,phone:req.body.phone||null,assistanceReference:row.reference}}); res.status(201).json({success:true,data:action});
});


export const listEmergencies = asyncHandler(async(req,res)=>{
  const scope=await fleetScopeWhere(req.user,req.actingCompanyId); const where={...scope};
  if(req.query.status) where.status=req.query.status; else if(req.query.open!=='0') where.status={in:['NEW','ACKNOWLEDGED','IN_REVIEW']};
  const rows=await prisma.emergencyReport.findMany({where,orderBy:{createdAt:'desc'},take:500});
  const vehicleIds=[...new Set(rows.map(r=>r.vehicleId).filter(Boolean))];
  const vehicles=vehicleIds.length?await prisma.vehicle.findMany({where:{id:{in:vehicleIds}},select:{id:true,registrationNumber:true,make:true,model:true,assignedDriverId:true,assignedCoordinatorId:true}}):[];
  const vMap=new Map(vehicles.map(v=>[v.id,v]));
  const driverIds=[...new Set(vehicles.map(v=>v.assignedDriverId).filter(Boolean))]; const tcIds=[...new Set(vehicles.map(v=>v.assignedCoordinatorId).filter(Boolean))];
  const [drivers,tcs]=await Promise.all([
    driverIds.length?prisma.driverProfile.findMany({where:{id:{in:driverIds},deletedAt:null}}).catch(()=>[]):[],
    tcIds.length?prisma.employee.findMany({where:{id:{in:tcIds},deletedAt:null},select:{id:true,firstName:true,middleName:true,lastName:true,personalPhone:true}}).catch(()=>[]):[],
  ]);
  const empIds=[...new Set(drivers.map(d=>d.employeeId).filter(Boolean))]; const emps=empIds.length?await prisma.employee.findMany({where:{id:{in:empIds},deletedAt:null},select:{id:true,firstName:true,middleName:true,lastName:true,personalPhone:true}}).catch(()=>[]):[];
  const dMap=new Map(drivers.map(d=>[d.id,d])); const eMap=new Map(emps.map(e=>[e.id,e])); const tcMap=new Map(tcs.map(e=>[e.id,e]));
  res.json({success:true,data:rows.map(r=>{const v=vMap.get(r.vehicleId);const d=v?.assignedDriverId?dMap.get(v.assignedDriverId):null;const e=d?.employeeId?eMap.get(d.employeeId):null;const tc=v?.assignedCoordinatorId?tcMap.get(v.assignedCoordinatorId):null;return {...r,vehicle:v?{id:v.id,registrationNumber:v.registrationNumber,make:v.make,model:v.model}:null,driver:d?{id:d.id,name:d.operationalName||fullName(e)||d.externalName,phone:d.operationalPhone||e?.personalPhone||d.externalPhone}:null,coordinator:tc?{id:tc.id,name:fullName(tc),phone:tc.personalPhone}:null};})});
});

export const acknowledgeEmergency = asyncHandler(async(req,res)=>{
  const row=await prisma.emergencyReport.findUnique({where:{id:req.params.id}}); if(!row)throw ApiError.notFound('Emergency report not found'); await ensureRoadPatrolCompany(req,row.companyId);
  const status=String(req.body.status||'ACKNOWLEDGED').toUpperCase(); if(!['ACKNOWLEDGED','IN_REVIEW','RESOLVED'].includes(status))throw ApiError.badRequest('Use ACKNOWLEDGED, IN_REVIEW or RESOLVED');
  const updated=await prisma.emergencyReport.update({where:{id:row.id},data:{status,handledById:req.user.id,handledAt:row.handledAt||new Date()}});
  await logActivity({userId:req.user.id,action:'ROAD_PATROL_EMERGENCY_UPDATE',entity:'EmergencyReport',entityId:row.id,metadata:{companyId:row.companyId,status,vehicleId:row.vehicleId||null}});
  res.json({success:true,data:updated});
});

export const currentShift = asyncHandler(async(req,res)=>{
  const shift=await currentPatrolShift(req);
  res.json({success:true,data:shift});
});

export const startShift = asyncHandler(async(req,res)=>{
  const existing=await currentPatrolShift(req); if(existing)throw ApiError.badRequest(`Patrol shift ${existing.reference} is already active`);
  const assignments=await officerAssignments(req); let assignment=null;
  if(req.body.assignmentId){assignment=assignments.find(a=>a.id===req.body.assignmentId);if(!assignment)throw ApiError.badRequest('Selected patrol assignment is not active for your account');}
  else assignment=assignments[0]||null;
  let companyId=assignment?.companyId||req.actingCompanyId||null;
  if(!companyId){const scope=await fleetScopeWhere(req.user,req.actingCompanyId);if(typeof scope.companyId==='string')companyId=scope.companyId;else if(Array.isArray(scope.companyId?.in)&&scope.companyId.in.length===1)companyId=scope.companyId.in[0];}
  if(!companyId)throw ApiError.badRequest('An active patrol coverage assignment is required before starting patrol');
  await ensureRoadPatrolCompany(req,companyId);
  // Lock the officer's user row and re-check, so a double tap cannot open two shifts.
  const shiftScope=await fleetScopeWhere(req.user,req.actingCompanyId);
  const row=await prisma.$transaction(async(tx)=>{
    await tx.$executeRaw`SELECT id FROM "User" WHERE id = ${req.user.id} FOR UPDATE`;
    const open=await tx.roadPatrolShift.findFirst({where:{AND:[shiftScope,{officerId:req.user.id,status:'ON_DUTY'}]},orderBy:{startedAt:'desc'}});
    if(open)throw ApiError.badRequest(`Patrol shift ${open.reference} is already active`);
    return tx.roadPatrolShift.create({data:{reference:shiftReference(),companyId,officerId:req.user.id,assignmentId:assignment?.id||null,status:'ON_DUTY',startedAt:new Date(),startGpsLat:req.body.gpsLat??null,startGpsLng:req.body.gpsLng??null,startLocationText:req.body.locationText||null}});
  });
  await logActivity({userId:req.user.id,action:'ROAD_PATROL_SHIFT_START',entity:'RoadPatrolShift',entityId:row.id,metadata:{companyId,assignmentId:assignment?.id||null,reference:row.reference},ipAddress:req.ip});
  res.status(201).json({success:true,data:row});
});

export const endShift = asyncHandler(async(req,res)=>{
  const row=await currentPatrolShift(req); if(!row)throw ApiError.badRequest('No active patrol shift was found');
  const endedAt=new Date();
  const [inspections,assistance,followUps]=await Promise.all([
    prisma.roadPatrolInspection.count({where:{patrolShiftId:row.id,officerId:req.user.id}}).catch(()=>0),
    prisma.roadPatrolAssistanceCase.count({where:{patrolShiftId:row.id,assignedOfficerId:req.user.id}}).catch(()=>0),
    prisma.roadPatrolInspection.count({where:{patrolShiftId:row.id,followUpRequired:true}}).catch(()=>0),
  ]);
  const summary={inspections,assistance,followUps,durationMinutes:Math.max(0,Math.round((endedAt.getTime()-new Date(row.startedAt).getTime())/60000))};
  // Conditional update: only a shift still ON_DUTY is ended, so two taps end it once.
  const ended=await prisma.roadPatrolShift.updateMany({where:{id:row.id,status:'ON_DUTY'},data:{status:'COMPLETED',endedAt,endGpsLat:req.body.gpsLat??null,endGpsLng:req.body.gpsLng??null,endLocationText:req.body.locationText||null,endRemarks:req.body.remarks||null,summary}});
  if(ended.count!==1)throw ApiError.conflict('This patrol shift has already ended');
  const updated=await prisma.roadPatrolShift.findUnique({where:{id:row.id}});
  await logActivity({userId:req.user.id,action:'ROAD_PATROL_SHIFT_END',entity:'RoadPatrolShift',entityId:row.id,metadata:{companyId:row.companyId,reference:row.reference,...summary},ipAddress:req.ip});
  res.json({success:true,data:updated});
});

export const patrolMap = asyncHandler(async(req,res)=>{
  const scope=await fleetScopeWhere(req.user,req.actingCompanyId); const vehicles=await prisma.vehicle.findMany({where:{...scope,deletedAt:null,isActive:true},select:{id:true,companyId:true,registrationNumber:true,status:true,assignedDriverId:true,assignedCoordinatorId:true,make:true,model:true,currentOdometer:true,primaryPhotoUrl:true},orderBy:{registrationNumber:'asc'},take:1000}); const rows=await decorateVehicleRows(req,vehicles); res.json({success:true,data:rows.filter(r=>r.lastLocation||r.trip),meta:{note:'Patrol map feed uses the latest real Fleet location ping; no coordinates are invented.'}});
});

export const assignments = asyncHandler(async(req,res)=>{
  const canManage=await hasFleetPermission(req.user,'fleet.roadpatrol.manage');
  if(!canManage)return res.json({success:true,data:await officerAssignments(req),meta:{canManage:false}});
  const scope=await fleetScopeWhere(req.user,req.actingCompanyId); const rows=await prisma.roadPatrolAssignment.findMany({where:{...scope},orderBy:[{isActive:'desc'},{createdAt:'desc'}],take:500});
  const officerIds=[...new Set(rows.map(r=>r.officerId).filter(Boolean))]; const users=officerIds.length?await prisma.user.findMany({where:{id:{in:officerIds}},select:{id:true,firstName:true,lastName:true,email:true,jobTitle:true}}):[]; const um=new Map(users.map(u=>[u.id,u]));
  res.json({success:true,data:rows.map(r=>({...r,officer:um.get(r.officerId)||null})),meta:{canManage:true}});
});

export const officers = asyncHandler(async(req,res)=>{
  const scope=await fleetScopeWhere(req.user,req.actingCompanyId); const companyIds=scope.companyId?.in|| (typeof scope.companyId==='string'?[scope.companyId]:[]);
  const grants=await prisma.fleetAccessGrant.findMany({where:{permission:'fleet.roadpatrol.inspect',isActive:true,...(companyIds.length?{OR:[{companyId:null},{companyId:{in:companyIds}}]}:{})},select:{userId:true,companyId:true},distinct:['userId']}); const ids=[...new Set(grants.map(g=>g.userId))]; const users=ids.length?await prisma.user.findMany({where:{id:{in:ids},isActive:true},select:{id:true,firstName:true,lastName:true,email:true,jobTitle:true,companyId:true}}):[];
  const routes=await prisma.route.findMany({where:{...scope,isActive:true},select:{id:true,companyId:true,name:true,origin:true,destination:true},orderBy:{name:'asc'},take:500}); res.json({success:true,data:{officers:users,routes}});
});

export const createAssignment = asyncHandler(async(req,res)=>{
  const b=req.body; if(!b.companyId||!b.officerId||!String(b.title||'').trim())throw ApiError.badRequest('companyId, officer and title are required'); await ensureRoadPatrolCompany(req,b.companyId);
  const allowed=await prisma.fleetAccessGrant.findFirst({where:{userId:b.officerId,permission:'fleet.roadpatrol.inspect',isActive:true,OR:[{companyId:null},{companyId:b.companyId}]}}); if(!allowed)throw ApiError.badRequest('Selected user does not have the Road Patrol inspection bundle for this company');
  const row=await prisma.roadPatrolAssignment.create({data:{companyId:b.companyId,officerId:b.officerId,title:String(b.title).trim(),coverageType:String(b.coverageType||'CORRIDOR').toUpperCase(),routeId:b.routeId||null,region:b.region||null,corridorStart:b.corridorStart||null,corridorEnd:b.corridorEnd||null,shiftStart:b.shiftStart||null,shiftEnd:b.shiftEnd||null,startsAt:b.startsAt?new Date(b.startsAt):null,endsAt:b.endsAt?new Date(b.endsAt):null,isActive:b.isActive!==false,notes:b.notes||null,createdById:req.user.id}}); await logActivity({userId:req.user.id,action:'ROAD_PATROL_ASSIGNMENT_CREATE',entity:'RoadPatrolAssignment',entityId:row.id,metadata:{companyId:b.companyId,officerId:b.officerId,coverageType:row.coverageType}}); res.status(201).json({success:true,data:row});
});

export const updateAssignment = asyncHandler(async(req,res)=>{
  const row=await prisma.roadPatrolAssignment.findUnique({where:{id:req.params.id}}); if(!row)throw ApiError.notFound('Patrol assignment not found'); await ensureRoadPatrolCompany(req,row.companyId); const b=req.body; const data={}; for(const k of ['title','coverageType','routeId','region','corridorStart','corridorEnd','shiftStart','shiftEnd','notes','isActive'])if(Object.prototype.hasOwnProperty.call(b,k))data[k]=b[k]; if(b.startsAt!==undefined)data.startsAt=b.startsAt?new Date(b.startsAt):null;if(b.endsAt!==undefined)data.endsAt=b.endsAt?new Date(b.endsAt):null; const updated=await prisma.roadPatrolAssignment.update({where:{id:row.id},data}); await logActivity({userId:req.user.id,action:'ROAD_PATROL_ASSIGNMENT_UPDATE',entity:'RoadPatrolAssignment',entityId:row.id,metadata:{companyId:row.companyId,isActive:updated.isActive}}); res.json({success:true,data:updated});
});

export default {dashboard,currentShift,startShift,endShift,listTrucks,truckDetail,listInspections,createInspection,verifyFollowUp,listAssistance,createAssistance,updateAssistance,requestEmergencyCost,listEmergencies,acknowledgeEmergency,patrolMap,assignments,officers,createAssignment,updateAssignment};
