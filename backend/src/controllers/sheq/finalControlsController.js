import prisma from '../../config/prisma.js';
import { syncDispatchHold } from '../../services/sheq/dispatchHold.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';
import { assessRisk } from '../../services/sheq/risk.service.js';

const ACTIVE_TRIP = ['ACCEPTED','PRE_TRIP_INSPECTION','READY_FOR_LOADING','LOADING','LOADED','DEPARTED','IN_TRANSIT','DELAYED','AT_BORDER','ARRIVED','OFFLOADING','RETURN_JOURNEY'];
const OPEN_OBSERVATION = ['OPEN','ASSIGNED','ACTION_IN_PROGRESS','AWAITING_VERIFICATION'];
const OPEN_COACHING = ['ASSIGNED','ACKNOWLEDGED','IN_PROGRESS','AWAITING_VERIFICATION','ESCALATED'];
const OPEN_MEETING_ACTION = ['OPEN','IN_PROGRESS','OVERDUE'];
const ACTIVE_PERMIT = ['REQUESTED','SHEQ_REVIEW','APPROVED','ACTIVE','SUSPENDED'];
const GOOD_SIGNOFF = 'APPROVED';

const dt = (v) => v ? new Date(v) : null;
const dec = (v) => (v === '' || v == null ? null : Number(v));
const listJson = (v) => Array.isArray(v) ? v : (typeof v === 'string' && v.trim() ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);

