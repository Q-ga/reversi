import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createRegistry, parseVariantParam, readVariantParams,
  normalizeSelection, buildVariantParam, isDebugMode,
  loadStoredSelection, saveStoredSelection, resolveStartupSelection,
  updateStoredSelection, VARIANT_STORAGE_KEY,
} from "../src/variants.js";

// ============ localStorage 相当のインメモリスタブ ============
// settings.test.js と同じ流儀：get/set/例外を注入して境界の入力を検証する。
function memStorage(initial = {}, opts = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (opts.throwOnSet) throw new Error("quota");
      map.set(k, String(v));
    },
    _dump: () => Object.fromEntries(map),
  };
}

// テスト用のテーマ定義（比較ビルドのダミー2テーマ）
const THEME_DEMO = Object.freeze({
  id: "demo", label: "ダミー", defaultId: "a",
  variants: [{ id: "a", label: "案A" }, { id: "b", label: "案B" }],
});
const THEME_SND = Object.freeze({
  id: "snd", label: "着石音", defaultId: "x",
  variants: [{ id: "x", label: "案X" }, { id: "y", label: "案Y" }],
});

// ============ parseVariantParam ============

test("parseVariantParam: 単一指定 theme:id を分解する", () => {
  assert.deepEqual(parseVariantParam("demo:b"), { demo: "b" });
});

test("parseVariantParam: カンマ区切りの複数指定を分解する", () => {
  assert.deepEqual(parseVariantParam("demo:b,snd:y"), { demo: "b", snd: "y" });
});

test("parseVariantParam: 空・null・undefinedは空オブジェクト", () => {
  assert.deepEqual(parseVariantParam(""), {});
  assert.deepEqual(parseVariantParam(null), {});
  assert.deepEqual(parseVariantParam(undefined), {});
});

test("parseVariantParam: 不正な断片（コロン無し・キー空・値空）は読み飛ばす", () => {
  assert.deepEqual(parseVariantParam("nocolon,:b,demo:,demo:b"), { demo: "b" });
});

test("parseVariantParam: 前後の空白はトリムする", () => {
  assert.deepEqual(parseVariantParam(" demo : b , snd : y "), { demo: "b", snd: "y" });
});

test("parseVariantParam: 同じテーマの重複指定は後勝ち", () => {
  assert.deepEqual(parseVariantParam("demo:a,demo:b"), { demo: "b" });
});

// ============ readVariantParams ============

test("readVariantParams: location.search から variant 指定を読む", () => {
  assert.deepEqual(readVariantParams("?variant=demo:b&debug=1"), { demo: "b" });
});

test("readVariantParams: variant パラメータの複数指定はマージ（後勝ち）", () => {
  assert.deepEqual(readVariantParams("?variant=demo:b&variant=snd:y"), { demo: "b", snd: "y" });
  assert.deepEqual(readVariantParams("?variant=demo:a&variant=demo:b"), { demo: "b" });
});

test("readVariantParams: variant 無し・空文字列は空オブジェクト", () => {
  assert.deepEqual(readVariantParams("?debug=1"), {});
  assert.deepEqual(readVariantParams(""), {});
});

// ============ normalizeSelection ============

test("normalizeSelection: 指定なしのテーマは既定値で補い、全テーマぶん返す", () => {
  const sel = normalizeSelection([THEME_DEMO, THEME_SND], { demo: "b" });
  assert.deepEqual(sel, { demo: "b", snd: "x" });
});

test("normalizeSelection: 不正なバリアントIDは既定値へフォールバック", () => {
  const sel = normalizeSelection([THEME_DEMO, THEME_SND], { demo: "zzz", snd: "y" });
  assert.deepEqual(sel, { demo: "a", snd: "y" });
});

test("normalizeSelection: 未登録テーマの指定は無視する", () => {
  const sel = normalizeSelection([THEME_DEMO], { demo: "b", unknown: "v1" });
  assert.deepEqual(sel, { demo: "b" });
});

