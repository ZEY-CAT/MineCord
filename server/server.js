require('dotenv').config();
const express=require('express'),http=require('http'),crypto=require('crypto'),fs=require('fs'),path=require('path');
const {WebSocketServer}=require('ws');
const oauthStateCookie=require('./oauth-state');
const oauthOriginHelper=require('./oauth-origin');
const devPortal=require('./dev-portal');
const {resolveLegacyDataPath,resolveDeveloperConfigPath}=require('./database-config');
const {linkVerifiedBedrockAccount}=require('./minecraft-accounts');
const PORT=Number(process.env.PORT||3000),APP_URL=process.env.APP_URL||process.env.RENDER_EXTERNAL_URL||`http://localhost:${PORT}`,DATA=resolveLegacyDataPath(process.env,__dirname);
if(APP_URL.startsWith('https://')){const publicOrigin=APP_URL.replace(/\/+$/,'');process.env.GOOGLE_CALLBACK_URL=`${publicOrigin}/auth/google/callback`;process.env.GITHUB_CALLBACK_URL=`${publicOrigin}/auth/github/callback`}
const OAUTH_ORIGIN_OPTIONS={appUrl:APP_URL,port:PORT};
function oauthOrigin(req){return oauthOriginHelper.originFromHost(req,OAUTH_ORIGIN_OPTIONS)}
function oauthRedirectUri(provider,origin){return oauthOriginHelper.callbackUrl(provider,origin,OAUTH_ORIGIN_OPTIONS)}
function oauthRedirectUriForState(provider,state,req){return oauthOriginHelper.callbackUrlFromState(provider,state,req,OAUTH_ORIGIN_OPTIONS)}
function oauthOriginAllowed(req){return oauthOriginHelper.originAllowed(req,OAUTH_ORIGIN_OPTIONS)}
const app=express(),server=http.createServer(app),wss=new WebSocketServer({server,verifyClient:({origin,req},done)=>{if(origin&&!oauthOriginAllowed({headers:{origin,host:req.headers.host}}))return done(false,403,'Invalid origin');const user=authUser(req);if(!user)return done(false,401,'Sign in required.');const ban=bans.activeBan(data,user);if(ban)return done(false,403,bans.banMessage(ban));done(true)}});
app.set('trust proxy', 1);
const blank={users:{},servers:[],messages:{},friends:{},invites:{},oauthStates:{},gameActivities:{},dmRead:{},groupDms:{},groupRead:{},gameServers:[],gameAccounts:[],eaglercraftLinks:[],bans:[],banAudit:[]};
const database=require('./database');
const {createMeteredTurnService}=require('./metered-turn');
const meteredTurn=createMeteredTurnService({database});
let voiceRelayObservation=null;
function voiceRelayState(){
  let fallbackConfigured=false;
  try { fallbackConfigured=turnConfig.createRtcConfig('status-check').turn.configured===true; } catch {}
  if(!meteredTurn.configured&&!fallbackConfigured)return 'not_configured';
  if(voiceRelayObservation&&Date.now()-voiceRelayObservation.checkedAt<300000)
    return voiceRelayObservation.available?'credentials_issued':'unavailable';
  return 'configured_unverified';
}

const accountLinks=require('./account-links');
const accountMerge=require('./account-merge');
const {mountDeveloperBots}=require('./developer-bots');
const {trustedContacts,mountTrustedContacts}=require('./trusted-contacts');
const {freeNitro}=require('./nitro-free');
const {canChooseUsername,renameOnboardingUser}=require('./onboarding-username');
const games=require('./games');
const { updaterRoutes } = require('./updater-routes');
const shopModule=require('./shop');
const {companionPreferenceRoutes}=require('./companion-preferences');
const {officialServerRoutes,provisionOfficialServers,NITRO_SERVER_ID}=require('./official-server');
const {mentionedUsers}=require('./channel-mentions');
const bans=require('./bans');
const multiplayer=require('./games-multiplayer');
const {matchPresence}=require('./match-presence');
const roles=require('./roles');
const turnConfig=require('./turn-config');
const {createEaglercraftArchive}=require('./extension-archive');
const {requestTimingMiddleware, withDbTiming, withDbTimingAsync, withWsTiming, withWsTimingAsync, updateConnectionGauges, updateCacheGauges, metrics} = require('./metrics');
const {
  userCache, serverCache, channelCache, messageCache, friendCache, activityCache,
  keys, invalidateUserCaches, invalidateServerCaches, invalidateChannelCaches,
  invalidateMessageCaches, invalidateDMCaches, getAllCacheStats
} = require('./cache');
let data=database.loadState(DATA,blank); for(const k in blank) if(data[k]===undefined)data[k]=blank[k];
let databaseObservation = {ok:true, time:Date.now()};
bans.ensureBans(data);
data.roleAudit ||= [];
data.accountMergeAudit ||= [];
function save(options){for(const user of Object.values(data.users))if(!user.role)user.role=user.onboardingCompletedAt?roles.ROLES.MEMBER:roles.ROLES.NEW_MEMBER;try{database.writeState(data,options);databaseObservation={ok:true,time:Date.now()}}catch(error){databaseObservation={ok:false,time:Date.now()};throw error}userCache.clear();serverCache.clear();channelCache.clear();messageCache.clear();friendCache.clear();activityCache.clear()} function id(p){return p+'-'+Date.now().toString(36)+'-'+crypto.randomBytes(4).toString('hex')} function clean(x,n=100){return String(x??'').trim().slice(0,n)} function reservedUsername(value){const name=String(value||'').toLowerCase();return name==='__proto__'||name==='constructor'||name==='prototype'} function cleanAvatar(value){const avatar=clean(value,500);if(!avatar)return '';try{const url=new URL(avatar);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null}catch{return null}} function canonicalUsername(value){const raw=clean(value,32);if(!raw)return '';if(data.users[raw])return raw;const byId=Object.values(data.users).find(user=>user.id===raw);if(byId)return byId.username;const match=Object.keys(data.users).find(name=>name.toLowerCase()===raw.toLowerCase());return match||raw} function pair(a,b){return [canonicalUsername(a),canonicalUsername(b)].sort().join('::')} function canonicalizeFriends(){const original=data.friends||{},normalized={};let changed=false;for(const [key,friend] of Object.entries(original)){const a=canonicalUsername(friend?.a),b=canonicalUsername(friend?.b),by=canonicalUsername(friend?.by)||a;if(!a||!b||a===b||!data.users[a]||!data.users[b]){changed=true;continue}const left=a<b?a:b,right=a<b?b:a,status=friend?.status==='accepted'?'accepted':'pending',normalizedKey=pair(left,right),existing=normalized[normalizedKey];if(!existing||(status==='accepted'&&existing.status!=='accepted'))normalized[normalizedKey]={a:left,b:right,status,by:data.users[by]?by:left,...(status==='accepted'&&Number.isSafeInteger(friend.acceptedAt)&&friend.acceptedAt>0?{acceptedAt:friend.acceptedAt}:{})};if(key!==normalizedKey||friend?.a!==left||friend?.b!==right||friend?.by!==by||friend?.status!==status)changed=true}if(changed||Object.keys(original).length!==Object.keys(normalized).length){data.friends=normalized;save()}}
let APP_OWNER_USER_ID=String(process.env.APP_OWNER_USER_ID||'').trim();
const APP_OWNER_USERNAME=String(process.env.APP_OWNER_USERNAME===undefined?'ZEY-CAT':process.env.APP_OWNER_USERNAME).trim();
function resolveOwnerAccount(){
 const byId=APP_OWNER_USER_ID?Object.values(data.users).find(user=>user.id===APP_OWNER_USER_ID):null;
 if(byId)return byId;
 if(!APP_OWNER_USERNAME)return null;
 const matches=Object.values(data.users).filter(user=>String(user.username||'').toLowerCase()===APP_OWNER_USERNAME.toLowerCase());
 if(matches.length===1)return matches[0];
 if(matches.length>1)console.warn(`APP_OWNER_USERNAME matches ${matches.length} accounts; refusing to guess. Set APP_OWNER_USER_ID explicitly.`);
 return null;
}
function initializeRoles(){
 let changed=false;
 for(const user of Object.values(data.users)){
  const role=roles.normalizeRole(user.role, roles.ROLES.MEMBER);
  if(user.role!==role){user.role=role;changed=true}
 }
 const owner=resolveOwnerAccount();
 if(owner){APP_OWNER_USER_ID=owner.id;if(owner.role!==roles.ROLES.APP_OWNER){owner.role=roles.ROLES.APP_OWNER;changed=true}
  if(shopModule.grantNitroToConfiguredOwner(data,owner,String(process.env.APP_OWNER_NITRO_USERNAME||'').trim(),id))changed=true;
 }
 else if(APP_OWNER_USER_ID)console.warn('APP_OWNER_USER_ID does not match an existing MINECORD account.');
 else if(APP_OWNER_USERNAME)console.warn(`APP_OWNER_USERNAME "${APP_OWNER_USERNAME}" does not match an existing MINECORD account.`);
 if(changed)save();
}
initializeRoles();
canonicalizeFriends();
const MANUAL_PRESENCE_STATUSES=new Set(['online','away','dnd','offline']);
function manualPresenceFor(username){const status=data.users[username]?.presenceStatus;return MANUAL_PRESENCE_STATUSES.has(status)?status:'online'}
function userConnected(username){return [...clients.values()].includes(username)}
function activeCallCount(username){let count=0;for(const set of rooms.values())if(set.has(username))count++;for(const call of calls.values())if(call.participants?.has(username))count++;return count}
const socketVisibility=new WeakMap(),visibilityBroadcasts=new Map();
function appPresenceFor(username){
 const manual=manualPresenceFor(username);
 if(manual==='offline')return 'off_app';
 let connected=false;
 for(const [socket,user] of clients){
  if(user!==username||socket.readyState!==1)continue;
  connected=true;
  // Older clients do not send visibility and keep their existing online behavior.
  if(socketVisibility.get(socket)!==false)return 'foreground';
 }
 return connected?'background':'off_app';
}
function presenceFor(username){
 const manual=manualPresenceFor(username),app=appPresenceFor(username);
 if(app==='off_app')return 'offline';
 if(activeCallCount(username)>0)return 'in_call';
 if(manual==='dnd')return 'dnd';
 return manual==='away'||app==='background'?'away':'online';
}
function broadcastAppVisibility(subject){
 if(visibilityBroadcasts.has(subject))return;
 const timer=setTimeout(()=>{
  visibilityBroadcasts.delete(subject);
  for(const [client,viewer] of clients){
   if(viewer===subject||isAcceptedFriend(viewer,subject)){
    send(client,{type:'presence',online:onlineFor(viewer),members:visibleProfilesFor(viewer)});
   }
  }
 },250);
 timer.unref();
 visibilityBroadcasts.set(subject,timer);
}
function isAcceptedFriend(a,b){const friendship=data.friends[pair(a,b)];return friendship?.status==='accepted'}
function existingDirectMessages(username,peer) {
 return data.messages[`dm:${pair(username,peer)}`] || [];
}
function hasDirectMessageBlock(username,peer) {
 const actor=data.users[username], target=data.users[peer];
 if(!actor?.id||!target?.id)return false;
 return (Array.isArray(actor.blockedDmUserIds)&&actor.blockedDmUserIds.includes(target.id)) ||
        (Array.isArray(target.blockedDmUserIds)&&target.blockedDmUserIds.includes(actor.id));
}
function eligibleDirectMessageAccount(user) {
 return Boolean(user?.id&&!user.isBot&&!roles.needsGuidelines(user,APP_OWNER_USER_ID)&&!bans.activeBan(data,user));
}
function sharesActiveDMServer(username,peer) {
 return data.servers.some(server=>serverHasMember(server,username)&&serverHasMember(server,peer));
}
function exactDirectMessageUsername(value) {
 if(typeof value!=='string'||value.length>32)return '';
 const raw=value.trim();
 if(!raw)return '';
 if(Object.hasOwn(data.users,raw))return raw;
 const lower=raw.toLowerCase();
 return Object.keys(data.users).find(username=>username.toLowerCase()===lower)||'';
}
function allowsNonFriendDMs(user) {
 // Retain the legacy storage key so explicit opt-outs survive the default change.
 return user?.allowSharedServerDMs!==false;
}
function canSendDirectMessage(username,peer) {
 if(username===peer||!Object.hasOwn(data.users,username)||!Object.hasOwn(data.users,peer))return false;
 const actor=data.users[username], target=data.users[peer];
 if(!eligibleDirectMessageAccount(actor)||!eligibleDirectMessageAccount(target)||hasDirectMessageBlock(username,peer))return false;
 return isAcceptedFriend(username,peer)||allowsNonFriendDMs(target);
}
function canAccessDM(username,peer) {
 if(username===peer||!Object.hasOwn(data.users,peer))return false;
 // Keep history for the two participants after blocking or changing privacy.
 return existingDirectMessages(username,peer).length>0 || canSendDirectMessage(username,peer);
}
const dmOpenAttempts=new Map(), newStrangerDMs=new Map(), muteChangeAttempts=new Map();
function directMessageRateLimited(attempts,userId,max){
 const now=Date.now();
 const row=attempts.get(userId);
 if(!row||row.until<=now){attempts.set(userId,{count:1,until:now+10*60*1000});return false;}
 if(row.count>=max)return true;
 row.count++;
 return false;
}
setInterval(()=>{
 const now=Date.now();
 for(const attempts of [dmOpenAttempts,newStrangerDMs,muteChangeAttempts]){
   for(const [userId,row] of attempts)if(row.until<=now)attempts.delete(userId);
 }
},60*1000).unref();
function knownDirectMessagePeer(username,peer) {
 return Boolean(peer&&(isAcceptedFriend(username,peer)||existingDirectMessages(username,peer).length));
}
function directMessagePeerFor(username,value) {
 const exact=exactDirectMessageUsername(value);
 if(exact)return exact;
 if(typeof value!=='string'||value.length>32)return '';
 const legacy=canonicalUsername(value);
 return knownDirectMessagePeer(username,legacy)?legacy:'';
}
function channelForUser(username,scope,type){const separator=scope.indexOf(':');if(separator<1)return null;const server=data.servers.find(item=>item.id===scope.slice(0,separator));if(!serverHasMember(server,username))return null;const channel=server.channels?.find(item=>item.id===scope.slice(separator+1));return channel&&(!type||channel.type===type)?{server,channel}:null}
const SERVER_PERMISSION_KEYS=['manageServer','manageChannels','manageRoles','kickMembers','manageMessages'];
function emptyServerPermissions(){return Object.fromEntries(SERVER_PERMISSION_KEYS.map(key=>[key,false]))}
function isAppOwnerUsername(username){return Boolean(APP_OWNER_USER_ID&&data.users[username]?.id===APP_OWNER_USER_ID)}
function serverRolePermissions(server,username){if(!serverHasMember(server,username))return emptyServerPermissions();if(server.owner===username||isAppOwnerUsername(username))return Object.fromEntries(SERVER_PERMISSION_KEYS.map(key=>[key,true]));const result=emptyServerPermissions(),assigned=new Set(server.memberRoles?.[username]||[]);for(const role of server.roles||[])if(assigned.has(role.id))for(const key of SERVER_PERMISSION_KEYS)if(role.permissions?.[key])result[key]=true;return result}
function canServer(username,server,permission){return Boolean(serverRolePermissions(server,username)[permission])}
function cleanRoleColor(value){const color=clean(value,7);return /^#[0-9a-f]{6}$/i.test(color)?color.toLowerCase():'#99aab5'}
function normalizeServerRole(role){const permissions=emptyServerPermissions();for(const key of SERVER_PERMISSION_KEYS)permissions[key]=Boolean(role?.permissions?.[key]);return{id:clean(role?.id,80)||id('role'),name:clean(role?.name,32)||'New Role',color:cleanRoleColor(role?.color),permissions,position:Number.isFinite(Number(role?.position))?Number(role.position):0}}
function initializeServerRoles(){let changed=false;for(const server of data.servers){if(!Array.isArray(server.roles)){server.roles=[];changed=true}if(!server.memberRoles||typeof server.memberRoles!=='object'||Array.isArray(server.memberRoles)){server.memberRoles={};changed=true}server.roles=server.roles.map(role=>{const normalized=normalizeServerRole(role);if(JSON.stringify(normalized)!==JSON.stringify(role))changed=true;return normalized});const validRoles=new Set(server.roles.map(role=>role.id));for(const [member,roleIds] of Object.entries(server.memberRoles)){if(!server.members?.includes(member)){delete server.memberRoles[member];changed=true;continue}const filtered=(Array.isArray(roleIds)?roleIds:[]).filter(roleId=>validRoles.has(roleId));if(filtered.length!==(roleIds?.length||0)){server.memberRoles[member]=filtered;changed=true}}}if(changed)save()}
initializeServerRoles();
function validRtcSignal(signal){
 if(!signal||typeof signal!=='object'||Array.isArray(signal))return false;
 if(signal.renegotiate===true&&Object.keys(signal).length===1)return true;
 if(signal.description&&signal.candidate===undefined){
  const description=signal.description;
  return description&&['offer','answer'].includes(description.type)&&typeof description.sdp==='string'&&description.sdp.length<=100000;
 }
 if(signal.candidate&&signal.description===undefined){
  const candidate=signal.candidate;
  return candidate&&typeof candidate==='object'&&typeof candidate.candidate==='string'&&candidate.candidate.length<=4096
   &&(candidate.sdpMid===null||candidate.sdpMid===undefined||typeof candidate.sdpMid==='string')
   &&(candidate.sdpMLineIndex===null||candidate.sdpMLineIndex===undefined||Number.isInteger(candidate.sdpMLineIndex));
 }
 return false;
}
function toServerMembers(serverId,message,mentioned){
 const members=new Set(serverVisibleMembers(data.servers.find(item=>item.id===serverId)));
 const clientMessage=message.server?{...message,server:serverForMemberView(message.server)}:message;
 const mentionMessage=mentioned?.size?{...clientMessage,mentioned:true}:null;
 for(const [client,username] of clients)if(members.has(username))send(client,mentionMessage&&mentioned.has(username)?mentionMessage:clientMessage);
}
function pub(u,viewer=u.username){return {id:u.id,username:u.username,displayName:u.displayName,avatar:u.avatar||'',title:shopModule.equippedTitle(data,u.id),cosmetics:shopModule.equippedCosmetics(data,u.id),nameColor:u.id===APP_OWNER_USER_ID?'#880000':trusted.nameColor(u),minecraft:u.minecraft||null,activity:activityPresenceFor(u.username,viewer),showGameActivity:u.showGameActivity===true,presence:presenceFor(u.username),...(u.username===viewer||isAcceptedFriend(viewer,u.username)?{appPresence:appPresenceFor(u.username)}:{}),manualPresence:manualPresenceFor(u.username),oauth:u.oauth?{provider:u.oauth.provider}:null,role:u.id===APP_OWNER_USER_ID?roles.ROLES.APP_OWNER:u.role||roles.ROLES.MEMBER,roleLabel:roles.ROLE_LABELS[u.id===APP_OWNER_USER_ID?roles.ROLES.APP_OWNER:u.role]||roles.ROLE_LABELS.member,onboardingCompletedAt:u.onboardingCompletedAt||null,requiresGuidelines:roles.needsGuidelines(u,APP_OWNER_USER_ID),...(u.username===viewer&&roles.needsGuidelines(u,APP_OWNER_USER_ID)?{canChooseOnboardingUsername:canChooseUsername(u)}:{}),createdAt:u.createdAt}}
function send(ws,o){if(ws&&ws.readyState===1)ws.send(JSON.stringify(o))} function toUser(name,o){for(const [ws,u] of clients)if(u===name)send(ws,o)} function disconnectUser(name,reason='Account unavailable.'){for(const [ws,u] of clients)if(u===name)try{ws.close(1008,reason)}catch{}}
function onlineFor(username){return [...new Set(clients.values())].filter(subject=>subject===username||(isAcceptedFriend(username,subject)&&presenceFor(subject)!=='offline'))}
function visibleProfilesFor(username){const names=new Set([username,...clients.values()]);for(const friendship of Object.values(data.friends||{}))if(friendship.status==='accepted'&&(friendship.a===username||friendship.b===username)){names.add(friendship.a);names.add(friendship.b)}return Object.fromEntries([...names].filter(name=>data.users[name]&&(name===username||isAcceptedFriend(username,name))).map(name=>[name,pub(data.users[name],username)]))}
function notifyAccountChange(subject){
  toUser(subject.username,{type:'profile',me:pub(subject)});
  for(const [client,viewer] of clients){
    if(viewer!==subject.username&&isAcceptedFriend(viewer,subject.username)){
      send(client,{type:'friend_profile',user:pub(subject,viewer)});
    }
  }
}
function broadcastPresence(){for(const [client,username] of clients)send(client,{type:'presence',online:onlineFor(username),members:visibleProfilesFor(username)})}
const BUILT_PUBLIC=process.env.MINECORD_PUBLIC_DIR?path.resolve(process.env.MINECORD_PUBLIC_DIR):path.join(__dirname,'../dist/web');
const PUBLIC=fs.existsSync(path.join(BUILT_PUBLIC,'index.html'))?BUILT_PUBLIC:path.join(__dirname,'../public');
app.use(express.json({limit:'256kb'}));
app.use((req,res,next)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy','camera=(self), geolocation=(), microphone=(self)');
  if(APP_URL.startsWith('https://'))res.setHeader('Strict-Transport-Security','max-age=31536000');
  next();
});