async function scopeWhere(user) {
  const ids = await accessibleCompanyIds(user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}
async function writeCompany(req, body = req.body) {
  return resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
}
async function guardCompany(user, companyId) {
  if (!(await canAccessCompany(user, companyId))) throw ApiError.forbidden('No access to this company');
}
async function nextNumber(model, field, prefix) {
  const year = new Date().getFullYear();
  const p = `${prefix}-${year}-`;
  const row = await prisma[model].findFirst({ where: { [field]: { startsWith: p } }, orderBy: { [field]: 'desc' }, select: { [field]: true } });
  const n = row?.[field] ? (parseInt(String(row[field]).split('-').pop(), 10) || 0) + 1 : 1;
  return `${p}${String(n).padStart(6, '0')}`;
}
function highestRisk(steps = []) {
  const initial = steps.filter((x) => x.initialScore != null).sort((a,b) => b.initialScore - a.initialScore)[0];
  const residual = steps.filter((x) => x.residualScore != null).sort((a,b) => b.residualScore - a.residualScore)[0];
  return {
    overallInitialScore: initial?.initialScore ?? null,
    overallInitialRating: initial?.initialRating ?? null,
    overallResidualScore: residual?.residualScore ?? null,
    overallResidualRating: residual?.residualRating ?? null,
  };
}
function scoreStep(step) {
  let i; try { i = assessRisk(Number(step.likelihood), Number(step.impact), 5); } catch (e) { throw ApiError.badRequest(`JSA step ${step.stepOrder || ''}: ${e.message}`); }
  let r = { score: null, rating: null };
  if (step.residualLikelihood != null && step.residualImpact != null) {
    try { r = assessRisk(Number(step.residualLikelihood), Number(step.residualImpact), 5); } catch (e) { throw ApiError.badRequest(`JSA residual step ${step.stepOrder || ''}: ${e.message}`); }
  }
  return {
    stepOrder: Number(step.stepOrder || 1), taskStep: String(step.taskStep || '').trim(), hazard: String(step.hazard || '').trim(),
    whoAtRisk: step.whoAtRisk || null, existingControls: step.existingControls || null,
    likelihood: Number(step.likelihood), impact: Number(step.impact), initialScore: i.score, initialRating: i.rating,
    additionalControls: step.additionalControls || null, residualLikelihood: step.residualLikelihood == null ? null : Number(step.residualLikelihood),
    residualImpact: step.residualImpact == null ? null : Number(step.residualImpact), residualScore: r.score, residualRating: r.rating,
    responsibleUserId: step.responsibleUserId || null, dueDate: dt(step.dueDate), implemented: Boolean(step.implemented),
  };
}
async function expireTimeBoundRecords(scope) {
  const now = new Date();
  await Promise.all([
    prisma.sheqPermitToWork.updateMany({ where: { ...scope, status: { in: ['APPROVED','ACTIVE','SUSPENDED'] }, validTo: { lt: now } }, data: { status: 'EXPIRED' } }).catch(() => ({ count: 0 })),
    prisma.sheqJobSafetyAnalysis.updateMany({ where: { ...scope, status: { in: ['APPROVED','ACTIVE'] }, validTo: { lt: now } }, data: { status: 'EXPIRED' } }).catch(() => ({ count: 0 })),
    prisma.sheqContractorProfile.updateMany({ where: { ...scope, status: { in: ['APPROVED','CONDITIONAL'] }, approvedTo: { lt: now } }, data: { status: 'EXPIRED' } }).catch(() => ({ count: 0 })),
    prisma.sheqMeetingAction.updateMany({ where: { meeting: { is: scope }, status: { in: ['OPEN','IN_PROGRESS'] }, dueDate: { lt: now } }, data: { status: 'OVERDUE' } }).catch(() => ({ count: 0 })),
  ]);
}

// ─────────────────────────────────────────────────────────────────────────────
// SAFETY OBSERVATIONS — a leading indicator, quick-reportable by any employee
// or driver, then triaged from the SHEQ desk. Critical observations can be
// escalated into exactly one authoritative ServiceReport case.
// ─────────────────────────────────────────────────────────────────────────────
export const listObservations = asyncHandler(async (req, res) => {
  const where = await scopeWhere(req.user);
  if (req.query.status) where.status = req.query.status;
  if (req.query.type) where.type = req.query.type;
  if (req.query.severity) where.severity = req.query.severity;
  if (req.query.driverId) where.relatedDriverId = req.query.driverId;
  if (req.query.vehicleId) where.relatedVehicleId = req.query.vehicleId;
  const rows = await prisma.sheqSafetyObservation.findMany({ where, orderBy: [{ observedAt: 'desc' }, { createdAt: 'desc' }], take: 800 });
  res.json({ success: true, data: rows });
});

export const createObservation = asyncHandler(async (req, res) => {
  const body = { ...req.body };
  let driverContext = null;
  if (req.user.role === 'DRIVER') {
    const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null }, select: { id: true, companyId: true } });
    const driver = employee ? await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null, isActive: true } }) : null;
    if (!driver) throw ApiError.forbidden('Your login is not linked to an active driver profile');
    driverContext = { employee, driver };
    body.companyId = driver.companyId;
    body.relatedDriverId = driver.id;
    body.relatedVehicleId = body.relatedVehicleId || driver.assignedVehicleId || null;
    if (!body.relatedTripId) {
      const trip = await prisma.trip.findFirst({ where: { companyId: driver.companyId, driverId: driver.id, deletedAt: null, status: { in: ACTIVE_TRIP } }, orderBy: { updatedAt: 'desc' }, select: { id: true, vehicleId: true } });
      if (trip) { body.relatedTripId = trip.id; body.relatedVehicleId = body.relatedVehicleId || trip.vehicleId || null; }
    }
  }
  const companyId = await writeCompany(req, body);
  if (!body.type || !String(body.title || '').trim() || !String(body.description || '').trim()) throw ApiError.badRequest('type, title and description are required');
  const row = await prisma.sheqSafetyObservation.create({ data: {
    observationNumber: await nextNumber('sheqSafetyObservation','observationNumber','OBS'), companyId,
    type: body.type, status: body.assignedToId ? 'ASSIGNED' : 'OPEN', severity: body.severity || 'MINOR', title: body.title.trim(), description: body.description.trim(),
    siteId: body.siteId || null, departmentId: body.departmentId || null, location: body.location || null, gpsLat: dec(body.gpsLat), gpsLng: dec(body.gpsLng),
    observedAt: dt(body.observedAt) || new Date(), observedById: req.user.id, assignedToId: body.assignedToId || null,
    relatedEmployeeId: driverContext?.employee?.id || body.relatedEmployeeId || null, relatedDriverId: body.relatedDriverId || null,
    relatedVehicleId: body.relatedVehicleId || null, relatedTripId: body.relatedTripId || null, immediateAction: body.immediateAction || null,
    positiveFeedback: body.positiveFeedback || null, actionRequired: Boolean(body.actionRequired), dueDate: dt(body.dueDate), photoKeys: listJson(body.photoKeys), createdById: req.user.id,
  } });
  if (row.assignedToId) await notify({ userId: row.assignedToId, type: 'SHEQ', title: `Safety observation ${row.observationNumber}`, message: row.title, link: '/sheq/observations' }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'SHEQ_OBSERVATION_CREATE', entity: 'SheqSafetyObservation', entityId: row.id, metadata: { type: row.type, severity: row.severity }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const updateObservation = asyncHandler(async (req, res) => {
  const row = await prisma.sheqSafetyObservation.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Safety observation not found');
  await guardCompany(req.user, row.companyId);
  const data = {};
  for (const k of ['status','severity','title','description','location','assignedToId','immediateAction','positiveFeedback','closureComment']) if (k in req.body) data[k] = req.body[k] || null;
  for (const k of ['actionRequired']) if (k in req.body) data[k] = Boolean(req.body[k]);
  if ('dueDate' in req.body) data.dueDate = dt(req.body.dueDate);
  if (req.body.status === 'CLOSED') {
    if (!String(req.body.closureComment || row.closureComment || '').trim()) throw ApiError.badRequest('Closure comment is required before verification');
    data.verifiedById = req.user.id; data.verifiedAt = new Date(); data.closedAt = new Date();
  }
  const updated = await prisma.sheqSafetyObservation.update({ where: { id: row.id }, data });
  if (updated.assignedToId && updated.assignedToId !== row.assignedToId) await notify({ userId: updated.assignedToId, type: 'SHEQ', title: `Safety observation ${updated.observationNumber} assigned`, message: updated.title, link: '/sheq/observations' }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'SHEQ_OBSERVATION_UPDATE', entity: 'SheqSafetyObservation', entityId: row.id, metadata: { status: updated.status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export const escalateObservation = asyncHandler(async (req, res) => {
  const observation = await prisma.sheqSafetyObservation.findUnique({ where: { id: req.params.id } });
  if (!observation) throw ApiError.notFound('Safety observation not found');
  await guardCompany(req.user, observation.companyId);
  if (observation.relatedReportId) {
    const existing = await prisma.serviceReport.findUnique({ where: { id: observation.relatedReportId } }).catch(() => null);
    return res.json({ success: true, data: { observation, report: existing, reused: true } });
  }
  const reportNumber = await nextNumber('serviceReport','reportNumber','SHEQ');
  const report = await prisma.serviceReport.create({ data: {
    reportNumber, companyId: observation.companyId, serviceArea: 'SAFETY', responsibleArea: 'SAFETY',
    categoryCode: observation.type === 'NEAR_MISS' ? 'NEAR_MISS' : 'SAFETY_OBSERVATION', categoryLabel: observation.type.replaceAll('_',' '),
    location: observation.location, reporterId: observation.observedById, assignedToId: observation.assignedToId,
    severity: observation.severity, urgency: ['SERIOUS','CRITICAL'].includes(observation.severity) ? 'HIGH' : 'MEDIUM', status: 'SUBMITTED',
    description: `${observation.title}\n\n${observation.description}`, immediateAction: observation.immediateAction,
    relatedEmployeeId: observation.relatedEmployeeId, relatedDriverId: observation.relatedDriverId, relatedVehicleId: observation.relatedVehicleId,
    relatedTripId: observation.relatedTripId, relatedIncidentId: observation.id, relatedIncidentType: 'SHEQ_OBSERVATION',
    sheqLinked: true, sheqLinkedAt: new Date(), sheqLinkReason: 'Escalated from SHEQ safety observation', createdById: req.user.id,
  } });
  await syncDispatchHold(report.id, req.user.id);
  const updated = await prisma.sheqSafetyObservation.update({ where: { id: observation.id }, data: { relatedReportId: report.id, status: observation.status === 'OPEN' ? 'ASSIGNED' : observation.status } });
  await logActivity({ userId: req.user.id, action: 'SHEQ_OBSERVATION_ESCALATE', entity: 'ServiceReport', entityId: report.id, metadata: { observationId: observation.id }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { observation: updated, report, reused: false } });
});

// ─────────────────────────────────────────────────────────────────────────────
// HIRA / JSA + RISK HEAT MAP
// ─────────────────────────────────────────────────────────────────────────────
export const riskHeatMap = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req.user);
  const [risks, jsa] = await Promise.all([
    prisma.riskAssessment.findMany({ where: { ...scope, status: { in: ['ACTIVE','UNDER_REVIEW'] } }, select: { id:true, assessmentNumber:true, title:true, likelihood:true, impact:true, initialScore:true, initialRating:true, residualLikelihood:true, residualImpact:true, residualScore:true, residualRating:true, responsibleUserId:true, targetDate:true } }),
    prisma.sheqJobSafetyAnalysis.findMany({ where: { ...scope, status: { in: ['UNDER_REVIEW','APPROVED','ACTIVE'] } }, include: { steps: true }, take: 300 }).catch(() => []),
  ]);
  const cells = []; for (let likelihood=1; likelihood<=5; likelihood++) for (let impact=1; impact<=5; impact++) cells.push({ likelihood, impact, count:0, residualCount:0 });
  const key = (l,i) => `${l}:${i}`; const map = Object.fromEntries(cells.map((c,i)=>[key(c.likelihood,c.impact),i]));
  for (const r of risks) { cells[map[key(r.likelihood,r.impact)]].count++; if (r.residualLikelihood && r.residualImpact) cells[map[key(r.residualLikelihood,r.residualImpact)]].residualCount++; }
  const top = risks.map((r)=>({ ...r, effectiveScore:r.residualScore ?? r.initialScore, effectiveRating:r.residualRating ?? r.initialRating })).sort((a,b)=>(b.effectiveScore||0)-(a.effectiveScore||0)).slice(0,12);
  const highJsaSteps = jsa.flatMap((x)=>x.steps.map((s)=>({ jsaId:x.id, jsaNumber:x.jsaNumber, title:x.title, taskStep:s.taskStep, hazard:s.hazard, score:s.residualScore ?? s.initialScore, rating:s.residualRating ?? s.initialRating }))).filter((x)=>['HIGH','EXTREME'].includes(x.rating)).sort((a,b)=>(b.score||0)-(a.score||0)).slice(0,12);
  res.json({ success:true, data:{ cells, topRisks:top, highJsaSteps, totals:{ assessments:risks.length, extreme:risks.filter((r)=>(r.residualRating ?? r.initialRating)==='EXTREME').length, high:risks.filter((r)=>(r.residualRating ?? r.initialRating)==='HIGH').length } } });
});

export const listJsa = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req.user); await expireTimeBoundRecords(scope);
  const where = { ...scope }; if (req.query.status) where.status = req.query.status;
  const rows = await prisma.sheqJobSafetyAnalysis.findMany({ where, include: { steps: { orderBy: { stepOrder: 'asc' } } }, orderBy: { createdAt: 'desc' }, take: 500 });
  res.json({ success:true, data:rows });
});

