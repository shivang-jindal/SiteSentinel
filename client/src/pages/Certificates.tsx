/**
 * Certificate rotation reminders.
 *
 * The countdown comes from the last real TLS handshake, the owner and reminder
 * window are stored per host. A host without a handshake is shown as
 * unavailable - never as expired - and the page never claims a reminder was
 * sent: it is the ownership and rotation dashboard.
 */

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { Badge, Button, Card, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton, type BadgeTone } from '../components/ui';
import { useToast } from '../components/Toast';
import { api, ApiError } from '../lib/api';
import { formatDate } from '../lib/format';
import { usePermission, useSession } from '../lib/session';

type ReminderState = 'unavailable' | 'expired' | 'due' | 'upcoming' | 'ok';

interface CertificateHost {
  host: string;
  monitorIds: string[];
  monitorNames: string[];
  available: boolean;
  expiresAt: string | null;
  daysRemaining: number | null;
  issuer: string | null;
  protocol: string | null;
  chainValid: boolean | null;
  selfSigned: boolean | null;
  safeMessage: string;
  ownerUserId: string | null;
  ownerName: string | null;
  remindDaysBefore: number;
  note: string | null;
  reminderDueAt: string | null;
  reminderState: ReminderState;
}

interface CertificateInventory {
  generatedAt: string;
  totals: {
    hosts: number;
    available: number;
    expired: number;
    due: number;
    upcoming: number;
    ok: number;
    unavailable: number;
    unowned: number;
  };
  hosts: CertificateHost[];
  note: string;
}

interface MemberRecord {
  userId: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
}

const STATE_TONES: Record<ReminderState, { tone: BadgeTone; label: string }> = {
  expired: { tone: 'danger', label: 'Expired' },
  due: { tone: 'warning', label: 'Renewal due' },
  upcoming: { tone: 'info', label: 'Expiring soon' },
  ok: { tone: 'success', label: 'Healthy' },
  unavailable: { tone: 'neutral', label: 'No handshake yet' },
};

