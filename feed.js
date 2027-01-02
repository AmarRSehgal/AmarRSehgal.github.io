// feed.html: one feed in full, with the notes behind it, off ?feed=<key>. Rendering a
// payload lives in predictions.js and is shared with the home page; here is the
// per-project prose and the fuller renderers for feeds whose compact row drops data.
//
// Repos are private, so a project is NAMED here and not linked.

// An IIFE because script tags share ONE global scope: a top-level `const esc` here
// collides with predictions.js's `function esc` and the whole file fails to parse.
(function () {
'use strict';

const P = window.Predictions;
const { esc, row, pct, signedPct, signedCents } = P;
const signedPct1 = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';

const PROJECTS = {
    crypto_fund_carry: {
        title: 'Funding Carry Fund (paper)',
        tagline: 'Cross-exchange funding carry, traded hourly with paper capital and settled from the venues\u2019 own history.',
        repo: 'funding-rate-arb',
        stack: ['Python', '13 exchange APIs', 'launchd'],
        what: 'The funding-rate scanner\u2019s own portfolio simulator, run as a persistent fund: '
            + 'it holds the same coin long on one exchange and short on another, so price moves '
            + 'mostly cancel and what is left is the gap between the two funding rates.',
        how: 'Every hour the scanner fetches all venues, ranks routes by cost-adjusted return on '
            + 'capital, and the fund rebalances toward the top routes within $1,000 per exchange '
            + 'and 3x on perpetual legs, holding each new route long enough to collect at least '
            + 'one funding payment. Before each step it settles the time since the last one from '
            + 'the venues\u2019 history: every funding payment at its real rate. Nothing is '
            + 'liquidated: margin is assumed to be moved between venues whenever a leg needs it, '
            + 'so a hedged pair is never force-closed. A route is only opened if its two legs are '
            + 'priced within 3% of each other (wider means two different tokens or a broken feed), '
            + 'and a route that drops out of the ranking is held until its funding has paid back '
            + 'its fees, up to 72 hours.',
        data: 'Public REST APIs of 12 exchanges (Binance and Bybit refuse US connections; Coinbase '
            + 'INTX prices were unusable). Funding history from 11 of them. The fund started with '
            + '$13,000 across 13 venues; Coinbase\u2019s $1,000 now sits idle.',
        limits: 'Fills are simulated at the quoted price, with taker fees but no slippage or queue. '
            + 'Lighter publishes no usable funding history, so its legs use the '
            + 'last seen rate. New entries only happen while the machine is running; stretches '
            + 'longer than seven days asleep are excluded rather than reconstructed.',
    },
    crypto_fund_drift: {
        title: 'Funding Drift Fund (paper)',
        tagline: 'Trades perps whose funding rate disagrees with how the price has actually moved, with paper capital.',
        repo: 'funding-drift',
        stack: ['Python', 'OKX + 7 exchange APIs', 'launchd'],
        what: 'The drift scanner\u2019s own portfolio simulator, run as a persistent fund: when a '
            + 'market\u2019s 24h price move and its funding rate diverge by more than 2%, it takes '
            + 'the side the funding is mispricing and exits when the gap closes.',
        how: '$1,000 per exchange at 3x. Exits on drift falling under 0.5% or flipping sign, a 5% '
            + 'stop, a 10% take-profit, or 72 hours held. Before each hourly step it settles the '
            + 'time since the last one from history: real funding payments, and stops or '
            + 'take-profits filled at their level in the hour they were crossed.',
        data: 'Perpetual 24h returns, volumes and mark prices from OKX (Binance futures refuses US '
            + 'connections); funding rates and funding history from seven exchanges.',
        limits: 'Simulated fills at the quoted price with taker fees, no slippage. The universe '
            + 'includes tokenised leveraged stock funds that exchanges list as perps. Signal-based '
            + 'exits and new entries only happen while the machine is running.',
    },
    swing_book: {
        title: 'Swing Book (live paper)',
        tagline: 'MultiFactorV3 signals executed into a $100k Alpaca paper account -- a falsification test, not a showcase.',
        repo: 'stock_prediction',
        stack: ['Python', 'Alpaca', 'pandas', 'backtesting.py'],
        what: 'The MultiFactorV3 swing signals, actually executed. Signals are generated '
            + 'after the close and the orders go in at the next open, so no fill can '
            + 'precede the data that produced it.',
        how: 'Equal weight across the live signal set with an 8% per-name ceiling and a '
            + '2% cash buffer. Each session reconciles the account to the target book: '
            + 'exits first to free buying power, then entries. Order ids are derived from '
            + '(strategy, symbol, side, session) so a retry or a double-fire is a no-op '
            + 'rather than a doubled position.',
        data: 'Alpaca for fills, positions and equity; consolidated SIP daily bars, '
            + 'split- and dividend-adjusted, for the benchmark.',
        limits: 'This book exists because the strategy\u2019s own walk-forward says it '
            + 'LOSES: 3 of 17 windows beat the benchmark, average edge -3.2%, Sharpe '
            + '0.463 against 0.801 for buy-and-hold. The question it settles is whether '
            + 'that holds with real fills. It has 180 days to answer before the review '
            + 'is forced. And paper fills model no queue position and no partial fills, '
            + 'so this beats a backtest and is still not a real book.',
    },
    mf_book: {
        title: 'Magic Formula Book (live paper)',
        tagline: 'The value screen bought in monthly tranches into a $100k Alpaca paper account.',
        repo: 'magic-formula-portfolio',
        stack: ['Python', 'Alpaca', 'yfinance'],
        what: 'Greenblatt\u2019s construction, run properly: five names a month toward a '
            + '25-slot book, each held about a year, sold on a tax-aware date.',
        how: 'Tranches are sized off a fixed slot count rather than current equity -- '
            + 'sizing off equity makes every buy a function of how the book has done so '
            + 'far, which concentrates into a winner and starves a loser. One tranche per '
            + 'calendar month, enforced by the order id. Sells are surfaced, never placed '
            + 'automatically: a wrong-side-of-the-line realisation cannot be undone.',
        data: 'Alpaca for fills, positions, equity and dividend credits; the screen '
            + 'itself still comes from the hand-pasted magicformulainvesting.com universe.',
        limits: 'It replaces a hand-kept positions.json whose entry prices were typed in, '
            + 'which counted no dividends at all on a screen full of payers, and which '
            + 'had no corporate-action handling. Those are fixed here. What is not fixed: '
            + 'Magic Formula is a multi-year strategy, so a year of this says very little, '
            + 'and paper fills are simulated.',
    },
    stock_signals: {
        title: 'Swing-Trade Signals', tagline: 'Live MultiFactorV3 entries and holds across the S&P 500 top 100.',
        repo: 'stock_prediction', stack: ['Python', 'pandas', 'backtesting.py'],
        what: 'The signal side of the swing strategy: which names currently carry an '
            + 'entry or a hold, with the composite factor score behind each.',
        how: 'A six-factor composite -- trend, momentum, pullback depth, volume '
            + 'confirmation, volatility regime and a moving-average filter -- scored '
            + 'daily across the universe. The book that trades these is published '
            + 'separately as the Swing Book.',
        data: 'yfinance daily bars, cached as parquet.',
        limits: 'The walk-forward on this strategy beat its benchmark in 3 of 17 '
            + 'windows with an average edge of -3.2%. These are the signals; the Swing '
            + 'Book page is where they get marked to an actual account.',
    },
    funding_drift: {
        title: 'Perp Funding vs Realized Drift', tagline: 'Perp markets where cumulative funding and cumulative return have diverged.',
        repo: 'funding-drift', stack: ['Python', 'aiohttp', 'asyncio'],
        what: 'Compares cumulative funding paid against cumulative realized return over '
            + 'a rolling window across nine exchanges, looking for markets where the '
            + 'losing side is under pressure to close.',
        how: 'Binance supplies the universal return series; every exchange contributes '
            + 'its own funding rate. Hyperliquid and dYdX fund hourly against 8-hourly '
            + 'elsewhere, which is normalised before comparison.',
        data: 'Public REST endpoints from nine venues. No API keys.',
        limits: 'The repo\u2019s own study found this ranking is ~99% price momentum -- '
            + 'rank correlation 0.996 with plain return -- and that the convergence '
            + 'reading of the funding term is backwards. It is published as an '
            + 'observation, and the caveat travels with the rows for that reason.',
    },
    contracts: {
        title: 'Federal Resale Lanes', tagline: 'Recurring US federal commodity buys, from a daily SAM.gov snapshot store.',
        repo: 'sam-contracts', stack: ['Python', 'SQLite', 'Click'],
        what: 'Federal buys that RECUR -- the only kind worth the weeks a SAM '
            + 'registration takes -- ranked by how strong the evidence for recurrence is.',
        how: 'The SAM.gov extract carries only currently-active notices, so recurrence '
            + 'is invisible to a one-shot scrape. A daily job snapshots the extract into '
            + 'SQLite and recurrence is observed across snapshot days. Every lane '
            + 'carries its evidence tier, and only OBSERVED means the buy was actually '
            + 'watched to repeat.',
        data: 'SAM.gov public daily Contract Opportunities extract, ~230MB, no auth.',
        limits: 'Line-item quantities and specs live in PDF attachments the extract does '
            + 'not carry, so this finds and classifies lanes but cannot compute a '
            + 'retail-versus-bid margin. Set-asides needing formal certification are '
            + 'excluded -- they are not reachable without one.',
    },
    ad_capital: {
        title: 'AD Capital Universe Scan', tagline: 'The paper book\u2019s own signal, run across a 374-name universe.',
        repo: 'ad-capital-v0', stack: ['Python', 'yfinance', 'Click'],
        what: 'A scan of the AD Capital universe using the quant book\u2019s own '
            + 'MultiFactorV3 signal, with ATR-based exit bands attached.',
        how: 'Refuses to publish below 80% universe coverage, and runs weekdays only -- '
            + 'a weekend rerun would republish Friday under a fresher timestamp and make '
            + 'a stalled job look live.',
        data: 'yfinance. The portfolio state itself lives in the repo as JSON.',
        limits: 'The quant book here runs the same MultiFactorV3 as stock_prediction, so '
            + 'it is not independent evidence about that strategy. The sector fund '
            + 'alongside it is discretionary and LLM-driven, which means its results are '
            + 'not attributable to a reproducible process and are deliberately not '
            + 'published as a track record.',
    },
    polymarket_btc: {
        title: 'Polymarket BTC 5-Min Binaries', tagline: 'Black-Scholes against Polymarket\u2019s own prices -- and the model loses.',
        repo: 'polymarket-btc-options', stack: ['Python', 'websockets', 'Rich'],
        what: 'Prices Polymarket\u2019s 5-minute BTC binaries with a cash-or-nothing '
            + 'Black-Scholes model against real-time EWMA volatility, and compares the '
            + 'result to the market\u2019s own quote.',
        how: 'Binance aggTrade feed drives an EWMA vol estimate; N(d2) gives the model '
            + 'probability. The section is gated on the payload\u2019s own verdict rather '
            + 'than a hardcoded empty list, so the day the measurement flips it starts '
            + 'showing rows by itself.',
        data: 'Binance WebSocket and the Polymarket Gamma/CLOB APIs. No auth.',
        limits: 'Measured: Polymarket\u2019s price scores a BETTER Brier than the model. '
            + 'What survives costs is a latency effect that crosses break-even within a '
            + 'few seconds of feed staleness. Publishing a ranking off that would be '
            + 'publishing noise, so the honest output is an empty section.',
    },
    pm_btc_paper: {
        title: 'Polymarket BTC: Taker vs Maker (paper A/B)',
        tagline: 'The original taker, against three passive quoters on the same windows.',
        repo: 'polymarket-btc-options', stack: ['Python', 'asyncio', 'websockets'],
        what: 'Runs the original model-versus-ask taker unchanged next to three passive '
            + 'makers that differ only in fair value: the Polymarket mid, the N(d2) model, '
            + 'and the mid moved by the spot-implied change since its recent average.',
        how: 'One process, one set of feeds: the Polymarket market websocket for the book '
            + 'and tape; BTC for the makers is a spread-weighted Binance + OKX mid (the taker keeps its original Binance feed). Makers quote an edge curve that '
            + 'skews against inventory, stop 60 seconds before the close, and hold to '
            + 'Polymarket\u2019s own settlement. Scored per window, paired on the same '
            + 'windows, with bootstrap intervals over windows rather than fills.',
        data: 'Polymarket Gamma, CLOB and market websocket; Binance spot. No auth.',
        limits: 'Paper fills: back of the queue, 0.4s to go live or cancel, and only a real '
            + 'print can fill. Maker rebates are ignored. No verdict is published before 200 '
            + 'settled windows -- a number fixed before the first fill.',
    },
    kalshi_mm_paper: {
        title: 'Kalshi Market Maker: v1 vs v2 (paper A/B)',
        tagline: 'The bot that lost $130 in April, against its rewrite, over the same days.',
        repo: 'prediction-mm', stack: ['Python', 'asyncio', 'Kalshi API'],
        what: 'v1 runs frozen at a git tag, unchanged. v2 runs twice: on v1\u2019s own '
            + 'niche universe, and on the hourly BTC/ETH strike ladders.',
        how: 'v2 never crosses the spread: its edge curve skews quotes against inventory '
            + 'until the reducing side quotes through fair value, and positions it cannot '
            + 'quote out of are held to resolution. Crypto fair value is a TWAP-aware binary '
            + 'model on Binance spot, anchored to the Kalshi book, with exposure netted '
            + 'across strikes. Books and trades come off Kalshi\u2019s websocket.',
        data: 'Kalshi REST and websocket; Binance spot for the crypto arm.',
        limits: 'Paper fills, and v2\u2019s simulator is stricter than v1\u2019s (it queues '
            + 'behind the size at its own price and waits for acks), which biases the '
            + 'comparison against v2. No verdict before 14 paired days.',
    },
    weather_risk: {
        title: 'Severe Weather Risk', tagline: 'Gradient-boosted severe-weather probability for ten US cities.',
        repo: 'weather_prediction', stack: ['Python', 'scikit-learn', 'Open-Meteo', 'NOAA'],
        what: 'Probability of a severe weather event in the next 24-72 hours per city, '
            + 'with current conditions scored against 30-year climate normals.',
        how: 'A gradient-boosting classifier trained on 400k+ NOAA Storm Events rows '
            + 'joined to historical weather at each event.',
        data: 'NOAA Storm Events bulk CSVs and the Open-Meteo archive API. No keys.',
        limits: 'The scheduled job is currently OFF. Open-Meteo archive requests fail for '
            + 'most cities while small requests to the same endpoint succeed, unresolved, '
            + 'and a 60% coverage floor now refuses to publish a partial scan rather than '
            + 'passing one city off as a ten-city run. The frequency model\u2019s R2 is '
            + '0.385 -- useful for seasonality, weak on year-to-year variance.',
    },
    stock_levels: {
        title: 'Stock Levels Book (live paper)',
        tagline: 'Five researched equity strategies in one $100k paper account.',
        repo: 'stock-levels',
        stack: ['Python', 'Alpaca', 'pandas', 'yfinance'],
        what: 'Runs five strategies drawn from published research against the 400 most '
            + 'liquid US names, long and short, dollar-neutral, rebalancing on a '
            + 'five-minute tick that no-ops outside the session.',
        how: '12-1 cross-sectional momentum ranked within sector and sized toward a 15% '
            + 'volatility target, switched off when the market is below its 200-day '
            + 'average; post-earnings drift ranked on each firm\u2019s own surprise '
            + 'history; a short SPY condor that only trades when the premium beats the '
            + 'expected loss computed from SPY\u2019s own return distribution; plus two '
            + 'intraday signals that are computed and recorded but funded at zero.',
        data: 'Alpaca consolidated SIP bars and option chains; yfinance for earnings '
            + 'surprises. The free plan cannot serve a bar until it is 15 minutes old, '
            + 'which is exactly why the two intraday sleeves are unfunded -- the delay '
            + 'forces entries 20 minutes later than the ones that were measured, and '
            + 'neither edge survives it.',
        limits: 'This replaced an opening-range options strategy that its own research '
            + 'killed: 1.5M events, no parameter set clearing its costs, the edge 5-6x '
            + 'short of the option hurdle. Shares were the fix -- the wrapper needed '
            + 'about 90bp before it made a cent, shares need about 5. Every Sharpe '
            + 'behind the current sleeves carries roughly +/-0.5 standard error on five '
            + 'years, so none of them is established. It runs forward as a record.',
    },
    nfl: {
        title: 'NFL Game Picks',
        tagline: 'Win probability and predicted margin for every game on the week’s slate.',
        repo: 'nfl-prediction',
        stack: ['Python', 'LightGBM', 'SQLite', 'ESPN public API'],
        what: 'Picks a side and a margin for each scheduled NFL game, with a stated '
            + 'confidence that is the model’s own win probability rather than a '
            + 'separate score.',
        how: 'Margin-adjusted Elo carried across seasons, rolling team form over the last '
            + '3/5/8 games, rest and short-week flags, and the current injury report. A '
            + 'gradient-boosted classifier produces the win probability; a companion '
            + 'regressor produces the spread.',
        data: 'ESPN’s public scoreboard and game-summary endpoints. No auth, no paid '
            + 'feed. Twenty seasons of completed games in a local SQLite database.',
        limits: 'One NFL season is 272 games, so a full season is a small sample by any '
            + 'statistical standard and a good year is not evidence of an edge. Market '
            + 'lines are collected but deliberately excluded from the features: they '
            + 'would dominate every other signal and the model would be reading the '
            + 'market back to you.',
    },
    news: {
        title: 'News Coverage',
        tagline: 'What the press is actually covering right now, ranked by how many '
            + 'independent outlets are carrying each story.',
        repo: 'news-sentiment-tracker',
        stack: ['Python', 'feedparser', 'VADER', 'SQLite FTS5'],
        what: 'The topics with the broadest coverage in the last 24 hours across 40+ '
            + 'news feeds and 17 social sources, with a surge figure comparing each '
            + 'topic against its own recent norm.',
        data: '55+ public RSS feeds. RSS serves only the last 24-48h, so the archive is '
            + 'built by fetching continuously rather than backfilled.',
        states: 'Ranked by BREADTH, never by sentiment. VADER mis-scores news language, '
            + 'so tone is shown as a coarse direction and only where the sample '
            + 'supports it \u2014 it is context on a topic, not a signal.',
        cadence: 'hourly',
    },
    polymarket_whales: {
        title: 'Polymarket Whale Watch',
        tagline: 'Who is actually making money on Polymarket\u2019s 5-minute BTC markets, '
            + 'and whether any of them has an edge in the closing seconds.',
        repo: 'polymarket-whale-tracker',
        stack: ['Python', 'asyncio', 'SQLite', 'Polymarket Gamma + Data APIs'],
        what: 'A daily snapshot of the largest winners across every 5-minute BTC market '
            + 'that resolved in the last 24 hours, with the biggest audited against '
            + 'their own full order flow.',
        data: 'Polymarket Gamma and Data APIs for markets and trades, Binance 1s klines '
            + 'for the settlement price. No API key, no account, nothing private.',
        states: 'A wallet appears only if it cleared the size threshold in the window. '
            + '\u201cToo little history to grade\u201d is the usual verdict and is '
            + 'reported as such rather than guessed at.',
        cadence: 'daily',
    },
    nba: {
        title: 'NBA Moneyline Picks',
        tagline: 'Daily win probabilities and predicted spreads for the night’s slate.',
        repo: 'nba-prediction',
        stack: ['Python', 'LightGBM', 'SQLite', 'ESPN public API'],
        what: 'A pick and a predicted spread for every game on today’s schedule, '
            + 'refreshed each morning once the previous night has been finalised.',
        how: 'Margin-adjusted Elo plus rolling five, ten and twenty-game team four-factor '
            + 'stats, rest days and win streak, fed to a LightGBM classifier. Its probability is not '
            + 'published raw: a logistic layer, fit on predictions the classifier made for '
            + 'games it had not seen, weighs it against Elo, because the raw number rated '
            + 'its 70%+ picks at 80% and they won 75%. Player injury impact is the only '
            + 'enhanced feature that survived ablation testing.',
        data: 'ESPN public API. 5,900 games and 129,000+ player box scores held locally.',
        limits: 'Walk-forward over 4,344 games since 2023 it picks 64.9% of winners, level with '
            + 'plain Elo (65.0%): the classifier improves the probabilities, not the picks. '
            + 'Picks rated 70%+ won 79.4% against 78.8% stated, mostly lopsided matchups a '
            + 'book also prices short. Model output, not a betting recommendation.',
    },
    mlb: {
        title: 'MLB Moneyline Picks',
        tagline: 'Win probabilities for the day’s slate, with the season’s measured record attached.',
        repo: 'mlb-prediction',
        stack: ['Python', 'LightGBM', 'XGBoost', 'pybaseball', 'MLB Stats API'],
        what: 'A win probability per game, in first-pitch order rather than sorted by '
            + 'confidence, with the model’s own record for the season rendered above it.',
        how: 'An ensemble over Elo, logistic regression, XGBoost and LightGBM. Features are '
            + 'starting-pitcher FIP/WHIP/K9/BB9, team OPS and wOBA split by opposing '
            + 'handedness, rolling bullpen ERA and FIP, margin-adjusted Elo, park factors, '
            + 'rest and travel. Leaking feature groups are dropped explicitly before '
            + 'training, and evaluation is a walk-forward through the season.',
        data: 'pybaseball (Baseball Reference and FanGraphs) for 2022-2025 history; the MLB '
            + 'Stats API for the live season. No auth.',
        limits: 'Baseball is the hardest of the three to beat and the payload says so: the '
            + 'published track record includes a McNemar test against always-picking-home, '
            + 'and the validator refuses any payload that quotes a record it cannot '
            + 'support. It carries no predicted spread — the model predicts a win '
            + 'probability and not a run margin, and inventing one would be exactly the '
            + 'kind of number this site refuses to print.',
    },
    f1: {
        title: 'F1 Race Predictions',
        tagline: 'Predicted finishing order for the coming race weekend, before practice runs.',
        repo: 'f1_prediction',
        stack: ['Python', 'scikit-learn', 'FastF1'],
        what: 'A full predicted finishing order for the next race, published Thursday '
            + '— ahead of the weekend, so it is a forecast rather than a readout of '
            + 'Friday pace.',
        how: 'A rolling-season model: rather than looking up the same Grand Prix in past '
            + 'years, it builds features from the races already run this season — '
            + 'average grid, average finish, points, DNF rate, qualifying position. Win '
            + 'and podium probabilities come from the spread of the forest’s '
            + 'individual trees, each of which gives a complete ordering, so they are '
            + 'genuine ensemble frequencies rather than a softmax over one point estimate.',
        data: 'FastF1, cached locally. A backtesting simulator compares four model families '
            + 'against two aggregation methods, three data windows and both the historical '
            + 'and rolling approaches.',
        limits: 'Twenty-odd races a season is very little training data, and a single '
            + 'safety car rearranges a result the model had no way to anticipate. '
            + 'Predicted position is a continuous score, so the gaps between adjacent '
            + 'drivers are often far smaller than the ordering implies.',
    },
    magic_formula: {
        title: 'Magic Formula Stock Screen',
        tagline: 'Joel Greenblatt’s earnings-yield and return-on-capital rank, recomputed weekly.',
        repo: 'magic-formula-portfolio',
        stack: ['Python', 'yfinance', 'Click', 'Rich'],
        what: 'The combined Magic Formula ranking — earnings yield plus return on '
            + 'capital — over a candidate universe, re-scored weekly against current '
            + 'prices and the latest available fundamentals.',
        how: 'EBIT over enterprise value gives the earnings yield; EBIT over net working '
            + 'capital plus net fixed assets gives return on capital. Each name is ranked '
            + 'on both and the two ranks are summed. The portfolio side of the project also '
            + 'tracks holdings and flags the one-year mark with tax-aware timing — sell '
            + 'losers on day 364, winners on day 366.',
        data: 'The candidate universe is pasted in by hand from magicformulainvesting.com. '
            + 'Fundamentals and prices come from yfinance with a 24-hour cache.',
        limits: 'Two clocks run here and only one of them is visible in the timestamp. The '
            + 'ranking re-runs weekly, so it is always fresh; the universe it ranks is a '
            + 'hand-pasted list that only changes when new quarterly filings land. That is '
            + 'what the banner above the names is reporting. It is a mechanical rank and '
            + 'says nothing about whether a business is sound.',
    },
    business_hunter: {
        title: 'Business Acquisition Screen',
        tagline: 'Small businesses priced below a fair-value band for their earnings type and size.',
        repo: 'business-hunter',
        stack: ['Python', 'stdlib only'],
        what: 'Listings from small-business marketplaces, scored on how far the asking '
            + 'multiple sits below a fair-value band built for that listing’s own '
            + 'earnings definition and size.',
        how: 'The band is the point. SDE is EBITDA plus owner compensation, so the same '
            + 'business prices at a very different multiple of one than the other, and a '
            + 'flat "3x is cheap" rule mostly finds mislabelled earnings. Bands come from '
            + 'IBBA Market Pulse and BizBuySell closed medians, with online businesses on '
            + 'their own band. The multiple is retaken on trend-adjusted profit: the lower '
            + 'of trailing-twelve-month profit and the last six months annualised where '
            + 'the listing\u2019s monthly profit is known, otherwise the two-year average '
            + 'after growth or one more year of the same fall. Rows whose earnings label cannot be scored are refused '
            + 'rather than guessed at, and the refused count is published.',
        data: 'Only the marketplaces that answer plain HTTP are in this feed. BizBuySell is '
            + 'Akamai-blocked and needs a manual rendering pass, so its rows are months '
            + 'stale between sweeps and are deliberately excluded here rather than decaying '
            + 'into dead links on a page claiming to be current.',
        limits: 'The measured rank-to-outcome correlation explains about 9.5% of rank '
            + 'variance — real information, and modest. Financials are self-reported; '
            + '"vetted" means the marketplace screened the P&L, not that anyone audited it. '
            + 'The cheapest multiples are almost never free lunches: sub-1x usually means '
            + 'owner wages dressed as profit, a misleading cash-flow definition, or '
            + 'platform risk correctly priced in.',
    },
    real_estate: {
        title: 'Real Estate Deal Screen',
        tagline: 'Residential listings priced below what comparable sales imply.',
        repo: 'real_estate',
        stack: ['Python', 'homeharvest', 'SQLite', 'Census ACS'],
        what: 'Active listings scored against sold comparables on five weighted factors '
            + '— relative value 30%, cash flow 20%, seller motivation 20%, upside 15%, '
            + 'market 15% — with anything over 40 persisted and tracked to outcome.',
        how: 'Comparable value is built per ZIP and property type from recent sold prices '
            + 'per square foot. The tracker re-scrapes solds later and matches them back to '
            + 'flagged deals, so the published track record is measured against what the '
            + 'houses actually sold for rather than against the model’s own scores.',
        data: 'homeharvest (Realtor.com), with optional Census ACS five-year data.',
        limits: 'Twelve states do not make sale prices public record. In those, Realtor.com '
            + 'reports no sold price and comps silently fall back to the last ASKING price '
            + '— a list-to-list comparison wearing the language of a sale. Deals in '
            + 'those states are refused by the site’s validator and never published, '
            + 'which excludes over seven thousand stored Texas deals.',
    },
    funding: {
        title: 'Funding Rate Carry',
        tagline: 'Perpetual funding carry routes that stayed positive across a day of scans.',
        repo: 'funding-rate-arb',
        stack: ['Python', 'Click', 'Rich'],
        what: 'Cross-exchange funding carry: long one venue, short another, collecting the '
            + 'difference in funding. Each row shows the net return over one funding hold '
            + 'after costs, with the annualised figure as the derived number.',
        how: 'Twelve perp venues are scanned hourly for spot+perp and perp+perp routes. '
            + 'Fees on both legs are netted out before ranking. A route is only published '
            + 'if it stayed positive across most of the last day of scans — so a short '
            + 'or empty board is the normal honest state, not a broken feed.',
        data: 'Public REST endpoints from OKX, Bitget, KuCoin, Gate, HTX, Backpack, GRVT, '
            + 'Crypto.com, Hyperliquid, Aster, Lighter and Pacifica. No API keys.',
        limits: 'The board is deliberately NOT the scanner’s top rows. Those are '
            + 'whichever altcoin is mid funding spike at four-figure APRs — correct '
            + 'arithmetic and a false promise, because the rate reverts long before a hold '
            + 'completes. Even the persistent rows ignore execution, borrow limits and the '
            + 'capital tied up on both legs, and a quoted APR annualises a rate that '
            + 'reprices every few hours.',
    },
    opportunities: {
        title: 'Opportunities Board',
        tagline: 'Every scanner’s current best rows, merged into one board without a cross-source score.',
        repo: 'opportunities',
        stack: ['Python', 'launchd'],
        what: 'A merge of what each scanner repo already published on its own schedule. It '
            + 'runs no scanner itself, so a slow or broken source can only quiet its own '
            + 'section.',
        how: 'Two rules the aggregator exists to enforce. There is no cross-source score: a '
            + 'funding APR, an earnings yield and a federal contract cadence share no unit, '
            + 'and one leaderboard over them would be a number invented to make a '
            + 'leaderboard possible. And every caveat travels with its items rather than '
            + 'being collected into a footnote, because several of these generators exist '
            + 'mainly to warn about their own output.',
        data: 'The published payload of each source feed on disk. Nothing is fetched.',
        limits: 'The board can be fresh while a source beneath it is not, so every section '
            + 'carries its own age and its own status. A section past its freshness budget '
            + 'is marked stale and publishes no items at all — showing yesterday’s '
            + 'rows under today’s timestamp is the failure this guards against.',
    },
};

// --- Fuller renderers, for the feeds whose compact row drops real data ---------

function renderF1Full(data) {
    const rows = data.predictions.map((p, i) => {
        const win = p.win_prob != null ? `${(Number(p.win_prob) * 100).toFixed(0)}%` : '--';
        const pod = p.podium_prob != null ? `${(Number(p.podium_prob) * 100).toFixed(0)}%` : '--';
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams">
                        <span class="pick-team">P${i + 1}</span>
                        ${esc(p.driver_full || p.driver)}
                    </div>
                    <div class="nba-meta">${esc([p.team, p.driver_code].filter(Boolean).join(' | '))}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">Win / podium</div>
                    <div class="nba-confidence confidence-med">${esc(win)} / ${esc(pod)}</div>
                    <div class="nba-pick-label">score ${Number(p.predicted_pos).toFixed(2)}</div>
                </div>
            </div>
        `;
    }).join('');
    return `<div class="f1-race-name">${esc(data.race_name)} ${esc(data.year)}`
        + `${data.round ? ` -- round ${esc(data.round)}` : ''} -- predicted finishing order</div>`
        + rows
        + `<div class="prediction-note">Win and podium probabilities are the share of the `
        + `forest's trees that rank that driver first or top three. Predicted position is `
        + `a continuous score, so drivers separated by a tenth are effectively tied.</div>`;
}

function renderFundingFull(data) {
    const rows = data.opportunities.map(o => {
        const rate = Number(o.net_at_hold);
        const apr = Number(o.net_apr);
        const hitRate = o.scans ? o.hits / o.scans : 0;
        const confClass = hitRate >= 0.9 ? 'confidence-high' : 'confidence-med';
        const legs = o.long_instrument === 'spot'
            ? `long ${o.long_venue} spot, short ${o.short_venue} perp`
            : `long ${o.long_venue} perp, short ${o.short_venue} perp`;
        const meta = [o.type, legs];
        if (o.cost_bps != null) meta.push(`round trip ${Number(o.cost_bps).toFixed(0)}bp`);
        meta.push(`positive in ${o.hits}/${o.scans} scans`);
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams"><span class="pick-team">${esc(o.base)}</span></div>
                    <div class="nba-meta">${esc(meta.join(' | '))}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">Net per ${esc(o.min_hold_h)}h hold</div>
                    <div class="nba-confidence ${confClass}">${rate >= 0 ? '+' : ''}${rate.toFixed(3)}%</div>
                    <div class="nba-meta">annualises to ~${apr.toLocaleString('en-US', { maximumFractionDigits: 0 })}%</div>
                </div>
            </div>
        `;
    }).join('');
    return rows + `<div class="prediction-note">The per-hold figure is what actually `
        + `happens over one funding period. The annualised figure extrapolates a rate `
        + `that reprices every few hours and is not a return you can lock in.</div>`;
}

// --- Equity curve -------------------------------------------------------------
//
// The book and its benchmark are both INDEXED TO PERCENT RETURN FROM INCEPTION rather
// than plotted in dollars: a book in dollars and an index level are different scales,
// and on two y-axes the crossover is an artefact of where each axis starts.

function equityChart(data) {
    const curve = (data.equity_curve || []).filter(p => p && p.equity);
    if (curve.length < 2) {
        return `<p class="prediction-none">${esc('The equity curve needs at least two '
            + 'sessions. It starts the day after the book opens.')}</p>`;
    }
    const base = Number(data.starting_equity) || Number(curve[0].equity);
    const series = [{ name: 'This book', values: curve.map(p => Number(p.equity) / base - 1) }];
    // The benchmark's daily path when the payload carries it; otherwise only its endpoint
    // is known, and it is drawn as a straight dashed line because inventing its daily
    // shape would be inventing data.
    const byDay = new Map((data.benchmark_curve || []).map(p => [String(p.date).slice(0, 10), Number(p.return_pct)]));
    // The funds publish theirs in dollars, seeded at the fund's own equity on the hour
    // tracking began, so it is indexed to the same base and is blank before that hour.
    const fund = (data.benchmark || {}).curve;
    if (fund && fund.length > 1) {
        let i = 0, last = NaN;
        series.push({ name: data.benchmark.name, values: curve.map(p => {
            while (i < fund.length && fund[i].date <= p.date) last = Number(fund[i++].equity) / base - 1;
            return last;
        }) });
    } else if (byDay.size > 1) {
        let last = 0;
        series.push({ name: data.benchmark || 'Benchmark', values: curve.map(p => {
            const v = byDay.get(String(p.date).slice(0, 10));
            return (last = Number.isFinite(v) ? v : last);
        }) });
    }
    const endOnly = !fund && byDay.size <= 1 && data.benchmark_return_pct != null;
    const neutral = Number(data.short_value) < 0;
    return UI.chart({
        labels: curve.map(p => String(p.date)), series, fmt: 'pct',
        ref: endOnly ? { name: `${data.benchmark || 'SPY'} (endpoint only)`, end: Number(data.benchmark_return_pct) } : null,
        title: 'Cumulative return since inception, indexed to zero',
        note: 'Indexed to 0% at inception, so there is one axis and the comparison is real.'
            + (fund && fund.length > 1 ? ` ${data.benchmark.name} starts at the fund's own equity on ${fund[0].date} UTC, `
                + 'when its tracking began; there is no benchmark before that.' : '')
            + (endOnly ? ' The benchmark is drawn straight to its total return over the window: the '
                + 'payload carries the endpoint, not the daily path.' : '')
            + (neutral ? ' This book is dollar-neutral (long and short about equal), so the benchmark '
                + 'is a reference for what the market did, not the target it is trying to beat.' : ''),
    });
}

// Which sleeve made the money: each strategy replayed from its own signal, beside what
// the account actually did. Published by stock-levels as `attribution`.
function attributionPanel(data) {
    const a = data.attribution;
    if (!a || !Array.isArray(a.curve) || a.curve.length < 2) return '';
    const names = a.sleeves.map(s => s.name);
    const rows = a.sleeves.map(s => row(s.name,
        `${(s.alloc_pct * 100).toFixed(0)}% allocation | `
            + `${(s.vol_annual * 100).toFixed(1)}% annual vol | Sharpe ${s.sharpe == null ? 'n/a' : s.sharpe} | `
            + `${s.up_days} up days of ${s.days} | worst day ${UI.FMT.pct(s.worst_day_pct)}`,
        'Contribution', UI.FMT.pct(s.return_pct),
        s.return_pct >= 0 ? 'confidence-high' : 'confidence-low')).join('');
    return `<h2 class="feed-sub">Where the return came from</h2>`
        + UI.chart({ labels: a.curve.map(p => p.date), fmt: 'pct',
                     series: names.map(n => ({ name: n, values: a.curve.map(p => Number(p[n])) })),
                     title: 'Cumulative contribution of each strategy sleeve to book return' })
        + `<div class="prediction-slate">${esc(`account ${UI.FMT.pct(a.book_return_pct)} | `
            + a.sleeves.map(s => `${s.name} ${UI.FMT.pct(s.return_pct)}`).join(' | ')
            + ` | everything else ${UI.FMT.pct(a.other_pct)}`)}</div>`
        + `<div class="prediction-content">${rows}<div class="prediction-note">${esc(a.basis)}.</div></div>`;
}

// Exposure, forward and realised risk, what trading cost, and where the account is off
// target. Published by stock-levels as `risk`, `tca` and `breaks`.
function riskPanel(data) {
    const k = data.risk, t = data.tca, b = data.breaks || [];
    if (!k && !t && !b.length) return '';
    const p1 = v => `${(v * 100).toFixed(1)}%`;
    const x = (k && k.ex_ante) || {}, z = (k && k.realised) || {};
    const facts = k ? [`gross ${p1(k.gross_pct)}`, `net ${UI.FMT.pct(k.net_pct)}`,
        `largest name ${p1(k.largest_name_pct)}`,
        x.vol_annual == null ? '' : `ex-ante vol ${p1(x.vol_annual)} a year`,
        x.beta_spy == null ? '' : `beta to SPY ${x.beta_spy}`,
        x.var_95_1d_pct == null ? '' : `1-day 95% VaR ${UI.FMT.pct(x.var_95_1d_pct)}`,
        z.max_drawdown_pct == null ? '' : `max drawdown ${UI.FMT.pct(z.max_drawdown_pct)}`,
        z.sharpe == null ? '' : `Sharpe ${z.sharpe} (95% CI ${z.sharpe_ci95[0]} to ${z.sharpe_ci95[1]}, ${z.days} days)`,
    ].filter(Boolean) : [];
    const sectors = ((k && k.sectors) || []).map(s => row(s.sector, `gross ${p1(s.gross_pct)}`,
        'Net', UI.FMT.pct(s.net_pct), s.net_pct >= 0 ? 'confidence-high' : 'confidence-low')).join('');
    const cost = t ? `${t.orders} orders | slippage ${t.slippage_bps} bps (median ${t.median_bps})`
        + (t.t_stat == null ? '' : ` | t = ${t.t_stat}`) + ` | cost ${P.fundMoney(t.cost_usd)}` : '';
    // Three size buckets and no correction published, so the rows stay uncoloured.
    const sizes = ((t && t.by_size) || []).map(s => row(`${s.bucket} orders`,
        `${s.orders} orders | up to ${P.fundDollars(s.max_notional)} each`, 'Slippage', `${s.slippage_bps} bps`, '',
        s.t_stat == null ? 'too few orders for a t-stat' : `t = ${s.t_stat}`)).join('');
    const gaps = b.map(r => row(r.ticker, `target ${r.target_qty} | held ${r.qty}`,
        'Gap', P.fundMoney(r.gap_usd))).join('');
    return '<h2 class="feed-sub">Risk</h2>'
        + (facts.length ? `<div class="prediction-slate">${esc(facts.join(' | '))}</div>` : '')
        + (sectors ? `<div class="prediction-content">${sectors}</div>` : '')
        + (cost ? `<h2 class="feed-sub">Trading cost</h2><div class="prediction-slate">${esc(cost)}</div>` : '')
        + (sizes ? `<div class="prediction-content">${sizes}</div>` : '')
        + (gaps ? `<h2 class="feed-sub">Position breaks</h2><div class="prediction-content">${gaps}</div>` : '');
}

// The published record as a curve: running accuracy against its baseline, and the running
// flat-stake P&L against zero. Built from the same per-slate rows listed below it.
function recordCharts(rows, labelOf, baseline, baselineLabel) {
    const chron = rows.slice().sort((a, b) => (labelOf(a) < labelOf(b) ? -1 : 1));
    if (chron.length < 3) return '';
    let c = 0, g = 0, pnl = 0;
    const acc = [], money = [];
    chron.forEach(r => { c += r.correct; g += r.games; acc.push(c / g); pnl += Number(r.pnl) || 0; money.push(pnl); });
    const labels = chron.map(r => String(labelOf(r)));
    const series = [{ name: 'Model, running accuracy', values: acc }];
    if (baseline != null) series.push({ name: baselineLabel || 'Baseline', values: acc.map(() => Number(baseline)) });
    return UI.chart({ labels, series, fmt: 'rate', zero: false,
                      title: 'Running accuracy of published picks against the baseline',
                      note: 'Running accuracy over every graded pick to date. The early part moves a lot because it is few games.' })
        + (chron.some(r => r.pnl != null) ? UI.chart({ labels, fmt: 'usd',
            series: [{ name: 'Flat $100 stakes, running P&L', values: money }],
            title: 'Running profit and loss of flat-stake bets on published picks',
            note: 'Break-even is the zero line: a bookmaker\u2019s margin is already in every price.' }) : '');
}

// Book skew in the paper A/Bs: what fills earn when the book leans with them or against
// them, and how the markouts move as the tilt's sensitivity is turned up.
function skewPanel(data) {
    const cents = v => (v == null ? 'no fills yet' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}c`);
    const skewRow = (when, facts, label, v) => row(when, facts, label, cents(v), '');
    const BOOK = { pm: 'Polymarket book', spot: 'Binance book', book_imb3: 'Kalshi book', spot_imb20: 'Binance book' };
    const lean = (data.skew_markouts || []).map(r => {
        const h = r.horizon_s || r.with.horizon_s;
        return ['with', 'against'].map(side => skewRow(`${BOOK[r.book || r.feature] || r.feature}, lean ${side} the fill`,
            `${r[side].fills} fills | ${h}s markout`, `${h}s markout`, r[side].markout_c)).join('');
    }).join('');
    const h = ((data.skew_config || {}).target_horizon_s) || 10;
    const rungs = (data.skew_sensitivity || []).map(r => skewRow(
        `${r.tilt === 'pmskew' ? 'Polymarket-book' : 'Binance-book'} tilt at ${r.sensitivity}x`,
        `${r.fills} fills over ${r.units} windows`
            + (r.pnl_per_unit == null ? '' : ` | ${r.pnl_per_unit >= 0 ? '+' : '−'}$${Math.abs(r.pnl_per_unit).toFixed(3)} per window`)
            + (r.markouts_c ? ' | markouts ' + Object.entries(r.markouts_c).map(([k, v]) => `${k}s ${cents(v)}`).join(', ') : ''),
        `${h}s markout`, (r.markouts_c || {})[h]));
    if (!lean && !rungs.length) return '';
    return '<h2 class="feed-sub">Book skew</h2><div class="prediction-content">' + lean + foldRows(rungs, 'tilt sensitivity rungs', 0)
        + '<div class="prediction-note">Skew is how lopsided the resting orders are. A fill made against the '
        + 'lean is the one most likely to be run over, so the first two pairs show whether skew predicts that. '
        + 'The tilt arms move fair value with the lean; each runs at several sensitivities so the effect of the '
        + 'dial is measured. Positive markout is good for the maker. Arms added 2026-12-24.</div></div>';
}

// The A/B as curves: the control and three treatments, cumulative.
const LATENCY_RUNG = /_\d+ms$/;

function paperChart(data) {
    const days = P.paperDays(data);
    if (days.length < 3) return '';
    const control = (data.arms.find(a => a.role === 'control') || {}).name;
    const total = n => days.reduce((t, d) => t + (Number(d.pnl[n]) || 0), 0);
    // Longest-running arms first: a curve that is flat until last week says nothing about the A/B.
    const units = Object.fromEntries(data.arms.map(a => [a.name, a.units]));
    const names = Object.keys(days[days.length - 1].pnl).filter(n => !LATENCY_RUNG.test(n) && n !== control)
        .sort((a, b) => units[b] - units[a] || total(b) - total(a)).slice(0, 3);
    const run = n => { let t = 0; return days.map(d => (t += Number(d.pnl[n]) || 0)); };
    return UI.chart({ labels: days.map(d => d.date), fmt: 'usd',
        series: [control].concat(names).filter(Boolean).map(n => ({ name: n === control ? `${n} (control)` : n, values: run(n) })),
        title: 'Cumulative paper profit and loss by arm',
        note: 'Cumulative paper P&L, net of fees' + (data.restated ? ', restated from the fills\u2019 cash flows' : '')
            + '. The control is the comparison every other arm is scored against.' });
}

// What each comparison can and cannot show. A difference is toned only when it survives
// the correction for every comparison run at once; the rest is printed neutral, because
// with this many arms a few p < 0.05 results arrive by chance.
function powerPanel(data) {
    const src = data.restated || data;
    const mc = src.multiple_comparisons;
    const tested = (src.comparisons || []).filter(c => c.p_value != null && !LATENCY_RUNG.test(c.treatment));
    if (!mc || !tested.length) return '';
    const reported = data.restated ? data.comparisons : [];
    const units = Object.fromEntries(data.arms.map(a => [a.name, a.units]));
    const line = c => {
        const survives = mc.survive_bonferroni.includes(`${c.treatment} vs ${c.control}`);
        const rep = reported.find(r => r.treatment === c.treatment && r.control === c.control && r.p_value != null);
        return row(`${c.treatment} vs ${c.control}`,
            `${units[c.treatment]} ${data.unit}s | p ${c.p_value < 0.0001 ? '< 0.0001' : '= ' + c.p_value} | `
                + (survives ? 'survives correction' : c.p_value < mc.alpha
                    ? 'below 0.05 alone, does not survive correction' : 'not distinguishable from zero')
                + ` | could detect ${signedCents(c.mde).slice(1)} per ${data.unit}`
                + (c.sessions_to_detect ? ` | ${c.sessions_to_detect.toLocaleString('en-US')} more sessions to confirm a difference this size` : ''),
            `Difference per ${data.unit}`, signedCents(c.diff), survives && units[c.treatment] >= 30 ? tone(c.diff) : '',
            `95% CI ${signedCents(c.ci[0])} to ${signedCents(c.ci[1])}`
                + (rep ? ` | reported ${signedCents(rep.diff)}, p = ${rep.p_value}` : ''));
    };
    const group = P.variantFold(data), folded = c => group.names.has(c.treatment);
    const rows = tested.filter(c => !folded(c)).map(line).join('')
        + foldNote(group.summary, tested.filter(folded).map(line).join(''));
    return titled('Statistical power', rows,
        (data.restated ? 'Restated from the fills\u2019 cash flows; the difference as reported by the ledger is beside each. ' : '')
        + `${mc.tests} comparisons were tested together`
        + (mc.tests > tested.length ? ' (the latency rungs are counted but not listed)' : '')
        + `: ${mc.nominal.length} below p = ${mc.alpha} taken one at a time, where about `
        + `${mc.expected_false_positives} would be by chance alone, and ${mc.survive_bonferroni.length} below the `
        + `Bonferroni bar of p < ${mc.bonferroni_alpha.toPrecision(2)}. `
        + '"Could detect" is the smallest true difference this sample would find 80% of the time at the 5% '
        + 'level; a smaller real difference would look like nothing here.');
}

// The grid's one-change effects, held to the bar its own tests share.
function gridPanel(data) {
    const g = data.grid;
    if (!g) return '';
    const said = { uncorrected: 'not significant after correction', indistinguishable: 'indistinguishable from zero' };
    return titled('Grid', g.effects.map(e => {
        const state = P.gridState(g, e), open = state === 'collecting';
        return row(`${e.change}: ${e.note}`,
            `${e.pairs} pairs | ${e.units} ${data.unit}s | ` + (open ? 'collecting'
                : `p = ${e.p_value} | ${said[state] || state}` + (e.mde == null ? '' : ` | could detect ${signedCents(e.mde).slice(1)} per ${data.unit}`)),
            `Difference per ${data.unit}`, open ? 'collecting' : signedCents(e.diff),
            !open && e.p_value < g.bonferroni_alpha && e.units >= 30 ? tone(e.diff) : '',
            open ? undefined : `95% CI ${signedCents(e.ci[0])} to ${signedCents(e.ci[1])}`);
    }).join(''),
        `${g.cells} cells since ${g.started}. Each row is the P&L difference per ${data.unit} from making that one change, `
        + 'pooled over every pair of cells that differ in that change alone. '
        + `The ${g.tests} tests share one correction: a difference is coloured only below p < ${g.bonferroni_alpha.toPrecision(2)}.`);
}

// Maker P&L split at the fill: spread captured against the mid, what the mid then did
// to the position (adverse selection), and the drift from there to settlement.
function decompositionPanel(data) {
    const q = (data.quote_uptime || {}).quoting || {};
    const decided = a => a.role === 'control'
        || ((data.restated || data).comparisons || []).some(c => c.treatment === a.name && c.verdict !== 'collecting');
    const group = P.variantFold(data), all = data.arms.filter(a => a.decomposition && !LATENCY_RUNG.test(a.name));
    const arms = all.filter(a => !group.names.has(a.name));
    const part = a => {
        const d = a.decomposition, v = a.inventory, f = a.fill_stats;
        return row(a.name, [`${a.fills} fills over ${a.units} ${data.unit}s`,
            `spread ${signedCents(d.spread)}`, `adverse selection ${signedCents(d.adverse)}`,
            `carry to settlement ${signedCents(d.carry)}`, `unattributed ${signedCents(d.unattributed)}`,
            f ? `median fill after ${f.median_age_s}s resting` : '',
            v ? `mean inventory ${v.mean_abs} of ${v.limit}, at the limit ${(v.time_at_limit * 100).toFixed(1)}% of the time` : '',
            q[a.name] == null ? '' : `quoting ${(q[a.name] * 100).toFixed(0)}% of the time`,
        ].filter(Boolean).join(' | '), a.restated ? 'Reported P&L' : 'Net P&L', signedCents(a.pnl),
            !a.restated && P.backed(a.units, a.pnl_per_unit_ci) ? tone(a.pnl) : '',
            d.ledger_gap == null ? undefined
                : `ledger gap ${signedCents(d.ledger_gap)}` + (a.restated ? ` | restated ${signedCents(a.restated.pnl)}` : ''));
    };
    return all.length ? titled('Where the P&amp;L came from',
        foldRows(arms.filter(decided).concat(arms.filter(a => !decided(a))).map(part), 'arms still collecting', arms.filter(decided).length)
            + foldNote(group.summary, all.filter(a => group.names.has(a.name)).map(part).join('')),
        `Adverse selection is measured ${data.arms.find(a => a.decomposition).decomposition.horizon_s} seconds after each fill; `
        + `the four parts sum to the ${data.restated ? 'P&L the ledger reported, not the restated figure used elsewhere on this page' : 'net'}. `
        + 'Quoting time covers the last runner process only.'
        + (data.arms.some(a => a.decomposition && a.decomposition.ledger_gap != null)
            ? ' Ledger gap: the reported P&L differs from the fills\u2019 cash flows by this amount, because '
              + 'the ledger reset the cost basis on a partial close' + (data.restated ? '; reported minus the gap is the restated figure.' : '.') : '')) : '';
}

function renderFundFull(data) {
    // Equity, realized and open already lead the page in the slate; this line adds the split.
    const facts = [`${P.fundDollars(data.fees)} fees`];
    ['funding', 'price', 'basis'].forEach(k => {
        if (data[k + '_pnl'] != null) facts.push(`${P.fundMoney(data[k + '_pnl'])} ${k}`);
    });
    const closes = (data.closes || []).map(c => row(c.coin, (c.date ? c.date + ' UTC | ' : '') + c.what,
        'Closed', P.fundMoney(c.pnl), c.pnl >= 0 ? 'confidence-high' : 'confidence-low'));
    // Is there an edge before fees? Win rate against what a driftless walk gives the same
    // stop and target, and whether gross P&L per trade is distinguishable from zero.
    const e = data.edge_test;
    const c2 = v => (v >= 0 ? '+' : '-') + '$' + Math.abs(v).toFixed(2);
    const edge = e ? `<h2 class="feed-sub">Edge test</h2><div class="prediction-slate">${esc([
        `${e.trades} trades` + (e.trades_per_day == null ? '' : `, ${e.trades_per_day} a day`),
        `won ${(e.win_rate * 100).toFixed(1)}%`
            + (e.random_walk_win_rate == null ? '' : ` vs ${(e.random_walk_win_rate * 100).toFixed(1)}% for a random walk`),
        e.price_per_trade == null ? '' : `${c2(e.price_per_trade)} price per trade`,
        e.funding_per_trade == null ? '' : `${c2(e.funding_per_trade)} funding per trade`,
        e.basis_per_trade == null ? '' : `${c2(e.basis_per_trade)} basis per trade`,
        `${c2(e.gross_per_trade)} gross per trade (t = ${e.gross_t})`,
        `${c2(-e.fee_per_trade)} fee per trade`,
        `${c2(e.net_per_trade)} net per trade`,
        e.fees_pct_of_capital_per_day == null ? ''
            : `fees ${(e.fees_pct_of_capital_per_day * 100).toFixed(1)}% of capital a day`].filter(Boolean).join(' | '))}</div>`
        + `<div class="prediction-note">${esc(e.verdict.charAt(0).toUpperCase() + e.verdict.slice(1))}.</div>` : '';
    const k = data.risk, ks = k && k.kill_switch;
    // The fund has no stop: this reports what one at that drawdown would have done.
    const stop = ks ? `A ${Math.abs(ks.at_drawdown_pct)}% stop ` + (ks.tripped
        ? `would have tripped on ${ks.tripped} UTC at ${P.fundDollars(ks.equity_then)}; P&L since ${P.fundMoney(ks.pnl_since)}.`
        : 'would not have tripped.') + ' Reported only: the fund runs no stop.' : '';
    const risk = k ? `<h2 class="feed-sub">Risk</h2><div class="prediction-slate">${esc([
        `${k.days} days`, `daily vol ${k.daily_vol_pct}%`, `Sharpe ${k.sharpe_annualized} annualised` + (k.sharpe_ci95
            ? ` (95% CI ${k.sharpe_ci95[0]} to ${k.sharpe_ci95[1]} on ${k.days} days`
              + (k.sharpe_ci95[0] <= 0 && k.sharpe_ci95[1] >= 0 ? ', not distinguishable from zero)' : ')') : ''),
        `max drawdown ${k.max_drawdown_pct}%`, k.drawdown_pct == null ? '' : `now ${k.drawdown_pct}% from the peak`,
        `worst day ${k.worst_day_pct}%`].filter(Boolean).join(' | '))}</div>`
        + (stop ? `<div class="prediction-note">${esc(stop)}</div>` : '') : '';
    // Closed trades re-summed under other rules. Nothing is toned: a re-sum is not a result.
    // The book-cost rows lead after the actual one because they decide whether any edge survives.
    const w = data.counterfactuals, ss = w && w.cooldown_split_sample;
    const book = r => /^book cost/.test(r.scenario);
    const whatIf = w ? titled('What if', foldRows([w.rows[0]].concat(w.rows.slice(1).filter(book), w.rows.slice(1).filter(r => !book(r)))
        .map(r => row(r.scenario, `${r.n} trades | ${c2(r.net_per_trade)} net per trade | `
            + (r.t == null ? 'too few trades for a t-stat' : `t = ${r.t}`) + ` | max drawdown ${r.max_drawdown_pct}%`,
            'Final equity', P.fundDollars(r.final_equity), '')), 'other scenarios', 1 + w.rows.slice(1).filter(book).length),
        w.note.replace('cooldown_split_sample', 'the split-sample line below')
        + (w.rows.some(r => r.max_drawdown_pct < -100) ? ' A drawdown beyond -100% means that scenario\u2019s equity went '
            + 'below zero: the re-sum keeps trading after the money is gone, which a real account could not.' : '')
        + (ss ? ' Split sample: '
            + (ss.chosen_hours ? `a ${ss.chosen_hours}h cooldown` : 'no cooldown') + ` did best on the first ${ss.n_first} trades`
            + (ss.removed ? `; on the next ${ss.n_second} it removes ${ss.removed}, which made ${c2(ss.removed_net_per_trade)} each`
                + (ss.removed_t == null ? '' : ` (t = ${ss.removed_t})`)
                + `, moving that half from ${P.fundMoney(ss.second_net)} to ${P.fundMoney(ss.second_net_with_rule)}.`
                : `; on the next ${ss.n_second} it removes none.`) : '')) : '';
    // The same per-trade test cut by symbol, side and hour. Cutting a null result into
    // enough buckets always turns up a few |t| > 2, so each is held to the Bonferroni bar.
    const b = data.edge_by_bucket;
    const survives = r => b.survive_bonferroni.includes(`${r.by}=${r.bucket}`);
    const buckets = b ? titled('Edge by bucket', foldRows(b.rows.filter(r => Math.abs(r.t) >= 2).sort((x, y) => survives(y) - survives(x)).map(r => {
        return row(`${r.by} ${r.bucket}`, `${r.n} trades | ${c2(r.gross)} gross per trade | t = ${r.t} | `
            + (survives(r) ? 'survives correction' : 'does not survive correction'),
            'Net per trade', c2(r.net), survives(r) && r.n >= 30 ? tone(r.net) : '', `95% CI ${c2(r.ci95[0])} to ${c2(r.ci95[1])}`);
    }), 'buckets that do not survive correction', b.survive_bonferroni.length),
        `${b.trades} trades cut into ${b.cells} buckets. Across that many tests a bucket needs |t| of `
        + `${b.bonferroni_t} or more to count, and ${b.survive_bonferroni.length || 'none'} of them `
        + `reach${b.survive_bonferroni.length === 1 ? 'es' : ''} it. The rows shown pass |t| of 2 alone, which `
        + 'chance produces at this many tests; none is evidence of an edge unless marked as surviving.') : '';
    const x = data.exposure, f = data.funding_forecast;
    const exposure = x ? `<h2 class="feed-sub">Exposure</h2><div class="prediction-slate">${esc([
        `${data.positions.length} positions`, `${P.fundDollars(x.gross_notional)} gross notional across both legs`,
        `largest margin ${x.largest_position_pct}% of equity`,
        `${P.fundDollars(x.venue_limit)} cap per venue`,
        f && f.capture != null ? `funding since ${f.since}: ${P.fundDollars(f.settled)} settled of `
            + `${P.fundDollars(f.forecast)} forecast (${(f.capture * 100).toFixed(1)}% captured)` : '',
    ].filter(Boolean).join(' | '))}</div>` : '';
    return equityChart(data)
        + `<div class="prediction-slate">${esc(facts.join(' | '))}</div>` + edge + buckets + risk + whatIf + exposure
        + `<h2 class="feed-sub">Open positions</h2>`
        + (data.positions.length ? P.FEEDS['crypto_fund_' + data.fund].render(data, foldPositions)
                                 : `<p class="prediction-none">${esc(P.FEEDS['crypto_fund_' + data.fund].emptyLabel)}</p>`)
        + `<h2 class="feed-sub">Recent closes</h2>`
        + (closes.length ? `<div class="prediction-content">${foldRows(closes, 'earlier closes')}</div>` : `<p class="prediction-none">Nothing closed yet.</p>`);
}

function renderBookFull(data) {
    const extra = [];
    if (data.dividends_total) {
        extra.push(`${P.formatMoney(data.dividends_total)} of dividends credited`);
    }
    if (data.target_positions) {
        extra.push(`${data.open_positions} of ${data.target_positions} slots filled`);
    }
    if (data.sells_due && data.sells_due.length) {
        extra.push(`sell due: ${data.sells_due.join(', ')}`);
    }
    if (data.days_live != null) {
        extra.push(`${data.days_live} days live`
            + (data.verdict_due ? ' -- past the review window' : ''));
    }
    // The detail page adds the curve and the book-level facts; every book shares one
    // row renderer with the home page.
    return equityChart(data)
        + (extra.length ? `<div class="prediction-slate">${esc(extra.join(' | '))}</div>` : '')
        + attributionPanel(data)
        + riskPanel(data)
        + (data.attribution ? `<h2 class="feed-sub">Open positions</h2>` : '')
        + P.FEEDS.swing_book.render(data, foldPositions);
}

// --- Measured history ----------------------------------------------------------
//
// Detail pages only: how a model has actually done, read off the payload. A feed with
// no measured record says why, because "no track record published" and "a track record
// too weak to mention" are different statements and a blank panel would merge them.

const NO_RECORD = {
    stock_signals: 'The signals themselves carry no separate record -- what happens when '
       + 'they are traded is measured on the Swing Book page, against a real account.',
    funding_drift: 'No record, deliberately. The repo measured its own ranking as ~99% '
       + 'price momentum, so scoring it as a signal would be scoring plain return with '
       + 'extra steps.',
    contracts: 'Nothing to score yet: a lane is a claim that a buy recurs, and confirming '
       + 'one means watching a future solicitation appear. The snapshot store has 15 days '
       + 'of history; the shortest cadence here is biweekly.',
    ad_capital: 'The quant signal here is the same MultiFactorV3 measured on the Swing '
       + 'Book page. The discretionary sector fund is not published as a track record '
       + 'because its process changes every session and nothing would be attributable.',
    polymarket_btc: 'Measured, and negative: Polymarket\u2019s own price scores a better '
       + 'Brier than the model. That IS the result, and it is why the section is empty.',
    pm_btc_paper: 'The arms are scored against each other on the page above; the record is the '
       + 'running comparison itself, and it says collecting until the sample is big enough.',
    kalshi_mm_paper: 'Scored on the page above, paired by day. v1\u2019s April record, for '
       + 'reference: -$130 over ~4,400 paper fills, all of it in exits that crossed the spread.',
    weather_risk: 'Severe-weather outcomes are scored against NOAA Storm Events after the '
       + 'fact, but the job is currently off and no forecast has been graded.',
    nba: 'No published pick has been graded yet. Backtests are held in the repo and are '
       + 'not quoted here as a record.',
    news: 'Nothing to measure: this reports what is being covered, and coverage is an '
       + 'observation rather than a forecast. There is no call here to be graded. The '
       + 'sentiment direction is deliberately not scored either \u2014 VADER mis-reads '
       + 'news language, and a track record for a number the project does not trust '
       + 'would be worse than none.',
    polymarket_whales: 'Nothing to measure, and deliberately so. This feed scores OTHER '
       + 'people\u2019s trading, not a forecast of ours, so there is no call here to be '
       + 'graded and no P&L to report. The project was built to look for manipulation '
       + 'and did not find any -- the verdict is latency arbitrage against slow makers, '
       + 'which is legal and unremarkable -- so it carries no manipulation field at all, '
       + 'and neither does this page.',
    opportunities: 'Nothing to measure: this board merges what other feeds already '
       + 'published and makes no prediction of its own. Each source carries its own '
       + 'record on its own page.',
};

// Below this the accuracy is noise and the panel must say so beside the number. Same
// threshold the site's validator calls FRAGILE_SAMPLE.
const FRAGILE_SAMPLE = 100;

const HISTORY = {
    news: d => {
        const e = d.event_study;
        if (!e) return null;
        const leg = g => `${e.ticker} ${signedPct(g.mean_return_pct / 100)} next day, up on ${g.up_pct}% of ${g.n} days`;
        // The raw p beside the one corrected for every specification tried on this data.
        const ps = x => (x.p_bonferroni == null ? '' : `, p = ${x.p_value} alone, ${x.p_bonferroni} after correcting for ${e.specifications} specifications`);
        const fails = e.p_bonferroni >= 0.05;
        // Each day ranked against earlier days only, at several horizons held to one corrected bar.
        const o = e.out_of_sample;
        const oos = o ? o.horizons.flatMap(h => [
            [`Out of sample, ${h.days}-day horizon`, `slope ${signedPct(h.slope_pct_per_decile / 100)} per sentiment decile, `
                + `t = ${h.t} on ${h.n} days${ps(h)}: ` + (Math.abs(h.t) > o.bonferroni_t ? 'passes' : 'not significant after correction')
                + ` (|t| must exceed ${o.bonferroni_t})`],
            [`Abnormal return by decile, ${h.days}-day`, h.deciles.map(x =>
                `${x.decile}: ${signedPct(x.mean_abnormal_pct / 100)} (n=${x.n})`).join(', ')],
        ]).concat([['Out-of-sample verdict', o.verdict]]) : [];
        return {
            rows: [
                ['After above-median sentiment', leg(e.above)],
                ['After below-median sentiment', leg(e.below)],
                ['All days', leg(e.all)],
                ['Difference, above less below', `${signedPct(e.diff_pct / 100)} (95% CI ${signedPct(e.diff_ci95_pct[0] / 100)} `
                    + `to ${signedPct(e.diff_ci95_pct[1] / 100)}, ${e.all.n} days)` + (e.t == null ? '' : `, t = ${e.t}`) + ps(e)],
                ['Verdict', e.significant ? `The interval excludes zero on ${e.all.n} days` + (fails
                    ? ', but not after correcting for the other specifications tried: not a finding' : ': one test, not a trading rule')
                                          : `Not distinguishable from zero on ${e.all.n} days`],
                ...oos,
                ...(e.duplicate_rate_pct == null ? [] : [['Syndicated copies dropped', `${e.duplicate_rate_pct}% of articles`
                    + (e.retitled_copies == null ? '' : `, ${e.retitled_copies.toLocaleString('en-US')} of them re-titled`)]]),
            ],
            note: e.method,
        };
    },
    f1: d => {
        const t = d.track_record;
        if (!t) return null;
        const rows = [
            ['Races scored', String(t.races_scored)],
            ['Winner called', `${t.winners_correct} of ${t.races_scored}`],
            ['Podium slots hit', `${t.podium_hits} of ${t.podium_slots}`],
            ['Mean position error', `${t.mean_abs_position_error} places`],
        ];
        if (t.mean_spearman != null) rows.push(['Rank correlation', String(t.mean_spearman)]);
        const g = t.vs_grid;
        if (g) rows.push(
            ['Starting grid: winner, podium', `${(g.baseline_winner_hit_rate * 100).toFixed(0)}%, ${g.baseline_podium_hits} of ${t.podium_slots}`],
            ['Starting grid: error, rho', `${g.baseline_mean_abs_position_error} places, ${g.baseline_mean_spearman}`],
            ['Rho, model less grid', `${g.spearman_diff >= 0 ? '+' : ''}${g.spearman_diff}, t = ${g.spearman_diff_t} on ${g.n_races} races: `
                + (Math.abs(g.spearman_diff_t) >= 2 ? 'distinguishable from zero' : 'not distinguishable from zero')]);
        const fragile = t.races_scored < 5;
        return { rows, note: (t.basis ? `Scored from the ${t.basis}. ` : '')
            + (fragile
                ? `At ${t.races_scored} race${t.races_scored === 1 ? '' : 's'} this is far `
                  + `too small a sample to read as skill -- calling one winner and calling `
                  + `none look identical at this length. It is published because what was `
                  + `forecast and what happened are both facts; the hit rate is not yet a claim.`
                : 'Every grid was published before its race and is graded against the '
                  + 'official classification.') };
    },
    // Returns null until a published pick has been graded, so the panel falls through
    // to the NO_RECORD copy and switches itself over on the season's first result --
    // rather than needing someone to remember to edit this in October.
    nba: d => {
        const pr = d.published_record;
        if (!pr) return null;
        const rows = [
            ['Published picks graded', String(pr.n_games)],
            ['Correct', `${pct(pr.accuracy)} (${Math.round(pr.accuracy * pr.n_games)} of ${pr.n_games})`],
            [pr.baseline_label || 'baseline', pct(pr.baseline_accuracy)],
        ];
        rows.push(...bettingRows(pr.betting));
        const fragile = pr.n_games < FRAGILE_SAMPLE;
        return { rows, note: `Scored from the ${pr.basis}. `
            + (fragile
                ? `At ${pr.n_games} games this is far too small a sample to mean anything. `
                  + `It is published because what was forecast and what happened are both `
                  + `facts; the accuracy is not yet a claim.`
                : 'The repo also holds a backtest scoring 65.5%; this is not that. Only '
                  + 'picks that were on this page before tip-off are counted here.')
            + (pr.betting
                ? ` Priced ${pr.betting.basis}.`
                : '') };
    },
    swing_book: bookHistory,
    mf_book: bookHistory,
    nfl: d => {
        const t = d.track_record;
        if (!t) return null;
        const rows = [
            ['Published picks graded', String(t.n_games)],
            ['Correct', `${pct(t.accuracy)} (${Math.round(t.accuracy * t.n_games)} of ${t.n_games})`],
            [t.baseline_label || 'baseline', pct(t.baseline_accuracy)],
            ['McNemar p', String(t.mcnemar_p_vs_baseline)],
            ['Beats that baseline', t.beats_baseline ? 'yes' : 'not established'],
        ];
        if (t.weeks_scored) rows.splice(1, 0, ['Weeks scored', t.weeks_scored.join(', ')]);
        if (t.mean_abs_spread_error != null) {
            rows.push(['Mean spread error', `${t.mean_abs_spread_error} pts`]);
        }
        if (t.high_conf_stated != null) {
            rows.push([`Picks at ${pct(t.high_conf_threshold)}+ stated`,
                       `${pct(t.high_conf_stated)} stated vs ${pct(t.high_conf_realized)} realised`]);
        }
        // The number that matters more than accuracy: what the picks RETURNED once a
        // bookmaker charged for them.
        rows.push(...bettingRows(t.betting));
        const fragile = t.n_games < FRAGILE_SAMPLE;
        return { rows, note: (t.basis ? `Scored from the ${t.basis}. ` : '')
            + (fragile
                ? `At ${t.n_games} games this is far too small a sample to mean anything `
                  + `-- one week of NFL football is noise, a good week and a real edge look `
                  + `identical here, and "beats the baseline" stays unestablished until the `
                  + `difference is significant. It is published because what was forecast `
                  + `and what happened are both facts; the accuracy is not yet a claim.`
                : 'Measured against always-picking-home, the only baseline worth the '
                  + 'comparison.')
            + (t.betting
                ? ` Bets are placed only where the model's probability beats the price -- `
                  + `a pick is a view on who wins, a bet is a view on who wins relative `
                  + `to what it costs. Priced ${t.betting.basis}. `
                  + (t.betting.every_pick
                      ? `Backing every pick instead returns `
                        + `${(t.betting.every_pick.roi * 100).toFixed(1)}%, so the `
                        + `selection is doing real work here -- in which direction is `
                        + `not yet established at this sample size.`
                      : '')
                : '') };
    },
    mlb: d => {
        const t = d.track_record;
        if (!t) return null;
        const rows = [
            [`${t.season} season accuracy`, `${pct(t.accuracy)} over ${t.n_games} games`],
            [t.baseline_label || 'baseline', pct(t.baseline_accuracy)],
            ['Beats that baseline', t.beats_baseline ? 'yes' : 'NO'],
            ['McNemar p', String(t.mcnemar_p_vs_baseline)],
        ];
        if (t.high_conf_stated != null) {
            rows.push([`Picks at ${pct(t.high_conf_threshold)}+ stated`, String(t.high_conf_n)]);
            rows.push(['Stated vs realised', `${pct(t.high_conf_stated)} vs ${pct(t.high_conf_realized)}`]);
        }
        const pr = d.published_record;
        if (pr) {
            rows.push(['Published picks graded', String(pr.n_games)]);
            rows.push(['Accuracy on those', pct(pr.accuracy)]);
            rows.push(...bettingRows(pr.betting));
        }
        const gap = t.high_conf_realized != null
            ? Number(t.high_conf_realized) - Number(t.high_conf_stated) : null;
        return { rows, note: 'Accuracy against the always-pick-home baseline is the only '
            + 'comparison that means anything in baseball. '
            + (pr
                ? `The season figure is the model scored over ${t.n_games} games from our `
                  + `own database; the published figure is only the ${pr.n_games} picks `
                  + `that were on this page before first pitch. They are different claims `
                  + `and the second is the out-of-sample one. `
                : '')
            + (gap != null && gap < 0
                ? `The confident picks are overconfident by ${(Math.abs(gap) * 100).toFixed(1)} `
                  + 'points: a high number there is matchup lopsidedness, which a book also '
                  + 'prices short, not an edge over the price.'
                : 'Model output, not a betting recommendation.') };
    },
    real_estate: d => {
        const t = d.track_record;
        if (!t) return null;
        return {
            rows: [
                ['Flagged listings since sold', String(t.resolved)],
                ['Mean discount to comp value', pct(t.mean_edge)],
                ['Median discount', pct(t.median_edge)],
                ['Sold below comp value', pct(t.share_below_comp_value)],
                ...(t.by_quintile || []).map(q => [`Score ${q.score_low} to ${q.score_high}, ${q.n} sold`,
                                                    `${pct(q.mean_edge)} mean discount`]),
                ['Score-to-outcome correlation', `${Number(t.spearman).toFixed(3)} `
                    + `(95% CI ${Number(t.ci_low).toFixed(3)} to ${Number(t.ci_high).toFixed(3)})`],
            ],
            note: `The ranking carries real but modest information -- about `
                + `${(Number(t.spearman) ** 2 * 100).toFixed(0)}% of rank variance. Measured `
                + `against what the houses actually sold for, not against the model's own `
                + `scores. Screening output, not advice.`,
        };
    },
    magic_formula: d => {
        const p = d.portfolio;
        if (!p) return null;
        const rows = [
            ['Positions', `${p.open_positions} open, ${p.closed_positions} closed`],
            ['Since', p.since],
            ['Invested', P.formatMoney(p.cost_basis)],
            ['Market value', P.formatMoney(p.market_value)],
            ['Return', signedPct1(p.return_pct)],
        ];
        if (p.benchmark_return_pct != null) {
            rows.push([`${p.benchmark} over the same window`, signedPct1(p.benchmark_return_pct)]);
            rows.push(['Excess', signedPct1(p.excess_return_pct)]);
        }
        if (p.realized_pnl) rows.push(['Realised PnL', P.formatMoney(p.realized_pnl)]);
        return { rows, note: 'This is the book, not the screen: real entries at real '
            + 'prices, marked against live quotes. At '
            + `${p.open_positions + p.closed_positions} positions over `
            + `${Math.round((Date.now() - new Date(p.since)) / 86400000)} days it is far `
            + 'too small and too short to attribute to the formula rather than to luck, '
            + 'and Magic Formula is a multi-year strategy by construction. The benchmark '
            + 'runs from the first buy date so it is not an index that was already fully '
            + 'invested being compared to a book still being built.' };
    },
    business_hunter: d => {
        const t = d.track_record;
        if (!t) {
            return { rows: [], note: 'Track record not established yet -- fewer than 30 '
                + 'flagged listings have resolved. Small-business sales close slowly and '
                + 'many listings are withdrawn rather than sold, so this accrues over '
                + 'quarters rather than weeks.' };
        }
        return {
            rows: [
                ['Flagged listings since sold', String(t.resolved)],
                ['Mean acquisition discount', pct(t.mean_edge)],
                ['Sold below comparable value', pct(t.share_below_comp_value)],
                ['Score-to-outcome correlation', Number(t.spearman).toFixed(3)],
            ],
            note: 'Financials are self-reported throughout, so this measures the screen '
                + 'against reported numbers rather than audited ones.',
        };
    },
    // Persistence IS this feed's history: a route is only published because it held up
    // across a day of hourly scans, and each row carries its own hit count.
    funding: d => {
        const ops = d.opportunities || [];
        if (!ops.length) {
            return { rows: [], note: 'No route held a positive net carry across the last '
                + 'day of scans, so there is no persistence to report. That is the usual '
                + 'state and it is the finding, not a gap.' };
        }
        const hits = ops.reduce((a, o) => a + (o.hits || 0), 0);
        const scans = ops.reduce((a, o) => a + (o.scans || 0), 0);
        const perfect = ops.filter(o => o.hits === o.scans).length;
        const best = ops.reduce((a, o) => Math.max(a, Number(o.net_at_hold) || 0), 0);
        return {
            rows: [
                ['Hourly scans held', String(d.scans_seen)],
                ['Minimum hits to publish', `${d.min_hits} of ${d.window_scans}`],
                ['Published routes', String(ops.length)],
                ['Positive in every scan', `${perfect} of ${ops.length}`],
                ['Aggregate hit rate', scans ? pct(hits / scans) : 'n/a'],
                ['Best net per hold', `+${best.toFixed(3)}%`],
            ],
            note: 'This is persistence, not realised PnL: it says the spread kept being '
                + 'there, not that it was captured. Nothing here is traded, so there is no '
                + 'execution, slippage or borrow cost in these numbers.',
        };
    },
};

