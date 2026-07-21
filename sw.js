// オフライン対応のサービスワーカー（アプリシェルをキャッシュ）。
const CACHE = "reversi-v22";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./src/main.js",
  "./src/rules.js",
  "./src/game.js",
  "./src/evaluate.js",
  "./src/events.js",
  "./src/notation.js",
  "./src/match.js",
  "./src/stats.js",
  "./src/exporter.js",
  "./src/audio.js",
  "./src/settings.js",
  "./src/storage.js",
  "./src/motion.js",
  "./src/variants.js",
  "./src/debugpanel.js",
  "./src/theme_place.js",
  "./src/theme_flip.js",
  "./src/theme_gameover.js",
  "./src/theme_stone.js",
  "./src/theme_timing.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-180.png",
  "./src/bgm.js",
  "./src/render3d.js",
  "./vendor/three.module.js",
  "./vendor/jsm/postprocessing/EffectComposer.js",
  "./vendor/jsm/postprocessing/RenderPass.js",
  "./vendor/jsm/postprocessing/ShaderPass.js",
  "./vendor/jsm/postprocessing/MaskPass.js",
  "./vendor/jsm/postprocessing/UnrealBloomPass.js",
  "./vendor/jsm/shaders/CopyShader.js",
  "./vendor/jsm/postprocessing/OutputPass.js",
  "./vendor/jsm/shaders/LuminosityHighPassShader.js",
  "./vendor/jsm/shaders/OutputShader.js",
  "./vendor/jsm/environments/RoomEnvironment.js",
  "./textures/board.png",
  "./audio/place.wav",
  "./audio/flip_lift.wav",
  "./audio/flip_land.wav",
  "./audio/bell.wav",
  "./audio/big_swoosh.wav",
  "./audio/fanfare_win.wav",
  "./audio/fanfare_lose.wav",
  "./audio/bgm_normal.wav",
  "./audio/bgm_close.wav",
  "./audio/place_b.wav",
  "./audio/place_c.wav",
  "./audio/place_d.wav",
  "./audio/place_e.wav",
  "./audio/flip_land_stone.wav",
  "./audio/flip_land_glass.wav",
  "./audio/flip_land_lacquer.wav",
  "./audio/flip_top_spark.wav",
  "./audio/flip_top_flame.wav",
  "./audio/flip_top_harp.wav",
  "./audio/flip_top_celesta.wav",
  "./audio/fanfare_win_royal.wav",
  "./audio/fanfare_lose_royal.wav",
  "./audio/fanfare_shutout_royal.wav",
  "./audio/fanfare_win_orch.wav",
  "./audio/fanfare_lose_orch.wav",
  "./audio/fanfare_shutout_orch.wav",
  "./audio/fanfare_win_cath.wav",
  "./audio/fanfare_lose_cath.wav",
  "./audio/fanfare_shutout_cath.wav",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// キャッシュ優先（オフライン起動）。無ければネットへ。
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match("./index.html")))
  );
});
