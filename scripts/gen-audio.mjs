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

// ===================== 追加DSPヘルパー（バリアント再設計用・追記のみ） =====================
// 方針（v1落第「光と音が単調で安っぽい」への回答）：
//   ・裸の正弦波/三角波を主役にしない。実物体のモード共鳴（非整数比の減衰正弦の束）で「物」を鳴らす
//   ・打撃は帯域整形したノイズトランジェント（何が何に当たるかを中心周波数・Q・減衰で描く）
//   ・合奏はデチューン重ね（奏者ごとの微小ピッチ差＝うねり）、残響はダンピング付きホールリバーブ
//   ・乱数は全ブロック seed 付き（バリアントWAVは再実行で同一バイトを再現生成できる。
//     現行系WAVのブロックは Math.random のままなので、全再実行後は現行系のみ git で復元すること）
// 既存ヘルパー（tone/lowpass/normalize/reverb 等）の挙動は変更しない。

// 決定的乱数（mulberry32）。[-1, 1) を返す。ブロックごとに固有 seed で独立。
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

// 末尾フェード：バッファ終端の切れ目クリックを防ぐ（出力長＝識別子は変えない）。
function fadeTail(buf, sr, sec = 0.12) {
  const f = Math.min(Math.max(1, (sec * sr) | 0), buf.length);
  const s0 = buf.length - f;
  for (let i = 0; i < f; i++) buf[s0 + i] *= Math.cos(((i + 1) / f) * (Math.PI / 2));
  return buf;
}

// バイクアッド帯域通過（RBJ）。in-place。材質の「硬さの帯域」を切り出す基本工具。
function bandpassBuf(buf, sr, center, Q) {
  const w = (TAU * center) / sr, alpha = Math.sin(w) / (2 * Q), cw = Math.cos(w);
  const b0 = alpha, b2 = -alpha, a0 = 1 + alpha, a1 = -2 * cw, a2 = 1 - alpha;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = (b0 * x + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    buf[i] = y;
  }
  return buf;
}

// 別バッファをオフセット位置へ加算合成
function mixAt(dst, src, offset = 0, gain = 1) {
  const n = Math.min(dst.length - offset, src.length);
  for (let i = 0; i < n; i++) dst[offset + i] += src[i] * gain;
}

// 帯域整形ノイズトランジェント：「何が何に当たったか」を帯域と減衰で描く打撃の皮膚。
function noiseBurst(b, sr, { t0 = 0, dur, gain, decay, center = 0, Q = 1, rng }) {
  const off = (t0 * sr) | 0;
  const n = Math.min((dur * sr) | 0, b.length - off);
  if (n <= 0) return;
  const tmp = new Float32Array(n);
  for (let i = 0; i < n; i++) tmp[i] = rng() * Math.exp(-(i / sr) / decay);
  if (center > 0) bandpassBuf(tmp, sr, center, Q);
  for (let i = 0; i < n; i++) b[off + i] += tmp[i] * gain;
}

// モード打撃：非整数比の減衰正弦の束＝実物体の共鳴。list は [周波数, ゲイン, 減衰秒] の配列。
function modesInto(b, sr, t0, list, { attack = 0.0006 } = {}) {
  for (const [f, g, dk] of list) {
    tone(b, sr, { type: "sine", freq: f, t0, dur: Math.min(dk * 6, b.length / sr - t0), gain: g, attack, decay: dk });
  }
}

// ホールリバーブ：ダンピング付きコム8本＋直列オールパス2段。既存 reverb（コム4本・無ダンピング）
// の金属的な残響を置き換える上位版。高域から先に減衰する自然な尾を引く。出力長は dry と同じ。
function hallReverb(dry, sr, { decay = 2.5, mix = 0.4, damp = 0.4, predelay = 0.015 } = {}) {
  const N = dry.length;
  const pd = (predelay * sr) | 0;
  const wet = new Float32Array(N);
  for (const Draw of [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]) {
    const D = Math.max(1, Math.round((Draw * sr) / 44100));
    const g = Math.pow(10, (-3 * (D / sr)) / decay);
    const dl = new Float32Array(D);
    let idx = 0, lp = 0;
    for (let i = 0; i < N; i++) {
      const x = i >= pd ? dry[i - pd] : 0;
      const y = dl[idx];
      lp += (1 - damp) * (y - lp); // フィードバック内ローパス＝高域から先に減衰
      dl[idx] = x + lp * g;
      wet[i] += y;
      idx = (idx + 1) % D;
    }
  }
  for (const [Draw, g] of [[225, 0.5], [556, 0.5]]) { // 拡散（コムの櫛状の癖を崩す）
    const D = Math.max(1, Math.round((Draw * sr) / 44100));
    const dl = new Float32Array(D);
    let idx = 0;
    for (let i = 0; i < N; i++) {
      const x = wet[i], d = dl[idx], y = -g * x + d;
      dl[idx] = x + g * y;
      wet[i] = y;
      idx = (idx + 1) % D;
    }
  }
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) out[i] = dry[i] * (1 - mix) + wet[i] * (mix / 8);
  return out;
}

// ブラス合奏の1音：唇→管の倍音列（saw）を奏者4人の微小デチューンで重ね、
// アタックの音程スクープ（下から当てる）＋遅れて掛かるビブラート＋膨らみで「生の合奏」にする。
function brassEns(b, sr, { freq, t0, dur, gain, vib = 5, scoop = 0.02, release = 0.18 }) {
  const s0 = (t0 * sr) | 0;
  const n = Math.min(((dur + release) * sr) | 0, b.length - s0);
  if (n <= 0) return;
  const dets = [-0.006, -0.002, 0.0025, 0.0065];
  const phs = [0, 1.7, 3.1, 4.6];
  for (let v = 0; v < dets.length; v++) {
    let ph = phs[v];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const vibA = 0.005 * Math.min(1, Math.max(0, (t - 0.16) / 0.3)); // ビブラートは音の後半から
      const f = freq * (1 + dets[v]) * (1 - scoop * Math.exp(-t / 0.035)) * (1 + vibA * Math.sin(TAU * vib * t + v));
      ph += (TAU * f) / sr;
      const saw = 2 * ((ph / TAU) % 1) - 1;
      const att = Math.min(1, t / 0.025);
      const swell = 1 + 0.12 * Math.min(1, t / 0.5); // 吹き伸ばしの膨らみ
      const rel = t > dur ? Math.exp(-(t - dur) / (release * 0.3)) : 1;
      b[s0 + i] += saw * gain * 0.25 * att * swell * rel;
    }
  }
  // サブオクターブの正弦＝合奏の胴・量感
  tone(b, sr, { type: "sine", freq: freq * 0.5, t0, dur: dur + release * 0.5, gain: gain * 0.3, attack: 0.03, decay: dur });
}

