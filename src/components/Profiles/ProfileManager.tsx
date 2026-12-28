import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Profile } from '../../types';
import { ProfileEditor } from './ProfileEditor';

interface ProfileManagerProps {
  profiles: Profile[];
  activeProfile: Profile | null;
  onSelectProfile: (profile: Profile) => void;
  onCreateProfile: (name: string, systemPrompt: string) => Profile;
  onUpdateProfile: (profile: Profile) => void;
  onDeleteProfile: (profileId: string) => void;
  onExportProfiles: () => string;
  onImportProfiles: (jsonData: string) => boolean;
}

export const ProfileManager: React.FC<ProfileManagerProps> = ({
  profiles,
  activeProfile,
  onSelectProfile,
  onCreateProfile,
  onUpdateProfile,
  onDeleteProfile,
  onExportProfiles,
  onImportProfiles,
}) => {
  const { t } = useTranslation();
  const [isCreating, setIsCreating] = useState(false);
  const [editingProfile, setEditingProfile] = useState<Profile | null>(null);

  const handleExport = (): void => {
    const data = onExportProfiles();
    const element = document.createElement('a');
    element.setAttribute('href', `data:text/json;charset=utf-8,${  encodeURIComponent(data)}`);
    element.setAttribute('download', 'profiles.json');
    element.style.display = 'none';
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  const handleImport = async (): Promise<void> => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e: unknown): Promise<void> => {
      const file = (e as { target: { files: File[] } }).target.files[0];
      if (file) {
        try {
          const text = await file.text();
          if (onImportProfiles(text)) {
            alert(t('profiles.importSuccess'));
          } else {
            alert(t('profiles.importError'));
          }
        } catch (error) {
          alert(`Error reading file: ${  error instanceof Error ? error.message : 'Unknown error'}`);
        }
      }
    };
    input.click();
  };

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-4 sm:p-8 max-w-4xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <h1 className="text-2xl font-bold text-zinc-800 dark:text-zinc-100">{t('sidebar.profiles')}</h1>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={handleExport}
              className="px-4 py-2 text-sm bg-gray-600 text-white rounded-lg hover:bg-zinc-700 dark:hover:bg-zinc-600 transition-colors"
            >
              {t('profiles.export')}
            </button>
            <button
              onClick={handleImport}
              className="px-4 py-2 text-sm bg-gray-600 text-white rounded-lg hover:bg-zinc-700 dark:hover:bg-zinc-600 transition-colors"
            >
              {t('profiles.import')}
            </button>
            <button
              onClick={() => setIsCreating(!isCreating)}
              className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg hover:bg-indigo-500 transition-colors"
            >
              {isCreating ? t('profiles.cancel') : `+ ${t('profiles.new')}`}
            </button>
          </div>
        </div>

        {isCreating && (
          <ProfileEditor
            profile={null}
            onSave={(name, systemPrompt) => {
              onCreateProfile(name, systemPrompt);
              setIsCreating(false);
            }}
            onCancel={() => setIsCreating(false)}
          />
        )}

        {editingProfile && (
          <ProfileEditor
            // Force a remount when the edit target changes: the editor's
            // useState initializers only run on mount, so without the key
            // it would keep showing profile A's values while saving into B.
            key={editingProfile.id}
            profile={editingProfile}
            onSave={(name, systemPrompt) => {
              onUpdateProfile({
                ...editingProfile,
                name,
                systemPrompt,
              });
              setEditingProfile(null);
            }}
            onCancel={() => setEditingProfile(null)}
          />
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {profiles.map((profile) => {
            const isActive = activeProfile?.id === profile.id;
            return (
            <div
              key={profile.id}
              className={`border-2 rounded-lg p-4 transition-all ${
                isActive
                  ? 'border-blue-600 bg-indigo-50 dark:bg-indigo-950/40'
                  : 'border-zinc-200 dark:border-zinc-700 hover:border-zinc-300 dark:hover:border-zinc-600'
              }`}
            >
              <div className="flex items-start justify-between gap-2 mb-3">
                {/* The selectable area is ONE real <button>. Before it was
                    <div role="button"> wrapping the edit/delete buttons -
                    nested interactive controls (axe nested-interactive,
                    WCAG 4.1.2). */}
                <button
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onSelectProfile(profile)}
                  className="flex-1 min-w-0 text-left cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <span className="block font-bold text-zinc-800 dark:text-zinc-100">{profile.name}</span>
                  {isActive && (
                    <span className="block text-xs text-green-700 dark:text-green-400 font-medium">{t('profiles.active')}</span>
                  )}
                  <span className="block text-sm text-zinc-600 dark:text-zinc-400 mt-2 mb-2 line-clamp-2">
                    {profile.systemPrompt}
                  </span>
                  <span className="block space-y-1 text-xs text-zinc-600 dark:text-zinc-400">
                    <span className="block">Temperature: {profile.temperature.toFixed(1)}</span>
                    <span className="block">Top-P: {profile.topP.toFixed(2)}</span>
                    <span className="block">Max Tokens: {profile.maxTokens}</span>
                  </span>
                </button>
                <div className="flex gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEditingProfile(profile)}
                    className="px-2 py-1 text-xs bg-blue-100 text-indigo-700 dark:text-indigo-300 rounded hover:bg-blue-200 transition-colors"
                  >
                    {t('profiles.edit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(t('profiles.deleteConfirm'))) {
                        onDeleteProfile(profile.id);
                      }
                    }}
                    className="px-2 py-1 text-xs bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 rounded hover:bg-red-100 dark:hover:bg-red-950/70 transition-colors"
                  >
                    {t('common.delete')}
                  </button>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
