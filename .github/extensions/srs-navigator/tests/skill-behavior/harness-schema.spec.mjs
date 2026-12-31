import { test } from "node:test";
import assert from "node:assert/strict";
import { asSchema } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { prepareWorkspace, cleanupWorkspace, makeTools, runTurn } from "./harness.mjs";

test("Zod 4 tool schemas preserve the AI SDK input contract", async () => {
  const { tools } = makeTools(".");
  const required = {
    read: ["path"],
    write: ["path", "contents"],
    list: [],
    run_command: ["command"],
    ask_user: ["questions"],
  };
  for (const [name, tool] of Object.entries(tools)) {
    const schema = await asSchema(tool.inputSchema).jsonSchema;
    assert.equal(schema.type, "object", name);
    assert.deepEqual(schema.required ?? [], required[name], name);
    assert.equal(schema.additionalProperties, false, name);
  }
  const list = await asSchema(tools.list.inputSchema).jsonSchema;
  assert.equal(list.properties.path.default, ".");
  assert.equal(list.properties.path.description, "Workspace-relative directory.");
  assert.deepEqual(tools.list.inputSchema.parse({}), { path: "." });

  const ask = await asSchema(tools.ask_user.inputSchema).jsonSchema;
  assert.equal(ask.properties.questions.minItems, 1);
  assert.equal(ask.properties.questions.maxItems, 4);
  assert.deepEqual(ask.properties.questions.items.required, ["question"]);
  assert.deepEqual(ask.properties.questions.items.properties.options.items.required, ["label"]);

  const schema = tools.ask_user.inputSchema;
  const question = { question: "Which CRM users need access?" };
  assert.equal(schema.safeParse({ questions: [question] }).success, true);
  assert.equal(schema.safeParse({
    questions: [{ ...question, header: "Users", options: [{ label: "Sales" }], multiSelect: true }],
  }).success, true);
  for (const questions of [[], Array(5).fill(question), [{}], [{ ...question, options: [{}] }]]) {
    assert.equal(schema.safeParse({ questions }).success, false);
  }
});

test("oversized interview collections are rejected before parsing their elements", () => {
  const { tools } = makeTools(".");
  const questions = Array(10_000).fill({ question: "Which CRM users need access?" });
  let visited = 0;
  Object.defineProperty(questions, 0, {
    get() {
      visited++;
      return { question: "Which CRM users need access?" };
    },
  });
  assert.equal(tools.ask_user.inputSchema.safeParse({ questions }).success, false);
  assert.equal(visited, 0, "the maximum length must short-circuit collection parsing");
});

test("mocked AI SDK turn applies defaults and traces interview-before-write", async () => {
  const workspace = prepareWorkspace();
  const question = "Which CRM users need access?";
  const call = (id, name, input) => ({
    content: [{ type: "tool-call", toolCallId: id, toolName: name, input: JSON.stringify(input) }],
    finishReason: { unified: "tool-calls", raw: undefined },
    usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
    warnings: [],
  });
  const model = new MockLanguageModelV4({
    doGenerate: [
      call("list-1", "list", {}),
      call("ask-1", "ask_user", { questions: [{ question }] }),
      call("write-1", "write", {
        path: ".spec/01-customer-problems.md",
        contents: "# CP.01: CRM access\nSales staff need access to customer records.",
      }),
      {
        content: [{ type: "text", text: "Saved CP.01." }],
        finishReason: { unified: "stop", raw: undefined },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      },
    ],
  });
  try {
    const result = await runTurn({
      workspace, model, userPrompt: "Identify CRM access problems.", maxSteps: 4,
      simulatedUser: { answer: () => "Sales staff." },
    });
    assert.deepEqual(result.trace.toolCalls.map((call) => call.name), ["list", "ask_user", "write"]);
    assert.deepEqual(result.trace.listPaths, ["."]);
    assert.deepEqual(result.trace.questionAnswers, [{ [question]: "Sales staff." }]);
    assert.deepEqual(result.trace.writePaths, [".spec/01-customer-problems.md"]);
    assert.equal(result.text, "Saved CP.01.");
    const sentTools = model.doGenerateCalls[0].tools;
    assert.deepEqual(sentTools.map((tool) => tool.name).sort(), ["ask_user", "list", "read", "run_command", "write"]);
    assert.equal(sentTools.find((tool) => tool.name === "ask_user").inputSchema.properties.questions.maxItems, 4);
  } finally {
    cleanupWorkspace(workspace);
  }
});
