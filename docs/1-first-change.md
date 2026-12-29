# 1. Your first change

In ten minutes you will have Hamlet running, and a change built, reviewed and landed on a practice site. Nothing of yours is touched.

[All pages](README.md) · Next: [Everyday use](2-everyday-use.md)

## Get ready

> **Claude can do this part.** Paste into Claude Code: `Install Hamlet on this computer by following https://hamlet.run/install.md`. Then go on at [Ask for something](#ask-for-something).

You need a Mac with macOS 13.5 or later, Linux, or a Windows PC with WSL2. **On Linux or Windows, [start here](10-linux-and-windows.md)** and come back for the next step. On any of them you need these four things:

1. [Node 24.2](https://nodejs.org) or later
2. Git 2.40 or later
3. [Claude Code](https://code.claude.com/docs/en/setup), signed in with your own plan
4. [Google Chrome](https://www.google.com/chrome/), which agents use to look at the screens they build

<details>
<summary>Check that you have them</summary>

```sh
node --version
git --version
claude auth status
```

The first should say `v24.2` or higher, the second `2.40` or higher, and the third `"loggedIn": true`. If it says `false`, run `claude auth login`.

</details>

<details>
<summary>Pay by API key and not with a plan</summary>

See [Safety, privacy and cost](6-safety-and-cost.md#paying-for-claude). You can switch at any time.

</details>

## Start it

```sh
git clone https://github.com/serpfire/hamlet-run.git
cd hamlet-run
./start.sh
```

The first start fetches its packages, which takes about a minute. Then the page opens in your browser. If it does not, the terminal shows the link. Keep the terminal open: Hamlet runs
until you press Control-C there.

## Ask for something

Write in the box at the bottom, and press **Send**:

> Make the main heading of the page green.

![The Today page: what needs you on the left, the chat in the middle, and what is going on at the right](images/today-building.png)

- **Left:** what needs you, screens to look at, and what shipped.
- **Middle:** the chat. You write here, and Hamlet reports here.
- **Right:** who is working, what is about to land, and how much of your plan is left.

## Watch it go

You will see it move from *Being built* to *Being checked*, *Being reviewed* and *In line to land*. When it is done it stands under **Shipped**.
Press **what changed** there to read the change.

That took between one and nine minutes when we tried it. Most of the longer time was a busy computer: Hamlet waits when your computer has no room.

<details>
<summary>What just happened</summary>

1. The orchestrator read the project and started one task.
2. An agent got a copy of the code of its own, changed one line, and looked at the page in Chrome at several sizes.
3. The project's checks ran, and a second agent reviewed the change.
4. The land queue tested it once more on top of the newest main, and pushed it.

The practice project is in `~/Hamlet/practice`. Its "GitHub" is a folder beside it, so nothing leaves your computer but what Claude reads.

</details>

## Now something larger

> Turn this into a small site for a bakery. A menu page with six items and prices, an opening hours section on the home page, and a footer with a link to both on every page. Show me the plan first.

"Show me the plan first" makes Hamlet stop before it builds. Open **Swarms** to see the plan, and press **Start it** when you like it.

![A plan of two tasks, where the second waits for the first, with a Start it button](images/swarm-plan.png)

**Next:** [Everyday use](2-everyday-use.md) shows how to steer it while it works.
