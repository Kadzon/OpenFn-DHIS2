/**
 * Step 1 — Validate & shape the CommCare form submission.
 *
 * Inputs (from webhook):
 *   state.data.form.{ mother_id, mother_name, mother_dob,
 *                     visit_date, gestational_age_weeks,
 *                     bp_systolic, bp_diastolic, weight_kg,
 *                     fetal_heart_rate, danger_signs }
 *   state.data.metadata.{ userID, deviceID, timeEnd }
 *   state.data.received_on
 *
 * Outputs:
 *   state.visit  — normalized, validated visit object the next steps rely on
 *
 * Throws on missing-required-fields so Lightning marks the run as failed
 * and the on_job_failure edge fires the notifier.
 */

const REQUIRED = [
  'mother_id',
  'mother_name',
  'mother_dob',
  'visit_date',
  'gestational_age_weeks',
];

// Coerce CommCare's string-typed fields into the right shapes for DHIS2.
const toInt = (v, field) => {
  const n = Number.parseInt(v, 10);
  if (Number.isNaN(n)) throw new Error(`Field ${field} is not an integer: ${v}`);
  return n;
};

const toIsoDate = (v, field) => {
  // CommCare emits ISO 8601 already, but we re-parse defensively.
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error(`Field ${field} is not a date: ${v}`);
  return d.toISOString().slice(0, 10); // DHIS2 wants YYYY-MM-DD
};

fn(state => {
  const form = state.data?.form;
  if (!form) throw new Error('No form payload on state.data.form');

  const missing = REQUIRED.filter(k => form[k] == null || form[k] === '');
  if (missing.length) {
    throw new Error(`Missing required fields: ${missing.join(', ')}`);
  }

  const visit = {
    motherId: String(form.mother_id).trim(),
    motherName: String(form.mother_name).trim(),
    motherDob: toIsoDate(form.mother_dob, 'mother_dob'),

    visitDate: toIsoDate(form.visit_date, 'visit_date'),
    gestationalAgeWeeks: toInt(form.gestational_age_weeks, 'gestational_age_weeks'),

    bpSystolic: form.bp_systolic ? toInt(form.bp_systolic, 'bp_systolic') : null,
    bpDiastolic: form.bp_diastolic ? toInt(form.bp_diastolic, 'bp_diastolic') : null,
    weightKg: form.weight_kg ? Number.parseFloat(form.weight_kg) : null,
    fetalHeartRate: form.fetal_heart_rate
      ? toInt(form.fetal_heart_rate, 'fetal_heart_rate')
      : null,

    // CommCare emits danger signs as space-delimited choice list.
    dangerSigns:
      typeof form.danger_signs === 'string' && form.danger_signs.length
        ? form.danger_signs.split(' ').map(s => s.trim()).filter(Boolean)
        : [],

    // Provenance — handy in the DHIS2 event for audit / dedup.
    source: {
      commcareSubmissionId: state.data.id ?? state.data._id,
      commcareUserId: state.data?.metadata?.userID,
      commcareDeviceId: state.data?.metadata?.deviceID,
      receivedOn: state.data?.received_on,
    },

    // OrgUnit comes from the CHW's CommCare user, mapped 1:1 to a DHIS2
    // facility UID via a lookup table on state. The mapping is supplied
    // by the `anc-mapping` raw_json credential and merged into state at
    // run time (see project.yaml comment).
    orgUnit: state.dhis2Config?.userToOrgUnit?.[state.data?.metadata?.userID],
  };

  if (!visit.orgUnit) {
    throw new Error(
      `No DHIS2 orgUnit mapped for CommCare user ${state.data?.metadata?.userID}`
    );
  }

  console.log(
    `Validated ANC visit for mother=${visit.motherId} on ${visit.visitDate} ` +
      `at orgUnit=${visit.orgUnit}`
  );

  return { ...state, visit };
});
