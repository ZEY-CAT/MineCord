const crypto = require('node:crypto');

const CREDENTIAL_TTL_SECONDS = 24 * 60 * 60;
const PROPAGATION_WINDOW_MS = 120_000;
const DEFAULT_APP_NAME = 'minecord';
const DEFAULT_STUN = 'stun:stun.relay.metered.ca:80';
const METERED_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

class MeteredDiagnostic extends Error {
  constructor(stage, reason, status) {
    super(`Metered TURN ${stage}: ${reason}${status ? ` (HTTP ${status})` : ''}`);
    this.stage = stage;
    this.status = status;
  }
}

function safeAppName(value) {
  const appName = String(value || DEFAULT_APP_NAME).trim();
  if (!METERED_HOST.test(appName)) return null;
  return appName;
}

function validateIceServers(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('Metered returned an invalid ICE server configuration.');
  }
  const iceServers = value.map(server => {
    if (!server || typeof server !== 'object' || Array.isArray(server)) {
      throw new Error('Metered returned an invalid ICE server configuration.');
    }
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    if (!urls.length || urls.some(url => typeof url !== 'string' || !/^(?:stun|stuns|turn|turns):\S+$/i.test(url))) {
      throw new Error('Metered returned an invalid ICE server configuration.');
    }
    const result = { urls };
    if (server.username !== undefined || server.credential !== undefined) {
      if (typeof server.username !== 'string' || !server.username
        || typeof server.credential !== 'string' || !server.credential) {
        throw new Error('Metered returned incomplete TURN credentials.');
      }
      result.username = server.username;
      result.credential = server.credential;
    }
    return result;
  });
  if (!iceServers.some(server => server.urls.some(url => /^turns?:/i.test(url)) && server.username && server.credential)) {
    throw new Error('Metered returned no authenticated TURN relay.');
  }
  return iceServers;
}