// 教会鐘：hum(0.5)・基音・短三度(1.183)・5度(1.506)・ノミナル(2)…の非整数比部分音。
// 低い部分音ほど長く残り、微小デチューンのペアで「鐘のうねり」。頭にクラッパーの金属打点。
function bell2(b, sr, { freq, t0, gain, dur = 1.8 }) {
  const parts = [
    [0.5, 0.5, 1.0], [1.0, 1.0, 0.75], [1.183, 0.32, 0.5], [1.506, 0.38, 0.4],
    [2.0, 0.45, 0.28], [2.514, 0.22, 0.18], [3.011, 0.14, 0.12], [4.166, 0.08, 0.07],
  ];
  for (const [m, g, dkw] of parts) {
    const dk = dur * dkw;
    tone(b, sr, { type: "sine", freq: freq * m, t0, dur: Math.min(dk * 5, dur), gain: gain * g * 0.5, attack: 0.0015, decay: dk });
    tone(b, sr, { type: "sine", freq: freq * m * 1.0022, t0, dur: Math.min(dk * 5, dur), gain: gain * g * 0.32, attack: 0.0015, decay: dk * 0.88 });
  }
  tone(b, sr, { type: "sine", freq: freq * 6.83, t0, dur: 0.03, gain: gain * 0.22, attack: 0.0004, decay: 0.008 }); // クラッパー
}

// ティンパニ1打：膜の非整数モード（1, 1.5, 1.74, 2.0, 2.24…）＋マレットの鈍い皮ノイズ。
// 音程感は第2モード（1.5倍）が担う。
function timpaniHit(b, sr, { freq, t0, gain, rng }) {
  modesInto(b, sr, t0, [
    [freq, gain * 0.55, 0.42], [freq * 1.504, gain * 0.3, 0.3], [freq * 1.742, gain * 0.17, 0.22],
    [freq * 2.0, gain * 0.15, 0.18], [freq * 2.245, gain * 0.1, 0.14], [freq * 2.8, gain * 0.06, 0.1],
  ], { attack: 0.002 });
  noiseBurst(b, sr, { t0, dur: 0.03, gain: gain * 0.5, decay: 0.008, center: 320, Q: 0.9, rng });
}

// ティンパニロール：1打を毎秒 rate 回、タイミング・強さを人間的に揺らして連打（クレッシェンド可）。
function timpaniRoll(b, sr, { freq, t0, dur, gain, rate = 18, cresc = true, rng }) {
  const strokes = Math.floor(dur * rate);
  for (let k = 0; k < strokes; k++) {
    const tt = t0 + k / rate + rng() * 0.004;
    const p = k / Math.max(1, strokes - 1);
    timpaniHit(b, sr, { freq, t0: Math.max(0, tt), gain: gain * (cresc ? 0.3 + 0.7 * p : 1) * (0.85 + 0.15 * Math.abs(rng())), rng });
  }
}

// シンバルクラッシュ：非整数比で密集する金属モード群＋広帯域シズル。高域から先に減衰し「シャーン」。
function cymbal(b, sr, { t0, gain, dur = 1.6, rng }) {
  for (let k = 0; k < 12; k++) {
    const f = 2300 * Math.pow(1.19, k) * (1 + 0.04 * rng());
    if (f > 14500) break;
    const dk = Math.max(0.06, dur * (0.45 - 0.026 * k));
    tone(b, sr, { type: "sine", freq: f, t0, dur: Math.min(dk * 4, dur), gain: gain * 0.05 * (1.1 - k * 0.05), attack: 0.001, decay: dk });
  }
  noiseBurst(b, sr, { t0, dur: Math.min(dur, 1.4), gain: gain * 0.8, decay: dur * 0.28, center: 6800, Q: 0.35, rng });
  noiseBurst(b, sr, { t0, dur: Math.min(dur, 0.5), gain: gain * 0.5, decay: 0.1, center: 9500, Q: 0.5, rng });
}

// 弦楽パッド様：デチューン saw 束＋ゆっくり立ち上がり＋角を丸めた高域。和声の面を支える。
function stringsPad(b, sr, { freq, t0, dur, gain, attack = 0.2, vib = 4.5 }) {
  const s0 = (t0 * sr) | 0;
  const n = Math.min((dur * sr) | 0, b.length - s0);
  if (n <= 0) return;
  const tmp = new Float32Array(n);
  for (const det of [-0.005, -0.0015, 0.002, 0.0055]) {
    let ph = det * 997; // 開始位相をばらす（合奏の非同期）
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = freq * (1 + det) * (1 + 0.003 * Math.sin(TAU * vib * t + det * 800));
      ph += (TAU * f) / sr;
      tmp[i] += (2 * ((ph / TAU) % 1) - 1) * 0.22;
    }
  }
  lowpass(tmp, Math.min(2400, freq * 6), sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const env = Math.min(1, t / attack) * Math.min(1, Math.max(0, (n / sr - t) / (0.35 * (n / sr))));
    b[s0 + i] += tmp[i] * gain * env;
  }
}