// Serve crawler metadata before the static middleware and homepage fallback.
app.get('/sitemap.xml',(req,res)=>{
  res.type('application/xml').sendFile(path.join(__dirname,'../public/sitemap.xml'));
});
app.get('/robots.txt',(req,res)=>{
  res.type('text/plain').sendFile(path.join(__dirname,'../public/robots.txt'));
});

app.get('/status', (_q, r) => r.sendFile(path.join(PUBLIC, 'status.html')));

app.get('/community-rules', (_q, r) => r.sendFile(path.join(PUBLIC, 'community-rules.html')));

app.get('/privacy',(req,res)=>{
  res.sendFile(path.join(__dirname,'../public/privacy.html'));
});

// Landing page at root. Auth results from older links are sent to the app screen.
app.get('/',(req,res)=>{
  const authQueryKeys=['oauth','auth_error','account_link','account_link_error','minecraft_link','minecraft_link_error','bedrock_link','bedrock_link_error'];
  if(authQueryKeys.some(key=>Object.prototype.hasOwnProperty.call(req.query,key))){
    const queryIndex=req.originalUrl.indexOf('?');
    return res.redirect('/app'+(queryIndex>=0?req.originalUrl.slice(queryIndex):''));
  }
  const landingPath=path.join(PUBLIC,'landing.html');
  if(fs.existsSync(landingPath)){
    res.sendFile(landingPath);
  }else{
    res.redirect('/app');
  }
});

// Web app at /app
app.get('/app',(req,res)=>{
  const appPath=path.join(PUBLIC,'index.html');
  if(fs.existsSync(appPath)){
    res.sendFile(appPath);
  }else{
    res.status(404).send('Web app not found');
  }
});

// Branded download page. Only lists artifacts that actually exist in the latest release.
app.get('/download',(req,res)=>{
  const downloadPath=path.join(PUBLIC,'download.html');
  if(fs.existsSync(downloadPath))return res.sendFile(downloadPath);
  res.redirect('/app');
});

let downloadCache={at:0,data:null};
async function fallbackDownloads(){
  const packageVersion=require('../package.json').version;
  let tag=`v${packageVersion}`;
  try{
    const latest=await fetch('https://github.com/ZEY-CAT/MineCord/releases/latest',{method:'HEAD',redirect:'follow',headers:{'User-Agent':'MineCord-Downloads'}});
    const match=String(latest.url||'').match(/\/tag\/([^/?#]+)/);
    if(match)tag=match[1];
  }catch{}
  const version=tag.replace(/^v/,'');
  const base=`https://github.com/ZEY-CAT/MineCord/releases/download/${encodeURIComponent(tag)}`;
  const names=[
    'MineCord-Android.apk',
    'MineCord-macOS-Intel.dmg',
    'MineCord-macOS-AppleSilicon.dmg',
    'MineCord-Web.zip',
    `MINECORD_${version}_x64-setup.exe`,
    `MINECORD.Setup.${version}.exe`,
    `MineCord-Tauri-Lite-v${version}-Windows-x64.zip`,
    `MINECORD_${version}_amd64.AppImage`,
    `MINECORD_${version}_amd64.deb`,
    `MINECORD-${version}-1.x86_64.rpm`
  ];
  const assets=[];
  await Promise.all(names.map(async name=>{
    const url=`${base}/${encodeURIComponent(name)}`;
    try{
      const response=await fetch(url,{method:'HEAD',redirect:'follow',headers:{'User-Agent':'MineCord-Downloads'}});
      if(!response.ok)return;
      assets.push({name,url,size:Number(response.headers.get('content-length'))||0,contentType:response.headers.get('content-type')||'',downloads:0});
    }catch{}
  }));
  assets.sort((a,b)=>a.name.localeCompare(b.name));
  return {release:{tag,name:`MINECORD ${tag}`,url:`https://github.com/ZEY-CAT/MineCord/releases/tag/${encodeURIComponent(tag)}`,publishedAt:null},assets};
}
app.get('/api/downloads',async(req,res)=>{
  if(downloadCache.data&&Date.now()-downloadCache.at<10*60*1000)return res.json(downloadCache.data);
  const fallback={release:null,assets:[]};
  try{
    const headers={'Accept':'application/vnd.github+json','User-Agent':'MineCord-Downloads'};
    if(process.env.GITHUB_TOKEN)headers.Authorization=`Bearer ${process.env.GITHUB_TOKEN}`;
    const response=await fetch('https://api.github.com/repos/ZEY-CAT/MineCord/releases?per_page=10',{headers});
    if(!response.ok)throw new Error(`GitHub releases request failed (${response.status}).`);
    const releases=await response.json();
    const release=(Array.isArray(releases)?releases:[]).find(item=>!item.draft&&!item.prerelease)||(Array.isArray(releases)?releases[0]:null);
    const data=release?{
      release:{tag:release.tag_name,name:release.name,url:release.html_url,publishedAt:release.published_at},
      assets:(release.assets||[]).filter(asset=>asset.state==='uploaded'&&Number(asset.size)>0).map(asset=>({name:asset.name,url:asset.browser_download_url,size:Number(asset.size),contentType:asset.content_type,downloads:asset.download_count}))
    }:fallback;
    if(!data.assets.length&&!data.release)throw new Error('No release assets returned.');
    downloadCache={at:Date.now(),data};
    res.set('Cache-Control','public, max-age=600');
    res.json(data);
  }catch(error){
    const data=await fallbackDownloads();
    downloadCache={at:Date.now(),data};
    res.set('Cache-Control','public, max-age=300');
    res.json(data);
  }
});

app.get('/eaglercraft-extension.zip',(req,res)=>{
 try{
  const archive=createEaglercraftArchive();
  res.status(200).set({
   'Content-Type':'application/zip',
   'Content-Disposition':'attachment; filename="minecord-eaglercraft-extension.zip"',
   'Content-Length':String(archive.length),
   'Cache-Control':'no-cache',
   'X-Content-Type-Options':'nosniff'
  }).send(archive);
 }catch(error){
  console.error('[extension-download] Could not package extension:',error.message);
  res.status(503).json({error:'The Eaglercraft extension download is temporarily unavailable.'});
 }
});
app.use(express.static(PUBLIC));
function cookieToken(req){const raw=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('mc_session='));if(!raw)return '';try{return decodeURIComponent(raw.slice(11))}catch{return ''}}
function authUser(req){const token=cookieToken(req);if(!token)return null;const session=database.findSession(crypto.createHash('sha256').update(token).digest('hex'));return session?Object.values(data.users).find(u=>u.id===session.user_id)||null:null}
function requireAuth(req,res,next){req.minecordUser=authUser(req);if(!req.minecordUser)return res.status(401).json({error:'Please sign in again.'});const ban=bans.activeBan(data,req.minecordUser);if(ban)return res.status(403).json({error:bans.banMessage(ban),code:'account_banned',ban:bans.publicBan(ban)});next()}
function setSession(res,user){const token=crypto.randomBytes(32).toString('base64url'),expires=Date.now()+30*24*60*60*1000;database.createSession(crypto.createHash('sha256').update(token).digest('hex'),user.id,expires);res.cookie('mc_session',token,{httpOnly:true,sameSite:'lax',secure:APP_URL.startsWith('https://'),path:'/',maxAge:expires-Date.now()})}
function localUser(username,password){const salt=crypto.randomBytes(16).toString('hex'),hash=crypto.scryptSync(password,salt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024}).toString('hex');return {salt,hash}}
function validPassword(password,user){if(!user.passwordHash||!user.passwordSalt)return false;const actual=crypto.scryptSync(password,user.passwordSalt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024}),expected=Buffer.from(user.passwordHash,'hex');return expected.length===actual.length&&crypto.timingSafeEqual(actual,expected)}
function validLocalCredential(password,credential){
 if(!credential?.passwordHash||!credential?.passwordSalt)return false;
 const actual=crypto.scryptSync(password,credential.passwordSalt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024});
 const expected=Buffer.from(credential.passwordHash,'hex');
 return expected.length===actual.length&&crypto.timingSafeEqual(actual,expected)
}
function hasValidPassword(password,user){return [user,...(user.passwordCredentials||[])].some(credential=>validLocalCredential(password,credential))}
function originAllowed(req){return oauthOriginAllowed(req)}
app.use('/dev',devPortal.createDevPortalRouter({
 publicDirectory:PUBLIC,
 repositoryRoot:path.resolve(__dirname,'..'),
 workspaceRoot:process.env.MINECORD_DEVELOPER_WORKSPACE_ROOT||path.join(require('node:os').tmpdir(),'minecord-dev-workspaces'),
 configPath:resolveDeveloperConfigPath(process.env,__dirname),
 originAllowed,
 audit:event=>console.info('[dev-portal]',JSON.stringify({...event,at:Date.now()}))
}));
const loginAttempts=new Map();
const LOGIN_WINDOW_MS=15*60*1000,LOGIN_MAX_FAILURES=10;
function loginAttemptKey(req,username){return `${req.ip||req.socket?.remoteAddress||'unknown'}|${String(username||'').toLowerCase()}`}
function loginRateLimited(key){const entry=loginAttempts.get(key);if(!entry)return false;if(entry.resetAt<=Date.now()){loginAttempts.delete(key);return false}return entry.count>=LOGIN_MAX_FAILURES}
function recordLoginFailure(key){const now=Date.now(),entry=loginAttempts.get(key);if(!entry||entry.resetAt<=now)loginAttempts.set(key,{count:1,resetAt:now+LOGIN_WINDOW_MS});else entry.count++}
function clearLoginFailures(key){loginAttempts.delete(key)}
setInterval(()=>{const now=Date.now();for(const [key,entry] of loginAttempts)if(entry.resetAt<=now)loginAttempts.delete(key)},60*1000).unref();
accountLinks.accountLinkRoutes(app,{data,save,authUser,requireAuth,setSession,appUrl:APP_URL,ownerUserId:APP_OWNER_USER_ID,createId:id,cleanAvatar,notifyAccountChange,originAllowed,oauthOrigin,oauthRedirectUri,oauthRedirectUriForState,database,activeBan:user=>bans.activeBan(data,user),banMessage:bans.banMessage,bindBrowserToOAuthState:oauthStateCookie.bindBrowserToOAuthState,hasBrowserOAuthState:oauthStateCookie.hasBrowserOAuthState,clearBrowserOAuthState:oauthStateCookie.clearBrowserOAuthState});
accountMerge.ensureMergeState(data);
shopModule.initializeShop(data);
companionPreferenceRoutes(app,{data,save,requireAuth,originAllowed,companionCosmetics:shopModule.companionCosmetics,onError:()=>console.warn('[companion] Could not persist companion preferences.')});
const claimableQuestAccount=user=>Boolean(user&&!user.isBot&&Object.hasOwn(data.users,user.username)&&data.users[user.username].id===user.id&&!roles.needsGuidelines(user,APP_OWNER_USER_ID)&&!bans.activeBan(data,user));
const {OFFICIAL_GREETING_SCOPE,isOfficialGreeting}=require('./quests');
const questRewards=require('./quest-rollout').mountQuestRollout(app,{
 publicDir:PUBLIC,requireAuth,originAllowed,data,save,createId:id,
 isOwner:user=>Boolean(APP_OWNER_USER_ID&&user?.id===APP_OWNER_USER_ID),
 canClaim:claimableQuestAccount,
 canVerifyOfficialGreeting:user=>officialServer.isConfigured()&&Boolean(channelForUser(user.username,OFFICIAL_GREETING_SCOPE,'text')),
 canClaimLegacy:user=>Boolean(APP_OWNER_USER_ID)&&claimableQuestAccount(user)
});
const queuedQuestUsers=new Set();
function scheduleQuestEvaluation(user){
 if(!questRewards.automatic||!user?.id||queuedQuestUsers.has(user.id))return;
 queuedQuestUsers.add(user.id);
 void questRewards.evaluateForUser(user).then(result=>{
   if(result.ok&&result.newRewards.length&&data.users[user.username]?.id===user.id){
     toUser(user.username,{type:'quest_reward',hasNewRewards:true});
   }
 }).catch(()=>console.warn('MineCord automatic quest notification failed.'))
 .finally(()=>queuedQuestUsers.delete(user.id));
}
const oauthContext={data,save,authUser,requireAuth,setSession,appUrl:APP_URL,ownerUserId:APP_OWNER_USER_ID,createId:id,originAllowed,oauthOrigin,oauthRedirectUri,oauthRedirectUriForState,database,bindBrowserToOAuthState:oauthStateCookie.bindBrowserToOAuthState,hasBrowserOAuthState:oauthStateCookie.hasBrowserOAuthState,clearBrowserOAuthState:oauthStateCookie.clearBrowserOAuthState,validPassword:hasValidPassword,buildAuthorizationUrl:accountLinks.buildAuthorizationUrl,fetchIdentity:accountLinks.fetchIdentity,invalidateConnections:(userIds,usernames=[])=>{for(const [socket,username] of clients)if(usernames.includes(username)||userIds.includes(data.users[username]?.id))socket.close(1008,'Account merged. Sign in again.')}};
accountMerge.mergeRoutes(app,oauthContext);
games.gamesRoutes(app,{data,save,requireAuth,id,originAllowed,database});
const communityServerContext={
 data,save,requireAuth,originAllowed,ownerUserId:APP_OWNER_USER_ID,
 needsGuidelines:user=>roles.needsGuidelines(user,APP_OWNER_USER_ID),toUser,notifyServerMembers,
 hasNitro:userId=>shopModule.hasNitro?.(data,userId)===true
};
const officialServer=officialServerRoutes(app,communityServerContext);
const nitroServer=officialServerRoutes(app,communityServerContext,true);
const provisioning=provisionOfficialServers({...communityServerContext,expectedUsername:process.env.APP_OWNER_COMMUNITY_USERNAME});
if(provisioning.status==='owner-mismatch')console.warn('[community] Configured provisioning did not match the tracked owner. No communities were changed.');
if(provisioning.status==='conflict')console.warn('[community] Existing community identity conflict. No communities were changed. Reserved ID:',provisioning.community,'reason:',provisioning.reason);
const hasFreeNitroOffer=freeNitro({blockedRoots:[path.resolve(__dirname,".."),PUBLIC]});
function serverHasMember(server,username){return server?.id===NITRO_SERVER_ID?nitroServer.isMember(server,data.users[username]):Boolean(server?.members?.includes(username))}
function serverVisibleMembers(server){return (server?.members||[]).filter(username=>serverHasMember(server,username))}
function serverForMemberView(server){
 if(!server)return server;
 const view=server.id===NITRO_SERVER_ID?nitroServer.memberView(server):server;
 const coOwner=view.members?.find(name=>name!==view.owner&&isAppOwnerUsername(name));
 return {...view,coOwner:coOwner||null};
}

