import React from 'react';
import { splitTextWithLinks } from '../../utils/libraryTools';

interface MarkdownNoteProps {
  text: string;
}

/**
 * Renders lightweight Markdown notes (bold, bullets, checkboxes, clickable links) without raw HTML injection.
 */
export const MarkdownNote: React.FC<MarkdownNoteProps> = ({ text }) => {
  const lines = text.split(/\r?\n/);

  const renderInline = (line: string) => {
    const segments = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return segments.map((seg, idx) => {
      if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
        return <strong key={idx} className="font-semibold">{seg.slice(2, -2)}</strong>;
      }
      if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2) {
        return (
          <code key={idx} className="px-1 py-0.5 rounded bg-white/10 font-mono text-[11px]">
            {seg.slice(1, -1)}
          </code>
        );
      }
      const linked = splitTextWithLinks(seg);
      return (
        <React.Fragment key={idx}>
          {linked.map((part, pIdx) =>
            part.type === 'link' ? (
              <a
                key={pIdx}
                href={part.value}
                target="_blank"
                rel="noopener noreferrer"
                className="underline text-[#7ab0ff] break-all"
              >
                {part.value}
              </a>
            ) : (
              <React.Fragment key={pIdx}>{part.value}</React.Fragment>
            )
          )}
        </React.Fragment>
      );
    });
  };

  return (
    <div className="space-y-1 text-[13px] leading-relaxed">
      {lines.map((raw, i) => {
        const trimmed = raw.trim();
        if (!trimmed) return <div key={i} className="h-1.5" />;
        const todoMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
        if (todoMatch) {
          const checked = todoMatch[1].toLowerCase() === 'x';
          return (
            <div key={i} className="flex items-start gap-2">
              <span
                className={`mt-1 w-3.5 h-3.5 rounded-[4px] border shrink-0 flex items-center justify-center text-[9px] ${
                  checked ? 'bg-[#5294ff] border-[#5294ff] text-white' : 'border-white/35'
                }`}
              >
                {checked ? '✓' : ''}
              </span>
              <span className={checked ? 'line-through opacity-60' : ''}>
                {renderInline(todoMatch[2])}
              </span>
            </div>
          );
        }
        const bulletMatch = trimmed.match(/^[-*]\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="opacity-60">•</span>
              <span>{renderInline(bulletMatch[1])}</span>
            </div>
          );
        }
        return <p key={i}>{renderInline(raw)}</p>;
      })}
    </div>
  );
};
