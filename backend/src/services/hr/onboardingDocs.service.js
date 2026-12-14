/*
 * The papers an onboarding step needs before it can be ticked off.
 *
 * Each step key maps to the employee document it asks for. A step is done when
 * that document is on the employee's file, whether it was uploaded from the
 * onboarding panel or earlier on the employee page.
 *
 * Drivers must hand in a driving licence and a passport; other staff may add
 * them as optional steps. A driver's copies are saved the way the fleet driver
 * page saves them (fleet-document bucket, the driver's profile numbers, and the
 * Compliance register waiting to be checked), so Fleet and Compliance see the
 * same scan HR collected. Other staff's copies stay in the private HR bucket.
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

/** Steps every driver's onboarding must have (optional for other staff). */
export const DRIVER_ONBOARDING_TASKS = [
  { key: 'DRIVING_LICENCE', title: 'Driving licence upload' },
  { key: 'PASSPORT', title: 'Passport upload' },
];

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

/** What a step asks for, as the screens need it (or null). Licence and passport are required of drivers only. */
export function requirementFor(key, staffType) {
  const need = TASK_DOCUMENTS[key];
  if (!need) return null;
  return {
    title: need.title, hint: need.hint,
    number: Boolean(need.number), numberRequired: Boolean(need.numberRequired),
    expiry: Boolean(need.expiry), expiryRequired: Boolean(need.expiryRequired),
    required: isRequired(key, staffType), fleet: Boolean(need.driverDoc),
  };
}

/** Is this paper compulsory? Without a staff type (the template), "required of drivers". */
function isRequired(key, staffType) {
  if (!TASK_DOCUMENTS[key]?.required) return false;
  return staffType == null || staffType === 'DRIVER';
}

/** The checklist template, with what each step asks for. Steps required of drivers are flagged driverOnly. */
export function templateWithDocuments(defaults) {
  return [
    ...defaults.map((t) => ({ key: t.key, title: t.title, document: requirementFor(t.key), driverOnly: false })),
    ...DRIVER_ONBOARDING_TASKS.map((t) => ({ key: t.key, title: t.title, document: requirementFor(t.key), driverOnly: true })),
  ];
}

/** A driver's checklist always ends with the licence and passport steps; other staff keep them only if picked. */
export function withDriverTasks(tasks, staffType) {
  const kept = tasks;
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

/** May this step be skipped? Drivers cannot skip the licence or passport; other staff can. */
export function canSkip(key, staffType) {
  return !isRequired(key, staffType);
}

/** The identity papers shown on every employee's page: driving licence and passport. */
export const ID_PAPERS = DRIVER_ONBOARDING_TASKS.map((t) => t.key);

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