updaterRoutes(app,{data,save,requireAuth,originAllowed,APP_OWNER_USER_ID});
shopModule.shopRoutes(app,{data,save,requireAuth,originAllowed,createId:id,canOfferNitro:()=>nitroServer.isConfigured(), canNitroPing:()=>trusted.nitroPingsEnabled(),canClaimFreeNitro:user=>nitroServer.isConfigured()&&hasFreeNitroOffer(user),canUseShop:user=>user.id===APP_OWNER_USER_ID||user.role!==roles.ROLES.NEW_MEMBER,hasUnlimitedCredits:user=>user.id===APP_OWNER_USER_ID||user.role===roles.ROLES.APP_OWNER,onCosmeticsChanged:user=>{for(const [client,viewer] of clients){if(viewer===user.username)send(client,{type:'profile',me:pub(user)});else if(isAcceptedFriend(viewer,user.username))send(client,{type:'friend_profile',user:pub(user,viewer)})}}});
bans.banRoutes(app,{data,save,requireAuth,originAllowed,ownerUserId:APP_OWNER_USER_ID,createId:id,database,disconnectUser});
const moderationEnabled=process.env.MINECORD_MODERATION_ENABLED==='true';
const serverTimeouts=require('./server-timeouts').mountServerTimeouts(app,{
 enabled:moderationEnabled,data,requireAuth,originAllowed,
 eligibleAccount:eligibleDirectMessageAccount,hasMember:serverHasMember,
 isPlatformOwner:user=>Boolean(APP_OWNER_USER_ID&&user.id===APP_OWNER_USER_ID),
 isServerStaff:(server,user)=>SERVER_PERMISSION_KEYS.some(permission=>canServer(user.username,server,permission)),
 save:()=>database.saveChatCursor(data),
 notify(server,user,event){
  if(event.timeoutUntil)removeServerVoice(server,user.username);
  toUser(user.username,event);
 }
});
function moderationReviewAccess(user){
 if(!eligibleDirectMessageAccount(user))return null;
 if(APP_OWNER_USER_ID&&user.id===APP_OWNER_USER_ID)return {platform:true,channelScopes:[]};
 const channelScopes=data.servers.flatMap(server=>canServer(user.username,server,'manageMessages')
   ? (server.channels||[]).filter(channel=>channel.type==='text').map(channel=>server.id+':'+channel.id) : []);
 return channelScopes.length?{platform:false,channelScopes,reviewerId:user.id}:null;
}
function groupModerationTarget(report){
 if(report.kind!=='group'||typeof report.group_scope!=='string')return null;
 const group=data.groupDms?.[report.group_scope];
 const reporter=Object.values(data.users).find(user=>user.id===report.reporter_id);
 if(!group||!reporter||!groupForUser(reporter.username,group.id))return null;
 const scope='gdm:'+group.id,messages=data.messages[scope];
 const message=messages?.find(item=>item.id===report.message_id);
 if(!message||data.users[message.from]?.id!==report.subject_id)return null;
 return {scope,group,message};
}
function groupModerationReadiness(report){
 const target=groupModerationTarget(report);
 if(!target)return 'message_unavailable';
 return target.message.text===report.message_text?'ready':'message_changed';
}
function prepareModerationRemoval(report,stored){
 let scope, recipients, serverId, group;
 if(report.kind==='channel'){
  if(stored.conversation_id!==null||!stored.server_id||!stored.channel_id)return null;
  serverId=stored.server_id;
  scope=serverId+':'+stored.channel_id;
  if(scope!==report.channel_scope)return null;
  const server=data.servers.find(item=>item.id===serverId);
  if(!server?.channels?.some(channel=>channel.id===stored.channel_id&&channel.type==='text'))return null;
 }else if(report.kind==='dm'){
  if(!stored.reporter_member||!stored.subject_member||!stored.conversation_id)return null;
  recipients=[report.reporter_id,report.subject_id].map(userId=>Object.values(data.users).find(user=>user.id===userId)?.username);
  if(recipients.some(name=>!name)||recipients[0]===recipients[1])return null;
  scope='dm:'+pair(...recipients);
  if(stored.conversation_id!==scope)return null;
 }else if(report.kind==='group'){
  const target=groupModerationTarget(report);
  if(!target)return null;
  ({group,scope}=target);
 }else return null;
 const messages=data.messages[scope];
 const index=messages?.findIndex(message=>message.id===report.message_id)??-1;
 const message=messages?.[index];
 if(index<0||message.text!==report.message_text||data.users[message.from]?.id!==report.subject_id)return null;
 if(recipients&&(message.from!==recipients[1]||(message.to!==undefined&&message.to!==recipients[0])))return null;
 const cursorRecords=[];
 const prior=messages[index-1]?.id;
 for(const name of recipients||group?.members||[]){
  const cursors=(group?data.groupRead:data.dmRead)?.[name];
  if(cursors?.[scope]!==message.id)continue;
  cursorRecords.push(cursors);
  if(prior)cursors[scope]=prior;
  else delete cursors[scope];
 }
 messages.splice(index,1);
 return {state:data,scope,recipients,serverId,groupId:group?.id,messageId:message.id,rollback(){
  messages.splice(index,0,message);
  for(const cursors of cursorRecords)cursors[scope]=message.id;
 }};
}
function notifyModerationRemoval({scope,recipients,serverId,groupId,messageId}){
 messageCache.clear();
 const event={type:'message_deleted',scope,messageId};
 if(serverId)return toServerMembers(serverId,event);
 if(groupId){
  for(const name of new Set(data.groupDms?.[groupId]?.members||[])){
   toUser(name,{...event,groupId});
   toUser(name,{type:'group_dm_unread',groupId,count:groupUnreadCount(name,groupId)});
  }
  return;
 }
 if(recipients){
  for(const [name,peer] of [recipients,[recipients[1],recipients[0]]]){
   toUser(name,{...event,peer});
   toUser(name,{type:'dm_unread',username:peer,count:dmUnreadCount(name,peer)});
  }
 }
}
app.get('/moderation',requireAuth,(q,r)=>{
 r.set('Cache-Control','no-store');
 if(!moderationEnabled||!moderationReviewAccess(q.minecordUser))return r.status(404).type('text/plain').send('Page unavailable.');
 r.set('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
 return r.sendFile(path.join(PUBLIC,'moderation-review.html'));
});
require('./moderation').mountModeration(app,{
 enabled:moderationEnabled,
 database,requireAuth,originAllowed,
 eligibleReporter:eligibleDirectMessageAccount,
 reviewAccess:moderationReviewAccess,
 prepareRemove:prepareModerationRemoval,notifyRemoval:notifyModerationRemoval,groupReadiness:groupModerationReadiness,
 getVisibleMessage(user,kind,scope,messageId){
  let messages, peer, groupScope;
  if(kind==='channel'){
   if(!channelForUser(user.username,scope,'text'))return null;
   messages=data.messages[scope]||[];
  }else if(kind==='group'){
   const group=groupForUser(user.username,scope);
   if(!group)return null;
   groupScope=group.id;
   messages=data.messages['gdm:'+group.id]||[];
  }else{
   peer=directMessagePeerFor(user.username,scope);
   if(!peer||!canAccessDM(user.username,peer))return null;
   messages=existingDirectMessages(user.username,peer);
  }
  const message=messages.find(item=>item.id===messageId);
  if(!message||message.from===user.username||typeof message.text!=='string')return null;
  if(kind==='dm'&&(message.from!==peer||(message.to!==undefined&&message.to!==user.username)))return null;
  const subject=Object.hasOwn(data.users,message.from)?data.users[message.from]:null;
  if(!subject?.id||subject.id===user.id)return null;
  return {subjectId:subject.id,channelScope:kind==='channel'?scope:null,groupScope,text:message.text.slice(0,2000)};
 },
 getVisibleProfile(user,{subjectId,subjectUsername}){
  const subject=subjectId
   ?Object.values(data.users).find(candidate=>candidate?.id===subjectId)
   :data.users[exactDirectMessageUsername(subjectUsername)];
  if(!subject?.id||subject.id===user.id||subject.isBot)return null;
  const viewer=user.username,target=subject.username;
  const sharedGroup=groupDmsFor(viewer).some(group=>group.members.includes(target));
  const sharedVisibleServer=data.servers.some(server=>serverHasMember(server,viewer)&&serverVisibleMembers(server).includes(target));
  // An open-DM policy alone does not make arbitrary accounts discoverable here.
  if(!knownDirectMessagePeer(viewer,target)&&!sharedGroup&&!sharedVisibleServer)return null;
  return {subjectId:subject.id,channelScope:null,text:null};
 },
 getVisibleServer(user,serverId){
  const server=data.servers.find(item=>item.id===serverId);
  // Use the same membership and entitlement check that controls the server list.
  return serverHasMember(server,user.username)?{serverId:server.id}:null;
 }
});

const trusted=trustedContacts({data,ownerId:APP_OWNER_USER_ID,notify:toUser,
 hasNitro:userId=>shopModule.hasNitro(data,userId),
 blockedRoots:[path.resolve(__dirname,'..'),PUBLIC]});
mountTrustedContacts(app,{contacts:trusted,data,requireAuth,originAllowed,save,
 needsOnboarding:user=>roles.needsGuidelines(user,APP_OWNER_USER_ID),
 onColor:user=>{for(const [client,viewer] of clients){if(viewer===user.username)send(client,{type:'profile',me:pub(user)});else if(isAcceptedFriend(viewer,user.username))send(client,{type:'friend_profile',user:pub(user,viewer)})}broadcastPresence()}});

mountDeveloperBots(app,{data,requireAuth,originAllowed,save,createId:id,broadcast:toServerMembers,
 needsOnboarding:user=>roles.needsGuidelines(user,APP_OWNER_USER_ID)||Boolean(bans.activeBan(data,user)),
 canManage:(user,server)=>serverHasMember(server,user.username)&&canServer(user.username,server,'manageServer')});

app.post('/api/onboarding/complete',requireAuth,(req,res)=>{
 if(!originAllowed(req))return res.status(403).json({error:'Request origin is not allowed.'});
 const account=req.minecordUser;
 if(!roles.needsGuidelines(account,APP_OWNER_USER_ID))return res.status(409).json({error:'Onboarding is already complete.',code:'onboarding_complete'});
 if(req.body?.acceptedGuidelines!==true)return res.status(400).json({error:'Confirm the community guidelines to finish onboarding.'});
 const previous=account.username,canChoose=canChooseUsername(account);
 const submitted=typeof req.body?.username==='string'?req.body.username.trim():'';
 // Password accounts already chose a permanent username when registering.
 const username=canChoose?submitted:previous;
 if(!canChoose&&submitted&&submitted!==previous)return res.status(400).json({error:'Use the username you chose when creating your account.'});
 if(canChoose){
   if(!/^[A-Za-z0-9_]{3,24}$/.test(username))return res.status(400).json({error:'Username must be 3–24 letters, numbers, or underscores.'});
   if(reservedUsername(username))return res.status(400).json({error:'That username is reserved.'});
   if(Object.values(data.users).some(other=>other.id!==account.id&&other.username.toLowerCase()===username.toLowerCase())||
      (username.toLowerCase()!==previous.toLowerCase()&&Object.hasOwn(data.mergedUsernames||{},username.toLowerCase()))) {
     return res.status(409).json({error:'That username is already taken.',code:'username_taken'});
   }
 }
 const renamed=username!==previous;
 const before={...data};
 const next=renamed?renameOnboardingUser(data,previous,username):{...data,users:{...data.users}};
 const acceptedAt=Date.now();
 const user={...next.users[username],...(canChoose?{displayName:username}:{}),role:roles.ROLES.MEMBER,onboardingCompletedAt:acceptedAt};
 next.users[username]=user;
 next.roleAudit=[...data.roleAudit,{id:id('role'),accountId:account.id,actorId:account.id,previousRole:account.role,newRole:roles.ROLES.MEMBER,createdAt:acceptedAt}];
 Object.assign(data,next);
 try { save(); } catch(error) { Object.assign(data,before); throw error; }
 const profile=pub(user);
 if(renamed)disconnectUser(previous,'Username confirmed. Reconnect to continue.');
 else toUser(username,{type:'profile',me:profile});
 broadcastPresence();
 res.json({user:profile});
});
app.get('/api/status', (_q, r) => {
  const recentDatabase = Date.now() - databaseObservation.time < 300000;
  const databaseStatus = recentDatabase ? (databaseObservation.ok ? 'operational' : 'unavailable') : 'unknown';
  const databaseNote = recentDatabase
    ? (databaseObservation.ok ? 'A recent database load or write succeeded.' : 'The latest database write failed.')
    : 'No database load or write has been observed in the last five minutes.';
  r.set('Cache-Control', 'no-store').json({
    checkedAt: new Date().toISOString(),
    voiceRelay: voiceRelayState(),
    services: [
      ['Website', 'operational', 'The website responded to this check.'],
      ['Database', databaseStatus, databaseNote],
      ['Authentication', 'unknown', 'Account sign-in and external providers require an authorized test.'],
      ['Messaging', 'unknown', 'Message delivery requires an authenticated test.'],
      ['WebSocket connections', wss.address() ? 'operational' : 'unavailable', 'This checks the server listener.'],
      ['Voice and video signaling', 'unknown', 'Call setup and media paths require an authenticated call.'],
      ['Notifications', 'unknown', 'Delivery depends on device permissions and push providers.'],
      ['Rich Presence', 'unknown', 'Sharing requires an authenticated test with accepted friends.'],
      ['Minecraft integrations', 'unknown', 'External services and paired clients require separate checks.']
    ].map(([name, status, detail]) => ({name, status, detail}))
  });
});
app.get('/health',(_q,r)=>{r.set('Cache-Control','no-store');r.json({ok:true,uptime:Math.floor(process.uptime()),commit:process.env.RENDER_GIT_COMMIT||null,service:'minecord'})});
app.get('/api/config',(_q,r)=>r.json({google:!!(process.env.GOOGLE_CLIENT_ID&&process.env.GOOGLE_CLIENT_SECRET),microsoft:!!(process.env.MICROSOFT_CLIENT_ID&&process.env.MICROSOFT_CLIENT_SECRET),github:!!(process.env.GITHUB_CLIENT_ID&&process.env.GITHUB_CLIENT_SECRET),localAuth:true,appUrl:APP_URL,apiBaseUrl:APP_URL,websocketUrl:APP_URL.replace(/^https:/,'wss:').replace(/^http:/,'ws:')}));

// Metrics endpoint (admin only)
app.get('/api/metrics', requireAuth, (q, r) => {
  const user = q.minecordUser;
  if (user.id !== APP_OWNER_USER_ID && user.role !== 'app_owner' && user.role !== 'administrator') {
    return r.status(403).json({error: 'Admin access required'});
  }
  updateCacheGauges(getAllCacheStats());
  updateConnectionGauges(server.listening ? 1 : 0, clients.size, rooms.size, calls.size);
  r.json(metrics.getSummary());
});

// Cache stats endpoint (admin only)
app.get('/api/cache/stats', requireAuth, (q, r) => {
  const user = q.minecordUser;
  if (user.id !== APP_OWNER_USER_ID && user.role !== 'app_owner' && user.role !== 'administrator') {
    return r.status(403).json({error: 'Admin access required'});
  }
  r.json(getAllCacheStats());
});

// Cache clear endpoint (app owner only)
app.post('/api/cache/clear', requireAuth, (q, r) => {
  const user = q.minecordUser;
  if (user.id !== APP_OWNER_USER_ID && user.role !== 'app_owner') {
    return r.status(403).json({error: 'App owner access required'});
  }
  userCache.clear();
  serverCache.clear();
  channelCache.clear();
  messageCache.clear();
  friendCache.clear();
  activityCache.clear();
  r.json({ok: true});
});

app.post('/api/auth/register',(q,r)=>{if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});const username=clean(q.body?.username,24),password=typeof q.body?.password==='string'?q.body.password:'';if(!/^[A-Za-z0-9_]{3,24}$/.test(username))return r.status(400).json({error:'Username must be 3–24 letters, numbers, or underscores.'});if(reservedUsername(username))return r.status(400).json({error:'That username is reserved.'});if(password.length<8||password.length>200)return r.status(400).json({error:'Password must be 8–200 characters.'});if(Object.keys(data.users).some(x=>x.toLowerCase()===username.toLowerCase())||Object.prototype.hasOwnProperty.call(data.mergedUsernames||{},username.toLowerCase()))return r.status(409).json({error:'That username is already taken.'});const credentials=localUser(username,password),user={id:id('usr'),username,displayName:username,avatar:'',minecraft:null,role:roles.ROLES.NEW_MEMBER,onboardingCompletedAt:null,createdAt:Date.now(),passwordSalt:credentials.salt,passwordHash:credentials.hash};data.users[username]=user;save();setSession(r,user);r.status(201).json({user:pub(user)})});
app.post('/api/auth/login',(q,r)=>{if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});const suppliedUsername=clean(q.body?.username,24),username=Object.prototype.hasOwnProperty.call(data.mergedUsernames||{},suppliedUsername.toLowerCase())?data.mergedUsernames[suppliedUsername.toLowerCase()]:suppliedUsername,password=typeof q.body?.password==='string'?q.body.password:'',attemptKey=loginAttemptKey(q,suppliedUsername);if(loginRateLimited(attemptKey))return r.status(429).json({error:'Too many sign-in attempts. Wait a few minutes and try again.'});const user=Object.values(data.users).find(x=>x.username.toLowerCase()===username.toLowerCase());if(!user||!hasValidPassword(password,user)){recordLoginFailure(attemptKey);return r.status(401).json({error:'Invalid username or password. OAuth-only accounts must use their provider button.'})}const ban=bans.activeBan(data,user);if(ban)return r.status(403).json({error:bans.banMessage(ban),code:'account_banned',ban:bans.publicBan(ban)});clearLoginFailures(attemptKey);setSession(r,user);r.json({user:pub(user)})});
app.post('/api/auth/native/exchange',(q,r)=>{
  if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});
  r.set('Cache-Control','no-store');
  const code=q.body?.code,state=q.body?.state,verifier=q.body?.verifier;
  if(typeof code!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(code)
      ||typeof state!=='string'||!/^[A-Za-z0-9_-]{43,128}$/.test(state)
      ||typeof verifier!=='string'||!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)){
    return r.status(400).json({error:'The app sign-in response is invalid. Please start again.'});
  }
  const challenge=crypto.createHash('sha256').update(verifier,'ascii').digest('base64url');
  const codeHash=crypto.createHash('sha256').update(code,'ascii').digest('hex');
  const userId=database.consumeNativeAuthHandoff(codeHash,state,challenge);
  if(!userId)return r.status(401).json({error:'This sign-in link expired or was already used. Please start again.'});
  const user=Object.values(data.users).find(candidate=>candidate.id===userId);
  if(!user)return r.status(401).json({error:'This MINECORD account is no longer available.'});
  const ban=bans.activeBan(data,user);
  if(ban)return r.status(403).json({error:bans.banMessage(ban),code:'account_banned',ban:bans.publicBan(ban)});
  setSession(r,user);
  return r.json({user:pub(user)});
});
app.get('/api/auth/me',requireAuth,(q,r)=>r.json({user:pub(q.minecordUser)}));
function privacyUsernames(ids) {
 const allowed=new Set(Array.isArray(ids)?ids:[]);
 return allowed.size?Object.values(data.users).filter(user=>allowed.has(user.id)).map(user=>user.username).sort():[];
}
function messagingPrivacyFor(actor) {
 return {
   allowSharedServerDMs:allowsNonFriendDMs(actor),
   disableIncomingFriendRequests:actor.disableIncomingFriendRequests===true,
   blockedUsers:privacyUsernames(actor.blockedDmUserIds),
   ...(moderationEnabled&&eligibleDirectMessageAccount(actor)?{mutedUsers:privacyUsernames(actor.mutedMessageUserIds)}:{}),
 };
}
function savedMessagingPrivacy(actor,res) {
 const messagingPrivacy=messagingPrivacyFor(actor);
 toUser(actor.username,{type:'messaging_privacy_updated',messagingPrivacy});
 return res.set('Cache-Control','no-store').json(messagingPrivacy);
}
function recipientMessageAlertFlags(recipient,sender) {
 if(!moderationEnabled||recipient===sender)return {};
 const muted=data.users[recipient]?.mutedMessageUserIds,target=data.users[sender]?.id;
 return target&&Array.isArray(muted)&&muted.includes(target)?{suppressNotification:true}:{};
}
app.get('/api/direct-messages/privacy',requireAuth,(req,res)=>{
 return res.set('Cache-Control','no-store').json(messagingPrivacyFor(req.minecordUser));
});
app.post('/api/direct-messages/privacy',requireAuth,(req,res)=>{
 if(!originAllowed(req))return res.status(403).json({error:'Request origin is not allowed.'});
 const actor=req.minecordUser;
 if(!eligibleDirectMessageAccount(actor))return res.status(403).json({error:'Finish onboarding before changing your messaging settings.'});
 const settings=['allowSharedServerDMs','disableIncomingFriendRequests'];
 const fields=settings.filter(field=>Object.hasOwn(req.body||{},field));
 if(!fields.length||fields.some(field=>typeof req.body[field]!=='boolean')){
   return res.status(400).json({error:'Choose valid messaging privacy settings.'});
 }
 const previous=Object.fromEntries(fields.map(field=>[field,actor[field]]));
 for(const field of fields)actor[field]=req.body[field];
 try{save()}catch{
   for(const field of fields){
     if(previous[field]===undefined)delete actor[field];else actor[field]=previous[field];
   }
   return res.status(503).json({error:'This setting could not be saved. Try again.'});
 }
 return savedMessagingPrivacy(actor,res);
});
app.post('/api/direct-messages/check',requireAuth,(req,res)=>{
 if(!originAllowed(req))return res.status(403).json({error:'Request origin is not allowed.'});
 const username=req.minecordUser.username;
 const peer=directMessagePeerFor(username,req.body?.username);
 if(!knownDirectMessagePeer(username,peer)&&directMessageRateLimited(dmOpenAttempts,req.minecordUser.id,30)){
   return res.status(429).json({error:'Too many new conversation checks. Wait a few minutes and try again.'});
 }
 const allowed=Boolean(peer&&canAccessDM(username,peer));
 return res.set('Cache-Control','no-store').json(allowed?{allowed,username:peer}:{allowed});
});
app.post('/api/direct-messages/block',requireAuth,(req,res)=>{
 if(!originAllowed(req))return res.status(403).json({error:'Request origin is not allowed.'});
 const actor=req.minecordUser, username=actor.username;
 if(!eligibleDirectMessageAccount(actor))return res.status(403).json({error:'Finish onboarding before changing your messaging settings.'});
 if(typeof req.body?.blocked!=='boolean')return res.status(400).json({error:'Choose whether to block DMs.'});
 const peer=typeof req.body?.username==='string'&&req.body.username.length<=32?canonicalUsername(req.body.username):'';
 const target=peer&&Object.hasOwn(data.users,peer)?data.users[peer]:null;
 const previous=actor.blockedDmUserIds;
 const blocked=new Set(Array.isArray(previous)?previous:[]);
 if(!target?.id||target.id===actor.id||target.isBot||
   !(blocked.has(target.id)||isAcceptedFriend(username,peer)||existingDirectMessages(username,peer).length||sharesActiveDMServer(username,peer))){
   return res.status(404).json({error:'Choose someone you know from a conversation, friend list, or shared server.'});
 }
 if(req.body.blocked){
   if(!blocked.has(target.id)&&blocked.size>=500)return res.status(409).json({error:'Unblock someone before adding another DM block.'});
   blocked.add(target.id);
 }else blocked.delete(target.id);
 actor.blockedDmUserIds=[...blocked];
 try{save()}catch{
   if(previous===undefined)delete actor.blockedDmUserIds;else actor.blockedDmUserIds=previous;
   return res.status(503).json({error:'This setting could not be saved. Try again.'});
 }
 return savedMessagingPrivacy(actor,res);
});
app.post('/api/direct-messages/mute',requireAuth,(req,res)=>{
 if(!moderationEnabled)return res.status(404).json({error:'Message muting is not available.'});
 if(!originAllowed(req))return res.status(403).json({error:'Request origin is not allowed.'});
 const actor=req.minecordUser, username=actor.username;
 if(!eligibleDirectMessageAccount(actor))return res.status(403).json({error:'Finish onboarding before changing your messaging settings.'});
 if(typeof req.body?.muted!=='boolean')return res.status(400).json({error:'Choose whether to mute message notifications.'});
 const peer=exactDirectMessageUsername(req.body?.username);
 const target=peer&&Object.hasOwn(data.users,peer)?data.users[peer]:null;
 const previous=actor.mutedMessageUserIds;
 const muted=new Set(Array.isArray(previous)?previous:[]);
 if(!target?.id||target.id===actor.id||
    !(muted.has(target.id)||isAcceptedFriend(username,peer)||existingDirectMessages(username,peer).length||
      groupDmsFor(username).some(group=>group.members.includes(peer)))){
   return res.status(404).json({error:'Choose someone you know from a conversation or your friend list.'});
 }
 if(muted.has(target.id)===req.body.muted) {
   return res.set('Cache-Control','no-store').json(messagingPrivacyFor(actor));
 }
 if(directMessageRateLimited(muteChangeAttempts,actor.id,120)){
   return res.status(429).json({error:'Too many mute changes. Wait a few minutes and try again.'});
 }
 if(req.body.muted){
   if(!muted.has(target.id)&&muted.size>=500)return res.status(409).json({error:'Unmute someone before adding another mute.'});
   muted.add(target.id);
 }else muted.delete(target.id);
 actor.mutedMessageUserIds=[...muted];
 try{save()}catch{
   if(previous===undefined)delete actor.mutedMessageUserIds;else actor.mutedMessageUserIds=previous;
   return res.status(503).json({error:'This setting could not be saved. Try again.'});
 }
 return savedMessagingPrivacy(actor,res);
});

