'use strict';

const DEFAULTS = Object.freeze({
  enabled: false, name: 'Sprout', skin: 'slime', animation: 'idle',
  animationsEnabled: true, reactionsEnabled: true, ambientEnabled: true,
  resting: false, toy: 'ball', soundsEnabled: false, styleAccessory: 'none', friendWavesEnabled: false
});
const choices = Object.freeze({
  skin: new Set(['slime', 'fox', 'bee', 'axolotl', 'misty', 'cat', 'dog', 'wolf', 'rabbit']),
  animation: new Set(['idle', 'walking', 'running', 'sitting', 'sleeping', 'jumping', 'happy', 'excited', 'playful']),
  toy: new Set(['ball', 'feather', 'treat']),
  styleAccessory: new Set(['none', 'bandana', 'flower', 'winter-scarf', 'snowflake-charm'])
});
const controlChars = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;

function validField(key, value) {
  if (!Object.hasOwn(DEFAULTS, key)) return false;
  if (key === 'name') return typeof value === 'string' && value.trim().length > 0 && value.length <= 24 && !controlChars.test(value);
  if (typeof DEFAULTS[key] === 'boolean') return typeof value === 'boolean';
  return choices[key]?.has(value) === true;
}
function persisted(user) {
  const current = user.companionPreferences;
  if (!current || typeof current !== 'object' || Array.isArray(current)) return null;
  const safe = { ...DEFAULTS };
  for (const [key, value] of Object.entries(current)) {
    if (validField(key, value)) safe[key] = value;
  }
  return safe;
}

function companionPreferenceRoutes(app, { data, save, requireAuth, originAllowed, companionCosmetics, onError = () => {} }) {
  const endpoint = '/api/companion/preferences';
  function account(req) {
    const { username, id } = req.minecordUser || {};
    if (typeof username !== 'string' || typeof id !== 'string' || !id || !Object.hasOwn(data.users, username)) return null;
    const user = data.users[username];
    return user.id === id && !user.isBot ? user : null;
  }
  const envelope = user => ({ preferences: persisted(user), cosmetics: companionCosmetics(data, user.id) });

  app.get(endpoint, requireAuth, (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const user = account(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again.' });
    return res.json(envelope(user));
  });

  app.patch(endpoint, requireAuth, (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    const user = account(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again.' });
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({ error: 'Choose valid companion preferences.' });
    const fields = Object.entries(body);
    if (!fields.length || fields.length > Object.keys(DEFAULTS).length || fields.some(([key, value]) => !validField(key, value))) {
      return res.status(400).json({ error: 'Choose valid companion preferences.' });
    }
    const current = persisted(user);
    if (req.get('If-None-Match') === '*' && current) {
      return res.status(412).json({ ...envelope(user), error: 'This account already has synced companion preferences.' });
    }
    const next = { ...(current || DEFAULTS) };
    for (const [key, value] of fields) next[key] = key === 'name' ? value.trim() : value;
    if (current && fields.every(([key]) => current[key] === next[key])) return res.json(envelope(user));

    const hadPrevious = Object.hasOwn(user, 'companionPreferences');
    const previous = user.companionPreferences;
    user.companionPreferences = next;
    try {
      save();
    } catch (error) {
      if (hadPrevious) user.companionPreferences = previous;
      else delete user.companionPreferences;
      onError(error);
      return res.status(503).json({ error: 'Companion settings could not be saved. Try again in a moment.' });
    }
    return res.json(envelope(user));
  });
}

module.exports = { companionPreferenceRoutes };
