import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { defaults, providers, route, run, check } from "./engine.js";
const step = { kind: "code", level: 4, goal: "write", accept: "works" };
test("capability gate then cost, domain, fallback and overrides", () => {
  const c = structuredClone(defaults);
  assert.equal(route(c, step).id, "doubao-code");
  assert.equal(route(c, { ...step, kind: "terminal" }).id, c.planner);
  c.models[1].swe = 65;
  assert.equal(route(c, step).id, c.models[1].id);
  c.models[1].enabled = false;
  assert.equal(route(c, step).id, "doubao-code");
  assert.throws(() => check({ ...c, budget: 0 }));
  assert.throws(() => route(c, { ...step, level: 6 }));
});
test("Pi streaming, tool round trip, sticky revision, budget, cancellation", async (t) => {
  const requests = [];
  const replies = [
    JSON.stringify([step]),
    "tool",
    "first",
    '{"fix":0,"feedback":"repair"}',
    "revised",
    '{"fix":null,"answer":"done"}',
  ];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const b = JSON.parse(body);
    requests.push(b);
    const content = replies.shift() || JSON.stringify([step]);
    const tool = content === "tool";
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const delta = tool
      ? {
          tool_calls: [
            {
              index: 0,
              id: "call_example",
              type: "function",
              function: {
                name: "terminal",
                arguments: '{"command":"node -v"}',
              },
            },
          ],
        }
      : { content };
    const send = (d, finish_reason = null) =>
      res.write(
        "data: " +
          JSON.stringify({
            id: "chatcmpl-test",
            model: b.model,
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta: d, finish_reason }],
            ...(finish_reason
              ? {
                  usage: {
                    prompt_tokens: 1000,
                    completion_tokens: 20,
                    total_tokens: 1020,
                  },
                }
              : {}),
          }) +
          "\n\n",
      );
    send({ role: "assistant", ...delta });
    send({}, tool ? "tool_calls" : "stop");
    res.end("data: [DONE]\n\n");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => server.close());
  providers.gateway = [
    "http://127.0.0.1:" + server.address().port + "/v1",
    "MOCK_KEY",
    "chat",
  ];
  process.env.MOCK_KEY = "mock";
  const c = structuredClone(defaults);
  c.demo = false;
  c.models.forEach((m) => (m.provider = "gateway"));
  c.models.push({
    ...c.models[2],
    id: "missing-key",
    cost: 0,
    provider: "ark",
  });
  delete process.env.ARK_API_KEY;
  const r = { id: "a", prompt: "go" };
  const exec = (signal = new AbortController().signal) =>
    run(r, c, [], signal, process.cwd(), () => {});
  await exec();
  assert.equal(r.answer, "done");
  assert.equal(r.total, 6120);
  assert.equal(requests[1].model, "doubao-code");
  assert.equal(requests[4].model, requests[1].model);
  assert.deepEqual(
    requests[4].messages.slice(0, requests[1].messages.length),
    requests[1].messages,
  );
  assert.match(JSON.stringify(requests[4].messages), /first/);
  assert.match(r.tasks[0].log[0].result, /exit 0\nv22/);
  c.budget = 1000;
  await assert.rejects(exec(), /上限/);
  assert.equal(requests.length, 7);
  await assert.rejects(exec(AbortSignal.abort()), /abort/i);
});

test("workspace write, isolated read-only review and network", async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { shell } = await import("./engine.js");
  const work = mkdtempSync(tmpdir() + "/orchestra-");
  try {
    const output = await shell(
      work,
      'echo verified > result && test ! -e /sys/class/net/eth0 && test -z "$OPENAI_API_KEY"',
    );
    assert.match(output, /^exit 0/);
    assert.match(
      await shell(work, "echo bad > result", undefined, true),
      /^exit [1-9]/,
    );
    assert.equal(readFileSync(work + "/result", "utf8"), "verified\n");
  } finally {
    rmSync(work, { recursive: true });
  }
});
