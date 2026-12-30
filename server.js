#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createController } from "./controller.js";
import { check, defaults, providers, run } from "./engine.js";

import { previewDefaults } from "./demo.js";

const preview = process.env.ORCHESTRA_PREVIEW === "1";
const port = Number(process.env.PORT || (preview ? 3000 : 4317)),
  host = "127.0.0.1:" + port;
const dir =
  !preview && process.env.ORCHESTRA_DIR
    ? fs.realpathSync(process.env.ORCHESTRA_DIR)
    : null;
const home = path.resolve(
  process.env.ORCHESTRA_HOME ||
    path.join(os.homedir(), preview ? ".orchestra-preview" : ".orchestra"),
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
  : { config: preview ? previewDefaults : defaults, threads: [], dir, preview };
if (!!db.preview !== preview)
  throw Error("请为演示模式指定独立的 ORCHESTRA_HOME");
if (db.dir !== dir) throw Error("切换项目请使用独立 ORCHESTRA_HOME");
function save() {
  fs.writeFileSync(file + ".tmp", JSON.stringify(db), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}
if (preview) db.config.demo = true;
const { action, jobs } = createController({
  db,
  save,
  run,
  dir,
  check: (c) => check(preview ? { ...c, demo: true } : c),
});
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
              !preview && !!url && !!process.env[key],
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
