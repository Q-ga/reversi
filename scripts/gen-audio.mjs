// DSPで音源WAVを生成する（依存なし・再実行で全再生成）。
//   実行: node scripts/gen-audio.mjs
//   出力: audio/*.wav （効果音＝44.1kHzモノ / BGM＝32kHzモノ・ループ用シームレス化）
// 設計根拠は dev-log.md「BGM設計」、CONTEXT.md「局面フェーズ/競り合い度」参照。
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "audio");
mkdirSync(OUT, { recursive: true });

// ---- WAV書き出し（16bit PCM mono） ----
function writeWav(name, samples, sr) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    let v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE((v * 32767) | 0, 44 + i * 2);
  }
  writeFileSync(join(OUT, name), buf);
  return name + ` (${(buf.length / 1024).toFixed(0)}KB, ${(n / sr).toFixed(1)}s)`;
}

const TAU = Math.PI * 2;
const noise = () => Math.random() * 2 - 1;
// 一極ローパス（brass/woodの角を取る）
function lowpass(buf, cutoff, sr) {
  const dt = 1 / sr, rc = 1 / (TAU * cutoff), a = dt / (rc + dt);
  let y = 0;
  for (let i = 0; i < buf.length; i++) { y += a * (buf[i] - y); buf[i] = y; }
  return buf;
}
// ピーク基準でレベルを揃える（小さすぎ/大きすぎを防ぐ）
function normalize(buf, target = 0.9) {
  let pk = 0; for (const v of buf) pk = Math.max(pk, Math.abs(v));
  if (pk > 0) { const g = target / pk; for (let i = 0; i < buf.length; i++) buf[i] *= g; }
  return buf;
}
// 簡易リバーブ（並列コムフィルタ）。残響感を付与する。
function reverb(dry, sr, { decay = 2.2, mix = 0.5 } = {}) {
  const N = dry.length, wet = new Float32Array(N);
  for (const Draw of [1116, 1188, 1277, 1356]) {
    const D = Math.round((Draw * sr) / 44100);
    const g = Math.pow(10, (-3 * (D / sr)) / decay);
    const cb = new Float32Array(N);
    for (let i = 0; i < N; i++) { cb[i] = dry[i] + (i >= D ? g * cb[i - D] : 0); wet[i] += cb[i]; }
  }
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) out[i] = dry[i] * (1 - mix) + (wet[i] / 4) * mix;
  return out;
}
// ループのつなぎ目を消す（末尾fadeを先頭にクロスフェード）
function seamless(buf, sr, fadeSec = 0.18) {
  const f = Math.min((sr * fadeSec) | 0, (buf.length / 2) | 0);
  const out = buf.slice(0, buf.length - f);
  for (let i = 0; i < f; i++) {
    const w = i / f;
    out[i] = out[i] * (1 - w) + buf[buf.length - f + i] * w; // tail→headへ
  }
  return out;
}
const semis = (base, s) => base * Math.pow(2, s / 12);

// 音を1つbufに足す（osc種・周波数・開始・長さ・音量・減衰）
function tone(buf, sr, { type = "sine", freq, t0, dur, gain = 0.3, attack = 0.005, decay = null, vib = 0 }) {
  const s0 = (t0 * sr) | 0, s1 = Math.min(buf.length, ((t0 + dur) * sr) | 0);
  const dk = decay == null ? dur : decay;
  for (let i = s0; i < s1; i++) {
    const t = (i - s0) / sr;
    const ph = TAU * freq * t * (1 + (vib ? 0.004 * Math.sin(TAU * vib * t) : 0));
    let w;
    if (type === "sine") w = Math.sin(ph);
    else if (type === "tri") w = Math.asin(Math.sin(ph)) * (2 / Math.PI);
    else if (type === "square") w = Math.sin(ph) >= 0 ? 1 : -1;
    else w = 2 * (((freq * t) % 1)) - 1; // saw
    const env = Math.min(1, t / attack) * Math.exp(-t / dk);
    buf[i] += w * gain * env;
  }
}
function blank(sec, sr) { return new Float32Array((sec * sr) | 0); }

// ===================== 効果音（44.1kHz） =====================
const SR = 44100;

