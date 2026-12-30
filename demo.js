export const defaults = {
  demo: true,
  budget: 32000,
  planner: "gpt-6.2-sol",
  models: [
    ["gpt-6.2-sol", "openai", 5, 5, 10],
    ["deepseek-v4-flash", "deepseek", 3, 2, 1],
    ["doubao-code", "ark", 4, 3, 2],
    ["doubao-turbo", "ark", 2, 2, 0.8],
  ].map(([id, provider, code, terminal, cost], i) => ({
    id,
    provider,
    code,
    terminal,
    cost,
    enabled: true,
    worker: i !== 0,
    swe: null,
    bench: null,
    source: "",
  })),
};
export const providers = {
  openai: true,
  deepseek: true,
  ark: true,
  gateway: true,
};
export function check(c) {
  if (
    typeof c.demo !== "boolean" ||
    !Number.isInteger(c.budget) ||
    c.budget < 1000 ||
    c.budget > 500000
  )
    throw Error("预算范围 1000–500000");
  const ids = new Set();
  for (const m of c.models) {
    if (
      typeof m.id !== "string" ||
      ["constructor", "__proto__", "prototype"].includes(m.id) ||
      !/^[\w.:/-]{1,128}$/.test(m.id) ||
      ids.has(m.id) ||
      !Object.hasOwn(providers, m.provider) ||
      ![m.code, m.terminal].every(
        (x) => Number.isInteger(x) && x >= 1 && x <= 5,
      ) ||
      !Number.isFinite(m.cost) ||
      m.cost < 0 ||
      ![m.swe, m.bench].every(
        (x) => x === null || (Number.isFinite(x) && x >= 0 && x <= 100),
      )
    )
      throw Error("请检查模型 ID、档位、评测和成本");
    ids.add(m.id);
  }
  if (!c.models.some((m) => m.enabled && m.id === c.planner))
    throw Error("请启用主模型");
  return c;
}
export function rank(m, kind) {
  const score = kind === "code" ? m.swe : m.bench;
  return score == null
    ? m[kind]
    : 1 + [25, 45, 60, 80].filter((x) => score >= x).length;
}
export function route(c, t) {
  if (
    !["code", "terminal"].includes(t.kind) ||
    ![1, 2, 3, 4, 5].includes(t.level) ||
    !t.goal?.trim() ||
    !t.accept?.trim()
  )
    throw Error("规划格式错误");
  return (
    c.models
      .filter((m) => m.enabled && m.worker && rank(m, t.kind) >= t.level)
      .sort(
        (a, b) => a.cost - b.cost || rank(b, t.kind) - rank(a, t.kind),
      )[0] || c.models.find((m) => m.id === c.planner)
  );
}

