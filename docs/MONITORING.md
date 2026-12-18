# Monitoring, certificates and status pages

This document describes the behaviour behind the operational screens: what is
measured, where it comes from, and what the product refuses to claim.

## Uptime

- Uptime is `successful checks / recorded checks` for the selected window.
- Missing probes are never treated as successes. They lower **coverage**
  (`recorded / expected`), which is always shown next to uptime.
- A monitor with no check, or with a check older than
  `max(2 minutes, 3 × interval)`, is displayed as `unknown` (stale), never as
  healthy.
- A window with no recorded checks reports "No data yet" instead of 100 %.

The same definition is used by the dashboard, the monitor detail page and the
public status page.

## TLS certificate countdown

Certificate data comes only from a real TLS handshake performed by the probe.
The latest handshake per monitor is stored on `monitor_checks` (`tls_expiry_at`,
issuer, subject, serial, protocol, chain validity, self-signed flag).

- `daysRemaining` is measured from **now**, not from when the handshake ran.
  A check from ten days ago cannot make a certificate look ten days younger.
- Warning lead times are `30 / 14 / 7 / 3 / 1` days. The reported
  `warningLevelDays` is the most urgent threshold that has been crossed, so an
  alert escalates as expiry approaches instead of staying at the first level.
- A monitor with no handshake is reported as **unavailable**. It is never
  reported as expired, and an expiry date is never estimated.
- Expired certificates produce negative `daysRemaining`, which the UI renders
  as "Expired N days ago".

Endpoints:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/:organizationId/ssl` | Organization-wide certificate inventory, counts and countdowns |
| `GET` | `/api/v1/:organizationId/ssl/certificates` | Rotation inventory grouped per host with owners and reminder states |
| `PUT` | `/api/v1/:organizationId/ssl/assignments` | Assign (or clear) an owner and reminder window for a host |
| `GET` | `/api/v1/:organizationId/ssl/:monitorId` | Latest handshake for one monitor |

The inventory is ordered by urgency (expired first, then the soonest expiry,
then unavailable monitors) and is tenant scoped.

### Certificate rotation reminders

`ssl/certificates` groups the same handshake facts **per hostname**: two
monitors checking one host produce one entry, and the most urgent available
handshake wins. Each host carries the responsible person, a reminder window
(default 30 days) and a derived `reminderState`:

- `expired` - the handshake recorded an expiry in the past;
- `due` - inside the owner's reminder window;
- `upcoming` - inside 30 days but outside the window;
- `ok` - further out;
- `unavailable` - no handshake has been recorded; never treated as expired.

`reminderDueAt` is the date the window opens (expiry minus the window). The
assignment is stored per `(organization, hostname)` in
`certificate_assignments`; `ownerUserId: null` clears it. Only hosts that have
actually been checked can be assigned, the owner must be an active member of
the organization, and both assignment and clearing are audited. SiteSentinel
does not send the reminder itself: this is the ownership and rotation
dashboard, not a delivery claim.

## Incidents and the timeline

An incident is opened once a monitor crosses its consecutive-failure
threshold. The partial unique index on `(organization_id, dedupe_key)` where
the status is not `resolved` guarantees one incident per outage, even when two
workers race. Recovery needs the configured number of consecutive successes.

Every state change is appended to `incident_events`:

- `detected` by the probe;
- `alert_sent` by the alert engine;
- `acknowledged`, `note`, `update` and `resolved` by an operator or the
  recovery path.

The organization activity feed reads those persisted rows:

`GET /api/v1/:organizationId/incidents/activity?limit=12`

Operators can acknowledge (with an optional note), add internal notes, change
severity and resolve with a required reason. All actions are audit logged.

### Correlating incidents

`GET /api/v1/:organizationId/incidents/correlation?windowHours=6` groups
unresolved incidents that probably share one cause. Two incidents are linked
when they started inside the window and:

- their monitors share a hostname (strongest), or
- their monitors share a tag, or
- they started within 15 minutes of each other.

Clusters report their shared hosts and tags, the time spread, every involved
monitor and a confidence (`high` for a shared host, `medium` for a shared tag,
`low` for time proximity alone). Pass `incidentId` to see only the cluster of
one incident. Correlation is read-only: incidents are never merged,
auto-resolved or hidden from the list.

## Maintenance windows

A maintenance window **suppresses notifications only**. Checks keep running
and recorded results are never rewritten. Incidents that start during a window
are still opened and are marked with the window id.

- One-time windows use their absolute start and end.
- Recurring windows (`daily`, `weekly`, `monthly`) keep the operator's local
  wall-clock time in the configured IANA timezone. A daylight-saving change
  shifts the UTC instant, not the local time.
- Weekly recurrence uses ISO weekdays (1 = Monday … 7 = Sunday).
- Monthly recurrence keeps the local day of month of the anchor start.
- A window can suppress alerts without being active, and can be active without
  suppressing them; the two flags are shown separately in the UI.

## Status pages

A status page is a read-only public view assembled from an allowlist:

- the page title, description and optional logo;
- only the monitors explicitly selected, under their public label (or monitor
  name when no label is set);
- the derived component status, uptime for the published window and incident
  history.

Targets, monitor ids, latencies, tags and internal notes never leave the tenant
boundary. An unpublished page answers `404`, exactly like a slug that does not
exist, so it cannot be discovered by guessing. The slug is 24 random bytes.

Public URL: `/status/:slug` (client) and `GET /api/v1/public/status/:slug?days=`
(API, unauthenticated and rate limited).

Custom domains are stored but **not verified** in this build. The generated slug
URL always works; the UI labels the custom domain as unverified instead of
pretending it is live.

## Monitor creation

The create form mirrors the server-side Zod schema from
`@sitesentinel/shared`:

- HTTP and HTTP-keyword checks take a full URL, expected status codes and, for
  keyword checks, the keyword that must appear in the bounded response body.
- TCP checks take `host:port` on the allowlisted port set.
- SSL certificate checks take a hostname and produce the countdown above.
- Domain expiry is listed but disabled: no RDAP/WHOIS source is configured, so
  an expiry date could only be guessed.

Targets are validated again on the server. Private, loopback, link-local,
metadata and IPv4-mapped addresses are refused.
