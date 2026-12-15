/**
 * Status pages (Part F / F3.8, F6, F7).
 *
 * The public payload is an explicit allowlist: selected monitors, public
 * labels, derived status and incident history. Targets, monitor ids, latencies
 * and internal notes never leave the tenant boundary, and an unpublished page
 * is indistinguishable from an unknown slug.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../src/app.js';
import {
  createMonitor,
  createTestContext,
  seedTenant,
  type SeededTenant,
  type TestContext,
} from './harness.js';

let context: TestContext;
let app: Express;
let tenant: SeededTenant;
let monitorId: string;

beforeAll(async () => {
  context = await createTestContext();
  app = createApp(context.services);
  tenant = await seedTenant(context, {
    email: 'status@test.local',
    organizationName: 'Status Tenant',
  });
  const monitor = await createMonitor(context, tenant, {
    monitorType: 'http',
    name: 'Internal checkout name',
    target: 'https://internal-checkout.example.com/secret-path',
  });
  monitorId = monitor.id;
});

afterAll(async () => {
  await context.close();
});

async function createPage(published: boolean, title = 'Service status') {
  return context.services.statusPages.create({
    organizationId: tenant.organization.id,
    actorUserId: tenant.user.id,
    maxStatusPages: 5,
    page: {
      title,
      description: 'Live status of our public services.',
      logoUrl: null,
      published,
      customDomain: null,
      monitors: [{ monitorId, publicLabel: 'Checkout', sortOrder: 0 }],
    },
  });
}

describe('public status page', () => {
  it('exposes only the public label, status and uptime', async () => {
    const page = await createPage(true);
    const view = await context.services.statusPages.publicView(page.slug, 30);

    expect(view.title).toBe('Service status');
    expect(view.components).toHaveLength(1);
    expect(view.components[0]?.label).toBe('Checkout');
    expect(view.uptime[0]?.label).toBe('Checkout');
    expect(view.windowDays).toBe(30);

    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('internal-checkout.example.com');
    expect(serialized).not.toContain('secret-path');
    expect(serialized).not.toContain(monitorId);
    expect(serialized).not.toContain('Internal checkout name');
  });

  it('answers 404 for an unpublished page, exactly like an unknown slug', async () => {
    const page = await createPage(false, 'Private status');
    await expect(context.services.statusPages.publicView(page.slug, 30)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(context.services.statusPages.publicView('does-not-exist', 30)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    const response = await request(app).get(`/api/v1/public/status/${page.slug}`);
    expect(response.status).toBe(404);
  });

  it('persists a custom domain and re-marks it unverified', async () => {
    const page = await createPage(true, 'Custom domain status');
    const updated = await context.services.statusPages.update({
      organizationId: tenant.organization.id,
      pageId: page.id,
      actorUserId: tenant.user.id,
      patch: { customDomain: 'status.example.com' },
    });
    expect(updated.customDomain).toBe('status.example.com');
    expect(updated.customDomainVerified).toBe(false);
  });

  it('rejects monitors from another tenant', async () => {
    const other = await seedTenant(context, {
      email: 'status-other@test.local',
      organizationName: 'Other Status Tenant',
    });
    const foreign = await createMonitor(context, other, {
      monitorType: 'http',
      name: 'Foreign',
      target: 'https://foreign.example.com/',
    });

    await expect(
      context.services.statusPages.create({
        organizationId: tenant.organization.id,
        actorUserId: tenant.user.id,
        maxStatusPages: 5,
        page: {
          title: 'Leaky page',
          description: null,
          logoUrl: null,
          published: true,
          customDomain: null,
          monitors: [{ monitorId: foreign.id, publicLabel: null, sortOrder: 0 }],
        },
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('serves the published page over the unauthenticated API', async () => {
    const page = await createPage(true, 'Public API status');
    const response = await request(app)
      .get(`/api/v1/public/status/${page.slug}?days=7`)
      .expect(200);
    expect(response.body.title).toBe('Public API status');
    expect(response.body.windowDays).toBe(7);
    expect(response.body.method).toMatch(/successes \/ recorded checks/);
  });
});
