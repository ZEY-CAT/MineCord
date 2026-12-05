'use strict';

const modes = Object.freeze({
  chess: 'minecord-chess', snake: 'minecord-snake',
  flappy: 'minecord-flappy', paintball: 'minecord-paintball'
});

function matchPresence(sessions) {
  let latest = null;
  for (const session of sessions) {
    if (session.state !== 'playing' || !Object.hasOwn(modes, session.gameType) ||
        !Number.isSafeInteger(session.presenceStartedAt)) continue;
    if (!latest || session.presenceStartedAt > latest.startedAt) {
      latest = {
        game: modes[session.gameType], active: true,
        startedAt: session.presenceStartedAt,
        detail: 'In a multiplayer match'
      };
    }
  }
  return latest;
}

module.exports = {matchPresence};
