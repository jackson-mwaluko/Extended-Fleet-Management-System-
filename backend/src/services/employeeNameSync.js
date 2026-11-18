/*
 * A person's name lives on their login (User) and on their employee record
 * (Employee), which Fleet shows — TC lists, the Transport Desk, drivers,
 * capacity. When the name is changed on the login (Users & Roles, or My
 * Profile), the employee record follows, so every screen shows the same name.
 */
import prisma from '../config/prisma.js';

export async function syncEmployeeName(userId, { firstName, lastName } = {}) {
  const data = {};
  if (typeof firstName === 'string' && firstName.trim()) data.firstName = firstName.trim();
  if (typeof lastName === 'string' && lastName.trim()) data.lastName = lastName.trim();
  if (!userId || !Object.keys(data).length) return 0;
  const { count } = await prisma.employee.updateMany({ where: { userId, deletedAt: null }, data }).catch(() => ({ count: 0 }));
  return count;
}
