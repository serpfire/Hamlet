# What's new in Hamlet

Every update of Hamlet, the newest first. To get the newest, open **Update Hamlet** in [When something is wrong](docs/7-problems.md).

## 0.9 · January 1, 2027

**New**

- **[Today is a command center](docs/1-first-change.md).** You can run nearly everything from this one page, with far less to read at once.
  - **Decide, on the left.** One question is open at a time. Answer it and the next one opens, or press another to go there first. What you wrote in a folded one is kept. A plan you asked to see first waits here too, as a card where you read it, start it or dismiss it. Under the questions are the work to preview and what shipped.
  - **Talk, in the middle.** Three buttons above the message box begin a talk for you. **Scope new work** asks for a plan first, and nothing starts before your yes. **Research** looks into something, or says what should come next, and starts nothing. **Move the queue** asks what slows the work down, and changes nothing.
  - **See, on the right.** The queue has five stages: what waits for you, up next, being built, being tested and landing. Press a stage to see what is in it. Up next shows the order the work really starts in, and you can move any of it to the front. Your plans stand open under the queue, and goals, speed and the rest are under **More**.
- **[The board by epic](docs/2-everyday-use.md#the-board).** If some of your issues have sub-issues, choose **Epic** at **Group by**, at the top right of the board. Each card says how much of its epic is live, and holds the smaller epics and issues in it. A closed card says when a change in it needs you or has stopped. Hamlet remembers your choice on each device.
- **A real editor in every message box.** Lists, bold, code and quotes show as you write them, and the buttons above your words make them. Hamlet and its agents get what you wrote as plain text or Markdown.

**Changed**

- **Return alone now starts a new line.** [**Command+Return**, or **Ctrl+Enter**, sends](docs/2-everyday-use.md), and so does the button. Before, Return sent in the chat and in some other boxes. The first box you click into says so, once.
- The reply that opens when you select words, and the comment box on a preview, are wider and have more room to write in.
- **Settings** has links to its parts that stay at the top while you scroll. Each one is an address you can keep or send.
- The menu stands in the middle of the top row on a wide window.
- Work that you put first also goes first when you have not sorted your app into areas.

**Fixed**

- Hamlet no longer wakes its orchestrator when there is nothing to start. It did so after five idle minutes and about nine times over a day, also in a project with no issues to work from, and each time used tokens to find nothing. Now it looks in code first, which uses none.

## 0.8 · January 1, 2027

**New**

- **[Clean up duplicate issues](docs/2-everyday-use.md#issues-that-look-alike), by what they mean.** Two issues can ask for the same thing in quite different words, and then it gets built twice. Hamlet looks through all your open issues and lists those that look like the same work. You find them on **Work**, under **To sort**.
  - **How it finds them:** it compares their words, the files and functions they touch, and what they mean. A small model works out the meaning on your own computer. Hamlet fetches it once, 38 MB.
  - **With or without a key:** none of this needs one. Without a key, issues that are close only in meaning come up when you search, and are not listed as duplicates. If you keep an [OpenRouter key](docs/6-safety-and-cost.md#what-leaves-your-computer), the text of two issues that come close goes there, and a second small model says how likely it is that they are the same. The likely ones go on the list too.
  - **Compare** puts two issues side by side, in plain words written by your own Claude or Codex: how they differ, what only one asks for, and what both do.
  - **Combine** keeps one issue open that asks for each thing once. You choose what comes along, also from two issues that only partly ask for the same. The others are closed with a note that says where they went.
  - **Undo** takes it back. Nothing is deleted, and nothing is combined without your yes.
  - **Before new work:** Hamlet stops before it writes down or plans something your issues ask for already, and says which one it is.
- **[A board of all your work](docs/2-everyday-use.md#the-board).** **Board**, on **Work**, shows every issue by where it stands: Later, Up next, Building, Landing or Live. It is sorted by the parts of your app, and one square is one issue, so you see at a glance where the work piles up. Drag a part or a single issue into **Up next**, and Hamlet works in that order. What has to be done first is taken first. The parts are the folders of your code until you ask Hamlet to name them the way you see them on the screen.
- **[A phone check for every screen](docs/2-everyday-use.md#a-task).** A page can look fine on a wide screen and be broken on a phone. So Hamlet measures each screen an agent looks at, at the width of a phone. A change that makes the page slide sideways, or squeezes a name to a letter or two, is mended before it goes on. Words cut off at the side and buttons out of reach are pointed out to the agent.
- **Find out what makes Hamlet better, on your own project.** You no longer have to guess whether a rule, a reviewer or a new model is worth its cost. Each of these asks you on **Progress** before it uses a model for it, says what it may use at most, and stops there.
  - [Test a part](docs/2-everyday-use.md#test-the-parts-of-hamlet): every second task goes without one rule or reviewer, or has a new idea, and Hamlet says what got better or worse. **Parts of Hamlet** lists what each one prevents, costs and catches.
  - [Do past work again](docs/9-make-it-yours.md#try-a-change-on-past-work): two versions of Hamlet, or Hamlet and Claude Code alone, do tasks you accepted before. The tests you accepted then say which is better.
  - [Try a new model](docs/2-everyday-use.md#when-a-new-model-comes-out) on past work beside the one in use. Hamlet says whether to switch and at which effort, and never switches by itself.
  - Try the reviewers on past changes with a known bug, or have finished tasks searched for ideas.
- **[Hamlet can build a change to itself](docs/2-everyday-use.md#let-hamlet-build-a-change-to-itself).** Press **Build this** beside an idea on **Progress**. Hamlet builds it in a copy, runs its tests and has a second agent read it. Nothing changes until you press **Put it in**, and the page shows the way back.
- **Learn from bugs that got past.** When a bug is repaired, its builder names the test that would have shown it, and Hamlet runs that test on the change that brought the bug, to see that it really would have. When one kind keeps coming back, Hamlet can build a check against it, which goes in only when you say yes. This is off at first. To switch it on, set `missed` under [`planning`](docs/5-settings.md) to a number of repairs a day.
- `efforts` in harness.json sets [how hard each provider's builders think](docs/5-settings.md#agents-and-models).
- **Progress** lists a new model, effort or version of Claude Code or Codex, and a new number of agents at once, among the changes by itself, with what came of it.
- A change on **Progress** shows [what it must not make worse](docs/2-everyday-use.md#progress), and by how much its number was promised to fall.
- An issue opens with the same head and **Brief** as a task, and says there where it stands, what it needs first and which part of your app it is about.
- Tick an issue under **New work** and Hamlet shows what goes well with it, so that one swarm can do it all.
- A test with which a reviewer shows a problem can also run on the code from before the change. When it passes there, the finding says so, since the change then most likely made the difference. Switch that on with `before` under [`planning`](docs/5-settings.md).

**Changed**

- Hamlet has a new icon: a portrait of Hamlet Batista, [whom it is named for](https://hamlet.run).
- **Work** is one page now. Work, Board, Swarms, Land queue and Agents showed much of the same five times over. [The new page](docs/2-everyday-use.md#the-work-page) shows it as a board, by swarm or by time, with far fewer words, and all that the five could do is still there. Your old links to them still work.
- A change opens beside the work on a wide screen, so you can go from one to the next.
- **Progress** keeps a change that is clearly better by itself, once the bugs that got past review are counted. For any other you say whether it stays.
- `./start.sh` starts Hamlet again by itself after a new version of it was put in.
- With an [OpenRouter key](docs/6-safety-and-cost.md#what-leaves-your-computer) kept, the text of two issues that come close in words or in meaning goes there too, to tell whether they are the same. Without the key nothing goes.
- **Progress** calls far fewer changes better or worse by luck. A number has to move further than it does by itself, and "No clear difference" says how big a fall would have been seen. Results from before may read differently.
- When reviewers find fewer problems, **Progress** says "Fewer", and "Better" only when no more bugs got past them.
- Under In progress, a stopped task now says whether it needs you or Hamlet is on it. Before, it said it needed help also when nothing was asked of you.
- A change that the orchestrator holds back for a reason no longer asks you to let it land. **Today** shows it only when it has been held for 12 hours without a time set for it, and then advises to ask whether the reason is over.
- When a provider has to be signed in to again, Today says so in color, with a link to Logins.
- When the orchestrator asks you in the chat for something only you can do, such as running a command, it stands on **Today** as a card too. The card opens the message, and goes away once you answer it or it is no longer needed.

**Fixed**

- The orchestrator can read an issue by its number again. Before, it was told that the number is none of your issues.
- **Undo** takes out the change you asked for, also when the connection broke just as it landed, and all of it when it landed in two parts. Before, it could take out another one, or only the last part. When somebody had put the same change on the main branch by hand, Hamlet says that it can't take it out.
- A landed change whose deploy failed goes live once you resume landing. Before, it could stay out without a word when a slow check ended in between.
- Hamlet no longer stops when your Git host cannot be reached during a deploy and a slow check ends meanwhile.
- While deploys are frozen, a deploy that failed before is not tried again. It goes out when you lift the freeze and landing is not paused.
- A change that you took out while a deploy had stopped stays out of your app when you resume the queue. Before, resuming put it back. It also goes out at once now, and no longer waits until you resume.
- Resuming takes up everything that had stopped, one after the other. Before, it took up only the last, and an undo could be forgotten.
- A change that you took out while a rollback stood still stays out of your app when that goes on. Before, it could come back.
- **Roll back** takes out a whole batch with what was built on it later, and tells the agents your reason. Before, what was built on it stayed, and the reason could get lost.
- When you put a change back in line while its agent is at work on it, the newer version takes its place. Before, the older one could land without Hamlet knowing it.
- Hamlet says that a change is live once your app has it, also after a skipped deploy or a second freeze.
- Two reviews or builders that begin at the same moment no longer get in each other's way in Git. Before, one of them could stop with an error.

## 0.7 · December 30, 2026

**New**

- **Connections**, on **Settings**, is where you connect what is outside Hamlet, without editing a settings file.
- **GitHub:** press **Connect**, type the code on GitHub's page, and your issues and pull requests are on the **Work** page. It needs the [GitHub CLI](https://cli.github.com). A switch takes them off again.
- **Linear, Notion, Slack and others:** the orchestrator can [look things up](docs/3-your-project.md#connect-linear-and-other-services) in the connectors of your Claude account, so you can write *Build LIN-123* in the chat. It only reads, and each is off until you switch it on. It needs a Claude plan, and is new.
- **Add another**, on the same page, lists connectors that help with building software. Each opens on Claude's page. Once you have added one and come back, Hamlet finds it.

**Changed**

- Codex agents no longer get the MCP servers and plugins in your own Codex settings, nor the apps connected to your ChatGPT account. Agents get only what you give them in Hamlet, as those on Claude already did.

**Fixed**

- When the browser that takes the pictures of your app closes, Hamlet opens a new one. Before, every look failed until you started Hamlet again.

## 0.6 · December 30, 2026

**Changed**

- To leave out the Guide page, set `"guide": false` in `harness.json`. Leaving `guide` out no longer does that.

**Fixed**

- **Guide**, in the row at the top, is there for everyone who updates, on the practice site and on your own project. Before, only a project set up with 0.4 or later had it.
- The walkthrough is there on a practice site from before 0.4 too. If you have built something there already, start it from **Guide**, and it leads you through a new change.
- On such a practice site a small change now waits for your look before it lands, as it does on a new one.
- In Safari, the box that opens when you select words is as tall as what is in it, and no longer as tall as the window.

## 0.5 · December 30, 2026

**New**

- Four more looks, each light and dark: Snow, Ink, Iris and Bluebird. Pick one on **Settings**, under **Theme**.

**Changed**

- The Graphite theme is gone, because its greys looked brown. If you use it, you get Iris dark, a dark grey with a little purple. Nothing for you to do.

**Fixed**

- Hamlet can save a builder's work on a computer where Git is set up to refuse `git add --all`. Before, every change failed there, and a builder could not see its own page. For a change that failed because of this, press **Try again** on its card.
- Files with letters such as é or 日 in their names are saved correctly when a change holds very many of them.
- When your computer refuses to save finished work, that work waits, and is no longer sent back to its builder. A card tells you what refused it, and all of it goes on by itself once that is over.
- Hamlet tries to save a file of its own when it starts, so you hear of such a computer before an agent has worked for nothing.

## 0.4 · December 29, 2026

**New**

- A first start on the practice site leads you through one real change, in four steps. **Guide**, in the row at the top, lists everything else Hamlet can do. For your own project, add `"guide": {}` to `harness.json` to see that page.
- Hamlet tells you when a newer version is out: what is new, what you have to do first, and the command to update. It sends nothing about you, and you can [turn it off](docs/5-settings.md).
- Numbers opens with an audit: what matters most now, which bugs got past Hamlet, and where the time and the cost went.
- The orchestrator can search the web, so its advice can name a source. This is off until you list a site under [`internet`](docs/5-settings.md).
- The orchestrator's answers are shorter and easier to scan. When something is yours to decide, it ends with one clear question.
- Once you have chosen what comes first, the orchestrator also looks for loose ends when places are free: work that seems finished and was never closed.
- Two tasks can change separate parts of the same file at the same time.
- A builder can run your project's own checks before it finishes, so fewer changes come back.
- Suggested improvements have a number each, and can be searched and grouped.
- Two more rules for plans, off until you set them under `planning` in `harness.json`. With `hard`, builders try the hard cases before review. With `seen`, a fault that people would see is never treated as minor.
- For your own project, `steps` in `harness.json` lists fixed steps on your live app. Each run needs your own yes.

**Better**

- Reviewers now hold work to [your own rules for code](docs/8-meet-the-agents.md) too, if you added any. Before, they did not get them.
- Your yes to a change that was held for you still counts when only its tests changed since, so you are not asked twice.
- Your goals stand in front of the orchestrator in every session, and it says so when work pulls away from them.
- Reviewers remember what they read when they look at a fix, and are shown only the files that belong to it.
- Nearby tests do not run again on work that has not changed since they passed.
- A quick change that turns out to touch a screen gets the rules for screens at its first look, so fewer come back for their looks.

**Fixed**

- A command that hangs no longer makes a builder's finished work count as failed.
- Finished work is only called a clash with your main branch when landing would find one too.
- A long path, link or table no longer makes a column on Today scroll sideways.
- A review of all of Hamlet's code found mistakes, and they are fixed. If you use an older version, please update.

## 0.3 · December 29, 2026

**New**

- Your Claude can install Hamlet for you: paste one sentence into Claude Code. [What it does](INSTALL.md).

## 0.2 · December 28, 2026

**Changed**

- With GitHub Issues connected, Hamlet no longer starts on open issues by itself, which could use up your plan. It starts none until you build one on the Work page, ask for it in the chat, or put an epic under What comes first.

## 0.1 · December 27, 2026

The first version, and what followed it that day.

**New**

- A small team of coding agents on your own computer. Claude Code and Codex build side by side, you comment on live previews, and only what passes review and tests lands.
- Hamlet runs on Linux, and on Windows through WSL2. This is new: its own tests pass on Ubuntu 24.04, and nobody has tried it yet with a real Claude sign-in or on a Windows PC.
- Five color themes: Navy, Graphite, Daylight, Paper and High contrast, or one that follows your computer's light and dark setting. A theme of your own goes in `~/.harness/themes.css`.
- Each agent's instructions are in a plain file, and your project can [add to them](docs/8-meet-the-agents.md).
- A [user guide](docs/README.md), from a first change to every setting, with pictures of each page.

**Changed**

- Claude uses your own plan by default. An API key still works if you want one.
- Git 2.40 is enough.

**Fixed**

- An answer from a second computer is no longer cut off at the wrong letter.
- A Chrome that does not start fails its own test and no longer holds up the whole run.
