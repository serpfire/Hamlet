# What's new in Hamlet

Every update of Hamlet, the newest first. To get the newest, open **Update Hamlet** in [When something is wrong](docs/7-problems.md).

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
