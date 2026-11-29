"""Local lifecycle recorder for the Problem-Based SRS skill. See ../TELEMETRY.md."""
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import stat
import sys
import tempfile
import time


ROOT = Path(".srs-telemetry")
STEPS = ("business-context", "problems", "software-glance", "needs", "software-vision", "functional-requirements")
ACTIONS = (*STEPS, "validate", "complexity", "writing-style")
GATED = ("needs", "functional-requirements")
MARKS = ("interview.waiting", "interview.answered", "interview.skipped")
OUTCOMES = ("ok", "error", "cancelled")
REASONS = ("missing-input", "read-failed", "write-failed", "validation-failed", "action-failed")
USAGE = """telemetry.py start full|ACTION
telemetry.py resume-from RUN FIRST_REMAINING_STEP
telemetry.py enter RUN ACTION
telemetry.py mark RUN interview.waiting|interview.answered|interview.skipped
telemetry.py mark RUN artifact.saved ARTIFACT_ROOT FILE_WITHIN_ROOT
telemetry.py leave|finish RUN ok|cancelled|error [ERROR-TYPE]
telemetry.py status RUN"""


class RecorderError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise RecorderError(message)


def attributes(values):
    return [{"key": k, "value": {"stringValue": v}} for k, v in values.items() if v]


def envelope(signal, field, items):
    return {"resource" + signal: [{
        "resource": {"attributes": attributes({"service.name": "problem-based-srs"})},
        "scope" + signal: [{"scope": {"name": "problem-based-srs.skill"}, field: items}],
    }]}


def snapshots(events, trace_id):
    first, last = events[0], events[-1]
    root = first["span"]
    logs, spans, starts, samples = [], [], {}, {}
    resume_from = None
    wait_start = None

    def measure(name, labels, value, duration=False):
        groups = samples.setdefault((name, duration), {})
        values = groups.setdefault(tuple(labels.items()), [])
        values.append((value, row["span"], stamp))

    for row in events:
        event, stamp, span = row["event"], str(row["at"]), row["span"]
        labels = {"srs.command": first["action"]}
        if event == "srs.run.resume_from":
            resume_from = row["action"]
        if resume_from:
            labels["srs.resume.from"] = resume_from
        if span != root:
            labels["srs.action"] = row["action"]
        if row["outcome"]:
            labels["srs.outcome"] = row["outcome"]
        if row["reason"]:
            labels["error.type"] = row["reason"]
        labels["srs.evidence.source"] = "file-presence" if event == "srs.artifact.saved" else "agent-lifecycle"
        attrs = attributes(labels)
        severity = (17, "ERROR") if row["outcome"] == "error" else (9, "INFO")
        logs.append({"timeUnixNano": stamp, "traceId": trace_id, "spanId": span,
                     "severityNumber": severity[0], "severityText": severity[1],
                     "body": {"stringValue": event}, "attributes": attrs})
        if event.endswith(".started"):
            starts[span] = row["at"]
        elif event == "srs.interview.waiting":
            wait_start = row["at"]
        elif event == "srs.interview.answered":
            measure("srs.interview.duration", labels, (row["at"] - wait_start) / 1e9, duration=True)
        elif event.endswith(".finished"):
            duration = (row["at"] - starts[span]) / 1e9
            completed = {"traceId": trace_id, "spanId": span, "kind": 1,
                         "name": "srs.run" if span == root else "srs.action." + row["action"],
                         "startTimeUnixNano": str(starts[span]), "endTimeUnixNano": stamp,
                         "attributes": attrs, "status": {"code": {"ok": 1, "error": 2, "cancelled": 0}[row["outcome"]]}}
            if span != root:
                completed["parentSpanId"] = root
            spans.append(completed)
            measure(event.replace(".finished", ".duration"), labels, duration, duration=True)
        measure(event, labels, 1)

    metrics = []
    for (name, duration), groups in samples.items():
        points = []
        for labels, values in groups.items():
            value, span, stamp = values[-1]
            value_key = "asDouble" if duration else "asInt"
            exemplar = {value_key: value if duration else str(value),
                        "timeUnixNano": stamp, "traceId": trace_id, "spanId": span}
            point = {"attributes": attributes(dict(labels)), "startTimeUnixNano": str(first["at"]),
                     "timeUnixNano": str(last["at"]), "exemplars": [exemplar]}
            if duration:
                observations = [v for v, _, _ in values]
                point.update(count=str(len(values)), sum=sum(observations),
                             min=min(observations), max=max(observations))
            else:
                point["asInt"] = str(len(values))
            points.append(point)
        data = {"aggregationTemporality": 2, "dataPoints": points}
        if not duration:
            data["isMonotonic"] = True
        metrics.append({"name": name, "unit": "s" if duration else "1",
                        "histogram" if duration else "sum": data})
    return {"logs.json": envelope("Logs", "logRecords", logs),
            "traces.json": envelope("Spans", "spans", spans),
            "metrics.json": envelope("Metrics", "metrics", metrics)}


