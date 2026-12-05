'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const get=path=>fs.readFileSync('public/switch/'+path,'utf8');
test('console preview is standalone and keeps MineCord branding',()=>{
  const html=get('index.html'), app=get('app.js');
  assert.match(html,/\/icons\/minecord-icon\.svg/);
  assert.match(html,/type="module" src="\/switch\/app\.js"/);
  for(const route of ['home','friends','chats','servers','profile','inbox','pets','shop','inventory','games','activity'])assert.match(html,new RegExp('data-view="'+route+'"'));
  assert.doesNotMatch(html+app,/eaglercraft|localStorage.+password|sessionStorage.+password/i);
  assert.match(app,/createControllerNavigation/);
  assert.match(app,/createTextInput/);
  assert.match(app,/\/api\/companion\/preferences/);
});
test('shared original pet palettes include species and prevent markup injection',async()=>{
  const {petSvg,skins}=await import('../public/switch/pet-art.mjs');
  for(const k of ['misty','cat','dog','fox','wolf','rabbit'])assert.ok(skins[k]);
  assert.match(petSvg('misty',true,'bandana','pet-accessory-crown'),/tabby.+bandana.+crown/);
  assert.doesNotMatch(petSvg('<script>',false,'<script>','<script>'),/<script>/);
});
