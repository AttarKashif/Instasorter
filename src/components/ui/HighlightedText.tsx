import React from 'react';
import { splitHighlightedText } from '../../utils/highlightText';

interface HighlightedTextProps {
  text: string;
  query?: string;
  onTagClick?: (tag: string) => void;
}

const HASHTAG_RE = /(#[a-zA-Z0-9_\u00c0-\u024f]+)/g;

function renderHighlightedSlice(text: string, query?: string): React.ReactNode {
  const trimmed = query?.trim();
  if (!trimmed || !text) {
    return text;
  }

  const segments = splitHighlightedText(text, trimmed);
  if (segments.length === 1 && !segments[0].match) {
    return text;
  }

  return segments.map((seg, idx) =>
    seg.match ? (
      <mark key={idx} className="search-highlight">
        {seg.text}
      </mark>
    ) : (
      <React.Fragment key={idx}>{seg.text}</React.Fragment>
    )
  );
}

export const HighlightedText: React.FC<HighlightedTextProps> = ({
  text,
  query,
  onTagClick,
}) => {
  if (!text) return null;

  if (!onTagClick) {
    return <>{renderHighlightedSlice(text, query)}</>;
  }

  const parts = text.split(HASHTAG_RE);
  return (
    <>
      {parts.map((part, idx) => {
        if (part.startsWith('#') && part.length > 1) {
          const cleanTag = part.slice(1).toLowerCase();
          return (
            <button
              key={idx}
              type="button"
              onClick={e => {
                e.stopPropagation();
                onTagClick(cleanTag);
              }}
              className="inline font-medium hover:underline cursor-pointer"
              style={{ color: 'var(--ios-blue)' }}
              title={`Filter by #${cleanTag}`}
            >
              {renderHighlightedSlice(part, query)}
            </button>
          );
        }
        return (
          <React.Fragment key={idx}>
            {renderHighlightedSlice(part, query)}
          </React.Fragment>
        );
      })}
    </>
  );
};
