'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { versionTuple, isNewer } = require('./fixture');

const name = 'ZEYCAT.MineCord.Standalone';
const architecture = 'x64';
const appInstallerAsset = 'MineCord-Standalone-Windows-x64.appinstaller';
const releases = 'https://github.com/ZEY-CAT/MineCord/releases';
const appInstallerUrl = releases + '/latest/download/' + appInstallerAsset;
const planAsset = 'MineCord-Standalone-Windows-x64-update-identity.json';

const escape = value => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

function parseRelease(version, pubspec) {
  assert(typeof version === 'string' && /^[1-9]\d{0,4}\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/.test(version),
    'A stable standalone release version of 1.0.0 or greater is required. Preview, build suffix, and channel versions are not released.');
  const packageVersion = version + '.0';
  versionTuple(packageVersion);
  assert(typeof pubspec === 'string', 'Standalone pubspec is required.');
  const matches = [...pubspec.matchAll(/^version:[ \t]*([^\s#]+)[ \t]*(?:#[^\r\n]*)?\r?$/gm)];
  assert(matches.length === 1 && matches[0][1].split('+')[0] === version &&
    new RegExp('^' + version.replaceAll('.', '\\.') + '(?:\\+[1-9][0-9]*)?$').test(matches[0][1]),
    'Release version must match the exact built standalone pubspec version.');
  return packageVersion;
}

function validatePublisher(publisher) {
  assert(typeof publisher === 'string' && publisher.length <= 512 && publisher === publisher.trim() &&
    /^(?:CN|O|OU|L|S|ST|C|SERIALNUMBER|OID\.[\d.]+)=\S/i.test(publisher) &&
    !/[\x00-\x1f\x7f]/.test(publisher) && !/fixture|test signing|self.signed|microsoft store/i.test(publisher),
    'Provide the exact established production signing certificate subject, not a fixture or placeholder.');
  return publisher;
}

function packageAssetFor(version) {
  versionTuple(version + '.0');
  return 'MineCord-Standalone-Windows-x64-' + version + '.msix';
}

function verifyPrevious(previous, publisher, packageVersion) {
  assert(previous && Object.getPrototypeOf(previous) === Object.prototype &&
    previous.schema === 1 && previous.name === name && previous.architecture === architecture &&
    previous.publisher === publisher && previous.appInstallerUrl === appInstallerUrl,
  'Previous release identity, publisher, architecture and canonical feed must match.');
  assert(typeof previous.releaseVersion === 'string' && previous.packageVersion === previous.releaseVersion + '.0' &&
    previous.packageUrl === releases + '/download/v' + previous.releaseVersion + '/' + packageAssetFor(previous.releaseVersion),
    'Previous Windows package version or asset route is inconsistent.');
  assert(isNewer(packageVersion, previous.packageVersion), 'The release must strictly increase the installed Windows package version.');
}

// This renders release payloads only. It neither signs nor publishes anything.
function makeReleaseAssets({ version, pubspec, publisher, previous, firstRelease = false }) {
  const packageVersion = parseRelease(version, pubspec);
  validatePublisher(publisher);
  assert(typeof firstRelease === 'boolean', 'First release mode must be explicit.');
  if (firstRelease) assert(previous === undefined, 'A first release must not supply a previous release identity.');
  else verifyPrevious(previous, publisher, packageVersion);
  const safePublisher = escape(publisher);
  const packageAsset = packageAssetFor(version);
  const packageUrl = releases + '/download/v' + version + '/' + packageAsset;
  const plan = { schema: 1, name, publisher, architecture, releaseVersion: version, packageVersion, packageUrl, appInstallerUrl };
  const packageManifest = `<?xml version="1.0" encoding="UTF-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">
  <Identity Name="${name}" Publisher="${safePublisher}" Version="${packageVersion}" ProcessorArchitecture="${architecture}"/>
  <Properties>
    <DisplayName>MineCord</DisplayName>
    <PublisherDisplayName>ZEY-CAT</PublisherDisplayName>
    <Logo>MineCordPackageAssets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0"/>
  </Dependencies>
  <Resources><Resource Language="en-us"/></Resources>
  <Applications>
    <Application Id="MineCord" Executable="minecord_standalone.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="MineCord" Description="MineCord standalone"
        Square44x44Logo="MineCordPackageAssets\\Square44x44Logo.png" Square150x150Logo="MineCordPackageAssets\\Square150x150Logo.png"
        BackgroundColor="transparent"/>
    </Application>
  </Applications>
  <Capabilities><rescap:Capability Name="runFullTrust"/><DeviceCapability Name="microphone"/><DeviceCapability Name="webcam"/></Capabilities>
</Package>
`;
  const appInstaller = `<?xml version="1.0" encoding="UTF-8"?>
<AppInstaller xmlns="http://schemas.microsoft.com/appx/appinstaller/2021" Uri="${appInstallerUrl}" Version="${packageVersion}">
  <MainPackage Name="${name}" Publisher="${safePublisher}" Version="${packageVersion}"
    ProcessorArchitecture="${architecture}" Uri="${packageUrl}"/>
  <UpdateSettings>
    <OnLaunch HoursBetweenUpdateChecks="0" ShowPrompt="false" UpdateBlocksActivation="false"/>
  </UpdateSettings>
</AppInstaller>
`;
  return { plan, packageManifest, appInstaller, packageAsset, appInstallerAsset, planAsset };
}

// Check that staged App Installer bytes still describe the exact approved
// version and canonical update channel. Package publisher trust is checked
// separately by SignTool and the independent native release reviewer.
function verifyAppInstaller(bytes, version) {
  const message = 'Expected the canonical App Installer descriptor for this exact stable version.';
  assert(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 16384, message);
  const text = bytes.toString('utf8');
  const match = /<MainPackage Name="ZEYCAT\.MineCord\.Standalone" Publisher="([^"]+)" Version="/.exec(text);
  assert(match, message);
  const publisher = match[1].replace(/&(amp|lt|gt|quot|apos);/g, (_, entity) =>
    ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[entity]);
  assert.equal(escape(publisher), match[1], message);
  const expected = makeReleaseAssets({
    version, pubspec: 'version: ' + version + '\n', publisher, firstRelease: true,
  }).appInstaller;
  assert(bytes.equals(Buffer.from(expected)), message);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  assert(args.length === 5, 'Usage: release-assets.js VERSION PUBSPEC PUBLISHER OUT_DIR PREVIOUS_IDENTITY_OR_--first-release');
  const [version, pubspecPath, publisher, directory, previousPath] = args;
  const firstRelease = previousPath === '--first-release';
  const previous = firstRelease ? undefined : JSON.parse(fs.readFileSync(previousPath, 'utf8').replace(/^\uFEFF/, ''));
  const assets = makeReleaseAssets({ version, pubspec: fs.readFileSync(pubspecPath, 'utf8'), publisher, previous, firstRelease });
  fs.mkdirSync(directory, { recursive: false });
  const write = (file, content) => fs.writeFileSync(path.join(directory, file), content, { flag: 'wx' });
  write('AppxManifest.xml', assets.packageManifest);
  write(assets.appInstallerAsset, assets.appInstaller);
  write(assets.planAsset, JSON.stringify(assets.plan, null, 2) + '\n');
}

module.exports = { makeReleaseAssets, parseRelease, appInstallerUrl, planAsset, packageAssetFor, verifyAppInstaller };
