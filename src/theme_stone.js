// 石マテリアルの比較ビルドテーマ（issue #9）。データ定義のみで three.js には依存しない
// （node:test で直接検証できる）。render3d.js の setStoneMaterialVariants が variants の
// physical 実装値を解釈して MeshPhysicalMaterial を組み立てる。
// physical を持たないバリアント（current）は現状マテリアルのまま＝既定では見た目を一切変えない。
//
// 設計制約（CONTEXT.md プリンシプル2「石・盤は高級感を優先・派手さを捨てる」）：
// 「黒石を黒く沈ませる」既存設計を壊さないため、どの黒案もベース色・顔テクスチャは現状を維持し、
// 表面層の性質（clearcoat の艶／sheen の絹目）と絞った映り込み（envMapIntensity）だけを変える。
// 白石は「黒く沈ませる」制約の対象外だが上品さ優先＝色味を変える場合もごく僅か（tint 参照）。
// 環境マップは同梱済みの RoomEnvironment から PMREM でプログラム生成する（新規バイナリアセット無し）。
//
// physical が取れるキー（render3d.js buildStoneMats が解釈する）：
//   roughness / clearcoat / clearcoatRoughness / envMapIntensity
//   iridescence / iridescenceIOR / iridescenceThicknessRange（薄膜干渉＝真珠層・遊色）
//   sheen / sheenRoughness / sheenColor（布・絹のような接線方向の柔らかい照り）
//   tint（ベース色の乗算色。白石専用＝黒石はテストで禁止）

// 黒石の制約値（CDP実測に基づく。検証は scripts/check-stone-materials.mjs）。
// これを超えると「艶で黒が浮く」失格ライン側に倒れる（過去に潰した問題の再発防止。
// テストで全黒バリアントがこの上限を守ることを担保する）。
// - envMapIntensity：環境マップ（render3d.js で天頂光を外す向きに傾けて生成）の映り込み強度。
//   傾けた環境でも 0.3 で黒石平均輝度 +2.4/255（傾け無しでは 0.02 ですら +20/255 だった）。
// - clearcoatRoughness：ほぼ真上の方向光のクリアコート鏡面ローブは 0.14 以上で上面全体に
//   かかり黒が浮く（実測 +11.6/255）。0.12 以下なら鏡面方向を外れて沈んだままになる。
export const BLACK_ENV_INTENSITY_MAX = 0.3;
export const BLACK_CLEARCOAT_ROUGHNESS_MAX = 0.12;

// 黒石の sheen 上限：sheen（Charlie ローブ）は視線が面をかすめる角度（縁・シルエット）で
// 強く出る照りで、真上カメラの上面（正対）にはほぼ乗らない性質だが、
// 強すぎると縁の照りが「灰色の輪郭」になり黒の沈みを損なうので控えめに絞る
// （CDP実測：sheen 0.35・sheenColor #8a8a8a で黒石平均輝度 +0.2/255＝ほぼ沈んだまま）。
export const BLACK_SHEEN_MAX = 0.5;

// 黒石テーマ：漆黒ベース＋表面層違いの4案。
// どの案もベースは現状のマット黒（roughness 0.88・顔テクスチャ維持）のまま、
// 表面の「何の素材のどんな艶か」だけを変える＝黒の深さは共通、光の返し方で差を出す。
export const STONE_BLACK_THEME = Object.freeze({
  id: "stoneBlack",
  label: "石（黒）",
  defaultId: "current",
  variants: [
    // 現状：マット黒（テカリ消し）。physical 無し＝render3d.js の既存マテリアルを使う。
    { id: "current", label: "現状（マット）" },
    // ピアノブラック：グランドピアノのポリエステル鏡面塗装。最強のクリアコート＋鋭い艶層。
    // 静止時は沈んだ黒のままごく薄い艶（実測：平均輝度 +2.4/255）、めくり90°付近で
    // 縁にハイライトが閃く（実測：max +19/255）。値は CDP実測で確定済みのため維持。
    {
      id: "piano",
      label: "漆黒ピアノ（艶鋭）",
      physical: { clearcoat: 1.0, clearcoatRoughness: 0.07, roughness: 0.88, envMapIntensity: 0.3 },
    },
    // 漆（うるし・蝋色仕上げ）：漆器の「濡れたように深いが尖らない」艶。
    // 弱めのクリアコート＋粗さ上限ぎりぎりの艶層＝柔らかく曇った照り。
    // 磨き直し：「柔らかさ」は clearcoatRoughness が担うので envMapIntensity を
    // 0.2 → 0.15 へ絞り（漆器の黒は反射光でなく塗膜の深さ）、艶層をわずかに厚くした
    // （実測：旧値 +4.5/255 → 新値 +4.4/255。輝度上昇の主因は粗い艶層ローブ側＝漆の個性）。
    {
      id: "urushi",
      label: "漆黒うるし（艶柔）",
      physical: { clearcoat: 0.65, clearcoatRoughness: 0.12, roughness: 0.88, envMapIntensity: 0.15 },
    },
    // 黒曜石（オブシディアン）：火山ガラス。研磨ガラス面の「鏡のように鋭い」反射が特徴。
    // clearcoatRoughness をほぼ 0（ガラス面）まで下げる＝鏡面ローブが極端に細く、
    // 静止時の上面は光源方向を外れて完全に沈み、めくりの一瞬だけ細く強い閃きが走る。
    // envMapIntensity は制約上限の 0.3（ローブが細いほど平均輝度への寄与は小さい。
    // 実測：+2.0/255＝ピアノ(+2.4)より沈む。差は「閃きの鋭さ」に出る）。
    {
      id: "obsidian",
      label: "黒曜石（鏡質）",
      physical: { clearcoat: 1.0, clearcoatRoughness: 0.02, roughness: 0.88, envMapIntensity: 0.3 },
    },
    // 墨サテン：墨染めの絹・サテン地。clearcoat（鏡面の艶）を使わず sheen（布の照り）だけで
    // 表面を作る＝正対する上面は完全なマット黒のまま、縁・傾いた瞬間にだけ絹目の柔らかい
    // 照りが浮かぶ。sheenColor は無彩色のグレー（色を持たせない＝墨）、
    // sheenRoughness 0.35 で照りの帯をやや締める。envMapIntensity は最小限（0.1）。
    {
      id: "sumi",
      label: "墨サテン（絹目）",
      physical: {
        roughness: 0.88, envMapIntensity: 0.1,
        sheen: 0.35, sheenRoughness: 0.35, sheenColor: 0x8a8a8a,
      },
    },
  ],
});

