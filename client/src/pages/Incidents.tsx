import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';

import type { IncidentListItem, IncidentSeverity, IncidentStatus, Paginated } from '@sitesentinel/shared';
import { INCIDENT_SEVERITIES, INCIDENT_STATUSES, INCIDENT_STATUS_LABELS } from '@sitesentinel/shared';

import { Badge, Button, EmptyState, ErrorState, Input, PageHeader, Select, TableSkeleton, type BadgeTone } from '../components/ui';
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
