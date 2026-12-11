/*
 * The papers an onboarding step needs before it can be ticked off.
 *
 * Each step key maps to the employee document it asks for. A step is done when
 * that document is on the employee's file, whether it was uploaded from the
 * onboarding panel or earlier on the employee page.
 *
 * Drivers also owe a driving licence and a passport. Those two are saved the
 * way the fleet driver page saves them (fleet-document bucket, the driver's
 * profile numbers, and the Compliance register waiting to be checked), so Fleet
 * and Compliance see the same scan HR collected.
 */

export const TASK_DOCUMENTS = {
  INFO_COLLECTION: { type: 'ID_CARD', title: 'National ID', hint: 'National ID (NIDA) card or another government ID', number: true },
  CONTRACT_UPLOAD: { type: 'CONTRACT', title: 'Employment contract', hint: 'The contract, signed by both sides' },
  BANK_DETAILS: { type: 'OTHER', title: 'Bank details', hint: 'A bank letter or statement header showing the account', matchTitle: true },
  POLICY_ACK: { type: 'POLICY_ACK', title: 'Policy acknowledgement', hint: 'The signed acknowledgement form' },
  DRIVING_LICENCE: {
    type: 'OTHER', title: 'Driving licence', hint: 'Both sides of the licence', matchTitle: true,
    driverDoc: 'DRIVING_LICENCE', number: true, numberRequired: true, expiry: true, expiryRequired: true, required: true,
  },
  PASSPORT: {
    type: 'PASSPORT', title: 'Passport', hint: 'The photo page of the passport',
    driverDoc: 'PASSPORT', number: true, numberRequired: true, expiry: true, expiryRequired: true, required: true,
  },
};

/** Steps every driver's onboarding must have. */
export const DRIVER_ONBOARDING_TASKS = [
  { key: 'DRIVING_LICENCE', title: 'Driving licence upload' },
  { key: 'PASSPORT', title: 'Passport upload' },
];
const DRIVER_KEYS = new Set(DRIVER_ONBOARDING_TASKS.map((t) => t.key));

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

/** What a step asks for, as the screens need it (or null). */
export function requirementFor(key) {
  const need = TASK_DOCUMENTS[key];
  if (!need) return null;
  return {
    title: need.title, hint: need.hint,
    number: Boolean(need.number), numberRequired: Boolean(need.numberRequired),
    expiry: Boolean(need.expiry), expiryRequired: Boolean(need.expiryRequired),
    required: Boolean(need.required), fleet: Boolean(need.driverDoc),
  };
}

/** The checklist template, with what each step asks for. Driver steps are flagged. */
export function templateWithDocuments(defaults) {
  return [
    ...defaults.map((t) => ({ key: t.key, title: t.title, document: requirementFor(t.key), driverOnly: false })),
    ...DRIVER_ONBOARDING_TASKS.map((t) => ({ key: t.key, title: t.title, document: requirementFor(t.key), driverOnly: true })),
  ];
}

/** A driver's checklist always ends with the licence and passport steps; nobody else gets them. */
export function withDriverTasks(tasks, staffType) {
  const kept = tasks.filter((t) => staffType === 'DRIVER' || !DRIVER_KEYS.has(t.key));
  if (staffType !== 'DRIVER') return kept;
  const have = new Set(kept.map((t) => t.key));
  return [...kept, ...DRIVER_ONBOARDING_TASKS.filter((t) => !have.has(t.key))];
}

/** The driver steps an open onboarding is still missing (for workflows started before these steps existed). */
export function missingDriverTasks(tasks, staffType) {
  if (staffType !== 'DRIVER') return [];
  const have = new Set(tasks.map((t) => t.key));
  return DRIVER_ONBOARDING_TASKS.filter((t) => !have.has(t.key));
}

/** May this step be skipped? Drivers cannot skip the licence or passport. */
export function canSkip(key) {
  return !TASK_DOCUMENTS[key]?.required;
}

/** Does this employee document answer this step? */
export function documentMatches(key, doc) {
  const need = TASK_DOCUMENTS[key];
  if (!need || !doc || doc.deletedAt) return false;
  if (doc.type !== need.type) return false;
  return need.matchTitle ? String(doc.title || '').trim().toLowerCase() === need.title.toLowerCase() : true;
}

/** The newest matching document for each step that asks for one: { [taskId]: doc }. */
export function documentsByTask(tasks, docs) {
  const newestFirst = [...docs].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const out = {};
  for (const t of tasks) {
    if (!TASK_DOCUMENTS[t.key]) continue;
    const doc = newestFirst.find((d) => documentMatches(t.key, d));
    if (doc) out[t.id] = doc;
  }
  return out;
}

/** What kind of file this really is, from its first bytes; null when not a PDF or a photo. */
export function documentFileType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  const b = buffer;
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return { ext: 'pdf', mime: 'application/pdf' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: 'png', mime: 'image/png' };
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  return null;
}
