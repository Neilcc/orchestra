import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { slug } from "./solutions/slug.mjs";
import { splitBudget } from "./solutions/splitBudget.mjs";
import plan from "./astra-plan.json" with { type: "json" };
import { previewDefaults, route } from "../../demo.js";

test("Astra plans routed to Terra", () => {
  assert.deepEqual(
    plan.map((x) => route(previewDefaults, x).id),
    Array(3).fill("gpt-6.1-terra"),
  );
});
test("Unicode slug • normalization, astral planes, repeated delimiters", () => {
  for (const [input, expected] of [
    [" ＡＢＣ…中文 １２３! ", "abc-中文-123"],
    ["Cafe\u0301", "café"],
    ["--!", ""],
    ["", ""],
    [" Ⅳ—㍍❄", "iv-メートル"],
    ["a__🧩\n_𠮷-0", "a-𠮷-0"],
    ["İX", "i-x"],
    ["٢٢ ___ⅿ", "٢٢-m"],
    ["0", "0"],
  ])
    assert.equal(slug(input), expected);
});
test("Budget • exact integer shares and stable ties", () => {
  const hi = Number.MAX_SAFE_INTEGER;
  for (const [n, w, expected] of [
    [5, [1, 1, 1], [2, 2, 1]],
    [7, [1, 2, 3], [1, 2, 4]],
    [hi, [hi, hi], [4503599627370496, 4503599627370495]],
    [0, [1, 2], [0, 0]],
    [1, [hi - 1, hi], [0, 1]],
    [1, [1, 1, 1], [1, 0, 0]],
  ])
    assert.deepEqual(splitBudget(n, Object.freeze(w)), expected);
});
test("Budget • invalid inputs", () => {
  for (const pair of [
    [-1, [1]],
    [0.5, [1]],
    [2 ** 53, [1]],
    [5, []],
    [5, [1, , 1]],
    [5, [0]],
    [0, [1.5]],
    [2, [NaN]],
    [2, [Infinity]],
    [2, ["1"]],
    [3, null],
  ])
    assert.throws(() => splitBudget(...pair), RangeError);
});
test("Budget • conservation, quota and ordering on 500 deterministic inputs", () => {
  let seed = 394;
  const next = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0);
  for (let n = 0; n < 500; n++) {
    const total = n % 2 ? Number.MAX_SAFE_INTEGER - next() : next() % 131;
    const w = Array.from({ length: (next() % 10) + 1 }, () => next() + 1);
    const sum = w.reduce((a, x) => a + BigInt(x), 0n);
    const got = splitBudget(total, w);
    assert.equal(got.length, w.length);
    assert.equal(
      got.reduce((a, x) => a + BigInt(x), 0n),
      BigInt(total),
    );
    const delta = got.map(
      (x, i) => BigInt(x) * sum - BigInt(w[i]) * BigInt(total),
    );
    for (const x of delta) assert.ok(x > -sum && x < sum);
    for (let i = 0; i < w.length; i++)
      for (let j = 0; j < w.length; j++)
        assert.ok(
          delta[i] - delta[j] < sum || (i < j && delta[i] - delta[j] === sum),
        );
  }
});
const invoke = (input) =>
  spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./solutions/stats.mjs", import.meta.url))],
    { input, encoding: "utf8", timeout: 3000 },
  );
