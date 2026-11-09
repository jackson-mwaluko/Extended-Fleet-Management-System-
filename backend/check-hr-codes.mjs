import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
const withCode = await prisma.driverProfile.count({ where: { hrEmployeeCode: { not: null }, isActive: true, deletedAt: null } });
const without = await prisma.driverProfile.count({ where: { hrEmployeeCode: null, isActive: true, deletedAt: null } });
console.log(`With hrEmployeeCode: ${withCode}`);
console.log(`Without hrEmployeeCode: ${without}`);
await prisma.$disconnect();