// 着石「コツ」：今の打撃をベースに、頭=高く澄んだアタック、尻=控えめな低音アクセント＋軽い残響。
{
  const b = blank(0.42, SR); // reverbの残響が切れないよう長めに確保
  // 明るいトランジェント（中高域）＝小型スピーカーでも抜ける
  for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] += noise() * 0.8 * Math.exp(-t / 0.005); }
  lowpass(b, 7000, SR);
  // 頭：高く澄んだアタック（クリアな「チッ」）＝わずかにゲインを下げて尖りを抑える
  tone(b, SR, { type: "sine", freq: 2400, t0: 0, dur: 0.045, gain: 0.28, attack: 0.0004, decay: 0.012 });
  tone(b, SR, { type: "sine", freq: 3200, t0: 0, dur: 0.030, gain: 0.13, attack: 0.0004, decay: 0.008 });
  // ベース：今の「コツ」
  tone(b, SR, { type: "sine", freq: 950, t0: 0, dur: 0.05, gain: 0.6, decay: 0.018 }); // カチッ
  tone(b, SR, { type: "sine", freq: 520, t0: 0, dur: 0.08, gain: 0.45, decay: 0.03 }); // 木質
  tone(b, SR, { type: "sine", freq: 230, t0: 0, dur: 0.12, gain: 0.35, decay: 0.05 }); // ボディ
  // 尻：低音アクセント（控えめに・やや遅れて「ドゥン」）＝重みは出すが主張は抑える
  tone(b, SR, { type: "sine", freq: 120, t0: 0.018, dur: 0.17, gain: 0.28, attack: 0.004, decay: 0.085 });
  tone(b, SR, { type: "sine", freq: 80,  t0: 0.022, dur: 0.20, gain: 0.14, attack: 0.005, decay: 0.11 });
  const wet = reverb(b, SR, { decay: 1.0, mix: 0.20 }); // 最後に気持ちだけ残響
  console.log("✔", writeWav("place.wav", normalize(wet, 0.97), SR));
}

// 大量返し：シャキーン系の金属感＋高→低へ吸い込まれる「ヒュォー」（下降スウィープ＋残響）。
{
  const b = blank(1.6, SR);
  const sw = (0.55 * SR) | 0;
  for (let i = 0; i < sw; i++) {
    const t = i / SR, p = t / 0.55;
    const f = 4600 - 3700 * p * p;                 // 高→低へ吸い込まれる
    const env = Math.sin(Math.min(p, 1) * Math.PI) * 0.9;
    b[i] += Math.sin(TAU * f * t) * 0.20 * env;
    b[i] += Math.sin(TAU * f * 0.5 * t) * 0.12 * env; // 1オクターブ下＝厚み
  }
  // 吸引のノイズ（風を吸い込む気配・減衰）
  for (let i = 0; i < (0.55 * SR) | 0; i++) { const t = i / SR; b[i] += noise() * 0.12 * Math.exp(-t / 0.2); }
  // 余韻の金属リング（控えめ）
  [2600, 3400, 4300].forEach((f, k) =>
    tone(b, SR, { type: "sine", freq: f, t0: 0.2, dur: 1.0, gain: 0.09 / (1 + k * 0.4), attack: 0.002, decay: 0.3 }));
  const wet = reverb(b, SR, { decay: 1.7, mix: 0.38 });
  console.log("✔", writeWav("big_swoosh.wav", normalize(wet, 0.72), SR));
}

// 返し(1)：スッと持ち上げる音（短くスッキリ。washy/リバーブ感なし）
{
  const b = blank(0.10, SR);
  for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] += noise() * 0.45 * Math.exp(-t / 0.022); } // 短い気配
  for (let i = 0; i < (0.06 * SR) | 0; i++) { const t = i / SR; b[i] += Math.sin(TAU * (620 + 760 * (t / 0.06)) * t) * 0.10 * Math.exp(-t / 0.03); } // 上昇の芯
  lowpass(b, 3600, SR);
  console.log("✔", writeWav("flip_lift.wav", normalize(b, 0.45), SR));
}

// 返し(2)：コッと置く重厚な木のタップ（低め）。連鎖でこれが「ココここコツ」と連打される。
{
  const b = blank(0.13, SR);
  for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] += noise() * 0.4 * Math.exp(-t / 0.006); }
  lowpass(b, 3800, SR);
  tone(b, SR, { type: "sine", freq: 300, t0: 0, dur: 0.09, gain: 0.55, decay: 0.04 });  // 低い芯
  tone(b, SR, { type: "sine", freq: 165, t0: 0, dur: 0.11, gain: 0.4, decay: 0.06 });   // 重厚なボディ
  console.log("✔", writeWav("flip_land.wav", normalize(b, 0.85), SR));
}