export const createJsa = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!String(req.body.title||'').trim() || !String(req.body.taskDescription||'').trim()) throw ApiError.badRequest('title and taskDescription are required');
  const raw = Array.isArray(req.body.steps) ? req.body.steps : [];
  if (!raw.length) throw ApiError.badRequest('At least one JSA task step is required');
  const steps = raw.map((s,i)=>scoreStep({ ...s, stepOrder:s.stepOrder || i+1 }));
  for (const s of steps) if (!s.taskStep || !s.hazard) throw ApiError.badRequest('Every JSA step requires taskStep and hazard');
  const overall = highestRisk(steps);
  const row = await prisma.sheqJobSafetyAnalysis.create({ data: {
    jsaNumber: await nextNumber('sheqJobSafetyAnalysis','jsaNumber','JSA'), companyId, title:req.body.title.trim(), taskDescription:req.body.taskDescription.trim(),
    status:'DRAFT', siteId:req.body.siteId||null, departmentId:req.body.departmentId||null, location:req.body.location||null,
    relatedVehicleId:req.body.relatedVehicleId||null, relatedTripId:req.body.relatedTripId||null, preparedById:req.body.preparedById||req.user.id,
    validFrom:dt(req.body.validFrom), validTo:dt(req.body.validTo), ppeRequired:listJson(req.body.ppeRequired), permitsRequired:listJson(req.body.permitsRequired), emergencyControls:req.body.emergencyControls||null,
    ...overall, notes:req.body.notes||null, createdById:req.user.id, steps:{ create:steps },
  }, include:{ steps:{ orderBy:{ stepOrder:'asc' } } } });
  await logActivity({ userId:req.user.id, action:'SHEQ_JSA_CREATE', entity:'SheqJobSafetyAnalysis', entityId:row.id, metadata:{ overallInitialScore:row.overallInitialScore }, ipAddress:req.ip });
  res.status(201).json({ success:true, data:row });
});

const JSA_TRANSITIONS = {
  DRAFT:['UNDER_REVIEW','CLOSED'], UNDER_REVIEW:['APPROVED','DRAFT','CLOSED'], APPROVED:['ACTIVE','CLOSED'], ACTIVE:['CLOSED'], EXPIRED:['UNDER_REVIEW','CLOSED'], CLOSED:[],
};
export const transitionJsa = asyncHandler(async (req, res) => {
  const row = await prisma.sheqJobSafetyAnalysis.findUnique({ where:{ id:req.params.id }, include:{ steps:true } });
  if (!row) throw ApiError.notFound('JSA not found'); await guardCompany(req.user,row.companyId);
  const next = req.body.status; if (!next || !(JSA_TRANSITIONS[row.status]||[]).includes(next)) throw ApiError.badRequest(`Cannot move JSA from ${row.status} to ${next || 'blank'}`);
  const data={ status:next };
  if (next==='APPROVED') {
    if (!row.steps.length) throw ApiError.badRequest('JSA has no task steps');
    if (row.preparedById && row.preparedById === req.user.id) throw ApiError.badRequest('The JSA preparer cannot approve the same JSA; independent review is required');
    data.reviewedById=req.user.id; data.reviewedAt=new Date(); data.approvedById=req.user.id; data.approvedAt=new Date();
  }
  if (next==='ACTIVE') { if (!row.approvedAt) throw ApiError.badRequest('JSA must be approved before activation'); if (row.validTo && new Date(row.validTo)<new Date()) throw ApiError.badRequest('JSA validity has expired'); }
  const updated=await prisma.sheqJobSafetyAnalysis.update({ where:{id:row.id}, data, include:{steps:{orderBy:{stepOrder:'asc'}}} });
  await logActivity({ userId:req.user.id, action:'SHEQ_JSA_TRANSITION', entity:'SheqJobSafetyAnalysis', entityId:row.id, metadata:{from:row.status,to:next}, ipAddress:req.ip });
  res.json({success:true,data:updated});
});

// ─────────────────────────────────────────────────────────────────────────────
// PERMIT TO WORK (PTW) — controlled sign-offs and lifecycle.
// ─────────────────────────────────────────────────────────────────────────────
export const listPermits = asyncHandler(async (req,res)=>{
  const scope=await scopeWhere(req.user); await expireTimeBoundRecords(scope); const where={...scope}; if(req.query.status) where.status=req.query.status; if(req.query.type) where.type=req.query.type;
  const rows=await prisma.sheqPermitToWork.findMany({where,include:{signoffs:{orderBy:{signedAt:'asc'}}},orderBy:[{validFrom:'desc'},{createdAt:'desc'}],take:600}); res.json({success:true,data:rows});
});

