// 替每個 js 與 css 加上內容雜湊（?v=），寫進 index.html。
// GitHub Pages 讓瀏覽器快取 10 分鐘，沒有這一步，重新整理可能會拿到新舊混雜的檔案。
// 改過 js 或 css 後執行 npm run stamp；忘了跑，npm test 會失敗。
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8').replaceAll('\r\n', '\n'); // 換行不同不算改過
const tagged = (path) => `${path}?v=${createHash('sha256').update(read(path)).digest('hex').slice(0, 10)}`;

export function stamp(html) {
  const files = readdirSync(fileURLToPath(new URL('js', ROOT)), { recursive: true }).map((x) => `js/${String(x).replaceAll('\\', '/')}`)
    .filter((x) => /\.m?js$/.test(x) && x !== 'js/main.js' && !x.includes('supabase')).sort();
  const map = JSON.stringify({ imports: Object.fromEntries(files.map((x) => [`./${x}`, `./${tagged(x)}`])) });
  const hash = createHash('sha256').update(map).digest('base64');
  return html
    .replace(/<script type="importmap">.*?<\/script>/s, () => `<script type="importmap">${map}</script>`)
    .replace(/script-src 'self'[^;]*;/, () => `script-src 'self' 'sha256-${hash}';`)
    .replace(/(href|src)="((?:css|js)\/[^"?]+)(?:\?v=\w+)?"/g, (_, attr, path) => `${attr}="${tagged(path)}"`);
}
export const readIndex = () => read('index.html');

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(new URL('index.html', ROOT), stamp(readIndex()));
  console.log('index.html 的版本標記已更新');
}