function bookHistory(d) {
    const rows = [
        ['Opened', d.started],
        ['Starting equity', P.formatMoney(d.starting_equity)],
        ['Equity now', P.formatMoney(d.equity)],
        ['Return', signedPct(d.return_pct)],
    ];
    if (d.benchmark_return_pct != null) {
        rows.push(['SPY, same window', signedPct(d.benchmark_return_pct)]);
        rows.push(['Excess', signedPct(d.excess_return_pct)]);
    }
    const x = d.ex_downtime;
    if (x) {
        rows.push(['Return, excluding downtime', signedPct(x.return_pct)]);
        if (x.benchmark_return_pct != null) {
            rows.push(['SPY, same sessions', signedPct(x.benchmark_return_pct)]);
            rows.push(['Excess, excluding downtime', signedPct(x.excess_return_pct)]);
        }
    }
    if (d.dividends_total) rows.push(['Dividends credited', P.formatMoney(d.dividends_total)]);
    if (d.days_live != null) rows.push(['Days live', String(d.days_live)]);

    let note = 'Live, out-of-sample, on simulated fills. The equity figure is Alpaca\u2019s '
        + 'own, so the curve above and this table cannot disagree.';
    if (x) {
        note += ' The machine running this book was off for ' + x.sessions_excluded
              + ' sessions (' + x.windows.map(w => w.start + ' to ' + w.end).join(', ')
              + '); the book placed no orders then, so the excluding-downtime rows drop '
              + 'those sessions from both the book and SPY.';
    }
    if (d.backtest) {
        const b = d.backtest;
        rows.push(['Backtest return', signedPct(b.strategy_return)]);
        rows.push(['Backtest benchmark', signedPct(b.benchmark_return)]);
        if (b.strategy_sharpe != null) rows.push(['Backtest Sharpe', `${b.strategy_sharpe} against ${b.benchmark_sharpe} for the benchmark`]);
        const w = b.walk_forward;
        if (w) rows.push(['Walk-forward windows ahead of the benchmark', `${w.windows_beating_benchmark} of ${w.windows} `
            + `(mean edge ${signedPct(w.avg_edge)} per window)`]);
        note += ' The backtest rows are the claim this book was opened to test: it lost '
              + 'to buy-and-hold there, and the live number is the check on whether that '
              + 'was the strategy or the simulation.';
    }
    const a = d.attribution;
    if (a) {
        const against = (label, v) => rows.push([`Against ${label}, daily returns`, v.alpha_t == null
            ? `${v.n_days} of the ${a.min_days} days needed; no alpha shown yet`
            : `${v.n_days} days | beta ${v.beta} | alpha ${signedPct(v.alpha_annual)} a year, t = ${v.alpha_t}: `
              + (Math.abs(v.alpha_t) > 1.96 ? 'distinguishable from zero' : 'not significant')
              + ` | tracking error ${(v.tracking_error_annual * 100).toFixed(1)}% a year | information ratio ${v.information_ratio}`]);
        against('SPY', { n_days: a.n_days, ...a.vs_spy });
        const universe = a.vs_equal_weight || a.vs_universe;
        if (universe) against('its universe held equal-weight', universe);
        if (a.max_drawdown_pct != null) rows.push(['Max drawdown', `${signedPct(a.max_drawdown_pct)} over ${a.n_days} days`]);
        if (a.turnover != null) rows.push(['Turnover', `${a.turnover}x mean equity, one way`
            + (a.turnover_trade_days == null ? '' : `, over ${a.turnover_trade_days} trading days`)]);
        if ((a.contribution || []).length) rows.push(['Contribution to return, share of starting equity',
            a.contribution.map(c => `${c.ticker} ${signedPct(c.contribution_pct)}`).join(', ')
            + (a.realized_contribution_pct == null ? '' : `; closed positions ${signedPct(a.realized_contribution_pct)}`)
            + (a.unattributed_pct == null ? '' : `; unattributed ${signedPct(a.unattributed_pct)}`)]);
        // The two books publish a sector as one figure on its open positions, or split open and closed.
        if ((a.by_sector || []).length) rows.push([`Contribution by sector, ${a.by_sector.length} sectors`,
            a.by_sector.map(s => `${s.sector} ` + (s.contribution_pct == null
                ? `${signedPct(s.open_contribution_pct)} open and ${signedPct(s.realized_contribution_pct)} closed`
                : `${signedPct(s.contribution_pct)} on ${s.positions} open`))]);
        if ((a.closed || []).length) rows.push([`Closed positions, ${a.closed.length} tickers in the `
            + `${a.fills_recorded} fills recorded since ${a.fills_from}`,
            a.closed.map(c => `${c.ticker} ${signedPct(c.contribution_pct)} (${c.exits} ${c.exits === 1 ? 'exit' : 'exits'})`)]);
    }
    if (d.days_live != null && d.days_live < 30) {
        note += ' At ' + d.days_live + ' days this is far too short to read as anything; '
              + 'it is published from day one so the record cannot be started later and '
              + 'backdated to a good week.';
    }
    return { rows, note };
}