// 聖歌隊風パッド：デチューン saw 束を「あー」の母音フォルマント（約720/1090Hz）で整形。
function choirPad(b, sr, { freq, t0, dur, gain, attack = 0.5 }) {
  const s0 = (t0 * sr) | 0;
  const n = Math.min((dur * sr) | 0, b.length - s0);
  if (n <= 0) return;
  const tmp = new Float32Array(n);
  for (const det of [-0.007, -0.003, 0.003, 0.008]) {
    let ph = det * 1013;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = freq * (1 + det) * (1 + 0.0035 * Math.sin(TAU * 4.2 * t + det * 500));
      ph += (TAU * f) / sr;
      tmp[i] += (2 * ((ph / TAU) % 1) - 1) * 0.25;
    }
  }
  const f1 = tmp.slice(); bandpassBuf(f1, sr, 720, 2.2);
  const f2 = tmp.slice(); bandpassBuf(f2, sr, 1090, 3);
  lowpass(tmp, 900, sr); // 芯は柔らかく
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const env = Math.min(1, t / attack) * Math.min(1, Math.max(0, (n / sr - t) / (0.4 * (n / sr))));
    b[s0 + i] += (tmp[i] * 0.5 + f1[i] * 0.9 + f2[i] * 0.5) * gain * env;
  }
}

// 撥弦（改良Karplus-Strong）：ピック位置コムで初期励振を整形し、弦内損失で自然減衰させる。
// 倍音構成が実弦の比率で保たれるため、再生 rate を掛けても質感が破綻しない（上モノ素材向き）。
function pluck(b, sr, { freq, t0 = 0, dur, gain, bright = 0.6, pickPos = 0.22, loss = 0.9965, rng }) {
  const N = Math.max(2, Math.round(sr / freq));
  const raw = new Float32Array(N);
  for (let i = 0; i < N; i++) raw[i] = rng();
  const pp = Math.max(1, Math.round(N * pickPos));
  const dl = new Float32Array(N);
  for (let i = 0; i < N; i++) dl[i] = raw[i] - 0.95 * raw[(i - pp + N) % N]; // ピック位置コム
  let lp = 0;
  for (let i = 0; i < N; i++) { lp += bright * (dl[i] - lp); dl[i] = lp; }   // 初期スペクトルの明るさ
  const s0 = (t0 * sr) | 0;
  const n = Math.min((dur * sr) | 0, b.length - s0);
  let idx = 0;
  for (let i = 0; i < n; i++) {
    const cur = dl[idx], nxt = dl[(idx + 1) % N];
    dl[idx] = (cur + nxt) * 0.5 * loss;
    b[s0 + i] += cur * gain * Math.min(1, i / (0.0015 * sr)); // アタックの角だけ丸める
    idx = (idx + 1) % N;
  }
}

// ===================== 着石音バリアント（issue #6・比較ビルド） =====================
// 基音層（CONTEXT.md「基音層／上モノ層」）＝「重い石が響く盤に落ちる」質量感の複数案。
// 現行 place.wav も案の一つ（既定）として残す。テーマ定義は src/theme_place.js。
// 各案は再生長を変えてある（B=0.55s / C=0.32s / D=0.95s / E=0.70s）——検証スクリプト
// （check-place-sound.mjs / check-variants.mjs）がバッファ長から案を同定するための識別子を兼ねる。

// 案B 重打（ドスッ）：物理像＝質量のある石が厚い盤に「面」で着地する。
// 高域を出さない鈍い接触＋142→68Hzへ沈み込む圧力波＋盤の胴鳴り（低次モード）が支える。
{
  const rng = makeRng(5001);
  const b = blank(0.55, SR);
  // 鈍い接触（低域寄りの帯域ノイズ＝「重さ」は高域の少なさで描く）＋表面の微細な擦れ
  noiseBurst(b, SR, { t0: 0, dur: 0.03, gain: 1.0, decay: 0.007, center: 420, Q: 0.7, rng });
  noiseBurst(b, SR, { t0: 0, dur: 0.012, gain: 0.3, decay: 0.003, center: 1700, Q: 1.0, rng });
  // 沈み込む低音（142→68Hz・位相連続スウィープ）＝着地の「ドスッ」の芯
  {
    const sw = (0.18 * SR) | 0;
    let ph = 0;
    for (let i = 0; i < sw; i++) {
      const t = i / SR, p = t / 0.18;
      ph += (TAU * (142 - 74 * p * p)) / SR;
      b[i] += Math.sin(ph) * 0.9 * Math.min(1, t / 0.005) * Math.exp(-t / 0.075);
    }
  }
  // 盤の胴鳴り（低次モード・非整数比）：厚い盤が「ウン」と鳴って質量を受け止める
  modesInto(b, SR, 0.008, [[96, 0.5, 0.15], [153, 0.3, 0.1], [227, 0.22, 0.07]], { attack: 0.006 });
  tone(b, SR, { type: "sine", freq: 63, t0: 0.02, dur: 0.45, gain: 0.24, attack: 0.01, decay: 0.15 }); // 最低域の余韻
  tone(b, SR, { type: "sine", freq: 680, t0: 0, dur: 0.04, gain: 0.16, attack: 0.0008, decay: 0.012 }); // 小型スピーカー用の芯
  const wet = hallReverb(b, SR, { decay: 1.1, mix: 0.16, damp: 0.6 });
  console.log("✔", writeWav("place_b.wav", normalize(fadeTail(wet, SR, 0.04), 0.97), SR));
}

// 案C 硬質（カッ）：物理像＝硬い石が漆盤の張り詰めた面を「点」で打つ。
// 鋭い広帯域スナップ（1ms未満の二重接触＝アタック内の微細構造）＋石の高次モード＋ほぼドライ。
{
  const rng = makeRng(5002);
  const b = blank(0.32, SR);
  noiseBurst(b, SR, { t0: 0, dur: 0.01, gain: 1.0, decay: 0.0016, center: 4300, Q: 0.8, rng });
  noiseBurst(b, SR, { t0: 0.0012, dur: 0.008, gain: 0.5, decay: 0.0013, center: 6100, Q: 1.1, rng }); // 微小バウンドの2打目
  modesInto(b, SR, 0, [[2960, 0.34, 0.008], [4430, 0.2, 0.006], [1176, 0.5, 0.015]]); // 石の鳴き（即減衰＝硬さ）
  // 漆盤の締まった応答（短い中低域＝張り詰めた面。箱鳴りさせない）
  tone(b, SR, { type: "sine", freq: 620, t0: 0, dur: 0.05, gain: 0.34, attack: 0.0008, decay: 0.016 });
  tone(b, SR, { type: "sine", freq: 341, t0: 0.001, dur: 0.08, gain: 0.3, attack: 0.001, decay: 0.026 });
  tone(b, SR, { type: "sine", freq: 152, t0: 0.006, dur: 0.12, gain: 0.16, attack: 0.003, decay: 0.04 });
  const wet = hallReverb(b, SR, { decay: 0.5, mix: 0.07, damp: 0.65 }); // ドライ＝張り詰めた高級感
  console.log("✔", writeWav("place_c.wav", normalize(fadeTail(wet, SR, 0.03), 0.95), SR));
}

