import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import type { MonitorType } from '@sitesentinel/shared';
import {
  IMPLEMENTED_MONITOR_TYPES,
  MONITOR_TYPE_DESCRIPTIONS,
  MONITOR_TYPE_LABELS,
  MONITOR_TYPES,
  createMonitorSchema,
} from '@sitesentinel/shared';

import { useToast } from '../components/Toast';
import { Button, Checkbox, Field, Input, PageHeader, Select } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useSession } from '../lib/session';

interface FormState {
  monitorType: MonitorType;
  name: string;
  target: string;
  intervalSeconds: string;
  timeoutMs: string;
  expectedStatusCodes: string;
  keywordMatch: string;
  tags: string;
  consecutiveFailureThreshold: string;
  recoverySuccessThreshold: string;
  enabled: boolean;
}

const INITIAL: FormState = {
  monitorType: 'http',
  name: '',
  target: '',
  intervalSeconds: '300',
  timeoutMs: '10000',
  expectedStatusCodes: '200',
  keywordMatch: '',
  tags: '',
  consecutiveFailureThreshold: '2',
  recoverySuccessThreshold: '2',
  enabled: true,
};

const TARGET_HINTS: Record<MonitorType, string> = {
  http: 'https://status.example.com/health',
  http_keyword: 'https://example.com/ (must contain the keyword)',
  tcp: 'db.example.com:5432 (only allowlisted ports)',
  ssl_certificate: 'example.com (a real TLS handshake is performed)',
  domain_expiry: 'Unavailable in this build',
};

