import React, { useState, useMemo } from 'react';
import { IosSheet } from '../ios/IosSheet';
import { IosSearchBar } from '../ios/IosSearchBar';
import { Hash, Pencil, Trash2, Check, X } from 'lucide-react';

interface TagManagerSheetProps {
  open: boolean;
  onClose: () => void;
  tags: { name: string; count: number }[];
  onRenameTag: (oldTag: string, newTag: string) => void;
  onDeleteTag: (tag: string) => void;
  onSelectTag?: (tag: string) => void;
}

export const TagManagerSheet: React.FC<TagManagerSheetProps> = ({
  open,
  onClose,
  tags,
  onRenameTag,
  onDeleteTag,
  onSelectTag,
}) => {
  const [search, setSearch] = useState('');
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^#+/, '');
    if (!q) return tags.slice(0, 150);
    return tags.filter(t => t.name.toLowerCase().includes(q)).slice(0, 150);
  }, [tags, search]);

  const commitRename = (oldTag: string) => {
    const cleaned = draft.trim().replace(/^#+/, '').toLowerCase();
    if (cleaned && cleaned !== oldTag) {
      onRenameTag(oldTag, cleaned);
    }
    setEditingTag(null);
    setDraft('');
  };

  return (
    <IosSheet open={open} onClose={onClose} title="Tag Manager" maxWidthClass="max-w-lg">
      <div className="space-y-3">
        <IosSearchBar
          value={search}
          onChange={setSearch}
          placeholder="Search or merge tags"
        />
        <p className="text-[11.5px] px-1" style={{ color: 'var(--ios-tertiary-label)' }}>
          Renaming a tag to an existing name automatically merges both tags across all posts.
        </p>

        <div className="ios-grouped divide-y" style={{ borderColor: 'var(--ios-separator)' }}>
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
              No tags found.
            </div>
          ) : (
            filtered.map(t => {
              const isEditing = editingTag === t.name;
              return (
                <div
                  key={t.name}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                  style={{ borderColor: 'var(--ios-separator)' }}
                >
                  {isEditing ? (
                    <form
                      onSubmit={e => {
                        e.preventDefault();
                        commitRename(t.name);
                      }}
                      className="flex items-center gap-2 flex-1 min-w-0"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={draft}
                        onChange={e => setDraft(e.target.value)}
                        className="ios-input flex-1 min-w-0 rounded-[8px] px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="submit"
                        className="w-8 h-8 rounded-full flex items-center justify-center ios-btn-primary shrink-0"
                        aria-label="Save tag name"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTag(null);
                          setDraft('');
                        }}
                        className="w-8 h-8 rounded-full flex items-center justify-center ios-btn-secondary shrink-0"
                        aria-label="Cancel rename"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTag?.(t.name);
                          onClose();
                        }}
                        className="flex items-center gap-2 min-w-0 text-left hover:underline"
                      >
                        <Hash className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-blue)' }} />
                        <span className="font-medium truncate" style={{ color: 'var(--ios-label)' }}>
                          {t.name}
                        </span>
                        <span
                          className="font-mono tabular-nums text-[11px] shrink-0"
                          style={{ color: 'var(--ios-tertiary-label)' }}
                        >
                          {t.count}
                        </span>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTag(t.name);
                            setDraft(t.name);
                          }}
                          className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)]"
                          style={{ color: 'var(--ios-secondary-label)' }}
                          aria-label={`Rename #${t.name}`}
                          title="Rename or merge tag"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTag(t.name)}
                          className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--ios-red-tint)]"
                          style={{ color: 'var(--ios-red)' }}
                          aria-label={`Delete #${t.name}`}
                          title="Remove tag from all posts"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </IosSheet>
  );
};
