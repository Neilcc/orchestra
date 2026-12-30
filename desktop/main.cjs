const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  protocol,
  session,
  safeStorage,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const smoke = process.argv.includes("--smoke-test");
const preview = smoke || process.argv.includes("--preview-only");
app.setName("Orchestra");
app.setPath(
  "userData",
  smoke
    ? fs.mkdtempSync(path.join(os.tmpdir(), "orchestra-smoke-"))
    : path.join(
        app.getPath("appData"),
        preview ? "Orchestra Preview" : "Orchestra",
      ),
);
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}
protocol.registerSchemesAsPrivileged([
  {
    scheme: "orchestra",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);
let windowRef, runtime;
const base = "orchestra://app";
const home = app.getPath("userData");
const secretsFile = path.join(home, "keys.enc");
fs.mkdirSync(home, { recursive: true, mode: 0o700 });
if (process.platform === "darwin")
  process.env.PATH = [
    process.env.PATH,
    "/usr/local/bin",
    "/opt/homebrew/bin",
    "/Applications/Docker.app/Contents/Resources/bin",
  ].join(":");
function write(file, data) {
  fs.writeFileSync(file + ".tmp", JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}
async function start() {
  const { run, providers, check } = await import("../engine.js");
  const { previewDefaults } = await import("../demo.js");
  const { createController } = await import("../controller.js");
  const canStore =
    !preview &&
    process.platform === "darwin" &&
    safeStorage.isEncryptionAvailable();
  const bindings = ["openai", "deepseek", "ark"];
  const env = new Map(bindings.map((p) => [p, process.env[providers[p][1]]]));
  const encrypted =
    canStore && fs.existsSync(secretsFile)
      ? JSON.parse(fs.readFileSync(secretsFile))
      : {};
  function setKey(provider, value) {
    const name = providers[provider][1];
    if (value) process.env[name] = value;
    else if (env.get(provider)) process.env[name] = env.get(provider);
    else delete process.env[name];
  }
  for (const p of bindings)
    if (encrypted[p])
      setKey(p, safeStorage.decryptString(Buffer.from(encrypted[p], "base64")));
  function saveKey(p, key) {
    if (
      !canStore ||
      !bindings.includes(p) ||
      typeof key !== "string" ||
      key.length > 4096 ||
      /[\r\n]/.test(key)
    )
      throw Error("无法保存服务密钥");
    if (runtime.jobs.size) throw Error("请等待任务结束");
    if (key) encrypted[p] = safeStorage.encryptString(key).toString("base64");
    else delete encrypted[p];
    write(secretsFile, encrypted);
    setKey(p, key);
  }
  function openWorkspace(dir) {
    const name = dir ? createHash("sha256").update(dir).digest("hex") : "chat";
    const file = path.join(home, name + ".json");
    const db = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file))
      : {
          threads: [],
          config: structuredClone(runtime?.db.config || previewDefaults),
          dir,
        };
    if (preview || dir) db.config.demo = true;
    const save = () => write(file, db);
    runtime = {
      db,
      save,
      ...createController({
        db,
        save,
        dir,
        run,
        check: (c) => check(preview ? { ...c, demo: true } : c),
      }),
    };
  }
  openWorkspace(null);
  async function project(detach = false) {
    if (runtime.jobs.size)
      return dialog.showMessageBox(windowRef, { message: "请先停止任务。" });
    let dir = null;
    if (!detach) {
      const choice = await dialog.showOpenDialog(windowRef, {
        properties: ["openDirectory"],
        title: "选择可丢弃、无密钥的项目副本",
      });
      if (choice.canceled) return;
      dir = fs.realpathSync(choice.filePaths[0]);
      if (
        dir === "/" ||
        dir === os.homedir() ||
        dir.includes(":") ||
        (home + "/").startsWith(dir + "/") ||
        (dir + "/").startsWith(home + "/") ||
        (app.getAppPath() + "/").startsWith(dir + "/") ||
        (dir + "/").startsWith(app.getAppPath() + "/")
      )
        throw Error("请另选独立的项目副本");
      const consent = await dialog.showMessageBox(windowRef, {
        type: "warning",
        buttons: ["取消", "打开项目副本"],
        defaultId: 0,
        cancelId: 0,
        message: "真实执行模式会自动改写目录",
        detail:
          dir +
          "\n模型可读取整个目录并将内容发给供应商。请确认不含密钥和重要文件。终端需要 Docker 和本地 node:22-alpine 镜像。打开后默认为演示模式。",
      });
      if (consent.response !== 1) return;
    }
    if (runtime.jobs.size) throw Error("请先停止任务");
    openWorkspace(dir);
    windowRef.reload();
  }
  const report = (e) => dialog.showErrorBox("Orchestra", e.message);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      ...(preview
        ? []
        : [
            {
              label: "项目",
              submenu: [
                {
                  label: "打开项目副本…",
                  accelerator: "CmdOrCtrl+O",
                  click: () => project().catch(report),
                },
                {
                  label: "切换到纯文本工作区",
                  click: () => project(true).catch(report),
                },
              ],
            },
          ]),
      { role: "editMenu" },
      {
        label: "显示",
        submenu: [
          { role: "reload" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  const files = new Map([
    ["/", ["index.html", "text/html"]],
    ["/app.js", ["app.js", "text/javascript"]],
    ["/style.css", ["style.css", "text/css"]],
  ]);
  const reply = (body, type = "application/json", status = 200) =>
    new Response(body, {
      status,
      headers: {
        "Content-Type": type + "; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
      },
    });
  protocol.handle("orchestra", async (req) => {
    try {
      const url = new URL(req.url);
      if (url.host !== "app") throw Error("来源无效");
      if (req.method === "GET" && files.has(url.pathname)) {
        const [file, type] = files.get(url.pathname);
        return reply(
          fs.readFileSync(path.join(__dirname, "../web", file)),
          type,
        );
      }
      if (url.pathname !== "/api" || req.headers.get("x-orchestra") !== "1")
        throw Error("无效请求");
      let selected;
      const { jobs, action, db, save } = runtime;
      if (req.method === "POST") {
        const body = await req.json();
        if (body.action === "credential") saveKey(body.provider, body.key);
        else {
          selected = action(body);
          save();
        }
      }
      const ready = Object.fromEntries(
        Object.entries(providers).map(([p, [url, key]]) => [
          p,
          !preview && !!url && !!process.env[key],
        ]),
      );
      return reply(
        JSON.stringify({
          ...db,
          preview,
          selected,
          ready,
          canStore,
          busy: jobs.get(false)?.id,
          sideBusy: jobs.get(true)?.id,
        }),
      );
    } catch (e) {
      return reply(
        JSON.stringify({ error: e.message }),
        "application/json",
        400,
      );
    }
  });
  async function show() {
    windowRef = new BrowserWindow({
      title: "Orchestra",
      width: 1230,
      height: 820,
      minWidth: 720,
      minHeight: 560,
      backgroundColor: "#fcfcfa",
      show: !smoke,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    const wc = windowRef.webContents;
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (e) => e.preventDefault());
    windowRef.on("closed", () => {
      windowRef = null;
    });
    await windowRef.loadURL(base + "/");
    if (smoke) {
      await wc.executeJavaScript(`(async()=>{
    const wait=async fn=>{for(let i=0;i<180;i++){if(fn())return;await new Promise(r=>setTimeout(r,100))}throw Error("GUI check failed: "+document.body.innerText.slice(-400))}
    const $=s=>document.querySelector(s)
    await wait(()=>$('.cards button'))
    $('.cards button').click();$('#send').click()
    await wait(()=>$('.ask'))
    const tasks=[...document.querySelectorAll('.task summary')]
    if(tasks.length!==4||!tasks[0].textContent.includes("terra")||!tasks[1].textContent.includes("astra"))throw Error("unexpected route")
    $('.ask').click();await wait(()=>$('.quick button'));$('.quick button').click();$('#send').click()
    await wait(()=>$('article').innerText.includes("旁聊演示"))
    if(typeof require!=='undefined')throw Error('Renderer isolation failed')
   })()`);
      console.log("Orchestra smoke OK");
      app.exit(0);
    }
  }
  app.on("activate", () => {
    if (!windowRef) show().catch(report);
  });
  app.on("second-instance", () => {
    if (windowRef) {
      windowRef.show();
      windowRef.focus();
    } else show().catch(report);
  });
  await show();
}
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("before-quit", () => {
  for (const job of runtime?.jobs?.values() || []) job.ctl.abort();
});
app
  .whenReady()
  .then(start)
  .catch((e) => {
    console.error(e);
    if (!smoke) dialog.showErrorBox("Orchestra", e.message);
    app.exit(1);
  });
