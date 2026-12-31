# Hamlet

Hamlet runs a small team of coding agents on your own computer. You say what you want in a chat. It plans the work, runs Claude Code and Codex
side by side on it, reviews and tests each change, and lands on your main branch only what passes.

![An agent asks two questions about a new menu page. You answer on the page, click a price, write "Make the prices bold", and the prices turn bold](docs/images/preview.gif)

**Comment on the running app while it is being built.** Click a thing, say what you would change, and the agent that is building it changes it.

Free, open source, and early. It runs on one computer, for one person. There is no account, and nothing goes to the makers of Hamlet.

## Start in five minutes

**Have Claude Code already?** Paste this into it, on the computer you want Hamlet on:

```text
Install Hamlet on this computer by following https://hamlet.run/install.md
```

Claude checks what is missing, asks before it installs anything, and starts Hamlet on a practice site. It follows [this page](INSTALL.md). Or do it yourself:

| Your computer | How far it is tested |
|---|---|
| **Mac**, macOS 13.5 or later | Used every day on Apple silicon. Nothing in it needs Apple silicon, but no Intel Mac has tried it |
| **Linux** | New. Its own tests pass on Ubuntu 24.04. Not tried yet with a real Claude sign-in |
| **Windows**, inside WSL2 | New. Not tried on a Windows PC yet |

You need [Node 24.2](https://nodejs.org) or later, Git 2.40 or later, [Google Chrome](https://www.google.com/chrome/), and
[Claude Code](https://code.claude.com/docs/en/setup) signed in with your own plan. Linux and Windows need [two more packages](docs/10-linux-and-windows.md).

```sh
git clone https://github.com/serpfire/hamlet-run.git
cd hamlet-run
./start.sh
```

It opens on a practice site, so nothing of yours is touched. Ask for something, such as "make the heading green", and watch it land.

## Then, as far as you need

| | |
|---|---|
| [**Your first change**](docs/1-first-change.md) | What you see, step by step |
| [**Everyday use**](docs/2-everyday-use.md) | Ask well, comment on live previews, answer cards, build GitHub issues, undo |
| [**Your own project**](docs/3-your-project.md) | Set it up on real code |
| [**How changes land**](docs/4-how-changes-land.md) | What stands between an agent and your main branch |
| [**Every setting**](docs/5-settings.md) | The whole of `harness.json` |
| [**Safety, privacy and cost**](docs/6-safety-and-cost.md) | What agents can reach, what leaves your computer, plans and API keys |
| [**When something is wrong**](docs/7-problems.md) | It is stuck, slow or did the wrong thing |
| [**Meet the agents**](docs/8-meet-the-agents.md) | Who does what, and how to change what each one is told |
| [**Make it yours**](docs/9-make-it-yours.md) | Themes, more than one computer, and prompts for building what is missing |
| [**Linux and Windows**](docs/10-linux-and-windows.md) | Set it up there, and what is different from a Mac |
| [**Connectors**](docs/11-connectors.md) | Connect GitHub, and look things up in Linear, Notion, Slack and more |
| [**What's new**](CHANGELOG.md) | What each update changed |

## What it looks like

The pictures here and in the guide show the real app on a made-up bakery site. In many of them a script stands in for Claude's answers, so the times and token counts are not typical.

**Today** has what needs you on the left, the chat in the middle, and what is going on at the right:

![Hamlet at work on a small bakery site: a screen to look at on the left, the chat in the middle, and the agent at work on the right](docs/images/today-building.png)

| | |
|---|---|
| ![Five tasks joined by lines: two have landed, one is being built, and two wait for another task](docs/images/swarm-graph.png) | ![A drawing over a page: Cinnamon bun is circled, and an arrow points at it from the words "Put this one first"](docs/images/preview-draw.png) |
| **Swarms**: what runs side by side, and what waits for what | **Draw on a preview**: circle it, point at it, write beside it |
| ![Pictures of the finished menu page at computer and phone size](docs/images/task-screens.png) | ![Two changes being built, the room left for more, and the tokens used](docs/images/agents.png) |
| **A task**: its pictures, change, checks and review | **Agents**: who is at work, on what, and what it costs |

[Every page, and what it is for](docs/2-everyday-use.md#follow-along)

## How it works

```mermaid
flowchart TD
    ask["You ask for something in the chat"] --> plan["Hamlet plans it as small tasks"]
    plan --> agents["Agents build side by side, each in its own copy of the code"]
    agents --> check{"Checks and review"}
    check -- "fails: back to its agent" --> agents
    check -- "passes" --> queue{"Land queue tests the changes together"}
    queue -- "one breaks the rest: only that one goes back" --> agents
    queue -- "all pass" --> main["Your main branch"]
    main --> live["Deploy, if you set one up"]
```

1. **You ask.** Hamlet reads your code and splits the work into small tasks. Add "show me the plan first" to read the plan before anything runs.
2. **Agents build.** Each has its own copy of the code, so they work side by side without getting in each other's way.
3. **Each change is checked.** Your tests run and other agents review it. What fails goes back to the agent that built it.
4. **The queue lands it.** Changes that passed are tested together. When one breaks the rest, only that one is taken out.
5. **It is on your main branch,** and goes live if you set up a deploy. If the deploy's own check fails, it is undone.

## Before you use it on real code

- **What passes your checks is pushed to your main branch.** Read [Your own project](docs/3-your-project.md#decide-what-must-pass) first.
- **It starts an open GitHub issue only when you say so:** you build it, or put its epic under **What comes first**. [How that works](docs/2-everyday-use.md#work-from-github-issues).
- Agents run in a sandbox: the one of macOS, or bubblewrap on Linux and in WSL2. They cannot push or read the usual places for sign-ins, but **they can read the rest of your home folder**.
- Your code goes to the companies whose models you use.
- Anthropic has not said that a Claude plan may be used with a tool like this. [What its terms say](docs/6-safety-and-cost.md#paying-for-claude), and how to use an API key.

<details>
<summary>How far it has been tested</summary>

Hamlet is made from a private version that its author uses every day. On December 27, 2026 a fresh download of this one was tried on one Mac, on a
Claude Max plan, with two very small projects:

- A change asked for in the chat was built, reviewed and landed.
- A change that broke a test was tested by the land queue twice, sent back both times, and never reached main.
- A GitHub issue picked on the Work page was built and landed, and the issue was closed.
- An agent asked to try could not open SSH keys, the keychain, GitHub's sign-in, shell history or browser data, or write in the home folder.

On Linux, one small change went from request to landed on Ubuntu 24.04, with a stand-in for Claude's answers.

Not tried yet: a real Claude sign-in on Linux, a Windows PC, paying by API key, Codex, a deploy, and a project of real size. Three tests in `test/github-relay.test.ts` fail on
the Mac it was made on, because of a guard script around Git there. They cover `githubAccount`, a setting that is off.

</details>

<details>
<summary>Working on Hamlet</summary>

`npm test` runs everything, and `npm test -- test/issues.test.ts` one file. `test/docs.test.ts` checks that the guide's links work and that it names every setting.

</details>

## In memory of Hamlet Batista

Hamlet is named for **Hamlet Batista** (died January 2021), the founder of RankSense. He championed automation and Python in SEO, and he was a mentor to many
people in it.

Sponsored by [The SEO Community](https://theseocommunity.com).

## License

[MIT](LICENSE). Hamlet is not made, endorsed or sponsored by Anthropic or OpenAI. Claude is a trademark of Anthropic, and Codex of OpenAI.
