/**
 * CSV exports.
 *
 * The Exports page posts to this endpoint, so the tests cover the service and
 * the HTTP contract together: tenant scope, real durations for open incidents
 * and the date range.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

import { parseCsv } from '@sitesentinel/shared';

import { createApp } from '../src/app.js';
import { incidentMonitors, incidents } from '../src/db/schema.js';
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
let other: SeededTenant;

beforeAll(async () => {
  context = await createTestContext();
  app = createApp(context.services);
  tenant = await seedTenant(context, { email: 'exports@test.local', organizationName: 'Exports Co' });
  other = await seedTenant(context, {
    email: 'exports-other@test.local',
    organizationName: 'Other Exports Co',
  });
});

afterAll(async () => {
  await context.close();
});

async function insertIncident(input: {
  organizationId: string;
  title: string;
  startedAt: Date;
  resolvedAt?: Date | null;
  dedupeKey: string;
}): Promise<string> {
  const [row] = await context.handle.db
    .insert(incidents)
    .values({
      organizationId: input.organizationId,
      title: input.title,
      severity: 'major',
      status: input.resolvedAt ? 'resolved' : 'open',
      startedAt: input.startedAt,
      resolvedAt: input.resolvedAt ?? null,
      dedupeKey: input.dedupeKey,
    })
    .returning({ id: incidents.id });
  return row!.id;
}

describe('incident exports', () => {
  it('never joins another tenant monitor into this tenant CSV', async () => {
    const mine = await createMonitor(context, tenant, { name: 'API primary' });
    const foreign = await createMonitor(context, other, { name: 'FOREIGN-SECRET-MONITOR' });

    // Titles are not unique across organizations, which is exactly how the
    // unfiltered join used to leak a foreign monitor name into this export.
    const myIncident = await insertIncident({
      organizationId: tenant.organization.id,
      title: 'Shared outage title',
      startedAt: new Date('2026-05-01T10:00:00.000Z'),
      dedupeKey: 'exports:mine',
    });
    const foreignIncident = await insertIncident({
      organizationId: other.organization.id,
      title: 'Shared outage title',
      startedAt: new Date('2026-05-01T10:00:00.000Z'),
      dedupeKey: 'exports:foreign',
    });
    await context.handle.db.insert(incidentMonitors).values([
      { organizationId: tenant.organization.id, incidentId: myIncident, monitorId: mine.id },
      { organizationId: other.organization.id, incidentId: foreignIncident, monitorId: foreign.id },
    ]);

    const result = await context.services.exports.build(
      tenant.organization.id,
      { dataset: 'incidents' },
      tenant.user.id,
    );

    expect(result.csv).toContain('API primary');
    expect(result.csv).not.toContain('FOREIGN-SECRET-MONITOR');
  });

  it('reports a real duration for open incidents and honours the date range', async () => {
    const tenMinutesAgo = new Date(Date.now() - 10 * 60_000);
    const openId = await insertIncident({
      organizationId: tenant.organization.id,
      title: 'Still open incident',
      startedAt: tenMinutesAgo,
      dedupeKey: 'exports:open',
    });
    const oldId = await insertIncident({
      organizationId: tenant.organization.id,
      title: 'Old incident',
      startedAt: new Date('2020-01-01T00:00:00.000Z'),
      resolvedAt: new Date('2020-01-01T01:00:00.000Z'),
      dedupeKey: 'exports:old',
    });
    expect(openId && oldId).toBeTruthy();

    const all = await context.services.exports.build(
      tenant.organization.id,
      { dataset: 'incidents' },
      tenant.user.id,
    );
    const rows = parseCsv(all.csv).rows;
    const openRow = rows.find((row) => row[1] === 'Still open incident');
    // duration_seconds is column 7; an open incident lasts until now, not 0.
    expect(Number(openRow?.[7])).toBeGreaterThanOrEqual(9 * 60);
    const oldRow = rows.find((row) => row[1] === 'Old incident');
    expect(Number(oldRow?.[7])).toBe(3600);

    const ranged = await context.services.exports.build(
      tenant.organization.id,
      { dataset: 'incidents', from: '2026-01-01T00:00:00.000Z', to: '2026-12-31T23:59:59.000Z' },
      tenant.user.id,
    );
    expect(ranged.csv).toContain('Still open incident');
    expect(ranged.csv).not.toContain('Old incident');
  });
});

describe('the export endpoint the page calls', () => {
  it('returns a CSV attachment with a row count', async () => {
    const agent = await loginAgent(app, 'exports@test.local');
    const response = await agent
      .post(`/api/v1/${tenant.organization.id}/exports`)
      .send({ dataset: 'monitors' })
      .expect(200);

    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.headers['content-disposition']).toContain('attachment');
    expect(Number(response.headers['x-row-count'])).toBeGreaterThanOrEqual(1);
    expect(parseCsv(response.text).header).toContain('monitor_type');
  });

  it('rejects an unknown dataset before touching the database', async () => {
    const agent = await loginAgent(app, 'exports@test.local');
    await agent
      .post(`/api/v1/${tenant.organization.id}/exports`)
      .send({ dataset: 'everything' })
      .expect(400);
  });
});
