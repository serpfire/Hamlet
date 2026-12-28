# 7. When something is wrong

Ask first: write "What is stuck, and why?" in the chat. Hamlet looks at everything that is not moving and tells you.

[All pages](README.md) · Before: [Safety, privacy and cost](6-safety-and-cost.md)

## It will not start

| It says | Do this |
|---|---|
| `Hamlet needs Node 24 or later` | Install it from [nodejs.org](https://nodejs.org) |
| `Hamlet needs claude` | [Install Claude Code](https://code.claude.com/docs/en/setup) |
| `… is not a setting` | Fix that name in `harness.json`. [All of them](5-settings.md) |
| `… is not a Git repository` | Give the setup a folder that holds a Git repository |
| `it has no remote called origin` | Add one: Hamlet lands by pushing there |
| `EADDRINUSE` | Something else uses port 7340. Start with `PORT=7350 ./start.sh …` |

## Nothing happens

| You see | Why | Do this |
|---|---|---|
| "New tasks wait: this machine is at the edge…" | Your Mac is busy or low on memory | Wait, or close something. [Let it take more](#my-mac-is-slow-or-nothing-starts) |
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

<details id="my-mac-is-slow-or-nothing-starts">
<summary>My Mac is slow, or nothing starts</summary>

Hamlet starts work only while your Mac has room: below a set load, and with a quarter of its memory free. Move the line in `harness.json`:

```json
"room": { "loadPerCore": 2, "freeMemory": 0.15 }
```

The usual load is `1.2` a core. Higher lets more run at once and makes your Mac slower. To go the other way, set fewer **Agents at once** on **Settings**, under **More**.

</details>

<details>
<summary>The page asks for a link</summary>

Open the link that `./start.sh` opened. It is kept in `~/.harness/<name>.url`:

```sh
open "$(cat ~/.harness/<name>.url)"
```

</details>

<details>
<summary>An agent cannot install or download something</summary>

Commands have no internet, apart from `setup`. Put what a project needs in `setup`, or list a site in `internet`. Private npm packages do not install yet, since setup does not see your `~/.npmrc`.

</details>

<details>
<summary>I closed the terminal, or my Mac restarted</summary>

Start it again with the same command. It picks up where it was, and runs again what was cut off.

</details>

<details>
<summary>Update Hamlet</summary>

Press Control-C, then:

```sh
git pull
./start.sh ~/Hamlet/<name>/harness.json
```

</details>

<details>
<summary>Remove Hamlet</summary>

Stop it, then delete the folder you downloaded, `~/Hamlet` and `~/.harness`. If you added keys, delete them too:

```sh
security delete-generic-password -s hamlet-anthropic-api-key
```

`~/Hamlet` holds the history and any change that has not landed. Your own checkouts are not in it.

</details>

## Still stuck

[Open an issue](https://github.com/serpfire/hamlet-run/issues). Say what you asked for, what happened, and what the terminal shows. Leave out keys and private code.
