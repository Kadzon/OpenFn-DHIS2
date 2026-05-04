/**
 * Step 3 — Create the ANC visit event in DHIS2 under the mother's enrollment.
 *
 * Inputs:
 *   state.tei              — TEI UID
 *   state.enrollment       — enrollment UID
 *   state.visit            — normalized visit data
 *   state.dhis2Config      — UIDs for stage + dataElements
 *
 * Idempotency:
 *   We attach `state.visit.source.commcareSubmissionId` as the event's
 *   `eventDataValues` for the `commcareIdDataElement` so that re-deliveries
 *   from CommCare can be deduped on the DHIS2 side. We also check first.
 */

// Step 3a — Look for an existing event by CommCare submission ID.
get('events', {
  trackedEntityInstance: $.tei,
  program: $.dhis2Config.ancProgram,
  programStage: $.dhis2Config.ancVisitStage,
  filter: `${$.dhis2Config.commcareIdDataElement}:EQ:${$.visit.source.commcareSubmissionId}`,
  fields: 'event,status',
});

fn(state => {
  const dup = state.data?.events?.[0];
  if (dup) {
    console.log(
      `Event already exists (${dup.event}) for CommCare submission ` +
        `${state.visit.source.commcareSubmissionId} — skipping.`
    );
    state.eventCreated = false;
    state.event = dup.event;
    state.skip = true;
  }
  return state;
});

// Step 3b — Build the event payload.
fn(state => {
  if (state.skip) return state;

  const { visit, dhis2Config: cfg } = state;

  const dataValues = [
    { dataElement: cfg.commcareIdDataElement, value: visit.source.commcareSubmissionId },
    { dataElement: cfg.gestationalAgeDataElement, value: visit.gestationalAgeWeeks },
  ];

  // Optional fields — only emit if present, so DHIS2 doesn't store empty cells.
  const maybe = (de, v) => {
    if (v !== null && v !== undefined && v !== '') dataValues.push({ dataElement: de, value: v });
  };
  maybe(cfg.bpSystolicDataElement, visit.bpSystolic);
  maybe(cfg.bpDiastolicDataElement, visit.bpDiastolic);
  maybe(cfg.weightDataElement, visit.weightKg);
  maybe(cfg.fetalHeartRateDataElement, visit.fetalHeartRate);

  // Danger signs — multi-select stored as a comma-joined option-set value
  // (or as separate boolean DEs depending on metadata; we pick joined here
  // because it matches the most common Tracker config).
  if (visit.dangerSigns.length) {
    maybe(cfg.dangerSignsDataElement, visit.dangerSigns.join(','));
  }

  state.eventBody = {
    program: cfg.ancProgram,
    programStage: cfg.ancVisitStage,
    orgUnit: visit.orgUnit,
    trackedEntityInstance: state.tei,
    enrollment: state.enrollment,
    eventDate: visit.visitDate,
    status: 'COMPLETED',
    dataValues,
  };
  return state;
});

// Step 3c — POST it.
create('events', state => (state.skip ? null : state.eventBody));

fn(state => {
  if (state.skip) return state;

  const summary = state.data?.response?.importSummaries?.[0];
  if (!summary || summary.status !== 'SUCCESS') {
    throw new Error(
      `Event create failed: ${JSON.stringify(state.data?.response ?? state.data)}`
    );
  }

  console.log(
    `Created event ${summary.reference} for TEI ${state.tei} ` +
      `(visit ${state.visit.visitDate})`
  );
  return { ...state, event: summary.reference, eventCreated: true };
});
