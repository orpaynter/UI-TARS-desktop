/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

export const DEFAULT_HOST = '127.0.0.1';
export const AUTH_TOKEN_ENV = 'MCP_HTTP_AUTH_TOKEN';

const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '::1'];

export interface SecurityOptions {
  /** Address the server binds to */
  host: string;
  /** Bearer token every request must carry. Required off loopback. */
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

/**
 * Refuses to expose the server beyond this machine without a token, then
 * returns the check that must run before anything else on every request.
 */
export function createSecurityMiddleware(options: SecurityOptions) {
  const { host, authToken, allowedHosts = [], allowedOrigins = [] } = options;
  const loopback = isLoopbackHost(host);

  if (!loopback && !authToken) {
    throw new Error(
      `Refusing to listen on "${host}" without a token: anyone on the network could use this server. ` +
        `Set ${AUTH_TOKEN_ENV}, or leave the host unset to stay on this machine.`,
    );
  }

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

    // Web pages and browser extensions send Origin. MCP clients do not.
    const { origin } = req.headers;
    if (origin !== undefined && !allowedOrigins.includes(origin)) {
      reject(403, 'Forbidden: Origin not allowed');
      return;
    }

    if (expectedToken) {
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
