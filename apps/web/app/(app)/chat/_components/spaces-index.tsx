'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Modal from '@/components/modal';
import { Icon, ICONS } from '@/components/icons';
import { sendJsonFull } from '@/lib/fetch-json';
import type { SpaceListItem } from '@/lib/chat/sidebar';
import { DialogFooter } from './chat-nav';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { buttonClass, fieldClass } from '@renkei/ui';

export default function SpacesIndex({
  spaces,
  openNew,
}: {
  spaces: SpaceListItem[];
  openNew: boolean;
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(openNew);
  const newAnchor = useCoachAnchor('spaces-new');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setError(null);
    const result = await sendJsonFull<{ spaceId: string }>(`/api/spaces`, 'POST', {
      name: name.trim(),
      description: description.trim() || null,
    });
    setBusy(false);
    if (result.error || !result.data) {
      setError(result.error ?? 'The space could not be created.');
      return;
    }
    router.push(`/spaces/${result.data.spaceId}`);
    router.refresh();
  };

  const mine = spaces.filter((space) => space.role === 'owner');
  const shared = spaces.filter((space) => space.role !== 'owner');

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-gray-200 px-4 dark:border-gray-800">
        <h1 className="flex-1 text-sm font-semibold">Spaces</h1>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className={buttonClass()}
          {...newAnchor}
        >
          New space
        </button>
      </header>
      <div className="mx-auto max-w-3xl space-y-6 p-4">
        <p className="text-sm text-gray-600 dark:text-gray-400">
          A space is a shared workspace: instructions, files and memory that every chat inside it
          reads. Share one with colleagues and each of you chats with the same context.
        </p>
        <SpaceGroup title="Mine" spaces={mine} empty="You have no spaces yet." />
        <SpaceGroup
          title="Shared with me"
          spaces={shared}
          empty="Nothing has been shared with you."
        />
      </div>
      {creating ? (
        <Modal title="New space" onClose={() => setCreating(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
            className="space-y-3"
          >
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-gray-500">Name</span>
              <input
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={200}
                required
                className={fieldClass('sm')}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-gray-500">
                Description (optional)
              </span>
              <input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={2000}
                className={fieldClass('sm')}
              />
            </label>
            <DialogFooter
              busy={busy}
              error={error}
              label="Create"
              onCancel={() => setCreating(false)}
            />
          </form>
        </Modal>
      ) : null}
    </div>
  );
}

function SpaceGroup({
  title,
  spaces,
  empty,
}: {
  title: string;
  spaces: SpaceListItem[];
  empty: string;
}) {
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold tracking-wide text-gray-500 uppercase">{title}</h2>
      {spaces.length === 0 ? (
        <p className="text-sm text-gray-500">{empty}</p>
      ) : (
        <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-800 dark:border-gray-800">
          {spaces.map((space) => (
            <li key={space.id}>
              <Link
                href={`/spaces/${space.id}`}
                className="flex items-center gap-3 px-3 py-2.5 text-sm hover:bg-gray-50 dark:hover:bg-gray-900"
              >
                <Icon path={ICONS.folder} className="h-5 w-5 shrink-0 text-gray-400" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{space.name}</span>
                  {space.ownerName ? (
                    <span className="block text-xs text-gray-500">Shared by {space.ownerName}</span>
                  ) : null}
                </span>
                <Icon path={ICONS.chevron} className="h-4 w-4 text-gray-400" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
