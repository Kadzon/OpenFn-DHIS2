/**
 * Step 2 — Upsert the mother as a Tracked Entity Instance (TEI) in DHIS2,
 *           and ensure she's enrolled in the ANC program.
 *
 * Strategy:
 *   1. Search for an existing TEI by the `motherIdAttribute` (the program's
 *      unique national/program ID attribute).
 *   2. If found, reuse her TEI UID and enrollment.
 *   3. If not found, create the TEI with her demographic attributes AND
 *      her ANC enrollment in one call (DHIS2 supports nesting enrollments
 *      inside the TEI body).
 *
 * Inputs from previous step:
 *   state.visit.{ motherId, motherName, motherDob, orgUnit, visitDate }
 *   state.dhis2Config — supplied by the `anc-mapping` raw_json credential
 *     which is merged into state at the start of the run. Contains the
 *     environment-specific UIDs:
 *       - ancProgram        (program UID)
 *       - trackedEntityType (Person)
 *       - motherIdAttribute, firstNameAttribute, dobAttribute (attribute UIDs)
 *
 * Outputs:
 *   state.tei         — the TEI UID (string)
 *   state.enrollment  — the enrollment UID (string)
 */

// Step 2a — Look up existing TEI by mother ID attribute.
get('trackedEntityInstances', {
  ou: $.visit.orgUnit,
  ouMode: 'SELECTED',
  program: $.dhis2Config.ancProgram,
  filter: `${$.dhis2Config.motherIdAttribute}:EQ:${$.visit.motherId}`,
  fields: 'trackedEntityInstance,enrollments[enrollment,program,status]',
});

// Step 2b — Branch: reuse if found, otherwise create.
fn(async state => {
  const found = state.data?.trackedEntityInstances?.[0];

  if (found) {
    const activeEnrollment = (found.enrollments ?? []).find(
      e => e.program === state.dhis2Config.ancProgram && e.status === 'ACTIVE'
    );
    if (activeEnrollment) {
      console.log(
        `Reusing TEI ${found.trackedEntityInstance} with active enrollment ` +
          activeEnrollment.enrollment
      );
      return {
        ...state,
        tei: found.trackedEntityInstance,
        enrollment: activeEnrollment.enrollment,
        teiCreated: false,
      };
    }
    // TEI exists but no active ANC enrollment — flag it so we enroll below.
    console.log(`Found TEI ${found.trackedEntityInstance}, needs ANC enrollment`);
    return {
      ...state,
      tei: found.trackedEntityInstance,
      enrollment: null,
      teiCreated: false,
    };
  }

  console.log(`No TEI found for mother ${state.visit.motherId} — will create.`);
  return { ...state, tei: null, enrollment: null, teiCreated: false };
});

// Step 2c — Create the TEI + enrollment if she's brand new.
fn(state => {
  if (state.tei) return state; // skip if reused

  const { visit, dhis2Config: cfg } = state;

  // Hand-build the TEI body so the next request() picks it up via the
  // `body` arg pattern that the DHIS2 adaptor's create() expects.
  state.newTei = {
    trackedEntityType: cfg.trackedEntityType,
    orgUnit: visit.orgUnit,
    attributes: [
      { attribute: cfg.motherIdAttribute, value: visit.motherId },
      { attribute: cfg.firstNameAttribute, value: visit.motherName },
      { attribute: cfg.dobAttribute, value: visit.motherDob },
    ],
    enrollments: [
      {
        orgUnit: visit.orgUnit,
        program: cfg.ancProgram,
        enrollmentDate: visit.visitDate,
        incidentDate: visit.visitDate,
        status: 'ACTIVE',
      },
    ],
  };

  return state;
});

create('trackedEntityInstances', state => state.newTei);

fn(state => {
  // create() in language-dhis2 returns the API response on state.data;
  // pull the new UIDs out so step 3 can use them.
  if (state.teiCreated || !state.newTei) return state;

  const summary = state.data?.response?.importSummaries?.[0];
  if (!summary || summary.status !== 'SUCCESS') {
    throw new Error(
      `TEI create failed: ${JSON.stringify(state.data?.response ?? state.data)}`
    );
  }
  const tei = summary.reference;
  const enrollment = summary.enrollments?.importSummaries?.[0]?.reference;

  if (!tei || !enrollment) {
    throw new Error(
      `Could not parse TEI/enrollment UIDs from create response: ` +
        JSON.stringify(summary)
    );
  }

  console.log(`Created TEI ${tei} with ANC enrollment ${enrollment}`);
  return { ...state, tei, enrollment, teiCreated: true };
});

// Step 2d — If the existing TEI lacked an active enrollment, enroll her now.
fn(state => {
  if (state.enrollment) return state; // already have one

  state.newEnrollment = {
    trackedEntityInstance: state.tei,
    orgUnit: state.visit.orgUnit,
    program: state.dhis2Config.ancProgram,
    enrollmentDate: state.visit.visitDate,
    incidentDate: state.visit.visitDate,
    status: 'ACTIVE',
  };
  return state;
});

create('enrollments', state => state.newEnrollment ?? null, {
  // language-dhis2 supports a `skip` option pattern; we guard via fn() instead.
});

fn(state => {
  if (state.enrollment || !state.newEnrollment) return state;
  const summary = state.data?.response?.importSummaries?.[0];
  if (!summary || summary.status !== 'SUCCESS') {
    throw new Error(
      `Enrollment create failed: ${JSON.stringify(state.data?.response)}`
    );
  }
  return { ...state, enrollment: summary.reference };
});
