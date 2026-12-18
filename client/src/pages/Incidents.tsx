import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';

import type { IncidentListItem, IncidentSeverity, IncidentStatus, Paginated } from '@sitesentinel/shared';
import { INCIDENT_SEVERITIES, INCIDENT_STATUSES, INCIDENT_STATUS_LABELS } from '@sitesentinel/shared';

import { Badge, Button, Card, EmptyState, ErrorState, Input, PageHeader, Select, TableSkeleton, type BadgeTone } from '../components/ui';
import { api } from '../lib/api';
import { countLabel, formatDuration, relativeTime } from '../lib/format';
import { useSession } from '../lib/session';

export function severityTone(severity: IncidentSeverity): BadgeTone {
  if (severity === 'critical') return 'danger';
  if (severity === 'major') return 'warning';
  return 'neutral';
}

export function statusTone(status: IncidentStatus): BadgeTone {
  if (status === 'resolved') return 'success';
  if (status === 'acknowledged') return 'warning';
  return 'danger';
}

interface CorrelationReport {
  asOf: string;
  windowHours: number;
  openIncidents: number;
  clusteredIncidents: number;
  clusters: Array<{
    id: string;
    incidentIds: string[];
    incidents: Array<{
      id: string;
      title: string;
      severity: IncidentSeverity;
      status: IncidentStatus;
      startedAt: string;
      monitors: Array<{ id: string; name: string; target: string; host: string }>;
    }>;
    sharedHosts: string[];
    sharedTags: string[];
    spreadMinutes: number;
    confidence: 'high' | 'medium' | 'low';
    evidence: string[];
  }>;
  note: string;
}

/**
 * Correlation hint across unresolved incidents. It never merges or resolves
 * anything: each incident stays its own record and the cluster only says why
 * they might share a cause.
 */
