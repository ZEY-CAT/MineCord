'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {mountServerTimeouts}=require('../server/server-timeouts');

function fixture(){
  let at=1_000_000, fail=false;
  const routes={}, events=[];
  const users=Object.fromEntries(['owner','peer','moderator'].map(username=>[username,{id:'id-'+username,username}]));
  const server={id:'server-one',owner:'owner',members:Object.keys(users)};
  const data={users,servers:[server]};
  const app={get:(_path,_auth,handler)=>routes.get=handler,post:(_path,_auth,handler)=>routes.post=handler};
  const api=mountServerTimeouts(app,{
    enabled:true,data,requireAuth:()=>{},originAllowed:req=>req.sameOrigin,
    eligibleAccount:()=>true,hasMember:(s,name)=>Boolean(s?.members.includes(name)),
    isPlatformOwner:()=>false,isServerStaff:()=>false,
    save:()=>{if(fail)throw Error('injected durable persistence failure');},
    notify:(_s,user,event)=>events.push({user:user.username,event}),now:()=>at
  });
  function request(who,body,sameOrigin=true){
    const reply={status:200};
    const res={set(name,v){reply[name]=v;return this;},status(code){reply.status=code;return this;},json(data){reply.data=data;return this;}};
    routes[body?'post':'get']({params:{serverId:server.id},minecordUser:users[who],body,sameOrigin},res);
    return reply;
  }
  return {users,data,api,request,server,events,tick:ms=>{at+=ms;},failSave:()=>{fail=true;}};
}

test('timeout expires at the exact server timestamp without a scheduler or notification',()=>{
  const f=fixture(), body={action:'timeout',username:'peer',durationMinutes:1,reason:'Test fixture'};
  assert.equal(f.request('owner',body,false).status,403);
  assert.equal(f.request('owner',body).status,200);
  const until=f.api.timeoutUntil(f.server.id,f.users.peer.id);
  assert.equal(until,1_060_000);
  f.tick(59_999);
  assert.equal(f.api.timeoutUntil(f.server.id,f.users.peer.id),until);
  f.tick(1);
  assert.equal(f.api.timeoutUntil(f.server.id,f.users.peer.id),null);
  assert.deepEqual(f.api.snapshot(f.users.peer),{serverTimeouts:{}});
  assert.equal(f.request('peer').data.timeoutUntil,null);
  assert.equal(f.events.length,1,'expiration never sends private moderation records to others');
});

test('server timeout mutations roll back enforcement, delegate state, and private audit on persistence failure',()=>{
  const f=fixture();
  assert.equal(f.request('owner',{action:'grant',username:'moderator'}).status,200);
  const previous=f.request('owner').data.audit;
  f.failSave();
  assert.equal(f.request('moderator',{action:'timeout',username:'peer',durationMinutes:5,reason:'Unsaved notes'}).status,503);
  assert.equal(f.request('owner',{action:'revoke',username:'moderator'}).status,503);
  assert.equal(f.request('moderator').data.canManage,true);
  assert.deepEqual(f.request('owner').data.audit,previous);
  assert.equal(f.api.timeoutUntil(f.server.id,f.users.peer.id),null);
  assert.deepEqual(f.events,[]);
});

test('delegation is bound to membership and cannot revive after explicit removal',()=>{
  const f=fixture();
  assert.equal(f.request('owner',{action:'grant',username:'moderator'}).status,200);
  assert.equal(f.request('moderator').data.canManage,true);
  f.server.members=f.server.members.filter(name=>name!=='moderator');
  assert.equal(f.request('moderator').status,404);
  f.api.clearDelegate(f.server,f.users.moderator);
  f.server.members.push('moderator');
  assert.equal(f.request('moderator').data.canManage,false);
});