test("normalizeSelection: rawが非オブジェクトでも全テーマ既定値で返す", () => {
  assert.deepEqual(normalizeSelection([THEME_DEMO, THEME_SND], null), { demo: "a", snd: "x" });
  assert.deepEqual(normalizeSelection([THEME_DEMO, THEME_SND], "garbage"), { demo: "a", snd: "x" });
});

// ============ buildVariantParam ============

test("buildVariantParam: 全テーマ既定値なら空文字列（URLを汚さない）", () => {
  assert.equal(buildVariantParam([THEME_DEMO, THEME_SND], { demo: "a", snd: "x" }), "");
});

test("buildVariantParam: 既定値以外のテーマだけを theme:id で列挙する", () => {
  assert.equal(buildVariantParam([THEME_DEMO, THEME_SND], { demo: "b", snd: "x" }), "demo:b");
  assert.equal(buildVariantParam([THEME_DEMO, THEME_SND], { demo: "b", snd: "y" }), "demo:b,snd:y");
});

test("buildVariantParam: 未登録テーマのキーは捨てる", () => {
  assert.equal(buildVariantParam([THEME_DEMO], { demo: "b", unknown: "v1" }), "demo:b");
});

// ============ isDebugMode ============

test("isDebugMode: ?debug=1 のときだけ true", () => {
  assert.equal(isDebugMode("?debug=1"), true);
  assert.equal(isDebugMode("?variant=demo:b&debug=1"), true);
  assert.equal(isDebugMode(""), false);
  assert.equal(isDebugMode("?debug=0"), false);
  assert.equal(isDebugMode("?debugg=1"), false);
});

// ============ createRegistry ============

test("registry: 登録したテーマを登録順に list/get できる", () => {
  const reg = createRegistry();
  reg.register(THEME_DEMO);
  reg.register(THEME_SND);
  assert.deepEqual(reg.list().map((t) => t.id), ["demo", "snd"]);
  assert.equal(reg.get("demo").label, "ダミー");
  assert.equal(reg.get("nothere"), undefined);
});

test("registry: defaultId がバリアントに無いテーマは登録できない", () => {
  const reg = createRegistry();
  assert.throws(() => reg.register({ ...THEME_DEMO, defaultId: "zzz" }), /defaultId/);
});

test("registry: テーマIDの重複登録はエラー", () => {
  const reg = createRegistry();
  reg.register(THEME_DEMO);
  assert.throws(() => reg.register(THEME_DEMO), /重複/);
});

test("registry: URL区切り文字（: , ）を含むIDは登録できない", () => {
  const reg = createRegistry();
  assert.throws(() => reg.register({ ...THEME_DEMO, id: "de:mo" }));
  assert.throws(() => reg.register({
    ...THEME_DEMO, variants: [{ id: "a,1", label: "案A" }], defaultId: "a,1",
  }));
});

test("registry: バリアント空・ID重複のテーマは登録できない", () => {
  const reg = createRegistry();
  assert.throws(() => reg.register({ ...THEME_DEMO, variants: [] }));
  assert.throws(() => reg.register({
    ...THEME_DEMO,
    variants: [{ id: "a", label: "案A" }, { id: "a", label: "案A'" }],
  }));
});

test("registry: resolve は search から全テーマぶんの正規化済み選択を返す", () => {
  const reg = createRegistry();
  reg.register(THEME_DEMO);
  reg.register(THEME_SND);
  assert.deepEqual(reg.resolve("?variant=demo:b"), { demo: "b", snd: "x" });
  assert.deepEqual(reg.resolve("?variant=demo:zzz"), { demo: "a", snd: "x" }); // 不正ID→既定
  assert.deepEqual(reg.resolve(""), { demo: "a", snd: "x" });
});

test("registry: variantOf は選択中のバリアント定義を返す", () => {
  const reg = createRegistry();
  reg.register(THEME_DEMO);
  const sel = reg.resolve("?variant=demo:b");
  assert.equal(reg.variantOf("demo", sel).label, "案B");
  assert.equal(reg.variantOf("nothere", sel), undefined);
});

