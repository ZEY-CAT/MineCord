'use strict';

const automatic = require('./quests');
const legacy = require('./quests-legacy');

function mountQuestRollout(app, { mode = process.env.MINECORD_QUEST_REWARDS_MODE,
  canClaimLegacy, ...options }) {
  // A code deployment alone must not change reward policy for a live file
  // that was written before machine-verifiable completion rules existed.
  if (mode === 'automatic') {
    return { ...automatic.mountQuestRoutes(app, options), automatic: true };
  }
  legacy.mountQuestRoutes(app, { ...options, canClaim: canClaimLegacy });
  return {
    automatic: false,
    async evaluateForUser() {
      return { ok: true, newRewards: [], hasNewRewards: false };
    }
  };
}

module.exports = { mountQuestRollout };
