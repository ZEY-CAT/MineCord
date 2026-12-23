const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { ROLES, ROLE_LABELS } = require('./roles');
const { resolveDatabasePath, usesPostgres } = require('./database-config');

const postgres = usesPostgres();
function openSqliteDatabase() {
  const dbFile = resolveDatabasePath(process.env, __dirname);
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const database = new DatabaseSync(dbFile);
  database.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  return database;
}

const db = postgres ? require('./postgres-database').openPostgresDatabase() : openSqliteDatabase();
const schema = `
  CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
    avatar TEXT NOT NULL DEFAULT '', minecraft TEXT, show_game_activity INTEGER NOT NULL DEFAULT 1,
    role TEXT NOT NULL DEFAULT 'member', onboarding_completed_at INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_identities (
    provider TEXT NOT NULL, provider_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (provider, provider_id)
  );
  CREATE TABLE IF NOT EXISTS friends (
    user_a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL, requested_by TEXT NOT NULL REFERENCES users(id),
    PRIMARY KEY (user_a, user_b), CHECK (user_a < user_b)
  );
  CREATE TABLE IF NOT EXISTS servers (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '', owner_id TEXT
  );
  CREATE TABLE IF NOT EXISTS server_members (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (server_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS channels (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
    PRIMARY KEY (server_id, id)
  );
  CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS conversation_members (
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (conversation_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY, sender_id TEXT NOT NULL REFERENCES users(id),
    server_id TEXT, channel_id TEXT, conversation_id TEXT REFERENCES conversations(id),
    text TEXT NOT NULL, created_at INTEGER NOT NULL,
    FOREIGN KEY (server_id, channel_id) REFERENCES channels(server_id, id),
    CHECK ((conversation_id IS NOT NULL AND server_id IS NULL AND channel_id IS NULL)
        OR (conversation_id IS NULL AND server_id IS NOT NULL AND channel_id IS NOT NULL))
  );
  CREATE INDEX IF NOT EXISTS messages_channel_time ON messages(server_id, channel_id, created_at);
  CREATE INDEX IF NOT EXISTS messages_conversation_time ON messages(conversation_id, created_at);
  CREATE TABLE IF NOT EXISTS invites (
    code TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id),
    created_by TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_states (
    state TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS native_auth_handoffs (
    code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_state TEXT NOT NULL, code_challenge TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS game_activity (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, game TEXT NOT NULL,
    started_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, source TEXT NOT NULL,
    player_name TEXT, server_name TEXT, PRIMARY KEY(user_id, game)
  );
  CREATE TABLE IF NOT EXISTS activity_pairings (
    code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS activity_tokens (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS metered_turn_credentials (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    username TEXT NOT NULL UNIQUE, api_key TEXT NOT NULL,
    ice_servers TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS role_audit (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL, actor_id TEXT NOT NULL,
    previous_role TEXT NOT NULL, new_role TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS game_servers (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    edition TEXT NOT NULL CHECK (edition IN ('java', 'bedrock', 'eaglercraft')),
    name TEXT NOT NULL, address TEXT NOT NULL, port INTEGER,
    notes TEXT, favorite INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS game_accounts (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    edition TEXT NOT NULL CHECK (edition IN ('java', 'bedrock', 'eaglercraft')),
    username TEXT NOT NULL, uuid TEXT, xuid TEXT, raw_data TEXT,
    linked_at INTEGER NOT NULL, PRIMARY KEY (user_id, edition)
  );
  CREATE TABLE IF NOT EXISTS eaglercraft_links (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    url TEXT NOT NULL, validated INTEGER NOT NULL DEFAULT 0,
    last_checked INTEGER, created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, url)
  );
  CREATE TABLE IF NOT EXISTS shop_wallets (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    balance INTEGER NOT NULL CHECK (balance >= 0)
  );
  CREATE TABLE IF NOT EXISTS shop_inventory (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL, equipped INTEGER NOT NULL DEFAULT 0, owned_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, item_id)
  );
  CREATE TABLE IF NOT EXISTS shop_transactions (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL, amount INTEGER NOT NULL, kind TEXT NOT NULL,
    idempotency_key TEXT, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS moderation_reports (
    id TEXT PRIMARY KEY, reporter_id TEXT NOT NULL, subject_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('channel', 'dm')),
    message_id TEXT NOT NULL, channel_scope TEXT, message_text TEXT,
    reason TEXT NOT NULL, description TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'dismissed', 'reviewed')),
    created_at INTEGER NOT NULL, resolved_at INTEGER, UNIQUE (reporter_id, message_id)
  );
  CREATE INDEX IF NOT EXISTS moderation_reports_queue ON moderation_reports(status, created_at, id);
  CREATE INDEX IF NOT EXISTS moderation_reports_rate ON moderation_reports(reporter_id, created_at);
  CREATE TABLE IF NOT EXISTS moderation_report_audit (
    report_id TEXT NOT NULL REFERENCES moderation_reports(id), actor_id TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('submitted', 'dismissed', 'reviewed')),
    created_at INTEGER NOT NULL, PRIMARY KEY (report_id, action)
  );
  CREATE TABLE IF NOT EXISTS moderation_report_removals (
    report_id TEXT PRIMARY KEY REFERENCES moderation_reports(id),
    actor_id TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS moderation_extended_reports (
    id TEXT PRIMARY KEY, reporter_id TEXT NOT NULL, subject_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('group', 'user')),
    message_id TEXT, group_scope TEXT, message_text TEXT,
    reason TEXT NOT NULL, description TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'dismissed', 'reviewed')),
    created_at INTEGER NOT NULL, resolved_at INTEGER,
    CHECK ((kind = 'group' AND message_id IS NOT NULL AND group_scope IS NOT NULL) OR
      (kind = 'user' AND message_id IS NULL AND group_scope IS NULL AND message_text IS NULL))
  );
  CREATE INDEX IF NOT EXISTS moderation_extended_queue ON moderation_extended_reports(status, created_at, id);
  CREATE INDEX IF NOT EXISTS moderation_extended_rate ON moderation_extended_reports(reporter_id, created_at);
  CREATE UNIQUE INDEX IF NOT EXISTS moderation_extended_group_key
    ON moderation_extended_reports(reporter_id, group_scope, message_id) WHERE kind = 'group';
  CREATE INDEX IF NOT EXISTS moderation_extended_profile_lookup
    ON moderation_extended_reports(reporter_id, subject_id, created_at) WHERE kind = 'user' AND status = 'pending';
  CREATE TABLE IF NOT EXISTS moderation_extended_audit (
    report_id TEXT NOT NULL REFERENCES moderation_extended_reports(id), actor_id TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('submitted', 'dismissed', 'reviewed')),
    created_at INTEGER NOT NULL, PRIMARY KEY (report_id, action)
  );
  CREATE TABLE IF NOT EXISTS moderation_extended_removals (
    report_id TEXT PRIMARY KEY REFERENCES moderation_extended_reports(id),
    actor_id TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS moderation_server_reports (
    id TEXT PRIMARY KEY, reporter_id TEXT NOT NULL, server_id TEXT NOT NULL,
    reason TEXT NOT NULL, description TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'dismissed', 'reviewed')),
    created_at INTEGER NOT NULL, resolved_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS moderation_server_queue ON moderation_server_reports(status, created_at, id);
  CREATE INDEX IF NOT EXISTS moderation_server_rate ON moderation_server_reports(reporter_id, created_at);
  CREATE INDEX IF NOT EXISTS moderation_server_lookup
    ON moderation_server_reports(reporter_id, server_id, created_at) WHERE status = 'pending';
  CREATE TABLE IF NOT EXISTS moderation_server_audit (
    report_id TEXT NOT NULL REFERENCES moderation_server_reports(id), actor_id TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('submitted', 'dismissed', 'reviewed')),
    created_at INTEGER NOT NULL, PRIMARY KEY (report_id, action)
  );
  CREATE TABLE IF NOT EXISTS account_merge_audit (
    id TEXT PRIMARY KEY, target_user_id TEXT NOT NULL, source_user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL, summary TEXT NOT NULL
  );
`;
if (postgres) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('CREATE SCHEMA IF NOT EXISTS minecord; REVOKE ALL ON SCHEMA minecord FROM PUBLIC;', 'schema access');
    db.exec(schema.replaceAll(/\bINTEGER\b/g, 'BIGINT')
      .replace('CHECK (user_a < user_b)', 'CHECK (user_a COLLATE "C" < user_b COLLATE "C")'), 'schema creation');
    db.exec('COMMIT', 'schema commit');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Preserve the startup error if the connection also failed during cleanup.
    }
    throw error;
  }
} else {
  db.exec(schema);
}
const userColumns = postgres
  ? db.prepare("SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'minecord' AND table_name = 'users'").all().map(column => column.name)
  : db.prepare('PRAGMA table_info(users)').all().map(column => column.name);
