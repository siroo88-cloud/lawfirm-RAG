import type { ReactNode } from 'react';
import type { VerifiedCitation } from '../types';

interface Props {
  content: string;
  citations: VerifiedCitation[];
  onOpenCitation: (citation: VerifiedCitation) => void;
}

/**
 * Renders safe Markdown prose, bullet lists, tables, and clickable [1] citation buttons
 * without ever using dangerouslySetInnerHTML.
 */
export function MarkdownBody({ content, citations, onOpenCitation }: Props) {
  const citByLabel = new Map(citations.map((c) => [c.label, c]));

  const renderInline = (text: string, keyPrefix: string): ReactNode[] => {
    const tokens = text.split(/(\*\*[^*]+\*\*|\[[0-9]+\])/g);
    return tokens.map((tok, i) => {
      const k = `${keyPrefix}-${i}`;
      if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
        return (
          <strong key={k} className="font-semibold text-[#16241C]">
            {tok.slice(2, -2)}
          </strong>
        );
      }
      const cit = citByLabel.get(tok);
      if (cit) {
        return (
          <button
            key={k}
            type="button"
            onClick={() => onOpenCitation(cit)}
            title={`${cit.documentTitle} · p. ${cit.pageNumber}${cit.clauseRef ? ` · ${cit.clauseRef}` : ''}`}
            className="mx-0.5 inline-flex items-center px-1.5 py-0.5 text-[11px] font-mono tabular-nums font-medium text-[#7F631E] bg-[#F8F3E4] border border-[#DEC98C] rounded hover:bg-[#1B4332] hover:text-white hover:border-[#1B4332] transition-colors cursor-pointer align-baseline whitespace-nowrap"
          >
            {tok}
          </button>
        );
      }
      return <span key={k}>{tok}</span>;
    });
  };

  const lines = content.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();

    if (!line) {
      i++;
      continue;
    }

    // Markdown table
    if (line.startsWith('|') && i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i++;
      }
      const parseRow = (row: string) =>
        row
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => cell.trim());

      const headers = parseRow(tableLines[0]);
      const dataStart = tableLines[1]?.includes('---') ? 2 : 1;
      const bodyRows = tableLines.slice(dataStart).map(parseRow);

      blocks.push(
        <div key={`tbl-${i}`} className="my-3 overflow-x-auto border border-[#DFE5E0] rounded-lg bg-white">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[#F2F6F3] border-b border-[#DFE5E0]">
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi} className="px-3 py-2 font-semibold text-[#16241C] whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, ri) => (
                <tr key={ri} className="border-b border-[#DFE5E0] last:border-b-0">
                  {row.map((cell, ci) => (
                    <td key={ci} className="px-3 py-2 text-[#2E3F35] align-top leading-relaxed">
                      {renderInline(cell, `tbl-${i}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    if (line.startsWith('### ')) {
      blocks.push(
        <h4 key={`h4-${i}`} className="mt-4 mb-1.5 text-sm font-semibold text-[#16241C]">
          {renderInline(line.slice(4), `h4-${i}`)}
        </h4>
      );
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push(
        <h3 key={`h3-${i}`} className="mt-4 mb-2 font-display text-base font-semibold text-[#16241C]">
          {renderInline(line.slice(3), `h3-${i}`)}
        </h3>
      );
      i++;
      continue;
    }

    // Bullet list
    if (line.startsWith('- ') || line.startsWith('* ')) {
      const items: string[] = [];
      while (i < lines.length && (lines[i].trim().startsWith('- ') || lines[i].trim().startsWith('* '))) {
        items.push(lines[i].trim().slice(2));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 space-y-1.5 pl-4 list-disc marker:text-[#9A7B2C]">
          {items.map((item, idx) => (
            <li key={idx} className="text-[14.5px] leading-[1.6] text-[#1D2D24]">
              {renderInline(item, `li-${i}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Paragraph
    blocks.push(
      <p key={`p-${i}`} className="my-2 text-[14.5px] leading-[1.65] text-[#1D2D24] max-w-[72ch]">
        {renderInline(line, `p-${i}`)}
      </p>
    );
    i++;
  }

  return <div className="space-y-0.5">{blocks}</div>;
}