// 角取り：剣を抜くような「シャキーン」（長めの上昇金属スウィング＋金属リング＋残響）。音量控えめ。
{
  const b = blank(2.2, SR);
  // 上昇する金属スウィング（shiiing）— やや長め
  const sw = (0.34 * SR) | 0;
  for (let i = 0; i < sw; i++) {
    const t = i / SR, p = t / 0.34;
    const f = 1400 + 5200 * p * p;                 // 加速して駆け上がる
    const env = Math.sin(Math.min(p, 1) * Math.PI) * 0.9;
    b[i] += Math.sin(TAU * f * t) * 0.22 * env;
    b[i] += Math.sin(TAU * f * 1.5 * t) * 0.10 * env; // 金属感の上倍音
  }
  // 頂点で鳴る金属リング（inharmonic・余韻）
  [3000, 4050, 5200, 6300].forEach((f, k) =>
    tone(b, SR, { type: "sine", freq: f, t0: 0.28, dur: 1.4, gain: 0.16 / (1 + k * 0.4), attack: 0.002, decay: 0.4 }));
  // きらめきの粒
  for (let i = (0.28 * SR) | 0; i < (0.55 * SR) | 0; i++) { const t = (i - 0.28 * SR) / SR; b[i] += noise() * 0.05 * Math.exp(-t / 0.05); }
  const wet = reverb(b, SR, { decay: 1.9, mix: 0.4 });
  console.log("✔", writeWav("bell.wav", normalize(wet, 0.7), SR));
}

// （逆転演出は廃止したため reversal.wav は生成しない）

// 勝利ファンファーレ（長調アルペジオ・brass様）
{
  const b = blank(1.4, SR), root = 392;
  [0, 4, 7, 12, 16, 19].forEach((s, i) =>
    tone(b, SR, { type: "saw", freq: semis(root, s), t0: i * 0.12, dur: 0.5, gain: 0.22, vib: 5, decay: 0.4 }));
  lowpass(b, 3000, SR);
  console.log("✔", writeWav("fanfare_win.wav", b, SR));
}

// 敗北（下降・短調）
{
  const b = blank(1.1, SR), root = 392;
  [0, -3, -7, -12].forEach((s, i) =>
    tone(b, SR, { type: "tri", freq: semis(root, s), t0: i * 0.18, dur: 0.6, gain: 0.28, decay: 0.5 }));
  console.log("✔", writeWav("fanfare_lose.wav", b, SR));
}

// ===================== BGM（32kHz・ループ） =====================
const BR = 32000;

// 通常（前半＋中盤）：静かで落ち着いたアンビエント・パッド（Am系の柔らかい和音）
{
  const L = 12, b = blank(L, BR);
  const chords = [[220, 261.6, 329.6], [196, 246.9, 293.7], [174.6, 220, 261.6], [196, 246.9, 329.6]];
  chords.forEach((ch, ci) => ch.forEach((f) => {
    // 各和音3秒、緩やかな出入り
    const t0 = ci * 3;
    for (let i = (t0 * BR) | 0; i < ((t0 + 3.2) * BR) | 0 && i < b.length; i++) {
      const t = (i / BR) - t0;
      const env = Math.sin(Math.min(Math.max(t / 3.2, 0), 1) * Math.PI) * 0.9;
      b[i] += Math.sin(TAU * f * (i / BR)) * 0.06 * env;
      b[i] += Math.sin(TAU * f * 2 * (i / BR)) * 0.015 * env; // 薄い倍音
    }
  }));
  lowpass(b, 1500, BR);
  // 通常は穏やか＝控えめレベル（終盤との差を出す）
  console.log("✔", writeWav("bgm_normal.wav", normalize(seamless(b, BR), 0.55), BR));
}

// 終盤：暗めの駆けるギャロップ（道化師のギャロップ風の疾走感＝緊迫。ただし短調で暗く・ベル無し）
{
  const bpm = 152, beat = 60 / bpm, eighth = beat / 2, L = beat * 16, b = blank(L, BR);
  // Dマイナー。低音ブラスの疾走ベース（8分でroot/5thを刻む＝ギャロップ）
  const D2 = 73.4, A2 = 110, F2 = 87.3, bassSeq = [D2, A2, D2, A2, F2, A2, D2, A2];
  const eN = Math.round(L / eighth);
  for (let k = 0; k < eN; k++) {
    const f = bassSeq[k % bassSeq.length];
    tone(b, BR, { type: "saw", freq: f, t0: k * eighth, dur: eighth * 0.82, gain: 0.16, decay: eighth * 0.6 });
    // スネア様の駆動（各8分・表拍は強め）
    const s0 = (k * eighth * BR) | 0, accent = k % 2 === 0 ? 0.10 : 0.05;
    for (let j = 0; j < (0.05 * BR) | 0 && s0 + j < b.length; j++) { const t = j / BR; b[s0 + j] += noise() * accent * Math.exp(-t / 0.02); }
  }
  // 中域ブラスの短い短調モチーフ（緊迫・上ずらない暗さ）。2拍ごとに駆ける音型
  const D4 = 293.7, E4 = semis(293.7, 2), F4 = semis(293.7, 3), A4 = semis(293.7, 7), G4 = semis(293.7, 5);
  const motif = [A4, G4, F4, E4, F4, D4, E4, D4]; // 下降基調の短調モチーフ
  motif.forEach((f, k) => {
    tone(b, BR, { type: "saw", freq: f, t0: k * (2 * eighth), dur: eighth * 1.4, gain: 0.13, vib: 5, decay: eighth * 1.2 });
  });
  lowpass(b, 2400, BR); // 高域を抑えて暗く（木琴/ベルの華やかさを出さない）
  console.log("✔", writeWav("bgm_close.wav", normalize(seamless(b, BR), 0.85), BR));
}