export function CertificatesPage() {
  const { activeOrganizationId } = useSession();
  const [onlyActionable, setOnlyActionable] = useState(false);

  const inventory = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'certificates'],
    queryFn: () => api.get<CertificateInventory>(`/${activeOrganizationId}/ssl/certificates`),
    enabled: Boolean(activeOrganizationId),
  });
  const members = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'members'],
    queryFn: () => api.get<{ members: MemberRecord[] }>(`/${activeOrganizationId}/members`),
    enabled: Boolean(activeOrganizationId),
  });

  const data = inventory.data;
  const activeMembers = (members.data?.members ?? []).filter((member) => member.status === 'active');
  const hosts = (data?.hosts ?? []).filter(
    (host) =>
      !onlyActionable ||
      host.reminderState === 'expired' ||
      host.reminderState === 'due' ||
      host.ownerUserId === null,
  );

  return (
    <>
      <PageHeader
        title="Certificates"
        description="Expiry countdown, reminder window and the person responsible for each host’s certificate."
      />

      {inventory.isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-24" />
          ))}
        </div>
      ) : inventory.isError || !data ? (
        <ErrorState message="The certificate inventory could not be loaded." onRetry={() => void inventory.refetch()} />
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryCard label="Hosts checked" value={data.totals.hosts} hint={`${data.totals.available} with a TLS handshake`} />
            <SummaryCard label="Expired" value={data.totals.expired} hint="Handshake recorded and expiry is in the past" tone="text-danger" />
            <SummaryCard label="Renewal due" value={data.totals.due} hint="Inside the owner’s reminder window" tone="text-warning" />
            <SummaryCard label="Unowned" value={data.totals.unowned} hint="No responsible person assigned" />
          </div>

          <Card
            title="Certificate inventory"
            description={`As of ${formatDate(data.generatedAt)}. ${data.note}`}
            actions={
              <label className="flex items-center gap-2 text-sm text-ink-muted">
                <input
                  type="checkbox"
                  checked={onlyActionable}
                  onChange={(event) => setOnlyActionable(event.target.checked)}
                />
                Only actionable
              </label>
            }
          >
            {hosts.length === 0 ? (
              <EmptyState
                title={onlyActionable ? 'Nothing needs attention' : 'No certificates yet'}
                description={
                  onlyActionable
                    ? 'No host is expired, inside its reminder window or unowned.'
                    : 'Add an SSL certificate or HTTPS monitor and a real TLS handshake will fill this inventory.'
                }
              />
            ) : (
              <ul className="space-y-3">
                {hosts.map((host) => (
                  <CertificateRow
                    key={`${host.host}-${host.ownerUserId ?? 'none'}-${host.remindDaysBefore}-${host.note ?? ''}`}
                    organizationId={activeOrganizationId ?? ''}
                    host={host}
                    members={activeMembers}
                  />
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}

function SummaryCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: number;
  hint: string;
  tone?: string;
}) {
  return (
    <div className="card p-4">
      <p className="text-sm font-medium text-ink-muted">{label}</p>
      <p className={`tabular mt-1 text-2xl font-semibold ${tone ?? 'text-ink'}`}>{value}</p>
      <p className="mt-1 text-xs text-ink-subtle">{hint}</p>
    </div>
  );
}

function CertificateRow({
  organizationId,
  host,
  members,
}: {
  organizationId: string;
  host: CertificateHost;
  members: MemberRecord[];
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const canEdit = usePermission('monitor.edit');
  const [ownerUserId, setOwnerUserId] = useState(host.ownerUserId ?? '');
  const [remindDaysBefore, setRemindDaysBefore] = useState(String(host.remindDaysBefore));
  const [note, setNote] = useState(host.note ?? '');

  const save = useMutation({
    mutationFn: (owner: string | null) =>
      api.put(`/${organizationId}/ssl/assignments`, {
        hostname: host.host,
        ownerUserId: owner,
        remindDaysBefore: Number(remindDaysBefore),
        note: note.trim() || null,
      }),
    onSuccess: async () => {
      toast.success('Certificate owner saved.');
      await queryClient.invalidateQueries({ queryKey: ['sitesentinel', organizationId, 'certificates'] });
    },
    onError: (error: unknown) =>
      toast.error(error instanceof ApiError ? error.message : 'The assignment could not be saved.'),
  });

  const state = STATE_TONES[host.reminderState];
  const days = host.daysRemaining;

  return (
    <li className="rounded-lg border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink">{host.host}</p>
          <p className="text-xs text-ink-subtle">{host.monitorNames.join(' · ')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={state.tone}>{state.label}</Badge>
          {host.chainValid === false ? <Badge tone="danger">Chain invalid</Badge> : null}
          {host.selfSigned ? <Badge tone="warning">Self-signed</Badge> : null}
        </div>
      </div>

      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
        <div>
          <p className="text-xs text-ink-subtle">Expires</p>
          <p className="tabular text-ink">
            {host.expiresAt ? formatDate(host.expiresAt) : 'No handshake recorded'}
            {days !== null ? (
              <span className={days < 0 ? 'ml-2 text-danger' : days <= 30 ? 'ml-2 text-warning' : 'ml-2 text-ink-subtle'}>
                {days < 0 ? `${Math.abs(days)} day(s) ago` : `${days} day(s) left`}
              </span>
            ) : null}
          </p>
        </div>
        <div>
          <p className="text-xs text-ink-subtle">Reminder window</p>
          <p className="text-ink">
            {host.reminderDueAt ? `From ${formatDate(host.reminderDueAt)}` : 'Not available'}
          </p>
        </div>
        <div>
          <p className="text-xs text-ink-subtle">Owner</p>
          <p className="text-ink">{host.ownerName ?? 'Unassigned'}</p>
        </div>
      </div>

      {!host.available ? (
        <p className="mt-2 rounded-md bg-surface-sunken px-3 py-2 text-xs text-ink-muted">{host.safeMessage}</p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex min-w-48 flex-col gap-1">
          <span className="text-xs font-medium text-ink-muted">Responsible person</span>
          <Select
            value={ownerUserId}
            disabled={!canEdit || save.isPending}
            onChange={(event) => setOwnerUserId(event.target.value)}
          >
            <option value="">Unassigned</option>
            {members.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.displayName} ({member.role})
              </option>
            ))}
          </Select>
        </label>
        <label className="flex w-32 flex-col gap-1">
          <span className="text-xs font-medium text-ink-muted">Remind (days)</span>
          <Input
            type="number"
            min={1}
            max={365}
            value={remindDaysBefore}
            disabled={!canEdit || save.isPending}
            onChange={(event) => setRemindDaysBefore(event.target.value)}
          />
        </label>
        <label className="flex min-w-48 flex-1 flex-col gap-1">
          <span className="text-xs font-medium text-ink-muted">Note</span>
          <Input
            value={note}
            maxLength={500}
            placeholder="Where the certificate lives, who to contact…"
            disabled={!canEdit || save.isPending}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            loading={save.isPending}
            disabled={!canEdit || Number(remindDaysBefore) < 1 || Number(remindDaysBefore) > 365}
            onClick={() => save.mutate(ownerUserId || null)}
          >
            Save
          </Button>
          {host.ownerUserId ? (
            <Button
              variant="ghost"
              disabled={!canEdit || save.isPending}
              onClick={() => {
                setOwnerUserId('');
                save.mutate(null);
              }}
            >
              Clear owner
            </Button>
          ) : null}
        </div>
      </div>
      {!canEdit ? (
        <p className="mt-2 text-xs text-ink-subtle">Your role can read this inventory but not change the owner.</p>
      ) : null}
    </li>
  );
}
