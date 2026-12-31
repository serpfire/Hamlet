# 3. Your own project

Hamlet pushes to your main branch, so take fifteen minutes to tell it what must pass first.

[All pages](README.md) · Before: [Everyday use](2-everyday-use.md) · Next: [How changes land](4-how-changes-land.md)

## Set it up

In the `hamlet-run` folder you downloaded:

```sh
node src/setup.ts path/to/your/repo
```

This makes a folder `~/Hamlet/<name>` with a clone of its own and a file `harness.json`. Your own checkout is not touched, then or later.

<details>
<summary>What the setup looks for</summary>

- The remote called `origin`, and its main branch
- `test`, `lint` and `typecheck` in your `package.json`, which become your checks
- A `package-lock.json`, for `npm ci`
- Codex, and a signed-in GitHub CLI when `origin` is on GitHub

It writes only what it found. Projects without a `package.json` get no checks, so add yours. With yarn, pnpm or bun, put the install command in `setup` yourself, such as `"setup": ["pnpm install --frozen-lockfile"]`.

With GitHub connected, Hamlet shows your open issues and [starts none until you choose](2-everyday-use.md#work-from-github-issues).

</details>

## Decide what must pass

Open `harness.json` and find `landChecks`. **A change that passes these is pushed to your main branch.**

```json
"landChecks": ["npm run lint", "npm test"]
```

With an empty list, a review alone stands between an agent and your main branch. If you have no tests yet, make writing some your first request, and add them here.

Then start it:

```sh
./start.sh ~/Hamlet/<name>/harness.json
```

A mistake in the file stops the start, and each one is named. After a change to the file, press Control-C and start again: nothing is lost.

## Start small

1. Ask a question first: "Read the project and tell me what it does. Change nothing."
2. Ask for one small change, and read it under **what changed** before you ask for more.
3. Put what agents keep getting wrong in **Memory**.

## Show Hamlet your screens

With `preview`, agents look at the screens they build, and you get [live previews](2-everyday-use.md#look-at-screens-while-they-are-built).

```json
"preview": {
  "run": "npm run dev -- --port PORT --strictPort",
  "paths": ["src/**"]
}
```

- `run` starts your dev server. `PORT` is replaced by a free port, so the server has to listen on the one it is given.
- `paths` are the files that change what a person sees.

<details>
<summary>My app needs data or a sign-in to show anything</summary>

- The dev server runs in the sandbox, and reaches only this computer. Set `"network": true` in `preview` if it needs the internet.
- `signIn` is a file with a saved [Playwright sign-in](https://playwright.dev/docs/auth) for a **test account**. Never use a real person's.
- `about` tells agents what they may do there, such as "Use the test shop only".

</details>

<details>
<summary>Other things you can set for previews</summary>

| Setting | Usual | What it is |
|---|---|---|
| `folder` | `"."` | Where `run` is started |
| `sizes` | `["1440x900", "390x844", "2560x1440"]` | The window sizes agents look at |
| `scheme` | `"light"` | `"light"` or `"dark"` |
| `guides` | `[]` | Files in your repo that say what good design is there |
| `minText` | `16` | The smallest text, in pixels, before an agent is told |
| `browser` | Chrome | The path of another Chromium browser. On Linux, Chromium, Edge or Brave is found by itself when Chrome is not there |
| `looks` and `most` | `2` and `8` | The fewest and the most versions an agent looks at |
| `ports` | any free one | The ports previews may use. Name them to [open previews from another machine](9-make-it-yours.md#more-than-one-computer) |
| `also` | `[]` | More ways to open a preview, each a button: `{ "label", "to", "has" }` |
| `behind` | `[]` | Those of `paths` that only bring data to a screen |
| `steers` | `[]` | Scripts that draw nothing, each by its exact path |
| `access` | none | A script of yours that lets agents look at the app signed in, and decides what they may read and change |

</details>

## Put it live

Without `deploys`, Hamlet is done when a change is on main. If your host deploys from main, that is all you need. To have Hamlet deploy:

```json
"deploys": [
  { "name": "site", "run": "npm run deploy", "verify": "npm run smoke", "undo": "npm run rollback", "paths": ["src/**"] }
]
```

It runs after a landing that changed `paths`. When `verify` fails, `undo` puts back what was live, and the batch comes out of main again.

A deploy command runs **outside** the sandbox, with your own access, as if you had typed it.

## Connect GitHub

Open **Settings**, and under **Connections** press **Connect** beside GitHub. Type the code it shows on GitHub's page. Your issues and pull requests are then on the **Work** page.

It needs the [GitHub CLI](https://cli.github.com), which keeps the sign-in. When that is signed in already, the setup turns GitHub on for you, with `"sources": ["issue", "pull"]` in `harness.json`. The switch on **Settings** goes before what stands there.

Hamlet starts no issue until you build it or [choose what comes first](2-everyday-use.md#work-from-github-issues).

## Connect Linear and other services

Hamlet can look things up in the connectors of your Claude account, such as an issue in Linear.

1. On **Settings**, under **Connections**, pick one under **Add another**. It opens on Claude's page, where you add it and sign in.
2. Come back to Hamlet, which finds it within a minute. If it does not, press **Look again**. Then switch it on.
3. Name the thing in the chat: *Build LIN-123*.

- **It only reads.** A tool of a connector that does not say of itself that it only reads is never used.
- **Only the orchestrator can ask,** through a separate run of Claude that has no files and no commands. Builders and reviewers have no connector.
- **It needs a Claude plan.** With an API key, Claude gives no connectors. In a Claude team, an owner may have to add it first.
- Each look-up uses a little of your plan.
- Issues in Linear are not listed on the **Work** page, and Hamlet does not mark them done.

## Tell every agent your rules

```json
"guides": { "rules": ["CLAUDE.md", "docs/style.md"] }
```

Agents get these files in full. They do **not** read your `CLAUDE.md` by themselves, nor your own Claude Code settings, hooks or MCP servers: only what you list.

To tell one kind of agent something, such as only the reviewers, see [Meet the agents](8-meet-the-agents.md#tell-an-agent-something).

<details>
<summary>A worked example</summary>

A web shop in one repository, with a server and a website:

```json
{
  "name": "shop",
  "repo": "repo",
  "work": "work",
  "setup": ["npm ci"],
  "allowChecks": ["npm test", "npm run lint", "npx vitest run"],
  "quickChecks": ["npm run lint"],
  "landChecks": [
    { "run": "npm run lint" },
    { "run": "npm test" },
    { "run": "npm run test:e2e", "paths": ["web/**"], "slow": true }
  ],
  "reviewers": [
    { "name": "general", "provider": "claude", "focus": "Look for real defects.", "paths": ["**"] },
    { "name": "security", "provider": "claude", "focus": "Look for ways in, leaked data and missing checks of who is asking.", "paths": ["server/**"] }
  ],
  "preview": { "run": "npm run dev -- --port PORT --strictPort", "paths": ["web/**"] },
  "guides": { "rules": ["CLAUDE.md"] },
  "sources": ["issue", "pull"],
  "rules": { "slots": 3, "oneWay": { "touches": ["migration", "billing"], "paths": ["server/migrations/**"] } }
}
```

Every setting is in [Every setting](5-settings.md).

</details>

**Next:** [How changes land](4-how-changes-land.md)
