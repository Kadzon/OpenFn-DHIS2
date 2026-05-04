# Case study — ANC Visit Sync (CommCare → DHIS2)

> A walkthrough of the design decisions behind a small but realistic OpenFn
> Lightning integration. Written as I'd write it for an implementing-partner
> reviewer who wants to understand both _what_ the workflow does and _why_
> each choice was made.

## The problem

In many countries with national-scale community health programs, frontline
community health workers (CHWs) capture ANC visits on a CommCare app on
their phones, while the Ministry of Health's HMIS — typically DHIS2 — needs
those visits visible to district managers, M&E teams, and program officers
within hours. The pattern is so common that "CommCare → DHIS2" is shorthand
for one of the most-requested integrations in global health.

Done badly, this kind of integration is brittle: hard-coded UIDs, no idempotency,
silent failures, and long midnight debugging sessions when something at the edge
of the data shape changes. Done well, it's almost boring — submissions land
in DHIS2, partners can ignore the plumbing, and a Slack message is the only
thing that ever wakes anyone up.

This repo is the well-done version of the smallest interesting slice:
one form (ANC visit) into one Tracker program (ANC), with idempotency and
on-failure visibility built in from the start.

## Why OpenFn Lightning

Three reasons specifically:

1. **It's the recommended infrastructure** for this exact pattern in the
   global goods community — partners and ministries already know what
   Lightning is and what to expect from it.
2. **Adaptors over SDKs.** The DHIS2 adaptor (`@openfn/language-dhis2`)
   handles the Tracker API quirks (importSummaries, the difference between
   `events` and `enrollments`, ID generation strategies) so my job logic
   stays declarative.
3. **Auditable runs.** Every webhook delivery becomes a Lightning run with
   per-step input/output state, which is exactly the artifact a M&E team
   needs to triage data quality issues.

## Design decisions

### 1. Config-as-code via `project.yaml`

All workflow structure lives in [`project.yaml`](../project.yaml) and gets
deployed with the OpenFn CLI:

```bash
openfn deploy --project-yaml project.yaml \
  --api-key "$OPENFN_API_KEY" \
  --endpoint "$OPENFN_ENDPOINT"
```

This means a reviewer can see the entire workflow shape in a single file in
the diff, and DEV → UAT → PROD promotion is `git pull && openfn deploy` rather
than click-trail-via-screenshots. The same project.yaml deploys to a local
self-hosted Lightning and to `app.openfn.org`.

### 2. UIDs are NOT in the jobs

Every DHIS2 metadata UID — program, stage, attributes, dataElements, the
CHW user → orgUnit mapping — lives in `state.dhis2Config`, fed in from a
Lightning credential of type `raw_json` named `anc-mapping`. The jobs read
`state.dhis2Config.ancProgram`, never a literal UID.

This is the single most important pattern for keeping a Tracker integration
maintainable. When the metadata changes (which it will — DHIS2 instances get
re-imported, program redesigns happen), you update one credential, not
fifteen jobs.

### 3. Upsert by external attribute, not by name

The `upsert-tei` step searches DHIS2 for an existing TEI by the program's
`mother_id` attribute filter. Names collide; a national/program ID is the
only safe key. If found, we reuse the TEI and her active ANC enrollment.
If she exists but isn't enrolled (e.g. discharged from a previous pregnancy),
we enroll her. If she's brand new, we create the TEI with the enrollment
nested in the same body, which avoids a race where the TEI exists but the
enrollment hasn't landed yet.

### 4. Event-level idempotency on CommCare submission ID

Step 3 first asks DHIS2 _"is there already an event with this CommCare
submission ID?"_ before creating one. If yes, skip. This means CommCare
re-deliveries (which happen — phones go offline, the device retries, the
gateway retries) don't produce duplicate visits in DHIS2.

The submission ID is stored on the event itself as a dedicated dataElement
(`commcareIdDataElement`), which doubles as the audit trail back to the
source system.

### 5. Failures fan out to humans, not to silence

Every happy-path step has an `on_job_failure` edge to `notify-error`,
which posts a Slack message with the failing step, the mother's ID, and
the underlying error, then logs the same row to a Google Sheet. The Sheet
is the partner ops team's triage queue; Slack is the wake-up.

I deliberately avoided wiring failures to retry: ANC visits aren't
ephemeral, and a silent retry that papers over a metadata mismatch is worse
than a Slack ping that makes someone look. If transient retries _do_ become
desirable later, Lightning supports them at the workflow level.

### 6. Validation lives in its own step, not inline in the DHIS2 job

The `validate-payload` step does all the "is this even a usable form
submission?" work — required fields, type coercion, orgUnit lookup —
before any DHIS2 traffic happens. This keeps the DHIS2 jobs readable
(pure transform → API call) and makes failures attributable: if you see
`validate-payload` failing on the dashboard, the data is bad; if you see
`upsert-tei` failing, DHIS2 is unreachable or your metadata config is wrong.

## What I'd do next, in priority order

1. **Bulk replay tooling.** A small script (or a second workflow with a
   cron trigger) that reads the Sheets error log and re-posts the
   originals to the webhook for a fresh attempt after partners fix the
   underlying issue.
2. **Metadata drift checks.** A nightly cron workflow that fetches the
   ANC program metadata from DHIS2 and asserts that every UID referenced
   in `dhis2Config` still exists. Catches "someone reimported metadata"
   before it causes a Slack storm.
3. **Per-facility error budgets.** Roll the Sheets error log up into a
   weekly digest by orgUnit so partners can spot which facilities have
   data-quality issues vs. truly broken integrations.
4. **Bidirectional sync of identifiers.** Once a TEI is created, write
   the DHIS2 UID back to the CommCare case so the next form submission
   from that case carries it — eliminates the lookup in step 2 for the
   common case.

## Lessons that aren't obvious from the docs

- **`importSummaries` is where the new UIDs hide.** Both `create('trackedEntityInstances', …)`
  and `create('events', …)` return their generated UIDs nested inside
  `state.data.response.importSummaries[0].reference`. Don't try to find
  them on `state.data` directly.
- **DHIS2's TEI search filter syntax is `attribute:OPERATOR:value`** —
  `EQ`, `LIKE`, `IN(…)`. Easy to confuse with the events `query` syntax
  which is similar but not identical.
- **Lightning's webhook URL is generated on first deploy** — if you wire
  CommCare's Data Forwarding before the workflow exists you'll silently
  drop submissions into a 404. Deploy first, then point CommCare at the URL.
- **`@latest` adaptor pinning is fine in dev, dangerous in prod.** Pin
  to a specific version (e.g. `@openfn/language-dhis2@6.4.0`) before any
  production deploy.