// --- Session-by-session record --------------------------------------------------
//
// The series behind the summary above -- one row per session, newest first -- because a
// single aggregate return cannot be checked and a run of them can. Detail pages only.

const SESSION_NOTE = 'Every row was published on the day it happened and is kept '
    + 'afterwards. Paper accounts on simulated fills -- the record is of the decisions, '
    + 'not of money made.';

// One row per session day, newest first: each arm's PnL that day, and how the best
// treatment did against the control over the same windows/day.
function paperDaily(data) {
    const days = P.paperDays(data);
    if (!days.length) return null;
    const control = (data.arms.find(a => a.role === 'control') || {}).name;
    const rows = days.slice().reverse().map(d => {
        const names = Object.keys(d.pnl).filter(n => !LATENCY_RUNG.test(n));
        const facts = names.map(n => `${n} ${signedCents(d.pnl[n])}`).join(' | ');
        const treat = names.filter(n => n !== control);
        const best = treat.length ? treat.reduce((x, y) => (d.pnl[y] > d.pnl[x] ? y : x)) : null;
        const diff = best != null && control in d.pnl ? d.pnl[best] - d.pnl[control] : null;
        return {
            when: d.date, facts,
            label: best ? `${best} vs ${control}` : 'Day',
            value: diff == null ? '--' : signedCents(diff),
            cls: '',
            sub: `${d.units[control] || 0} ${data.unit}${d.units[control] === 1 ? '' : 's'}`,
        };
    });
    return { title: 'Daily PnL', rows, note: 'Paper PnL per session day, net of fees'
        + (data.restated ? ', restated from the fills\u2019 cash flows' : '') + '. A day is a '
        + 'running session, not a result; verdicts need the full pre-registered sample.' };
}
// The day change is a difference between consecutive published points, so it spans
// whatever gap sits between them -- a weekend, or a session the job missed. Label it by
// both dates rather than calling it a day.
function curveSessions(data) {
    const curve = data.equity_curve;
    if (!Array.isArray(curve) || curve.length < 1) return null;
    const base = Number(data.starting_equity) || null;
    const rows = curve.slice().reverse().map((pt, i, arr) => {
        const prev = arr[i + 1];
        const chg = prev && Number(prev.equity)
            ? (Number(pt.equity) - Number(prev.equity)) / Number(prev.equity) : null;
        const cum = base ? (Number(pt.equity) - base) / base : null;
        const facts = [];
        if (cum != null) {
            facts.push(`${(cum >= 0 ? '+' : '') + (cum * 100).toFixed(2)}% since inception`);
        }
        facts.push(prev ? `from ${prev.date}` : 'first published point');
        return {
            when: pt.date,
            facts: facts.join(' | '),
            label: prev ? 'Change' : 'Opened',
            value: chg == null ? '--' : (chg >= 0 ? '+' : '') + (chg * 100).toFixed(2) + '%',
            cls: chg == null ? '' : (chg >= 0 ? 'confidence-high' : 'confidence-low'),
            sub: P.formatMoney(pt.equity),
        };
    });
    return { rows, note: SESSION_NOTE + ' Equity points come from the broker\u2019s own '
        + 'portfolio history, so a closed day is the broker\u2019s close, not a number '
        + 'this site computed.' };
}

