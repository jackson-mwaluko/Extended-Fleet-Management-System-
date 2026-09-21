import prisma from '../../config/prisma.js';

/** Generate the next unique employee number, e.g. EMP-00042. */
export async function nextEmployeeNo() {
  const count = await prisma.employee.count();
  return `EMP-${String(count + 1).padStart(5, '0')}`;
}

export default { nextEmployeeNo };
