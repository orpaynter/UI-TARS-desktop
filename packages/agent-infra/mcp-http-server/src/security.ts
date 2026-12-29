/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

export const DEFAULT_HOST = '127.0.0.1';
export const AUTH_TOKEN_ENV = 'MCP_HTTP_AUTH_TOKEN';
export const ALLOWED_HOSTS_ENV = 'MCP_HTTP_ALLOWED_HOSTS';
export const ALLOWED_ORIGINS_ENV = 'MCP_HTTP_ALLOWED_ORIGINS';

const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '::1'];

export interface SecurityOptions {
  /** Address the server binds to */
  host: string;
  /** Bearer token every request must carry. Undefined turns the check off. */
  authToken?: string;
  /** Extra hostnames accepted in the Host header, without a port */
  allowedHosts?: string[];
  /** Exact browser origins to accept. Default is none. */
  allowedOrigins?: string[];
}

const stripBrackets = (value: string) => value.replace(/^\[(.*)\]$/, '$1');

export function isLoopbackHost(host: string): boolean {
  const value = stripBrackets(host.trim().toLowerCase());
  if (value === 'localhost' || value === '::1') return true;
  return isIP(value) === 4 && value.startsWith('127.');
}

/** Hostname from a Host header, or undefined when it is missing or malformed */
function parseHostname(header: string | undefined): string | undefined {
  if (!header || !/^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(:\d+)?$/i.test(header)) {
    return undefined;
  }
  return stripBrackets(header.replace(/:\d+$/, '').toLowerCase());
}

// Hashing first gives both sides the same length, as timingSafeEqual requires
const digest = (value: string) => createHash('sha256').update(value).digest();

/** Reads a comma-separated environment variable */
export const readList = (name: string): string[] =>
  (process.env[name] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

/**
 * Picks the token clients must send. On this machine one is generated when
 * none is set, because some browser extensions can call localhost without an
 * Origin header. Any other address needs a token chosen by the operator.
 */
export function resolveAuthToken(options: {
  host: string;
  authToken?: string;
  allowUnauthenticated?: boolean;
}): { authToken?: string; generated: boolean } {
  const { host, authToken, allowUnauthenticated } = options;
  if (authToken) return { authToken, generated: false };

  if (!isLoopbackHost(host)) {
    throw new Error(
      `Refusing to listen on "${host}" without a token: anyone on the network could use this server. ` +
        `Set ${AUTH_TOKEN_ENV}, or leave the host unset to stay on this machine.`,
    );
  }
  if (allowUnauthenticated) return { generated: false };
  return { authToken: randomBytes(32).toString('hex'), generated: true };
}

/** The check that must run before anything else on every request */
export function createSecurityMiddleware(options: SecurityOptions) {
  const { host, authToken, allowedHosts = [], allowedOrigins = [] } = options;
  const loopback = isLoopbackHost(host);

  const hostnames = new Set(
    [...LOOPBACK_HOSTNAMES, host, ...allowedHosts].map((value) =>
      stripBrackets(value.trim().toLowerCase()),
    ),
  );
  // Off loopback the server may be reached by names it cannot know, and the
  // token already stops DNS rebinding, so Host is only checked when configured.
  const checkHost = loopback || allowedHosts.length > 0;
  const expectedToken = authToken ? digest(authToken) : undefined;

  return (req: Request, res: Response, next: NextFunction) => {
    const reject = (status: number, message: string) => {
      res.status(status).json({
        jsonrpc: '2.0',
        error: { code: -32000, message },
        id: null,
      });
    };

    if (checkHost) {
      const hostname = parseHostname(req.headers.host);
      if (!hostname || !hostnames.has(hostname)) {
        reject(403, 'Forbidden: Host not allowed');
        return;
      }
    }

    // Web pages and most extensions send Origin. MCP clients do not.
    const { origin } = req.headers;
    if (origin !== undefined && !allowedOrigins.includes(origin)) {
      reject(403, 'Forbidden: Origin not allowed');
      return;
    }

    // Browsers send CORS preflights without credentials. The origin is already
    // checked, and the request that follows still needs the token.
    const isPreflight =
      req.method === 'OPTIONS' &&
      origin !== undefined &&
      req.headers['access-control-request-method'] !== undefined;

    if (expectedToken && !isPreflight) {
      const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
      if (!token || !timingSafeEqual(digest(token), expectedToken)) {
        res.setHeader('WWW-Authenticate', 'Bearer');
        reject(401, 'Unauthorized');
        return;
      }
    }

    next();
  };
}