// One row per race already run, newest first: what was forecast beside what happened.
function f1Races(data) {
    const t = data.track_record;
    if (!t || !Array.isArray(t.races) || !t.races.length) return null;
    const rows = t.races.map(r => {
        const facts = [`predicted ${r.predicted_winner}, won by ${r.actual_winner}`,
                       `podium ${r.podium_hits}/3`,
                       `mean error ${r.mean_abs_position_error} places`];
        if (r.spearman != null) facts.push(`rho ${r.spearman}`);
        const g = r.grid_baseline;
        if (g) facts.push(`starting grid alone: podium ${g.podium_hits}/3, mean error ${g.mean_abs_position_error} places, rho ${g.spearman}`);
        return {
            when: `R${r.round} ${r.race_name}`,
            facts: facts.join(' | '),
            label: 'Winner',
            value: r.winner_correct ? 'HIT' : 'miss',
            cls: r.winner_correct ? 'confidence-high' : 'confidence-low',
            sub: `${r.drivers_scored} drivers scored`,
        };
    });
    return { title: 'Race history', rows,
        note: 'Each grid was published to this page before its race and is '
        + 'graded against the official classification. Mean error is the average number '
        + 'of places between the forecast finishing position and the real one.' };
}

// Betting rows, shared by every sport that prices its picks. A bet is only taken when
// the model's probability beats the price, so the headline is the SELECTIVE record --
// and the every-pick arm sits beside it, because that comparison is what shows whether
// the selection is doing any work.
function bettingRows(b) {
    if (!b) return [];
    const games = n => `${n} game${n === 1 ? '' : 's'}`;
    const p1 = v => `${(v * 100).toFixed(1)}%`;
    const roi = r => `${p1(r.roi)} ROI`
        + (r.roi_ci95 ? `, 95% CI ${p1(r.roi_ci95[0])} to ${p1(r.roi_ci95[1])} on ${r.bets} bets` : '');
    const head = label => [
        [`${label}, ${b.record}`, `${P.formatSigned(b.pnl)} on ${P.formatMoney(b.staked)} (${roi(b)})`],
        ['Hit rate vs break-even',
         `${(b.hit_rate * 100).toFixed(1)}% against ${(b.break_even_hit_rate * 100).toFixed(1)}% needed`],
    ];
    if (b.strategy === 'every_pick') {
        const rows = head('Bet every pick');
        if (b.value_rule) {
            rows.push(['Betting only on edge instead',
                       `${b.value_rule.record}, ${roi(b.value_rule)}`]);
        }
        return rows;
    }
    if (!b.bets) {
        return [['Bets placed', `none -- no side beat its price across ${games(b.skipped_no_edge)}`]];
    }
    const rows = head('Bet on edge');
    rows.push(['Average edge claimed', `${(b.avg_edge * 100).toFixed(1)}% at ${b.avg_price} avg price`]);
    if (b.skipped_no_edge) rows.push(['Passed on', `${games(b.skipped_no_edge)} with no edge`]);
    if (b.every_pick) {
        rows.push(['Backing every pick instead',
                   `${b.every_pick.record}, ${roi(b.every_pick)}`]);
    }
    return rows;
}

