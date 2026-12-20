'use strict';

/* ============================================================
   GameArcade — 8-Layer Security & Host Auth Helpers (server/auth.js)
   Salted scrypt passwords, constant-time invite code checks,
   HMAC-SHA256 HttpOnly cookies, rate limiters, CSP, and
   cloud reverse-proxy loopback kill-switch.
   ============================================================ */

const crypto = require('node:crypto');
const util = require('node:util');
const httpSecurity = require('./httpSecurity');
const { isCloudMode } = httpSecurity;

const scryptAsync = util.promisify(crypto.scrypt);

const SESSION_COOKIE_NAME = 'arcade_session';
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
// L2: Valid scrypt-format hash used when an unknown username logs in so both paths perform equal scrypt work.
const DUMMY_PASSWORD_HASH = `scrypt$00000000000000000000000000000000$${'0'.repeat(128)}`;

const PLACEHOLDER_SESSION_SECRETS = new Set([
  'change_me_in_production_32_chars',
  'your_session_secret_here',
  'secret_key_change_me',
]);

function isPlaceholderSessionSecret(secret) {
  if (typeof secret !== 'string') return false;
  const lower = secret.trim().toLowerCase();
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
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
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
  const raw = typeof password === 'string' ? password : '';
  if (raw.length < 4 || raw.length > 128) {
    throw new Error('Password or PIN must be between 4 and 128 characters.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(raw, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

async function hashPasswordAsync(password) {
  const raw = typeof password === 'string' ? password : '';
  if (raw.length < 4 || raw.length > 128) {
    throw new Error('Password or PIN must be between 4 and 128 characters.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(raw, salt, 64)).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

async function verifyPasswordAsync(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = await scryptAsync(password, salt, 64);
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
  let lastPruneAt = 0;
  const hashToken = (token) => crypto.createHash('sha256').update(typeof token === 'string' ? token : '', 'utf8').digest('hex');

  function prune(now = Date.now()) {
    for (const [digest, exp] of revoked.entries()) {
      if (exp <= now) revoked.delete(digest);
    }
    lastPruneAt = now;
  }

  return {
    revoke(token, expMs = Date.now() + SESSION_TTL_MS) {
      if (!token || typeof token !== 'string') return;
      const now = Date.now();
      if (revoked.size >= maxEntries && now - lastPruneAt >= 1000) prune(now);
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

module.exports = Object.assign(
  {
    SESSION_COOKIE_NAME,
    DUMMY_PASSWORD_HASH,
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
  },
  httpSecurity
);
