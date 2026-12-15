import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';

import type { IncidentDetail } from '@sitesentinel/shared';
import { INCIDENT_STATUS_LABELS } from '@sitesentinel/shared';

import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { Badge, Button, ErrorState, PageHeader, Skeleton, Textarea } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { formatDateTime, formatDuration, relativeTime } from '../lib/format';
import { useSession } from '../lib/session';
import { severityTone, statusTone } from './Incidents';

function eventTone(eventType: string) {
  switch (eventType) {
    case 'detected':
      return 'danger' as const;
    case 'resolved':
      return 'success' as const;
    case 'acknowledged':
      return 'warning' as const;
    case 'alert_sent':
      return 'info' as const;
    default:
      return 'neutral' as const;
  }
}

const EVENT_LABELS: Record<string, string> = {
  detected: 'Detected',
  alert_sent: 'Alert sent',
  acknowledged: 'Acknowledged',
  note: 'Note',
  update: 'Update',
  resolved: 'Resolved',
  maintenance: 'Maintenance',
};

export function IncidentDetailPage() {
  const { incidentId = '' } = useParams();
  const { activeOrganizationId } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [ackOpen, setAckOpen] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [ackNote, setAckNote] = useState('');
  const [resolution, setResolution] = useState('');
  const [note, setNote] = useState('');

  const incident = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'incident', incidentId],
    queryFn: () =>
      api.get<{ incident: IncidentDetail }>(`/${activeOrganizationId}/incidents/${incidentId}`),
    enabled: Boolean(activeOrganizationId && incidentId),
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['sitesentinel', activeOrganizationId, 'incident', incidentId],
    });
    await queryClient.invalidateQueries({
      queryKey: ['sitesentinel', activeOrganizationId, 'incidents'],
    });
    await queryClient.invalidateQueries({
      queryKey: ['sitesentinel', activeOrganizationId, 'incident-activity'],
    });
    await queryClient.invalidateQueries({
      queryKey: ['sitesentinel', activeOrganizationId, 'dashboard'],
    });
  };

  const acknowledge = useMutation({
    mutationFn: () =>
      api.post(`/${activeOrganizationId}/incidents/${incidentId}/acknowledge`, {
        ...(ackNote.trim() ? { note: ackNote.trim() } : {}),
      }),
    onSuccess: async () => {
      setAckOpen(false);
      setAckNote('');
      toast.success('Incident acknowledged.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not acknowledge the incident.'),
  });

  const addNote = useMutation({
    mutationFn: () =>
      api.post(`/${activeOrganizationId}/incidents/${incidentId}/notes`, { message: note.trim() }),
    onSuccess: async () => {
      setNote('');
      toast.success('Note added to the timeline.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not add the note.'),
  });

  const resolve = useMutation({
    mutationFn: () =>
      api.post(`/${activeOrganizationId}/incidents/${incidentId}/resolve`, { reason: resolution.trim() }),
    onSuccess: async () => {
      setResolveOpen(false);
      setResolution('');
      toast.success('Incident resolved.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not resolve the incident.'),
  });

  if (incident.isError) {
    return (
      <>
        <PageHeader title="Incident" breadcrumb={<Link to={`/${activeOrganizationId}/incidents`}>Incidents</Link>} />
        <ErrorState message="Failed to load the incident." onRetry={() => void incident.refetch()} />
      </>
    );
  }

  if (incident.isLoading) {
    return (
      <>
        <PageHeader
          title="Incident"
          breadcrumb={<Link to={`/${activeOrganizationId}/incidents`}>Incidents</Link>}
          description="Loading the incident timeline…"
        />
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-80 lg:col-span-2" />
          <Skeleton className="h-80" />
        </div>
      </>
    );
  }

  const data = incident.data?.incident;
  const isResolved = data?.status === 'resolved';

  return (
    <>
      <PageHeader
        title={data?.title ?? 'Incident'}
        breadcrumb={<Link to={`/${activeOrganizationId}/incidents`}>Incidents</Link>}
        description={
          data
            ? `Started ${formatDateTime(data.startedAt)} · ${data.durationSeconds !== null ? `lasted ${formatDuration(data.durationSeconds)}` : 'ongoing'}`
            : 'Loading the incident timeline…'
        }
        actions={
          data ? (
            <>
              {data.status === 'open' ? (
                <Button variant="secondary" onClick={() => setAckOpen(true)}>
                  Acknowledge
                </Button>
              ) : null}
              {!isResolved ? (
                <Button variant="primary" onClick={() => setResolveOpen(true)}>
                  Resolve
                </Button>
              ) : null}
            </>
          ) : null
        }
      />

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 space-y-4 lg:col-span-2">
          <section className="card">
            <header className="border-b border-line px-4 py-3">
              <h2>Timeline</h2>
              <p className="mt-0.5 text-sm text-ink-muted">
                Every entry is persisted; the newest activity is added by the probe, an alert or an operator.
              </p>
            </header>
            {data?.events.length ? (
              <ol className="px-4 py-3">
                {data.events.map((event) => (
                  <li key={event.id} className="relative border-l border-line pb-4 pl-4 last:pb-0">
                    <span
                      className={
                        event.eventType === 'resolved'
                          ? 'absolute -left-[3px] top-1.5 h-1.5 w-1.5 rounded-full bg-[color:var(--color-success)]'
                          : event.eventType === 'detected'
                            ? 'absolute -left-[3px] top-1.5 h-1.5 w-1.5 rounded-full bg-[color:var(--color-danger)]'
                            : 'absolute -left-[3px] top-1.5 h-1.5 w-1.5 rounded-full bg-brand-500'
                      }
                      aria-hidden="true"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={eventTone(event.eventType)}>{EVENT_LABELS[event.eventType] ?? event.eventType.replace('_', ' ')}</Badge>
                      <span className="text-xs text-ink-subtle">
                        {formatDateTime(event.createdAt)} · {relativeTime(event.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-ink">{event.message}</p>
                    {event.actorName ? <p className="text-xs text-ink-subtle">by {event.actorName}</p> : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="px-4 py-6 text-sm text-ink-muted">No timeline entries yet.</p>
            )}
            <div className="border-t border-line px-4 py-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-ink">Add an internal note</span>
                <Textarea
                  rows={3}
                  value={note}
                  maxLength={2000}
                  placeholder="What did you find? This stays internal."
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
              <div className="mt-2 flex justify-end">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={note.trim().length === 0}
                  loading={addNote.isPending}
                  onClick={() => addNote.mutate()}
                >
                  Add note
                </Button>
              </div>
            </div>
          </section>

          {data?.alerts.length ? (
            <section className="card">
              <header className="border-b border-line px-4 py-3">
                <h2>Alert deliveries</h2>
              </header>
              <ul className="divide-y divide-line">
                {data.alerts.map((alert) => (
                  <li key={alert.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                    <span className="text-ink">
                      {alert.channelName} <span className="text-ink-subtle">({alert.channelType})</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <Badge tone={alert.status === 'sent' ? 'success' : alert.status === 'failed' ? 'danger' : 'neutral'}>
                        {alert.status}
                      </Badge>
                      <span className="text-xs text-ink-subtle">{alert.eventType.replace('_', ' ')}</span>
                      {alert.failureCode ? <span className="text-xs text-danger">{alert.failureCode}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        <div className="min-w-0 space-y-4">
          <section className="card">
            <header className="border-b border-line px-4 py-3">
              <h2>Summary</h2>
            </header>
            {data ? (
              <dl className="grid gap-3 px-4 py-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">Status</dt>
                  <dd>
                    <Badge tone={statusTone(data.status)}>{INCIDENT_STATUS_LABELS[data.status]}</Badge>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">Severity</dt>
                  <dd>
                    <Badge tone={severityTone(data.severity)}>{data.severity}</Badge>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">Detected</dt>
                  <dd className="tabular text-ink">{formatDateTime(data.startedAt)}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">Acknowledged</dt>
                  <dd className="tabular text-ink">{data.acknowledgedAt ? formatDateTime(data.acknowledgedAt) : 'Not yet'}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">Resolved</dt>
                  <dd className="tabular text-ink">{data.resolvedAt ? formatDateTime(data.resolvedAt) : 'Not yet'}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">Maintenance</dt>
                  <dd className="text-ink">{data.maintenance ? 'Yes - during a window' : 'No'}</dd>
                </div>
                {data.resolutionReason ? (
                  <div>
                    <dt className="text-ink-muted">Resolution</dt>
                    <dd className="mt-1 text-ink">{data.resolutionReason}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
          </section>

          <section className="card">
            <header className="border-b border-line px-4 py-3">
              <h2>Affected monitors</h2>
            </header>
            {data?.affectedMonitors.length ? (
              <ul className="divide-y divide-line px-4">
                {data.affectedMonitors.map((monitor) => (
                  <li key={monitor.id} className="py-3">
                    <Link
                      to={`/${activeOrganizationId}/monitors/${monitor.id}`}
                      className="text-sm font-medium text-ink no-underline hover:text-brand-400"
                    >
                      {monitor.name}
                    </Link>
                    <p className="text-xs text-ink-subtle">
                      {monitor.monitorType} · {monitor.target}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-4 text-sm text-ink-muted">No monitors linked.</p>
            )}
          </section>
        </div>
      </div>

      <Modal
        open={ackOpen}
        onClose={() => setAckOpen(false)}
        title="Acknowledge incident"
        description="Acknowledging tells the team someone is on it. An optional note is stored on the timeline."
        footer={
          <>
            <Button variant="ghost" onClick={() => setAckOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={acknowledge.isPending} onClick={() => acknowledge.mutate()}>
              Acknowledge
            </Button>
          </>
        }
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink">Note (optional)</span>
          <Textarea rows={3} value={ackNote} maxLength={1000} onChange={(event) => setAckNote(event.target.value)} />
        </label>
      </Modal>

      <Modal
        open={resolveOpen}
        onClose={() => setResolveOpen(false)}
        title="Resolve incident"
        description="The reason is stored on the timeline and shown wherever the incident appears."
        footer={
          <>
            <Button variant="ghost" onClick={() => setResolveOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={resolution.trim().length < 3}
              loading={resolve.isPending}
              onClick={() => resolve.mutate()}
            >
              Resolve
            </Button>
          </>
        }
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink">Resolution reason</span>
          <Textarea
            rows={3}
            value={resolution}
            maxLength={1000}
            placeholder="What fixed it? e.g. Upstream provider recovered; two consecutive checks succeeded."
            onChange={(event) => setResolution(event.target.value)}
          />
          <span className="text-xs text-ink-subtle">
            {resolution.trim().length < 3 ? 'At least 3 characters are required.' : `${resolution.trim().length} / 1000 characters`}
          </span>
        </label>
      </Modal>
    </>
  );
}
