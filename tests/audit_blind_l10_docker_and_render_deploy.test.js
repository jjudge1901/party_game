'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const auth = require('../server/auth');

test('Blind L10: getPublicOrigin auto-detects RENDER_EXTERNAL_URL and FLY_APP_NAME while preferring explicit PUBLIC_ORIGIN', () => {
  const localAllowed = new Set(['http://localhost:3000']);

  // 1. Explicit PUBLIC_ORIGIN always wins
  assert.equal(
    auth.getPublicOrigin({
      PUBLIC_ORIGIN: 'https://play.custom.example/',
      RENDER_EXTERNAL_URL: 'https://game-arcade.onrender.com',
      FLY_APP_NAME: 'wedge-wars-arcade',
    }),
    'https://play.custom.example'
  );

  // 2. Render default deploy: RENDER_EXTERNAL_URL unblocks exact Render origin while blocking evil origins
  const renderEnv = { TRUST_PROXY: '1', RENDER_EXTERNAL_URL: 'https://game-arcade.onrender.com/' };
  assert.equal(auth.getPublicOrigin(renderEnv), 'https://game-arcade.onrender.com');
  assert.equal(auth.isCloudMode(renderEnv), true);
  assert.equal(auth.isAllowedOrigin('https://game-arcade.onrender.com', localAllowed, renderEnv), true);
  assert.equal(auth.isAllowedOrigin('https://evil.example', localAllowed, renderEnv), false);

  // 3. Fly default deploy: FLY_APP_NAME derives https://<app>.fly.dev and rejects malformed names
  const flyEnv = { TRUST_PROXY: '1', FLY_APP_NAME: 'wedge-wars-arcade' };
  assert.equal(auth.getPublicOrigin(flyEnv), 'https://wedge-wars-arcade.fly.dev');
  assert.equal(auth.isAllowedOrigin('https://wedge-wars-arcade.fly.dev', localAllowed, flyEnv), true);
  assert.equal(auth.isAllowedOrigin('https://evil.example', localAllowed, flyEnv), false);
  assert.equal(auth.getPublicOrigin({ FLY_APP_NAME: 'bad.host/evil' }), '');

  // 4. Plain LAN stays local
  assert.equal(auth.getPublicOrigin({}), '');
  assert.equal(auth.isCloudMode({}), false);
});

test('Run 12 Docker: Dockerfile strips CRLF, chmods docker-entrypoint.sh, and entrypoint drops to non-root node after chown', () => {
  const root = path.join(__dirname, '..');
  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  const entrypoint = fs.readFileSync(path.join(root, 'docker-entrypoint.sh'), 'utf8');

  assert.ok(dockerfile.includes('ENTRYPOINT ["/app/docker-entrypoint.sh"]'));
  assert.ok(dockerfile.includes('chmod +x /app/docker-entrypoint.sh'));
  assert.ok(dockerfile.includes("sed -i 's/\\r$//' /app/docker-entrypoint.sh"), 'Dockerfile must guard against Windows CRLF checkouts');
  assert.match(entrypoint, /^#!\/bin\/sh/m);
  assert.match(entrypoint, /chown -R node:node "\$DATA_PATH"/);
  assert.match(entrypoint, /setpriv --reuid=node --regid=node --init-groups -- "\$@"/);
});
