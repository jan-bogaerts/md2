---
author: 
id: B_427
internalId: c69e4329-1c96-4d05-a55e-bc731f4b520d
title: linux build not  triggered
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__c69e4329-1c96-4d05-a55e-bc731f4b520d.json
policy:
branch: b_427_linux_build_not_triggered
worktree: 2
---
we added a script [build-linux.yml](build-linux.yml) to let github auto build a linux installer. but it isn't triggered. most likely missing some config?

## Current state

The `v1.1.1` tag contains `build-linux.yml` at the repository root. GitHub Actions only discovers workflows in `.github/workflows/`, so the tag push never started the Linux build.

## Implementation details

Move `build-linux.yml` to `.github/workflows/build-linux.yml` without changing its contents. Include the move on the default branch for manual runs and in the commit targeted by the next release tag. The existing workflow already runs `npm run build:linux` and uploads the resulting `.deb`.