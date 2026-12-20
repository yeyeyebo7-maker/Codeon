#!/usr/bin/env bash
# render-homebrew.sh <sign-macos dir> <build-archives dir> <tap dir>: writes Formula codeon-v2.rb with the
# hashes of the signed macOS and the Linux archives.
. "$(dirname "$0")/lib.sh"

macos=$1 archives=$2 tap=$3
sum() { sha256 "$1" | cut -c1-64; }
base="https://codeon.ai/files/bin/$CODEON_VERSION"
cat > "$tap/codeon-v2.rb" <<FORMULA
# typed: false
# frozen_string_literal: true

class CodeonV2 < Formula
  desc "Codeon V2 - the AI coding agent for the terminal"
  homepage "https://github.com/anomalyco/codeon"
  version "$CODEON_VERSION"
  license "MIT"

  depends_on "ripgrep"
  conflicts_with "codeon", because: "both install an codeon binary"

  on_macos do
    if Hardware::CPU.arm?
      url "$base/codeon-darwin-arm64.zip"
      sha256 "$(sum "$macos/codeon-darwin-arm64.zip")"
    else
      url "$base/codeon-darwin-x64-baseline.zip"
      sha256 "$(sum "$macos/codeon-darwin-x64-baseline.zip")"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "$base/codeon-linux-arm64.tar.gz"
      sha256 "$(sum "$archives/codeon-linux-arm64.tar.gz")"
    else
      url "$base/codeon-linux-x64-baseline.tar.gz"
      sha256 "$(sum "$archives/codeon-linux-x64-baseline.tar.gz")"
    end
  end

  def install
    bin.install "codeon"
  end
end
FORMULA
cat "$tap/codeon-v2.rb"
