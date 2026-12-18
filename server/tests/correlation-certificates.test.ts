/**
 * Incident correlation and certificate rotation reminders.
 *
 * Correlation is derived from real monitor links (host, tags, start time), so
 * the tests create monitors and open incidents through the services. The
 * certificate inventory is built from persisted TLS handshakes; the tests
 * insert handshake rows exactly as a probe would store them.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

import { createApp } from '../src/app.js';
import { incidents, memberships, monitorChecks } from '../src/db/schema.js';
import {
  createMonitor,
  createTestContext,
  loginAgent,
  seedTenant,
  TEST_PASSWORD,
  type SeededTenant,
  type TestContext,
} from './harness.js';

const DAY = 86_400_000;

let context: TestContext;
let app: Express;
let tenant: SeededTenant;
let other: SeededTenant;
let viewerEmail: string;

beforeAll(async () => {
  context = await createTestContext();
  app = createApp(context.services);
  tenant = await seedTenant(context, { email: 'corr@test.local', organizationName: 'Correlation Co' });
  other = await seedTenant(context, { email: 'corr-other@test.local', organizationName: 'Other Co' });
  viewerEmail = 'corr-viewer@test.local';
  const { user } = await context.services.auth.register({
    email: viewerEmail,
    password: TEST_PASSWORD,
    displayName: 'Read Only',
  });
  await context.handle.db.insert(memberships).values({
    organizationId: tenant.organization.id,
    userId: user.id,
    role: 'viewer',
  });
});

afterAll(async () => {
  await context.close();
});

async function openIncident(monitorId: string, monitorName: string, org = tenant.organization.id) {
  return context.services.incidents.openForMonitor({
    organizationId: org,
    monitorId,
    monitorName,
    checkId: null,
    failureType: 'timeout',
    safeMessage: 'Timed out.',
    maintenanceWindowId: null,
  });
}

describe('incident correlation', () => {
  it('clusters open incidents by shared host or tag and explains the evidence', async () => {
    const apiA = await createMonitor(context, tenant, {
      name: 'API A',
      target: 'https://api.example.com/',
      tags: ['payments'],
    });
    const apiB = await createMonitor(context, tenant, {
      name: 'API B',
      target: 'https://api.example.com/health',
      tags: ['db'],
    });
    const otherHost = await createMonitor(context, tenant, {
      name: 'Payments worker',
      target: 'https://worker.example.com/',
      tags: ['payments'],
    });
    const a = await openIncident(apiA.id, apiA.name);
    const b = await openIncident(apiB.id, apiB.name);
    const c = await openIncident(otherHost.id, otherHost.name);

    // A three-hour-old incident with no monitor link, shared host or tag must
    // not be merged into the fresh cluster.
    const [loneIncident] = await context.handle.db
      .insert(incidents)
      .values({
        organizationId: tenant.organization.id,
        title: 'Unrelated outage',
        severity: 'minor',
        status: 'open',
        startedAt: new Date(Date.now() - 3 * 3_600_000),
        dedupeKey: 'manual:lone-test',
      })
      .returning({ id: incidents.id });

    const report = await context.services.incidents.correlation(tenant.organization.id, {
      windowHours: 6,
    });
    expect(report.openIncidents).toBe(4);
    expect(report.clusters).toHaveLength(1);
    const cluster = report.clusters[0]!;
    expect(new Set(cluster.incidentIds)).toEqual(new Set([a.incidentId, b.incidentId, c.incidentId]));
    expect(cluster.sharedHosts).toContain('api.example.com');
    expect(cluster.sharedTags).toContain('payments');
    expect(cluster.confidence).toBe('high');
    expect(cluster.evidence[0]).toMatch(/shared host/);
    expect(cluster.incidents.every((incident) => incident.monitors.length > 0)).toBe(true);
    expect(report.clusteredIncidents).toBe(3);
    expect(cluster.incidentIds).not.toContain(loneIncident!.id);

    const focused = await context.services.incidents.correlation(tenant.organization.id, {
      windowHours: 6,
      incidentId: a.incidentId,
    });
    expect(focused.clusters).toHaveLength(1);

    const lonely = await context.services.incidents.correlation(tenant.organization.id, {
      windowHours: 6,
      incidentId: loneIncident!.id,
    });
    expect(lonely.clusters).toHaveLength(0);
    expect(lonely.note).toMatch(/no correlated/i);
  });

  it('is tenant scoped and validated over HTTP', async () => {
    const foreignMonitor = await createMonitor(context, other, { name: 'Foreign API' });
    const foreign = await openIncident(foreignMonitor.id, foreignMonitor.name, other.organization.id);

    const agent = await loginAgent(app, 'corr@test.local');
    const response = await agent.get(`/api/v1/${tenant.organization.id}/incidents/correlation`).expect(200);
    const allIds = (response.body.clusters as Array<{ incidentIds: string[] }>).flatMap((cluster) => cluster.incidentIds);
    expect(allIds).not.toContain(foreign.incidentId);

    await agent.get(`/api/v1/${tenant.organization.id}/incidents/correlation?windowHours=0`).expect(400);
    await agent
      .get(`/api/v1/${tenant.organization.id}/incidents/correlation?incidentId=${foreign.incidentId}`)
      .expect(404);
  });
});

async function recordTlsCheck(
  monitorId: string,
  options: { expiresAt: Date | null; checkedAt?: Date; organizationId?: string },
): Promise<void> {
  await context.handle.db.insert(monitorChecks).values({
    organizationId: options.organizationId ?? tenant.organization.id,
    monitorId,
    checkedAt: options.checkedAt ?? new Date(),
    result: 'success',
    statusCode: 200,
    latencyMs: 42,
    tlsExpiryAt: options.expiresAt,
    tlsIssuer: 'Test Intermediate CA',
    tlsSubject: 'CN=example.com',
    tlsProtocol: 'TLSv1.3',
    tlsChainValid: true,
    tlsSelfSigned: false,
    safeMessage: 'TLS handshake completed.',
  });
}

describe('certificate rotation reminders', () => {
  it('groups certificates per host, derives reminder states and tracks owners', async () => {
    const now = Date.now();
    const dueMonitor = await createMonitor(context, tenant, {
      monitorType: 'ssl_certificate',
      name: 'Due cert',
      target: 'cert.example.com',
    });
    const secondMonitor = await createMonitor(context, tenant, {
      monitorType: 'http',
      name: 'Same host over HTTP',
      target: 'https://cert.example.com/',
    });
    const expiredMonitor = await createMonitor(context, tenant, {
      monitorType: 'ssl_certificate',
      name: 'Expired cert',
      target: 'expired.example.com',
    });
    const farMonitor = await createMonitor(context, tenant, {
      monitorType: 'ssl_certificate',
      name: 'Far cert',
      target: 'far.example.com',
    });

    await recordTlsCheck(dueMonitor.id, { expiresAt: new Date(now + 5 * DAY) });
    // The second monitor sees a later expiry: the most urgent one must win.
    await recordTlsCheck(secondMonitor.id, { expiresAt: new Date(now + 40 * DAY) });
    await recordTlsCheck(expiredMonitor.id, { expiresAt: new Date(now - 10 * DAY) });
    await recordTlsCheck(farMonitor.id, { expiresAt: new Date(now + 200 * DAY) });

    await context.services.certificates.assign(
      tenant.organization.id,
      tenant.user.id,
      { hostname: 'cert.example.com', ownerUserId: tenant.user.id, remindDaysBefore: 14, note: 'Ops owns it' },
    );

    const inventory = await context.services.certificates.inventory(tenant.organization.id);
    expect(inventory.totals.hosts).toBe(3);
    expect(inventory.totals.expired).toBe(1);
    expect(inventory.totals.due).toBe(1);
    expect(inventory.totals.unowned).toBe(2);

    const due = inventory.hosts.find((host) => host.host === 'cert.example.com')!;
    expect(due.daysRemaining).toBeLessThanOrEqual(5);
    expect(due.monitorIds).toHaveLength(2);
    expect(due.ownerUserId).toBe(tenant.user.id);
    expect(due.ownerName).toBe(tenant.user.displayName);
    expect(due.remindDaysBefore).toBe(14);
    expect(due.reminderState).toBe('due');
    expect(due.reminderDueAt).toBeTruthy();

    const expired = inventory.hosts.find((host) => host.host === 'expired.example.com')!;
    expect(expired.reminderState).toBe('expired');

    const far = inventory.hosts.find((host) => host.host === 'far.example.com')!;
    expect(far.reminderState).toBe('ok');
  });

  it('rejects unknown hosts and non-members, and clears an assignment', async () => {
    await expect(
      context.services.certificates.assign(tenant.organization.id, tenant.user.id, {
        hostname: 'not-monitored.example.com',
        ownerUserId: tenant.user.id,
        remindDaysBefore: 30,
      }),
    ).rejects.toThrow(/not found/i);

    await expect(
      context.services.certificates.assign(tenant.organization.id, tenant.user.id, {
        hostname: 'cert.example.com',
        ownerUserId: other.user.id,
        remindDaysBefore: 30,
      }),
    ).rejects.toThrow(/not found/i);

    const cleared = await context.services.certificates.assign(
      tenant.organization.id,
      tenant.user.id,
      { hostname: 'cert.example.com', ownerUserId: null, remindDaysBefore: 30 },
    );
    expect(cleared.cleared).toBe(true);
    const inventory = await context.services.certificates.inventory(tenant.organization.id);
    expect(inventory.assignments).toHaveLength(0);
    expect(inventory.hosts.find((host) => host.host === 'cert.example.com')?.ownerUserId).toBeNull();
  });

  it('enforces the permission on assignment while letting viewers read', async () => {
    const ownerAgent = await loginAgent(app, 'corr@test.local');
    const viewerAgent = await loginAgent(app, viewerEmail);

    const inventory = await viewerAgent.get(`/api/v1/${tenant.organization.id}/ssl/certificates`).expect(200);
    expect(Array.isArray(inventory.body.hosts)).toBe(true);

    const body = {
      hostname: 'cert.example.com',
      ownerUserId: tenant.user.id,
      remindDaysBefore: 21,
    };
    await viewerAgent.put(`/api/v1/${tenant.organization.id}/ssl/assignments`).send(body).expect(403);
    const saved = await ownerAgent
      .put(`/api/v1/${tenant.organization.id}/ssl/assignments`)
      .send(body)
      .expect(200);
    expect(saved.body.remindDaysBefore).toBe(21);

    await ownerAgent
      .put(`/api/v1/${tenant.organization.id}/ssl/assignments`)
      .send({ hostname: '', ownerUserId: tenant.user.id })
      .expect(400);
  });
});