if (!userColumns.includes('show_game_activity')) {
  db.exec('ALTER TABLE users ADD COLUMN show_game_activity INTEGER NOT NULL DEFAULT 1');
}
if (!userColumns.includes('role')) {
  db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member'");
}
if (!userColumns.includes('onboarding_completed_at')) {
  db.exec('ALTER TABLE users ADD COLUMN onboarding_completed_at INTEGER');
}

function run(sql, ...values) {
  return db.prepare(sql).run(...values);
}

let lastSavedState;

function assertFreshSnapshot() {
  if (!postgres) return;
  const currentState = db.prepare('SELECT value FROM app_state WHERE id = 1').get()?.value;
  if (currentState !== lastSavedState) {
    // A rolling deployment must never replace newer state with an older copy.
    setImmediate(() => process.exit(1));
    throw new Error('MineCord state changed in another process. Restarting to reload it.');
  }
}

function persistChatMutation(state, project) {
  const serialized = JSON.stringify(state);
  db.exec('BEGIN IMMEDIATE');
  try {
    assertFreshSnapshot();
    project?.();
    run('INSERT INTO app_state(id, value) VALUES(1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value', serialized);
    db.exec('COMMIT');
    if (postgres) lastSavedState = serialized;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* Keep the original failure. */ }
    throw error;
  }
}

function appendChatMessage(state, scope, item) {
  persistChatMutation(state, () => {
    // Group DMs are snapshot-only, matching the existing full-state writer.
    if (scope.startsWith('gdm:')) return;
    const sender = state.users[item.from]?.id;
    let serverId = null, channelId = null, conversationId = null;
    if (scope.startsWith('dm:')) {
      conversationId = scope;
      const [first, second] = scope.slice(3).split('::');
      const a = state.users[first]?.id, b = state.users[second]?.id;
      if (!a || !b || a === b) throw new Error('Invalid DM participants for persistence.');
      run('INSERT INTO conversations(id, created_at) VALUES(?, ?) ON CONFLICT DO NOTHING', scope, item.at);
      run('INSERT INTO conversation_members(conversation_id, user_id) VALUES(?, ?), (?, ?) ON CONFLICT DO NOTHING', scope, a, scope, b);
    } else {
      const separator = scope.indexOf(':');
      serverId = scope.slice(0, separator);
      channelId = scope.slice(separator + 1);
    }
    run('INSERT INTO messages(id, sender_id, server_id, channel_id, conversation_id, text, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)',
      item.id, sender, serverId, channelId, conversationId, item.text, item.at);
  });
}

function deleteChannelMessage(state, serverId, channelId, messageId) {
  persistChatMutation(state, () => {
    const stored = db.prepare('SELECT server_id, channel_id, conversation_id FROM messages WHERE id = ?').get(messageId);
    // A legacy snapshot-only message can lack a projected row. An existing row
    // belonging to a different scope must never be removed or silently split.
    if (!stored) return;
    if (stored.server_id !== serverId || stored.channel_id !== channelId || stored.conversation_id !== null) {
      throw new Error('The stored message does not belong to this channel.');
    }
    const removed = run('DELETE FROM messages WHERE id = ? AND server_id = ? AND channel_id = ? AND conversation_id IS NULL',
      messageId, serverId, channelId);
    if (Number(removed.changes) !== 1) throw new Error('The message could not be deleted from its channel.');
  });
}