// 案D 響盤（コォン）：物理像＝共鳴胴を持つ盤。打点の「コ」の後、盤の低次モード（非整数比の
// 中低域ペア＝微小デチューンのうねり）が長く鳴り、ホール残響が余韻を引く。
{
  const rng = makeRng(5003);
  const b = blank(0.95, SR);
  noiseBurst(b, SR, { t0: 0, dur: 0.016, gain: 0.7, decay: 0.004, center: 1900, Q: 0.9, rng }); // 柔らかめの接触
  tone(b, SR, { type: "sine", freq: 1430, t0: 0, dur: 0.04, gain: 0.22, attack: 0.0006, decay: 0.011 }); // 打点の「コ」
  tone(b, SR, { type: "sine", freq: 840, t0: 0, dur: 0.07, gain: 0.4, attack: 0.0008, decay: 0.02 });
  // 盤の共鳴モード（非整数比・ペアの微小デチューン＝生き物のようなうねりで「ォーン」）
  for (const [f, g, dk] of [[218, 0.45, 0.22], [341, 0.26, 0.16], [497, 0.15, 0.11]]) {
    tone(b, SR, { type: "sine", freq: f, t0: 0.005, dur: dk * 5, gain: g, attack: 0.004, decay: dk });
    tone(b, SR, { type: "sine", freq: f * 1.0045, t0: 0.005, dur: dk * 5, gain: g * 0.55, attack: 0.004, decay: dk * 0.9 });
  }
  tone(b, SR, { type: "sine", freq: 109, t0: 0.012, dur: 0.55, gain: 0.24, attack: 0.006, decay: 0.16 }); // 床を支える低音
  const wet = hallReverb(b, SR, { decay: 2.0, mix: 0.32, damp: 0.45, predelay: 0.012 });
  console.log("✔", writeWav("place_d.wav", normalize(fadeTail(wet, SR, 0.06), 0.95), SR));
}

// 案E 打碁（パチィン・新案）：物理像＝本物の碁石打ち。指から放たれた蛤碁石が新榧盤を打つ快音。
// 2〜4.5kHzの鋭いスナップ（二重接触）＋石の「鳴き」（高次モード）＋盤の響きの尾＋和室程度の間。
{
  const rng = makeRng(5004);
  const b = blank(0.70, SR);
  // ①スナップ＝鋭い破裂（サブms アタック・微小バウンドの二重接触）
  noiseBurst(b, SR, { t0: 0, dur: 0.012, gain: 1.0, decay: 0.002, center: 3300, Q: 0.9, rng });
  noiseBurst(b, SR, { t0: 0.0008, dur: 0.008, gain: 0.55, decay: 0.0015, center: 4500, Q: 1.2, rng });
  // ②石の鳴き（蛤碁石の高いモード・非整数比。打った瞬間だけ「ピン」と鳴く）
  modesInto(b, SR, 0, [[2170, 0.5, 0.016], [3230, 0.34, 0.011], [4480, 0.18, 0.008]]);
  // ③打点の芯（「チ」を太くする中域）
  tone(b, SR, { type: "sine", freq: 1050, t0: 0, dur: 0.05, gain: 0.42, attack: 0.0005, decay: 0.016 });
  // ④新榧盤の胴鳴り（響きの尾＝「音が残る」満足感。低次モードが0.1〜0.15秒級で消える）
  modesInto(b, SR, 0.004, [[242, 0.4, 0.12], [365, 0.22, 0.085], [124, 0.26, 0.15]], { attack: 0.003 });
  const wet = hallReverb(b, SR, { decay: 1.3, mix: 0.18, damp: 0.5 }); // 和室の「間」程度の残響
  console.log("✔", writeWav("place_e.wav", normalize(fadeTail(wet, SR, 0.05), 0.96), SR));
}

// ===================== めくり音バリアント（issue #7・基音層/上モノ層） =====================
// 基音層＝flip_land の質感違い（石/硝子/漆）、上モノ層＝連鎖エスカレーション演出
// （キラリ/燃焼/ハープ/チェレスタ）。テーマ定義は src/theme_flip.js、再生は src/audio.js。
// 再生側で rate（ピッチ上昇）が掛かる前提のため、上モノの最高部分音は約3〜4kHzに抑える
// （rate×5 でもナイキスト内に収める）。基音は倍音構成そのものが材質なので rate 耐性が高い。

// 基音（石）：物理像＝硬質な石どうしの点接触。二重接触（0.9msの微小バウンド）＋
// 石の固有モード（非整数比・速い減衰＝小さく硬い物体）＋箱鳴りしない締まったボディ。
{
  const rng = makeRng(6001);
  const b = blank(0.11, SR);
  noiseBurst(b, SR, { t0: 0, dur: 0.012, gain: 0.9, decay: 0.0022, center: 3400, Q: 1.1, rng });
  noiseBurst(b, SR, { t0: 0.0009, dur: 0.01, gain: 0.45, decay: 0.0018, center: 4600, Q: 1.4, rng });
  modesInto(b, SR, 0, [[1180, 0.55, 0.016], [1721, 0.38, 0.012], [2613, 0.26, 0.009], [3477, 0.14, 0.007]]);
  tone(b, SR, { type: "sine", freq: 420, t0: 0, dur: 0.07, gain: 0.4, attack: 0.0008, decay: 0.022 });
  tone(b, SR, { type: "sine", freq: 236, t0: 0, dur: 0.05, gain: 0.2, attack: 0.001, decay: 0.014 });
  console.log("✔", writeWav("flip_land_stone.wav", normalize(fadeTail(b, SR, 0.01), 0.85), SR));
}

