#!/usr/bin/env node
// Writes the package-manager manifests for a release: the Homebrew cask, the Scoop manifest and the
// winget manifests, under packaging/, with the checksums of that release's files on GitHub.
//
//   node scripts/packaging.mjs            the version in package.json (its release must exist on GitHub)
//   node scripts/packaging.mjs 0.7.0      a given version
//   node scripts/packaging.mjs 0.7.0 --from dist.noindex/release   hash local files instead of downloading
//
// Then copy packaging/homebrew/Casks/super-ui.rb into the tap repo (j-east/homebrew-tap) and
// packaging/scoop/super-ui.json into the bucket repo (j-east/scoop-bucket) and push; and for winget, open a
// pull request to microsoft/winget-pkgs with packaging/winget/manifests/… (see docs/DEVELOPMENT.md, Releasing).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'j-east/super-ui';
const args = process.argv.slice(2);
const fromAt = args.indexOf('--from');
const from = fromAt >= 0 ? path.resolve(args[fromAt + 1]) : null;
const version = args.find((a) => /^\d+\.\d+\.\d+$/.test(a)) ?? JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const DESC = 'Run Claude Code, Antigravity and Codex sessions side by side in one window';
const HOME = `https://github.com/${REPO}`;
const files = {
  mac: `Super-UI-${version}-arm64.zip`,
  exe: `Super-UI-${version}-win-x64.exe`,
  zip: `Super-UI-${version}-win-x64.zip`,
};
const url = (name) => `${HOME}/releases/download/v${version}/${name}`;

async function sha256(name) {
  if (from) return crypto.createHash('sha256').update(fs.readFileSync(path.join(from, name))).digest('hex');
  const r = await fetch(url(name), { redirect: 'follow' });
  if (!r.ok) throw new Error(`${url(name)}: ${r.status}. Is v${version} released with this file?`);
  return crypto.createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex');
}
const write = (rel, text) => { const f = path.join(ROOT, 'packaging', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); console.log('wrote', path.relative(ROOT, f)); };

console.log(`Super UI ${version}: hashing ${from ? 'local files' : 'the release files on GitHub'}…`);
const [mac, exe, zip] = await Promise.all([sha256(files.mac), sha256(files.exe), sha256(files.zip)]);

write('homebrew/Casks/super-ui.rb', `cask "super-ui" do
  version "${version}"
  sha256 "${mac}"

  url "https://github.com/j-east/super-ui/releases/download/v#{version}/Super-UI-#{version}-arm64.zip"
  name "Super UI"
  desc "${DESC}"
  homepage "${HOME}"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on arch: :arm64
  depends_on macos: :ventura

  app "Super UI.app"

  zap trash: "~/Library/Application Support/claude-pane"
end
`);

write('scoop/super-ui.json', JSON.stringify({
  version,
  description: DESC,
  homepage: HOME,
  license: 'AGPL-3.0-only',
  architecture: { '64bit': { url: url(files.zip), hash: zip } },
  shortcuts: [['Super UI.exe', 'Super UI']],
  persist: [],
  checkver: 'github',
  autoupdate: { architecture: { '64bit': { url: `${HOME}/releases/download/v$version/Super-UI-$version-win-x64.zip` } } },
}, null, 2) + '\n');

const wdir = `winget/manifests/j/j-east/SuperUI/${version}`;
write(`${wdir}/j-east.SuperUI.yaml`, `# yaml-language-server: $schema=https://aka.ms/winget-manifest.version.1.6.0.schema.json
PackageIdentifier: j-east.SuperUI
PackageVersion: ${version}
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.6.0
`);
write(`${wdir}/j-east.SuperUI.installer.yaml`, `# yaml-language-server: $schema=https://aka.ms/winget-manifest.installer.1.6.0.schema.json
PackageIdentifier: j-east.SuperUI
PackageVersion: ${version}
InstallerType: nullsoft
Scope: user
InstallModes:
- interactive
- silent
- silentWithProgress
UpgradeBehavior: install
ReleaseDate: ${new Date().toISOString().slice(0, 10)}
Installers:
- Architecture: x64
  InstallerUrl: ${url(files.exe)}
  InstallerSha256: ${exe.toUpperCase()}
ManifestType: installer
ManifestVersion: 1.6.0
`);
write(`${wdir}/j-east.SuperUI.locale.en-US.yaml`, `# yaml-language-server: $schema=https://aka.ms/winget-manifest.defaultLocale.1.6.0.schema.json
PackageIdentifier: j-east.SuperUI
PackageVersion: ${version}
PackageLocale: en-US
Publisher: j-east
PublisherUrl: https://github.com/j-east
PublisherSupportUrl: ${HOME}/issues
PackageName: Super UI
PackageUrl: ${HOME}
License: AGPL-3.0-only
LicenseUrl: ${HOME}/blob/main/LICENSE
ShortDescription: ${DESC}
Description: Super UI is a desktop app that runs your Claude Code, Antigravity and Codex sessions side by side in one window, with a rendered transcript above each live terminal, lanes for sub-tasks, and an observer that keeps a record of what every session decided.
Moniker: super-ui
Tags:
- claude-code
- antigravity
- codex
- terminal
- ai
ReleaseNotesUrl: ${HOME}/releases/tag/v${version}
ManifestType: defaultLocale
ManifestVersion: 1.6.0
`);
console.log(`
Next:
  Homebrew  copy packaging/homebrew/Casks/super-ui.rb to the tap repo (j-east/homebrew-tap, Casks/) and push.
            Users: brew tap j-east/tap && brew trust j-east/tap && brew install --cask super-ui   (later: brew upgrade --cask super-ui)
  Scoop     copy packaging/scoop/super-ui.json to the bucket repo (j-east/scoop-bucket, bucket/) and push.
            Users: scoop bucket add j-east https://github.com/j-east/scoop-bucket && scoop install super-ui
  winget    wingetcreate submit packaging/winget/manifests/j/j-east/SuperUI/${version}   (or a PR to microsoft/winget-pkgs)
`);