// One graded week or slate: the record, and what it returned.
function recordRow(r, when, priced, digits) {
    const facts = [`${r.correct} of ${r.games} correct`];
    if (r.bets != null) facts.push(priced, `${P.formatSigned(r.pnl)} flat`);
    const accuracy = `${(r.accuracy * 100).toFixed(digits)}%`;
    return {
        when,
        facts: facts.join(' | '),
        label: r.roi == null ? 'Accuracy' : 'Return',
        value: r.roi == null ? accuracy : `${r.roi >= 0 ? '+' : ''}${(r.roi * 100).toFixed(1)}%`,
        cls: '',
        sub: `${accuracy} straight up`,
    };
}

function nflWeeks(data) {
    const t = data.track_record;
    if (!t || !Array.isArray(t.by_week) || !t.by_week.length) return null;
    const rows = t.by_week.map(w => recordRow(w, `Week ${w.week}`,
        `${w.bets} bet${w.bets === 1 ? '' : 's'} priced`, 1));
    return { title: 'Week by week', rows,
        note: 'Every pick was published to this page before kickoff. Accuracy counts all '
            + 'of them; return counts only the ones where the model\u2019s probability '
            + 'beat the price, flat $100 at the last quote before kickoff. A week can be '
            + 'won on accuracy and lost on price, and often is.' };
}

