// Copy the MediaPipe Selfie Segmentation runtime files into public/.
//
// The classic @mediapipe/selfie_segmentation package ships its model and
// wasm binaries inside the npm package (selfie_segmentation.tflite,
// .binarypb, *_wasm_bin.wasm/.js/.data) — Apache-2.0, no account, no
// card, no external download at runtime. The browser loads them from
// OUR OWN domain (/mediapipe/selfie_segmentation/...) via the
// processor's locateFile, so a CDN outage or a moved model URL cannot
// break classroom background effects. (The tasks-vision ImageSegmenter
// model URL was checked 20 Nov 2026 and 404s on every variant — see
// src/lib/background-effects.ts — so this self-contained package is
// the verified route, not the tasks-vision one.)
//
// Runs as a postinstall step (package.json) so `npm install` on Vercel
// regenerates public/ before `next build`. The files are NOT committed
// to git (~12 MB of binaries) — .gitignore covers public/mediapipe.
// If the package is missing, this warns and exits 0: the classroom
// still works, background effects just fall back to the raw camera.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "@mediapipe", "selfie_segmentation");
const dest = join(root, "public", "mediapipe", "selfie_segmentation");

const FILES = [
  "selfie_segmentation.js",
  "selfie_segmentation.binarypb",
  "selfie_segmentation.tflite",
  "selfie_segmentation_landscape.tflite",
  "selfie_segmentation_solution_simd_wasm_bin.js",
  "selfie_segmentation_solution_simd_wasm_bin.wasm",
  "selfie_segmentation_solution_simd_wasm_bin.data",
  "selfie_segmentation_solution_wasm_bin.js",
  "selfie_segmentation_solution_wasm_bin.wasm",
];

if (!existsSync(src)) {
  console.warn(
    "[copy-mediapipe] @mediapipe/selfie_segmentation not installed — background effects will fall back to the raw camera.",
  );
  process.exit(0);
}

mkdirSync(dest, { recursive: true });
let copied = 0;
for (const file of FILES) {
  const from = join(src, file);
  if (!existsSync(from)) {
    console.warn(`[copy-mediapipe] missing ${file} — skipping (background effects may fail to load).`);
    continue;
  }
  copyFileSync(from, join(dest, file));
  copied += 1;
}
console.log(`[copy-mediapipe] copied ${copied}/${FILES.length} files to public/mediapipe/selfie_segmentation/`);