// Relative costs and skill levels are scenario inputs, not benchmark scores.
export const previewDefaults = {
  ...defaults,
  planner: "gpt-6.3-astra",
  models: [
    { ...defaults.models[0], id: "gpt-6.3-astra" },
    {
      ...defaults.models[1],
      id: "gpt-6.1-terra",
      provider: "openai",
      code: 4,
      terminal: 3,
      cost: 1,
    },
  ],
};
function steps(prompt) {
  const topic = prompt.trim().replace(/\s+/g, " ").slice(0, 36);
  const test = [
    "运行回归测试",
    "terminal",
    2,
    "覆盖正常、空输入和异常路径，报告失败用例",
  ];
  if (/部署|迁移|docker|rollback|发布|回滚|deploy/i.test(topic))
    return [
      [
        "梳理依赖与发布前检查",
        "terminal",
        2,
        "列出外部依赖、版本和健康检查方式",
      ],
      [
        "设计灰度切流与回滚策略",
        "terminal",
        5,
        "列出回滚阈值、数据兼容性约束和恢复步骤",
      ],
      ["编写并检查部署配置", "code", 3, "确认配置不包含密钥，服务探针可用"],
      [
        "演练回滚与恢复",
        "terminal",
        3,
        "检查旧版本和数据是否兼容，确认恢复后服务可用",
      ],
    ];
  if (/并发|重复|支付|订单|竞态|幂等|race|锁/.test(topic))
    return [
      ["复现并发请求", "terminal", 2, "构造两个同时到达的请求，记录操作次数"],
      [
        "确定幂等边界和失败恢复策略",
        "code",
        5,
        "覆盖并发、超时重试和写入中断，确保副作用只发生一次",
      ],
      ["实现去重与冲突处理", "code", 4, "复用已有结果，不覆盖已经成功的记录"],
      ["验证并发与重试", "terminal", 3, "同一业务键重复提交只产生一条有效记录"],
    ];
  if (/排查|修复|失败|报错|故障|bug|崩溃/i.test(topic))
    return [
      ["构造最小复现", "terminal", 2, "固定触发输入并记录失败日志"],
      ["定位错误分支并修复", "code", 4, "解释根因，最小化变更并保持原有接口"],
      test,
    ];
  if (/梳理|了解|理解|结构|文档|readme/i.test(topic))
    return [
      ["定位入口与关键模块", "code", 2, "列出启动入口和模块边界"],
      ["整理依赖与数据流", "code", 3, "说明请求路径和主要状态变化"],
    ];
  if (/预算|权重|分配|budget/i.test(topic))
    return [
      ["确认整数与余数规则", "code", 2, "明确非法输入、零预算与平局规则"],
      [
        "实现最大余数分配",
        "code",
        4,
        "用精确整数运算保证总量守恒，平局按输入顺序处理",
      ],
      ["验证精度与边界", "terminal", 3, "覆盖最大安全整数、相同权重和稀疏数组"],
    ];
  return [
    [
      "明确范围与边界",
      "code",
      2,
      "界定「" + topic + "」的输入、预期输出和失败条件",
    ],
    ["实现核心逻辑", "code", 3, "验证主路径，保持原有公开接口兼容"],
    test,
  ];
}
function pause(ms, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}
function sideReply(r, history) {
  const source = history.findLast((x) => x.tasks?.length);
  if (!source) return "旁聊演示 · 请从已拆解的任务进入旁聊，查看分配依据。";
  const tasks = source.tasks;
  const target = tasks.find((t) => t.model === source.model) || tasks[0];
  const index = r.prompt.match(/(?:步骤|第)\s*([1-6一二三四五六])/u)?.[1];
  const task =
    tasks[(Number(index) || "一二三四五六".indexOf(index) + 1) - 1] || target;
  const context = "旁聊演示 · " + source.prompt.slice(0, 46) + "\n";
  if (/风险|测试|验收|验证/.test(r.prompt))
    return context + tasks.map((x, i) => i + 1 + ". " + x.accept).join("\n");
  if (/token|成本|缓存|节约|省钱/i.test(r.prompt))
    return (
      context +
      "共 " +
      tasks.length +
      " 步，" +
      tasks.filter((t) => t.model !== source.model).length +
      " 步由执行模型承担。每一步的修订保留原模型与会话前缀。实际缓存命中和费用需由供应商返回。"
    );
  return (
    context +
    "「" +
    task.goal +
    "」分给 " +
    task.model +
    "。" +
    task.reason +
    "。\n验收条件：" +
    task.accept +
    "。"
  );
}
export async function demoRun(r, c, history, signal, update) {
  r.phase = "规划";
  r.tasks = [];
  r.log = [];
  update();
  if (r.side) {
    r.phase = "旁聊";
    await pause(260, signal);
    r.answer = sideReply(r, history);
    return;
  }
  await pause(520, signal);
  r.tasks = steps(r.prompt).map(([goal, kind, level, accept]) => {
    const t = { goal, kind, level, accept, log: [] };
    const m = route(c, t),
      domain = kind === "code" ? "代码" : "终端";
    const reason =
      domain +
      "要求 L" +
      level +
      "，" +
      (m.worker
        ? "所选模型能力为 L" +
          rank(m, kind) +
          "，在达标模型中相对成本最低（" +
          m.cost +
          "）"
        : "没有达标的执行模型，由主模型接管");
    return { ...t, model: m.id, reason };
  });
  for (const task of r.tasks) {
    r.phase = "执行";
    task.active = true;
    update();
    await pause(760, signal);
    task.result = "模拟完成";
    task.active = false;
  }
  r.phase = "复核";
  update();
  await pause(550, signal);
  const workers = r.tasks.filter((t) => t.model !== c.planner).length;
  r.answer =
    "演示完成 · " +
    workers +
    " 步交给执行模型，" +
    (r.tasks.length - workers) +
    " 步由主模型接管。\n" +
    c.planner +
    " 负责规划与复核。此处仅模拟过程，未调用模型或修改文件。";
}