test("registry: 登録済みテーマは凍結されており外から書き換えられない", () => {
  const reg = createRegistry();
  reg.register({ ...THEME_DEMO });
  const t = reg.get("demo");
  assert.throws(() => { "use strict"; t.label = "改竄"; }, TypeError);
  assert.throws(() => { "use strict"; t.variants.push({ id: "z", label: "不正" }); }, TypeError);
});

// ============ loadStoredSelection ============

test("loadStoredSelection: 正常JSONを { theme: variantId } として返す", () => {
  const st = memStorage({ [VARIANT_STORAGE_KEY]: JSON.stringify({ demo: "b", snd: "y" }) });
  assert.deepEqual(loadStoredSelection(st), { demo: "b", snd: "y" });
});

test("loadStoredSelection: 値なし・空・壊れたJSON・非オブジェクトは空オブジェクト", () => {
  assert.deepEqual(loadStoredSelection(memStorage()), {});
  assert.deepEqual(loadStoredSelection(memStorage({ [VARIANT_STORAGE_KEY]: "" })), {});
  assert.deepEqual(loadStoredSelection(memStorage({ [VARIANT_STORAGE_KEY]: "{broken" })), {});
  assert.deepEqual(loadStoredSelection(memStorage({ [VARIANT_STORAGE_KEY]: JSON.stringify(42) })), {});
  assert.deepEqual(loadStoredSelection(memStorage({ [VARIANT_STORAGE_KEY]: JSON.stringify(null) })), {});
});

test("loadStoredSelection: storage不在（undefined）でも例外を投げず空オブジェクト", () => {
  assert.deepEqual(loadStoredSelection(undefined), {});
  assert.deepEqual(loadStoredSelection(null), {});
});

// ============ saveStoredSelection ============

test("saveStoredSelection: 正常時に JSON 文字列を書き込む", () => {
  const st = memStorage();
  saveStoredSelection({ demo: "b" }, st);
  assert.equal(st._dump()[VARIANT_STORAGE_KEY], JSON.stringify({ demo: "b" }));
});

test("saveStoredSelection: storage不在・setItem失敗でも例外を投げない", () => {
  // storage 不在
  assert.doesNotThrow(() => saveStoredSelection({ demo: "b" }, undefined));
  assert.doesNotThrow(() => saveStoredSelection({ demo: "b" }, null));
  // 容量超過等
  const st = memStorage({}, { throwOnSet: true });
  assert.doesNotThrow(() => saveStoredSelection({ demo: "b" }, st));
});

// ============ resolveStartupSelection ============

test("resolveStartupSelection: URL指定 > 保存値 > 既定値の優先順位", () => {
  // URLで demo:b（有効）、保存で snd:y（有効）→ 両方適用
  const sel = resolveStartupSelection([THEME_DEMO, THEME_SND], { demo: "b" }, { snd: "y" });
  assert.deepEqual(sel, { demo: "b", snd: "y" });
});

test("resolveStartupSelection: 同じテーマに URL・保存の両方がある場合は URL が勝つ", () => {
  const sel = resolveStartupSelection([THEME_DEMO], { demo: "a" }, { demo: "b" });
  assert.deepEqual(sel, { demo: "a" });
});

test("resolveStartupSelection: URL指定が無効なテーマは保存値へ、それも無効なら既定へ", () => {
  // demo: URL は "zzz"（無効）だが保存 "b"（有効）→ "b"
  // snd: URL/保存とも無効 → 既定 "x"
  const sel = resolveStartupSelection(
    [THEME_DEMO, THEME_SND],
    { demo: "zzz", snd: "unknown" },
    { demo: "b" },
  );
  assert.deepEqual(sel, { demo: "b", snd: "x" });
});

