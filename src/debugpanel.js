// 比較ビルドのバリアント切替パネル（審査UI）。?debug=1 のときだけ main.js から呼ばれる。
// フラグ無しではこのモジュールの関数自体が呼ばれず、DOMには一切生成されない。
//
// 切替はライブ適用：onApply（main.js の applyVariantSelection）で対局を保ったまま即反映し、
// URL の variant パラメータは history.replaceState で同期する（リロードしない＝対局をリセット
// しない。審査員が対局の途中で案を聴き比べ・見比べられることが検収方式の要）。
// URL同期はリロード・共有・スクショ再現のため：いつリロードしても同じ選択で立ち上がる。
import { buildVariantParam } from "./variants.js";

// パネルのスタイル。index.html のCSSには触れず、デバッグ専用としてここに閉じ込める。
const PANEL_CSS = `
#variant-panel { position: fixed; left: 8px; bottom: 8px; z-index: 9999;
  background: rgba(10,10,11,.92); border: 1px solid #3a3320; border-radius: 10px;
  padding: 10px 12px; color: #ece3cf; font-size: 12px; max-width: 250px;
  box-shadow: 0 6px 18px rgba(0,0,0,.6); }
#variant-panel h3 { margin: 0 0 2px; font-size: 12px; color: #d9b75d; letter-spacing: 1px;
  padding-right: 18px; /* 閉じるボタンぶんの余白 */ }
#variant-panel .vp-note { margin: 0 0 4px; font-size: 10px; color: #9c9276; }
#variant-panel .vp-row { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
#variant-panel .vp-row label { flex: 1; color: #9c9276; }
#variant-panel select { background: #15130d; color: #ece3cf; border: 1px solid #3a3320;
  border-radius: 6px; padding: 4px 6px; font-size: 12px; max-width: 130px; }
#variant-panel .vp-close { position: absolute; top: 4px; right: 6px; width: 22px; height: 22px;
  background: transparent; border: 0; color: #9c9276; font-size: 16px; line-height: 1;
  cursor: pointer; padding: 0; }
#variant-panel .vp-close:hover { color: #ece3cf; }
`;

// パネルを生成して document.body に取り付ける。
// registry: variants.js のレジストリ／selection: resolve 済みの選択（全テーマぶん）。
// onApply: 選択変更時に呼ぶライブ適用コールバック（(selection, changedThemeId) => void）。
// 省略時（旧呼び出し互換・テスト用）はリロード方式にフォールバックする。
// 通常UI（設定→比較ビルドボタン）からは繰り返し呼ばれ得るため、既存のパネルDOMは事前に
// 取り除いてから作り直す（増殖防止）。style は不変なので既存があればそのまま使い回す。
export function mountDebugPanel(registry, selection, doc = document, onApply = null) {
  doc.getElementById("variant-panel")?.remove();
  if (!doc.getElementById("variant-panel-style")) {
    const style = doc.createElement("style");
    style.id = "variant-panel-style";
    style.textContent = PANEL_CSS;
    doc.head.appendChild(style);
  }

  const panel = doc.createElement("div");
  panel.id = "variant-panel";
  panel.style.position = "fixed"; // .vp-close の absolute の基準点
  const title = doc.createElement("h3");
  title.textContent = "比較ビルド";
  panel.appendChild(title);
  // 閉じるボタン（×）：設定モーダル経由で開いた通常UIから閉じる導線として必須。
  // ?debug=1 起動時にも同じUIで、押されたら Panel を DOM から抜くだけ。
  const closeBtn = doc.createElement("button");
  closeBtn.className = "vp-close";
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "比較ビルドを閉じる");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", () => panel.remove());
  panel.appendChild(closeBtn);
  if (onApply) {
    const note = doc.createElement("div");
    note.className = "vp-note";
    note.textContent = "対局を保ったまま即反映";
    panel.appendChild(note);
  }

  // 現在の選択。複数テーマを続けて切り替えても前の変更を失わないよう、ここで積み上げる。
  let current = { ...selection };

  for (const theme of registry.list()) {
    const row = doc.createElement("div");
    row.className = "vp-row";
    const label = doc.createElement("label");
    label.textContent = theme.label;
    const select = doc.createElement("select");
    select.dataset.theme = theme.id; // CDP検証・スタイル付けの取っ掛かり
    for (const v of theme.variants) {
      const opt = doc.createElement("option");
      opt.value = v.id;
      opt.textContent = v.label;
      opt.selected = v.id === selection[theme.id];
      select.appendChild(opt);
    }
    select.addEventListener("change", () => {
      current = { ...current, [theme.id]: select.value };
      if (onApply) {
        // ライブ適用（対局を保つ）＋URLだけ静かに同期。
        // 第2引数の theme.id は「今回変更されたテーマID」＝保存を1テーマだけ部分更新する
        // ための情報（呼び出し側で URL 由来の値を保存に混ぜないため）。旧互換のため
        // 第2引数を無視する呼び出し側でも動く。
        try { onApply(current, theme.id); } catch {} // 審査UIの不調で対局を巻き込まない
        syncSelectionToUrl(registry, current, doc.defaultView);
      } else {
        // 旧方式：URLを書き換えてリロードし全体を再初期化する
        applySelectionToUrl(registry, current, doc.defaultView.location);
      }
    });
    row.appendChild(label);
    row.appendChild(select);
    panel.appendChild(row);
  }
  doc.body.appendChild(panel);
  return panel;
}

// 選択を URL の variant パラメータへ組み立てる共通部（純粋）。
function urlWithSelection(registry, selection, location) {
  const url = new URL(location.href);
  const param = buildVariantParam(registry.list(), selection);
  url.searchParams.delete("variant");
  if (param) url.searchParams.set("variant", param);
  return url.toString();
}

// ライブ適用時のURL同期：履歴を汚さず現在エントリだけ書き換える（リロードしない）。
function syncSelectionToUrl(registry, selection, win) {
  try { win.history.replaceState(null, "", urlWithSelection(registry, selection, win.location)); } catch {}
}

// 旧方式（onApply 無しのフォールバック）：URLへ反映して遷移＝リロード。
function applySelectionToUrl(registry, selection, location) {
  location.assign(urlWithSelection(registry, selection, location));
}
