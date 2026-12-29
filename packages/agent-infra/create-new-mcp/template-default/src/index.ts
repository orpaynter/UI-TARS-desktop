#!/usr/bin/env node
import { startSseAndStreamableHttpMcpServer } from 'mcp-http-server';
import { program } from 'commander';
import { randomBytes } from 'node:crypto';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createServer } from './server.js';

program
  .name(process.env.NAME || 'mcp-server-{{name}}')
  .description(process.env.DESCRIPTION || 'MCP server for {{name}}')
  .version(process.env.VERSION || '0.0.1')
  .option('--port <port>', 'port to listen on for SSE and HTTP transport.')
  .action(async (options) => {
    try {
      if (options.port) {
        const token =
          process.env.MCP_HTTP_AUTH_TOKEN || randomBytes(32).toString('hex');
        if (!process.env.MCP_HTTP_AUTH_TOKEN) {
          console.error(
            `Clients must send this header: Authorization: Bearer ${token}`,
          );
          // Newer mcp-http-server versions check this too, so share one token.
          process.env.MCP_HTTP_AUTH_TOKEN = token;
        }
        await startSseAndStreamableHttpMcpServer({
          // The published mcp-http-server listens on every network interface by
          // default and does not check who is calling, so do both here.
          host: '127.0.0.1',
          port: options.port,
          middlewares: [
            (req, res, next) => {
              const localHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(
                req.headers.host ?? '',
              );
              if (!localHost || req.headers.origin !== undefined) {
                res.status(403).end();
                return;
              }
              if (req.headers.authorization !== `Bearer ${token}`) {
                res.status(401).end();
                return;
              }
              next();
            },
          ],
          // @ts-expect-error: CommonJS and ESM compatibility
          createMcpServer: async (req) => {
            const server: McpServer = await createServer();
            return server;
          },
        });
      } else {
        // process.env.${key}
        const server = await createServer();
        const transport = new StdioServerTransport();
        await server.connect(transport);
        console.debug('{{name}} MCP Server running on stdio');
      }
    } catch (error) {
      console.error('Error: ', error);
      process.exit(1);
    }
  });

program.parse();
