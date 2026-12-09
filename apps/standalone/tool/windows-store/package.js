'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { PNG } = require('pngjs');
const standalone = path.resolve(__dirname, '../..');
const executable = 'minecord_standalone.exe';
// Direct-download updates must have a disjoint package identity from the Store.
const directDownloadIdentity = 'ZEYCAT.MineCord.Standalone';
const fixtureIdentity = Object.freeze({
  name: 'MineCord.StoreValidationFixture',
  publisher: 'CN=MineCord Store Validation Fixture',
  publisherDisplayName: 'MineCord Validation Fixture',
});
const escapeXml = text => text.replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
})[c]);

function packageVersion(flutterVersion, fixture) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\+\d+)?$/.exec(flutterVersion);
  if (!match) throw new Error('Expected a numeric Flutter release version, optionally with a build number.');
  const tuple = match.slice(1).map(Number);
  if (tuple.some(n => !Number.isInteger(n) || n > 65535) || (!fixture && tuple[0] === 0)) {
    throw new Error('Store version must have a nonzero major and all components must fit in 16 bits.');
  }
  return [...tuple, 0].join('.');
}

function validateIdentity(identity, fixture) {
  if (fixture) return fixtureIdentity;
  if (!identity || Object.keys(identity).sort().join(',') !== 'name,publisher,publisherDisplayName') {
    throw new Error('Provide exactly name, publisher, and publisherDisplayName from Partner Center.');
  }
  const { name, publisher, publisherDisplayName } = identity;
  if (typeof name !== 'string' || !/^[A-Za-z\d][A-Za-z\d.-]{2,49}$/.test(name) ||
      [fixtureIdentity.name, directDownloadIdentity].some(reserved => name.toLowerCase() === reserved.toLowerCase()) ||
      typeof publisher !== 'string' || !/^CN=\S.{0,1020}$/u.test(publisher) ||
      /^CN=MineCord Store Validation Fixture$/i.test(publisher) ||
      /OID\.2\.25\.311729368913984317654407730594956997722/i.test(publisher) ||
      typeof publisherDisplayName !== 'string' || !publisherDisplayName.trim() ||
      publisherDisplayName.length > 256 || /[\x00-\x1f\x7f]/.test(publisher + publisherDisplayName)) {
    throw new Error('Invalid, fixture-only, or direct-download Partner Center identity.');
  }
  return { name, publisher, publisherDisplayName };
}

function manifest({ identity, flutterVersion, fixture = false }) {
  const { name, publisher, publisherDisplayName } = validateIdentity(identity, fixture);
  const displayName = fixture ? 'MineCord Store Validation (not for submission)' : 'MineCord';
  return `<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10" xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10" xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities" IgnorableNamespaces="uap rescap">
  <Identity Name="${escapeXml(name)}" Publisher="${escapeXml(publisher)}" Version="${packageVersion(flutterVersion, fixture)}" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>${displayName}</DisplayName>
    <PublisherDisplayName>${escapeXml(publisherDisplayName)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" />
    <PackageDependency Name="Microsoft.VCLibs.140.00.UWPDesktop" Publisher="CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US" MinVersion="14.0.30704.0" />
  </Dependencies>
  <Resources><Resource Language="en-us" /></Resources>
  <Applications>
    <Application Id="MineCord" Executable="${executable}" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="${displayName}" Description="Standalone MineCord desktop app" Square150x150Logo="Assets\\Square150x150Logo.png" Square44x44Logo="Assets\\Square44x44Logo.png" BackgroundColor="transparent" />
    </Application>
  </Applications>
  <Capabilities>
    <Capability Name="internetClient" />
    <rescap:Capability Name="runFullTrust" />
    <DeviceCapability Name="microphone" />
    <DeviceCapability Name="webcam" />
  </Capabilities>
</Package>
`;
}

function ordinaryFile(file) {
  if (!fs.lstatSync(file).isFile()) throw new Error(`Expected a regular release file: ${file}`);
}

const safeName = name => !/[<>:"/\\|?*\x00-\x1f]/.test(name) &&
  !/[. ]$/.test(name) && !name.startsWith('.') &&
  !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name);
