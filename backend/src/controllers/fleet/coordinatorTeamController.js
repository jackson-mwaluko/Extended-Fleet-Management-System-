/*
 * Coordinator teams (Fleet → TC Teams):
 *   GET    /fleet/coordinator-teams        teams, members, truck counts, and the coordinators to pick from
 *   POST   /fleet/coordinator-teams        { name, memberIds }     (2 or more TCs)
 *   PATCH  /fleet/coordinator-teams/:id    { name?, memberIds?, isActive? }
 *   DELETE /fleet/coordinator-teams/:id    the team ends; every TC keeps their own trucks
 *   GET    /fleet/coordinator-teams/mine   a coordinator's own team
 * Managed by Transport / Operations Managers and Super Admin.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { resolveFleetCompanyId } from '../../utils/fleetCompany.js';
import { canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { coordinatorEmployeeForUser } from '../../services/fleet/responsibility.service.js';
import { TEAM_MANAGER_ROLES, companyCoordinators, listTeams, createTeam, updateTeam, coordinatorTeamSummary } from '../../services/fleet/coordinatorTeams.service.js';

function assertManager(req) {
  if (!TEAM_MANAGER_ROLES.includes(String(req.user?.role || '').toUpperCase())) throw ApiError.forbidden('Coordinator teams are set up by Transport and Operations Managers');
}

async function teamFor(req) {
  const team = await prisma.coordinatorTeam.findUnique({ where: { id: req.params.id } });
  if (!team) throw ApiError.notFound('Team not found');
  if (!(await canAccessFleetCompany(req.user, team.companyId))) throw ApiError.forbidden('No Fleet access to this company');
  return team;
}

export const getTeams = asyncHandler(async (req, res) => {
  assertManager(req);
  const companyId = await resolveFleetCompanyId(req);
  const [teams, coordinators] = await Promise.all([listTeams(companyId), companyCoordinators(companyId)]);
  res.json({ success: true, data: { teams, coordinators: coordinators.map((c) => ({ employeeId: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(' ') || c.employeeNo })) } });
});

export const postTeam = asyncHandler(async (req, res) => {
  assertManager(req);
  const companyId = await resolveFleetCompanyId(req);
  const team = await createTeam(companyId, req.body, req.user.id);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'CoordinatorTeam', entityId: team.id, metadata: { name: team.name, members: req.body.memberIds }, ipAddress: req.ip }).catch(() => {});
  res.status(201).json({ success: true, data: team });
});

export const patchTeam = asyncHandler(async (req, res) => {
  assertManager(req);
  const team = await teamFor(req);
  const updated = await updateTeam(team, req.body, req.user.id);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'CoordinatorTeam', entityId: team.id, metadata: req.body, ipAddress: req.ip }).catch(() => {});
  res.json({ success: true, data: updated });
});

export const deleteTeam = asyncHandler(async (req, res) => {
  assertManager(req);
  const team = await teamFor(req);
  await prisma.coordinatorTeam.delete({ where: { id: team.id } });
  await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'CoordinatorTeam', entityId: team.id, metadata: { name: team.name }, ipAddress: req.ip }).catch(() => {});
  res.json({ success: true });
});

export const myTeam = asyncHandler(async (req, res) => {
  const employee = await coordinatorEmployeeForUser(req.user.id);
  res.json({ success: true, data: employee ? await coordinatorTeamSummary(employee.id) : null });
});