// 白石テーマ：パール／磁器／オパール／象牙の4案。
// 白は「黒く沈ませる」制約の対象外なので、映り込みは黒よりやや強めに許す
// （それでも上品さ優先で控えめ）。色味を変えるのは象牙のみ、それもごく僅かな乗算色（tint）。
export const STONE_WHITE_THEME = Object.freeze({
  id: "stoneWhite",
  label: "石（白）",
  defaultId: "current",
  variants: [
    // 現状：半マット白。physical 無し＝render3d.js の既存マテリアルを使う。
    { id: "current", label: "現状（半マット）" },
    // パール：真珠層（アラゴナイト薄板の積層）。薄膜干渉（iridescence）で見る角度により
    // わずかにピンク〜緑へ色づく。磨き直し：薄膜厚を 120〜380nm に絞る
    // （three.js 既定 100〜400nm より狭い＝干渉色が淡いパステルに寄り、虹の帯にならない。
    // 真珠のオリエント効果は淡い色ズレであって虹ではない）。
    {
      id: "pearl",
      label: "パール（薄い虹彩）",
      physical: {
        clearcoat: 0.7, clearcoatRoughness: 0.28, roughness: 0.5, envMapIntensity: 0.5,
        iridescence: 0.45, iridescenceIOR: 1.3, iridescenceThicknessRange: [120, 380],
      },
    },
    // 磁器：釉薬（ガラス質のうわぐすり）の艶。磨き直し：clearcoatRoughness 0.2 → 0.16。
    // 本焼きの釉面はガラスに近い平滑さで、0.2 では半艶の樹脂に見えた。
    // 0.16 で「濡れた釉薬」の締まった光沢になる（白は輝度制約が無いので鋭くできる）。
    {
      id: "porcelain",
      label: "磁器（釉薬の艶）",
      physical: { clearcoat: 0.9, clearcoatRoughness: 0.16, roughness: 0.42, envMapIntensity: 0.55 },
    },
    // オパール：遊色効果（play-of-color）。シリカ球の回折による多色の色ズレを、
    // 強めの iridescence＋広い薄膜厚レンジ（100〜800nm＝干渉次数が複数入る）で近似する。
    // 見る角度・場所で色相が変わる「白の中の虹」。ベースは白のまま＝派手になりすぎない。
    {
      id: "opal",
      label: "オパール（遊色）",
      physical: {
        clearcoat: 0.8, clearcoatRoughness: 0.25, roughness: 0.5, envMapIntensity: 0.5,
        iridescence: 0.9, iridescenceIOR: 1.6, iridescenceThicknessRange: [100, 800],
      },
    },
    // 象牙：ごく僅かに温かい乗算色（tint #f6eedd＝各chが白の86%以上）＋柔らかい光沢。
    // 磨いた象牙・骨の「しっとりした半艶」を、粗めのクリアコート＋弱い sheen で作る
    // （sheen は象牙質の繊維による柔らかな照りの近似。色は温白）。
    // roughness は現状(0.55)よりわずかに上げ、ギラつきよりマットな滑らかさに寄せる。
    {
      id: "ivory",
      label: "象牙（温白の半艶）",
      physical: {
        tint: 0xf6eedd, roughness: 0.6, clearcoat: 0.6, clearcoatRoughness: 0.32,
        envMapIntensity: 0.4, sheen: 0.2, sheenRoughness: 0.5, sheenColor: 0xfff2df,
      },
    },
  ],
});

// レジストリへ両テーマを登録する（main.js から1行で呼ぶ）。
export function registerStoneThemes(registry) {
  registry.register(STONE_BLACK_THEME);
  registry.register(STONE_WHITE_THEME);
}

// 正規化済みの選択（registry.resolve の戻り値）から、盤ビューへ渡す
// { black, white } のバリアント定義ペアを引く（main.js から1行で呼ぶ）。
export function resolveStoneVariants(registry, selection) {
  return {
    black: registry.variantOf(STONE_BLACK_THEME.id, selection),
    white: registry.variantOf(STONE_WHITE_THEME.id, selection),
  };
}
