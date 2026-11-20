import {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType,
  AlignmentType, HeadingLevel, BorderStyle, ImageRun, Header, Footer, PageNumber,
  ShadingType, PageOrientation,
} from 'docx';
import { loadBrand, fetchLogo } from './companyBrand.js';

const WHITE = 'FFFFFF';
const INK = '0F1729';
const MUTED = '4A5468';
const LINE = 'E4E7F0';
const NONE = { style: BorderStyle.NONE, size: 0, color: WHITE };

const clean = (value) => String(value ?? '');

const cell = (text, opts = {}) => new TableCell({
  children: [new Paragraph({
    alignment: opts.align || AlignmentType.LEFT,
    children: [new TextRun({
      text: clean(text),
      bold: !!opts.bold,
      color: opts.color || INK,
      size: opts.size || 20,
    })],
  })],
  shading: opts.fill ? { type: ShadingType.CLEAR, fill: opts.fill } : undefined,
  margins: { top: 80, bottom: 80, left: 120, right: 120 },
  borders: {
    top: { style: BorderStyle.SINGLE, size: 1, color: LINE },
    bottom: { style: BorderStyle.SINGLE, size: 1, color: LINE },
    left: { style: BorderStyle.SINGLE, size: 1, color: LINE },
    right: { style: BorderStyle.SINGLE, size: 1, color: LINE },
  },
});

const borderlessCell = (children, width, alignment = AlignmentType.LEFT) => new TableCell({
  width: { size: width, type: WidthType.PERCENTAGE },
  children: children.length ? children : [new Paragraph('')],
  margins: { top: 0, bottom: 0, left: 0, right: 0 },
  borders: { top: NONE, bottom: NONE, left: NONE, right: NONE },
  verticalAlign: 'center',
  // Paragraph alignment is applied to each child below.
  ...(alignment ? {} : {}),
});

const rule = (color, size, before = 0, after = 0) => new Paragraph({
  border: { bottom: { style: BorderStyle.SINGLE, size, color } },
  spacing: { before, after },
  children: [],
});

/**
 * Creates the standard company-level Word letterhead used by every report.
 * Layout follows the supplied SSN letterhead: logo left, address right,
 * primary/secondary rules, and a compact branded footer.
 */
export async function createWordLetterhead({ companyId, reportTitle = null }) {
  const { company, brand, addressLines, contactLine } = await loadBrand(companyId);
  const logo = await fetchLogo(company?.logoUrl);

  const left = [];
  if (logo) {
    try {
      left.push(new Paragraph({
        alignment: AlignmentType.LEFT,
        spacing: { after: 0 },
        children: [new ImageRun({ data: logo, transformation: { width: 118, height: 48 } })],
      }));
    } catch { /* invalid image — use company name */ }
  }
  if (!left.length) {
    left.push(new Paragraph({
      alignment: AlignmentType.LEFT,
      children: [new TextRun({ text: company?.name || 'FleetOps', bold: true, size: 30, color: brand.primary })],
    }));
  }

  const rightLines = addressLines.length ? addressLines : [company?.name || 'FleetOps'];
  const right = rightLines.map((line, index) => new Paragraph({
    alignment: AlignmentType.RIGHT,
    spacing: { after: 0 },
    children: [new TextRun({
      text: clean(line),
      size: index === rightLines.length - 1 ? 17 : 16,
      bold: /P\.O\.?\s*Box/i.test(line),
      color: /P\.O\.?\s*Box/i.test(line) ? brand.primary : MUTED,
    })],
  }));

  const headerTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE },
    rows: [new TableRow({
      children: [borderlessCell(left, 40), borderlessCell(right, 60, AlignmentType.RIGHT)],
    })],
  });

  const headerChildren = [
    headerTable,
    rule(brand.primary, 14, 40, 50),
    rule(brand.secondary, 5, 0, 30),
  ];

  const footerAddress = [
    company?.addressLine1,
    company?.addressLine2,
    company?.street,
    company?.poBox ? `P.O. Box ${company.poBox}` : null,
    [company?.city, company?.country].filter(Boolean).join(', ') || null,
  ].filter(Boolean).join('  |  ');
  const footerContact = [company?.telephone ? `Tel: ${company.telephone}` : null, contactLine].filter(Boolean).join('  ·  ');

  const footerChildren = [
    rule(brand.primary, 5, 0, 20),
    rule(brand.secondary, 4, 0, 45),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 20 },
      children: [new TextRun({ text: footerAddress || company?.name || 'FleetOps', size: 15, color: MUTED })],
    }),
    ...(footerContact ? [new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 20 },
      children: [new TextRun({ text: footerContact, size: 14, color: MUTED })],
    })] : []),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({ text: `${reportTitle || 'Company Report'}  ·  Page `, size: 14, color: MUTED }),
        new TextRun({ children: [PageNumber.CURRENT], size: 14, color: MUTED }),
        new TextRun({ text: ' of ', size: 14, color: MUTED }),
        new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 14, color: MUTED }),
      ],
    }),
  ];

  return {
    company, brand, addressLines, contactLine, logo,
    header: new Header({ children: headerChildren }),
    footer: new Footer({ children: footerChildren }),
  };
}

/**
 * Builds a branded Word list report using company-level logo, colours, address,
 * contacts and sign-off metadata.
 */
