// Build a static mirror of the public nd blog for GitHub Pages.
// Scrapes the live public pages from the Cloudflare Worker and rewrites
// absolute internal links to the Pages project base path (/nd).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ORIGIN = process.env.SOURCE_ORIGIN || 'https://nd.brightmann.workers.dev';
const BASE = process.env.BASE_PATH || '/nd';
const OUT = process.env.OUT_DIR || 'dist';

async function getText(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return res.text();
}

async function getBytes(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// Prefix absolute internal references (/posts, /logo.png, ...) with the base path.
function rewrite(html) {
  return html.replace(/(href|src|action)="\/(?!\/)/g, `$1="${BASE}/`);
}

async function writeHtml(urlPath, html) {
  const file = path.join(OUT, urlPath === '/' ? 'index.html' : path.join(urlPath, 'index.html'));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, html);
  console.log('wrote', file);
}

async function writeAsset(urlPath) {
  const file = path.join(OUT, urlPath);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, await getBytes(ORIGIN + urlPath));
  console.log('wrote', file);
}

const htmlPages = new Map(); // urlPath -> html
async function mirrorPage(urlPath) {
  if (htmlPages.has(urlPath)) return htmlPages.get(urlPath);
  const html = rewrite(await getText(ORIGIN + urlPath));
  htmlPages.set(urlPath, html);
  await writeHtml(urlPath, html);
  return html;
}

// 1. homepage and first list page
const home = await mirrorPage('/');
const postsFirst = await mirrorPage('/posts');

// 2. discover all pager pages from every list page we see
const seen = new Set(['/posts']);
const queue = ['/posts'];
while (queue.length) {
  const p = queue.shift();
  const html = htmlPages.get(p);
  for (const m of html.matchAll(/href="\/nd\/posts\/page\/(\d+)"/g)) {
    const u = `/posts/page/${m[1]}`;
    if (!seen.has(u)) { seen.add(u); queue.push(u); await mirrorPage(u); }
  }
}

// 3. discover and mirror every post page linked from list pages
const postUrls = new Set();
for (const html of htmlPages.values()) {
  for (const m of html.matchAll(/href="\/nd\/posts\/(\d+)"/g)) postUrls.add(`/posts/${m[1]}`);
}
for (const u of [...postUrls].sort()) await mirrorPage(u);

// 4. mirror binary assets referenced by src="..."
const assets = new Set();
for (const html of htmlPages.values()) {
  for (const m of html.matchAll(/src="\/nd\/([^"]+)"/g)) assets.add('/' + m[1]);
}
for (const a of assets) await writeAsset(a);

console.log(`done: ${htmlPages.size} html pages, ${assets.size} assets`);
