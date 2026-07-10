import { test } from "node:test";
import assert from "node:assert/strict";
import { createRegistry } from "../src/variants.js";
import {
  STONE_BLACK_THEME, STONE_WHITE_THEME,
  BLACK_ENV_INTENSITY_MAX, BLACK_CLEARCOAT_ROUGHNESS_MAX, BLACK_SHEEN_MAX,
  registerStoneThemes, resolveStoneVariants,
} from "../src/theme_stone.js";

// テスト用：両テーマを登録済みのレジストリを作る
function makeRegistry() {
  const reg = createRegistry();
  registerStoneThemes(reg);
  return reg;
}

// ============ 登録と既定値 ============

test("registerStoneThemes: 黒・白の2テーマがレジストリに登録される", () => {
  const reg = makeRegistry();
  assert.equal(reg.get("stoneBlack")?.label, "石（黒）");
  assert.equal(reg.get("stoneWhite")?.label, "石（白）");
});

test("受け入れ基準: 黒・白とも各2案以上＋現状（=3案以上）を持つ", () => {
  assert.ok(STONE_BLACK_THEME.variants.length >= 3, "黒は現状＋2案以上");
  assert.ok(STONE_WHITE_THEME.variants.length >= 3, "白は現状＋2案以上");
});

test("バリアント構成: 黒=現状＋4案（艶系3＋絹目1）、白=現状＋4案（真珠層2＋釉薬＋象牙）", () => {
  assert.deepEqual(
    STONE_BLACK_THEME.variants.map((v) => v.id),
    ["current", "piano", "urushi", "obsidian", "sumi"]
  );
  assert.deepEqual(
    STONE_WHITE_THEME.variants.map((v) => v.id),
    ["current", "pearl", "porcelain", "opal", "ivory"]
  );
});

test("既定は current（現状案）＝指定なしでは見た目を変えない", () => {
  const reg = makeRegistry();
  const sel = reg.resolve("");
  assert.equal(sel.stoneBlack, "current");
  assert.equal(sel.stoneWhite, "current");
  // current バリアントは physical を持たない＝render3d.js の既存マテリアルがそのまま使われる
  const { black, white } = resolveStoneVariants(reg, sel);
  assert.equal(black.physical, undefined);
  assert.equal(white.physical, undefined);
});

// ============ URL指定の解決 ============

test("URL指定: ?variant=stoneBlack:piano,stoneWhite:pearl が解決される", () => {
  const reg = makeRegistry();
  const sel = reg.resolve("?variant=stoneBlack:piano,stoneWhite:pearl");
  const { black, white } = resolveStoneVariants(reg, sel);
  assert.equal(black.id, "piano");
  assert.equal(white.id, "pearl");
  assert.ok(black.physical.clearcoat > 0);
  assert.ok(white.physical.iridescence > 0, "パール案は薄い虹彩を持つ");
});

test("URL指定: 新コンセプト案（obsidian/opal 等）も解決される", () => {
  const reg = makeRegistry();
  const sel = reg.resolve("?variant=stoneBlack:sumi,stoneWhite:opal");
  const { black, white } = resolveStoneVariants(reg, sel);
  assert.equal(black.id, "sumi");
  assert.equal(white.id, "opal");
});

test("URL指定: 不正なバリアントIDは current へフォールバック", () => {
  const reg = makeRegistry();
  const sel = reg.resolve("?variant=stoneBlack:zzz,stoneWhite:");
  assert.equal(sel.stoneBlack, "current");
  assert.equal(sel.stoneWhite, "current");
});

// ============ 制約：黒石を黒く沈ませる設計を壊さない ============

test("制約: 黒の全バリアントは映り込み強度が上限以下（艶で黒を浮かせない）", () => {
  for (const v of STONE_BLACK_THEME.variants) {
    if (!v.physical) continue;
    assert.ok(
      v.physical.envMapIntensity <= BLACK_ENV_INTENSITY_MAX,
      `${v.id} の envMapIntensity ${v.physical.envMapIntensity} が上限 ${BLACK_ENV_INTENSITY_MAX} を超えている`
    );
  }
});

test("制約: 黒の艶層粗さは上限以下（真上方向光の鏡面ローブを上面に乗せない）", () => {
  for (const v of STONE_BLACK_THEME.variants) {
    if (!v.physical?.clearcoat) continue; // clearcoat を使わない案（墨サテン）は対象外
    assert.ok(
      v.physical.clearcoatRoughness <= BLACK_CLEARCOAT_ROUGHNESS_MAX,
      `${v.id} の clearcoatRoughness ${v.physical.clearcoatRoughness} が上限 ${BLACK_CLEARCOAT_ROUGHNESS_MAX} を超えている`
    );
  }
});