// MLB and NBA publish an identical published_record.
function dailySlates(data) {
    const pr = data.published_record;
    if (!pr || !Array.isArray(pr.by_day) || !pr.by_day.length) return null;
    const rows = pr.by_day.map(d => recordRow(d, P.formatDay(P.parseIsoDay(d.date)),
        `${d.bets} priced`, 0));
    return { title: 'Slate by slate', rows,
        note: 'Every pick was published to this page before the game. Accuracy counts all '
            + 'of them; return counts only the ones where the model\u2019s probability '
            + 'beat the price, flat $100 at the last quote before the game.' };
}

// The funds' own day-by-day record: end-of-day equity and that day's P&L, UTC days.
function fundDays(data) {
    const days = data.daily || [];
    if (!days.length) return null;
    const rows = days.map(d => ({
        when: d.date,
        facts: `${P.fundDollars(d.equity)} at the end of the day`,
        label: 'Day P&L',
        value: (d.pnl >= 0 ? '+' : '-') + P.fundDollars(Math.abs(d.pnl)),
        cls: d.pnl >= 0 ? 'confidence-high' : 'confidence-low',
        sub: '',
    }));
    return { title: 'Day by day', rows, note: 'UTC days. Each day is the change in paper equity '
        + 'from the previous day\u2019s last hourly step, funding and fees included.' };
}

const SESSIONS = {
    crypto_fund_carry: fundDays,
    crypto_fund_drift: fundDays,
    mlb: dailySlates,
    nba: dailySlates,
    nfl: nflWeeks,
    f1: f1Races,
    stock_levels: curveSessions,
    pm_btc_paper: paperDaily,
    kalshi_mm_paper: paperDaily,
    swing_book: curveSessions,
    mf_book: curveSessions,
};

// Stated probability against outcome for the picks already played. Any feed whose
// record carries `calibration` gets this panel.
function calibrationPanel(data) {
    const c = (data.published_record || {}).calibration || (data.track_record || {}).calibration;
    if (!c || !Array.isArray(c.buckets) || !c.buckets.length) return '';
    const whole = x => `${(x * 100).toFixed(0)}%`;
    const line = (when, facts, r) => {
        const gap = (r.won - r.stated) * 100;
        return row(when, facts, 'Won', whole(r.won), '',
            `${gap >= 0 ? '+' : ''}${gap.toFixed(1)} pts vs stated`);
    };
    let rows = foldRows(c.buckets.map(b => line(`Picks rated ${b.bucket}`,
        `${b.n} games | stated ${whole(b.stated)} on average`, b)), 'calibration buckets', 0);
    if (c.since) rows += line(`Since calibration (${c.calibrated_from})`,
        `${c.since.n} games | stated ${whole(c.since.stated)} on average`, c.since);
    const m = c.vs_market;
    if (m) rows += line('Against the bookmaker', `${m.n} priced picks | model stated `
        + `${whole(m.model)}, the price implied ${whole(m.market)}`, { won: m.won, stated: m.model });
    return '<h2 class="feed-sub">Calibration</h2>' + UI.calibration(c.buckets)
        + `<div class="prediction-content">${rows}`
        + '<div class="prediction-note">A pick rated 70% should win about 70% of the time. '
        + 'Each row compares what the published picks said with what happened.'
        + (c.calibrated_from ? ` Picks before ${esc(c.calibrated_from)} carried the model\u2019s raw `
            + 'probability; later ones are calibrated on out-of-sample predictions first.' : '')
        + '</div></div>';
}

const tone = v => v >= 0 ? 'confidence-high' : 'confidence-low';
const titled = (title, rows, note) => `<h2 class="feed-sub">${title}</h2><div class="prediction-content">${rows}`
    + (note ? `<div class="prediction-note">${esc(note)}</div>` : '') + '</div>';

const whalesRecord = data => data.track_record && Array.isArray(data.track_record.by_edge)
    && data.track_record.by_edge.length ? data.track_record : null;

// The page's result, so it leads the page: the verdict, then the record it rests on.
function whalesVerdict(data) {
    const t = whalesRecord(data);
    if (!t) return '';
    const p1 = v => `${(v * 100).toFixed(1)}%`;
    const line = (name, n, unit, r) => row(name,
        `${n} ${unit} | ${p1(r.profitable_rate)} profitable (95% CI ${p1(r.ci95[0])} to ${p1(r.ci95[1])})`,
        'ROI', UI.FMT.pct(r.roi), '');
    const b = t.baseline;
    return (t.verdict ? `<h2 class="feed-sub">Verdict</h2><div class="prediction-note">${esc(t.verdict)}</div>` : '')
        + titled('Next-day record',
            t.by_edge.map(r => line(r.edge, r.calls, 'calls', r)).join('')
            + (b ? line('Baseline: every active wallet', b.wallet_days, 'wallet-days', b) : ''), t.basis)
        + '<h2 class="feed-sub">Wallets by window profit</h2>';
}

function whalesRecordPanel(data) {
    const t = whalesRecord(data);
    if (!t) return '';
    const c = t.copy, w = t.by_wallet;
    const follow = (name, r) => r ? row(name, `${r.n} follows`, 'Return per dollar', UI.FMT.pct(r.mean_return),
        P.backed(r.n, r.ci95) ? tone(r.mean_return) : '',
        `95% CI ${UI.FMT.pct(r.ci95[0])} to ${UI.FMT.pct(r.ci95[1])}`) : '';
    const cut = (label, cells) => Object.entries(cells || {}).map(([k, r]) => follow(`${label} ${k}`, r));
    return (c ? titled(`Copying the calls ${c.delay_secs} seconds late`,
            foldRows([follow('Every follow', c.all), follow('Baseline: every buy in the window', c.baseline),
                ...cut('Price paid', c.by_price), ...cut('Time left', c.by_secs)].filter(Boolean), 'more cuts'),
            `${c.days} days, ${c.missed} follows missed. $1 on the first print at least ${c.delay_secs} seconds after the `
            + 'wallet\u2019s first buy, held to resolution, net of the taker fee. Follows inside one day share a BTC path, so the test is on '
            + (c.excess_daily_t == null ? 'daily means; too few days for a t-stat yet.'
                : `daily mean excess over the baseline: t = ${c.excess_daily_t} on ${c.days} days.`)) : '')
        + (w && w.best.length ? titled('Wallet by wallet', w.best.map(r => row(r.wallet,
            `${r.profitable} of ${r.days} days profitable | net ${P.fundMoney(r.net_pnl)}`
            + (r.roi == null ? '' : ` | ROI ${UI.FMT.pct(r.roi)}`) + ` | p = ${r.p_value} alone`,
            'Corrected p', r.p_bonferroni, r.p_bonferroni < 0.05 && r.days >= 30 ? tone(r.net_pnl) : '',
            r.p_bonferroni < 0.05 ? 'survives correction' : 'not significant after correction')).join(''),
            `${w.wallets_examined} wallets tested against the baseline rate (one-sided exact binomial, Bonferroni over all of them); `
            + `${w.survive_bonferroni} survive. The ${w.best.length} lowest p-values are shown.`) : '');
}

