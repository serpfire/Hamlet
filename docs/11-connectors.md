# 11. Connectors

Connect GitHub, and let Hamlet look things up in Linear, Notion, Slack and other services you use with Claude.

[All pages](README.md) · Before: [Everyday use](2-everyday-use.md) · Then: [Safety, privacy and cost](6-safety-and-cost.md)

Both are on **Settings**, under **Connections**. There is no settings file to edit, and nothing to restart.

| | GitHub | Connectors of your Claude account |
|---|---|---|
| What you get | Your issues and pull requests on the **Work** page | Hamlet can read an issue, a page or a message that you name in the chat |
| Hamlet can change things there | Yes: for example, it assigns the issues it builds and closes them with a comment, and it can close pull requests | No, it only reads |
| What it needs | The [GitHub CLI](https://cli.github.com), and a project on GitHub | A Claude plan. An API key is not enough |

![Connections on the Settings page: GitHub with a Connect button, Linear switched on, Notion switched off, and six more connectors to add](images/connections.png)

## Connect GitHub

1. Install the [GitHub CLI](https://cli.github.com), if you do not have it. It keeps the sign-in. If **Settings** still asks you to install it, press **Look again** there.
2. On **Settings**, under **Connections**, press **Connect** beside GitHub.
3. Open GitHub's page from the link it shows, and type the code. A code lasts 15 minutes.

If the GitHub CLI is signed in already, there is a switch in place of **Connect**. After you sign in to it in a terminal, press **Look again** to get the switch.

Your issues and pull requests are then on the **Work** page. Hamlet starts no issue until you [build it or choose what comes first](2-everyday-use.md#work-from-github-issues). The switch beside GitHub takes them off the page again.

## Add a connector

A connector is Claude's own link to another service. You add it to your Claude account once, and Hamlet uses it from there.

1. On **Settings**, under **Connections**, pick one under **Add another**. It opens on Claude's page, where you add it and sign in.
2. Come back to Hamlet, which finds it within a minute. If it does not, press **Look again**.
3. Switch it on. Each one is off until you do, also those you had in Claude already.

| Under **Add another** | What Hamlet can look up |
|---|---|
| **Linear** | Issues and projects |
| **Atlassian** | Jira and Confluence |
| **ClickUp** | Tasks and projects |
| **Notion** | Pages and databases |
| **Google Drive** | Documents and files |
| **Slack** | What was said in a channel |
| **Figma** | Designs and their measures |
| **Sentry** | Errors in your live app |

**See all of Claude's connectors** opens the whole list. Any of them can work, as long as it has something that only reads. Connectors are new here: we have tried real look-ups in Linear, and not yet in the others.

## Use it in the chat

Name the thing and where it is:

- *Build LIN-123.*
- *Read the page "Checkout rules" in Notion, then plan the change.*
- *What did we decide about the footer in the design channel on Slack?*

A look-up can take a few minutes, and uses a little of your plan.

## What it can and cannot do

- **It only reads.** A tool that does not say of itself that it only reads is never used. So Hamlet does not comment in Linear or mark an issue done there.
- **Only the orchestrator can ask,** through a separate run of Claude that has no files and no commands. Builders and reviewers have no connector.
- **Linear's issues are not listed on the Work page.** Name the one you want. To have a list there, [build it with a prompt](9-make-it-yours.md#take-tasks-from-somewhere-else).
- **Your sign-ins stay with Claude.** Hamlet does not see or keep them.

> **Leave your mail off,** and anything else that is private. Others can write what a connector gives back. If you also let agents read websites, with `internet`, a page made to trick them could get something private out. [More about this](6-safety-and-cost.md#issues-from-strangers).

## When a connector does not work

| You see | Do this |
|---|---|
| It is not in the list | Press **Look again**. This is also needed at times after you sign in to Claude again |
| "Claude is not signed in to with a plan on this computer" | Under **Logins**, on the same page, run the line it shows in a terminal, press **Read the levels again**, then **Start**. Then press **Look again** |
| "Hamlet pays by API key…" | Claude gives connectors only to a plan. [Paying for Claude](6-safety-and-cost.md#paying-for-claude) |
| "Needs a new sign-in on Claude's page" | Press **Sign in** beside it, then come back |
| "Has nothing that only reads" | Hamlet cannot use that one |
| "Did not answer" | Press **Look again** in a while |
| You cannot add it on Claude's page | In a Claude team, an owner may have to add it first |
| "This project is not on GitHub" | The remote that Hamlet lands on is somewhere else, so there are no issues to show |

Nobody has tried connectors on Linux or in WSL2 yet with a real Claude sign-in. [Tell us how it went](https://github.com/serpfire/hamlet-run/issues).