// 基音（硝子）：物理像＝薄い硝子円盤の縁を弾く。円盤モード（1 : 2.32 : 4.25）が
// 微小デチューンのペアで澄んだうねりを作り、爪先の極小チックが立ち上がりを描く。
{
  const rng = makeRng(6002);
  const b = blank(0.16, SR);
  noiseBurst(b, SR, { t0: 0, dur: 0.006, gain: 0.35, decay: 0.0012, center: 6200, Q: 1.6, rng });
  for (const [m, g, dk] of [[1, 0.55, 0.055], [2.32, 0.3, 0.034], [4.25, 0.12, 0.018]]) {
    tone(b, SR, { type: "sine", freq: 1560 * m, t0: 0, dur: dk * 5, gain: g, attack: 0.0006, decay: dk });
    tone(b, SR, { type: "sine", freq: 1560 * m * 1.004, t0: 0, dur: dk * 5, gain: g * 0.6, attack: 0.0006, decay: dk * 0.85 });
  }
  tone(b, SR, { type: "sine", freq: 660, t0: 0, dur: 0.06, gain: 0.16, attack: 0.001, decay: 0.02 }); // 触感の下支え
  console.log("✔", writeWav("flip_land_glass.wav", normalize(fadeTail(b, SR, 0.015), 0.8), SR));
}

// 基音（漆・新案）：物理像＝漆塗りの駒が漆盤に着く「艶のあるコッ」。樹脂の塗膜が高域を
// すぐ殺すので、鈍いタップ＋中域モード（速い減衰）＋温かい木のボディで「艶と重さ」を出す。
{
  const rng = makeRng(6003);
  const b = blank(0.14, SR);
  noiseBurst(b, SR, { t0: 0, dur: 0.014, gain: 0.7, decay: 0.0035, center: 1500, Q: 0.8, rng }); // 樹脂面の鈍いタップ
  modesInto(b, SR, 0, [[637, 0.6, 0.024], [988, 0.42, 0.018], [1493, 0.22, 0.012], [2205, 0.1, 0.008]]);
  tone(b, SR, { type: "sine", freq: 312, t0: 0, dur: 0.09, gain: 0.45, attack: 0.001, decay: 0.03 }); // 温かい木のボディ
  tone(b, SR, { type: "sine", freq: 178, t0: 0.003, dur: 0.1, gain: 0.22, attack: 0.002, decay: 0.035 });
  console.log("✔", writeWav("flip_land_lacquer.wav", normalize(fadeTail(b, SR, 0.012), 0.82), SR));
}

// 上モノ（キラリ）：物理像＝小さな鈴の先端をかすめる「キラッ」。非整数比3部分音の
// デチューンペア（きらめきのうねり）＋12ms遅れの二段目の光（アタック内の微細構造）。
{
  const rng = makeRng(7001);
  const b = blank(0.22, SR);
  for (const [f, g, dk] of [[1244, 0.55, 0.075], [1867, 0.34, 0.055], [3110, 0.42, 0.06]]) {
    tone(b, SR, { type: "sine", freq: f, t0: 0, dur: 0.2, gain: g, attack: 0.0008, decay: dk });
    tone(b, SR, { type: "sine", freq: f * 1.006, t0: 0, dur: 0.2, gain: g * 0.55, attack: 0.0008, decay: dk * 0.8 });
  }
  tone(b, SR, { type: "sine", freq: 2489, t0: 0.012, dur: 0.1, gain: 0.2, attack: 0.004, decay: 0.03 }); // 二段目の瞬き
  noiseBurst(b, SR, { t0: 0, dur: 0.02, gain: 0.28, decay: 0.004, center: 3800, Q: 1.2, rng }); // 粒
  console.log("✔", writeWav("flip_top_spark.wav", normalize(fadeTail(b, SR, 0.02), 0.6), SR));
}

// 上モノ（燃焼）：物理像＝点火の圧力波「ボッ」＋乱流の炎（帯域ノイズ×26Hzのゆらぎ×
// 10ms単位の乱流の息づかい）＋薪の爆ぜ（クラックル数発）。
{
  const rng = makeRng(7002);
  const b = blank(0.35, SR);
  tone(b, SR, { type: "sine", freq: 92, t0: 0, dur: 0.2, gain: 0.5, attack: 0.004, decay: 0.06 }); // 点火の圧力波
  tone(b, SR, { type: "sine", freq: 141, t0: 0, dur: 0.12, gain: 0.25, attack: 0.003, decay: 0.04 });
  const tmp = new Float32Array(b.length);
  let sway = 1;
  for (let i = 0; i < tmp.length; i++) {
    const t = i / SR;
    if (i % 441 === 0) sway = 0.7 + 0.3 * rng(); // 10msごとに乱流の強さが揺れる
    tmp[i] = rng() * Math.exp(-t / 0.13) * (0.55 + 0.45 * Math.sin(TAU * 26 * t)) * sway;
  }
  bandpassBuf(tmp, SR, 640, 0.55);
  mixAt(b, tmp, 0, 1.6);
  for (const [tt, g] of [[0.05, 0.5], [0.11, 0.35], [0.16, 0.45], [0.24, 0.3]]) {
    noiseBurst(b, SR, { t0: tt, dur: 0.008, gain: g, decay: 0.0015, center: 2400, Q: 1.2, rng }); // 爆ぜ
  }
  console.log("✔", writeWav("flip_top_flame.wav", normalize(fadeTail(b, SR, 0.03), 0.6), SR));
}

