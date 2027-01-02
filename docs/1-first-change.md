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

A card above the box leads you through your first change, in four steps. The words are in the box already, so press **Send**:

> Turn this page into the front page of a small bakery, with a menu of six things and their prices. Ask me what I think of the look.

**Skip** closes the card. **Guide**, in the row at the top, opens it again and lists everything else Hamlet can do. If you have built something here before, the card comes only when you start it from **Guide**, and the example waits behind a button. If Claude is not signed in yet, the card says how.

![The Today page: what needs you on the left, the chat in the middle, and what is going on at the right](images/today-building.png)

- **Left:** what needs you, one question open at a time, then work to preview and what shipped.
- **Middle:** the chat. You write here, and Hamlet reports here.
- **Right:** the queue, from what waits for you to what is landing, and how much of your plan is left. Press a stage to see what is in it. Goals, speed and the rest are under **More**.

## Watch it go

You will see it move from *Being built* to *Being checked*, *Being reviewed* and *In line to land*. When it is done it stands under **Shipped**.
Press **what changed** there to read the change.

When we tried it, the page could be looked at 40 seconds after **Send**, and it landed 40 seconds after the last answer. It takes longer on a busy computer: Hamlet waits when your
computer has no room.

It lands only once you have had your say on it. All four steps together, with the larger change below built too, used about 2 million tokens of a plan, most of them read again from a cache.
By [API key](6-safety-and-cost.md#paying-for-claude) that is about $1.50.

<details>
<summary>What just happened</summary>

1. The orchestrator read the project and started one task.
2. An agent got a copy of the code of its own, built the page, and looked at the page in Chrome at several sizes.
3. The project's checks ran, and a second agent reviewed the change.
4. The land queue tested it once more on top of the newest main, and pushed it.

The practice project is in `~/Hamlet/practice`. Its "GitHub" is a folder beside it, so nothing leaves your computer but what Claude reads.

</details>

## Now something larger

> Add a page to order a cake, opening hours on the front page, and a footer with links on both. Show me the plan first.

"Show me the plan first" makes Hamlet stop before it builds. The plan then waits as a card on **Today**. Press **Read the plan** to see it, and **Start it** when you like it.

![A plan of two tasks, where the second waits for the first, with a Start it button](images/swarm-plan.png)

**Next:** [Everyday use](2-everyday-use.md) shows how to steer it while it works.
