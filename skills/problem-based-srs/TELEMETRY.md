# Recording a methodology invocation

The harness executing `SKILL.md` drives this lifecycle. In Copilot CLI, the repository hook
or installed-plugin hook starts a run automatically when `/problem-based-srs` is submitted.
At the end of a turn, its stop hook checks the journal and blocks completion until the run is
terminal or the last event is a recorded interview wait. If another turn still stops without
recording progress, the hook marks the run cancelled and asks the model not to report success.
On session end, unfinished runs are marked cancelled where the journal is available.

Hooks also keep a short-lived local state file under the operating system's temporary
directory, keyed by a one-way hash of the Copilot session and project path. It contains only
the run ID and lifecycle state, not prompts, interview answers, artifact paths or contents.
The state file is removed after a terminal run or normal session end.

This is enforcement for **trusted, hook-enabled Copilot CLI sessions** using the repository
hook or the packaged plugin. Repository hooks are not loaded in untrusted folders; hook
settings or enterprise policy may disable or restrict them. A killed process, unavailable
Python/storage, unsupported skill host, or hook timeout can still leave an open run; an open
run is unknown/incomplete, never a verified success. Direct skill copies without the plugin
or repository hooks remain best-effort. The hook starts and gates lifecycle evidence; it does
not prove semantic quality, actual artifact authorship, or correctness of agent-reported
validation.

No separate demo command, daemon,
API key, collector or Mountain installation is needed. Use a **local project directory** as the
working directory on every call, even if the spec lives in a custom folder or the skill was
installed elsewhere. Resolve [scripts/telemetry.py](scripts/telemetry.py) **beside the loaded
SKILL.md**, not relative to the project. Use `python3 -I` or `python -I` (Python 3.8+).

## Agent protocol

In the commands below `REC` means `python -I "<absolute path to scripts/telemetry.py>"`.
Substitute actual enum values and the returned run ID; never pass free text, the prompt,
answers, artifact contents, an exception message or a secret as a recorder argument.
Execute transitions sequentially, at the work boundary, and check each exit status.

1. **Start once before discovery:** the Copilot hook provides the run ID at its first
   completion gate. Use that run; do not start a second one. Without hooks, use
   `REC start full` for bare or explicit `full`; for an individual command use
   `REC start ACTION` (e.g. `REC start problems`). Save stdout's `run` and `folder`; show
   the folder at the first pause and final handoff.
   For a **new full invocation continuing an existing specification**, confirm the completed
   prefix and its gates using the prior artifacts and the user, then `REC resume-from RUN
   FIRST_REMAINING_STEP` before the first `enter`. Name a generation step, not `validate`.
   The reported checkpoint is not a span or proof of earlier execution. The remaining
   ordered suffix and its gates must still complete. Do not use this to skip work in a
   fresh project or on return from a paused interview in the same run.
2. **Before each action:** `REC enter RUN ACTION`, then read its mandatory reference and
   perform the actual work. Do not start nested runs. For each required Discovery Interview
   round call `REC mark RUN interview.waiting` **before** asking and wait; call
   `REC mark RUN interview.answered` only after a real answer. If and only if the skill's
   existing skip conditions hold, use `REC mark RUN interview.skipped`. A pause is **not**
   completion. Resume the same run and active action; do not generate answers for telemetry.
3. **After each successful spec artifact write**, `REC mark RUN artifact.saved ROOT FILE`
   once, e.g. `REC mark RUN artifact.saved .spec 01-customer-problems.md`. Pass the artifact
   root relative to the project and the Markdown file relative to that root; these two
   path arguments are transient. The recorder checks for a nonempty regular file without
   reading or recording its name or contents. If absent, no save is counted; investigate
   the write and use `leave RUN error write-failed` if unresolved. For artifacts outside
   the local workspace, omit the marker and disclose that presence could not be checked.
   Count actual saves, including indexes, not inferred file counts. `REC leave RUN ok`
   after this action's work is verified. For each mandatory gate after `needs` and
   `functional-requirements`, `REC enter RUN validate`, perform the applicable ZigZag
   checks, then `REC leave RUN ok` only if they pass. This applies to individual commands too.
4. **Finish once**, `REC finish RUN ok`, after completing the requested command and its gates.
   For an actual action/gate failure, `REC leave RUN error REASON`; if it terminates the
   invocation, `REC finish RUN error REASON`. Use only `missing-input`, `read-failed`,
   `write-failed`, `validation-failed`, or `action-failed`. For an explicit cancellation
   `leave` the active action (if any) and `finish` with `cancelled`. Never backfill unseen
   events or mark interrupted work successful.

If local command execution is denied, Python is unavailable, the user requests no recording,
or a recorder call fails, tell the user that evidence is absent or partial and why. Preserve
the normal methodology, especially the mandatory interview; do **not** fabricate JSON,
silently restart the run, download tools, or send evidence anywhere.

## Troubleshooting a run

Open the reported `.srs-telemetry/<run>/` folder in the **consuming project**, not the skill
installation. `REC status RUN` prints the last event and rebuilds snapshots from the local
SQLite journal after an interrupted write. A recorder storage error after a transition may
mean it was already journaled: check `status` before retrying. Each JSON file is a complete
OTLP JSON export request, replaced atomically, not a series to append or re-import on every
refresh. Read them after the recorder call returns; during a refresh they may differ by one
transition.

| File | How to read it |
|---|---|
| `logs.json` | Chronological `logRecords`. The last event distinguishes a wait, a completed step, a failure and a finished invocation. A missing terminal event means unfinished/unknown, not success. |
| `traces.json` | A run span and child action spans share `traceId`; match `spanId` to logs. Only ended spans are exported. An interrupted or waiting action is visible in logs without a fictional end time. |
| `metrics.json` | Per-run cumulative event counters (`srs.run.started`, `srs.action.finished`, `srs.artifact.saved`, interview events, etc.) and wall-time histograms (`srs.run.duration`, `srs.action.duration`, `srs.interview.duration`, seconds). Unanswered waits have no fabricated duration. Labels use bounded categories; exemplars link to spans. |
| `run.sqlite3` | Authoritative local event journal. Keep it with the snapshots for resuming and repairing exports. |

Following Mountain's [agent-harness-metrics skill](https://github.com/RafaelGorski/mountain/blob/807ec432f3baead785d39b6711bff23f8e7161ff/skills/agent-harness-metrics/SKILL.md)
(`skill://agent-harness-metrics/SKILL.md`), use **all terminal runs**, including failed and
cancelled, as the denominator for verified completion. Use **all started runs** for run
disposition, reporting still-open attempts separately. If no runs are terminal the rate
is unavailable, not zero. Inspect interview delays and rounds alongside outcomes.
`srs.evidence.source=file-presence` proves a nonempty artifact existed **at the check**;
it does not prove a new write, authorship, unique file count or quality. Other events,
including `ok` and validation results, are `agent-lifecycle`: **reported outcomes**, not
independently verified successes. Do not count a run with no independent validation as
verified; use an actual test or artifact audit to substantiate that claim. Time
includes interviews and downtime. No provider/host introspection: token counts, costs,
model calls and tool internals are unknown, not zero. No spec contents, filenames, account
identifiers, workspace path or environment dump are stored in the bundle. As with other
shell commands the host may independently keep command history. Nothing is transmitted by the recorder;
OTLP endpoint variables are not used. The output root contains its own `.gitignore`.
Use an access-controlled local workspace (not a synced or shared drive) and remove a run's
folder when no longer needed. There is no automatic expiration.