// 上モノ（ハープ）：改良Karplus-Strong（ピック位置コム＋明るさ整形）にオクターブ上の
// 薄い共鳴弦と響板の低次共鳴を重ねる。rate でペンタトニックを駆け上がる素材。
{
  const rng = makeRng(7003);
  const b = blank(0.6, SR);
  pluck(b, SR, { freq: 523.25, dur: 0.6, gain: 0.9, bright: 0.65, pickPos: 0.24, rng });   // C5 主弦
  pluck(b, SR, { freq: 1046.5, dur: 0.45, gain: 0.18, bright: 0.5, pickPos: 0.3, rng });   // 共鳴弦（オクターブ上）
  const body = b.slice(); bandpassBuf(body, SR, 210, 1.4); mixAt(b, body, 0, 0.9);          // 響板の胴
  const body2 = b.slice(); bandpassBuf(body2, SR, 430, 1.8); mixAt(b, body2, 0, 0.4);
  lowpass(b, 6000, SR);
  console.log("✔", writeWav("flip_top_harp.wav", normalize(fadeTail(b, SR, 0.05), 0.7), SR));
}

// 上モノ（チェレスタ・新案）：物理像＝フェルトハンマーが金属音板を打つ。基音（長く澄む）＋
// 特徴の4倍部分音（2オクターブ上が短く光る）＋箱の共鳴。丸い打撃で「星屑」の質感。
{
  const rng = makeRng(7004);
  const b = blank(0.45, SR);
  noiseBurst(b, SR, { t0: 0, dur: 0.012, gain: 0.32, decay: 0.003, center: 1300, Q: 0.9, rng }); // フェルトの「トッ」
  tone(b, SR, { type: "sine", freq: 1046.5, t0: 0, dur: 0.42, gain: 0.6, attack: 0.0015, decay: 0.13 });  // C6 基音
  tone(b, SR, { type: "sine", freq: 1046.5 * 1.003, t0: 0, dur: 0.42, gain: 0.3, attack: 0.0015, decay: 0.11 });
  tone(b, SR, { type: "sine", freq: 4186, t0: 0, dur: 0.12, gain: 0.22, attack: 0.001, decay: 0.028 });   // 4倍部分音
  tone(b, SR, { type: "sine", freq: 2637, t0: 0, dur: 0.2, gain: 0.1, attack: 0.001, decay: 0.05 });      // 箱の色
  console.log("✔", writeWav("flip_top_celesta.wav", normalize(fadeTail(b, SR, 0.03), 0.65), SR));
}

// ===================== 終局音バリアント（#8・比較ビルド） =====================
// 既存の fanfare_win / fanfare_lose（現行＝既定）は変更せず、豪華化案を独立ファイルで生成する。
// 全案共通の設計：和声進行で「解決」させる（IV→V→I 等）・合奏デチューン・ホール残響の尾。
// 完封（shutout）は gameover と同時発火で「重ねて」鳴るレイヤー音（勝利への加算で豪華になる）。
// バッファ長は案ごとに変えてある（E2E検証がバッファ長で識別する）：
//   royal 3.2/2.6/3.0、orchestra 3.4/2.8/3.1、cathedral 3.7/2.5/3.3（win/lose/shutout）。

// --- 案B ロイヤル：勝利（IV→V→I のブラスファンファーレ＋解決後のベル対旋律） ---
// 物理像＝宮廷の金管隊。C→D→G と力強く解決し、頂点の G 和音が膨らんで伸びる。
// その上で D6→B5→G5→D6 のベルが煌めき、ホールの残響に溶ける。
{
  const rng = makeRng(8001);
  const b = blank(3.2, SR), root = 392; // G4（既定案と同じ調＝世界観を揃える）
  const chord = (semiList, t0, dur, gain) =>
    semiList.forEach((s) => brassEns(b, SR, { freq: semis(root, s), t0, dur, gain }));
  chord([-7, -3, 0], 0.0, 0.24, 0.14);        // IV（C: C4 E4 G4）
  chord([-5, -1, 2], 0.3, 0.26, 0.15);        // V（D: D4 F#4 A4）
  chord([-12, 0, 4, 7, 12], 0.62, 1.5, 0.15); // I（G: G3〜G5 の厚いボイシング）
  tone(b, SR, { type: "sine", freq: semis(root, -24), t0: 0.62, dur: 2.0, gain: 0.3, attack: 0.02, decay: 1.1 }); // G2 の土台
  for (const tt of [0, 0.3, 0.62]) noiseBurst(b, SR, { t0: tt, dur: 0.03, gain: 0.18, decay: 0.01, center: 1600, Q: 0.7, rng }); // タンギングの息
  [[19, 0.9], [16, 1.08], [12, 1.28], [24, 1.52]].forEach(([s, t0]) =>
    bell2(b, SR, { freq: semis(root, s), t0, gain: 0.1, dur: 1.3 })); // ベル対旋律
  lowpass(b, 3200, SR);
  const wet = hallReverb(b, SR, { decay: 2.6, mix: 0.38, damp: 0.4, predelay: 0.02 });
  console.log("✔", writeWav("fanfare_win_royal.wav", normalize(fadeTail(wet, SR, 0.2), 0.88), SR));
}

// --- 案B ロイヤル：敗北（ホルンの沈降＋Gm7 パッドの余韻） ---
// 物理像＝温かいホルン隊が G4→D4→B♭3→G3 と沈み、底で Gm7 の弦が静かに膨らんで消える。
// 暗いが汚くない「威厳ある敗北」。
{
  const rng = makeRng(8002);
  const b = blank(2.6, SR), root = 392;
  [[0, 0.0], [-5, 0.3], [-9, 0.62], [-12, 0.95]].forEach(([s, t0], i) =>
    brassEns(b, SR, { freq: semis(root, s), t0, dur: 0.5 + i * 0.12, gain: 0.13, vib: 4, scoop: 0.012 }));
  [-12, -9, -5, -2].forEach((s) =>
    stringsPad(b, SR, { freq: semis(root, s), t0: 1.05, dur: 1.4, gain: 0.05, attack: 0.35 })); // Gm7 の余韻
  tone(b, SR, { type: "sine", freq: semis(root, -24), t0: 0.95, dur: 1.5, gain: 0.22, attack: 0.05, decay: 0.9 });
  noiseBurst(b, SR, { t0: 0, dur: 0.025, gain: 0.1, decay: 0.01, center: 1200, Q: 0.8, rng }); // 息の立ち上がり
  lowpass(b, 2000, SR);
  const wet = hallReverb(b, SR, { decay: 2.2, mix: 0.35, damp: 0.5 });
  console.log("✔", writeWav("fanfare_lose_royal.wav", normalize(fadeTail(wet, SR, 0.25), 0.58), SR));
}

