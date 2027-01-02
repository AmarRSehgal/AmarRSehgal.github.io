# Prediction payload contract

Each file here is generated in its model repo by a `generate_web_picks.py` /
`generate_web_predictions.py` entrypoint, validated by
`.github/scripts/validate_predictions.py`, and committed either by the matching workflow
in `.github/workflows/` or -- for `real_estate.json` and `magicformula.json` -- by a
scheduled job on the local machine (see those sections for why). The front end (`script.js`) renders them and nothing else — if a
field is not listed here, the site ignores it.

**The validator is the contract.** Every rule below is enforced, and a violation fails
the workflow instead of publishing. Before wiring up a new generator, run it against
your output locally — it is stdlib-only, so no install is needed:

```bash
python3 generate_web_picks.py --output /tmp/candidate.json
python3 path/to/website/.github/scripts/validate_predictions.py nfl /tmp/candidate.json
```

The validator's own tests double as executable examples of every rule:

```bash
python3 -m unittest discover -s .github/scripts -p 'test_*.py'
```

## Shared rules

### `generated_at` — the field that breaks generators

Required on every payload, and it must be **a real ISO 8601 timestamp carrying a UTC
offset**. In Python that is exactly:

```python
datetime.now(timezone.utc).isoformat()   # 2026-09-09T13:04:22.109384+00:00
```

Three ways to get this wrong, all rejected:

- **`null`** — means "the generator never ran". The site shows an explicit "not
  published yet" state rather than pretending the slate is empty. Every one of the 70
  failed runs between 2026-04-19 and 2026-06-18 would have published this.
- **No offset** (`datetime.now().isoformat()`, the tempting default). Browsers parse a
  naive ISO string as *the viewer's* local time, so the published "Updated:" line would
  shift by each visitor's own UTC offset.
- **Not "now"** — the slate date, the model's training cutoff, a cached value. The
  validator refuses any payload whose `generated_at` is **more than 6 hours old** at
  publish time, because the generator runs in the same workflow job that validates it.
  Clock skew up to an hour into the future is tolerated; beyond that is rejected.

That 6-hour publish gate is separate from the front end's *display* staleness
thresholds (NBA 36h, NFL 10d, F1 10d). The gate decides whether a payload may be
published at all; the thresholds decide whether an already-published payload is still
presented as current. Past its threshold the site says when it was last published and
shows nothing, rather than passing an old slate off as today's.

### Everything else

- **Numbers must be JSON numbers.** `"0.68"` and `null` are rejected, including for
  `pred_spread`, which the front end would otherwise render as a fabricated `Spread: 0`.
  Booleans are not numbers.
- **Probabilities are in `[0, 1]`, not percent.** Emit `0.68`, never `68`.
- **An empty list (`games: []` / `predictions: []`) is a valid payload** meaning "no
  fixtures in this window" (off day, bye week). It is not the same as a missing file,
  and it is not the same as a failed generator — which is why `generated_at` is policed
  so hard.
- Optional `season_status` (`"preseason" | "in_season" | "offseason"`) and
  `next_season_start` (`YYYY-MM-DD`) override the front end's built-in season windows.
  Emit them if the model repo knows the real schedule — the front end's fallback dates
  are approximate. **`season_status` is validated against that exact list**: the front
  end treats anything other than `"in_season"` as off-season, so a typo like
  `"In_Season"` would hide a live slate behind a "between seasons" message.

## `nfl.json`

```json
{
  "generated_at": "2026-09-09T13:04:22Z",
  "season": 2026,
  "week": 1,
  "season_type": "regular",
  "season_status": "in_season",
  "next_season_start": "2026-09-10",
  "games": [
    {
      "kickoff": "2026-09-11T00:20:00Z",
      "away_team": "DAL",
      "home_team": "PHI",
      "away_team_full": "Dallas Cowboys",
      "home_team_full": "Philadelphia Eagles",
      "pick": "PHI",
      "pred_spread": -6.5,
      "pred_total": 47.5,
      "ml_win_prob": 0.68,
      "confidence": 0.68
    }
  ]
}
```

| field | required | type | meaning |
|---|---|---|---|
| `generated_at` | yes | ISO 8601 + offset | when the payload was produced — see above |
| `season` | yes | int | e.g. `2026`. Rendered as "Week 1 -- 2026 season" |
| `week` | yes | int `1`-`25` | 1-18 regular season; continues 19+ for playoffs |
| `season_type` | no | `"preseason"`\|`"regular"`\|`"postseason"` | defaults to `"regular"`; changes the week label |
| `games[].kickoff` | no | ISO 8601 + offset | rendered as local kickoff time when present |
| `games[].away_team` / `home_team` | yes | non-empty string | short code (`DAL`) — used as the display label |
| `games[].away_team_full` / `home_team_full` | no | string | full name, used for `title=` tooltips |
| `games[].pick` | yes | string | **must be byte-equal to `away_team` or `home_team`** — the front end bolds the pick by exact match, so `"phi"` renders a slate with nothing highlighted |
| `games[].pred_spread` | yes | number | **home-team perspective**; negative = home favoured (`-6.5` = home by 6.5) |
| `games[].pred_total` | no | number | predicted combined points |
| `games[].ml_win_prob` | yes | number in `[0,1]` | **home team's** win probability |
| `games[].confidence` | yes | number in `[0,1]`, `>= 0.5` | model confidence in `pick`, i.e. `max(p, 1-p)` |

### The sign convention, stated once

`pred_spread` and `ml_win_prob` are both **from the home team's perspective**, and
`pick` is a moneyline pick. Those three have to agree, and the validator enforces it:

- `ml_win_prob > 0.5` → `pick` **must** be `home_team`
- `ml_win_prob < 0.5` → `pick` **must** be `away_team`
- `ml_win_prob == 0.5` → either side is accepted
- `confidence` is confidence in `pick`, so it is never below `0.5`

An away/home flip is the most likely bug in a new generator and it inverts every pick
on the page while still looking completely plausible. If your model naturally produces
the *pick's* probability rather than the *home team's*, convert before emitting:
`ml_win_prob = p if pick == home_team else 1 - p`.