test("resolveStartupSelection: URL・保存とも指定なしなら全テーマ既定値", () => {
  assert.deepEqual(
    resolveStartupSelection([THEME_DEMO, THEME_SND], {}, {}),
    { demo: "a", snd: "x" },
  );
});

test("resolveStartupSelection: 未登録テーマの保存値は無視される（焼き込みで消えた案への保険）", () => {
  const sel = resolveStartupSelection([THEME_DEMO], {}, { demo: "b", ghost: "gone" });
  assert.deepEqual(sel, { demo: "b" });
});

test("resolveStartupSelection: 引数が非オブジェクトでも例外を投げず既定値を返す", () => {
  assert.deepEqual(
    resolveStartupSelection([THEME_DEMO, THEME_SND], null, "garbage"),
    { demo: "a", snd: "x" },
  );
});

// ============ updateStoredSelection ============
// パネルで実際に変えた1テーマだけを部分更新する（他テーマは触らない＝URL指定で来た値は混ざらない）。
// 既定値と一致するキーは保存から削除する（焼き込みで既定値が更新されたときに保存値が届く）。

test("updateStoredSelection: 空の保存に非既定値を書き込むと該当キーが追加される", () => {
  const st = memStorage();
  updateStoredSelection([THEME_DEMO, THEME_SND], "demo", "b", st);
  assert.deepEqual(JSON.parse(st._dump()[VARIANT_STORAGE_KEY]), { demo: "b" });
});

test("updateStoredSelection: 既定値へ戻すと該当キーが削除される（将来の既定変更が届く）", () => {
  const st = memStorage({ [VARIANT_STORAGE_KEY]: JSON.stringify({ demo: "b", snd: "y" }) });
  updateStoredSelection([THEME_DEMO, THEME_SND], "demo", "a", st); // "a" は既定
  assert.deepEqual(JSON.parse(st._dump()[VARIANT_STORAGE_KEY]), { snd: "y" });
});

test("updateStoredSelection: 他のテーマの保存値は保護される（URL由来の値を汚さない）", () => {
  // URL指定で snd:y が起動時に効いた前提。保存には snd キーは無い。
  // パネルで demo だけ変える→snd は保存に混ざらない。
  const st = memStorage();
  updateStoredSelection([THEME_DEMO, THEME_SND], "demo", "b", st);
  assert.deepEqual(JSON.parse(st._dump()[VARIANT_STORAGE_KEY]), { demo: "b" });
  // 既に snd:y が localStorage に居るケースでも、demo の更新は snd を触らない
  const st2 = memStorage({ [VARIANT_STORAGE_KEY]: JSON.stringify({ snd: "y" }) });
  updateStoredSelection([THEME_DEMO, THEME_SND], "demo", "b", st2);
  assert.deepEqual(JSON.parse(st2._dump()[VARIANT_STORAGE_KEY]), { snd: "y", demo: "b" });
});

test("updateStoredSelection: 未登録テーマIDの指定は無視（保存を汚さない）", () => {
  const st = memStorage({ [VARIANT_STORAGE_KEY]: JSON.stringify({ demo: "b" }) });
  updateStoredSelection([THEME_DEMO], "ghost", "gone", st);
  assert.deepEqual(JSON.parse(st._dump()[VARIANT_STORAGE_KEY]), { demo: "b" });
});

test("updateStoredSelection: 登録済みテーマ・非既定ID以外は保存に書かない（不正IDは無視）", () => {
  const st = memStorage();
  updateStoredSelection([THEME_DEMO], "demo", "zzz", st); // "zzz" はバリアントに無い
  assert.equal(st._dump()[VARIANT_STORAGE_KEY], undefined);
});

test("updateStoredSelection: storage不在・setItem失敗でも例外を投げない", () => {
  assert.doesNotThrow(() => updateStoredSelection([THEME_DEMO], "demo", "b", undefined));
  const st = memStorage({}, { throwOnSet: true });
  assert.doesNotThrow(() => updateStoredSelection([THEME_DEMO], "demo", "b", st));
});