// mlb's published picks: calibration, the market's log loss, bet cells and staking.
// A number is coloured only when its interval excludes the value it is compared with.
function mlbRecordPanel(data) {
    const p = data.published_record || {}, v = p.vs_market, b = p.bet_breakdown, k = p.bankroll;
    const p1 = x => `${(x * 100).toFixed(1)}%`, f = x => x.toFixed(4);
    const clear = (n, ci, at) => !P.backed(n, ci, at) ? '' : ci[0] > at ? 'confidence-high' : 'confidence-low';
    const cells = (name, list) => (list || []).map(r => row(`${name} ${r.cell}`, `${r.n} bets | ${p1(r.hit_rate)} won`,
        'ROI', UI.FMT.pct(r.roi), clear(r.n, r.roi_ci95, 0), `95% CI ${UI.FMT.pct(r.roi_ci95[0])} to ${UI.FMT.pct(r.roi_ci95[1])}`));
    const stake = (name, r) => row(name, `${k.n} bets from ${P.fundDollars(k.start)}`, 'Final', P.fundDollars(r.final), '',
        `max drawdown ${p1(r.max_drawdown)}`);
    return (Array.isArray(p.calibration) ? titled('Calibration of the published picks', foldRows(p.calibration.map(r =>
            row(`Picks rated ${r.bucket}`, `${r.n} games | stated ${p1(r.stated)} on average`, 'Won', p1(r.realized),
                clear(r.n, r.realized_ci95, r.stated), `95% CI ${p1(r.realized_ci95[0])} to ${p1(r.realized_ci95[1])}`)), 'calibration buckets', 0),
            'Coloured only on 30 or more games where the interval excludes the stated probability.') : '')
        + (v ? titled('Against the market', row('Log loss', `${v.n} priced games | model ${f(v.model_log_loss)}, market ${f(v.market_log_loss)}, `
            + `coin flip ${f(v.coin_flip_log_loss)}`, 'Model minus market', `${v.diff >= 0 ? '+' : '\u2212'}${f(Math.abs(v.diff))}`,
            clear(v.n, v.diff_ci95.map(x => -x).reverse(), 0), `95% CI ${f(v.diff_ci95[0])} to ${f(v.diff_ci95[1])}`), v.basis) : '')
        + (b ? titled('Bets by cell', foldRows([...cells('Edge', b.by_edge), ...cells('Side', b.by_side), ...cells('Price', b.by_price)], 'cells by edge, side and price', 0), b.note) : '')
        + (k ? titled('Bankroll', stake('Flat $100', k.flat_100) + stake('Quarter Kelly', k.quarter_kelly),
            'The same settled bets staked two ways; drawdown is peak to trough.') : '');
}

function marketPanel(data) {
    const s = data.published_record || data.track_record || {}, m = s.market, c = s.clv;
    if (!m && !c) return '';
    const f = v => v.toFixed(4);
    const loss = (name, r) => row(name, `${r.n} priced games | model ${f(r.model_log_loss)}, market ${f(r.market_log_loss)}`
        + ` | Brier ${f(r.model_brier)} vs ${f(r.market_brier)}`,
        'Model minus market', `${r.log_loss_diff >= 0 ? '+' : '−'}${f(Math.abs(r.log_loss_diff))}`,
        P.backed(r.n, [r.ci_low, r.ci_high]) ? tone(-r.log_loss_diff) : '', `95% CI ${f(r.ci_low)} to ${f(r.ci_high)}`);
    const mins = v => v < 120 ? `${v} minutes` : `${+(v / 60).toFixed(1)} hours`;
    return titled('Against the market',
        (m ? loss('Log loss', m) : '')
        + (m && m.median_close_age_minutes != null ? row('Age of the "closing" quote',
            `${m.n} priced games | last quote collected before kickoff, not the true close`,
            'Median before kickoff', mins(m.median_close_age_minutes), '') : '')
        + foldRows(((m && m.by_close_age) || []).filter(r => r.n).map(r =>
            loss(`Quote within ${mins(r.within_minutes)} of kickoff`, r)), 'cuts by age of the closing quote', 0)
        + (c ? row('Closing line value', `${c.n} bets | ${(c.beat_close * 100).toFixed(0)}% beat the close`,
            'Mean CLV', UI.FMT.pct(c.mean), P.backed(c.n, [c.ci_low, c.ci_high]) ? tone(c.mean) : '',
            `95% CI ${UI.FMT.pct(c.ci_low)} to ${UI.FMT.pct(c.ci_high)}`) : ''),
        [m && m.basis, c && c.basis].filter(Boolean).join(' '));
}

// Model and closing line in the same 20-point buckets. An ECE near its noise floor (what a
// perfectly calibrated forecaster averages on these games) is no evidence of miscalibration.
function reliabilityPanel(data) {
    const r = ((data.published_record || {}).market || {}).reliability;
    if (!r) return '';
    const p1 = v => `${(v * 100).toFixed(1)}%`;
    const of = (s, label) => s.buckets.find(b => b.bucket === label);
    const side = (name, b) => b ? `${name}: ${b.n} games, stated ${p1(b.stated)}, won ${p1(b.won)}` : `${name}: no games`;
    const ece = (name, s) => `${name} ${p1(s.ece)} against a noise floor of ${p1(s.ece_if_calibrated)}`;
    const games = s => s.buckets.reduce((t, b) => t + b.n, 0);
    return titled('Reliability against the close',
        foldRows([...new Set([...r.model.buckets, ...r.market.buckets].map(b => b.bucket))].sort().map(label => {
            const m = of(r.model, label);
            return row(`Home win rated ${label}`, `${side('model', m)} | ${side('close', of(r.market, label))}`,
                'Model won less stated', m ? UI.FMT.pct(m.won - m.stated) : '', '');
        }), 'reliability buckets', 0)
        + row('Expected calibration error', `${games(r.model)} games | ${ece('model', r.model)} | ${ece('close', r.market)}`,
            'Model ECE', p1(r.model.ece), '', `noise floor ${p1(r.model.ece_if_calibrated)}`),
        'Each side is bucketed on its own stated home-win probability. The noise floor is the error a forecaster '
        + 'whose probabilities were exactly right would average on these games; an ECE near it is not evidence of miscalibration.');
}

// Subsets of the staked picks fixed before the results were seen. Coloured only when both
// corrected intervals sit above zero.
function disagreementPanel(data) {
    const d = (data.published_record || {}).disagreement;
    if (!d || !d.subsets.length) return '';
    const pc = UI.FMT.pct;
    return titled('Where the model disagrees with the price', d.subsets.map(s => row(s.subset,
        `${s.n} bets | won ${(s.won * 100).toFixed(0)}% | CLV ${pc(s.clv)} (${pc(s.clv_ci[0])} to ${pc(s.clv_ci[1])}) | `
        + (s.survives ? 'survives correction' : 'not significant after correction'),
        'ROI', pc(s.roi), s.survives && s.n >= 30 ? tone(s.roi) : '', `${pc(s.roi_ci[0])} to ${pc(s.roi_ci[1])}`)).join(''),
        `${d.n} staked picks, ${d.subsets_tried} subsets tried. Intervals: ${d.interval}. Basis: ${d.basis}.`);
}

// From sam-contracts' own feed: whether the fit score ranks anything, what closes first, and
// who held similar work. Incumbents are a sub-agency and PSC match, so candidates only.
function contractsPanel(d) {
    const v = d.fit_validation, soon = d.closing_soon || [];
    const held = (d.open || []).filter(n => (n.incumbents || []).length);
    const where = n => [n.office, n.group, n.set_aside || n.access].join(' | ');
    const fit = n => n.fit_reasons ? ` | fit ${n.fit}: ${n.fit_reasons.join(', ')}` : '';
    const won = (d.lanes || []).filter(l => (l.office_awards || []).length);
    // Counted over every award of the office in the product group, and vendor names
    // are not yet merged, so the share can only be understated.
    const share = l => l.awards_n == null ? '' : `Office-wide, a lower bound: top vendor ${UI.FMT.rate(l.top_awardee_share)} `
        + `of ${l.awards_n} awards` + (l.median_award == null ? '' : `, median ${P.fundDollars(l.median_award)}`) + '. ';
    return (v ? `<h2 class="feed-sub">${v.z > 1.96 ? 'Fit score validation' : 'The fit score is not validated'}</h2>`
            + `<div class="prediction-note">${esc(v.verdict)}</div>`
            + (v.k == null ? '' : `<div class="prediction-note">${esc(`Precision at ${v.k}: ${v.top_k_hits} of ${v.k} `
                + `(${UI.FMT.rate(v.precision_at_k)}) | base rate ${v.base_hits} of ${v.n} (${UI.FMT.rate(v.base_rate)}) | z = ${v.z}`)}</div>`) : '')
        + (soon.length ? titled('Closing soonest', soon.map(n => row(n.title, where(n), 'Closes', n.deadline, '',
            `${n.days_left} days left`)).join('')) : '')
        + (held.length || d.incumbents_note ? titled('Candidate incumbents', held.map(n => row(n.title, where(n) + fit(n),
            'Most recent award ended', n.incumbents[0].end_date || 'not stated', '', n.incumbents.map(a => a.awardee
                + (a.amount == null ? '' : ` ${P.fundDollars(a.amount)}`)).join('; '))).join(''),
            'The most recently ending USAspending contracts from the same sub-agency and product code: candidates, '
            + `not a confirmed incumbent. Matched on ${held.length} of ${d.open.length} open notices.` + (d.incumbents_note ? ` ${d.incumbents_note}` : '')) : '')
        + (won.length ? titled('Who the lane offices already buy from', won.map(l => row(l.lane, `${l.office} | ${l.group}`,
            'Awards recorded', String(l.awards_n ?? l.office_awards.length), '', share(l) + l.office_awards.map(a => `${a.awardee} `
                + (a.amount == null ? '' : `${P.fundDollars(a.amount)} `) + `on ${a.date}`
                + (a.lane_solicitation ? ' (this lane)' : '')).join('; '))).join(''),
            `Award notices from the same office and product group, up to three a lane, on ${won.length} of ${d.lanes.length} lanes. `
            + 'An award marked "this lane" answers one of the lane\u2019s own solicitations; the rest show who else sells the office this kind of thing.') : '');
}

function excessPanel(data) {
    const t = data.track_record;
    if (!t) return '';
    const pts = v => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}%`;
    const s = t.published_sample;
    if (t.published || t.replay || s) {
        const line = (name, r) => r ? row(name, `${r.picks} picks | ${r.n} dates`, 'Mean excess', pts(r.mean_pct),
            P.backed(r.n, r.ci95_pct) ? tone(r.mean_pct) : '', `95% CI ${pts(r.ci95_pct[0])} to ${pts(r.ci95_pct[1])}`) : '';
        return titled('Record against the benchmark', line('Published picks', t.published)
            + (s && !t.published ? row('Published picks', `${s.picks} picks | ${s.dates} dates`, 'Matured',
                `${s.n} of ${s.min_n}`, '', 'no rate shown yet') : '')
            + line('Replay on past bars', t.replay), t.note);
    }
    if (!Array.isArray(t.cohorts) || !t.cohorts.length) return '';
    return titled('Weekly cohorts',
        t.cohorts.map(r => row(r.date, `${r.names} names | return ${UI.FMT.pct(r.return_pct)}, `
            + `benchmark ${UI.FMT.pct(r.benchmark_return_pct)}`, 'Excess', UI.FMT.pct(r.excess_return_pct), '')).join('')
        + (t.mean_excess_return_pct == null ? '' : row('All cohorts', `${t.cohorts.length} cohorts`
            + (t.cohorts_ahead == null ? '' : `, ${t.cohorts_ahead} ahead of the benchmark`), 'Mean excess',
            UI.FMT.pct(t.mean_excess_return_pct), '')), t.note);
}

// One small chart per market on a shared y scale: five markets do not fit a four-colour
// palette, and the comparison that matters is each market against list price.
function marketTrends(data) {
    const markets = (data.market_trends || []).filter(m => m.months.length > 1);
    if (!markets.length) return '';
    const all = markets.flatMap(m => m.months.map(x => x.sale_to_list - 1));
    const range = [Math.min(...all), Math.max(...all)];
    const charts = markets.map(m => UI.chart({ labels: m.months.map(x => x.month), fmt: 'pct', size: [360, 190], range,
            series: [{ name: `${m.market}, ${m.months.reduce((t, x) => t + x.sales, 0).toLocaleString('en-US')} sales`,
                       values: m.months.map(x => x.sale_to_list - 1) }],
            title: `${m.market}: monthly sale-to-list ratio` }));
    return `<h2 class="feed-sub">Sale price against list price, by market</h2><div class="ich-multiples">${charts[0]}</div>`
        + foldNote(`${charts.length - 1} more markets`, charts.length > 1 && `<div class="ich-multiples">${charts.slice(1).join('')}</div>`)
        + '<div class="prediction-note">Monthly sale-to-list ratio less one, so zero is a sale at the asking '
        + 'price; every chart shares one vertical scale. The latest month is partial.</div>';
}

// Rows of a list left open; the rest fold behind a <details>.
const OPEN_ROWS = 10;

function foldRows(html, noun, open = OPEN_ROWS) {
    const n = html.length - open;
    return html.slice(0, open).join('') + (n > 0
        ? `<details class="chart-table"><summary>${n} ${n === 1 ? noun.replace(/s$/, '') : noun}</summary>${html.slice(open).join('')}</details>` : '');
}
const foldPositions = rows => foldRows(rows, 'more positions');
const foldNote = (summary, html) => html && `<details class="chart-table"><summary>${summary}</summary>${html}</details>`;

function sessionsPanel(key, data) {
    const build = SESSIONS[key];
    const h = build ? build(data) : null;
    if (!h || !h.rows.length) return '';
    const rows = foldRows(h.rows.map(r => row(r.when, r.facts, r.label, r.value, r.cls, r.sub)), 'earlier rows', 5);
    const pr = data.published_record, tr = data.track_record;
    const charts = { mlb: 1, nba: 1 }[key] && pr
        ? recordCharts(pr.by_day || [], r => r.date, pr.baseline_accuracy, pr.baseline_label)
        : key === 'nfl' && tr ? recordCharts(tr.by_week || [], r => `week ${String(r.week).padStart(2, '0')}`,
                                              tr.baseline_accuracy, tr.baseline_label)
        : SESSIONS[key] === paperDaily ? paperChart(data) + powerPanel(data) + gridPanel(data) + decompositionPanel(data) + skewPanel(data) : '';
    return `<h2 class="feed-sub">${esc(h.title || 'Session history')}</h2>` + charts
        + `<div class="prediction-content">${rows}`
        + `<div class="prediction-note">${esc(h.note)}</div></div>`;
}

function historyPanel(key, data) {
    const build = HISTORY[key];
    const h = build ? build(data) : null;
    if (!h) {
        const why = NO_RECORD[key];
        if (!why) return '';
        return `<h3>Measured history</h3><p class="feed-norecord">${esc(why)}</p>`;
    }
    // A list value prints its first five entries and folds the rest.
    const cell = v => !Array.isArray(v) ? esc(v) : esc(v.slice(0, 5).join(', '))
        + (v.length > 5 ? foldNote(`${v.length - 5} more`, esc(v.slice(5).join(', '))) : '');
    const body = h.rows.map(([k, v]) =>
        `<div class="feed-fact${String(v).length > 40 || (k + v).length > 60 ? ' feed-fact-long' : ''}"><dt>${esc(k)}</dt><dd>${cell(v)}</dd></div>`).join('');
    return `<h3>Measured history</h3>`
        + (body ? `<dl class="feed-facts">${body}</dl>` : '')
        + `<p class="feed-norecord">${esc(h.note)}</p>`;
}

// A played game renders its score and a hit/miss mark beside the pick it was given.
// `correct` comes off the payload rather than being recomputed here -- the validator
// already checks it against the score, and two places deciding it is two places to
// disagree.
function renderGamesWithResults(data) {
    // Before the books post prices every game is unpriced: said once, not on each row.
    const unpriced = data.games.length > 0 && data.games.every(g => g.bet && g.bet.status === 'unpriced');
    const rows = data.games.map(g => {
        const r = g.result;
        const conf = Number(g.confidence);
        const meta = [];
        if (g.pred_spread != null) meta.push(`spread ${g.pred_spread > 0 ? '+' : ''}${g.pred_spread}`);
        meta.push(`home win ${(Number(g.ml_win_prob) * 100).toFixed(0)}%`);
        if (g.away_starter && g.home_starter) meta.push(`${g.away_starter} vs ${g.home_starter}`);
        if (r) {
            meta.push(`final ${r.away_pts}-${r.home_pts}`);
            if (r.actual_spread != null && g.pred_spread != null) {
                meta.push(`missed the line by ${Math.abs(r.actual_spread - g.pred_spread).toFixed(1)}`);
            }
        } else if (g.kickoff) {
            meta.push(P.formatKickoff(g.kickoff));
        }
        const bet = unpriced ? null : betLine(g);
        const mark = r
            ? `<span class="game-mark ${r.correct ? 'game-hit' : 'game-miss'}">`
              + `${r.correct ? 'correct' : 'wrong'}</span>`
            : '<span class="game-mark game-pending">not played</span>';
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams">
                        <span class="${g.pick === g.away_team ? 'pick-team' : ''}">${esc(g.away_team)}</span>
                        @
                        <span class="${g.pick === g.home_team ? 'pick-team' : ''}">${esc(g.home_team)}</span>
                        ${r ? `<span class="game-score">${r.away_pts}-${r.home_pts}</span>` : ''}
                    </div>
                    <div class="nba-meta">${esc(meta.join(' | '))}</div>
                    ${bet ? `<div class="nba-meta game-bet ${bet.cls}">${esc(bet.text)}</div>` : ''}
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">Pick</div>
                    <div class="nba-confidence ${conf >= 0.6 ? 'confidence-high' : 'confidence-med'}">${esc(g.pick)} (${(conf * 100).toFixed(0)}%)</div>
                    ${mark}
                </div>
            </div>
        `;
    });
    const played = data.games.filter(g => g.result);
    const hits = played.filter(g => g.result.correct).length;
    const head = played.length
        ? `<div class="prediction-slate">${hits} of ${played.length} played so far this `
          + `slate</div>`
        : '';
    return head + (unpriced ? '<div class="prediction-note">No bets yet: no preferred-book price on any game of this slate.</div>'
        : betSummary(data.games)) + foldRows(rows, 'more games');
}

