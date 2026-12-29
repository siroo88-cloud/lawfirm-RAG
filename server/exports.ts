import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  Document as DocxDocument,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';
import type { VerifiedCitation } from '../src/types.ts';

function sanitizeWinAnsi(input: string): string {
  // Standard PDF fonts (Helvetica/Times) only support WinAnsi; transliterate rupee symbol safely
  return input
    .replace(/₹/g, 'INR ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/•/g, '-')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
}

function wrapText(text: string, maxChars: number): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length <= maxChars) {
        line = (line + ' ' + w).trim();
      } else {
        if (line) lines.push(line);
        line = w;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

export async function exportResearchPdf(params: {
  title: string;
  caseTitle: string;
  content: string;
  citations: VerifiedCitation[];
  gaps?: string[];
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const forest = rgb(0.106, 0.263, 0.196);
  const gold = rgb(0.604, 0.482, 0.173);
  const ink = rgb(0.086, 0.141, 0.11);
  const muted = rgb(0.32, 0.37, 0.33);

  const margin = 52;
  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin + 24) {
      page = pdf.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  // Header bar
  page.drawRectangle({
    x: 0,
    y: pageHeight - 58,
    width: pageWidth,
    height: 58,
    color: forest,
  });
  page.drawText('CASELEAF AI  |  VERIFIED LEGAL RESEARCH NOTE', {
    x: margin,
    y: pageHeight - 36,
    size: 11,
    font: bold,
    color: rgb(1, 1, 1),
  });
  y = pageHeight - 86;

  page.drawText(sanitizeWinAnsi(params.title).slice(0, 82), {
    x: margin,
    y,
    size: 16,
    font: bold,
    color: ink,
  });
  y -= 20;

  page.drawText(
    sanitizeWinAnsi(`Matter: ${params.caseTitle}  |  Generated: ${new Date().toLocaleDateString('en-IN')}`),
    { x: margin, y, size: 9, font, color: muted }
  );
  y -= 10;
  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 1,
    color: gold,
  });
  y -= 22;

  const cleanContent = sanitizeWinAnsi(params.content.replace(/\*\*/g, '').replace(/#/g, ''));
  for (const line of wrapText(cleanContent, 86)) {
    ensureSpace(15);
    page.drawText(line, { x: margin, y, size: 10, font, color: ink });
    y -= 14;
  }

  if (params.gaps && params.gaps.length > 0) {
    y -= 14;
    ensureSpace(36);
    page.drawText('Gaps, Uncertainties & Manual Checks', {
      x: margin,
      y,
      size: 12,
      font: bold,
      color: gold,
    });
    y -= 16;
    for (const gap of params.gaps) {
      for (const line of wrapText(`- ${sanitizeWinAnsi(gap)}`, 84)) {
        ensureSpace(14);
        page.drawText(line, { x: margin, y, size: 9.5, font, color: muted });
        y -= 13;
      }
    }
  }

  if (params.citations.length > 0) {
    y -= 18;
    ensureSpace(40);
    page.drawText('Verified Source References', {
      x: margin,
      y,
      size: 12,
      font: bold,
      color: forest,
    });
    y -= 16;
    for (const cit of params.citations) {
      ensureSpace(42);
      const header = sanitizeWinAnsi(
        `${cit.label} ${cit.documentTitle} (v${cit.versionNumber}, Page ${cit.pageNumber}${cit.clauseRef ? `, ${cit.clauseRef}` : ''})`
      );
      page.drawText(header.slice(0, 92), { x: margin, y, size: 9.5, font: bold, color: ink });
      y -= 13;
      for (const line of wrapText(`"${sanitizeWinAnsi(cit.exactQuote)}"`, 84)) {
        ensureSpace(13);
        page.drawText(line, { x: margin + 10, y, size: 9, font, color: muted });
        y -= 12;
      }
      y -= 6;
    }
  }

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

export async function exportResearchDocx(params: {
  title: string;
  caseTitle: string;
  content: string;
  citations: VerifiedCitation[];
  gaps?: string[];
}): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({
      text: params.title,
      heading: HeadingLevel.HEADING_1,
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: `Matter: ${params.caseTitle}  ·  Generated ${new Date().toLocaleDateString('en-IN')}`,
          color: '4A5A50',
          size: 20,
        }),
      ],
      spacing: { after: 240 },
    }),
  ];

  for (const para of params.content.split('\n')) {
    const trimmed = para.trim();
    if (!trimmed) {
      children.push(new Paragraph({ text: '' }));
      continue;
    }
    if (trimmed.startsWith('## ')) {
      children.push(new Paragraph({ text: trimmed.slice(3), heading: HeadingLevel.HEADING_2 }));
    } else if (trimmed.startsWith('### ')) {
      children.push(new Paragraph({ text: trimmed.slice(4), heading: HeadingLevel.HEADING_3 }));
    } else {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: trimmed.replace(/\*\*/g, ''), size: 22 })],
          spacing: { after: 100 },
        })
      );
    }
  }

  if (params.gaps && params.gaps.length > 0) {
    children.push(
      new Paragraph({
        text: 'Gaps & Uncertainties',
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 240 },
      })
    );
    for (const gap of params.gaps) {
      children.push(
        new Paragraph({
          text: `• ${gap}`,
          spacing: { after: 80 },
        })
      );
    }
  }

  if (params.citations.length > 0) {
    children.push(
      new Paragraph({
        text: 'Verified Source References',
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 280 },
      })
    );
    for (const cit of params.citations) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: `${cit.label} ${cit.documentTitle} (v${cit.versionNumber}, Page ${cit.pageNumber}${cit.clauseRef ? `, ${cit.clauseRef}` : ''})`,
              bold: true,
              size: 20,
            }),
          ],
          spacing: { before: 120, after: 40 },
        }),
        new Paragraph({
          children: [
            new TextRun({
              text: `"${cit.exactQuote}"`,
              italics: true,
              color: '4A5A50',
              size: 20,
            }),
          ],
          spacing: { after: 100 },
        })
      );
    }
  }

  const doc = new DocxDocument({
    sections: [{ children }],
  });
  return Packer.toBuffer(doc);
}
