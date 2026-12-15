import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import type {
  DashboardSummary,
  IncidentActivityItem,
  IncidentEventType,
  MonitorState,
  SslCertificateOverview,
} from '@sitesentinel/shared';
import { INCIDENT_STATUS_LABELS, UPTIME_METHOD_SHORT } from '@sitesentinel/shared';

import { Badge, EmptyState, type BadgeTone } from '../components/ui';
import { api } from '../lib/api';
import {
  certificateCountdown,
  certificateTone,
  formatDateTime,
  formatDuration,
  relativeTime,
} from '../lib/format';
import { useSession } from '../lib/session';

const EVENT_TONES: Record<IncidentEventType, BadgeTone> = {
  detected: 'danger',
  alert_sent: 'info',
  acknowledged: 'warning',
  note: 'neutral',
  update: 'brand',
  resolved: 'success',
  maintenance: 'neutral',
};

const EVENT_LABELS: Record<IncidentEventType, string> = {
  detected: 'Detected',
  alert_sent: 'Alert sent',
  acknowledged: 'Acknowledged',
  note: 'Note',
  update: 'Update',
  resolved: 'Resolved',
  maintenance: 'Maintenance',
};

function severityTone(severity: string): BadgeTone {
  if (severity === 'critical') return 'danger';
  if (severity === 'major') return 'warning';
  return 'neutral';
}

