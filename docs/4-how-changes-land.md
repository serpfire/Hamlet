# 4. How changes land

No agent can push. A change reaches your main branch only through these five steps, in this order.

[All pages](README.md) · Before: [Your own project](3-your-project.md) · Next: [Every setting](5-settings.md)

| | Step | What stops it here |
|---|---|---|
| 1 | **Built** by an agent in its own copy of the code | It changed files outside its task |
| 2 | **Checked** by the task's own checks, and yours | A check fails |
| 3 | **Looked at**, if it changes a screen | You have not answered, or the agent has not looked |
| 4 | **Reviewed** by another agent | A serious finding is still open |
| 5 | **Landed** by the queue, together with other changes | `landChecks` fail |

What stops goes back to its agent with the reason. After three failed attempts Hamlet looks for the cause itself, and you get a card when it cannot settle it.

## The land queue

The queue takes the finished changes as one **batch**, puts them on top of the newest main, and runs your `landChecks` on them all together. If they pass, it pushes.

If one breaks the rest, Hamlet finds out which and sends only that one back. The others are tested again and land.

**Time**, on **Work**, says when each change goes live:

![The Time view: what goes live today, what comes after that, and what has no time yet](images/time.png)

<details>
<summary>The buttons for it</summary>

Open a change to find its buttons. Some are under **More**. **Pause landing** and **Freeze deploys** are under **Pause** on **Time**, and **Roll back** is on the batch.

| Button | What it does |
|---|---|
| **Hold** | Keeps one change back until you press **Release** |
| **Send back** | Returns it to its agent, with your words |
| **Remove from the line** | Takes it out of the queue. Its work is kept |
| **Try as it is** | Puts a returned change in line again, for when something else was at fault |
| **Open as a pull request** | Puts it on GitHub in place of landing it. Merging it there lands it |
| **Pause landing** | Nothing lands until you press **Resume landing** |
| **Freeze deploys** | Changes land, and none goes live until you unfreeze |
| **Roll back** | Takes a landed batch out of main |

</details>

<details>
<summary>Small changes go faster</summary>

A change of at most 40 lines in at most 4 files counts as small. It lands before the larger ones, and checks marked `"slow": true` run after it landed and not before. If one
of those fails, the change is taken out again.

Set the size with `small`, and name files that are never small with `small.risky`.

</details>

## The review

Reviewers see the change and the code around it, not the builder's reasons. For a serious finding they write a proof: a test or a command that shows the problem. Hamlet runs it.

- The proof shows the problem: the builder has to fix it.
- The proof shows there is no problem: the finding is dropped.
- There is no proof, or it did not run: the builder still has to fix it or answer it, and the reviewer judges that.

Minor findings are kept in a list, and stop nothing.

<details>
<summary>Add a reviewer of your own</summary>

```json
{ "name": "words", "provider": "claude", "focus": "Is every word on the screen plain and short?", "paths": ["web/**"] }
```

`focus` is what it looks for, and `paths` which changes it joins. With `"shadow": true` its findings are kept for you to compare, and never stop anything.

</details>

## Changes that wait for you

Name the files that need your own yes, such as database migrations:

```json
"rules": { "oneWay": { "paths": ["migrations/**", "src/billing/**"] } }
```

A finished change to one of them is **held**. You get a card that says what it does, usually within half an hour, and it lands when you approve it.

<details>
<summary>When a held change lands without a press of yours</summary>

A held change can also land on a yes you gave before, once a second agent agrees that your words cover it:

- You wrote it in the chat, such as "yes, change the billing page too".
- You answered a card about related work. To rule this one out, switch off **Answer your cards** on **Settings**.

</details>

## Flaky tests

When a test fails, Hamlet can run that file again by itself to see whether the failure is real. Tell it how in `reruns`:

```json
"reruns": [{ "check": "npm test", "run": "npx vitest run FILE" }]
```

<details>
<summary>What it does with the answer</summary>

A file that fails again is a real failure. For one that passes alone, a model is asked how likely it is that the change is at fault. That needs an
[OpenRouter key](6-safety-and-cost.md#what-leaves-your-computer). Without the key, the failure counts as real.

</details>

**Next:** [Every setting](5-settings.md)
