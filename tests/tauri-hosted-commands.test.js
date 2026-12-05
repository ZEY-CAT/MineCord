const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const read=name=>readFileSync(join(__dirname,'../src-tauri',name),'utf8');
const json=name=>JSON.parse(read(name));

test('the hosted app declares every native command and explicitly grants only the required commands',()=>{
 const declared=[...read('build.rs').matchAll(/"([a-z]+_[a-z_]+)"/g)].map(m=>m[1]);
 assert.ok(read('build.rs').includes('AppManifest::new().commands'));
 const desktop=json('capabilities/hosted-desktop-actions.json');
 const activity=json('capabilities/hosted-windows-activity.json');
 const capabilities=json('tauri.conf.json').app.security.capabilities;
 for(const capability of [desktop,activity]) {
   assert.ok(capabilities.includes(capability.identifier));
   assert.deepEqual(capability.windows,['main']);
   assert.equal(capability.local,false);
   assert.deepEqual(capability.remote.urls,['https://minecord-8vg2.onrender.com/app']);
   const scope=new URLPattern(capability.remote.urls[0]);
   assert.equal(scope.test('https://minecord-8vg2.onrender.com/app?oauth=success'),true);
   assert.equal(scope.test('https://minecord-8vg2.onrender.com/companion.html'),false);
   assert.equal(scope.test('https://minecord-8vg2.onrender.com/app-other'),false);
   assert.equal(scope.test('https://untrusted.example/app'),false);
 }
 assert.deepEqual(desktop.platforms,['windows','macOS','linux']);
 assert.deepEqual(activity.platforms,['windows']);
 assert.deepEqual(declared.map(cmd=>'allow-'+cmd.replaceAll('_','-')).sort(),[...desktop.permissions,...activity.permissions].sort());
 assert.ok(desktop.permissions.includes('allow-set-companion-overlay'));
});
