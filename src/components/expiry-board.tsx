'use client';

import { useState } from 'react';
import { COLUMN_TITLE, type Board, type BoardColumn } from '@/lib/expiry/board';
import { ReminderCard, useBatchAnswers, type ReminderCardData } from '@/components/reminder-card';

// A coloured mark beside each written heading; colour is never the only cue.
const ACCENT: Record<BoardColumn, string> = {
  pull: 'bg-critical-fill',
  markdown: 'bg-warning-fill',
  check: 'bg-ink',
  onHalfPrice: 'bg-warning-soft border border-warning',
  comingUp: 'bg-line-strong',
};

// What needs an answer today (the Today list), then what is coming.
const GROUPS: { title: string; columns: BoardColumn[]; grid: string }[] = [
  { title: 'Needs an answer', columns: ['pull', 'markdown', 'check'], grid: 'md:grid-cols-3' },
  { title: 'Looking ahead', columns: ['onHalfPrice', 'comingUp'], grid: 'md:grid-cols-2' },
];

/**
 * Every dated batch at the site, by what it needs. The first three columns are the
 * Today list and take the same one-tap answers; the last two look ahead, and a card
 * there can be marked sold out if the stock went early. One group shows at a time, so
 * neither is hidden below the other's scroll.
 */
export function ExpiryBoard({ board, timeZone }: { board: Board; timeZone: string }) {
  const { isHidden, error, answer } = useBatchAnswers();
  const [shown, setShown] = useState(GROUPS[0]);

  const cardsIn = (column: BoardColumn): ReminderCardData[] =>
    (board.columns.find((c) => c.column === column)?.cards ?? [])
      .map((c) => ({ ...c, key: c.id, batchId: c.id, kind: c.column }))
      .filter((c) => !isHidden(c.key));

  return (
    <div className="space-y-5">
      {error && (
        <p role="alert" className="alert alert-critical">{error}</p>
      )}

      <div role="group" aria-label="Show" className="flex rounded-[var(--radius)] border border-line bg-surface p-0.5 text-sm sm:inline-flex">
        {GROUPS.map((group) => (
          <button
            key={group.title}
            type="button"
            aria-pressed={group === shown}
            onClick={() => setShown(group)}
            className={`min-h-11 flex-1 rounded-[calc(var(--radius)-2px)] px-3 font-semibold transition sm:flex-none sm:px-4 ${
              group === shown ? 'bg-surface-2 text-ink' : 'text-muted hover:text-ink'
            }`}
          >
            {group.title}{' '}
            <span className="font-mono">{group.columns.reduce((sum, column) => sum + cardsIn(column).length, 0)}</span>
          </button>
        ))}
      </div>

      <div className={`grid items-start gap-4 ${shown.grid}`}>
        {shown.columns.map((column) => {
          const visible = cardsIn(column);
          return (
            <section key={column} aria-label={COLUMN_TITLE[column]}>
              <header className="mb-2 flex items-center gap-2">
                <span aria-hidden className={`inline-block size-2.5 rounded-[3px] ${ACCENT[column]}`} />
                <h2 className="text-sm font-semibold">{COLUMN_TITLE[column]}</h2>
                <span className="ml-auto rounded-full bg-surface-2 px-2 font-mono text-xs font-bold text-ink">{visible.length}</span>
              </header>
              <ul className="space-y-2">
                {visible.map((card) => (
                  <ReminderCard key={card.key} card={card} onAnswer={answer} timeZone={timeZone} compact />
                ))}
                {visible.length === 0 && <li className="card px-3 py-2.5 text-xs text-muted">Nothing here.</li>}
              </ul>
              {column === 'comingUp' && (
                <p className="mt-2 text-xs text-muted">
                  The next {board.lookAheadDays} days.
                  {board.laterCount > 0 && ` ${board.laterCount} more dated ${board.laterCount === 1 ? 'batch expires' : 'batches expire'} later.`}
                </p>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
