/**
 * Step 4 — On-failure notifier.
 *
 * Reached only via `on_job_failure` edges from the three happy-path steps.
 * Lightning surfaces the throwing step's error via state.errors[<jobName>].
 *
 * What we do:
 *   1. Build a concise, human-readable summary of what failed and why.
 *   2. Post it to a Slack channel via incoming webhook.
 *   3. Append a row to a Google Sheet error log so partner ops can triage
 *      a backlog of failures without scrolling through Lightning runs.
 *
 * The credential `slack-alerts` is an HTTP credential whose endpoint is the
 * Slack incoming-webhook URL. The Sheets call uses a separate HTTP credential
 * already wired into state under state.configuration via Lightning's
 * credentials manager (out of scope to construct here).
 */

fn(state => {
  // Best-effort context extraction. Lightning passes the originating
  // run/workflow info in via state when on_job_failure fires.
  const motherId = state.visit?.motherId ?? state.data?.form?.mother_id ?? 'unknown';
  const submissionId =
    state.visit?.source?.commcareSubmissionId ??
    state.data?.id ??
    state.data?._id ??
    'unknown';

  // state.errors keyed by job name; pull the first one.
  const errEntry = Object.entries(state.errors ?? {})[0] ?? ['unknown', 'no error info'];
  const [failingJob, message] = errEntry;

  state.alert = {
    motherId,
    submissionId,
    failingJob,
    message: typeof message === 'string' ? message : JSON.stringify(message),
    runId: state.configuration?.runId ?? null,
    timestamp: new Date().toISOString(),
  };
  return state;
});

// Slack — credential `slack-alerts` provides the webhook URL as the base.
post('', state => ({
  body: {
    text: [
      `:rotating_light: *ANC sync failure*`,
      `• Mother ID: \`${state.alert.motherId}\``,
      `• CommCare submission: \`${state.alert.submissionId}\``,
      `• Failing step: \`${state.alert.failingJob}\``,
      `• Error: ${state.alert.message}`,
      state.alert.runId ? `• Run: ${state.alert.runId}` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  },
  headers: { 'content-type': 'application/json' },
}));

// Google Sheets append — separate credential, separate base URL.
// Wired in via state.sheetsErrorLog (set from the `sheets-error-log`
// raw_json credential at run start).
post(
  state => state.sheetsErrorLog?.appendUrl,
  state => ({
    body: {
      values: [
        [
          state.alert.timestamp,
          state.alert.submissionId,
          state.alert.motherId,
          state.alert.failingJob,
          state.alert.message,
          state.alert.runId ?? '',
        ],
      ],
    },
    headers: {
      authorization: `Bearer ${state.sheetsErrorLog?.accessToken}`,
      'content-type': 'application/json',
    },
  })
);

fn(state => {
  console.log(
    `Notified Slack + Sheets about failure in ${state.alert.failingJob} ` +
      `for submission ${state.alert.submissionId}`
  );
  return state;
});