export const createPermit = asyncHandler(async (req,res)=>{
  const companyId=await writeCompany(req); if(!req.body.type || !String(req.body.title||'').trim() || !String(req.body.jobDescription||'').trim()) throw ApiError.badRequest('type, title and jobDescription are required');
  if(req.body.jsaId){const j=await prisma.sheqJobSafetyAnalysis.findUnique({where:{id:req.body.jsaId}});if(!j||j.companyId!==companyId)throw ApiError.badRequest('Linked JSA not found in this company');if(!['APPROVED','ACTIVE'].includes(j.status))throw ApiError.badRequest('Linked JSA must be approved before permit request');}
  const row=await prisma.sheqPermitToWork.create({data:{permitNumber:await nextNumber('sheqPermitToWork','permitNumber','PTW'),companyId,type:req.body.type,status:'DRAFT',title:req.body.title.trim(),jobDescription:req.body.jobDescription.trim(),siteId:req.body.siteId||null,departmentId:req.body.departmentId||null,location:req.body.location||null,contractorId:req.body.contractorId||null,relatedVehicleId:req.body.relatedVehicleId||null,relatedTripId:req.body.relatedTripId||null,riskAssessmentId:req.body.riskAssessmentId||null,jsaId:req.body.jsaId||null,requestedById:req.body.requestedById||req.user.id,areaOwnerId:req.body.areaOwnerId||null,sheqReviewerId:req.body.sheqReviewerId||null,issuerId:req.body.issuerId||null,receiverId:req.body.receiverId||null,validFrom:dt(req.body.validFrom),validTo:dt(req.body.validTo),isolationRequired:Boolean(req.body.isolationRequired),isolationDetails:req.body.isolationDetails||null,gasTestRequired:Boolean(req.body.gasTestRequired),gasTestResult:req.body.gasTestResult||null,ppeRequirements:listJson(req.body.ppeRequirements),specialPrecautions:req.body.specialPrecautions||null,emergencyArrangements:req.body.emergencyArrangements||null,createdById:req.user.id}});
  await prisma.sheqPermitSignoff.create({data:{permitId:row.id,type:'REQUESTOR',userId:req.user.id,decision:'APPROVED',comment:'Permit request created',ipAddress:req.ip,deviceInfo:req.get('user-agent')?.slice(0,240)||null}});
  await logActivity({userId:req.user.id,action:'SHEQ_PTW_CREATE',entity:'SheqPermitToWork',entityId:row.id,metadata:{type:row.type},ipAddress:req.ip}); res.status(201).json({success:true,data:row});
});

export const signPermit = asyncHandler(async (req,res)=>{
  const permit=await prisma.sheqPermitToWork.findUnique({where:{id:req.params.id}}); if(!permit)throw ApiError.notFound('Permit not found'); await guardCompany(req.user,permit.companyId);
  const type=req.body.type, decision=String(req.body.decision||'APPROVED').toUpperCase(); if(!type)throw ApiError.badRequest('signoff type is required'); if(!['APPROVED','REJECTED'].includes(decision))throw ApiError.badRequest('decision must be APPROVED or REJECTED');
  const allowedTypes=['AREA_OWNER','SHEQ','ISSUER','RECEIVER','GAS_TEST']; if(!allowedTypes.includes(type))throw ApiError.badRequest('This sign-off type cannot be submitted manually');
  const allowedByState={AREA_OWNER:['REQUESTED','SHEQ_REVIEW'],SHEQ:['REQUESTED','SHEQ_REVIEW'],ISSUER:['APPROVED'],RECEIVER:['APPROVED'],GAS_TEST:['APPROVED']};
  if(!(allowedByState[type]||[]).includes(permit.status))throw ApiError.badRequest(`${type} sign-off is not allowed while permit status is ${permit.status}`);
  const assignedField={AREA_OWNER:'areaOwnerId',SHEQ:'sheqReviewerId',ISSUER:'issuerId',RECEIVER:'receiverId'}[type];
  if(assignedField && permit[assignedField] && permit[assignedField]!==req.user.id)throw ApiError.forbidden(`Only the assigned ${type.replaceAll('_',' ').toLowerCase()} may sign this permit`);
  if(type==='SHEQ'&&!['SHEQ_OFFICER','SHEQ_MANAGER','GENERAL_MANAGER','GCEO','SUPER_ADMIN'].includes(req.user.role))throw ApiError.forbidden('SHEQ sign-off requires an authorised SHEQ/management role');
  if(type==='SHEQ'&&permit.areaOwnerId===req.user.id)throw ApiError.badRequest('SHEQ reviewer must be different from the Area Owner');
  if(type==='AREA_OWNER'&&permit.sheqReviewerId===req.user.id)throw ApiError.badRequest('Area Owner must be different from the SHEQ reviewer');
  if(type==='RECEIVER'&&permit.issuerId===req.user.id)throw ApiError.badRequest('Work receiver must be different from the permit issuer');
  if(type==='ISSUER'&&permit.receiverId===req.user.id)throw ApiError.badRequest('Permit issuer must be different from the work receiver');
  const prior=await prisma.sheqPermitSignoff.findFirst({where:{permitId:permit.id,type}});if(prior)throw ApiError.badRequest(`${type.replaceAll('_',' ')} sign-off has already been recorded`);
  const signoff=await prisma.sheqPermitSignoff.create({data:{permitId:permit.id,type,userId:req.user.id,employeeId:req.body.employeeId||null,decision,comment:req.body.comment||null,ipAddress:req.ip,deviceInfo:req.get('user-agent')?.slice(0,240)||null}});
  const data={}; if(type==='SHEQ'&&decision==='APPROVED')data.sheqReviewerId=req.user.id;if(type==='ISSUER'&&decision==='APPROVED')data.issuerId=req.user.id;if(type==='RECEIVER'&&decision==='APPROVED')data.receiverId=req.user.id;if(type==='AREA_OWNER'&&decision==='APPROVED')data.areaOwnerId=req.user.id;
  if(decision==='REJECTED'){data.status='REJECTED';data.rejectionReason=req.body.comment||'Rejected at sign-off';}
  if(Object.keys(data).length)await prisma.sheqPermitToWork.update({where:{id:permit.id},data});
  await logActivity({userId:req.user.id,action:'SHEQ_PTW_SIGNOFF',entity:'SheqPermitToWork',entityId:permit.id,metadata:{type,decision},ipAddress:req.ip}); res.status(201).json({success:true,data:signoff});
});

