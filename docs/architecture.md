# Architecture

![Architecture diagram](images/architecture.svg)

## Components

### Source — CommCare app
A CommCare J2ME / Android app used by community health workers to capture
ANC visits offline. **Data Forwarding** (Project Settings → Data Forwarding
→ Forward Forms) is configured to POST every form submission as JSON to
the Lightning webhook URL.

### Integration plane — OpenFn Lightning (self-hosted)
A three-container Docker stack:

| Container | Image                         | Role                                  |
| --------- | ----------------------------- | ------------------------------------- |
| `web`     | `openfn/lightning:edge`       | UI, scheduler, run orchestration      |
| `worker`  | `openfn/ws-worker:latest`     | Executes jobs in a sandboxed Node env |
| `postgres`| `postgres:15-alpine`          | Project + run state                   |

Worker connects to Lightning over a WebSocket and pulls run claims that
are signed by Lightning's private key — that's why the env file has both
`WORKER_RUNS_PRIVATE_KEY` (web) and `WORKER_LIGHTNING_PUBLIC_KEY` (worker).

### Sink — DHIS2 Tracker
Standard DHIS2 instance with an ANC tracker program. Auth is via username/
password through a Lightning DHIS2 credential. For production, we'd
recommend a service-account user with the minimum role granting:

- Tracker capture for the ANC program
- Read access to the relevant orgUnit subtree
- No metadata write permission

### Side outputs
- **Slack incoming-webhook** for failure alerts.
- **Google Sheets** for the partner ops triage queue.

## Data flow

```
CommCare phone
    │ form completed by CHW
    ▼
CommCare server  ──[ Data Forwarding: POST JSON ]──▶
                                                    Lightning webhook trigger
                                                            │
                                              [run claim]   │
                                                            ▼
                                              Worker pulls and executes:
                                                  validate-payload
                                                  upsert-tei  ──── DHIS2 API
                                                  create-event ─── DHIS2 API
                                                            │
                                            on_job_failure  │
                                                            ▼
                                                     notify-error
                                                       │      │
                                                       ▼      ▼
                                                    Slack   Google Sheets
```

## Security boundaries

- Secrets (DHIS2 password, Slack webhook, Sheets token) live only in
  Lightning's encrypted credentials store. The repo never sees them.
- The webhook URL itself is not authenticated by default — Lightning
  supports adding a static auth header to the webhook trigger; for any
  real deployment, enable that and configure CommCare to send it.
- The DHIS2 user should be scoped to the orgUnit subtree the CommCare
  project covers; nothing else.

## Failure modes and what catches them

| Failure                                  | Where caught            | What happens                  |
| ---------------------------------------- | ----------------------- | ----------------------------- |
| Missing required field in form           | `validate-payload`      | Throws → Slack + Sheets log   |
| CHW userID not mapped to orgUnit         | `validate-payload`      | Throws → Slack + Sheets log   |
| DHIS2 unreachable                        | `upsert-tei`            | Throws → Slack + Sheets log   |
| Mother already has active enrollment     | `upsert-tei`            | Reused, run continues         |
| Duplicate CommCare submission re-delivered | `create-event`         | Detected, event skipped       |
| Metadata UID changed in DHIS2            | `upsert-tei` or `event` | Throws → Slack + Sheets log   |
| Slack webhook itself down                | `notify-error`          | Run fails — Lightning retains |
|                                          |                         | the run + state for replay    |

## Scaling notes

- **Single-worker stack handles ~50 events/sec** on a modest VM, which is
  vastly more than any single-country CHW deployment will produce. If you
  do hit the limit, add `worker` replicas in compose — they all pull from
  the same WebSocket queue.
- **Postgres is the bottleneck under heavy run-history load**, not job
  execution. For long-running deployments, configure `RUN_RETENTION_DAYS`
  (Lightning env var) to keep history tractable.
