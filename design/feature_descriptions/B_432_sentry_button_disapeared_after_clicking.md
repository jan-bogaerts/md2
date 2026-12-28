---
author: 
id: B_432
internalId: 002704d6-9b22-4162-9902-374ad58de247
title: sentry button disapeared after clicking
status: design
owner: 
affects:
agents:
  - design/activity/card__002704d6-9b22-4162-9902-374ad58de247.json
policy:
---
I changed the token for the sentry configuration. Saved the changes, then clicked on the 'import sentry issues' button on the 'run' tab of the app-menu-bar. This just made the button disapear.

Several things went wrong here:

* after saving the new config, it seems the app closes the connection and the user needs to create the connection again from the config menu. this makes 0 sense. user should not have to connect/reconnect/close any connection to sentry. there can be a 'test' connection button to see if all config is ok, but there is no need for connecting anything.&#x20;
* if there is a problem with the config, show an error when the user saves the config.
* if the new sentry config is not valid, don't hide the button, disable it. and not when user clicks on it, when the config is saved!