// ===================== めくり音バリアント（issue #7・基音層/上モノ層） =====================
// CONTEXT.md「基音層/上モノ層」。基音層＝flip_land の質感違い（石/硝子）、上モノ層＝連鎖
// エスカレーション演出（キラリ/燃焼/ハープ）。テーマ定義は src/theme_flip.js、再生は src/audio.js。
// 既存ブロックには触れない追記。各案ともこの DSP 定義から `node scripts/gen-audio.mjs` で再現生成できる。

// 基音バリアント(石)：木より硬く締まった「カッ」。芯が高く減衰が速い・非整数倍音で石の鳴り。
{
  const b = blank(0.11, SR);
  for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] += noise() * 0.5 * Math.exp(-t / 0.004); } // 硬いクリック
  lowpass(b, 5200, SR);
  tone(b, SR, { type: "sine", freq: 1050, t0: 0, dur: 0.05, gain: 0.5, decay: 0.014 });  // 硬い芯
  tone(b, SR, { type: "sine", freq: 1709, t0: 0, dur: 0.04, gain: 0.22, decay: 0.010 }); // 非整数倍音＝石の鳴り
  tone(b, SR, { type: "sine", freq: 420, t0: 0, dur: 0.08, gain: 0.4, decay: 0.03 });    // 締まったボディ
  console.log("✔", writeWav("flip_land_stone.wav", normalize(b, 0.85), SR));
}

// 基音バリアント(硝子)：磁器/硝子の澄んだ「チン」。非整数比の上音＋極小チック、下支えの低音少々。
{
  const b = blank(0.16, SR);
  for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] += noise() * 0.18 * Math.exp(-t / 0.002); } // 極小チック
  tone(b, SR, { type: "sine", freq: 1860, t0: 0, dur: 0.10, gain: 0.5, decay: 0.030 });  // 澄んだ芯
  tone(b, SR, { type: "sine", freq: 2794, t0: 0, dur: 0.08, gain: 0.3, decay: 0.022 });  // 非整数比の上音＝硝子
  tone(b, SR, { type: "sine", freq: 4470, t0: 0, dur: 0.05, gain: 0.14, decay: 0.014 }); // きらめき
  tone(b, SR, { type: "sine", freq: 620, t0: 0, dur: 0.07, gain: 0.22, decay: 0.025 });  // 触感の下支え
  console.log("✔", writeWav("flip_land_glass.wav", normalize(b, 0.8), SR));
}

// 上モノ(キラリ)：短い高域ベル（基音＋5度＋オクターブ）。再生レートを上げて積み上がる前提の素材。
{
  const b = blank(0.22, SR);
  tone(b, SR, { type: "sine", freq: 2093, t0: 0, dur: 0.16, gain: 0.5, attack: 0.001, decay: 0.05 });  // C7
  tone(b, SR, { type: "sine", freq: 3136, t0: 0, dur: 0.12, gain: 0.28, attack: 0.001, decay: 0.04 }); // G7（5度＝きらめき）
  tone(b, SR, { type: "sine", freq: 4186, t0: 0, dur: 0.08, gain: 0.16, attack: 0.001, decay: 0.03 }); // C8
  for (let i = 0; i < (0.03 * SR) | 0; i++) { const t = i / SR; b[i] += noise() * 0.10 * Math.exp(-t / 0.008); } // 粒
  console.log("✔", writeWav("flip_top_spark.wav", normalize(b, 0.6), SR));
}

// 上モノ(燃焼)：大量返しの後半で重ねる「ボッ」という炎の気配。ゆらぎ付きノイズ＋熱の低い芯。
{
  const b = blank(0.35, SR);
  for (let i = 0; i < b.length; i++) {
    const t = i / SR;
    b[i] += noise() * 0.5 * Math.exp(-t / 0.12) * (0.6 + 0.4 * Math.sin(TAU * 28 * t)); // 炎のゆらぎ
  }
  lowpass(b, 2600, SR);
  tone(b, SR, { type: "sine", freq: 140, t0: 0, dur: 0.3, gain: 0.2, attack: 0.01, decay: 0.12 }); // 熱の芯
  console.log("✔", writeWav("flip_top_flame.wav", normalize(b, 0.6), SR));
}

