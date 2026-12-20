#!/usr/bin/env bash
# render-aur.sh <build-npm dir> <aur dir>: writes PKGBUILD, .SRCINFO and the codeon2 shim for codeon-beta.
# The package installs the published npm tarballs, so their hashes come from the build-npm artifact.
# LICENSE comes from the AUR repository itself.
. "$(dirname "$0")/lib.sh"

npm=$1 aur=$2
name=codeon-beta
pkgver="${CODEON_VERSION//-/.}"
if dry_run && [ ! -f "$aur/LICENSE" ]; then printf 'MIT License\n' > "$aur/LICENSE"; fi
test -s "$aur/LICENSE" || die "The AUR repository has no LICENSE"
printf '#!/bin/sh\nexec "$(dirname "$0")/codeon" "$@"\n' > "$aur/codeon2"
sum() { sha256 "$1" | cut -c1-64; }
x64=$(sum "$npm/codeon-cli-linux-x64-baseline-$CODEON_VERSION.tgz")
arm64=$(sum "$npm/codeon-cli-linux-arm64-$CODEON_VERSION.tgz")
x64_url="https://registry.npmjs.org/@codeon/cli-linux-x64-baseline/-/cli-linux-x64-baseline-$CODEON_VERSION.tgz"
arm64_url="https://registry.npmjs.org/@codeon/cli-linux-arm64/-/cli-linux-arm64-$CODEON_VERSION.tgz"
license=$(sum "$aur/LICENSE")
shim=$(sum "$aur/codeon2")

# Stripping a compiled Bun executable can damage its embedded application.
cat > "$aur/PKGBUILD" <<PKGBUILD
# Maintainer: Dax <mail@thdxr.com>
pkgname=$name
pkgver=$pkgver
pkgrel=1
pkgdesc='Codeon beta - the AI coding agent for the terminal'
url='https://github.com/anomalyco/codeon'
arch=('x86_64' 'aarch64')
license=('MIT')
depends=('glibc' 'gcc-libs' 'ripgrep')
provides=('codeon' 'codeon2')
conflicts=('codeon' 'codeon2')
options=('!strip' '!debug')
source=('LICENSE' 'codeon2')
sha256sums=('$license' '$shim')
source_x86_64=('$name-$pkgver-x86_64.tgz::$x64_url')
sha256sums_x86_64=('$x64')
source_aarch64=('$name-$pkgver-aarch64.tgz::$arm64_url')
sha256sums_aarch64=('$arm64')

package() {
  install -Dm755 "\$srcdir/package/bin/codeon" "\$pkgdir/usr/bin/codeon"
  install -Dm755 "\$srcdir/codeon2" "\$pkgdir/usr/bin/codeon2"
  install -Dm644 "\$srcdir/LICENSE" "\$pkgdir/usr/share/licenses/\$pkgname/LICENSE"
}
PKGBUILD

# What makepkg --printsrcinfo prints for the PKGBUILD above.
t=$'\t'
cat > "$aur/.SRCINFO" <<SRCINFO
pkgbase = $name
${t}pkgdesc = Codeon beta - the AI coding agent for the terminal
${t}pkgver = $pkgver
${t}pkgrel = 1
${t}url = https://github.com/anomalyco/codeon
${t}arch = x86_64
${t}arch = aarch64
${t}license = MIT
${t}depends = glibc
${t}depends = gcc-libs
${t}depends = ripgrep
${t}provides = codeon
${t}provides = codeon2
${t}conflicts = codeon
${t}conflicts = codeon2
${t}options = !strip
${t}options = !debug
${t}source = LICENSE
${t}source = codeon2
${t}sha256sums = $license
${t}sha256sums = $shim
${t}source_x86_64 = $name-$pkgver-x86_64.tgz::$x64_url
${t}sha256sums_x86_64 = $x64
${t}source_aarch64 = $name-$pkgver-aarch64.tgz::$arm64_url
${t}sha256sums_aarch64 = $arm64

pkgname = $name
SRCINFO
cat "$aur/PKGBUILD" "$aur/.SRCINFO"
