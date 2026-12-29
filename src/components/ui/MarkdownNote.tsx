import React, { useRef, useState } from 'react';
import { Bold, Check, CheckSquare, Eye, Heading2, Link2, List, Pencil } from 'lucide-react';
import { splitTextWithLinks } from '../../utils/libraryTools';
import { isSafeHttpUrl } from '../../utils/instagram';

interface MarkdownNoteProps {
  text: string;
}

/**
 * Renders lightweight Markdown notes (headings, bold, italic, code, bullets, checkboxes, clickable links)
 * without raw HTML injection.
 */
export const MarkdownNote: React.FC<MarkdownNoteProps> = ({ text }) => {
  const lines = text.split(/\r?\n/);

  const renderInline = (line: string): React.ReactNode[] => {
    const segments = line.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g);
    return segments.map((seg, idx) => {
      if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
        return <strong key={idx} className="font-semibold">{seg.slice(2, -2)}</strong>;
      }
      if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2) {
        return (
          <code key={idx} className="px-1 py-0.5 rounded bg-current/10 font-mono text-[11px]">
            {seg.slice(1, -1)}
          </code>
        );
      }
      const mdLink = seg.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (mdLink && isSafeHttpUrl(mdLink[2])) {
        return (
          <a
            key={idx}
            href={mdLink[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="underline break-all"
            style={{ color: 'var(--ios-blue, #7ab0ff)' }}
          >
            {mdLink[1]}
          </a>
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
                className="underline break-all"
                style={{ color: 'var(--ios-blue, #7ab0ff)' }}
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
        const headingMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
        if (headingMatch) {
          return (
            <div key={i} className="font-semibold text-[13.5px] pt-0.5">
              {renderInline(headingMatch[2])}
            </div>
          );
        }
        const todoMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
        if (todoMatch) {
          const checked = todoMatch[1].toLowerCase() === 'x';
          return (
            <div key={i} className="flex items-start gap-2">
              <span
                className={`mt-1 w-3.5 h-3.5 rounded-[4px] border shrink-0 flex items-center justify-center text-[9px] ${
                  checked ? 'bg-[#5294ff] border-[#5294ff] text-white' : 'border-current/35'
                }`}
              >
                {checked ? <Check className="w-2.5 h-2.5" strokeWidth={3} /> : null}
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

interface MarkdownNoteEditorProps {
  value: string;
  onChange: (next: string) => void;
  onSave?: () => void;
  onCancel?: () => void;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  darkSurface?: boolean;
  rows?: number;
  placeholder?: string;
}

/**
 * Rich Markdown note editor with a lightweight formatting toolbar and Edit/Preview toggle.
 */
export const MarkdownNoteEditor: React.FC<MarkdownNoteEditorProps> = ({
  value,
  onChange,
  onSave,
  onCancel,
  inputRef,
  darkSurface = false,
  rows = 4,
  placeholder = 'Supports **bold**, ## heading, - bullets, - [ ] tasks, [label](url)…',
}) => {
  const localRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = inputRef || localRef;
  const [previewMode, setPreviewMode] = useState(false);

  const applyWrap = (prefix: string, suffix: string, fallback: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || fallback;
    const next = `${value.slice(0, start)}${prefix}${selected}${suffix}${value.slice(end)}`;
    onChange(next);
    setPreviewMode(false);
    window.setTimeout(() => {
      el?.focus();
      const cursorStart = start + prefix.length;
      el?.setSelectionRange(cursorStart, cursorStart + selected.length);
    }, 10);
  };

  const applyLinePrefix = (linePrefix: string, fallback: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const needsNewline = start > 0 && value[start - 1] !== '\n';
    const insertion = `${needsNewline ? '\n' : ''}${linePrefix}${fallback}`;
    const next = `${value.slice(0, start)}${insertion}${value.slice(start)}`;
    onChange(next);
    setPreviewMode(false);
    window.setTimeout(() => {
      el?.focus();
      const endPos = start + insertion.length;
      el?.setSelectionRange(endPos - fallback.length, endPos);
    }, 10);
  };

  const btnClass = darkSurface
    ? 'w-7 h-7 rounded-[7px] flex items-center justify-center text-white/75 hover:text-white hover:bg-white/12 transition-colors'
    : 'w-7 h-7 rounded-[7px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors';

  return (
    <div
      className={`rounded-[10px] border overflow-hidden ${
        darkSurface ? 'bg-white/6 border-white/14 text-white' : 'border-[var(--ios-separator)]'
      }`}
      style={!darkSurface ? { backgroundColor: 'var(--ios-surface-solid)' } : undefined}
    >
      <div
        className={`flex items-center justify-between gap-1 px-1.5 py-1 border-b ${
          darkSurface ? 'border-white/10' : ''
        }`}
        style={!darkSurface ? { borderColor: 'var(--ios-separator)' } : undefined}
      >
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onMouseDown={e => {
              e.preventDefault();
              applyLinePrefix('## ', 'Heading');
            }}
            className={btnClass}
            style={!darkSurface ? { color: 'var(--ios-secondary-label)' } : undefined}
            title="Heading"
            aria-label="Insert heading"
          >
            <Heading2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={e => {
              e.preventDefault();
              applyWrap('**', '**', 'bold');
            }}
            className={btnClass}
            style={!darkSurface ? { color: 'var(--ios-secondary-label)' } : undefined}
            title="Bold"
            aria-label="Bold text"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={e => {
              e.preventDefault();
              applyLinePrefix('- [ ] ', 'Task');
            }}
            className={btnClass}
            style={!darkSurface ? { color: 'var(--ios-secondary-label)' } : undefined}
            title="Checklist item"
            aria-label="Insert checklist item"
          >
            <CheckSquare className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={e => {
              e.preventDefault();
              applyLinePrefix('- ', 'Item');
            }}
            className={btnClass}
            style={!darkSurface ? { color: 'var(--ios-secondary-label)' } : undefined}
            title="Bullet item"
            aria-label="Insert bullet item"
          >
            <List className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={e => {
              e.preventDefault();
              applyWrap('[', '](https://)', 'link');
            }}
            className={btnClass}
            style={!darkSurface ? { color: 'var(--ios-secondary-label)' } : undefined}
            title="Insert link"
            aria-label="Insert link"
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          type="button"
          onMouseDown={e => {
            e.preventDefault();
            setPreviewMode(p => !p);
          }}
          className={`px-2 py-1 rounded-[7px] text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
            darkSurface ? 'text-white/80 hover:bg-white/12' : 'hover:bg-[var(--ios-fill)]'
          }`}
          style={!darkSurface ? { color: 'var(--ios-secondary-label)' } : undefined}
        >
          {previewMode ? (
            <>
              <Pencil className="w-3 h-3" />
              <span>Edit</span>
            </>
          ) : (
            <>
              <Eye className="w-3 h-3" />
              <span>Preview</span>
            </>
          )}
        </button>
      </div>

      {previewMode ? (
        <div className="p-2.5 min-h-[84px]">
          {value.trim() ? (
            <MarkdownNote text={value} />
          ) : (
            <p className={`text-xs ${darkSurface ? 'text-white/40' : ''}`} style={!darkSurface ? { color: 'var(--ios-tertiary-label)' } : undefined}>
              Nothing to preview yet.
            </p>
          )}
        </div>
      ) : (
        <textarea
          ref={textareaRef}
          value={value}
          onChange={e => onChange(e.target.value)}
          rows={rows}
          placeholder={placeholder}
          className={`w-full p-2.5 text-[13px] resize-y bg-transparent focus:outline-none ${
            darkSurface ? 'text-white placeholder:text-white/40' : ''
          }`}
          style={!darkSurface ? { color: 'var(--ios-label)' } : undefined}
        />
      )}

      {(onSave || onCancel) && (
        <div
          className={`flex items-center justify-end gap-1.5 px-2 py-1.5 border-t ${
            darkSurface ? 'border-white/10' : ''
          }`}
          style={!darkSurface ? { borderColor: 'var(--ios-separator)' } : undefined}
        >
          {onCancel && (
            <button
              type="button"
              onMouseDown={e => {
                e.preventDefault();
                onCancel();
              }}
              className={`px-2.5 py-1 rounded-[7px] text-[11.5px] font-medium ${
                darkSurface ? 'bg-white/10 hover:bg-white/18 text-white/85' : 'ios-btn-secondary'
              }`}
            >
              Cancel
            </button>
          )}
          {onSave && (
            <button
              type="button"
              onMouseDown={e => {
                e.preventDefault();
                onSave();
              }}
              className={`px-3 py-1 rounded-[7px] text-[11.5px] font-semibold ${
                darkSurface ? 'bg-[#5294ff] text-white hover:opacity-90' : 'ios-btn-primary'
              }`}
            >
              Save
            </button>
          )}
        </div>
      )}
    </div>
  );
};
