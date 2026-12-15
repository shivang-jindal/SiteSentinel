import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';

import type { PublicStatusPage as PublicStatusPayload } from '@sitesentinel/shared';

import { Badge, EmptyState, Spinner, type BadgeTone } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { formatDateTime, relativeTime } from '../lib/format';

const STATUS_META: Record<
  PublicStatusPayload['overallStatus'],
  { label: string; tone: BadgeTone; description: string }
> = {
  operational: {
    label: 'All systems operational',
    tone: 'success',
    description: 'Every published component is reporting normally.',
  },
  degraded: {
    label: 'Degraded performance',
    tone: 'warning',
    description: 'Some components are slower or partially degraded.',
  },
  partial_outage: {
    label: 'Partial outage',
    tone: 'warning',
    description: 'Some components are unavailable.',
  },
  major_outage: {
    label: 'Major outage',
    tone: 'danger',
    description: 'A significant part of the service is unavailable.',
  },
  unknown: {
    label: 'Status unknown',
    tone: 'neutral',
    description: 'No recent probe data is available, so nothing is claimed to be healthy.',
  },
};

function componentTone(status: PublicStatusPayload['components'][number]['status']): BadgeTone {
  switch (status) {
    case 'operational':
      return 'success';
    case 'degraded':
      return 'warning';
    case 'partial_outage':
      return 'warning';
    case 'major_outage':
      return 'danger';
    default:
      return 'neutral';
  }
}

function componentLabel(status: PublicStatusPayload['components'][number]['status']): string {
  switch (status) {
    case 'operational':
      return 'Operational';
    case 'degraded':
      return 'Degraded';
    case 'partial_outage':
      return 'Partial outage';
    case 'major_outage':
      return 'Major outage';
    default:
      return 'Unknown';
  }
}

export function PublicStatusPage() {
  const { slug = '' } = useParams();
  const [days, setDays] = useState(90);

  const page = useQuery({
    queryKey: ['public-status', slug, days],
    queryFn: () => api.get<PublicStatusPayload>(`/public/status/${slug}?days=${days}`),
    enabled: slug.length > 0,
    retry: false,
  });

  if (page.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status" aria-live="polite">
        <Spinner className="h-6 w-6 text-brand-400" />
        <span className="ml-2 text-sm text-ink-muted">Loading status…</span>
      </div>
    );
  }

  if (page.isError) {
    const notFound = page.error instanceof ApiError && page.error.isNotFound;
    return (
      <div className="mx-auto flex min-h-screen max-w-2xl items-center px-4">
        <div className="card w-full">
          <EmptyState
            title={notFound ? 'Status page not found' : 'Status page unavailable'}
            description={
              notFound
                ? 'This page does not exist or has not been published. Unpublished pages are not discoverable.'
                : 'The status page could not be loaded. Try again in a moment.'
            }
            action={
              notFound ? (
                <Link to="/" className="btn btn-secondary">
                  Go to SiteSentinel
                </Link>
              ) : (
                <button type="button" className="btn btn-secondary" onClick={() => void page.refetch()}>
                  Try again
                </button>
              )
            }
          />
        </div>
      </div>
    );
  }

  const data = page.data;
  if (!data) return null;
  const meta = STATUS_META[data.overallStatus];
  const maxDays = Math.max(1, ...data.uptime.map((entry) => entry.windowDays));

  return (
    <div className="min-h-screen bg-surface-sunken px-4 py-10">
      <main className="mx-auto max-w-3xl space-y-5">
        <header className="card px-5 py-6 sm:px-7">
          <div className="flex items-center gap-3">
            {data.logoUrl ? (
              <img src={data.logoUrl} alt="" className="h-9 w-9 rounded-lg object-contain" />
            ) : null}
            <div className="flex items-center gap-2 text-xs uppercase tracking-[0.14em] text-brand-400">
              <span className="inline-block h-2 w-2 rounded-full bg-brand-500" aria-hidden="true" />
              SiteSentinel status
            </div>
          </div>
          <h1 className="mt-3">{data.title}</h1>
          {data.description ? <p className="mt-1 text-sm text-ink-muted">{data.description}</p> : null}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Badge tone={meta.tone}>{meta.label}</Badge>
            <span className="text-sm text-ink-muted">{meta.description}</span>
          </div>
          <p className="mt-3 text-xs text-ink-subtle">
            Generated {formatDateTime(data.generatedAt)} · showing the last {data.windowDays} days
          </p>
        </header>

        <section className="card">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
            <h2>Components</h2>
            <div className="flex items-center gap-1" role="group" aria-label="History window">
              {[7, 30, 90]
                .filter((value) => value <= maxDays)
                .map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={days === value}
                    className={
                      days === value
                        ? 'rounded-md bg-brand-500/15 px-2.5 py-1 text-xs font-semibold text-brand-400'
                        : 'rounded-md px-2.5 py-1 text-xs text-ink-muted hover:bg-surface-sunken'
                    }
                    onClick={() => setDays(value)}
                  >
                    {value}d
                  </button>
                ))}
            </div>
          </header>
          <ul className="divide-y divide-line px-5">
            {data.components.map((component) => {
              const uptime = data.uptime.find((entry) => entry.label === component.label);
              return (
                <li key={component.label} className="py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-ink">{component.label}</span>
                    <Badge tone={componentTone(component.status)}>{componentLabel(component.status)}</Badge>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-sunken" aria-hidden="true">
                      <div
                        className={
                          uptime?.uptimePercent === null || uptime?.uptimePercent === undefined
                            ? 'h-full bg-line-strong'
                            : uptime.uptimePercent >= 99.5
                              ? 'h-full bg-[color:var(--color-success)]'
                              : uptime.uptimePercent >= 95
                                ? 'h-full bg-[color:var(--color-warning)]'
                                : 'h-full bg-[color:var(--color-danger)]'
                        }
                        style={{ width: `${uptime?.uptimePercent ?? 0}%` }}
                      />
                    </div>
                    <span className="tabular w-24 text-right text-xs text-ink-muted">
                      {uptime?.uptimePercent === null || uptime?.uptimePercent === undefined
                        ? 'No data yet'
                        : `${uptime.uptimePercent}% uptime`}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-subtle">
                    {component.checkedAt ? `Last checked ${relativeTime(component.checkedAt)}` : 'Never checked'}
                    {uptime ? ` · ${uptime.checks} checks in ${uptime.windowDays} days` : ''}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card">
          <header className="border-b border-line px-5 py-3">
            <h2>Incident history</h2>
          </header>
          {data.incidents.length === 0 ? (
            <p className="px-5 py-6 text-sm text-ink-muted">No incidents in the published window.</p>
          ) : (
            <ul className="divide-y divide-line px-5">
              {data.incidents.map((incident) => (
                <li key={incident.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-ink">{incident.title}</span>
                    <div className="flex gap-1.5">
                      <Badge tone={incident.severity === 'critical' ? 'danger' : incident.severity === 'major' ? 'warning' : 'neutral'}>
                        {incident.severity}
                      </Badge>
                      <Badge tone={incident.status === 'resolved' ? 'success' : 'danger'}>{incident.status}</Badge>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-ink-subtle">
                    Started {formatDateTime(incident.startedAt)}
                    {incident.resolvedAt ? ` · resolved ${formatDateTime(incident.resolvedAt)}` : ' · ongoing'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <footer className="pb-6 text-center text-xs text-ink-subtle">
          <p>{data.method}</p>
          <p className="mt-2">
            Powered by <Link to="/" className="text-brand-400">SiteSentinel</Link>
          </p>
        </footer>
      </main>
    </div>
  );
}
