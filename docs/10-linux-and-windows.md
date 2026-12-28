# 10. Linux and Windows

Hamlet runs on Linux, and on a Windows PC inside WSL2, which is Linux run by Windows. There is no version for Windows itself.

[All pages](README.md) · Before: [Make it yours](9-make-it-yours.md) · Then: [Your first change](1-first-change.md#start-it)

> **This is new.** On Ubuntu 24.04 its own tests pass, and one small change went from request to landed with a stand-in for Claude's answers. Nobody has tried it yet with a real Claude sign-in, with Codex, or on a Windows PC. [Tell us how it went](https://github.com/serpfire/hamlet-run/issues).

## Linux

1. Install Git and the two programs that fence in the code agents write. On Ubuntu or Debian:

   ```sh
   sudo apt install git bubblewrap socat
   ```

   Ubuntu 24.04 and Debian 13 have a new enough Git. On older ones, [get Git 2.40 or later](https://git-scm.com/downloads/linux).

2. Install [Node 24.2](https://nodejs.org) or later. Ubuntu's own package is older.
3. Install [Google Chrome](https://www.google.com/chrome/) or Chromium, which agents use to look at the screens they build.
4. Install [Claude Code](https://code.claude.com/docs/en/setup), and run `claude auth login`.

Then go on with [Your first change](1-first-change.md#start-it). Use your own user, and never root.

## Windows

You need Windows 11, or Windows 10 version 2004 or later.

1. Open PowerShell as administrator, run this, and restart:

   ```powershell
   wsl --install
   ```

2. Open **Ubuntu** from the Start menu. Do everything from here on in that window.
3. Follow the steps for [Linux](#linux) there. The Node, Git, Claude Code and Chrome you have in Windows do not count.
4. Stay in your Linux home folder, where Ubuntu opens, and go on with [Your first change](1-first-change.md#start-it). The page opens in your browser on Windows.

<details>
<summary>You had WSL already</summary>

Run `wsl -l -v` in PowerShell. Your Linux must show version 2.

</details>

<details>
<summary>Where to keep your projects</summary>

In the Linux home folder, and not under `/mnt/c`. Files there are slow, and agents can read the whole drive that a project is on. A project in the Linux home folder keeps your Windows drives out of their sight.

</details>

## What is different from a Mac

| | Mac | Linux and WSL2 |
|---|---|---|
| Sandbox | The one of macOS | bubblewrap |
| API keys | In the keychain | In `~/.harness/keys`, which only you can read. [Add one](6-safety-and-cost.md#paying-for-claude) |
| `githubAccount` | Lets agents use GitHub as you, when you turn it on | Does nothing. Hamlet still reads your issues and pushes finished work |
| Opening the page | By itself | By itself. With no desktop, the terminal shows the link |

## When it does not start

**`The fence … cannot start`:** Ubuntu 23.10 and later stop bubblewrap until you allow it. [Claude Code's page](https://code.claude.com/docs/en/sandbox-troubleshooting#apparmor-restriction-stops-bubblewrap) has the few lines to run.

**`Hamlet needs WSL2`:** in PowerShell, run `wsl -l -v` for the name of your Linux, then `wsl --set-version <name> 2`.

Anything else: [When something is wrong](7-problems.md).
