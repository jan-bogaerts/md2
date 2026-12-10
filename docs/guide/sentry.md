# Import Sentry issues

Sentry import turns unresolved issue groups from one Sentry project and environment into md² cards. It is an inbound workflow: md² reads Sentry. It is separate from md²'s own outbound error reporting.

Shortest workflow: configure a connection, press **Import now**, confirm the first batch, work the created cards, then resolve each issue in Sentry.

## Prerequisites

You need:

- an open, editable md² project;
- a configured target card type and card state;
- network access to Sentry; and
- a Sentry Personal Auth Token with `event:read`.

Create the token under Sentry **User Settings** → **Auth** → **Personal Tokens**. A DSN, client key, client secret, or Organization Auth Token is not accepted for this workflow.

## Connect

Open configuration → **Sentry** and complete these fields:

| Field | Value |
| --- | --- |
| **Sentry API base URL** | `https://sentry.io` for SaaS, or the self-hosted origin. Do not include `/api/0`. |
| **Organization slug** | URL identifier, not the display name. |
| **Project slug** | URL identifier from Sentry Project Settings. |
| **Environment** | Exact environment to import, such as `production`. |
| **Sentry API token** | Personal token with `event:read`. |
| **Target card type** | Type assigned to new cards. |
| **Target card state** | Initial card state assigned to new cards. |

![Sentry configuration fields](../screenshots/sentry-setup.png)

*Figure 1. Sentry connection, card target, and import controls. Tokens must never appear in screenshots or project files.*

Press **Connect**. md² validates the project and saves the settings in local application storage under the current md² project. The token is local to this app/browser installation and is never written to repository files.

After editing connection fields, press **Reconnect** to validate and apply them. **Disconnect** removes the token, disables automatic import, and keeps the non-secret field values. An expired token produces **Sentry authorization expired. Connect again.** Forbidden access asks you to check `event:read`, organization, and project access.

## Import now

Use **Import now** on the Sentry configuration page. After a complete authenticated connection, **Import Sentry issues** also appears on the **Run** tab of the application menu.

md² requests every unresolved issue for the exact organization, project, and environment, following all result pages. Before the first import that finds new issues, it asks how many cards will be created. **Cancel** creates nothing; the next import asks again.

Each Sentry issue group creates at most one card. Deduplication uses normalized base URL + organization + issue ID and checks active, archived, and released cards.

## Automatic import

Turn on **Enable automatic import** after connecting. md² polls immediately, then every 15 minutes while this project remains open, fully loaded, editable, and connected.

The page shows **Last import created … card(s)**, **Last successful poll**, and the latest background error. Turning the switch off stops polling. Read-only mode, disconnecting, or changing projects also stops it.

Automatic import uses the same first-import confirmation and deduplication rules as manual import.

## Created cards

Each new card uses the configured type and card state. Its compact title is safe for a file name; the body keeps the full issue title and:

- message and **Open issue in Sentry** link;
- first seen, last seen, and occurrence count;
- release, environment, culprit, and event ID; and
- in-app exception stack frames with file, line, column, and function when supplied.

![Imported Sentry issue card](../screenshots/sentry-imported-card.png)

*Figure 2. An imported card contains a compact title and the sanitized issue details used for investigation.*

md² does not copy request bodies, cookies, authorization data, complete user payloads, or attachments. Missing optional event data is shown as **Not provided**; malformed required issue or event data fails that import and is reported.

## Sentry identity

Imported cards contain:

| Field | Meaning |
| --- | --- |
| `sentryBaseUrl` | Normalized Sentry origin. |
| `sentryOrganization` | Organization slug. |
| `sentryIssueId` | Issue-group ID. |

Together they identify the imported issue. The fields remain with a renamed, archived, or released card, so later polls still avoid duplicates. The card's own identity remains `internalId`.

## Resolve an imported issue

1. Connect and press **Import now**.
2. Confirm the first batch and open the new card.
3. Investigate or run the project's normal actions.
4. Open **Open issue in Sentry** from the card body.
5. Resolve or mark the issue done in Sentry.
6. Move, archive, release, or delete the md² card according to your project workflow.

This is not two-way synchronization. Resolving or deleting an issue in Sentry does not change, archive, or delete its md² card. Changing the md² card does not resolve the Sentry issue. Later polls do not refresh or overwrite an existing imported card.

## Troubleshooting

| Problem | Check |
| --- | --- |
| No new issues | Confirm unresolved issues exist in the exact project and environment. Already imported identities are skipped, including archived and released cards. |
| First import cancelled | Run again and confirm; no cards were created. |
| Read-only project | Reopen with write access. Connect and import controls are disabled. |
| Target type or state removed | Select an existing target and press **Reconnect**. Imports fail before creating partial cards. |
| `401` | The token is expired or invalid. Connect with a new Personal Auth Token. |
| `403` | Grant `event:read` and access to the configured organization/project. Automatic import is disabled. |
| `429` | Wait for the period in Sentry's **Retry-After** message, then retry. |
| Self-hosted URL error | Use an HTTP(S) origin without `/api/0`; confirm the instance is reachable from the desktop machine. |
| Malformed or missing event data | Optional fields become **Not provided**. A missing issue ID, title, or event ID stops the import and displays the error. |
| Project changes during import | The result is discarded before persistence; reopen the intended project and retry. |
| Two installations import before Git synchronization | Both can create cards because neither has seen the other's identity fields. Synchronize the repository before importing from another installation. |

## See also

[Cards and files](../concepts/cards-and-files.md) · [Configuration](configuration.md) · [Git and commits](git-and-commits.md) · [Troubleshooting](../troubleshooting.md)