function copyAssets(source, destination) {
  if (!fs.lstatSync(source).isDirectory()) throw new Error('Expected a real release asset directory.');
  fs.mkdirSync(destination);
  const names = new Set();
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const src = path.join(source, entry.name);
    const dest = path.join(destination, entry.name);
    const key = entry.name.toLowerCase();
    if (!safeName(entry.name) || names.has(key) ||
        /\.(?:ps1|bat|cmd|pfx|p12|pem|key|keystore|db|sqlite3?|env)$/i.test(entry.name)) {
      throw new Error(`Unexpected Windows package asset: ${entry.name}`);
    }
    names.add(key);
    if (entry.isDirectory()) copyAssets(src, dest);
    else {
      ordinaryFile(src);
      fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
    }
  }
}

function readX64Executable(file) {
  ordinaryFile(file);
  const contents = fs.readFileSync(file);
  const offset = contents.length >= 64 ? contents.readUInt32LE(0x3c) : contents.length;
  if (contents.toString('ascii', 0, 2) !== 'MZ' || offset > contents.length - 6 ||
      contents.readUInt32LE(offset) !== 0x4550 || contents.readUInt16LE(offset + 4) !== 0x8664) {
    throw new Error(`Expected a Windows x64 PE binary: ${file}`);
  }
}

function writeIcons(destination) {
  const source = PNG.sync.read(fs.readFileSync(path.join(standalone, 'assets/minecord.png')));
  fs.mkdirSync(destination);
  for (const [file, size] of [['StoreLogo.png', 50], ['Square150x150Logo.png', 150], ['Square44x44Logo.png', 44]]) {
    const logo = new PNG({ width: size, height: size });
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const sx = Math.floor((x + 0.5) * source.width / size);
        const sy = Math.floor((y + 0.5) * source.height / size);
        const offset = (sy * source.width + sx) * 4;
        source.data.copy(logo.data, (y * size + x) * 4, offset, offset + 4);
      }
    }
    fs.writeFileSync(path.join(destination, file), PNG.sync.write(logo));
  }
}

function newPath(value) {
  const resolved = path.resolve(value);
  return path.join(fs.realpathSync(path.dirname(resolved)), path.basename(resolved));
}

function within(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative));
}

function stage({ releaseDir, stageDir, identity, fixture = false }) {
  if (!fs.lstatSync(releaseDir).isDirectory()) throw new Error('Expected a real Flutter release directory.');
  releaseDir = fs.realpathSync(releaseDir);
  stageDir = newPath(stageDir);
  const flutterVersion = /^version:\s*(\S+)/m.exec(fs.readFileSync(path.join(standalone, 'pubspec.yaml'), 'utf8'))?.[1];
  const xml = manifest({ identity, fixture, flutterVersion });
  if (within(releaseDir, stageDir)) {
    throw new Error('The staging directory must be separate from the Flutter release directory.');
  }
  readX64Executable(path.join(releaseDir, executable));
  const data = path.join(releaseDir, 'data');
  if (!fs.lstatSync(data).isDirectory() || !fs.lstatSync(path.join(data, 'flutter_assets')).isDirectory()) {
    throw new Error('Missing Flutter data directory or asset bundle.');
  }
  for (const required of ['data/app.so', 'data/icudtl.dat', 'flutter_windows.dll']) {
    ordinaryFile(path.join(releaseDir, required));
  }
  // Never overwrite an existing directory. Clean up only staging created here.
  fs.mkdirSync(stageDir);
  try {
    fs.copyFileSync(path.join(releaseDir, executable), path.join(stageDir, executable), fs.constants.COPYFILE_EXCL);
    const names = new Set();
    for (const file of fs.readdirSync(releaseDir)) {
      if (!/\.dll$/i.test(file)) continue;
      const key = file.toLowerCase();
      if (!safeName(file) || names.has(key)) throw new Error(`Unexpected DLL name: ${file}`);
      names.add(key);
      readX64Executable(path.join(releaseDir, file));
      fs.copyFileSync(path.join(releaseDir, file), path.join(stageDir, file), fs.constants.COPYFILE_EXCL);
    }
    copyAssets(data, path.join(stageDir, 'data'));
    writeIcons(path.join(stageDir, 'Assets'));
    fs.writeFileSync(path.join(stageDir, 'AppxManifest.xml'), xml);
  } catch (error) {
    fs.rmSync(stageDir, { recursive: true, force: true });
    throw error;
  }
  return stageDir;
}

