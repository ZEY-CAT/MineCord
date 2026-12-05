import { createSwitchBackend } from './backend.mjs';
import { createControllerNavigation, createTextInput } from './platform.mjs';
import { wireSwitchResume } from './resume.mjs';
import { skins, petSvg } from './pet-art.mjs';

const $ = id => document.getElementById(id);
const root = $('switch-app'), nav = $('switch-nav'), content = $('switch-content'), status = $('switch-status');
const api = createSwitchBackend();
let route = 'home', user = null, ready = null, active = null, revision = 0, connected = false;
let mono = null, pendingSend = null, reconnecting = null, generation = 0, connectingGeneration = -1, resumeQueued = false, signingOut = false;
const reconnect = $('switch-reconnect');
const updateReconnect = () => { reconnect.hidden = !user || connected; reconnect.setAttribute('aria-disabled', String(Boolean(reconnecting))); };
const histories = new Map(), drafts = new Map();
const labels = { home:'Home', friends:'Friends', chats:'Messages', servers:'Servers', profile:'Profile and accounts', inbox:'Notifications', pets:'Companion Pets', shop:'Shop', inventory:'Inventory', games:'Games', activity:'Rich Presence' };
const announce = value => { status.textContent = value; };
const rows = value => Array.isArray(value) ? value : [];
const safe = value => typeof value === 'string' ? value : '';
const key = target => target?.kind === 'dm' ? 'dm:' + target.username : target?.kind === 'group' ? 'group:' + target.groupId : target?.kind === 'channel' ? 'channel:' + target.serverId + ':' + target.channelId : '';
const name = id => ready?.members?.[id]?.displayName || ready?.serverMemberProfiles?.[id]?.displayName || id;
const el = (tag, value, attrs={}) => {
  const node = document.createElement(tag);
  if (typeof value === 'string') node.textContent = value;
  for (const [k,v] of Object.entries(attrs)) if (v !== null) node.setAttribute(k,String(v));
  return node;
};
const txt = value => el('p',value), link = (label,url) => el('a',label,{href:url});
function button(label,action) {
  const node=el('button',label,{type:'button'});
  node.addEventListener('click',async () => { try { await action(node); } catch(error) { announce(error.message || 'That didn’t work. Try again.'); } });
  return node;
}
function section(title,...children) {
  const node=el('section',null,{class:'switch-card'});
  if(title)node.append(el('h2',title));
  node.append(...children); return node;
}
function labelled(label, input) { const n=el('label',label);n.append(input);return n; }
function select(options,value) { const n=el('select'); for (const [id,title] of Object.entries(options)) n.append(el('option',title,{value:id})); n.value=value;return n; }
function focusFirst(){ content.querySelector('button, a[href], input, select, textarea')?.focus({preventScroll:true}); }
function go(next, focus = false){
  if (!Object.hasOwn(labels,next)) return;
  if(next!==route)active=null;
  route=next;
  for (const b of nav.querySelectorAll('[data-view]')){
    if(b.dataset.view===next)b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current');
  }
  void render(focus);
}
async function call(url,method='GET',body) {
  const response = await fetch(url,{credentials:'same-origin',cache:'no-store',method,
    ...(body!==undefined?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const data = await response.json().catch(()=>null);
  if(!response.ok || !data) throw Error(data?.error || 'MineCord could not complete that request.');
  return data;
}
function authenticate(){
  const userInput=el('input',null,{autocomplete:'username',maxlength:24,required:''});
  const password=el('input',null,{type:'password',autocomplete:'current-password',required:''});
  const form=el('form');const send=el('button','Sign in',{type:'submit'});
  form.append(labelled('MineCord username',userInput),labelled('Password',password),send);
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(send.disabled)return;send.disabled=true;
    try{user=await api.signIn(userInput.value,password.value);password.value='';await startAccount();}catch(error){announce(error.message);}finally{send.disabled=false;}
  });
  return section('Use your existing MineCord account',form,
    link('Sign in with Google',api.oauthUrl('google')),
    link('Sign in with Microsoft',api.oauthUrl('microsoft')),
    txt('Provider sign-in may return to the regular web app. Come back here after signing in to use the same session.'));
}
function discardSession(){
  generation++;resumeQueued=false;
  user=null;ready=null;active=null;histories.clear();drafts.clear();
  if(pendingSend)clearTimeout(pendingSend.timer);
  pendingSend=null;
  api.disconnect();
  updateReconnect();
}
function requestActiveHistory(){
  if(!active)return;
  try { api.history(active); } catch(error) { announce(error.message); }
}
function startAccount(){
  if(!user||signingOut)return;
  if(reconnecting){
    if(connectingGeneration!==generation)resumeQueued=true;
    return reconnecting;
  }
  const account = user.id, token = generation, previous = ready;
  const reconnectFocused = document.activeElement===reconnect;
  connectingGeneration=token;
  announce('Connecting to MineCord…');
  reconnecting=(async()=>{
    try{
      const verified=await api.me();
      if(token!==generation)return;
      if(!verified || verified.id!==account){
        discardSession();go('home',true);
        announce('Your MineCord session changed. Sign in again.');
        return;
      }
      const result=await api.connect(account);
      if(token!==generation)return;
      ready=result;connected=true;
      announce('Connected to MineCord.');
      // Keep the existing composer, draft and controller focus on resume.
      if(!previous || (!active&&['home','friends','chats','servers','inbox'].includes(route)))await render(reconnectFocused);
      else if(reconnectFocused && [reconnect,document.body].includes(document.activeElement))content.querySelector('textarea')?.focus();
      requestActiveHistory();
    }catch(error){
      if(token!==generation)return;
      if(error.status===401||error.status===403||error.code==='account_changed'){
        discardSession();go('home',true);
      }
      announce(error.message || 'Not connected. Try again.');
    }
  })().finally(()=>{
    reconnecting=null;
    updateReconnect();
    if(resumeQueued){resumeQueued=false;void startAccount();}
  });
  updateReconnect();
  return reconnecting;
}
function openConversation(target,title) {
  active={...target,title};void render(true);
  requestActiveHistory();
}
function renderMessages(){
  const list=$('switch-messages'); if(!list || !active)return;
  const entries=histories.get(key(active))||[];
  list.replaceChildren(...entries.slice(-200).map(item=>{
    const row=el('li');row.append(el('strong',name(item.from)||'MineCord'),el('p',safe(item.text)));return row;
  }));
  if(!entries.length)list.append(el('li','No messages to display yet.'));
  list.scrollTop=list.scrollHeight;
}
function messagePanel(){
  if(!active)return txt('Choose a conversation or text channel.');
  const target=active, k=key(target), list=el('ol',null,{id:'switch-messages',class:'switch-message-list','aria-label':'Conversation history'});
  const input=el('textarea',null,{rows:2,maxlength:2000,placeholder:'Write a message','aria-label':'Message'});
  const form=el('form'), send=el('button','Send',{type:'submit'});
  input.value=drafts.get(k)||'';
  input.addEventListener('input',()=>input.value?drafts.set(k,input.value):drafts.delete(k));
  form.append(input,button('On-screen keyboard',()=>fillFromKeyboard(input,'message',2000)),send);
  form.addEventListener('submit',event=>{
    event.preventDefault();const value=input.value.trim();if(!value)return;
    if(pendingSend){announce('Wait for the current message to finish.');return;}
    try{
      api.sendMessage(target,value); drafts.set(k,input.value);
      pendingSend={k,value,timer:setTimeout(()=>{pendingSend=null;announce('Delivery not confirmed. Check the conversation before sending again.');},8000)};
      announce('Sending…');
    }catch(error){announce(error.message);}
  });
  queueMicrotask(renderMessages);
  return section(target.title,list,form);
}
function applyHistory(k,items){
  const previous=histories.get(k)||[], combined=new Map([...rows(items),...previous].filter(x=>x?.id).map(x=>[x.id,x]));
  histories.set(k,[...combined.values()].sort((a,b)=>(a.at||0)-(b.at||0)).slice(-250));
  if(key(active)===k)renderMessages();
}
function incoming(k,item) {
  if(!item?.id)return;applyHistory(k,[item]);
  if(pendingSend?.k===k&&item.from===user?.username&&item.text===pendingSend.value){
    clearTimeout(pendingSend.timer);pendingSend=null;const field=$('switch-content').querySelector('textarea');
    if(drafts.get(k)?.trim()===item.text){drafts.delete(k);if(key(active)===k&&field?.value.trim()===item.text)field.value='';}
    announce('Message sent.');
  }
}
api.subscribe(event=>{
  if(event.type==='connection'){
    const wasConnected=connected;
    connected=event.state==='connected';
    updateReconnect();
    if(!connected&&pendingSend){clearTimeout(pendingSend.timer);pendingSend=null;}
    if(!connected&&wasConnected&&user)announce('Disconnected. Unsent drafts stay in this preview.');
    return;
  }
  if(event.type==='ready'){ready=event;if(event.me)user=event.me;return;}
  if(!ready)return;
  if(event.type==='history')applyHistory('channel:'+event.scope,event.messages);
  if(event.type==='dm_history'){
    const peer={kind:'dm',username:event.username};applyHistory(key(peer),event.messages);
    if(key(active)===key(peer))try{api.markRead(peer);}catch{}
  }
  if(event.type==='group_dm_history')applyHistory('group:'+event.group?.id,event.messages);
  if(event.type==='message')incoming('channel:'+event.scope,event.item);
  if(event.type==='dm'){
    const peer=event.message?.from===user?.username?event.message?.to:event.message?.from;
    if(!peer)return;incoming('dm:'+peer,event.message);
    ready.dmPeers=[...new Set([...rows(ready.dmPeers),peer])];
    if(Number.isSafeInteger(event.unread))ready.dmUnread={...ready.dmUnread,[peer]:event.unread};
    if(key(active)==='dm:'+peer)try{api.markRead(active);}catch{}
  }
  if(event.type==='dm_unread')ready.dmUnread={...ready.dmUnread,[event.username]:event.count};
  if(event.type==='group_dm_message'){
    incoming('group:'+event.groupId,event.message);
    if(Number.isSafeInteger(event.unread))ready.groupUnread={...ready.groupUnread,[event.groupId]:event.unread};
    if(key(active)==='group:'+event.groupId)try{api.markRead(active);}catch{}
  }
  if(event.type==='friend_request')ready.pendingFriendRequests=[...new Set([...rows(ready.pendingFriendRequests),event.from])];
  if(event.type==='friend_status'&&event.status==='accepted'){
    ready.friends=[...new Set([...rows(ready.friends),event.user])];
    ready.pendingFriendRequests=rows(ready.pendingFriendRequests).filter(n=>n!==event.user);
  }
  if(event.type==='friend_status')announce(event.status==='accepted'?'Friend added.':'Friend request: '+event.status);
  if(event.type==='presence_updated'&&event.user){user=event.user;announce('Status saved.');}
  if(event.type==='error'){
    if(pendingSend){clearTimeout(pendingSend.timer);pendingSend=null;}
    announce(safe(event.message)||'MineCord rejected that request.');
  }
  if(['friends','inbox'].includes(route)&&['friend_status','friend_request'].includes(event.type))void render();
});
function friendsView(){
  const input=el('input',null,{maxlength:24,placeholder:'Exact MineCord username','aria-label':'Friend username'});
  return section('Friends',...rows(ready?.friends).map(id=>button('Message '+name(id),()=>{go('chats');openConversation({kind:'dm',username:id},name(id));})),
    ...rows(ready?.pendingFriendRequests).map(id=>button('Accept request from '+name(id),()=>api.acceptFriend(id))),
    input,button('On-screen keyboard',()=>fillFromKeyboard(input,'username',24)),button('Send friend request',()=>api.requestFriend(input.value.trim())));
}
function chatsView(){
  const peers=[...new Set([...rows(ready?.friends),...rows(ready?.dmPeers)])];
  return [section('Direct messages',...peers.map(id=>button(name(id),()=>openConversation({kind:'dm',username:id},name(id)))),
    ...rows(ready?.groupDms).map(g=>button(g.name,()=>openConversation({kind:'group',groupId:g.id},g.name)))),
    messagePanel()];
}
function serversView(){
  const panels=rows(ready?.servers).map(s=>section(s.name,...rows(s.channels).filter(c=>c.type==='text').map(c=>button('# '+c.name,()=>openConversation({kind:'channel',serverId:s.id,channelId:c.id},s.name+' · #'+c.name)))));
  return [...(panels.length?panels:[txt('No joined servers yet.')]),messagePanel()];
}
async function profileView(){
  const [games,providers]=await Promise.all([call('/api/games/accounts'),call('/api/auth/links')]);
  const found=rows(providers.accounts);
  const providerHosts={google:'accounts.google.com',microsoft:'login.microsoftonline.com'};
  const linkProvider=provider=>button('Link '+provider,async()=>{
    const result=await call('/api/auth/links/'+provider+'/start','POST',{returnTo:'/app'});
    const url=new URL(result.authorizeUrl);
    if(url.protocol!=='https:'||url.hostname!==providerHosts[provider]||url.username||url.password||url.port)throw Error('MineCord could not verify the sign-in destination.');
    location.assign(url.href);
  });
  const accountLinks=section('Linked accounts',...rows(games.accounts).filter(x=>['java','bedrock'].includes(x.edition||x.platform)).map(x=>txt(x.username||x.gamertag||x.displayName||x.edition)),
    ...found.filter(x=>x?.provider).map(x=>txt(x.provider)),
    ...Object.keys(providerHosts).filter(k=>providers.providers?.[k]===true&&!found.some(x=>x.provider===k)).map(linkProvider),
    ...(providers.providers?.microsoft===true?[link('Link Minecraft Java','/auth/minecraft/link?returnTo=%2Fapp'),link('Link Minecraft Bedrock','/auth/bedrock/link?returnTo=%2Fapp')]:[]),
    txt('Provider verification may return to the regular web app. Return here after verification. No provider tokens are stored by this prototype.'));
  return [section(user.displayName||user.username,txt('@'+user.username),txt(user.title?.name||safe(user.title)||'MineCord member'),
    button('Sign out',async()=>{
      if(signingOut)return;
      signingOut=true;generation++;
      try { await api.signOut(); }
      finally { signingOut=false;discardSession();go('home',true); }
    })),accountLinks];
}
async function inboxView(){
  const data=await call('/api/calls/missed');
  const notices=[
    ...Object.entries(ready?.dmUnread||{}).filter(([,n])=>n>0).map(([id,n])=>button(n+' unread from '+name(id),()=>{go('chats');openConversation({kind:'dm',username:id},name(id));})),
    ...rows(ready?.groupDms).filter(x=>ready?.groupUnread?.[x.id]>0).map(x=>button(ready.groupUnread[x.id]+' unread · '+x.name,()=>{go('chats');openConversation({kind:'group',groupId:x.id},x.name);})),
    ...rows(ready?.pendingInvites).map(x=>txt('Server invite: '+x.serverName)),
    ...rows(ready?.pendingFriendRequests).map(id=>button('Friend request from '+name(id),()=>api.acceptFriend(id))),
    ...rows(data.calls).map(x=>txt('Missed call'+(x.from?' from '+name(x.from):'')))
  ];
  return section('In-app notifications',...(notices.length?notices:[txt('You’re caught up.')]),txt('No background push is enabled in this prototype.'));
}
async function activityView(){
  const data=await call('/api/activity/settings'), permitted=el('input',null,{type:'checkbox'});permitted.checked=data.enabled===true;
  permitted.addEventListener('change',async ()=>{try{await call('/api/activity/settings','POST',{enabled:permitted.checked});announce('Rich Presence preference saved.');}catch(e){permitted.checked=!permitted.checked;announce(e.message);}});
  const choices={online:'Online',away:'Away',dnd:'Do not disturb',offline:'Offline'}, state=select(choices,user.presenceStatus||'online');
  const manual=label=>button('Share '+label,async()=>{await call('/api/activity/manual','POST',{platform:label==='Switch 2'?'switch2':'switch'});announce('Shared as manual activity.');});
  return section('Status and manual activity',labelled('Account status',state),button('Save status',()=>api.setPresence(state.value)),
    labelled('Let friends see my game activity',permitted),manual('Switch'),manual('Switch 2'),
    button('Clear manual activity',async()=>{await call('/api/activity/manual','POST',{platform:null});announce('Manual activity cleared.');}),txt('This never detects what is running on your console.'));
}
async function shopView(inventoryOnly){
  const data=await call('/api/shop');
  const list=inventoryOnly?rows(data.inventory).filter(x=>x.item).map(x=>section(x.item.name,
    txt(x.equipped?'Equipped':'Owned'),...(x.item.slot?[button(x.equipped?'Unequip':'Equip',async()=>{await call('/api/shop/equip','POST',{itemId:x.item.id,equipped:!x.equipped});announce('Inventory updated.');await render(true);})]:[]))):
    rows(data.catalog).map(x=>section(x.name,txt(safe(x.description)),txt(x.price.toLocaleString()+' MineCreds'),...(data.canPurchase&&!rows(data.inventory).some(i=>i.itemId===x.id)?[button(x.freeClaim?'Claim free item':'Review purchase',()=>confirmPurchase(x))]:[])));
  return [txt(data.unlimitedCredits?'Unlimited MineCreds':(data.balance||0).toLocaleString()+' MineCreds'),...(list.length?list:[txt('No items yet.')])];
}
function confirmPurchase(item){
  const dialog=el('dialog',null,{'aria-label':'Confirm virtual purchase'});
  const done=()=>dialog.remove();dialog.addEventListener('close',done,{once:true});
  dialog.append(el('h2',item.name),txt('Use '+item.price.toLocaleString()+' MineCreds? No real money.'),
    button('Cancel',()=>dialog.close()),button('Confirm',async(btn)=>{if(btn.disabled)return;btn.disabled=true;
      try{await call('/api/shop/purchase','POST',{itemId:item.id,idempotencyKey:crypto.randomUUID(),freeClaim:item.freeClaim===true});dialog.close();announce('Item added to inventory.');await render(true);}finally{btn.disabled=false;}
    }));root.append(dialog);dialog.showModal();dialog.querySelector('button').focus();
}
async function petsView(){
  const data=await call('/api/companion/preferences');
  const p={name:'Sprout',skin:'slime',styleAccessory:'none',toy:'ball',animation:'idle',animationsEnabled:true,ambientEnabled:true,...data.preferences};
  const animationNames={idle:'Idle',walking:'Walking',running:'Running',sitting:'Sitting',sleeping:'Sleeping',jumping:'Jumping'};
  const art=el('div',null,{class:'switch-pet-art'}), show=el('input',null,{type:'checkbox'});show.checked=p.enabled===true;
  const low=el('input',null,{type:'checkbox'});low.checked=p.animationsEnabled===false;
  const petName=el('input',null,{maxlength:24,value:p.name,required:''});
  const skin=select(Object.fromEntries(Object.entries(skins).map(([id,s])=>[id,s.label])),p.skin);
  const accessory=select({none:'None',bandana:'Bandana',flower:'Flower'},p.styleAccessory);
  const toy=select({ball:'Ball',feather:'Feather',treat:'Treat'},p.toy);
  const animation=select(animationNames,Object.hasOwn(animationNames,p.animation)?p.animation:'idle');
  function animate(kind=animation.value){
    art.hidden=!show.checked;art.dataset.motion=low.checked?'idle':kind;
    art.innerHTML=petSvg(skin.value,kind==='sleeping',accessory.value,data.cosmetics?.accessory||null);
  }
  for(const control of [skin,accessory,animation,show,low])control.addEventListener('change',()=>animate());
  animate();
  return section('Companion Pets',art,labelled('Show in-app companion',show),labelled('Pet name',petName),labelled('Appearance',skin),labelled('Accessory',accessory),
    labelled('Animation',animation),labelled('Toy',toy),labelled('Low-resource mode',low),
    button('Play with toy',()=>{if(!show.checked){announce('Turn on your companion first.');return;}animate('jumping');announce('Playing with '+toy.options[toy.selectedIndex].text+'.');}),
    button('Save companion',async()=>{if(!petName.value.trim())throw Error('Give your companion a name.');await call('/api/companion/preferences','PATCH',
      {enabled:show.checked,name:petName.value.trim(),skin:skin.value,styleAccessory:accessory.value,toy:toy.value,animation:animation.value,resting:animation.value==='sleeping',animationsEnabled:!low.checked,ambientEnabled:!low.checked});announce('Companion preferences synced.');}));
}
function gamesView(){
  const grid=el('div',null,{class:'switch-grid','aria-label':'Tic-tac-toe board'}), description=txt('X to play'), board=Array(9).fill('');let turn='X',over=false;
  const triples=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
  const buttons=board.map((_,i)=>button('Empty square '+(i+1),node=>{if(over||board[i])return;board[i]=turn;node.textContent=turn;node.setAttribute('aria-label','Square '+(i+1)+': '+turn);
    if(triples.some(t=>t.every(n=>board[n]===turn))){over=true;description.textContent=turn+' wins!';}
    else if(board.every(Boolean)){over=true;description.textContent='Draw.';}else{turn=turn==='X'?'O':'X';description.textContent=turn+' to play';}}));
  grid.append(...buttons);
  return section('Tic-tac-toe',txt('Local two-player, pass the controller.'),description,grid,button('New game',()=>render(true)),
    txt('Networked MineCord mini-games are not yet enabled in this prototype.'));
}
async function render(focus=false){
  const check=++revision, current=route;
  const heading=el('h1',labels[current]); content.replaceChildren(heading);
  try{
    let result;
    if(!user && !['home','games'].includes(current))result=authenticate();
    else switch(current){
      case 'home': result=user?section('The couch-friendly MineCord',txt('Same MineCord account. Larger controls for handheld and TV.'),button('Open messages',()=>go('chats',true))):authenticate();break;
      case 'friends': result=friendsView();break;
      case 'chats': result=chatsView();break;
      case 'servers': result=serversView();break;
      case 'profile': result=await profileView();break;
      case 'inbox': result=await inboxView();break;
      case 'pets': result=await petsView();break;
      case 'shop': result=await shopView(false);break;
      case 'inventory': result=await shopView(true);break;
      case 'games': result=gamesView();break;
      case 'activity': result=await activityView();break;
    }
    if(check!==revision)return;content.append(...(Array.isArray(result)?result:[result]));if(focus)focusFirst();
  }catch(error){if(check===revision){content.append(txt(error.message),button('Try again',()=>render(true)));announce(error.message);}}
}
const layout=$('switch-layout');
const applyLayout = mode=>{root.dataset.layout=mode;document.documentElement.dataset.layout=mode; (layout.querySelector('span')||layout).textContent=mode==='tv'?'Use handheld layout':'Use docked layout';};
try{mono=localStorage.getItem('minecord.switch.layout.v1');}catch{}
applyLayout(mono==='tv'?'tv':'handheld');
layout.addEventListener('click',()=>{const next=root.dataset.layout==='tv'?'handheld':'tv';applyLayout(next);try{localStorage.setItem('minecord.switch.layout.v1',next);}catch{}});
nav.addEventListener('click',event=>{const b=event.target.closest('[data-view]');if(b)go(b.dataset.view,true);});
const controller=createControllerNavigation({root,onBack(){const d=root.querySelector('dialog[open]');if(d){d.close();return;}if(active){active=null;void render(true);}else if(route!=='home'){go('home',true);}else nav.querySelector('[data-view="home"]')?.focus();}});
controller.start();
const textInput=createTextInput({browserPrompt: ({label,initialValue,maxLength,purpose})=>new Promise(resolve=>{
  const dialog=el('dialog',null,{'aria-label':label||'On-screen keyboard'}), text=el('textarea',null,{'aria-label':label||'Text',rows:2,maxlength:maxLength}), keys=el('div',null,{class:'switch-keyboard-grid'});
  text.value=initialValue;let result=null;
  const append=value=>{const at=text.selectionStart??text.value.length, end=text.selectionEnd??at; const next=text.value.slice(0,at)+value+text.value.slice(end);if(next.length<=maxLength){text.value=next;text.setSelectionRange(at+value.length,at+value.length);}};
  let upper=false;const letterKeys=[];
  for(const char of 'abcdefghijklmnopqrstuvwxyz0123456789-_'.split('')){const b=button(char,()=>append(upper?char.toUpperCase():char));keys.append(b);if(/[a-z]/.test(char))letterKeys.push([b,char]);}
  keys.append(button('Shift',b=>{upper=!upper;b.setAttribute('aria-pressed',String(upper));for(const [node,c] of letterKeys)node.textContent=upper?c.toUpperCase():c;}));
  if(purpose!=='username')keys.append(button('Space',()=>append(' ')),...['.','?',',','!'].map(char=>button(char,()=>append(char))));
  keys.append(button('Backspace',()=>{
    const a=text.selectionStart??text.value.length,end=text.selectionEnd??a, from=a===end?Math.max(0,a-1):a;
    text.value=text.value.slice(0,from)+text.value.slice(end);text.setSelectionRange(from,from);
  }));
  dialog.append(el('h2',label||'On-screen keyboard'),text,keys,button('Cancel',()=>dialog.close()),
    button('Done',()=>{result=text.value;dialog.close();}));
  dialog.addEventListener('close',()=>{dialog.remove();resolve(result);},{once:true});
  root.append(dialog);dialog.showModal();keys.querySelector('button').focus();
})});
async function fillFromKeyboard(field,purpose,maxLength){
  const value=await textInput.request({purpose,initialValue:field.value,maxLength});
  if(value!==null&&field.isConnected){field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));field.focus();}
}
reconnect.addEventListener('click',()=>void startAccount());
wireSwitchResume({view:window,document,controller,resume:startAccount,canResume:()=>Boolean(user&&!connected&&!signingOut),
  suspend(){generation++;resumeQueued=false;api.disconnect();}
});
(async()=>{try{user=await api.me();if(user)await startAccount();else{announce('Sign in to sync with MineCord, or try a local game.');await render();}}catch(error){announce(error.message);await render();}})();