app.post('/api/auth/logout',(q,r)=>{if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});const token=cookieToken(q);if(token){const user=authUser(q),session=crypto.createHash('sha256').update(token).digest('hex');database.deleteSession(session);if(user&&registeredActivity.set(user.username,session,null))broadcastActivity(user.username)}r.clearCookie('mc_session',{httpOnly:true,sameSite:'lax',secure:APP_URL.startsWith('https://'),path:'/'});r.json({ok:true})});
app.post('/api/auth/sessions/revoke-others',(q,r,next)=>{
 r.set('Cache-Control','private, no-store');
 if(!q.headers.origin||!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});
 next();
},requireAuth,(q,r)=>{
 const sessionHash=crypto.createHash('sha256').update(cookieToken(q)).digest('hex');
 let revoked;
 try{revoked=database.revokeOtherSessions(q.minecordUser.id,sessionHash)}
 catch{return r.status(503).json({error:'Could not sign out other devices. Try again.'})}
 if(revoked===null)return r.status(401).json({error:'Please sign in again.'});
 disconnectRevokedSessions(q.minecordUser.username,revoked);
 return r.json({ok:true});
});
app.post('/api/auth/password/change',requireAuth,(q,r)=>{
 r.set('Cache-Control','no-store');
 if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});
 const currentPassword=typeof q.body?.currentPassword==='string'?q.body.currentPassword:'',newPassword=typeof q.body?.newPassword==='string'?q.body.newPassword:'';
 if(!q.minecordUser.passwordHash||!q.minecordUser.passwordSalt)return r.status(409).json({error:'This account does not have a local password. Sign in with its linked provider.'});
 if(currentPassword.length>200)return r.status(401).json({error:'Current password is incorrect.'});
 if(!validPassword(currentPassword,q.minecordUser))return r.status(401).json({error:'Current password is incorrect.'});
 if(newPassword.length<8||newPassword.length>200)return r.status(400).json({error:'New password must be 8–200 characters.'});
 if(validPassword(newPassword,q.minecordUser))return r.status(400).json({error:'Choose a new password that is different from your current password.'});
 const credentials=localUser(q.minecordUser.username,newPassword),oldSalt=q.minecordUser.passwordSalt,oldHash=q.minecordUser.passwordHash;
 q.minecordUser.passwordSalt=credentials.salt;q.minecordUser.passwordHash=credentials.hash;
 const token=cookieToken(q),keepTokenHash=token?crypto.createHash('sha256').update(token).digest('hex'):'';
 try{save({invalidateOtherSessions:[{userId:q.minecordUser.id,keepTokenHash}]})}catch(error){q.minecordUser.passwordSalt=oldSalt;q.minecordUser.passwordHash=oldHash;console.error('Password change could not be saved:',error.message);return r.status(500).json({error:'Password could not be changed. Please try again.'})}
 r.set('Cache-Control','no-store').json({ok:true,message:'Password changed. Other signed-in sessions have been signed out.'});
});
app.delete('/api/minecraft/link',requireAuth,(q,r)=>{if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});q.minecordUser.minecraft=null;save();r.json({ok:true,user:pub(q.minecordUser)})});
app.get('/api/rtc-config',requireAuth,async(q,r)=>{
 r.set('Cache-Control','no-store');
 try{
  const config=await meteredTurn.configForUser(q.minecordUser.id);
  voiceRelayObservation={available:config.turn?.configured===true,checkedAt:Date.now()};
  return r.json({...config,callLeave:true});
 }catch(error){
  voiceRelayObservation={available:false,checkedAt:Date.now()};
  console.error('TURN configuration request failed:',error.message);
  return r.status(503).json({error:'Voice relay configuration is temporarily unavailable.'});
 }
});
app.get('/api/rtc-usage',requireAuth,async(q,r)=>{r.set('Cache-Control','no-store');try{return r.json(await meteredTurn.usageForUser(q.minecordUser.id))}catch(error){if(error.message==='Metered TURN usage monitoring is not configured.')return r.status(503).json({error:'TURN usage monitoring is not configured on this server.'});if(error.message==='No Metered TURN credential exists for this account yet.')return r.status(404).json({error:'Join voice once to provision a TURN credential before checking usage.'});console.error('TURN usage request failed:',error.message);return r.status(502).json({error:'TURN usage could not be retrieved right now.'})}});

// Invite HTTP routes
const inviteCreateAttempts = new Map();
function inviteCreateRateLimited(username) {
  const now = Date.now();
  const entry = inviteCreateAttempts.get(username);
  if (!entry || entry.resetAt <= now) {
    inviteCreateAttempts.set(username, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return false;
  }
  if (entry.count >= 20) return true;
  entry.count += 1;
  return false;
}
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of inviteCreateAttempts) if (entry.resetAt <= now) inviteCreateAttempts.delete(key);
}, 60 * 1000).unref();

function inviteIsUsable(inv) {
  if (inv?.serverId === NITRO_SERVER_ID) return false;
  if (!inv) return false;
  if (inv.expires != null && (!Number.isFinite(Number(inv.expires)) || Number(inv.expires) < Date.now())) return false;
  if (Number(inv.maxUses) > 0 && Number(inv.uses || 0) >= Number(inv.maxUses)) return false;
  return true;
}
function inviteUrl(code) {
  return APP_URL.replace(/\/+$/, '') + '/invite/' + encodeURIComponent(code);
}
function publicInvite(code, inv) {
  return {
    code,
    serverId: inv.serverId,
    target: inv.target || null,
    createdBy: inv.createdBy,
    createdAt: inv.createdAt || null,
    expires: inv.expires,
    uses: Number(inv.uses || 0),
    maxUses: inv.maxUses == null ? null : Number(inv.maxUses),
    url: inviteUrl(code)
  };
}
function notifyServerMembers(server, payload) {
  for (const member of serverVisibleMembers(server)) toUser(member, payload.server ? { ...payload, server: serverForMemberView(payload.server) } : payload);
}

app.get('/invite/:code', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const code = clean(req.params.code, 80);
  const inv = data.invites[code];
  if (!inviteIsUsable(inv)) return res.status(410).sendFile(path.join(PUBLIC, 'invite-expired.html'));
  const server = data.servers.find(s => s.id === inv.serverId);
  if (!server) return res.status(410).sendFile(path.join(PUBLIC, 'invite-expired.html'));
  const token = cookieToken(req);
  const session = token ? database.findSession(crypto.createHash('sha256').update(token).digest('hex')) : null;
  const user = session ? Object.values(data.users).find(u => u.id === session.user_id) : null;
  if (user) {
    if (server.members?.includes(user.username)) return res.redirect('/app?server=' + encodeURIComponent(server.id));
    return res.sendFile(path.join(PUBLIC, 'invite-accept.html'));
  }
  return res.sendFile(path.join(PUBLIC, 'invite-preview.html'));
});

app.get('/api/invite/preview', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const code = clean(req.query?.code, 80);
  const inv = data.invites[code];
  if (!inviteIsUsable(inv)) return res.status(404).json({ error: 'This invitation has expired, been revoked, or already been used.' });
  const server = data.servers.find(s => s.id === inv.serverId);
  if (!server) return res.status(404).json({ error: 'The server for this invitation no longer exists.' });
  const inviter = data.users[inv.createdBy];
  const viewer = authUser(req);
  res.json({
    server: {
      id: server.id,
      name: server.name,
      icon: server.icon || '',
      memberCount: server.members?.length || 0,
      description: typeof server.description === 'string' ? server.description.slice(0, 300) : ''
    },
    inviter: inviter ? { username: inviter.username, displayName: inviter.displayName || inviter.username, avatar: inviter.avatar || '' } : null,
    expiresAt: inv.expires,
    targeted: Boolean(inv.target),
    targetMismatch: Boolean(inv.target && viewer && inv.target !== viewer.username),
    alreadyMember: Boolean(viewer && server.members?.includes(viewer.username))
  });
});

app.post('/api/invite/create', requireAuth, (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
  if (inviteCreateRateLimited(req.minecordUser.username)) return res.status(429).json({ error: 'Too many invitations created. Wait a few minutes and try again.' });
  const serverId = clean(req.body?.serverId);
  const server = data.servers.find(s => s.id === serverId);
  if (!serverHasMember(server,req.minecordUser.username)) return res.status(403).json({ error: 'You must be a member of this server to create an invitation.' });
  if (!officialServer.canInvite(server, req.minecordUser)||!nitroServer.canInvite(server, req.minecordUser)) return res.status(403).json({ error: 'Invitations are unavailable for this server or your account.' });
  const code = crypto.randomBytes(18).toString('base64url');
  data.invites[code] = { serverId: server.id, createdBy: req.minecordUser.username, expires: null, createdAt: Date.now(), uses: 0, maxUses: null };
  save();
  res.json({ ok: true, code, url: inviteUrl(code), expiresAt: data.invites[code].expires });
});

app.get('/api/invite/list', requireAuth, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const serverId = clean(req.query?.serverId);
  const server = data.servers.find(s => s.id === serverId);
  if (!serverHasMember(server,req.minecordUser.username)) return res.status(403).json({ error: 'You must be a member of this server to view invitations.' });
  const canSeeAll = server.owner === req.minecordUser.username || req.minecordUser.id === APP_OWNER_USER_ID;
  const invites = Object.entries(data.invites)
    .filter(([, inv]) => inv.serverId === server.id && inviteIsUsable(inv) && (canSeeAll || inv.createdBy === req.minecordUser.username))
    .sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0))
    .map(([code, inv]) => publicInvite(code, inv));
  res.json({ invites });
});

app.post('/api/invite/accept', requireAuth, (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
  const code = clean(req.body?.code, 80);
  const inv = data.invites[code];
  if (!inviteIsUsable(inv)) return res.status(404).json({ error: 'This invitation has expired, been revoked, or already been used.' });
  const server = data.servers.find(s => s.id === inv.serverId);
  if (!server) return res.status(404).json({ error: 'The server for this invitation no longer exists.' });
  if (!officialServer.canAccept(server, req.minecordUser)) return res.status(403).json({ error: 'This account cannot join the official server.' });
  if (inv.target && inv.target !== req.minecordUser.username) return res.status(403).json({ error: 'This invitation was sent to a different MINECORD account.' });
  if (server.members?.includes(req.minecordUser.username)) return res.json({ ok: true, alreadyMember: true, server: { id: server.id, name: server.name } });
  server.members ??= [];
  server.members.push(req.minecordUser.username);
  inv.uses = Number(inv.uses || 0) + 1;
  if (Number(inv.maxUses) > 0 && inv.uses >= Number(inv.maxUses)) delete data.invites[code];
  save();
  notifyServerMembers(server, { type: 'server_member_joined', serverId: server.id, username: req.minecordUser.username });
  notifyServerMembers(server, { type: 'server_updated', server });
  res.json({ ok: true, server: { id: server.id, name: server.name } });
});

app.post('/api/invite/decline', requireAuth, (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
  const code = clean(req.body?.code, 80);
  const inv = data.invites[code];
  if (!inv) return res.json({ ok: true });
  if (inv.target && inv.target !== req.minecordUser.username && inv.createdBy !== req.minecordUser.username && req.minecordUser.id !== APP_OWNER_USER_ID) {
    return res.status(403).json({ error: 'You cannot decline this invitation.' });
  }
  const createdBy = inv.createdBy;
  delete data.invites[code];
  save();
  if (inv.serverId !== NITRO_SERVER_ID && createdBy && createdBy !== req.minecordUser.username) toUser(createdBy, { type: 'friend_invite_declined', code, by: req.minecordUser.username });
  res.json({ ok: true });
});

app.post('/api/invite/revoke', requireAuth, (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
  const code = clean(req.body?.code, 80);
  const inv = data.invites[code];
  if (!inv) return res.json({ ok: true, alreadyRevoked: true });
  const server = data.servers.find(s => s.id === inv.serverId);
  const canRevoke = inv.createdBy === req.minecordUser.username || req.minecordUser.id === APP_OWNER_USER_ID || (server && server.owner === req.minecordUser.username);
  if (!canRevoke) return res.status(403).json({ error: 'Only the person who created this invitation, the server owner, or the app owner can revoke it.' });
  delete data.invites[code];
  save();
  res.json({ ok: true });
});

app.post('/api/invite/friend', requireAuth, (req, res) => {
  if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
  if (inviteCreateRateLimited(req.minecordUser.username)) return res.status(429).json({ error: 'Too many invitations created. Wait a few minutes and try again.' });
  const targetRaw = clean(req.body?.target, 32);
  const target = Object.keys(data.users).find(name => name.toLowerCase() === targetRaw.toLowerCase());
  const serverId = clean(req.body?.serverId);
  if (!targetRaw || !serverId) return res.status(400).json({ error: 'Choose a friend and a server.' });
  if (!target) return res.status(404).json({ error: 'That MINECORD user does not exist.' });
  if (target === req.minecordUser.username) return res.status(400).json({ error: 'You cannot invite yourself.' });
  if (!isAcceptedFriend(req.minecordUser.username, target)) return res.status(403).json({ error: 'You can only invite accepted friends.' });
  const server = data.servers.find(s => s.id === serverId);
  if (!serverHasMember(server,req.minecordUser.username)) return res.status(403).json({ error: 'You must be a member of this server to invite people.' });
  if (!officialServer.canInvite(server, req.minecordUser)||!nitroServer.canInvite(server, req.minecordUser)) return res.status(403).json({ error: 'Invitations are unavailable for this server or your account.' });
  if (server.members.includes(target)) return res.status(400).json({ error: target + ' is already a member of this server.' });
  const duplicate = Object.values(data.invites).find(inv => inviteIsUsable(inv) && inv.serverId === server.id && inv.target === target && inv.createdBy === req.minecordUser.username);
  if (duplicate) return res.status(409).json({ error: 'You already have a pending invitation for ' + target + '.' });
  const code = crypto.randomBytes(18).toString('base64url');
  data.invites[code] = { serverId: server.id, createdBy: req.minecordUser.username, target, expires: null, createdAt: Date.now(), uses: 0, maxUses: 1 };
  save();
  toUser(target, { type: 'friend_invite', code, serverId: server.id, serverName: server.name, from: req.minecordUser.username, url: inviteUrl(code) });
  res.json({ ok: true, code, url: inviteUrl(code), serverId: server.id, target, expiresAt: data.invites[code].expires });
});

const {validRegisteredGame,createRegisteredActivity}=require('./registered-activity');
const registeredActivity=createRegisteredActivity();

const MANUAL_ACTIVITY_PLATFORMS = new Set(['switch', 'switch2', 'iphone', 'ipad']);
const MANUAL_ACTIVITY_DURATION = 60 * 60 * 1000;

function activityExpired(game, entry, now) {
  const duration = MANUAL_ACTIVITY_PLATFORMS.has(game)
    ? MANUAL_ACTIVITY_DURATION
    : game === 'eaglercraft' ? 90000 : 35000;
  return now >= entry.lastSeenAt + duration;
}

