'use client';

import { useEffect, useReducer, useState } from 'react';
import { asRecord, isString } from '@renkei/guards';
import { Button, Select, buttonClass, cardClass, insetClass } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import Modal from '@/components/modal';
import {
  chosenBuild,
  cliDialogReducer,
  closedCliDialog,
  downloadPath,
  fitsThisMachine,
  installLines,
  type CliBuild,
  type Machine,
} from './cli-card.model';

/** What this browser says of its machine; the processor only where the browser tells. */
function thisMachine(): Machine {
  const data: unknown = Reflect.get(navigator, 'userAgentData');
  const architecture = asRecord(data).architecture;
  return {
    userAgent: navigator.userAgent,
    ...(isString(architecture) ? { architecture } : {}),
  };
}

/**
 * The Renkei CLI: Renkei working in a folder on the person's own machine
 * (docs/cli.md). The card's Download opens a dialog on the build for the
 * machine the browser runs on — its system and its processor — with the
 * other builds a pick away and the lines to paste for the one shown.
 * Which build that is, and what the lines say, is cli-card.model.ts; the
 * page reads which builds this server has.
 */
export default function CliCard({ builds }: { builds: CliBuild[] }) {
  const [dialog, dispatch] = useReducer(cliDialogReducer, closedCliDialog);
  // The address is the browser's to say: known after mount.
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);

  const machine = dialog.open ? thisMachine() : null;
  const build = chosenBuild(builds, dialog);

  return (
    <div className={cardClass()} data-testid="cli-card">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-8">
        <div className="min-w-0 lg:flex-1">
          <div className="flex items-center gap-2">
            <Icon path={ICONS.computer} className="h-5 w-5" />
            <h2 className="font-semibold">Renkei CLI</h2>
          </div>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            Renkei working in a folder on your own machine: it reads, edits and runs your project
            there, with your connectors and permissions from here.
          </p>
        </div>
        {builds.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-400" data-testid="cli-card-none">
            This server has no builds of the CLI to hand out. From the source:{' '}
            <code>pnpm --filter @renkei/cli dist</code>.
          </p>
        ) : (
          <Button
            onClick={() => dispatch({ type: 'opened', builds, machine: thisMachine() })}
            data-testid="cli-card-open"
          >
            Download
          </Button>
        )}
      </div>

      {dialog.open && build && machine && (
        <Modal
          title="Download the Renkei CLI"
          size="lg"
          onClose={() => dispatch({ type: 'closed' })}
        >
          <label className="block text-sm font-medium" htmlFor="cli-build">
            Build
          </label>
          <Select
            id="cli-build"
            className="mt-1 w-full"
            value={build.file}
            onChange={(event) => dispatch({ type: 'chosen', file: event.target.value })}
          >
            {builds.map((each) => (
              <option key={each.file} value={each.file}>
                {each.label}
              </option>
            ))}
          </Select>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400" data-testid="cli-build-fit">
            {fitsThisMachine(builds, machine, dialog)
              ? 'This is the build for the computer you are on.'
              : 'Pick the system and processor of the computer you will run it on.'}
          </p>

          <a
            className={`${buttonClass('primary')} mt-4 inline-block`}
            href={downloadPath(build)}
            download
            data-testid="cli-download"
          >
            Download for {build.label}
          </a>

          <p className="mt-5 text-sm font-medium">Or from a terminal</p>
          <pre
            className={`${insetClass()} mt-1 overflow-x-auto p-3 text-xs`}
            data-testid="cli-install"
          >
            {installLines(build, origin)}
          </pre>
          <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
            <code>renkei login</code> opens this browser for you to accept the machine; on a remote
            machine, <code>renkei login --code</code> asks for a code the page shows instead.
          </p>
        </Modal>
      )}
    </div>
  );
}
