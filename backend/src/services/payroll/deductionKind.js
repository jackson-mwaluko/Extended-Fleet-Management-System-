/** What a deduction line recovers. Older lines carry no source, only a code. */
export function deductionKind(d) {
  if (d.sourceType) return d.sourceType;
  if (d.code === 'HESLB') return 'HESLB';
  if (d.code?.startsWith('LOAN') || d.code?.startsWith('LN-') || d.name?.startsWith('Loan')) return 'LOAN';
  if (d.code?.startsWith('ADVANCE') || d.code?.startsWith('ADV') || d.name?.startsWith('Advance')) return 'ADVANCE';
  return null;
}

export default deductionKind;
