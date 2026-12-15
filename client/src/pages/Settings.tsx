import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { Role } from '@sitesentinel/shared';
import { ROLES, ROLE_LABELS } from '@sitesentinel/shared';
import { ConfirmDialog } from '../components/Modal';
import { useToast } from '../components/Toast';
import {
  Badge,
  Button,
  Checkbox,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
} from '../components/ui';
import { api, ApiError } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { usePermission, useSession } from '../lib/session';

interface OrganizationSettingsPayload {
  organization: {
    id: string;
    name: string;
    slug: string;
    countryCode: string;
    timezone: string;
    baseCurrency: string;
    logoUrl: string | null;
  };
  role: Role;
  permissions: string[];
  settings: {
    defaultIntervalSeconds: number;
    minIntervalSeconds: number;
    defaultTimeoutMs: number;
    consecutiveFailureThreshold: number;
    recoverySuccessThreshold: number;
    retentionDays: number;
    maxMonitors: number;
    maxAlertChannels: number;
    maxStatusPages: number;
    maxMaintenanceWindows: number;
    probeLocationLabel: string;
    alertOnStaleChecks: boolean;
    updatedAt: string;
  };
  defaults: { intervalSeconds: number; timeoutMs: number; minIntervalSeconds: number; maxMonitors: number };
  probe: {
    detail: string;
    maxRedirects: number;
    maxResponseBytes: number;
    allowedHttpPorts: number[];
    allowedTcpPorts: number[];
    domainExpiryAvailable: boolean;
  };
  email: { provider: string; deliversMessages: boolean; setupHint: string };
}

interface MemberRecord {
  id: string;
  userId: string;
  email: string;
  displayName: string;
  role: Role;
  status: string;
  createdAt: string;
}

