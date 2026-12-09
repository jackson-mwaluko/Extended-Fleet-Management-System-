import { reserveSequenceValue, maxNumericSuffix } from '../../utils/numberSequence.js';

/**
 * Generate the next unique employee number, e.g. EMP-00042. Reserved from an
 * atomic counter: count()+1 gave two simultaneous requests the same number,
 * and re-issued a taken number after any employee was deleted.
 */
export async function nextEmployeeNo() {
  const n = await reserveSequenceValue({ key: 'EMPLOYEE_NO', seed: () => maxNumericSuffix('employee', 'employeeNo', 'EMP-') });
  return `EMP-${String(n).padStart(5, '0')}`;
}

export default { nextEmployeeNo };
