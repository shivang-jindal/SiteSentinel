import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import type { MonitorState, MonitorSummary, MonitorType, Paginated } from '@sitesentinel/shared';
import { MONITOR_STATES, MONITOR_STATE_LABELS, MONITOR_TYPES, MONITOR_TYPE_LABELS } from '@sitesentinel/shared';

import { useToast } from '../components/Toast';
import { Badge, Button, EmptyState, ErrorState, Input, PageHeader, Select, TableSkeleton } from '../components/ui';
import { MonitorStatusBadge } from '../components/patterns';
import { api, ApiError } from '../lib/api';
import { countLabel, formatDateTime, relativeTime } from '../lib/format';
import { usePermission, useSession } from '../lib/session';

export function MonitorsPage() {
  const { activeOrganizationId } = useSession();
  const canPause = usePermission('monitor.pause');
  const queryClient = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [state, setState] = useState<'all' | MonitorState>('all');
  const [type, setType] = useState<'all' | MonitorType>('all');
  const [page, setPage] = useState(1);

  const params = new URLSearchParams({ page: String(page), pageSize: '20' });
  if (search.trim()) params.set('q', search.trim());
  if (state !== 'all') params.set('state', state);
  if (type !== 'all') params.set('type', type);

  const monitors = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'monitors', params.toString()],
    queryFn: () => api.get<Paginated<MonitorSummary>>(`/${activeOrganizationId}/monitors?${params.toString()}`),
    enabled: Boolean(activeOrganizationId),
  });

  const setEnabled = useMutation({
    mutationFn: (monitor: MonitorSummary) =>
      api.post(
        `/${activeOrganizationId}/monitors/${monitor.id}/${monitor.enabled ? 'pause' : 'resume'}`,
        monitor.enabled ? { reason: 'Paused from the monitors list.' } : undefined,
      ),
    onSuccess: async (_result, monitor) => {
      toast.success(monitor.enabled ? 'Monitor paused.' : 'Monitor resumed.');
      await queryClient.invalidateQueries({
        queryKey: ['sitesentinel', activeOrganizationId, 'monitors'],
      });
      await queryClient.invalidateQueries({
        queryKey: ['sitesentinel', activeOrganizationId, 'dashboard'],
      });
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not change the monitor.'),
  });

  const filtersActive = search.trim().length > 0 || state !== 'all' || type !== 'all';
  const clearFilters = () => {
    setSearch('');
    setState('all');
    setType('all');
    setPage(1);
  };

  return (
    <>
      <PageHeader
        title="Monitors"
        description="Every configured probe, its current state and the last recorded result."
        actions={
          <Link to={`/${activeOrganizationId}/monitors/new`} className="btn btn-primary">
            Add monitor
          </Link>
        }
      />

      <div className="card mb-4">
        <div className="grid gap-3 p-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink">Search</span>
            <Input
              placeholder="Name or target…"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink">State</span>
            <Select
              value={state}
              onChange={(event) => {
                setState(event.target.value as 'all' | MonitorState);
                setPage(1);
              }}
            >
              <option value="all">All states</option>
              {MONITOR_STATES.map((value) => (
                <option key={value} value={value}>
                  {MONITOR_STATE_LABELS[value]}
                </option>
              ))}
            </Select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink">Type</span>
            <Select
              value={type}
              onChange={(event) => {
                setType(event.target.value as 'all' | MonitorType);
                setPage(1);
              }}
            >
              <option value="all">All types</option>
              {MONITOR_TYPES.map((value) => (
                <option key={value} value={value}>
                  {MONITOR_TYPE_LABELS[value]}
                </option>
              ))}
            </Select>
          </label>
        </div>
        {filtersActive ? (
          <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2">
            <span className="text-xs text-ink-subtle">Filters are narrowing the list.</span>
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              Clear filters
            </Button>
          </div>
        ) : null}
      </div>

      <div className="card">
        {monitors.isLoading ? (
          <TableSkeleton rows={5} columns={5} />
        ) : monitors.isError ? (
          <div className="p-4">
            <ErrorState message="Monitors could not be loaded." onRetry={() => void monitors.refetch()} />
          </div>
        ) : monitors.data?.items.length === 0 ? (
          <EmptyState
            title={filtersActive ? 'No monitors match' : 'No monitors yet'}
            description={
              filtersActive
                ? 'Change or clear the filters to see more monitors.'
                : 'Add your first monitor to start watching a site, endpoint or certificate.'
            }
            action={
              filtersActive ? (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : (
                <Link to={`/${activeOrganizationId}/monitors/new`} className="btn btn-primary">
                  Add monitor
                </Link>
              )
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs uppercase text-ink-muted">
                    <th className="px-4 py-2 font-semibold">Monitor</th>
                    <th className="px-2 py-2 font-semibold">State</th>
                    <th className="px-2 py-2 font-semibold">Uptime</th>
                    <th className="px-2 py-2 font-semibold">Latency</th>
                    <th className="px-2 py-2 font-semibold">Last check</th>
                    <th className="px-2 py-2 font-semibold">Incidents</th>
                    <th className="px-4 py-2 font-semibold"></th>
                  </tr>
                </thead>
                <tbody>
                  {monitors.data?.items.map((monitor) => (
                    <tr key={monitor.id} className="border-b border-line last:border-0">
                      <td className="max-w-[20rem] px-4 py-2.5">
                        <Link
                          to={`/${activeOrganizationId}/monitors/${monitor.id}`}
                          className="block truncate font-medium text-ink no-underline hover:text-brand-400"
                        >
                          {monitor.name}
                        </Link>
                        <span className="block truncate text-xs text-ink-subtle">{monitor.target}</span>
                      </td>
                      <td className="px-2 py-2.5">
                        <div className="flex flex-col items-start gap-1">
                          <MonitorStatusBadge status={monitor.currentState} />
                          {monitor.stale ? <Badge tone="neutral">stale</Badge> : null}
                          {!monitor.enabled ? <Badge tone="neutral">paused</Badge> : null}
                        </div>
                      </td>
                      <td className="tabular px-2 py-2.5 text-ink-muted">
                        {monitor.uptimePercent === null ? 'No data' : `${monitor.uptimePercent}%`}
                        <span className="block text-xs text-ink-subtle">{monitor.checksRecorded} checks</span>
                      </td>
                      <td className="tabular px-2 py-2.5 text-ink-muted">
                        {monitor.lastLatencyMs === null ? '—' : `${monitor.lastLatencyMs} ms`}
                        <span className="block text-xs text-ink-subtle">avg {monitor.averageLatencyMs ?? '—'} ms</span>
                      </td>
                      <td className="px-2 py-2.5 text-ink-muted">
                        {monitor.lastCheckedAt ? (
                          <>
                            {relativeTime(monitor.lastCheckedAt)}
                            <span className="block text-xs text-ink-subtle">{formatDateTime(monitor.lastCheckedAt)}</span>
                          </>
                        ) : (
                          'Never'
                        )}
                      </td>
                      <td className="tabular px-2 py-2.5">
                        {monitor.openIncidentCount > 0 ? (
                          <Badge tone="danger">{monitor.openIncidentCount} open</Badge>
                        ) : (
                          <span className="text-ink-subtle">0</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="flex justify-end gap-1">
                          <Link to={`/${activeOrganizationId}/monitors/${monitor.id}`} className="btn btn-ghost btn-sm">
                            View
                          </Link>
                          {canPause ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              loading={setEnabled.isPending && setEnabled.variables?.id === monitor.id}
                              onClick={() => setEnabled.mutate(monitor)}
                            >
                              {monitor.enabled ? 'Pause' : 'Resume'}
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-ink-muted">
              <span>
                Page {monitors.data?.page} of {monitors.data?.totalPages} · {countLabel(monitors.data?.total ?? 0, 'monitor')}
              </span>
              <span className="flex gap-2">
                <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={page >= (monitors.data?.totalPages ?? 1)}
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
