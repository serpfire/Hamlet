# Install Hamlet: steps for Claude

A person asked you to install Hamlet on their computer. Hamlet runs a small team of coding agents there. These steps get it running on a practice site, so none of their own code is touched.

This page is <https://hamlet.run/install.md>, and the same file is `INSTALL.md` in <https://github.com/serpfire/hamlet-run>. If you were given a summary of it, fetch the full text before you start.

## Rules for the whole install

- **Ask before you install, update or change anything on their system.** Say what it is, why Hamlet needs it, and the command. One question for everything that is missing is enough. Downloading Hamlet into its own folder is what they asked for.
- **Leave sign-ins to them.** Never ask for a password, key or code, and never read where those are kept.
- **Keep protections on.** Do not turn off a sandbox or a permission check, here or in Hamlet, and do not use `sudo` without their yes. When a protection stops a step, give them the command to run in their own terminal.
- **Do not set Hamlet up on their own code** until they have read the warnings in step 6 and said yes.
- If a step fails in a way this page does not cover, read `docs/7-problems.md` in the download. Then tell them what happened. Do not work around it.

## 1. Check that this is the right computer

Hamlet has to run on the person's own computer. If you are in a cloud session or a container, say so and stop: they need Claude Code on their computer.

| System | |
|---|---|
| macOS 13.5 or later | Go on |
| Linux | Go on. Tell them it is new there, and not yet tried with a real Claude sign-in |
| Windows, inside WSL2 | Go on, inside Linux. Tell them nobody has tried it on a Windows PC yet |
| Windows itself | Stop. Hamlet needs WSL2: `docs/10-linux-and-windows.md` has the steps, and they need a restart |

Do not install or run it as root.

## 2. Check what it needs

Only look at this point:

```sh
node --version        # 24.2 or later
git --version         # 2.40 or later
claude auth status    # "loggedIn": true
ls -d "/Applications/Google Chrome.app"                            # Mac
command -v google-chrome chromium chromium-browser bwrap socat     # Linux and WSL2: one browser, and both bwrap and socat
```

Tell them in a short list what is there and what is missing. Ask once before you install what is missing, in the way they already install things (nvm, Homebrew, apt), or from:

- Node: <https://nodejs.org>. If other projects use an older Node, add 24 beside it and leave their default alone.
- Git: <https://git-scm.com/downloads>
- Google Chrome: <https://www.google.com/chrome/>. Agents look at the pages they build in it. Hamlet starts without it, but then they cannot.
- `bubblewrap` and `socat`, on Linux and WSL2 only: `sudo apt install bubblewrap socat`
- The `claude` command: <https://code.claude.com/docs/en/setup>. The Claude desktop app alone does not add it.

If `claude auth status` says `false`, ask them to run `claude auth login` in their own terminal, and wait. If they would rather do it later, go on: Hamlet starts without it, and builds nothing until they have signed in and pressed **Start** beside Claude on its page.

## 3. Download it

Into their home folder, unless they name another place:

```sh
git clone https://github.com/serpfire/hamlet-run.git ~/hamlet-run
```

If `~/hamlet-run` is there already, do not delete it or write over it. If it is this repository, ask whether to update it with `git -C ~/hamlet-run pull --ff-only`.

## 4. Start it

It runs until it is stopped, so start it as a background task:

```sh
~/hamlet-run/start.sh
```

The first start downloads its packages into that folder, which takes about a minute, and makes a practice site in `~/Hamlet/practice`. Then it opens its page in their browser.

- **It names something that is missing:** go back to step 2.
- **`EADDRINUSE`:** something else uses port 7340, perhaps a Hamlet that is running already. Do not stop it. Ask, or start with `PORT=7350 ~/hamlet-run/start.sh`.
- **`The fence … cannot start`**, on Ubuntu: it needs a system setting. Show them `docs/10-linux-and-windows.md`, "When it does not start", and let them decide.
- **Your own sandbox stops it:** ask them to run the line in their own terminal.

## 5. Check that it runs

Wait for `harness is running on port …` in its output. Then:

```sh
curl -s -o /dev/null -w '%{http_code}\n' "$(cat ~/.harness/demo.url)"
```

`303` means that it runs. The link holds a key that lets whoever has it run code on this computer, so do not print it. If no page opened, give them the command that opens it: `open "$(cat ~/.harness/demo.url)"` on a Mac, `xdg-open` in place of `open` on Linux. In WSL2, they run `cat ~/.harness/demo.url` themselves and open the link in Windows, with `localhost` in place of `127.0.0.1`.

## 6. Tell them

Keep it short, and say all of this:

1. Hamlet is running, and where you put it.
2. **Try it:** write "Make the main heading of the page green" in the box at the bottom of the page. That uses their Claude plan.
3. It may stop when this Claude Code session ends. To start it again, they run `~/hamlet-run/start.sh` in a terminal and leave that open. Control-C stops it. If it still runs here, stop it here first. If Node 24 is not their default, give them the whole line that finds it, and try that line yourself.
4. **Before they use it on real code:**
   - What passes their checks is pushed to their main branch. With no tests, a review alone stands in between.
   - Agents run in a sandbox. They cannot push or read the usual places for sign-ins, but they **can read the rest of the home folder**.
   - Their code goes to the companies whose models they use.
   - Anthropic has not said that a Claude plan may be used with a tool like this. `docs/6-safety-and-cost.md` has what its terms say, and how to use an API key.
   - It is early, with no outside audit. The first project should be one they can afford to repair.
5. Offer to set up a project of theirs. Do step 7 only if they say yes after reading this.

## 7. Their own project, only after their yes

```sh
node ~/hamlet-run/src/setup.ts path/to/their/repo
```

It makes `~/Hamlet/<name>` with a clone of its own, and does not change their checkout. Then:

1. Read `docs/3-your-project.md`.
2. Show them `landChecks` in `~/Hamlet/<name>/harness.json`: what a change must pass before it is pushed to their main branch. Agree on it with them. If it is empty, say so plainly and suggest adding tests first.
3. Leave `githubAccount` and `checkNetwork` off. Both take protection away.
4. Stop the practice one, then start theirs: `~/hamlet-run/start.sh ~/Hamlet/<name>/harness.json`.
5. Suggest a first request that changes nothing: "Read the project and tell me what it does. Change nothing."

## Remove it

Stop it, then delete `~/hamlet-run`, `~/Hamlet` and `~/.harness`, after they say yes. `~/Hamlet` holds changes that have not landed. Other tools may keep files in `~/.harness` too, so look first.
