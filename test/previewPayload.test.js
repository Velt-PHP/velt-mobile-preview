const assert = require('node:assert/strict');
const test = require('node:test');
const { extractPreviewMessage, validatePreviewContract, createPreviewClient } = require('../src/previewPayload');

test('extracts the first Text component value from a Velt preview payload', () => {
  const payload = {
    schemaVersion: '1.0',
    protocolVersion: '1.0.0',
    capabilities: ['authenticated'],
    screen: 'home',
    components: [
      {
        type: 'Text',
        value: 'Welcome!',
      },
    ],
  };

  assert.equal(extractPreviewMessage(payload), 'Welcome!');
});

test('falls back to Welcome when the payload is empty', () => {
  assert.equal(extractPreviewMessage(null), 'Welcome!');
});

test('accepts protocol version 1 preview contracts', () => {
  assert.equal(validatePreviewContract({
    protocolVersion: '1.0.0',
    capabilities: [],
    components: [],
  }), true);
});

test('rejects unknown major protocol versions', () => {
  assert.equal(validatePreviewContract({
    protocolVersion: '2.0.0',
    capabilities: [],
    components: [],
  }), false);
});

test('client negotiates before requesting the UI snapshot and renews auth token', async () => {
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    const body = String(url).includes('/negotiate')
      ? { protocolVersion: '1.0.0', capabilities: ['authenticated'], sequence: 0 }
      : { protocolVersion: '1.0.0', capabilities: ['authenticated'], components: [] };
    return {
      ok: true,
      headers: { get: (name) => name === 'X-Preview-Token' ? Buffer.from(JSON.stringify({ session_id: 'abcdef123456', nonce: 'new', timestamp: 2, expires_at: 3, signature: 'sig' })).toString('base64') : null },
      json: async () => body,
    };
  };
  const client = createPreviewClient('http://localhost/api/preview/abcdef123456?session_id=abcdef123456&nonce=old&timestamp=1&expires_at=3&signature=sig');
  const { payload } = await client.connect();
  assert.equal(payload.protocolVersion, '1.0.0');
  assert.match(calls[0].url, /\/api\/session\/abcdef123456\/negotiate/);
  assert.match(calls[1].url, /nonce=new/);
});

test('client rejects QR URLs without the signed session token', () => {
  assert.throws(() => createPreviewClient('http://localhost/api/preview/abcdef123456'), /missing its authentication token/);
});
