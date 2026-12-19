/**
 * Exports: download one dataset as CSV.
 *
 * The server owns what each dataset contains, the tenant scope, the audit
 * record and the formula escaping; this page only assembles the request and
 * hands the file to the browser.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { MonitorSummary, Paginated } from '@sitesentinel/shared';

import { Button, Card, Field, PageHeader, Select } from '../components/ui';
import { api, apiDownload, ApiError } from '../lib/api';
import { usePermission, useSession } from '../lib/session';

type Dataset = 'monitors' | 'checks' | 'incidents' | 'alert_deliveries';

const DATASETS: Array<{
  id: Dataset;
  label: string;
  description: string;
  usesMonitor: boolean;
  usesRange: boolean;
}> = [
  {
    id: 'monitors',
    label: 'Monitors',
    description: 'Every active monitor with its target, state, interval and last result.',
    usesMonitor: false,
    usesRange: false,
  },
  {
    id: 'checks',
    label: 'Check history',
    description: 'Every recorded check result, newest first (up to 50 000 rows).',
    usesMonitor: true,
    usesRange: true,
  },
  {
    id: 'incidents',
    label: 'Incidents',
    description: 'Incidents with severity, status, duration and resolution reason.',
    usesMonitor: false,
    usesRange: true,
  },
  {
    id: 'alert_deliveries',
    label: 'Alert delivery history',
    description: 'Every alert attempt with its channel, status and failure code.',
    usesMonitor: true,
    usesRange: false,
  },
];

export function ExportsPage() {
  const { activeOrganizationId } = useSession();
  const canExport = usePermission('report.export');

  const [dataset, setDataset] = useState<Dataset>('monitors');
  const [monitorId, setMonitorId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rangeError, setRangeError] = useState<string | null>(null);

  const selected = DATASETS.find((entry) => entry.id === dataset)!;

  const monitors = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'monitors', 'export-picker'],
    queryFn: () =>
      api.get<Paginated<MonitorSummary>>(`/${activeOrganizationId}/monitors?pageSize=100&sort=name`),
    enabled: Boolean(activeOrganizationId) && selected.usesMonitor,
  });

  async function download() {
    setError(null);
    setRangeError(null);

    if (from && to && Date.parse(from) >= Date.parse(to)) {
      setRangeError('The start of the range must be before its end.');
      return;
    }

    setDownloading(true);
    try {
      await apiDownload(
        `/${activeOrganizationId}/exports`,
        `sitesentinel-${dataset}.csv`,
        'POST',
        {
          dataset,
          ...(selected.usesMonitor && monitorId ? { monitorId } : {}),
          ...(selected.usesRange && from ? { from: new Date(from).toISOString() } : {}),
          ...(selected.usesRange && to ? { to: new Date(to).toISOString() } : {}),
        },
      );
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The export could not be generated.');
    } finally {
      setDownloading(false);
    }
  }

  if (!canExport) {
    return (
      <>
        <PageHeader title="Exports" />
        <Card>
          <p className="text-sm text-ink-muted">
            Your role does not allow generating exports. Ask an admin for the{' '}
            <code>report.export</code> permission.
          </p>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Exports"
        description="Download this organization's data as CSV. Every export is audit-logged and escaped against spreadsheet formula injection."
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="1. Choose a dataset">
          <div className="space-y-4">
            <Field label="Dataset" hint={selected.description}>
              {({ id, describedBy }) => (
                <Select
                  id={id}
                  aria-describedby={describedBy}
                  value={dataset}
                  onChange={(event) => {
                    setDataset(event.target.value as Dataset);
                    setMonitorId('');
                  }}
                >
                  {DATASETS.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            {selected.usesMonitor ? (
              <Field
                label="Monitor"
                hint="Optional. Leave empty to export every monitor."
              >
                {({ id, describedBy }) => (
                  <Select
                    id={id}
                    aria-describedby={describedBy}
                    value={monitorId}
                    onChange={(event) => setMonitorId(event.target.value)}
                    disabled={monitors.isLoading}
                  >
                    <option value="">All monitors</option>
                    {(monitors.data?.items ?? []).map((monitor) => (
                      <option key={monitor.id} value={monitor.id}>
                        {monitor.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : null}

            {selected.usesRange ? (
              <>
                <Field label="From" hint="Optional. Leave empty for no lower bound.">
                  {({ id, describedBy }) => (
                    <input
                      id={id}
                      type="datetime-local"
                      aria-describedby={describedBy}
                      className="h-10 w-full rounded-lg border border-line-strong bg-surface-raised px-3 text-sm text-ink"
                      value={from}
                      onChange={(event) => setFrom(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="To" error={rangeError ?? undefined} hint="Optional. Leave empty for no upper bound.">
                  {({ id, describedBy, invalid }) => (
                    <input
                      id={id}
                      type="datetime-local"
                      aria-describedby={describedBy}
                      aria-invalid={invalid || undefined}
                      className="h-10 w-full rounded-lg border border-line-strong bg-surface-raised px-3 text-sm text-ink"
                      value={to}
                      onChange={(event) => setTo(event.target.value)}
                    />
                  )}
                </Field>
              </>
            ) : null}
          </div>
        </Card>

        <Card title="2. Download">
          <p className="text-sm text-ink-muted">
            The file is generated on the server from this organization&apos;s data only. Counts
            and contents are exactly what the API returns; nothing is estimated in the browser.
          </p>

          {error ? (
            <p role="alert" className="mt-3 text-sm text-danger">
              {error}
            </p>
          ) : null}

          <Button
            className="mt-4"
            variant="primary"
            loading={downloading}
            onClick={() => void download()}
          >
            Download {selected.label.toLowerCase()} CSV
          </Button>

          <p className="mt-3 text-xs text-ink-subtle">
            Check history stops at the 50 000 most recent rows. Use the monitor and date range to
            narrow a large workspace.
          </p>
        </Card>
      </div>
    </>
  );
}
