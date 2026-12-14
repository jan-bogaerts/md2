---
author: 
id: B_414
internalId: 065258eb-e199-4953-8e87-a46ca3ce44c9
title: Error: JSON file does not exist in active project:
status: design
owner: 
affects:
agents:
  - design/activity/card__065258eb-e199-4953-8e87-a46ca3ce44c9.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 167959050
sentryOrganization: elastetic
---
## Sentry issue

**Title:** Error: JSON file does not exist in active project: design/feature_descriptions/app/src/project_template/actions/architecture.json

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/167959050/)

**First seen:** 2026-12-14T09:27:07Z

**Last seen:** 2026-12-14T09:27:07Z

**Occurrences:** 1

**Release:** desktop@1.0.0

**Environment:** production

**Culprit:** EventTarget.open(desktop/renderer/assets/index-CnfiXCaT)

**Event ID:** 3f9c1c9ede1347c38524718d3eda0462

### Application stack frames

* `app:///desktop/renderer/assets/index-CnfiXCaT.js:28:1487` — HTMLDivElement.r
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:11:28331` — vf
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:11:28510` — yf
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:10:127820` — Gu
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:10:15085` — $t
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:10:131597` — unknown function
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:10:126590` — zu
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:886:94806` — onClick
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:2555:21678` — unknown function
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:2555:14995` — Gzt
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:796:22693` — n2e
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:796:22558` — t2e
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:796:22244` — e2e
* `app:///desktop/renderer/assets/index-CnfiXCaT.js:522:62372` — EventTarget.open

&#x20;

1: Tried to open a file that was in the same repository

2: this is not a valid excuse to not open a json file. any valid file should be opened. if it is a relative path, resolve it to the repository path, otherwise use the full path.