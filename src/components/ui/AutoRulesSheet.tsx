import React, { useState } from 'react';
import { X, Plus, Trash2, Wand2, Play } from 'lucide-react';
import { AutoTagRule, Collection } from '../../types';
import { IosSwitch } from '../ios/IosInsetGroup';

interface AutoRulesSheetProps {
  open: boolean;
  rules: AutoTagRule[];
  collections: Collection[];
  onClose: () => void;
  onSaveRules: (next: AutoTagRule[]) => Promise<void> | void;
  onRunRulesNow: (rules: AutoTagRule[]) => Promise<number>;
}

export const AutoRulesSheet: React.FC<AutoRulesSheetProps> = ({
  open,
  rules,
  collections,
  onClose,
  onSaveRules,
  onRunRulesNow,
}) => {
  const [name, setName] = useState('');
  const [keywords, setKeywords] = useState('');
  const [creatorMatch, setCreatorMatch] = useState('');
  const [addTags, setAddTags] = useState('');
  const [addCollectionId, setAddCollectionId] = useState('');
  const [runResult, setRunResult] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  if (!open) return null;

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedTags = addTags
      .split(',')
      .map(t => t.replace(/^#/, '').trim().toLowerCase())
      .filter(Boolean);
    if (!name.trim() || (!keywords.trim() && !creatorMatch.trim())) return;
    if (parsedTags.length === 0 && !addCollectionId) return;

    const newRule: AutoTagRule = {
      id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim(),
      enabled: true,
      keywords: keywords.trim(),
      creatorMatch: creatorMatch.trim().replace(/^@/, '') || undefined,
      addTags: parsedTags,
      addCollectionId: addCollectionId || undefined,
      createdAt: Date.now(),
    };
    await onSaveRules([newRule, ...rules]);
    setName('');
    setKeywords('');
    setCreatorMatch('');
    setAddTags('');
    setAddCollectionId('');
  };

  const handleRunAll = async () => {
    setRunning(true);
    setRunResult(null);
    try {
      const updatedCount = await onRunRulesNow(rules);
      setRunResult(
        updatedCount > 0
          ? `Updated ${updatedCount} existing ${updatedCount === 1 ? 'post' : 'posts'}.`
          : 'All matching posts already have those tags and folders.'
      );
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Auto-tagging rules"
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="ios-card rounded-[24px] w-full max-w-xl max-h-[86dvh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div
          className="px-5 py-4 border-b flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <div className="flex items-center gap-2">
            <Wand2 className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />
            <h3 className="text-[15px] font-bold" style={{ color: 'var(--ios-label)' }}>
              Auto-Tag &amp; Folder Rules
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close auto-tagging rules"
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)]"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <form onSubmit={e => void handleAddRule(e)} className="rounded-[14px] p-3.5 space-y-2.5" style={{ backgroundColor: 'var(--ios-fill-secondary)' }}>
            <div className="text-xs font-semibold" style={{ color: 'var(--ios-label)' }}>
              New rule
            </div>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Rule name (e.g., Recipes)"
              className="ios-input w-full px-3 py-2 rounded-[10px] text-xs"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={keywords}
                onChange={e => setKeywords(e.target.value)}
                placeholder="Keywords (comma separated)"
                className="ios-input w-full px-3 py-2 rounded-[10px] text-xs"
              />
              <input
                type="text"
                value={creatorMatch}
                onChange={e => setCreatorMatch(e.target.value)}
                placeholder="Creator (@optional)"
                className="ios-input w-full px-3 py-2 rounded-[10px] text-xs"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={addTags}
                onChange={e => setAddTags(e.target.value)}
                placeholder="Add tags (e.g., food, quick)"
                className="ios-input w-full px-3 py-2 rounded-[10px] text-xs"
              />
              <select
                value={addCollectionId}
                onChange={e => setAddCollectionId(e.target.value)}
                className="ios-input w-full px-3 py-2 rounded-[10px] text-xs"
              >
                <option value="">No collection</option>
                {collections.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="ios-btn-primary px-3.5 py-2 rounded-[10px] text-xs font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add rule</span>
            </button>
          </form>

          {runResult && (
            <div className="rounded-[10px] px-3 py-2 text-xs font-medium" style={{ backgroundColor: 'var(--ios-blue-tint)', color: 'var(--ios-blue)' }}>
              {runResult}
            </div>
          )}

          {rules.length === 0 ? (
            <div className="text-center py-6 text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
              No rules yet. Matching rules run automatically on new imports and can organize existing saves retroactively.
            </div>
          ) : (
            <div className="space-y-2">
              {rules.map(rule => {
                const colName = rule.addCollectionId
                  ? collections.find(c => c.id === rule.addCollectionId)?.name
                  : undefined;
                return (
                  <div
                    key={rule.id}
                    className="rounded-[12px] border px-3.5 py-3 flex items-center justify-between gap-3 text-xs"
                    style={{ borderColor: 'var(--ios-separator)', backgroundColor: 'var(--ios-surface-solid)' }}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold truncate" style={{ color: 'var(--ios-label)' }}>
                        {rule.name}
                      </div>
                      <div className="text-[11px] truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                        If {rule.creatorMatch ? `@${rule.creatorMatch} ` : ''}
                        {rule.keywords ? `"${rule.keywords}"` : ''} →{' '}
                        {rule.addTags.map(t => `#${t}`).join(' ')}
                        {colName ? ` · Folder: ${colName}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <IosSwitch
                        checked={rule.enabled}
                        onChange={checked =>
                          void onSaveRules(rules.map(r => (r.id === rule.id ? { ...r, enabled: checked } : r)))
                        }
                        ariaLabel={`Toggle rule ${rule.name}`}
                      />
                      <button
                        type="button"
                        onClick={() => void onSaveRules(rules.filter(r => r.id !== rule.id))}
                        aria-label={`Delete rule ${rule.name}`}
                        className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-red-tint)]"
                        style={{ color: 'var(--ios-red)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div
          className="px-5 py-3.5 border-t flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <button
            type="button"
            disabled={rules.length === 0 || running}
            onClick={() => void handleRunAll()}
            className="ios-btn-tinted px-3.5 py-2 rounded-[10px] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Running…' : 'Run on existing posts'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ios-btn-secondary px-4 py-2 rounded-[10px] text-xs font-semibold"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
