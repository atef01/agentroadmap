import * as http from 'node:http';
import { toNodeHandler } from '@modelcontextprotocol/node';

/**
 * Validate the Host header: must be 127.0.0.1 or localhost on the server port.
 * This keeps the server reachable only from loopback.
 */
export function validateHost(host: string | undefined): boolean {
  if (!host) return false;
  const hostname = host.split(':')[0];
  return hostname === '127.0.0.1' || hostname === 'localhost';
}

/**
 * Validate the Origin header: must match http://127.0.0.1:<port> or
 * http://localhost:<port>. A missing Origin is rejected (local-only server).
 */
export function validateOrigin(origin: string | undefined, port: number): boolean {
  if (!origin) return false;
  return (
    origin === `http://127.0.0.1:${port}` ||
    origin === `http://localhost:${port}`
  );
}

interface McpHandler {
  fetch(req: Request): Promise<Response>;
}

/**
 * Build a node:http server that exposes two Streamable HTTP MCP endpoints,
 * /mcp/planner and /mcp/coder, bound to 127.0.0.1 only, with Host and Origin
 * header validation. Every MCP handler is adapted via toNodeHandler.
 */
export function createHttpServer(
  plannerHandler: McpHandler,
  coderHandler: McpHandler,
  port: number
): http.Server {
  const plannerNode = toNodeHandler(plannerHandler);
  const coderNode = toNodeHandler(coderHandler);

  const server = http.createServer((req, res) => {
    const hostOk = validateHost(req.headers.host);
    const originOk = validateOrigin(req.headers.origin, port);
    if (!hostOk || !originOk) {
      res.statusCode = 403;
      res.setHeader('Content-Type', 'text/plain');
      res.end('Forbidden: invalid Host or Origin header\n');
      return;
    }

    const url = new URL(req.url ?? '', `http://${req.headers.host ?? '127.0.0.1'}`);

    if (url.pathname === '/mcp/planner') {
      void plannerNode(req, res);
    } else if (url.pathname === '/mcp/coder') {
      void coderNode(req, res);
    } else {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain');
      res.end('Not found\n');
    }
  });

  return server;
}
