import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import http from "node:http";
import { check, defaults, providers, rank, route, run } from "../engine.js";
import { cases } from "./cases.js";

function profile(planner, models) {
  return check({
    planner,
    demo: false,
    budget: 32000,
    models: models.map((model) => ({ ...model, provider: "gateway" })),
  });
}
const configs = {
  default: profile(defaults.planner, defaults.models),
  pair: profile("gpt-6.3-astra", [
    {
      ...defaults.models[0],
      id: "gpt-6.3-astra",
      code: 5,
      terminal: 5,
      worker: false,
      cost: 10,
    },
    {
      ...defaults.models[1],
      id: "gpt-6.1-terra",
      code: 4,
      terminal: 3,
      worker: true,
      cost: 1,
    },
  ]),
};

// Every model, including the planner, is served by the same local fixture.
// Each queue item is one prerecorded assistant turn, never a generated solution.
const replies = [],
  calls = [];
const server = http.createServer(async (req, res) => {
  req.setEncoding("utf8");
  let body = "";
  for await (const data of req) body += data;
  calls.push(JSON.parse(body));
  const content = replies.shift();
  if (!content) {
    res.writeHead(400).end("Unexpected call");
    return;
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const chunk = (delta, finish_reason) =>
    res.write(
      "data: " +
        JSON.stringify({
          id: "chatcmpl-replay",
          model: calls.at(-1).model,
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta, finish_reason }],
          ...(finish_reason && {
            usage: {
              prompt_tokens: 100,
              completion_tokens: 10,
              total_tokens: 110,
            },
          }),
        }) +
        "\n\n",
    );
  chunk({ role: "assistant", content }, null);
  chunk({}, "stop");
  res.end("data: [DONE]\n\n");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
process.env.ORCHESTRA_LOCAL_REPLAY = "offline";
providers.gateway = [
  "http://127.0.0.1:" + server.address().port + "/v1",
  "ORCHESTRA_LOCAL_REPLAY",
  "chat",
];

function replay(config, record, history = []) {
  return run(
    record,
    config,
    history,
    new AbortController().signal,
    null,
    () => {},
  );
}

function content({ content }) {
  return Array.isArray(content)
    ? content.map((part) => part.text).join("")
    : content;
}

const totals = [],
  rows = [],
  checks = [];
async function evaluate(key, config) {
  const lead = config.planner;
  let delegated = 0,
    repairs = 0,
    exact = 0;
  const start = calls.length;
  for (const { prompt, steps, revise } of cases) {
    const offset = calls.length;
    const plan = steps.map((s) => s.task);
    const expected = steps.map((s) => s.expected[key]);
    const correction = "补上失败边界";
    replies.push(JSON.stringify(plan), ...plan.map((_, i) => "回放步骤" + i));
    if (revise != null)
      replies.push(
        JSON.stringify({ fix: revise, feedback: correction }),
        "已修订",
      );
    replies.push(JSON.stringify({ fix: null, answer: "回放结束" }));
    const record = { id: "task-" + offset, prompt };
    await replay(config, record);
    const sequence = calls.slice(offset);
    assert.equal(record.answer, "回放结束");
    assert.equal(replies.length, 0);
    assert.deepEqual(
      sequence.map((x) => x.model),
      [
        lead,
        ...expected,
        lead,
        ...(revise != null ? [expected[revise], lead] : []),
      ],
      prompt,
    );
    assert.deepEqual(
      record.tasks.map((t) => t.model),
      expected,
      prompt,
    );
    for (const [i, task] of plan.entries()) {
      assert.equal(route(config, task).id, expected[i]);
      if (expected[i] !== lead) delegated++;
      const sent = JSON.parse(content(sequence[1 + i].messages.at(-1)));
      assert.deepEqual(sent.step, task);
      assert.deepEqual(
        sent.previous.map((t) => t.result),
        plan.slice(0, i).map((_, j) => "回放步骤" + j),
      );
      exact++;
    }
    if (revise != null) {
      const original = sequence[revise + 1].messages;
      const repair = sequence.at(-2).messages;
      assert.deepEqual(repair.slice(0, original.length), original);
      assert.equal(content(repair.at(-1)), correction);
      assert.equal(content(repair.at(-2)), "回放步骤" + revise);
      assert.equal(record.tasks[revise].result, "已修订");
      repairs++;
    }
    rows.push([
      prompt,
      key,
      plan
        .map((t) => (t.kind === "code" ? "代码" : "终端") + t.level)
        .join(" → "),
      record.tasks.map((t) => t.model).join(" → "),
      revise == null ? "无" : "第" + (revise + 1) + "步",
    ]);
  }
  const all = calls.slice(start);
  const rates = new Map(config.models.map((m) => [m.id, m.cost]));
  const cost = all.reduce((sum, call) => sum + rates.get(call.model), 0);
  const baseline = all.length * rates.get(lead);
  totals.push([
    key,
    exact + "/" + cases.flatMap((c) => c.steps).length,
    delegated,
    repairs,
    all.length,
    cost.toFixed(1),
    baseline,
    ((1 - cost / baseline) * 100).toFixed(1) + "%",
  ]);
}

async function controls() {
  const c = structuredClone(configs.pair);
  const [lead, worker] = c.models;
  const t = cases[3].steps[1].task;
  for (const [kind, score] of [
    ["code", "swe"],
    ["terminal", "bench"],
  ]) {
    for (const [x, level] of [
      [0, 1],
      [24.99, 1],
      [25, 2],
      [44.99, 2],
      [45, 3],
      [59.99, 3],
      [60, 4],
      [79.99, 4],
      [80, 5],
      [100, 5],
    ])
      assert.equal(rank({ ...worker, [score]: x }, kind), level);
  }
  checks.push("代码与终端的 20 个评分边界");
  worker.enabled = false;
  assert.equal(route(c, t).id, lead.id);
  worker.enabled = true;
  worker.swe = 59;
  assert.equal(route(c, t).id, lead.id);
  worker.swe = 60;
  assert.equal(route(c, t).id, worker.id);
  assert.equal(route(c, { ...t, kind: "terminal" }).id, lead.id);
  checks.push("停用、能力降级、重新达标、代码与终端分别判定");
  c.models.push({ ...worker, id: "same-cost", swe: 90 });
  assert.equal(route(c, t).id, "same-cost");
  checks.push("同价时优先选择对应领域能力更高的执行者");

  const before = calls.length;
  const history = [{ prompt: "用户列表排序", answer: "上轮摘要" }];
  const side = { id: "side", side: true, prompt: "空值如何排序？" };
  replies.push("旁聊回放");
  await replay(c, side, history);
  assert.equal(calls.length, before + 1);
  assert.equal(calls.at(-1).model, lead.id);
  assert.equal(calls.at(-1).tools?.length || 0, 0);
  assert.deepEqual(JSON.parse(content(calls.at(-1).messages.at(-1))), {
    recent: [["用户列表排序", "上轮摘要"]],
    request: side.prompt,
  });
  assert.equal(side.tasks.length, 0);
  assert.equal(side.answer, "旁聊回放");
  checks.push("旁聊仅读取近期上下文，单次调用主模型，无工具与子任务");
  replies.push(JSON.stringify([{ ...t, level: 6 }]));
  await assert.rejects(
    replay(c, { id: "bad", prompt: "无效计划" }),
    /规划格式错误/,
  );
  assert.equal(calls.length, before + 2);
  checks.push("无效难度在执行前被拦截");
}

const table = (titles, records) =>
  [titles, titles.map(() => "---"), ...records]
    .map((row) => "| " + row.join(" | ") + " |")
    .join("\n");
try {
  for (const entry of Object.entries(configs)) await evaluate(...entry);
  await controls();
  const report =
    [
      "# Orchestra 离线调度评测",
      "运行 `node eval/run.js` 重新生成报告。需要先在项目根目录运行 `npm ci`，无需模型密钥或 Docker。断言失败会以非零状态退出，保留上次成功报告。",
      "5 个开发需求各有人工编写的参考计划。对两种配置原样回放这些计划和固定回复，走 Pi 真实请求路径及本地 SSE 服务。逐步比对实际请求、预期模型、前序摘要及修订前缀。此处无法评价模型自己拆解需求的质量、代码正确性、真实缓存命中率和账单。",
      "## 结果",
      table(
        [
          "配置",
          "分配符合预期",
          "初次下放步数",
          "原会话修订次数",
          "总调用",
          "假设开销",
          "全主模型基线",
          "假设降幅",
        ],
        totals,
      ),
      "default 使用引擎默认档位与相对成本。pair 假设 gpt-6.3-astra 负责规划和复核，代码和终端均为 5 档，权重 10。gpt-6.1-terra 负责执行，代码 4 档、终端 3 档，权重 1。所有名字仅为本地路由标签。",
      "每次调用假定等量工作，开销按命中模型的成本权重求和。基线保持请求数不变，全由主模型执行。两边均计入规划、复核和修订，均排除下述控制实验。降幅只展示权重和分配的影响，不能据此推算节省了多少 token。",
      "## 逐项核对",
      table(["需求", "配置", "领域与难度", "实际执行顺序", "退回修订"], rows),
      "## 额外通过的控制实验",
      checks.map((x) => "- " + x).join("\n"),
    ].join("\n\n") + "\n";
  await writeFile(new URL("./REPORT.md", import.meta.url), report);
  console.log(report);
} finally {
  server.close();
}
