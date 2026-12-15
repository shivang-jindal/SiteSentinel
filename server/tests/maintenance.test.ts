/**
 * Maintenance windows (Part F / F3.7, F7).
 *
 * A window suppresses notifications, never rewrites checks, and is expanded
 * from its recurrence in the operator's timezone. These tests run the real
 * service against the real database.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createMonitor,
  createTestContext,
  seedTenant,
  type SeededTenant,
  type TestContext,
} from './harness.js';

const HOUR = 3_600_000;

let context: TestContext;
let tenant: SeededTenant;
let monitorId: string;

beforeAll(async () => {
  context = await createTestContext();
  tenant = await seedTenant(context, {
    email: 'maintenance@test.local',
    organizationName: 'Maintenance Tenant',
  });
  const monitor = await createMonitor(context, tenant, {
    monitorType: 'http',
    name: 'API',
    target: 'https://api.example.com/',
  });
  monitorId = monitor.id;
});

afterAll(async () => {
  await context.close();
});

describe('maintenance windows', () => {
  it('creates a window, links monitors and reports it active', async () => {
    const now = Date.now();
    const window = await context.services.maintenance.create({
      organizationId: tenant.organization.id,
      actorUserId: tenant.user.id,
      name: 'Database migration',
      startsAt: new Date(now - HOUR),
      endsAt: new Date(now + HOUR),
      timezone: 'UTC',
      recurrence: null,
      reason: 'Planned Postgres upgrade',
      enabled: true,
      suppressNotifications: true,
      monitorIds: [monitorId],
    });

    expect(window.activeNow).toBe(true);
    expect(window.monitorIds).toEqual([monitorId]);
    expect(window.monitorNames).toEqual(['API']);
    expect(window.nextOccurrenceAt).toBeNull();

    const suppressing = await context.services.maintenance.suppressingWindowForMonitor(
      tenant.organization.id,
      monitorId,
    );
    expect(suppressing?.id).toBe(window.id);

    const active = await context.services.maintenance.activeWindows(tenant.organization.id);
    expect(active.map((item) => item.id)).toContain(window.id);
  });

  it('expands a recurring window and reports the next occurrence', async () => {
    const now = Date.now();
    const window = await context.services.maintenance.create({
      organizationId: tenant.organization.id,
      actorUserId: tenant.user.id,
      name: 'Nightly backup',
      startsAt: new Date(now - 24 * HOUR),
      endsAt: new Date(now + 24 * HOUR),
      timezone: 'UTC',
      recurrence: { kind: 'daily', timeOfDay: '03:00', durationMinutes: 60 },
      reason: null,
      enabled: true,
      suppressNotifications: true,
      monitorIds: [monitorId],
    });
    expect(window.nextOccurrenceAt).not.toBeNull();
    expect(new Date(window.nextOccurrenceAt!).getTime()).toBeGreaterThan(now);
  });

  it('stops suppressing when notifications are re-enabled', async () => {
    const now = Date.now();
    const window = await context.services.maintenance.create({
      organizationId: tenant.organization.id,
      actorUserId: tenant.user.id,
      name: 'Silent window',
      startsAt: new Date(now - HOUR),
      endsAt: new Date(now + HOUR),
      timezone: 'UTC',
      recurrence: null,
      reason: null,
      enabled: true,
      suppressNotifications: false,
      monitorIds: [monitorId],
    });

    const suppressing = await context.services.maintenance.suppressingWindowForMonitor(
      tenant.organization.id,
      monitorId,
    );
    expect(suppressing?.id).not.toBe(window.id);
  });

  it('filters disabled windows and deletes a window', async () => {
    const now = Date.now();
    const window = await context.services.maintenance.create({
      organizationId: tenant.organization.id,
      actorUserId: tenant.user.id,
      name: 'Temporary window',
      startsAt: new Date(now - HOUR),
      endsAt: new Date(now + HOUR),
      timezone: 'UTC',
      recurrence: null,
      reason: null,
      enabled: true,
      suppressNotifications: true,
      monitorIds: [monitorId],
    });

    await context.services.maintenance.update(
      tenant.organization.id,
      window.id,
      tenant.user.id,
      { enabled: false },
    );
    const enabledOnly = await context.services.maintenance.list(tenant.organization.id, false);
    expect(enabledOnly.map((item) => item.id)).not.toContain(window.id);

    await context.services.maintenance.remove(tenant.organization.id, window.id, tenant.user.id);
    await expect(
      context.services.maintenance.get(tenant.organization.id, window.id),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects a window that ends before it starts', async () => {
    const now = Date.now();
    await expect(
      context.services.maintenance.create({
        organizationId: tenant.organization.id,
        actorUserId: tenant.user.id,
        name: 'Backwards',
        startsAt: new Date(now + HOUR),
        endsAt: new Date(now),
        timezone: 'UTC',
        recurrence: null,
        reason: null,
        enabled: true,
        suppressNotifications: true,
        monitorIds: [monitorId],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('is tenant scoped', async () => {
    const other = await seedTenant(context, {
      email: 'maintenance-other@test.local',
      organizationName: 'Other Maintenance Tenant',
    });
    expect(await context.services.maintenance.list(other.organization.id, true)).toEqual([]);
  });
});
