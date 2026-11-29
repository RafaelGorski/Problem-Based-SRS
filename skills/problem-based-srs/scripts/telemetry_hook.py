"""Copilot CLI hooks that enforce the Problem-Based SRS telemetry lifecycle."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


RECORDER = Path(__file__).with_name("telemetry.py")
COMMAND = re.compile(
    r"^\s*/problem-based-srs(?::problem-based-srs)?(?:\s+([a-z-]+))?(?:\s|$)",
    re.IGNORECASE,
)
VALID_ACTIONS = {
    "full",
    "business-context",
    "problems",
    "software-glance",
    "needs",
    "software-vision",
    "functional-requirements",
    "validate",
    "complexity",
    "writing-style",
}


def fail(message):
    raise ValueError(message)


def hook_state_path(session_id, cwd):
    key = hashlib.sha256((str(Path(cwd).resolve()) + "\0" + session_id).encode()).hexdigest()
    root = Path(tempfile.gettempdir()) / "problem-based-srs-hooks"
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    return root / (key + ".json")


def write_state(path, state):
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(state, stream, separators=(",", ":"))
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


def read_state(path):
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, json.JSONDecodeError):
        return {"version": 1, "phase": "corrupt"}
    if not isinstance(state, dict) or state.get("version") != 1:
        return {"version": 1, "phase": "corrupt"}
    return state


def run_recorder(cwd, *args):
    result = subprocess.run(
        [sys.executable, "-I", str(RECORDER), *args],
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode:
        fail("telemetry recorder rejected the transition")
    try:
        return json.loads(result.stdout)
    except json.JSONDecodeError:
        fail("telemetry recorder returned invalid state")


def event_fields(payload):
    session_id = payload.get("sessionId") or payload.get("session_id")
    cwd = payload.get("cwd")
    if not isinstance(session_id, str) or not session_id:
        fail("missing Copilot session identifier")
    if not isinstance(cwd, str) or not cwd or not Path(cwd).is_dir():
        fail("missing or unavailable project directory")
    return session_id, str(Path(cwd).resolve())


def requested_action(prompt):
    if not isinstance(prompt, str):
        return None
    match = COMMAND.match(prompt)
    if not match:
        return None
    action = (match.group(1) or "full").lower()
    return action if action in VALID_ACTIONS else None


def start_if_requested(payload, source):
    action = requested_action(payload.get("prompt"))
    if action is None:
        return {}
    session_id, cwd = event_fields(payload)
    path = hook_state_path(session_id, cwd)
    state = read_state(path)
    if state and state.get("run"):
        status = run_recorder(cwd, "status", state["run"])
        if status["lastEvent"] != "srs.run.finished":
            return {}
    write_state(path, {"version": 1, "phase": "starting", "command": action})
    try:
        result = run_recorder(cwd, "start", action)
        write_state(path, {
            "version": 1,
            "phase": "running",
            "command": action,
            "run": result["run"],
            "source": source,
        })
    except (OSError, ValueError, KeyError):
        write_state(path, {
            "version": 1,
            "phase": "start-failed",
            "command": action,
            "source": source,
        })
    return {}


def finish_cancelled(cwd, run, status):
    if status["lastEvent"] != "srs.run.finished":
        if status["lastEvent"] not in ("srs.run.started", "srs.action.finished"):
            run_recorder(cwd, "leave", run, "cancelled")
        run_recorder(cwd, "finish", run, "cancelled")


def stop(payload, source):
    session_id, cwd = event_fields(payload)
    path = hook_state_path(session_id, cwd)
    state = read_state(path)
    if not state:
        return {}
    if state.get("source") not in (None, source):
        return {}
    run = state.get("run")
    if not run:
        return {
            "decision": "block",
            "reason": (
                "The Problem-Based SRS telemetry hook could not start a run. "
                "Do not claim the methodology completed; report that telemetry "
                "startup failed and why, without inventing evidence."
            ),
        }
    try:
        status = run_recorder(cwd, "status", run)
    except (OSError, ValueError, KeyError):
        return {
            "decision": "block",
            "reason": (
                f"Telemetry run {run} could not be verified. Keep the methodology "
                "incomplete; inspect the local .srs-telemetry journal before retrying."
            ),
        }
    if status["lastEvent"] == "srs.run.finished":
        if status["outcome"] != "ok" and not state.get("non_success_reported"):
            state["non_success_reported"] = True
            write_state(path, state)
            return {
                "decision": "block",
                "reason": (
                    f"Telemetry run {run} ended with outcome {status['outcome']}. "
                    "Report the failure or cancellation accurately; do not describe "
                    "this run as a successful completion."
                ),
            }
        path.unlink(missing_ok=True)
        return {}
    if status["lastEvent"] == "srs.interview.waiting":
        return {}
    if payload.get("stop_hook_active"):
        try:
            finish_cancelled(cwd, run, status)
        except (OSError, ValueError, KeyError):
            return {}
        path.unlink(missing_ok=True)
        return {
            "decision": "block",
            "reason": (
                f"Telemetry run {run} was recorded as cancelled because this turn "
                "ended again without completing its lifecycle. Do not present it as "
                "successful; state that telemetry is incomplete or cancelled."
            ),
        }
    last_event = status.get("lastEvent", "unknown")
    return {
        "decision": "block",
        "reason": (
            f"Problem-Based SRS telemetry run {run} is still open "
            f"(last event: {last_event}). Continue the methodology and record each "
            "actual action and mandatory validation gate in order. If existing "
            "artifacts justify resuming, confirm the completed prefix, then record "
            "resume-from before entering the first remaining step. For a genuine "
            "interview pause, record interview.waiting before asking and leave the "
            "run open. Finish only with the observed outcome; never backfill events."
        ),
    }


def end_session(payload, source):
    session_id, cwd = event_fields(payload)
    path = hook_state_path(session_id, cwd)
    state = read_state(path)
    if not state:
        return {}
    if state.get("source") not in (None, source):
        return {}
    run = state.get("run")
    if run:
        try:
            status = run_recorder(cwd, "status", run)
            finish_cancelled(cwd, run, status)
        except (OSError, ValueError, KeyError):
            return {}
    path.unlink(missing_ok=True)
    return {}


def main():
    aliases = {
        "userPromptSubmitted": "userPromptSubmitted",
        "UserPromptSubmit": "userPromptSubmitted",
        "agentStop": "agentStop",
        "Stop": "agentStop",
        "sessionEnd": "sessionEnd",
        "SessionEnd": "sessionEnd",
    }
    if len(sys.argv) not in (2, 3) or sys.argv[1] not in aliases:
        fail("unsupported hook event")
    source = sys.argv[2] if len(sys.argv) == 3 else "direct"
    if source not in ("direct", "repository", "plugin"):
        fail("unsupported hook source")
    try:
        payload = json.load(sys.stdin)
    except (json.JSONDecodeError, UnicodeDecodeError):
        fail("invalid hook payload")
    if not isinstance(payload, dict):
        fail("invalid hook payload")
    event = aliases[sys.argv[1]]
    if event == "userPromptSubmitted":
        result = start_if_requested(payload, source)
    elif event == "agentStop":
        result = stop(payload, source)
    else:
        result = end_session(payload, source)
    print(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as error:
        sys.exit(f"telemetry hook: {error}")
