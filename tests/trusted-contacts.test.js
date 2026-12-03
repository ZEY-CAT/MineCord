const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { parseContacts, trustedContacts } = require('../server/trusted-contacts');

test('private contact file is case-insensitive, constrained, and owner-specific', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'minecord-private-fixture-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const file = path.join(dir,'contacts.json');
  const owner = {id:'owner',username:'ZEY-CAT'}, listed = {id:'listed',username:'Friend_One'},
    stranger = {id:'stranger',username:'Stranger'};
  const data = { users:{[owner.username]:owner,[listed.username]:listed,[stranger.username]:stranger},
    trustedContactColors:{listed:'#FFFFFF'} };
  const save = (row) => writeFileSync(file,JSON.stringify({contacts:[row]}));
  save({username:'friend_one',color:'#2244aa'});
  let time = 3000;
  const notifications = [];
  const contacts = trustedContacts({data,ownerId:'owner',filename:file,now:()=>time,
    notify:(to,message)=>notifications.push({to,message})});
  assert.equal(contacts.canDM('ZEY-CAT','Friend_One'),true);
  assert.equal(contacts.canDM('Friend_One','ZEY-CAT'),true);
  assert.equal(contacts.canDM('Stranger','ZEY-CAT'),false);
  assert.equal(contacts.canDM('Friend_One','Stranger'),false);
  assert.equal(contacts.nameColor(listed),'#FFFFFF');
  const server={name:'Test only',members:['ZEY-CAT','Friend_One']};
  contacts.ping(stranger,server,'@ZEY-CAT hi');
  contacts.ping(listed,{...server,members:['Friend_One']},'@ZEY-CAT hi');
  contacts.ping(listed,server,'@ZEY-CATx not a ping');
  contacts.ping(listed,server,'@ZEY-CAT hi');
  contacts.ping(listed,server,'@ZEY-CAT again');
  assert.deepEqual(notifications,[{to:'ZEY-CAT',message:{type:'trusted_owner_ping',from:'Friend_One',serverName:'Test only'}}]);
  save({username:'Friend_One',color:'#2244aa',canPickColor:false});
  time+=4000;
  assert.equal(contacts.nameColor(listed),'#2244AA');
  writeFileSync(file,'malformed');
  time+=4000;
  assert.equal(contacts.canDM('Friend_One','ZEY-CAT'),false);
  assert.equal(contacts.nameColor(listed),null);
  assert.equal(trustedContacts({data,ownerId:'wrong',filename:file,notify(){}}).canDM('Friend_One','ZEY-CAT'),false);
  assert.throws(()=>parseContacts({contacts:[{username:'valid',color:'url("x")'}]}));
  assert.throws(()=>parseContacts({contacts:[{username:'same'},{username:'SaMe'}]}));
});
