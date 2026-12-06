import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export function serveStaticDist(distDir: string, pathname: string, res: http.ServerResponse): boolean {
  if (!fs.existsSync(distDir)) return false;

  const normalized = pathname === '/' ? '/index.html' : pathname;
  const target = path.resolve(distDir, `.${normalized}`);
  const rootResolved = path.resolve(distDir);
  if (!target.startsWith(rootResolved)) return false;

  if (fs.existsSync(target) && fs.statSync(target).isFile()) {
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
    fs.createReadStream(target).pipe(res);
    return true;
  }

  const indexHtml = path.join(rootResolved, 'index.html');
  if (fs.existsSync(indexHtml)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(indexHtml).pipe(res);
    return true;
  }
  return false;
}
