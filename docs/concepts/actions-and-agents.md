# Actions and agents

Open a card and ask an agent to find gaps in its acceptance criteria. Once you like the result, save the instructions as an **action** so you can run the same review on any card.

An **action** gives a task a name and supplies the instructions. An **agent** reads those instructions, works on the selected card or files, and replies in a conversation. An action can also run a command, such as a test script, and show its output.

## Run your first review

You need a writable project, a desktop connection and a [configured agent](../actions/agent-setup.md). If you use remote control, the connected desktop runs the action.

1. Choose a card with some requirements and select **Run**. Check the card title in the popup.
2. Select **+** in the row of actions to write a custom prompt. If your project already has a review action, select it and read its description instead. A column's **Default action** may already be selected.
3. Check the agent and account. For a custom prompt, try the request below. Type {% raw %}`{{`{% endraw %} to see suggestions. The app fills in the selected card's path when you run the prompt.

   > Read {% raw %}`{{card-file}}`{% endraw %} and list any missing acceptance criteria. For each gap, suggest a test. Leave the file unchanged.

4. Select **Run**. Watch the transcript for questions or approval requests. Review the proposed operation before approving it.
5. Read the reply. To refine it, enter *Which of these gaps could block release?* and choose **Send**. When you're done with a streaming review, select **Finish**.

![Card and action popups open together on the board](../screenshots/Screenshot%202026-07-23%20180206.jpg)

To revisit the review, open **Run** on the same card, select the same action and use **Conversation history**. Earlier conversations are read-only. In the current conversation you can search the transcript, inspect file changes and commits, or pin a useful conversation. Use **Prompt menu → Compact** to shorten a long conversation's context.

## Create a reusable Review card action

1. Choose **Home → New action**. On the **Definition** tab, change **Label** to *Review card* and **Description** to *Find missing acceptance criteria and suggest a test for each gap*. An optional **Icon** helps you spot it in the action row.
2. Keep **Type** set to **Agent**, **Output kind** set to **Regular** and **Ask user for** set to **None**. Leave **Streaming** on so you can discuss the review before finishing.
3. Under **Availability**, select **Add filter**. Set **Context field** to **Target kind** and choose **card**. This gives the prompt a card to read.
4. Open **Prompt** and replace the example text with the following instructions.

   {% raw %}```text
   Read {{card-file}} and list any missing acceptance criteria.
   For each gap, suggest a test. Leave the file unchanged.
   {{card-prompt}}
   ```{% endraw %}

5. Return to **Definition**. The editor saves changes automatically. If a tab shows an error, open it and correct the marked field. Check for **Saved locally** in the status bar.
6. Open **Run** on a card, select **Review card**, enter *Focus on failed uploads* and select **Run**. Look for tests covering upload failures in the reply. On another card, leave the input empty to get a general review.

The two placeholders let you reuse the same instructions. {% raw %}`{{card-file}}`{% endraw %} supplies the selected card's Markdown path. {% raw %}`{{card-prompt}}`{% endraw %} supplies the extra text you enter for this run and is empty if you leave the box blank. See [Placeholders](../actions/placeholders.md) for other values you can insert.

### Find and edit your actions

Switch to **List** and expand the project's actions folder in the file tree. Select **Review card** by its label to reopen the editor. Change **Prompt** to update future reviews or **Definition** to change where and how the action runs. Built-in actions such as **+** are read-only and don't appear among your editable actions.

You can also reuse a message from a conversation. On the message, choose **Save message → Save as new action**, give it a label, then open the new action in **List** to replace any fixed paths with placeholders.

### Add instructions or files for one review

* **Extra instructions** — Type in the popup before running. The saved prompt stays the same.
* **Supporting files** — Choose **Prompt menu → Add file** and select the files the agent should consult.
* **Frequently used instructions** — In the action editor, select **+** beside the tabs to add a predefined phrase. Give it a short title such as *Edge cases* and enter *Check empty inputs and interrupted uploads*. Use its button in the popup to add that text when you need it.

## Choose what the action produces

Open **Definition → Action details**. Choose the type of work first, then decide what result and input you need.

| I want to… | What to choose |
| --- | --- |
| Ask questions or have an agent edit files | Choose **Agent** and write instructions on **Prompt**. |
| Run a test script | Choose **Command** and enter the command under **Run settings**, for example `npm test` in a project with that script. The popup shows command output without chat controls. |
| Generate a diagram | Choose **Diagram** under **Output kind** and **diagram** as the target kind. Use **Context type** to distinguish a root diagram from a child diagram. See [Diagrams](../guide/diagrams.md). For ordinary reviews, keep **Regular**. |
| Confirm a release version before starting | Set **Ask user for** to **Version** and optionally customize **Version question**. Use {% raw %}`{{version}}`{% endraw %} in the prompt or command. Linked actions share the confirmed value. |

## Decide where an action appears