export function SettingsPage() {
  const { activeOrganizationId } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const canManageSettings = usePermission('settings.manage');
  const canManageMembers = usePermission('member.manage');

  const [profile, setProfile] = useState({ name: '', countryCode: '', timezone: '', logoUrl: '' });
  const [monitoring, setMonitoring] = useState({
    defaultIntervalSeconds: '300',
    minIntervalSeconds: '60',
    defaultTimeoutMs: '10000',
    consecutiveFailureThreshold: '2',
    recoverySuccessThreshold: '2',
    retentionDays: '90',
    maxMonitors: '50',
    probeLocationLabel: 'default-region',
    alertOnStaleChecks: true,
  });
  const [invite, setInvite] = useState<{ email: string; role: Exclude<Role, 'owner'> }>({
    email: '',
    role: 'member',
  });
  const [acceptUrl, setAcceptUrl] = useState<string | null>(null);
  const [removing, setRemoving] = useState<MemberRecord | null>(null);

  const organization = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'organization'],
    queryFn: () => api.get<OrganizationSettingsPayload>(`/${activeOrganizationId}`),
    enabled: Boolean(activeOrganizationId),
  });

  const members = useQuery({
    queryKey: ['sitesentinel', activeOrganizationId, 'members'],
    queryFn: () =>
      api.get<{ members: MemberRecord[]; myRole: Role }>(`/${activeOrganizationId}/members`),
    enabled: Boolean(activeOrganizationId),
  });

  useEffect(() => {
    const data = organization.data;
    if (!data) return;
    setProfile({
      name: data.organization.name,
      countryCode: data.organization.countryCode,
      timezone: data.organization.timezone,
      logoUrl: data.organization.logoUrl ?? '',
    });
    setMonitoring({
      defaultIntervalSeconds: String(data.settings.defaultIntervalSeconds),
      minIntervalSeconds: String(data.settings.minIntervalSeconds),
      defaultTimeoutMs: String(data.settings.defaultTimeoutMs),
      consecutiveFailureThreshold: String(data.settings.consecutiveFailureThreshold),
      recoverySuccessThreshold: String(data.settings.recoverySuccessThreshold),
      retentionDays: String(data.settings.retentionDays),
      maxMonitors: String(data.settings.maxMonitors),
      probeLocationLabel: data.settings.probeLocationLabel,
      alertOnStaleChecks: data.settings.alertOnStaleChecks,
    });
  }, [organization.data]);

  const saveProfile = useMutation({
    mutationFn: () =>
      api.patch(`/${activeOrganizationId}`, {
        name: profile.name.trim(),
        countryCode: profile.countryCode.trim().toUpperCase(),
        timezone: profile.timezone.trim(),
        logoUrl: profile.logoUrl.trim() || null,
      }),
    onSuccess: async () => {
      toast.success('Organization profile saved.');
      await queryClient.invalidateQueries({
        queryKey: ['sitesentinel', activeOrganizationId, 'organization'],
      });
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not save the profile.'),
  });

  const saveMonitoring = useMutation({
    mutationFn: () =>
      api.patch(`/${activeOrganizationId}/settings/monitoring`, {
        defaultIntervalSeconds: Number(monitoring.defaultIntervalSeconds),
        minIntervalSeconds: Number(monitoring.minIntervalSeconds),
        defaultTimeoutMs: Number(monitoring.defaultTimeoutMs),
        consecutiveFailureThreshold: Number(monitoring.consecutiveFailureThreshold),
        recoverySuccessThreshold: Number(monitoring.recoverySuccessThreshold),
        retentionDays: Number(monitoring.retentionDays),
        maxMonitors: Number(monitoring.maxMonitors),
        probeLocationLabel: monitoring.probeLocationLabel.trim(),
        alertOnStaleChecks: monitoring.alertOnStaleChecks,
      }),
    onSuccess: async () => {
      toast.success('Monitoring settings saved.');
      await queryClient.invalidateQueries({
        queryKey: ['sitesentinel', activeOrganizationId, 'organization'],
      });
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not save the settings.'),
  });

  const inviteMember = useMutation({
    mutationFn: () =>
      api.post<{ invitation: { acceptUrl: string; expiresAt: string } }>(
        `/${activeOrganizationId}/members/invitations`,
        { email: invite.email.trim(), role: invite.role },
      ),
    onSuccess: async (result) => {
      setAcceptUrl(result.invitation.acceptUrl);
      setInvite({ email: '', role: 'member' });
      toast.success('Invitation created. Share the link below.');
      await queryClient.invalidateQueries({
        queryKey: ['sitesentinel', activeOrganizationId, 'members'],
      });
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not create the invitation.'),
  });

  const changeRole = useMutation({
    mutationFn: (input: { memberId: string; role: Role }) =>
      api.patch(`/${activeOrganizationId}/members/${input.memberId}`, { role: input.role }),
    onSuccess: async () => {
      toast.success('Member role updated.');
      await queryClient.invalidateQueries({
        queryKey: ['sitesentinel', activeOrganizationId, 'members'],
      });
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not change the role.'),
  });

  const removeMember = useMutation({
    mutationFn: (member: MemberRecord) => api.del(`/${activeOrganizationId}/members/${member.id}`),
    onSuccess: async () => {
      setRemoving(null);
      toast.success('Member removed.');
      await queryClient.invalidateQueries({
        queryKey: ['sitesentinel', activeOrganizationId, 'members'],
      });
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not remove the member.'),
  });

  if (organization.isError) {
    return (
      <>
        <PageHeader title="Settings" />
        <ErrorState message="Failed to load organization settings." onRetry={() => void organization.refetch()} />
      </>
    );
  }

  const data = organization.data;

  return (
    <>
      <PageHeader
        title="Settings"
        description="Organization profile, probe defaults, quotas and team access."
      />

      {!canManageSettings ? (
        <p className="mb-4 rounded-lg border border-line bg-surface-raised px-4 py-3 text-sm text-ink-muted">
          Your role can view these settings but not change them. Ask an owner or admin for changes.
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card">
          <header className="border-b border-line px-4 py-3">
            <h2>Organization profile</h2>
            <p className="mt-0.5 text-sm text-ink-muted">
              Slug <code className="rounded bg-surface-sunken px-1">{data?.organization.slug ?? '…'}</code> is permanent.
            </p>
          </header>
          <div className="space-y-4 px-4 py-4">
            <Field label="Name" required>
              {({ id }) => (
                <Input
                  id={id}
                  disabled={!canManageSettings}
                  maxLength={120}
                  value={profile.name}
                  onChange={(event) => setProfile({ ...profile, name: event.target.value })}
                />
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Country code" hint="Two-letter ISO code.">
                {({ id }) => (
                  <Input
                    id={id}
                    disabled={!canManageSettings}
                    maxLength={2}
                    value={profile.countryCode}
                    onChange={(event) => setProfile({ ...profile, countryCode: event.target.value })}
                  />
                )}
              </Field>
              <Field label="Timezone" hint="IANA name, e.g. Europe/Berlin.">
                {({ id }) => (
                  <Input
                    id={id}
                    disabled={!canManageSettings}
                    maxLength={64}
                    value={profile.timezone}
                    onChange={(event) => setProfile({ ...profile, timezone: event.target.value })}
                  />
                )}
              </Field>
            </div>
            <Field label="Logo URL" hint="Optional. Public status pages may use it.">
              {({ id }) => (
                <Input
                  id={id}
                  type="url"
                  disabled={!canManageSettings}
                  maxLength={500}
                  value={profile.logoUrl}
                  onChange={(event) => setProfile({ ...profile, logoUrl: event.target.value })}
                />
              )}
            </Field>
            <div className="flex justify-end">
              <Button
                variant="primary"
                disabled={!canManageSettings}
                loading={saveProfile.isPending}
                onClick={() => saveProfile.mutate()}
              >
                Save profile
              </Button>
            </div>
          </div>
        </section>

        <section className="card">
          <header className="border-b border-line px-4 py-3">
            <h2>Monitoring defaults</h2>
            <p className="mt-0.5 text-sm text-ink-muted">
              Applied to new monitors; per-monitor values can still override thresholds.
            </p>
          </header>
          <div className="grid gap-4 px-4 py-4 sm:grid-cols-2">
            {(
              [
                ['defaultIntervalSeconds', 'Default interval (s)'],
                ['minIntervalSeconds', 'Minimum interval (s)'],
                ['defaultTimeoutMs', 'Default timeout (ms)'],
                ['consecutiveFailureThreshold', 'Failures to open'],
                ['recoverySuccessThreshold', 'Successes to recover'],
                ['retentionDays', 'Retention (days)'],
                ['maxMonitors', 'Max monitors'],
              ] as const
            ).map(([key, label]) => (
              <Field key={key} label={label}>
                {({ id }) => (
                  <Input
                    id={id}
                    type="number"
                    disabled={!canManageSettings}
                    value={monitoring[key]}
                    onChange={(event) => setMonitoring({ ...monitoring, [key]: event.target.value })}
                  />
                )}
              </Field>
            ))}
            <Field label="Probe location label">
              {({ id }) => (
                <Input
                  id={id}
                  disabled={!canManageSettings}
                  maxLength={64}
                  value={monitoring.probeLocationLabel}
                  onChange={(event) => setMonitoring({ ...monitoring, probeLocationLabel: event.target.value })}
                />
              )}
            </Field>
            <div className="sm:col-span-2">
              <Checkbox
                label="Alert when a monitor goes stale"
                hint="A monitor with no recent check is reported as unknown, never as healthy."
                disabled={!canManageSettings}
                checked={monitoring.alertOnStaleChecks}
                onChange={(event) =>
                  setMonitoring({ ...monitoring, alertOnStaleChecks: event.target.checked })
                }
              />
            </div>
            <div className="flex justify-end sm:col-span-2">
              <Button
                variant="primary"
                disabled={!canManageSettings}
                loading={saveMonitoring.isPending}
                onClick={() => saveMonitoring.mutate()}
              >
                Save monitoring settings
              </Button>
            </div>
          </div>
        </section>

        <section className="card lg:col-span-2">
          <header className="border-b border-line px-4 py-3">
            <h2>Team</h2>
            <p className="mt-0.5 text-sm text-ink-muted">
              Roles decide who can manage monitors, alerts and settings.
            </p>
          </header>
          <ul className="divide-y divide-line">
            {members.isLoading ? (
              <li className="px-4 py-3">
                <div className="space-y-2">
                  <span role="status" className="sr-only">
                    Loading team members…
                  </span>
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </li>
            ) : members.isError ? (
              <li className="px-4 py-3">
                <ErrorState message="Team members could not be loaded." onRetry={() => void members.refetch()} />
              </li>
            ) : members.data?.members.length === 0 ? (
              <li className="px-4 py-3 text-sm text-ink-muted">No members yet.</li>
            ) : (
              members.data?.members.map((member) => (
                <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{member.displayName}</p>
                    <p className="truncate text-xs text-ink-subtle">
                      {member.email} · joined {formatDateTime(member.createdAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {canManageMembers && member.role !== 'owner' ? (
                      <Select
                        aria-label={`Role for ${member.email}`}
                        className="max-w-[9rem]"
                        value={member.role}
                        disabled={changeRole.isPending}
                        onChange={(event) =>
                          changeRole.mutate({ memberId: member.id, role: event.target.value as Role })
                        }
                      >
                        {ROLES.filter((role) => role !== 'owner').map((role) => (
                          <option key={role} value={role}>
                            {ROLE_LABELS[role]}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Badge tone={member.role === 'owner' ? 'brand' : 'neutral'}>{ROLE_LABELS[member.role]}</Badge>
                    )}
                    {canManageMembers && member.role !== 'owner' ? (
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => setRemoving(member)}>
                        Remove
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))
            )}
          </ul>
          {canManageMembers ? (
            <div className="border-t border-line px-4 py-4">
              <div className="grid gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
                <Field label="Invite by email">
                  {({ id }) => (
                    <Input
                      id={id}
                      type="email"
                      placeholder="teammate@example.com"
                      value={invite.email}
                      onChange={(event) => setInvite({ ...invite, email: event.target.value })}
                    />
                  )}
                </Field>
                <Field label="Role">
                  {({ id }) => (
                    <Select
                      id={id}
                      value={invite.role}
                      onChange={(event) => setInvite({ ...invite, role: event.target.value as Exclude<Role, 'owner'> })}
                    >
                      {ROLES.filter((role) => role !== 'owner').map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Button
                  variant="secondary"
                  loading={inviteMember.isPending}
                  disabled={!invite.email.trim()}
                  title={!invite.email.trim() ? 'Enter an email address first' : undefined}
                  onClick={() => inviteMember.mutate()}
                >
                  Create invite
                </Button>
              </div>
              {!invite.email.trim() ? (
                <p className="mt-2 text-xs text-ink-subtle">Enter an email address to create an invitation.</p>
              ) : null}
              {acceptUrl ? (
                <div className="mt-3 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-ink">
                  <p className="font-medium">Invitation link - shown once</p>
                  <code className="mt-1 block break-all rounded bg-surface-sunken px-2 py-1 text-xs">{acceptUrl}</code>
                  <div className="mt-2 flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        void navigator.clipboard.writeText(acceptUrl);
                        toast.success('Invitation link copied.');
                      }}
                    >
                      Copy
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setAcceptUrl(null)}>
                      Dismiss
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="card lg:col-span-2">
          <header className="border-b border-line px-4 py-3">
            <h2>Probe and email</h2>
          </header>
          <dl className="grid gap-3 px-4 py-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-ink-muted">Probe</dt>
              <dd className="mt-1 text-ink">{data?.probe.detail ?? '…'}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Email</dt>
              <dd className="mt-1 text-ink">
                {data?.email.provider ?? '…'} · {data?.email.deliversMessages ? 'delivers messages' : 'records only'}
              </dd>
              {data && !data.email.deliversMessages ? (
                <dd className="mt-1 text-xs text-ink-subtle">{data.email.setupHint}</dd>
              ) : null}
            </div>
            <div>
              <dt className="text-ink-muted">Response limits</dt>
              <dd className="mt-1 text-ink">
                {data ? `${Math.round(data.probe.maxResponseBytes / 1024)} KiB · ${data.probe.maxRedirects} redirects` : '…'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">Domain expiry</dt>
              <dd className="mt-1 text-ink">
                {data?.probe.domainExpiryAvailable
                  ? 'Available'
                  : 'Unavailable - no RDAP/WHOIS source configured, so no date is guessed.'}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-ink-muted">Quotas</dt>
              <dd className="mt-1 flex flex-wrap gap-2">
                <Badge tone="neutral">{data?.settings.maxMonitors ?? '…'} monitors</Badge>
                <Badge tone="neutral">{data?.settings.maxAlertChannels ?? '…'} alert channels</Badge>
                <Badge tone="neutral">{data?.settings.maxStatusPages ?? '…'} status pages</Badge>
                <Badge tone="neutral">{data?.settings.maxMaintenanceWindows ?? '…'} maintenance windows</Badge>
              </dd>
            </div>
          </dl>
        </section>
      </div>

      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={() => (removing ? removeMember.mutate(removing) : undefined)}
        title="Remove member"
        summary={
          removing
            ? `${removing.displayName} (${removing.email}) loses access to this organization immediately.`
            : ''
        }
        confirmLabel="Remove member"
      />
    </>
  );
}
