---
author: 
id: J_80
internalId: 818a33ce-5f59-4efd-95a9-18df86bdd5aa
title: setup github build action for ubuntu
status: design
owner: 
affects:
agents:
policy:
after: 2775052a-2e84-4466-a320-155c8ec05bac
---

we created a yml file ([build-linux.yml](build-linux.yml)) which instructs github to auto build a linux installer. it is missing some environment variables though. This was the instruction:

> One thing you need to set up: your electron-builder config copies desktop/.env into the package, and that file isn't in Git, so the build would fail on the runner. Add a repository secret called MD2_DESKTOP_ENV (Settings → Secrets and variables → Actions) and paste the contents of your local desktop/.env into it. If the app runs fine without it, you can leave the secret unset and the workflow will create an empty file.

also:&#x20;

> If app/.env.sentry-build-plugin exists locally, CI won't have it, so Sentry sourcemap uploads won't happen there.