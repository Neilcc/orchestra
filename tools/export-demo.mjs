// Run with node tools/export-demo.mjs. Uses only dependency-free browser modules.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const file = (path) => new URL("../" + path, import.meta.url);
const read = (path) => readFileSync(file(path), "utf8").replace(/\r\n/g, "\n");
const hash = (s) =>
  "'sha256-" + createHash("sha256").update(s).digest("base64") + "'";

// This function is embedded in the output. Inject local equivalents of the two
// browser interfaces used by the web UI, leaving the application code intact.
function offline(boot) {
  const key = "orchestra.preview.v1";
  const db = {
    config: structuredClone(previewDefaults),
    threads: [],
    dir: null,
    preview: true,
    offline: true,
  };
  const storageNote = document.querySelector("#storage-note");
  let persistent = true;
  function temporary() {
    persistent = false;
    storageNote.textContent = "浏览器存储不可用，刷新将丢失本页的更改。";
  }
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved) {
      db.config = check({ ...saved.config, demo: true });
      db.threads = saved.threads;
    }
  } catch {
    temporary();
  }
  function save() {
    if (!persistent) return;
    try {
      localStorage.setItem(key, JSON.stringify(db));
    } catch {
      temporary();
    }
  }
  const selection = {
    get thread() {
      if (persistent) return localStorage.getItem(key + ".thread");
    },
    set thread(id) {
      if (!persistent) return;
      try {
        localStorage.setItem(key + ".thread", id);
      } catch {
        temporary();
      }
    },
  };
  const { action, jobs } = createController({
    db,
    save,
    dir: null,
    check: (c) => check({ ...c, demo: true }),
    run: (r, c, history, signal, _dir, update) =>
      demoRun(r, c, history, signal, update),
  });
  const ready = Object.fromEntries(
    Object.keys(providers).map((k) => [k, false]),
  );
  async function request(url, { body } = {}) {
    if (url !== "/api") throw Error("离线预览不支持外部请求");
    const selected = body && action(JSON.parse(body));
    if (body) save();
    const snapshot = structuredClone({
      ...db,
      selected,
      busy: jobs.get(false)?.id,
      sideBusy: jobs.get(true)?.id,
      ready,
    });
    return { json: async () => snapshot };
  }
  document.querySelector("#demo").disabled = true;
  document.querySelector("#keys").hidden = true;
  boot(request, selection);
}

const css = read("web/style.css");
const script = [
  read("demo.js"),
  read("controller.js"),
  offline.toString(),
  "offline(function (fetch, localStorage) {",
  read("web/app.js"),
  "});",
].join("\n");
if (
  /<\/script/i.test(script) ||
  /^\s*import\s/m.test(script) ||
  /<\/style/i.test(css)
) {
  throw Error("Only standalone scripts and styles may be embedded");
}
const policy = `default-src 'none'; script-src ${hash(script)}; style-src ${hash(css)}; base-uri 'none'; form-action 'none'`;
const html = read("web/index.html")
  .replace(
    /<link rel="stylesheet" href="\/style\.css"\s*\/>/,
    () =>
      `<meta http-equiv="Content-Security-Policy" content="${policy}">\n<style>${css}</style>`,
  )
  .replace(
    /<script type="module" src="\/app\.js"><\/script>/,
    () => `<script type="module">${script}</script>`,
  )
  .replace("Orchestra · 编程工作台", "Orchestra · 离线预览")
  .replace(
    '<div id="notice"></div>',
    '<div id="notice"></div><small id="storage-note"></small>',
  )
  .replace(
    /<p>密钥由服务端环境变量提供。.*?<\/p>/,
    "<p>此预览在浏览器中离线运行。设置与对话仅保存在当前浏览器，不会调用模型或修改项目。</p>",
  );
if (
  !html.includes(script) ||
  !html.includes(css) ||
  !html.includes('id="storage-note"')
) {
  throw Error("Unexpected web template. Check offline placeholders.");
}
mkdirSync(file("dist"), { recursive: true });
const output = file("dist/orchestra-demo.html");
writeFileSync(output, html);
console.log(output.pathname);
