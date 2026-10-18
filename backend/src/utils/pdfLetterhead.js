const stripHash = (value, fallback) => `#${String(value || fallback).replace('#', '')}`;

export function drawPdfLetterhead(doc, context, options = {}) {
  const { company, brand, addressLines = [], logo } = context;
  const primary = stripHash(brand?.primary, '0A3AA9');
  const secondary = stripHash(brand?.secondary, 'CC9006');
  const pageWidth = doc.page.width;
  const margin = options.margin || 42;
  const contentWidth = pageWidth - margin * 2;

  let leftEnd = margin;
  if (logo) {
    try {
      doc.image(logo, margin, 24, { fit: [118, 48], align: 'left', valign: 'center' });
      leftEnd = margin + 132;
    } catch { /* invalid logo */ }
  }
  if (!logo) {
    doc.fillColor(primary).font('Helvetica-Bold').fontSize(20)
      .text(company?.name || 'FleetOps', margin, 32, { width: 210 });
    leftEnd = margin + 220;
  }

  const rightWidth = Math.max(200, pageWidth - margin - leftEnd);
  const lines = addressLines.length ? addressLines : [company?.name || 'FleetOps'];
  let y = 25;
  lines.slice(0, 5).forEach((line) => {
    const isPoBox = /P\.O\.?\s*Box/i.test(line);
    doc.fillColor(isPoBox ? primary : '#4A5468').font(isPoBox ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.3)
      .text(String(line), leftEnd, y, { width: rightWidth, align: 'right' });
    y += 11;
  });

  doc.rect(margin, 95, contentWidth, 3).fill(primary);
  doc.rect(margin, 104, contentWidth, 1).fill(secondary);

  let bodyY = 121;
  if (options.title) {
    doc.fillColor('#0F1729').font('Helvetica-Bold').fontSize(17)
      .text(options.title, margin, bodyY, { width: contentWidth });
    bodyY += 25;
  }
  const metadata = [
    options.reportPeriod ? `Report period: ${options.reportPeriod}` : null,
    options.preparedBy ? `Prepared by: ${options.preparedBy}` : null,
    options.generatedAt === false ? null : `Generated: ${options.generatedAt || new Date().toLocaleString()}`,
  ].filter(Boolean).join('  ·  ');
  if (metadata) {
    doc.fillColor('#64748B').font('Helvetica').fontSize(8.5)
      .text(metadata, margin, bodyY, { width: contentWidth });
    bodyY += 18;
  }
  return { bodyY, margin, contentWidth, primary, secondary };
}

export function drawPdfFooter(doc, context, options = {}) {
  const { company, brand, contactLine } = context;
  const primary = stripHash(brand?.primary, '0A3AA9');
  const secondary = stripHash(brand?.secondary, 'CC9006');
  const margin = options.margin || 42;
  const width = doc.page.width - margin * 2;
  const pageHeight = doc.page.height;
  const y = pageHeight - 52;
  const address = [
    company?.addressLine1,
    company?.addressLine2,
    company?.street,
    company?.poBox ? `P.O. Box ${company.poBox}` : null,
    [company?.city, company?.country].filter(Boolean).join(', ') || null,
  ].filter(Boolean).join('  |  ');
  const contacts = [company?.telephone ? `Tel: ${company.telephone}` : null, contactLine].filter(Boolean).join('  ·  ');

  // The footer sits inside the bottom page margin; without lifting the margin
  // PDFKit treats the text as overflow and appends blank pages.
  const savedBottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  doc.rect(margin, y, width, 1).fill(primary);
  doc.rect(margin, y + 7, width, 1).fill(secondary);
  doc.fillColor('#64748B').font('Helvetica').fontSize(7.2)
    .text(address || company?.name || 'FleetOps', margin, y + 14, { width, align: 'center' });
  if (contacts) doc.text(contacts, margin, y + 25, { width, align: 'center' });
  const pageLabel = options.pageNumber && options.totalPages
    ? `${options.reportTitle || 'Company Report'}  ·  Page ${options.pageNumber} of ${options.totalPages}`
    : options.reportTitle || 'Company Report';
  doc.fillColor('#94A3B8').fontSize(6.8).text(pageLabel, margin, y + 36, { width, align: 'center' });
  doc.page.margins.bottom = savedBottom;
}

export function stampPdfFooters(doc, context, options = {}) {
  const range = doc.bufferedPageRange();
  for (let index = 0; index < range.count; index += 1) {
    doc.switchToPage(range.start + index);
    drawPdfFooter(doc, context, {
      ...options,
      pageNumber: index + 1,
      totalPages: range.count,
    });
  }
}
