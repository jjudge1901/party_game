'use strict';

/* ============================================================
   GameArcade — 8-Layer Security & Host Auth Helpers (server/auth.js)
   Salted scrypt passwords, constant-time invite code checks,
   HMAC-SHA256 HttpOnly cookies, rate limiters, CSP, and
   cloud reverse-proxy loopback kill-switch.
   ============================================================ */

const crypto = require('node:crypto');
const util = require('node:util');

const scryptAsync = util.promisify(crypto.scrypt);

const SESSION_COOKIE_NAME = 'arcade_session';
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

function isCloudMode(env = process.env) {
  return Boolean(
    (env.PUBLIC_ORIGIN && String(env.PUBLIC_ORIGIN).trim().length > 0) ||
    String(env.TRUST_PROXY || '').trim() === '1' ||
    String(env.TRUST_PROXY || '').trim().toLowerCase() === 'true'
  );
}

function getPublicOrigin(env = process.env) {
  const raw = env.PUBLIC_ORIGIN ? String(env.PUBLIC_ORIGIN).trim() : '';
  return raw.replace(/\/+$/, '');
}

const PLACEHOLDER_SESSION_SECRETS = new Set([
  'change_me_in_production_32_chars',
  'your_session_secret_here',
  'secret_key_change_me',
]);

function isPlaceholderSessionSecret(secret) {
  const lower = String(secret || '').trim().toLowerCase();
  if (!lower) return false;
  return PLACEHOLDER_SESSION_SECRETS.has(lower) || /^change[_-]?me/.test(lower);
}

function getSessionSecret(env = process.env, fallbackSecret) {
  const raw = env && typeof env.SESSION_SECRET === 'string' ? env.SESSION_SECRET.trim() : '';
  const isPlaceholder = isPlaceholderSessionSecret(raw);
  if (raw.length >= 16 && !isPlaceholder) {
    return raw;
  }
  if (isCloudMode(env)) {
    throw new Error('SESSION_SECRET must be set to a unique >= 16-character secret in cloud mode (placeholder values are rejected).');
  }
  if (isPlaceholder) {
    console.warn('[Auth] Placeholder SESSION_SECRET detected; using ephemeral random secret for this LAN session.');
  }
  return fallbackSecret;
}