Sort `games` in kickoff order. Cap at ~16 entries (one week's slate).

### `games[].bet` (nfl, nba, mlb; optional)

The bet the value rule takes on the game, stamped before kickoff by
`odds_data/pnl.py:attach_slate_bets` -- the same rule `track_record.betting` later
settles, so the slate shows in advance the bets the record will score.

| field | meaning |
|---|---|
| `status` | `"bet"` (edge > 0), `"pass"` (no side beats its price), `"unpriced"` (no preferred-book quote; no other fields) |
| `team` / `selection` | side backed (or best side, on a pass): short code / full name |
| `price`, `book`, `quoted_at` | best DraftKings/FanDuel/BetMGM decimal price in the last sweep before min(now, kickoff) |
| `model_prob`, `implied_prob`, `edge`, `ev_per_dollar`, `stake` | model vs raw `1/price`; flat $100 |

Pre-game the price is the latest sweep, not the close the record settles at, so a bet
can flip before kickoff. The validator checks `status` against `edge` and `team`
against `selection`.

## `nba.json`

Same shape and the same sign convention, minus `season`/`week`/`kickoff`, plus a slate
`date`:

```json
{
  "generated_at": "2026-10-22T15:03:11Z",
  "date": "2026-10-22",
  "games": [
    {"away_team": "BOS", "home_team": "NYK", "pick": "NYK",
     "pred_spread": -3.5, "ml_win_prob": 0.63, "confidence": 0.63}
  ]
}
```

`date` is required and must be `YYYY-MM-DD` — it is rendered above the picks
("Thursday, October 22 slate"), so it is the slate's date, not the generation date.

## `mlb.json`

Same shape and the same sign convention as `nba.json`, **minus `pred_spread`**, plus a
`track_record`. **Published by a local launchd job, not a GitHub Action**
(`~/personal/mlb-prediction/run_daily.sh`, daily 09:30 local, installed per
`~/personal/automation/LAUNCHD.md`). It has to be local: three of the model's feature
groups come from frozen FanGraphs CSVs in a gitignored `data/raw/`, and pybaseball can no
longer refetch them (FanGraphs and Baseball Reference both return HTTP 403 to it), so CI
has no way to reproduce the inputs. The wrapper runs this validator itself before it
copies the payload in, so the contract is enforced identically either way.

```json
{
  "generated_at": "2026-09-01T08:12:10.613410+00:00",
  "date": "2026-09-01",
  "season_status": "in_season",
  "games": [
    {
      "away_team": "SDP", "home_team": "CIN",
      "away_team_full": "San Diego Padres", "home_team_full": "Cincinnati Reds",
      "pick": "SDP", "ml_win_prob": 0.4755, "confidence": 0.5245,
      "game_num": 1, "kickoff": "2026-09-01T22:40:00Z",
      "away_starter": "Randy Vasquez", "home_starter": "Nick Lodolo"
    }
  ],
  "track_record": {
    "season": 2026, "n_games": 2097,
    "accuracy": 0.5241, "baseline_accuracy": 0.5207,
    "baseline_label": "always pick the home team",
    "mcnemar_p_vs_baseline": 0.823, "beats_baseline": false,
    "high_conf_threshold": 0.60, "high_conf_n": 388,
    "high_conf_stated": 0.6475, "high_conf_realized": 0.5696,
    "calibration_gap": -0.0779
  },
  "methodology": "..."
}
```

| field | required | type | meaning |
|---|---|---|---|
| `generated_at` | yes | ISO 8601 + offset | see the shared rules |
| `date` | yes | `YYYY-MM-DD` | the slate's date, rendered as "Tuesday, September 1 slate" |
| `games[].away_team` / `home_team` | yes | non-empty string | short code (`SDP`) |
| `games[].pick` | yes | string | **byte-equal to `away_team` or `home_team`** |
| `games[].ml_win_prob` | yes | number in `[0,1]` | **home team's** win probability |
| `games[].confidence` | yes | number in `[0,1]`, `>= 0.5` | confidence in `pick`, i.e. `max(p, 1-p)` |
| `games[].pred_spread` | **no** | number | omit it — see below. Validated if present anyway |
| `games[].game_num` | no | int | `1`, or `1`/`2` for a doubleheader — must make each row unique |
| `games[].kickoff` | no | ISO 8601 + offset | first pitch |
| `games[].away_starter` / `home_starter` | no | string | probable starter, or `"TBD"` |
| `track_record` | no | object or `null` | see below |

### Why there is no `pred_spread`

The nba/nfl payloads require it. This model predicts a **win probability only** — it has
no run-margin output — so there is nothing honest to put there, and emitting a derived
one would be precisely the fabricated `Spread: 0` this contract rejects for `null`.
`renderTeamGames` now omits the spread line when the field is absent rather than
rendering `Spread: NaN`.

### Why the slate is not sorted by confidence

It is published in **first-pitch order**, deliberately. A confidence-ranked "top picks"
board would headline the one claim the model repo has measured and disproved: over the
2026 season its picks at >=60% stated confidence realized **0.5696 against 0.6475
stated**, and the gap widens as confidence rises. Ranking by confidence presents "most
likely to win" as "best opportunity", which it is not — the model's confident picks are
lopsided matchups (102 of 291 were fades of OAK, COL and LAA), and a book prices a 65%
favourite near 1.84:1, where break-even **is** 65%.

### `track_record` — a different shape from `real_estate.json`'s

Accuracy against a baseline, not a rank correlation, and validated by
`check_mlb_track_record` rather than `check_track_record`. Forcing an accuracy into a
`spearman` field would be a false statement about what was measured.

| field | required | type | meaning |
|---|---|---|---|
| `n_games` | yes | int `>= 100` | below that, emit `track_record: null` rather than quote noise |
| `accuracy` | yes | number in `[0,1]` | the model's realized accuracy |
| `baseline_accuracy` | yes | number in `[0,1]` | always-pick-home over the same games |
| `mcnemar_p_vs_baseline` | yes | number in `[0,1]` | paired test against that baseline |
| `beats_baseline` | no | bool | **enforced**: true only when `accuracy > baseline` AND `p < 0.05` |
| `high_conf_stated` / `high_conf_realized` | no | number in `[0,1]` | **must be published together** |
| `high_conf_n` | with the pair | int | games behind them |
| `calibration_gap` | no | number | **enforced** to equal `realized - stated` |
| `season`, `baseline_label`, `high_conf_threshold` | no | — | display only |

Three of those rules exist to stop the page making a claim the numbers do not support:
`beats_baseline` may not contradict the two figures beside it, `calibration_gap` may not
disagree with its own operands, and realized accuracy may not be published without the
confidence it was stated at — realized alone is the misleading half.

It is recomputed on every run by `strategies.holdout.season_track_record`, never
hardcoded, so it cannot rot.

## `real_estate.json`

Flagged residential listings from the `real_estate` deal screen. **Published by a local
launchd job, not a GitHub Action** (`~/personal/real_estate/run_weekly.sh`, weekly Sunday
08:00 local, installed per `~/personal/automation/LAUNCHD.md`). The generator scrapes
Realtor.com for ~15k listings across three metros and takes about twenty minutes, which
does not belong in CI; the wrapper runs this validator itself before it copies the
payload in, so the contract is enforced identically either way.

```json
{
  "generated_at": "2026-09-01T07:54:16.729035+00:00",
  "markets": ["Phoenix, AZ", "San Francisco, CA", "Tampa, FL"],
  "track_record": {
    "resolved": 498, "spearman": 0.309, "ci_low": 0.227, "ci_high": 0.386,
    "mean_edge": 0.0805, "median_edge": 0.0823, "share_below_comp_value": 0.6386
  },
  "deals": [
    {
      "address": "926 W Cocopah St", "city": "Phoenix", "state": "AZ",
      "zip_code": "85007", "score": 79.1,
      "list_price": 270000, "comp_implied_value": 514009,
      "discount_vs_comps": 0.4747,
      "property_type": "SINGLE_FAMILY", "beds": 2, "baths": 2.0, "sqft": 1512,
      "year_built": 1940, "reno_scope": "full", "reno_mid": 149688,
      "comp_basis": "85007 SINGLE_FAMILY n=51 from sold prices",
      "rationale": "47% below single family comp median $/sqft; 157 DOM (very stale)",
      "url": "https://www.realtor.com/..."
    }
  ]
}
```

| field | required | type | meaning |
|---|---|---|---|
| `generated_at` | yes | ISO 8601 + offset | see the shared rules |
| `markets` | yes | list of string | `"City, ST"` per scanned metro; rendered as the slate line |
| `track_record` | no | object or `null` | the model's measured skill — see below |
| `deals[].address` / `city` | yes | non-empty string | |
| `deals[].state` | yes | 2-letter string | **must be a disclosure state** — see below |
| `deals[].zip_code` | no | string | |
| `deals[].score` | yes | number `0`-`100` | composite deal score |
| `deals[].list_price` | yes | number `> 0` | asking price in dollars |
| `deals[].comp_implied_value` | yes | number `> 0` | p50 $/sqft of same-type comps in its ZIP x its sqft |
| `deals[].discount_vs_comps` | yes | number `< 1` | `(comp_implied_value - list_price) / comp_implied_value`, **enforced** |
| `deals[].property_type` | no | string | `SINGLE_FAMILY`, `CONDOS`, ... |
| `deals[].beds` / `baths` / `sqft` / `year_built` | no | number | |
| `deals[].reno_scope` | no | `"light"`\|`"moderate"`\|`"full"` | estimated renovation scope |
| `deals[].reno_mid` | no | number | mid renovation estimate, dollars |
| `deals[].comp_basis` | no | string | which comp pool produced the value |
| `deals[].rationale` | no | string | the model's own reasoning line |
| `deals[].url` | no | string | listing link |

Sort `deals` by `score` descending. Cap at ~12.

### Disclosure states, stated once

Sale prices are **not public record** in twelve states (AK, ID, KS, LA, MS, MO, MT, NM,
ND, TX, UT, WY). Realtor.com therefore reports no sold price there, and the model's
comps silently fall back to the last *asking* price -- verified: 0 of 11,170 stored Texas
comps carry a sold price, against 100% for Arizona and California.

So a Texan `discount_vs_comps` is a list-to-list comparison wearing the language of a
discount to market value, and the page has no way to signal the difference. **The
validator rejects any deal in one of those states outright.** 7,281 of the model's stored
deals are Texan; this rule is what keeps every one of them off the site. Filter them in
the generator -- the failure is not recoverable at render time.

### `track_record`, and why it is policed

The model explains about 9.5% of rank variance. Publishing its output without saying so
would be the misrepresentation, so the front end renders this block above the list, and
`null` renders an explicit "track record not established yet".

It is optional but not partial: if present it must carry `resolved`, `spearman`,
`ci_low` and `ci_high`. `resolved` must be **at least 30** -- the CLI refuses to draw a
conclusion below that and the page must not either -- every correlation must be in
`[-1, 1]`, and `spearman` must lie inside its own confidence interval.

### The sign convention, stated once

`discount_vs_comps` is **positive when the listing is priced BELOW comparable value**.
The validator recomputes it from `list_price` and `comp_implied_value` and rejects a
mismatch beyond rounding, because an inverted subtraction turns every bargain into a
premium and still renders a page that looks entirely plausible. A positive `list_price`
makes the true ratio strictly less than 1, so emitting a percent (`47`) instead of a
fraction (`0.47`) can never agree and is caught by the same check.

## `businesses.json`

Small-business acquisition screen, published **nightly** by a launchd job in
`~/personal/business-hunter` (not a GitHub Action — see `run_daily.sh` there and
`~/personal/automation/LAUNCHD.md`).

```json
{
  "generated_at": "2026-09-01T08:07:50.483262+00:00",
  "sources": [
    {"name": "empireflippers", "listings": 184, "scored": 184, "refused": 0, "flagged": 86},
    {"name": "flippa", "listings": 99, "scored": 0, "refused": 97, "flagged": 0}
  ],
  "screened": 283,
  "scored": 184,
  "refused": 97,
  "flagged": 86,
  "bands": [
    {"population": "online", "cash_flow_type": "SDE",
     "rungs": [{"below": null, "multiple": 2.5}]}
  ],
  "businesses": [
    {
      "title": "Food & Beverages - Amazon FBA #94642",
      "source": "empireflippers",
      "url": "https://empireflippers.com/listing/94642/",
      "state": "ONLINE", "city": "",
      "asking_price": 96077, "cash_flow": 164700, "cash_flow_type": "SDE",
      "multiple": 0.58, "fair_value": 2.5, "discount": 0.768,
      "score": 62.6, "vetted": true, "traits": ["online"]
    }
  ]
}
```

| field | required | type | meaning |
|---|---|---|---|
| `generated_at` | yes | ISO 8601 + offset | see the shared rules |
| `sources[]` | yes | list | per-source `name`, `listings`, `scored`, `refused`, `flagged`. `listings` and `flagged` **must sum to the payload totals** |
| `screened` | yes | int | listings considered (US-only, publishable sources) |
| `scored` | yes | int | had a computable multiple **and** a defensible fair-value band |
| `refused` | yes | int | had a multiple but no defensible band — see below |
| `flagged` | yes | int | scored below their band. `businesses` is the top slice of this, so it may never be shorter than the published list |
| `bands` | no | list | the fair-value table, for the methodology note |
| `businesses[].title` / `source` / `url` | yes | non-empty string | the feed publishes links, so a row without one is a dead end |
| `businesses[].asking_price` / `cash_flow` | yes | number > 0 | dollars |
| `businesses[].cash_flow_type` | yes | `"SDE"`\|`"EBITDA"`\|`"cashflow"` | the earnings definition the multiple is taken against. `cashflow` is BizBuySell's own field name for SDE |
| `businesses[].multiple` | yes | number > 0 | `asking_price / cash_flow`, and validated against exactly that |
| `businesses[].fair_value` | yes | number > 0 | the band for this listing's earnings type **and size** |
| `businesses[].discount` | yes | number > 0 | `1 - (multiple / fair_value)`; positive = priced BELOW band |
| `businesses[].score` | yes | number > 0 | screening rank, 0-100ish |
| `businesses[].vetted` | yes | boolean | the marketplace screened the P&L. **Not** that anyone audited it |
| `businesses[].traits` | no | list of `absentee`\|`recurring`\|`online` | |

### Refused rows are not opportunities

The screener declines to score some earnings labels, and a refused row may not be
published — the validator rejects the payload if one appears. This is not tidiness:
Flippa reports a self-reported, unaudited **monthly** `net_profit` with no add-back
discipline, and its median is **0.98x**. That is not a bargain bin, it is the market
declining to believe the numbers. On a page ranked by discount those rows would place
**first**, presenting the least credible listings as the best finds. So they are counted
in `refused` — visible, deliberately not scored — and never ranked.

### The sign convention, stated once

`discount` is `1 - (multiple / fair_value)`: **positive means priced below the band.**
An inverted subtraction turns every premium into a bargain and still renders a
completely plausible page, so the validator recomputes it. Emit a fraction (`0.47`),
never a percent (`47`).

A published row must also actually be one: `multiple < fair_value`, `discount > 0` and
`score > 0` are all enforced. The screener's own history is why — trait bonuses used to
be *additive*, so absentee/recurring/online keywords manufactured a positive score on
businesses priced at or above fair value, and 297 of 640 flagged rows were at or above
their band.

### Why the band is per earnings type and size

A multiple is meaningless without the earnings definition it was taken against. SDE is
EBITDA **plus** owner compensation and add-backs, so the same business prices at a
higher multiple of EBITDA than of SDE — a flat fair value scored 41 of 69 EBITDA
listings at zero even when they were cheap for their type. `fair_value` is therefore
per label and per deal size, anchored on IBBA Market Pulse and BizBuySell closed
medians. Full derivation lives in `business-hunter/analyze.py`.

### Feed scope

Only marketplaces that answer plain HTTP are in this payload. BizBuySell is
Akamai-blocked (403 on every path, `robots.txt` included) and needs a manual WebFetch
pass, so its rows go months stale between sweeps and would decay into dead links on a
page claiming to be current. They stay in the screener's local CSVs.

The generator also refuses to write at all when its own raw sweep is older than three
days, so a fresh `generated_at` here really does imply fresh listings. That is why this
feed needs no extra front-end `gate` the way `magicformula.json` does.

## `magicformula.json`

A Magic Formula value screen (Greenblatt: rank by earnings yield and return on capital,
sum the two ranks) from `~/personal/magic-formula-portfolio`. **Published by a local
launchd job, not a GitHub Action** (`run_weekly.sh`, Mondays 08:00 local, installed per
`~/personal/automation/LAUNCHD.md`). Weekly rather than daily because the strategy holds
for a year and the source re-screens quarterly, so a daily rebuild would publish price
noise as though it were signal. The wrapper runs this validator itself before copying the
payload in, so the contract is enforced identically either way.

The page shows the screen only -- no holdings, no P&L, no position sizes.

```json
{
  "generated_at": "2026-09-01T08:13:48.431866+00:00",
  "universe_pulled": "2026-04-15",
  "universe_size": 50,
  "screened": 18,
  "unrankable": 9,
  "min_market_cap_m": 1000.0,
  "ideas": [
    {
      "ticker": "VSNT",
      "name": "Versant Media Group, Inc.",
      "sector": "Communication Services",
      "rank": 1,
      "earnings_yield": 0.230031,
      "return_on_capital": 0.752497,
      "market_cap": 5722673664.0,
      "ebit_basis": "TTM"
    }
  ]
}
```

| field | required | type | meaning |
|---|---|---|---|
| `generated_at` | yes | ISO 8601 + offset | when the screen was re-ranked — see above |
| `universe_pulled` | yes | `YYYY-MM-DD` | when the candidate list was last pasted in by hand |
| `universe_size` | yes | int | names in the pasted list |
| `screened` | yes | int, `0 <= screened <= universe_size` | how many were rankable and cleared the filters |
| `unrankable` | no | int | names the formula could not rank (see below) |
| `min_market_cap_m` | no | number | market-cap floor applied, in $M; rendered in the slate line |
| `ideas[].ticker` / `name` | yes | non-empty string | ticker is the display label, name is context |
| `ideas[].rank` | yes | int `>= 1` | 1 = best combined rank. **The list must be sorted by it** |
| `ideas[].earnings_yield` | yes | number, \|x\| <= 5 | EBIT / enterprise value, **a fraction** |
| `ideas[].return_on_capital` | yes | number, \|x\| <= 100 | EBIT / (NWC + net fixed assets), **a fraction** |
| `ideas[].market_cap` | yes | number `>= 1e6` | **in dollars** |
| `ideas[].sector` / `ebit_basis` | no | string | shown in the meta line; `ebit_basis` is `TTM` or `annual` |

### Two staleness axes, and why one is not enough

This is the only feed where `generated_at` being fresh does not mean the content is.

- **`generated_at`** — when the screen was re-ranked. A weekly job keeps this permanently
  fresh, by construction.
- **`universe_pulled`** — when the list of candidate names was last pasted in from
  magicformulainvesting.com. That is a manual step (the site has no API and must not be
  scraped), and its list only turns over when new quarterly filings reach its data
  provider.

Re-ranking a two-quarter-old universe every Monday produces a payload with an impeccable
`generated_at` and names that are two quarters behind. No freshness check on
`generated_at` could ever reveal that. So the front end gates on `universe_pulled`
separately: past a quarter plus a fortnight it shows the age and nothing else, the same
way it refuses to render a stale slate. The universe as of 2026-09-01 was pulled
2026-04-15, so this is the live state, not a hypothetical.

The validator deliberately does **not** reject an old `universe_pulled` — which stale
screens to display is the front end's decision, and gating it here would mean a stale
feed could not publish the very date that reveals it.

Nothing else from the pasted CSV reaches the payload. It supplies the ticker list and the
pull date; every number is computed at scan time.

### `unrankable`

Reported as a count rather than hidden. Most of these are not a data outage: they are
companies with **negative invested capital** (current liabilities exceed current assets by
more than net fixed assets), where return on capital has no meaningful denominator, or
with a negative enterprise value where the company holds more cash than its market cap.
The Magic Formula is undefined for them rather than the data being missing, and the reader
should know the screen is not covering them.

## `f1.json`

```json
{
  "generated_at": "2026-09-03T12:02:40Z",
  "year": 2026,
  "race_name": "Italian Grand Prix",
  "predictions": [
    {"driver": "Max Verstappen", "predicted_pos": 1.4}
  ]
}
```

`predictions` is in predicted finishing order (index 0 = P1). `year` is an int,
`race_name` a non-empty string, `driver` a non-empty string, and `predicted_pos` a
number rendered to one decimal.

## `funding.json`

Cross-exchange perpetual funding carry, from `AmarRSehgal/funding-rate-arb`.
Published **hourly** by a local launchd job (`run_hourly.sh`), not a GitHub Action --
several of the venues geo-block datacenter IPs, so this has to run from a residential
connection.

```json
{
  "generated_at": "2026-09-09T13:04:22Z",
  "status": "ok",
  "scans_seen": 24,
  "window_scans": 24,
  "min_hits": 18,
  "opportunities": [{
    "base": "BTC",
    "type": "spot-perp",
    "long_venue": "Binance",
    "short_venue": "Hyperliquid",
    "long_instrument": "spot",
    "min_hold_h": 8,
    "hits": 22,
    "scans": 24,
    "net_apr": 42.13,
    "net_at_hold": 0.03847,
    "cost_bps": 21.5
  }]
}
```

**The numbers here are PERCENTS, not probabilities.** `net_apr` is `42.13` for
42.13%/yr and routinely exceeds 100. The shared `[0, 1]` rule the sports feeds use
does not apply and must not be "restored" here.

### Why this board is not the scanner's top rows

The scanner ranks ~30,000 routes and its top rows are almost always one altcoin mid
funding spike -- at the time of writing, `+10,456% APR`. That figure is correct
arithmetic (an instantaneous rate, annualised) and a false promise: the rate reverts
long before the minimum hold completes. Publishing it would put an untrue claim on the
page.

So a route has to keep earning its place. Every scan stores its net-positive routes,
and only routes positive in **at least `min_hits` of the last `scans_seen` hourly
scans** are published, ranked by hit count and then by the **median** net APR across
those scans -- median, because a route published *for being steady* must not have its
headline number set by the one scan where it spiked.

Consequence: **an empty `opportunities` list is the normal state**, not a broken feed.

### `status`

| value | meaning |
|---|---|
| `ok` | The window holds enough scans to judge persistence. `opportunities` may still be empty. |
| `building_history` | Fewer than 12 scans collected. The hit rate is not yet a measurement. |

`building_history` **must** carry an empty `opportunities` list, and the validator
enforces it: publishing a board while saying there is no basis for one asserts both at
once, and the front end renders them as different things.

### Per-route rules (all enforced)

- `type` is `spot-perp` or `perp-perp`.
- A `perp-perp` route may not have both legs on the same venue -- that is a position
  against itself, not a carry. A same-venue `spot-perp` is legitimate and allowed.
- `hits <= scans`, both `>= 1`. A route cannot have been positive more often than it
  was looked at.
- `min_hold_h >= 1`.
- `net_apr > 0` and `net_at_hold > 0`. Only routes that were worth doing get
  published, so a non-positive one means the persistence filter let a losing route
  through -- a failure that is otherwise invisible, because it just looks like a thin
  board.
- `net_apr` and `net_at_hold` are the same return over different horizons and may not
  disagree in sign.

The front end leads with `net_at_hold` (what actually happens over one hold) and shows
`net_apr` as the smaller derived figure, so the annualised number reads as an
extrapolation rather than a claim.

## `contracts.json`

Recurring federal resale lanes from SAM.gov, from `AmarRSehgal/sam-contracts`. Published
**daily** by a local launchd job. Consumed by the `contracts` section of the
opportunities board; it has no panel of its own.

```json
{
  "generated_at": "2026-09-14T15:07:02Z",
  "snapshot_date": "2026-09-14",
  "snapshots": 15,
  "observing_snapshots": 14,
  "days_since_new_data": 0,
  "notices_tracked": 71086,
  "lanes": [
    {
      "office": "DLA TROOP SUPPORT", "agency": "DEPT OF DEFENSE",
      "group": "Subsistence/FOOD",
      "lane": "fresh bread bakery products support dow troop customers el paso tx zone",
      "evidence": "OBSERVED", "solicitations": 2,
      "cadence": "biweekly", "cadence_days": 11, "cadence_source": "dates",
      "regularity": null, "span_days": 11, "next_expected": "2026-09-12",
      "open_deadline": "", "states": ["TX"],
      "link": "https://sam.gov/opp/41d78351541d486da71e43bc4a7b337b/view"
    }
  ],
  "open": [
    {
      "sol": "W912L9-26-Q-0042", "title": "129th Tumbler Cups",
      "office": "W7MX USPFO ACTIVITY CAANG 129", "group": "Food prep/serving equip",
      "state": "CA", "deadline": "2026-09-14", "access": "small-biz",
      "link": "https://sam.gov/opp/ba4deab90eac4d968095b250c3212031/view"
    }
  ]
}
```

### Why this one cannot run in CI

Every other feed here could in principle be regenerated from a clean checkout. This one
cannot. The SAM.gov daily extract carries only **currently-active** notices, so
recurrence is not in the data — it is only visible to a process that has been recording
snapshots day after day on one machine. A fresh CI checkout has no history and could
never emit the `OBSERVED` tier at all. `snapshots` and `observing_snapshots` are the
evidence behind every cadence claim on the page, which is why they are required keys
rather than metadata.

`observing_snapshots` counts only the snapshots that saw **new** data. Re-ingesting an
extract SAM.gov has not refreshed is not another day of history, and counting it as one
would let a cadence be "confirmed" by the same notice seen twice.

### Two lists, not one

`lanes` is the ranked recurrence finding and is what the validator treats as the item
list. `open` is what a self-certified bidder could quote on *today*. They share no
fields and are checked separately.

### Per-lane rules (all enforced)

- `evidence` is one of `OBSERVED`, `POSTED-HISTORY`, `PERIOD-MARKER`, `CLUSTER`
  (strongest first; see `sam-contracts/lanes.py`). An unknown tier is rejected rather
  than rendered, because the page words each one differently and would otherwise
  present a hint as a finding.
- `evidence: OBSERVED` requires **at least 2 solicitations** and at least 2
  `observing_snapshots`. OBSERVED asserts this machine watched the buy repeat; once is
  not a repeat, and one day of history cannot show a cadence.
- A non-empty `cadence` requires a non-null `cadence_days`. "biweekly" with nothing
  measured behind it is a word, not a finding.
- `link` must point at `https://sam.gov/opp/...`.

### Per-open-notice rules (all enforced)

- `access` must be `OPEN` or `small-biz`. Those are self-certified. HUBZone, 8(a),
  SDVOSB and WOSB are hard gates needing a certification that takes months, so
  publishing one as biddable costs a reader days on a bid they cannot submit.
- `deadline` must not be before `snapshot_date`. Presenting a closed solicitation as
  open is the one thing this panel must never do. The comparison is against the
  payload's own snapshot date rather than the wall clock, so the check is about
  generator correctness and cannot fail on a midnight race.

### No contact fields, deliberately

The extract carries contracting-officer names, emails and phone numbers. They are
public record on sam.gov, but republishing individuals' contact details on a personal
site buys nothing — the `link` reaches the same information for anyone who wants it.

## Publishing setup

**Every feed on this page is published by a launchd job on Amar's Mac.** There is no
generator in CI, and none of them needs a secret. `.github/workflows/tests.yml` runs
the contract tests and is the only workflow left.

Each job owns one file under `predictions/`, and the shape is the same for all of them:

1. Generate into a **staging path** (`mktemp`), never over the published file.
2. Run `.github/scripts/validate_predictions.py <feed> <candidate>`. **The validator is
   the contract** -- a rejected payload is not published, and the job says so.
3. Refuse to publish if the website working tree has changes outside that one file.
   Seven repos commit into this repo; none of them may sweep up another's work.
4. Commit that single path and push, retrying on top of `origin` **without
   `--autostash`**, so a lost race can never stash somebody else's in-flight edits.

| feed | repo | job | cadence |
|---|---|---|---|
| `nba.json` | `nba-prediction` | `com.amar.nba_prediction` | daily 09:00 |
| `mlb.json` | `mlb-prediction` | `com.amar.mlb_prediction` | daily 09:30 |
| `nfl.json` | `nfl-prediction` | `com.amar.nfl_prediction` | weekly Tue 09:30 |
| `f1.json` | `f1_prediction` | `com.amar.f1_prediction` | weekly Thu 08:00 |
| `real_estate.json` | `real_estate` | `com.amar.real_estate` | weekly Sun 08:00 |
| `magicformula.json` | `magic-formula-portfolio` | `com.amar.magic_formula` | weekly Mon 08:00 |
| `businesses.json` | `business-hunter` | `com.amar.business_hunter` | daily 07:15 |
| `funding.json` | `funding-rate-arb` | `com.amar.funding_rate_arb` | hourly |
| `contracts.json` | `sam-contracts` | `com.amar.sam_contracts` | daily 08:00 |
| `opportunities.json` | `opportunities` | `com.amar.opportunities` | 3x daily |

Mechanism, install and the gotchas that actually bite: `~/personal/automation/LAUNCHD.md`.

### Why not CI

This repo carried three generator workflows (NBA, NFL, F1) from the start. Each checked
out a **private** model repo, which needs a fine-grained PAT as `REPO_ACCESS_TOKEN`.
That secret was never created, so `actions/checkout` aborted and **every scheduled run
failed, for five months, without exception.** They were deleted on 2026-09-14.

Creating the PAT would not have fixed them, which is the more useful lesson:

- **`nba-prediction` and `nfl-prediction` cannot bootstrap in CI at all.** Their
  workflows restored `data/` from an `actions/cache`, but `data/*.db` is gitignored --
  the 20 MB SQLite exists only on this machine. A cold cache means no database.
- **`sam-contracts` cannot ever run in CI.** Recurrence is only observable to a process
  that has been recording daily snapshots; see "Why this one cannot run in CI" above.
- **`funding-rate-arb` is geo-blocked.** Several venues refuse datacenter IPs, so it
  needs a residential connection.
- **`f1_prediction` was the only one that genuinely could have run in CI** -- and it was
  the one feed with no local job, so it was the one that showed "Not published yet" on
  the live site for five months. One publishing model for everything is worth more than
  the one feed that could have used the other one.

A generator that cannot produce a slate should still emit a valid payload with a current
`generated_at` and an empty list. That publishes an honest "no games scheduled" instead
of failing the run.

## `opportunities.json`

The cross-source board. **The only nested payload on the site**: its list holds per-source
*sections*, not items. Generated by `~/personal/opportunities/aggregate.py`, which merges
what each source repo already wrote on its own schedule — it runs no scanner itself, so a
slow or broken source can only make its own section go quiet.

```json
{
  "generated_at": "2026-09-01T08:06:52Z",
  "methodology": "Ranked within each source; no cross-source score. ...",
  "total_opportunities": 8,
  "fresh_sources": 1,
  "sources": [
    {
      "source": "funding_drift",
      "label": "Perp funding vs realized drift",
      "status": "fresh",
      "as_of": "2026-09-01T07:56:32Z",
      "age_hours": 0.1,
      "count": 15,
      "caveat": "An observation, NOT a trade recommendation. ...",
      "note": null,
      "opportunities": [
        {"rank": 1, "source": "funding_drift", "title": "BTR on HTX",
         "detail": "24h return +108.5%, funding -0.0%",
         "metric_value": 1.085, "metric_display": "+108.5%", "link": null}
      ]
    }
  ]
}
```

Rules the validator enforces on top of the shared ones:

- **`status` is one of `fresh | empty | stale | missing | error`.** They are not
  cosmetic. `empty` means the scan ran and nothing cleared the bar; `missing` means it
  never ran. Those mean opposite things and the page renders them differently.
- **A section outside `fresh`/`empty` may not carry items.** The whole purpose of the
  `stale` state is to stop old numbers being presented as live, so publishing items
  beside a stale marker defeats it. The aggregator drops the items itself; this is the
  backstop.
- **`caveat` is required and may not be empty**, on every section. The board mixes
  sources whose numbers mean very different things, and several of the generators
  feeding it exist mainly to warn about their own output — `funding-drift`'s own study
  found its ranking is ~99% price momentum. A board that dropped the caveat would be
  actively misleading, so it is a contract violation rather than a style choice.
- **`metric_value` must be a JSON number.** It is the sort key for the section; a string
  sorts lexicographically and silently reorders the board.
- **`source` keys must be unique** across sections.
- Every item needs `title` and `metric_display`. `detail` and `link` are optional.

**There is deliberately no cross-source score.** A crypto arb in basis points, an
earnings yield and a contract cadence are not commensurable; one combined leaderboard
over them would be invented. Sections are ranked internally and presented grouped.

## Paper A/B experiments (`pm_btc_paper`, `kalshi_mm_paper`)

An old strategy against its rewrite, run side by side in paper on the same markets.
Generated by `polymarket-btc-options/ab_report.py` and `prediction-mm/scripts/ab_report.py`,
pushed daily by those repos' launchd jobs. The rule the feed exists to keep: a running
total is never published as a result.

| Field | Rule (enforced by `check_paper_ab` / `check_paper_power`) |
|---|---|
| `paper` | literally `true` |
| `status` | `collecting` or `verdict`; `collecting` refuses any comparison verdict |
| `unit`, `min_units_for_verdict` | `window` or `day`; the sample size fixed before the first fill |
| `headline`, `caveats[]`, `kill_criteria[]` | non-empty |
| `arms[]` | `name`, `role` (exactly one `control`), `description`, `units`, `fills`, `size`, `pnl` |
| `comparisons[]` | `treatment`, `control`, `verdict` (`collecting` / `better` / `worse` / `indistinguishable`; not `collecting` only at or above `min_units_for_verdict`); `diff` with its `ci`; optional `p_value`, `mde`, `sessions_to_detect` |
| `multiple_comparisons` | `tests`, `alpha`, `bonferroni_alpha`, `expected_false_positives`, `nominal`, `survive_bonferroni` (names `"treatment vs control"`, each with p below `bonferroni_alpha`); the page tones only survivors |
| `daily[]` | `{date, pnl: {arm: number}}`, strictly ascending; drawn as the cumulative chart and the day rows |
| `arms[].decomposition` | `{horizon_s, spread, adverse, carry, unattributed}` summing to the arm's `pnl` within 5 cents; optional `ledger_gap`, `inventory`, `fill_stats`, `quote_uptime.quoting` |
| `arms[].restated`, `restated` (kalshi, optional) | `{pnl, ledger_gap, cumulative, pnl_per_unit, pnl_per_unit_ci}` per arm and `{comparisons, multiple_comparisons}` top level, checked like the reported ones; when present the cards and power panel are restated |

## `crypto_fund_carry.json` / `crypto_fund_drift.json` -- crypto paper funds

Published every 6 hours by `publish_fund.sh` in `funding-rate-arb` and `funding-drift`
(each fund steps hourly; every step is kept in `equity_curve`). Paper only. Optional
blocks are validated when present (absent or `null` passes, malformed is refused).

| Field | Rule |
|---|---|
| `fund` | `"carry"` or `"drift"`, matching the feed name |
| `paper` | must be literally `true` |
| `starting_equity`, `equity`, `return_pct` | `return_pct` must equal `equity / starting_equity - 1` (to 1e-4) |
| `realized_pnl`, `unrealized_pnl`, `fees`, `asleep_hours`, `excluded_hours` | numbers |
| `open_positions` | must equal `len(positions)` |
| `positions[]` | `coin`, `legs` (venue text), `side` (`long` / `short` / `null` for two-legged carry), `margin` >= 0, `funding`, `pnl` |
| `closes[]` | `coin`, `what`, `pnl`; `date` may be null |
| `equity_curve[]`, `daily[]` | `date` string + `equity` number; hourly for the last 7 days, daily before |
| `settlement` | object with a `note`: how much funding was settled from venue history vs estimated |
| `benchmark` (optional) | `{name, curve: [{date, equity > 0}]}`, ascending; a second chart line indexed to starting equity |
| `edge_test` (optional, not checked by the validator) | `trades`, `win_rate`, `gross_per_trade`, `gross_t`, `fee_per_trade`, `net_per_trade`, `verdict`; optional `random_walk_win_rate`, `*_per_trade` splits, `fees_pct_of_capital_per_day` |
| `edge_by_bucket` (drift, optional) | `{trades, cells, bonferroni_t, survive_bonferroni, rows: [{by, bucket, n >= 2, gross, net, t, ci95}]}`; a listed survivor must clear `bonferroni_t`; rows with \|t\| >= 2 are shown, toned only if surviving |
| `counterfactuals` (drift, optional) | `{note, rows: [{scenario, n >= 1, final_equity, net_per_trade, t or null, max_drawdown_pct <= 0}], cooldown_split_sample: {n_first, n_second, removed, chosen_hours, second_net, second_net_with_rule, removed_net_per_trade, removed_t}}`; rows starting "book cost" sort after `actual`; nothing is toned |
| `risk` (optional) | `days`, `daily_vol_pct`, `sharpe_annualized` inside `sharpe_ci95`, `max_drawdown_pct`, `drawdown_pct` <= 0, `worst_day_pct`; `kill_switch` `{at_drawdown_pct < 0, tripped, equity_then, pnl_since}` is reported, never applied |
| `exposure`, `funding_forecast` (carry, optional) | `{gross_notional, largest_position_pct, venue_limit}`; `{since, forecast, settled, capture}` |

## Optional blocks the site charts when present

None of these is required; a feed that publishes one gets the panel, a feed that does not
loses nothing. The rows marked *checked* are validated when present (absent or `null`
passes, malformed is refused).

| key | published by | what the site draws |
|---|---|---|
| `equity_curve` `[{date, equity}]` | books, funds | cumulative return since inception, with a hover readout; a sparkline on the home card and the live board |
| `benchmark_curve` `[{date, return_pct}]` | stock-levels | the benchmark's daily path on the same axis. Without it only `benchmark_return_pct` is known and the benchmark is a straight dashed line to that endpoint |
| `attribution` `{sleeves, curve, other_pct, basis}` | stock-levels | cumulative contribution of each strategy sleeve, and the account's remainder |
| `published_record.calibration` `{buckets, vs_market, before, since}` | nba | stated probability against how often it won, as a reliability diagram and rows |
| `published_record.by_day`, `track_record.by_week` | nba, mlb, nfl | running accuracy against the baseline, and running flat-stake P&L against zero |
| `price_pnl`, `basis_pnl`, `funding_pnl` *checked* | funds | P&L attribution beside realized / open / fees |
| `deals[]` `flip` `{arv_conservative, arv_target, reno_high, roi, roi_downside}`, `value_low`, `value_high`, `comps` *checked* | real_estate | comp range with its sale count and the flip return at both ends, detail page only |
| `track_record.by_quintile` `[{score_low, score_high, n, mean_edge}]` *checked* | real_estate | mean discount by score quintile; the counts must sum to `resolved` |
| `sectors` `{name: count}`, `changes` `{since, entered, left}`, `track_record.cohorts_ahead` *checked* | magicformula | sector mix (must sum to the ideas published), list changes, cohorts ahead of the benchmark |
| `betting.roi_ci95` (also under `every_pick`, `value_rule`) *checked* | nba, mlb, nfl | the flat-stake ROI's 95% interval and bet count; must contain `roi` |

## Front end, in four files

`predictions.js` is the feed engine (freshness, staleness, the compact renderers).
`feed.js` renders one feed in full. `ui.js` is the shared interface layer: the line chart
and its crosshair readout, sparklines, the calibration diagram, the home page's live
board, fact chips, and the command palette (`/` or Cmd-K). `style.css` holds the tokens.
Charts are HTML strings made interactive by one delegated listener in `ui.js`, so a
renderer only has to return `UI.chart({labels, series, fmt})`. After changing any of the
three scripts, bump the `?v=` on the script tags in both HTML files and run
`node tools/render_check.mjs`.

## The run ledger keeps one run per day for the books

`tools/archive_history.py` writes one line per published run, except for the three paper
books (`DAILY`), which keep the last run of each UTC day. stock-levels publishes many
times a session and its ledger had reached 50 MB.

## Future work

Each item: what / why / how / done when. The 2026-12-25 audit compared every key in
`predictions/*.json` with what `predictions.js` and `feed.js` read.

- **Business card cannot say which trend rule priced it.** `trend_multiple` is the six-month
  rule where the listing's monthly profit is known and the year-on-year rule otherwise, but
  `profit_6m` is not published, so the card says "trend-adjusted profit" for both and the guide
  explains the two. How: business-hunter publishes `profit_6m`; `renderBusinesses` then prints
  "last six months annualised $X" or "year-on-year". Done when each card names its rule.
- **Flip cost wording is read from `method.assumed`.** `renderDeals` prints "net of 2% buying
  costs, 6% selling costs and six months' carry" only when the payload's own `flip.roi` method
  sentence says "net of" (the 2026-12-27 payload is gross). How: real_estate publishes the cost
  rates as numbers (`flip.buy_cost`, `sell_cost`, `carry_months`); print those and drop the text
  match. Done when the page's cost figures come from fields.
- **Lane concentration has no interval and is office-wide.** The lane row prints
  `top_awardee_share` of `awards_n` labelled a lower bound. How: when sam-contracts publishes a
  lane-only share with a Wilson interval (its README backlog), print the interval and drop
  "office-wide". Done when the row shows the lane's own share with its interval.
- **Kalshi decomposition and latency ladder are still the ledger's.** Since 2026-12-27 the
  cards, verdicts, power panel, chart and day rows read `restated` (asserted on the live file
  in `tools/render_check.mjs`), but `decomposition` sums to the reported `pnl` and
  `latency_curve[].rungs[].pnl` / `breakeven_rebate_bps` are the ledger's; both panels say so.
  How: prediction-mm `scripts/ab_report.py` publishes the split and the rungs on the fills'
  cash flows (or fixes the ledger and drops `ledger_gap` and `restated`, after which the
  validator should require `fees + unsplit` to equal `unattributed`). Done when no figure on
  the page is the ledger's except where labelled reported.
- **Kalshi headline is the ledger's.** `headline` still states the reported verdicts
  ("v2_niche indistinguishable"), which the restated comparisons contradict, so
  `renderPaperAB` drops it while `restated` is present. How: `ab_report.py` writes the
  headline from the restated comparisons. Done when the page prints it again.
- **Parcel tax source has no wording.** The validator accepts `rental.tax_source` =
  `"parcel"` and `rentalLine` prints it as "(parcel)". How: once real_estate publishes it,
  print "(county parcel record)" or the producer's own label. Done when a live deal shows it.
- **Phone pages are still over 8,000px.** Measured at 390px (`scrollHeight`) on 2026-12-28,
  before to after that day's folds: home 30,383 to 22,359, pm_btc_paper 14,187 to 9,185,
  kalshi_mm_paper 8,284 to 8,452 (its four variant arms now fold under their own summary
  beside the one-arm collecting fold); unchanged: opportunities 9,771, nfl 8,652,
  polymarket_whales 8,533, nba 8,466, crypto_fund_drift 8,461, stock_levels 8,443,
  magic_formula 8,251, real_estate 8,205. Everything left open is a result, a verdict, a
  caveat on a headline or one of the first ten picks, so the rest needs an owner decision:
  opportunities is three rows and a caveat per source (`renderOpportunities`); nba keeps six
  "not significant" disagreement subsets open; the whales copy cuts could open two rows
  instead of ten; magic_formula leaves all 17 weekly cohorts open (`sessionsPanel` folds
  other lists past five); "This run" and "Other feeds" cost about 1,500px on every page
  (`factsPanel`, `siblingNav`). Done when no page exceeds 8,000px.
- **Owner decision: the home page below the feeds.** Since 2026-12-28 a home card is a
  summary (headline chips, one verdict line or the top row, a link), and the feeds section
  is 7,830px of the 22,359 at 390px (3,500 of 10,860 at 1280px). The hero is 1,370 and the
  resume sections are 13,030 (projects 6,716, experience 2,287, leadership 1,081, education
  1,050), so the page cannot reach 8,000px without folding them. How: `<details>` per
  project past the first few in `index.html`, or move the resume to its own page. Done
  when home is under 8,000px at 390px.
- **Home cards without a measured verdict show their top row.** funding, funding_drift,
  polymarket_whales, news, business_hunter, real_estate, contracts and ad_capital have no
  `verdict` in `FEEDS` (`predictions.js`), so the card prints the first list row and the
  renderer's notes. How: a `verdict` per feed from fields already published (whales
  `verdict`, real_estate `track_record`, ad_capital `published_sample`, news
  `out_of_sample`). Done when every home card carries one line with its n.
