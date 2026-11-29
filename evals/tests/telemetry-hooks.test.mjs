import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const hook = path.join(repo, "skills/problem-based-srs/scripts/telemetry_hook.py");
const recorder = path.join(repo, "skills/problem-based-srs/scripts/telemetry.py");
const python = ["python3", "python"].find((exe) => spawnSync(exe, ["--version"]).status === 0);
const options = { skip: !python && "Python required for telemetry hook execution" };
let tmp, project, stateRoot;

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "srs-telemetry-hook-"));
  project = path.join(tmp, "customer project");
  stateRoot = path.join(tmp, "temporary state");
  fs.mkdirSync(project);
  fs.mkdirSync(stateRoot);
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function call(event, payload, source = "direct") {
  const result = spawnSync(python, ["-I", hook, event, source], {
    cwd: project,
    encoding: "utf8",
    input: JSON.stringify(payload),
    env: {
      ...process.env,
      TEMP: stateRoot,
      TMP: stateRoot,
      TMPDIR: stateRoot,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function recorderCall(...args) {
  const result = spawnSync(python, ["-I", recorder, ...args], {
    cwd: project,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function stateFile(sessionId) {
  const key = createHash("sha256")
    .update(`${path.resolve(project)}\0${sessionId}`)
    .digest("hex");
  return path.join(stateRoot, "problem-based-srs-hooks", `${key}.json`);
}

function payload(sessionId, extra = {}) {
  return { sessionId, cwd: project, timestamp: Date.now(), ...extra };
}

it("starts from the submitted slash command and blocks unrecorded completion", options, () => {
  const sessionId = "hook-session-full";
  const privatePrompt = "/problem-based-srs full build a CRM from confidential stakeholder notes";
  assert.deepEqual(call("userPromptSubmitted", payload(sessionId, { prompt: privatePrompt })), {});
  const statePath = stateFile(sessionId);
  const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  assert.equal(state.command, "full");
  assert.match(state.run, /^[0-9a-f]{32}$/);
  assert.ok(!fs.readFileSync(statePath, "utf8").includes(privatePrompt));
  assert.ok(!fs.readFileSync(path.join(project, ".srs-telemetry", state.run, "logs.json"), "utf8")
    .includes(privatePrompt));
  const blocked = call("agentStop", payload(sessionId, { stop_hook_active: false }));
  assert.equal(blocked.decision, "block");
  assert.ok(blocked.reason.includes(state.run));

  const actions = [
    "business-context",
    "problems",
    "software-glance",
    "needs",
    "validate",
    "software-vision",
    "functional-requirements",
    "validate",
  ];
  for (const action of actions) {
    recorderCall("enter", state.run, action);
    recorderCall("leave", state.run, "ok");
  }
  assert.equal(call("agentStop", payload(sessionId)).decision, "block",
    "a complete span sequence is not terminal until finish is recorded");
  recorderCall("finish", state.run, "ok");
  assert.deepEqual(call("agentStop", payload(sessionId)), {});
  assert.ok(!fs.existsSync(statePath), "terminal runs release their temporary hook state");
});

it("allows only a recorded interview pause and preserves the run across turns", options, () => {
  const sessionId = "hook-session-interview";
  call("userPromptSubmitted", payload(sessionId, { prompt: "/problem-based-srs problems" }));
  const { run } = JSON.parse(fs.readFileSync(stateFile(sessionId), "utf8"));
  recorderCall("enter", run, "problems");
  recorderCall("mark", run, "interview.waiting");
  assert.deepEqual(call("agentStop", payload(sessionId)), {});
  assert.ok(fs.existsSync(stateFile(sessionId)));

  call("userPromptSubmitted", payload(sessionId, { prompt: "Here is the interview answer." }));
  recorderCall("mark", run, "interview.answered");
  recorderCall("leave", run, "ok");
  recorderCall("finish", run, "ok");
  assert.deepEqual(call("agentStop", payload(sessionId)), {});
});

it("records cancellation rather than allowing repeated unrecorded stops to appear successful", options, () => {
  const sessionId = "hook-session-stalled";
  call("userPromptSubmitted", payload(sessionId, { prompt: "/problem-based-srs problems" }));
  const { run } = JSON.parse(fs.readFileSync(stateFile(sessionId), "utf8"));
  assert.equal(call("agentStop", payload(sessionId)).decision, "block");
  const forced = call("agentStop", payload(sessionId, { stop_hook_active: true }));
  assert.equal(forced.decision, "block");
  assert.ok(forced.reason.includes("cancelled"));
  assert.equal(recorderCall("status", run).outcome, "cancelled");
  assert.deepEqual(call("agentStop", payload(sessionId)), {});
});

it("requires a failed or cancelled outcome to be reported honestly", options, () => {
  const sessionId = "hook-session-error";
  call("userPromptSubmitted", payload(sessionId, { prompt: "/problem-based-srs problems" }));
  const { run } = JSON.parse(fs.readFileSync(stateFile(sessionId), "utf8"));
  recorderCall("enter", run, "problems");
  recorderCall("leave", run, "error", "action-failed");
  recorderCall("finish", run, "error", "action-failed");
  const blocked = call("agentStop", payload(sessionId));
  assert.equal(blocked.decision, "block");
  assert.ok(blocked.reason.includes("outcome error"));
  assert.deepEqual(call("agentStop", payload(sessionId, { stop_hook_active: true })), {});
});

it("closes unfinished runs as cancelled when the Copilot session ends", options, () => {
  const sessionId = "hook-session-exit";
  call("userPromptSubmitted", payload(sessionId, { prompt: "/problem-based-srs problems" }));
  const { run } = JSON.parse(fs.readFileSync(stateFile(sessionId), "utf8"));
  recorderCall("enter", run, "problems");
  assert.deepEqual(call("sessionEnd", payload(sessionId, { reason: "user_exit" })), {});
  assert.equal(recorderCall("status", run).outcome, "cancelled");
  assert.ok(!fs.existsSync(stateFile(sessionId)));
});

it("blocks completion when automatic telemetry startup fails", options, () => {
  const sessionId = "hook-session-start-failure";
  const telemetryRoot = path.join(project, ".srs-telemetry");
  const backup = path.join(project, ".srs-telemetry-test-backup");
  fs.renameSync(telemetryRoot, backup);
  fs.writeFileSync(telemetryRoot, "not a directory");
  try {
    call("userPromptSubmitted", payload(sessionId, { prompt: "/problem-based-srs problems" }));
    const state = JSON.parse(fs.readFileSync(stateFile(sessionId), "utf8"));
    assert.equal(state.phase, "start-failed");
    const blocked = call("agentStop", payload(sessionId));
    assert.equal(blocked.decision, "block");
    assert.ok(blocked.reason.includes("could not start a run"));
    call("sessionEnd", payload(sessionId, { reason: "user_exit" }));
  } finally {
    fs.unlinkSync(telemetryRoot);
    fs.renameSync(backup, telemetryRoot);
  }
});

it("records every action the skill dispatches, so a new action cannot bypass telemetry", options, () => {
  const skill = fs.readFileSync(path.join(repo, "skills/problem-based-srs/SKILL.md"), "utf8");
  const table = skill.split("## Available Actions")[1].split("\n## ")[0];
  const actions = [...table.matchAll(/^\| `([a-z-]+)` \| `\/problem-based-srs/gm)]
    .map((match) => match[1])
    .filter((action) => action !== "full");
  assert.ok(actions.includes("business-context"), "the dispatch table was not parsed");
  for (const action of actions) {
    const sessionId = `hook-session-dispatch-${action}`;
    call("userPromptSubmitted", payload(sessionId, { prompt: `/problem-based-srs ${action}` }));
    assert.ok(fs.existsSync(stateFile(sessionId)), `/problem-based-srs ${action} did not start telemetry`);
    const { run, command } = JSON.parse(fs.readFileSync(stateFile(sessionId), "utf8"));
    assert.equal(command, action);
    recorderCall("enter", run, action);
    recorderCall("leave", run, "cancelled");
    recorderCall("finish", run, "cancelled");
  }
});

it("does not start telemetry for canvas or unrelated prompts and wires supported hook events", options, () => {
  const sessionId = "hook-session-out-of-scope";
  for (const prompt of ["/live", "Please explain /problem-based-srs", "hello"]) {
    call("userPromptSubmitted", payload(sessionId, { prompt }));
  }
  assert.ok(!fs.existsSync(stateFile(sessionId)));

  const repositoryHooks = JSON.parse(fs.readFileSync(
    path.join(repo, ".github/hooks/problem-based-srs-telemetry.json"), "utf8"));
  const pluginHooks = JSON.parse(fs.readFileSync(path.join(repo, "hooks/hooks.json"), "utf8"));
  const copilotHooks = JSON.parse(fs.readFileSync(
    path.join(repo, "com.github.copilot/hooks/hooks.json"), "utf8"));
  const manifest = JSON.parse(fs.readFileSync(path.join(repo, "plugin.json"), "utf8"));
  assert.equal(manifest.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
  assert.equal(manifest.name, "problem-based-srs");
  for (const config of [repositoryHooks, pluginHooks, copilotHooks]) {
    assert.deepEqual(Object.keys(config.hooks).sort(),
      ["SessionEnd", "Stop", "UserPromptSubmit"]);
    for (const entries of Object.values(config.hooks)) {
      assert.equal(entries.length, 1);
      assert.equal(entries[0].timeoutSec, 10);
    }
  }
  call("userPromptSubmitted", payload(sessionId, { prompt: "/problem-based-srs problems" }), "repository");
  const repoRun = JSON.parse(fs.readFileSync(stateFile(sessionId), "utf8")).run;
  assert.deepEqual(
    call("userPromptSubmitted", payload(sessionId, { prompt: "/problem-based-srs problems" }), "plugin"),
    {},
    "repository and installed-plugin hooks do not start duplicate runs",
  );
  assert.equal(JSON.parse(fs.readFileSync(stateFile(sessionId), "utf8")).run, repoRun);
  assert.deepEqual(call("agentStop", payload(sessionId), "plugin"), {},
    "only the first-loaded hook source enforces this session");
  recorderCall("finish", repoRun, "cancelled");
  call("agentStop", payload(sessionId), "repository");
});