// The bet the value rule takes on a game -- the same rule the track record settles by,
// so these are the bets that record will score. Settled here from the published result.
function betLine(g) {
    const b = g.bet;
    if (!b) return null;
    if (b.status === 'unpriced') return { text: 'No bet: no preferred-book price yet', cls: '' };
    const edge = `${b.edge >= 0 ? '+' : ''}${(b.edge * 100).toFixed(1)}%`;
    if (b.status === 'pass') {
        return { text: `No bet: no side beats its price (best ${b.team} ${b.price} at ${b.book}, `
            + `edge ${edge})`, cls: '' };
    }
    let text = `Bet: $${b.stake} ${b.team} ML at ${b.price} (${b.book}) | model `
        + `${(b.model_prob * 100).toFixed(0)}% vs ${(b.implied_prob * 100).toFixed(0)}% implied, edge ${edge}`;
    let cls = 'game-bet-open';
    if (g.result) {
        const won = g.result.winner === b.team;
        text += ` | ${won ? 'won' : 'lost'} ${P.formatSigned(won ? b.stake * (b.price - 1) : -b.stake)}`;
        cls = won ? 'game-hit' : 'game-miss';
    }
    return { text, cls };
}

function betSummary(games) {
    const bets = games.filter(g => g.bet && g.bet.status === 'bet');
    if (!games.some(g => g.bet)) return '';
    const quoted = games.map(g => g.bet && g.bet.quoted_at).filter(Boolean).sort().pop();
    const open = bets.filter(g => !g.result).length;
    const everyPick = bets.some(g => g.bet.rule === 'every_pick');
    return `<div class="prediction-note">${bets.length} bet${bets.length === 1 ? '' : 's'} on `
        + `this slate (${open} still to play), `
        + (everyPick
            ? `flat $100 on the model's pick in every game at the best DraftKings/FanDuel/BetMGM price`
            : `flat $100 on every side whose model probability beats the best DraftKings/FanDuel/BetMGM price`)
        + (quoted ? `, prices as of ${esc(P.formatStamp(quoted))}` : '')
        + `. Unplayed prices move until the close, which is what the record settles at, `
        + `so a listed bet can flip before kickoff.</div>`;
}

// Per-instrument PnL and the book's own return. The screen is a ranking and a ranking
// has no outcome -- these are the entries actually taken off it, which is the only part
// that can be wrong in a way that costs something.
function renderPortfolio(port) {
    if (!port) return '';
    const rows = port.positions.map(r => {
        const cls = r.price_unavailable ? 'confidence-med'
            : (r.return_pct >= 0 ? 'confidence-high' : 'confidence-low');
        const facts = [`${r.shares} sh at ${P.formatMoney(r.buy_price)}`,
                       `bought ${r.buy_date}`, `${r.days_held}d held`];
        if (!r.open) facts.push(`sold ${r.sell_date} (${r.sell_reason || 'manual'})`);
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams"><span class="pick-team">${esc(r.ticker)}</span>
                        <span class="idea-name">${r.open ? 'open' : 'closed'}</span></div>
                    <div class="nba-meta">${esc(facts.join(' | '))}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">${r.open ? 'Unrealised' : 'Realised'}</div>
                    <div class="nba-confidence ${cls}">${r.price_unavailable
                        ? 'no quote' : signedPct1(r.return_pct)}</div>
                    ${r.price_unavailable ? '' : `<div class="nba-meta">${esc(P.formatSigned(r.pnl))}</div>`}
                </div>
            </div>
        `;
    }).join('');
    const bench = port.benchmark_return_pct != null
        ? ` against ${signedPct1(port.benchmark_return_pct)} for ${esc(port.benchmark)} over the `
          + `same window -- ${signedPct1(port.excess_return_pct)} excess`
        : '';
    return `<h2 class="feed-sub feed-sub-spaced">The book</h2>`
        + `<div class="prediction-slate">${port.open_positions} open, `
        + `${port.closed_positions} closed since ${esc(port.since)} -- `
        + `${esc(P.formatMoney(port.cost_basis))} invested, now `
        + `${esc(P.formatMoney(port.market_value))} (${signedPct1(port.return_pct)})${bench}</div>`
        + rows
        + `<div class="prediction-note">Real entries at real prices from the screen, `
        + `marked against live quotes. Five positions is far too few to attribute to the `
        + `formula rather than to luck, and the benchmark is measured from the first buy `
        + `date so it is not comparing a book being built against an index already fully `
        + `invested.</div>`;
}

// --- Panels -------------------------------------------------------------------

function projectPanel(proj) {
    const tags = proj.stack.map(t => `<span>${esc(t)}</span>`).join('');
    const para = ([heading, body]) => `<h4>${heading}</h4><p>${esc(body)}</p>`;
    const method = [['How it works', proj.how], ['Data', proj.data], ['Where it falls down', proj.limits]].filter(p => p[1]);
    return `
        <h3>About this model</h3>
        <div class="project-tags">${tags}</div>
        ${para(['What it predicts', proj.what])}
        ${foldNote(method.map(p => p[0]).join(' | '), method.map(para).join(''))}
        <p class="feed-repo">Repo: <code>${esc(proj.repo)}</code> (private)</p>
    `;
}

// Counters worth showing differ per feed, so each one names its own. Anything absent
// from the payload is skipped rather than rendered as "undefined".
const fundFacts = d => [['Strategy', d.strategy], ['Started', d.started],
                        ['Paper capital', `${P.fundDollars(d.starting_equity)} (${P.fundDollars(d.params.per_venue)} per exchange, ${d.params.venues} exchanges live, ${d.params.leverage}x)`],
                        ['Open / closed', `${d.open_positions} / ${d.closed_trades}`],
                        ['Settled from venue history', `${d.settlement.real} real, ${d.settlement.estimated} estimated`],
                        ['Machine asleep', `${d.asleep_hours}h settled from history` + (d.excluded_hours ? `, ${d.excluded_hours}h excluded` : '')]];

const FACTS = {
    polymarket_whales: d => [['Markets priced', d.coverage && `${d.coverage.priced} of ${d.coverage.expected_markets} expected`],
                             ['Days scored', d.track_record && d.track_record.days_scored]],
    crypto_fund_carry: fundFacts,
    crypto_fund_drift: fundFacts,
    pm_btc_paper: paperFacts('Settled windows'),
    kalshi_mm_paper: paperFacts('Paired days'),
    nfl: d => [['Season', d.season], ['Week', d.week], ['Games', len(d.games)]],
    nba: d => [['Slate', d.date], ['Games', len(d.games)]],
    mlb: d => [['Slate', d.date], ['Games', len(d.games)],
               ['Season record', d.track_record
                   ? `${(d.track_record.accuracy * 100).toFixed(1)}% over ${d.track_record.n_games}`
                   : null]],
    f1: d => [['Season', d.year], ['Round', d.round], ['Race', d.race_name],
              ['Drivers', len(d.predictions)]],
    magic_formula: d => [['Universe pulled', d.universe_pulled],
                         ['Next snapshot due', d.next_snapshot_due],
                         ['Universe size', d.universe_size],
                         ['Passed the screen', d.screened],
                         ['Names shown', len(d.ideas)],
                         ['Sector mix', d.sectors && Object.entries(d.sectors).map(([s, n]) => `${s} ${n}`).join(', ')],
                         ['List changes', d.changes && `since ${d.changes.since}: in ${d.changes.entered.join(', ') || 'none'}; `
                             + `out ${d.changes.left.join(', ') || 'none'}`]],
    business_hunter: d => [['Screened', d.screened], ['Scored', d.scored],
                           ['Refused', d.refused], ['Below band', d.flagged],
                           ['Listings shown', len(d.businesses)]],
    real_estate: d => [['Markets', (d.markets || []).join(', ')],
                       ['Listings shown', len(d.deals)],
                       ['Outcomes resolved', d.track_record ? d.track_record.resolved : null]],
    funding: d => [['Status', d.status], ['Scans held', d.scans_seen],
                   ['Minimum hits to publish', d.min_hits],
                   ['Routes', len(d.opportunities)]],
    opportunities: d => [['Sources', len(d.sources)],
                         ['Fresh sources', d.fresh_sources],
                         ['Rows', d.total_opportunities]],
};

function len(v) { return Array.isArray(v) ? v.length : null; }

function paperFacts(unitsLabel) {
    return d => [['Status', d.status], [unitsLabel, d.arms.length ? d.arms[0].units : 0],
                 ['Needed for a verdict', d.min_units_for_verdict], ['Phase', d.phase], ['Started', d.started]];
}

function factsPanel(key, data, cfg) {
    const build = FACTS[key];
    const rows = (build ? build(data) : [])
        .filter(([, v]) => v !== null && v !== undefined && v !== '');
    rows.push(['Published', P.formatStamp(data.generated_at)]);
    rows.push(['Cadence', cfg.cadence]);
    // The staleness budget is the promise the page makes about this feed, so it belongs
    // where a reader can check it against the timestamp above.
    rows.push(['Shown as stale after', P.relativeAge(cfg.staleAfter).replace(' ago', '')]);
    const body = rows.map(([k, v]) =>
        `<div class="feed-fact"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
    return `<h3>This run</h3><dl class="feed-facts">${body}</dl>`;
}

function siblingNav(currentKey) {
    const links = Object.keys(PROJECTS)
        .filter(k => k !== currentKey && P.FEEDS[k])
        .map(k => `<a href="feed.html?feed=${encodeURIComponent(k)}">${esc(PROJECTS[k].title)}</a>`)
        .join('');
    return `<h3>Other feeds</h3><div class="feed-sibling-links">${links}</div>`;
}

// --- Boot ---------------------------------------------------------------------

const toggle = document.querySelector('.nav-toggle');
const navLinks = document.querySelector('.nav-links');
toggle.addEventListener('click', () => {
    const open = navLinks.classList.toggle('active');
    toggle.setAttribute('aria-expanded', String(open));
});

document.getElementById('footer-year').textContent = String(new Date().getFullYear());

// The fuller renderers hang off the shared registry, so the home page keeps its compact
// rows and this page gets the detailed ones from the same config object.
const FULL = {
    f1: renderF1Full,
    funding: renderFundingFull,
    nfl: renderGamesWithResults,
    nba: renderGamesWithResults,
    mlb: d => P.FEEDS.mlb.render({ ...d, games: [] }) + renderGamesWithResults(d),
    magic_formula: d => P.FEEDS.magic_formula.render(d) + renderPortfolio(d.portfolio),
    real_estate: d => P.FEEDS.real_estate.render(d, true) + marketTrends(d),
    crypto_fund_carry: renderFundFull,
    crypto_fund_drift: renderFundFull,
    swing_book: renderBookFull,
    mf_book: renderBookFull,
    stock_levels: renderBookFull,
};
const TREND = {
    opportunities: [['opportunities', 'Opportunities listed', 'num']],
    business_hunter: [['median_multiple', 'Median asking multiple', 'num']],
    contracts: [['biddable', 'Biddable notices', 'num']],
    polymarket_whales: [['called_profitable_rate', 'Called wallets profitable', 'rate'],
                        ['baseline_profitable_rate', 'all active wallets', 'rate']],
};

function trendChart(key, data) {
    // Days before a series existed are dropped, so the axis starts where the data does.
    const rows = (Array.isArray(data.history) ? data.history : [])
        .filter(r => r && typeof r.date === 'string' && TREND[key].some(([f]) => Number.isFinite(r[f])));
    const series = TREND[key].filter(([f]) => rows.some(r => Number.isFinite(r[f])))
        .map(([f, name]) => ({ name, values: rows.map(r => r[f]) }));
    if (rows.length < 2 || !series.length) return '';
    return '<h2 class="feed-sub feed-sub-spaced">History</h2>'
        + UI.chart({ labels: rows.map(r => r.date), series, fmt: TREND[key][0][2], zero: false,
                     title: `${series.map(s => s.name).join(' and ')} by day` });
}
const OWN_FEED = { ad_capital: 'predictions/ad_capital.json', contracts: 'predictions/contracts.json' };
Object.keys(TREND).filter(key => !OWN_FEED[key])
    .forEach(key => { FULL[key] = d => P.FEEDS[key].render(d) + trendChart(key, d); });
['kalshi_mm_paper', 'pm_btc_paper'].forEach(key => {
    FULL[key] = d => P.FEEDS[key].render(d, (rows, open) => foldRows(rows, 'arms still collecting', open), foldNote);
});
FULL.polymarket_whales = d => whalesVerdict(d)
    + P.FEEDS.polymarket_whales.render(d, rows => foldRows(rows, 'more wallets', 5)) + trendChart('polymarket_whales', d);
Object.keys(FULL).forEach(key => { P.FEEDS[key].renderFull = FULL[key]; });

async function boot() {
    const key = new URLSearchParams(window.location.search).get('feed');
    const proj = PROJECTS[key];
    const cfg = P.FEEDS[key];

    if (!proj || !cfg) {
        document.getElementById('feed-title').textContent = 'Unknown feed';
        document.getElementById('feed-tagline').textContent =
            'That is not one of the published model feeds.';
        document.getElementById('feed-updated').textContent = '';
        document.getElementById('feed-content').innerHTML =
            P.note('prediction-error', 'Pick one from the list below.');
        document.getElementById('feed-nav').innerHTML = siblingNav(null);
        return;
    }

    document.title = `${proj.title} -- Amar Sehgal`;
    document.getElementById('feed-title').textContent = proj.title;
    document.getElementById('feed-tagline').textContent = proj.tagline;
    document.getElementById('feed-cadence').textContent = `Published ${cfg.cadence}`;
    document.getElementById('feed-project').innerHTML = projectPanel(proj);
    document.getElementById('feed-nav').innerHTML = siblingNav(key);

    const data = await P.load(key, {
        container: 'feed-content', stamp: 'feed-updated', full: true,
    });

    // The facts panel describes a run. With no payload there is no run to describe, and
    // an empty table under a heading reads as a rendering bug rather than a down feed.
    const factsEl = document.getElementById('feed-facts');
    const histEl = document.getElementById('feed-history');
    const sessEl = document.getElementById('feed-sessions');
    if (data && data.generated_at) {
        factsEl.innerHTML = factsPanel(key, data, cfg);
        const hist = historyPanel(key, data);
        if (hist) histEl.innerHTML = hist; else histEl.remove();
        // AD Capital and contracts are sections of the opportunities board; the record and
        // the history each one charts are in its own feed.
        const own = OWN_FEED[key] ? await P.getJson(OWN_FEED[key]).catch(() => null) : data;
        const sess = calibrationPanel(data) + mlbRecordPanel(data) + marketPanel(data) + reliabilityPanel(data) + disagreementPanel(data)
            + whalesRecordPanel(data)
            + excessPanel(own || data) + (key === 'contracts' && own ? contractsPanel(own) + trendChart(key, own) : '')
            + sessionsPanel(key, data);
        if (sess) sessEl.innerHTML = sess; else sessEl.remove();
    } else {
        factsEl.remove();
        histEl.remove();
        sessEl.remove();
    }
}

boot();

})();
