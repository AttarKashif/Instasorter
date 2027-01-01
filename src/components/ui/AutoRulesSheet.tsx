import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  X,
  Plus,
  Trash2,
  Wand2,
  Play,
  Hash,
  Sparkles,
  FolderSync,
  Pencil,
  Check,
  Merge,
} from 'lucide-react';
import { AutoTagRule, Collection, Post } from '../../types';
import {
  BUILT_IN_AUTO_RULE_PRESETS,
  consolidateSimilarFolders,
  countRuleMatches,
  createRuleFromPreset,
} from '../../utils/autoRules';
import { backdropVariants, dialogDesktopVariants } from '../../utils/motion';
import { IosSwitch } from '../ios/IosInsetGroup';

interface AutoRulesSheetProps {
  open: boolean;
  rules: AutoTagRule[];
  collections: Collection[];
  posts?: Post[];
  autoOrganizeByTags?: boolean;
  onToggleAutoOrganizeByTags?: (enabled: boolean) => void;
  onClose: () => void;
  onSaveRules: (next: AutoTagRule[]) => Promise<void> | void;
  onRunRulesNow: (rules: AutoTagRule[]) => Promise<number>;
  onExtractHashtags?: () => Promise<{ modifiedCount: number; tagsAddedCount: number }>;
  onOrganizeByTags?: () => Promise<{
    modifiedPostsCount: number;
    createdFoldersCount: number;
    assignedLinksCount: number;
    mergedFoldersCount?: number;
  }>;
  onConsolidateFolders?: () => Promise<{
    mergedFoldersCount: number;
    movedPostsCount: number;
  }>;
  onAutoTagAndOrganizeAll?: (rules: AutoTagRule[]) => Promise<{
    hashtagsAddedCount: number;
    tagsModifiedPostsCount: number;
    filedPostsCount: number;
    createdFoldersCount: number;
    mergedFoldersCount?: number;
  }>;
}

