---
author: 
id: B_397
internalId: 22cf2539-3491-4f7d-b51f-74c2193dd8b0
title: Error: Active card element was not found: design/f
status: design
owner: 
affects:
agents:
  - design/activity/card__22cf2539-3491-4f7d-b51f-74c2193dd8b0.json
policy:
sentryBaseUrl: https://sentry.io
sentryIssueId: 165067286
sentryOrganization: elastetic
---
## Sentry issue

**Title:** Error: Active card element was not found: design/feature descriptions/B_57_recording_custom_fields_resolved_at_read_time.md

**Message:** Not provided

**Link:** [Open issue in Sentry](https://elastetic.sentry.io/issues/165067286/)

**First seen:** 2026-12-01T16:34:51Z

**Last seen:** 2026-12-01T16:42:35Z

**Occurrences:** 2

**Release:** desktop@0.12.2

**Environment:** production

**Culprit:** ?(desktop/renderer/assets/index-B9ciuZQ1)

**Event ID:** ef04731dcfff464eb2ca6ad1a245983b

### Application stack frames

* `app:///desktop/renderer/assets/index-B9ciuZQ1.js:28:1487` — r
* `app:///desktop/renderer/assets/index-B9ciuZQ1.js:2575:126549` — unknown function

This is a very strange bug. the file is there: "C:\Users\janbo\Documents\dev\vidsy\design\feature descriptions\B_57_recording_custom_fields_resolved_at_read_time.md"

it seems to have a unique id: 1d51a1da-4315-43d4-b6dd-895d59364609 but it wont load in the ui. why?