import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { MaintenanceWindowSummary, MonitorSummary, Paginated } from '@sitesentinel/shared';
import { RECURRENCE_KIND_LABELS } from '@sitesentinel/shared';

import { ConfirmDialog, Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Select,
  Textarea,
} from '../components/ui';
import { api, ApiError } from '../lib/api';
import { countLabel, formatDateTime, relativeTime, toDateTimeLocal } from '../lib/format';
import { useSession } from '../lib/session';

const WEEKDAYS = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 7, label: 'Sun' },
];

type RecurrenceKind = 'none' | 'daily' | 'weekly' | 'monthly';

interface FormState {
  name: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  recurrenceKind: RecurrenceKind;
  weekdays: number[];
  timeOfDay: string;
  durationMinutes: string;
  reason: string;
  enabled: boolean;
  suppressNotifications: boolean;
  monitorIds: string[];
}

function emptyForm(timezone: string): FormState {
  const start = new Date();
  start.setSeconds(0, 0);
  const end = new Date(start.getTime() + 3_600_000);
  return {
    name: '',
    startsAt: toDateTimeLocal(start),
    endsAt: toDateTimeLocal(end),
    timezone,
    recurrenceKind: 'none',
    weekdays: [new Date().getDay() === 0 ? 7 : new Date().getDay()],
    timeOfDay: '02:00',
    durationMinutes: '60',
    reason: '',
    enabled: true,
    suppressNotifications: true,
    monitorIds: [],
  };
}

function formFromWindow(window: MaintenanceWindowSummary): FormState {
  return {
    name: window.name,
    startsAt: toDateTimeLocal(window.startsAt),
    endsAt: toDateTimeLocal(window.endsAt),
    timezone: window.timezone,
    recurrenceKind: window.recurrence?.kind ?? 'none',
    weekdays: window.recurrence?.weekdays ?? [],
    timeOfDay: window.recurrence?.timeOfDay ?? '02:00',
    durationMinutes: String(window.recurrence?.durationMinutes ?? 60),
    reason: window.reason ?? '',
    enabled: window.enabled,
    suppressNotifications: window.suppressNotifications,
    monitorIds: window.monitorIds,
  };
}

