#!/usr/bin/env node
/*
 * Draw the pictures the FleetOps emails use, into public/email/.
 *
 *   cd frontend && node scripts/build-email-icons.mjs
 *
 * Email apps strip SVG, so every icon is a PNG: white on transparent, drawn at
 * twice its shown size, to sit on a circle in the company's brand colour
 * (so it matches whatever colour Settings has). The wave is white too: it
 * curves the bottom of the brand-colour header on any colour.
 *
 * Uses Microsoft Edge (or Chrome) in headless mode to draw them.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const icons = path.resolve(here, '../node_modules/@mui/icons-material/esm');
const out = path.resolve(here, '../public/email');
fs.mkdirSync(out, { recursive: true });

const ICONS = {
  'invite': 'PersonAddAlt1Outlined',
  'person': 'PersonOutline',
  'mail': 'MailOutline',
  'building': 'ApartmentOutlined',
  'info': 'InfoOutlined',
  'truck': 'LocalShippingOutlined',
  'key': 'LockResetOutlined',
  'check': 'TaskAltOutlined',
  'bell': 'NotificationsNoneOutlined',
  'alert': 'ReportProblemOutlined',
};

const browsers = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
const browser = browsers.find((b) => fs.existsSync(b));
if (!browser) { console.error('Need Microsoft Edge or Chrome to draw the icons.'); process.exit(1); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'email-icons-'));
function shoot(name, html, width, height) {
  const page = path.join(tmp, `${name}.html`);
  fs.writeFileSync(page, `<!doctype html><html><head><style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}</style></head><body>${html}</body></html>`);
  execFileSync(browser, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000',
    `--window-size=${width},${height}`, `--screenshot=${path.join(out, `${name}.png`)}`, `file:///${page.replace(/\\/g, '/')}`,
  ], { stdio: 'ignore' });
}

for (const [name, file] of Object.entries(ICONS)) {
  const src = fs.readFileSync(path.join(icons, `${file}.js`), 'utf8');
  const paths = [...src.matchAll(/d: "([^"]+)"/g)].map((m) => `<path d="${m[1]}"/>`).join('');
  shoot(name, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="96" height="96" fill="#ffffff">${paths}</svg>`, 96, 96);
  console.log(`email/${name}.png`);
}

// The wave: white below a gentle curve, transparent above it. 1200x80, shown at 600x40.
shoot('wave', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 80" width="1200" height="80" preserveAspectRatio="none">
  <path d="M0 52 C 260 10, 520 8, 760 34 S 1080 70, 1200 18 L1200 80 L0 80 Z" fill="rgba(255,255,255,.35)"/>
  <path d="M0 64 C 300 30, 560 28, 800 50 S 1100 78, 1200 40 L1200 80 L0 80 Z" fill="#ffffff"/>
</svg>`, 1200, 80);
console.log('email/wave.png');
fs.rmSync(tmp, { recursive: true, force: true });
