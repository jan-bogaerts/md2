---
author: 
id: B_426
internalId: 647c6f34-451e-4011-86f4-02227d11ae0f
title: sentry source maps are not uploaded
status: design
owner: 
affects:
agents:
  - design/activity/card__647c6f34-451e-4011-86f4-02227d11ae0f.json
policy:
after: 4a21c801-2683-4752-967a-d71ff6999153
---

from sentry:

> No source file with a matching Debug ID was found

> No Artifacts With Debug IDs Uploaded
> You didn't upload any artifacts with debug IDs yet. Read the Sentry Source Maps Documentation  to learn how to inject Debug IDs into your build artifacts and how to upload them to Sentry.

which is strange cause everything should be set up correctly for this: we should be uploading them.

What is wrong here?

sentry refers to: [https://docs.sentry.io/platforms/javascript/guides/electron/sourcemaps/](https://docs.sentry.io/platforms/javascript/guides/electron/sourcemaps/)