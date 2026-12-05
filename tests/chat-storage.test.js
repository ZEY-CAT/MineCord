const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

function verifyTransactionalChat(databaseUrl, postgres) {
  const result = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const postgres = process.env.TEST_CHAT_POSTGRES === 'true';
    const database = require('./server/database');
    const sql = postgres ? require('./server/postgres-database').openPostgresDatabase()
      : new (require('node:sqlite').DatabaseSync)(process.env.DATABASE_URL);
    const original = {
      users: { alice: { id:'u1', createdAt: 1 }, bob: { id:'u2', createdAt: 2 } },
      servers: [{ id:'srv', owner:'alice', members:['alice','bob'], channels:[{id:'general', type:'text'}] }],
      messages: {}, dmRead: {}
    };
    database.loadState(null, original);
    database.writeState(original);
    // Verify the small write does not rebuild even a table unrelated to chat.
    if (postgres) {
      sql.exec("CREATE FUNCTION reject_chat_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'full rewrite'; END; $$");
      sql.exec("CREATE TRIGGER guard_other_rows BEFORE DELETE ON servers FOR EACH ROW EXECUTE FUNCTION reject_chat_rewrite()");
    } else {
      sql.exec("CREATE TRIGGER guard_other_rows BEFORE DELETE ON servers BEGIN SELECT RAISE(ABORT, 'full rewrite'); END;");
    }
    const state = structuredClone(original);
    for (const [scope, id] of [['srv:general','chan'],['dm:alice::bob','dm'],['gdm:group','group']]) {
      const item = { id, from:'alice', text:id, at: Date.now() };
      (state.messages[scope] ||= []).push(item);
      database.appendChatMessage(state, scope, item);
    }
    state.dmRead.bob = { 'dm:alice::bob': 'dm' };
    database.saveChatCursor(state);
    const serialized = () => sql.prepare('SELECT value FROM app_state WHERE id = 1').get().value;
    assert.deepEqual(JSON.parse(serialized()).messages, state.messages);
    assert.deepEqual(JSON.parse(serialized()).dmRead, state.dmRead);
    assert.deepEqual(sql.prepare('SELECT id, channel_id, conversation_id FROM messages ORDER BY id').all().map(row => Object.values(row)),
      [['chan','general',null],['dm',null,'dm:alice::bob']]);
    assert.equal(sql.prepare("SELECT COUNT(*) AS count FROM conversation_members").get().count, 2);
    const before = serialized();
    const invalid = { id:'bad', from:'alice', text:'must not survive', at:Date.now() };
    state.messages['srv:missing'] = [invalid];
    assert.throws(() => database.appendChatMessage(state, 'srv:missing', invalid));
    assert.equal(serialized(), before);
    assert.equal(sql.prepare("SELECT COUNT(*) AS count FROM messages").get().count, 2);
    if (!postgres) sql.close();
  `], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: databaseUrl, TEST_CHAT_POSTGRES: String(postgres) },
    encoding: 'utf8',
    timeout: 30_000
  });
  assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
}

test('chat persistence appends and saves read markers without a state rebuild; errors roll back', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'minecord-chat-storage-'));
  try { verifyTransactionalChat(path.join(dir, 'state.sqlite'), false); }
  finally { rmSync(dir, { recursive: true, force: true }); }
});

const postgresUrl = process.env.MINECORD_TEST_CHAT_POSTGRES_URL;
if (postgresUrl) {
  test('chat persistence uses real PostgreSQL transactions and keeps normalized history', () => {
    const url = new URL(postgresUrl);
    assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && /^\/minecord_test_[a-z0-9_]+$/.test(url.pathname),
      'Use a new disposable local PostgreSQL database named minecord_test_…');
    verifyTransactionalChat(postgresUrl, true);
  });
}
