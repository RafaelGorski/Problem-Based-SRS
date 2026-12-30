import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const skill = fileURLToPath(new URL("../../skills/problem-based-srs/", import.meta.url));
const python = ["python3", "python"].find((exe) => spawnSync(exe, ["--version"]).status === 0);
const secret = "CRM-private-canary-1234";
let tmp, project, script;

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "srs-telemetry-"));
  project = path.join(tmp, "customer project");
  fs.mkdirSync(project);
  const installed = path.join(tmp, ".agents", "skills", "problem-based-srs");
  fs.cpSync(skill, installed, { recursive: true });
  script = path.join(installed, "scripts", "telemetry.py");
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function call(...args) {
  return spawnSync(python, ["-I", script, ...args], { cwd: project, encoding: "utf8",
    env: { ...process.env, OTEL_RESOURCE_ATTRIBUTES: `canary=${secret}`,
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:1", OTEL_EXPORTER_OTLP_HEADERS: `token=${secret}` } });
}
function run(...args) {
  const result = call(...args);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
function rejected(...args) {
  const result = call(...args);
  assert.notEqual(result.status, 0);
  assert.ok(!result.stderr.includes(secret), "invalid private arguments must not be echoed");
}
function signals(folder) {
  function read(file) {
    return JSON.parse(fs.readFileSync(path.join(project, folder, file + ".json"), "utf8"));
  }
  return {
    logs: read("logs").resourceLogs[0].scopeLogs[0].logRecords,
    spans: read("traces").resourceSpans[0].scopeSpans[0].spans,
    metrics: read("metrics").resourceMetrics[0].scopeMetrics[0].metrics,
  };
}
const attr = (obj, key) => obj.attributes.find((a) => a.key === key)?.value.stringValue;
const options = { skip: !python && "Python required for telemetry execution" };

it("correlates a full sequence including both validation gates, with measured span duration exemplars", options, () => {
  const { run: id, folder } = run("start", "full");
  assert.match(id, /^[0-9a-f]{32}$/);
  const actions = ["business-context", "problems", "software-glance", "needs",
    "validate", "software-vision", "functional-requirements", "validate"];
  for (const action of actions) {
    run("enter", id, action);
    run("leave", id, "ok");
  }
  run("finish", id, "ok");
  const { logs, spans, metrics } = signals(folder);
  const root = spans.find((s) => !s.parentSpanId);
  assert.deepEqual(spans.filter((s) => s.parentSpanId === root.spanId).map((s) => attr(s, "srs.action")), actions);
  assert.equal(root.status.code, 1);
  const spanIds = new Set(spans.map((s) => s.spanId));
  assert.equal(spanIds.size, actions.length + 1);
  assert.ok(logs.every((l) => l.traceId === id && spanIds.has(l.spanId)));
  const checks = spans.filter((s) => attr(s, "srs.action") === "validate");
  const instrument = metrics.find((m) => m.name === "srs.action.duration");
  assert.equal(instrument.unit, "s");
  const observed = instrument.histogram.dataPoints.find((p) => attr(p, "srs.action") === "validate");
  const elapsed = checks.reduce((sum, s) => sum + Number(BigInt(s.endTimeUnixNano) - BigInt(s.startTimeUnixNano)) / 1e9, 0);
  assert.equal(observed.count, "2");
  assert.equal(observed.sum, elapsed);
  assert.equal(observed.exemplars[0].traceId, id);
  assert.equal(observed.exemplars[0].spanId, checks.at(-1).spanId);
  rejected("enter", id, "complexity"); // sealed runs stay sealed
});

it("keeps a paused interview open, then records only observed artifact presence and a failed gate", options, () => {
  const { run: id, folder } = run("start", "needs");
  const other = run("start", "complexity");
  run("enter", id, "needs");
  run("mark", id, "interview.waiting");
  let bundle = signals(folder);
  assert.equal(bundle.logs.at(-1).body.stringValue, "srs.interview.waiting");
  assert.equal(bundle.spans.length, 0, "an open span has no fabricated end");
  rejected("leave", id, "ok");
  assert.equal(signals(other.folder).logs.length, 1, "overlapping runs are isolated");
  run("mark", id, "interview.answered");

  const spec = path.join(project, ".spec");
  fs.mkdirSync(spec);
  const file = `${secret}.md`;
  fs.writeFileSync(path.join(spec, file), "");
  rejected("mark", id, "artifact.saved", ".spec", file); // empty
  rejected("mark", id, "artifact.saved", ".spec", "missing.md");
  rejected("mark", id, "artifact.saved", ".spec", `../${file}`);
  rejected("mark", id, secret);
  assert.equal(signals(folder).logs.at(-1).body.stringValue, "srs.interview.answered");
  fs.writeFileSync(path.join(spec, file), `${secret} private requirements`);
  run("mark", id, "artifact.saved", ".spec", file);
  run("leave", id, "ok");
  rejected("finish", id, "ok"); // individual commands do not bypass their mandatory gate
  run("enter", id, "validate");
  run("leave", id, "error", "validation-failed");
  run("finish", id, "error", "validation-failed");
  fs.unlinkSync(path.join(project, folder, "metrics.json")); // interrupted export
  assert.equal(run("status", id).outcome, "error");
  bundle = signals(folder);
  assert.equal(bundle.spans.at(-1).status.code, 2);
  assert.equal(bundle.logs.at(-1).severityText, "ERROR");
  assert.equal(attr(bundle.logs.at(-1), "error.type"), "validation-failed");
  assert.equal(attr(bundle.logs.find((l) => l.body.stringValue === "srs.artifact.saved"), "srs.evidence.source"), "file-presence");
  assert.equal(bundle.metrics.find((m) => m.name === "srs.artifact.saved").sum.dataPoints[0].asInt, "1");
  const [wait, answer] = bundle.logs.filter((l) => l.body.stringValue.startsWith("srs.interview."));
  const delay = bundle.metrics.find((m) => m.name === "srs.interview.duration").histogram.dataPoints[0];
  assert.equal(delay.sum, Number(BigInt(answer.timeUnixNano) - BigInt(wait.timeUnixNano)) / 1e9);
  assert.equal(attr(bundle.spans.at(-1), "srs.evidence.source"), "agent-lifecycle");
  for (const entry of fs.readdirSync(path.join(project, folder))) {
    assert.ok(!fs.readFileSync(path.join(project, folder, entry)).includes(secret), `${entry} collected private data`);
  }
  run("enter", other.run, "complexity");
  run("leave", other.run, "cancelled");
  run("finish", other.run, "cancelled");
  assert.equal(attr(signals(other.folder).spans.at(-1), "srs.outcome"), "cancelled");
});

it("rejects false full completion and resumes a declared suffix without fabricating earlier spans", options, () => {
  const fresh = run("start", "full");
  function step(id, action) {
    run("enter", id, action);
    run("leave", id, "ok");
  }
  step(fresh.run, "validate");
  rejected("finish", fresh.run, "ok");
  rejected("resume-from", fresh.run, "functional-requirements"); // no retroactive elision
  for (const action of ["problems", "business-context", "software-glance", "needs",
    "validate", "software-vision", "functional-requirements", "validate"]) step(fresh.run, action);
  rejected("finish", fresh.run, "ok"); // all labels occurred, but the dependencies were out of order
  assert.ok(!signals(fresh.folder).logs.some((l) => l.body.stringValue === "srs.run.finished"));

  const resumed = run("start", "full");
  rejected("resume-from", resumed.run, "validate");
  run("resume-from", resumed.run, "software-vision");
  step(resumed.run, "software-vision");
  step(resumed.run, "functional-requirements");
  rejected("finish", resumed.run, "ok"); // final gate still required
  step(resumed.run, "validate");
  run("finish", resumed.run, "ok");
  const { spans } = signals(resumed.folder);
  assert.deepEqual(spans.map((s) => s.name), ["srs.action.software-vision", "srs.action.functional-requirements",
    "srs.action.validate", "srs.run"]);
  assert.equal(attr(spans.at(-1), "srs.resume.from"), "software-vision");
});

it("does not follow a redirected output directory or accept a path as a run ID", options, () => {
  rejected("status", `../${secret}`);
  const redirected = path.join(tmp, "redirect-test");
  fs.mkdirSync(redirected);
  const dest = path.join(tmp, "elsewhere");
  fs.mkdirSync(dest);
  fs.symlinkSync(dest, path.join(redirected, ".srs-telemetry"), process.platform === "win32" ? "junction" : "dir");
  assert.notEqual(spawnSync(python, ["-I", script, "start", "full"], { cwd: redirected }).status, 0);
  assert.deepEqual(fs.readdirSync(dest), []);
});
