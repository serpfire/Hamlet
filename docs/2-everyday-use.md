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

**Command+Return**, or **Ctrl+Enter**, sends too. Return alone starts a new line. The buttons above your words make them bold, code, a list or a quote.

</details>

<details>
<summary>Send a picture, a file or a drawing</summary>

- **Attach**, paste or drop a file: pictures, PDF, text, Markdown, CSV, JSON or a log, up to 25 MB each.
- **Draw** opens a board to sketch on. The sketch goes with your message.

</details>

## Look at screens while they are built

When a task changes a screen, it shows up under **Work to preview**, often with a question or two. Press **See it and answer** to open that agent's own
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

A number beside **Today** means something needs you. Each card says what it is about, recommends one option, and says what happens if you do nothing. One card is open at a time. Answer it and the next one opens, or press another to go there first. What you wrote in a folded card is kept.

![A card that asks how big a discount should be, with a recommendation and what each choice would do](images/card.png)

Press an option, or write an answer of your own in the box below.

Some cards ask you to do something, such as running a command. Press **Done** when you have done it, or open the message in the chat that it comes from.

These are yours, and Hamlet asks: prices and spending, deleting data, giving anyone more access, what the product offers, and steps only you can do. The rest it
decides itself, and tells you.

## Follow along

| Page | What it is for |
|---|---|
| **Today** | All most people need |
| **Work** | [All your work](#the-work-page): what is next, being built, landing and live |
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

Hamlet measures each screen at phone size too. When a page slides sideways or a name is squeezed to a letter or two, and the agent's look before the
change shows that it was not so, that has to be mended before the change goes on. Words cut off at the side, buttons out of reach and very low
buttons are pointed out to the agent and stop nothing.

<details>
<summary>The other tabs</summary>

**Timeline** shows how long each step took:

![The Timeline tab: built, deployed and live](images/task-timeline.png)

**Diff** shows the lines it changed:

![The Diff tab, with the added lines of two files](images/task-diff.png)

**Brief** is what the agent was asked to do, **Messages** what was said to and by it, **Checks** the tests that ran, and **Review** what the reviewers found.

</details>

### The Work page

**Work** shows the same work in three ways. Hamlet remembers which one you used last.

| View | What it answers |
|---|---|
| **Board** | [Where does everything stand](#the-board), and what comes next? |
| **Swarms** | How far is each request? Open one for the map of its tasks, and to pause it, put it first, delete it, or show only it on the board |
| **Time** | When does it go live, and what has no time yet? |

Press any change to open it. On a wide screen it stands beside the work, so you can go from one to the next.

Three buttons at the top lead to the rest:

- **To sort:** pull requests and [issues that look alike](#issues-that-look-alike).
- **New work:** the [issues that are ready to build](#work-from-github-issues).
- **How many places are in use:** who is at work, whether there is room for more, and how many tokens went where.

![The room page: what is being built, the places that are free, and the tokens of the last day](images/room.png)

### Progress

**Progress** shows what was changed about Hamlet itself, and what came of each change: the tasks before it against the tasks after. A new model, effort or version of
Claude Code or Codex, and a new number of agents at once, stand there by themselves.

| It says | What that means |
|---|---|
| **Better**, **Worse** | The number moved further than it does by itself |
| **Better, at a cost** | It did, but something the change must not make worse went up: failed tries, changes sent back, builder time, or bugs that got past review |
| **Fewer**, **More** | Reviewers found fewer or more problems. That alone doesn't say whether the work got better |
| **No clear difference** | It could be luck, also after 200 tasks on each side, or after 100 where fewer came before it. Beside it stands how big a fall would have been seen |
| **Can't tell yet**, **Too early** | More tasks have to finish first |

A change that is clearly better is kept by itself, once the bugs that got past review are counted. For any other, you say whether it stays.

<details id="test-the-parts-of-hamlet">
<summary>Test the parts of Hamlet</summary>

**Parts of Hamlet** lists each rule for plans and each reviewer, with what it prevents, costs and catches. **Test without it** leaves one out of every second task.
**Test it**, under **In a test**, gives an idea that was built to every second task.

Hamlet looks after 100 and after 200 finished tasks on each side. Then you choose what stays. "No harm seen" does not mean there is none, so each result says how
small a rise would most likely have been seen.

**Test without it** stands only beside a part that is on and can be left out: a second reviewer, or a rule you switched on with [`planning`](5-settings.md). The last
reviewer who reads the code always stays.

</details>

<details id="let-hamlet-build-a-change-to-itself">
<summary>Let Hamlet build a change to itself</summary>

Press **Build this** beside an idea you accepted. Hamlet works in a copy, runs its tests and has a second agent read the change. It begins only while less than 60% of
your plan is used. Read what it made, then press **Put it in**. When the change touches what keeps agents in bounds or how results are measured, the page says so and
asks once more. Once the change is in, the same page shows the command that takes it out again. Copy it then.

</details>

<details id="when-a-new-model-comes-out">
<summary>When a new model comes out</summary>

Hamlet can try it on work it has finished already. Update Claude Code first, and [get past work ready](9-make-it-yours.md#try-a-change-on-past-work). Then, in Hamlet's folder:

```sh
node src/model-day.ts <harness.json> ask --old <model> --new <model> --commit $(git rev-parse HEAD) --hamlet .
```

That puts the first of four steps on **Progress**, with what it may use at most. Say yes there, and start it with
`HARNESS_SHUT=<your own checkout> node src/model-day.ts <harness.json> run --ask <number> --sign-in <folder>`. When a step is done, run the `ask` again for the next one, now
without `--commit` and `--hamlet`: the day keeps the version it began with. Each step waits for a yes of its own. The fourth is about the reviewers and needs
`node src/bank.ts <harness.json> pick` first.

At the end **Progress** says whether to switch and at which effort. **Keep the old one** means that no gain was shown, and not that there is none.

</details>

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

On **Work**, under **Swarms**, open one and press **Do this first**. Until you press **Stop doing this first**, only that swarm and quick changes start and land.

</details>

## Work from GitHub issues

[Connect GitHub](11-connectors.md#connect-github) first, if **New work** on **Work** shows no issues. Then tick what you want there under **Ready to build** and press **Build 1 as a swarm**. Hamlet plans it, assigns the issue to you when it starts, and closes it when its change has landed.

![The page New work, with the issues that are ready to build](images/work.png)

**Hamlet starts no issue until you choose.** To have it work through a list without asking you each time, put a part of your app, an epic or an issue into **Up next** on [the board](#the-board). When agents are free, it then starts issues from that list, the top one first, and what they wait for. That uses your plan, and what passes lands on your main branch.

To change what it may start:

| You want | Do this |
|---|---|
| Only what you pick | Leave **Up next** empty, or take everything off it. What has begun carries on |
| Nothing at all for now | Press **Pause all new work** on **Settings**. What you ask for waits too |
| No issues or pull requests on the page | Switch **GitHub** off on **Settings**, under **Connections** |

<details>
<summary>Issues that belong together or wait on each other</summary>

- An issue with sub-issues is an **epic**. On the list it stands for all that is in it. A part of your app there stands for every issue about it, also those that are opened later.
- An issue that is **blocked by** an open one is not ready, and is not offered.
- An issue with the label `parked`, or one that begins with `held-`, is never started by Hamlet itself, also when its epic or its part of the app is on the list. You can still build it.
- A label such as `P1` or `priority: high` moves an issue up among equals.
- An issue by someone who cannot push to the repository says so. Hamlet never starts one of those by itself. Read it before you build it.

</details>

### The board

**Board**, on **Work**, shows all your work in four columns. **Up next** is what Hamlet takes first, and then come **Building**, **Landing** and **Live**. Press **Later** to open what nobody has put in order yet. One square is one issue, and
an empty square is one that waits for other work, so the size of a pile says how much there is.

![The board by epic: what is up next, being built, landing and live](images/board.png)

To have something done sooner, open **Later** and drag its card into **Up next**, or press **Add to Up next**. Hamlet takes from the top. Drag the cards there to change the order, or back to **Later** to take one off. **Undo** stands at the foot of the page for a moment after each change. While it has something in it, Hamlet starts nothing else by itself.

Each card under **Later** is a part of your app. Press it to open it where it stands: first its smaller parts, then the single issues. Any of them can go into **Up next** by itself. A part that is up next takes in the issues about it that are opened later. Press an issue to read it, as
everywhere in Hamlet, or to put it or its epic first. If it is in the wrong part, choose another one there, and it stays in that.

If some of your issues have sub-issues, they are epics, and **Group by** at the top right can show the board by **Epic** instead. Each card says how much of its epic is live, and holds the smaller epics and issues in it. What is in no epic has a card of its own. **Up next** keeps its order
either way.

The dates say when something is done if Hamlet goes on as it did in the last two weeks. They are a rough guide.

At first the parts are the folders of your code. Press **Have Hamlet name the parts**, and Hamlet reads the app and names them the way you see them, such as its pages and features. To change the list later,
press **Change the list of parts** and say what should be different.

<details>
<summary>How it sorts</summary>

No model reads your issues for this. A title such as "Checkout: the total is wrong" or "fix(checkout): …", or a label with the name of a part, says which part an issue is about. Then the files it names, the
words of its title and the epic it is in say where. What none of this places stands under **Not sorted**. Issues by people who cannot push to your repository are left out.

If an issue in **Up next** waits for one in another part, that one is taken first. It stands in the same card, under **Has to be done first**.

To keep the list with your project instead, write it in a file and name that in [`map`](5-settings.md#agents-and-models).

</details>

### Issues that look alike

When open issues ask for the same thing, **To sort** on **Work** says how many under **Possible duplicates**. Press **Clean up** to see them all, and **Compare them one by one** to go through them. Each group gets one of three answers:
**Same work**, **Different work** or **Skip**. Nothing is closed before you press **Combine** at the foot of the list, and a group with no answer stays as it is.

- **Most likely the same** is marked as the same work already. Change any that is not.
- **Please check** is what Hamlet is not sure of. Press **Compare** first.
- **Partly the same** is two issues that ask for some of the same things, and each for something else too. Press **Make them one** or **Keep both**.
- **Cannot be combined yet** says why, such as that one is being built. You can leave these.

**Compare** puts two issues side by side. At the top you read how they differ and what each is about. Below that stands what is alike but not the same, what only one of them has, and what is the same in both.
Each thing is in plain words that your Claude or Codex wrote. Press **Exact words** to see what the issue itself says. That is one short call to Claude or Codex for each group you look at, sometimes two when you keep the other issue instead, and the same for the next two groups, so that they are there when you get to them.

Of the same work one issue stays open and asks for each thing once. What is ticked comes along, and you can untick what is not needed any more. What Claude or Codex would leave out is unticked
already, with the reason. With **Keep this one instead** the other issue stays open. In a larger group you can leave one out that is different work.

What came along and what you left out is written in a comment on the issue that stays, in its exact words. Each of the others is closed with a note that says where it went. What you marked as different work is not
shown again. **Undo**, under **Combined lately** and **Marked as different work**, takes either back.

Tick an issue under **Ready to build**, and **Goes well with what you picked** names others about the same part of your app. Tick those that fit, and one swarm does them all.

Hamlet also looks before it writes down or plans something new. If one of your issues asks for it already, it tells you which.

<details>
<summary>How it tells</summary>

Hamlet compares the words of all your open issues and the places in the code they touch, on your own computer. Those are the files and functions an issue names, and the files that a task for it is to
change. An issue that names a function counts for the file it is in. A small model, also on your computer, turns each issue into numbers that stand for what it means, so
that two that say the same in other words come out close. It is fetched once, 38 MB, and none of your text goes anywhere for it. Until it has read your issues the words count alone, and **To sort** says so.

Where that does not settle it, and you keep an [OpenRouter key](6-safety-and-cost.md#what-leaves-your-computer), another small model is asked how likely it is that the two are the same. The key
is your choice, and all of this works without one. Then the words decide, you judge the unsure groups yourself, more is there to pick from when you combine, and what is only close in meaning is shown when you or the orchestrator search, but holds
nothing up.
Issues by people who cannot push to your repository are left out.

</details>

<details>
<summary>Pull requests</summary>

With [GitHub connected](11-connectors.md#connect-github), **To sort** on **Work** lists the open pull requests. **Take it through the queue** sends one through the same review and queue as everything else.
Hamlet also finds those whose change is on main already and offers to close them.

</details>

## Memory

Write "from now on, always …" in the chat, or use the box on the **Memory** page. Every agent after that is told.

It holds three things: how you want things done, how the project works, and lessons Hamlet drew from its own mistakes. Press **Forget** to remove one.

![The Memory page, with one rule: prices always have two decimals](images/memory.png)

## Take something back

- **Not landed yet:** on **Work**, open the change and press **Send back** with what to fix, or **More** and then **Remove from the line**. While it is still being built, open the task and press **Stop**.
- **Landed:** open the task and press **Undo this change**. Hamlet takes it out of main, with what was built on it. On **Work**, **Roll back** does the same for a whole batch. Open it under **Batches**, in the column **Live**.

<details>
<summary>What an undo cannot do</summary>

It undoes code. It does not undo a change that a deploy made to a database, and Hamlet says so before you confirm. When later work changed the same lines, it
offers to have an agent build the undo.

</details>

**Next:** [Your own project](3-your-project.md)
