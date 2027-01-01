# 9. Make it yours

Hamlet is a start to build on. This page says what you can change, and has prompts to copy for what takes code.

[All pages](README.md) · Before: [Meet the agents](8-meet-the-agents.md)

## What do you want to change?

| You want | How | Code? |
|---|---|---|
| Other colors | [Pick a theme or make one](#change-the-colors) | No |
| Agents that know your rules | [Meet the agents](8-meet-the-agents.md#tell-an-agent-something) | No |
| Reviews for one more thing, such as accessibility | [Add a reviewer](8-meet-the-agents.md#add-a-reviewer) | No |
| Hamlet on your laptop, working on another computer | [More than one computer](#more-than-one-computer) | No |
| Two projects at once | [Start each on its own port](#two-projects-at-once) | No |
| Hamlet to read your issues in Linear or Jira, your pages in Notion, and more | [Add a connector](11-connectors.md) | No |
| Agents that can look up your data | [Give them a lookup](#let-agents-look-something-up) | A small script |
| A message when it needs you | [Prompt](#tell-me-when-it-needs-me) | Yes |
| A list of tasks from Linear, Jira or Trello on the **Work** page | [Prompt](#take-tasks-from-somewhere-else) | Yes |
| Another coding agent | [Prompt](#add-another-coding-agent) | Yes |
| Tests on a second computer | [Prompt](#run-tests-on-a-second-computer) | Yes |

## How to use the prompts

Paste them into Claude Code, opened in the `hamlet-run` folder you downloaded, and not into Hamlet's own chat. That chat works on your project.

```sh
cd hamlet-run
git switch -c mine
claude
```

`mine` is a branch for your changes, so an update cannot overwrite them. Change the words in CAPITALS before you send a prompt.

The prompts are starting points and have not each been tried. Read what comes back, run `npm test`, and try it on the practice project first.

## Change the colors

On **Settings**, under **Theme**, pick one: Navy, Daylight, Paper or High contrast, or one of four looks that each come light and dark: Snow, Ink, Iris and Bluebird. **Match this computer** changes between Navy and Daylight with your system's light and dark setting.

![Today in four themes: Snow, Bluebird, Ink dark and Iris dark](images/themes.png)

The choice is kept in the browser you are in, for one address. Two projects on different ports can have different themes, which is a quick way to tell them apart.

**To make your own,** use this prompt:

```text
Make me a Hamlet theme called FOREST: DARK GREEN BACKGROUND, CREAM TEXT, ORANGE FOR WHAT CAN BE PRESSED.
Copy the form of one block in ui/themes.css, but write it to ~/.harness/themes.css, and leave every other
file in that folder unread. Set each color the block sets. Keep text at a contrast of at least 4.5 to 1 on
every background it stands on, work the numbers out, and show them to me.
```

Then load the page again. Your theme is a button on **Settings** beside the others, and updates of Hamlet leave it alone.

<details>
<summary>What the file looks like</summary>

```css
:root[data-theme="forest"] {
  color-scheme: dark;
  --bg: #10201a;      /* the page */
  --deep: #0c1914;    /* the top row, and boxes you type in */
  --panel: #1a3027;   /* cards */
  --raise: #2a4a3d;   /* buttons */
  --chat: #14271f;    /* the chat */
  --hover: #233f34;
  --line: #6f9683;    /* the edge of a box you type in */
  --rule: #213a30;    /* thin lines between things */
  --ink: #e9e4d4;     /* text */
  --bright: #fffaf0;  /* headings */
  --mute: #aebfb2;    /* small print */
  --accent: #ffb070;  /* links, and what can be pressed */
  --on-accent: #1d0f02;
  --good: #7fe0a4;
  --warn: #ffd166;
  --bad: #ff9c93;
  --add: #1c4a30;     /* added lines of a change */
  --del: #57302b;     /* removed lines */
}
```

The name in quotes becomes the button. The other shades are made from these. The file can change anything the page shows, so use only one that you or your own agent wrote.

</details>

## More than one computer

They can be of different kinds, such as a Windows laptop and a Mac. **Nobody has tried the steps in this part yet.** They come from reading the code and the makers' own pages, so tell us [where they are wrong](https://github.com/serpfire/hamlet-run/issues).

| You want to | Today |
|---|---|
| Use Hamlet from a laptop while a desktop does the work | **Should work.** See below |
| Run Hamlet on two computers, on different projects | **Works.** Install it on each |
| Run Hamlet on two computers, on the same project | **Should work, with care.** See below |
| Have one Hamlet send its tests to a second computer | **Not in this version.** [Prompt](#run-tests-on-a-second-computer) |
| Have one Hamlet run agents on several computers | **No.** Agents always work on the one that Hamlet runs on |

### Use it from another machine

Hamlet answers only on the computer it runs on, so the other one needs a private way in. Never open the port on your router.

1. Let the computer that runs Hamlet take SSH connections, and turn that off when you no longer need it:
   - **Mac:** turn on **System Settings > General > Sharing > Remote Login**, for your own user only.
   - **Ubuntu or Debian:** `sudo apt install openssh-server`. To turn it off: `sudo systemctl disable --now ssh.socket ssh`
   - **Windows:** Hamlet is inside WSL2, which other machines do not reach by themselves. Use Tailscale, below, installed inside your Linux.
2. In its `harness.json`, add `ports` to the `preview` you have, and start Hamlet again. Keep your own `run` and `paths`:

   ```json
   "preview": { "run": "npm run dev -- --port PORT --strictPort", "paths": ["src/**"], "ports": [7401, 7402, 7403] }
   ```

3. On the laptop, run this and leave it open. It is the same on a Mac, on Linux and in PowerShell. `YOU` is your user name on the computer that runs Hamlet, and `HOST` its name or address: the Remote Login page shows it on a Mac, and `hostname -I` on Linux. If you start Hamlet with another `PORT`, put that number in place of both 7340s:

   ```sh
   ssh -L 7340:127.0.0.1:7340 -L 7401:127.0.0.1:7401 -L 7402:127.0.0.1:7402 -L 7403:127.0.0.1:7403 YOU@HOST
   ```

4. In a second terminal on the laptop, open the link. `NAME` is the `name` in your `harness.json`:

   ```sh
   open "$(ssh YOU@HOST 'cat ~/.harness/NAME.url')"
   ```

   On Linux, write `xdg-open` in place of `open`. In PowerShell:

   ```powershell
   Start-Process (ssh YOU@HOST 'cat ~/.harness/NAME.url')
   ```

   It may ask for the password again. The link holds the key to your Hamlet, so never send it in a message or an email.

The page works as it does at home. Only as many previews as you named ports stay open at once. Keep the computer that runs Hamlet awake: when it sleeps, the work stops.

<details>
<summary>From a phone, or away from home</summary>

A private network such as [Tailscale](https://tailscale.com/docs/reference/tailscale-cli/serve) gives your own devices a way in without opening anything to the internet. On the computer that runs Hamlet, once for its port and once for each preview port:

```sh
tailscale serve --bg --https=7340 7340
tailscale serve --bg --https=7401 7401
```

On Linux and in WSL2 these need `sudo`, unless you [let your own user do it](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission).

Then open the link from `~/.harness/NAME.url` with `https://` and that computer's Tailscale name in place of `http://127.0.0.1`. It holds your key, so do not send it in a message: keep it in your password manager, or AirDrop it from a Mac to your own iPhone. Use `serve` and never `funnel`, which is open to everyone. Everybody on your Tailscale network can reach the page, though only someone with the key gets in.

</details>

<details>
<summary>Two computers on the same project</summary>

Set the project up on each with `node src/setup.ts`. Each has its own agents, chat, Memory and queue, and they meet only at your Git remote. When one lands first, the other puts its changes on the new main and tests them again before it pushes.

- **GitHub issues:** put `"issue"` in `sources` on one of them only, or both may start the same one.
- **Deploys:** let your host deploy from main, or put `deploys` on one of them. That one deploys only after its own landings.
- **Work:** neither sees what the other is building, so give them different parts of the project.
- **Plans:** two computers with one Claude sign-in share its limits.

</details>

### Two projects at once

One computer can run several. Give each its own terminal and port:

```sh
./start.sh ~/Hamlet/shop/harness.json
PORT=7341 ./start.sh ~/Hamlet/blog/harness.json
```

Open each in its own browser, or in its own browser profile. In the same one, opening the second link signs you out of the first, since a browser keeps one key for an address, whatever the port. It also sends that key to anything else you open there, such as a dev server of your own, so a profile for Hamlet alone is the safest.

## Let agents look something up

A lookup is a command of yours that answers one question. It runs outside the sandbox with your access, so make it one that can only read.

```json
"lookups": [
  { "name": "orders", "run": "node /Users/you/lookups/orders.mjs", "about": "Counts of orders by day and status. Takes one SQL SELECT.", "for": ["orchestrator"] }
]
```

The question arrives as the last argument, and what the command prints is the answer. `for` is `"orchestrator"`, `"builder"` or both.

```text
Write a read-only lookup for Hamlet that answers questions about MY POSTGRES ORDERS DATABASE. Read
"lookups" in docs/5-settings.md and src/team.ts first. It gets one question as its last argument and prints
at most 30 lines. It must be impossible to write with it: use a database user that can only read, and refuse
anything but a single SELECT. Take the password from the keychain, or on
Linux from a file only I can read, and never print it. Put the script in
~/lookups, show me the lines for harness.json, and show me it refusing a DELETE.
```

## Prompts for what is not there yet

### Tell me when it needs me

```text
Write a small script that tells me when Hamlet needs me, with a NOTIFICATION ON THIS COMPUTER. Do not change
Hamlet itself. Read src/needs.ts and the /api/state and /api/events routes in src/service.ts. The link with
the key is in ~/.harness/NAME.url: send the key as the "harness" cookie, only to 127.0.0.1, and never print
or log it. Tell me once about each new item in "needs", by its title, and go on after Hamlet restarts. Send
nothing about my code to any outside service. Show me it working on the practice project.
```

### Take tasks from somewhere else

To have Hamlet read an issue that you name, [add its connector](11-connectors.md#add-a-connector) instead. This is for a list of its tasks on the **Work** page.

```text
Let Hamlet take tasks from LINEAR, as it does from GitHub Issues. Read the Source interface in
src/sources.ts, then src/issues.ts and its tests, which are the example to follow. Write one new file for the
new source, and add its name wherever "issue" is allowed in src/project.ts. Keep the API key as src/keys.ts keeps
the others. Treat the text of a task as untrusted, as issues are. Do not let Hamlet start these tasks by
itself: only the ones I pick on the Work page. Test it against a stand-in, not my real account, run npm test,
and add the setting to docs/5-settings.md.
```

### Add another coding agent

```text
Add GEMINI CLI as a third provider in Hamlet, beside Claude and Codex. Read the Worker interface in
src/ports.ts, then src/codex.ts and its tests as the example. Before you write any code, tell me from its
current documentation: whether it can go on with an earlier session, take a message while it works, give an
answer in a fixed form, and use Hamlet's tools over MCP. Its commands must be held by a sandbox at least as
strict as the one in src/exec.ts: if that cannot be done, stop and tell me. Then plan it, and wait for my yes.
```

### Run tests on a second computer

Half of this is in the code: `src/far.ts` sends a commit to another machine over SSH and waits for its answer. The program that answers there is missing, and the setting is refused.

```text
Finish Hamlet's support for a second computer that runs tests. src/far.ts is the half that asks. Read it, and how
src/checks.ts uses it, then write src/far-end.ts, the half that answers on the other one: one JSON question a
line on its input, and one answer line beginning with "hamlet:". It runs the command on a worktree of the
commit it was sent, inside the sandbox from src/exec.ts, and stops when its input closes. Then let "far"
through in src/project.ts. What lands must still be tested on this computer, and when the other one sleeps the
tests must run here instead. Test both ends on one computer first, over ssh to localhost, and write down how to
set up the second one, with an SSH key of its own that can run nothing there but this program.
```

### Something else

```text
I want to change Hamlet so that WHAT YOU WANT TO BE DIFFERENT. Read README.md, the guide in docs, and the
comments at the top of the files in src. Tell me first whether a setting, an agents file or a script outside
Hamlet can already do it. If not, give me the smallest change that would, which files it touches, and what
could break. Wait for my yes. Do not loosen the sandbox, the checks before a landing, or the changes that
wait for my yes.
```

## Try a change on past work

Whether other words, another model or a change to the code make Hamlet better is hard to see from a few tasks. Hamlet can do work again that you accepted already, once with
each version, and your own tests say which one solved it. A third of that work is kept hidden and is asked only once, so that a change that only fits what was looked at
does not pass.

First say in harness.json how one of your test files runs, such as `"tests": [{ "under": "test/", "run": "node --test FILE" }]`. Only work that changed such a test can be
done again. Then, in Hamlet's folder:

1. **Make the cases:** `node src/replays.ts <harness.json> make`. This uses no model, but it runs tests for hours.
2. **Ask for a run:** `node src/replays.ts <harness.json> ask --was <commit> --now <commit> --cases 10 --hamlet .` Hamlet says what it will most likely use, and the run waits for your yes on **Progress**.
3. **Start it:** `node src/replays.ts <harness.json> run --ask <number> --sign-in <folder>`. It can be stopped and goes on where it was.
4. **Look:** `node src/replays.ts <harness.json> show`.
5. **Ask the hidden ones:** if it looks better, do steps 2 and 3 once more with `--hidden --cases 100`. They answer only once for the same two versions.

- **The two versions** are named by their full commit ids: `git rev-parse HEAD` gives the installed one. Both have to be from 0.8 or later, and need the same packages as the installed one. `--plain` in place of `--was` compares with Claude Code alone.
- **`--hamlet`** is the clone that holds both, here the folder you are in. It is remembered.
- **`--sign-in`** is a folder in `~/.harness` with a Claude sign-in of its own, so that no agent can read what is said there. To make one, run `CLAUDE_CONFIG_DIR=~/.harness/sign-in claude` once and sign in.
- **Your own checkout** of the project holds the finished work, and Hamlet doesn't know where it is. Put `HARNESS_SHUT=<its full path>` before every `run` on this page, with a colon between two, or the agents could read the answers there.
- **Only Claude** can be counted here. Take reviewers and routes on Codex out of harness.json while this runs.

For the **reviewers** there is a quicker way. `node src/bank.ts <harness.json> pick` finds past changes with a known bug and clean ones like them, again without a model.
Then copy `agents/reviewer.md` from Hamlet's folder into a new folder and change it there, but leave the words in double braces. `ask`, `run` and `score` compare it with
today's: name it with `--now '{"name":"mine","folder":"<the new folder, by its full path>"}'`. Hamlet starts this one itself when you press **Allow** on **Progress**, and shows there what
came of it. Put `HARNESS_SHUT` before the `ask` then. Only with `--hidden` you start it yourself, with `run --ask <number> --sign-in <folder>`.

To look for **ideas** in finished tasks, use `node src/ideas.ts <harness.json> ask`, and `run --ask <number>` after your yes.

To look for a better **builder** for one suggestion on **Progress**, use
`node src/tries.ts <harness.json> ask --improvement <its number> --commit $(git rev-parse HEAD) --cases 10 --efforts low,high --hamlet .` Hamlet tries up to eight versions of what its
builder is told, and of its effort. `--models a,b` adds models. After your yes, start it with `run --ask <number> --sign-in <folder>`.

What these find is only a suggestion.

## Keep your changes when Hamlet updates

When a newer version is out, a card on **Today** says what is new. What you have to do yourself stands first, under **Before you update**. The card has the command to copy, and nothing updates by itself.

Your `harness.json`, your project's `agents` folder and `~/.harness/themes.css` are outside the download, so updates never touch them. For changes to Hamlet's own code, commit them on your branch and then:

```sh
git pull --no-rebase origin main
npm install
npm test
```

If Git reports a conflict, ask Claude Code to settle it and to keep what both sides meant.

Made something others would want? [Open an issue](https://github.com/serpfire/hamlet-run/issues) and say what it does before you send a large change.
