// 比較ビルドのPWA経路（設定モーダル→比較ビルドボタン）とlocalStorage永続化のE2E検証：
//   ①localStorage 未設定・URL無しで起動：設定→比較ビルドボタンでパネルが出る（PWAでもURL無しで到達可）
//   ②パネル切替時に localStorage["reversi.variantSelection"] に選択が保存される
//   ③同じオリジンでURL無しで再起動：保存値が起動時に適用される（パネルを?debug=1で開くとその値が入っている）
//   ④URL指定あり×保存値あり：URL指定が優先されるが、localStorage の保存値は書き換えられない
//   ⑤URLを外して再起動：保存値に戻る
// devserver(8765) / check-variants.mjs(8772) と衝突しないポート 8773 / CDP 9233 を使う。
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const HTTP_PORT = 8773;
const CDP_PORT = 9233;
const BASE = `http://localhost:${HTTP_PORT}`;
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".wav": "audio/wav", ".png": "image/png", ".css": "text/css", ".svg": "image/svg+xml",
};
const server = http.createServer(async (req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  if (p === "/") p = "/index.html";
  const fp = join(ROOT, normalize(p).replace(/^(\.\.[/\\])+/, ""));
  try {
    const data = await readFile(fp);
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.setHeader("Content-Type", TYPES[extname(fp)] || "application/octet-stream");
    res.end(data);
  } catch { res.statusCode = 404; res.end("not found"); }
}).listen(HTTP_PORT);

const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`,
  "--no-first-run", `--user-data-dir=/tmp/cdp-reversi-variants-pwa-${Date.now()}`, "--window-size=900,1500",
  `${BASE}/`], { stdio: "ignore" });

async function wsUrl() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://localhost:${CDP_PORT}/json`);
      const l = await r.json();
      const p = l.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (p) return p.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error("no target");
}
function cdp(w) {
  let id = 0; const p = new Map();
  w.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && p.has(m.id)) { p.get(m.id)(m); p.delete(m.id); }
  });
  return (method, params = {}) => new Promise((res) => {
    const i = ++id; p.set(i, res); w.send(JSON.stringify({ id: i, method, params }));
  });
}
const evalIn = async (send, expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) console.log("EXC:", JSON.stringify(r.result.exceptionDetails.exception));
  return r.result?.result?.value;
};

// パネル・selectの現在値・localStorage の保存値・URL を一度に観測
const OBSERVE = `({
  url: location.href,
  panel: !!document.getElementById('variant-panel'),
  select: document.querySelector('#variant-panel select[data-theme="placeSound"]')?.value ?? null,
  stored: localStorage.getItem('reversi.variantSelection'),
})`;

(async () => {
  const results = [];
  const check = (name, ok, detail) => { results.push({ name, ok, detail }); };
  try {
    const w = new WebSocket(await wsUrl());
    await new Promise((r) => w.addEventListener("open", r, { once: true }));
    const send = cdp(w); await send("Runtime.enable"); await send("Page.enable");
    const goto = async (url, wait = 1400) => { await send("Page.navigate", { url }); await sleep(wait); };

    // まず localStorage を掃除して、後続テストの前提を揃える。
    await goto(`${BASE}/`);
    await evalIn(send, `localStorage.clear()`);

    // ① URL無し・保存値無しで起動：歯車→設定→比較ビルドボタンでパネルが出る
    await goto(`${BASE}/`);
    const r1a = await evalIn(send, OBSERVE);
    // 起動直後はパネル無し・保存値無し
    const r1b = await evalIn(send, `(() => {
      document.getElementById('gear-btn').click();
      const opened = document.getElementById('overlay-settings').classList.contains('active');
      document.getElementById('open-variants').click();
      return { opened,
        panel: !!document.getElementById('variant-panel'),
        select: document.querySelector('#variant-panel select[data-theme="placeSound"]')?.value ?? null,
        settingsOpen: document.getElementById('overlay-settings').classList.contains('active'),
      };
    })()`);
    check("① URL無しでパネル無し→設定→比較ビルドボタンでパネル出現＆設定は閉じる",
      r1a.panel === false && r1a.stored === null
      && r1b.opened === true && r1b.panel === true && r1b.select === "current" && r1b.settingsOpen === false,
      { r1a, r1b });

    // ② パネルで切替→localStorage に保存される（正確な JSON も検証）
    const r2 = await evalIn(send, `(() => {
      const s = document.querySelector('#variant-panel select[data-theme="placeSound"]');
      s.value = 'mass'; s.dispatchEvent(new Event('change', { bubbles: true }));
      return { select: s.value, stored: localStorage.getItem('reversi.variantSelection') };
    })()`);
    const r2parsed = r2.stored ? JSON.parse(r2.stored) : null;
    check("② パネル切替が localStorage に保存される（placeSound:mass）",
      r2.select === "mass" && r2parsed?.placeSound === "mass", { r2, parsed: r2parsed });

    // ③ URL無しで再起動：保存値 mass が起動時に適用され、?debug=1 で開くと select=mass になっている
    await goto(`${BASE}/`);
    const r3a = await evalIn(send, `localStorage.getItem('reversi.variantSelection')`);
    await goto(`${BASE}/?debug=1`);
    const r3b = await evalIn(send, OBSERVE);
    check("③ URL無し再起動：保存値が起動時に適用（?debug=1でselect=mass）",
      r3a !== null && r3b.panel === true && r3b.select === "mass", { storedOnPlain: r3a, debugPanel: r3b });

    // ④ URL指定あり×保存値あり：URL指定が勝ち、localStorage は書き換えられない
    await goto(`${BASE}/?variant=placeSound:current&debug=1`);
    const r4 = await evalIn(send, OBSERVE);
    const r4parsed = r4.stored ? JSON.parse(r4.stored) : null;
    check("④ URL指定はパネルに反映、しかし localStorage は保存値のまま",
      r4.panel === true && r4.select === "current" && r4parsed?.placeSound === "mass",
      { r4, parsed: r4parsed });

    // ⑤ URLを外して再起動：保存値 mass に戻る
    await goto(`${BASE}/?debug=1`);
    const r5 = await evalIn(send, OBSERVE);
    check("⑤ URL指定を外して再起動：保存値(mass)に戻る",
      r5.panel === true && r5.select === "mass", r5);

    const cap = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync("/tmp/reversi-variants-pwa.png", Buffer.from(cap.result.data, "base64"));
    console.log(JSON.stringify(results, null, 2));
    console.log("screenshot: /tmp/reversi-variants-pwa.png");
    console.log(results.every((r) => r.ok) ? "ALL PASS" : "FAIL あり");
    w.close();
  } catch (e) { console.error("ERR", e); } finally { chrome.kill(); server.close(); process.exit(0); }
})();
