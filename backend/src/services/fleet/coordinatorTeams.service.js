/*
 * Coordinator teams: two or more Transport Coordinators who share their trucks.
 * Every member sees and runs every member's trucks and drivers; each truck keeps
 * its own TC. Set up by Transport / Operations Managers (and Super Admin).
 * A TC is in one team at most. The sharing itself lives in
 * responsibility.service.js (activeTemporaryAssignmentsForCoordinator and the
 * can-see / can-operate checks).
 */
import { z } from 'zod';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

export const TEAM_MANAGER_ROLES = ['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'];

const nameOf = (e) => [e?.firstName, e?.lastName].filter(Boolean).join(' ') || e?.employeeNo || 'Coordinator';

/** The company's Transport Coordinators (their employee records). */
export async function companyCoordinators(companyId) {
  return prisma.employee.findMany({
    where: { companyId, deletedAt: null, isActive: true, user: { is: { role: 'TRANSPORT_COORDINATOR', isActive: true } } },
    select: { id: true, firstName: true, lastName: true, employeeNo: true },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
  });
}

/** Teams with their members, each member's own truck count, and the team total. */
export async function listTeams(companyId) {
  const teams = await prisma.coordinatorTeam.findMany({ where: { companyId }, include: { members: true }, orderBy: { name: 'asc' } });
  const ids = [...new Set(teams.flatMap((t) => t.members.map((m) => m.employeeId)))];
  const [people, trucks] = await Promise.all([
    ids.length ? prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, employeeNo: true } }) : [],
    ids.length ? prisma.vehicle.groupBy({ by: ['assignedCoordinatorId'], where: { companyId, assignedCoordinatorId: { in: ids }, deletedAt: null }, _count: { _all: true } }) : [],
  ]);
  const person = new Map(people.map((p) => [p.id, p]));
  const count = new Map(trucks.map((t) => [t.assignedCoordinatorId, t._count._all]));
  return teams.map((t) => {
    const members = t.members.map((m) => ({ employeeId: m.employeeId, name: nameOf(person.get(m.employeeId)), trucks: count.get(m.employeeId) || 0 }));
    return { id: t.id, name: t.name, isActive: t.isActive, createdAt: t.createdAt, members, trucks: members.reduce((n, m) => n + m.trucks, 0) };
  });
}

/** For a coordinator's Desk: their team and team-mates, or null. */
export async function coordinatorTeamSummary(employeeId) {
  if (!employeeId || !prisma.coordinatorTeamMember?.findUnique) return null;
  const me = await prisma.coordinatorTeamMember.findUnique({ where: { employeeId }, include: { team: { include: { members: true } } } }).catch(() => null);
  if (!me || !me.team?.isActive) return null;
  const mateIds = me.team.members.map((m) => m.employeeId).filter((id) => id !== employeeId);
  const mates = mateIds.length ? await prisma.employee.findMany({ where: { id: { in: mateIds } }, select: { id: true, firstName: true, lastName: true, employeeNo: true } }) : [];
  return { id: me.team.id, name: me.team.name, mates: mates.map((m) => ({ employeeId: m.id, name: nameOf(m) })) };
}

export const teamSchema = z.object({
  name: z.string().trim().min(2, 'Give the team a name').max(80),
  memberIds: z.array(z.string().min(1)).min(2, 'A team needs at least two coordinators').max(20),
  isActive: z.boolean().optional(),
});

/** Members must be this company's coordinators and not already in another team. */
async function checkMembers(companyId, memberIds, teamId = null) {
  const unique = [...new Set(memberIds)];
  if (unique.length < 2) throw ApiError.badRequest('A team needs at least two coordinators');
  const valid = new Set((await companyCoordinators(companyId)).map((c) => c.id));
  const bad = unique.filter((id) => !valid.has(id));
  if (bad.length) throw ApiError.badRequest('Only this company\'s Transport Coordinators can be in a team');
  const elsewhere = await prisma.coordinatorTeamMember.findMany({
    where: { employeeId: { in: unique }, ...(teamId ? { teamId: { not: teamId } } : {}) },
    include: { team: { select: { name: true } } },
  });
  if (elsewhere.length) {
    const people = await prisma.employee.findMany({ where: { id: { in: elsewhere.map((e) => e.employeeId) } }, select: { id: true, firstName: true, lastName: true, employeeNo: true } });
    const names = elsewhere.map((e) => `${nameOf(people.find((p) => p.id === e.employeeId))} (${e.team.name})`);
    throw ApiError.badRequest(`Already in another team: ${names.join(', ')}. A coordinator can be in one team only; take them out of that team first.`);
  }
  return unique;
}

export async function createTeam(companyId, body, userId) {
  const p = teamSchema.parse(body);
  const ids = await checkMembers(companyId, p.memberIds);
  return prisma.coordinatorTeam.create({
    data: { companyId, name: p.name, createdById: userId, members: { create: ids.map((employeeId) => ({ employeeId, addedById: userId })) } },
  });
}

export async function updateTeam(team, body, userId) {
  const p = teamSchema.partial().parse(body);
  const ids = p.memberIds ? await checkMembers(team.companyId, p.memberIds, team.id) : null;
  return prisma.$transaction(async (tx) => {
    if (ids) {
      await tx.coordinatorTeamMember.deleteMany({ where: { teamId: team.id } });
      await tx.coordinatorTeamMember.createMany({ data: ids.map((employeeId) => ({ teamId: team.id, employeeId, addedById: userId })) });
    }
    return tx.coordinatorTeam.update({ where: { id: team.id }, data: { ...(p.name ? { name: p.name } : {}), ...(p.isActive !== undefined ? { isActive: p.isActive } : {}) } });
  });
}
