// npm ci --prefix packaging && node packaging/build-mac.mjs [arm64|x64]
// Hashes from the Electron release SHASUMS256.txt and apple-codesign .sha256 file.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPackage, extractFile, getRawHeader } from "@electron/asar";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const runtime = "45.8.3";
const hashes = {
  arm64: "84f1ec67f762bcdefc201c230cbbf289259e9e095ff7327094f6a3c9776a9cb2",
  x64: "f95e531c5e2c6ecc4f867b9b8f3e5d636115e4f4cd55b34acc74ff43e6119a5b",
};
const targets = process.argv.slice(2);
if (!targets.length) targets.push("arm64", "x64");
for (const arch of targets)
  assert(Object.hasOwn(hashes, arch), "Expected arm64 or x64");
const cache = resolve(
  process.env.ORCHESTRA_BUILD_CACHE || join(homedir(), ".cache", "orchestra"),
);
const dist = join(root, "dist");
const temp = mkdtempSync(join(tmpdir(), "orchestra-build-"));
const sha = (data) => createHash("sha256").update(data).digest("hex");
const cmd = (tool, args, cwd = temp) =>
  execFileSync(tool, args, { cwd, stdio: "inherit" });
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
process.umask(0o022);
mkdirSync(cache, { recursive: true });
mkdirSync(dist, { recursive: true });

function download(url, hash) {
  const filename = join(cache, url.split("/").pop());
  const path = existsSync(filename) ? filename : filename + "." + process.pid;
  if (path !== filename)
    cmd("curl", [
      "--fail",
      "--location",
      "--retry",
      "2",
      "--proto",
      "=https",
      "--silent",
      "--show-error",
      "-o",
      path,
      url,
    ]);
  assert.equal(sha(readFileSync(path)), hash, "Checksum mismatch: " + path);
  if (path !== filename) renameSync(path, filename);
  return filename;
}

function signer() {
  if (process.platform === "darwin") {
    return (bundle) => {
      cmd("codesign", ["--force", "--deep", "--sign", "-", bundle]);
      cmd("codesign", [
        "--verify",
        "--deep",
        "--strict",
        "--verbose=2",
        bundle,
      ]);
    };
  }
  assert(
    process.platform === "linux" && process.arch === "x64",
    "Build on macOS or Linux x86_64",
  );
  const source = "apple-codesign-0.29.0-x86_64-unknown-linux-musl";
  const archive = download(
    "https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/" +
      source +
      ".tar.gz",
    "dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002",
  );
  cmd("tar", ["-xzf", archive]);
  const rcodesign = join(temp, source, "rcodesign");
  return (bundle) => {
    cmd(rcodesign, ["sign", "--config-file", "/dev/null", bundle]);
    cmd("python3", [join(root, "packaging/check-adhoc.py"), bundle]);
  };
}

async function prepare() {
  const app = join(temp, "app");
  mkdirSync(app);
  for (const entry of ["package.json", "npm-shrinkwrap.json"])
    cpSync(join(root, entry), join(app, entry));
  // Install exactly the locked runtime graph. Never package the working tree's node_modules.
  cmd(
    "npm",
    [
      "ci",
      "--ignore-scripts",
      "--omit=dev",
      "--no-audit",
      "--no-fund",
      "--prefer-offline",
    ],
    app,
  );
  for (const entry of [
    "desktop",
    "server.js",
    "demo.js",
    "engine.js",
    "controller.js",
    "web",
  ])
    cpSync(join(root, entry), join(app, entry), { recursive: true });
  rmSync(join(app, "npm-shrinkwrap.json"));
  const main = "desktop/main.cjs";
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({
      name: pkg.name,
      productName: "Orchestra",
      type: "module",
      version: pkg.version,
      main,
      dependencies: pkg.dependencies,
    }),
  );
  const archive = join(temp, "app.asar");
  await createPackage(app, archive);
  for (const filename of [
    main,
    "web/index.html",
    "engine.js",
    "node_modules/@earendil-works/pi-agent-core/package.json",
  ]) {
    assert.deepEqual(
      extractFile(archive, filename),
      readFileSync(join(app, filename)),
    );
  }
  return sha(getRawHeader(archive).headerString);
}

function build(arch, integrity, sign) {
  const name = "Orchestra-mac-" + arch + ".zip";
  const stage = join(temp, arch);
  const bundle = join(stage, "Orchestra.app");
  const file = "electron-v" + runtime + "-darwin-" + arch + ".zip";
  const zip = download(
    "https://github.com/electron/electron/releases/download/v" +
      runtime +
      "/" +
      file,
    hashes[arch],
  );
  mkdirSync(stage);
  cmd("unzip", ["-q", zip], stage);
  assert.equal(readFileSync(join(stage, "version"), "utf8").trim(), runtime);
  renameSync(join(stage, "Electron.app"), bundle);
  const resources = join(bundle, "Contents/Resources");
  rmSync(join(resources, "default_app.asar"));
  cpSync(join(temp, "app.asar"), join(resources, "app.asar"));
  cpSync(
    join(root, "packaging/Orchestra.icns"),
    join(resources, "electron.icns"),
  );
  for (const license of ["LICENSE", "LICENSES.chromium.html"])
    renameSync(join(stage, license), join(resources, license));
  cmd("python3", [
    join(root, "packaging/bundle.py"),
    bundle,
    pkg.version,
    integrity,
    arch,
  ]);
  sign(bundle);
  const output = join(dist, name);
  const staging = join(dist, "." + name + "." + process.pid + ".zip");
  cmd("zip", ["-q", "-r", "-y", "-2", staging, "Orchestra.app"], stage);
  cmd("unzip", ["-tq", staging]);
  renameSync(staging, output);
  const digest = sha(readFileSync(output)) + "  " + name + "\n";
  writeFileSync(output + ".sha256", digest);
  process.stdout.write(digest);
}

try {
  const sign = signer();
  const integrity = await prepare();
  for (const arch of targets) build(arch, integrity, sign);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