function CorrelationCard({ organizationId }: { organizationId: string }) {
  const report = useQuery({
    queryKey: ['sitesentinel', organizationId, 'incident-correlation'],
    queryFn: () => api.get<CorrelationReport>(`/${organizationId}/incidents/correlation`),
    enabled: Boolean(organizationId),
  });

  const data = report.data;
  if (report.isError) return null;
  if (!data || data.openIncidents < 2) return null;

  const confidenceTone: Record<'high' | 'medium' | 'low', BadgeTone> = {
    high: 'danger',
    medium: 'warning',
    low: 'neutral',
  };

  return (
    <Card
      title="Possible correlated incidents"
      description={`Within ${data.windowHours}h of each other. A hint, not a diagnosis - nothing is merged or resolved automatically.`}
      className="mb-4"
    >
      {data.clusters.length === 0 ? (
        <p className="text-sm text-ink-muted">
          {data.openIncidents} unresolved incident(s) are open, but none share a host, a tag or a start time.
        </p>
      ) : (
        <ul className="space-y-3">
          {data.clusters.map((cluster) => (
            <li key={cluster.id} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={confidenceTone[cluster.confidence]}>
                  {cluster.confidence} confidence
                </Badge>
                <span className="text-xs text-ink-muted">
                  {cluster.incidents.length} incident(s) within {cluster.spreadMinutes} minute(s)
                </span>
              </div>
              <ul className="mt-2 space-y-1">
                {cluster.incidents.map((incident) => (
                  <li key={incident.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <Link
                      to={`/${organizationId}/incidents/${incident.id}`}
                      className="text-ink no-underline hover:text-brand-400"
                    >
                      {incident.title}
                    </Link>
                    <Badge tone={severityTone(incident.severity)}>{incident.severity}</Badge>
                    <span className="text-xs text-ink-subtle">
                      {relativeTime(incident.startedAt)} · {incident.monitors.map((monitor) => monitor.name).join(', ')}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-ink-muted">{cluster.evidence.join(' · ')}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function IncidentsPage() {
  const { activeOrganizationId } = useSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const monitorIdFilter = searchParams.get('monitorId') ?? '';
  const [status, setStatus] = useState<'all' | IncidentStatus>('all');
  const [severity, setSeverity] = useState<'all' | IncidentSeverity>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const params = new URLSearchParams({ page: String(page), pageSize: '20' });
  if (status !== 'all') params.set('status', status);
  if (severity !== 'all') params.set('severity', severity);
  if (search.trim()) params.set('q', search.trim());
  if (monitorIdFilter) params.set('monitorId', monitorIdFilter);

  const incidents = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'incidents', params.toString()],
    queryFn: () => api.get<Paginated<IncidentListItem>>(`/${activeOrganizationId}/incidents?${params.toString()}`),
    enabled: Boolean(activeOrganizationId),
  });

  const resetPage = () => setPage(1);
  const filtersActive = status !== 'all' || severity !== 'all' || search.trim().length > 0 || Boolean(monitorIdFilter);
  const clearAllFilters = () => {
    setStatus('all');
    setSeverity('all');
    setSearch('');
    resetPage();
    if (monitorIdFilter) {
      const next = new URLSearchParams(searchParams);
      next.delete('monitorId');
      setSearchParams(next);
    }
  };

  return (
    <>
      <PageHeader
        title="Incidents"
        description="Every outage that crossed a monitor's failure threshold, with its persisted timeline."
      />

      <CorrelationCard organizationId={activeOrganizationId ?? ''} />

      {monitorIdFilter ? (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
          <Badge tone="brand">Filtered to one monitor</Badge>
          <button
            type="button"
            className="underline hover:text-ink"
            onClick={clearAllFilters}
          >
            Clear filter
          </button>
        </div>
      ) : null}
      <div className="card mb-4">
        <div className="grid gap-3 p-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink">Status</span>
            <Select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as 'all' | IncidentStatus);
                resetPage();
              }}
            >
              <option value="all">All statuses</option>
              {INCIDENT_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {INCIDENT_STATUS_LABELS[value]}
                </option>
              ))}
            </Select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink">Severity</span>
            <Select
              value={severity}
              onChange={(event) => {
                setSeverity(event.target.value as 'all' | IncidentSeverity);
                resetPage();
              }}
            >
              <option value="all">All severities</option>
              {INCIDENT_SEVERITIES.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </Select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink">Search</span>
            <Input
              value={search}
              placeholder="Incident title…"
              onChange={(event) => {
                setSearch(event.target.value);
                resetPage();
              }}
            />
          </label>
        </div>
        {filtersActive ? (
          <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2">
            <span className="text-xs text-ink-subtle">Filters are narrowing the list.</span>
            <Button size="sm" variant="ghost" onClick={clearAllFilters}>
              Clear filters
            </Button>
          </div>
        ) : null}
      </div>

      <div className="card">
        {incidents.isLoading ? (
          <TableSkeleton rows={5} columns={4} />
        ) : incidents.isError ? (
          <div className="p-4">
            <ErrorState message="Incidents could not be loaded." onRetry={() => void incidents.refetch()} />
          </div>
        ) : incidents.data?.items.length === 0 ? (
          <EmptyState
            title={filtersActive ? 'No incidents match' : 'No incidents yet'}
            description={
              filtersActive
                ? 'Change or clear the filters to see more incidents.'
                : 'When a monitor fails past its threshold, the incident appears here with its full timeline.'
            }
            action={
              filtersActive ? (
                <Button variant="secondary" onClick={clearAllFilters}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {incidents.data?.items.map((incident) => (
                <li key={incident.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        to={`/${activeOrganizationId}/incidents/${incident.id}`}
                        className="text-sm font-medium text-ink no-underline hover:text-brand-400"
                      >
                        {incident.title}
                      </Link>
                      <p className="mt-1 text-xs text-ink-subtle">
                        Started {relativeTime(incident.startedAt)}
                        {incident.durationSeconds !== null
                          ? ` · duration ${formatDuration(incident.durationSeconds)}`
                          : ' · ongoing'}
                        {incident.monitors.length
                          ? ` · ${incident.monitors.map((monitor) => monitor.publicLabel ?? monitor.name).join(', ')}`
                          : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {incident.maintenance ? <Badge tone="neutral">Maintenance</Badge> : null}
                      <Badge tone={severityTone(incident.severity)}>{incident.severity}</Badge>
                      <Badge tone={statusTone(incident.status)}>{INCIDENT_STATUS_LABELS[incident.status]}</Badge>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <footer className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-ink-muted">
              <span>
                Page {incidents.data?.page} of {incidents.data?.totalPages} · {countLabel(incidents.data?.total ?? 0, 'incident')}
              </span>
              <span className="flex gap-2">
                <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={page >= (incidents.data?.totalPages ?? 1)}
                  onClick={() => setPage((value) => value + 1)}
                >
                  Next
                </Button>
              </span>
            </footer>
          </>
        )}
      </div>
    </>
  );
}
