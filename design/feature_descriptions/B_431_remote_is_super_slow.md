---
author: 
id: B_431
internalId: ddade00d-6fb2-4025-9cbd-dbe107606742
title: Remote is super slow
status: ready
owner: 
affects:
agents:
  - design/activity/card__ddade00d-6fb2-4025-9cbd-dbe107606742.json
policy:
changedFiles:
  - app/src/services/data/remote_control_storage_service.node.test.ts
  - app/src/services/data/remote_control_storage_service.ts
  - design/activity/card__b1016392-ad47-4655-8940-128ae0b4b4df.json
after: b1016392-ad47-4655-8940-128ae0b4b4df
branch: b_431_remote_is_super_slow
worktree: 3
---
When running the app externally (serve is running), it can take several minutes to start the app. Loading stats is even slower. There is a clear issue

&#x20;What does the app do differently when loaded remotely vs local?

traces:

electron: [CPU-20261227T110945.cpuprofile](file:///C:/Users/janbo/Documents/dev/CPU-20261227T110945.cpuprofile)

remote: [Trace-remote.json](file:///C:/Users/janbo/Documents/dev/Trace-remote.json)

## Fix 1: stats calculation on the remote client

### Cause

On desktop, `calculateActivityStatsOutsideMainThread` (`app/src/services/stats/project_stats_worker_client.ts`) calls `storage.calculateActivityStats`, so the Electron stats worker reads and aggregates the activity files on the host.

`RemoteControlStorageService` (`app/src/services/data/remote_control_storage_service.ts`) does not implement `calculateActivityStats` or `cancelActivityStatsCalculation`. The remote client therefore falls back to `loadBrowserSources`: one `loadTextFile` WebSocket request per activity file, all sent at once, uncompressed, then parsed in a browser worker. For this repo that is about 51 MB of JSON (52 files in `design/activity`) sent to the phone on every stats load.

### Change

The desktop side already supports this. `calculateActivityStats` and `cancelActivityStatsCalculation` are on the `dataBridge` in `desktop/src/shell/local_bridge_dispatch.js`, and `RemoteControlService.invoke` forwards any `dataBridge` method through `dispatcher.invoke`. Only the remote client needs a change:

* Add `calculateActivityStats(project, paths, calculationId)` to `RemoteControlStorageService`. It sends the `calculateActivityStats` request and returns the `ActivityStatsCalculationResult`.
* Add `cancelActivityStatsCalculation(calculationId)` to `RemoteControlStorageService`. It sends the `cancelActivityStatsCalculation` request.

No change to `project_stats_worker_client.ts` or `project_stats_loader.ts`. The existing `storage.calculateActivityStats` branch then runs for remote clients too, and only the aggregated result goes over the socket.

### Edge cases

* The desktop handler throws `Stats calculation project is not active` when the requested project isn't the active desktop project. The remote client always works on the project the host has open, so this only fires on a real mismatch, and the error reaches the stats view through the existing error path.
* Cancellation: an aborted stats session calls `cancelActivityStatsCalculation` through the existing abort handler. If the socket is closed, the request rejects, and the calculation result is discarded anyway.
* Socket closure during a calculation rejects the pending request with `RemoteControlConnectionError`, the same as any other remote request.

### Tests

* `app/src/services/data/remote_control_storage_service.node.test.ts`: `calculateActivityStats` sends the `calculateActivityStats` method with `[project, paths, calculationId]` and returns the result. `cancelActivityStatsCalculation` sends `[calculationId]`.