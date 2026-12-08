'use client';

import { useEffect, useState } from 'react';
import { asRecord, isString } from '@renkei/guards';
import { buttonClass, cardClass, insetClass } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import {
  downloadPath,
  installLines,
  otherBuilds,
  suggestedBuild,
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
 * (docs/cli.md). The card offers the build for the machine the browser
 * runs on, the others beside it, and the lines to paste. Which build
 * leads and what the lines say is cli-card.model.ts; the page reads which
 * builds this server has.
 */
export default function CliCard({ builds }: { builds: CliBuild[] }) {
  // The machine and the address are the browser's to say: known after mount.
  const [machine, setMachine] = useState<Machine | null>(null);
  const [origin, setOrigin] = useState('');
  useEffect(() => {
    setMachine(thisMachine());
    setOrigin(window.location.origin);
  }, []);

  const suggested = machine ? suggestedBuild(builds, machine) : null;
  const others = otherBuilds(builds, suggested);
  const shown = suggested ?? builds[0] ?? null;

  return (
    <div className={cardClass()} data-testid="cli-card">
      <div className="flex items-center gap-2">
        <Icon path={ICONS.computer} className="h-5 w-5" />
        <h2 className="font-semibold">Renkei CLI</h2>
      </div>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
        Renkei working in a folder on your own machine: it reads, edits and runs your project there,
        with your connectors and permissions from here. Sign-in is one press of Accept in this
        browser.
      </p>

      {builds.length === 0 ? (
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-400" data-testid="cli-card-none">
          This server has no builds of the CLI to hand out. From the source:{' '}
          <code>pnpm --filter @renkei/cli dist</code>.
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {suggested && (
              <a
                className={buttonClass('primary')}
                href={downloadPath(suggested)}
                download
                data-testid="cli-card-download"
              >
                Download for {suggested.label}
              </a>
            )}
            {others.map((build) => (
              <a
                key={build.file}
                className={buttonClass('secondary', 'sm')}
                href={downloadPath(build)}
                download
              >
                {build.label}
              </a>
            ))}
          </div>
          {shown && origin && (
            <pre
              className={`${insetClass()} mt-3 overflow-x-auto text-xs`}
              data-testid="cli-card-install"
            >
              {installLines(shown, origin)}
            </pre>
          )}
        </>
      )}
    </div>
  );
}
