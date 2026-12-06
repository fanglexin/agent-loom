import type http from 'node:http';

export class SseHub {
  private readonly clients = new Set<http.ServerResponse>();
  private readonly heartbeatTimer: NodeJS.Timeout;

  constructor(heartbeatMs: number = 25_000) {
    this.heartbeatTimer = setInterval(() => {
      for (const res of this.clients) {
        try {
          res.write(': heartbeat\n\n');
        } catch {
          this.clients.delete(res);
        }
      }
    }, heartbeatMs);
    this.heartbeatTimer.unref();
  }

  subscribe(req: http.IncomingMessage, res: http.ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, at: new Date().toISOString() })}\n\n`);
    this.clients.add(res);
    req.on('close', () => {
      this.clients.delete(res);
    });
  }

  broadcast(event: string, payload: unknown): void {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.clients) {
      try {
        res.write(chunk);
      } catch {
        this.clients.delete(res);
      }
    }
  }

  close(): void {
    clearInterval(this.heartbeatTimer);
    for (const res of this.clients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
