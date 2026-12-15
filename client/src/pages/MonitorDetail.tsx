import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';

import type {
  MonitorCheck,
  MonitorDetail,
  Paginated,
  UptimeReport,
} from '@sitesentinel/shared';
import {
  DOMAIN_CHECK_STATUS_LABELS,
  FAILURE_TYPE_LABELS,
  MONITOR_TYPE_LABELS,
  SSL_WARNING_DAYS,
} from '@sitesentinel/shared';

import { useToast } from '../components/Toast';
import { Badge, Button, EmptyState, ErrorState, PageHeader, Select, Spinner, TableSkeleton } from '../components/ui';
import { MonitorStatusBadge } from '../components/patterns';
import { api, ApiError } from '../lib/api';
import {
  certificateCountdown,
  certificateTone,
  countLabel,
  formatDateTime,
  relativeTime,
} from '../lib/format';
import { useSession } from '../lib/session';

export function MonitorDetailPage() {
  const { monitorId = '' } = useParams();
  const { activeOrganizationId } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [checkFilter, setCheckFilter] = useState<'all' | 'success' | 'failure'>('all');
  const [checkPage, setCheckPage] = useState(1);

  const monitor = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'monitor', monitorId],
    queryFn: () => api.get<{ monitor: MonitorDetail }>(`/${activeOrganizationId}/monitors/${monitorId}`),
    enabled: Boolean(activeOrganizationId && monitorId),
  });

  const checks = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'monitor', monitorId, 'checks', checkFilter, checkPage],
    queryFn: () =>
      api.get<Paginated<MonitorCheck>>(
        `/${activeOrganizationId}/monitors/${monitorId}/checks?page=${checkPage}&pageSize=10&result=${checkFilter}`,
      ),
    enabled: Boolean(activeOrganizationId && monitorId),
  });

  const uptime = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'monitor', monitorId, 'uptime'],
    queryFn: () => api.get<UptimeReport>(`/${activeOrganizationId}/monitors/${monitorId}/uptime?buckets=48`),
    enabled: Boolean(activeOrganizationId && monitorId),
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['sitesentinel', activeOrganizationId, 'monitor', monitorId],
    });
    await queryClient.invalidateQueries({
      queryKey: ['sitesentinel', activeOrganizationId, 'monitors'],
    });
    await queryClient.invalidateQueries({
      queryKey: ['sitesentinel', activeOrganizationId, 'dashboard'],
    });
  };

  const setEnabled = useMutation({
    mutationFn: (enabled: boolean) =>
      api.post(`/${activeOrganizationId}/monitors/${monitorId}/${enabled ? 'resume' : 'pause'}`,
        enabled ? undefined : { reason: 'Paused from the monitor detail page.' }),
    onSuccess: async (_result, enabled) => {
      toast.success(enabled ? 'Monitor resumed.' : 'Monitor paused.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not change the monitor.'),
  });

  if (monitor.isError) {
    return (
      <>
        <PageHeader title="Monitor" breadcrumb={<Link to={`/${activeOrganizationId}/monitors`}>Monitors</Link>} />
        <ErrorState message="Failed to load this monitor." onRetry={() => void monitor.refetch()} />
      </>
    );
  }

  const data = monitor.data?.monitor;
  const ssl = data?.lastSsl ?? null;
  const sslTone = certificateTone(ssl?.daysRemaining);
  const report = uptime.data;

  return (
    <>
      <PageHeader
        title={data?.name ?? 'Monitor'}
        breadcrumb={<Link to={`/${activeOrganizationId}/monitors`}>Monitors</Link>}
        description={data ? `${MONITOR_TYPE_LABELS[data.monitorType]} · ${data.target}` : 'Loading monitor…'}
        actions={
          data ? (
            <>
              <Button
                variant="secondary"
                loading={setEnabled.isPending}
                onClick={() => setEnabled.mutate(!data.enabled)}
              >
                {data.enabled ? 'Pause' : 'Resume'}
              </Button>
              <Link to={`/${activeOrganizationId}/incidents?monitorId=${data.id}`} className="btn btn-ghost">
                Incidents
              </Link>
            </>
          ) : null
        }
      />

      {!data ? (
        <div className="card flex items-center gap-2 p-5 text-sm text-ink-muted">
          <Spinner /> Loading monitor…
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 space-y-4 lg:col-span-2">
            <section className="card">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                <h2>Current state</h2>
                <div className="flex items-center gap-2">
                  <MonitorStatusBadge status={data.currentState} />
                  <Badge tone={data.enabled ? 'success' : 'neutral'}>{data.enabled ? 'Enabled' : 'Paused'}</Badge>
                </div>
              </header>
              <dl className="grid gap-4 px-4 py-4 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-ink-muted">Uptime (24h)</dt>
                  <dd className="tabular mt-1 text-lg font-semibold text-ink">
                    {data.uptimePercent === null ? 'No data yet' : `${data.uptimePercent}%`}
                  </dd>
                  <dd className="text-xs text-ink-subtle">
                    {data.checksRecorded} of {data.expectedChecks} expected checks
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Last latency</dt>
                  <dd className="tabular mt-1 text-lg font-semibold text-ink">
                    {data.lastLatencyMs === null ? '—' : `${data.lastLatencyMs} ms`}
                  </dd>
                  <dd className="text-xs text-ink-subtle">average {data.averageLatencyMs ?? '—'} ms</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Last checked</dt>
                  <dd className="mt-1 text-ink">{data.lastCheckedAt ? relativeTime(data.lastCheckedAt) : 'Never'}</dd>
                  <dd className="text-xs text-ink-subtle">
                    every {data.intervalSeconds}s · timeout {data.timeoutMs}ms
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Failure streak</dt>
                  <dd className="tabular mt-1 text-ink">
                    {data.consecutiveFailures} / {data.consecutiveFailureThreshold}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Recovery streak</dt>
                  <dd className="tabular mt-1 text-ink">
                    {data.consecutiveSuccesses} / {data.recoverySuccessThreshold}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Open incidents</dt>
                  <dd className="tabular mt-1 text-ink">{data.openIncidentCount}</dd>
                </div>
              </dl>
              {data.tags.length ? (
                <div className="flex flex-wrap gap-2 border-t border-line px-4 py-3">
                  {data.tags.map((tag) => (
                    <span key={tag} className="rounded bg-surface-sunken px-2 py-1 text-xs text-ink-muted">
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
            </section>

            <section className="card">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                <div>
                  <h2>Uptime trend</h2>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    48 buckets. Bar height is the bucket uptime; a missing probe is empty, never 100%.
                  </p>
                </div>
                {report ? (
                  <span className="text-xs text-ink-subtle">
                    {report.uptimePercent === null ? 'No data yet' : `${report.uptimePercent}% overall`}
                    {report.coverage !== null ? ` · ${Math.round(report.coverage * 100)}% coverage` : ''}
                  </span>
                ) : null}
              </header>
              <div className="px-4 py-4">
                {uptime.isLoading ? (
                  <p className="text-sm text-ink-muted">Loading trend…</p>
                ) : uptime.isError ? (
                  <p className="text-sm text-danger">Failed to load the uptime trend.</p>
                ) : (
                  <>
                    <div className="flex h-20 items-end gap-0.5" role="img" aria-label="Uptime per time bucket">
                      {(report?.points ?? []).map((point) => {
                        const percent = point.uptimePercent;
                        return (
                          <div
                            key={point.at}
                            title={`${formatDateTime(point.at)} · ${
                              percent === null ? 'no checks' : `${percent}% of ${point.totalChecks} checks`
                            }`}
                            className={
                              percent === null
                                ? 'flex-1 rounded-sm bg-line/60'
                                : percent >= 99.5
                                  ? 'flex-1 rounded-sm bg-[color:var(--color-success)]'
                                  : percent >= 95
                                    ? 'flex-1 rounded-sm bg-[color:var(--color-warning)]'
                                    : 'flex-1 rounded-sm bg-[color:var(--color-danger)]'
                            }
                            style={{ height: `${percent === null ? 6 : Math.max(8, percent)}%` }}
                          />
                        );
                      })}
                    </div>
                    <div className="mt-3 grid gap-2 text-xs text-ink-subtle sm:grid-cols-4">
                      <span>Avg {report?.averageLatencyMs ?? '—'} ms</span>
                      <span>p95 {report?.p95LatencyMs ?? '—'} ms</span>
                      <span>{report?.failedChecks ?? 0} failed checks</span>
                      <span>{report?.expectedChecks ?? 0} expected</span>
                    </div>
                    {report?.failureBreakdown.length ? (
                      <ul className="mt-2 flex flex-wrap gap-2 text-xs">
                        {report.failureBreakdown.map((failure) => (
                          <li key={failure.failureType}>
                            <Badge tone="danger">
                              {FAILURE_TYPE_LABELS[failure.failureType] ?? failure.failureType}: {failure.count}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </>
                )}
              </div>
            </section>

            <section className="card">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                <h2>Check history</h2>
                <Select
                  aria-label="Filter checks by result"
                  className="max-w-[12rem]"
                  value={checkFilter}
                  onChange={(event) => {
                    setCheckFilter(event.target.value as 'all' | 'success' | 'failure');
                    setCheckPage(1);
                  }}
                >
                  <option value="all">All results</option>
                  <option value="success">Successful</option>
                  <option value="failure">Failed</option>
                </Select>
              </header>
              {checks.isLoading ? (
                <TableSkeleton rows={4} columns={4} />
              ) : checks.isError ? (
                <div className="p-4">
                  <ErrorState message="Check history could not be loaded." onRetry={() => void checks.refetch()} />
                </div>
              ) : checks.data?.items.length === 0 ? (
                <EmptyState
                  title="No checks yet"
                  description="The worker records one row per probe. Results appear here after the first run."
                />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-line text-xs uppercase text-ink-muted">
                          <th className="px-4 py-2 font-semibold">When</th>
                          <th className="px-2 py-2 font-semibold">Result</th>
                          <th className="px-2 py-2 font-semibold">Status</th>
                          <th className="px-2 py-2 font-semibold">Latency</th>
                          <th className="px-2 py-2 font-semibold">Detail</th>
                        </tr>
                      </thead>
                      <tbody>
                        {checks.data?.items.map((check) => (
                          <tr key={check.id} className="border-b border-line last:border-0">
                            <td className="tabular whitespace-nowrap px-4 py-2 text-ink-muted">
                              {formatDateTime(check.checkedAt)}
                            </td>
                            <td className="px-2 py-2">
                              <Badge tone={check.result === 'success' ? 'success' : 'danger'}>{check.result}</Badge>
                            </td>
                            <td className="tabular px-2 py-2 text-ink-muted">{check.statusCode ?? '—'}</td>
                            <td className="tabular px-2 py-2 text-ink-muted">
                              {check.latencyMs === null ? '—' : `${check.latencyMs} ms`}
                            </td>
                            <td className="max-w-[22rem] px-2 py-2 text-ink-muted">
                              {check.failureType ? (
                                <span className="font-medium text-danger">
                                  {FAILURE_TYPE_LABELS[check.failureType] ?? check.failureType}
                                </span>
                              ) : null}
                              {check.safeMessage ? <span className="block truncate text-xs">{check.safeMessage}</span> : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm text-ink-muted">
                    <span>
                      Page {checks.data?.page} of {checks.data?.totalPages} · {countLabel(checks.data?.total ?? 0, 'check')}
                    </span>
                    <span className="flex gap-2">
                      <Button size="sm" variant="ghost" disabled={checkPage <= 1} onClick={() => setCheckPage((value) => value - 1)}>
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={checkPage >= (checks.data?.totalPages ?? 1)}
                        onClick={() => setCheckPage((value) => value + 1)}
                      >
                        Next
                      </Button>
                    </span>
                  </footer>
                </>
              )}
            </section>
          </div>

          <div className="min-w-0 space-y-4">
            <section className="card">
              <header className="flex items-center justify-between border-b border-line px-4 py-3">
                <h2>Certificate</h2>
                <Badge tone={sslTone}>{ssl?.available ? 'TLS handshake' : 'Unavailable'}</Badge>
              </header>
              <div className="px-4 py-4">
                {!ssl || !ssl.available ? (
                  <>
                    <p className="text-sm text-ink-muted">
                      {ssl?.safeMessage ??
                        'No certificate information has been recorded yet. SiteSentinel never estimates an expiry date.'}
                    </p>
                    <p className="mt-2 text-xs text-ink-subtle">
                      Checked {ssl ? relativeTime(ssl.checkedAt) : 'never'}
                    </p>
                  </>
                ) : (
                  <>
                    <p
                      className={
                        sslTone === 'danger'
                          ? 'text-2xl font-semibold text-danger'
                          : sslTone === 'warning'
                            ? 'text-2xl font-semibold text-warning'
                            : sslTone === 'success'
                              ? 'text-2xl font-semibold text-success'
                              : 'text-2xl font-semibold text-ink-muted'
                      }
                    >
                      {certificateCountdown(ssl.daysRemaining)}
                    </p>
                    <p className="mt-1 text-sm text-ink-muted">Expires {formatDateTime(ssl.expiresAt)}</p>

                    <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Warning lead times">
                      {SSL_WARNING_DAYS.map((level) => {
                        const crossed = ssl.daysRemaining !== null && ssl.daysRemaining <= level;
                        return (
                          <Badge key={level} tone={crossed ? 'danger' : 'neutral'}>
                            {level}d
                          </Badge>
                        );
                      })}
                    </div>

                    <dl className="mt-4 space-y-2 text-sm">
                      <div className="flex justify-between gap-2">
                        <dt className="text-ink-muted">Host</dt>
                        <dd className="truncate text-ink">{ssl.host}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-ink-muted">Issuer</dt>
                        <dd className="truncate text-ink">{ssl.issuer ?? '—'}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-ink-muted">Protocol</dt>
                        <dd className="text-ink">{ssl.protocol ?? '—'}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-ink-muted">Chain valid</dt>
                        <dd className="text-ink">{ssl.chainValid === null ? '—' : ssl.chainValid ? 'Yes' : 'No'}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-ink-muted">Self-signed</dt>
                        <dd className="text-ink">{ssl.selfSigned === null ? '—' : ssl.selfSigned ? 'Yes' : 'No'}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-ink-muted">Checked</dt>
                        <dd className="text-ink">{relativeTime(ssl.checkedAt)}</dd>
                      </div>
                    </dl>
                    {ssl.chainError ? (
                      <p className="mt-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-ink">
                        {ssl.chainError}
                      </p>
                    ) : null}
                  </>
                )}
              </div>
            </section>

            <section className="card">
              <header className="flex items-center justify-between border-b border-line px-4 py-3">
                <h2>Domain expiry</h2>
                <Badge tone="neutral">{data.domainCheck ? DOMAIN_CHECK_STATUS_LABELS[data.domainCheck.status] : 'Not applicable'}</Badge>
              </header>
              <div className="px-4 py-4 text-sm">
                {data.domainCheck ? (
                  <>
                    <p className="text-ink">{data.domainCheck.host}</p>
                    <p className="mt-1 text-ink-muted">{data.domainCheck.safeMessage}</p>
                    <p className="mt-2 text-xs text-ink-subtle">
                      Expiry date: {data.domainCheck.expiresAt ? formatDateTime(data.domainCheck.expiresAt) : 'Unavailable'}
                      {' · '}source: {data.domainCheck.source ?? 'none configured'}
                    </p>
                  </>
                ) : (
                  <p className="text-ink-muted">
                    This monitor is not a domain-expiry monitor. SiteSentinel only reports a registration expiry when a
                    real RDAP/WHOIS source is configured; it never estimates one.
                  </p>
                )}
              </div>
            </section>

            <section className="card">
              <header className="border-b border-line px-4 py-3">
                <h2>Configuration</h2>
              </header>
              <dl className="space-y-2 px-4 py-4 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">Expected codes</dt>
                  <dd className="tabular text-ink">{data.expectedStatusCodes.join(', ') || '—'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">Keyword</dt>
                  <dd className="truncate text-ink">{data.keywordMatch ?? '—'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">Alert channels</dt>
                  <dd className="tabular text-ink">{data.alertChannelCount}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">On status page</dt>
                  <dd className="text-ink">{data.onStatusPage ? 'Yes' : 'No'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">Created</dt>
                  <dd className="text-ink">{formatDateTime(data.createdAt)}</dd>
                </div>
              </dl>
            </section>

            {data.lastCheck ? (
              <section className="card">
                <header className="border-b border-line px-4 py-3">
                  <h2>Last probe</h2>
                </header>
                <dl className="space-y-2 px-4 py-4 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Result</dt>
                    <dd>
                      <Badge tone={data.lastCheck.result === 'success' ? 'success' : 'danger'}>
                        {data.lastCheck.result}
                      </Badge>
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Latency</dt>
                    <dd className="tabular text-ink">
                      {data.lastCheck.latencyMs === null ? '—' : `${data.lastCheck.latencyMs} ms`}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Probe</dt>
                    <dd className="text-ink">
                      {data.lastCheck.probeLocation} · v{data.lastCheck.probeVersion}
                    </dd>
                  </div>
                  {data.lastCheck.safeMessage ? (
                    <p className="text-ink-muted">{data.lastCheck.safeMessage}</p>
                  ) : null}
                </dl>
              </section>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}