function saveChatCursor(state) {
  persistChatMutation(state);
}

function writeState(state, options = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    assertFreshSnapshot();
    const serialized = JSON.stringify(state);
    run('INSERT INTO app_state(id, value) VALUES(1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value', serialized);
    const stateTables = ['messages', 'conversation_members', 'conversations', 'channels', 'server_members', 'invites', 'friends', 'oauth_identities', 'game_activity', 'role_audit', 'shop_transactions', 'shop_inventory', 'shop_wallets', 'account_merge_audit', 'game_servers', 'game_accounts', 'eaglercraft_links', 'servers'];
    db.exec(stateTables.map(table => `DELETE FROM ${table};`).join(' '));
    const invalidated = [...new Set(options.invalidateSessionUserIds || [])];
    for (const userId of invalidated) run('DELETE FROM sessions WHERE user_id = ?', userId);
    for (const entry of options.invalidateOtherSessions || []) {
      if (typeof entry?.userId === 'string' && typeof entry?.keepTokenHash === 'string') {
        run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', entry.userId, entry.keepTokenHash);
      }
    }
    const deleteUserIds = [...new Set(options.deleteUserIds || [])];
    for (const userId of deleteUserIds) run('DELETE FROM activity_pairings WHERE user_id = ?', userId);
    for (const userId of deleteUserIds) run('DELETE FROM activity_tokens WHERE user_id = ?', userId);
    for (const userId of deleteUserIds) run('DELETE FROM users WHERE id = ?', userId);

    const userIds = new Map();
    const insertUser = db.prepare(`INSERT INTO users(id, username, display_name, avatar, minecraft, show_game_activity, role, onboarding_completed_at, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET username = excluded.username, display_name = excluded.display_name,
      avatar = excluded.avatar, minecraft = excluded.minecraft,
      show_game_activity = excluded.show_game_activity, role = excluded.role,
      onboarding_completed_at = excluded.onboarding_completed_at`);
    const insertIdentity = db.prepare('INSERT OR IGNORE INTO oauth_identities(provider, provider_id, user_id) VALUES(?, ?, ?)');
    for (const [username, user] of Object.entries(state.users || {})) {
      if (!user || typeof user.id !== 'string') continue;
      userIds.set(username, user.id);
      const role = Object.hasOwn(ROLE_LABELS, user.role) ? user.role : ROLES.MEMBER;
      insertUser.run(user.id, username, String(user.displayName || username), String(user.avatar || ''), user.minecraft ? JSON.stringify(user.minecraft) : null, user.showGameActivity === true ? 1 : 0, role, Number(user.onboardingCompletedAt) || null, Number(user.createdAt) || Date.now());
      const identities = Array.isArray(user.oauthAccounts) ? user.oauthAccounts : [];
      for (const identity of identities) {
        if (identity?.provider && identity?.id) insertIdentity.run(identity.provider, String(identity.id), user.id);
      }
      if (user.oauth?.provider && user.oauth?.id) insertIdentity.run(user.oauth.provider, String(user.oauth.id), user.id);
    }

    const insertGameActivity = db.prepare(`INSERT INTO game_activity(user_id, game, started_at, last_seen_at, source, player_name, server_name)
      VALUES(?, ?, ?, ?, ?, ?, ?)`);
    for (const [username, activities] of Object.entries(state.gameActivities || {})) {
      const userId = userIds.get(username);
      if (!userId || !activities || typeof activities !== 'object') continue;
      for (const [game, activity] of Object.entries(activities)) {
        if (!['java', 'bedrock', 'eaglercraft'].includes(game) || !activity || !Number.isFinite(activity.startedAt) || !Number.isFinite(activity.lastSeenAt)) continue;
        insertGameActivity.run(userId, game, activity.startedAt, activity.lastSeenAt, String(activity.source || game), activity.playerName || null, activity.serverName || null);
      }
    }

    const insertServer = db.prepare('INSERT INTO servers(id, name, icon, owner_id) VALUES(?, ?, ?, ?)');
    const insertMember = db.prepare('INSERT OR IGNORE INTO server_members(server_id, user_id) VALUES(?, ?)');
    const insertChannel = db.prepare('INSERT OR IGNORE INTO channels(server_id, id, name, type) VALUES(?, ?, ?, ?)');
    for (const server of state.servers || []) {
      if (!server?.id) continue;
      insertServer.run(String(server.id), String(server.name || 'Server'), String(server.icon || ''), userIds.get(server.owner) || null);
      for (const member of server.members || []) {
        const userId = userIds.get(member);
        if (userId) insertMember.run(server.id, userId);
      }
      for (const channel of server.channels || []) {
        if (channel?.id) insertChannel.run(server.id, String(channel.id), String(channel.name || 'channel'), channel.type === 'voice' ? 'voice' : 'text');
      }
    }

    const friendInsert = db.prepare('INSERT INTO friends(user_a, user_b, status, requested_by) VALUES(?, ?, ?, ?) ON CONFLICT(user_a, user_b) DO UPDATE SET status = excluded.status, requested_by = excluded.requested_by');
    for (const friendship of Object.values(state.friends || {})) {
      const a = userIds.get(friendship?.a), b = userIds.get(friendship?.b), requester = userIds.get(friendship?.by);
      if (a && b && requester && a !== b) friendInsert.run(a < b ? a : b, a < b ? b : a, friendship.status === 'accepted' ? 'accepted' : 'pending', requester);
    }

    const conversationInsert = db.prepare('INSERT OR IGNORE INTO conversations(id, created_at) VALUES(?, ?)');
    const conversationMemberInsert = db.prepare('INSERT OR IGNORE INTO conversation_members(conversation_id, user_id) VALUES(?, ?)');
    const messageColumns = '(id, sender_id, server_id, channel_id, conversation_id, text, created_at)';
    const messageValues = '(?, ?, ?, ?, ?, ?, ?)';
    const messageInsert = postgres ? null : db.prepare(`INSERT OR IGNORE INTO messages${messageColumns} VALUES${messageValues}`);
    const pendingMessages = [];
    function flushMessages() {
      if (!pendingMessages.length) return;
      const placeholders = pendingMessages.map(() => messageValues).join(', ');
      run(`INSERT INTO messages${messageColumns} VALUES${placeholders} ON CONFLICT DO NOTHING`, ...pendingMessages.flat());
      pendingMessages.length = 0;
    }
    for (const [scope, entries] of Object.entries(state.messages || {})) {
      const isDm = scope.startsWith('dm:');
      let conversationId = null, serverId = null, channelId = null;
      if (isDm) {
        conversationId = scope;
        const names = scope.slice(3).split('::');
        const a = userIds.get(names[0]), b = userIds.get(names[1]);
        if (!a || !b || a === b) continue;
        conversationInsert.run(conversationId, Date.now());
        conversationMemberInsert.run(conversationId, a);
        conversationMemberInsert.run(conversationId, b);
      } else {
        const separator = scope.indexOf(':');
        if (separator < 1) continue;
        serverId = scope.slice(0, separator);
        channelId = scope.slice(separator + 1);
        if (!db.prepare('SELECT 1 FROM channels WHERE server_id = ? AND id = ?').get(serverId, channelId)) continue;
      }
      for (const message of entries || []) {
        const senderId = userIds.get(message?.from);
        if (!senderId || typeof message?.text !== 'string') continue;
        const values = [String(message.id || `legacy-${Date.now()}`), senderId, serverId, channelId, conversationId, message.text, Number(message.at) || Date.now()];
        if (messageInsert) {
          messageInsert.run(...values);
        } else {
          pendingMessages.push(values);
          if (pendingMessages.length >= 500) flushMessages();
        }
      }
    }

    flushMessages();

    const inviteInsert = db.prepare('INSERT OR IGNORE INTO invites(code, server_id, created_by, expires) VALUES(?, ?, ?, ?)');
    for (const [code, invite] of Object.entries(state.invites || {})) {
      if (invite?.serverId && db.prepare('SELECT 1 FROM servers WHERE id = ?').get(invite.serverId) && userIds.has(invite.createdBy)) {
        inviteInsert.run(code, invite.serverId, userIds.get(invite.createdBy), Number(invite.expires) || 0);
      }
    }
    const insertRoleAudit = db.prepare('INSERT INTO role_audit(id, account_id, actor_id, previous_role, new_role, created_at) VALUES(?, ?, ?, ?, ?, ?)');
    for (const entry of state.roleAudit || []) {
      if (entry?.id && entry.accountId && entry.actorId && entry.previousRole && entry.newRole && Number.isFinite(entry.createdAt)) {
        insertRoleAudit.run(entry.id, entry.accountId, entry.actorId, entry.previousRole, entry.newRole, entry.createdAt);
      }
    }
    const insertWallet = db.prepare('INSERT INTO shop_wallets(user_id, balance) VALUES(?, ?)');
    const insertInventoryItem = db.prepare('INSERT INTO shop_inventory(user_id, item_id, equipped, owned_at) VALUES(?, ?, ?, ?)');
    const insertTransaction = db.prepare('INSERT INTO shop_transactions(id, user_id, item_id, amount, kind, idempotency_key, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)');
    // The numeric wallet, inventory and receipt projections refer to account
    // IDs, not username keys. Index those IDs once instead of scanning every
    // user for each commerce row in this synchronous transaction.
    const projectedAccountIds = new Set(userIds.values());
    for (const [userId, balance] of Object.entries(state.shop?.balances || {})) {
      if (projectedAccountIds.has(userId) && Number.isSafeInteger(balance) && balance >= 0) insertWallet.run(userId, balance);
    }
    for (const [userId, entries] of Object.entries(state.shop?.inventory || {})) {
      if (!projectedAccountIds.has(userId) || !Array.isArray(entries)) continue;
      for (const item of entries) {
        if (typeof item?.itemId === 'string' && Number.isFinite(item.ownedAt)) {
          insertInventoryItem.run(userId, item.itemId, item.equipped ? 1 : 0, item.ownedAt);
        }
      }
    }
    for (const transaction of state.shop?.transactions || []) {
      if (transaction?.id && projectedAccountIds.has(transaction.userId) && Number.isSafeInteger(transaction.amount) && Number.isFinite(transaction.createdAt)) {
        insertTransaction.run(transaction.id, transaction.userId, String(transaction.itemId || ''), transaction.amount, String(transaction.kind || 'purchase'), transaction.idempotencyKey || null, transaction.createdAt);
      }
    }
    const insertMergeAudit = db.prepare('INSERT INTO account_merge_audit(id, target_user_id, source_user_id, created_at, summary) VALUES(?, ?, ?, ?, ?)');
    for (const entry of state.accountMergeAudit || []) {
      if (entry?.id && entry.targetUserId && entry.sourceUserId && Number.isFinite(entry.createdAt)) {
        insertMergeAudit.run(entry.id, entry.targetUserId, entry.sourceUserId, entry.createdAt, JSON.stringify(entry.summary || {}));
      }
    }

    // Game servers
    const insertGameServer = db.prepare('INSERT INTO game_servers(id, user_id, edition, name, address, port, notes, favorite, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const gs of state.gameServers || []) {
      const userId = userIds.get(gs?.owner);
      if (userId && gs?.id && ['java', 'bedrock', 'eaglercraft'].includes(gs.edition) && gs?.name && gs?.address) {
        insertGameServer.run(gs.id, userId, gs.edition, gs.name, gs.address, gs.port || null, gs.notes || null, gs.favorite ? 1 : 0, Number(gs.createdAt) || Date.now(), Number(gs.updatedAt) || Date.now());
      }
    }

    // Game accounts
    const insertGameAccount = db.prepare('INSERT INTO game_accounts(user_id, edition, username, uuid, xuid, raw_data, linked_at) VALUES(?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, edition) DO UPDATE SET username=excluded.username, uuid=excluded.uuid, xuid=excluded.xuid, raw_data=excluded.raw_data, linked_at=excluded.linked_at');
    for (const ga of state.gameAccounts || []) {
      const userId = userIds.get(ga?.owner);
      if (userId && ['java', 'bedrock', 'eaglercraft'].includes(ga?.edition) && ga?.username) {
        insertGameAccount.run(userId, ga.edition, ga.username, ga.uuid || null, ga.xuid || null, ga.rawData || null, Number(ga.linkedAt) || Date.now());
      }
    }

    // Eaglercraft links
    const insertEaglercraftLink = db.prepare('INSERT INTO eaglercraft_links(user_id, url, validated, last_checked, created_at) VALUES(?, ?, ?, ?, ?) ON CONFLICT(user_id, url) DO UPDATE SET validated=excluded.validated, last_checked=excluded.last_checked');
    for (const el of state.eaglercraftLinks || []) {
      const userId = userIds.get(el?.owner);
      if (userId && el?.url) {
        insertEaglercraftLink.run(userId, el.url, el.validated ? 1 : 0, el.lastChecked || null, Number(el.createdAt) || Date.now());
      }
    }

    db.exec('COMMIT');
    if (postgres) lastSavedState = serialized;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

}

