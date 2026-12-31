# Hamlet's guide

It is for Mac, Linux, and Windows with WSL2, and says so where they differ. Read only as far as you need. Each page starts with what everyone uses, and the details fold open.

| | Page | Read it when | Time |
|---|---|---|---|
| 1 | [Your first change](1-first-change.md) | You have just downloaded Hamlet | 10 min |
| 2 | [Everyday use](2-everyday-use.md) | You want to ask, watch, steer and answer well | 10 min |
| 3 | [Your own project](3-your-project.md) | The practice project worked, and you want it on real code | 15 min |
| 4 | [How changes land](4-how-changes-land.md) | You want to know what stands between an agent and your main branch | 8 min |
| 5 | [Every setting](5-settings.md) | You are looking something up in `harness.json` | – |
| 6 | [Safety, privacy and cost](6-safety-and-cost.md) | Before you point it at anything that matters | 6 min |
| 7 | [When something is wrong](7-problems.md) | It is stuck, slow or did the wrong thing | – |
| 8 | [Meet the agents](8-meet-the-agents.md) | You want to know who does what, or change what an agent is told | 4 min |
| 9 | [Make it yours](9-make-it-yours.md) | You want other colors, a second computer, or something Hamlet does not do yet | 8 min |
| 10 | [Linux and Windows](10-linux-and-windows.md) | You do not have a Mac | 5 min |
| 11 | [Connectors](11-connectors.md) | You want to connect GitHub, Linear, Notion, Slack or another service | 4 min |

## Hamlet in one minute

You write what you want in a chat. Hamlet splits it into small tasks and gives each to an agent with its own copy of your code. Your tests
run, another agent reviews, and a queue tests finished changes together before it pushes them to your main branch. You are asked only
about what is yours to decide.

## The words it uses

| Word | What it means |
|---|---|
| **Agent** | A Claude Code or Codex session that Hamlet started for one job |
| **Task** | One small piece of work, for one agent |
| **Swarm** | The tasks that together do what you asked for, and which waits on which |
| **Orchestrator** | The agent you talk to in the chat. It plans and decides, and writes no code itself |
| **Connector** | Claude's link to another service, such as Linear, in which Hamlet can [look things up](11-connectors.md) |
| **Quick change** | One small change with no plan |
| **Land** | To be pushed to your main branch |
| **Batch** | The changes the land queue tests and pushes together |
| **Live** | Landed, and deployed if you set up a deploy |
| **Sent back** | A change that failed something, and is with its agent again |
| **Held** | A change that waits for your yes |
