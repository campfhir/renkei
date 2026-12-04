import Link from 'next/link';

const TABS = [
  { id: 'search', label: 'Search', href: '/knowledge' },
  { id: 'sources', label: 'Sources', href: '/knowledge/sources' },
] as const;

/** The two halves of Knowledge: what it finds, and what it is built from. */
export default function KnowledgeTabs({ current }: { current: (typeof TABS)[number]['id'] }) {
  return (
    <nav
      aria-label="Knowledge"
      className="mb-6 flex gap-5 border-b border-gray-200 text-sm dark:border-gray-800"
    >
      {TABS.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={tab.id === current ? 'page' : undefined}
          className={`-mb-px border-b-2 pb-2 ${
            tab.id === current
              ? 'border-blue-600 font-semibold text-blue-700 dark:border-blue-400 dark:text-blue-300'
              : 'border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100'
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
