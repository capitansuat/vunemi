import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

// Loopback-only manual fixture. Never accepts or logs credential responses.
export async function startFixture() {
  const routes = new Map(await Promise.all([
    ['/', 'index.html', 'text/html; charset=utf-8'],
    ['/fixture.js', 'fixture.js', 'text/javascript; charset=utf-8']
  ].map(async ([route, file, type]) => [route, {type, bytes: await readFile(new URL(`../runtime/fixtures/native-auth/${file}`, import.meta.url))}])));
  const server = http.createServer((req, res) => {
    const asset = req.method === 'GET' && routes.get(req.url);
    if (!asset) {res.writeHead(404); res.end(); return;}
    res.writeHead(200, {
      'Content-Type': asset.type,
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
    });
    res.end(asset.bytes);
  });
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(0, '127.0.0.1', resolve);});
  return {server, url: `http://localhost:${server.address().port}/`};
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw new Error('This fixture takes no arguments');
  const {server, url} = await startFixture();
  console.log(url);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
}
