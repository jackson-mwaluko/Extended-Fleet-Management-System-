/**
 * IOMS V31 — centralized database seeder.
 *
 * `npm run seed` now executes every maintained seed in dependency-safe order.
 * Each child seed remains independently runnable for targeted development.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));

const steps = [
  ['Base platform', 'seed.js'],
  ['Dynamic RBAC', 'rbac-seed.js'],
  ['Payroll', 'seed-payroll.js'],
  ['Attendance', 'seed-attendance.js'],
  ['Salary advances & loans', 'seed-advance.js'],
  ['Treasury & finance approvals', 'seed-treasury.js'],
  ['Fleet foundation', 'seed-fleet.js'],
  ['Fleet operations data on the 3 main companies', 'seed-fleet-demo.js'],
  ['Compliance registers, dispatch readiness & trip closeout', 'seed-fleet-compliance.js'],
  ['SHEQ category catalogue', 'sheq-seed.js'],
  ['SHEQ operational V15', 'seed-sheq-v15.js'],
  ['SHEQ deep operations V16', 'seed-sheq-v16.js'],
  ['SHEQ final controls V17', 'seed-sheq-v17.js'],
  ['Final RBAC sync for all seeded users', 'rbac-seed.js'],
];

console.log('\n══════════════════════════════════════════════════════════════');
console.log(' IOMS V31 · CENTRALIZED SEED');
console.log('══════════════════════════════════════════════════════════════\n');

for (let i = 0; i < steps.length; i += 1) {
  const [label, file] = steps[i];
  console.log(`\n[${i + 1}/${steps.length}] ${label}`);
  console.log('─'.repeat(62));
  const result = spawnSync(process.execPath, [path.join(here, file)], {
    stdio: 'inherit',
    env: { ...process.env, IOMS_CENTRAL_SEED: '1' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(`\nCentral seed stopped: ${label} failed with exit code ${result.status}.`);
    process.exit(result.status || 1);
  }
}

console.log('\n══════════════════════════════════════════════════════════════');
console.log(' IOMS V31 seed completed successfully.');
console.log(' All maintained module seeders have been executed.');
console.log('══════════════════════════════════════════════════════════════\n');