function loadState(legacyFile, fallback) {
  const saved = db.prepare('SELECT value FROM app_state WHERE id = 1').get();
  if (postgres) lastSavedState = saved?.value;
  let state;
  if (saved) {
    state = JSON.parse(saved.value);
  } else {
    state = fallback;
    if (legacyFile && fs.existsSync(legacyFile)) {
      state = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
      for (const key of Object.keys(fallback)) if (state[key] === undefined) state[key] = fallback[key];
    }
    writeState(state);
    return state;
  }

  // Ensure friends are loaded from the database if not present in app_state.
  // The friends table stores user IDs, so map them back to usernames before
  // rebuilding the denormalized friendship map. Treating IDs as usernames here
  // silently breaks every accepted-friend lookup (including DMs).
  if (!state.friends || Object.keys(state.friends).length === 0) {
    const friendRows = db.prepare('SELECT user_a, user_b, status, requested_by FROM friends').all();
    if (friendRows.length > 0) {
      const usernameById = new Map();
      for (const row of db.prepare('SELECT id, username FROM users').all()) {
        usernameById.set(row.id, row.username);
      }
      for (const user of Object.values(state.users || {})) {
        if (user && typeof user.id === 'string' && typeof user.username === 'string') {
          usernameById.set(user.id, user.username);
        }
      }
      const friends = {};
      for (const row of friendRows) {
        const a = usernameById.get(row.user_a);
        const b = usernameById.get(row.user_b);
        const by = usernameById.get(row.requested_by);
        if (!a || !b || a === b) continue;
        const [left, right] = a < b ? [a, b] : [b, a];
        friends[`${left}::${right}`] = {
          a: left,
          b: right,
          status: row.status === 'accepted' ? 'accepted' : 'pending',
          by: by || left
        };
      }
      state.friends = friends;
    }
  }

  // Load messages from the database to ensure persistence beyond app_state limits
  // Reconstruct the denormalized messages structure from the normalized database tables
  const messageRows = db.prepare(`
    SELECT m.id, m.sender_id, m.server_id, m.channel_id, m.conversation_id, m.text, m.created_at,
           u.username as sender_username
    FROM messages m
    JOIN users u ON m.sender_id = u.id
  `).all();

  if (messageRows.length > 0) {
    // Build userId -> username map
    const userIdToUsername = new Map();
    const userRows = db.prepare('SELECT id, username FROM users').all();
    for (const u of userRows) {
      userIdToUsername.set(u.id, u.username);
    }

    // Normalized rows own message bodies and membership. Keep edit metadata
    // from the same transactional snapshot only when the author and body match.
    const savedEdits = new Map();
    for (const [scope, messages] of Object.entries(state.messages || {})) {
      for (const message of Array.isArray(messages) ? messages : []) {
        if (typeof message?.id === 'string' && Number.isSafeInteger(message.editedAt) && message.editedAt > 0) {
          if (!savedEdits.has(scope)) savedEdits.set(scope, new Map());
          savedEdits.get(scope).set(message.id, message);
        }
      }
    }

    // Build conversation -> messages map
    const messagesByScope = new Map();
    for (const row of messageRows) {
      let scope;
      if (row.conversation_id) {
        scope = row.conversation_id;
      } else if (row.server_id && row.channel_id) {
        scope = `${row.server_id}:${row.channel_id}`;
      } else {
        continue; // skip messages without proper scope
      }

      if (!messagesByScope.has(scope)) {
        messagesByScope.set(scope, []);
      }

      const snapshot = savedEdits.get(scope)?.get(row.id);
      messagesByScope.get(scope).push({
        id: row.id,
        from: row.sender_username,
        text: row.text,
        at: row.created_at,
        ...(snapshot?.from === row.sender_username && snapshot.text === row.text
          ? { editedAt: snapshot.editedAt } : {})
      });
    }

    // Sort messages by timestamp and assign to state
    state.messages = state.messages || {};
    for (const [scope, messages] of messagesByScope) {
      // Sort by timestamp ascending
      messages.sort((a, b) => a.at - b.at);
      state.messages[scope] = messages;
    }
  }

  return state;
}

