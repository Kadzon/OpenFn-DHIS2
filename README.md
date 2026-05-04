# ANC Visit Sync — CommCare → DHIS2

A reference OpenFn integration that forwards antenatal-care (ANC) visit submissions
from a CommCare app into a DHIS2 Tracker program. Built on **OpenFn Lightning**
(self-hosted) with a config-as-code project definition (`project.yaml`) and
runnable jobs you can develop locally with the OpenFn CLI.

This repo exists to demonstrate a realistic, idiomatic OpenFn implementation
of the most common pattern in global health: getting form data from a frontline
data-collection tool into a national HMIS.

## What it does

1. A community health worker submits an ANC visit form in CommCare.
2. CommCare's **Data Forwarding** sends the submission as JSON to a Lightning
   webhook URL.
3. Lightning runs the `anc-sync` workflow:
   1. **Validate payload** — checks required fields, normalizes dates, derives
      derived values (e.g. `gestational_age_weeks` → `weeks` int).
   2. **Upsert TEI** — looks up the mother in DHIS2 by her national/program ID
      attribute. Creates her as a Tracked Entity Instance and enrolls her in
      the ANC program if she doesn't exist; otherwise reuses the existing TEI.
   3. **Create event** — writes the visit data as a DHIS2 event under the
      mother's enrollment with the correct stage, dataElements, and orgUnit.
   4. **Notify on failure** — any failed run posts a Slack message and a row
      to a Google Sheet error log so partners can triage without combing through
      Lightning's run history.

## Architecture

```
 CommCare app  ──webhook──▶  Lightning (self-hosted)
                                 │
                                 ▼
                       ┌─── anc-sync workflow ───┐
                       │                         │
                       │  1. validate-payload    │
                       │  2. upsert-tei (DHIS2)  │
                       │  3. create-event (DHIS2)│
                       │                         │
                       └────────┬────────────────┘
                                │ on_job_failure
                                ▼
                          notify-on-error
                          (Slack + Sheets)
```

See [`docs/case-study.md`](docs/case-study.md) for the design rationale.

## Repo layout

```
openfn-commcare-dhis2/
├── docker-compose.yml         # Self-hosted Lightning stack
├── .env.example               # Lightning + Postgres config template
├── project.yaml               # Lightning config-as-code (deploy via openfn CLI)
├── workflows/
│   └── anc-sync/
│       ├── 01-validate-payload.js
│       ├── 02-upsert-tei.js
│       ├── 03-create-event.js
│       └── 04-notify-error.js
├── fixtures/
│   ├── commcare-anc-form.json   # Sample CommCare webhook payload
│   └── state-initial.json       # Sample initial state for CLI runs
└── docs/
    ├── case-study.md
    └── architecture.md
```

## Quick start

### 1. Stand up Lightning locally

```bash
cp .env.example .env
# edit .env if you want non-default ports / secrets
docker compose up -d
# Lightning will be available at http://localhost:4000
```

First-run setup (create the superuser interactively):

```bash
docker compose exec web /app/bin/lightning eval \
  'Lightning.Setup.setup_user(%{}, "you@example.com", "ChangeMe123!")'
```

Sign in at http://localhost:4000 and create a project.

### 2. Develop a job locally with the CLI

```bash
npm install -g @openfn/cli
openfn workflows/anc-sync/01-validate-payload.js \
  -a @openfn/language-common \
  -s fixtures/state-initial.json \
  -o /tmp/state-after-validate.json
```

The CLI executes the job against your fixture state and writes the resulting
state out — perfect for iterating without round-tripping through Lightning.

### 3. Deploy the workflow to Lightning

```bash
# Generate an API key in Lightning: User menu → API tokens
export OPENFN_API_KEY=...
export OPENFN_ENDPOINT=http://localhost:4000

openfn deploy \
  --project-yaml project.yaml \
  --api-key "$OPENFN_API_KEY" \
  --endpoint "$OPENFN_ENDPOINT"
```

### 4. Wire CommCare's Data Forwarding

In your CommCare project space:
*Project Settings → Data Forwarding → Forward Forms* — point it at the webhook
URL Lightning shows for the `anc-sync` workflow's webhook trigger.

### 5. Configure credentials in Lightning

The `project.yaml` references three credentials by name; create them in
**Lightning → Credentials**:

| Name              | Type   | For                                         |
| ----------------- | ------ | ------------------------------------------- |
| `dhis2-prod`      | DHIS2  | Base URL + username/password for your DHIS2 |
| `slack-alerts`    | HTTP   | Slack incoming-webhook URL                  |
| `sheets-error-log`| HTTP / Google | Service account or OAuth token       |

## Configuration knobs

The DHIS2 metadata (program UID, stage UID, attribute UIDs, dataElement UIDs)
is **not** hardcoded in jobs — it lives in the `state` namespace as
`state.dhis2Config` and is supplied by a Lightning credential of type
`raw_json` named `anc-mapping`. This means the same workflow can be promoted
across DEV → UAT → PROD with no job edits.

See [`docs/case-study.md`](docs/case-study.md) for why.

## Adaptors used

| Adaptor                       | Purpose                                |
| ----------------------------- | -------------------------------------- |
| `@openfn/language-common`     | `fn`, `each`, validation utilities     |
| `@openfn/language-dhis2`      | TEI upsert, enrollment, event creation |
| `@openfn/language-http`       | Slack webhook, Google Sheets API       |

## License

MIT.