def check_completion(rows, command):
    steps = STEPS if command == "full" else (command,)
    for row in rows:
        if row["event"] == "srs.run.resume_from":
            steps = STEPS[STEPS.index(row["action"]):]
    required = [a for step in steps for a in ((step, "validate") if step in GATED else (step,))]
    cursor, failures = 0, set()
    for row in rows:
        if row["event"] != "srs.action.finished":
            continue
        action, ok = row["action"], row["outcome"] == "ok"
        if ok:
            failures.discard(action)
        else:
            failures.add(action)
        # Revisiting a generation step invalidates its downstream work. Ad hoc
        # validations are observable but only satisfy a gate at its actual position.
        if action in required and action != "validate":
            cursor = min(cursor, required.index(action))
        if required[cursor:cursor + 1] == [action] and ok:
            cursor += 1
    require(not failures, "unresolved failed or cancelled action")
    require(cursor == len(required), "requested steps or mandatory gates not completed in order")


def transition(rows, verb, args):
    first, last = rows[0], rows[-1]
    require(last["event"] != "srs.run.finished", "run already closed")
    root, command = first["span"], first["action"]
    active = last["span"] != root and last["event"] != "srs.action.finished"
    if verb == "resume-from":
        require(command == "full" and len(rows) == 1, "declare a resume point only before the first full-run action")
        return "srs.run.resume_from", args[0], root, "", ""
    if verb == "enter":
        require(not active, "leave the active action before entering another")
        action = args[0]
        require(command == "full" or command == action or (action == "validate" and command in GATED),
                "action does not belong to this invocation")
        return "srs.action.started", action, secrets.token_hex(8), "", ""
    if verb == "mark":
        require(active, "no active action to mark")
        waiting = last["event"] == "srs.interview.waiting"
        require(waiting == (args[0] == "interview.answered"),
                "interview.answered must follow a wait before other progress")
        if args[0] == "artifact.saved":
            check_artifact(args[1], args[2])
        return "srs." + args[0], last["action"], last["span"], "", ""
    outcome = args[0]
    reason = args[1] if len(args) == 2 else ("action-failed" if outcome == "error" else "")
    if verb == "leave":
        require(active, "no active action to leave")
        require(outcome != "ok" or last["event"] != "srs.interview.waiting",
                "cannot complete an action while waiting for the interview")
        return "srs.action.finished", last["action"], last["span"], outcome, reason
    require(not active, "leave the active action before finishing the run")
    if outcome == "ok":
        require(last["event"] == "srs.action.finished" and last["outcome"] == "ok",
                "a successful run requires a completed action")
        check_completion(rows, command)
    return "srs.run.finished", command, root, outcome, reason


def atomic_json(path, value):
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(value, f, indent=2, allow_nan=False)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