function createSession(tokenHash, userId, expiresAt) {
  run('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES(?, ?, ?)', tokenHash, userId, expiresAt);
}
function findSession(tokenHash) {
  return db.prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?').get(tokenHash, Date.now());
}
function deleteSession(tokenHash) {
  run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
}
function deleteSessionsForUser(userId) {
  run('DELETE FROM sessions WHERE user_id = ?', userId);
}
function revokeOtherSessions(userId, keepTokenHash) {
  db.exec('BEGIN IMMEDIATE');
  try {
    // Recheck under the transaction lock so concurrent revocations cannot
    // proceed using a session already deleted by another request.
    const current = findSession(keepTokenHash);
    const revoked = current?.user_id === userId
      ? db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ? RETURNING token_hash')
          .all(userId, keepTokenHash).map(row => row.token_hash)
      : null;
    db.exec('COMMIT');
    return revoked;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
function pruneSessions() {
  run('DELETE FROM sessions WHERE expires_at <= ?', Date.now());
}

function createOAuthState(state, value, expiresAt) {
  db.exec('BEGIN IMMEDIATE');
  try {
    run('DELETE FROM oauth_states WHERE expires_at <= ?', Date.now());
    run('INSERT INTO oauth_states(state, value, expires_at) VALUES(?, ?, ?)', state, JSON.stringify(value), expiresAt);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
function getOAuthState(state) {
  if (typeof state !== 'string' || !state) return null;
  const entry = db.prepare('SELECT value, expires_at FROM oauth_states WHERE state = ?').get(state);
  if (!entry || entry.expires_at <= Date.now()) return null;
  return JSON.parse(entry.value);
}
function consumeOAuthState(state, expectedProvider) {
  if (typeof state !== 'string' || !state) return null;
  db.exec('BEGIN IMMEDIATE');
  try {
    const entry = db.prepare('SELECT value, expires_at FROM oauth_states WHERE state = ?').get(state);
    if (entry && entry.expires_at > Date.now() && expectedProvider) {
      const value = JSON.parse(entry.value);
      if (value.provider !== expectedProvider) {
        db.exec('COMMIT');
        return null;
      }
    }
    run('DELETE FROM oauth_states WHERE state = ?', state);
    db.exec('COMMIT');
    return entry && entry.expires_at > Date.now() ? JSON.parse(entry.value) : null;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function createNativeAuthHandoff(codeHash, userId, clientState, codeChallenge, expiresAt) {
  db.exec('BEGIN IMMEDIATE');
  try {
    run('DELETE FROM native_auth_handoffs WHERE expires_at <= ?', Date.now());
    run(`INSERT INTO native_auth_handoffs(code_hash, user_id, client_state, code_challenge, expires_at)
      VALUES(?, ?, ?, ?, ?)`, codeHash, userId, clientState, codeChallenge, expiresAt);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function consumeNativeAuthHandoff(codeHash, clientState, codeChallenge, now = Date.now()) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const entry = db.prepare(`SELECT user_id, client_state, code_challenge, expires_at
      FROM native_auth_handoffs WHERE code_hash = ?`).get(codeHash);
    const matches = (expected, actual) => {
      if (typeof expected !== 'string' || typeof actual !== 'string') return false;
      const left = Buffer.from(expected, 'utf8');
      const right = Buffer.from(actual, 'utf8');
      return left.length === right.length && crypto.timingSafeEqual(left, right);
    };
    if (!entry || entry.expires_at <= now || !matches(entry.client_state, clientState)
        || !matches(entry.code_challenge, codeChallenge)) {
      if (entry?.expires_at <= now) run('DELETE FROM native_auth_handoffs WHERE code_hash = ?', codeHash);
      db.exec('COMMIT');
      return null;
    }
    run('DELETE FROM native_auth_handoffs WHERE code_hash = ?', codeHash);
    db.exec('COMMIT');
    return entry.user_id;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function createActivityPairing(codeHash, userId, expiresAt) {
  run('DELETE FROM activity_pairings WHERE user_id = ? OR expires_at <= ?', userId, Date.now());
  run('INSERT INTO activity_pairings(code_hash, user_id, expires_at) VALUES(?, ?, ?)', codeHash, userId, expiresAt);
}
function claimActivityPairing(codeHash, tokenHash) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const pairing = db.prepare('SELECT user_id FROM activity_pairings WHERE code_hash = ? AND expires_at > ?').get(codeHash, Date.now());
    if (!pairing) {
      db.exec('ROLLBACK');
      return null;
    }
    run('DELETE FROM activity_pairings WHERE code_hash = ?', codeHash);
    run('INSERT INTO activity_tokens(user_id, token_hash, created_at) VALUES(?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET token_hash = excluded.token_hash, created_at = excluded.created_at', pairing.user_id, tokenHash, Date.now());
    db.exec('COMMIT');
    return pairing.user_id;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
function findActivityConnector(tokenHash) {
  return db.prepare('SELECT user_id FROM activity_tokens WHERE token_hash = ?').get(tokenHash);
}
function hasActivityConnector(userId) {
  return Boolean(db.prepare('SELECT 1 FROM activity_tokens WHERE user_id = ?').get(userId));
}
function revokeActivityToken(tokenHash) {
  const connector = findActivityConnector(tokenHash);
  if (!connector) return null;
  run('DELETE FROM activity_tokens WHERE token_hash = ?', tokenHash);
  return connector.user_id;
}
function revokeActivityConnector(userId) {
  run('DELETE FROM activity_tokens WHERE user_id = ?', userId);
  run('DELETE FROM activity_pairings WHERE user_id = ?', userId);
}

function findMeteredTurnCredential(userId) {
  const credential = db.prepare('SELECT username, api_key, ice_servers, created_at, expires_at FROM metered_turn_credentials WHERE user_id = ?').get(userId);
  return credential ? { ...credential, ice_servers: credential.ice_servers ? JSON.parse(credential.ice_servers) : null } : null;
}
function saveMeteredTurnCredential(userId, credential) {
  run(`INSERT INTO metered_turn_credentials(user_id, username, api_key, ice_servers, created_at, expires_at)
    VALUES(?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, api_key = excluded.api_key,
      ice_servers = excluded.ice_servers, created_at = excluded.created_at, expires_at = excluded.expires_at`,
  userId, credential.username, credential.apiKey, credential.iceServers ? JSON.stringify(credential.iceServers) : null,
  credential.createdAt, credential.expiresAt);
}

// This queue is deliberately independent of app_state and the chat export/history path.
function moderationTransaction(update) {
  db.exec('BEGIN IMMEDIATE');
  try {
    // Reject an older process's view of membership or message evidence during a rollout.
    assertFreshSnapshot();
    const result = update();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve the original failure */ }
    throw error;
  }
}

function fileModerationReport({ id, reporterId, kind, messageId, reason, description, evidence, at, since, limit, evidenceCutoff = 0 }) {
  return moderationTransaction(() => {
    const isExtended = kind === 'group' || kind === 'user';
    const existing = kind === 'server'
      ? db.prepare(`SELECT id, status FROM moderation_server_reports
          WHERE reporter_id = ? AND server_id = ? AND status = 'pending' AND created_at > ?
          ORDER BY created_at DESC LIMIT 1`).get(reporterId, evidence.serverId, evidenceCutoff)
      : kind === 'user'
      ? db.prepare(`SELECT id, status FROM moderation_extended_reports
          WHERE reporter_id = ? AND subject_id = ? AND kind = 'user' AND status = 'pending' AND created_at > ?
          ORDER BY created_at DESC LIMIT 1`).get(reporterId, evidence.subjectId, evidenceCutoff)
      : kind === 'group'
        ? db.prepare(`SELECT id, status FROM moderation_extended_reports
            WHERE reporter_id = ? AND group_scope = ? AND message_id = ? AND kind = 'group'`)
          .get(reporterId, evidence.groupScope, messageId)
        : db.prepare('SELECT id, status FROM moderation_reports WHERE reporter_id = ? AND message_id = ?')
          .get(reporterId, messageId);
    if (existing) return existing;
    const recent = db.prepare(`SELECT
      (SELECT COUNT(*) FROM moderation_reports WHERE reporter_id = ? AND created_at > ?) +
      (SELECT COUNT(*) FROM moderation_extended_reports WHERE reporter_id = ? AND created_at > ?) +
      (SELECT COUNT(*) FROM moderation_server_reports WHERE reporter_id = ? AND created_at > ?) AS count`)
      .get(reporterId, since, reporterId, since, reporterId, since);
    if (Number(recent.count) >= limit) return { rateLimited: true };
    if (kind === 'server') {
      run(`INSERT INTO moderation_server_reports
        (id, reporter_id, server_id, reason, description, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?)`, id, reporterId, evidence.serverId, reason, description, at);
      run("INSERT INTO moderation_server_audit VALUES (?, ?, 'submitted', ?)", id, reporterId, at);
    } else if (isExtended) {
      run(`INSERT INTO moderation_extended_reports
        (id, reporter_id, subject_id, kind, message_id, group_scope, message_text, reason, description, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      id, reporterId, evidence.subjectId, kind, kind === 'user' ? null : messageId, evidence.groupScope ?? null, evidence.text, reason, description, at);
      run("INSERT INTO moderation_extended_audit VALUES (?, ?, 'submitted', ?)", id, reporterId, at);
    } else {
      run(`INSERT INTO moderation_reports
        (id, reporter_id, subject_id, kind, message_id, channel_scope, message_text, reason, description, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      id, reporterId, evidence.subjectId, kind, messageId, evidence.channelScope, evidence.text, reason, description, at);
      run("INSERT INTO moderation_report_audit VALUES (?, ?, 'submitted', ?)", id, reporterId, at);
    }
    return { id, status: 'pending', created: true };
  });
}

// Keep channel evidence narrowed in SQL, not filtered after loading DM bodies.
// Delegated reviewers cannot adjudicate reports they filed or reports about themselves.
const moderationQueueSql = `SELECT r.id, r.subject_id, r.kind, r.message_id, r.channel_scope, r.message_text,
    r.reason, r.description, r.created_at,
    EXISTS (SELECT 1 FROM messages m WHERE m.id = r.message_id AND m.sender_id = r.subject_id
      AND m.text = r.message_text
      AND ((r.kind = 'channel' AND m.server_id || ':' || m.channel_id = r.channel_scope)
        OR (r.kind = 'dm' AND m.conversation_id LIKE 'dm:%'
          AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id = m.conversation_id AND user_id = r.reporter_id)
          AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id = m.conversation_id AND user_id = r.subject_id)))) AS removable
  FROM moderation_reports r WHERE r.status = 'pending' AND r.created_at > ?`;

function listPendingModerationReports(cutoff, access, groupReadiness) {
  return moderationTransaction(() => {
    const order = ' ORDER BY r.created_at, r.id LIMIT 50';
    let rows = [];
    if (access.platform) {
      rows = db.prepare(moderationQueueSql + order).all(cutoff);
      const extended = db.prepare(`SELECT id, subject_id, reporter_id, kind, message_id, group_scope, message_text,
        reason, description, created_at FROM moderation_extended_reports WHERE status = 'pending' AND created_at > ?
        ORDER BY created_at, id LIMIT 50`).all(cutoff);
      rows.push(...extended.map(row => ({ ...row, channel_scope: null,
        removable: row.kind === 'group' && groupReadiness(row) === 'ready' })));
      const servers = db.prepare(`SELECT id, server_id, reason, description, created_at
        FROM moderation_server_reports WHERE status = 'pending' AND created_at > ?
        ORDER BY created_at, id LIMIT 50`).all(cutoff);
      rows.push(...servers.map(row => ({...row, kind: 'server',
        subject_id: null, message_id: null, channel_scope: null, message_text: null, removable: false })));
    } else {
      for (let cursor = 0; cursor < access.channelScopes.length; cursor += 150) {
        const scopes = access.channelScopes.slice(cursor, cursor + 150);
        rows.push(...db.prepare(moderationQueueSql +
          ` AND r.kind = 'channel' AND r.subject_id <> ? AND r.reporter_id <> ? AND r.channel_scope IN (${scopes.map(() => '?').join(', ')})` + order)
          .all(cutoff, access.reviewerId, access.reviewerId, ...scopes));
      }
    }
    rows.sort((a, b) => Number(a.created_at) - Number(b.created_at) || a.id.localeCompare(b.id));
    return rows.slice(0, 50).map(row => ({
      reportId: row.id, kind: row.kind, ...(row.kind === 'server' ? { serverId: row.server_id } : {}),
      subjectId: row.subject_id, messageId: row.message_id,
      channelScope: row.channel_scope, messageText: row.message_text, reason: row.reason,
      description: row.description, createdAt: Number(row.created_at), canRemove: Boolean(row.removable)
    }));
  });
}

function resolveModerationReport({ reportId, actorId, decision, at, cutoff, access, prepareRemove, groupReadiness }) {
  let mutation, serialized;
  let result;
  try {
    result = moderationTransaction(() => {
      const lookup = `SELECT r.*, m.report_id AS removal_id FROM moderation_reports r
        LEFT JOIN moderation_report_removals m ON m.report_id = r.id WHERE r.id = ?`;
      let report, extended = false, wholeServer = false;
      if (access.platform) {
        report = db.prepare(lookup).get(reportId);
        if (!report) {
          report = db.prepare(`SELECT r.*, m.report_id AS removal_id FROM moderation_extended_reports r
            LEFT JOIN moderation_extended_removals m ON m.report_id = r.id WHERE r.id = ?`).get(reportId);
          extended = Boolean(report);
        }
        if (!report) {
          report = db.prepare('SELECT status FROM moderation_server_reports WHERE id = ?').get(reportId);
          wholeServer = Boolean(report);
        }
      } else {
        // Unrelated and missing report IDs look alike, without retrieving unrelated bodies.
        for (let cursor = 0; cursor < access.channelScopes.length && !report; cursor += 150) {
          const scopes = access.channelScopes.slice(cursor, cursor + 150);
          report = db.prepare(lookup + ` AND r.kind = 'channel' AND r.subject_id <> ? AND r.reporter_id <> ? AND r.channel_scope IN (${scopes.map(() => '?').join(', ')})`)
            .get(reportId, access.reviewerId, access.reviewerId, ...scopes);
        }
      }
      if (!report) return null;
      const status = report.removal_id ? 'removed' : report.status;
      if (status !== 'pending') return { status };
      if (decision === 'removed') {
        if (wholeServer || Number(report.created_at) <= cutoff || report.message_text == null || report.kind === 'user') {
          return { problem: 'message_unavailable' };
        }
        let stored;
        if (report.kind === 'group') {
          const readiness = groupReadiness(report);
          if (readiness !== 'ready') return { problem: readiness };
        } else {
          stored = db.prepare(`SELECT m.*, c1.user_id AS reporter_member, c2.user_id AS subject_member
          FROM messages m
          LEFT JOIN conversation_members c1 ON c1.conversation_id = m.conversation_id AND c1.user_id = ?
          LEFT JOIN conversation_members c2 ON c2.conversation_id = m.conversation_id AND c2.user_id = ?
          WHERE m.id = ? AND m.sender_id = ?`)
          .get(report.reporter_id, report.subject_id, report.message_id, report.subject_id);
          if (!stored) return { problem: 'message_unavailable' };
          if (stored.text !== report.message_text) return { problem: 'message_changed' };
        }
        mutation = prepareRemove(report, stored);
        if (!mutation) return { problem: 'message_unavailable' };
        // Exact single message in both projections. The report, removal audit and
        // visible chat state commit together (or the live mutation is rolled back).
        if (!extended) run('DELETE FROM messages WHERE id = ? AND sender_id = ?', report.message_id, report.subject_id);
        serialized = JSON.stringify(mutation.state);
        run('INSERT INTO app_state(id, value) VALUES(1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value', serialized);
        const removals = extended ? 'moderation_extended_removals' : 'moderation_report_removals';
        run(`INSERT INTO ${removals}(report_id, actor_id, created_at) VALUES (?, ?, ?)`, reportId, actorId, at);
      }
      const storedDecision = decision === 'removed' ? 'reviewed' : decision;
      const reportTable = wholeServer ? 'moderation_server_reports' : extended ? 'moderation_extended_reports' : 'moderation_reports';
      const auditTable = wholeServer ? 'moderation_server_audit' : extended ? 'moderation_extended_audit' : 'moderation_report_audit';
      const clearMessage = wholeServer ? '' : ', message_text = NULL';
      run(`UPDATE ${reportTable} SET status = ?, resolved_at = ?, description = NULL${clearMessage} WHERE id = ?`,
        storedDecision, at, reportId);
      run(`INSERT INTO ${auditTable} VALUES (?, ?, ?, ?)`, reportId, actorId, storedDecision, at);
      return { status: decision, mutation };
    });
    if (postgres && serialized !== undefined) lastSavedState = serialized;
    return result;
  } catch (error) {
    mutation?.rollback();
    throw error;
  }
}

function expireModerationEvidence(cutoff) {
  for (const table of ['moderation_reports', 'moderation_extended_reports']) {
    run(`UPDATE ${table} SET message_text = NULL, description = NULL
      WHERE created_at <= ? AND (message_text IS NOT NULL OR description IS NOT NULL)`, cutoff);
  }
  run(`UPDATE moderation_server_reports SET description = NULL WHERE created_at <= ? AND description IS NOT NULL`, cutoff);
}

module.exports = { fileModerationReport, listPendingModerationReports, resolveModerationReport, expireModerationEvidence, loadState, writeState, appendChatMessage, deleteChannelMessage, saveChatCursor, createSession, findSession, deleteSession, deleteSessionsForUser, revokeOtherSessions, pruneSessions, createOAuthState, getOAuthState, consumeOAuthState, createNativeAuthHandoff, consumeNativeAuthHandoff, createActivityPairing, claimActivityPairing, findActivityConnector, hasActivityConnector, revokeActivityToken, revokeActivityConnector, findMeteredTurnCredential, saveMeteredTurnCredential };
