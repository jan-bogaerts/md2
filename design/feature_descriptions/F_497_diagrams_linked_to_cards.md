---
author: 
id: F_497
internalId: 4b1d86dd-ca60-4118-8f30-5c70ae902f0c
title: diagrams linked to cards
status: design
owner: 
affects:
agents:
  - design/activity/card__4b1d86dd-ca60-4118-8f30-5c70ae902f0c.json
policy:
after: 2775052a-2e84-4466-a320-155c8ec05bac
---
In the lower left corner of the card popup we currently have a trash can to delete the card and a label with total tokens used.&#x20;

In between these 2, we need to add a button that opens a context menu listing all the diagrams linked to the card and a + sign to add a new diagram. When user clicks on the +, we show the same menu as used on the app-bar's `new diagram` button.\
When the user clicks on an existing diagram menu item or adds a new one, we open the diagram inside the card (similar like we show the diff inside the card). The user can then edit the diagram from within the card popup on the 'board' view.

Internally, we should add a 'metadata' field that contains the list of the diagrams linked to the card.

example of a diagram file:

[test-4962c85c-9383-4fa5-86cc-34cc2ea15407.json](design/diagrams/test-4962c85c-9383-4fa5-86cc-34cc2ea15407.json)