function activityFor(username) {
  const entries = data.gameActivities[username] || {};
  let latest = null;
  const now = Date.now();
  for (const [game, entry] of Object.entries(entries)) {
    if (activityExpired(game, entry, now)) continue;
    const activity = {game, active:true, startedAt:entry.startedAt, lastSeenAt:entry.lastSeenAt};
    if (MANUAL_ACTIVITY_PLATFORMS.has(game)) return {...activity, manual:true};
    if (!latest || entry.lastSeenAt > latest.lastSeenAt) latest = activity;
  }
  if (latest) return latest;
  const registered = registeredActivity.read(username);
  if (registered) return registered;
  return database.hasActivityConnector(data.users[username].id)
    ? {game:'eaglercraft', active:false, startedAt:null, lastSeenAt:null}
    : null;
}
function activityPresenceFor(username, viewer = username) {
  if (data.users[username]?.showGameActivity !== true) return null;
  if (viewer !== username && (manualPresenceFor(username) === 'offline' || !isAcceptedFriend(viewer, username))) return null;
  const existing = activityFor(username);
  if (existing?.active) return existing;
  if ([...clients.values()].includes(username)) {
    const match = matchPresence(multiplayer.getGameSessionsForUser(username));
    if (match) return match;
  }
  return existing;
}
function canViewActivity(viewer,subject){return viewer===subject||Object.values(data.friends).some(f=>f.status==='accepted'&&((f.a===viewer&&f.b===subject)||(f.b===viewer&&f.a===subject)))}
function acceptedFriendsFor(username){return [...new Set(Object.values(data.friends||{}).filter(friendship=>friendship?.status==='accepted'&&(canonicalUsername(friendship.a)===username||canonicalUsername(friendship.b)===username)).map(friendship=>canonicalUsername(canonicalUsername(friendship.a)===username?friendship.b:friendship.a)).filter(name=>name&&name!==username&&data.users[name]))].sort((a,b)=>a.localeCompare(b))}
function pendingFriendRequestsFor(username){const incoming=new Set(),outgoing=new Set();for(const friendship of Object.values(data.friends||{})){if(friendship?.status!=='pending')continue;const a=canonicalUsername(friendship.a),b=canonicalUsername(friendship.b),by=canonicalUsername(friendship.by);if(a!==username&&b!==username)continue;const other=a===username?b:a;if(!other||other===username||!data.users[other])continue;(by===username?outgoing:incoming).add(other)}return{incoming:[...incoming].sort((a,b)=>a.localeCompare(b)),outgoing:[...outgoing].sort((a,b)=>a.localeCompare(b))}}
function dmPeersFor(username){const peers=new Set(acceptedFriendsFor(username));for(const scope of Object.keys(data.messages))if(scope.startsWith('dm:')){const pairNames=scope.slice(3).split('::').map(canonicalUsername);if(pairNames.length===2&&pairNames.includes(username)){const peer=pairNames[0]===username?pairNames[1]:pairNames[0];if(data.users[peer])peers.add(peer)}}return [...peers].sort((a,b)=>a.localeCompare(b))}
function dmUnreadCount(username,peer){const conversation=`dm:${pair(username,peer)}`,messages=data.messages[conversation]||[],cursor=data.dmRead?.[username]?.[conversation];let start=0;if(cursor){const index=messages.findIndex(message=>message.id===cursor);if(index>=0)start=index+1}return messages.slice(start).filter(message=>message.from!==username).length}
function dmUnreadSummary(username){return Object.fromEntries(dmPeersFor(username).map(peer=>[peer,dmUnreadCount(username,peer)]).filter(([,count])=>count>0))}
function groupDmsFor(username){return Object.values(data.groupDms||{}).filter(group=>Array.isArray(group.members)&&group.members.includes(username)).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0))}
function groupForUser(username,groupId){const group=data.groupDms?.[clean(groupId,80)];return group&&Array.isArray(group.members)&&group.members.includes(username)?group:null}
function groupUnreadCount(username,groupId){const conversation='gdm:'+groupId,messages=data.messages[conversation]||[],cursor=data.groupRead?.[username]?.[conversation];let start=0;if(cursor){const index=messages.findIndex(message=>message.id===cursor);if(index>=0)start=index+1}return messages.slice(start).filter(message=>message.from!==username).length}
function groupUnreadSummary(username){return Object.fromEntries(groupDmsFor(username).map(group=>[group.id,groupUnreadCount(username,group.id)]).filter(([,count])=>count>0))}
function groupLastMessages(username){return Object.fromEntries(groupDmsFor(username).map(group=>{const messages=data.messages['gdm:'+group.id]||[];return[group.id,messages[messages.length-1]||null]}))}
function serverMemberProfiles(username){const names=new Set();for(const server of data.servers)if(serverHasMember(server,username))for(const member of serverVisibleMembers(server))names.add(member);return Object.fromEntries([...names].filter(name=>data.users[name]).map(name=>[name,{username:name,displayName:data.users[name].displayName||name,avatar:data.users[name].avatar||''}]))}
function decorateMessages(messages){return messages.map(message=>{
 const author=data.users[message.from];
 return {...message,role:author?.role||roles.ROLES.MEMBER,...(author?.isBot?{botName:author.displayName.replace(/ \(BOT\)$/,'')}: {})};
})}
function sendReady(ws,username){const pending=pendingFriendRequestsFor(username),dmPeers=dmPeersFor(username),friends=acceptedFriendsFor(username);send(ws,{type:'ready',maxCallParticipants:MAX_CALL_PARTICIPANTS,communities:{official:officialServer.availability(data.users[username]),nitro:nitroServer.availability(data.users[username])},...(moderationEnabled&&eligibleDirectMessageAccount(data.users[username])?{messageReporting:true,groupMessageReporting:true,userReporting:true,serverReporting:true}:{}),...(moderationEnabled&&moderationReviewAccess(data.users[username])?{messageReview:true}:{}),callLeaveSupported:true,me:pub(data.users[username]),servers:data.servers.filter(server=>serverHasMember(server,username)).map(serverForMemberView),online:onlineFor(username),members:visibleProfilesFor(username),friends,activities:Object.fromEntries([username,...friends].map(name=>[name,activityPresenceFor(name,username)]).filter(([,activity])=>activity)),pendingInvites:Object.entries(data.invites).filter(([,inv])=>inviteIsUsable(inv)&&inv.target===username).map(([code,inv])=>{const s=data.servers.find(x=>x.id===inv.serverId);return{code,serverId:inv.serverId,serverName:s?.name||'Server',from:inv.createdBy,expires:inv.expires}}),dmPeers,dmUnread:dmUnreadSummary(username),pendingFriendRequests:pending.incoming,sentFriendRequests:pending.outgoing,dmLastMessages:Object.fromEntries(dmPeers.map(peer=>{const messages=data.messages[`dm:${pair(username,peer)}`]||[];return[peer,messages[messages.length-1]||null]})),groupDms:groupDmsFor(username),groupUnread:groupUnreadSummary(username),groupLastMessages:groupLastMessages(username),serverMemberProfiles:serverMemberProfiles(username),messagingPrivacy:messagingPrivacyFor(data.users[username]),...serverTimeouts.snapshot(data.users[username]),revokeOtherSessions:true,onlineSnakeSync:true,onlineFlappySync:true,onlinePaintballSync:true,onlineTicTacToe:true})}
function broadcastActivity(username){for(const [client,viewer] of clients)if(canViewActivity(viewer,username))send(client,{type:'activity_update',username,activity:activityPresenceFor(username,viewer)})}
function updateActivity(username,game,active,details={}){if(!data.gameActivities[username])data.gameActivities[username]={};if(!active){delete data.gameActivities[username][game];if(!Object.keys(data.gameActivities[username]).length)delete data.gameActivities[username]}else{const previous=data.gameActivities[username][game],now=Date.now();data.gameActivities[username][game]={startedAt:previous?.startedAt||now,lastSeenAt:now,source:game,playerName:details.playerName||null,serverName:details.serverName||null}}save();broadcastActivity(username)}
const GAME_NAMES={java:'Minecraft Java',bedrock:'Minecraft Bedrock',eaglercraft:'Eaglercraft'};
app.post('/api/activity/manual', requireAuth, (q, r) => {
  if (!originAllowed(q)) return r.status(403).json({error:'Request origin is not allowed.'});
  const { platform } = q.body || {};
  if (platform !== null && !MANUAL_ACTIVITY_PLATFORMS.has(platform)) return r.status(400).json({error:'Choose a supported manual activity.'});
  const user = q.minecordUser;
  if (user.showGameActivity !== true) return r.status(403).json({error:'Enable Rich Presence first.'});
  const entries = data.gameActivities[user.username] ||= {};
  for (const game of MANUAL_ACTIVITY_PLATFORMS) delete entries[game];
  if (platform) updateActivity(user.username, platform, true);
  else {
    if (!Object.keys(entries).length) delete data.gameActivities[user.username];
    save();
    broadcastActivity(user.username);
  }
  r.json({activity:activityPresenceFor(user.username)});
});
app.post('/api/activity/pairing',requireAuth,(q,r)=>{if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});if(q.minecordUser.showGameActivity!==true)return r.status(403).json({error:'Enable Rich Presence first.'});const code=crypto.randomBytes(24).toString('base64url');database.createActivityPairing(crypto.createHash('sha256').update(code).digest('hex'),q.minecordUser.id,Date.now()+5*60*1000);r.json({code,expiresIn:300})});
app.post('/api/integrations/eaglercraft/claim',(q,r)=>{const code=typeof q.body?.code==='string'?q.body.code:'';if(code.length<20||code.length>100)return r.status(400).json({error:'Invalid or expired pairing code.'});const token=crypto.randomBytes(32).toString('base64url'),userId=database.claimActivityPairing(crypto.createHash('sha256').update(code).digest('hex'),crypto.createHash('sha256').update(token).digest('hex'));if(!userId)return r.status(400).json({error:'Invalid or expired pairing code.'});r.json({token})});
app.post('/api/integrations/eaglercraft/presence',(q,r)=>{const auth=String(q.get('X-Minecord-Activity-Token')||q.get('Authorization')||''),token=auth.startsWith('Bearer ')?auth.slice(7):auth,match=database.findActivityConnector(crypto.createHash('sha256').update(token).digest('hex'));if(!match)return r.status(401).json({error:'Activity connector is not paired.'});const user=Object.values(data.users).find(u=>u.id===match.user_id);if(!user)return r.status(401).json({error:'Activity account no longer exists.'});if(bans.activeBan(data,user))return r.status(403).json({error:'Activity account is banned.'});if(typeof q.body?.active!=='boolean')return r.status(400).json({error:'Activity state must be boolean.'});if(user.showGameActivity!==true)return r.json({ok:true,disabled:true});updateActivity(user.username,'eaglercraft',q.body.active);r.json({ok:true})});
app.post('/api/integrations/eaglercraft/unpair',(q,r)=>{const auth=String(q.get('X-Minecord-Activity-Token')||''),userId=database.revokeActivityToken(crypto.createHash('sha256').update(auth).digest('hex'));if(!userId)return r.status(401).json({error:'Activity connector is not paired.'});const user=Object.values(data.users).find(u=>u.id===userId);if(user)updateActivity(user.username,'eaglercraft',false);r.json({ok:true})});
app.post('/api/activity/pairing/revoke',requireAuth,(q,r)=>{if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});database.revokeActivityConnector(q.minecordUser.id);updateActivity(q.minecordUser.username,'eaglercraft',false);r.json({ok:true})});
setInterval(() => {
  const now = Date.now();
  const changed = [];
  for (const [username, entries] of Object.entries(data.gameActivities)) {
    const expired = Object.keys(entries).filter(game => activityExpired(game, entries[game], now));
    if (!expired.length) continue;
    for (const game of expired) delete entries[game];
    if (!Object.keys(entries).length) delete data.gameActivities[username];
    changed.push(username);
  }
  if (changed.length) save();
  for (const username of new Set([...changed,...registeredActivity.expire()])) {
    if (data.users[username]) broadcastActivity(username);
  }
}, 10000).unref();
app.post('/api/activity/presence',requireAuth,(q,r)=>{if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});const game=q.body?.game,active=q.body?.active;if(!['java','bedrock'].includes(game)||typeof active!=='boolean')return r.status(400).json({error:'Unsupported activity update.'});if(q.minecordUser.showGameActivity!==true)return r.json({ok:true,disabled:true});updateActivity(q.minecordUser.username,game,active);r.json({ok:true})});
app.post('/api/activity/registered',requireAuth,(q,r)=>{
 if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});
 const game=q.body?.game;
 if(!validRegisteredGame(game))return r.status(400).json({error:'Choose a supported registered game.'});
 const user=q.minecordUser;
 if(user.showGameActivity!==true||roles.needsGuidelines(user,APP_OWNER_USER_ID))return r.json({ok:true,disabled:true});
 const session=crypto.createHash('sha256').update(cookieToken(q)).digest('hex');
 if(registeredActivity.set(user.username,session,game))broadcastActivity(user.username);
 r.json({ok:true});
});
app.get('/api/activity/settings',requireAuth,(q,r)=>{r.set('Cache-Control','no-store').json({enabled:q.minecordUser.showGameActivity===true})});
app.post('/api/activity/settings',requireAuth,(q,r)=>{if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});if(typeof q.body?.enabled!=='boolean')return r.status(400).json({error:'Activity setting must be boolean.'});const wasEnabled=q.minecordUser.showGameActivity===true;q.minecordUser.showGameActivity=q.body.enabled;if(!q.body.enabled||!wasEnabled){delete data.gameActivities[q.minecordUser.username];registeredActivity.clear(q.minecordUser.username);database.revokeActivityConnector(q.minecordUser.id)}save();broadcastActivity(q.minecordUser.username);r.json({enabled:q.body.enabled})});
app.get('/api/auth/native/capabilities',(_q,r)=>r.set('Cache-Control','no-store').json({standaloneBrowserSignIn:true}));
function oauthStart(provider, req, res) {
  const native = req.query.native === '1';
  const nativeClient = req.query.native_client;
  if (nativeClient !== undefined && (!native || nativeClient !== 'standalone')) {
    return res.status(400).send('The app sign-in client is not supported.');
  }
  const clientState = typeof req.query.client_state === 'string' ? req.query.client_state : '';
  const codeChallenge = typeof req.query.code_challenge === 'string' ? req.query.code_challenge : '';
  if (native && (!/^[A-Za-z0-9_-]{43,128}$/.test(clientState)
      || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge))) {
    return res.status(400).send('The app sign-in request is invalid. Please restart sign-in.');
  }
  const prefix = provider.toUpperCase();
  const clientId = process.env[`${prefix}_CLIENT_ID`], secret = process.env[`${prefix}_CLIENT_SECRET`];
  if (!clientId || !secret) return res.status(503).send(`${provider} sign-in is not configured on this MINECORD server.`);
  const state = crypto.randomBytes(24).toString('hex'), createdAt = Date.now();
  const returnTo = native ? '/app' : (req.query.returnTo ? accountLinks.safeAppReturnTo(req.query.returnTo) : '/app?oauth=success');
  const origin = oauthOrigin(req), redirectUri = oauthRedirectUri(provider, origin);
  database.createOAuthState(state, {
    provider, returnTo, origin, redirectUri, createdAt,
    ...(native ? { nativeAuth: { state: clientState, codeChallenge, ...(nativeClient === 'standalone' ? {client: 'standalone'} : {}) } } : {})
  }, createdAt + 10 * 60 * 1000);
  oauthStateCookie.bindBrowserToOAuthState(res, provider, state, origin);
  res.redirect(accountLinks.buildAuthorizationUrl(provider, state, redirectUri));
}
for (const provider of ['google', 'microsoft', 'github']) {
  app.get(`/auth/${provider}`, (req, res) => oauthStart(provider, req, res));
}
function saveOAuthState(key,value){database.createOAuthState(key,value,value.createdAt+10*60*1000)}
const NATIVE_MINECRAFT_LINK_PROVIDER='native-minecraft-link';
const NATIVE_MINECRAFT_LINK_PATH='/auth/minecraft/native-link';
function minecraftSessionHash(req){
  const token=cookieToken(req);
  return token?crypto.createHash('sha256').update(token).digest('hex'):null;
}
function minecraftSessionMatches(hash,userId){
  return typeof hash==='string'&&database.findSession(hash)?.user_id===userId;
}
function nativeMinecraftLinkSessionsMatch(req,userId,binding){
  return minecraftSessionHash(req)===binding.browserSessionHash
    &&minecraftSessionMatches(binding.browserSessionHash,userId)
    &&minecraftSessionMatches(binding.nativeSessionHash,userId);
}
function minecraftLinkNoStore(res){
  return res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
}
function minecraftLinkConfigured(){
  return Boolean(process.env.MICROSOFT_CLIENT_ID&&process.env.MICROSOFT_CLIENT_SECRET);
}
function startMinecraftLink(q,r,purpose,nativeBinding=null){
  if(!minecraftLinkConfigured())return r.status(503).send('Microsoft sign-in is not configured on this MineCord server.');
  const state=crypto.randomBytes(24).toString('hex');
  const returnTo=nativeBinding?'/app':accountLinks.safeAppReturnTo(q.query.returnTo);
  const origin=oauthOrigin(q),redirectUri=oauthRedirectUri('microsoft',origin);
  saveOAuthState(state,{provider:'microsoft',purpose,userId:q.minecordUser.id,returnTo,origin,redirectUri,createdAt:Date.now(),...(nativeBinding&&{nativeBinding})});
  oauthStateCookie.bindBrowserToOAuthState(r,'microsoft',state,origin);
  const authorize=new URL('https://login.live.com/oauth20_authorize.srf');
  authorize.search=new URLSearchParams({client_id:process.env.MICROSOFT_CLIENT_ID,response_type:'code',redirect_uri:redirectUri,scope:'XboxLive.signin offline_access',prompt:'select_account',state}).toString();
  return minecraftLinkNoStore(r).redirect(authorize.toString());
}
app.get('/auth/minecraft/link',requireAuth,(q,r)=>startMinecraftLink(q,r,'minecraft-link'));
app.get('/auth/bedrock/link',requireAuth,(q,r)=>startMinecraftLink(q,r,'bedrock-link'));

app.get('/api/games/accounts/native-link',requireAuth,(_q,r)=>
  minecraftLinkNoStore(r).json({available:minecraftLinkConfigured()}));
app.post('/api/games/accounts/native-link',requireAuth,(q,r)=>{
  minecraftLinkNoStore(r);
  if(!originAllowed(q))return r.status(403).json({error:'Request origin is not allowed.'});
  const edition=q.body?.edition;
  if(!['java','bedrock'].includes(edition)||Object.keys(q.body).length!==1)
    return r.status(400).json({error:'Choose Java or Bedrock.'});
  if(!minecraftLinkConfigured())return r.status(503).json({error:'Minecraft linking is unavailable on this server.'});
  const ticket=crypto.randomBytes(32).toString('base64url'),createdAt=Date.now();
  const ticketHash=crypto.createHash('sha256').update(ticket).digest('hex');
  database.createOAuthState(ticketHash,{
    provider:NATIVE_MINECRAFT_LINK_PROVIDER,userId:q.minecordUser.id,edition,origin:oauthOrigin(q),
    nativeSessionHash:minecraftSessionHash(q),createdAt
  },createdAt+2*60*1000);
  return r.status(201).json({ticket});
});
app.get(NATIVE_MINECRAFT_LINK_PATH,(q,r,next)=>{minecraftLinkNoStore(r); next()},(q,r,next)=>{
  if(!authUser(q))return r.status(401).type('text').send('Sign in to the same MineCord account in this browser. Then return to the app and start linking again.');
  next();
},requireAuth,(q,r)=>{
  const ticket=q.query.ticket;
  if(typeof ticket!=='string'||!/^[-_A-Za-z0-9]{43}$/.test(ticket)||Object.keys(q.query).length!==1)
    return r.status(400).type('text').send('This Minecraft linking request is invalid.');
  const ticketHash=crypto.createHash('sha256').update(ticket).digest('hex');
  const intent=database.getOAuthState(ticketHash);
  if(intent?.provider!==NATIVE_MINECRAFT_LINK_PROVIDER||intent.origin!==oauthOrigin(q)
    ||!['java','bedrock'].includes(intent.edition))
    return r.status(400).type('text').send('This Minecraft linking request has expired or was already used.');
  if(intent.userId!==q.minecordUser.id||!minecraftSessionMatches(intent.nativeSessionHash,intent.userId))
    return r.status(403).type('text').send('Sign in to the same MineCord account in this browser. Then return to the app and start linking again.');
  if(!database.consumeOAuthState(ticketHash,NATIVE_MINECRAFT_LINK_PROVIDER))
    return r.status(400).type('text').send('This Minecraft linking request has already been used.');
  return startMinecraftLink(q,r,intent.edition==='java'?'minecraft-link':'bedrock-link',
    {browserSessionHash:minecraftSessionHash(q),nativeSessionHash:intent.nativeSessionHash});
});
async function microsoftJson(url,options){const response=await fetch(url,{...options,signal:AbortSignal.timeout(15000)});let result;try{result=await response.json()}catch{throw new Error('The identity service returned an invalid response.')}if(!response.ok){if(response.status===404&&url.endsWith('/minecraft/profile'))throw new Error('No Minecraft Java profile found.');throw new Error('The identity service rejected the authorization.')}return result}
async function finishMinecraftLink(code,redirectUri){const token=await microsoftJson('https://login.live.com/oauth20_token.srf',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:process.env.MICROSOFT_CLIENT_ID,client_secret:process.env.MICROSOFT_CLIENT_SECRET,code,redirect_uri:redirectUri,grant_type:'authorization_code',scope:'XboxLive.signin offline_access'})});if(typeof token.access_token!=='string')throw new Error('Microsoft did not return an access token.');
 const xbox=await microsoftJson('https://user.auth.xboxlive.com/user/authenticate',{method:'POST',headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify({Properties:{AuthMethod:'RPS',SiteName:'user.auth.xboxlive.com',RpsTicket:`d=${token.access_token}`},RelyingParty:'http://auth.xboxlive.com',TokenType:'JWT'})});if(typeof xbox.Token!=='string')throw new Error('Xbox authentication failed.');
 const xsts=await microsoftJson('https://xsts.auth.xboxlive.com/xsts/authorize',{method:'POST',headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify({Properties:{SandboxId:'RETAIL',UserTokens:[xbox.Token]},RelyingParty:'rp://api.minecraftservices.com/',TokenType:'JWT'})});const userHash=xsts.DisplayClaims?.xui?.[0]?.uhs;if(typeof xsts.Token!=='string'||typeof userHash!=='string')throw new Error('Xbox security authorization failed.');
 const minecraft=await microsoftJson('https://api.minecraftservices.com/authentication/login_with_xbox',{method:'POST',headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify({identityToken:`XBL3.0 x=${userHash};${xsts.Token}`})});if(typeof minecraft.access_token!=='string')throw new Error('Minecraft Services did not authorize this account.');
 const profile=await microsoftJson('https://api.minecraftservices.com/minecraft/profile',{headers:{Authorization:`Bearer ${minecraft.access_token}`,Accept:'application/json'}});if(typeof profile.id!=='string'||!/^[a-f0-9]{32}$/i.test(profile.id)||typeof profile.name!=='string'||!/^[A-Za-z0-9_]{1,16}$/.test(profile.name))throw new Error('Minecraft Services returned an invalid profile.');
 return {username:profile.name,uuid:profile.id.toLowerCase(),edition:'Java',linkedAt:Date.now(),source:'minecraft-services'}}
async function finishBedrockLink(code,redirectUri){const token=await microsoftJson('https://login.live.com/oauth20_token.srf',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:process.env.MICROSOFT_CLIENT_ID,client_secret:process.env.MICROSOFT_CLIENT_SECRET,code,redirect_uri:redirectUri,grant_type:'authorization_code',scope:'XboxLive.signin offline_access'})});if(typeof token.access_token!=='string')throw new Error('Microsoft did not return an access token.');
  const xbox=await microsoftJson('https://user.auth.xboxlive.com/user/authenticate',{method:'POST',headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify({Properties:{AuthMethod:'RPS',SiteName:'user.auth.xboxlive.com',RpsTicket:'d=' + token.access_token},RelyingParty:'http://auth.xboxlive.com',TokenType:'JWT'})});if(typeof xbox.Token!=='string')throw new Error('Xbox authentication failed.');
  const xsts=await microsoftJson('https://xsts.auth.xboxlive.com/xsts/authorize',{method:'POST',headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify({Properties:{SandboxId:'RETAIL',UserTokens:[xbox.Token]},RelyingParty:'http://xboxlive.com',TokenType:'JWT'})});
  const claims=xsts.DisplayClaims?.xui?.[0];
  const xuid=claims?.xid;
  if(typeof xuid!=='string'||!/^\d{16}$/.test(xuid))throw new Error('Xbox security authorization failed or XUID not found.');
  if(typeof xsts.Token!=='string'||!xsts.Token||typeof claims?.uhs!=='string'||!claims.uhs)throw new Error('The identity service rejected the authorization.');
  // Xbox Profile API v2 expects the XSTS authorization header and an explicit settings request.
  const profile=await microsoftJson('https://profile.xboxlive.com/users/batch/profile/settings',{
    method:'POST',
    headers:{Authorization:`XBL3.0 x=${claims.uhs};${xsts.Token}`,Accept:'application/json','content-type':'application/json','x-xbl-contract-version':'2'},
    body:JSON.stringify({userIds:[xuid],settings:['Gamertag']})
  });
  const matched=Array.isArray(profile?.profileUsers)?profile.profileUsers.find(user=>user?.id===xuid):null;
  const gamertag=Array.isArray(matched?.settings)?matched.settings.find(setting=>setting?.id==='Gamertag')?.value:null;
  if(typeof gamertag!=='string'||!gamertag.trim())throw new Error('Could not retrieve Xbox gamertag.');
  return {username:gamertag,xuid:xuid,edition:'Bedrock',linkedAt:Date.now(),source:'xbox-profile'}}