export function MaintenancePage() {
  const { activeOrganizationId } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<MaintenanceWindowSummary | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleting, setDeleting] = useState<MaintenanceWindowSummary | null>(null);

  const windows = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'maintenance-windows'],
    queryFn: () =>
      api.get<{ windows: MaintenanceWindowSummary[]; timezone: string; note: string }>(
        `/${activeOrganizationId}/maintenance-windows`,
      ),
    enabled: Boolean(activeOrganizationId),
  });

  const monitors = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'monitors', 'for-maintenance'],
    queryFn: () =>
      api.get<Paginated<MonitorSummary>>(`/${activeOrganizationId}/monitors?pageSize=100&sort=name`),
    enabled: Boolean(activeOrganizationId),
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['sitesentinel', activeOrganizationId, 'maintenance-windows'],
    });
    await queryClient.invalidateQueries({
      queryKey: ['sitesentinel', activeOrganizationId, 'dashboard'],
    });
  };

  const save = useMutation({
    mutationFn: async (input: { form: FormState; id: string | null }) => {
      const payload = {
        name: input.form.name.trim(),
        startsAt: new Date(input.form.startsAt).toISOString(),
        endsAt: new Date(input.form.endsAt).toISOString(),
        timezone: input.form.timezone,
        recurrence:
          input.form.recurrenceKind === 'none'
            ? null
            : {
                kind: input.form.recurrenceKind,
                ...(input.form.recurrenceKind === 'weekly' ? { weekdays: input.form.weekdays } : {}),
                timeOfDay: input.form.timeOfDay,
                durationMinutes: Number(input.form.durationMinutes),
              },
        reason: input.form.reason.trim() || null,
        enabled: input.form.enabled,
        suppressNotifications: input.form.suppressNotifications,
        monitorIds: input.form.monitorIds,
      };
      if (input.id) {
        return api.patch(`/${activeOrganizationId}/maintenance-windows/${input.id}`, payload);
      }
      return api.post(`/${activeOrganizationId}/maintenance-windows`, payload);
    },
    onSuccess: async () => {
      setFormOpen(false);
      setEditing(null);
      toast.success(editing ? 'Maintenance window updated.' : 'Maintenance window created.');
      await invalidate();
    },
    onError: (error) =>
      toast.error(error instanceof ApiError ? error.message : 'Could not save the maintenance window.'),
  });

  const toggle = useMutation({
    mutationFn: (window: MaintenanceWindowSummary) =>
      api.patch(`/${activeOrganizationId}/maintenance-windows/${window.id}`, { enabled: !window.enabled }),
    onSuccess: async () => {
      toast.success('Maintenance window updated.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not update the window.'),
  });

  const remove = useMutation({
    mutationFn: (window: MaintenanceWindowSummary) =>
      api.del(`/${activeOrganizationId}/maintenance-windows/${window.id}`),
    onSuccess: async () => {
      setDeleting(null);
      toast.success('Maintenance window deleted.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not delete the window.'),
  });

  const monitorOptions = monitors.data?.items ?? [];
  const activeCount = windows.data?.windows.filter((window) => window.activeNow).length ?? 0;

  return (
    <>
      <PageHeader
        title="Maintenance windows"
        description="Suppress notifications during planned work. Checks keep running and recorded results are never rewritten."
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            New window
          </Button>
        }
      />

      {activeCount > 0 ? (
        <div className="mb-4 rounded-lg border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-ink">
          {countLabel(activeCount, 'maintenance window', 'maintenance windows')}{' '}
          {activeCount === 1 ? 'is' : 'are'} active now. Notifications for their monitors are suppressed;
          monitoring continues.
        </div>
      ) : null}

      <div className="card">
        {windows.isLoading ? (
          <p className="p-4 text-sm text-ink-muted">Loading maintenance windows…</p>
        ) : windows.isError ? (
          <div className="p-4">
            <ErrorState message="Failed to load maintenance windows." onRetry={() => void windows.refetch()} />
          </div>
        ) : windows.data?.windows.length === 0 ? (
          <EmptyState
            title="No maintenance windows"
            description="Create a one-time or recurring window to keep planned work from paging your team."
            action={
              <Button
                variant="primary"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                New window
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {windows.data?.windows.map((window) => (
              <li key={window.id} className="px-4 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-sm font-semibold text-ink">{window.name}</h2>
                      {window.activeNow ? <Badge tone="warning">Active now</Badge> : null}
                      {!window.enabled ? <Badge tone="neutral">Disabled</Badge> : null}
                      {window.suppressNotifications ? <Badge tone="info">Suppresses alerts</Badge> : <Badge tone="neutral">Alerts on</Badge>}
                    </div>
                    <p className="mt-1 text-sm text-ink-muted">
                      {formatDateTime(window.startsAt)} → {formatDateTime(window.endsAt)} ({window.timezone})
                    </p>
                    <p className="mt-0.5 text-xs text-ink-subtle">
                      {window.recurrence
                        ? `${RECURRENCE_KIND_LABELS[window.recurrence.kind]}${
                            window.recurrence.timeOfDay ? ` at ${window.recurrence.timeOfDay}` : ''
                          }${window.recurrence.durationMinutes ? ` for ${window.recurrence.durationMinutes} min` : ''}`
                        : 'One-time window'}
                      {window.nextOccurrenceAt ? ` · next ${relativeTime(window.nextOccurrenceAt)}` : ''}
                    </p>
                    <p className="mt-0.5 text-xs text-ink-subtle">
                      {window.monitorNames.length
                        ? `Monitors: ${window.monitorNames.join(', ')}`
                        : 'No monitors linked'}
                    </p>
                    {window.reason ? <p className="mt-1 text-sm text-ink">{window.reason}</p> : null}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditing(window);
                        setFormOpen(true);
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={toggle.isPending && toggle.variables?.id === window.id}
                      onClick={() => toggle.mutate(window)}
                    >
                      {window.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDeleting(window)}>
                      Delete
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {formOpen ? (
        <MaintenanceForm
          key={editing?.id ?? 'new'}
          initial={editing ? formFromWindow(editing) : emptyForm(windows.data?.timezone ?? 'UTC')}
          monitors={monitorOptions}
          title={editing ? `Edit ${editing.name}` : 'New maintenance window'}
          submitting={save.isPending}
          onClose={() => {
            setFormOpen(false);
            setEditing(null);
          }}
          onSubmit={(form) => save.mutate({ form, id: editing?.id ?? null })}
        />
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => (deleting ? remove.mutate(deleting) : undefined)}
        title="Delete maintenance window"
        summary={
          deleting
            ? `"${deleting.name}" will be removed. Checks continue; only the notification suppression stops.`
            : ''
        }
        confirmLabel="Delete window"
      />
    </>
  );
}

function MaintenanceForm({
  initial,
  monitors,
  title,
  submitting,
  onClose,
  onSubmit,
}: {
  initial: FormState;
  monitors: MonitorSummary[];
  title: string;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (form: FormState) => void;
}) {
  const [form, setForm] = useState<FormState>(initial);
  const [attempted, setAttempted] = useState(false);

  const patch = (value: Partial<FormState>) => setForm((current) => ({ ...current, ...value }));

  const fieldErrors = useMemo(() => {
    const errors: Partial<
      Record<'name' | 'monitors' | 'startsAt' | 'endsAt' | 'durationMinutes' | 'weekdays', string>
    > = {};
    if (!form.name.trim()) errors.name = 'Give the window a name.';
    if (form.monitorIds.length === 0) errors.monitors = 'Select at least one monitor.';
    if (!form.startsAt || Number.isNaN(Date.parse(form.startsAt))) errors.startsAt = 'Enter a valid start.';
    if (!form.endsAt || Number.isNaN(Date.parse(form.endsAt))) errors.endsAt = 'Enter a valid end.';
    if (form.recurrenceKind !== 'none' && !(Number(form.durationMinutes) > 0)) {
      errors.durationMinutes = 'Set how long each recurrence lasts.';
    }
    if (form.recurrenceKind === 'weekly' && form.weekdays.length === 0) {
      errors.weekdays = 'Choose at least one weekday.';
    }
    return errors;
  }, [form]);

  const problems = Object.values(fieldErrors);
  const visibleError = (key: keyof typeof fieldErrors): string | undefined =>
    attempted ? fieldErrors[key] : undefined;

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size="lg"
      description="A window suppresses notifications only. Monitors keep checking."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={submitting}
            onClick={() => {
              setAttempted(true);
              if (problems.length === 0) onSubmit(form);
            }}
          >
            Save window
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {attempted && problems.length > 0 ? (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-[color:var(--color-danger)]">
            {problems.length} field{problems.length === 1 ? '' : 's'} need attention before this window can be saved.
          </p>
        ) : null}

        <Field label="Name" required error={visibleError('name')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              value={form.name}
              maxLength={120}
              onChange={(event) => patch({ name: event.target.value })}
            />
          )}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts" required hint="Local time is converted to an exact instant." error={visibleError('startsAt')}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                type="datetime-local"
                aria-describedby={describedBy}
                invalid={invalid}
                value={form.startsAt}
                onChange={(event) => patch({ startsAt: event.target.value })}
              />
            )}
          </Field>
          <Field label="Ends" required error={visibleError('endsAt')}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                type="datetime-local"
                aria-describedby={describedBy}
                invalid={invalid}
                value={form.endsAt}
                onChange={(event) => patch({ endsAt: event.target.value })}
              />
            )}
          </Field>
        </div>

        <Field label="Timezone" required hint="Used to expand the recurrence, including daylight-saving changes.">
          {({ id }) => (
            <Input id={id} value={form.timezone} maxLength={64} onChange={(event) => patch({ timezone: event.target.value })} />
          )}
        </Field>

        <Field label="Recurrence">
          {({ id }) => (
            <Select
              id={id}
              value={form.recurrenceKind}
              onChange={(event) => patch({ recurrenceKind: event.target.value as RecurrenceKind })}
            >
              <option value="none">One-time window</option>
              <option value="daily">Every day</option>
              <option value="weekly">Every week</option>
              <option value="monthly">Every month</option>
            </Select>
          )}
        </Field>

        {form.recurrenceKind !== 'none' ? (
          <div className="grid gap-4 rounded-lg border border-line bg-surface-sunken p-3 sm:grid-cols-2">
            <Field label="Occurrence starts at">
              {({ id }) => (
                <Input id={id} type="time" value={form.timeOfDay} onChange={(event) => patch({ timeOfDay: event.target.value })} />
              )}
            </Field>
            <Field label="Duration (minutes)" error={visibleError('durationMinutes')}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={10080}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  value={form.durationMinutes}
                  onChange={(event) => patch({ durationMinutes: event.target.value })}
                />
              )}
            </Field>
            {form.recurrenceKind === 'weekly' ? (
              <div className="sm:col-span-2">
                <p className="mb-1.5 text-sm font-medium text-ink">Weekdays</p>
                <div className="flex flex-wrap gap-3">
                  {WEEKDAYS.map((day) => (
                    <Checkbox
                      key={day.value}
                      label={day.label}
                      checked={form.weekdays.includes(day.value)}
                      onChange={(event) =>
                        patch({
                          weekdays: event.target.checked
                            ? [...form.weekdays, day.value]
                            : form.weekdays.filter((value) => value !== day.value),
                        })
                      }
                    />
                  ))}
                </div>
                {visibleError('weekdays') ? (
                  <p role="alert" className="mt-1 text-xs text-danger">
                    {visibleError('weekdays')}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <Field label="Reason" hint="Shown on the window and in incident detail.">
          {({ id }) => (
            <Textarea id={id} rows={2} maxLength={1000} value={form.reason} onChange={(event) => patch({ reason: event.target.value })} />
          )}
        </Field>

        <div className="flex flex-wrap gap-4">
          <Checkbox label="Enabled" checked={form.enabled} onChange={(event) => patch({ enabled: event.target.checked })} />
          <Checkbox
            label="Suppress notifications"
            hint="Checks still run and results are still recorded."
            checked={form.suppressNotifications}
            onChange={(event) => patch({ suppressNotifications: event.target.checked })}
          />
        </div>

        <div>
          <p className="mb-1.5 text-sm font-medium text-ink">
            Monitors <span className="text-danger" aria-hidden="true">*</span>
          </p>
          {monitors.length === 0 ? (
            <p className="text-sm text-ink-muted">No monitors exist yet. Create one first.</p>
          ) : (
            <>
              <div className="grid max-h-48 gap-2 overflow-y-auto rounded-lg border border-line p-3 sm:grid-cols-2">
                {monitors.map((monitor) => (
                  <Checkbox
                    key={monitor.id}
                    label={monitor.name}
                    checked={form.monitorIds.includes(monitor.id)}
                    onChange={(event) =>
                      patch({
                        monitorIds: event.target.checked
                          ? [...form.monitorIds, monitor.id]
                          : form.monitorIds.filter((value) => value !== monitor.id),
                      })
                    }
                  />
                ))}
              </div>
              {visibleError('monitors') ? (
                <p role="alert" className="mt-1 text-xs text-danger">
                  {visibleError('monitors')}
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