function makeAppxCommand(tool, ...args) {
  const result = spawnSync(path.resolve(tool), args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`MakeAppx ${args[0]} failed: ${result.status ?? result.signal}`);
}

function hash(file) {
  const digest = createHash('sha256');
  const handle = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let length;
    while ((length = fs.readSync(handle, buffer)) > 0) digest.update(buffer.subarray(0, length));
    return digest.digest('hex');
  } finally {
    fs.closeSync(handle);
  }
}

// Package footprint files are produced by MakeAppx itself, not staged app files.
const footprint = new Set(['[Content_Types].xml', 'AppxBlockMap.xml']);
function verifyPayload(source, unpacked, root = true) {
  const expected = new Set(fs.readdirSync(source));
  for (const entry of fs.readdirSync(unpacked, { withFileTypes: true })) {
    if (expected.has(entry.name)) continue;
    if (root && entry.isFile() && footprint.has(entry.name)) continue;
    throw new Error(`Unexpected MakeAppx payload: ${entry.name}`);
  }
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const src = path.join(source, entry.name);
    const dest = path.join(unpacked, entry.name);
    const actual = fs.lstatSync(dest);
    if (entry.isDirectory() && actual.isDirectory()) verifyPayload(src, dest, false);
    else if (!entry.isFile() || !actual.isFile() || hash(src) !== hash(dest)) {
      throw new Error(`MakeAppx payload mismatch: ${entry.name}`);
    }
  }
}

function packVerified(staged, packageFile, makeAppx, command = makeAppxCommand) {
  // Leave no final-named package on verification failure. Hard-linking from a
  // private sibling directory publishes only the verified bytes and never
  // overwrites a competing output; normal Windows NTFS supports hard links.
  const job = fs.mkdtempSync(path.join(path.dirname(packageFile), '.minecord-store-'));
  try {
    const draft = path.join(job, 'candidate.msix');
    const unpacked = path.join(job, 'unpacked');
    command(makeAppx, 'pack', '/d', staged, '/p', draft, '/no');
    ordinaryFile(draft);
    command(makeAppx, 'unpack', '/p', draft, '/d', unpacked, '/no');
    if (!fs.lstatSync(unpacked).isDirectory()) throw new Error('MakeAppx did not produce a real directory.');
    verifyPayload(staged, unpacked);
    const digest = hash(draft);
    fs.linkSync(draft, packageFile);
    return digest;
  } finally {
    fs.rmSync(job, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    const [releaseDir, stageDir, identityFile, makeAppx, output, ...extra] = process.argv.slice(2);
    if (!releaseDir || !stageDir || !identityFile || Boolean(makeAppx) !== Boolean(output) || extra.length) {
      throw new Error('Usage: node package.js FLUTTER_RELEASE NEW_STAGING_DIR IDENTITY_JSON|--fixture [MAKEAPPX_EXE NEW_PACKAGE.msix]');
    }
    const fixture = identityFile === '--fixture';
    if (output && (process.platform !== 'win32' ||
        !/\.msix$/i.test(output) || (fixture && !/fixture/i.test(path.basename(output))) ||
        fs.existsSync(output))) {
      throw new Error('Packing requires Windows and a new .msix output (include Fixture in fixture filenames).');
    }
    const identity = fixture ? undefined : JSON.parse(fs.readFileSync(identityFile, 'utf8'));
    const packageFile = output && newPath(output);
    if (packageFile && (within(newPath(stageDir), packageFile) || within(fs.realpathSync(releaseDir), packageFile))) {
      throw new Error('Write the package outside both the release and staging directories.');
    }
    const staged = stage({ releaseDir, stageDir, identity, fixture });
    if (makeAppx) {
      const digest = packVerified(staged, packageFile, makeAppx);
      console.log(`SHA-256: ${digest}`);
    }
    console.log(fixture ? 'Store validation fixture prepared (not for submission).' : 'Store package prepared locally (no signing or submission performed).');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { manifest, packageVersion, packVerified };
