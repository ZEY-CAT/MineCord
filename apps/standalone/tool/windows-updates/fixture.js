'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');

const name = 'MineCord.Standalone.UpdateFixture';
const publisher = 'CN=MineCord Standalone Update Fixture';
const executable = 'minecord_standalone.exe';
const architecture = 'x64';
const baseVersion = '90.0.0.0';
const nextVersion = '90.0.1.0';
const origin = 'https://localhost:48661';
const maxBytes = 512 * 1024 * 1024;

function versionTuple(value) {
  assert(typeof value === 'string' && /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){3}$/.test(value), 'Expected a four-part canonical package version.');
  const tuple = value.split('.').map(Number);
  assert(tuple[0] > 0 && tuple.every(part => part <= 65535), 'Package version component out of range.');
  return tuple;
}

function isNewer(candidate, current) {
  const left = versionTuple(candidate);
  const right = versionTuple(current);
  const different = left.findIndex((part, i) => part !== right[i]);
  return different >= 0 && left[different] > right[different];
}

function generateManifest(version) {
  assert([baseVersion, nextVersion].includes(version), 'Only disposable fixture versions are supported.');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
 xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
 xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
 IgnorableNamespaces="uap rescap">
  <Identity Name="${name}" Publisher="${publisher}" Version="${version}" ProcessorArchitecture="${architecture}"/>
  <Properties>
    <DisplayName>MineCord Standalone Update Fixture</DisplayName>
    <PublisherDisplayName>Disposable CI Fixture</PublisherDisplayName>
    <Logo>FixtureAssets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0"/>
  </Dependencies>
  <Resources><Resource Language="en-us"/></Resources>
  <Applications>
    <Application Id="MineCordFixture" Executable="${executable}" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="MineCord Standalone Update Fixture" Description="Disposable CI fixture"
       Square44x44Logo="FixtureAssets\\Square44x44Logo.png" Square150x150Logo="FixtureAssets\\Square150x150Logo.png" BackgroundColor="transparent"/>
    </Application>
  </Applications>
  <Capabilities><rescap:Capability Name="runFullTrust"/></Capabilities>
</Package>
`;
}

function feedForPackage(packagePath) {
  const stat = fs.statSync(packagePath);
  assert(stat.isFile() && stat.size > 4 && stat.size <= maxBytes, 'Invalid fixture package size.');
  const bytes = fs.readFileSync(packagePath);
  assert(bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])), 'Expected a packaged MSIX file.');
  return {
    name, publisher, version: nextVersion, architecture, url: origin + '/next.msix',
    bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  };
}

function validateFeed(feed, approvedVersion = nextVersion) {
  assert(feed && Object.getPrototypeOf(feed) === Object.prototype && Object.keys(feed).length === 7, 'Malformed update descriptor.');
  assert(feed.name === name && feed.publisher === publisher && feed.architecture === architecture, 'Package identity differs from this fixture.');
  assert(isNewer(feed.version, baseVersion) && feed.version === approvedVersion && approvedVersion === nextVersion,
    'The offered version is not the exact approved upgrade.');
  assert(feed.url === origin + '/next.msix', 'Only this authenticated loopback package address is allowed.');
  assert(Number.isSafeInteger(feed.bytes) && feed.bytes > 4 && feed.bytes <= maxBytes, 'Invalid package size.');
  assert(typeof feed.sha256 === 'string' && /^[a-f0-9]{64}$/.test(feed.sha256), 'Invalid SHA-256.');
  return feed;
}

function verifyDownload(feed, packagePath) {
  validateFeed(feed);
  const actual = feedForPackage(packagePath);
  assert.equal(actual.bytes, feed.bytes, 'Downloaded size differs.');
  assert.equal(actual.sha256, feed.sha256, 'Downloaded hash differs.');
}

function serve(pfx, pkg) {
  const feed = JSON.stringify(feedForPackage(pkg));
  return https.createServer({ pfx: fs.readFileSync(pfx), passphrase: process.env.MINECORD_MSIX_TLS_PASSWORD },
    (req, res) => {
      if (req.method === 'GET' && req.url === '/latest.json') {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(feed);
      } else if (req.method === 'GET' && req.url === '/next.msix') {
        res.writeHead(200, { 'content-type': 'application/msix', 'content-length': fs.statSync(pkg).size });
        fs.createReadStream(pkg).on('error', () => res.destroy()).pipe(res);
      } else res.writeHead(404).end();
    }).listen(48661, '127.0.0.1');
}

if (require.main === module) {
  const [action, ...args] = process.argv.slice(2);
  if (action === 'manifest') process.stdout.write(generateManifest(args[0]));
  else {
    assert(process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true' &&
      process.env.RUNNER_ENVIRONMENT === 'github-hosted' && process.env.RUNNER_OS === 'Windows',
    'Feed operations require a disposable GitHub-hosted Windows runner.');
    for (const filename of args) {
      const root = fs.realpathSync(process.env.RUNNER_TEMP);
      const relative = path.relative(root, fs.realpathSync(filename));
      assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative),
        'Fixture inputs must stay inside runner temp.');
    }
    if (action === 'serve') serve(...args);
    else if (action === 'validate') validateFeed(JSON.parse(fs.readFileSync(args[0], 'utf8').replace(/^\uFEFF/, '')));
    else if (action === 'verify') verifyDownload(JSON.parse(fs.readFileSync(args[0], 'utf8').replace(/^\uFEFF/, '')), args[1]);
    else throw new Error('Expected manifest, serve, validate, or verify.');
  }
}

module.exports = { name, publisher, baseVersion, nextVersion, origin, generateManifest, versionTuple, isNewer, feedForPackage, validateFeed, verifyDownload };
