# 2. Everyday use

Ask in plain words, look at screens while they are built, answer the cards, and leave the rest to it.

[All pages](README.md) · Before: [Your first change](1-first-change.md) · Next: [Your own project](3-your-project.md)

## Ask well

Say what should be different for the person who uses your app. You need not name files.

| Instead of | Write |
|---|---|
| Fix the form | The sign-up form accepts an email with no @. It should say what is wrong, under the box. |
| Improve the menu page | On a phone the prices on the menu page wrap onto a second line. Keep each on one line. |
| Add tests | Nothing tests the total of an empty basket. Add a test for it. |

Three phrases that change what it does:

- **"Show me the plan first"**: it plans, and builds nothing until you press **Start it**.
- **"From now on, …"**: it remembers this and tells every later agent. See [Memory](#memory).
- **"Only look, change nothing"**: it answers from the code.

<details>
<summary>Send or Quick change?</summary>

**Send** goes to the orchestrator, which decides how to do it. **Quick change** makes what you wrote into one small task at once, with no plan. Use
it for a wording, a color or a small bug you can describe in a sentence. It is checked and reviewed like all else.

</details>

<details>
<summary>Send a picture, a file or a drawing</summary>

- **Attach**, paste or drop a file: pictures, PDF, text, Markdown, CSV, JSON or a log, up to 25 MB each.
- **Draw** opens a board to sketch on. The sketch goes with your message.

</details>

## Look at screens while they are built

When a task changes a screen, it shows up under **Screens to look at**, often with a question or two. Press **See it and answer** to open that agent's own
version of your app.

![A preview of a menu page with a question about its columns and two answers to pick from](images/preview-question.png)

Pick an answer, or say what you would change. Your answers go to the agent at once, and the change waits for your look before it lands.

**To change anything else on the page,** press **Comment**, click the thing, and write:

![A comment on one price that says to make the prices bold](images/preview-comment.png)

The agent gets your words with the exact spot. The page shows its change when it is made, and a number marks where you commented:

![The same page with every price in bold, and a number 1 where the comment was](images/preview-after.png)

The bar counts a comment until its agent marks it done. When it is right, press **Done**.

<details>
<summary>Draw on the page</summary>

**Draw** lays a board over the page. Circle something, or put an arrow on it and write beside it. The agent gets the picture, what is
written on it, and what each arrow points at.

![A drawing over the menu page: Cinnamon bun is circled, and an arrow points at it from the words "Put this one first"](images/preview-draw.png)

</details>

<details>
<summary>When you are away or asleep</summary>

Press **I am going to bed**, or write "good night". From then on agents settle the look of screens themselves, and nothing waits for you to look. Press **I am up**
when you are back. What is yours to decide still waits.

</details>

<details>
<summary>I see no previews</summary>

Previews need the `preview` setting, which says how to start your app. The practice project has one. For yours, see
[Your own project](3-your-project.md#show-hamlet-your-screens).

</details>

## Answer the cards

A number beside **Today** means something needs you. Each card says what it is about, recommends one option, and says what happens if you do nothing.

![A card that asks how big a discount should be, with a recommendation and what each choice would do](images/card.png)

Press an option, or write an answer of your own in the box below.

These are yours, and Hamlet asks: prices and spending, deleting data, giving anyone more access, what the product offers, and steps only you can do. The rest it
decides itself, and tells you.

## Follow along

| Page | What it is for |
|---|---|
| **Today** | All most people need |
| **Work** | Your GitHub issues and pull requests, and what comes first |
| **Swarms** | Each request as a graph of tasks. Click a task to see its change, its checks and its pictures |
| **Land queue** | What is about to land, in which batch, and what landed before |
| **Agents** | Every session on your computer. Open one to watch it live, or stop it |
| **Numbers** | What matters most now, how long each step takes, and where the time goes |
| **Progress** | Whether Hamlet itself gets better at your project |
| **Memory** | What every agent is told about your project |
| **Guide** | Everything Hamlet can do, with a way to each. To leave it out, set [`guide`](5-settings.md) to `false` |
| **Settings** | Pausing, how many agents work, what Hamlet may do by itself, and what it is connected to |

Press `/` or Command-K on any page to search the chat, tasks, choices, files and issues.

In many of the pictures below a script stands in for Claude's answers, so the times and token counts are not typical.

### A swarm

Tasks with nothing before them start together. The rest wait for the ones their lines come from. Press **Full screen** to see it all:

![Five tasks joined by lines: two have landed, one is being built, and two wait for another task](images/swarm-graph.png)

### A task

Click a task's name anywhere to open it. **Screens** has the pictures its agent took of its own work, at computer and phone size:

![The Screens tab of a task, with the menu page at computer and phone size](images/task-screens.png)

<details>
<summary>The other tabs</summary>

**Timeline** shows how long each step took:

![The Timeline tab: built, deployed and live](images/task-timeline.png)

**Diff** shows the lines it changed:

![The Diff tab, with the added lines of two files](images/task-diff.png)

**Brief** is what the agent was asked to do, **Messages** what was said to and by it, **Checks** the tests that ran, and **Review** what the reviewers found.

</details>

### Agents

Who is at work, whether there is room for more, and how many tokens went where:

![The Agents page: two changes being built, two places free, and the tokens of the last day](images/agents.png)

<details>
<summary>Numbers and search</summary>

**Numbers** opens with an audit: what matters most now, which bugs got past Hamlet, and where the time went. Below it stands how long a change takes from ready to live, and how busy your computer is:

![The Numbers page: how many bugs got past, how long a change takes, and the tokens for each task](images/numbers.png)

Search finds words in tasks, swarms, the chat and more:

![A search for "menu", with tasks, a swarm and chat messages](images/search.png)

</details>

<details>
<summary>Change your mind about a task</summary>

Open the task by clicking its name anywhere. There you can write to its agent, change what the task is, stop it, retry it when it failed, or drop it. What you
write to an agent that is at work reaches it at once.

</details>

<details>
<summary>Work on one thing only</summary>

On **Swarms**, open one and press **Focus on this**. Until you press **Lift the focus**, only that swarm and quick changes start and land.

</details>

## Work from GitHub issues

[Connect GitHub](11-connectors.md#connect-github) first, if **Work** shows no issues. Then tick what you want there under **Ready to build** and press **Build 1 as a swarm**. Hamlet plans it, assigns the issue to you when it starts, and closes it when its change has landed.

![The Work page, with one issue ready to build](images/work.png)

**Hamlet starts no issue until you choose.** To have it work through a list without asking you each time, add an epic under **What comes first** on **Work**. When agents are free, it then starts issues from that list, the top one first, and what they wait for. That uses your plan, and what passes lands on your main branch.

To change what it may start:

| You want | Do this |
|---|---|
| Only what you pick | Leave **What comes first** empty, or take everything off it. What has begun carries on |
| Nothing at all for now | Press **Pause all new work** on **Settings**. What you ask for waits too |
| No issues or pull requests on the page | Switch **GitHub** off on **Settings**, under **Connections** |

<details>
<summary>Issues that belong together or wait on each other</summary>

- An issue with sub-issues is an **epic**. Epics are what you put in **What comes first**.
- An issue that is **blocked by** an open one is not ready, and is not offered.
- An issue with the label `parked`, or one that begins with `held-`, is never started by Hamlet itself, also when its epic is on the list. You can still build it.
- A label such as `P1` or `priority: high` moves an issue up among equals.
- An issue by someone who cannot push to the repository says so. Hamlet never starts one of those by itself. Read it before you build it.

</details>

<details>
<summary>Pull requests</summary>

With [GitHub connected](11-connectors.md#connect-github), **Work** lists the open pull requests. **Take in** sends one through the same review and queue as everything else.
Hamlet also finds those whose change is on main already and offers to close them.

</details>

## Memory

Write "from now on, always …" in the chat, or use the box on the **Memory** page. Every agent after that is told.

It holds three things: how you want things done, how the project works, and lessons Hamlet drew from its own mistakes. Press **Forget** to remove one.

![The Memory page, with one rule: prices always have two decimals](images/memory.png)

## Take something back

- **Not landed yet:** on **Land queue**, press **More** beside the change, then **Remove**, or **Send back** with what to fix. While it is still being built, open the task and press **Stop**.
- **Landed:** open the task and press **Undo this change**. Hamlet takes it out of main, with what was built on it. On **Land queue**, **Roll back** does the same for a whole batch.

<details>
<summary>What an undo cannot do</summary>

It undoes code. It does not undo a change that a deploy made to a database, and Hamlet says so before you confirm. When later work changed the same lines, it
offers to have an agent build the undo.

</details>

**Next:** [Your own project](3-your-project.md)