/** Page size for the widest table: A4 portrait, A4 landscape (> 8 columns) or A3 landscape (> 14). */
export function wordPageSize(columns = [], sections = []) {
  const widest = Math.max(columns?.length || 0, ...(sections || []).map((x) => x?.columns?.length || 0));
  // docx swaps width and height for landscape, so these are the portrait A3 / A4 sizes (twips).
  if (widest > 14) return { size: { width: 16838, height: 23811, orientation: PageOrientation.LANDSCAPE } };
  if (widest > 8) return { size: { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE } };
  return {};
}

export async function buildWordReport({
  companyId, title, columns, rows, summary, reportPeriod, preparedBy,
  approvalInfo, emergencyContacts, chartImages = [], sections = [],
}) {
  const letterhead = await createWordLetterhead({ companyId, reportTitle: title });
  const { company, brand, header, footer } = letterhead;
  const generated = new Date().toLocaleString();

  const meta = [
    reportPeriod ? `Report period: ${reportPeriod}` : null,
    `Generated: ${generated}`,
    preparedBy ? `Prepared by: ${preparedBy}` : null,
    emergencyContacts ? `Emergency contacts: ${emergencyContacts}` : null,
  ].filter(Boolean).join('  ·  ');

  const body = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 120, after: 60 },
      children: [new TextRun({ text: title, bold: true, size: 34, color: INK })],
    }),
    new Paragraph({
      spacing: { after: 180 },
      children: [new TextRun({ text: meta, size: 17, color: MUTED, italics: true })],
    }),
  ];

  if (summary && Object.keys(summary).length) {
    body.push(new Paragraph({
      spacing: { after: 100 },
      children: [new TextRun({ text: 'Management Summary', bold: true, size: 24, color: brand.primary })],
    }));
    body.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: Object.entries(summary).map(([key, value]) => new TableRow({
        children: [cell(key, { color: MUTED }), cell(clean(value), { bold: true, align: AlignmentType.RIGHT })],
      })),
    }));
    body.push(new Paragraph({ spacing: { after: 200 }, children: [] }));
  }

  if (chartImages.length) {
    body.push(new Paragraph({
      spacing: { after: 100 },
      children: [new TextRun({ text: 'Visual Breakdown', bold: true, size: 24, color: brand.primary })],
    }));
    for (const chart of chartImages) {
      body.push(new Paragraph({
        spacing: { before: 120, after: 60 },
        children: [new TextRun({ text: chart.title, bold: true, size: 20, color: INK })],
      }));
      try {
        body.push(new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 160 },
          children: [new ImageRun({ data: chart.buffer, transformation: { width: 480, height: 260 } })],
        }));
      } catch {
        body.push(new Paragraph({
          children: [new TextRun({ text: 'Chart could not be embedded.', size: 18, color: MUTED, italics: true })],
        }));
      }
    }
  }

  const dataTable = (cols, data) => new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: cols.map((column) => cell(column.header, { bold: true, color: WHITE, fill: brand.primary })),
      }),
      ...(data.length ? data : [{ __empty: 'No records found' }]).map((row, index) => new TableRow({
        children: cols.map((column, columnIndex) => cell(
          data.length ? row[column.key] : (columnIndex === 0 ? 'No records found for the selected report period.' : ''),
          { fill: index % 2 === 0 ? 'F8F9FD' : undefined },
        )),
      })),
    ],
  });
  if (columns?.length) body.push(dataTable(columns, rows || []));
  // Multi-section reports: one heading + table per section.
  for (const section of sections) {
    body.push(new Paragraph({
      spacing: { before: 260, after: 100 },
      children: [
        new TextRun({ text: section.title, bold: true, size: 24, color: brand.primary }),
        new TextRun({ text: `  ·  ${section.rows.length} record${section.rows.length === 1 ? '' : 's'}`, size: 17, color: MUTED }),
      ],
    }));
    body.push(dataTable(section.columns, section.rows));
  }

  if (approvalInfo) {
    body.push(new Paragraph({
      spacing: { before: 260, after: 80 },
      children: [new TextRun({ text: 'Approval / Sign-off', bold: true, size: 24, color: brand.primary })],
    }));
    const entries = Array.isArray(approvalInfo) ? approvalInfo : Object.entries(approvalInfo).map(([label, value]) => ({ label, value }));
    body.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: entries.map((entry) => new TableRow({
        children: [cell(entry.label || entry.stage || 'Approval', { color: MUTED }), cell(entry.value || entry.detail || entry.decision || 'Pending', { bold: true })],
      })),
    }));
  }

  const doc = new Document({
    creator: company?.name || 'FleetOps',
    title,
    sections: [{
      // Leave enough room for the dynamic multi-line company address in the
      // header and the branded contact/page block in the footer. This avoids
      // report content touching the letterhead when a company has more address
      // fields than the SSN sample.
      // Wide tables turn the page: landscape past 8 columns, A3 landscape past 14.
      properties: { page: { margin: { top: 1900, bottom: 1450, left: 900, right: 900 }, ...wordPageSize(columns, sections) } },
      headers: { default: header },
      footers: { default: footer },
      children: body,
    }],
  });

  return Packer.toBuffer(doc);
}
