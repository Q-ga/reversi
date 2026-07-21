// 比較ビルド基盤のE2E検証（issue #2。ダミーテーマ demo は #6 で実テーマ placeSound に交代済み）：
//   ①フラグ無しでは切替パネルがDOMに存在しない
//   ②URLパラメータ ?variant=placeSound:mass でバリアント直接指定できる（パネルのselectに反映）
//   ③不正ID（?variant=placeSound:zzz）は既定値へフォールバック
//   ④?debug=1 でのみパネルが表示される
//   ⑤パネル切替はライブ適用：リロードせずURLだけ replaceState で同期される
//   ⑥対局の途中で切り替えても対局がリセットされない：対局中にパネルで着石音・石・タイミングを
//     切り替え→ページ再読込なし（マーカー生存）・対局画面のまま・次の着手で新しい音が鳴る・
//     タイミング現在値が差し替わる・ページエラーなし
//   ※各案ごとの網羅的な発音検証は check-place-sound.mjs 等の専用スクリプトが担う。
// devserver(8765固定)とは別に、ポート8772の内蔵静的サーバを使う（他エージェントと衝突回避）。
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const HTTP_PORT = 8772;
const CDP_PORT = 9231;
const BASE = `http://localhost:${HTTP_PORT}`;
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 内蔵静的サーバ（devserver.mjs と同じ no-store 方式）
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
  "--no-first-run", `--user-data-dir=/tmp/cdp-reversi-variants-${Date.now()}`, "--window-size=900,1500",
  `${BASE}/`], { stdio: "ignore" });

async function wsUrl() {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`http://localhost:${CDP_PORT}/json`); const l = await r.json();
    const p = l.find((t) => t.type === "page" && t.webSocketDebuggerUrl); if (p) return p.webSocketDebuggerUrl; } catch {} await sleep(200); }
  throw new Error("no target");
}
function cdp(w) { let id = 0; const p = new Map();
  w.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && p.has(m.id)) { p.get(m.id)(m); p.delete(m.id); } });
  return (method, params = {}) => new Promise((res) => { const i = ++id; p.set(i, res); w.send(JSON.stringify({ id: i, method, params })); }); }
const evalIn = async (send, expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) console.log("EXC:", JSON.stringify(r.result.exceptionDetails.exception));
  return r.result?.result?.value;
};

// 現在ページのパネル有無・着石音テーマのselect値（と選択肢数）・URLを観測する共通式
const OBSERVE = `({
  url: location.href,
  panel: !!document.getElementById('variant-panel'),
  select: document.querySelector('#variant-panel select[data-theme="placeSound"]')?.value ?? null,
  options: document.querySelectorAll('#variant-panel select[data-theme="placeSound"] option').length,
})`;

