'use strict';

const fs = require('node:fs');
const { completionRule, publicQuests } = require('../server/quests');

function inspectQuestDefinitions(config) {
  const published = new Map(publicQuests(config).map(quest => [quest.id, quest]));
  return config.quests.map(entry => {
    const quest = published.get(entry.id);
    if (!quest) return { id: entry.id, state: 'draft' };
    const configured = completionRule(entry.completion);
    if (configured) return { id: entry.id, state: 'tracked', detector: configured.type, startsAt: new Date(configured.startsAt).toISOString() };
    const title = quest.title.toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim();
    // These are suggestions for review, never an award rule inferred from prose.
    const suggestedDetector = /^(?:link|verify|connect) (?:your )?(?:minecraft )?java(?: account| profile)?$/.test(title)
      ? 'minecraft-java-linked'
      : /^(?:link|verify|connect) (?:your )?(?:minecraft )?bedrock(?: account| profile)?$/.test(title)
        ? 'minecraft-bedrock-linked'
        : /^(?:add|make) (?:a |your first )?(?:minecord )?friend$/.test(title) ? 'friend-accepted'
          : /^say hi in (?:the )?(?:official minecord(?: server)?|minecord official minecord)$/.test(title) ? 'official-server-greeting' : null;
    return { id: entry.id, state: 'published-unverified', ...(suggestedDetector && { suggestedDetector }),
      reason: entry.completion ? 'The configured detector or UTC start time is invalid.' : 'No server-verifiable completion rule is configured.' };
  });
}

if (require.main === module) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/inspect-quest-json.js <quests.json>');
    const file = process.argv[2];
    const before = fs.lstatSync(file);
    if (!before.isFile() || before.size > 64 * 1024) throw new Error('Use a regular quest JSON file under 64 KiB.');
    const source = fs.readFileSync(file);
    if (source.byteLength > 64 * 1024) throw new Error('Quest JSON exceeded 64 KiB.');
    let parsed;
    try { parsed = JSON.parse(source.toString('utf8').replace(/^\uFEFF/, '')); }
    catch { throw new Error('Invalid quest JSON syntax.'); }
    process.stdout.write(`${JSON.stringify(inspectQuestDefinitions(parsed), null, 2)}\n`);
  } catch (error) {
    // Do not expose raw contents, private approval lists, paths, or keys.
    process.stderr.write(`Quest audit could not run: ${error.code ? 'Could not read the quest JSON file.' : error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { inspectQuestDefinitions };
