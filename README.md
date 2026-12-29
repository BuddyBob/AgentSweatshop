# Agent Sweatshop

A 3D workplace staffed by real Claude agents in robot bodies. You are the boss: walk up to one, type what you want done, and it does it with real tools and carries real files up to your desk.

Marlow (editor), Ines and Bram (reporters), Wren (fact-checker) and Teo (designer) are here. What a robot's body does follows from what its agent is really doing. Not built yet: robots deciding for themselves what to do when nobody has asked for anything, the regular newspaper, meetings, and hiring and firing.

## Set up

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/), Node 22.18 or newer, and an [Anthropic API key](https://platform.claude.com/).

```bash
cp .env.example .env
```

Put your key in `.env`, then build once (a few minutes):

```bash
npm run setup
```

## Run

```bash
npm start
```

Open http://localhost:4310, walk in, and press P to give the robots some money. Ctrl+C closes the workshop.

## Controls

| Key | What it does |
| --- | --- |
| W A S D, Shift | Walk, run |
| Mouse, or left and right arrows | Look around |
| E | Talk to the robot in front of you, or open your desk |
| F | Watch that robot's screen |
| T | Shout to the whole room |
| P | Staff and money: pay, pause, stop, change model |
| L | Log of everything that happened |
| V | Switch between seeing yourself and first person |
| Esc | Let go of the mouse, or close what's open |

## Money

- Robots start with $0 and can't think until you give them some.
- Each robot also has a daily limit, and so does everyone together. Set them in `.env`.
- Every model call is charged at its worst-case price before it is sent, then corrected. If the money isn't there, the call isn't made. Two things can only be estimated, so a limit can be passed by a little: the length of web search results, and calls cut off midway.
- Prices are list prices kept in `server/budget.ts`. Your Anthropic bill is the authority, so set a spend limit in the Console as well.
- When the last browser tab has been closed for 30 seconds, all work stops. It picks up again when you come back.

## Where things are

- `data/approved/`: work you approved
- `data/desk/`: everything ever put on your desk
- `data/sweatshop.db`: the saved world
- The shared project folder and the robots' sessions are in Docker volumes (`sweatshop-project`, `sweatshop-homes`).

## Limits, and where they are enforced

| Limit | Enforced by |
| --- | --- |
| No access to your files or accounts | `server/container.ts`: read-only container, no privileges, none of your folders mounted |
| No internet from the container | An internal Docker network whose only exit is the gateway |
| API key never reaches a robot | `server/gateway.ts` swaps it in on your side |
| Spending | `server/budget.ts` and `server/gateway.ts` |
| Read-only web | `server/web.ts`: plain page reads of addresses found by search, linked from a page already read, or given by you |

## Tests

```bash
npm test
```

```bash
npm run test:container
```

The second needs Docker. Only the model is faked; the container, Claude binary and SDK are real.
