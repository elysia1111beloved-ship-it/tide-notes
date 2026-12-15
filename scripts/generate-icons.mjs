// Regenerates PWA / touch icons from the same artwork as public/favicon.svg.
// Usage: node scripts/generate-icons.mjs
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = path.join(root, "public", "icons");
await mkdir(outputDir, { recursive: true });

const chromeCandidates = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);

const executablePath = chromeCandidates.find(
  (candidate) => path.isAbsolute(candidate) && existsSync(candidate),
);

if (!executablePath) throw new Error("Chrome was not found. Set CHROME_PATH.");
const browser = await chromium.launch({ executablePath, headless: true });

const artwork = ({ fullBleed = false, inset = false } = {}) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="70" y1="32" x2="448" y2="496" gradientUnits="userSpaceOnUse">
      <stop stop-color="#124449"/>
      <stop offset="1" stop-color="#08282d"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${fullBleed ? 0 : 144}" fill="url(#bg)"/>
  <g ${inset ? 'transform="translate(256 256) scale(.72) translate(-256 -256)"' : ""}>
    <circle cx="352" cy="164" r="68" fill="#F59B79"/>
    <path d="M64 310c56-66 112-66 168 0s108 66 160 0c36-40 70-39 91-17" fill="none" stroke="#D5F2E8" stroke-width="37" stroke-linecap="round"/>
    <path d="M88 393c51-37 96-37 140 0s88 37 132 0" fill="none" stroke="#66BBAF" stroke-width="27" stroke-linecap="round" opacity=".82"/>
  </g>
</svg>`;

async function render({ file, size, fullBleed = false, inset = false, transparent = false }) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const svg = artwork({ fullBleed, inset });
  const html = `<!doctype html><style>html,body{margin:0;width:100%;height:100%;background:transparent}svg{display:block;width:100%;height:100%}</style>${svg}`;
  await page.setContent(html);
  await page.screenshot({
    path: path.join(outputDir, file),
    omitBackground: transparent,
    clip: { x: 0, y: 0, width: size, height: size },
  });
  await page.close();
}

await render({ file: "icon-192.png", size: 192, transparent: true });
await render({ file: "icon-512.png", size: 512, transparent: true });
await render({ file: "icon-maskable-512.png", size: 512, fullBleed: true, inset: true });
await render({ file: "apple-touch-icon.png", size: 180, fullBleed: true });

await browser.close();
console.log(`Generated icons in ${outputDir}`);