test("制約: 黒の sheen は上限以下＋無彩色（縁の照りが灰色の輪郭にならない・色を持たない）", () => {
  for (const v of STONE_BLACK_THEME.variants) {
    if (!v.physical?.sheen) continue;
    assert.ok(
      v.physical.sheen <= BLACK_SHEEN_MAX,
      `${v.id} の sheen ${v.physical.sheen} が上限 ${BLACK_SHEEN_MAX} を超えている`
    );
    // 無彩色チェック：sheenColor の RGB が全チャンネル同値（=グレー）
    const c = v.physical.sheenColor;
    const [r, g, b] = [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff];
    assert.ok(r === g && g === b, `${v.id} の sheenColor #${c.toString(16)} が無彩色でない`);
  }
});

test("制約: 黒の全バリアントはベース色・テクスチャ・発光を上書きしない（tint も禁止）", () => {
  for (const v of STONE_BLACK_THEME.variants) {
    if (!v.physical) continue;
    for (const banned of ["color", "map", "emissive", "emissiveIntensity", "tint"]) {
      assert.equal(v.physical[banned], undefined, `${v.id} が ${banned} を上書きしている`);
    }
    // ベースのマット感も維持（艶・照りは表面層＝clearcoat/sheen だけで出す）
    assert.ok(v.physical.roughness >= 0.85, `${v.id} のベース roughness が下がっている`);
  }
});

test("制約: 黒の全バリアントは表面層（clearcoat か sheen）を必ず1つ以上持つ（差別化の担保）", () => {
  for (const v of STONE_BLACK_THEME.variants) {
    if (!v.physical) continue;
    assert.ok(
      (v.physical.clearcoat ?? 0) > 0 || (v.physical.sheen ?? 0) > 0,
      `${v.id} が clearcoat も sheen も持たない（現状と区別がつかない）`
    );
  }
});

test("クリアコート案: clearcoat は 0.6〜1.0 の薄い艶層（使う案のみ）", () => {
  for (const theme of [STONE_BLACK_THEME, STONE_WHITE_THEME]) {
    for (const v of theme.variants) {
      if (!v.physical?.clearcoat) continue;
      assert.ok(
        v.physical.clearcoat >= 0.6 && v.physical.clearcoat <= 1.0,
        `${theme.id}:${v.id} の clearcoat ${v.physical.clearcoat} が範囲外`
      );
    }
  }
});

// ============ 白石：上品さ優先（色味を変える場合もごく僅か） ============

test("制約: 白の tint はごく僅かな色味（全チャンネルが白の 85% 以上）", () => {
  for (const v of STONE_WHITE_THEME.variants) {
    const t = v.physical?.tint;
    if (t === undefined) continue;
    for (const [name, ch] of [["R", (t >> 16) & 0xff], ["G", (t >> 8) & 0xff], ["B", t & 0xff]]) {
      assert.ok(ch >= 217, `${v.id} の tint ${name} チャンネル ${ch} が濃すぎる（>= 217 = 白の85%）`);
    }
  }
});

test("薄膜干渉案: パールは淡い虹彩・オパールは強い遊色（設計上の序列を担保）", () => {
  const pearl = STONE_WHITE_THEME.variants.find((v) => v.id === "pearl").physical;
  const opal = STONE_WHITE_THEME.variants.find((v) => v.id === "opal").physical;
  assert.ok(pearl.iridescence < opal.iridescence, "パールの虹彩はオパールより弱い");
  // オパールは干渉次数が複数入る広い薄膜厚レンジ（=多色の遊色）、パールは狭い（=淡いパステル）
  const range = (p) => p.iridescenceThicknessRange[1] - p.iridescenceThicknessRange[0];
  assert.ok(range(pearl) < range(opal), "パールの薄膜厚レンジはオパールより狭い");
});

// ============ レジストリとの整合（ID形式・既定ID実在は register が検証する） ============

test("テーマ定義は registry.register のバリデーションを通る（fail fastの担保）", () => {
  // makeRegistry が throw しないこと自体が検証。さらに二重登録は弾かれる。
  const reg = makeRegistry();
  assert.throws(() => registerStoneThemes(reg), /重複/);
});
