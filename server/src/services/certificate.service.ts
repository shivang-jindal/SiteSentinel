/**
 * Certificate rotation reminders and owner assignment.
 *
 * The certificate facts come from the real TLS handshakes the monitor service
 * already stores; this service adds a responsible person per host and derives
 * the reminder state from the expiry countdown. Nothing here estimates an
 * expiry: a host without a handshake stays "unavailable".
 *
 * An assignment is keyed by hostname, not by monitor: two monitors checking the
 * same host must not create two owners.
 */

import { and, eq } from 'drizzle-orm';

import { normalizeHostname } from '@sitesentinel/shared';

import type { AppDatabase } from '../db/client.js';
import { certificateAssignments, memberships, users } from '../db/schema.js';
import { notFound } from '../errors.js';
import type { AuditService } from './audit.service.js';
import type { MonitorService } from './monitor.service.js';

const DAY_MS = 86_400_000;

export type ReminderState = 'unavailable' | 'expired' | 'due' | 'upcoming' | 'ok';

export interface CertificateHost {
  host: string;
  monitorIds: string[];
  monitorNames: string[];
  available: boolean;
  expiresAt: string | null;
  daysRemaining: number | null;
  issuer: string | null;
  protocol: string | null;
  chainValid: boolean | null;
  selfSigned: boolean | null;
  safeMessage: string;
  ownerUserId: string | null;
  ownerName: string | null;
  remindDaysBefore: number;
  note: string | null;
  /** The day the reminder window opens (expiry minus `remindDaysBefore`). */
  reminderDueAt: string | null;
  reminderState: ReminderState;
}

export interface CertificateInventory {
  generatedAt: string;
  totals: {
    hosts: number;
    available: number;
    expired: number;
    due: number;
    upcoming: number;
    ok: number;
    unavailable: number;
    unowned: number;
  };
  hosts: CertificateHost[];
  assignments: Array<{
    hostname: string;
    ownerUserId: string | null;
    ownerName: string | null;
    remindDaysBefore: number;
    note: string | null;
    updatedAt: string;
  }>;
  note: string;
}

export class CertificateService {
  constructor(
    private readonly db: AppDatabase,
    private readonly audit: AuditService,
    private readonly monitors: MonitorService,
  ) {}

  async inventory(organizationId: string): Promise<CertificateInventory> {
    const overview = await this.monitors.sslOverview(organizationId);

    const assignmentRows = await this.db
      .select({
        assignment: certificateAssignments,
        ownerName: users.displayName,
      })
      .from(certificateAssignments)
      .leftJoin(users, eq(users.id, certificateAssignments.ownerUserId))
      .where(eq(certificateAssignments.organizationId, organizationId));
    const assignments = new Map(assignmentRows.map((row) => [row.assignment.hostname, row]));

    interface HostAccumulator {
      host: string;
      monitorIds: string[];
      monitorNames: string[];
      available: boolean;
      expiresAt: string | null;
      daysRemaining: number | null;
      issuer: string | null;
      protocol: string | null;
      chainValid: boolean | null;
      selfSigned: boolean | null;
      safeMessage: string;
    }
    const byHost = new Map<string, HostAccumulator>();

    for (const certificate of overview.certificates) {
      const host = normalizeHostname(certificate.host) || '(unknown host)';
      const entry = byHost.get(host) ?? {
        host,
        monitorIds: [],
        monitorNames: [],
        available: false,
        expiresAt: null,
        daysRemaining: null,
        issuer: null,
        protocol: null,
        chainValid: null,
        selfSigned: null,
        safeMessage: certificate.safeMessage,
      };
      entry.monitorIds.push(certificate.monitorId);
      entry.monitorNames.push(certificate.monitorName);

      // Keep the most urgent available handshake for the host: the smallest
      // expiry countdown wins, and an unavailable monitor never hides a live one.
      if (
        certificate.available &&
        (!entry.available ||
          (certificate.daysRemaining !== null &&
            (entry.daysRemaining === null || certificate.daysRemaining < entry.daysRemaining)))
      ) {
        entry.available = true;
        entry.expiresAt = certificate.expiresAt;
        entry.daysRemaining = certificate.daysRemaining;
        entry.issuer = certificate.issuer;
        entry.protocol = certificate.protocol;
        entry.chainValid = certificate.chainValid;
        entry.selfSigned = certificate.selfSigned;
        entry.safeMessage = certificate.safeMessage;
      }
      byHost.set(host, entry);
    }

    const hosts: CertificateHost[] = [...byHost.values()].map((entry) => {
      const assignment = assignments.get(entry.host)?.assignment;
      const ownerName = assignments.get(entry.host)?.ownerName ?? null;
      const remindDaysBefore = assignment?.remindDaysBefore ?? 30;
      const days = entry.daysRemaining;
      const reminderState: ReminderState = !entry.available
        ? 'unavailable'
        : days === null
          ? 'unavailable'
          : days < 0
            ? 'expired'
            : days <= remindDaysBefore
              ? 'due'
              : days <= 30
                ? 'upcoming'
                : 'ok';
      return {
        host: entry.host,
        monitorIds: entry.monitorIds,
        monitorNames: entry.monitorNames,
        available: entry.available,
        expiresAt: entry.expiresAt,
        daysRemaining: days,
        issuer: entry.issuer,
        protocol: entry.protocol,
        chainValid: entry.chainValid,
        selfSigned: entry.selfSigned,
        safeMessage: entry.safeMessage,
        ownerUserId: assignment?.ownerUserId ?? null,
        ownerName,
        remindDaysBefore,
        note: assignment?.note ?? null,
        reminderDueAt:
          entry.expiresAt !== null
            ? new Date(new Date(entry.expiresAt).getTime() - remindDaysBefore * DAY_MS)
                .toISOString()
                .slice(0, 10)
            : null,
        reminderState,
      };
    });

    hosts.sort((a, b) => {
      if (a.daysRemaining === null && b.daysRemaining === null) return a.host.localeCompare(b.host);
      if (a.daysRemaining === null) return 1;
      if (b.daysRemaining === null) return -1;
      return a.daysRemaining - b.daysRemaining;
    });

    const available = hosts.filter((host) => host.available);
    return {
      generatedAt: new Date().toISOString(),
      totals: {
        hosts: hosts.length,
        available: available.length,
        expired: available.filter((host) => (host.daysRemaining ?? 0) < 0).length,
        due: hosts.filter((host) => host.reminderState === 'due').length,
        upcoming: hosts.filter((host) => host.reminderState === 'upcoming').length,
        ok: hosts.filter((host) => host.reminderState === 'ok').length,
        unavailable: hosts.filter((host) => host.reminderState === 'unavailable').length,
        unowned: hosts.filter((host) => host.ownerUserId === null).length,
      },
      hosts,
      assignments: assignmentRows
        .map((row) => ({
          hostname: row.assignment.hostname,
          ownerUserId: row.assignment.ownerUserId,
          ownerName: row.ownerName ?? null,
          remindDaysBefore: row.assignment.remindDaysBefore,
          note: row.assignment.note,
          updatedAt: row.assignment.updatedAt.toISOString(),
        }))
        .sort((a, b) => a.hostname.localeCompare(b.hostname)),
      note: 'Reminder states are derived from the expiry reported by the last real TLS handshake and the owner’s reminder window. A host without a handshake is "unavailable", never "expired". SiteSentinel does not send the reminder itself: this is the dashboard and ownership record.',
    };
  }

