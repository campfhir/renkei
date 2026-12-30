'use client';

/**
 * A file the panel beside the chat only shows: a picture, a PDF's pages,
 * or, for a kind nothing here draws, a line saying so with its download.
 * The editor (document-editor.tsx) hands every file it cannot change to
 * this.
 */

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Badge, IconButton, buttonClass } from '@renkei/ui';
import DownloadLink from '@/components/download-link';
import { Icon, ICONS } from '@/components/icons';
import { chatClient } from '@/lib/chat/client';
import { clientLogger } from '@/lib/client-logger';
import { viewKind } from '@/lib/chat/file-view';
import type { AttachmentView } from '@/lib/chat/views';

/** Pages drawn at most: a longer PDF is downloaded to be read whole. */
const MAX_PAGES = 50;
const PAGE_WIDTH = 816;

type Load = 'loading' | 'done' | 'failed';

function Unavailable({ children }: { children: string }) {
  return (
    <p className="py-16 text-center text-sm text-gray-500" data-testid="file-viewer-message">
      {children}
    </p>
  );
}

function Picture({ url, alt }: { url: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Unavailable>File not available</Unavailable>;
  return (
    <img
      src={url}
      alt={alt}
      onError={() => setFailed(true)}
      data-testid="file-viewer-image"
      className="mx-auto block h-auto max-w-full rounded-sm bg-white shadow-md"
    />
  );
}

function PdfPages({ url }: { url: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<Load>('loading');
  const [more, setMore] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
          import.meta.url
        ).toString();
        const response = await fetch(url, { credentials: 'same-origin' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await response.arrayBuffer()) })
          .promise;
        const shown = Math.min(doc.numPages, MAX_PAGES);
        for (let number = 1; number <= shown; number += 1) {
          const page = await doc.getPage(number);
          const target = host.current;
          if (cancelled || !target) return;
          const natural = page.getViewport({ scale: 1 });
          // Painted at twice the page's CSS size: sharp once fitted to the panel.
          const viewport = page.getViewport({ scale: (PAGE_WIDTH / natural.width) * 2 });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.className = 'mx-auto mb-3 block h-auto w-full max-w-3xl bg-white shadow-md';
          canvas.setAttribute('aria-label', `Page ${number}`);
          target.append(canvas);
          await page.render({ canvas, viewport }).promise;
        }
        if (cancelled) return;
        setMore(doc.numPages - shown);
        setState('done');
      } catch (error) {
        if (cancelled) return;
        clientLogger.warn('chat/file-viewer', 'a PDF could not be drawn', error, {
          path: url.split('?')[0],
        });
        setState('failed');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);
  if (state === 'failed') return <Unavailable>File not available</Unavailable>;
  return (
    <>
      <div ref={host} data-testid="file-viewer-pages" />
      {state === 'loading' ? <Unavailable>Opening…</Unavailable> : null}
      {more > 0 ? (
        <p className="pb-4 text-center text-xs text-gray-500">
          {more} more page{more === 1 ? '' : 's'}: download to read them.
        </p>
      ) : null}
    </>
  );
}

export default function FileViewer({
  artifact,
  onClose,
  fullPage = false,
}: {
  artifact: AttachmentView;
  onClose: () => void;
  fullPage?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  if (!mounted) return null;
  const url = chatClient.attachmentUrl(artifact.id);
  const kind = viewKind(artifact.filename);
  return createPortal(
    <aside
      aria-label={`Viewing ${artifact.filename}`}
      data-testid="file-viewer"
      className={`fixed inset-y-0 right-0 z-40 flex w-full flex-col bg-gray-50 dark:bg-black ${fullPage ? '' : 'border-l border-gray-200 shadow-xl lg:w-(--doc-panel) dark:border-gray-800'}`}
    >
      <header className="flex items-center gap-2 border-b border-gray-200 bg-white px-3 py-2 dark:border-gray-800 dark:bg-gray-950">
        <Badge tone="neutral">
          {kind === 'image' ? 'Picture' : kind === 'pdf' ? 'PDF' : 'Unsupported'}
        </Badge>
        <h2
          className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-900 dark:text-gray-100"
          title={artifact.filename}
        >
          {artifact.filename}
        </h2>
        <DownloadLink
          href={url}
          filename={artifact.filename}
          aria-label={`Download ${artifact.filename}`}
          className="rounded-md p-1.5 text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-900"
        >
          <Icon path={ICONS.download} className="h-4 w-4" />
        </DownloadLink>
        <IconButton label="Close" onClick={onClose}>
          <Icon path={ICONS.close} className="h-4 w-4" />
        </IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3 sm:px-4">
        {kind === 'image' ? (
          <Picture url={url} alt={artifact.filename} />
        ) : kind === 'pdf' ? (
          <PdfPages url={url} />
        ) : (
          <div
            className="flex flex-col items-center gap-3 py-16"
            data-testid="file-viewer-unsupported"
          >
            <Icon path={ICONS.file} className="h-10 w-10 text-gray-300" />
            <p className="text-sm text-gray-600 dark:text-gray-400">Unsupported file</p>
            <DownloadLink
              href={url}
              filename={artifact.filename}
              className={buttonClass('secondary', 'sm')}
            >
              <span className="flex items-center gap-1.5">
                <Icon path={ICONS.download} className="h-4 w-4" />
                Download
              </span>
            </DownloadLink>
          </div>
        )}
      </div>
    </aside>,
    document.body
  );
}
