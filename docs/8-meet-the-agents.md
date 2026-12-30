# 8. Meet the agents

Who does what, and how to change what each one is told. No code needed.

[All pages](README.md) · Before: [When something is wrong](7-problems.md) · Next: [Make it yours](9-make-it-yours.md)

| Agent | What it does | What it is told |
|---|---|---|
| **Orchestrator** | Talks with you in the chat, plans the work, and settles what goes wrong. It changes no files | [`orchestrator.md`](../agents/orchestrator.md) |
| **Builder** | Does one task in its own copy of your code. Several work side by side | [`builder.md`](../agents/builder.md) |
| **Builder, on a screen** | The same agent, told more when its task changes what people see | [`screen-builder.md`](../agents/screen-builder.md) |
| **Reviewer** | Reads a finished change it did not write, and looks for defects | [`reviewer.md`](../agents/reviewer.md) |
| **Screen reviewer** | Judges pictures of the finished screen, without seeing the code | [`screen-reviewer.md`](../agents/screen-reviewer.md) |
| **Plan reader** | Reads a large plan before it is built | [`plan-reader.md`](../agents/plan-reader.md) |

[`code-rules.md`](../agents/code-rules.md) holds the rules for the code itself. The orchestrator, every builder and every reviewer of code get it. A change that breaks one of them comes back to its builder. What is only style is noted, unless your rule says that it is serious.

You always have an orchestrator and builders. The others work when your `harness.json` asks for them: `reviewers` for both kinds of reviewer, `planning.reader` for the plan reader.

## Tell an agent something

Make a folder `agents` beside your project's `harness.json`, and in it a file with the same name as the agent's:

```
~/Hamlet/<name>/
  harness.json
  agents/
    builder.md
```

Write in it what you would tell a new colleague:

```md
- Prices are in cents, never in dollars.
- Every new page needs a title and a description.
```

The agent gets it after its usual instructions, and where the two differ, yours goes first. You need no restart:

| Agent | Your change counts from |
|---|---|
| Orchestrator | Your next message |
| Builder | The next task that starts |
| Reviewer | The next review |

A file with a name that no agent has stops the next start, and the terminal says which names there are.

## Where to put what

| You want to | Use |
|---|---|
| Correct something in passing | Say it in the chat. Hamlet keeps it in **Memory** |
| Tell one kind of agent something | Its file in your `agents` folder |
| Give every agent a file you already have | [`guides.rules`](3-your-project.md#tell-every-agent-your-rules) |
| Have changes read for one more thing | Another reviewer, below |

## Add a reviewer

Each reviewer in `harness.json` has a `focus`, which says what it looks for, and `paths`, which say which changes it reads:

```json
"reviewers": [
  { "name": "general", "provider": "claude", "focus": "Look for real defects.", "paths": ["**"] },
  { "name": "words", "provider": "claude", "focus": "Look for text a customer would not understand.", "paths": ["web/**"] },
  { "name": "looks", "provider": "claude", "pictures": true, "focus": "It should feel calm and easy to read.", "paths": [] }
]
```

One with `"pictures": true` is a screen reviewer, and needs a [preview](3-your-project.md#show-hamlet-your-screens). Press Control-C and start again after a change to `harness.json`.

<details>
<summary>Change Hamlet's own instructions instead of adding to them</summary>

Edit the files in the `agents` folder of the `hamlet-run` folder you downloaded. That changes them for all your projects.

- Leave the words in double braces, such as `{{code_rules}}`. Hamlet puts the right text there. If one goes missing, the terminal names it, and Hamlet uses the text from before until you put it back. At a start, it stops.
- The note between `<!--` and `-->` at the top is for you. Agents do not see it.
- `git pull` may refuse to update a file you edited. Your own `agents` folder has no such trouble, so add there when you can.

</details>

<details>
<summary>What these files cannot change</summary>

They say how an agent should work, not what it may do. The sandbox, your checks, the review, and the changes that wait for your yes are held by code, whatever the files say. See [Safety, privacy and cost](6-safety-and-cost.md).

Hamlet also adds what depends on the moment, such as the task itself, what is in Memory, which switches are on, and whether you are there to look at a screen. A few short questions are in the code too: those to a second reader, who settles a disagreement, and what a reviewer is asked when it reads a fix.

</details>
