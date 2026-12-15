/**
 * Incident lifecycle and timeline (Part F / F3.5, F4.6-9).
 *
 * Runs against the real service and database: one outage opens one incident,
 * every operator action appends a persisted timeline entry, and the
 * organization-wide activity feed stays tenant scoped.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

import { createApp } from '../src/app.js';
import {
  createMonitor,
  createTestContext,
  loginAgent,
  seedTenant,
  type SeededTenant,
  type TestContext,
} from './harness.js';

let context: TestContext;
let app: Express;
let tenant: SeededTenant;
let monitorId: string;
let incidentId: string;

beforeAll(async () => {
  context = await createTestContext();
  app = createApp(context.services);
  tenant = await seedTenant(context, {
    email: 'incidents@test.local',
    organizationName: 'Incident Tenant',
  });
  const monitor = await createMonitor(context, tenant, {
    monitorType: 'http',
    name: 'Checkout API',
    target: 'https://checkout.example.com/',
  });
  monitorId = monitor.id;
  const opened = await context.services.incidents.openForMonitor({
    organizationId: tenant.organization.id,
    monitorId,
    monitorName: monitor.name,
    checkId: null,
    failureType: 'timeout',
    safeMessage: 'The request timed out after 10000 ms.',
    maintenanceWindowId: null,
  });
  incidentId = opened.incidentId;
});

afterAll(async () => {
  await context.close();
});

describe('incident timeline', () => {
  it('opens one incident for one outage', async () => {
    const again = await context.services.incidents.openForMonitor({
      organizationId: tenant.organization.id,
      monitorId,
      monitorName: 'Checkout API',
      checkId: null,
      failureType: 'timeout',
      safeMessage: 'Timed out again.',
      maintenanceWindowId: null,
    });
    expect(again.created).toBe(false);
    expect(again.incidentId).toBe(incidentId);
  });

  it('records acknowledgement, notes, updates and resolution in order', async () => {
    await context.services.incidents.acknowledge({
      organizationId: tenant.organization.id,
      incidentId,
      actorUserId: tenant.user.id,
      note: 'Investigating the upstream provider.',
    });
    await context.services.incidents.addNote({
      organizationId: tenant.organization.id,
      incidentId,
      actorUserId: tenant.user.id,
      message: 'Provider reports elevated latency.',
    });
    await context.services.incidents.update({
      organizationId: tenant.organization.id,
      incidentId,
      actorUserId: tenant.user.id,
      severity: 'critical',
      message: 'Escalated to critical while the provider investigates.',
    });
    await context.services.incidents.resolve({
      organizationId: tenant.organization.id,
      incidentId,
      actorUserId: tenant.user.id,
      reason: 'Upstream provider recovered and checks are succeeding again.',
    });

    const detail = await context.services.incidents.detail(tenant.organization.id, incidentId);
    expect(detail.status).toBe('resolved');
    expect(detail.severity).toBe('critical');
    expect(detail.resolutionReason).toMatch(/recovered/i);
    expect(detail.events.map((event) => event.eventType)).toEqual([
      'detected',
      'acknowledged',
      'note',
      'update',
      'resolved',
    ]);
    expect(detail.events[1]?.message).toMatch(/upstream provider/i);
    expect(detail.events[1]?.actorName).toBe(tenant.user.displayName);
    expect(detail.affectedMonitors.map((monitor) => monitor.id)).toEqual([monitorId]);
  });

  it('lists the incident with filters and pagination', async () => {
    const resolved = await context.services.incidents.list(tenant.organization.id, {
      page: 1,
      pageSize: 10,
      status: 'resolved',
      severity: 'all',
      sort: 'started_at',
      order: 'desc',
    });
    expect(resolved.total).toBe(1);
    expect(resolved.items[0]?.id).toBe(incidentId);
    expect(resolved.items[0]?.monitorCount).toBe(1);

    const open = await context.services.incidents.list(tenant.organization.id, {
      page: 1,
      pageSize: 10,
      status: 'open',
      severity: 'all',
      sort: 'started_at',
      order: 'desc',
    });
    expect(open.total).toBe(0);
  });

  it('exposes a newest-first activity feed over the API', async () => {
    const agent = await loginAgent(app, tenant.user.email);
    const response = await agent
      .get(`/api/v1/${tenant.organization.id}/incidents/activity?limit=5`)
      .expect(200);
    const activity = response.body.activity as Array<{ eventType: string; incidentTitle: string }>;
    expect(activity).toHaveLength(5);
    expect(activity[0]?.eventType).toBe('resolved');
    expect(activity[0]?.incidentTitle).toMatch(/Checkout API/);
  });

  it('keeps the activity feed tenant scoped', async () => {
    const other = await seedTenant(context, {
      email: 'incidents-other@test.local',
      organizationName: 'Other Incident Tenant',
    });
    expect(await context.services.incidents.activity(other.organization.id)).toEqual([]);
  });
});