(async () => {
  const results = [];
  const check = (name, ok, detail) => { results.push({ name, ok, detail }); };
  try {
    const w = new WebSocket(await wsUrl());
    await new Promise((r) => w.addEventListener("open", r, { once: true }));
    const send = cdp(w); await send("Runtime.enable"); await send("Page.enable");
    const goto = async (url, wait = 1400) => { await send("Page.navigate", { url }); await sleep(wait); };

    // ① フラグ無し：パネル不在（デバッグUIは本番に一切出ない）
    await sleep(1600);
    const r1 = await evalIn(send, OBSERVE);
    check("① フラグ無しでパネル不在", r1.panel === false, r1);

    // ② URL直接指定：?variant=placeSound:mass（パネルのselect初期値に反映される）
    await goto(`${BASE}/?variant=placeSound:mass&debug=1`);
    const r2 = await evalIn(send, OBSERVE);
    check("② ?variant=placeSound:mass で案massが適用", r2.panel === true && r2.select === "mass", r2);

    // ③ 不正ID：既定値（current）へフォールバック
    await goto(`${BASE}/?variant=placeSound:zzz&debug=1`);
    const r3 = await evalIn(send, OBSERVE);
    check("③ 不正IDは既定値currentへフォールバック", r3.select === "current", r3);

    // ④ ?debug=1：パネル表示・selectは既定値current・選択肢は3案以上（現状含む5案）
    await goto(`${BASE}/?debug=1`);
    const r4 = await evalIn(send, OBSERVE);
    check("④ ?debug=1 でパネル表示＆select=current＆5案", r4.panel === true && r4.select === "current" && r4.options === 5, r4);

    // ⑤ パネル切替はライブ適用：リロードせず（マーカー生存）URLだけ replaceState で同期される
    await evalIn(send, `(()=>{ window.__marker = 1;
      const s=document.querySelector('#variant-panel select[data-theme="placeSound"]');
      s.value='mass'; s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
    await sleep(400);
    const r5 = await evalIn(send, `({ ...${OBSERVE}, marker: window.__marker ?? null })`);
    check("⑤ パネル切替がライブ適用（リロード無し＆URL同期＆debug=1維持）",
      r5.panel === true && r5.select === "mass" && r5.marker === 1
      && r5.url.includes("variant=placeSound%3Amass") && r5.url.includes("debug=1"), r5);

    // ⑥ 対局の途中で切り替えても対局がリセットされない。
    //    slow=1 で window.__view を公開させ、check-place-sound.mjs と同じ座標投影で盤をクリックする。
    //    発音フックはナビゲーション前に仕込む（AudioBufferSourceNode.start のバッファ長で音を同定。
    //    着石音の長さ：current=420ms／mass=550ms——gen-audio.mjs の識別子コメント参照）。
    // ⑤のパネル切替で localStorage にバリアント選択が保存されているので、⑥の「初手は current で
    // 鳴る」前提を揃えるため保存値をクリアする（PWA用の永続化＝check-variants-pwa.mjs で検証）。
    await evalIn(send, `localStorage.removeItem('reversi.variantSelection')`);
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.__sndLog = [];
      window.__err = []; addEventListener('error', (e) => window.__err.push(String(e.message || e.error)));
      const orig = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...a) {
        window.__sndLog.push({ ms: this.buffer ? Math.round(this.buffer.duration * 1000) : -1, loop: !!this.loop });
        return orig.apply(this, a);
      };
    ` });
    await goto(`${BASE}/?debug=1&slow=1`, 1800);
    const r6 = await evalIn(send, `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const pick = (theme, id) => { const s = document.querySelector('#variant-panel select[data-theme="' + theme + '"]');
        s.value = id; s.dispatchEvent(new Event('change', { bubbles: true })); };
      // 2人対戦を開始し、黒(2,3)を打つ（現行の着石音 420ms が鳴るはず）
      document.querySelector('[data-mode="2p"]').click(); await sleep(80);
      document.getElementById('start-game').click(); await sleep(800);
      const v = window.__view, T = v.THREE;
      const clickCell = (r, c) => {
        const { x, z } = v.cellToWorld(r, c);
        const p = new T.Vector3(x, v.STONE_H / 2, z).project(v.camera);
        const rect = v.renderer.domElement.getBoundingClientRect();
        v.renderer.domElement.dispatchEvent(new MouseEvent('click', {
          clientX: rect.left + (p.x * 0.5 + 0.5) * rect.width,
          clientY: rect.top + (-p.y * 0.5 + 0.5) * rect.height, bubbles: true }));
      };
      window.__marker = 1;
      clickCell(2, 3); await sleep(2600); // 黒：着手アニメ＋めくり完了待ち
      const sndBefore = window.__sndLog.filter((s) => !s.loop && s.ms === 420).length;
      const stonesBefore = v.stoneMap.size;
      // 対局の途中で3テーマを切替（着石音mass／黒石piano／タイミングmax）→対局は続いたまま
      pick('placeSound', 'mass'); pick('stoneBlack', 'piano'); pick('flipTiming', 'max');
      await sleep(900); // 遅延fetch＋decode（place_b.wav）待ち
      clickCell(2, 4); await sleep(3400); // 白：新タイミング(max)ぶん長めに待つ
      return {
        marker: window.__marker ?? null,                        // 1のまま＝リロードしていない
        gameScreen: document.getElementById('screen-game').classList.contains('active'),
        stonesBefore, stonesAfter: v.stoneMap.size,             // 5→6＝対局が継続している
        sndCurrent: sndBefore,                                  // 切替前の手＝現行(420ms)
        sndMass: window.__sndLog.filter((s) => !s.loop && s.ms === 550).length, // 切替後の手＝mass(550ms)
        liftMs: v.getFlipTiming().liftMs,                       // 280＝タイミングmaxが即時反映
        url: location.href, err: window.__err,
      };
    })()`);
    check("⑥ 対局中ライブ切替：リロード無し・対局継続・新音とタイミング反映・エラー0",
      r6.marker === 1 && r6.gameScreen === true && r6.stonesBefore === 5 && r6.stonesAfter === 6
      && r6.sndCurrent >= 1 && r6.sndMass >= 1 && r6.liftMs === 280
      && r6.url.includes("variant=") && r6.err.length === 0, r6);

    const cap = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync("/tmp/reversi-variants.png", Buffer.from(cap.result.data, "base64"));
    console.log(JSON.stringify(results, null, 2));
    console.log("screenshot: /tmp/reversi-variants.png");
    console.log(results.every((r) => r.ok) ? "ALL PASS" : "FAIL あり");
    w.close();
  } catch (e) { console.error("ERR", e); } finally { chrome.kill(); server.close(); process.exit(0); }
})();
