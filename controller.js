function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

// The Node server and offline preview share the same thread state machine.
export function createController({ db, save, run, dir, check }) {
  const jobs = new Map();
  for (const t of db.threads)
    for (const r of t.runs)
      if (r.running) {
        r.running = false;
        r.phase = "已中断";
      }
  save();
  function start(t, prompt) {
    if (jobs.has(!!t.side)) throw Error("已有任务在运行");
    if (!prompt?.trim() || prompt.length > 12000)
      throw Error("输入需在 1–12000 字符内");
    const c = structuredClone(db.config);
    const r = {
      id: newId(),
      prompt,
      side: t.side,
      demo: c.demo,
      model: c.planner,
      budget: c.budget,
      running: true,
      live: "",
      time: Date.now(),
    };
    const history = t.runs.slice();
    if (!t.runs.length && !t.parent) t.title = prompt.slice(0, 36);
    t.runs.push(r);
    t.time = r.time;
    const ctl = new AbortController();
    jobs.set(!!t.side, { ctl, id: t.id });
    let timer;
    run(r, c, history, ctl.signal, dir, () => {
      timer ??= setTimeout(() => {
        timer = null;
        save();
      }, 500);
    })
      .then(() => (r.phase = "已完成"))
      .catch((e) => {
        r.phase = ctl.signal.aborted ? "已停止" : "失败";
        r.error = ctl.signal.aborted ? "" : String(e.message).slice(0, 600);
      })
      .finally(() => {
        clearTimeout(timer);
        jobs.delete(!!t.side);
        r.running = false;
        r.live = "";
        save();
      });
  }
  function action(b) {
    const t = db.threads.find((x) => x.id === b.id);
    switch (b.action) {
      case "configure":
        db.config = check(b.config);
        break;
      case "new":
      case "fork":
      case "side": {
        const parent = b.action === "new" ? null : t;
        const runs = parent
          ? parent.runs
              .slice(0, b.index == null ? undefined : b.index + 1)
              .filter((r) => !r.running)
          : [];
        if (parent && b.action === "side" && parent.runs.at(-1)?.running) {
          const current = parent.runs.at(-1);
          runs.push({
            prompt: current.prompt,
            model: current.model,
            demo: current.demo,
            tasks: current.tasks,
            answer: JSON.stringify(
              current.tasks.map((x) => [x.goal, x.result?.slice(-160)]),
            ),
            phase: "进行中快照",
          });
        }
        const next = {
          id: newId(),
          parent: parent?.id,
          side: b.action === "side",
          title: parent
            ? (b.action === "side" ? "旁聊 · " : "分支 · ") +
              parent.title.slice(0, 44)
            : "新对话",
          time: Date.now(),
          runs: structuredClone(runs),
          inherited: runs.length,
        };
        db.threads.unshift(next);
        return next.id;
      }
      case "pin":
        t.pin = !t.pin;
        break;
      case "rename":
        if (b.title.trim()) t.title = b.title.trim().slice(0, 72);
        break;
      case "delete":
        if (jobs.get(!!t.side)?.id === t.id) throw Error("请先停止任务");
        db.threads = db.threads.filter((x) => x !== t);
        break;
      case "send":
        start(t, b.prompt);
        break;
      case "stop":
        if (jobs.get(!!t.side)?.id === t.id) jobs.get(!!t.side).ctl.abort();
        break;
      default:
        throw Error("未知操作");
    }
  }
  return { action, jobs };
}