const PERMIT_TRANSITIONS={DRAFT:['REQUESTED','CANCELLED'],REQUESTED:['SHEQ_REVIEW','REJECTED','CANCELLED'],SHEQ_REVIEW:['APPROVED','REJECTED','CANCELLED'],APPROVED:['ACTIVE','SUSPENDED','CANCELLED'],ACTIVE:['SUSPENDED','CLOSED'],SUSPENDED:['ACTIVE','CLOSED','CANCELLED'],EXPIRED:['CLOSED'],REJECTED:[],CLOSED:[],CANCELLED:[]};
export const transitionPermit = asyncHandler(async (req,res)=>{
  const permit=await prisma.sheqPermitToWork.findUnique({where:{id:req.params.id},include:{signoffs:true}});if(!permit)throw ApiError.notFound('Permit not found');await guardCompany(req.user,permit.companyId);const next=req.body.status;
  if(!next||!(PERMIT_TRANSITIONS[permit.status]||[]).includes(next))throw ApiError.badRequest(`Cannot move permit from ${permit.status} to ${next||'blank'}`);
  const approvedTypes=new Set(permit.signoffs.filter((s)=>s.decision===GOOD_SIGNOFF).map((s)=>s.type)); const data={status:next}; const now=new Date();
  if(next==='REQUESTED'){if(!permit.validFrom||!permit.validTo)throw ApiError.badRequest('Permit validity start and end are required before request');if(new Date(permit.validTo)<=new Date(permit.validFrom))throw ApiError.badRequest('Permit validTo must be after validFrom');}
  if(next==='APPROVED'){if(!approvedTypes.has('AREA_OWNER')||!approvedTypes.has('SHEQ'))throw ApiError.badRequest('Area Owner and SHEQ sign-offs are required before approval');}
  if(next==='ACTIVE'){if(!approvedTypes.has('ISSUER')||!approvedTypes.has('RECEIVER'))throw ApiError.badRequest('Issuer and work receiver sign-offs are required before activation');if(permit.gasTestRequired&&!approvedTypes.has('GAS_TEST'))throw ApiError.badRequest('Gas-test sign-off is required for this permit');if(permit.validTo&&new Date(permit.validTo)<now)throw ApiError.badRequest('Permit has expired');data.activatedAt=now;}
  if(next==='SUSPENDED')data.suspendedAt=now;
  if(next==='REJECTED')data.rejectionReason=req.body.reason||req.body.comment||'Rejected';
  if(next==='CLOSED'){if(!String(req.body.handbackCondition||permit.handbackCondition||'').trim())throw ApiError.badRequest('Handback/site condition is required before closeout');data.handbackCondition=req.body.handbackCondition||permit.handbackCondition;data.closedAt=now;await prisma.sheqPermitSignoff.create({data:{permitId:permit.id,type:'CLOSEOUT',userId:req.user.id,decision:'APPROVED',comment:data.handbackCondition,ipAddress:req.ip,deviceInfo:req.get('user-agent')?.slice(0,240)||null}});}
  const updated=await prisma.sheqPermitToWork.update({where:{id:permit.id},data,include:{signoffs:{orderBy:{signedAt:'asc'}}}}); await logActivity({userId:req.user.id,action:'SHEQ_PTW_TRANSITION',entity:'SheqPermitToWork',entityId:permit.id,metadata:{from:permit.status,to:next},ipAddress:req.ip}); res.json({success:true,data:updated});
});

// ─────────────────────────────────────────────────────────────────────────────
// DRIVER SAFETY COACHING — connected to Fleet driver, trip, truck and case.
// ─────────────────────────────────────────────────────────────────────────────
export const listCoaching = asyncHandler(async (req,res)=>{
  const scope=await scopeWhere(req.user);const where={...scope};if(req.query.status)where.status=req.query.status;if(req.query.driverId)where.driverId=req.query.driverId;
  const rows=await prisma.sheqDriverCoaching.findMany({where,orderBy:{createdAt:'desc'},take:700});
  const driverIds=[...new Set(rows.map((x)=>x.driverId).filter(Boolean))];const vehicleIds=[...new Set(rows.map((x)=>x.relatedVehicleId).filter(Boolean))];
  const [drivers,vehicles]=await Promise.all([driverIds.length?prisma.driverProfile.findMany({where:{id:{in:driverIds}},select:{id:true,employeeId:true,externalName:true,safetyScore:true}}):[],vehicleIds.length?prisma.vehicle.findMany({where:{id:{in:vehicleIds}},select:{id:true,registrationNumber:true}}):[]]);
  const empIds=[...new Set(drivers.map((d)=>d.employeeId).filter(Boolean))];const employees=empIds.length?await prisma.employee.findMany({where:{id:{in:empIds}},select:{id:true,firstName:true,lastName:true,employeeNo:true}}).catch(()=>[]):[];const em=Object.fromEntries(employees.map((e)=>[e.id,e]));const dm=Object.fromEntries(drivers.map((d)=>[d.id,{...d,name:d.externalName||[em[d.employeeId]?.firstName,em[d.employeeId]?.lastName].filter(Boolean).join(' ')||em[d.employeeId]?.employeeNo||'Driver'}]));const vm=Object.fromEntries(vehicles.map((v)=>[v.id,v]));
  res.json({success:true,data:rows.map((x)=>({...x,driver:dm[x.driverId]||null,vehicle:vm[x.relatedVehicleId]||null}))});
});

export const createCoaching = asyncHandler(async (req,res)=>{
  const companyId=await writeCompany(req);if(!req.body.driverId||!String(req.body.title||'').trim())throw ApiError.badRequest('driverId and title are required');const driver=await prisma.driverProfile.findUnique({where:{id:req.body.driverId}});if(!driver||driver.companyId!==companyId)throw ApiError.badRequest('Driver not found in this company');
  const row=await prisma.sheqDriverCoaching.create({data:{coachingNumber:await nextNumber('sheqDriverCoaching','coachingNumber','COACH'),companyId,driverId:driver.id,relatedTripId:req.body.relatedTripId||null,relatedVehicleId:req.body.relatedVehicleId||driver.assignedVehicleId||null,relatedReportId:req.body.relatedReportId||null,reason:req.body.reason||'OTHER',status:'ASSIGNED',severity:req.body.severity||'MODERATE',title:req.body.title.trim(),summary:req.body.summary||null,assignedById:req.user.id,coachId:req.body.coachId||req.user.id,dueDate:dt(req.body.dueDate),actionPlan:req.body.actionPlan||null,trainingCourseId:req.body.trainingCourseId||null,managementAction:req.body.managementAction||null,followUpDate:dt(req.body.followUpDate)}});
  if(row.coachId)await notify({userId:row.coachId,type:'SHEQ',title:`Driver coaching ${row.coachingNumber}`,message:row.title,link:'/sheq/driver-coaching'}).catch(()=>{});await logActivity({userId:req.user.id,action:'SHEQ_COACHING_CREATE',entity:'SheqDriverCoaching',entityId:row.id,metadata:{driverId:row.driverId,reason:row.reason},ipAddress:req.ip});res.status(201).json({success:true,data:row});
});