function CertificateRow({
  certificate,
  organizationId,
}: {
  certificate: SslCertificateOverview['certificates'][number];
  organizationId: string | null;
}) {
  const tone = certificateTone(certificate.daysRemaining);
  const urgency =
    certificate.daysRemaining === null
      ? 0
      : certificate.daysRemaining <= 0
        ? 100
        : Math.max(4, Math.min(100, 100 - (certificate.daysRemaining / 90) * 100));
  const barColor =
    tone === 'danger'
      ? 'bg-[color:var(--color-danger)]'
      : tone === 'warning'
        ? 'bg-[color:var(--color-warning)]'
        : tone === 'success'
          ? 'bg-[color:var(--color-success)]'
          : 'bg-line-strong';

  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link to={`/${organizationId}/monitors/${certificate.monitorId}`} className="block truncate text-[13px] font-medium text-ink no-underline hover:text-brand-400">
            {certificate.monitorName}
          </Link>
          <p className="truncate text-xs text-ink-subtle">
            {certificate.host}
            {certificate.issuer ? ` · ${certificate.issuer}` : ''}
          </p>
        </div>
        <Badge tone={tone}>{certificateCountdown(certificate.daysRemaining)}</Badge>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-sunken" aria-hidden="true">
        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${urgency}%` }} />
      </div>
      <p className="mt-1 text-[11px] text-ink-subtle">
        {certificate.expiresAt ? `Expires ${formatDateTime(certificate.expiresAt)}` : certificate.safeMessage}
        {certificate.checkedAt ? ` · checked ${relativeTime(certificate.checkedAt)}` : ''}
      </p>
    </li>
  );
}

export function DashboardPage() {
  const { activeOrganizationId } = useSession();

  const summary = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'dashboard'],
    queryFn: () => api.get<DashboardSummary>(`/${activeOrganizationId}/dashboard/summary`),
    enabled: Boolean(activeOrganizationId),
  });
  const certificates = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'ssl-overview'],
    queryFn: () => api.get<SslCertificateOverview>(`/${activeOrganizationId}/ssl`),
    enabled: Boolean(activeOrganizationId),
  });
  const activity = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'incident-activity'],
    queryFn: () => api.get<{ activity: IncidentActivityItem[] }>(`/${activeOrganizationId}/incidents/activity?limit=8`),
    enabled: Boolean(activeOrganizationId),
  });

  if (summary.isError) {
    return (
      <>
        <div className="page-header">
          <h1>Dashboard</h1>
        </div>
        <div className="card p-4">Failed to load the dashboard.</div>
      </>
    );
  }

  const data = summary.data;
  const stateCounts: Partial<Record<MonitorState, number>> = data?.stateCounts ?? {};
  const totalMonitors = data?.monitorCount ?? 0;
  const availability = data?.organizationUptimePercent ?? null;
  const ssl = certificates.data;
  const certificateRows = ssl?.certificates.slice(0, 6) ?? [];

  return (
    <>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1>Dashboard</h1>
          <p className="mt-1 text-[13px] text-ink-muted">
            {data ? `${data.rangeLabel} · ${UPTIME_METHOD_SHORT}` : 'Loading your monitoring summary…'}
          </p>
        </div>
        <Link to={`/${activeOrganizationId}/monitors`} className="btn btn-secondary">
          View monitors
        </Link>
      </div>

      <div className="dashboard-hero mb-5 overflow-hidden rounded-xl border border-brand-500/20 p-5 sm:p-7">
        <div className="relative z-10 max-w-2xl">
          <p className="dashboard-kicker">Signal health / {data?.rangeLabel ?? 'last 24 hours'}</p>
          <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-2">
            <p className="text-4xl font-semibold tracking-tight text-ink">
              {availability === null ? 'No data yet' : `${availability}%`}
            </p>
            <p className="mb-1 text-sm text-ink-muted">organization uptime</p>
          </div>
          <p className="mt-2 text-sm text-ink-muted">
            {data?.totalChecks ?? 0} checks recorded in this window.
            {data?.coverage !== null && data?.coverage !== undefined
              ? ` Data coverage ${Math.round(data.coverage * 100)}% of ${data.expectedChecks} expected probes.`
              : ''}
            {data?.staleMonitorCount ? ` ${data.staleMonitorCount} monitor(s) are stale.` : ''}
          </p>
        </div>
        <div className="dashboard-orbit" aria-hidden="true" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Total monitors</p>
          <p className="mt-2 text-3xl font-semibold text-ink">{totalMonitors}</p>
          <p className="mt-1 text-xs text-ink-subtle">{stateCounts.paused ?? 0} paused</p>
        </div>
        <div className="card">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Up</p>
          <p className="mt-2 text-3xl font-semibold text-success">{stateCounts.up ?? 0}</p>
          <p className="mt-1 text-xs text-ink-subtle">{stateCounts.degraded ?? 0} degraded</p>
        </div>
        <div className="card">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Down</p>
          <p className="mt-2 text-3xl font-semibold text-danger">{stateCounts.down ?? 0}</p>
          <p className="mt-1 text-xs text-ink-subtle">{(stateCounts.unknown ?? 0) + (stateCounts.pending ?? 0)} unknown / pending</p>
        </div>
        <div className="card">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Open incidents</p>
          <p className="mt-2 text-3xl font-semibold text-warning">{data?.openIncidentCount ?? 0}</p>
          <p className="mt-1 text-xs text-ink-subtle">{data?.incidentsLast24h ?? 0} in the last 24h</p>
        </div>
      </div>

      {data?.warnings.length ? (
        <ul className="mt-4 space-y-2">
          {data.warnings.map((warning) => (
            <li
              key={`${warning.code}-${warning.message}`}
              className={
                warning.level === 'critical'
                  ? 'rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 text-[13px] text-ink'
                  : warning.level === 'warning'
                    ? 'rounded-lg border border-warning/30 bg-warning-soft px-4 py-3 text-[13px] text-ink'
                    : 'rounded-lg border border-info/30 bg-info-soft px-4 py-3 text-[13px] text-ink'
              }
            >
              <span className="font-semibold uppercase tracking-wide text-xs">
                {warning.level === 'critical' ? 'Critical' : warning.level === 'warning' ? 'Warning' : 'Info'}
              </span>{' '}
              {warning.message}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <section className="card">
            <header className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <h2>Certificates</h2>
                <p className="mt-0.5 text-[13px] text-ink-muted">
                  Countdown measured from now against the last real TLS handshake.
                </p>
              </div>
              {ssl ? (
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={ssl.totals.expired > 0 ? 'danger' : 'success'}>{ssl.totals.expired} expired</Badge>
                  <Badge tone={ssl.totals.expiringSoon > 0 ? 'warning' : 'neutral'}>{ssl.totals.expiringSoon} ≤ 7 days</Badge>
                  <Badge tone="neutral">{ssl.totals.unavailable} unavailable</Badge>
                </div>
              ) : null}
            </header>
            <div className="px-4 py-2">
              {certificates.isLoading ? (
                <p className="py-4 text-[13px] text-ink-muted">Loading certificates…</p>
              ) : certificates.isError ? (
                <p className="py-4 text-[13px] text-danger">Failed to load the certificate inventory.</p>
              ) : certificateRows.length === 0 ? (
                <EmptyState
                  title="No certificate data yet"
                  description="Add an SSL certificate monitor, or point an HTTPS monitor at a site. Countdowns appear after the first real handshake."
                />
              ) : (
                <ul className="divide-y divide-line">
                  {certificateRows.map((certificate) => (
                    <CertificateRow key={certificate.monitorId} certificate={certificate} organizationId={activeOrganizationId} />
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="card">
            <header className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2>Recent incidents</h2>
              <Link to={`/${activeOrganizationId}/incidents`} className="text-[13px] text-brand-400">
                All incidents
              </Link>
            </header>
            {data?.recentIncidents.length ? (
              <ul className="divide-y divide-line px-4">
                {data.recentIncidents.map((incident) => (
                  <li key={incident.id} className="py-3 first:pt-3 last:pb-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <Link to={`/${activeOrganizationId}/incidents/${incident.id}`} className="text-[13px] font-medium text-ink no-underline hover:text-brand-400">
                        {incident.title}
                      </Link>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone={severityTone(incident.severity)}>{incident.severity}</Badge>
                        <Badge tone={incident.status === 'resolved' ? 'success' : incident.status === 'acknowledged' ? 'warning' : 'danger'}>
                          {INCIDENT_STATUS_LABELS[incident.status]}
                        </Badge>
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-ink-subtle">
                      Started {relativeTime(incident.startedAt)}
                      {incident.durationSeconds !== null ? ` · lasted ${formatDuration(incident.durationSeconds)}` : ''}
                      {incident.maintenance ? ' · during maintenance' : ''}
                      {incident.monitors.length ? ` · ${incident.monitors.map((monitor) => monitor.publicLabel ?? monitor.name).join(', ')}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="px-4 py-6 text-[13px] text-ink-muted">No incidents recorded yet.</div>
            )}
          </section>

          {data?.slowestMonitors.length ? (
            <section className="card">
              <header className="border-b border-line px-4 py-3">
                <h2>Slowest endpoints</h2>
                <p className="mt-0.5 text-[13px] text-ink-muted">Average latency in the selected window.</p>
              </header>
              <ul className="divide-y divide-line px-4">
                {data.slowestMonitors.map((monitor) => (
                  <li key={monitor.id} className="flex items-center justify-between gap-3 py-2.5">
                    <Link to={`/${activeOrganizationId}/monitors/${monitor.id}`} className="truncate text-[13px] text-ink no-underline hover:text-brand-400">
                      {monitor.name}
                    </Link>
                    <span className="tabular shrink-0 text-[13px] text-ink-muted">
                      {monitor.averageLatencyMs} ms · {monitor.checks} checks
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        <div className="space-y-4">
          <section className="card">
            <header className="border-b border-line px-4 py-3">
              <h2>Activity</h2>
              <p className="mt-0.5 text-[13px] text-ink-muted">Persisted incident timeline events.</p>
            </header>
            {activity.isLoading ? (
              <p className="px-4 py-4 text-[13px] text-ink-muted">Loading activity…</p>
            ) : activity.data?.activity.length ? (
              <ol className="px-4 py-3">
                {activity.data.activity.map((event) => (
                  <li key={event.id} className="relative border-l border-line pb-4 pl-4 last:pb-0">
                    <span className="absolute -left-[3px] top-1.5 h-1.5 w-1.5 rounded-full bg-brand-500" aria-hidden="true" />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={EVENT_TONES[event.eventType]}>{EVENT_LABELS[event.eventType]}</Badge>
                      <span className="text-[11px] text-ink-subtle">{relativeTime(event.createdAt)}</span>
                    </div>
                    <Link to={`/${activeOrganizationId}/incidents/${event.incidentId}`} className="mt-1 block text-[13px] text-ink no-underline hover:text-brand-400">
                      {event.message}
                    </Link>
                    <p className="text-xs text-ink-subtle">
                      {event.incidentTitle}
                      {event.actorName ? ` · ${event.actorName}` : ''}
                    </p>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="px-4 py-6 text-[13px] text-ink-muted">No incident activity yet.</div>
            )}
          </section>

          <section className="card">
            <header className="border-b border-line px-4 py-3">
              <h2>Active maintenance</h2>
            </header>
            {data?.activeMaintenance.length ? (
              <ul className="divide-y divide-line px-4">
                {data.activeMaintenance.map((window) => (
                  <li key={window.id} className="py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-medium text-ink">{window.name}</span>
                      <Badge tone="warning">Active</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-ink-subtle">
                      {window.monitorCount} monitor(s) · ends {relativeTime(window.endsAt)}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="px-4 py-6 text-[13px] text-ink-muted">No maintenance window is active right now.</div>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
