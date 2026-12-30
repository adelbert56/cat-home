// 本機預覽用的靜態伺服器。放在 /ladder-game/ 子路徑下，和 GitHub Pages 一樣。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = normalize(join(fileURLToPath(import.meta.url), '..', '..'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.webp': 'image/webp' };
const ALLOW = /^(index\.html|css[\\/].+|js[\\/].+|assets[\\/].+)$/;

export function serve(port = 0, base = '/ladder-game/') {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (!path.startsWith(base)) { res.writeHead(302, { location: base }).end(); return; }
    const rel = normalize(path.slice(base.length) || 'index.html');
    if (rel.startsWith('..') || rel.includes(`..${sep}`) || !ALLOW.test(rel)) { res.writeHead(404).end(); return; }
    try {
      const body = await readFile(join(ROOT, rel));
      res.writeHead(200, { 'content-type': TYPES[extname(rel)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve({ url: `http://localhost:${server.address().port}${base}`, close: () => server.close() }));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await serve(Number(process.env.PORT) || 5180);
  console.log(`預覽：${url}\n同一台電腦多分頁離線試玩：${url}?net=local`);
}
