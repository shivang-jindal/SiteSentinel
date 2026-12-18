import { Router } from 'express';

import { certificateAssignmentSchema } from '@sitesentinel/shared';

import type { Services } from '../../container.js';
import { asyncHandler, requirePermission } from '../middleware.js';
import { validate } from '../validate.js';
import { idParamSchema, withOrganization } from './params.js';

/**
 * `GET /ssl/:monitorId` and `GET /domain-checks/:monitorId`.
 *
 * The same router is mounted at both paths. Nothing here triggers a probe: it
 * only reports what the worker actually observed, and says "unavailable" when
 * no reliable source or handshake exists (Part F / F4, F7).
 */
export function sslRouter(services: Services): Router {
  const router = Router({ mergeParams: true });

  /**
   * Organization-wide certificate inventory. Registered before `/:monitorId`
   * so the literal path is never swallowed by the id parameter.
   */
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      res.json({
        ...(await services.monitors.sslOverview(req.organization!.id)),
        note: 'Countdowns are measured from now against the expiry reported by the last real TLS handshake. A monitor without a handshake is "unavailable", never "expired".',
      });
    }),
  );

  /**
   * Certificate rotation inventory: the same handshake facts grouped per host,
   * plus the responsible person and the derived reminder state.
   */
  router.get(
    '/certificates',
    asyncHandler(async (req, res) => {
      res.json(await services.certificates.inventory(req.organization!.id));
    }),
  );

  router.put(
    '/assignments',
    requirePermission('monitor.edit'),
    validate({ body: certificateAssignmentSchema }),
    asyncHandler(async (req, res) => {
      res.json(
        await services.certificates.assign(
          req.organization!.id,
          req.principal!.user.id,
          req.body as {
            hostname: string;
            ownerUserId: string | null;
            remindDaysBefore: number;
            note?: string | null;
          },
          { requestId: req.requestId, ipAddress: req.clientIp },
        ),
      );
    }),
  );

  router.get(
    '/:monitorId',
    validate({ params: withOrganization({ monitorId: idParamSchema }) }),
    asyncHandler(async (req, res) => {
      const monitorId = req.params.monitorId as string;
      const monitor = await services.monitors.requireMonitor(req.organization!.id, monitorId);
      res.json({
        ssl: await services.monitors.sslReport(req.organization!.id, monitorId),
        monitor: { id: monitor.id, name: monitor.name, monitorType: monitor.monitorType },
        note: 'Certificate details come from a real TLS handshake. An unavailable probe is reported as unavailable, never as an expired certificate.',
      });
    }),
  );

  return router;
}