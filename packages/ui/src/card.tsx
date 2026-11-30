/**
 * A card: the bordered box most of the app's content sits in. With a
 * `title` it gets a heading row, and `actions` sit at that row's end (a
 * status pill, a button).
 */

import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

export type CardPadding = 'none' | 'md' | 'lg';

const PADDING: Record<CardPadding, string> = { none: '', md: 'p-4', lg: 'p-6' };

/** A card's classes, for a box that is not a <div> (a <section>, a <li>). */
export function cardClass(padding: CardPadding = 'md'): string {
  return cx(
    'rounded-lg border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-950',
    PADDING[padding]
  );
}

export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode;
  /** What sits at the end of the heading row. */
  actions?: ReactNode;
  padding?: CardPadding;
}

export function Card({ title, actions, padding = 'md', className, children, ...rest }: CardProps) {
  return (
    <div className={cx(cardClass(padding), className)} {...rest}>
      {(title !== undefined || actions !== undefined) && (
        <div className="mb-3 flex items-center justify-between gap-4">
          <h2 className="font-semibold">{title}</h2>
          {actions}
        </div>
      )}
      {children}
    </div>
  );
}