test("CLI • stdin, Unicode, special keys, CRLF and long lines", () => {
  for (const levels of [
    [],
    [
      "__proto__",
      "constructor",
      "info",
      "",
      "info",
      "中文",
      "__proto__",
      "toString",
    ],
    ["x".repeat(80000), "y"],
  ]) {
    const out = invoke(
      levels.map((level) => JSON.stringify({ level })).join("\r\n \n"),
    );
    assert.equal(out.status, 0);
    assert.equal(out.stderr, "");
    assert.match(out.stdout, /^[^\n]+\n$/);
    assert.deepEqual(
      JSON.parse(out.stdout),
      Object.fromEntries(
        levels.map((l) => [l, levels.filter((x) => x === l).length]),
      ),
    );
  }
});
test("CLI • malformed payloads fail on first physical line, no partial output", () => {
  for (const bad of ["{", "null", "{}", "[]", '{"level":3}', "false"]) {
    const out = invoke('{"level":"good"}\n\t\n' + bad + "\n{");
    assert.equal(out.status, 2);
    assert.equal(out.stdout, "");
    assert.match(out.stderr, /\b3\b/);
  }
});
test("CLI • report malformed line without waiting for EOF", async () => {
  const { spawn } = await import("node:child_process");
  const target = process.env.CHECK_BEFORE
    ? "./stats-before.mjs"
    : "./solutions/stats.mjs";
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL(target, import.meta.url))],
    { timeout: 2500 },
  );
  let err = "",
    out = "";
  child.stderr.on("data", (x) => (err += x));
  child.stdout.on("data", (x) => (out += x));
  child.stdin.write("bad\n");
  const [code, signal] = await (
    await import("node:events")
  ).once(child, "close");
  assert.equal(signal, null, "program hung with stdin open");
  assert.equal(code, 2);
  assert.match(err, /\b1\b/);
  assert.equal(out, "");
});

import paymentPlan from "./payment-plan.json" with { type: "json" };
import { createHandler } from "./solutions/payment.mjs";
test("Payment • lead handles concurrency design, worker takes implementation and test", () => {
  assert.deepEqual(
    paymentPlan.map((x) => route(previewDefaults, x).id),
    ["gpt-6.3-astra", ...Array(3).fill("gpt-6.1-terra")],
  );
});
test(
  "Payment • 128 requests share result, conflicts reject, independent keys progress",
  { timeout: 2000 },
  async () => {
    const gate = Promise.withResolvers();
    const calls = [];
    const handle = createHandler((k, v) => {
      calls.push([k, v]);
      return k === "other" ? 42 : gate.promise;
    });
    const batch = Array.from({ length: 128 }, () => handle("__proto__", "p"));
    await assert.rejects(handle("__proto__", "P"), { code: "CONFLICT" });
    assert.equal(await handle("other", ""), 42);
    const result = { ok: true };
    gate.resolve(result);
    for (const value of await Promise.all(batch)) assert.equal(value, result);
    assert.equal(await handle("__proto__", "p"), result);
    await assert.rejects(handle("__proto__", "P"), { code: "CONFLICT" });
    assert.deepEqual(calls, [
      ["__proto__", "p"],
      ["other", ""],
    ]);
  },
);
for (const sync of [true, false])
  test(
    "Payment • " +
      (sync ? "synchronous" : "asynchronous") +
      " failure shared and cleared before retry",
    async () => {
      let n = 0;
      const error = new Error("declined");
      const handle = createHandler(() => {
        if (++n === 1) {
          if (sync) throw error;
          return Promise.reject(error);
        }
        return "ok";
      });
      const first = handle("a", "b"),
        second = handle("a", "b");
      const retry = first.catch((e) => {
        assert.equal(e, error);
        return handle("a", "b");
      });
      await assert.rejects(second, (e) => e === error);
      assert.equal(await retry, "ok");
      assert.equal(await handle("a", "b"), "ok");
      assert.equal(n, 2);
    },
  );
test("Payment • validation, reentrancy and independent handler instances", async () => {
  assert.throws(() => createHandler(null), TypeError);
  let joined,
    n = 0;
  const handle = createHandler((key, data) => {
    if (++n === 1) joined = handle(key, data);
    return n;
  });
  for (const pair of [
    ["", "a"],
    [1, "b"],
    ["a", null],
  ])
    await assert.rejects(handle(...pair), TypeError);
  assert.equal(n, 0);
  assert.equal(await handle("x", ""), 1);
  assert.equal(await joined, 1);
  assert.equal(n, 1);
  assert.equal(await createHandler(() => 2)("x", ""), 2);
});
