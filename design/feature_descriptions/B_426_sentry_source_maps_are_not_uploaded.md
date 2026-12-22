---
author: 
id: B_426
internalId: 647c6f34-451e-4011-86f4-02227d11ae0f
title: sentry source maps are not uploaded
status: ready
owner: 
affects:
agents:
  - design/activity/card__647c6f34-451e-4011-86f4-02227d11ae0f.json
policy:
after: 4a21c801-2683-4752-967a-d71ff6999153
branch: b_426_sentry_source_maps_are_not_uploaded
worktree: 2
changedFiles:
  - app/src/data/electron_sentry_bridge.node.test.ts
  - app/src/data/electron_sentry_bridge.ts
  - app/src/services/sentry/sentry_api_client.node.test.ts
  - app/src/services/telemetry/telemetry_service.service.test.ts
  - app/src/services/telemetry/telemetry_service.ts
  - app/vite.config.test.ts
  - app/vite.config.ts
  - desktop/main.js
  - desktop/src/integrations/telemetry.js
  - desktop/src/integrations/telemetry.test.mjs
  - desktop/src/shell/preload.js
  - desktop/src/shell/preload.test.mjs
---

from sentry:

> No source file with a matching Debug ID was found

> No Artifacts With Debug IDs Uploaded
> You didn't upload any artifacts with debug IDs yet. Read the Sentry Source Maps Documentation  to learn how to inject Debug IDs into your build artifacts and how to upload them to Sentry.

which is strange cause everything should be set up correctly for this: we should be uploading them.

What is wrong here?

sentry refers to: [https://docs.sentry.io/platforms/javascript/guides/electron/sourcemaps/](https://docs.sentry.io/platforms/javascript/guides/electron/sourcemaps/)

## Current state

The browser and Electron renderer share one Vite build. The inspected build contains hidden source maps and Debug IDs, but the upload targets only `md2_browser`.

`app/vite.config.ts` loads client settings from `../desktop`, so browser events go to `md2_desktop`. Electron also reports there through its main process. This leaves the project receiving events without matching maps.

## Implementation details

- In `app/vite.config.ts`, load the browser DSN from the app configuration and expose only that value as `MD2_SENTRY_DSN`. Preserve the existing Aptabase configuration.
- In `app/src/services/telemetry/telemetry_service.ts`, check the browser DSN only for web clients. Enable Electron renderer reporting independently when desktop Sentry is configured. Keep the main process responsible for the desktop DSN.
- In `createSentryPlugins`, pass `project: ['md2_browser', 'md2_desktop']` to the Sentry plugin for both the main frontend bundle and workers. Keep the existing optional upload configuration, hidden maps and release settings.
- Extend `app/vite.config.test.ts` and `telemetry_service.service.test.ts` to cover both upload targets, distinct DSNs and each runtime with the other DSN missing.

## Acceptance criteria

- One production build uploads the same renderer and worker artifacts with matching Debug IDs to both projects.
- A new browser error appears only in `md2_browser`. A new Electron renderer error appears only in `md2_desktop`. Both stack traces show the original source file and line.
- A missing DSN disables reporting only for its own runtime. Sentry stays disabled in development.
- Builds without upload configuration still succeed. An upload error for either configured project fails the build.