app.get('/auth/microsoft/callback',async(q,r)=>{
  const stateKey=typeof q.query.state==='string'?q.query.state:'';
  const pendingState=database.getOAuthState(stateKey);
  const fallbackError=message=>r.redirect(`/app?auth_error=${encodeURIComponent(message)}`);
  if(!stateKey||!pendingState||pendingState.provider!=='microsoft'){
    return r.status(400).send('Microsoft sign-in state is invalid or expired. Please try again.');
  }
  if(!oauthStateCookie.hasBrowserOAuthState(q,'microsoft',stateKey)){
    oauthStateCookie.clearBrowserOAuthState(r,'microsoft',pendingState.origin||oauthOrigin(q));
    return r.status(400).send('Microsoft sign-in state is invalid or expired. Please restart sign-in.');
  }
  const state=database.consumeOAuthState(stateKey,'microsoft');
  if(!state)return r.status(400).send('Microsoft sign-in state is invalid or expired. Please try again.');
  oauthStateCookie.clearBrowserOAuthState(r,'microsoft',state.origin||oauthOrigin(q));
  if(state.purpose==='account-link'||state.purpose?.startsWith('merge-'))return r.status(400).send('OAuth state is invalid or expired. Please retry sign-in.');
  const linkPurpose=state.purpose==='minecraft-link'?'minecraft':state.purpose==='bedrock-link'?'bedrock':null;
  const redirectUri=oauthRedirectUriForState('microsoft',state,q);
  const returnTo=accountLinks.safeAppReturnTo(state.returnTo||'/app');
  const redirectResult=(key,value)=>{
    const target=new URL(returnTo,APP_URL);
    for(const name of ['minecraft_link','minecraft_link_error','bedrock_link','bedrock_link_error','auth_error'])target.searchParams.delete(name);
    target.searchParams.set(key,value);
    return r.redirect(`${target.pathname}${target.search}${target.hash}`);
  };
  if(q.query.error)return linkPurpose?redirectResult(`${linkPurpose}_link_error`,q.query.error==='access_denied'?'cancelled':'authorization_failed'):redirectResult('auth_error','Microsoft sign-in was not completed.');
  if(state.nativeBinding&&!nativeMinecraftLinkSessionsMatch(q,state.userId,state.nativeBinding))
    return minecraftLinkNoStore(r).status(401).type('text').send('Your MineCord session changed. Restart account linking from the app.');
  if(typeof q.query.code!=='string'||!q.query.code)return linkPurpose?redirectResult(`${linkPurpose}_link_error`,'missing_code'):redirectResult('auth_error','Microsoft did not return an authorization code.');
  if(state.purpose==='minecraft-link'){
    const authenticated=authUser(q);
    if(!authenticated||authenticated.id!==state.userId)return r.status(401).send('Sign in to the same MINECORD account before linking Minecraft.');
    try{
      const profile=await finishMinecraftLink(q.query.code,redirectUri);
      if(state.nativeBinding&&(!nativeMinecraftLinkSessionsMatch(q,state.userId,state.nativeBinding)||bans.activeBan(data,authenticated)))
        return minecraftLinkNoStore(r).status(401).type('text').send('Your MineCord session changed. Restart account linking from the app.');
      const duplicate=Object.values(data.users).some(user=>user.id!==authenticated.id&&user.minecraft?.uuid===profile.uuid);
      if(duplicate)return redirectResult('minecraft_link_error','already_linked');
      authenticated.minecraft=profile;save();scheduleQuestEvaluation(authenticated);
      return redirectResult('minecraft_link','success');
    }catch(error){
      const reason=error.message==='No Minecraft Java profile found.'?'no_profile':error.message==='The identity service rejected the authorization.'?'authorization_failed':error.message.includes('invalid response')?'service_error':'link_failed';
      return redirectResult('minecraft_link_error',reason);
    }
  }
  if(state.purpose==='bedrock-link'){
    const authenticated=authUser(q);
    if(!authenticated||authenticated.id!==state.userId)return r.status(401).send('Sign in to the same MINECORD account before linking Bedrock.');
    try{
      const profile=await finishBedrockLink(q.query.code,redirectUri);
      if(state.nativeBinding&&(!nativeMinecraftLinkSessionsMatch(q,state.userId,state.nativeBinding)||bans.activeBan(data,authenticated)))
        return minecraftLinkNoStore(r).status(401).type('text').send('Your MineCord session changed. Restart account linking from the app.');
      linkVerifiedBedrockAccount(data,authenticated,profile);
      save();scheduleQuestEvaluation(authenticated);
      return redirectResult('bedrock_link','success');
    }catch(error){
      if(error.code==='BEDROCK_ACCOUNT_ALREADY_LINKED')return redirectResult('bedrock_link_error','already_linked');
      const reason=error.message.includes('XUID not found')?'no_xuid':error.message.includes('gamertag')?'no_gamertag':error.message.includes('invalid response')?'service_error':'link_failed';
      return redirectResult('bedrock_link_error',reason);
    }
  }
  return redirectResult('auth_error','Microsoft sign-in could not be completed.');
});

app.use('/auth/:provider/callback',(_q,r)=>r.status(400).send('OAuth state is invalid or expired. Please restart sign-in.'));
const clients=new Map(),rooms=new Map(),calls=new Map(),socketRooms=new Map(),socketCalls=new Map();
multiplayer.setPresenceListener(broadcastActivity);
const MAX_CALL_PARTICIPANTS=(()=>{const value=Number(process.env.MAX_CALL_PARTICIPANTS);return Number.isInteger(value)&&value>=2&&value<=25?value:10})();
const DEFAULT_CALL_RING_TIMEOUT_MS=45000;
const CALL_RING_TIMEOUT_MS=(()=>{const value=Number(process.env.CALL_RING_TIMEOUT_MS);return Number.isFinite(value)&&value>=1000&&value<=120000?Math.floor(value):DEFAULT_CALL_RING_TIMEOUT_MS})();
function callMediaType(value){return value==='video'?'video':'audio'}
function socketSetFor(map,ws){let set=map.get(ws);if(!set){set=new Set();map.set(ws,set)}return set}
function removeNitroVoice(server,username){
 if(server?.id===NITRO_SERVER_ID)removeServerVoice(server,username);
}
function removeServerVoice(server,username){
 let changed=false;
 for(const [room,peers] of rooms)if(room.startsWith(server.id+':')&&peers.delete(username)){
  changed=true;
  for(const [socket,name] of clients){
   if(name===username){
    const memberships=socketRooms.get(socket);
    memberships?.delete(room);
    if(memberships?.size===0)socketRooms.delete(socket);
   }
   else if(peers.has(name))send(socket,{type:'voice_peer_left',room,peer:username});
  }
  if(!peers.size)rooms.delete(room);
 }
 if(changed)broadcastPresence();
}
function otherSocketInRoom(username,room,ws){for(const [other,name] of clients)if(other!==ws&&name===username&&socketRooms.get(other)?.has(room))return true;return false}
function otherSocketInCall(username,callId,ws){for(const [other,name] of clients)if(other!==ws&&name===username&&socketCalls.get(other)?.has(callId))return true;return false}
function ticTacToeReady(username){return [...clients].some(([socket,name])=>username===name&&socket.ticTacToeReady&&socket.readyState===1)}
function toTicTacToeSockets(username,payload){for(const [socket,name] of clients)if(name===username&&socket.ticTacToeReady)send(socket,payload)}
function broadcastTicTacToeConnection(username,connected){
 for(const game of multiplayer.getGameSessionsForUser(username))if(game.gameType==='tic_tac_toe'&&game.state!=='waiting'){
  for(const player of game.players)if(player.username!==username)
   toTicTacToeSockets(player.username,{type:'tic_tac_toe_peer_connection',gameId:game.id,connected});
 }
}
function otherSocketConnected(username,ws){for(const [other,name] of clients)if(other!==ws&&name===username)return true;return false}
function toOtherSockets(name,ws,payload){for(const [client,user] of clients)if(user===name&&client!==ws)send(client,payload)}
function toCallSocketsForUser(name,callId,payload){for(const [client,user] of clients)if(user===name&&socketCalls.get(client)?.has(callId))send(client,payload)}
function toCallSockets(call,payload,exceptUser){for(const [client,user] of clients)if(user!==exceptUser&&socketCalls.get(client)?.has(call.id))send(client,payload)}
function clearCallTimer(call){if(call?.ringTimer){clearTimeout(call.ringTimer);call.ringTimer=null}}
function deleteCall(callId){const call=calls.get(callId);if(!call)return null;clearCallTimer(call);calls.delete(callId);for(const set of socketCalls.values())set.delete(callId);return call}
function cancelRinging(call,reason='cancelled',by='system'){
 const targets=[...call.ringing];
 call.ringing.clear();
 for(const target of targets){
  toUser(target,{type:'call_cancelled',callId:call.id,reason,by});
  for(const participant of call.participants)toUser(participant,{type:'call_declined',callId:call.id,user:target,reason});
 }
 return targets;
}
function endCall(call,by,reason='ended',bySocket=null){
 if(!call)return;
 cancelRinging(call,reason,by);
 for(const user of call.participants){
  const payload={type:'call_ended',callId:call.id,by,reason};
  if(user===by&&bySocket)toOtherSockets(user,bySocket,payload);
  else toUser(user,payload);
 }
 deleteCall(call.id);
 broadcastPresence();
}
function scheduleCallTimeout(call){
 clearCallTimer(call);
 if(!call.ringing.size)return;
 call.ringTimer=setTimeout(()=>{
  const current=calls.get(call.id);
  if(!current)return;
  current.ringTimer=null;
  const timedOut=[...current.ringing];
  current.ringing.clear();
  const previous=data.missedCalls;
  const missed={callId:current.id,from:current.startedBy,mediaType:current.mediaType,at:Date.now()};
  const history={...previous};
  for(const target of timedOut){
   const userId=data.users[target]?.id;
   if(userId)history[userId]=[missed,...(history[userId]||[])].slice(0,25);
  }
  data.missedCalls=history;
  try{save()}catch{
   data.missedCalls=previous;
   console.error('Missed call history could not be saved.');
  }
  for(const target of timedOut){
   toUser(target,{type:'call_cancelled',callId:current.id,reason:'timeout'});
   for(const participant of current.participants)toUser(participant,{type:'call_declined',callId:current.id,user:target,reason:'timeout'});
  }
  if(current.participants.size<2){
   for(const user of current.participants)toUser(user,{type:'call_ended',callId:current.id,by:'system',reason:'timeout'});
   deleteCall(current.id);
  }
  broadcastPresence();
 },CALL_RING_TIMEOUT_MS);
 call.ringTimer.unref?.();
}
app.get('/api/calls/missed',requireAuth,(req,res)=>{
 res.set('Cache-Control','no-store').json({calls:data.missedCalls?.[req.minecordUser.id]||[]});
});
const petWave=require('./pet-waves').createPetWaves({
 getUser:name=>Object.hasOwn(data.users,name)?data.users[name]:null,
 canonicalUsername,isAcceptedFriend,notify:toUser
});
const profilePing=require('./profile-pings').createProfilePings({
 isBlocked:hasDirectMessageBlock,
 getUser:name=>Object.hasOwn(data.users,name)?data.users[name]:null,
 canonicalUsername,isAcceptedFriend,notify:toUser,
 isAvailable:recipient=>!roles.needsGuidelines(recipient,APP_OWNER_USER_ID)&&
  !bans.activeBan(data,recipient)&&!['dnd','offline'].includes(manualPresenceFor(recipient.username))&&
  [...clients].some(([socket,name])=>name===recipient.username&&socket.readyState===1),
 canPingOwner:(sender,recipient)=>recipient.id!==APP_OWNER_USER_ID||Boolean(trusted.entry(sender))
});
app.post('/api/profile/ping',requireAuth,(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!originAllowed(req))return res.status(403).json({error:'Request origin is not allowed.'});
 const sender=req.minecordUser;
 if(roles.needsGuidelines(sender,APP_OWNER_USER_ID))return res.status(403).json({error:'Agree to the community rules before pinging.'});
 if(!profilePing(sender.username,req.body?.to))return res.status(409).json({error:'Ping unavailable. Try again later.'});
 return res.json({ok:true});
});
const CHAT_SEND_TYPES=new Set(['message','dm','group_dm_message']);
function persistChatSend(socket, message, scope, item) {
 const existing=data.messages[scope];
 const items=existing||(data.messages[scope]=[]);
 items.push(item);
 try {
  withDbTiming('chat.persist', () => database.appendChatMessage(data,scope,item));
  databaseObservation={ok:true,time:Date.now()};
  messageCache.clear();
 } catch {
  items.pop();
  if(!existing)delete data.messages[scope];
  databaseObservation={ok:false,time:Date.now()};
  sendChatResult(socket,message,'Could not confirm this message was saved. Check the chat before resending.');
  return false;
 }
 sendChatResult(socket,message,undefined,undefined,item);
 return true;
}

function persistReadCursor(reads, username, scope, cursor) {
 if(!cursor||reads[username]?.[scope]===cursor)return true;
 const existing=reads[username], cursors=existing||(reads[username]={});
 const previous=cursors[scope];
 cursors[scope]=cursor;
 try {
  database.saveChatCursor(data);
  databaseObservation={ok:true,time:Date.now()};
  return true;
 } catch {
  if(previous===undefined)delete cursors[scope];else cursors[scope]=previous;
  if(!existing)delete reads[username];
  databaseObservation={ok:false,time:Date.now()};
  return false;
 }
}

