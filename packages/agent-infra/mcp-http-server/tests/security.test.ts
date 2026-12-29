import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import getPort from 'get-port';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  startSseAndStreamableHttpMcpServer,
  type McpServerEndpoint,
} from '../src/startServer.js';
import { isLoopbackHost } from '../src/security.js';

const TOKEN = 'test-token';
type Params = Parameters<typeof startSseAndStreamableHttpMcpServer>[0];

describe('HTTP server access control', () => {
  let endpoint: McpServerEndpoint | undefined;
  const createMcpServer = vi.fn(async () => {
    const server = new Server(
      { name: 'test', version: '1.0.0' },
      { capabilities: { tools: {} } },
    );
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [],
    }));
    return server;
  });

  const start = async (options: Partial<Params> = {}) => {
    endpoint = await startSseAndStreamableHttpMcpServer({
      port: await getPort(),
      createMcpServer,
      ...options,
    });
    return endpoint;
  };

  // node:http, because fetch does not allow the Host header to be set
  const send = (
    port: number,
    headers: Record<string, string> = {},
    { path = '/mcp', method = 'POST', address = '127.0.0.1', body = '' } = {},
  ) =>
    new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: address,
          port,
          path,
          method,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            ...headers,
          },
        },
        (res) => {
          resolve(res.statusCode!);
          res.destroy();
        },
      );
      req.on('error', reject);
      req.end(
        body ||
          (method === 'POST'
            ? JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
            : undefined),
      );
    });

  beforeEach(() => {
    vi.stubEnv('MCP_HTTP_AUTH_TOKEN', undefined);
    createMcpServer.mockClear();
  });

  afterEach(() => {
    endpoint?.close();
    endpoint = undefined;
    vi.unstubAllEnvs();
  });

  it('listens only on this machine by default', async () => {
    const { url, port } = await start();
    expect(url).toBe(`http://127.0.0.1:${port}/mcp`);
    expect(await send(port)).toBe(200);

    const external = Object.values(networkInterfaces())
      .flat()
      .find((item) => item && !item.internal && item.family === 'IPv4');
    if (external) {
      await expect(
        send(port, {}, { address: external.address }),
      ).rejects.toThrow(/ECONNREFUSED/);
    }
  });

  it.each(['0.0.0.0', '::', '192.168.1.5', 'example.com'])(
    'refuses to start on %s without a token',
    async (host) => {
      await expect(start({ host })).rejects.toThrow(/without a token/);
    },
  );

  it('treats an empty token as missing', async () => {
    await expect(start({ host: '0.0.0.0', authToken: '' })).rejects.toThrow(
      /without a token/,
    );
  });

  it.each([
    ['localhost', 200],
    ['LOCALHOST', 200],
    ['127.0.0.1', 200],
    ['[::1]', 200],
    ['attacker.example', 403],
    ['localhost.attacker.example', 403],
    ['127.0.0.1.attacker.example', 403],
    ['localhost@attacker.example', 403],
    ['bad host', 403],
  ])('answers Host %j with %i', async (host, status) => {
    const { port } = await start();
    expect(await send(port, { Host: `${host}:${port}` })).toBe(status);
    expect(createMcpServer).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it.each([
    'https://attacker.example',
    'chrome-extension://abcdefghijklmnop',
    'http://localhost:3000',
    'null',
  ])('rejects requests from browser origin %s', async (origin) => {
    const { port } = await start();
    expect(await send(port, { Origin: origin })).toBe(403);
    expect(createMcpServer).not.toHaveBeenCalled();
  });

  it('protects every endpoint, before the body is parsed', async () => {
    const { port } = await start();
    const headers = { Host: 'attacker.example' };
    for (const [method, path] of [
      ['GET', '/sse'],
      ['POST', '/message?sessionId=x'],
      ['GET', '/mcp'],
      ['DELETE', '/mcp'],
    ]) {
      expect(await send(port, headers, { method, path })).toBe(403);
    }
    expect(await send(port, headers, { body: '{bad json' })).toBe(403);
  });

  it('accepts configured hosts and exact origins', async () => {
    const { port } = await start({
      allowedHosts: ['mcp.internal'],
      allowedOrigins: ['http://localhost:3000'],
    });
    expect(await send(port, { Host: 'mcp.internal' })).toBe(200);
    expect(await send(port, { Origin: 'http://localhost:3000' })).toBe(200);
    expect(await send(port, { Origin: 'http://localhost:3001' })).toBe(403);
  });

  it('requires the token on a network address', async () => {
    const { port } = await start({ host: '0.0.0.0', authToken: TOKEN });
    expect(await send(port)).toBe(401);
    expect(await send(port, { Authorization: 'Bearer wrong' })).toBe(401);
    expect(await send(port, { Authorization: TOKEN })).toBe(401);
    expect(createMcpServer).not.toHaveBeenCalled();
    expect(await send(port, { Authorization: `Bearer ${TOKEN}` })).toBe(200);
  });

  it('reads the token from the environment and works with the MCP client', async () => {
    vi.stubEnv('MCP_HTTP_AUTH_TOKEN', TOKEN);
    const { url, port } = await start();
    expect(await send(port)).toBe(401);

    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
      }),
    );
    expect(await client.listTools()).toEqual({ tools: [] });
    await client.close();
  });

  it('recognises loopback addresses', () => {
    for (const host of ['localhost', '127.0.0.1', '127.5.5.5', '::1', '[::1]'])
      expect(isLoopbackHost(host)).toBe(true);
    for (const host of ['0.0.0.0', '::', '127.evil.example', '10.0.0.1'])
      expect(isLoopbackHost(host)).toBe(false);
  });
});
