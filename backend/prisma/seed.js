import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const hash = (p) => bcrypt.hashSync(p, 12);

async function main() {
  console.log('Seeding super admin...');

  // ── Super Admin user ─────────────────────────────────────
  await prisma.user.upsert({
    where: { email: 'superadmin@fleetops.africa' },
    update: {},
    create: {
      email: 'superadmin@fleetops.africa',
      firstName: 'Super',
      lastName: 'Admin',
      role: 'SUPER_ADMIN',
      jobTitle: 'System Owner',
      passwordHash: hash('12345678'),
    },
  });

  console.log('Seed complete.');
  console.log('Login: superadmin@fleetops.africa');
  console.log('Password: 12345678');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });