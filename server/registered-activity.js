'use strict';

const GAMES = new Set(['java','bedrock','roblox','fortnite','rocket-league','stardew-valley','terraria','valorant','among-us']);
const TTL = 35_000;
function validRegisteredGame(game) { return game === null || GAMES.has(game); }

function createRegisteredActivity(now = Date.now) {
  const sessionsByUser = new Map();
  function read(user) {
    let latest = null;
    for (const entry of sessionsByUser.get(user)?.values() || []) {
      if (entry.lastSeenAt + TTL <= now()) continue;
      if (!latest || entry.lastSeenAt >= latest.lastSeenAt) latest = entry;
    }
    return latest && { ...latest, active:true, source:'registered' };
  }
  function set(user,session,game) {
    if (!validRegisteredGame(game)) return false;
    const previous = read(user);
    const sessions = sessionsByUser.get(user) || new Map();
    const old = sessions.get(session), seen = now();
    if (game === null) sessions.delete(session);
    else {
      sessions.delete(session);
      sessions.set(session,{game,startedAt:old?.game === game && old.lastSeenAt + TTL > seen ? old.startedAt : seen,lastSeenAt:seen});
      if (sessions.size > 8) sessions.delete(sessions.keys().next().value);
    }
    if (sessions.size) sessionsByUser.set(user,sessions);
    else sessionsByUser.delete(user);
    return previous?.game !== read(user)?.game;
  }
  function expire() {
    const changed = [];
    const cutoff=now()-TTL;
    for(const [user,sessions] of sessionsByUser) {
      let expired=false;
      for(const [session,entry] of sessions) if(entry.lastSeenAt<=cutoff) {sessions.delete(session);expired=true;}
      if(!sessions.size)sessionsByUser.delete(user);
      if(expired)changed.push(user);
    }
    return changed;
  }
  return {read,set,expire,clear:user=>sessionsByUser.delete(user)};
}
module.exports={validRegisteredGame,createRegisteredActivity};
