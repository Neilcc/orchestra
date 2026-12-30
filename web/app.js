const $ = (s) => document.querySelector(s);
const el = (tag, txt, cls) => {
  const e = document.createElement(tag);
  if (txt != null) e.textContent = txt;
  if (cls) e.className = cls;
  return e;
};
function button(text, fn, cls) {
  const b = el("button", text, cls);
  b.onclick = fn;
  return b;
}
let db,
  id = localStorage.thread,
  t,
  draft,
  timer,
  seq = 0;
const drafts = {},
  area = $("textarea"),
  dialog = $("dialog");
async function api(action, extra = {}) {
  const n = ++seq;
  clearTimeout(timer);
  try {
    const res = await fetch("/api", {
      method: action ? "POST" : "GET",
      headers: { "X-Orchestra": "1" },
      body: action ? JSON.stringify({ action, id, ...extra }) : undefined,
    });
    const state = await res.json();
    if (state.error) throw Error(state.error);
    if (n !== seq) return;
    db = state;
    if (!db.threads.length) return api("new");
    if (action === "send") {
      area.value = "";
      drafts[id] = "";
    }
    select(db.selected || id);
    if (action === "configure") dialog.close();
  } catch (e) {
    if (dialog.open) $("output").textContent = e.message;
    else alert(e.message);
  } finally {
    if (n === seq && (db?.busy || db?.sideBusy))
      timer = setTimeout(() => api(), 450);
  }
}
function select(next) {
  t = db.threads.find((x) => x.id === next) || db.threads[0];
  const changed = id !== t.id;
  if (changed) {
    drafts[id] = area.value;
    area.value = drafts[t.id] || "";
  }
  localStorage.thread = id = t.id;
  if (changed) document.body.classList.remove("open");
  sidebar();
  render(changed);
}
function busy(thread) {
  return thread.side ? db.sideBusy : db.busy;
}
function sidebar() {
  const nav = $("nav");
  nav.replaceChildren();
  for (const pin of [true, false]) {
    const list = db.threads
      .filter(
        (x) =>
          !!x.pin === pin &&
          x.title.toLowerCase().includes($("#search").value.toLowerCase()),
      )
      .sort((a, b) => b.time - a.time);
    if (list.length) nav.append(el("label", pin ? "置顶" : "最近对话"));
    for (const x of list)
      nav.append(
        button(
          (busy(x) === x.id
            ? "◉  "
            : x.side
              ? "◌  "
              : x.parent
                ? "⑂  "
                : "▫  ") + x.title,
          () => {
            select(x.id);
            document.body.classList.remove("open");
          },
          x.id === id ? "selected" : "",
        ),
      );
  }
}
function details(title, text) {
  const d = el("details");
  d.append(el("summary", title), el("pre", text));
  return d;
}
function render(changed) {
  const a = $("article"),
    scroll = $("#scroll"),
    bottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 85;
  const open = [...a.querySelectorAll("details")].map((x) => x.open);
  const c = db.config;
  $("#title").textContent = t.title;
  $("#actions").replaceChildren(
    button(t.pin ? "取消置顶" : "置顶", () => api("pin")),
    button("旁聊", () => api("side")),
    button("分叉", () => api("fork")),
    button("改名", () => {
      const title = prompt("对话名称", t.title);
      if (title) api("rename", { title });
    }),
    button("删除", () => {
      if (confirm("删除这段对话？")) api("delete");
    }),
  );
  a.replaceChildren();
  const parent = db.threads.find((x) => x.id === t.parent);
  if (parent)
    a.append(button("↖ 返回 " + parent.title, () => select(parent.id), "back"));
  if (!t.runs.length && !t.side) {
    const hero = el("div", null, "hero");
    const art = el("div", null, "wave");
    for (let i = 0; i < 54; i++)
      art.append(
        el(
          "i",
          "│",
          "h" + Math.round(4 + 3 * Math.sin(i / 5) * Math.cos(i / 9)),
        ),
      );
    hero.append(
      art,
      el("label", "ORCHESTRA   /   WORKSPACE"),
      el("h1", "今天想构建什么？"),
      el("p", "主模型拆解任务，按难度分配执行模型，并复核结果。"),
    );
    const cards = el("div", null, "cards");
    for (const [icon, name, desc] of [
      ["⌘", "理解项目", "梳理项目结构、关键入口和数据流"],
      ["↗", "实现功能", "设计并实现一个功能，先分析需求和边界："],
      ["✓", "排查问题", "复现以下问题，定位根因并补充回归测试："],
    ]) {
      const b = button("", () => {
        area.value = desc;
        area.focus();
      });
      b.append(el("b", icon), el("strong", name), el("small", desc));
      cards.append(b);
    }
    hero.append(cards);
    a.append(hero);
  }
  if (t.side)
    a.append(el("p", "旁聊 · 主模型直接回答，不使用工具，不回写原对话。"));
  t.runs.forEach((r, i) => {
    if (t.side && i < t.inherited) return;
    a.append(el("div", r.prompt, "user"));
    const h = el("div", null, "heading");
    h.append(
      el("b", "✳"),
      el("strong", r.model),
      el("small", (r.demo ? "演示 · " : "") + r.phase),
    );
    if (!r.running)
      h.append(button("从这里分叉", () => api("fork", { index: i })));
    a.append(h);
    for (const x of r.log || []) a.append(details("$ " + x.command, x.result));
    for (const task of r.tasks || []) {
      const d = details(
        (task.result && !task.active ? "✓ " : "○ ") +
          task.goal +
          "  ·  " +
          task.model +
          "  /  L" +
          task.level,
        [
          task.kind,
          task.reason,
          "验收：" + task.accept,
          task.feedback,
          task.result,
        ]
          .filter(Boolean)
          .join("\n"),
      );
      for (const x of task.log) d.append(details("$ " + x.command, x.result));
      a.append(d);
    }
    a.append(el("pre", r.error || r.answer || r.live, r.error ? "error" : ""));
    if (r.answer)
      a.append(
        button(
          "复制结果",
          async (e) => {
            await navigator.clipboard.writeText(r.answer);
            e.target.textContent = "已复制";
          },
          "back",
        ),
      );
    if (!r.demo && r.usage)
      a.append(
        details(
          (r.estimated ? "估算 · " : "") +
            "输入 " +
            r.usage.input +
            "　缓存读取 " +
            r.usage.cache +
            "　输出 " +
            r.usage.output +
            "　共 " +
            r.total +
            " / " +
            r.budget,
          Object.entries(r.byModel || {})
            .map(
              ([name, x]) =>
                name +
                " · " +
                x.calls +
                " 次 · " +
                x.total +
                " tokens · 缓存 " +
                x.cache,
            )
            .join("\n"),
        ),
      );
  });
  if (!changed)
    a.querySelectorAll("details").forEach((x, i) => (x.open = !!open[i]));
  if (changed || bottom) scroll.scrollTop = scroll.scrollHeight;
  $("#model").textContent = "✳  " + c.planner + "  ﹀";
  $("#budget").textContent = c.budget.toLocaleString() + " tokens";
  $("#send").textContent = busy(t) === id ? "■" : "↑";
  $("#send").disabled = !!busy(t) && busy(t) !== id;
  area.required = busy(t) !== id;
  $("#notice").textContent =
    (c.demo
      ? "演示模式 · 不调用模型"
      : db.dir && !t.side
        ? "可写项目 · " + db.dir
        : "纯文本模式") + "　 ·　Enter 发送";
}
function addRow(m) {
  const row = el("div", null, "row");
  const field = (name, type, v) => {
    const label = el("label", name),
      input = el(type === "select" ? "select" : "input");
    if (type === "select")
      for (const k of Object.keys(db.ready)) input.add(new Option(k, k));
    else input.type = type;
    if (["checkbox", "radio"].includes(type)) input.checked = v;
    else input.value = v ?? "";
    label.append(input);
    row.append(label);
    return input;
  };
  const main = field("主模型", "radio", m.id === draft.planner);
  main.name = "lead";
  const enabled = field("启用", "checkbox", m.enabled),
    worker = field("执行", "checkbox", m.worker);
  const model = field("模型 ID", "text", m.id),
    provider = field("服务", "select", m.provider);
  const nums = ["code", "terminal", "cost", "swe", "bench"].map((k, i) =>
    field(["代码", "终端", "相对成本", "SWE %", "TB %"][i], "number", m[k]),
  );
  const source = field("评测来源 / 版本", "text", m.source);
  row.append(button("移除", () => row.remove()));
  row.read = () => {
    if (main.checked) draft.planner = model.value;
    const [code, terminal, cost, swe, bench] = nums.map((x) =>
      x.value === "" ? null : Number(x.value),
    );
    return {
      id: model.value,
      provider: provider.value,
      worker: worker.checked,
      enabled: enabled.checked,
      code,
      terminal,
      cost,
      swe,
      bench,
      source: source.value,
    };
  };
  $("#models").append(row);
}
$("#settings").onclick = $("#model").onclick = () => {
  draft = structuredClone(db.config);
  $("#demo").checked = draft.demo;
  $("#limit").value = draft.budget;
  $("#models").replaceChildren();
  draft.models.forEach(addRow);
  $("#keys").textContent = Object.entries(db.ready)
    .map(([k, v]) => k + (v ? " 已配置" : " 未配置"))
    .join("　");
  $("output").textContent = "";
  dialog.showModal();
};
$("#save").onclick = () => {
  draft.planner = "";
  draft.models = [...$("#models").children].map((row) => row.read());
  draft.demo = $("#demo").checked;
  draft.budget = Number($("#limit").value);
  api("configure", { config: draft });
};
$("#add").onclick = () =>
  addRow({
    id: "",
    provider: "gateway",
    enabled: true,
    worker: true,
    code: 3,
    terminal: 3,
    cost: 1,
  });
$("#close").onclick = () => dialog.close();
$("#search").oninput = sidebar;
$("#new").onclick = () => api("new");
$("main").addEventListener("click", (e) => {
  if (e.target.id !== "menu") document.body.classList.remove("open");
});
$("#menu").onclick = () => document.body.classList.toggle("open");
$("form").onsubmit = (e) => {
  e.preventDefault();
  if (busy(t) === id) api("stop");
  else if (!busy(t) && area.value.trim()) api("send", { prompt: area.value });
};
area.onkeydown = (e) => {
  if (!e.isComposing && e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    if (!busy(t)) $("form").requestSubmit();
  }
};
document.onkeydown = (e) => {
  if (!dialog.open && e.altKey && e.key === "n") api("new");
};
api();
