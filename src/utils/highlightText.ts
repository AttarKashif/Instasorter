export interface HighlightSegment {
  text: string;
  match: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts deduplicated, longest-first search terms suitable for real-time
 * highlighting inside post captions. Mirrors the library search index by
 * ignoring stray punctuation while still preserving single-character and
 * hashtag/handle lookups.
 */
export function extractHighlightTerms(query: string | undefined | null): string[] {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];

  const seen = new Set<string>();
  const terms: string[] = [];

  const pushTerm = (raw: string) => {
    const t = raw.trim();
    if (!t) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    terms.push(t);
  };

  // Match word/alphanumeric tokens (including Unicode accents) similar to searchIndex.ts
  const rawParts = trimmed.split(/\s+/);
  for (const part of rawParts) {
    const stripped = part.replace(/^[@#]+/, '');
    if (stripped.length >= 2) {
      pushTerm(stripped);
      // Also split hyphenated/punctuated chunks so sub-words match cleanly
      const subTokens = stripped.split(/[^a-z0-9_\u00c0-\u024f]+/i).filter(s => s.length >= 2);
      for (const sub of subTokens) {
        pushTerm(sub);
      }
    } else if (part.length >= 1) {
      pushTerm(part);
    }
  }

  // Match longer terms first so e.g. "designing design" highlights the full word
  terms.sort((a, b) => b.length - a.length);
  return terms;
}

/**
 * Splits plain text into alternating matched and unmatched segments without
 * ever emitting HTML strings.
 */
export function splitHighlightedText(
  text: string,
  query: string | undefined | null
): HighlightSegment[] {
  if (!text) return [];
  const terms = extractHighlightTerms(query);
  if (terms.length === 0) {
    return [{ text, match: false }];
  }

  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi');
  const segments: HighlightSegment[] = [];
  let lastIndex = 0;

  let m: RegExpExecArray | null;
  while ((m = pattern.exec(text)) !== null) {
    const matchedText = m[0];
    if (matchedText.length === 0) {
      pattern.lastIndex += 1;
      continue;
    }
    if (m.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, m.index), match: false });
    }
    segments.push({ text: matchedText, match: true });
    lastIndex = m.index + matchedText.length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), match: false });
  }

  return segments.length > 0 ? segments : [{ text, match: false }];
}

/**
 * Returns true when a search query matches text past the approximate visible
 * character threshold of a clamped caption (or after a newline beyond the
 * preview limit), so cards can auto-expand to reveal hidden matches.
 */
export function hasHiddenCaptionMatch(
  text: string | undefined | null,
  query: string | undefined | null,
  visibleChars = 90,
  visibleLines = 2
): boolean {
  if (!text) return false;
  const terms = extractHighlightTerms(query);
  if (terms.length === 0) return false;

  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi');
  let m: RegExpExecArray | null;
  let foundAny = false;
  let hasEarlyMatch = false;

  // Approximate cutoff index using both character count and line count
  let cutoffIndex = Math.min(text.length, visibleChars);
  let newlines = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      newlines += 1;
      if (newlines >= visibleLines) {
        cutoffIndex = Math.min(cutoffIndex, i);
        break;
      }
    }
  }

  while ((m = pattern.exec(text)) !== null) {
    if (m[0].length === 0) {
      pattern.lastIndex += 1;
      continue;
    }
    foundAny = true;
    if (m.index < cutoffIndex) {
      hasEarlyMatch = true;
      break;
    }
  }

  return foundAny && !hasEarlyMatch;
}

