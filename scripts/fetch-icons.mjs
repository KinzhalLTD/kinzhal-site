// Netlify build step for kinzhal.space: swap each placeholder icon (site/<slug>/icon.svg) for the game's or
// app's real App Store icon, read from Kinzhal Nest's public icon list. Never fails the build: if Nest or
// Apple can't be reached, the placeholders stay.
import fs from 'node:fs';
import path from 'node:path';

const NEST = (process.env.NEST_URL || 'https://kinzhalnest.netlify.app').replace(/\/+$/, '');
const SITE = path.resolve('site');
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
const log = (...a) => console.log('[icons]', ...a);

// 1) Icons committed to the repo's icons/ folder (icons/<slug>.png or .jpg) always win: upload them on GitHub.
function localIcons() {
  const dir = path.resolve('icons'), out = {};
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    const m = /^([a-z0-9-]+)\.(png|jpe?g)$/i.exec(f);
    if (!m) continue;
    const slug = m[1].toLowerCase(), ext = m[2].toLowerCase() === 'png' ? 'png' : 'jpg';
    if (!fs.existsSync(path.join(SITE, slug, 'index.html'))) { log('icons/' + f, '— no site/' + slug + '/ page, skipped'); continue; }
    const buf = fs.readFileSync(path.join(dir, f));
    if (buf.length < 500 || buf.length > 3e6) { log('icons/' + f, 'odd size', buf.length); continue; }
    fs.writeFileSync(path.join(SITE, slug, 'icon.' + ext), buf);
    out[slug] = ext;
  }
  return out;
}

function rewrite(swapped, why) {
  if (!Object.keys(swapped).length) return;
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.html') ? [path.join(d, e.name)] : []);
  let pages = 0;
  for (const f of walk(SITE)) {
    let h = fs.readFileSync(f, 'utf8'); const before = h;
    for (const [slug, ext] of Object.entries(swapped)) h = h.split(`/${slug}/icon.svg`).join(`/${slug}/icon.${ext}`);
    if (h !== before) { fs.writeFileSync(f, h); pages++; }
  }
  log(`${why}: ${Object.keys(swapped).length} (${Object.keys(swapped).join(', ')}), ${pages} pages updated`);
}

async function main() {
  const local = localIcons();
  rewrite(local, 'icons from the icons/ folder');
  let list = [];
  try {
    const r = await fetch(NEST + '/api/public/icons', { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return log('Nest answered', r.status, '— keeping placeholders');
    list = (await r.json()).games || [];
  } catch (e) { return log('Nest not reachable:', e.message, '— keeping placeholders'); }
  if (!list.length) return log('Nest has no icons yet (run a Live data sync in Nest) — keeping placeholders');

  // Site games: folders with an icon, named from the home page ("<Name> icon").
  const home = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const site = new Map();
  for (const m of home.matchAll(/src="\/([a-z0-9-]+)\/icon\.(svg|png|jpg)"[^>]*alt="([^"]+?) icon"/g)) site.set(m[1], { name: m[3], ext: m[2] });
  const byName = new Map([...site].map(([slug, v]) => [norm(v.name), slug]));

  const swapped = {};
  for (const g of list) {
    const slug = site.has(g.id) ? g.id : byName.get(norm(g.name));
    if (!slug || local[slug] || !/^https:\/\/[a-z0-9.-]+\.mzstatic\.com\//.test(g.icon)) continue;
    try {
      const r = await fetch(g.icon, { signal: AbortSignal.timeout(15000) });
      const type = r.headers.get('content-type') || '';
      if (!r.ok || !/^image\/(png|jpe?g)/.test(type)) { log('skip', slug, r.status, type); continue; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 500 || buf.length > 3e6) { log('skip', slug, 'odd size', buf.length); continue; }
      const ext = /png/.test(type) ? 'png' : 'jpg';
      fs.writeFileSync(path.join(SITE, slug, 'icon.' + ext), buf);
      swapped[slug] = ext;
    } catch (e) { log('skip', slug, e.message); }
  }
  if (!Object.keys(swapped).length) return log('no matching icons downloaded — keeping placeholders');

  rewrite(swapped, 'App Store icons from Kinzhal Nest');
}
await main().catch(e => log('unexpected error, placeholders kept:', e.message));