  /**
   * Assign an owner and reminder window to a host, or clear the assignment
   * with `ownerUserId: null`. Only hosts that have actually been checked can be
   * assigned, and the owner must be an active member of this organization.
   */
  async assign(
    organizationId: string,
    actorUserId: string,
    input: {
      hostname: string;
      ownerUserId: string | null;
      remindDaysBefore: number;
      note?: string | null;
    },
    options: { requestId?: string | null; ipAddress?: string | null } = {},
  ) {
    const overview = await this.monitors.sslOverview(organizationId);
    const knownHosts = new Set(
      overview.certificates.map(
        (certificate) => normalizeHostname(certificate.host) || '(unknown host)',
      ),
    );
    if (!knownHosts.has(input.hostname)) throw notFound('Certificate host');

    if (input.ownerUserId === null) {
      await this.db
        .delete(certificateAssignments)
        .where(
          and(
            eq(certificateAssignments.organizationId, organizationId),
            eq(certificateAssignments.hostname, input.hostname),
          ),
        );
      await this.audit.record({
        organizationId,
        actorUserId,
        action: 'certificate.owner_cleared',
        entityType: 'certificate',
        entityId: input.hostname,
        requestId: options.requestId ?? null,
        ipAddress: options.ipAddress ?? null,
      });
      return { hostname: input.hostname, cleared: true as const };
    }

    const member = await this.db
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          eq(memberships.userId, input.ownerUserId),
          eq(memberships.status, 'active'),
        ),
      )
      .limit(1);
    if (!member[0]) throw notFound('Member');

    const note = input.note?.trim() ? input.note.trim() : null;
    const [saved] = await this.db
      .insert(certificateAssignments)
      .values({
        organizationId,
        hostname: input.hostname,
        ownerUserId: input.ownerUserId,
        remindDaysBefore: input.remindDaysBefore,
        note,
        updatedBy: actorUserId,
      })
      .onConflictDoUpdate({
        target: [certificateAssignments.organizationId, certificateAssignments.hostname],
        set: {
          ownerUserId: input.ownerUserId,
          remindDaysBefore: input.remindDaysBefore,
          note,
          updatedBy: actorUserId,
          updatedAt: new Date(),
        },
      })
      .returning();
    if (!saved) throw new Error('The certificate assignment was not stored.');

    await this.audit.record({
      organizationId,
      actorUserId,
      action: 'certificate.owner_assigned',
      entityType: 'certificate',
      entityId: input.hostname,
      metadata: { remindDaysBefore: input.remindDaysBefore },
      requestId: options.requestId ?? null,
      ipAddress: options.ipAddress ?? null,
    });

    return { hostname: saved.hostname, cleared: false as const, remindDaysBefore: saved.remindDaysBefore };
  }
}