// 上モノ(ハープ)：Karplus-Strong の爪弾き1音（C5）。再生レートでペンタトニックを駆け上がる素材。
{
  const f0 = 523.25; // C5
  const N = Math.round(SR / f0);
  const b = blank(0.6, SR);
  const dl = new Float32Array(N);
  for (let i = 0; i < N; i++) dl[i] = noise(); // 弦の初期励振
  let idx = 0;
  for (let i = 0; i < b.length; i++) {
    const cur = dl[idx], nxt = dl[(idx + 1) % N];
    dl[idx] = (cur + nxt) * 0.498; // 弦内のローパス減衰
    b[i] = cur;
    idx = (idx + 1) % N;
  }
  for (let i = 0; i < (0.002 * SR) | 0; i++) b[i] *= i / (0.002 * SR); // アタックを丸めて上品に
  lowpass(b, 5200, SR);
  console.log("✔", writeWav("flip_top_harp.wav", normalize(b, 0.7), SR));
}

// ===================== 終局音バリアント（#8・比較ビルド・追記ブロック） =====================
// 既存の fanfare_win / fanfare_lose は変更せず、豪華化案を独立ファイルとして追加生成する。
// 方向（CONTEXT.md「スポット演出」終局/完封・v1落第リスト5）：勝利の余韻に足る豪華さ。
//   案B「ロイヤル」　　＝ ブラスの厚み（デチューン重ね＋低音土台）＋ベル対旋律＋深いリバーブ
//   案C「オーケストラ」＝ ティンパニロール＋ブラスヒット連打＋シンバル様クラッシュ＋深いリバーブ
// 完封（shutout）は gameover と同時発火で「重ねて」鳴る前提のレイヤー音
// （単体で完結させず、勝利ファンファーレへの加算で豪華になるよう設計）。
// バッファ長は案ごとに変えてある（E2E検証で再生音をAudioBufferの長さで識別するため）。

// ブラス様の1音：saw のデチューン2本＋1オクターブ下＋サブ正弦で合奏の厚みを出す
function brassTone(b, sr, { freq, t0, dur, gain, vib = 5 }) {
  tone(b, sr, { type: "saw", freq, t0, dur, gain: gain * 0.55, vib, decay: dur * 0.85 });
  tone(b, sr, { type: "saw", freq: freq * 1.006, t0, dur, gain: gain * 0.4, vib, decay: dur * 0.85 }); // デチューン＝うねり
  tone(b, sr, { type: "saw", freq: freq * 0.5, t0, dur, gain: gain * 0.35, vib, decay: dur * 0.9 });   // 1オクターブ下＝土台
  tone(b, sr, { type: "sine", freq: freq * 0.5, t0, dur, gain: gain * 0.3, decay: dur * 0.9 });        // サブ＝量感
}
// ベル様の1音：非整数次倍音の正弦を重ねる（教会鐘の鳴り）
function bellTone(b, sr, { freq, t0, gain, dur = 1.2 }) {
  [[1, 1.0], [2.0, 0.55], [2.92, 0.35], [4.21, 0.2], [5.4, 0.12]].forEach(([m, g]) =>
    tone(b, sr, { type: "sine", freq: freq * m, t0, dur, gain: gain * g, attack: 0.002, decay: dur * 0.3 }));
}
// 別バッファで作った音（個別にローパス済み等）を主バッファへ加算する
function mixInto(dst, src, gain = 1) {
  const n = Math.min(dst.length, src.length);
  for (let i = 0; i < n; i++) dst[i] += src[i] * gain;
}

// --- 案B ロイヤル：勝利（上昇アルペジオ→頂点の大和音＋ベル対旋律） ---
{
  const b = blank(3.2, SR), root = 392; // G4（既定案と同じ調＝世界観を揃える）
  // 上昇アルペジオ（既定案の音形を踏襲しつつブラスの厚みで）
  [0, 4, 7, 12].forEach((s, i) =>
    brassTone(b, SR, { freq: semis(root, s), t0: i * 0.11, dur: 0.42, gain: 0.16 }));
  // 頂点で大和音を伸ばす（G: 3rd・5th・オクターブを重ねる）
  [12, 16, 19, 24].forEach((s) =>
    brassTone(b, SR, { freq: semis(root, s), t0: 0.48, dur: 1.6, gain: 0.12, vib: 5.5 }));
  // ベルの対旋律（和音の上できらめく）
  [[19, 0.55], [16, 0.72], [12, 0.9], [24, 1.1]].forEach(([s, t0]) =>
    bellTone(b, SR, { freq: semis(root, s + 12), t0, gain: 0.1, dur: 1.3 }));
  lowpass(b, 3400, SR);
  const wet = reverb(b, SR, { decay: 2.8, mix: 0.45 }); // 既定案（リバーブ無し）より深い残響＝余韻
  console.log("✔", writeWav("fanfare_win_royal.wav", normalize(wet, 0.85), SR));
}