- **Swing closed positions cover part of the record.** `attribution.closed` is built from
  the 40 fills recorded since 2026-12-11 (`fills_recorded`, `fills_from`, both printed) and
  sums to about -3.4% of starting equity, while `realized_contribution_pct` beside it is
  -9.78% over all 300 trades. How: stock_prediction backfills the fill log (its README
  item), after which the page drops the "recorded since" qualifier. Done when the closed
  rows sum to the realized figure.
- **Magic Formula book has no universe comparison yet.** `attribution.vs_universe` was
  `{n_days: 0}` on 2026-12-28 (the producer's universe cache was missing or stale), so the
  row reads "0 of the 20 days needed". How: magic-formula-portfolio refreshes
  `web/universe_closes.csv`; the page needs nothing. Done when the row prints an alpha t.
- **Paper A/B headline disagrees with the arms.** pm_btc_paper `headline` ends "Latency-ladder
  arms are still collecting" while all fifteen rungs carry a verdict. How:
  polymarket-btc-options writes the headline from `comparisons`. Done when it does not say
  collecting for an arm that is not.
- **Stock levels: figures to check at the producer.** On 2026-12-28 the page showed shorts
  APP -94.65% (-1 sh at $257, now $499) and AXON -43.75% (-1 sh at $300, now $431), which
  are either real losses on one share or stale entry prices; and the trading-cost chip
  "cost +$37" is toned green by `chipify` because it starts with a plus. How: stock-levels
  checks `avg_entry` on its one-share shorts; the chip goes neutral with the `{text, tone}`
  item below. Done when both are explained or fixed.
- **Fold summaries do not pluralise.** `foldRows` in `feed.js` prints "1 more positions"
  (live on kalshi_mm_paper as "1 arms still collecting" since 2026-12-28) and would print
  "1 cuts by age of the closing quote". How:
  pass singular and plural nouns, or reword the summaries to forms that read with any count
  ("more: 1"). Done when `render_check` renders a one-row fold and the summary reads right.
- **Chips are toned by text, not by a test.** `chipify` in `ui.js` tones a chip by the sign
  of its first number and now skips per-trade means, anything quoting t or a CI, and
  sentences; it cannot see n, so the carry fund's Sharpe (CI excludes zero on 34 days) is
  untoned too. How: build chips from `{text, tone}` pairs in `feed.js` and tone with
  `Predictions.backed`. Done when `STAT` is gone from `ui.js`.
- **Whales copy cuts are coloured on uncorrected intervals.** `copy.by_price` and
  `copy.by_secs` are nine cuts, each toned when its own 95% CI excludes zero on 30+ follows
  (live: "Time left 61-150s" -21.6%). How: the producer publishes a corrected interval or a
  `survives` flag per cut, as nba `disagreement` does. Done when a cut is toned only on it.
- **Owner decision: colour on single facts.** Since 2026-12-27 statistics are toned only on
  n >= 30 with a supporting interval (`Predictions.backed`); a position's, closed trade's or
  day's own P&L, a graded pick and the confidence tiers keep their colour as facts. Decide
  whether those go neutral too.
- **Contracts note prints a raw exception.** `incumbents_note` carried "USAspending lookup
  failed: <urlopen error [Errno 60] Operation timed out>" on 2026-12-27. How: sam-contracts
  publishes a plain reason ("USAspending timed out") and the validator refuses "<urlopen".
  Done when no page prints an exception repr.
- **Phone chart ticks sit inside the plot.** Below 560px `style.css` raises `.ich-tick` to
  28 viewBox units (about 10px on screen) and moves the y labels inside the plot above
  their grid lines, where a line can cross them. How: pass a narrower `size` to `UI.chart`
  from a `matchMedia` check so the margin fits the labels. Done when no label overlaps a
  series at 390px.
- **Patched render_check blocks the live files now cover.** On 2026-12-26 every page was
  opened on live data (headless Chrome, 1280px and a 390px frame) and the round-9 panels
  read correctly, but the patched payloads in `tools/render_check.mjs` for nba `market` /
  `reliability` / `disagreement`, whales `verdict` / `copy` / `by_wallet`, fund
  `risk.kill_switch`, contracts `closing_soon` / `fit_validation` / `incumbents`, news
  `out_of_sample`, swing `attribution`, ad_capital `published_sample`, businesses
  `dscr_by_rate`, real_estate `rental` and stock_levels `tca.by_size` are still there
  (drift `counterfactuals` is asserted live since 2026-12-27; its patch stays for the null-t
  row the live file lacks). How:
  for each, assert on the live file the way the 2026-12-26 blocks do (`live` in the detail
  loop) and delete the patch unless it exercises a branch the live file cannot (the
  not-tripped stop, a failed incumbents lookup). Done when no patched block duplicates a
  live assertion.
- **Rental grid unread.** real_estate `deals[].rental.grid` = `[{rate, vacancy,
  cash_on_cash, dscr}]` (rate -1/0/+1 point by vacancy 0/5/10%) is in the producer and not
  shown; the page prints the base case and `rent_sensitivity` only. The live file carried no
  `grid` on 2026-12-26 (the feed last ran 12-24), so it was not built blind. How: a folded
  `<details>` table under `rentalLine` in `predictions.js`, grid rows checked in
  `check_deal`. Done when the nine cells render and the validator refuses a short grid.
- **Open notices by fit are not listed.** contracts `open[]` is drawn only where a notice
  carries `incumbents`; the fit-ranked list itself (`fit`, `fit_reasons`, `days_left`)
  still reaches the page only through the opportunities board; `fit` and `fit_reasons` are
  printed on the candidate-incumbent rows since 2026-12-26. **Owner decision:** whether
  to list it while `fit_validation.verdict` says the score is not shown to rank anything.
- **render_check boot is repeated.** Every patched block in `tools/render_check.mjs`
  repeats the same four lines to boot a detail page. How: one `detail(key, patch)` returning
  the element map, used by all of them. Done when the output is identical before and after.
- **Arm card reads the last comparison for an arm.** `renderPaperAB` keys `verdicts` by
  treatment, so an arm compared with both the control and its parent (`pm_btc_paper`
  `maker_micro`, the skew arms) shows the parent comparison under a "than control" label.
  Live since 2026-12-28: the eight read "Indistinguishable from control" on the comparison
  with their parent, inside the folded group (`armVerdict` in `predictions.js`). How: label
  by the comparison's own `control` ("than maker_anchored"). Done when `render_check` asserts it
  on a patched payload.
- **Whale ROI is coloured by sign.** `whalesRecordPanel` tones ROI green or red; the
  producer publishes an interval on the profitable rate only, so there is nothing to gate
  the colour on. How: publish `roi_ci95` from the whales generator, colour only outside
  it. Done when `render_check` asserts the class against the interval as it does for the
  market rows.
- **mlb bet cells are uncorrected.** `bet_breakdown` carries eight overlapping cells with
  per-cell intervals and a note saying so; one (edge 0.05-0.10) is coloured red because its
  own interval excludes zero. How: publish a Bonferroni-adjusted interval or a `survives`
  flag from `mlb-prediction/track_record.py` and gate the colour on that. Done when no cell is
  coloured on an uncorrected interval.
- **No light theme.** `style.css` has one dark palette and no `prefers-color-scheme` or
  `data-theme` rule, so there is nothing to check in light mode. **Owner decision:**
  whether the site gets one; if so, colours move to tokens on `:root` and the `SERIES`
  palette in `ui.js` needs a light-surface step validated the same way.
- **Published and still unread.** businesses `cash_on_cash`, `profit_trend`,
  `price_change`, `market.p25_multiple`/`p75_multiple`; contracts `lane_evidence`,
  `next_expected`, `market.by_*`; f1 `races[].finishers`; mlb `vs_market.coin_flip_log_loss` is shown, `by_day` prices are not; news `volume_z`,
  `sentiment_mean`; polymarket_whales `pnl_t_stat`, `late_window_*`; kalshi
  `exits.*.per_contract_c`, `live_markouts_c`, `per_market_pnl_ci`; pm `fill_stats.tactics`,
  `quote_uptime.blocked_by`, `max_drawdown`; nba/nfl `ev_per_dollar`; f1 `winner_hit_rate`;
  most of `options_levels`.
  How: one panel per feed in `feed.js`, a shape check in `validate_predictions.py`, an
  assertion in `tools/render_check.mjs`. Done when the audit lists none of them.
- **What-if drawdowns past -100% need a sentence.** The drift fund's book-cost rows re-sum
  closed trades without a margin floor, so equity goes negative and `max_drawdown_pct`
  reads -206% to -465% on 2026-12-27. How: either the producer
  (`funding-drift/counterfactual.py`) floors equity at zero and reports the day it would
  have been wiped out, or `renderFundFull` adds "equity below zero: the fund would have been
  closed" to such rows. Done when no row prints a drawdown beyond -100% without that text.
- **Small-sample market rows are toned.** nfl "Quote within 60 minutes of kickoff" is green
  on 2 priced games because its interval excludes zero. How: in the vs-market rows of
  `feed.js`, tone only rows above a minimum game count (owner picks it; 30 is the usual
  floor). Done when render_check asserts an n=2 row is untoned.
- **Whale history chart starts in September.** The whales "History" chart's x-axis spans
  from 2026-09-01 while the series has about 12 days, so the line sits in the right
  sixth. How: trim leading null points in the chart's series before `UI.chart`. Done when
  the first label is the first scored day.
- **Opportunities board formats money its own way.** Its item text arrives pre-formatted
  from the producer ("listed $400.0K") where the real estate page prints "$400K". How: in
  the opportunities repo's section builders, format with whole $K as the site does. Done
  when both pages print the same string for the same listing.
- **Fund `edge_test` is unvalidated.** The page renders it and its verdict; the validator
  checks none of it. How: a block in `check_fund_extras` (ints for counts, numbers for the
  per-trade figures, a non-empty `verdict`) with a refusing test. Done when a malformed
  `edge_test` is refused.
