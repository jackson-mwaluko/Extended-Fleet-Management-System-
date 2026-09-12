import prisma from '../src/config/prisma.js';
import { CATEGORY_CATALOGUE } from '../src/config/sheqCategories.js';

// Seeds the GLOBAL default category catalogue (companyId = null). Companies can
// then override/extend per-company via the ReportCategory table. Idempotent.
async function seed() {
  let created = 0;
  for (const c of CATEGORY_CATALOGUE) {
    const existing = await prisma.reportCategory.findFirst({ where: { serviceArea: c.serviceArea, code: c.code, companyId: null } });
    if (existing) {
      await prisma.reportCategory.update({ where: { id: existing.id }, data: { labelEn: c.labelEn, labelSw: c.labelSw, responsibleArea: c.responsibleArea, supportingAreas: c.supportingAreas, driverVisible: c.driverVisible, workshopPending: c.workshopPending } });
    } else {
      await prisma.reportCategory.create({ data: { serviceArea: c.serviceArea, code: c.code, labelEn: c.labelEn, labelSw: c.labelSw, companyId: null, responsibleArea: c.responsibleArea, supportingAreas: c.supportingAreas, driverVisible: c.driverVisible, workshopPending: c.workshopPending, sortOrder: c.sortOrder || 0 } });
      created++;
    }
  }
  console.log(`SHEQ categories seeded: ${created} new, ${CATEGORY_CATALOGUE.length} total in catalogue.`);
}

seed().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