function createMeteredTurnService({ env = process.env, database, fetchImpl = fetch, now = Date.now, onConfigError = console.error }) {
  const appName = safeAppName(env.METERED_APP_NAME);
  const secretKey = String(env.METERED_SECRET_KEY || '').trim();
  const ttlSeconds = CREDENTIAL_TTL_SECONDS;
  const pendingConfigs = new Map();

  // Check if Metered credentials are properly configured
  const isMeteredConfigured = Boolean(appName && secretKey);

  function fallbackConfig(userId) {
    const { createRtcConfig } = require('./turn-config');
    return createRtcConfig(userId, env, now());
  }

  async function requestJson(url, options, stage) {
    if (!isMeteredConfigured) {
      throw new Error('Metered TURN service is not configured');
    }
    let response;
    try {
      response = await fetchImpl(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) });
    } catch (error) {
      throw new MeteredDiagnostic(stage, error.name === 'TimeoutError' ? 'request timed out' : 'network or redirect failure');
    }
    if (!response.ok) throw new MeteredDiagnostic(stage, 'request rejected', response.status);
    try {
      return await response.json();
    } catch {
      throw new MeteredDiagnostic(stage, 'invalid JSON response');
    }
  }

  async function fetchIceServers(apiKey) {
    if (!isMeteredConfigured) {
      throw new Error('Metered TURN service is not configured');
    }
    const url = new URL(`https://${appName}.metered.live/api/v1/turn/credentials`);
    url.searchParams.set('apiKey', apiKey);
    const body = await requestJson(url, { method: 'GET' }, 'ICE lookup');
    try {
      return validateIceServers(body);
    } catch {
      throw new MeteredDiagnostic('ICE lookup', 'invalid or unauthenticated relay configuration');
    }
  }

  async function createCredential(userId) {
    if (!isMeteredConfigured) {
      throw new Error('Metered TURN service is not configured');
    }
    const label = `minecord-${crypto.createHash('sha256').update(String(userId)).digest('hex').slice(0, 24)}`;
    const url = new URL(`https://${appName}.metered.live/api/v1/turn/credential`);
    url.searchParams.set('secretKey', secretKey);
    const createdAt = now();
    const result = await requestJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiryInSeconds: ttlSeconds, label })
    }, 'credential creation');
    if (result?.expiryInSeconds !== undefined && result.expiryInSeconds !== ttlSeconds) {
      throw new MeteredDiagnostic('credential creation', 'unexpected credential expiry');
    }
    if (typeof result?.username !== 'string' || !result.username
      || typeof result.apiKey !== 'string' || !result.apiKey) {
      throw new MeteredDiagnostic('credential creation', 'incomplete credential metadata');
    }
    const credential = {
      username: result.username,
      apiKey: result.apiKey,
      iceServers: null,
      createdAt,
      expiresAt: createdAt + ttlSeconds * 1000
    };
    database.saveMeteredTurnCredential(userId, credential);
    return credential;
  }

  async function ensureCredential(userId) {
    if (!isMeteredConfigured) {
      throw new Error('Metered TURN service is not configured');
    }
    const saved = database.findMeteredTurnCredential(userId);
    if (saved && saved.expires_at > now() + 30_000) {
      return {
        username: saved.username,
        apiKey: saved.api_key,
        iceServers: saved.ice_servers,
        createdAt: saved.created_at,
        expiresAt: saved.expires_at
      };
    }
    return createCredential(userId);
  }

  async function configForUser(userId) {
    if (!isMeteredConfigured) return fallbackConfig(userId);
    const existing = pendingConfigs.get(userId);
    if (existing) return existing;
    const pending = meteredConfigForUser(userId).catch(error => {
      const reason = error instanceof MeteredDiagnostic ? error.message : 'Metered TURN credential storage or internal failure';
      onConfigError(`${reason}. Using fallback ICE configuration.`);
      const config = fallbackConfig(userId);
      config.warnings.unshift('The managed voice relay is temporarily unavailable.');
      return config;
    }).finally(() => pendingConfigs.delete(userId));
    pendingConfigs.set(userId, pending);
    return pending;
  }

  async function meteredConfigForUser(userId) {
    let credential = await ensureCredential(userId);
    if (!credential.iceServers) {
      try {
        credential.iceServers = await fetchIceServers(credential.apiKey);
      } catch (error) {
        // A revoked key can be rejected before its saved expiry. Replace it once,
        // but do not churn through keys that are still within their propagation window.
        if (!(error instanceof MeteredDiagnostic) || error.stage !== 'ICE lookup'
          || ![401, 404].includes(error.status)
          || now() - credential.createdAt < PROPAGATION_WINDOW_MS) throw error;
        credential = await createCredential(userId);
        credential.iceServers = await fetchIceServers(credential.apiKey);
      }
      database.saveMeteredTurnCredential(userId, credential);
    }
    return {
      iceServers: credential.iceServers,
      turn: { configured: true, expiresAt: credential.expiresAt },
      warnings: now() - credential.createdAt < PROPAGATION_WINDOW_MS
        ? ['New Metered TURN credentials can take up to 2 minutes to propagate.']
        : []
    };
  }

  async function usageForUser(userId) {
    if (!isMeteredConfigured) throw new Error('Metered TURN usage monitoring is not configured.');
    const credential = database.findMeteredTurnCredential(userId);
    if (!credential) throw new Error('No Metered TURN credential exists for this account yet.');
    const url = new URL(`https://${appName}.metered.live/api/v1/turn/current_usage_for_user`);
    url.searchParams.set('secretKey', secretKey);
    url.searchParams.set('username', credential.username);
    const result = await requestJson(url, { method: 'GET' }, 'usage lookup');
    if (typeof result.usageInGB !== 'number' || !Number.isFinite(result.usageInGB) || result.usageInGB < 0) {
      throw new Error('Metered returned invalid usage data.');
    }
    return { usageInGB: result.usageInGB, checkedAt: now(), expiresAt: credential.expires_at };
  }

  return {
    configured: isMeteredConfigured,
    configForUser,
    usageForUser
  };
}

module.exports = { createMeteredTurnService, CREDENTIAL_TTL_SECONDS };
