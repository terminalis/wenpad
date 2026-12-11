// Regenerate the desktop app's Rust notices whenever src-tauri/Cargo.lock changes: node scripts/rust-notices.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';

const notices = 'src-tauri/THIRD_PARTY_NOTICES.txt';
const commits = {
  'winapi-i686-pc-windows-gnu 0.4.0': '9497609ef44cc9bcd16cd2411c0ee6ccaf5483aa',
  'winapi-x86_64-pc-windows-gnu 0.4.0': '9497609ef44cc9bcd16cd2411c0ee6ccaf5483aa',
};
const terms = {
  'Apache-2.0': { name: 'Apache License 2.0', wording: /Apache License\s+Version 2\.0/ },
  'BSD-3-Clause': { name: 'BSD 3-Clause "New" or "Revised" License', wording: /Neither the name/ },
  'CC0-1.0': { name: 'Creative Commons Zero v1.0 Universal', wording: /CC0 1\.0 Universal/ },
  MIT: { name: 'MIT License', wording: /Permission is hereby granted, free of charge/ },
};
const blank = /^.*<(?:year|copyright holders?|owner)>.*$/m;

const clean = text => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/^\s*\n/, '').trimEnd();
const label = crate => `${crate.name} ${crate.version}`;

async function fetchFile(url) {
  const response = await fetch(url);
  if (response.status === 404) return null;
  if (!response.ok) throw Error(`${response.status} ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

function repositoryFile(crate, path) {
  const repository = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(crate.repository)?.[1];
  const vcs = join(dirname(crate.manifest_path), '.cargo_vcs_info.json');
  const commit = existsSync(vcs) ? JSON.parse(readFileSync(vcs, 'utf8')).git.sha1 : commits[label(crate)];
  if (!repository || !commit) throw Error(`${label(crate)} doesn't say which GitHub commit it was published from.`);
  return fetchFile(`https://raw.githubusercontent.com/${repository}/${commit}/${path}`);
}

async function licenceFile(crate, id) {
  const dir = dirname(crate.manifest_path), kind = id.split('-')[0];
  const named = pattern => readdirSync(dir).filter(file => pattern.test(file) && !file.endsWith('.spdx'));
  const licences = named(/^(licen[cs]e|copying)/i), files = licences.length ? licences : named(/^(authors|copyright)/i);
  const file = files.length === 1 ? files[0] : files.find(name => name.toLowerCase().includes(kind.toLowerCase()));
  if (file) return readFileSync(join(dir, file), 'utf8');
  if (files.length) throw Error(`${label(crate)} has no ${id} text among ${files.join(', ')}.`);
  for (const path of [`LICENSE-${kind}`, `LICENSE_${kind}`, 'LICENSE', 'LICENSE.md']) {
    const found = await repositoryFile(crate, path);
    if (found) return found.toString('utf8');
  }
  throw Error(`${label(crate)} has no licence file.`);
}

async function ownLicence(crate, { id, text }) {
  const own = clean(await licenceFile(crate, id));
  const choices = / AND /.test(crate.license) ? [] : crate.license.split(' OR ');
  const chosen = [id, ...choices].find(choice => terms[choice]?.wording.test(own));
  if (chosen) return { name: terms[chosen].name, text: own };
  if (id !== 'MIT' || !/\bMIT\b/.test(own)) throw Error(`${label(crate)}'s licence file isn't ${id}.`);
  return { name: terms.MIT.name, text: `${own}\n\n${clean(text).replace(blank, '').replace(/\n{3,}/g, '\n\n')}` };
}

const about = JSON.parse(execFileSync('cargo', ['about', 'generate', '--locked', '--fail', '--manifest-path',
  'src-tauri/Cargo.toml', '-c', 'src-tauri/about.toml', '--format', 'json'],
  { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] }));

const entries = new Map(), unnamed = [];
for (const licence of about.licenses)
  for (const { crate } of licence.used_by) {
    const { name, text } = licence.source_path ? { name: licence.name, text: clean(licence.text) } : await ownLicence(crate, licence);
    if (blank.test(text)) throw Error(`${label(crate)}'s licence is a template: ${blank.exec(text)[0].trim()}`);
    if (!licence.source_path && !/copyright\s+(\(c\)|©|\d{4})|©/i.test(text)) unnamed.push(label(crate));
    entries.set(text, [...entries.get(text) ?? [], `${crate.name} — ${name}`]);
  }

const crateNamed = name => about.crates.find(item => item.package.name === name).package;

// libgit2, which libgit2-sys builds into the app, has a licence of its own and lists the code it bundles.
const libgit2 = crateNamed('libgit2-sys');
entries.set(clean(readFileSync(join(dirname(libgit2.manifest_path), 'libgit2', 'COPYING'), 'utf8')),
  [`libgit2, built into the app by libgit2-sys ${libgit2.version}`]);

const loader = crateNamed('webview2-com-sys');
const sdk = /WEBVIEW2_VERSION: &str = "([\d.]+)"/.exec(await repositoryFile(loader, 'crates/update-bindings/src/main.rs'))?.[1];
if (!sdk) throw Error(`Could not find the WebView2 version in ${label(loader)}.`);
const nupkg = await fetchFile(`https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${sdk}/microsoft.web.webview2.${sdk}.nupkg`);
const sdkLicence = nupkg && unzipSync(nupkg, { filter: file => file.name === 'LICENSE.txt' })['LICENSE.txt'];
if (!sdkLicence) throw Error(`Microsoft.Web.WebView2 ${sdk} has no licence.`);
entries.set(clean(Buffer.from(sdkLicence).toString('utf8')),
  [`WebView2 loader ${sdk}, built into the Windows app by webview2-com-sys ${loader.version} — BSD 3-Clause License`]);

const credited = new Set(about.crates.map(item => item.package.name));
const unbuilt = new Set(readFileSync('src-tauri/Cargo.lock', 'utf8').split('[[package]]').slice(1)
  .filter(block => block.includes('\nsource = ')).map(block => /name = "([^"]+)"/.exec(block)[1])
  .filter(name => !credited.has(name)));
writeFileSync(notices, [...entries].map(([text, names]) => `${names.join('\n')}\n\n${text}\n\n`).join('\n')
  + `\nIn Cargo.lock but not built into the app: ${[...unbuilt].join(', ')}.\n`);
console.log(`No copyright line in the licence of: ${unnamed.join(', ')}.`);
