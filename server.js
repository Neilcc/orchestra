#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { check, defaults, providers, run } from "./engine.js";

const port = Number(process.env.PORT || 4317),
  host = "127.0.0.1:" + port;
const dir = process.env.ORCHESTRA_DIR
  ? fs.realpathSync(process.env.ORCHESTRA_DIR)
  : null;
const home = path.resolve(
  process.env.ORCHESTRA_HOME || path.join(os.homedir(), ".orchestra"),
);
fs.mkdirSync(home, { recursive: true, mode: 0o700 });
if (dir && (fs.realpathSync(home) + "/").startsWith(dir + "/"))
  throw Error("状态目录须位于项目外");
if (
  dir &&
  (!fs.statSync(dir).isDirectory() || dir === "/" || dir.includes(":"))
)
  throw Error("项目路径无效");
const file = path.join(home, "state.json");
const db = fs.existsSync(file)
  ? JSON.parse(fs.readFileSync(file))
  : { config: defaults, threads: [], dir };
if (db.dir !== dir) throw Error("切换项目请使用独立 ORCHESTRA_HOME");
const jobs = new Map();
function save() {
  fs.writeFileSync(file + ".tmp", JSON.stringify(db), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}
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
    id: randomUUID(),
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
          answer: JSON.stringify(
            current.tasks.map((x) => [x.goal, x.result?.slice(-160)]),
          ),
          phase: "进行中快照",
        });
      }
      const next = {
        id: randomUUID(),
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
const assets = {
  "/": ["index.html", "text/html"],
  "/app.js": ["app.js", "text/javascript"],
  "/style.css": ["style.css", "text/css"],
};
http
  .createServer(async (req, res) => {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    );
    res.setHeader("Cache-Control", "no-store");
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== "http://" + host)
    ) {
      res.writeHead(403);
      return res.end();
    }
    try {
      if (req.method === "GET" && Object.hasOwn(assets, req.url)) {
        const [f, type] = assets[req.url];
        res.setHeader("Content-Type", type + "; charset=utf-8");
        return res.end(fs.readFileSync(new URL("./web/" + f, import.meta.url)));
      }
      res.setHeader("Content-Type", "application/json");
      if (req.url !== "/api" || req.headers["x-orchestra"] !== "1")
        throw Error("请求无效");
      let selected;
      if (req.method === "POST") {
        let s = "";
        req.setEncoding("utf8");
        for await (const part of req) {
          s += part;
          if (s.length > 100000) throw Error("请求过大");
        }
        selected = action(JSON.parse(s));
        save();
      }
      res.end(
        JSON.stringify({
          ...db,
          selected,
          busy: jobs.get(false)?.id,
          sideBusy: jobs.get(true)?.id,
          ready: Object.fromEntries(
            Object.entries(providers).map(([k, [url, key]]) => [
              k,
              !!url && !!process.env[key],
            ]),
          ),
        }),
      );
    } catch (e) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: e.message }));
    }
  })
  .listen(port, "127.0.0.1", () => console.log("Orchestra · http://" + host));
