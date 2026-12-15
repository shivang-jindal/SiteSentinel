import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { AlertChannelSummary, AlertEventType, AlertRuleSummary, MonitorSummary, Paginated } from '@sitesentinel/shared';
import { ALERT_CHANNEL_TYPES, ALERT_EVENT_LABELS, ALERT_EVENT_TYPES } from '@sitesentinel/shared';

import { ConfirmDialog, Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Select,
} from '../components/ui';
import { api, ApiError } from '../lib/api';
import { countLabel, formatDateTime } from '../lib/format';
import { useSession } from '../lib/session';

interface AlertsResponse {
  channels: AlertChannelSummary[];
  rules: AlertRuleSummary[];
  stats: Record<string, number>;
  email: { provider: string; deliversMessages: boolean; setupHint: string; detail: string };
  note: string;
}

interface ChannelForm {
  channelType: 'email' | 'webhook';
  name: string;
  recipients: string;
  webhookUrl: string;
}

interface RuleForm {
  channelId: string;
  eventType: AlertEventType;
  monitorId: string;
  repeatMinutes: string;
}

const EMPTY_CHANNEL: ChannelForm = { channelType: 'email', name: '', recipients: '', webhookUrl: '' };
const EMPTY_RULE: RuleForm = { channelId: '', eventType: 'incident_opened', monitorId: '', repeatMinutes: '' };

