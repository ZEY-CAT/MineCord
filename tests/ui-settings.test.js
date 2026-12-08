const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

test('settings modal can be closed with Escape', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /event\.key === 'Escape'/);
  assert.match(html, /show\('settingsModal', false\)/);
});

test('shared responsive MineCord theme loads with reduced-motion and touch adaptations', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const theme = readFileSync(path.join(__dirname, '..', 'public', 'app-theme.css'), 'utf8');
  assert.match(html, /href="\/app-theme\.css"/);
  assert.match(theme, /--canvas:\s*#101812/);
  assert.match(theme, /@media\s*\(max-width:\s*768px\)/);
  assert.match(theme, /@media\s*\(hover:\s*none\)/);
  assert.match(theme, /prefers-reduced-motion:\s*reduce/);
});

test('settings modal has category navigation', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /id="settingsCategory"/);
  assert.match(html, /id="settingsPanelAccount"/);
  assert.match(html, /id="settingsPanelMinecraft"/);
  assert.match(html, /<option value="account">Account<\/option>/);
  assert.match(html, /<option value="minecraft">Minecraft<\/option>/);
});

test('settings modal has activity panel', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /id="settingsPanelActivity"/);
  assert.match(html, /<option value="activity">Activity<\/option>/);
});

test('settings modal has search input', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /id="settingsSearch"/);
  assert.match(html, /oninput=/);
});

test('settings modal has polished card styling', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /box-shadow:0 12px 32px/);
});

test('app uses gaming gradient background', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /linear-gradient\(135deg,#1e1f22 0%,#2b2d31 100%\)/);
});

test('gamer ui toggle exists and persists', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /id="gamerUiToggle"/);
  assert.match(html, /localStorage\.setItem\('gamerUi'/);
});

test('gamer accent does not interrupt first login', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /localStorage\.getItem\('gamerUi'\)==='true'/);
  assert.doesNotMatch(html, /showConfirm\('Enable Gamer UI\?/);
});









test('minecraft linking result switches to minecraft category', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /settingsCategory\.value = 'minecraft'/);
});



test('eaglercraft extension download link exists', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /href="\/eaglercraft-extension\.zip"/);
});



test('settings category persists to localStorage', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /localStorage\.setItem\('settingsCategory',v\)/);
  assert.match(html, /localStorage\.getItem\('settingsCategory'\)/);
});

test('account settings expose an accessible password-change form without storing credentials in the browser', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const client = readFileSync(path.join(__dirname, '..', 'public', 'password-settings.js'), 'utf8');
  const server = readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');
  assert.match(html, /id="passwordChangeForm"/);
  assert.match(html, /autocomplete="current-password"/);
  assert.match(html, /autocomplete="new-password"/);
  assert.match(client, /newPassword !== confirmPassword/);
  assert.match(client, /fetch\('\/api\/auth\/password\/change'/);
  assert.doesNotMatch(client, /localStorage|sessionStorage/);
  assert.match(server, /if\(!validPassword\(currentPassword,q\.minecordUser\)\)/);
  assert.match(server, /localUser\(q\.minecordUser\.username,newPassword\)/);
  assert.match(server, /invalidateOtherSessions:\[\{userId:q\.minecordUser\.id,keepTokenHash\}\]/);
});









test('required rules modal is loaded for every edition and has no skip action', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const dialog = html.match(/<dialog id="onboardingModal"[\s\S]*?<\/dialog>/)?.[0];
  assert.ok(dialog);
  assert.match(dialog, /<label for="onboardingUsername">Username<\/label>/);
  assert.match(dialog, /id="onboardingUsername"[^>]*\brequired\b/);
  assert.doesNotMatch(dialog, /Display name/i);
  assert.match(dialog, /id="onboardingGuidelines"[^>]*\brequired\b/);
  assert.match(dialog, /Agree and continue/);
  assert.match(dialog, /Sign out/);
  assert.doesNotMatch(dialog, /Not now/i);
  assert.match(html, /<script src="\/onboarding\.js"><\/script>/);
  const script = readFileSync(path.join(__dirname, '..', 'public', 'onboarding.js'), 'utf8');
  assert.match(script, /addEventListener\('cancel', event => event\.preventDefault\(\)\)/);
  assert.doesNotMatch(script, /isLite/);
  assert.match(script, /username: username\.value\.trim\(\)/);
  assert.match(script, /result\.code === 'onboarding_complete'/);
});

test('Settings has an accessible category rail, bounded content, and compact phone layout', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const theme = readFileSync(path.join(__dirname, '..', 'public', 'app-theme.css'), 'utf8');
  assert.match(html, /class="card settingsWindow" role="dialog" aria-modal="true" aria-labelledby="settingsTitle"/);
  assert.match(html, /aria-label="Close Settings"/);
  assert.match(html, /class="settingsNavigation" aria-label="Settings navigation"/);
  for (const [key, panel] of [['account', 'Account'], ['minecraft', 'Minecraft'], ['activity', 'Activity']]) {
    assert.match(html, new RegExp(`data-settings-category="${key}" aria-controls="settingsPanel${panel}" aria-pressed=`));
  }
  assert.match(readFileSync(path.join(__dirname, '..', 'public', 'features.js'), 'utf8'), /const settingsCard = \$\('settingsPanelAccount'\)/);
  assert.match(readFileSync(path.join(__dirname, '..', 'public', 'trusted-contacts.js'), 'utf8'), /const card = document.getElementById\('settingsPanelAccount'\)/);
  assert.match(theme, /#settingsModal\s*\{[^}]*align-items:\s*flex-start/);
  assert.match(theme, /\.settingsLayout\s*\{[^}]*grid-template-columns:\s*188px minmax\(0, 1fr\)/);
  assert.match(theme, /\.settingsNavigation, \.settingsContent\s*\{[^}]*overflow:\s*auto/);
  assert.match(theme, /@media \(max-width: 720px\)[\s\S]*\.settingsCategories\s*\{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
});

test('onboarding explains call devices without requesting permissions or bypassing guidelines', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const script = readFileSync(path.join(__dirname, '..', 'public', 'onboarding.js'), 'utf8');
  const dialog = html.match(/<dialog id="onboardingModal"[\s\S]*?<\/dialog>/)?.[0];
  assert.match(dialog, /Voice and video calls/);
  assert.match(dialog, /allow microphone access/);
  assert.match(dialog, /camera is only needed for video/);
  assert.match(dialog, /id="onboardingGuidelines"[^>]*\brequired\b/);
  assert.doesNotMatch(dialog + script, /getUserMedia|navigator\.permissions|not now/i);
});

test('settings-only requests wait for the authenticated Settings dialog to open', () => {
  const html = readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const gameSettings = html.split('// ===== Settings: game accounts, saved servers, and linked sign-in providers =====')[1].split('</script>')[0];
  assert.doesNotMatch(gameSettings, /setTimeout\(loadGameSettings|api\('\/api\/auth\/links'/);
  assert.match(gameSettings, /if \(!accountId\) return/);
  assert.match(gameSettings, /Promise\.all\(\[\s*api\('\/api\/games\/accounts'\),\s*api\('\/api\/games\/servers'\),\s*window\.MineCordEaglerPlatform\?\.allowsControls \? api\('\/api\/games\/eaglercraft\/links'\) : Promise\.resolve\(\{ links: \[\] \}\)/);
  assert.match(gameSettings, /settingsModal\.classList\.contains\('hidden'\) \|\| !accountId/);
  assert.match(gameSettings, /new MutationObserver\(loadSettingsWhenOpen\)/);
});