// --- 案B ロイヤル：完封レイヤー（鐘のカスケード＝戴冠） ---
// 勝利ファンファーレの上の音域（G5起点）で G 長のアルペジオを鐘が駆け上がり、
// 頂点の後にチェレスタ様の粒と光のパッドが漂う。単体で完結させず「加算で豪華」。
{
  const b = blank(3.0, SR), root = 784; // G5
  [0, 4, 7, 12, 16, 19, 24].forEach((s, i) =>
    bell2(b, SR, { freq: semis(root, s), t0: 0.28 + i * 0.11, gain: 0.11, dur: 1.5 }));
  for (let k = 0; k < 14; k++) { // 頂点の後のきらめきの粒（決定的な間隔）
    const t0 = 1.15 + k * 0.082;
    const f = semis(root * 2, [0, 4, 7, 12][k % 4]);
    tone(b, SR, { type: "sine", freq: f, t0, dur: 0.4, gain: 0.035 * (1 - k * 0.05), attack: 0.001, decay: 0.09 });
  }
  stringsPad(b, SR, { freq: semis(root, 12), t0: 0.5, dur: 2.0, gain: 0.03, attack: 0.6 }); // 光のパッド
  const wet = hallReverb(b, SR, { decay: 3.0, mix: 0.45, damp: 0.35, predelay: 0.03 });
  console.log("✔", writeWav("fanfare_shutout_royal.wav", normalize(fadeTail(wet, SR, 0.2), 0.55), SR));
}

// --- 案C オーケストラ：勝利（ティンパニロール→IV・Vの全奏打撃→Iのフィナーレ＋シンバル） ---
// 物理像＝オーケストラの終止。G2ティンパニのクレッシェンドから C→D の tutti 打撃を経て、
// G の全奏（低弦土台＋ブラス厚積み）にシンバルクラッシュと高いベルが重なる。
{
  const rng = makeRng(8004);
  const b = blank(3.4, SR), root = 392;
  timpaniRoll(b, SR, { freq: 98, t0: 0, dur: 0.55, gain: 0.5, rate: 19, rng });
  const hit = (semiList, t0, dur, gain) => {
    semiList.forEach((s) => brassEns(b, SR, { freq: semis(root, s), t0, dur, gain }));
    timpaniHit(b, SR, { freq: 98, t0, gain: 0.55, rng });
  };
  hit([-19, -7, -3, 0, 5], 0.55, 0.24, 0.13); // IV（C: C3 C4 E4 G4 C5）
  hit([-17, -5, -1, 2, 7], 0.92, 0.26, 0.13); // V（D: D3 D4 F#4 A4 D5）
  [-24, -12, 0, 4, 7, 12, 16, 19].forEach((s, i) =>
    brassEns(b, SR, { freq: semis(root, s), t0: 1.3, dur: 1.6, gain: i < 2 ? 0.11 : 0.09, vib: 5.5 })); // I 全奏
  timpaniHit(b, SR, { freq: 98, t0: 1.3, gain: 0.8, rng });
  timpaniRoll(b, SR, { freq: 98, t0: 1.45, dur: 0.8, gain: 0.3, rate: 17, cresc: false, rng }); // フィナーレ下のロール
  cymbal(b, SR, { t0: 1.3, gain: 0.7, dur: 1.7, rng });
  bell2(b, SR, { freq: semis(root, 24), t0: 1.3, gain: 0.08, dur: 1.6 });
  lowpass(b, 3800, SR);
  const wet = hallReverb(b, SR, { decay: 2.8, mix: 0.4, damp: 0.4, predelay: 0.02 });
  console.log("✔", writeWav("fanfare_win_orch.wav", normalize(fadeTail(wet, SR, 0.25), 0.9), SR));
}

// --- 案C オーケストラ：敗北（ティンパニの沈む一撃＋弦のラメントバス） ---
// 物理像＝低い D のティンパニが沈み、弦が G→F→E♭→D（嘆きの下降）をなぞって
// 低い開離 Gm で閉じる。クラシックの葬送の常套を短く。
{
  const rng = makeRng(8005);
  const b = blank(2.8, SR), root = 392;
  timpaniHit(b, SR, { freq: 73.4, t0: 0, gain: 0.85, rng }); // D2 の沈む一撃
  [[0, 0.12], [-2, 0.44], [-4, 0.78], [-5, 1.12]].forEach(([s, t0], i) => {
    stringsPad(b, SR, { freq: semis(root, s), t0, dur: 0.6 + i * 0.15, gain: 0.09, attack: 0.06 });
    stringsPad(b, SR, { freq: semis(root, s - 12), t0, dur: 0.6 + i * 0.15, gain: 0.05, attack: 0.06 });
  });
  [-24, -12, -9, -5].forEach((s) => stringsPad(b, SR, { freq: semis(root, s), t0: 1.5, dur: 1.2, gain: 0.06, attack: 0.3 })); // 終止 Gm
  timpaniHit(b, SR, { freq: 73.4, t0: 1.5, gain: 0.4, rng });
  lowpass(b, 1700, SR);
  const wet = hallReverb(b, SR, { decay: 2.4, mix: 0.38, damp: 0.5 });
  console.log("✔", writeWav("fanfare_lose_orch.wav", normalize(fadeTail(wet, SR, 0.2), 0.58), SR));
}

