# 7. When something is wrong

Ask first: write "What is stuck, and why?" in the chat. Hamlet looks at everything that is not moving and tells you.

[All pages](README.md) · Before: [Safety, privacy and cost](6-safety-and-cost.md) · Next: [Meet the agents](8-meet-the-agents.md)

## It will not start

| It says | Do this |
|---|---|
| `Hamlet needs Node 24.2 or later` | Install it from [nodejs.org](https://nodejs.org) |
| `Hamlet needs Git 2.40 or later` | [Update Git](https://git-scm.com/downloads). Ubuntu 22.04 and Debian 12 have an older one |
| `Hamlet needs claude` | [Install Claude Code](https://code.claude.com/docs/en/setup) |
| `Hamlet needs bwrap` or `socat` | Linux and WSL2: [install both](10-linux-and-windows.md#linux) |
| `The fence … cannot start` | Ubuntu: [allow it once](10-linux-and-windows.md#when-it-does-not-start) |
| `Hamlet needs WSL2` | Windows: [change your Linux to version 2](10-linux-and-windows.md#when-it-does-not-start) |
| `… is not a setting` | Fix that name in `harness.json`. [All of them](5-settings.md) |
| `… is not a Git repository` | Give the setup a folder that holds a Git repository |
| `it has no remote called origin` | Add one: Hamlet lands by pushing there |
| `EADDRINUSE` | Something else uses port 7340. Start with `PORT=7350 ./start.sh …` |

## Nothing happens

| You see | Why | Do this |
|---|---|---|
| "New tasks wait: this machine is at the edge…" | Your computer is busy or low on memory | Wait, or close something. [Let it take more](#my-computer-is-slow-or-nothing-starts) |
| "Nobody is signed in" | Claude Code has no sign-in | Run the line it shows, then press **Start** |
| "…has run out until…" | Your plan's limit is reached | It goes on by itself at that time |
| "You paused all new work" | You did, on **Settings** | Press **Start new work again** |
| A card on **Today** | It waits for you | Answer it |

## A change keeps coming back

Open it and read why, under its name. Three usual reasons:

1. **The checks fail on main too.** Then no change can pass. Ask: "Is main itself red? Fix that first."
2. **The request and a test disagree.** Say which is right: "Update the test, the new price is correct."
3. **The task is too big.** Ask: "Split this into smaller tasks."

## It did the wrong thing

- It is still being built: write to its agent, or press **Stop**.
- It landed: open it and press **Undo this change**.
- It keeps doing it: write "from now on, …", so that every agent is told.

<details id="my-computer-is-slow-or-nothing-starts">
<summary>My computer is slow, or nothing starts</summary>

Hamlet starts work only while your computer has room: below a set load, and with a quarter of its memory free. Move the line in `harness.json`:

```json
"room": { "loadPerCore": 2, "freeMemory": 0.15 }
```

The usual load is `1.2` a core. Higher lets more run at once and makes your computer slower. To go the other way, set fewer **Agents at once** on **Settings**, under **More**.

</details>

<details id="spotlight-or-fseventsd-is-busy">
<summary>Mac: Spotlight or fseventsd uses a lot of processor or memory</summary>

Agents and their tests write and delete many files, and macOS follows each one. In Activity Monitor you may see `mds_stores` and `mdworker`, which are Spotlight, or `fseventsd`, which notes every file change on your Mac.

Hamlet keeps Spotlight out of the agents' copies and the tests' temporary files: those folders end in `.noindex`, which it skips. Its clone of your project is still searched. To leave that out too, open **System Settings > Spotlight > Search Privacy** and add `~/Hamlet`.

Nothing keeps `fseventsd` out, so give it less to do:

- Set fewer **Agents at once** on **Settings**, under **More**.
- Let your tests start fewer workers, and never run them in watch mode.
- Write large test files once and share them, instead of making them again for every test.

What these programs use counts as used. So when they leave less than a quarter of your memory free, new work waits until it is back.

</details>

<details>
<summary>The page asks for a link</summary>

Open the link that `./start.sh` opened. It is kept in `~/.harness/<name>.url`:

```sh
open "$(cat ~/.harness/<name>.url)"
```

`open` is for a Mac. On Linux use `xdg-open` in its place. In WSL2, run `cat ~/.harness/<name>.url` and open what it prints in your browser on Windows, with `localhost` in place of `127.0.0.1`.

</details>

<details>
<summary>An agent cannot install or download something</summary>

Commands have no internet, apart from `setup`. Put what a project needs in `setup`, or list a site in `internet`. Private npm packages do not install yet, since setup does not see your `~/.npmrc`.

</details>

<details>
<summary>I closed the terminal, or my computer restarted</summary>

Start it again with the same command. It picks up where it was, and runs again what was cut off.

</details>

<details>
<summary>Update Hamlet</summary>

When a newer version is out, a card on **Today** says so and has the command for it. Or do it by hand: [What's new](../CHANGELOG.md) lists what each update changed. Press Control-C, then:

```sh
git pull --no-rebase origin main
./start.sh ~/Hamlet/<name>/harness.json
```

</details>

<details id="the-update-stopped">
<summary>The update stopped with an error</summary>

Your projects and settings are outside the folder that updates, so nothing of them is lost. Look at what it says, in Hamlet's folder:

| It says | Do this |
|---|---|
| `Your local changes … would be overwritten`, or `untracked working tree files would be overwritten` | You changed Hamlet's own code. Keep that on a branch of yours: `git switch -c mine`, then `git add -A` and `git commit -m "My changes"`. Then run the update again |
| `CONFLICT` or `Automatic merge failed` | The update and a change of yours touch the same lines. `git merge --abort` puts everything back as it was. Or ask Claude Code, opened in that folder, to settle it and keep what both sides meant |
| `couldn't find remote ref` | That version is still being published. Try again in a few minutes |
| `Hamlet needs Node 24.2 or later` | The update is in. Start Hamlet the way you always do |
| `EADDRINUSE` | Hamlet was still running. Stop it, then start it again |
| Anything else | Run the command again. If it stops again, paste what it says into Claude Code, opened in that folder |

After the first three, Hamlet starts as before with `./start.sh ~/Hamlet/<name>/harness.json`.

</details>

<details>
<summary>A change that was put in is not live</summary>

Hamlet can start itself again only when `./start.sh` started it. Otherwise stop it and start it the way you always do. A start script of your own can do it too: set
`HARNESS_AGAIN=1` for Hamlet, and start it again whenever it ends with 75.

</details>

<details>
<summary>Remove Hamlet</summary>

Stop it, then delete the folder you downloaded, `~/Hamlet` and `~/.harness`. On Linux and in WSL2 your API keys go with them. On a Mac, delete those you added:

```sh
security delete-generic-password -s hamlet-anthropic-api-key
```

`~/Hamlet` holds the history and any change that has not landed. Your own checkouts are not in it.

</details>

## Still stuck

[Open an issue](https://github.com/serpfire/hamlet-run/issues). Say what you asked for, what happened, and what the terminal shows. Leave out keys and private code.