export const AutoRulesSheet: React.FC<AutoRulesSheetProps> = ({
  open,
  rules,
  collections,
  posts = [],
  autoOrganizeByTags = true,
  onToggleAutoOrganizeByTags,
  onClose,
  onSaveRules,
  onRunRulesNow,
  onExtractHashtags,
  onOrganizeByTags,
  onConsolidateFolders,
  onAutoTagAndOrganizeAll,
}) => {
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [keywords, setKeywords] = useState('');
  const [excludeKeywords, setExcludeKeywords] = useState('');
  const [matchMode, setMatchMode] = useState<'any' | 'all'>('any');
  const [mediaTypeFilter, setMediaTypeFilter] = useState<'all' | 'image' | 'video' | 'carousel'>('all');
  const [creatorMatch, setCreatorMatch] = useState('');
  const [addTags, setAddTags] = useState('');
  const [addCollectionId, setAddCollectionId] = useState('');
  const [autoCreateFolder, setAutoCreateFolder] = useState(true);
  const [runResult, setRunResult] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<null | 'all' | 'rules' | 'hashtags' | 'folders' | 'merge'>(null);

  const consolidationPreview = useMemo(() => {
    if (!open || collections.length < 2) return null;
    const res = consolidateSimilarFolders(posts, collections, {
      autoFoldersOnly: false,
      renameToCanonical: true,
    });
    return res.mergedFoldersCount > 0 ? res : null;
  }, [open, posts, collections]);

  const existingRuleNames = useMemo(
    () => new Set(rules.map(r => r.name.trim().toLowerCase())),
    [rules]
  );

  const ruleMatchCounts = useMemo(() => {
    const map = new Map<string, number>();
    if (!open || posts.length === 0) return map;
    for (const rule of rules) {
      map.set(rule.id, countRuleMatches(posts, rule, true));
    }
    return map;
  }, [open, posts, rules]);

  const draftPreviewCount = useMemo(() => {
    if (!open || posts.length === 0) return null;
    if (!keywords.trim() && !creatorMatch.trim()) return null;
    const draft: AutoTagRule = {
      id: 'draft',
      name: name.trim() || 'Draft',
      enabled: true,
      keywords: keywords.trim(),
      excludeKeywords: excludeKeywords.trim() || undefined,
      matchMode,
      mediaTypeFilter,
      creatorMatch: creatorMatch.trim().replace(/^@/, '') || undefined,
      addTags: [],
      createdAt: 0,
    };
    return countRuleMatches(posts, draft, true);
  }, [open, posts, name, keywords, excludeKeywords, matchMode, mediaTypeFilter, creatorMatch]);

  const resetForm = () => {
    setEditingRuleId(null);
    setName('');
    setKeywords('');
    setExcludeKeywords('');
    setMatchMode('any');
    setMediaTypeFilter('all');
    setCreatorMatch('');
    setAddTags('');
    setAddCollectionId('');
    setAutoCreateFolder(true);
  };

  const handleStartEdit = (rule: AutoTagRule) => {
    setEditingRuleId(rule.id);
    setName(rule.name);
    setKeywords(rule.keywords || '');
    setExcludeKeywords(rule.excludeKeywords || '');
    setMatchMode(rule.matchMode || 'any');
    setMediaTypeFilter(rule.mediaTypeFilter || 'all');
    setCreatorMatch(rule.creatorMatch || '');
    setAddTags(rule.addTags.join(', '));
    setAddCollectionId(rule.addCollectionId || '');
    setAutoCreateFolder(rule.autoCreateFolder !== false);
    setRunResult(null);
  };

  const handleSubmitRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedTags = Array.from(
      new Set(
        addTags
          .split(',')
          .map(t => t.replace(/^#/, '').trim().toLowerCase())
          .filter(Boolean)
      )
    );
    if (!name.trim() || (!keywords.trim() && !creatorMatch.trim())) return;
    if (parsedTags.length === 0 && !addCollectionId && !autoCreateFolder) return;

    const existing = editingRuleId ? rules.find(r => r.id === editingRuleId) : undefined;
    const ruleData: AutoTagRule = {
      id: existing ? existing.id : `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim(),
      enabled: existing ? existing.enabled : true,
      keywords: keywords.trim(),
      excludeKeywords: excludeKeywords.trim() || undefined,
      matchMode,
      mediaTypeFilter: mediaTypeFilter === 'all' ? undefined : mediaTypeFilter,
      creatorMatch: creatorMatch.trim().replace(/^@/, '') || undefined,
      addTags: parsedTags,
      addCollectionId: addCollectionId || undefined,
      autoCreateFolder: addCollectionId ? false : autoCreateFolder,
      createdAt: existing ? existing.createdAt : Date.now(),
    };

    if (existing) {
      await onSaveRules(rules.map(r => (r.id === existing.id ? ruleData : r)));
      setRunResult(`Updated rule "${ruleData.name}".`);
    } else {
      await onSaveRules([ruleData, ...rules]);
      setRunResult(`Added rule "${ruleData.name}". Tap "Auto-tag & sort all" to apply it.`);
    }
    resetForm();
  };

  const handleAddPreset = async (presetId: string) => {
    const preset = BUILT_IN_AUTO_RULE_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    if (existingRuleNames.has(preset.name.toLowerCase())) return;
    const rule = createRuleFromPreset(preset);
    await onSaveRules([rule, ...rules]);
    setRunResult(`Added "${preset.name}" with automatic folder filing.`);
  };

  const handleAddAllPresets = async () => {
    const missing = BUILT_IN_AUTO_RULE_PRESETS.filter(
      p => !existingRuleNames.has(p.name.toLowerCase())
    );
    if (missing.length === 0) return;
    const created = missing.map(createRuleFromPreset);
    await onSaveRules([...created, ...rules]);
    setRunResult(`Added ${created.length} starter rules with folder filing. Zero Instagram requests.`);
  };

  const handleRunRules = async () => {
    setBusyAction('rules');
    setRunResult(null);
    try {
      const updatedCount = await onRunRulesNow(rules);
      setRunResult(
        updatedCount > 0
          ? `Updated ${updatedCount} existing ${updatedCount === 1 ? 'post' : 'posts'}.`
          : 'All matching posts already have those tags and folders.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleExtractTags = async () => {
    if (!onExtractHashtags) return;
    setBusyAction('hashtags');
    setRunResult(null);
    try {
      const { modifiedCount, tagsAddedCount } = await onExtractHashtags();
      setRunResult(
        modifiedCount > 0
          ? `Extracted ${tagsAddedCount} #hashtag${tagsAddedCount === 1 ? '' : 's'} across ${modifiedCount} ${modifiedCount === 1 ? 'post' : 'posts'}.`
          : 'All clean caption hashtags are already saved as tags.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleOrganizeFolders = async () => {
    if (!onOrganizeByTags) return;
    setBusyAction('folders');
    setRunResult(null);
    try {
      const res = await onOrganizeByTags();
      const parts: string[] = [];
      if (res.mergedFoldersCount && res.mergedFoldersCount > 0) {
        parts.push(`Merged ${res.mergedFoldersCount} similar folder${res.mergedFoldersCount === 1 ? '' : 's'}`);
      }
      if (res.modifiedPostsCount > 0 || res.createdFoldersCount > 0) {
        parts.push(
          `Filed ${res.modifiedPostsCount} ${res.modifiedPostsCount === 1 ? 'post' : 'posts'} into category folders${res.createdFoldersCount > 0 ? ` (${res.createdFoldersCount} new)` : ''}`
        );
      }
      setRunResult(
        parts.length > 0
          ? `${parts.join(' · ')}.`
          : 'Every tagged post is already saved in its broad category folder.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleConsolidateNow = async () => {
    if (!onConsolidateFolders) return;
    setBusyAction('merge');
    setRunResult(null);
    try {
      const res = await onConsolidateFolders();
      setRunResult(
        res.mergedFoldersCount > 0
          ? `Merged ${res.mergedFoldersCount} similar folder${res.mergedFoldersCount === 1 ? '' : 's'} and moved ${res.movedPostsCount} ${res.movedPostsCount === 1 ? 'post' : 'posts'} cleanly.`
          : 'No duplicate or similar category folders found.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunAllAndOrganize = async () => {
    if (!onAutoTagAndOrganizeAll) {
      await handleRunRules();
      return;
    }
    setBusyAction('all');
    setRunResult(null);
    try {
      const res = await onAutoTagAndOrganizeAll(rules);
      const parts: string[] = [];
      if (res.mergedFoldersCount && res.mergedFoldersCount > 0) {
        parts.push(`${res.mergedFoldersCount} similar folders merged`);
      }
      if (res.hashtagsAddedCount > 0) parts.push(`${res.hashtagsAddedCount} #hashtags pulled`);
      if (res.tagsModifiedPostsCount > 0) parts.push(`${res.tagsModifiedPostsCount} posts tagged`);
      if (res.filedPostsCount > 0) {
        parts.push(
          `${res.filedPostsCount} filed into category folders${res.createdFoldersCount > 0 ? ` (${res.createdFoldersCount} new)` : ''}`
        );
      }
      setRunResult(
        parts.length > 0
          ? `Done: ${parts.join(' · ')}.`
          : 'Everything is already tagged and grouped into clean category folders.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const remainingPresets = BUILT_IN_AUTO_RULE_PRESETS.filter(
    p => !existingRuleNames.has(p.name.toLowerCase())
  );

  const isBusy = busyAction !== null;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="auto-rules-backdrop"
          variants={backdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          role="dialog"
          aria-modal="true"
          aria-label="Auto-tagging and folder rules"
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
          onClick={onClose}
        >
          <motion.div
            key="auto-rules-panel"
            variants={dialogDesktopVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="ios-card rounded-[24px] w-full max-w-xl max-h-[88dvh] flex flex-col overflow-hidden will-change-transform"
            onClick={e => e.stopPropagation()}
          >
            <div
              className="px-5 py-4 border-b flex items-center justify-between gap-2 shrink-0"
              style={{ borderColor: 'var(--ios-separator)' }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Wand2 className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-blue)' }} />
                <div className="min-w-0">
                  <h3 className="text-[15px] font-bold truncate" style={{ color: 'var(--ios-label)' }}>
                    Auto-Tag &amp; Folder Organizer
                  </h3>
                  <p className="text-[11px] truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                    Runs offline on captions, notes, location, and tags — zero Instagram requests
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close auto-tagging rules"
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] shrink-0"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {onToggleAutoOrganizeByTags && (
                <div
                  className="rounded-[14px] px-3.5 py-3 flex items-center justify-between gap-3 border"
                  style={{
                    borderColor: 'var(--ios-separator)',
                    backgroundColor: 'var(--ios-surface-solid)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold" style={{ color: 'var(--ios-label)' }}>
                      Group similar tags into one category folder
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                      Related tags like #fitness, #gym, #bodybuilding &amp; #legday go into one Fitness folder instead of 100s of tiny folders
                    </div>
                  </div>
                  <IosSwitch
                    checked={autoOrganizeByTags}
                    onChange={onToggleAutoOrganizeByTags}
                    ariaLabel="Group similar tags into one category folder"
                  />
                </div>
              )}

              {consolidationPreview && onConsolidateFolders && (
                <div
                  className="rounded-[14px] px-3.5 py-3 flex items-center justify-between gap-3 border"
                  style={{
                    borderColor: 'var(--ios-blue)',
                    backgroundColor: 'var(--ios-blue-tint)',
                  }}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[12.5px] font-semibold" style={{ color: 'var(--ios-label)' }}>
                      {consolidationPreview.mergedFoldersCount} similar{' '}
                      {consolidationPreview.mergedFoldersCount === 1 ? 'folder' : 'folders'} can be merged
                    </div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--ios-secondary-label)' }}>
                      {consolidationPreview.groups
                        .slice(0, 2)
                        .map(g => `${g.mergedNames.slice(0, 2).join(', ')} → ${g.keeperName}`)
                        .join(' · ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleConsolidateNow()}
                    className="ios-btn-primary px-3 py-1.5 rounded-[10px] text-xs font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-45"
                  >
                    <Merge className="w-3.5 h-3.5" />
                    <span>{busyAction === 'merge' ? 'Merging…' : 'Merge'}</span>
                  </button>
                </div>
              )}

              {remainingPresets.length > 0 && (
                <div
                  className="rounded-[14px] p-3.5 space-y-2.5"
                  style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--ios-label)' }}>
                      <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--ios-blue)' }} />
                      <span>One-tap starter presets</span>
                    </div>
                    {remainingPresets.length > 1 && (
                      <button
                        type="button"
                        onClick={() => void handleAddAllPresets()}
                        className="text-[11px] font-semibold hover:opacity-75"
                        style={{ color: 'var(--ios-blue)' }}
                      >
                        Add all ({remainingPresets.length})
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {remainingPresets.map(preset => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => void handleAddPreset(preset.id)}
                        className="rounded-[10px] border px-2.5 py-2 text-left hover:bg-[var(--ios-fill)] transition-colors flex items-center justify-between gap-2"
                        style={{
                          borderColor: 'var(--ios-separator)',
                          backgroundColor: 'var(--ios-surface-solid)',
                        }}
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] font-semibold truncate" style={{ color: 'var(--ios-label)' }}>
                            {preset.name}
                          </div>
                          <div className="text-[10.5px] truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                            {preset.addTags.map(t => `#${t}`).join(' ')}
                          </div>
                        </div>
                        <Plus className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-blue)' }} />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <form
                onSubmit={e => void handleSubmitRule(e)}
                className="rounded-[14px] p-3.5 space-y-2.5"
                style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold" style={{ color: 'var(--ios-label)' }}>
                    {editingRuleId ? 'Edit rule' : 'New custom rule'}
                  </div>
                  <div className="flex items-center gap-2">
                    {draftPreviewCount !== null && (
                      <span
                        className="text-[11px] font-medium tabular-nums"
                        style={{ color: 'var(--ios-blue)' }}
                      >
                        Matches {draftPreviewCount.toLocaleString()} {draftPreviewCount === 1 ? 'post' : 'posts'}
                      </span>
                    )}
                    {editingRuleId && (
                      <button
                        type="button"
                        onClick={resetForm}
                        className="text-[11px] font-medium hover:opacity-75"
                        style={{ color: 'var(--ios-secondary-label)' }}
                      >
                        Cancel edit
                      </button>
                    )}
                  </div>
                </div>

                <input
                  type="text"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Rule & folder name (e.g., Recipes)"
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
                    value={excludeKeywords}
                    onChange={e => setExcludeKeywords(e.target.value)}
                    placeholder="Exclude words (optional)"
                    className="ios-input w-full px-3 py-2 rounded-[10px] text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={matchMode}
                    onChange={e => setMatchMode(e.target.value as 'any' | 'all')}
                    aria-label="Keyword match mode"
                    className="ios-input w-full px-3 py-2 rounded-[10px] text-xs"
                  >
                    <option value="any">Match any word</option>
                    <option value="all">Match all words</option>
                  </select>
                  <select
                    value={mediaTypeFilter}
                    onChange={e =>
                      setMediaTypeFilter(e.target.value as 'all' | 'image' | 'video' | 'carousel')
                    }
                    aria-label="Media type filter"
                    className="ios-input w-full px-3 py-2 rounded-[10px] text-xs"
                  >
                    <option value="all">All post types</option>
                    <option value="video">Reels / Videos</option>
                    <option value="image">Photos only</option>
                    <option value="carousel">Carousels only</option>
                  </select>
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
                    aria-label="Target collection folder"
                    className="ios-input w-full px-3 py-2 rounded-[10px] text-xs"
                  >
                    <option value="">Auto-match / create folder</option>
                    {collections.map(c => (
                      <option key={c.id} value={c.id}>
                        Folder: {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {!addCollectionId && (
                  <label
                    className="flex items-center gap-2 text-[11.5px] select-none cursor-pointer"
                    style={{ color: 'var(--ios-secondary-label)' }}
                  >
                    <input
                      type="checkbox"
                      checked={autoCreateFolder}
                      onChange={e => setAutoCreateFolder(e.target.checked)}
                      className="rounded accent-[var(--ios-blue)]"
                    />
                    <span>Create or reuse a collection folder named after this rule</span>
                  </label>
                )}

                <button
                  type="submit"
                  className="ios-btn-primary px-3.5 py-2 rounded-[10px] text-xs font-semibold flex items-center gap-1.5"
                >
                  {editingRuleId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>{editingRuleId ? 'Save changes' : 'Add rule'}</span>
                </button>
              </form>

              {runResult && (
                <div
                  className="rounded-[10px] px-3 py-2 text-xs font-medium"
                  style={{ backgroundColor: 'var(--ios-blue-tint)', color: 'var(--ios-blue)' }}
                >
                  {runResult}
                </div>
              )}

              {rules.length === 0 ? (
                <div className="text-center py-4 text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                  Pick a preset above or create your own rule. Rules tag posts and file them into matching collection folders offline.
                </div>
              ) : (
                <div className="space-y-2">
                  <AnimatePresence initial={false}>
                    {rules.map(rule => {
                      const colName = rule.addCollectionId
                        ? collections.find(c => c.id === rule.addCollectionId)?.name
                        : rule.autoCreateFolder !== false
                        ? rule.name
                        : undefined;
                      const matchCount = ruleMatchCounts.get(rule.id);
                      const typeLabel =
                        rule.mediaTypeFilter && rule.mediaTypeFilter !== 'all'
                          ? rule.mediaTypeFilter === 'video'
                            ? 'Reels'
                            : rule.mediaTypeFilter === 'image'
                            ? 'Photos'
                            : 'Carousels'
                          : null;
                      return (
                        <motion.div
                          key={rule.id}
                          layout="position"
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
                          transition={{ duration: 0.18 }}
                          className="rounded-[12px] border px-3.5 py-3 flex items-center justify-between gap-3 text-xs"
                          style={{
                            borderColor: 'var(--ios-separator)',
                            backgroundColor: 'var(--ios-surface-solid)',
                          }}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-semibold truncate" style={{ color: 'var(--ios-label)' }}>
                                {rule.name}
                              </span>
                              {typeof matchCount === 'number' && (
                                <span
                                  className="text-[10.5px] font-medium tabular-nums shrink-0"
                                  style={{ color: 'var(--ios-tertiary-label)' }}
                                >
                                  {matchCount.toLocaleString()} match{matchCount === 1 ? '' : 'es'}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                              {typeLabel ? `${typeLabel} · ` : ''}
                              {rule.matchMode === 'all' ? 'All of ' : ''}
                              {rule.creatorMatch ? `@${rule.creatorMatch} ` : ''}
                              {rule.keywords ? `"${rule.keywords}"` : ''}
                              {rule.excludeKeywords ? ` (not "${rule.excludeKeywords}")` : ''} →{' '}
                              {rule.addTags.map(t => `#${t}`).join(' ')}
                              {colName ? ` · Folder: ${colName}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <IosSwitch
                              checked={rule.enabled}
                              onChange={checked =>
                                void onSaveRules(
                                  rules.map(r => (r.id === rule.id ? { ...r, enabled: checked } : r))
                                )
                              }
                              ariaLabel={`Toggle rule ${rule.name}`}
                            />
                            <button
                              type="button"
                              onClick={() => handleStartEdit(rule)}
                              aria-label={`Edit rule ${rule.name}`}
                              className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)]"
                              style={{ color: 'var(--ios-secondary-label)' }}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (editingRuleId === rule.id) resetForm();
                                void onSaveRules(rules.filter(r => r.id !== rule.id));
                              }}
                              aria-label={`Delete rule ${rule.name}`}
                              className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-red-tint)]"
                              style={{ color: 'var(--ios-red)' }}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              )}
            </div>

            <div
              className="px-5 py-3.5 border-t flex flex-wrap items-center justify-between gap-2 shrink-0"
              style={{ borderColor: 'var(--ios-separator)' }}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {onAutoTagAndOrganizeAll ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleRunAllAndOrganize()}
                    className="ios-btn-primary px-3.5 py-2 rounded-[10px] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{busyAction === 'all' ? 'Organizing…' : 'Auto-tag & sort all'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={rules.length === 0 || isBusy}
                    onClick={() => void handleRunRules()}
                    className="ios-btn-tinted px-3.5 py-2 rounded-[10px] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{busyAction === 'rules' ? 'Running…' : 'Run rules'}</span>
                  </button>
                )}

                {onOrganizeByTags && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleOrganizeFolders()}
                    className="ios-btn-tinted px-3 py-2 rounded-[10px] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
                  >
                    <FolderSync className="w-3.5 h-3.5" />
                    <span>{busyAction === 'folders' ? 'Sorting…' : 'Sort folders'}</span>
                  </button>
                )}

                {onExtractHashtags && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleExtractTags()}
                    className="ios-btn-secondary px-3 py-2 rounded-[10px] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
                  >
                    <Hash className="w-3.5 h-3.5" />
                    <span>{busyAction === 'hashtags' ? 'Scanning…' : 'Pull #hashtags'}</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="ios-btn-secondary px-4 py-2 rounded-[10px] text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