// --- 案B ロイヤル：敗北（下降短調を温かい層で・低い短三和音の余韻） ---
{
  const b = blank(2.6, SR), root = 392;
  // 既定案と同じ下降音形を tri＋オクターブ下 sine の2層で重ねる
  [0, -3, -7, -12].forEach((s, i) => {
    const f = semis(root, s), t0 = i * 0.17;
    tone(b, SR, { type: "tri", freq: f, t0, dur: 0.7, gain: 0.2, decay: 0.55 });
    tone(b, SR, { type: "sine", freq: f * 0.5, t0, dur: 0.8, gain: 0.12, decay: 0.6 });
  });
  // 最後に低いGマイナーのパッドが残る（重い余韻・豪華だが沈む）
  [-12, -9, -5].forEach((s) =>
    tone(b, SR, { type: "tri", freq: semis(root, s), t0: 0.75, dur: 1.5, gain: 0.08, vib: 4, decay: 1.0 }));
  lowpass(b, 2200, SR);
  const wet = reverb(b, SR, { decay: 2.4, mix: 0.4 });
  console.log("✔", writeWav("fanfare_lose_royal.wav", normalize(wet, 0.6), SR));
}

// --- 案B ロイヤル：完封レイヤー（上昇ベルカスケード＋高域のきらめき粒） ---
{
  const b = blank(3.0, SR), root = 784; // G5＝勝利ファンファーレの上に重なる音域
  [0, 4, 7, 12, 16, 19, 24].forEach((s, i) =>
    bellTone(b, SR, { freq: semis(root, s), t0: 0.3 + i * 0.09, gain: 0.12, dur: 1.4 }));
  // きらめきの粒（高域の小さなベルを決定的な間隔で散らす）
  for (let k = 0; k < 18; k++) {
    const t0 = 0.4 + ((k * 0.073) % 1.2);
    const f = semis(root * 2, [0, 4, 7, 12][k % 4]);
    tone(b, SR, { type: "sine", freq: f, t0, dur: 0.5, gain: 0.04, attack: 0.002, decay: 0.12 });
  }
  const wet = reverb(b, SR, { decay: 3.0, mix: 0.5 });
  console.log("✔", writeWav("fanfare_shutout_royal.wav", normalize(wet, 0.55), SR));
}

// --- 案C オーケストラ：勝利（ティンパニロール→ブラスヒット連打→フィナーレ大和音） ---
{
  const b = blank(3.4, SR), root = 392;
  // ティンパニロール（低域のみにローパスしてから合流）
  const timp = blank(3.4, SR);
  for (let i = 0; i < (0.5 * SR) | 0; i++) {
    const t = i / SR;
    timp[i] += noise() * 0.6 * (0.4 + 0.6 * (t / 0.5)) * (0.6 + 0.4 * Math.sin(TAU * 16 * t)); // クレッシェンド
  }
  tone(timp, SR, { type: "sine", freq: 98, t0: 0, dur: 0.6, gain: 0.5, decay: 0.3 }); // G2の芯
  // 各ヒットにもティンパニのアクセント
  [0.5, 0.78, 1.06].forEach((t0) =>
    tone(timp, SR, { type: "sine", freq: 98, t0, dur: 0.3, gain: 0.45, attack: 0.002, decay: 0.12 }));
  lowpass(timp, 280, SR);
  mixInto(b, timp, 1.1);
  // ブラスヒットの和音連打（短い2発→フィナーレの大和音）
  const hit = (t0, dur, gain) =>
    [0, 4, 7, 12].forEach((s) => brassTone(b, SR, { freq: semis(root, s), t0, dur, gain }));
  hit(0.5, 0.22, 0.15);
  hit(0.78, 0.22, 0.15);
  [0, 4, 7, 12, 16, 19].forEach((s) =>
    brassTone(b, SR, { freq: semis(root, s), t0: 1.06, dur: 1.8, gain: 0.11, vib: 5.5 }));
  // フィナーレの上できらめくベル（シンバルの代わりの高域の華）
  bellTone(b, SR, { freq: semis(root, 24), t0: 1.06, gain: 0.09, dur: 1.5 });
  bellTone(b, SR, { freq: semis(root, 31), t0: 1.25, gain: 0.06, dur: 1.3 });
  lowpass(b, 3600, SR);
  const wet = reverb(b, SR, { decay: 3.0, mix: 0.5 });
  console.log("✔", writeWav("fanfare_win_orch.wav", normalize(wet, 0.9), SR));
}

