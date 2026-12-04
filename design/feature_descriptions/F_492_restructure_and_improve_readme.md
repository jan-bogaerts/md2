---
author: 
id: F_492
internalId: 83eb979f-f438-46dd-bbfa-8c4924643ae5
title: restructure and improve readme
status: ready for implementation
owner: 
affects:
agents:
  - design/activity/card__83eb979f-f438-46dd-bbfa-8c4924643ae5.json
policy:
branch: f_492_restructure_and_improve_readme
worktree: 1
changedFiles:
  - README.md
  - docs/getting-started/first-project.md
  - docs/guide/remote-control.md
---

check this github page: [https://github.com/awslabs/cli-agent-orchestrator](https://github.com/awslabs/cli-agent-orchestrator)

it is much cleaner. we should try to get closer to this.&#x20;

so remove a lot of text from the front readme, move it and clean it up to the docs pages, use links and very short explanations (so an index page) of all details that point to the docs.

We first need to list what we want as links on the readme. it should at least contain a list of all the most important features.

Lets keep the screenshots, video and links to videos

## Current state

The root `README.md` is 234 lines and combines the product introduction, detailed feature explanations, tutorials, mobile setup, screenshots, and development instructions. Most of this information already exists in the documentation site, whose index is `docs/README.md`.

The duplicated content can drift. For example, the root README says remote control has no authentication, while `docs/guide/remote-control.md` documents a mandatory session token. The documentation pages should become the source of truth and the root README should direct readers to them.

The existing documentation already covers the important product areas. The main work is to shorten and reorganize the root README, clean up documentation only where information is missing or inconsistent, and preserve the existing screenshots, video, and video links.

## Implementation details

Restructure the root README in this order:

1. Keep the product name, short value proposition, download link, platform summary, and hero video.
2. Add a short explanation of what md² does.
3. Add a concise list of the most important features. Each item must have a one-sentence explanation and link to the relevant documentation page:
   - Cards and board view.
   - Agents, actions, and conversations.
   - Git worktrees and commits.
   - Scheduling, sequences, and automation.
   - For-each actions and JSON data.
   - Diagrams and mindmaps.
   - Usage, performance, and cost statistics.
   - Search and list view.
   - Mobile remote control.
4. Keep a short getting-started section that links to the installation and first-project documentation.
5. Keep the existing screenshots, video, and video links.
6. End with short links to the full documentation index, tutorials, troubleshooting, and contributing documentation.

Remove detailed product explanations, mobile setup instructions, and development commands from the root README after confirming that their documentation destinations contain the required information. Update the relevant page under `docs/` when information is missing or inconsistent. Resolve the remote-control authentication contradiction before removing the duplicate README text.

Do not change application behavior or source code. Verify all changed internal and published documentation links.

## Acceptance criteria

- The root README acts as a concise product overview and documentation index instead of a detailed user or development guide.
- The README contains linked entries for every important feature listed in the implementation details.
- Each feature entry contains no more than a short explanation and a documentation link.
- Detailed setup, usage, security, and development instructions have one authoritative location under `docs/` and are not duplicated in the root README.
- The remote-control authentication information is consistent between the README and the documentation.
- The existing hero video, screenshots, mobile screenshots, and video links remain available from the README.
- The README links to installation, first-project guidance, the documentation index, tutorials, troubleshooting, and contributing documentation.
- All links changed or added by this feature resolve correctly in the repository and on the published documentation site.
- No application behavior or source code is changed.