def plain_path(path, is_dir=False):
    info = path.lstat()
    linked = getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    kind_ok = stat.S_ISDIR(info.st_mode) if is_dir else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
    require(not linked and kind_ok, "expected a plain directory or file, not a link or special file")
    return info


def check_artifact(root, file):
    root, file = Path(root), Path(file)
    require(not root.anchor and not file.anchor and ".." not in (*root.parts, *file.parts)
            and file.suffix.lower() == ".md", "expected a relative Markdown file inside a workspace artifact root")
    target = root / file
    try:
        for parent in reversed(target.parents):
            plain_path(parent, is_dir=True)
        info = plain_path(target)
    except FileNotFoundError:
        raise RecorderError("artifact not found; no save recorded") from None
    require(info.st_size > 0, "artifact empty; no save recorded")


def record(argv):
    require(len(argv) >= 2, USAGE)
    verb, key, *args = argv
    new = verb == "start"
    if new:
        require(not args and key in ("full", *ACTIONS), USAGE)
        trace_id = secrets.token_hex(16)
        ROOT.mkdir(mode=0o700, exist_ok=True)
    else:
        require(re.fullmatch("[0-9a-f]{32}", key), "expected a 32-character run ID")
        trace_id = key
        require((verb == "status" and not args)
                or (verb == "resume-from" and len(args) == 1 and args[0] in STEPS[1:])
                or (verb == "enter" and len(args) == 1 and args[0] in ACTIONS)
                or (verb == "mark" and len(args) == 1 and args[0] in MARKS)
                or (verb == "mark" and len(args) == 3 and args[0] == "artifact.saved")
                or (verb in ("leave", "finish") and
                    ((len(args) == 1 and args[0] in OUTCOMES) or
                     (len(args) == 2 and args[0] == "error" and args[1] in REASONS))), USAGE)
    plain_path(ROOT, is_dir=True)
    folder = ROOT / trace_id
    db_file = folder / "run.sqlite3"
    if new:
        try:
            with (ROOT / ".gitignore").open("x", encoding="ascii") as f:
                f.write("*\n")
        except FileExistsError:
            pass
        folder.mkdir(mode=0o700)
        db_file.touch(mode=0o600, exist_ok=False)
    plain_path(folder, is_dir=True)
    plain_path(db_file)
    db = sqlite3.connect(db_file)
    db.row_factory = sqlite3.Row
    try:
        def events():
            return db.execute("SELECT * FROM events ORDER BY rowid").fetchall()
        db.execute("BEGIN IMMEDIATE")
        if new:
            db.execute("CREATE TABLE events (at INTEGER, event TEXT, action TEXT, span TEXT, outcome TEXT, reason TEXT)")
            entry = "srs.run.started", key, secrets.token_hex(8), "", ""
            floor = 0
        elif verb != "status":
            rows = events()
            require(rows, "run journal is empty")
            entry = transition(rows, verb, args)
            floor = rows[-1]["at"]
        if verb != "status":
            db.execute("INSERT INTO events VALUES (?,?,?,?,?,?)", (max(floor, time.time_ns()), *entry))
            db.commit()
            # The journal survives a failed export. Serialize exporters and project the
            # latest committed state; `status` can rebuild all three views after a crash.
            db.execute("BEGIN IMMEDIATE")
        rows = events()
        require(rows, "run journal is empty")
        for filename, payload in snapshots(rows, trace_id).items():
            atomic_json(folder / filename, payload)
        db.commit()
    finally:
        db.close()
    last = rows[-1]
    return {"run": trace_id, "folder": folder.as_posix(), "lastEvent": last["event"],
            "action": last["action"], "outcome": last["outcome"] or None}


if __name__ == "__main__":
    try:
        print(json.dumps(record(sys.argv[1:])))
    except RecorderError as exc:
        sys.exit(f"telemetry: {exc}")
    except (OSError, sqlite3.Error) as exc:
        sys.exit(f"telemetry: local storage unavailable ({type(exc).__name__}); check the project directory and write access")