// --- 案C オーケストラ：敗北（低いティンパニの一撃＋暗い弦パッド様の下降） ---
{
  const b = blank(2.8, SR), root = 392;
  const timp = blank(2.8, SR);
  for (let i = 0; i < (0.4 * SR) | 0; i++) { const t = i / SR; timp[i] += noise() * 0.8 * Math.exp(-t / 0.13); }
  tone(timp, SR, { type: "sine", freq: 73.4, t0: 0, dur: 0.8, gain: 0.7, decay: 0.35 }); // D2の沈む一撃
  lowpass(timp, 240, SR);
  mixInto(b, timp, 1.0);
  // 既定案と同じ下降音形を弦パッド様（デチューンtri＋オクターブ下）に厚く
  [0, -3, -7, -12].forEach((s, i) => {
    const f = semis(root, s), t0 = 0.15 + i * 0.2;
    tone(b, SR, { type: "tri", freq: f, t0, dur: 0.8, gain: 0.16, vib: 4, decay: 0.6 });
    tone(b, SR, { type: "tri", freq: f * 1.005, t0, dur: 0.8, gain: 0.1, vib: 4, decay: 0.6 });
    tone(b, SR, { type: "sine", freq: f * 0.5, t0, dur: 0.9, gain: 0.1, decay: 0.7 });
  });
  // 暗いGマイナーの余韻
  [-12, -9, -5].forEach((s) =>
    tone(b, SR, { type: "tri", freq: semis(root, s), t0: 1.0, dur: 1.5, gain: 0.07, vib: 3.5, decay: 1.1 }));
  lowpass(b, 1800, SR);
  const wet = reverb(b, SR, { decay: 2.6, mix: 0.42 });
  console.log("✔", writeWav("fanfare_lose_orch.wav", normalize(wet, 0.6), SR));
}

// --- 案C オーケストラ：完封レイヤー（スネアロール→上昇スウィープ→クラッシュ） ---
{
  const b = blank(3.1, SR);
  // スネアロール（クレッシェンド・中域までにローパス）
  const roll = blank(3.1, SR);
  for (let i = 0; i < (0.9 * SR) | 0; i++) {
    const t = i / SR, p = t / 0.9;
    roll[i] += noise() * 0.4 * p * (0.5 + 0.5 * Math.sin(TAU * 24 * t));
  }
  lowpass(roll, 4000, SR);
  mixInto(b, roll, 0.8);
  // 上昇スウィープ（頂点へ向かう期待感）
  for (let i = 0; i < (0.9 * SR) | 0; i++) {
    const t = i / SR, p = t / 0.9;
    b[i] += Math.sin(TAU * (600 + 2400 * p * p) * t) * 0.12 * p;
  }
  // 頂点のクラッシュ（ノイズ＋金属リングの余韻）
  for (let i = (0.9 * SR) | 0; i < (2.2 * SR) | 0; i++) {
    const t = (i - 0.9 * SR) / SR;
    b[i] += noise() * 0.22 * Math.exp(-t / 0.5);
  }
  [3100, 4150, 5300, 6500].forEach((f, k) =>
    tone(b, SR, { type: "sine", freq: f, t0: 0.9, dur: 1.6, gain: 0.1 / (1 + k * 0.35), attack: 0.002, decay: 0.5 }));
  const wet = reverb(b, SR, { decay: 2.8, mix: 0.45 });
  console.log("✔", writeWav("fanfare_shutout_orch.wav", normalize(wet, 0.6), SR));
}

console.log("→ 出力先:", OUT);

// ===================== 着石音バリアント（比較ビルド・issue #6） =====================
// 基音層（CONTEXT.md「基音層／上モノ層」）＝「重い石が響く盤に落ちる」質量感の複数案。
// 現行 place.wav も案の一つ（既定）として残す。テーマ定義は src/theme_place.js。
// 注意：noise() は非決定的なので、本スクリプトの全再実行は既存WAVのバイト列も変える。
// 選定前に既存音を変えないため、生成後は新規3ファイル以外を git で復元すること。
// 各案は再生長を変えてある（B=0.55s / C=0.32s / D=0.95s）——検証スクリプトが
// CDP発音カウントでバッファ長から案を同定するための識別子を兼ねる。

