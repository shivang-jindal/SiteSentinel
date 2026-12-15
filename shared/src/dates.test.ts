/**
 * Maintenance recurrence expansion (Part F / F3.7).
 *
 * Pure date logic, no database: a window keeps the local wall-clock time the
 * operator chose, and only the UTC instant shifts when the timezone offset
 * changes.
 */

import { describe, expect, it } from 'vitest';

import { maintenanceOccurrences } from './dates.js';

const HOUR = 3_600_000;

describe('maintenanceOccurrences', () => {
  it('returns a one-time window only when it overlaps the range', () => {
    const startsAt = new Date('2026-01-10T10:00:00.000Z');
    const endsAt = new Date('2026-01-10T12:00:00.000Z');
    const base = { startsAt, endsAt, timezone: 'UTC', recurrence: null };

    expect(
      maintenanceOccurrences({
        ...base,
        from: new Date('2026-01-10T09:00:00.000Z'),
        to: new Date('2026-01-10T13:00:00.000Z'),
      }),
    ).toHaveLength(1);

    expect(
      maintenanceOccurrences({
        ...base,
        from: new Date('2026-01-11T09:00:00.000Z'),
        to: new Date('2026-01-11T13:00:00.000Z'),
      }),
    ).toHaveLength(0);
  });

  it('expands a daily recurrence into one occurrence per local day', () => {
    const occurrences = maintenanceOccurrences({
      startsAt: new Date('2026-01-01T02:00:00.000Z'),
      endsAt: new Date('2026-12-31T03:00:00.000Z'),
      timezone: 'UTC',
      recurrence: { kind: 'daily', timeOfDay: '02:00', durationMinutes: 60 },
      from: new Date('2026-01-05T00:00:00.000Z'),
      to: new Date('2026-01-08T00:00:00.000Z'),
    });
    expect(occurrences.map((occurrence) => occurrence.start.toISOString())).toEqual([
      '2026-01-05T02:00:00.000Z',
      '2026-01-06T02:00:00.000Z',
      '2026-01-07T02:00:00.000Z',
    ]);
    for (const occurrence of occurrences) {
      expect(occurrence.end.getTime() - occurrence.start.getTime()).toBe(HOUR);
    }
  });

  it('keeps the local clock time across a daylight-saving transition', () => {
    // America/New_York moves from UTC-5 to UTC-4 on 2026-03-08.
    const occurrences = maintenanceOccurrences({
      startsAt: new Date('2026-03-01T07:00:00.000Z'),
      endsAt: new Date('2026-12-31T08:00:00.000Z'),
      timezone: 'America/New_York',
      recurrence: { kind: 'daily', timeOfDay: '02:00', durationMinutes: 30 },
      from: new Date('2026-03-07T00:00:00.000Z'),
      to: new Date('2026-03-10T00:00:00.000Z'),
    });
    const byDate = new Map(
      occurrences.map((occurrence) => [occurrence.start.toISOString().slice(0, 10), occurrence.start]),
    );
    expect(byDate.get('2026-03-07')?.toISOString()).toBe('2026-03-07T07:00:00.000Z');
    expect(byDate.get('2026-03-09')?.toISOString()).toBe('2026-03-09T06:00:00.000Z');
  });

  it('selects only the chosen weekdays for a weekly recurrence', () => {
    // 2026-01-05 is a Monday.
    const occurrences = maintenanceOccurrences({
      startsAt: new Date('2026-01-05T22:00:00.000Z'),
      endsAt: new Date('2026-12-31T23:00:00.000Z'),
      timezone: 'UTC',
      recurrence: { kind: 'weekly', weekdays: [1, 3], timeOfDay: '22:00', durationMinutes: 120 },
      from: new Date('2026-01-05T00:00:00.000Z'),
      to: new Date('2026-01-12T00:00:00.000Z'),
    });
    // Mondays and Wednesdays only, inside the requested range.
    expect(occurrences.map((occurrence) => occurrence.start.toISOString())).toEqual([
      '2026-01-05T22:00:00.000Z',
      '2026-01-07T22:00:00.000Z',
    ]);
  });

  it('anchors a monthly recurrence to the local day of month', () => {
    const occurrences = maintenanceOccurrences({
      startsAt: new Date('2026-01-15T04:00:00.000Z'),
      endsAt: new Date('2026-12-31T05:00:00.000Z'),
      timezone: 'UTC',
      recurrence: { kind: 'monthly', timeOfDay: '04:00', durationMinutes: 60 },
      from: new Date('2026-02-01T00:00:00.000Z'),
      to: new Date('2026-04-30T00:00:00.000Z'),
    });
    expect(occurrences.map((occurrence) => occurrence.start.toISOString())).toEqual([
      '2026-02-15T04:00:00.000Z',
      '2026-03-15T04:00:00.000Z',
      '2026-04-15T04:00:00.000Z',
    ]);
  });
});
