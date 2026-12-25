import {
  canCloseProject,
  closedRefusal,
  readClosing,
  shelfNamed,
  shelfOf,
  shelved,
} from './closing';
import { health, standing } from './plan';

describe('how a project ends', () => {
  it('only its project manager closes it, opens it again and archives it', () => {
    expect(canCloseProject('manager')).toBe(true);
    expect(canCloseProject('product_owner')).toBe(false);
    expect(canCloseProject('stakeholder')).toBe(false);
  });

  it('completed needs no note; cancelled says why', () => {
    expect(readClosing({ close: 'completed' })).toEqual({
      ok: true,
      value: { step: 'close', as: 'completed', note: null },
    });
    expect(readClosing({ close: 'cancelled', note: ' ' })).toMatchObject({ ok: false });
    expect(readClosing({ close: 'cancelled', note: ' Budget moved. ' })).toEqual({
      ok: true,
      value: { step: 'close', as: 'cancelled', note: 'Budget moved.' },
    });
    expect(readClosing({ close: 'paused' })).toMatchObject({ ok: false });
  });

  it('it is opened again, put away and brought back', () => {
    expect(readClosing({ reopen: true })).toEqual({ ok: true, value: { step: 'reopen' } });
    expect(readClosing({ archive: true })).toEqual({
      ok: true,
      value: { step: 'archive', archived: true },
    });
    expect(readClosing({ archive: false })).toMatchObject({ value: { archived: false } });
  });

  it('a closed project tells anyone changing it who can open it again', () => {
    expect(closedRefusal('cancelled')).toBe(
      'This project is cancelled. Its project manager can open it again.'
    );
  });

  it('reads as how it ended, whatever its plan says', () => {
    const closed = { as: 'cancelled' as const, at: '2026-11-30T10:00:00.000Z' };
    const project = { targetDate: null, milestones: [], closed };
    expect(health(project, '2026-12-24')).toBe('cancelled');
    expect(standing(project, '2026-12-24')).toBe('Cancelled Nov 30.');
  });
});

describe('which list a project is on', () => {
  const running = { id: 'a', closed: null };
  const ended = { id: 'b', closed: { archived: false } };
  const away = { id: 'c', closed: { archived: true } };

  it('the running ones, the ones that ended, and the ones put away', () => {
    expect([running, ended, away].map(shelfOf)).toEqual(['active', 'closed', 'archived']);
    expect(shelved([away, running, ended])).toEqual({
      active: [running],
      closed: [ended],
      archived: [away],
    });
  });

  it('an address names a list; the running ones for none or one it does not know', () => {
    expect(shelfNamed('archived')).toBe('archived');
    expect(shelfNamed(undefined)).toBe('active');
    expect(shelfNamed('deleted')).toBe('active');
  });
});
