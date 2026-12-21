'use strict';

/* ============================================================
   GameArcade — HTTP Security Middleware, Origins & Rate Limits
   Separated from server/auth.js (S11) so network/HTTP guards
   stay decoupled from password hashing and session crypto.
   ============================================================ */

function getTrustedProxyHops(env = process.env) {
  if (!env) return 0;
  const raw = typeof env.TRUST_PROXY === 'string'
    ? env.TRUST_PROXY.trim()
    : (typeof env.TRUST_PROXY === 'number' && Number.isInteger(env.TRUST_PROXY) ? String(env.TRUST_PROXY) : '');
  if (!raw) return 0;
  if (raw.toLowerCase() === 'true') return 1;
  if (/^\d+$/.test(raw)) {
    const parsed = Number.parseInt(raw, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

function isCloudMode(env = process.env) {
  return Boolean(getPublicOrigin(env).length > 0 || getTrustedProxyHops(env) > 0);
}

function getPublicOrigin(env = process.env) {
  const raw = env && typeof env.PUBLIC_ORIGIN === 'string' ? env.PUBLIC_ORIGIN.trim() : '';
  if (raw) return raw.replace(/\/+$/, '');
  // L10: Render injects RENDER_EXTERNAL_URL and Fly injects FLY_APP_NAME automatically
  const renderUrl = env && typeof env.RENDER_EXTERNAL_URL === 'string' ? env.RENDER_EXTERNAL_URL.trim() : '';
  if (/^https?:\/\//i.test(renderUrl)) return renderUrl.replace(/\/+$/, '');
  const flyApp = env && typeof env.FLY_APP_NAME === 'string' ? env.FLY_APP_NAME.trim() : '';
  if (/^[a-zA-Z0-9-]+$/.test(flyApp)) return `https://${flyApp}.fly.dev`;
  return '';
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
      const sweepCooldownMs = Math.min(windowMs, 1000);
      if (now - lastSweepAt >= windowMs || (hits.size >= maxKeys && now - lastSweepAt >= sweepCooldownMs)) {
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

function getClientIp(reqOrSocket, env = process.env) {
  if (!reqOrSocket) return 'unknown';
  if (reqOrSocket.ip) return String(reqOrSocket.ip);
  const headers = (reqOrSocket.headers || (reqOrSocket.handshake && reqOrSocket.handshake.headers) || {});
  if (isCloudMode(env)) {
    const onFly = Boolean(env && typeof env.FLY_APP_NAME === 'string' && env.FLY_APP_NAME.trim().length > 0);
    const flyIp = onFly && typeof headers['fly-client-ip'] === 'string' ? headers['fly-client-ip'].trim() : '';
    if (flyIp) return flyIp;
    const xff = typeof headers['x-forwarded-for'] === 'string' ? headers['x-forwarded-for'] : '';
    if (xff) {
      const parts = xff.split(',').map((part) => part.trim()).filter(Boolean);
      if (parts.length > 0) {
        const hops = getTrustedProxyHops(env) || 1;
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
    if (origin) {
      if (!isAllowedOrigin(origin, allowedOrigins, env)) {
        return res.status(403).json({ error: 'Origin not allowed' });
      }
      return next();
    }
    const referer = req.headers && req.headers.referer;
    if (referer) {
      let refOrigin = '';
      try {
        refOrigin = new URL(referer).origin;
      } catch {
        return res.status(403).json({ error: 'Origin not allowed' });
      }
      if (!isAllowedOrigin(refOrigin, allowedOrigins, env)) {
        return res.status(403).json({ error: 'Origin not allowed' });
      }
    }
    return next();
  };
}

module.exports = {
  isCloudMode,
  getTrustedProxyHops,
  getPublicOrigin,
  createRateLimiter,
  getClientIp,
  isAllowedOrigin,
  securityHeadersMiddleware,
  verifyPostOriginMiddleware,
};
