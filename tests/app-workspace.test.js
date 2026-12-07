'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {readFileSync}=require('node:fs');
const {appearanceValue,selectedAppearance}=require('../public/app-workspace.js');
const html=readFileSync(require.resolve('../public/index.html'),'utf8');
test('appearance supports dark, light and device preferences with a dark application default',()=>{
  assert.equal(appearanceValue(null),'dark');
  assert.equal(appearanceValue('unknown'),'dark');
  assert.equal(selectedAppearance('system',true),'light');
  assert.equal(selectedAppearance('system',false),'dark');
  assert.equal(selectedAppearance('light',false),'light');
});
test('desktop and mobile controls reuse call state and preserve game navigation',()=>{
  assert.equal((html.match(/data-mc-audio="mic"/g)||[]).length,2);
  assert.equal((html.match(/data-mc-audio="headphones"/g)||[]).length,2);
  assert.match(html,/aria-controls="mcMembersPanel"/);
  assert.equal((html.match(/class="navItem mcGamesLink"/g)||[]).length,2);
  assert.match(html,/minecord-icon\.svg\?v=white-cube-v1/);
});

test('header Nitro action opens only the Nitro listing and cannot confirm a purchase',()=>{
  const features=readFileSync(require.resolve('../public/features.js'),'utf8');
  assert.match(html,/<div class="topTools"><button type="button" id="nitroTopBtn" aria-label="MineCord Nitro"[^>]*aria-controls="shopModal"/);
  assert.match(features,/\$\('nitroTopBtn'\)\.onclick = \(\) => openShop\('nitro', \$\('nitroTopBtn'\)\)/);
  assert.match(features,/data\.catalog\.filter\(item => nitroOnly \? isNitro\(item\)/);
  assert.match(features,/if \(purchase\) preparePurchase\(purchase\.dataset\.buy\)/);
  assert.match(features,/\$\('confirmPurchase'\)\.onclick = confirmPurchase/);
});

test('desktop and drawer cube buttons return to chat without changing the page or LIVE',()=>{
  const {runInNewContext}=require('node:vm');
  const buttons=[...html.matchAll(/<button[^>]*class="serverIcon mcChatHome"[^>]*onclick="([^"]+)"[^>]*>/g)];
  assert.equal(buttons.length,2);
  assert.ok(buttons.every(([tag])=>tag.includes('type="button"')&&!tag.includes('href')));
  assert.doesNotMatch(html,/class="serverIcon" href="\/" aria-label="MineCord homepage"/);
  assert.match(html,/id="railLiveBtn"[^>]*onclick="showHome\(true\)"/);
  assert.match(html,/id="drawerHomeNav"[^>]*onclick="showHome\(true\)"/);
  const handler=html.match(/function returnToMineCordChat\(fromDrawer\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(handler);
  const calls=[];
  const ctx={
    setAppPane:pane=>calls.push(pane),
    closeDrawer:side=>calls.push('close:'+side),
    $:id=>({focus:()=>calls.push('focus:'+id)})
  };
  for (const [index,[,click]] of buttons.entries()) {
    calls.length=0;
    runInNewContext(handler+'\n'+click,ctx);
    assert.deepEqual(calls,['chat','close:side','close:right',...(index===1?['focus:sideDrawerBtn']:[])]);
  }
});
