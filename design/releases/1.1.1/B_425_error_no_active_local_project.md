---
author: 
id: B_425
internalId: 526d615b-ea45-450b-825f-780c3c44b6fd
title: Error: No active local project
status: ready
owner: 
affects:
agents:
  - design/releases/1.1.1/card__526d615b-ea45-450b-825f-780c3c44b6fd.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 170067916
sentryOrganization: elastetic
changedFiles:
  - app/src/services/agents/project_agent_token_usage_service.node.test.ts
  - app/src/services/agents/project_agent_token_usage_service.ts
  - app/src/services/project/project_loading.test.ts
  - app/src/services/project/project_loading.ts
  - app/src/services/project/project_session_service.service.test.ts
  - app/src/services/project/project_session_service.ts
  - desktop/src/actions/agent/project_agent_token_usage.js
  - desktop/src/actions/agent/project_agent_token_usage.test.mjs
---
## Sentry issue

**Title:** Error: No active local project

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/170067916/)

**First seen:** 2026-12-22T09:41:18Z

**Last seen:** 2026-12-22T09:41:18Z

**Occurrences:** 1

**Release:** desktop@1.0.2

**Environment:** production

**Culprit:** rie(desktop/renderer/assets/index-DgixfneE)

**Event ID:** 17d8750858ed42cd8832c4e759eb7580

### Application stack frames

* `app:///desktop/renderer/assets/index-DgixfneE.js:522:67921` — async EventTarget.runStartup
* `app:///desktop/renderer/assets/index-DgixfneE.js:522:68441` — async EventTarget.openInitialProject
* `app:///desktop/renderer/assets/index-DgixfneE.js:521:92172` — async EventTarget.openStartupProject
* `app:///desktop/renderer/assets/index-DgixfneE.js:521:94369` — async EventTarget.openResolvedStartupProject
* `app:///desktop/renderer/assets/index-DgixfneE.js:521:86188` — async EventTarget.withProjectLoading
* `app:///desktop/renderer/assets/index-DgixfneE.js:521:86444` — async EventTarget.withLoading
* `app:///desktop/renderer/assets/index-DgixfneE.js:521:78480` — async CSe
* `app:///desktop/renderer/assets/index-DgixfneE.js:521:78691` — async wSe
* `app:///desktop/renderer/assets/index-DgixfneE.js:518:215947` — async Mye.openProject
* `app:///desktop/renderer/assets/index-DgixfneE.js:512:7067` — async EventTarget.load
* `app:///desktop/renderer/assets/index-DgixfneE.js:512:9304` — async EventTarget.enqueueOperation
* `app:///desktop/renderer/assets/index-DgixfneE.js:512:8270` — async EventTarget.loadOrMigrateSummary
* `app:///desktop/renderer/assets/index-DgixfneE.js:512:8874` — async EventTarget.migrateAndCommitSummary
* `app:///desktop/renderer/assets/index-DgixfneE.js:520:2851` — async \_be.track
* `app:///desktop/renderer/assets/index-DgixfneE.js:519:8505` — async Yye.track
* `app:///desktop/renderer/assets/index-DgixfneE.js:519:8917` — unknown function
* `app:///desktop/renderer/assets/index-DgixfneE.js:521:44082` — async Sxe.commit
* `app:///desktop/renderer/assets/index-DgixfneE.js:151:2604` — aie
* `app:///desktop/renderer/assets/index-DgixfneE.js:151:2472` — Jm
* `app:///desktop/renderer/assets/index-DgixfneE.js:151:2324` — rie

We just created a new project. it did not yet have any cards. it now has 1 card, but no actions have been run yet, we still get this error. If this is because the file does not exist, then we should create an empty file when the project is first initialized.

Also, instead of continuously giving this error over and over every time the project is opened, when we see the file is missing:

* 1 warning, including text that it will be recreated
* recreate empty file
* don't send warning to sentry