// 案B 重打（ドスッ）：質量極振り。柔らかい接触＋150→85Hzへ沈み込む低音の芯。
{
  const b = blank(0.55, SR);
  // 柔らかい接触ノイズ（高域を強く削る＝鋭さよりも重さを出す）
  for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] += noise() * 0.7 * Math.exp(-t / 0.008); }
  lowpass(b, 2200, SR);
  // 沈み込む低音（150→85Hzのピッチ落下＝着地の沈み。位相連続の手書きスウィープ）
  const sw = (0.16 * SR) | 0;
  let ph = 0;
  for (let i = 0; i < sw; i++) {
    const t = i / SR, p = t / 0.16;
    ph += (TAU * (150 - 65 * p)) / SR;
    b[i] += Math.sin(ph) * 0.85 * Math.min(1, t / 0.004) * Math.exp(-t / 0.07);
  }
  tone(b, SR, { type: "sine", freq: 210, t0: 0, dur: 0.14, gain: 0.35, decay: 0.045 });   // 木盤の低い共鳴
  tone(b, SR, { type: "sine", freq: 95, t0: 0.012, dur: 0.30, gain: 0.4, attack: 0.006, decay: 0.13 }); // 質量のボディ
  tone(b, SR, { type: "sine", freq: 62, t0: 0.018, dur: 0.34, gain: 0.22, attack: 0.008, decay: 0.16 }); // 最低域の余韻
  tone(b, SR, { type: "sine", freq: 760, t0: 0, dur: 0.05, gain: 0.18, attack: 0.001, decay: 0.014 });  // 小型スピーカー用の芯
  const wet = reverb(b, SR, { decay: 1.3, mix: 0.22 });
  console.log("✔", writeWav("place_b.wav", normalize(wet, 0.97), SR));
}

// 案C 硬質（カッ）：石と漆盤の硬い打撃。ドライ・残響最小＝張り詰めた高級感。
{
  const b = blank(0.32, SR);
  // 硬い打撃トランジェント（高域までしっかり残す）
  for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] += noise() * 0.9 * Math.exp(-t / 0.003); }
  lowpass(b, 9000, SR);
  // 石どうしの高い打音（非整数比の短いクリック）
  tone(b, SR, { type: "sine", freq: 3150, t0: 0, dur: 0.030, gain: 0.3, attack: 0.0003, decay: 0.007 });
  tone(b, SR, { type: "sine", freq: 4480, t0: 0, dur: 0.022, gain: 0.16, attack: 0.0003, decay: 0.005 });
  tone(b, SR, { type: "sine", freq: 1180, t0: 0, dur: 0.05, gain: 0.5, decay: 0.016 });   // カチッの主役
  tone(b, SR, { type: "sine", freq: 330, t0: 0, dur: 0.09, gain: 0.34, decay: 0.03 });    // 痩せ防止のボディ
  tone(b, SR, { type: "sine", freq: 150, t0: 0.008, dur: 0.12, gain: 0.18, attack: 0.003, decay: 0.05 }); // 小さな低音の点
  const wet = reverb(b, SR, { decay: 0.7, mix: 0.1 }); // ドライ寄り
  console.log("✔", writeWav("place_c.wav", normalize(wet, 0.95), SR));
}

// 案D 響盤（コォン）：盤の共鳴モードが長めに鳴り、ホール残響で余韻を引く。
{
  const b = blank(0.95, SR);
  for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] += noise() * 0.6 * Math.exp(-t / 0.005); }
  lowpass(b, 5200, SR);
  // アタックは現行よりわずかに柔らかく（余韻を主役にする）
  tone(b, SR, { type: "sine", freq: 1900, t0: 0, dur: 0.05, gain: 0.22, attack: 0.0006, decay: 0.013 });
  tone(b, SR, { type: "sine", freq: 880, t0: 0, dur: 0.07, gain: 0.42, decay: 0.022 });
  // 盤の共鳴モード（互いに非整数比の中低域が長めに鳴る＝「響く盤」）
  tone(b, SR, { type: "sine", freq: 243, t0: 0.004, dur: 0.55, gain: 0.34, attack: 0.003, decay: 0.16, vib: 3 });
  tone(b, SR, { type: "sine", freq: 367, t0: 0.006, dur: 0.45, gain: 0.2, attack: 0.003, decay: 0.12, vib: 2 });
  tone(b, SR, { type: "sine", freq: 512, t0: 0.008, dur: 0.35, gain: 0.12, attack: 0.003, decay: 0.09 });
  tone(b, SR, { type: "sine", freq: 118, t0: 0.015, dur: 0.30, gain: 0.22, attack: 0.005, decay: 0.12 }); // 床を支える低音
  const wet = reverb(b, SR, { decay: 2.4, mix: 0.42 });
  console.log("✔", writeWav("place_d.wav", normalize(wet, 0.95), SR));
}