const COACHING_TRANSITIONS={ASSIGNED:['ACKNOWLEDGED','ESCALATED','CANCELLED'],ACKNOWLEDGED:['IN_PROGRESS','ESCALATED','CANCELLED'],IN_PROGRESS:['AWAITING_VERIFICATION','ESCALATED','CANCELLED'],AWAITING_VERIFICATION:['COMPLETED','IN_PROGRESS','ESCALATED'],ESCALATED:['IN_PROGRESS','CANCELLED'],COMPLETED:[],CANCELLED:[]};
export const updateCoaching = asyncHandler(async (req,res)=>{
  const row=await prisma.sheqDriverCoaching.findUnique({where:{id:req.params.id}});if(!row)throw ApiError.notFound('Driver coaching record not found');await guardCompany(req.user,row.companyId);
  if(req.body.status&&req.body.status!==row.status&&!(COACHING_TRANSITIONS[row.status]||[]).includes(req.body.status))throw ApiError.badRequest(`Cannot move coaching from ${row.status} to ${req.body.status}`);
  const data={};for(const k of ['status','summary','actionPlan','managementAction','driverCommitment','verificationNotes','escalationReason','coachId','trainingCourseId','trainingRequirementId'])if(k in req.body)data[k]=req.body[k]||null;for(const k of ['dueDate','sessionAt','followUpDate'])if(k in req.body)data[k]=dt(req.body[k]);
  if(req.body.status==='ACKNOWLEDGED')data.acknowledgedAt=new Date();if(req.body.status==='IN_PROGRESS'&&!row.sessionAt)data.sessionAt=new Date();if(req.body.status==='ESCALATED'){data.escalatedAt=new Date();if(!String(req.body.escalationReason||'').trim())throw ApiError.badRequest('Escalation reason is required');}
  if(req.body.status==='COMPLETED'){if(row.coachId===req.user.id)throw ApiError.badRequest('A different SHEQ user must verify coaching completion');if(!String(req.body.verificationNotes||row.verificationNotes||'').trim())throw ApiError.badRequest('Verification notes are required');data.verifiedById=req.user.id;data.verifiedAt=new Date();}
  const updated=await prisma.sheqDriverCoaching.update({where:{id:row.id},data});await logActivity({userId:req.user.id,action:'SHEQ_COACHING_UPDATE',entity:'SheqDriverCoaching',entityId:row.id,metadata:{status:updated.status},ipAddress:req.ip});res.json({success:true,data:updated});
});

// ─────────────────────────────────────────────────────────────────────────────
// SHEQ MEETINGS / COMMITTEE ACTIONS
// ─────────────────────────────────────────────────────────────────────────────
export const listMeetings = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req.user);
  await expireTimeBoundRecords(scope);
  const where = { ...scope };
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.sheqSafetyMeeting.findMany({
    where,
    include: { attendees: true, actions: { orderBy: { dueDate: 'asc' } } },
    orderBy: { scheduledFor: 'desc' },
    take: 400,
  });
  res.json({ success: true, data: rows });
});