export function CreateMonitorPage() {
  const { activeOrganizationId } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<FormState>(INITIAL);
  const [errors, setErrors] = useState<Record<string, string[]>>({});

  const patch = (value: Partial<FormState>) => setForm((current) => ({ ...current, ...value }));

  const create = useMutation({
    mutationFn: async () => {
      const payload: Record<string, unknown> = {
        monitorType: form.monitorType,
        name: form.name.trim(),
        target: form.target.trim(),
        intervalSeconds: Number(form.intervalSeconds),
        timeoutMs: Number(form.timeoutMs),
        enabled: form.enabled,
        tags: form.tags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        consecutiveFailureThreshold: Number(form.consecutiveFailureThreshold),
        recoverySuccessThreshold: Number(form.recoverySuccessThreshold),
      };
      if (form.monitorType === 'http' || form.monitorType === 'http_keyword') {
        payload.expectedStatusCodes = form.expectedStatusCodes
          .split(',')
          .map((code) => Number(code.trim()))
          .filter((code) => Number.isInteger(code) && code > 0);
      }
      if (form.monitorType === 'http_keyword') payload.keywordMatch = form.keywordMatch.trim();

      const parsed = createMonitorSchema.safeParse(payload);
      if (!parsed.success) {
        const fields: Record<string, string[]> = {};
        for (const issue of parsed.error.issues) {
          const key = issue.path.join('.') || 'form';
          (fields[key] ??= []).push(issue.message);
        }
        setErrors(fields);
        throw new ApiError(400, null, 'Please fix the highlighted fields.');
      }
      return api.post<{ monitor: { id: string; name: string } }>(`/${activeOrganizationId}/monitors`, parsed.data);
    },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({
        queryKey: ['sitesentinel', activeOrganizationId, 'monitors'],
      });
      toast.success(`Monitor "${result.monitor.name}" created.`);
      navigate(`/${activeOrganizationId}/monitors/${result.monitor.id}`);
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        // Local schema errors were already mapped to fields; only replace them
        // when the server itself returned field-level detail.
        if (Object.keys(error.fields).length > 0) setErrors(error.fields);
        toast.error(error.message);
      }
    },
  });

  const implemented = IMPLEMENTED_MONITOR_TYPES.includes(form.monitorType);

  return (
    <>
      <PageHeader
        title="Add monitor"
        description="A monitor is one bounded probe on a schedule. Targets are validated on the server before anything is saved."
      />

      <form
        className="card max-w-3xl"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setErrors({});
          create.mutate();
        }}
      >
        <div className="space-y-4 px-4 py-5">
          {errors.form?.length ? (
            <p role="alert" className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-[color:var(--color-danger)]">
              {errors.form.join(' ')}
            </p>
          ) : null}

          <Field label="Monitor type" required error={errors.monitorType?.[0]} hint={MONITOR_TYPE_DESCRIPTIONS[form.monitorType]}>
            {({ id, describedBy, invalid }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                invalid={invalid}
                value={form.monitorType}
                onChange={(event) => {
                  setErrors({});
                  patch({ monitorType: event.target.value as MonitorType, target: '' });
                }}
              >
                {MONITOR_TYPES.map((type) => (
                  <option key={type} value={type} disabled={!IMPLEMENTED_MONITOR_TYPES.includes(type)}>
                    {MONITOR_TYPE_LABELS[type]}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <Field label="Name" required error={errors.name?.[0]}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                invalid={invalid}
                maxLength={120}
                placeholder="Checkout API"
                value={form.name}
                onChange={(event) => patch({ name: event.target.value })}
              />
            )}
          </Field>

          <Field
            label="Target"
            required
            error={errors.target?.[0]}
            hint={
              form.monitorType === 'tcp'
                ? `${TARGET_HINTS.tcp}. Private, loopback and metadata addresses are refused.`
                : form.monitorType === 'ssl_certificate'
                  ? `${TARGET_HINTS.ssl_certificate}. The certificate countdown appears after the first handshake.`
                  : TARGET_HINTS[form.monitorType]
            }
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                invalid={invalid}
                maxLength={500}
                placeholder={form.monitorType === 'http' ? 'https://' : ''}
                value={form.target}
                onChange={(event) => patch({ target: event.target.value })}
              />
            )}
          </Field>

          {(form.monitorType === 'http' || form.monitorType === 'http_keyword') ? (
            <Field label="Expected status codes" hint="Comma separated, e.g. 200, 204." error={errors.expectedStatusCodes?.[0]}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  value={form.expectedStatusCodes}
                  onChange={(event) => patch({ expectedStatusCodes: event.target.value })}
                />
              )}
            </Field>
          ) : null}

          {form.monitorType === 'http_keyword' ? (
            <Field label="Keyword" required hint="The first bytes of the body must contain this text." error={errors.keywordMatch?.[0]}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  maxLength={120}
                  value={form.keywordMatch}
                  onChange={(event) => patch({ keywordMatch: event.target.value })}
                />
              )}
            </Field>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Interval (seconds)" required error={errors.intervalSeconds?.[0]} hint="At least 60, at most 86400.">
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type="number"
                  min={60}
                  max={86400}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  value={form.intervalSeconds}
                  onChange={(event) => patch({ intervalSeconds: event.target.value })}
                />
              )}
            </Field>
            <Field label="Timeout (ms)" required error={errors.timeoutMs?.[0]} hint="Between 1000 and 60000.">
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type="number"
                  min={1000}
                  max={60000}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  value={form.timeoutMs}
                  onChange={(event) => patch({ timeoutMs: event.target.value })}
                />
              )}
            </Field>
            <Field label="Consecutive failures to open an incident" error={errors.consecutiveFailureThreshold?.[0]}>
              {({ id }) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={10}
                  value={form.consecutiveFailureThreshold}
                  onChange={(event) => patch({ consecutiveFailureThreshold: event.target.value })}
                />
              )}
            </Field>
            <Field label="Consecutive successes to recover" error={errors.recoverySuccessThreshold?.[0]}>
              {({ id }) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={10}
                  value={form.recoverySuccessThreshold}
                  onChange={(event) => patch({ recoverySuccessThreshold: event.target.value })}
                />
              )}
            </Field>
          </div>

          <Field label="Tags" hint="Comma separated, up to 10." error={errors.tags?.[0]}>
            {({ id }) => (
              <Input id={id} placeholder="production, checkout" value={form.tags} onChange={(event) => patch({ tags: event.target.value })} />
            )}
          </Field>

          <Checkbox
            label="Enabled"
            hint="Disabled monitors are never probed and never raise a down alert."
            checked={form.enabled}
            onChange={(event) => patch({ enabled: event.target.checked })}
          />

          <p className="rounded-lg border border-line bg-surface-sunken px-3 py-2 text-xs text-ink-muted">
            Domain expiry is deliberately unavailable: no RDAP/WHOIS source is configured, so SiteSentinel will not
            invent an expiry date.
          </p>
        </div>

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3">
          {!implemented ? (
            <p className="mr-auto text-xs text-ink-subtle">This monitor type is not available in this build.</p>
          ) : null}
          <Button variant="ghost" onClick={() => navigate(`/${activeOrganizationId}/monitors`)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={create.isPending} disabled={!implemented}>
            Create monitor
          </Button>
        </footer>
      </form>
    </>
  );
}