With no **Availability** filters, an action is available across supported targets. Each added filter narrows the selection. For example, keep **Target kind** set to **card** and add **Card state** to offer **Review card** only in your review column. Add **Context type** to restrict it to a particular card type. Remove a filter to widen the selection again.

Open actions where you work. Use **Run** on a card, the file or folder menu in **List**, the editor toolbar, the diagram controls, or the merge-conflict dialog. For an action that applies to the whole project, open the **Run** tab in the application menu.

Right-click the row of actions in the popup to change what you see. Choose **All** to look for a missing action, **Specific for context** to narrow the list to the current target, or **Has conversation log** to find previous work. Showing all actions doesn't remove their requirements.

## Choose an agent and its defaults

| Where to make the change | When it applies |
| --- | --- |
| **Run → Action defaults** in the application menu | Sets the starting choices for actions that use the application defaults. |
| **Definition → Run settings** in the action editor | Overrides the defaults for this action. Choose **Application default** to inherit the agent again. |
| Agent controls in the popup | Overrides the choices above. The app remembers your selection for this card and action. Other cards and the saved action keep their own settings. |

For a one-off comparison, note the current model, change it in the popup, run the review, then restore the previous choice. Switching agents or accounts keeps the visible conversation history but starts or resumes a separate session with that provider.

Depending on the agent, you can choose an **Account**, **Model**, **Thinking level**, **Permission mode** and **Speed**. Check the permission mode before allowing edits. See [Agent setup](../actions/agent-setup.md) for account and provider details.

## Control when and how an action runs

Open **Definition → Run settings** for the action you want to change.

* **Run when card enters state** starts the action when you move a card into the selected state in the app. For example, choose your review column to start a review on entry. An availability filter alone only controls where the action is offered. Editing the card's status outside the app doesn't trigger a run.
* **Needs worktree** requires a valid [worktree](../guide/worktrees.md) assignment. An assigned card runs in its own checkout. Otherwise, when this option is off, an unassigned card runs in the open repository.
* **Show command window** opens a separate window for a command action.

For **Agent** actions, you can also choose the following settings.

* **Auto commit** automatically commits files the agent reports as modified. Leave this off if you want to [review and commit changes yourself](../guide/git-and-commits.md).
* **Streaming** keeps the agent session open so you can steer it while it works. When it waits for input, send another message or choose **Finish**. With streaming off, wait for the turn to end before sending another message in the same conversation.
* **Auto finish** ends a streaming action when its trigger occurs. Choose **When card enters state** and set **Auto finish card state**. The action waits for the card to reach that state. It doesn't move the card. Diagram actions can also finish **When diagram is created**.

## Link several steps to one action

For a review that includes a test run, open **Review card → Definition → Action sequence**. Choose existing actions for the steps you need.

1. Under **Before**, add a test command. If it fails, the review won't start.
2. The review runs next. For a streaming review, choose **Finish** when you're ready to continue.
3. Under **Output rules**, add a regular expression and a follow-up action. For example, ask the reviewer to include `NEEDS_TESTS` when coverage is missing and match that text to run a test-planning action. Every matching rule runs in order against the latest agent reply or the command output.
4. Under **After**, add any final step, such as a summary. It runs after the main action and matching rules succeed.

A failed main action or output rule stops the chain. A failed **After** step skips the remaining steps and reports partial success. **Cancel** stops the current run and the remaining steps. To finish a streaming conversation and skip the rest, Ctrl+click or long-press **Finish** and choose to stop the chain.

## Schedule or repeat a task

| Goal | How to start |
| --- | --- |
| Run later | In the popup, choose **Schedule** and pick a time, an account usage reset or another card's state change. Check pending work under **Run → View active schedules**. |
| Review several cards in order | Choose **Home → New sequence**, select the action, order the cards and choose a ready state. The sequence advances once the run finishes successfully and the card reaches that state. |
| Repeat an agent task for records in a file | Choose **Prompt menu → For each**, select a JSON file and choose the records. Use **Step by step** to review each result before continuing. |

See [Running actions](../actions/running-actions.md) for scheduling and sequences, or [For-each actions](../actions/for-each.md) for batches, failure handling and resuming a run.

## Why can't I run the action?

| What you see | What to check |
| --- | --- |
| The action is missing or unavailable | Choose **All** in the action row's context menu. Compare the selected target, card type and state with **Availability**. Check the editor for validation errors. |
| The action requires a worktree | Assign a valid worktree to the card and resolve any worktree error before retrying. |
| You can view the project but can't edit or run actions | Check whether the project is read-only. Open it with write access to make changes or start a run. |
| You can edit actions but can't run them | Web-only GitHub mode has no execution backend. Open the project in the desktop app or connect to a desktop through remote control. |

For more help, see [Troubleshooting](../troubleshooting.md). For advanced examples and field rules, see the [Cookbook](../actions/cookbook.md) and [Action definition](../actions/action-definition.md).
