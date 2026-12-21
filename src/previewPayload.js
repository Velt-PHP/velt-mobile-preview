function extractPreviewMessage(payload) {
  if (!payload || typeof payload !== 'object') {
    return 'Welcome!';
  }

  if (typeof payload.message === 'string' && payload.message !== '') {
    return payload.message;
  }

  const queue = Array.isArray(payload.components) ? [...payload.components] : [];

  while (queue.length > 0) {
    const component = queue.shift();

    if (!component || typeof component !== 'object') {
      continue;
    }

    if (component.type === 'Text') {
      if (typeof component.value === 'string' && component.value !== '') {
        return component.value;
      }

      if (typeof component.text === 'string' && component.text !== '') {
        return component.text;
      }

      if (
        component.props &&
        typeof component.props.value === 'string' &&
        component.props.value !== ''
      ) {
        return component.props.value;
      }
    }

    if (Array.isArray(component.children)) {
      queue.push(...component.children);
    }
  }

  return 'Welcome!';
}

function validatePreviewContract(payload) {
  if (!payload || typeof payload !== 'object') {
    return false;
  }

  if (typeof payload.protocolVersion !== 'string') {
    return false;
  }

  const majorVersion = Number.parseInt(payload.protocolVersion.split('.')[0], 10);
  if (majorVersion !== 1) {
    return false;
  }

  return Array.isArray(payload.components) && Array.isArray(payload.capabilities);
}

const CLIENT_CAPABILITIES = ['authenticated', 'session_resume', 'event_ack'];

function parsePreviewUrl(value) {
  const url = new URL(value);
  const match = url.pathname.match(/\/api\/preview\/([a-f0-9]{12})$/i);
  if (!match) throw new Error('Invalid preview QR URL.');
  const token = {};
  for (const key of ['session_id', 'nonce', 'timestamp', 'expires_at', 'signature']) {
    const entry = url.searchParams.get(key);
    if (entry === null) throw new Error('Preview QR is missing its authentication token.');
    token[key] = key === 'timestamp' || key === 'expires_at' ? Number(entry) : entry;
  }
  return { url, sessionId: match[1], token };
}

function createPreviewClient(value, onToken) {
  const { url, sessionId, token: initialToken } = parsePreviewUrl(value);
  let token = initialToken;
  let sequence = 0;
  const authQuery = () => new URLSearchParams(token).toString();
  async function request(path, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(new URL(`${path}?${authQuery()}`, url.origin), { ...options, signal: controller.signal });
      const rotated = response.headers.get('X-Preview-Token');
      if (rotated) {
        token = JSON.parse(atob(rotated));
        onToken?.(token);
      }
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const code = data?.error?.code;
        if (response.status === 401) throw new Error('Preview authentication expired. Scan a new QR code.');
        if (response.status === 410) throw new Error('Preview session expired. Scan a new QR code.');
        if (response.status === 422) throw new Error(code === 'PROTOCOL_MISMATCH' ? 'Incompatible preview protocol.' : 'Preview request was rejected.');
        throw new Error(data?.error?.message || 'Unable to load preview.');
      }
      return response;
    } finally {
      clearTimeout(timeout);
    }
  }
  return {
    async connect() {
      const negotiated = await request(`/api/session/${sessionId}/negotiate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ protocolVersion: '1.0.0', capabilities: CLIENT_CAPABILITIES }),
      });
      const result = await negotiated.json();
      if (!Array.isArray(result.capabilities)) throw new Error('Server returned invalid protocol negotiation.');
      sequence = Number.isInteger(result.sequence) ? result.sequence : 0;
      if (result.capabilities.includes('session_resume')) await this.resume();
      const preview = await request(`/api/preview/${sessionId}`);
      return { payload: await preview.json(), capabilities: result.capabilities };
    },
    async heartbeat() {
      await request(`/api/session/${sessionId}/heartbeat`, { method: 'POST' });
    },
    async resume() {
      const response = await request(`/api/session/${sessionId}/resume`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sequence }),
      });
      const result = await response.json();
      sequence = result.sequence;
      return result;
    },
  };
}

module.exports = {
  extractPreviewMessage,
  validatePreviewContract,
  createPreviewClient,
};
