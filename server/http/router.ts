import type http from 'node:http';
import { AppError } from '../storage/repository.js';

export interface RouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  params: Record<string, string>;
  readJson: <T = Record<string, any>>() => Promise<T>;
  json: (status: number, data: unknown) => void;
}

export type RouteHandler = (ctx: RouteContext) => Promise<void> | void;

interface CompiledRoute {
  method: string;
  regex: RegExp;
  paramNames: string[];
  handler: RouteHandler;
}

export function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

export function readJsonBody<T = Record<string, any>>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8').trim();
      if (!raw) return resolve({} as T);
      try {
        resolve(JSON.parse(raw) as T);
      } catch {
        reject(new AppError('VALIDATION_ERROR', '请求体不是有效的 JSON', 400));
      }
    });
    req.on('error', reject);
  });
}

export class HttpRouter {
  private readonly routes: CompiledRoute[] = [];

  add(method: string, pattern: string, handler: RouteHandler): void {
    const paramNames: string[] = [];
    const regexStr = pattern.replace(/:([a-zA-Z0-9_]+)/g, (_, name: string) => {
      paramNames.push(name);
      return '([^/]+)';
    });
    this.routes.push({
      method: method.toUpperCase(),
      regex: new RegExp(`^${regexStr}$`),
      paramNames,
      handler,
    });
  }

  get(pattern: string, handler: RouteHandler): void {
    this.add('GET', pattern, handler);
  }
  post(pattern: string, handler: RouteHandler): void {
    this.add('POST', pattern, handler);
  }
  put(pattern: string, handler: RouteHandler): void {
    this.add('PUT', pattern, handler);
  }
  patch(pattern: string, handler: RouteHandler): void {
    this.add('PATCH', pattern, handler);
  }
  delete(pattern: string, handler: RouteHandler): void {
    this.add('DELETE', pattern, handler);
  }

  async dispatch(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
    const method = (req.method || 'GET').toUpperCase();
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = url.pathname.match(r.regex);
      if (!m) continue;

      const params: Record<string, string> = {};
      r.paramNames.forEach((name, idx) => {
        params[name] = decodeURIComponent(m[idx + 1] || '');
      });

      try {
        await r.handler({
          req,
          res,
          url,
          params,
          readJson: <T = Record<string, any>>() => readJsonBody<T>(req),
          json: (status, data) => sendJson(res, status, data),
        });
      } catch (err) {
        if (err instanceof AppError) {
          sendJson(res, err.statusCode, { error: err.message, code: err.code });
        } else {
          sendJson(res, 500, { error: (err as Error).message || 'Internal Server Error' });
        }
      }
      return true;
    }
    return false;
  }
}
