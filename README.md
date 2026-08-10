# Arcade Cricket Browser Game

A browser-based arcade cricket batting game with a time-based shot system.

## How to play

Time your shot using the timing meter on the right. Each delivery has a preferred side, and you have to read it off the ball's line and bounce — hit on the correct side with good timing to score big.

Turn on **practice mode** (P) and the delivery is named for you above the pitch, with its preferred side spelled out. In a real innings you're on your own.

### Controls

| Input | Action |
|-------|--------|
| Left arrow | Leg side shot |
| Right arrow | Off side shot |
| Space | Pause / resume |
| P | Toggle practice mode |

You can also tap the **LEG SIDE** / **OFF SIDE** buttons on mobile, click the **Pause** button in the header, or click the **game logo** to pause.

## Scoring

Every shot is graded on a 0–100 timing score, and the score picks the payout:

| Timing score | Runs |
|--------------|------|
| 93+ | 6 |
| 82–92 | 4 |
| 62–81 | 2 |
| 30–61 | 1 |
| under 30 | dot |
| Wrong side, timing worth 2+ | 1 run (nicked) |
| Wrong side, worse than that, ball hitting stumps | Wicket |

These thresholds live in the `TIERS` table at the top of `script.js`. It is the
only place scoring is defined — the timing meter draws its bands from the same
table, so raising a threshold tightens the window and redraws the meter together.

## Delivery types

| Type | Ideal timing | Preferred side |
|------|-------------|----------------|
| Inswinger | 1.03s | Leg |
| Outswinger | 1.05s | Off |
| Yorker | 0.93s | Leg |
| Bouncer | 1.14s | Off |

## Timing meter

The vertical meter on the right is a payout ladder. Each band is labelled with
the runs it pays, symmetric about the yellow **6** band in the middle — early is
above it, late is below, and the outermost **DOT** bands score nothing. The
marker dot is coloured to match the band it lands in.

In practice mode, a live blue marker tracks the current timing window as the ball travels.

## HUD

- **Score** — runs / wickets, with current overs (e.g. `47/1   2.3 (5.0)`)
- **Target** — randomly generated target (80–120) for each innings
- **Current Over** — ball-by-ball results for the ongoing over (· = dot, W = wicket)

## Game settings

- 30 balls per innings (5 overs)
- 3 wickets maximum
