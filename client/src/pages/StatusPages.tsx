import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { MonitorSummary, Paginated, StatusPageSummary } from '@sitesentinel/shared';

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
  Textarea,
} from '../components/ui';
import { api, ApiError } from '../lib/api';
import { countLabel, formatDateTime } from '../lib/format';
import { useSession } from '../lib/session';

interface FormState {
  title: string;
  description: string;
  logoUrl: string;
  customDomain: string;
  published: boolean;
  monitors: Record<string, { selected: boolean; label: string }>;
}

function emptyForm(monitors: MonitorSummary[], page?: StatusPageSummary): FormState {
  const selected = new Map((page?.monitors ?? []).map((monitor) => [monitor.monitorId, monitor.publicLabel]));
  return {
    title: page?.title ?? '',
    description: page?.description ?? '',
    logoUrl: page?.logoUrl ?? '',
    customDomain: page?.customDomain ?? '',
    published: page?.published ?? false,
    monitors: Object.fromEntries(
      monitors.map((monitor) => [
        monitor.id,
        { selected: selected.has(monitor.id), label: selected.get(monitor.id) ?? '' },
      ]),
    ),
  };
}

export function StatusPagesPage() {
  const { activeOrganizationId } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StatusPageSummary | null>(null);
  const [deleting, setDeleting] = useState<StatusPageSummary | null>(null);

  const pages = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'status-pages'],
    queryFn: () =>
      api.get<{ pages: StatusPageSummary[]; note: string }>(`/${activeOrganizationId}/status-pages`),
    enabled: Boolean(activeOrganizationId),
  });

  const monitors = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'monitors', 'for-status-pages'],
    queryFn: () =>
      api.get<Paginated<MonitorSummary>>(`/${activeOrganizationId}/monitors?pageSize=100&sort=name`),
    enabled: Boolean(activeOrganizationId),
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['sitesentinel', activeOrganizationId, 'status-pages'],
    });
  };

  const save = useMutation({
    mutationFn: async (input: { form: FormState; id: string | null }) => {
      const monitorsPayload = Object.entries(input.form.monitors)
        .filter(([, value]) => value.selected)
        .map(([monitorId, value], index) => ({
          monitorId,
          publicLabel: value.label.trim() || null,
          sortOrder: index,
        }));
      const payload = {
        title: input.form.title.trim(),
        description: input.form.description.trim() || null,
        logoUrl: input.form.logoUrl.trim() || null,
        published: input.form.published,
        customDomain: input.form.customDomain.trim() || null,
        monitors: monitorsPayload,
      };
      if (input.id) {
        return api.patch(`/${activeOrganizationId}/status-pages/${input.id}`, payload);
      }
      return api.post<{ page: StatusPageSummary; customDomainVerification: string }>(
        `/${activeOrganizationId}/status-pages`,
        payload,
      );
    },
    onSuccess: async () => {
      setFormOpen(false);
      setEditing(null);
      toast.success(editing ? 'Status page updated.' : 'Status page created.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not save the status page.'),
  });

  const togglePublished = useMutation({
    mutationFn: (page: StatusPageSummary) =>
      api.patch(`/${activeOrganizationId}/status-pages/${page.id}`, { published: !page.published }),
    onSuccess: async () => {
      toast.success('Publication changed.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not update the page.'),
  });

  const remove = useMutation({
    mutationFn: (page: StatusPageSummary) => api.del(`/${activeOrganizationId}/status-pages/${page.id}`),
    onSuccess: async () => {
      setDeleting(null);
      toast.success('Status page deleted.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not delete the page.'),
  });

  const monitorOptions = monitors.data?.items ?? [];
  const openForm = (page: StatusPageSummary | null) => {
    setEditing(page);
    setFormOpen(true);
  };

  return (
    <>
      <PageHeader
        title="Status pages"
        description="Publish a read-only page with the monitors you choose. Public visitors see labels and status, never targets or internal ids."
        actions={
          <Button variant="primary" onClick={() => openForm(null)}>
            New status page
          </Button>
        }
      />

      <div className="card">
        {pages.isLoading ? (
          <p className="p-4 text-sm text-ink-muted">Loading status pages…</p>
        ) : pages.isError ? (
          <div className="p-4">
            <ErrorState message="Failed to load status pages." onRetry={() => void pages.refetch()} />
          </div>
        ) : pages.data?.pages.length === 0 ? (
          <EmptyState
            title="No status pages"
            description="Create a page to share uptime and incident history with customers or your team."
            action={
              <Button variant="primary" onClick={() => openForm(null)}>
                New status page
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {pages.data?.pages.map((page) => (
              <li key={page.id} className="px-4 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-ink">{page.title}</h2>
                      <Badge tone={page.published ? 'success' : 'neutral'}>
                        {page.published ? 'Published' : 'Draft'}
                      </Badge>
                      {page.customDomain ? (
                        <Badge tone="warning">Custom domain unverified</Badge>
                      ) : null}
                    </div>
                    {page.description ? <p className="mt-1 text-sm text-ink-muted">{page.description}</p> : null}
                    <p className="mt-1 text-xs text-ink-subtle">
                      {countLabel(page.monitors.length, 'monitor')} · updated {formatDateTime(page.updatedAt)}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      <a href={`/status/${page.slug}`} target="_blank" rel="noreferrer" className="break-all text-brand-400">
                        {page.publicUrl}
                      </a>
                      <button
                        type="button"
                        className="text-ink-subtle underline hover:text-ink"
                        onClick={() => {
                          void navigator.clipboard.writeText(`${window.location.origin}/status/${page.slug}`);
                          toast.success('Public URL copied.');
                        }}
                      >
                        Copy link
                      </button>
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button size="sm" variant="ghost" onClick={() => openForm(page)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={togglePublished.isPending && togglePublished.variables?.id === page.id}
                      onClick={() => togglePublished.mutate(page)}
                    >
                      {page.published ? 'Unpublish' : 'Publish'}
                    </Button>
                    <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDeleting(page)}>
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
        <StatusPageForm
          key={editing?.id ?? 'new'}
          initial={emptyForm(monitorOptions, editing ?? undefined)}
          monitors={monitorOptions}
          title={editing ? `Edit ${editing.title}` : 'New status page'}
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
        title="Delete status page"
        summary={
          deleting
            ? `"${deleting.title}" and its public URL will stop working immediately. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete page"
        requirePhrase="DELETE"
      />
    </>
  );
}

function StatusPageForm({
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
  const selectedCount = Object.values(form.monitors).filter((value) => value.selected).length;
  const titleError = attempted && !form.title.trim() ? 'Give the page a title.' : undefined;
  const monitorsError = attempted && selectedCount === 0 ? 'Select at least one monitor.' : undefined;

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size="lg"
      description="Only selected monitors are exposed. Public labels replace monitor names."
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
              if (!form.title.trim() || selectedCount === 0) return;
              onSubmit(form);
            }}
          >
            Save page
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {attempted && (!form.title.trim() || selectedCount === 0) ? (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-[color:var(--color-danger)]">
            Add a title and select at least one monitor before saving.
          </p>
        ) : null}

        <Field label="Title" required error={titleError}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              value={form.title}
              maxLength={120}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
            />
          )}
        </Field>

        <Field label="Description">
          {({ id }) => (
            <Textarea
              id={id}
              rows={2}
              maxLength={500}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          )}
        </Field>

        <Field label="Logo URL" hint="Optional. Shown at the top of the public page.">
          {({ id }) => (
            <Input
              id={id}
              type="url"
              maxLength={500}
              placeholder="https://example.com/logo.png"
              value={form.logoUrl}
              onChange={(event) => setForm({ ...form, logoUrl: event.target.value })}
            />
          )}
        </Field>

        <Field
          label="Custom domain"
          hint="Stored but not verified in this build. The generated /status/:slug URL always works."
        >
          {({ id }) => (
            <Input
              id={id}
              placeholder="status.example.com"
              maxLength={253}
              value={form.customDomain}
              onChange={(event) => setForm({ ...form, customDomain: event.target.value })}
            />
          )}
        </Field>

        <Checkbox
          label="Published"
          hint="Unpublished pages answer 404, exactly like a slug that does not exist."
          checked={form.published}
          onChange={(event) => setForm({ ...form, published: event.target.checked })}
        />

        <div>
          <p className="mb-1.5 text-sm font-medium text-ink">
            Monitors <span className="text-danger" aria-hidden="true">*</span>
          </p>
          {monitors.length === 0 ? (
            <p className="text-sm text-ink-muted">No monitors exist yet. Create one first.</p>
          ) : (
            <>
              <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border border-line p-3">
              {monitors.map((monitor) => {
                const entry = form.monitors[monitor.id] ?? { selected: false, label: '' };
                return (
                  <div key={monitor.id} className="flex flex-wrap items-center gap-3">
                    <Checkbox
                      label={monitor.name}
                      checked={entry.selected}
                      onChange={(event) =>
                        setForm({
                          ...form,
                          monitors: {
                            ...form.monitors,
                            [monitor.id]: { ...entry, selected: event.target.checked },
                          },
                        })
                      }
                    />
                    {entry.selected ? (
                      <Input
                        className="max-w-xs"
                        placeholder="Public label (optional)"
                        maxLength={80}
                        value={entry.label}
                        onChange={(event) =>
                          setForm({
                            ...form,
                            monitors: {
                              ...form.monitors,
                              [monitor.id]: { ...entry, label: event.target.value },
                            },
                          })
                        }
                      />
                    ) : null}
                  </div>
                );
              })}
              </div>
              {monitorsError ? (
                <p role="alert" className="mt-1 text-xs text-danger">
                  {monitorsError}
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