function constantTimeEquals(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || ''), 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(String(b || ''), 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function verifyInviteCode(supplied, expected, { cloudMode = false } = {}) {
  const exp = typeof expected === 'string' ? expected.trim() : '';
  if (!exp) return !cloudMode; // Local LAN convenience only; cloud mode fails closed
  const sup = typeof supplied === 'string' ? supplied.trim() : '';
  if (!sup) return false;
  return constantTimeEquals(sup, exp);
}

function hashPassword(password) {
  const raw = String(password || '');
  if (raw.length < 4 || raw.length > 128) {
    throw new Error('Password or PIN must be between 4 and 128 characters.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(raw, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, storedHash) {
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(String(password || ''), salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

async function hashPasswordAsync(password) {
  const raw = String(password || '');
  if (raw.length < 4 || raw.length > 128) {
    throw new Error('Password or PIN must be between 4 and 128 characters.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(raw, salt, 64)).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

async function verifyPasswordAsync(password, storedHash) {
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = await scryptAsync(String(password || ''), salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signSessionToken(payload, secret) {
  const exp = Date.now() + SESSION_TTL_MS;
  const jti = crypto.randomBytes(12).toString('hex');
  const body = Buffer.from(
    JSON.stringify({ hostId: payload.hostId, username: payload.username, exp, jti }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifySessionToken(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (!constantTimeEquals(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.hostId !== 'number' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const result = Object.create(null);
  if (!cookieHeader || typeof cookieHeader !== 'string') return result;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function buildSessionCookieHeader(token, { secure = false, clear = false } = {}) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    clear ? 'Max-Age=0' : `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function createSessionRevocationStore({ maxEntries = 5000 } = {}) {
  const revoked = new Map();
  const hashToken = (token) => crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');

  function prune(now = Date.now()) {
    for (const [digest, exp] of revoked.entries()) {
      if (exp <= now) revoked.delete(digest);
    }
  }

  return {
    revoke(token, expMs = Date.now() + SESSION_TTL_MS) {
      if (!token || typeof token !== 'string') return;
      const now = Date.now();
      if (revoked.size >= maxEntries) prune(now);
      const digest = hashToken(token);
      revoked.delete(digest);
      revoked.set(digest, Number(expMs) || now + SESSION_TTL_MS);
      while (revoked.size > maxEntries) {
        const oldest = revoked.keys().next().value;
        if (oldest === undefined) break;
        revoked.delete(oldest);
      }
    },
    isRevoked(token, now = Date.now()) {
      if (!token || typeof token !== 'string') return false;
      const digest = hashToken(token);
      const exp = revoked.get(digest);
      if (exp === undefined) return false;
      if (exp <= now) {
        revoked.delete(digest);
        return false;
      }
      return true;
    },
    size() {
      return revoked.size;
    },
  };
}

function createRateLimiter({ max, windowMs, maxKeys = 5000 }) {
  const hits = new Map();
  let lastSweepAt = 0;

  function prune(key, now) {
    const list = hits.get(key);
    if (!list) return [];
    const kept = list.filter((ts) => now - ts < windowMs);
    if (kept.length === 0) hits.delete(key);
    else hits.set(key, kept);
    return kept;
  }

  function sweep(now = Date.now()) {
    for (const [key, list] of hits.entries()) {
      const kept = list.filter((ts) => now - ts < windowMs);
      if (kept.length === 0) hits.delete(key);
      else if (kept.length !== list.length) hits.set(key, kept);
    }
    lastSweepAt = now;
  }

  return {
    isBlocked(key, now = Date.now()) {
      if (now - lastSweepAt >= windowMs) sweep(now);
      return prune(String(key || 'unknown'), now).length >= max;
    },
    recordFailure(key, now = Date.now()) {
      if (now - lastSweepAt >= windowMs || hits.size >= maxKeys) {
        sweep(now);
      }
      const k = String(key || 'unknown');
      const list = prune(k, now);
      list.push(now);
      hits.delete(k);
      hits.set(k, list);
      while (hits.size > maxKeys) {
        const oldestKey = hits.keys().next().value;
        if (oldestKey === undefined) break;
        hits.delete(oldestKey);
      }
      return { count: list.length, blocked: list.length >= max };
    },
    reset(key) {
      hits.delete(String(key || 'unknown'));
    },
    sweep,
    size() {
      return hits.size;
    },
  };
}

function getTrustedProxyHops(env = process.env) {
  const raw = env && env.TRUST_PROXY !== undefined ? String(env.TRUST_PROXY).trim() : '';
  const parsed = Number.parseInt(raw, 10);
  if (Number.isInteger(parsed) && parsed > 0) return parsed;
  return 1;
}

function getClientIp(reqOrSocket, env = process.env) {
  if (!reqOrSocket) return 'unknown';
  if (reqOrSocket.ip) return String(reqOrSocket.ip);
  const headers = (reqOrSocket.headers || (reqOrSocket.handshake && reqOrSocket.handshake.headers) || {});
  if (isCloudMode(env)) {
    const flyIp = typeof headers['fly-client-ip'] === 'string' ? headers['fly-client-ip'].trim() : '';
    if (flyIp) return flyIp;
    const xff = typeof headers['x-forwarded-for'] === 'string' ? headers['x-forwarded-for'] : '';
    if (xff) {
      const parts = xff.split(',').map((part) => part.trim()).filter(Boolean);
      if (parts.length > 0) {
        const hops = getTrustedProxyHops(env);
        return parts[Math.max(0, parts.length - hops)];
      }
    }
  }
  if (reqOrSocket.socket && reqOrSocket.socket.remoteAddress) {
    return String(reqOrSocket.socket.remoteAddress);
  }
  if (reqOrSocket.handshake && reqOrSocket.handshake.address) {
    return String(reqOrSocket.handshake.address);
  }
  return 'unknown';
}

function isAllowedOrigin(origin, allowedOrigins, env = process.env) {
  const publicOrigin = getPublicOrigin(env);
  if (publicOrigin) {
    if (!origin) return true; // Same-origin navigations / non-browser health checks
    return origin.replace(/\/+$/, '') === publicOrigin;
  }
  if (!origin) return true;
  return allowedOrigins.has(origin.replace(/\/+$/, ''));
}

function securityHeadersMiddleware(env = process.env) {
  const cloud = isCloudMode(env);
  return function applySecurityHeaders(_req, res, next) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'; frame-ancestors 'none'"
    );
    if (cloud) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  };
}

function verifyPostOriginMiddleware(allowedOrigins, env = process.env) {
  return function checkPostOrigin(req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      return next();
    }
    const origin = req.headers && req.headers.origin;
    if (origin && !isAllowedOrigin(origin, allowedOrigins, env)) {
      return res.status(403).json({ error: 'Origin not allowed' });
    }
    return next();
  };
}

module.exports = {
  SESSION_COOKIE_NAME,
  isCloudMode,
  getPublicOrigin,
  getSessionSecret,
  constantTimeEquals,
  verifyInviteCode,
  hashPassword,
  verifyPassword,
  hashPasswordAsync,
  verifyPasswordAsync,
  signSessionToken,
  verifySessionToken,
  parseCookies,
  buildSessionCookieHeader,
  createSessionRevocationStore,
  createRateLimiter,
  getClientIp,
  isAllowedOrigin,
  securityHeadersMiddleware,
  verifyPostOriginMiddleware,
};
