#!/usr/bin/env node
// Assemble a Tauri v2 static feed from already-signed desktop bundles.
// Usage: node scripts/generate-manifest.js <version> <notes> <artifact-root> <latest.json>
const fs = require('node:fs');
const path = require('node:path');

const releaseBase = 'https://github.com/ZEY-CAT/MineCord/releases/download';
const targets = {
  'windows-x86_64': ['mincord-windows-tauri', /(?:-|_)x64-setup\.exe$/i],
  'darwin-x86_64': ['mincord-macos-x86_64-apple-darwin', /\.app\.tar\.gz$/i],
  'darwin-aarch64': ['mincord-macos-aarch64-apple-darwin', /\.app\.tar\.gz$/i],
  'linux-x86_64': ['mincord-linux', /\.AppImage$/i],
};

function regularFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? regularFiles(file) : entry.isFile() ? [file] : [];
  });
}

function generateManifest(version, notes, root, publishedAt = new Date()) {
  if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(version)) {
    throw new Error('Use a release version such as 1.1.0 or 1.1.0-beta.1 without a v prefix.');
  }
  const platforms = {};
  const basenames = new Set();
  for (const [target, [directory, pattern]] of Object.entries(targets)) {
    const artifactDirectory = path.join(root, directory);
    const files = fs.existsSync(artifactDirectory) ? regularFiles(artifactDirectory) : [];
    const candidates = files.filter(file => pattern.test(path.basename(file)));
    if (candidates.length !== 1) {
      throw new Error(`Expected exactly one updater bundle for ${target} in ${directory}; found ${candidates.length}.`);
    }
    const [artifact] = candidates;
    const signaturePath = `${artifact}.sig`;
    if (!files.includes(signaturePath)) throw new Error(`Missing Tauri .sig for ${target}.`);
    const signature = fs.readFileSync(signaturePath, 'utf8').trim();
    if (!signature || !/^[A-Za-z0-9+/]+={0,2}$/.test(signature) || Buffer.from(signature, 'base64').toString('base64') !== signature) {
      throw new Error(`Invalid Tauri .sig for ${target}.`);
    }
    const filename = path.basename(artifact);
    const normalized = filename.toLowerCase();
    if (basenames.has(normalized)) {
      throw new Error(`Duplicate release asset name (${filename}). Stage each architecture under a distinct filename with its matching .sig before publishing.`);
    }
    basenames.add(normalized);
    platforms[target] = { signature, url: `${releaseBase}/v${version}/${encodeURIComponent(filename)}` };
  }
  return { version, notes, pub_date: publishedAt.toISOString(), platforms };
}

if (require.main === module) {
  try {
    const [version, notes, root, output] = process.argv.slice(2);
    if (process.argv.length !== 6 || !version || !root || !output) {
      throw new Error('Usage: node scripts/generate-manifest.js <version> <notes> <artifact-root> <latest.json>');
    }
    if (version !== require('../package.json').version) {
      throw new Error('The release version must match package.json, which supplies the Tauri app version.');
    }
    const manifest = generateManifest(version, notes, root);
    fs.writeFileSync(output, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    console.log(`Created ${output} for ${Object.keys(manifest.platforms).length} desktop targets.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { generateManifest };
