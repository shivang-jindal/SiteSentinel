/**
 * Certificate inventory and countdown (Part F / F4, F7).
 *
 * The handshake itself is covered by `probe.test.ts`; here we persist what a
 * handshake would have stored and prove that:
 *   - the countdown is measured from *now*, not from when the check ran;
 *   - an expired certificate is reported as expired, a missing handshake as
 *     unavailable (never as expired);
 *   - the inventory is tenant scoped and exposed through the authenticated API.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

import { createApp } from '../src/app.js';
import { monitorChecks } from '../src/db/schema.js';
import { warningLevelFor } from '../src/services/monitor.service.js';
import {
  createMonitor,
  createTestContext,
  loginAgent,
  seedTenant,
  type SeededTenant,
  type TestContext,
} from './harness.js';

const DAY = 86_400_000;

let context: TestContext;
let app: Express;
let tenant: SeededTenant;

beforeAll(async () => {
  context = await createTestContext();
  app = createApp(context.services);
  tenant = await seedTenant(context, {
    email: 'ssl@test.local',
    organizationName: 'SSL Tenant',
  });
});

afterAll(async () => {
  await context.close();
});

async function recordTlsCheck(
  monitorId: string,
  options: {
    expiresAt: Date | null;
    checkedAt?: Date;
    organizationId?: string;
    issuer?: string;
  },
): Promise<void> {
  await context.handle.db.insert(monitorChecks).values({
    organizationId: options.organizationId ?? tenant.organization.id,
    monitorId,
    checkedAt: options.checkedAt ?? new Date(),
    result: 'success',
    statusCode: 200,
    latencyMs: 42,
    tlsExpiryAt: options.expiresAt,
    tlsIssuer: options.issuer ?? 'Test Intermediate CA',
    tlsSubject: 'CN=example.com',
    tlsProtocol: 'TLSv1.3',
    tlsChainValid: true,
    tlsSelfSigned: false,
    safeMessage: 'TLS handshake completed.',
  });
}

describe('certificate inventory', () => {
  it('escalates the warning level as expiry approaches', () => {
    expect(warningLevelFor(45)).toBeNull();
    expect(warningLevelFor(30)).toBe(30);
    expect(warningLevelFor(20)).toBe(30);
    expect(warningLevelFor(14)).toBe(14);
    expect(warningLevelFor(5)).toBe(7);
    expect(warningLevelFor(2)).toBe(3);
    expect(warningLevelFor(0)).toBe(1);
    expect(warningLevelFor(-3)).toBe(1);
  });

  it('orders by urgency and never counts a missing handshake as expired', async () => {
    const now = Date.now();
    const expiring = await createMonitor(context, tenant, {
      monitorType: 'ssl_certificate',
      name: 'Expiring soon',
      target: 'expiring.example.com',
    });
    const healthy = await createMonitor(context, tenant, {
      monitorType: 'ssl_certificate',
      name: 'Healthy cert',
      target: 'healthy.example.com',
    });
    const expired = await createMonitor(context, tenant, {
      monitorType: 'ssl_certificate',
      name: 'Expired cert',
      target: 'expired.example.com',
    });
    const unchecked = await createMonitor(context, tenant, {
      monitorType: 'ssl_certificate',
      name: 'Awaiting first probe',
      target: 'unchecked.example.com',
    });

    await recordTlsCheck(expiring.id, { expiresAt: new Date(now + 5 * DAY) });
    await recordTlsCheck(healthy.id, { expiresAt: new Date(now + 40 * DAY) });
    await recordTlsCheck(expired.id, { expiresAt: new Date(now - 2 * DAY) });

    const overview = await context.services.monitors.sslOverview(tenant.organization.id);

    expect(overview.totals.monitors).toBe(4);
    expect(overview.totals.available).toBe(3);
    expect(overview.totals.expired).toBe(1);
    expect(overview.totals.expiringSoon).toBe(1);
    expect(overview.totals.expiring).toBe(1);
    expect(overview.totals.unavailable).toBe(1);

    const names = overview.certificates.map((item) => item.monitorName);
    expect(names).toEqual(['Expired cert', 'Expiring soon', 'Healthy cert', 'Awaiting first probe']);

    const uncheckedItem = overview.certificates.find((item) => item.monitorId === unchecked.id);
    expect(uncheckedItem?.available).toBe(false);
    expect(uncheckedItem?.expiresAt).toBeNull();
    expect(uncheckedItem?.daysRemaining).toBeNull();
    expect(uncheckedItem?.warningLevelDays).toBeNull();

    const expiringItem = overview.certificates.find((item) => item.monitorId === expiring.id);
    expect(expiringItem?.warningLevelDays).toBe(7);
    const expiredItem = overview.certificates.find((item) => item.monitorId === expired.id);
    expect(expiredItem?.daysRemaining).toBeLessThan(0);
  });

  it('measures the countdown from now, not from when the handshake ran', async () => {
    const monitor = await createMonitor(context, tenant, {
      monitorType: 'ssl_certificate',
      name: 'Old handshake',
      target: 'old-handshake.example.com',
    });
    // The handshake ran 20 days ago and saw a certificate valid for 30 more
    // days at that moment: only ~10 days are actually left now.
    await recordTlsCheck(monitor.id, {
      checkedAt: new Date(Date.now() - 20 * DAY),
      expiresAt: new Date(Date.now() + 10 * DAY),
    });

    const report = await context.services.monitors.sslReport(tenant.organization.id, monitor.id);
    expect(report.available).toBe(true);
    expect(report.daysRemaining).toBeGreaterThanOrEqual(9);
    expect(report.daysRemaining).toBeLessThanOrEqual(10);
    expect(report.warningLevelDays).toBe(14);
  });

  it('includes an HTTPS monitor that recorded a handshake and excludes one that did not', async () => {
    const httpsWithCert = await createMonitor(context, tenant, {
      monitorType: 'http',
      name: 'HTTPS with cert',
      target: 'https://with-cert.example.com/',
    });
    const httpWithoutCert = await createMonitor(context, tenant, {
      monitorType: 'http',
      name: 'Plain HTTP',
      target: 'http://plain.example.com/',
    });
    await recordTlsCheck(httpsWithCert.id, { expiresAt: new Date(Date.now() + 20 * DAY) });

    const overview = await context.services.monitors.sslOverview(tenant.organization.id);
    const ids = overview.certificates.map((item) => item.monitorId);
    expect(ids).toContain(httpsWithCert.id);
    expect(ids).not.toContain(httpWithoutCert.id);
  });

  it('is tenant scoped', async () => {
    const other = await seedTenant(context, {
      email: 'ssl-other@test.local',
      organizationName: 'Other SSL Tenant',
    });
    const overview = await context.services.monitors.sslOverview(other.organization.id);
    expect(overview.totals.monitors).toBe(0);
    expect(overview.certificates).toEqual([]);
  });

  it('serves the inventory over the authenticated API', async () => {
    const agent = await loginAgent(app, tenant.user.email);
    const response = await agent.get(`/api/v1/${tenant.organization.id}/ssl`).expect(200);
    expect(response.body.totals.monitors).toBeGreaterThan(0);
    expect(Array.isArray(response.body.certificates)).toBe(true);
    expect(response.body.note).toMatch(/measured from now/i);
  });
});
