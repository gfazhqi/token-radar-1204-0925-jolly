# Token Launch Radar

Ranks the pre-token protocols on a sealed DeFiLlama snapshot by the value a token could carry if each
protocol's record stayed as it is today, and ships a static dashboard that shows the ranking.

The model is a *radar*, not a forecast: it says which unlisted protocol the current record makes look
most valuable, so a watcher can look first. It is this entry's own estimate and it predicts no token's
issue. A protocol whose token already trades is set aside, never ranked — the market already prices it.

## Run it

Node 22 ESM. No install, no network; the file runs as TypeScript through Node's own type-stripping.

    node main.ts --input input/snapshot.json

Copy the kit's snapshot in first if `input/snapshot.json` is missing:

    cp ../radar-kit/token-radar-01-kit/input/snapshot.json input/snapshot.json

Output lands in `MAKEFUN_OUTPUT_DIR` when that is set, else `./output`. `--output <dir>` overrides both.

Two runs write the same bytes — the model is pure and reads only the snapshot.

## What it writes

    output/board.json     the ranked rows; every model input is visible so a judge can recompute any row
    output/data.js         window.RADAR = { ... } for the dashboard's script tag
    output/dashboard/      a copy of dashboard/ (index.html, app.js, app.css)
    output/screenshots/    a copy of screenshots/ (3 images; the first is the dossier cover)
    output/dossier.json    what make.fun's own buildDossier writes from the two directories above

## The model

For every protocol with no token in the snapshot:

    implied value = tvl_usd
                  × base_multiple
                  × growth_multiplier
                  × maturity_multiplier
                  × chain_multiplier
                  × scarcity_multiplier

the result rounded to whole dollars and floored at $1. Every input is clamped, and every multiplier is
written to `board.json` at full precision, so the arithmetic above reproduces `implied_value_usd`
exactly — the dashboard does the same math and says on the page whether it agrees.

The constants, defined once in `lib/model.ts`:

- `base_multiple = 0.25` — the one flat scaling constant, applied to every protocol alike.
- `growth_multiplier` — from the 7-day change `change_7d`, clamped to `[-60, +120]` per cent and scaled
  by `growth_weight = 0.5`. A null change reads as neutral zero.
- `maturity_multiplier` — rises with time since the protocol was listed with no token, toward
  `maturity_days = 1095` (three years); a null listing date is treated as `unknown_age_days = 365`.
- `chain_multiplier` — rises with the number of chains the protocol runs on: base `1.0`, step `0.02`
  per chain, capped at `10`.
- `scarcity_multiplier` — higher when the protocol's category holds fewer peers in the whole snapshot:
  base `0.9` over a range of `0.2`.

No protocol name is special-cased. The score is one function over the record's own fields.

### Which protocols rank

- Every slug in the snapshot's `watchlist` is on the board, whatever its size.
- Below the floor, pre-token protocols are added up to `EARLY_ROWS = 160` rows, by TVL.
- Protocols that are really a wrapper, a staked or restaked product, a bridge, a CEX, or a liquid
  staking / restaking venue are excluded from the early rows: their TVL is someone else's capital
  passing through, not a claim a new token would price.
- A protocol with a live token — it carries a market cap and a CoinGecko id — is set aside
  (`LIVE_ROWS = 24`, by market cap) and shown apart, never ranked.

## The farm plan

Each board row carries `farm_steps`: 3 to 12 plain sentences a person could follow to put themselves in
front of the protocol before any token exists — open a position, stay eligible, keep records — naming
the real capital, hold time and action for that row. The steps are generated from the row's own numbers
(its primary chain, its TVL tier, its age), so no two protocols get the same plan by copy-paste.

## The dashboard

`dashboard/index.html` reads `../data.js` through a script tag and renders the ranked table with a
search box, a category filter, a watchlist-only toggle and sortable columns. A row opens a detail
drawer showing every model input and the row's farm plan; a filter that matches nothing shows an empty
state. The page recomputes each row's implied value with the same constants and prints whether it
agrees with `board.json`.

Open `output/dashboard/index.html` in a browser after a run (it reads `output/data.js` beside it).

## Files

    main.ts                 the entrypoint: read, score, write
    lib/model.ts            the model: constants, one score function, the board builder, the validator
    dashboard/              index.html, app.js, app.css
    vendor/makefun-board.ts make.fun's dossier library (byte for byte) plus this entry's small helpers
    input/snapshot.json     the sealed snapshot
    LICENSE                 MIT

`LICENSE` is MIT.