// --- 案C オーケストラ：完封レイヤー（スネアロール→駆け上がり→クラッシュ） ---
// 物理像＝戴冠の緊張。スナッピーの帯域ノイズがクレッシェンドし、ブラスのグリッサンドが
// 1オクターブ駆け上がって、頂点でシンバル＋ティンパニ強打＋高いベルが弾ける。
{
  const rng = makeRng(8006);
  const b = blank(3.1, SR);
  const roll = new Float32Array(b.length);
  for (let i = 0; i < (0.85 * SR) | 0; i++) {
    const t = i / SR, p = t / 0.85;
    roll[i] = rng() * p * (0.45 + 0.55 * Math.sqrt(Math.abs(Math.sin(TAU * 16 * t)))); // ロールの粒
  }
  bandpassBuf(roll, SR, 2500, 0.5);
  mixAt(b, roll, 0, 0.9);
  tone(b, SR, { type: "sine", freq: 195, t0: 0.55, dur: 0.3, gain: 0.12, attack: 0.1, decay: 0.2 }); // 胴の唸り
  {
    const sweep = new Float32Array((0.85 * SR) | 0);
    let ph = 0;
    for (let i = 0; i < sweep.length; i++) {
      const t = i / SR, p = t / 0.85;
      ph += (TAU * 392 * Math.pow(2, p)) / SR; // 1オクターブのグリッサンド
      sweep[i] = (2 * ((ph / TAU) % 1) - 1) * 0.35 * p;
    }
    lowpass(sweep, 2600, SR);
    mixAt(b, sweep, 0, 1);
  }
  cymbal(b, SR, { t0: 0.85, gain: 0.9, dur: 1.9, rng });
  timpaniHit(b, SR, { freq: 98, t0: 0.85, gain: 0.7, rng });
  bell2(b, SR, { freq: 1568, t0: 0.9, gain: 0.09, dur: 1.5 }); // G6
  const wet = hallReverb(b, SR, { decay: 2.6, mix: 0.4, damp: 0.38 });
  console.log("✔", writeWav("fanfare_shutout_orch.wav", normalize(fadeTail(wet, SR, 0.2), 0.58), SR));
}

// --- 案D 大聖堂（新案）：勝利（カリヨン＋聖歌隊のアーメン終止） ---
// 物理像＝大聖堂の鐘楼。聖歌隊が IV（C）→I（G）のプラガル終止（アーメン）で下支えし、
// その上を G 長のカリヨンが低い鐘から順に撞き上がる。石造の長い残響。
{
  const b = blank(3.7, SR), root = 392;
  choirPad(b, SR, { freq: semis(root, -7), t0: 0.0, dur: 1.2, gain: 0.16, attack: 0.4 }); // C4（IV）
  choirPad(b, SR, { freq: semis(root, -3), t0: 0.0, dur: 1.2, gain: 0.12, attack: 0.4 }); // E4
  choirPad(b, SR, { freq: semis(root, 0), t0: 1.0, dur: 2.2, gain: 0.16, attack: 0.5 });  // G4（I）
  choirPad(b, SR, { freq: semis(root, 4), t0: 1.0, dur: 2.2, gain: 0.12, attack: 0.5 });  // B4
  choirPad(b, SR, { freq: semis(root, -12), t0: 1.0, dur: 2.2, gain: 0.14, attack: 0.5 }); // G3
  [[0, 0.1], [4, 0.42], [7, 0.74], [12, 1.06], [19, 1.44], [24, 1.85]].forEach(([s, t0]) =>
    bell2(b, SR, { freq: semis(root, s), t0, gain: 0.14, dur: 1.8 })); // カリヨン（低→高）
  const wet = hallReverb(b, SR, { decay: 3.6, mix: 0.48, damp: 0.3, predelay: 0.035 });
  console.log("✔", writeWav("fanfare_win_cath.wav", normalize(fadeTail(wet, SR, 0.35), 0.85), SR));
}

// --- 案D 大聖堂：敗北（弔鐘ふた撞き＋暗い聖歌） ---
// 物理像＝低い G3 の鐘がふた撞き。下で Gm の聖歌が薄く漂い、石の残響に消える。
{
  const b = blank(2.5, SR), root = 392;
  bell2(b, SR, { freq: semis(root, -12), t0: 0.0, gain: 0.2, dur: 1.8 });
  bell2(b, SR, { freq: semis(root, -12), t0: 0.9, gain: 0.16, dur: 1.5 });
  choirPad(b, SR, { freq: semis(root, -12), t0: 0.15, dur: 1.9, gain: 0.09, attack: 0.6 }); // G3
  choirPad(b, SR, { freq: semis(root, -9), t0: 0.15, dur: 1.9, gain: 0.07, attack: 0.6 });  // B♭3
  choirPad(b, SR, { freq: semis(root, -5), t0: 0.15, dur: 1.9, gain: 0.06, attack: 0.6 });  // D4
  lowpass(b, 2400, SR);
  const wet = hallReverb(b, SR, { decay: 3.2, mix: 0.45, damp: 0.4, predelay: 0.03 });
  console.log("✔", writeWav("fanfare_lose_cath.wav", normalize(fadeTail(wet, SR, 0.3), 0.55), SR));
}

// --- 案D 大聖堂：完封レイヤー（フルピール＝全鐘乱打） ---
// 物理像＝祝祭の鐘乱打。高い鐘群（G5起点）が速い輪唱で駆け上がり、頂点に光のクラスタが残る。
{
  const b = blank(3.3, SR), root = 784; // G5
  [0, 4, 7, 12, 7, 12, 16, 19, 16, 19, 24].forEach((s, i) =>
    bell2(b, SR, { freq: semis(root, s), t0: 0.2 + i * 0.13, gain: 0.1, dur: 1.2 }));
  [24, 28, 31].forEach((s) =>
    tone(b, SR, { type: "sine", freq: semis(root, s), t0: 1.6, dur: 1.4, gain: 0.05, attack: 0.4, decay: 0.9, vib: 5 })); // 光のクラスタ
  const wet = hallReverb(b, SR, { decay: 3.4, mix: 0.5, damp: 0.3, predelay: 0.03 });
  console.log("✔", writeWav("fanfare_shutout_cath.wav", normalize(fadeTail(wet, SR, 0.3), 0.55), SR));
}

console.log("→ 出力先:", OUT);
