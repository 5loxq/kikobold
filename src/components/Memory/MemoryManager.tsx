import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MemoryEntry } from '../../types';
import {
  MEMORY_ENTRY_MAX_CHARS,
  MEMORY_FIELDS,
  MEMORY_TOTAL_MAX_CHARS,
  memoryFieldEntryId,
  totalMemoryChars,
} from '../../services/storage/MemoryStorage';
import { error as logError } from '../../services/logging';

interface MemoryManagerProps {
  memories: MemoryEntry[];
  onAddMemory: (content: string) => Promise<void>;
  onSetMemoryField: (fieldKey: string, content: string) => Promise<void>;
  onUpdateMemory: (entry: MemoryEntry) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
}

export const MemoryManager: React.FC<MemoryManagerProps> = ({
  memories,
  onAddMemory,
  onSetMemoryField,
  onUpdateMemory,
  onDeleteMemory,
}) => {
  const { t } = useTranslation();
  const [newContent, setNewContent] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  // Scope of the entry being edited (v4.3.52): always-on like every entry
  // before, or keyword sluice - injected only on keyword matches.
  const [editMode, setEditMode] = useState<'always' | 'keyword'>('always');
  const [editKeywords, setEditKeywords] = useState('');
  const [error, setError] = useState<string | null>(null);

  const customEntries = memories.filter((m) => !m.field);
  const totalChars = totalMemoryChars(memories);
  const totalLimitReached = totalChars >= MEMORY_TOTAL_MAX_CHARS;

  const fieldValue = (fieldKey: string): string =>
    memories.find((m) => m.id === memoryFieldEntryId(fieldKey))?.content ?? '';

  const handleAdd = async (): Promise<void> => {
    const content = newContent.trim();
    if (!content) {
      setError(t('memory.errorEmpty'));
      return;
    }
    try {
      await onAddMemory(content);
      setNewContent('');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save');
    }
  };

  const handleSaveEdit = async (entry: MemoryEntry): Promise<void> => {
    const content = editContent.trim();
    if (!content) {
      setError(t('memory.errorEmpty'));
      return;
    }
    try {
      const keywords = editKeywords
        .split(',')
        .map((keyword) => keyword.trim())
        .filter((keyword) => keyword.length > 0)
        .slice(0, 8);
      // A keyword scope without keywords would never inject anything -
      // silently fall back to always-on so the entry cannot vanish.
      const mode: MemoryEntry['mode'] = editMode === 'keyword' && keywords.length > 0 ? 'keyword' : 'always';
      await onUpdateMemory({
        ...entry,
        content,
        ...(mode === 'keyword' ? { mode, keywords } : { mode: undefined, keywords: undefined }),
      });
      setEditingId(null);
      setEditContent('');
      setEditKeywords('');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save');
    }
  };

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-4 sm:p-8 max-w-3xl mx-auto" data-tour="memory-page">
        <h2 className="text-2xl font-bold mb-2 text-zinc-800 dark:text-zinc-100">
          🧠 {t('memory.title')}
        </h2>
        <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed mb-6">
          {t('memory.introText')}
        </p>

        {/* Predefined fields */}
        <div className="bg-white dark:bg-zinc-900 rounded-2xl p-5 shadow-sm border border-zinc-200 dark:border-zinc-800 mb-4">
          <h3 className="text-sm font-semibold text-zinc-700 dark:text-zinc-200 mb-3">
            {t('memory.fieldsTitle')}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {MEMORY_FIELDS.map((field) => (
              <div key={field.key}>
                <label
                  htmlFor={`memory-field-${field.key}`}
                  className="block text-xs font-semibold text-zinc-600 dark:text-zinc-400 mb-1"
                >
                  {t(field.labelKey)}
                </label>
                <input
                  id={`memory-field-${field.key}`}
                  type="text"
                  defaultValue={fieldValue(field.key)}
                  key={`${field.key}-${fieldValue(field.key)}`}
                  placeholder={t(field.placeholderKey)}
                  maxLength={MEMORY_ENTRY_MAX_CHARS}
                  onBlur={(e) => {
                    const value = e.target.value;
                    if (value.trim() !== fieldValue(field.key)) {
                      onSetMemoryField(field.key, value).catch((err) => {
                        logError('Failed to save memory field:', err);
                        setError(err instanceof Error ? err.message : 'Failed to save');
                      });
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-zinc-500 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            ))}
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-3">
            {t('memory.fieldsHint')}
          </p>
        </div>

        {/* Add custom entry */}
        <div className="bg-white dark:bg-zinc-900 rounded-2xl p-5 shadow-sm border border-zinc-200 dark:border-zinc-800 mb-4">
          <label htmlFor="memory-new" className="block text-sm font-semibold text-zinc-700 dark:text-zinc-200 mb-2">
            {t('memory.newEntry')}
          </label>
          <textarea
            id="memory-new"
            value={newContent}
            onChange={(e) => setNewContent(e.target.value.slice(0, MEMORY_ENTRY_MAX_CHARS))}
            placeholder={t('memory.placeholder')}
            rows={3}
            className="w-full px-3 py-2 rounded-xl border border-zinc-500 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
            <span className="text-xs text-zinc-600 dark:text-zinc-400 tabular-nums">
              {newContent.length}/{MEMORY_ENTRY_MAX_CHARS}
              {totalLimitReached && ` · ${t('memory.totalLimitReached')}`}
            </span>
            <button
              onClick={() => void handleAdd()}
              disabled={!newContent.trim() || totalLimitReached}
              className="px-4 py-2 text-sm font-semibold rounded-xl bg-indigo-700 text-white hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
            >
              + {t('memory.add')}
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-4 text-sm px-3 py-2 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/60">
            {error}
          </div>
        )}

        {/* Custom entry list */}
        {customEntries.length === 0 ? (
          <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 shadow-sm border border-zinc-200 dark:border-zinc-800 text-center">
            <p className="text-zinc-600 dark:text-zinc-400 text-sm">{t('memory.empty')}</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {customEntries.map((entry) => (
              <li
                key={entry.id}
                className="bg-white dark:bg-zinc-900 rounded-2xl p-4 shadow-sm border border-zinc-200 dark:border-zinc-800"
              >
                {editingId === entry.id ? (
                  <div>
                    <textarea
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value.slice(0, MEMORY_ENTRY_MAX_CHARS))}
                      rows={3}
                      className="w-full px-3 py-2 rounded-xl border border-zinc-500 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
                    />
                    {/* Scope (v4.3.52): always-on or keyword sluice */}
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
                        {t('memory.scope')}
                      </span>
                      <div className="flex gap-1" role="group" aria-label={t('memory.scope')}>
                        <button
                          type="button"
                          onClick={(): void => setEditMode('always')}
                          aria-pressed={editMode === 'always'}
                          className={`px-3 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                            editMode === 'always'
                              ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                              : 'border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                          }`}
                        >
                          {t('memory.scopeAlways')}
                        </button>
                        <button
                          type="button"
                          onClick={(): void => setEditMode('keyword')}
                          aria-pressed={editMode === 'keyword'}
                          className={`px-3 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                            editMode === 'keyword'
                              ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                              : 'border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                          }`}
                        >
                          {t('memory.scopeKeyword')}
                        </button>
                      </div>
                    </div>
                    {editMode === 'keyword' && (
                      <input
                        type="text"
                        id={`memory-keywords-${entry.id}`}
                        value={editKeywords}
                        onChange={(e) => setEditKeywords(e.target.value)}
                        placeholder={t('memory.keywordsPlaceholder')}
                        aria-label={t('memory.scopeKeyword')}
                        className="w-full mt-2 px-3 py-2 rounded-xl border border-zinc-500 bg-white dark:bg-zinc-800 text-sm text-zinc-800 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    )}
                    <div className="flex items-center justify-between gap-2 mt-2">
                      <span className="text-xs text-zinc-600 dark:text-zinc-400 tabular-nums">
                        {editContent.length}/{MEMORY_ENTRY_MAX_CHARS}
                      </span>
                      <div className="flex gap-2">
                        <button
                          onClick={() => {
                            setEditingId(null);
                            setEditContent('');
                            setEditKeywords('');
                            setEditMode('always');
                            setError(null);
                          }}
                          className="px-3 py-1.5 text-sm rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
                        >
                          {t('common.cancel')}
                        </button>
                        <button
                          onClick={() => void handleSaveEdit(entry)}
                          className="px-3 py-1.5 text-sm rounded-xl bg-indigo-600 text-white hover:bg-indigo-500 transition-colors"
                        >
                          {t('memory.save')}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0 flex flex-col gap-1">
                      <p className="text-sm text-zinc-700 dark:text-zinc-200 whitespace-pre-wrap break-words">
                        {entry.content}
                      </p>
                      {entry.mode === 'keyword' && (
                        <span className="inline-flex items-center gap-1 self-start text-xs text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 px-2 py-0.5 rounded-full">
                          🏷️ {t('memory.keywordBadge', { keywords: (entry.keywords ?? []).join(', ') })}
                        </span>
                      )}
                    </div>
                    <div className="flex gap-1 flex-shrink-0">
                      <button
                        onClick={() => {
                          setEditingId(entry.id);
                          setEditContent(entry.content);
                          setEditMode(entry.mode === 'keyword' ? 'keyword' : 'always');
                          setEditKeywords((entry.keywords ?? []).join(', '));
                        }}
                        className="p-2 text-sm rounded-lg text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors"
                        aria-label={t('common.edit')}
                      >
                        ✏️
                      </button>
                      <button
                        onClick={() => void onDeleteMemory(entry.id).catch(() => setError(t('common.error')))}
                        className="p-2 text-sm rounded-lg text-zinc-600 dark:text-zinc-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                        aria-label={t('common.delete')}
                      >
                        🗑️
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {/* Usage indicator */}
        <p className="mt-4 text-xs text-zinc-600 dark:text-zinc-400">
          {t('memory.usage', { current: totalChars, max: MEMORY_TOTAL_MAX_CHARS })}
        </p>
      </div>
    </div>
  );
};
