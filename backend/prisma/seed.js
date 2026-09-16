import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const hash = (p) => bcrypt.hashSync(p, 12);

async function main() {
  console.log('Seeding super admin...');

  // ── Super Admin user ─────────────────────────────────────
  await prisma.user.upsert({
    where: { email: 'superadmin@ioms.local' },
    update: {},
    create: {
      email: 'superadmin@ioms.local',
      firstName: 'Sam',
      lastName: 'Root',
      role: 'SUPER_ADMIN',
      jobTitle: 'System Owner',
      passwordHash: hash('Password123!'),
    },
  });

  console.log('Seed complete.');
  console.log('Login: superadmin@ioms.local');
  console.log('Password: Password123!');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });