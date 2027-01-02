# 5. Every setting

`harness.json` describes one project. Most projects need only the first table.

[All pages](README.md) · Before: [How changes land](4-how-changes-land.md) · Next: [Safety, privacy and cost](6-safety-and-cost.md)

Only `name`, `repo` and `work` are required. Paths are read from where the file is. A setting that Hamlet does not know, or that is wrong, stops the start and is named. Changes take effect at the next start.

## The ones most projects use

| Setting | Usual | What it is |
|---|---|---|
| `name` | – | A short name, shown on the page |
| `repo` | – | Hamlet's own clone of your project |
| `work` | – | Where it keeps the agents' copies and its history |
| `main` | `"main"` | The branch it lands on |
| `setup` | `[]` | Commands run once in each new copy, such as `npm ci` |
| `allowChecks` | `[]` | What a task's own checks may start with, such as `npm test` |
| `quickChecks` | `[]` | The checks of a quick change that names none |
| `landChecks` | `[]` | What must pass before anything is pushed. [More](4-how-changes-land.md) |
| `reviewers` | `[]` | Who reviews. With none, nothing is reviewed |
| `preview` | none | How to start your app, for live previews. [More](3-your-project.md#show-hamlet-your-screens) |
| `deploys` | `[]` | What to run after a landing. [More](3-your-project.md#put-it-live) |
| `guides` | none | Files of yours for the agents: every one gets those in `rules`, and may open those in `skills`. [More](3-your-project.md#tell-every-agent-your-rules) |
| `sources` | `[]` | `"issue"` and `"pull"`, for GitHub. The **GitHub** switch on **Settings** goes before it. Hamlet starts no issue [until you choose](2-everyday-use.md#work-from-github-issues) |
| `guide` | `{}` | The **Guide** page. `false` takes it away. With `first`, the words of a change to ask for, it also leads someone new through that change, and `then` is what it offers next. Today then leaves out a provider that nobody is signed in to |
| `apiKeys` | `[]` | `["claude"]` to pay by API key. [More](6-safety-and-cost.md#paying-for-claude) |

## On the Settings page

These work at once, with no restart, and outlast one. Those marked with * are under **More**, at the bottom of the page:

| On the page | What it does |
|---|---|
| **Pause all new work** | Nothing new starts. What is going finishes and lands |
| **Agents at once** * | How many work side by side, from 1 to 30 |
| **Work in your areas goes first** * | Work in **Up next** starts before quick changes |
| **Do not ask you about screen changes nobody can see** * | Skips the question when a second reader agrees that nothing on the screen changed |
| **Tell me about new versions** * | Looks once a day whether there is a newer Hamlet, and shows a card on **Today**. [What it sends](6-safety-and-cost.md#what-leaves-your-computer) |
| **Logins** | How Claude and Codex are signed in to, and how much of each plan is left |
| **Connections** | [GitHub](11-connectors.md#connect-github) on the **Work** page, and the [connectors](11-connectors.md#add-a-connector) of your Claude account, such as Linear |
| **Theme** | The [colors](9-make-it-yours.md#change-the-colors), for the browser you are in |

![The Settings page: links to its parts, a button to pause all new work, and switches for what Hamlet may do by itself](images/settings.png)

<details>
<summary>What Hamlet may do by itself</summary>

| Switch | On, it may | At most |
|---|---|---|
| **Edit protected files** | Let one task change one text file under `.claude` | 10 a day |
| **Choose the model** | Pick the model for a task | 30 a day |
| **Answer your cards** | Let a held change go when an answer you gave about related work covers it | 10 a day |
| **Undo a live change** | Take out one landed change that does harm | 3 a day |
| **Read the live app's errors** | Watch the errors your app logs, if you set up `liveErrors` | 3 undos a day |
| **Run live steps you said yes to** | Run a step from your `steps` list, each time on your own yes to it | 30 a day |
| **Close or put off tracker items on your answer** | Take an issue out of the work, each time only on your answer about it. Shown where your tracker is Beads | 10 a day |
| **Combine tracker items on your answer** | Combine issues that ask for the same work, each time only on your plain yes in the chat | 60 a day |

All are on to begin with. You are told of each use.

</details>

## Agents and models

| Setting | Usual | What it is |
|---|---|---|
| `rules.slots` | `6` | How many agents work at once. The setup writes `2` |
| `rules.providers` | `{ "claude": 6, "codex": 2 }` | How many of each. Leave `codex` out if you have none |
| `rules.mainProvider` | `"claude"` | Who gets a task that names nobody |
| `rules.attempts` | `3` | Tries before a task stops. Hamlet looks into it first, and you get a card when it cannot settle it |
| `models` | `{}` | The model for each, such as `{ "claude": "sonnet" }`. Left out, the command's own |
| `efforts` | `{}` | How hard each provider's builders think, such as `{ "claude": "high" }`: `low`, `medium`, `high`, `xhigh` or `max`. Left out, the command's own |

<details>
<summary>More about agents</summary>

| Setting | Usual | What it is |
|---|---|---|
| `rules.routes` | `{}` | Which provider gets which kind of task |
| `rules.turns` | `8` | How often one attempt may be sent back before it counts as failed |
| `rules.turnMs` | `1800000` | The longest one turn may take, in milliseconds |
| `rules.helper` | none | Stronger models that take over a task whose review problems outlast its agent's fixes |
| `handoffAt` | `{ "default": 300000 }` | How many tokens a session holds before a fresh one takes over, by model |
| `internet` | `[]` | Sites a builder may read, each by its exact host. With any site here, the orchestrator may read them too and search the web, and on a Mac with the context-mode plugin for Claude Code it may read any public page |
| `github` | `false` | Lets a builder read public GitHub |
| `githubAccount` | `false` | Lets agents act on GitHub **as you**. Leave it off |
| `map` | none | A file beside harness.json with the parts of your app for [the board](2-everyday-use.md#the-board): `{"parts": [{"name": "Shop", "paths": ["app/shop/"], "parts": [{"name": "Basket", "paths": ["app/shop/basket/"], "words": ["cart"]}]}]}`. A part may have `names`, which are what a title or label calls it besides its name, `routes`, `paths` and `words`. Beside `parts`, `routes` names the line of an issue that holds its page, and `leaves` the line before files it only reads. A list that Hamlet wrote when you asked counts before this file, until you press **Use the project's list** on **Board** |
| `lookups` | `[]` | Commands that answer a question about live data. Each has `name`, `run`, `about` and `for` |

</details>

## Checks and landing

| Setting | Usual | What it is |
|---|---|---|
| `batch` | `6` | The most changes tested together |
| `small` | `{ "lines": 40, "files": 4, "risky": [] }` | What counts as small, and files that never do |
| `rules.oneWay.paths` | `[]` | Files whose changes wait for your yes |
| `rules.oneWay.touches` | see below | What makes an agent's question yours |
| `checkMinutes` | `20` | When a check that is still running is stopped |
| `checkNetwork` | `false` | Lets checks reach the internet |
| `reruns` | `[]` | How to run one failed test file by itself |

<details>
<summary>The parts of a check, a reviewer and a deploy</summary>

**`landChecks`:** a command as text, or an object:

| Part | What it is |
|---|---|
| `run` | The command. No pipes or `&&`: write a script for those |
| `paths` | Run it only when a change touches these |
| `slow` | For a small change, run it after landing and not before |
| `long` | It takes long, so a small change it is for rides with the others |
| `only` | How to run only some test files, with `FILES` in their place. It helps to find which change broke a batch |
| `off` | A name and a lighter command to run while the check is switched off |

**`reviewers`:** `name`, `provider`, `focus` and `paths`. Also `model`, `effort`, `smallEffort`, `lines` (join a change with a line that matches this pattern), `shadow` (never stops anything), `guards` (join every change to a guarded file) and
`pictures` (judges the last pictures of a screen, and not the code).

**`deploys`:** `name`, `run`, `verify`, `undo` and `paths`.

**`rules.oneWay.touches`** begins as `migration`, `login`, `tenant`, `billing`, `deletion` and `spending`.

</details>

<details>
<summary>Settings for large projects</summary>

| Setting | Usual | What it is |
|---|---|---|
| `buildChecks` | `[]` | Checks run on every task beside its own, before review |
| `setupWrites` | `[]` | Folders outside its copy that `setup` may write in, such as a shared set of packages |
| `generated` | `[]` | Files a script writes from your code. Hamlet writes them at landing, so no two changes clash on them |
| `tests` | `[]` | How to run one test file, by the folder it is in |
| `fileTimes` | none | A file with the seconds each test file may take |
| `unusedCode` | none | A command that lists tests of code nothing uses |
| `asks` | none | A script of yours that says which changes are yours to approve |
| `planning` | none | Extra demands on a plan before it is built, such as `hard`: its builder tries the hard cases before review. With `before`, a reviewer's proof that fails on a change also runs on the code from before it, and the finding says so when it passes there. `missed` is how many repairs a day also leave a test that would have shown the bug when it came in |
| `steps` | none | A fixed list of steps on your live app, and the command that runs them. Each run needs your own yes |
| `follow` | `[]` | Other checkouts, by their full path, whose copy of the main branch Hamlet keeps up to date |
| `trial` | none | Rules tried on every second task, to measure whether they help |
| `liveErrors` | none | How to read the errors your live app logs |
| `nightMoves` | none | The hour at which Hamlet tests its own landing with random presses, and how many times. For those who change Hamlet itself |
| `answers` | none | A folder for a log of every question Hamlet asked you |
| `decided` | `[]` | Files with what you decided before, for Hamlet to look up |
| `takes` | `[]` | Finished commits, by their full id, that may land as they are |
| `track` | none | Lets no work start that is not in your tracker |
| `turn` | none | A program that shares the main branch with another queue |
| `early` | `[]` | For [a second machine that runs tests](9-make-it-yours.md#more-than-one-computer), which this version does not have |
| `far` | `[]` | The same. It has to stay empty |
| `remote` | `"origin"` | The Git remote to land on |

Their exact form is in [`src/project.ts`](../src/project.ts).

</details>

## Your computer

| Setting | Usual | What it is |
|---|---|---|
| `room.loadPerCore` | `1.2` | No new work starts above this load for each core |
| `room.freeMemory` | `0.25` | Nor with less than this share of memory free |
| `room.sessionGb` | `12` | A session that takes more memory than this is ended |

<details>
<summary>More about room</summary>

| Setting | Usual | What it is |
|---|---|---|
| `room.cool` | `0.15` | How far under the line new work has to stay, so that landing has room |
| `room.testWidth` | `8` | How many workers a test run is taken to start |
| `room.widthEnv` | none | The variable that tells your tests how many to start |
| `room.landWait` | `10` | How many minutes a landing waits for room |

Hamlet moves the line itself by what its own test runs show, one step a day at most.

</details>

**Next:** [Safety, privacy and cost](6-safety-and-cost.md)
