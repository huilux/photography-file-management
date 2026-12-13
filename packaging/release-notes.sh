#!/usr/bin/env bash
set -euo pipefail

# Keep the release body in sync with the matching changelog section.
awk -v tag="${1:?expected a version tag}" '
  /^## / { selected = ($2 == tag); next }
  selected { print; if (NF) found = 1 }
  END {
    if (!found) {
      print "Missing release notes for " tag " in CHANGELOG.md" > "/dev/stderr"
      exit 1
    }
  }
' CHANGELOG.md