function sendChatResult(socket,message,error,code,savedItem){
 const clientMessageId=message.clientMessageId;
 if(CHAT_SEND_TYPES.has(message.type)&&typeof clientMessageId==='string'&&/^[1-9][0-9]{0,14}$/.test(clientMessageId)){
  send(socket,{type:'message_send_result',clientMessageId,ok:!error,...(error?{error}:message.includeSavedItem===true&&savedItem?{savedItem}:{})});
  if(!code)return;
 }
 if(error)return send(socket,{type:'error',message:error,...(code?{code}:{})});
}
const GUIDELINES_REQUIRED_EVENTS=new Set([
 'message','dm','group_dm_create','group_dm_message','edit_message','pet_wave',
 'voice_join','voice_signal','call_start','call_accept','call_invite','call_media','call_signal'
]);
const websocketSessions=new WeakMap();
const websocketCleanup=new WeakMap();
function disconnectRevokedSessions(username,hashes){
 const revoked=new Set(hashes);
 for(const [socket,owner] of clients){
  if(owner!==username||!revoked.has(websocketSessions.get(socket)))continue;
  try{socket.close(1008,'Session signed out on another device.')}catch{socket.terminate()}
  websocketCleanup.get(socket)?.();
 }
 let presenceChanged=false;
 for(const hash of revoked)if(registeredActivity.set(username,hash,null))presenceChanged=true;
 if(presenceChanged)broadcastActivity(username);
}
wss.on('connection',(ws,req)=>{const authenticated=authUser(req);if(!authenticated){ws.close(1008,'Sign in required.');return}const ban=bans.activeBan(data,authenticated);if(ban){ws.close(1008,bans.banMessage(ban));return}const username=authenticated.username;const firstSocket=![...clients.values()].includes(username);clients.set(ws,username);websocketSessions.set(ws,crypto.createHash('sha256').update(cookieToken(req)).digest('hex'));sendReady(ws,username);if(firstSocket)scheduleQuestEvaluation(authenticated);broadcastPresence();if(firstSocket&&multiplayer.getGameSessionsForUser(username).some(game=>game.state==='playing'))broadcastActivity(username);ws.on('message',raw=>{if(!clients.has(ws))return;let m;try{m=JSON.parse(raw)}catch{return}if(!m||typeof m!=='object'||Array.isArray(m)||!data.users[username])return;if(m.type==='hello'){return sendReady(ws,username)}if(!username)return;const me=data.users[username];
  if(GUIDELINES_REQUIRED_EVENTS.has(m.type)&&roles.needsGuidelines(me,APP_OWNER_USER_ID)){
    return sendChatResult(ws,m,'Agree to the community rules before chatting or calling.','guidelines_required');
  }
  const wsTimer = process.hrtime.bigint();
if(m.type==='pet_wave')return petWave(username,m.to);
if(m.type==='profile'){const avatar=m.avatar===undefined?(me.avatar||''):cleanAvatar(m.avatar);if(avatar===null)return send(ws,{type:'error',message:'Avatar must be a valid HTTPS image URL without embedded credentials.'});me.displayName=clean(m.displayName,32)||username;me.avatar=avatar;save();const profile=pub(me);send(ws,{type:'profile',me:profile});for(const [client,viewer] of clients)if(viewer!==username&&isAcceptedFriend(viewer,username))send(client,{type:'friend_profile',user:pub(me,viewer)});return}
if(m.type==='app_visibility'){
 if(typeof m.visible!=='boolean'||socketVisibility.get(ws)===m.visible)return;
 const before=appPresenceFor(username);
 socketVisibility.set(ws,m.visible);
 if(appPresenceFor(username)!==before)broadcastAppVisibility(username);
 return;
}
if(m.type==='presence_update'){const status=clean(m.status,20).toLowerCase();if(!MANUAL_PRESENCE_STATUSES.has(status))return send(ws,{type:'error',message:'Choose Online, Away, Do Not Disturb, or Offline.'});me.presenceStatus=status;save();send(ws,{type:'presence_updated',user:pub(me)});broadcastActivity(username);broadcastPresence();return}
if(m.type==='create_server'){const s={id:id('srv'),name:clean(m.name,32)||'New Server',icon:'',owner:username,members:[username],roles:[],memberRoles:{},channels:[{id:'general',name:'general',type:'text'},{id:'voice',name:'Voice',type:'voice'}]};data.servers.push(s);save();return send(ws,{type:'server_created',server:s})}
if(m.type==='join_server'){const s=data.servers.find(x=>x.id===m.serverId);if(!serverHasMember(s,username))return send(ws,{type:'error',message:'Join this server with a valid invitation.'});return send(ws,{type:'server_joined',server:serverForMemberView(s)})}
if(m.type==='server_update'){const s=data.servers.find(x=>x.id===clean(m.serverId,80));if(!serverHasMember(s,username))return send(ws,{type:'error',message:'Server not found.'});if(!canServer(username,s,'manageServer'))return send(ws,{type:'error',message:'You need the Manage Server permission to change server settings.'});const name=clean(m.name,32);if(!name)return send(ws,{type:'error',message:'Server name cannot be empty.'});s.name=name;save();toServerMembers(s.id,{type:'server_updated',server:s});return}
if(m.type==='create_channel'){const s=data.servers.find(x=>x.id===m.serverId);if(!serverHasMember(s,username))return send(ws,{type:'error',message:'Server not found.'});if(!canServer(username,s,'manageChannels'))return send(ws,{type:'error',message:'You need the Manage Channels permission to create channels.'});const name=clean(m.name,24).toLowerCase().replace(/[^a-z0-9-_ ]/g,'')||'channel';if(s.channels.some(c=>c.name.toLowerCase()===name))return send(ws,{type:'error',message:`A channel named "${name}" already exists.`});const ch={id:id('ch'),name,type:m.channelType==='voice'?'voice':'text'};s.channels.push(ch);save();return toServerMembers(s.id,{type:'channel_created',serverId:s.id,channel:ch})}
if(m.type==='delete_channel'){const s=data.servers.find(x=>x.id===clean(m.serverId,80));if(!serverHasMember(s,username))return send(ws,{type:'error',message:'Server not found.'});if(!canServer(username,s,'manageChannels'))return send(ws,{type:'error',message:'You need the Manage Channels permission to delete channels.'});const channelId=clean(m.channelId,80),channel=s.channels?.find(c=>c.id===channelId);if(!channel)return send(ws,{type:'error',message:'Channel not found.'});if(channel.type==='text'&&s.channels.filter(c=>c.type==='text').length<=1)return send(ws,{type:'error',message:'A server must keep at least one text channel.'});s.channels=s.channels.filter(c=>c.id!==channelId);delete data.messages[`${s.id}:${channelId}`];save();toServerMembers(s.id,{type:'channel_deleted',serverId:s.id,channelId});return}
if(m.type==='role_create'){const s=data.servers.find(x=>x.id===clean(m.serverId,80));if(!serverHasMember(s,username))return send(ws,{type:'error',message:'Server not found.'});if(!canServer(username,s,'manageRoles'))return send(ws,{type:'error',message:'You need the Manage Roles permission to create roles.'});if((s.roles||[]).length>=25)return send(ws,{type:'error',message:'A server can have at most 25 roles.'});const name=clean(m.name,32);if(!name)return send(ws,{type:'error',message:'Role name cannot be empty.'});if(s.roles.some(role=>role.name.toLowerCase()===name.toLowerCase()))return send(ws,{type:'error',message:'A role with that name already exists.'});const role=normalizeServerRole({id:id('role'),name,color:m.color,permissions:m.permissions,position:s.roles.length});s.roles.push(role);save();toServerMembers(s.id,{type:'server_updated',server:s});return}
if(m.type==='role_update'){const s=data.servers.find(x=>x.id===clean(m.serverId,80));if(!serverHasMember(s,username))return send(ws,{type:'error',message:'Server not found.'});if(!canServer(username,s,'manageRoles'))return send(ws,{type:'error',message:'You need the Manage Roles permission to edit roles.'});const role=s.roles?.find(item=>item.id===clean(m.roleId,80));if(!role)return send(ws,{type:'error',message:'Role not found.'});const name=clean(m.name,32);if(!name)return send(ws,{type:'error',message:'Role name cannot be empty.'});if(s.roles.some(item=>item.id!==role.id&&item.name.toLowerCase()===name.toLowerCase()))return send(ws,{type:'error',message:'A role with that name already exists.'});role.name=name;role.color=cleanRoleColor(m.color);const permissions=emptyServerPermissions();for(const key of SERVER_PERMISSION_KEYS)permissions[key]=Boolean(m.permissions?.[key]);role.permissions=permissions;save();toServerMembers(s.id,{type:'server_updated',server:s});return}
if(m.type==='role_delete'){const s=data.servers.find(x=>x.id===clean(m.serverId,80));if(!serverHasMember(s,username))return send(ws,{type:'error',message:'Server not found.'});if(!canServer(username,s,'manageRoles'))return send(ws,{type:'error',message:'You need the Manage Roles permission to delete roles.'});const roleId=clean(m.roleId,80);if(!s.roles?.some(role=>role.id===roleId))return send(ws,{type:'error',message:'Role not found.'});s.roles=s.roles.filter(role=>role.id!==roleId);for(const [member,roleIds] of Object.entries(s.memberRoles||{}))s.memberRoles[member]=roleIds.filter(id=>id!==roleId);save();toServerMembers(s.id,{type:'server_updated',server:s});return}
if(m.type==='role_assign'){const s=data.servers.find(x=>x.id===clean(m.serverId,80));if(!serverHasMember(s,username))return send(ws,{type:'error',message:'Server not found.'});if(!canServer(username,s,'manageRoles'))return send(ws,{type:'error',message:'You need the Manage Roles permission to assign roles.'});const target=clean(m.username,32),roleId=clean(m.roleId,80);if(!s.members.includes(target)||!data.users[target])return send(ws,{type:'error',message:'That member is not in this server.'});if(target===s.owner)return send(ws,{type:'error',message:'The server owner always has every permission.'});if(!s.roles?.some(role=>role.id===roleId))return send(ws,{type:'error',message:'Role not found.'});const assigned=new Set(s.memberRoles?.[target]||[]);if(m.enabled===false)assigned.delete(roleId);else assigned.add(roleId);s.memberRoles[target]=[...assigned];save();toServerMembers(s.id,{type:'server_updated',server:s});return}
if(m.type==='server_member_kick'){const s=data.servers.find(x=>x.id===clean(m.serverId,80));if(!serverHasMember(s,username))return send(ws,{type:'error',message:'Server not found.'});if(!canServer(username,s,'kickMembers'))return send(ws,{type:'error',message:'You need the Kick Members permission to remove members.'});const target=clean(m.username,32);if(!s.members.includes(target))return send(ws,{type:'error',message:'That member is not in this server.'});if(target===s.owner)return send(ws,{type:'error',message:'The server owner cannot be kicked.'});if(isAppOwnerUsername(target))return send(ws,{type:'error',message:'The app owner cannot be kicked from a server they have joined.'});if(target===username)return send(ws,{type:'error',message:'Use Leave Server to leave this server.'});officialServer.trackKick(s,data.users[target]);nitroServer.trackKick(s,data.users[target]);nitroServer.removeMembership(s,data.users[target]);s.members=s.members.filter(member=>member!==target);delete s.memberRoles?.[target];serverTimeouts.clearDelegate(s,data.users[target]);save();removeNitroVoice(s,target);toUser(target,{type:'server_removed',serverId:s.id,reason:'You were removed from the server.'});toServerMembers(s.id,{type:'server_updated',server:s});return}
if(m.type==='server_leave'){const s=data.servers.find(x=>x.id===clean(m.serverId,80));if(!serverHasMember(s,username))return send(ws,{type:'error',message:'Server not found.'});if(s.owner===username)return send(ws,{type:'error',message:'The owner cannot leave the server. Delete the server or transfer ownership first.'});nitroServer.removeMembership(s,me);s.members=s.members.filter(member=>member!==username);delete s.memberRoles?.[username];serverTimeouts.clearDelegate(s,me);save();removeNitroVoice(s,username);send(ws,{type:'server_removed',serverId:s.id,reason:'You left the server.'});toServerMembers(s.id,{type:'server_updated',server:s});return}
if(m.type==='server_delete'){const s=data.servers.find(x=>x.id===clean(m.serverId,80));if(!serverHasMember(s,username))return send(ws,{type:'error',message:'Server not found.'});if(s.owner!==username&&data.users[username]?.id!==APP_OWNER_USER_ID)return send(ws,{type:'error',message:'Only the server owner can delete this server.'});if(officialServer.isOfficial(s)||nitroServer.isOfficial(s))return send(ws,{type:'error',message:'The official server cannot be deleted from server settings.'});const members=[...(s.members||[])];data.servers=data.servers.filter(server=>server.id!==s.id);for(const scope of Object.keys(data.messages))if(scope.startsWith(s.id+':'))delete data.messages[scope];for(const [code,inv] of Object.entries(data.invites))if(inv.serverId===s.id)delete data.invites[code];save();for(const member of members)toUser(member,{type:'server_removed',serverId:s.id,reason:'The server was deleted.'});return}
if(m.type==='edit_message'){
 const scope=clean(m.scope,120),messageId=clean(m.messageId,80);
 const text=typeof m.text==='string'?m.text.trim():'';
 if(!messageId||!text||text.length>2000)return send(ws,{type:'error',message:'Enter a message of 1–2,000 characters.'});
 let recipients;
 if(scope.startsWith('dm:')){
  const names=scope.slice(3).split('::');
  const peer=names.find(name=>name!==username);
  if(names.length!==2||!names.includes(username)||!peer||scope!=='dm:'+pair(username,peer)||!canAccessDM(username,peer))
    return send(ws,{type:'error',message:'Conversation not found.'});
  recipients=[username,peer];
 }else if(scope.startsWith('gdm:')){
  const group=groupForUser(username,scope.slice(4));
  if(!group||scope!=='gdm:'+group.id)return send(ws,{type:'error',message:'Conversation not found.'});
  recipients=group.members;
 }else{
  const access=channelForUser(username,scope,'text');
  if(!access)return send(ws,{type:'error',message:'Conversation not found.'});
  if(serverTimeouts.timeoutUntil(access.server.id,me.id))return send(ws,{type:'error',message:'You are temporarily timed out in this server.'});
  recipients=serverVisibleMembers(access.server);
 }
 const original=(data.messages[scope]||[]).find(item=>item.id===messageId);
 if(!original||original.from!==username)return send(ws,{type:'error',message:'You can only edit your own messages.'});
 if(original.text===text)return;
 const previousText=original.text,previousEditTime=original.editedAt;
 original.text=text;
 original.editedAt=Date.now();
 try{save()}catch{
  original.text=previousText;
  if(previousEditTime===undefined)delete original.editedAt;else original.editedAt=previousEditTime;
  return send(ws,{type:'error',message:'The edit could not be saved. Try again.'});
 }
 const updated={type:'message_edited',scope,messageId,text,editedAt:original.editedAt};
 for(const member of new Set(recipients))toUser(member,updated);
 return;
}
if(m.type==='delete_message'){
 const scope=clean(m.scope,120),messageId=clean(m.messageId,80),access=channelForUser(username,scope,'text');
 if(!access)return send(ws,{type:'error',message:'Channel not found.'});
 if(!canServer(username,access.server,'manageMessages'))return send(ws,{type:'error',message:'You need the Manage Messages permission to delete messages.'});
 const messages=data.messages[scope]||[],index=messages.findIndex(message=>message.id===messageId);
 if(index<0)return send(ws,{type:'error',message:'Message not found.'});
 const [removed]=messages.splice(index,1);
 try{
  withDbTiming('chat.delete',()=>database.deleteChannelMessage(data,access.server.id,access.channel.id,messageId));
  databaseObservation={ok:true,time:Date.now()};
 }catch{
  messages.splice(index,0,removed);
  databaseObservation={ok:false,time:Date.now()};
  return send(ws,{type:'error',message:'The message could not be deleted. Try again.'});
 }
 messageCache.clear();
 toServerMembers(access.server.id,{type:'message_deleted',scope,messageId});
 return;
}
if(m.type==='history'){const scope=clean(m.scope,120);if(!channelForUser(username,scope))return send(ws,{type:'error',message:'You do not have access to that channel.'});return send(ws,{type:'history',scope,messages:decorateMessages(data.messages[scope]||[])})}
if(m.type==='message'){
 const scope=clean(m.scope,120),text=clean(m.text,2000);
 if(!scope||!text)return sendChatResult(ws,m,'Choose a text channel and enter a message.');
 const access=channelForUser(username,scope,'text');
 if(!access)return sendChatResult(ws,m,'You do not have permission to post in that channel.');
 if(serverTimeouts.timeoutUntil(access.server.id,me.id))return sendChatResult(ws,m,'You are temporarily timed out in this server.');
 const item={id:id('msg'),from:username,text,at:Date.now(),role:me.role||roles.ROLES.MEMBER};
 if(!persistChatSend(ws,m,scope,item))return;
 if(questRewards.automatic&&isOfficialGreeting(scope,item))scheduleQuestEvaluation(me);
 const {server}=access;
 if(!text.includes('@'))return toServerMembers(server.id,{type:'message',scope,item});
 const canNotify=peer=>Boolean(data.users[peer]&&!hasDirectMessageBlock(username,peer)&&!roles.needsGuidelines(data.users[peer],APP_OWNER_USER_ID)&&
  !bans.activeBan(data,data.users[peer])&&manualPresenceFor(peer)!=='dnd'&&channelForUser(peer,scope,'text'));
 const owner=server.members.find(isAppOwnerUsername);
 // The private trusted-contact policy still controls all App Owner pings.
 if(owner&&canNotify(owner))trusted.ping(me,server,text);
 const mentioned=mentionedUsers(text,{sender:username,resolve:canonicalUsername,
  canNotify:peer=>!isAppOwnerUsername(peer)&&canNotify(peer)});
 return toServerMembers(server.id,{type:'message',scope,item},mentioned);
}
if(m.type==='dm_history'){const other=directMessagePeerFor(username,m.username);if(!knownDirectMessagePeer(username,other)&&directMessageRateLimited(dmOpenAttempts,me.id,30))return send(ws,{type:'error',message:'Too many new conversation checks. Wait a few minutes and try again.'});if(!other||!canAccessDM(username,other))return send(ws,{type:'error',message:'This direct conversation is not available.'});const s='dm:'+pair(username,other);return send(ws,{type:'dm_history',username:other,messages:decorateMessages(data.messages[s]||[])})}
if(m.type==='dm_read'){const other=canonicalUsername(m.username);if(!other||!canAccessDM(username,other))return;const conversation='dm:'+pair(username,other),messages=data.messages[conversation]||[],cursor=messages[messages.length-1]?.id;if(!persistReadCursor(data.dmRead,username,conversation,cursor))return;toUser(username,{type:'dm_unread',username:other,count:0});return}
if(m.type==='dm'){const to=directMessagePeerFor(username,m.to),text=clean(m.text,2000);if(!text)return sendChatResult(ws,m,'Enter a message.');if(!knownDirectMessagePeer(username,to)&&directMessageRateLimited(newStrangerDMs,me.id,12))return sendChatResult(ws,m,'Too many new direct messages. Wait a few minutes and try again.');if(!to||!canSendDirectMessage(username,to))return sendChatResult(ws,m,'This direct conversation is not available.');const s='dm:'+pair(username,to),item={id:id('dm'),from:username,to,text,at:Date.now(),role:me.role||roles.ROLES.MEMBER};if(!persistChatSend(ws,m,s,item))return;send(ws,{type:'dm',message:item});toUser(to,{type:'dm',message:item,unread:dmUnreadCount(to,username),...recipientMessageAlertFlags(to,username)});return}
if(m.type==='group_dm_create'){const requested=[...new Set((Array.isArray(m.members)?m.members:[]).map(value=>clean(value,32)).filter(Boolean))];const others=requested.filter(name=>name!==username&&data.users[name]&&isAcceptedFriend(username,name));if(others.length<2)return send(ws,{type:'error',message:'Choose at least two accepted friends for a group conversation.'});const members=[username,...others].slice(0,10),defaultName=others.map(name=>data.users[name]?.displayName||name).slice(0,3).join(', ')+(others.length>3?` +${others.length-3}`:'');const group={id:id('gdm'),name:clean(m.name,40)||defaultName,owner:username,members,createdAt:Date.now()};data.groupDms[group.id]=group;save();for(const member of members)toUser(member,{type:'group_dm_created',group});return}
if(m.type==='group_dm_history'){const group=groupForUser(username,m.groupId);if(!group)return send(ws,{type:'error',message:'Group conversation not found.'});return send(ws,{type:'group_dm_history',group,messages:decorateMessages(data.messages['gdm:'+group.id]||[])})}
if(m.type==='group_dm_message'){const group=groupForUser(username,m.groupId),text=clean(m.text,2000);if(!group)return sendChatResult(ws,m,'Group conversation not found.');if(!text)return sendChatResult(ws,m,'Enter a message.');const conversation='gdm:'+group.id,item={id:id('gdmmsg'),from:username,text,at:Date.now(),role:me.role||roles.ROLES.MEMBER};if(!persistChatSend(ws,m,conversation,item))return;for(const member of group.members)toUser(member,{type:'group_dm_message',groupId:group.id,group,message:item,unread:member===username?0:groupUnreadCount(member,group.id),...recipientMessageAlertFlags(member,username)});return}
if(m.type==='group_dm_read'){const group=groupForUser(username,m.groupId);if(!group)return;const conversation='gdm:'+group.id,messages=data.messages[conversation]||[],cursor=messages[messages.length-1]?.id;if(!persistReadCursor(data.groupRead,username,conversation,cursor))return;toUser(username,{type:'group_dm_unread',groupId:group.id,count:0});return}
if(m.type==='group_dm_add'){const group=groupForUser(username,m.groupId);if(!group)return send(ws,{type:'error',message:'Group conversation not found.'});if(group.owner!==username)return send(ws,{type:'error',message:'Only the group owner can add members.'});const requested=[...new Set((Array.isArray(m.members)?m.members:[]).map(value=>clean(value,32)).filter(Boolean))];const added=requested.filter(name=>!group.members.includes(name)&&data.users[name]&&isAcceptedFriend(username,name));if(!added.length)return send(ws,{type:'error',message:'Choose at least one accepted friend who is not already in the group.'});if(group.members.length+added.length>10)return send(ws,{type:'error',message:'A group conversation can have at most 10 members.'});group.members.push(...added);save();for(const member of group.members)toUser(member,{type:'group_dm_updated',group,added});return}
if(m.type==='group_dm_rename'){const group=groupForUser(username,m.groupId);if(!group)return send(ws,{type:'error',message:'Group conversation not found.'});if(group.owner!==username)return send(ws,{type:'error',message:'Only the group owner can rename this conversation.'});const name=clean(m.name,40);if(!name)return send(ws,{type:'error',message:'Group name cannot be empty.'});group.name=name;save();for(const member of group.members)toUser(member,{type:'group_dm_updated',group});return}
if(m.type==='group_dm_leave'){const group=groupForUser(username,m.groupId);if(!group)return send(ws,{type:'error',message:'Group conversation not found.'});group.members=group.members.filter(member=>member!==username);if(!group.members.length){delete data.groupDms[group.id];delete data.messages['gdm:'+group.id];for(const reads of Object.values(data.groupRead||{}))delete reads['gdm:'+group.id];save();return send(ws,{type:'group_dm_left',groupId:group.id})}if(group.owner===username)group.owner=group.members[0];save();send(ws,{type:'group_dm_left',groupId:group.id});for(const member of group.members)toUser(member,{type:'group_dm_updated',group,removed:username});return}
if(m.type==='friend_request'){const toRaw=clean(m.to,32);if(toRaw.toLowerCase()===username.toLowerCase())return send(ws,{type:'error',message:'You cannot add yourself as a friend.'});const toLower=toRaw.toLowerCase();const toActual=Object.keys(data.users).find(u=>u.toLowerCase()===toLower);if(!toActual)return send(ws,{type:'error',message:'User not found. Check the username and try again.'});const to=toActual;const k=pair(username,to),existing=data.friends[k];if(existing){const requester=canonicalUsername(existing.by);if(existing.status==='accepted')return send(ws,{type:'friend_status',user:to,status:'accepted'});if(requester===username)return send(ws,{type:'friend_status',user:to,status:'pending'});return send(ws,{type:'friend_status',user:to,status:'incoming'})}if(data.users[to].disableIncomingFriendRequests===true)return send(ws,{type:'error',message:'This account is not accepting new friend requests.'});data.friends[k]={a:username,b:to,status:'pending',by:username};save();toUser(to,{type:'friend_request',from:username});return send(ws,{type:'friend_status',user:to,status:'pending'})}
if(m.type==='friend_accept'){const other=canonicalUsername(m.with),k=pair(username,other),friendship=data.friends[k];if(friendship?.status==='accepted'&&(friendship.a===username||friendship.b===username))return send(ws,{type:'friend_status',user:other,status:'accepted'});if(friendship?.status==='pending'&&friendship.by!==username){friendship.status='accepted';friendship.acceptedAt=Date.now();save();scheduleQuestEvaluation(me);scheduleQuestEvaluation(data.users[other]);toUser(other,{type:'friend_status',user:username,status:'accepted'});send(ws,{type:'friend_status',user:other,status:'accepted'});broadcastActivity(username);broadcastActivity(other);broadcastPresence()}return}
if(m.type==='friend_reject'){const other=canonicalUsername(m.with),k=pair(username,other),friendship=data.friends[k];if(friendship?.status==='pending'&&friendship.by!==username){const requester=canonicalUsername(friendship.by);delete data.friends[k];save();toUser(requester,{type:'friend_status',user:username,status:'rejected'});send(ws,{type:'friend_status',user:requester,status:'rejected'})}return}
if(m.type==='friend_remove'){const other=canonicalUsername(m.with),k=pair(username,other),friendship=data.friends[k];if(friendship?.status==='accepted'&&(friendship.a===username||friendship.b===username)){delete data.friends[k];save();toUser(other,{type:'friend_status',user:username,status:'removed'});send(ws,{type:'friend_status',user:other,status:'removed'});broadcastPresence()}return}
if(m.type==='friend_invite'){const targetRaw=clean(m.to,32),target=Object.keys(data.users).find(name=>name.toLowerCase()===targetRaw.toLowerCase()),serverId=clean(m.serverId);if(!targetRaw||!serverId)return send(ws,{type:'error',message:'Target and server required.'});if(!target)return send(ws,{type:'error',message:'User not found.'});if(target===username)return send(ws,{type:'error',message:'You cannot invite yourself.'});const k=pair(username,target),friendship=data.friends[k];if(!friendship||friendship.status!=='accepted')return send(ws,{type:'error',message:'You can only invite accepted friends.'});const s=data.servers.find(x=>x.id===serverId);if(!serverHasMember(s,username))return send(ws,{type:'error',message:'You are not a member of this server.'});if(!officialServer.canInvite(s,me)||!nitroServer.canInvite(s,me))return send(ws,{type:'error',message:'Invitations are unavailable for this server or your account.'});if(s.members.includes(target))return send(ws,{type:'error',message:'User is already a member of this server.'});const existing=Object.entries(data.invites).find(([,inv])=>inviteIsUsable(inv)&&inv.serverId===s.id&&inv.target===target&&inv.createdBy===username);if(existing)return send(ws,{type:'friend_invite_sent',code:existing[0],serverId:s.id,target,existing:true});const code=crypto.randomBytes(18).toString('base64url');data.invites[code]={serverId:s.id,createdBy:username,target,expires:null,createdAt:Date.now(),uses:0,maxUses:1};save();toUser(target,{type:'friend_invite',code,serverId:s.id,serverName:s.name,from:username,url:inviteUrl(code)});return send(ws,{type:'friend_invite_sent',code,serverId:s.id,target,url:inviteUrl(code)})}
if(m.type==='friend_invite_accept'){const code=clean(m.code,80);const inv=data.invites[code];if(!inviteIsUsable(inv))return send(ws,{type:'error',message:'Invite expired or invalid.'});if(inv.target&&inv.target!==username)return send(ws,{type:'error',message:'This invitation was sent to a different account.'});const s=data.servers.find(x=>x.id===inv.serverId);if(!s)return send(ws,{type:'error',message:'The server for this invitation no longer exists.'});if(!officialServer.canAccept(s,me))return send(ws,{type:'error',message:'This account cannot join the official server.'});if(!s.members.includes(username))s.members.push(username);inv.uses=Number(inv.uses||0)+1;if(Number(inv.maxUses)>0&&inv.uses>=Number(inv.maxUses))delete data.invites[code];save();notifyServerMembers(s,{type:'server_member_joined',serverId:s.id,username});toServerMembers(s.id,{type:'server_updated',server:s});return send(ws,{type:'server_joined',server:serverForMemberView(s)})}
if(m.type==='friend_invite_decline'){const code=clean(m.code,80);const inv=data.invites[code];if(!inv)return send(ws,{type:'friend_invite_declined',code});if(inv.target&&inv.target!==username&&inv.createdBy!==username)return send(ws,{type:'error',message:'You cannot decline this invitation.'});const createdBy=inv.createdBy;delete data.invites[code];save();if(createdBy!==username)toUser(createdBy,{type:'friend_invite_declined',code,by:username});return send(ws,{type:'friend_invite_declined',code})}
if(m.type==='invite_create'){const s=data.servers.find(x=>x.id===clean(m.serverId));if(!serverHasMember(s,username))return send(ws,{type:'error',message:'You must be a member of this server to create an invitation.'});if(!officialServer.canInvite(s,me)||!nitroServer.canInvite(s,me))return send(ws,{type:'error',message:'Invitations are unavailable for this server or your account.'});const code=crypto.randomBytes(18).toString('base64url');data.invites[code]={serverId:s.id,createdBy:username,expires:null,createdAt:Date.now(),uses:0,maxUses:null};save();return send(ws,{type:'invite',code,serverId:s.id,url:inviteUrl(code)})}
if(m.type==='invite_join'){const code=clean(m.code,80),inv=data.invites[code];if(!inviteIsUsable(inv))return send(ws,{type:'error',message:'Invite expired or invalid.'});if(inv.target&&inv.target!==username)return send(ws,{type:'error',message:'This invitation was sent to a different account.'});const s=data.servers.find(x=>x.id===inv.serverId);if(!s)return send(ws,{type:'error',message:'The server for this invitation no longer exists.'});if(!officialServer.canAccept(s,me))return send(ws,{type:'error',message:'This account cannot join the official server.'});if(!s.members.includes(username))s.members.push(username);inv.uses=Number(inv.uses||0)+1;if(Number(inv.maxUses)>0&&inv.uses>=Number(inv.maxUses))delete data.invites[code];save();notifyServerMembers(s,{type:'server_member_joined',serverId:s.id,username});toServerMembers(s.id,{type:'server_updated',server:s});return send(ws,{type:'server_joined',server:serverForMemberView(s)})}
if(m.type==='voice_join'){const room=clean(m.room,120),access=channelForUser(username,room,'voice');if(!access)return send(ws,{type:'error',message:'You do not have access to that voice channel.'});if(serverTimeouts.timeoutUntil(access.server.id,me.id))return send(ws,{type:'error',message:'You are temporarily timed out in this server.'});if(!rooms.has(room))rooms.set(room,new Set());const set=rooms.get(room);if(room.startsWith(NITRO_SERVER_ID+':'))for(const candidate of set)if(!channelForUser(candidate,room,'voice'))set.delete(candidate);const memberships=socketSetFor(socketRooms,ws),alreadyInRoom=set.has(username);memberships.add(room);if(alreadyInRoom){for(const [c,u] of clients)if(u!==username&&set.has(u))send(c,{type:'voice_peer_rejoined',room,peer:username});return send(ws,{type:'voice_members',room,members:[...set]})}set.add(username);for(const [c,u] of clients)if(u!==username&&set.has(u))send(c,{type:'voice_peer_joined',room,peer:username});broadcastPresence();return send(ws,{type:'voice_members',room,members:[...set]})}
if(m.type==='voice_leave'){const room=clean(m.room,120),set=rooms.get(room),memberships=socketRooms.get(ws);if(!memberships?.delete(room))return;if(!memberships.size)socketRooms.delete(ws);if(!set||otherSocketInRoom(username,room,ws))return;if(set.delete(username)){for(const [c,u] of clients)if(set.has(u))send(c,{type:'voice_peer_left',room,peer:username});if(!set.size)rooms.delete(room);broadcastPresence()}return}
if(m.type==='voice_signal'){const room=clean(m.room,120),targetName=canonicalUsername(m.to),set=rooms.get(room);if(!socketRooms.get(ws)?.has(room)||!set?.has(username)||!set.has(targetName)||targetName===username||serverTimeouts.timeoutUntil(room.split(':',1)[0],me.id)||serverTimeouts.timeoutUntil(room.split(':',1)[0],data.users[targetName]?.id)||!channelForUser(username,room,'voice')||!channelForUser(targetName,room,'voice'))return send(ws,{type:'error',message:'Join the same voice channel before sending voice data.'});if(!validRtcSignal(m.data))return send(ws,{type:'error',message:'Invalid voice signaling data.'});const target=[...clients.entries()].find(([,u])=>u===targetName)?.[0];if(target)send(target,{type:'voice_signal',from:username,room,data:m.data});return}
/* private calls */
if(m.type==='call_start'){
 const privateOnly=m.callType!=='group'&&m.privateOnly===true;
 const onlineUsers=new Set(clients.values());
 const requested=[...new Set((Array.isArray(m.to)?m.to:[m.to]).map(value=>canonicalUsername(value)).filter(Boolean))];
 const targets=requested.filter(name=>name!==username&&data.users[name]&&onlineUsers.has(name)&&!roles.needsGuidelines(data.users[name],APP_OWNER_USER_ID)&&isAcceptedFriend(username,name)).slice(0,privateOnly?1:MAX_CALL_PARTICIPANTS-1);
 if(!targets.length)return send(ws,{type:'error',message:'Call recipients must be online accepted friends who have agreed to the community rules.'});
 const call={id:id('call'),type:m.callType==='group'?'group':'private',privateOnly,mediaType:callMediaType(m.mediaType),participants:new Set([username]),ringing:new Set(targets),mediaState:{[username]:{audio:true,video:false}},startedBy:username,startedAt:Date.now()};
 calls.set(call.id,call);
 socketSetFor(socketCalls,ws).add(call.id);
 scheduleCallTimeout(call);
 broadcastPresence();
 for(const target of targets)toUser(target,{type:'incoming_call',from:username,typeName:call.type,mediaType:call.mediaType,participants:[username],expiresInMs:CALL_RING_TIMEOUT_MS,recipientPresence:manualPresenceFor(target),callId:call.id});
 return send(ws,{type:'call_started',callId:call.id,participants:[username],invited:[...call.ringing],typeName:call.type,privateOnly:call.privateOnly,mediaType:call.mediaType,mediaState:call.mediaState||{},expiresInMs:CALL_RING_TIMEOUT_MS});
}
if(m.type==='call_accept'){
 const c=calls.get(clean(m.callId,100));
 if(!c||!c.ringing.has(username))return send(ws,{type:'error',message:'This call is no longer awaiting your response.'});
 if(m.privateOnly===true&&(c.type!=='private'||c.participants.size+c.ringing.size>2))return send(ws,{type:'error',message:'This invitation is no longer a private call.'});
 if(m.privateOnly===true)c.privateOnly=true;
 c.ringing.delete(username);
 c.participants.add(username);
 socketSetFor(socketCalls,ws).add(c.id);
 if(!c.ringing.size)clearCallTimer(c);
 toOtherSockets(username,ws,{type:'call_state_sync',callId:c.id,state:'accepted',user:username});
 broadcastPresence();
 for(const user of c.participants)if(user!==username)toCallSocketsForUser(user,c.id,{type:'call_member_joined',callId:c.id,user:username,typeName:c.type,privateOnly:c.privateOnly,mediaType:c.mediaType,participants:[...c.participants],mediaState:c.mediaState||{}});
 return send(ws,{type:'call_accepted',callId:c.id,participants:[...c.participants],typeName:c.type,privateOnly:c.privateOnly,mediaType:c.mediaType,mediaState:c.mediaState||{}});
}
if(m.type==='call_decline'){
 const c=calls.get(clean(m.callId,100));
 if(!c||!c.ringing.delete(username))return;
 toOtherSockets(username,ws,{type:'call_state_sync',callId:c.id,state:'declined',user:username});
 toCallSockets(c,{type:'call_declined',callId:c.id,user:username,reason:'declined'});
 if(!c.ringing.size)clearCallTimer(c);
 if(c.participants.size<2&&!c.ringing.size)endCall(c,username,'declined',ws);
 return;
}
// Only the authenticated, admitted socket may leave or end the call.
if(m.type==='call_leave'){
 const c=calls.get(clean(m.callId,100)),memberships=socketCalls.get(ws);
 if(!c||c.type!=='group'||!c.participants.has(username)||!memberships?.delete(c.id))return;
 if(!memberships.size)socketCalls.delete(ws);
 send(ws,{type:'call_left',callId:c.id});
 if(otherSocketInCall(username,c.id,ws))return;
 c.participants.delete(username);
 delete c.mediaState[username];
 toCallSockets(c,{type:'call_member_left',callId:c.id,user:username,participants:[...c.participants]});
 if(!c.participants.size)endCall(c,username,'left',ws);
 else broadcastPresence();
 return;
}
if(m.type==='call_end'){
 const c=calls.get(clean(m.callId,100));
 if(!c||!c.participants.has(username)||!socketCalls.get(ws)?.has(c.id))return;
 endCall(c,username,'ended',ws);
 return;
}
if(m.type==='call_invite'){
 const c=calls.get(clean(m.callId,100));
 if(!c||!socketCalls.get(ws)?.has(c.id)||!c.participants.has(username))return send(ws,{type:'error',message:'Join the call before inviting people.'});
 if(c.privateOnly)return send(ws,{type:'error',message:'Start a separate group call to invite more people.'});
 const onlineUsers=new Set(clients.values());
 const requested=[...new Set((Array.isArray(m.to)?m.to:[m.to]).map(value=>canonicalUsername(value)).filter(Boolean))];
 if(!requested.length)return send(ws,{type:'error',message:'Choose at least one friend to invite.'});
 const eligible=requested.filter(name=>name!==username&&data.users[name]&&onlineUsers.has(name)&&!roles.needsGuidelines(data.users[name],APP_OWNER_USER_ID)&&isAcceptedFriend(username,name)&&!c.participants.has(name)&&!c.ringing.has(name));
 const skipped=requested.filter(name=>!eligible.includes(name));
 if(!eligible.length)return send(ws,{type:'error',message:'Those friends are unavailable, already in this call, or already invited.'});
 const room=MAX_CALL_PARTICIPANTS-(c.participants.size+c.ringing.size);
 const targets=eligible.slice(0,Math.max(0,room));
 if(!targets.length)return send(ws,{type:'error',message:`This call is limited to ${MAX_CALL_PARTICIPANTS} people.`});
 if(c.participants.size+targets.length>2)c.type='group';
 for(const target of targets)c.ringing.add(target);
 scheduleCallTimeout(c);
 for(const target of targets)toUser(target,{type:'incoming_call',from:username,typeName:c.type,mediaType:c.mediaType,participants:[...c.participants],expiresInMs:CALL_RING_TIMEOUT_MS,recipientPresence:manualPresenceFor(target),callId:c.id,invitedBy:username});
 for(const user of c.participants)toCallSocketsForUser(user,c.id,{type:'call_member_invited',callId:c.id,user:targets.length===1?targets[0]:null,users:targets,by:username,typeName:c.type,mediaType:c.mediaType,participants:[...c.participants]});
 return send(ws,{type:'call_invite_sent',callId:c.id,targets,skipped,typeName:c.type,mediaType:c.mediaType,participants:[...c.participants],invited:[...c.ringing]});
}
if(m.type==='call_media'){
 const c=calls.get(clean(m.callId,100));
 if(!c||!socketCalls.get(ws)?.has(c.id)||!c.participants.has(username))return send(ws,{type:'error',message:'Join the call before sharing media state.'});
 if(typeof m.audio!=='boolean'||typeof m.video!=='boolean')return send(ws,{type:'error',message:'Invalid call media state.'});
 c.mediaState??={};
 c.mediaState[username]={audio:m.audio,video:m.video};
 toCallSockets(c,{type:'call_media',callId:c.id,user:username,audio:m.audio,video:m.video},username);
 return;
}
if(m.type==='call_signal'){
 const c=calls.get(clean(m.callId,100)),targetName=canonicalUsername(m.to);
 if(!c||!socketCalls.get(ws)?.has(c.id)||!c.participants.has(username)||!c.participants.has(targetName)||username===targetName)return send(ws,{type:'error',message:'Join the call before sending call data.'});
 if(!validRtcSignal(m.data))return send(ws,{type:'error',message:'Invalid call signaling data.'});
 toCallSocketsForUser(targetName,c.id,{type:'call_signal',callId:c.id,from:username,data:m.data});
 return;
}
/* multiplayer games */
if(m.type==='tic_tac_toe_ready'){if(!ws.ticTacToeReady){ws.ticTacToeReady=true;broadcastTicTacToeConnection(username,true)}return}
if(m.type==='game_invite'){
 const destination=m.gameType==='tic_tac_toe'?toTicTacToeSockets:toUser;
 multiplayer.handleGameInvite(m,{data,users:data.users,clients,isAcceptedFriend,clean,toUser,ticTacToeReady},username,payload=>send(ws,payload),destination);return
}
if(m.type==='game_accept'){multiplayer.handleGameAccept(m,{data,users:data.users,clients,isAcceptedFriend,ticTacToeReady,clean,toUser},username,payload=>send(ws,payload),toUser);return}
if(m.type==='game_decline'){multiplayer.handleGameDecline(m,{data,users:data.users,clients,clean,toUser},username,payload=>send(ws,payload),toUser);return}
if(m.type==='snake_sync'){multiplayer.handleSnakeSync(m,username,payload=>send(ws,payload));return}
if(m.type==='flappy_sync'){multiplayer.handleFlappySync(m,username,payload=>send(ws,payload));return}
if(m.type==='paintball_sync'){multiplayer.handlePaintballSync(m,username,payload=>send(ws,payload));return}
if(m.type==='game_action'){multiplayer.handleGameAction(m,{data,users:data.users,clients,clean,toUser},username,payload=>send(ws,payload),toUser);return}
if(m.type==='tic_tac_toe_sync'){multiplayer.handleTicTacToeSync(m,username,payload=>send(ws,payload));return}
if(m.type==='game_leave'){multiplayer.handleGameLeave(m,{data,users:data.users,clients,clean,toUser},username,payload=>send(ws,payload),toUser);return}
if(m.type==='friend_invite'){multiplayer.handleFriendInvite(m,{data,users:data.users,clients,isAcceptedFriend,clean,toUser},username,payload=>send(ws,payload),toUser);return}
if(m.type==='friend_invite_accept'){multiplayer.handleFriendInviteAccept(m,{data,users:data.users,clients,clean,toUser},username,payload=>send(ws,payload),toUser);return}
if(m.type==='friend_invite_decline'){multiplayer.handleFriendInviteDecline(m,{data,users:data.users,clients,clean,toUser},username,payload=>send(ws,payload),toUser);return}
  metrics.recordWsEvent(m.type, Number(process.hrtime.bigint() - wsTimer) / 1e6, true);
});
const cleanup=()=>{
 if(!clients.delete(ws))return;
 websocketSessions.delete(ws);
 websocketCleanup.delete(ws);
 if(ws.ticTacToeReady&&!ticTacToeReady(username))broadcastTicTacToeConnection(username,false);
 if (![...clients.values()].includes(username) && multiplayer.getGameSessionsForUser(username).some(game=>game.state==='playing')) broadcastActivity(username);
 const roomsForSocket=socketRooms.get(ws)||new Set();
 for(const room of roomsForSocket){
  const set=rooms.get(room);
  if(!set)continue;
  if(otherSocketInRoom(username,room,ws))continue;
  if(set.delete(username)){for(const [client,user] of clients)if(set.has(user))send(client,{type:'voice_peer_left',room,peer:username})}
  if(!set.size)rooms.delete(room);
 }
 socketRooms.delete(ws);
 const callsForSocket=socketCalls.get(ws)||new Set();
 for(const callId of callsForSocket){
  const call=calls.get(callId);
  if(!call)continue;
  if(!otherSocketInCall(username,callId,ws)&&call.participants.delete(username)){
   for(const user of call.participants)toUser(user,{type:'call_member_left',callId,user:username});
   if(!call.participants.size){
    cancelRinging(call,'caller_disconnected',username);
    deleteCall(callId);
    broadcastPresence();
    continue;
   }
  }
  if(!otherSocketConnected(username,ws)&&call.ringing.delete(username)){
   for(const user of call.participants)toUser(user,{type:'call_declined',callId,user:username,reason:'disconnected'});
  }
  if(call.participants.size<2&&!call.ringing.size){
   for(const user of call.participants)toUser(user,{type:'call_ended',callId,by:username,reason:'disconnected'});
   deleteCall(callId);
  }
 }
 socketCalls.delete(ws);
 if(![...clients.values()].includes(username)){
  for(const [callId,call] of [...calls]){
   if(call.ringing.delete(username))for(const user of call.participants)toUser(user,{type:'call_declined',callId,user:username,reason:'disconnected'});
   if(!call.participants.size){
    cancelRinging(call,'caller_disconnected',username);
    deleteCall(callId);
   }else if(call.participants.size<2&&!call.ringing.size){
    for(const user of call.participants)toUser(user,{type:'call_ended',callId,by:username,reason:'disconnected'});
    deleteCall(callId);
   }
  }
 }
 broadcastPresence();
};
websocketCleanup.set(ws,cleanup);
ws.once('close',cleanup);
});
app.use((req,r)=>{
  if(req.path.startsWith('/app')){
    r.sendFile(path.join(PUBLIC,'index.html'));
  }else{
    r.sendFile(path.join(PUBLIC,'landing.html'));
  }
});server.listen(PORT, process.env.HOST || '0.0.0.0', () => {
  const address = server.address();
  const listeningPort = typeof address === 'object' && address ? address.port : PORT;
  console.log(`MINECORD running on port ${listeningPort}`);
  if ((process.env.HOST || '0.0.0.0') === '0.0.0.0') console.log(`On this PC: http://localhost:${listeningPort}`);
});
