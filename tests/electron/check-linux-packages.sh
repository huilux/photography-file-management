#!/usr/bin/env bash
# Inspect the distributables without installing files on the host.
set -euo pipefail
cd "$(dirname "$0")/../.."
name=$(node -p 'require("./package.json").name')
version=$(node -p 'require("./package.json").version')
product=$(node -p 'require("./package.json").productName')
desktop=$(node -p 'require("./package.json").desktopName')
release="$PWD/out/release/$version"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

(
  cd "$release"
  sha256sum --check SHA256SUMS
  test "$(dpkg-deb --field ./*.deb Architecture)" = amd64
  test "$(rpm -qp --queryformat '%{ARCH}' ./*.rpm)" = x86_64
  dpkg-deb --extract ./*.deb "$work/deb"
  for kind in rpm arch zip; do mkdir "$work/$kind"; done
  bsdtar -xf ./*.rpm -C "$work/rpm"
  bsdtar -xf ./*.pkg.tar.zst -C "$work/arch"
  bsdtar -xf ./*.zip -C "$work/zip"
)

grep -Fxq 'arch = x86_64' "$work/arch/.PKGINFO"
portable="$work/zip/$product-linux-x64"
test -x "$portable/$name"
grep -Fq 'MIT License' "$portable/LICENSE"
for kind in deb rpm arch; do
  prefix="$work/$kind/usr"
  entry="$prefix/share/applications/$desktop"
  desktop-file-validate "$entry"
  grep -Fxq "Icon=$name" "$entry"
  cmp assets/icon.png "$prefix/share/pixmaps/$name.png"
  cmp "$portable/LICENSE" "$prefix/share/doc/$name/copyright"
  test -x "$prefix/bin/$name"
  cmp "$portable/resources/app.asar" "$prefix/lib/$name/resources/app.asar"
  echo "$kind launcher, notices and application match the ZIP"
done
