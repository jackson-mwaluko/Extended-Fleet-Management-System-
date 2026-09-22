/** Strip the legacy QR "Response contacts" appendix from stored descriptions. */
export function stripEmergencyContactsBlock(text) {
  if (!text) return '';
  return String(text).replace(/\n\n--- Response contacts ---[\s\S]*$/i, '').trim();
}

const STRUCTURED_LINE = /^(Reporter:|Reporter phone:|Vehicle\s|Trip\s|Driver:|Assigned driver:|Employee no:|Driver phone:|Licence:|Driver email:)/i;

/** Produce a short, human-readable issue message for desk lists and case summaries. */
export function cleanSheqIssueDescription(raw, { emergencySource } = {}) {
  const candidates = [
    emergencySource?.description,
    raw,
  ].filter(Boolean);

  for (const source of candidates) {
    let text = stripEmergencyContactsBlock(source);
    text = text.replace(/^Fleet emergency\s+EMG-\d{4}-\d+:\s*/i, '').trim();
    text = text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !STRUCTURED_LINE.test(line))
      .join('\n')
      .trim();
    text = text.replace(/\s*Reporter:\s*[^·\n]+(?:\s·\s*Reporter phone:\s*[^\n]+)?/gi, ' ').replace(/\s{2,}/g, ' ').trim();
    if (text) return text;
  }
  return stripEmergencyContactsBlock(raw).slice(0, 280);
}

export function truncateSheqText(text, max = 140) {
  if (!text || text.length <= max) return text || '';
  return `${text.slice(0, max - 1).trim()}…`;
}

export function sheqCategoryShort(report) {
  return String(report?.categoryLabel || report?.categoryCode || '')
    .replace(/^Fleet emergency:\s*/i, '')
    .trim();
}

/** Page title: case no · truck · trailer · category */
export function sheqCaseHeadline(report, { vehicle, trailer } = {}) {
  const parts = [report?.reportNumber].filter(Boolean);
  if (vehicle?.registrationNumber) parts.push(vehicle.registrationNumber);
  if (trailer?.registrationNumber) parts.push(trailer.registrationNumber);
  const cat = sheqCategoryShort(report);
  if (cat) parts.push(cat);
  return parts.join(' · ');
}