export function AlertsPage() {
  const { activeOrganizationId } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [channelOpen, setChannelOpen] = useState(false);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [deletingChannel, setDeletingChannel] = useState<AlertChannelSummary | null>(null);
  const [deletingRule, setDeletingRule] = useState<AlertRuleSummary | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);

  const alerts = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'alerts'],
    queryFn: () => api.get<AlertsResponse>(`/${activeOrganizationId}/alert-channels`),
    enabled: Boolean(activeOrganizationId),
  });

  const monitors = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'monitors', 'for-alerts'],
    queryFn: () =>
      api.get<Paginated<MonitorSummary>>(`/${activeOrganizationId}/monitors?pageSize=100&sort=name`),
    enabled: Boolean(activeOrganizationId),
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['sitesentinel', activeOrganizationId, 'alerts'] });
  };

  const createChannel = useMutation({
    mutationFn: (form: ChannelForm) =>
      api.post<{ channel: AlertChannelSummary; webhookSecret: string | null }>(
        `/${activeOrganizationId}/alert-channels`,
        {
          channelType: form.channelType,
          name: form.name.trim(),
          enabled: true,
          recipients:
            form.channelType === 'email'
              ? form.recipients.split(',').map((value) => value.trim()).filter(Boolean)
              : [],
          ...(form.channelType === 'webhook' ? { webhookUrl: form.webhookUrl.trim() || null } : {}),
        },
      ),
    onSuccess: async (result) => {
      setChannelOpen(false);
      if (result.webhookSecret) setRevealedSecret(result.webhookSecret);
      toast.success('Alert channel created.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not create the channel.'),
  });

  const toggleChannel = useMutation({
    mutationFn: (channel: AlertChannelSummary) =>
      api.patch(`/${activeOrganizationId}/alert-channels/${channel.id}`, { enabled: !channel.enabled }),
    onSuccess: async () => {
      toast.success('Channel updated.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not update the channel.'),
  });

  const testChannel = useMutation({
    mutationFn: (channel: AlertChannelSummary) =>
      api.post<{ status: string; message: string }>(`/${activeOrganizationId}/alert-channels/${channel.id}/test`),
    onSuccess: async (result) => {
      if (result.status === 'ok') toast.success(result.message);
      else toast.error(result.message);
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not test the channel.'),
  });

  const deleteChannel = useMutation({
    mutationFn: (channel: AlertChannelSummary) =>
      api.del(`/${activeOrganizationId}/alert-channels/${channel.id}`),
    onSuccess: async () => {
      setDeletingChannel(null);
      toast.success('Alert channel deleted.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not delete the channel.'),
  });

  const createRule = useMutation({
    mutationFn: (form: RuleForm) =>
      api.post(`/${activeOrganizationId}/alert-channels/rules`, {
        channelId: form.channelId,
        eventType: form.eventType,
        monitorId: form.monitorId || null,
        enabled: true,
        repeatMinutes: form.repeatMinutes ? Number(form.repeatMinutes) : null,
        quietHours: null,
      }),
    onSuccess: async () => {
      setRuleOpen(false);
      toast.success('Alert rule created.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not create the rule.'),
  });

  const toggleRule = useMutation({
    mutationFn: (rule: AlertRuleSummary) =>
      api.patch(`/${activeOrganizationId}/alert-channels/rules/${rule.id}`, { enabled: !rule.enabled }),
    onSuccess: async () => {
      toast.success('Rule updated.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not update the rule.'),
  });

  const deleteRule = useMutation({
    mutationFn: (rule: AlertRuleSummary) =>
      api.del(`/${activeOrganizationId}/alert-channels/rules/${rule.id}`),
    onSuccess: async () => {
      setDeletingRule(null);
      toast.success('Alert rule deleted.');
      await invalidate();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not delete the rule.'),
  });

  return (
    <>
      <PageHeader
        title="Alerts"
        description="Channels receive notifications; rules decide which event reaches which channel."
        actions={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() => setRuleOpen(true)}
              disabled={(alerts.data?.channels.length ?? 0) === 0}
              title={(alerts.data?.channels.length ?? 0) === 0 ? 'Create an alert channel first' : undefined}
            >
              New rule
            </Button>
            <Button variant="primary" onClick={() => setChannelOpen(true)}>
              New channel
            </Button>
          </div>
        }
      />

      <div className="mb-4 rounded-lg border border-line bg-surface-raised px-4 py-3 text-sm text-ink-muted">
        <span className="font-medium text-ink">Email provider: {alerts.data?.email.provider ?? '…'}</span>
        {alerts.data ? ` · ${alerts.data.email.detail}` : ''}
        {alerts.data && !alerts.data.email.deliversMessages ? (
          <p className="mt-1 text-ink">{alerts.data.email.setupHint}</p>
        ) : null}
      </div>

      {revealedSecret ? (
        <div className="mb-4 rounded-lg border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-ink">
          <p className="font-medium">Webhook signing secret - shown once</p>
          <code className="mt-1 block break-all rounded bg-surface-sunken px-2 py-1 text-xs">{revealedSecret}</code>
          <div className="mt-2 flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void navigator.clipboard.writeText(revealedSecret);
                toast.success('Secret copied.');
              }}
            >
              Copy
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRevealedSecret(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="card min-w-0 lg:col-span-2">
          <header className="border-b border-line px-4 py-3">
            <h2>Channels</h2>
            <p className="mt-0.5 text-sm text-ink-muted">{alerts.data?.note ?? 'Loading channels…'}</p>
          </header>
          {alerts.isLoading ? (
            <p className="px-4 py-4 text-sm text-ink-muted">Loading channels…</p>
          ) : alerts.isError ? (
            <div className="p-4">
              <ErrorState message="Failed to load alert channels." onRetry={() => void alerts.refetch()} />
            </div>
          ) : alerts.data?.channels.length === 0 ? (
            <EmptyState
              title="No alert channels"
              description="Add an email or webhook channel so incidents can reach a human."
              action={
                <Button variant="primary" onClick={() => setChannelOpen(true)}>
                  New channel
                </Button>
              }
            />
          ) : (
            <ul className="divide-y divide-line">
              {alerts.data?.channels.map((channel) => (
                <li key={channel.id} className="px-4 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-ink">{channel.name}</h3>
                        <Badge tone="brand" className="capitalize">{channel.channelType}</Badge>
                        <Badge tone={channel.enabled ? 'success' : 'neutral'}>
                          {channel.enabled ? 'Enabled' : 'Disabled'}
                        </Badge>
                        <Badge
                          tone={
                            channel.lastTestStatus === 'ok'
                              ? 'success'
                              : channel.lastTestStatus === 'failed'
                                ? 'danger'
                                : 'neutral'
                          }
                        >
                          {channel.lastTestStatus.replace('_', ' ')}
                        </Badge>
                      </div>
                      <p className="mt-1 truncate text-xs text-ink-subtle">
                        {channel.channelType === 'email'
                          ? channel.recipients.join(', ') || 'No recipients'
                          : channel.webhookUrl ?? 'No webhook URL'}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-subtle">
                        {countLabel(channel.ruleCount, 'rule')}
                        {channel.lastTestedAt ? ` · last tested ${formatDateTime(channel.lastTestedAt)}` : ' · never tested'}
                        {channel.lastErrorCode ? ` · ${channel.lastErrorCode}` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={testChannel.isPending && testChannel.variables?.id === channel.id}
                        onClick={() => testChannel.mutate(channel)}
                      >
                        Send test
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => toggleChannel.mutate(channel)}>
                        {channel.enabled ? 'Disable' : 'Enable'}
                      </Button>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDeletingChannel(channel)}>
                        Delete
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="min-w-0 space-y-4">
          <section className="card">
            <header className="border-b border-line px-4 py-3">
              <h2>Delivery stats</h2>
              <p className="mt-0.5 text-sm text-ink-muted">All recorded alert deliveries.</p>
            </header>
            <div className="flex flex-wrap gap-2 px-4 py-4">
              {Object.entries(alerts.data?.stats ?? {}).length === 0 ? (
                <span className="text-sm text-ink-muted">Nothing delivered yet.</span>
              ) : (
                Object.entries(alerts.data?.stats ?? {}).map(([status, count]) => (
                  <Badge
                    key={status}
                    tone={status === 'sent' ? 'success' : status === 'failed' ? 'danger' : 'neutral'}
                  >
                    {status}: {count}
                  </Badge>
                ))
              )}
            </div>
          </section>

          <section className="card">
            <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <h2>Rules</h2>
                {(alerts.data?.channels.length ?? 0) === 0 ? (
                  <p className="mt-0.5 text-xs text-ink-subtle">Create a channel before adding rules.</p>
                ) : null}
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setRuleOpen(true)}
                disabled={(alerts.data?.channels.length ?? 0) === 0}
                title={(alerts.data?.channels.length ?? 0) === 0 ? 'Create an alert channel first' : undefined}
              >
                Add
              </Button>
            </header>
            {alerts.data?.rules.length ? (
              <ul className="divide-y divide-line">
                {alerts.data.rules.map((rule) => (
                  <li key={rule.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">
                          {ALERT_EVENT_LABELS[rule.eventType]} → {rule.channelName}
                        </p>
                        <p className="text-xs text-ink-subtle">
                          {rule.monitorName ?? 'All monitors'}
                          {rule.repeatMinutes ? ` · repeat every ${rule.repeatMinutes} min` : ''}
                          {rule.quietHours ? ` · quiet ${rule.quietHours.start}-${rule.quietHours.end} ${rule.quietHours.timezone}` : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button size="sm" variant="ghost" onClick={() => toggleRule.mutate(rule)}>
                          {rule.enabled ? 'Disable' : 'Enable'}
                        </Button>
                        <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDeletingRule(rule)}>
                          Delete
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-4 text-sm text-ink-muted">No rules yet. A channel without a rule receives nothing.</p>
            )}
          </section>
        </div>
      </div>

      {channelOpen ? (
        <ChannelForm
          submitting={createChannel.isPending}
          onClose={() => setChannelOpen(false)}
          onSubmit={(form) => createChannel.mutate(form)}
        />
      ) : null}

      {ruleOpen ? (
        <RuleForm
          channels={alerts.data?.channels ?? []}
          monitors={monitors.data?.items ?? []}
          submitting={createRule.isPending}
          onClose={() => setRuleOpen(false)}
          onSubmit={(form) => createRule.mutate(form)}
        />
      ) : null}

      <ConfirmDialog
        open={deletingChannel !== null}
        onClose={() => setDeletingChannel(null)}
        onConfirm={() => (deletingChannel ? deleteChannel.mutate(deletingChannel) : undefined)}
        title="Delete alert channel"
        summary={
          deletingChannel
            ? `"${deletingChannel.name}" and its ${countLabel(deletingChannel.ruleCount, 'rule')} will be removed. Past deliveries stay in the audit history.`
            : ''
        }
        confirmLabel="Delete channel"
        requirePhrase="DELETE"
      />

      <ConfirmDialog
        open={deletingRule !== null}
        onClose={() => setDeletingRule(null)}
        onConfirm={() => (deletingRule ? deleteRule.mutate(deletingRule) : undefined)}
        title="Delete alert rule"
        summary={
          deletingRule
            ? `${ALERT_EVENT_LABELS[deletingRule.eventType]} notifications to "${deletingRule.channelName}" will stop.`
            : ''
        }
        confirmLabel="Delete rule"
      />
    </>
  );
}

function ChannelForm({
  submitting,
  onClose,
  onSubmit,
}: {
  submitting: boolean;
  onClose: () => void;
  onSubmit: (form: ChannelForm) => void;
}) {
  const [form, setForm] = useState<ChannelForm>(EMPTY_CHANNEL);
  const missing = !form.name.trim()
    ? 'a name'
    : form.channelType === 'email'
      ? !form.recipients.trim()
        ? 'at least one recipient'
        : null
      : !form.webhookUrl.trim()
        ? 'a webhook URL'
        : null;
  return (
    <Modal
      open
      onClose={onClose}
      title="New alert channel"
      description="Email is delivered through the configured provider. Webhook requests are signed with a secret shown once."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={submitting}
            disabled={missing !== null}
            onClick={() => onSubmit(form)}
          >
            Create channel
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Type" required>
          {({ id }) => (
            <Select
              id={id}
              value={form.channelType}
              onChange={(event) => setForm({ ...form, channelType: event.target.value as 'email' | 'webhook' })}
            >
              {ALERT_CHANNEL_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Name" required>
          {({ id }) => (
            <Input id={id} maxLength={80} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          )}
        </Field>
        {form.channelType === 'email' ? (
          <Field label="Recipients" required hint="Comma separated email addresses.">
            {({ id }) => (
              <Input
                id={id}
                placeholder="oncall@example.com"
                value={form.recipients}
                onChange={(event) => setForm({ ...form, recipients: event.target.value })}
              />
            )}
          </Field>
        ) : (
          <Field label="Webhook URL" required hint="Public HTTPS endpoint. Private and loopback addresses are refused.">
            {({ id }) => (
              <Input
                id={id}
                placeholder="https://hooks.example.com/sitesentinel"
                value={form.webhookUrl}
                onChange={(event) => setForm({ ...form, webhookUrl: event.target.value })}
              />
            )}
          </Field>
        )}
        {missing ? <p className="text-xs text-ink-subtle">Add {missing} to create this channel.</p> : null}
      </div>
    </Modal>
  );
}

function RuleForm({
  channels,
  monitors,
  submitting,
  onClose,
  onSubmit,
}: {
  channels: AlertChannelSummary[];
  monitors: MonitorSummary[];
  submitting: boolean;
  onClose: () => void;
  onSubmit: (form: RuleForm) => void;
}) {
  const [form, setForm] = useState<RuleForm>({
    ...EMPTY_RULE,
    channelId: channels[0]?.id ?? '',
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="New alert rule"
      description="A rule routes one event type to one channel, for every monitor or a single monitor."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button variant="primary" loading={submitting} disabled={!form.channelId} onClick={() => onSubmit(form)}>
            Create rule
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Channel" required>
          {({ id }) => (
            <Select id={id} value={form.channelId} onChange={(event) => setForm({ ...form, channelId: event.target.value })}>
              {channels.map((channel) => (
                <option key={channel.id} value={channel.id}>
                  {channel.name} ({channel.channelType})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Event" required>
          {({ id }) => (
            <Select
              id={id}
              value={form.eventType}
              onChange={(event) => setForm({ ...form, eventType: event.target.value as AlertEventType })}
            >
              {ALERT_EVENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {ALERT_EVENT_LABELS[type]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Monitor" hint="Leave empty to apply to every monitor.">
          {({ id }) => (
            <Select id={id} value={form.monitorId} onChange={(event) => setForm({ ...form, monitorId: event.target.value })}>
              <option value="">All monitors</option>
              {monitors.map((monitor) => (
                <option key={monitor.id} value={monitor.id}>
                  {monitor.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Repeat interval (minutes)" hint="Optional. Omit to notify once per incident.">
          {({ id }) => (
            <Input
              id={id}
              type="number"
              min={1}
              max={10080}
              value={form.repeatMinutes}
              onChange={(event) => setForm({ ...form, repeatMinutes: event.target.value })}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}