export const createMeeting = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!req.body.type || !String(req.body.title || '').trim()) throw ApiError.badRequest('type and title are required');

  const attendees = Array.isArray(req.body.attendees) ? req.body.attendees : [];
  const rawActions = Array.isArray(req.body.actions) ? req.body.actions.filter((a) => String(a.description || '').trim()) : [];
  const actionRows = [];
  if (rawActions.length) {
    const first = await nextNumber('sheqMeetingAction', 'actionNumber', 'MTA');
    const prefix = first.slice(0, first.lastIndexOf('-') + 1);
    const startNo = parseInt(first.split('-').pop(), 10) || 1;
    rawActions.forEach((a, idx) => actionRows.push({
      actionNumber: `${prefix}${String(startNo + idx).padStart(6, '0')}`,
      description: a.description.trim(),
      responsibleUserId: a.responsibleUserId || null,
      dueDate: dt(a.dueDate),
    }));
  }

  const row = await prisma.sheqSafetyMeeting.create({
    data: {
      meetingNumber: await nextNumber('sheqSafetyMeeting', 'meetingNumber', 'MTG'),
      companyId,
      type: req.body.type,
      title: req.body.title.trim(),
      siteId: req.body.siteId || null,
      location: req.body.location || null,
      scheduledFor: dt(req.body.scheduledFor),
      chairId: req.body.chairId || req.user.id,
      secretaryId: req.body.secretaryId || null,
      agenda: req.body.agenda || null,
      nextMeetingAt: dt(req.body.nextMeetingAt),
      createdById: req.user.id,
      attendees: {
        create: attendees.map((a) => ({
          userId: a.userId || null,
          employeeId: a.employeeId || null,
          driverId: a.driverId || null,
          attendeeName: a.attendeeName || null,
          present: a.present !== false,
          confirmedAt: a.confirmedAt ? dt(a.confirmedAt) : null,
        })),
      },
      actions: { create: actionRows },
    },
    include: { attendees: true, actions: true },
  });

  for (const a of row.actions) {
    if (a.responsibleUserId) {
      await notify({
        userId: a.responsibleUserId,
        type: 'SHEQ',
        title: `Meeting action ${a.actionNumber}`,
        message: a.description,
        link: '/sheq/governance',
      }).catch(() => {});
    }
  }
  await logActivity({ userId: req.user.id, action: 'SHEQ_MEETING_CREATE', entity: 'SheqSafetyMeeting', entityId: row.id, metadata: { type: row.type }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const completeMeeting = asyncHandler(async (req, res) => {
  const row = await prisma.sheqSafetyMeeting.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('SHEQ meeting not found');
  await guardCompany(req.user, row.companyId);
  if (!String(req.body.minutes || '').trim()) throw ApiError.badRequest('Meeting minutes are required');
  const updated = await prisma.sheqSafetyMeeting.update({
    where: { id: row.id },
    data: {
      status: 'COMPLETED',
      conductedAt: dt(req.body.conductedAt) || new Date(),
      minutes: req.body.minutes.trim(),
      nextMeetingAt: dt(req.body.nextMeetingAt),
    },
  });
  await logActivity({ userId: req.user.id, action: 'SHEQ_MEETING_COMPLETE', entity: 'SheqSafetyMeeting', entityId: row.id, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

const MEETING_ACTION_TRANSITIONS={OPEN:['IN_PROGRESS','COMPLETED','CANCELLED'],IN_PROGRESS:['COMPLETED','CANCELLED'],OVERDUE:['IN_PROGRESS','COMPLETED','CANCELLED'],COMPLETED:['VERIFIED','IN_PROGRESS'],VERIFIED:[],CANCELLED:[]};

export const updateMeetingAction = asyncHandler(async (req, res) => {
  const action = await prisma.sheqMeetingAction.findUnique({ where: { id: req.params.id }, include: { meeting: true } });
  if (!action) throw ApiError.notFound('Meeting action not found');
  await guardCompany(req.user, action.meeting.companyId);
  if (req.body.status && req.body.status !== action.status && !(MEETING_ACTION_TRANSITIONS[action.status] || []).includes(req.body.status)) throw ApiError.badRequest(`Cannot move meeting action from ${action.status} to ${req.body.status}`);
  const data = {};
  for (const k of ['status', 'completionComment', 'evidenceKey', 'correctiveActionId', 'responsibleUserId']) {
    if (k in req.body) data[k] = req.body[k] || null;
  }
  if ('dueDate' in req.body) data.dueDate = dt(req.body.dueDate);
  if (req.body.status === 'COMPLETED') { if (!String(req.body.completionComment || action.completionComment || '').trim()) throw ApiError.badRequest('Completion comment is required'); data.completedById = req.user.id; data.completedAt = new Date(); }
  if (req.body.status === 'VERIFIED') { if (action.completedById && action.completedById === req.user.id) throw ApiError.badRequest('A different user must verify the completed meeting action'); data.verifiedById = req.user.id; data.verifiedAt = new Date(); }
  const updated = await prisma.sheqMeetingAction.update({ where: { id: action.id }, data });
  await logActivity({ userId: req.user.id, action: 'SHEQ_MEETING_ACTION_UPDATE', entity: 'SheqMeetingAction', entityId: action.id, metadata: { status: updated.status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// ─────────────────────────────────────────────────────────────────────────────
// CONTRACTOR SHEQ PREQUALIFICATION / ASSURANCE
// ─────────────────────────────────────────────────────────────────────────────
export const listContractors = asyncHandler(async (req,res)=>{const scope=await scopeWhere(req.user);await expireTimeBoundRecords(scope);const where={...scope};if(req.query.status)where.status=req.query.status;const rows=await prisma.sheqContractorProfile.findMany({where,include:{documents:{orderBy:{expiryDate:'asc'}}},orderBy:{name:'asc'},take:500});const now=new Date();res.json({success:true,data:rows.map((x)=>({...x,documentAttention:x.documents.filter((d)=>d.expiryDate&&new Date(d.expiryDate)<now).length}))});});
export const createContractor = asyncHandler(async (req,res)=>{const companyId=await writeCompany(req);if(!String(req.body.name||'').trim())throw ApiError.badRequest('Contractor name is required');const row=await prisma.sheqContractorProfile.create({data:{contractorCode:await nextNumber('sheqContractorProfile','contractorCode','CTR'),companyId,name:req.body.name.trim(),registrationNo:req.body.registrationNo||null,contactPerson:req.body.contactPerson||null,phone:req.body.phone||null,email:req.body.email||null,scopeOfWork:req.body.scopeOfWork||null,status:'PENDING_REVIEW',riskLevel:req.body.riskLevel||'MEDIUM',sheqScore:req.body.sheqScore==null?null:Number(req.body.sheqScore),inductionRequired:req.body.inductionRequired!==false,approvedFrom:dt(req.body.approvedFrom),approvedTo:dt(req.body.approvedTo),insuranceExpiry:dt(req.body.insuranceExpiry),workersCompExpiry:dt(req.body.workersCompExpiry),licenceExpiry:dt(req.body.licenceExpiry),lastReviewAt:dt(req.body.lastReviewAt),nextReviewAt:dt(req.body.nextReviewAt),approvedById:null,createdById:req.user.id}});await logActivity({userId:req.user.id,action:'SHEQ_CONTRACTOR_CREATE',entity:'SheqContractorProfile',entityId:row.id,metadata:{riskLevel:row.riskLevel},ipAddress:req.ip});res.status(201).json({success:true,data:row});});
export const updateContractor = asyncHandler(async (req,res)=>{const row=await prisma.sheqContractorProfile.findUnique({where:{id:req.params.id}});if(!row)throw ApiError.notFound('Contractor not found');await guardCompany(req.user,row.companyId);const data={};for(const k of ['name','registrationNo','contactPerson','phone','email','scopeOfWork','status','riskLevel','suspendedReason'])if(k in req.body)data[k]=req.body[k]||null;if('sheqScore'in req.body)data.sheqScore=req.body.sheqScore==null?null:Number(req.body.sheqScore);for(const k of ['approvedFrom','approvedTo','insuranceExpiry','workersCompExpiry','licenceExpiry','lastReviewAt','nextReviewAt'])if(k in req.body)data[k]=dt(req.body[k]);if(['APPROVED','CONDITIONAL'].includes(req.body.status)){data.approvedById=req.user.id;data.lastReviewAt=new Date();}if(req.body.status==='SUSPENDED'&&!String(req.body.suspendedReason||'').trim())throw ApiError.badRequest('Suspension reason is required');const updated=await prisma.sheqContractorProfile.update({where:{id:row.id},data});await logActivity({userId:req.user.id,action:'SHEQ_CONTRACTOR_UPDATE',entity:'SheqContractorProfile',entityId:row.id,metadata:{status:updated.status},ipAddress:req.ip});res.json({success:true,data:updated});});
export const addContractorDocument = asyncHandler(async (req,res)=>{const contractor=await prisma.sheqContractorProfile.findUnique({where:{id:req.params.id}});if(!contractor)throw ApiError.notFound('Contractor not found');await guardCompany(req.user,contractor.companyId);if(!String(req.body.documentType||'').trim())throw ApiError.badRequest('documentType is required');const row=await prisma.sheqContractorDocument.create({data:{contractorId:contractor.id,documentType:req.body.documentType.trim(),documentNumber:req.body.documentNumber||null,issueDate:dt(req.body.issueDate),expiryDate:dt(req.body.expiryDate),status:req.body.status||'PENDING',fileKey:req.body.fileKey||null,verifiedById:req.body.status==='VERIFIED'?req.user.id:null,verifiedAt:req.body.status==='VERIFIED'?new Date():null}});await logActivity({userId:req.user.id,action:'SHEQ_CONTRACTOR_DOC',entity:'SheqContractorDocument',entityId:row.id,metadata:{contractorId:contractor.id,documentType:row.documentType},ipAddress:req.ip});res.status(201).json({success:true,data:row});});

// ─────────────────────────────────────────────────────────────────────────────
// EMERGENCY DRILL EVALUATION — enriches the existing EmergencyDrill register.
// ─────────────────────────────────────────────────────────────────────────────
export const listDrillEvaluations = asyncHandler(async (req,res)=>{const scope=await scopeWhere(req.user);const drills=await prisma.emergencyDrill.findMany({where:scope,orderBy:[{conductedAt:'desc'},{scheduledFor:'desc'}],take:300});const ids=drills.map((d)=>d.id);const evals=ids.length?await prisma.sheqDrillEvaluation.findMany({where:{drillId:{in:ids}}}):[];const em=Object.fromEntries(evals.map((e)=>[e.drillId,e]));res.json({success:true,data:drills.map((d)=>({...d,evaluation:em[d.id]||null}))});});
export const evaluateDrill = asyncHandler(async (req,res)=>{const drill=await prisma.emergencyDrill.findUnique({where:{id:req.params.id}});if(!drill)throw ApiError.notFound('Emergency drill not found');await guardCompany(req.user,drill.companyId);let responseMinutes=req.body.responseMinutes==null?null:Number(req.body.responseMinutes);const alarm=dt(req.body.alarmRaisedAt),muster=dt(req.body.musterCompletedAt);if(responseMinutes==null&&alarm&&muster)responseMinutes=Math.max(0,Math.round((muster-alarm)/60000));const row=await prisma.sheqDrillEvaluation.upsert({where:{drillId:drill.id},create:{drillId:drill.id,companyId:drill.companyId,scenario:req.body.scenario||null,objective:req.body.objective||null,alarmRaisedAt:alarm,evacuationStartedAt:dt(req.body.evacuationStartedAt),musterCompletedAt:muster,responseMinutes,headcountExpected:req.body.headcountExpected==null?null:Number(req.body.headcountExpected),headcountActual:req.body.headcountActual==null?null:Number(req.body.headcountActual),equipmentWorked:req.body.equipmentWorked==null?null:Boolean(req.body.equipmentWorked),communicationEffective:req.body.communicationEffective==null?null:Boolean(req.body.communicationEffective),rating:req.body.rating||'FAIR',strengths:req.body.strengths||null,gaps:req.body.gaps||null,lessonsLearned:req.body.lessonsLearned||null,followUpRequired:Boolean(req.body.followUpRequired),correctiveActionId:req.body.correctiveActionId||null,evaluatedById:req.user.id},update:{scenario:req.body.scenario||null,objective:req.body.objective||null,alarmRaisedAt:alarm,evacuationStartedAt:dt(req.body.evacuationStartedAt),musterCompletedAt:muster,responseMinutes,headcountExpected:req.body.headcountExpected==null?null:Number(req.body.headcountExpected),headcountActual:req.body.headcountActual==null?null:Number(req.body.headcountActual),equipmentWorked:req.body.equipmentWorked==null?null:Boolean(req.body.equipmentWorked),communicationEffective:req.body.communicationEffective==null?null:Boolean(req.body.communicationEffective),rating:req.body.rating||'FAIR',strengths:req.body.strengths||null,gaps:req.body.gaps||null,lessonsLearned:req.body.lessonsLearned||null,followUpRequired:Boolean(req.body.followUpRequired),correctiveActionId:req.body.correctiveActionId||null,evaluatedById:req.user.id}});await prisma.emergencyDrill.update({where:{id:drill.id},data:{conductedAt:drill.conductedAt||new Date(),findings:req.body.gaps||drill.findings,attendeeCount:req.body.headcountActual==null?drill.attendeeCount:Number(req.body.headcountActual)}});await logActivity({userId:req.user.id,action:'SHEQ_DRILL_EVALUATE',entity:'SheqDrillEvaluation',entityId:row.id,metadata:{rating:row.rating},ipAddress:req.ip});res.json({success:true,data:row});});
export const approveDrillEvaluation = asyncHandler(async (req,res)=>{const row=await prisma.sheqDrillEvaluation.findUnique({where:{id:req.params.id}});if(!row)throw ApiError.notFound('Drill evaluation not found');await guardCompany(req.user,row.companyId);const updated=await prisma.sheqDrillEvaluation.update({where:{id:row.id},data:{approvedById:req.user.id,approvedAt:new Date()}});res.json({success:true,data:updated});});

// ─────────────────────────────────────────────────────────────────────────────
// V17 CONTROL SUMMARY — leading indicators for dashboard and management.
// ─────────────────────────────────────────────────────────────────────────────
export const controlSummary = asyncHandler(async (req,res)=>{
  const scope=await scopeWhere(req.user);await expireTimeBoundRecords(scope);const now=new Date();const week=new Date(Date.now()+7*864e5);
  const [observations,positive,unsafeOpen,permitsActive,permitsExpiring,jsaHigh,coachingOpen,coachingOverdue,contractorAttention,meetingActionsOverdue,drillsPoor,meetingsPlanned]=await Promise.all([
    prisma.sheqSafetyObservation.count({where:scope}),prisma.sheqSafetyObservation.count({where:{...scope,type:{in:['SAFE_ACT','POSITIVE_PRACTICE']}}}),prisma.sheqSafetyObservation.count({where:{...scope,type:{in:['UNSAFE_ACT','UNSAFE_CONDITION','NEAR_MISS']},status:{in:OPEN_OBSERVATION}}}),
    prisma.sheqPermitToWork.count({where:{...scope,status:'ACTIVE'}}),prisma.sheqPermitToWork.count({where:{...scope,status:{in:ACTIVE_PERMIT},validTo:{gte:now,lte:week}}}),
    prisma.sheqJobSafetyAnalysis.count({where:{...scope,status:{in:['UNDER_REVIEW','APPROVED','ACTIVE']},OR:[{overallResidualRating:{in:['HIGH','EXTREME']}},{overallResidualRating:null,overallInitialRating:{in:['HIGH','EXTREME']}}]}}),
    prisma.sheqDriverCoaching.count({where:{...scope,status:{in:OPEN_COACHING}}}),prisma.sheqDriverCoaching.count({where:{...scope,status:{in:OPEN_COACHING},dueDate:{lt:now}}}),
    prisma.sheqContractorProfile.count({where:{...scope,OR:[{status:{in:['SUSPENDED','EXPIRED','REJECTED']}},{riskLevel:{in:['HIGH','CRITICAL']},status:{not:'APPROVED'}}]}}),
    prisma.sheqMeetingAction.count({where:{meeting:{is:scope},status:{in:OPEN_MEETING_ACTION},dueDate:{lt:now}}}),prisma.sheqDrillEvaluation.count({where:{...scope,rating:{in:['POOR','CRITICAL']}}}),prisma.sheqSafetyMeeting.count({where:{...scope,status:'PLANNED'}}),
  ]);
  res.json({success:true,data:{observations,positiveObservations:positive,unsafeObservationsOpen:unsafeOpen,activePermits:permitsActive,permitsExpiring7Days:permitsExpiring,highRiskJsa:jsaHigh,coachingOpen,coachingOverdue,contractorAttention,meetingActionsOverdue,drillsPoor,meetingsPlanned}});
});

export default {
  listObservations,createObservation,updateObservation,escalateObservation,
  riskHeatMap,listJsa,createJsa,transitionJsa,
  listPermits,createPermit,signPermit,transitionPermit,
  listCoaching,createCoaching,updateCoaching,
  listMeetings,createMeeting,completeMeeting,updateMeetingAction,
  listContractors,createContractor,updateContractor,addContractorDocument,
  listDrillEvaluations,evaluateDrill,approveDrillEvaluation,controlSummary,
};
