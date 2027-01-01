# 6. Safety, privacy and cost

Agents run code on your computer. This page says what holds them, what does not, and what they cost.

[All pages](README.md) · Before: [Every setting](5-settings.md) · Next: [When something is wrong](7-problems.md)

## The short version

- Agents write only in their own copy of the code, temp folders and package caches.
- They cannot read the usual places where sign-ins are kept, and cannot push.
- **They can read the rest of your home folder.** Keep no passwords in loose files.
- Your code goes to the companies whose models you use, as when you use Claude Code yourself.
- Use it first on a repository you can afford to repair. It is an early version, with one security review and no outside audit.

## What agents can and cannot do

| | |
|---|---|
| Read SSH keys, cloud and Git sign-ins, the keychain or Hamlet's own keys, browser data, shell history | No |
| Read other files in your home folder | **Yes** |
| Write outside their own copy, temp folders and package caches | No |
| Push to GitHub, or commit | No |
| Reach the internet from a command | No, unless you list the site in `internet` |
| Look things up in a [connector](11-connectors.md) of your Claude account, such as Linear | Only the orchestrator, only to read, and only in those you switch on under **Connections** on **Settings** |
| Run while you sleep | Yes, until the work is done or your plan runs out |
| Start a GitHub issue you did not pick | No, unless you put it, its epic or its part of the app into [**Up next**](2-everyday-use.md#the-board) on **Work**. It then starts what that waits for too, and issues about that part that you open later |

<details>
<summary>What the sandbox is on each system</summary>

- **Mac:** the sandbox of macOS.
- **Linux and WSL2:** [bubblewrap](https://github.com/containers/bubblewrap). Hamlet does not start without it. Code that agents write has a `/tmp` and a network of its own, and does not see your other programs. In WSL2 it does not see your Windows drives, unless the project itself is on one: then it can read that whole drive.

Do not run Hamlet as root.

</details>

<details>
<summary>What runs outside the sandbox</summary>

- Your `deploys`, and the commands in `lookups`
- Hamlet itself, which commits, pushes and talks to GitHub with your own sign-in
- Claude Code and Codex, whose commands are held by their own sandboxes

</details>

<details>
<summary>Two settings that take protection away</summary>

- `"githubAccount": true` lets agents act on GitHub as you, pushing included. Leave it off.
- `"checkNetwork": true` lets your tests reach the internet, and so any code an agent wrote.

</details>

## The page

The page answers only on this computer, and only in a browser that opened the link with its key. Do not put it on the internet or share the link: whoever opens it can have agents run code on your computer. To open it from another machine of your own, see [More than one computer](9-make-it-yours.md#more-than-one-computer).

The key is in `~/.harness`. Delete the `.key` file there and start again to get a new one.

## Issues from strangers

On a public repository anyone can write an issue, and an issue can hold instructions meant for an agent. Hamlet marks issues by people who cannot push, and never starts one by itself. **Read it before you build it.**

The same goes for what a connector gives back: others may have written it, and the orchestrator is told to take it as information only. When agents may read websites, with `internet`, words like that could still mislead the orchestrator into putting something from a connector in the address of a page. Leave connectors that hold private things, such as your mail, off then.

## What leaves your computer

| To | What | When |
|---|---|---|
| Anthropic | The code and messages an agent works with | Always |
| OpenAI | The same | Only if you use Codex |
| GitHub | Your pushes, and what Hamlet says on issues | If your project is there |
| GitHub | A request for Hamlet's public list of changes, once a day, and each hour after one that fails. Nothing about you or your work is in it | Unless you turn off **Tell me about new versions** on **Settings**, under **More** |
| jsDelivr and Hugging Face | A request for the small model that tells what an issue means, once. Nothing about you or your work is in it | When Hamlet first compares your issues |
| The services you connected to Claude | What the orchestrator looks up there, through your Claude account | Only those you switch on under **Connections** on **Settings** |
| OpenRouter | The output of failed tests, and what the change touched. The title and text of two issues that come close in words or in meaning, and the comments under them when you combine the two or look at them under **Compare**, where the next two groups are read ahead | Only if you [keep a key](#paying-for-claude) named `hamlet-openrouter-api-key` |

Nothing goes to the makers of Hamlet. There is no account and no tracking. The list of changes is on GitHub and not on a site of ours, so nobody here sees who reads it.

## Paying for Claude

**With your plan** is the usual way. Hamlet uses the sign-in Claude Code has on this computer, and never sees it. **Today** shows how much is left. When it runs out, work waits and goes on by itself.

> Whether a plan may be used with a tool like this is not fully settled. Anthropic's [terms](https://code.claude.com/docs/en/legal-and-compliance) let you sign in to the unmodified Claude Code with your
> own plan, which is what Hamlet starts. The same page asks developers of tools to use API keys, does not let them route requests through a plan on behalf of their users, and says plans are for ordinary, individual use. Hamlet has no word from Anthropic on this.

**With an API key**, give Hamlet the key once. Both of these ask for it, so it stays out of your shell's history.

On a Mac, the keychain keeps it:

```sh
security add-generic-password -U -s hamlet-anthropic-api-key -a "$USER" -w
```

On Linux and in WSL2, a file that only you can read keeps it, in `~/.harness/keys`. Run this in Hamlet's folder:

```sh
node src/keys.ts hamlet-anthropic-api-key
```

Then add `"apiKeys": ["claude"]` to `harness.json` and start again. Set a spending limit in the [Anthropic Console](https://platform.claude.com) first.

**Codex** uses the sign-in of its own command. For an API key, run `printenv OPENAI_API_KEY | codex login --with-api-key`.

<details>
<summary>Use less</summary>

- Fewer agents at once: **Settings**, **More**, **Agents at once**. It lowers how fast you use the plan, more than how much.
- A smaller model for some work: `"models": { "claude": "sonnet" }`, and `"model"` for each reviewer.
- Fewer reviewers, and narrower `paths` for those you keep.
- Press **Pause all new work** on **Settings** when you leave. When it is not paused and has nothing to do, Hamlet asks its orchestrator now and then whether there is something to start: after 5 minutes, half an hour later, and then less and less often, down to every 4 hours. Pausing stops that too.

**Numbers** shows which step takes the most.

</details>

**Next:** [When something is wrong](7-problems.md)
