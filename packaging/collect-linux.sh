#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ $(uname -sm) != 'Linux x86_64' ]]; then
  echo '整套发行包需要在 x86_64 Linux 上构建。' >&2
  exit 1
fi
for tool in dpkg-deb fakeroot makepkg zstd sha256sum; do
  command -v "$tool" >/dev/null || { echo "缺少构建工具 $tool" >&2; exit 1; }
done

name=$(node -p 'require("./package.json").name')
version=$(node -p 'require("./package.json").version')
product=$(node -p 'require("./package.json").productName')

deb="${name}_${version}_amd64.deb"
rpm="$name-$version-1.x86_64.rpm"
arch="$name-$version-1-x86_64.pkg.tar.zst"
zip="$name-$version-linux-x64.zip"
release="$PWD/out/release/$version"
mkdir -p "$release" out/make/arch/x64
export DEB_PATH="$PWD/out/make/deb/x64/$deb"
arch_output="$PWD/out/make/arch/x64"
(
  # makepkg records the absolute start directory in .BUILDINFO.
  work=$(mktemp -d)
  trap 'rm -rf -- "$work"' EXIT
  cp packaging/arch/PKGBUILD "$work/"
  cd "$work"
  # Ubuntu runners cannot resolve Arch runtime dependencies via pacman.
  # We only unpack a prebuilt payload. The package retains its dependencies.
  BUILDDIR="$work" PKGDEST="$arch_output" PKGEXT=.pkg.tar.zst makepkg --nodeps --clean --force
)

cp "$DEB_PATH" "out/make/rpm/x64/$rpm" "out/make/arch/x64/$arch" "$release/"
cp "out/make/zip/linux/x64/$product-linux-x64-$version.zip" "$release/$zip"
cd "$release"
sha256sum "$deb" "$rpm" "$arch" "$zip" > SHA256SUMS
sha256sum --check SHA256SUMS
echo "发行文件已生成于 $release"
