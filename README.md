# Hamlet

Hamlet runs a small team of coding agents on your Mac. You say what you want in a chat. It plans the work, runs Claude Code and Codex
side by side on it, reviews and tests each change, and lands on your main branch only what passes.

Hamlet is named in memory of **Hamlet Batista** (died January 2021), the founder of RankSense. He championed
automation and Python in SEO, and he was a mentor to many people in it.

Sponsored by [The SEO Community](https://theseocommunity.com).

It is a free side project and an early version. It runs on one Mac, for one person, and nothing about your work goes to us: there is no account and no
server of ours. Your code does go to the companies whose models you use.

## What is not proven yet

- **No agent has finished a real task in this version.** It is made from a private version that its author uses every day, but this copy has been
  tried only up to the first request.
- Paying by API key, and assigning and closing GitHub issues, are tested only with stand-ins for the real services.
- Three of the 680 tests, all in `test/github-relay.test.ts`, failed on the Mac it was made on. They cover `githubAccount`, a setting that is off.

Try it on the practice project first, and then on a repository you can afford to repair.

## What it does

- **Plans** a goal as a graph of small tasks, and starts what can go in parallel.
- **Keeps agents apart.** Each task has its own Git worktree, and agents' commands run inside the macOS sandbox.
- **Reviews and tests** every change. A serious finding goes back to the agent that built it, unless its own proof shows it to be wrong. One that
  is still open after the fix stops the change until it is settled.
- **Lands in batches.** The land queue tests changes together, finds the one that breaks a batch and takes only that one out.
- **Shows you the work.** Look at a screen while it is being built, comment on it or draw on it.
- **Works from GitHub Issues.** Pick an issue, and it is closed when its change has landed.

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

## Before you start

- A Mac with [Node 24](https://nodejs.org) or later and Git 2.45 or later
- [Claude Code](https://code.claude.com/docs/en/setup), signed in with your own Claude plan or paid for by an API key
- Codex, if you want it too
- The [GitHub CLI](https://cli.github.com), signed in, if you want issues and pull requests

## Try it

If you have not used Claude Code on this Mac, sign in to it once, in a terminal:

```sh
claude auth login
```

Then start Hamlet:

```sh
./start.sh
```

This opens Hamlet on a small practice project in `~/Hamlet/practice`. Ask for something in the chat, such as "make the heading green".
Practice counts against your plan's limits too.

## Use it on your project

```sh
node src/setup.ts path/to/your/repo
```

This makes `~/Hamlet/<name>` with a clone of its own and a first `harness.json`. Read that file before you start, above all
`landChecks`: **a change that passes them is pushed to your main branch.** Then run the line it prints.

## Paying for the models

Hamlet starts the `claude` and `codex` commands you installed, as they are. It has no sign-in of its own and does not switch between
accounts. Your use of each model is under your own agreement with its provider.

- **Claude** uses the sign-in Claude Code already has on this Mac, so your own plan. You sign in with Anthropic yourself: Hamlet never sees it.
- **Claude by API key** is the other way. Put `"apiKeys": ["claude"]` in `harness.json` and the key in the keychain, with the line below,
  which asks for it so that it stays out of your shell's history. Hamlet then never uses your plan: with no key, Claude's work stops and says so.

  ```sh
  security add-generic-password -U -s hamlet-anthropic-api-key -a "$USER" -w
  ```

- **Whether a plan is allowed is not fully settled.** [Anthropic's terms](https://code.claude.com/docs/en/legal-and-compliance) let you sign in to the
  unmodified Claude Code with your own plan, which is what Hamlet starts. The same page tells developers of tools to use API keys, and
  says that plans are meant for ordinary, individual use. Hamlet has no word from Anthropic on this. Use a key if that worries you, or for heavy use.
- **Codex** uses the sign-in of its own command. For an API key, run `printenv OPENAI_API_KEY | codex login --with-api-key`.
- **OpenRouter** is optional. With a key in the keychain as `hamlet-openrouter-api-key`, a model there is shown the output of failed tests, to
  tell a flaky one from a real one. Without that key nothing is sent.

## Staying safe

- The page answers only on this Mac, and only to a browser that opened the link with its key. Do not put it on the internet: whoever
  opens it can have agents run code here.
- Agents' commands, tests, previews and your project's setup run inside the macOS sandbox. They write only in their own worktree, temp
  folders and package caches, and cannot read the usual homes of sign-ins: SSH keys, cloud and Git credentials, the keychain, browser data
  and shell history. The list is `SECRETS` in `src/exec.ts`. **They can read the rest of your home folder**, so keep no secrets elsewhere.
- Agents cannot push. Only Hamlet does, after the checks. The setting `githubAccount` takes that protection away: it lets agents act on GitHub
  as you, so leave it off.
- Setup does not see your `~/.npmrc`, so private npm packages do not install yet. Hamlet runs no Git hooks of your project.
- A deploy command you set runs outside the sandbox, with your own access, once a change has landed.
- This has had one security review and no outside audit.
- On a public repository anyone can write an issue. Those by people who cannot push there are marked, and Hamlet never starts them
  by itself. Read one before you build it.

## harness.json

Only `name`, `repo` and `work` are required. A setting it does not know stops the start and is named. These are the ones to begin with:

| Setting | What it is |
|---|---|
| `setup` | Commands run once in each new worktree, such as `npm ci` |
| `allowChecks` | What a task's checks may start with |
| `quickChecks` | The checks of a small change that names none |
| `landChecks` | What a batch must pass before it is pushed |
| `reviewers` | Who reviews, with which `provider`, `focus` and `paths` |
| `preview` | How to start your dev server, so screens can be looked at. `PORT` is replaced |
| `deploys` | What to run after a landing, with `verify` and `undo` |
| `sources` | `"issue"` and `"pull"`, for GitHub's issues and pull requests |
| `rules` | `slots` is how many agents work at once |

All of them are described in `src/project.ts`.

## Working on Hamlet

`npm test` runs everything. `npm test -- test/issues.test.ts` runs one file.

## License

[MIT](LICENSE). Hamlet is not made, endorsed or sponsored by Anthropic or OpenAI. Claude is a trademark of Anthropic, and Codex of OpenAI.
