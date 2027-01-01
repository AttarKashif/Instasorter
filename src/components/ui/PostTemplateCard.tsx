import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, ExternalLink, ListChecks } from 'lucide-react';
import { Post } from '../../types';
import { extractPostTemplate } from '../../utils/postTemplates';
import { isSafeHttpUrl } from '../../utils/instagram';

interface PostTemplateCardProps {
  post: Post;
}

const STORAGE_PREFIX = 'instasorter_checklist_';

function loadCheckedSet(postId: string): Set<number> {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${postId}`);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter(n => typeof n === 'number')) : new Set();
  } catch {
    return new Set();
  }
}

function saveCheckedSet(postId: string, set: Set<number>): void {
  try {
    if (set.size === 0) {
      localStorage.removeItem(`${STORAGE_PREFIX}${postId}`);
    } else {
      localStorage.setItem(`${STORAGE_PREFIX}${postId}`, JSON.stringify(Array.from(set)));
    }
  } catch {
    // Ignore storage write errors
  }
}

export const PostTemplateCard: React.FC<PostTemplateCardProps> = ({ post }) => {
  const template = useMemo(() => extractPostTemplate(post), [post.id, post.caption, post.ocrText, post.notes]);
  const [expanded, setExpanded] = useState(true);
  const [checked, setChecked] = useState<Set<number>>(() => loadCheckedSet(post.id));

  useEffect(() => {
    setChecked(loadCheckedSet(post.id));
  }, [post.id]);

  if (!template) return null;

  const safeLinks = template.links.filter(isSafeHttpUrl);
  if (template.items.length === 0 && safeLinks.length === 0) return null;

  const toggleItem = (idx: number) => {
    setChecked(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      saveCheckedSet(post.id, next);
      return next;
    });
  };

  const completedCount = checked.size;

  return (
    <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--ios-separator)' }}>
      <button
        type="button"
        onClick={() => setExpanded(prev => !prev)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-2 text-left"
      >
        <span className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>
          <ListChecks className="w-3.5 h-3.5" style={{ color: 'var(--ios-blue)' }} />
          <span>{template.title}</span>
          {template.items.length > 0 && (
            <span className="font-mono tabular-nums font-normal" style={{ color: 'var(--ios-tertiary-label)' }}>
              {completedCount}/{template.items.length}
            </span>
          )}
        </span>
        {expanded ? (
          <ChevronUp className="w-3.5 h-3.5" style={{ color: 'var(--ios-tertiary-label)' }} />
        ) : (
          <ChevronDown className="w-3.5 h-3.5" style={{ color: 'var(--ios-tertiary-label)' }} />
        )}
      </button>

      {expanded && (
        <div
          className="rounded-[10px] border divide-y overflow-hidden"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          {template.items.map((item, idx) => {
            const done = checked.has(idx);
            return (
              <button
                key={`${post.id}-tpl-${idx}`}
                type="button"
                onClick={() => toggleItem(idx)}
                className="w-full px-3 py-2 min-h-[40px] sm:min-h-[34px] text-left flex items-start gap-2.5 text-[12.5px] leading-snug transition-colors hover:bg-[var(--ios-fill-secondary)]"
                style={{ color: done ? 'var(--ios-tertiary-label)' : 'var(--ios-label)' }}
              >
                <span
                  aria-hidden="true"
                  className="mt-0.5 w-4 h-4 rounded-[4px] border shrink-0 flex items-center justify-center transition-colors"
                  style={{
                    borderColor: done ? 'var(--ios-blue)' : 'var(--ios-separator-strong)',
                    backgroundColor: done ? 'var(--ios-blue)' : 'transparent',
                  }}
                >
                  {done && <Check className="w-3 h-3 text-white" strokeWidth={3} />}
                </span>
                <span className={done ? 'line-through' : ''}>{item}</span>
              </button>
            );
          })}

          {safeLinks.map((url, idx) => {
            let displayHost = url;
            try {
              const parsed = new URL(url);
              displayHost = `${parsed.hostname.replace(/^www\./, '')}${parsed.pathname.length > 1 ? parsed.pathname.slice(0, 28) : ''}`;
            } catch {
              // keep raw
            }
            return (
              <a
                key={`${post.id}-lnk-${idx}`}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-2 min-h-[40px] sm:min-h-[34px] flex items-center justify-between gap-2 text-[12.5px] transition-colors hover:bg-[var(--ios-fill-secondary)]"
                style={{ color: 'var(--ios-blue)' }}
              >
                <span className="truncate font-medium">{displayHost}</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-75" />
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
};
