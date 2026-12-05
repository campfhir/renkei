import React from 'react';
import { redirect, notFound } from 'next/navigation';
import Link from 'next/link';
import { getInstance } from '@renkei/connector-admanager';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import InstanceConfigForm from './instance-config-form';
import InstanceAudience from '../../connectors/[configKey]/instance-audience';

/**
 * One ADManager Plus instance's management page: connection details,
 * nothing else. There is deliberately no access management here — every
 * person connects the instance with their own ADManager Plus authtoken
 * on the connectors page, and ADManager Plus's own token scope and the
 * technician's delegated rights decide what that account may do.
 */
export default async function AdminAdManagerInstancePage({
  params,
}: {
  params: Promise<{ instanceId: string }>;
}): Promise<React.ReactNode> {
  const { instanceId } = await params;
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    redirect(`/admin`);
  }

  const instance = await getInstance(instanceId);
  if (!instance.ok || !instance.val) notFound();

  const summary = instance.val.summary;
  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <Link
          href={`/admin/admanager`}
          className="text-sm text-blue-600 hover:underline dark:text-blue-400"
        >
          ← ADManager Plus
        </Link>
        <h1 className="mb-1 mt-2 text-xl font-bold">{summary.name}</h1>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {summary.environment} · {summary.baseUrl}
        </p>
      </div>

      <section>
        <h2 className="mb-1 text-lg font-semibold">Connection</h2>
        <p className="mb-2 text-sm text-gray-600 dark:text-gray-400">
          Where the server lives and how its certificate is trusted. Who can use it is not decided
          here: everyone connects it with their own ADManager Plus authtoken from the Connectors
          page, and the server judges each account.
        </p>
        <InstanceConfigForm instanceId={instanceId} />
      </section>

      <InstanceAudience product="admanager" instanceId={instanceId} label="this server" />
    </div>
  );
}
