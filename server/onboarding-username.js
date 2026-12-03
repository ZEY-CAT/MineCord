// A provider can mint a temporary username. Finalize it once, without changing
// the account ID used by sign-in sessions, linked identities or shop records.
function canChooseUsername(user) {
  return !user.passwordHash && !user.passwordSalt && !user.passwordCredentials?.length &&
    Boolean(user.oauth || user.oauthAccounts?.length);
}

function renameOnboardingUser(state, previous, username) {
  const next = structuredClone(state);
  const rename = value => value === previous ? username : value;
  const replaceKey = object => {
    if (!object || !Object.hasOwn(object, previous)) return;
    object[username] = object[previous];
    delete object[previous];
  };
  const mapScope = scope => {
    if (!scope.startsWith('dm:')) return scope;
    const pair = scope.slice(3).split('::');
    return pair.length === 2 && pair.includes(previous)
      ? 'dm:' + pair.map(rename).sort().join('::')
      : scope;
  };
  const rewriteMembers = group => {
    group.owner = rename(group.owner);
    if (Array.isArray(group.members)) group.members = group.members.map(rename);
    replaceKey(group.memberRoles);
  };

  const user = next.users[previous];
  delete next.users[previous];
  user.username = username;
  user.displayName = username;
  next.users[username] = user;

  next.friends = Object.fromEntries(Object.values(next.friends || {}).map(friend => {
    const [a, b] = [rename(friend.a), rename(friend.b)].sort();
    return [a + '::' + b, { ...friend, a, b, by: rename(friend.by) }];
  }));
  for (const server of next.servers || []) rewriteMembers(server);
  for (const group of Object.values(next.groupDms || {})) rewriteMembers(group);
  for (const invite of Object.values(next.invites || {})) invite.createdBy = rename(invite.createdBy);
  next.messages = Object.fromEntries(Object.entries(next.messages || {}).map(([scope, messages]) => [
    mapScope(scope), messages.map(message => ({
      ...message, from: rename(message.from),
      ...(Object.hasOwn(message, 'to') ? { to: rename(message.to) } : {})
    }))
  ]));
  for (const record of [next.dmRead, next.groupRead, next.gameActivities]) replaceKey(record);
  for (const [author, scopes] of Object.entries(next.dmRead || {})) {
    next.dmRead[author] = Object.fromEntries(Object.entries(scopes).map(([scope, cursor]) => [mapScope(scope), cursor]));
  }
  for (const entry of [...next.gameServers || [], ...next.gameAccounts || [], ...next.eaglercraftLinks || []]) {
    entry.owner = rename(entry.owner);
    if (Object.hasOwn(entry, 'sharedBy')) entry.sharedBy = rename(entry.sharedBy);
  }
  for (const calls of Object.values(next.missedCalls || {})) {
    for (const call of calls) call.from = rename(call.from);
  }
  next.mergedUsernames ||= {};
  for (const alias of Object.keys(next.mergedUsernames)) next.mergedUsernames[alias] = rename(next.mergedUsernames[alias]);
  // Don't allow another account to claim an old, previously visible handle.
  if (previous.toLowerCase() !== username.toLowerCase() &&
      !['__proto__', 'constructor', 'prototype'].includes(previous.toLowerCase())) {
    next.mergedUsernames[previous.toLowerCase()] = username;
  }
  return next;
}

module.exports = { canChooseUsername, renameOnboardingUser };
