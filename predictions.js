// Feed registry, renderers and loader, shared by the home page (every feed, summarised) and
// feed.html (one feed, in full) so the two views cannot disagree about a payload.
// Exposes window.Predictions.
//
// Three states the loader has to keep apart:
//   off-season  -> say when the season starts; never claim "no games today"
//   stale       -> say when it was last published; do NOT show old numbers as current
//   fresh+empty -> "no games scheduled" is a real statement, so make it
//
// Season windows are month/day so they recur every year without maintenance. They are
// approximate on purpose; a payload may override with season_status/next_season_start.

const MS_HOUR = 3600 * 1000;
const MS_DAY = 24 * MS_HOUR;

// The HEALTH vocabulary for a payload's top-level `status`, and the whole of it. Mirrors
// SOURCE_STATUS in .github/scripts/validate_predictions.py minus the two healthy values;
// test_status_vocabulary.py asserts the two stay in agreement. A feed is free to publish
// a DOMAIN state in the same field (some feeds publish a session state there,
// funding: ok/building_history) -- anything not listed here renders as normal content.
const HEALTH_STATUS = {
    stale: 'has gone quiet',
    missing: 'has not run yet',
    error: 'could not be read',
};

const FEEDS = {
    nba: {
        file: 'predictions/nba.json',
        container: 'nba-picks',
        stamp: 'nba-updated',
        cadence: 'daily',
        noun: 'picks',
        listKey: 'games',
        staleAfter: 36 * MS_HOUR,
        season: { startMonth: 10, startDay: 20, endMonth: 6, endDay: 30, startPhrase: 'late October' },
        emptyLabel: 'No games on the schedule today.',
        slate: daySlate,
        verdict: recordVerdict,
        render: renderTeamGames,
    },
    // MLB carries no pred_spread (win probability only) and its slate is published
    // in first-pitch order rather than sorted by confidence -- see the note rendered
    // under it, and predictions/README.md.
    mlb: {
        file: 'predictions/mlb.json',
        container: 'mlb-picks',
        stamp: 'mlb-updated',
        cadence: 'daily',
        noun: 'picks',
        listKey: 'games',
        staleAfter: 36 * MS_HOUR,
        season: { startMonth: 3, startDay: 20, endMonth: 11, endDay: 5, startPhrase: 'late March' },
        emptyLabel: 'No games on the schedule today.',
        slate: daySlate,
        verdict: recordVerdict,
        render: renderMlbGames,
    },
    nfl: {
        file: 'predictions/nfl.json',
        container: 'nfl-picks',
        stamp: 'nfl-updated',
        cadence: 'weekly',
        noun: 'picks',
        listKey: 'games',
        // 36h although the slate turns over weekly: the job publishes daily, and a
        // longer window cannot tell a healthy feed from one that died midweek.
        staleAfter: 36 * MS_HOUR,
        season: { startMonth: 9, startDay: 4, endMonth: 2, endDay: 15, startPhrase: 'early September' },
        emptyLabel: 'No games on the schedule this week.',
        slate: d => {
            if (d.week == null) return '';
            const phase = { preseason: 'Preseason week', postseason: 'Postseason week' };
            const label = phase[d.season_type] || 'Week';
            return `${label} ${d.week}${d.season ? ` -- ${d.season} season` : ''}`;
        },
        verdict: recordVerdict,
        render: renderTeamGames,
    },
    f1: {
        file: 'predictions/f1.json',
        container: 'f1-predictions',
        stamp: 'f1-updated',
        cadence: 'weekly',
        noun: 'predictions',
        listKey: 'predictions',
        // 36h: this publishes daily, including between race weekends.
        staleAfter: 36 * MS_HOUR,
        season: { startMonth: 3, startDay: 1, endMonth: 12, endDay: 10, startPhrase: 'March' },
        // Between race weekends there is nothing to forecast yet: the model's features
        // include the qualifying grid, and qualifying runs the day before the race. That
        // is a real state and distinct from "no race this weekend" -- saying the latter
        // while a named Grand Prix sits days away reads as a broken feed.
        emptyLabel: d => {
            if (d.awaiting === 'qualifying' && d.race_name) {
                const day = d.race_date ? parseIsoDay(d.race_date) : null;
                const when = day && !isNaN(day) ? formatDay(day) : null;
                return `Next up: the ${d.race_name}${d.round ? ` (round ${d.round})` : ''}`
                    + `${when ? `, ${when}` : ''}. The grid is forecast from qualifying, so `
                    + `predictions land once qualifying has run -- not before.`;
            }
            return 'No race scheduled this weekend.';
        },
        render: renderF1,
    },
    // What the news is COVERING, ranked by how many independent outlets carry a topic.
    // Not a sentiment index: VADER mis-scores news language badly, so sentiment appears
    // as a coarse direction and only where the sample supports it. The payload's own
    // caveat says so and the contract refuses a payload that drops it.
    news: {
        file: 'predictions/news.json',
        container: 'news-topics',
        stamp: 'news-updated',
        cadence: 'hourly',
        noun: 'topics',
        listKey: 'topics',
        staleAfter: 12 * MS_HOUR,
        emptyLabel: 'No topic cleared the coverage threshold in this window.',
        slate: d => {
            const bits = [];
            if (d.articles_in_window) {
                bits.push(`${Number(d.articles_in_window).toLocaleString()} articles`);
            }
            if (d.window_hours) bits.push(`last ${d.window_hours}h`);
            if (d.collection_days) bits.push(`${d.collection_days} days collected`);
            return bits.join(' | ');
        },
        render: renderNews,
    },
    // A SNAPSHOT, not a forecast, and the only feed here that predicts nothing. It was
    // built to look for manipulation in Polymarket's 5-minute BTC markets and did not
    // find any; the repo deliberately carries no manipulation field and the verdict is
    // latency arbitrage. The page therefore leads with the traders and the disclaimer,
    // and never uses the word the project retired. No P&L: this measures other people's
    // trading, not ours, so there is nothing of ours to score.
    polymarket_whales: {
        file: 'predictions/polymarket_whales.json',
        container: 'whale-activity',
        stamp: 'whale-updated',
        cadence: 'daily',
        noun: 'traders',
        listKey: 'traders',
        staleAfter: 36 * MS_HOUR,
        emptyLabel: 'No wallet cleared the size threshold in this window.',
        slate: d => {
            const m = d.markets || {};
            const bits = [];
            if (m.resolved) bits.push(`${m.resolved} markets resolved`);
            if (m.late_flip != null && m.resolved) {
                bits.push(`${m.late_flip} flipped late (${(m.late_flip_rate * 100).toFixed(1)}%)`);
            }
            // late_flip is read off Binance; the markets settle on Chainlink.
            const c = d.coverage || {};
            if (c.oracle_checked) {
                bits.push(`Binance disagreed with settlement in ${c.oracle_disagree} of ${c.oracle_checked} windows`);
            }
            if (m.traded_notional) bits.push(`${formatMoney(m.traded_notional)} traded`);
            if (d.window && d.window.hours) bits.push(`last ${d.window.hours}h`);
            return bits.join(' | ');
        },
        render: renderWhales,
    },
    // No `season`, so never off-season. The scan is weekly, hence the 10-day window.
    real_estate: {
        file: 'predictions/real_estate.json',
        container: 'real-estate-deals',
        stamp: 'real-estate-updated',
        cadence: 'weekly',
        noun: 'candidates',
        listKey: 'deals',
        staleAfter: 10 * MS_DAY,
        emptyLabel: 'No listing currently clears the scoring threshold.',
        slate: d => {
            const markets = Array.isArray(d.markets) ? d.markets : [];
            const missing = d.markets_missing || [];
            return (markets.length ? `Scanning ${markets.join(' | ')}` : '')
                + (missing.length ? `${markets.length ? '. ' : ''}Not scanned this week: ${missing.join(' | ')}. `
                    + `${missing.length > 1 ? 'Their' : 'Its'} listings are absent, not unattractive.` : '');
        },
        render: renderDeals,
    },
    // The cross-source board, merged by a local aggregator from what each scanner
    // already published -- so it can be fresh while a source beneath it is not, which
    // is why each section carries its own age. `listKey` is 'sources': the list holds
    // sections, not opportunities.
    opportunities: {
        file: 'predictions/opportunities.json',
        container: 'opportunities-board',
        stamp: 'opportunities-updated',
        cadence: 'daily',
        noun: 'sources',
        listKey: 'sources',
        staleAfter: 3 * MS_DAY,
        emptyLabel: 'No source has reported yet.',
        slate: d => {
            const fresh = Number(d.fresh_sources);
            const total = Array.isArray(d.sources) ? d.sources.length : 0;
            const n = Number(d.total_opportunities);
            if (!total) return '';
            return `${n} across ${fresh}/${total} live sources`;
        },
        render: renderOpportunities,
    },
    // Two independent staleness axes: `staleAfter` covers the weekly re-rank, `warn`
    // covers the age of the universe being ranked.
    magic_formula: {
        file: 'predictions/magicformula.json',
        container: 'magic-formula-ideas',
        stamp: 'magic-formula-updated',
        cadence: 'weekly',
        noun: 'ideas',
        listKey: 'ideas',
        staleAfter: 14 * MS_DAY,
        emptyLabel: 'No name currently clears the screen.',
        slate: d => {
            const n = Array.isArray(d.ideas) ? d.ideas.length : 0;
            const m = Number(d.min_market_cap_m);
            const cap = isFinite(m) && m > 0
                ? ` above ${m >= 1000 ? `$${m / 1000}B` : `$${m}M`} market cap`
                : '';
            return `Top ${n} of ${d.screened} ranked names${cap}`;
        },
        // The universe is pasted in by hand from magicformulainvesting.com, which only
        // re-screens on new quarterly filings, so a fresh `generated_at` says nothing
        // about its age. The warning renders above the rows, not instead of them: a
        // hidden screen and a broken feed look identical to a reader.
        warn: (d, now) => {
            const pulled = parseIsoDay(d.universe_pulled);
            if (isNaN(pulled)) {
                return { cls: 'prediction-warn-hard', text: 'The screen did not report when '
                    + 'its universe was pulled, so the age of these names cannot be '
                    + 'established. Treat the ranking as undated.' };
            }
            const age = now - pulled;
            // The generator dates the next snapshot from the filing calendar (the 25th of
            // Mar/May/Aug/Nov, ~10 days after each 10-K/10-Q deadline). Once it passes, the
            // site's list has new filings behind it that this universe does not.
            const due = parseIsoDay(d.next_snapshot_due);
            if (!isNaN(due) && now >= due) {
                return { cls: 'prediction-warn-hard', text: 'New Magic Formula snapshot due '
                    + `since ${formatDay(due)}: the source has re-screened on new filings, and `
                    + `this universe is from ${formatDay(pulled)}.` };
            }
            if (age > UNIVERSE_STALE) {
                return { cls: 'prediction-warn-hard', text: 'Universe last refreshed '
                    + `${relativeAge(age)} (${formatDay(pulled)}). The source re-screens `
                    + 'quarterly, so these names are ranked off filings that are no longer '
                    + 'current -- the ranking is real, the inputs are behind.' };
            }
            return { cls: 'prediction-warn', text: `Universe refreshed ${relativeAge(age)} `
                + `(${formatDay(pulled)}), within the quarterly re-screen window`
                + (isNaN(due) ? '.' : `; next snapshot due ${formatDay(due)}.`) };
        },
        render: renderIdeas,
    },
    // Only the marketplaces that answer plain HTTP; BizBuySell needs a manual pass, so
    // its rows would decay into dead links. staleAfter matches the generator's own
    // freshness gate, which refuses to write a payload from a stale sweep -- so a fresh
    // `generated_at` implies fresh listings and this feed needs no `warn`.
    business_hunter: {
        file: 'predictions/businesses.json',
        container: 'business-hunter-deals',
        stamp: 'business-hunter-updated',
        cadence: 'daily',
        noun: 'candidates',
        listKey: 'businesses',
        staleAfter: 3 * MS_DAY,
        emptyLabel: 'Nothing currently prices below its fair-value band.',
        slate: d => {
            const names = (Array.isArray(d.sources) ? d.sources : [])
                .map(s => SOURCE_LABEL[s.name] || s.name).join(' | ');
            const shown = Array.isArray(d.businesses) ? d.businesses.length : 0;
            const parts = [`Top ${shown} of ${d.flagged} below band`];
            // The refused count is the honest part: those rows were looked at and
            // deliberately not scored, rather than quietly missing.
            parts.push(`${d.scored} scored, ${d.refused} refused of ${d.screened} screened`);
            return `${parts.join(' -- ')}${names ? ` | ${names}` : ''}`;
        },
        render: renderBusinesses,
    },
    // Deliberately NOT the scanner's top rows, which are whichever altcoin is mid
    // funding spike. Only routes that stayed positive across most of the last day of
    // scans are published, so a short or empty board is the normal state.
    funding: {
        file: 'predictions/funding.json',
        container: 'funding-opportunities',
        stamp: 'funding-updated',
        cadence: 'hourly',
        noun: 'routes',
        listKey: 'opportunities',
        // Funding settles as often as hourly, so a board much older than this is
        // describing a market that has already turned over.
        staleAfter: 6 * MS_HOUR,
        emptyLabel: 'No route held a positive net carry across the last day of scans.',
        slate: d => {
            if (d.status === 'building_history') {
                return `Collecting scan history -- ${d.scans_seen || 0} hourly scans so far. `
                     + 'A route has to stay positive across most of a day before it is published.';
            }
            return `Positive in ${d.min_hits}+ of the last ${d.scans_seen} hourly scans`;
        },
        render: renderFunding,
    },
    // Board sections with a panel of their own. Each reads its section of
    // opportunities.json and uses that section's OWN `as_of` and status, so a scanner
    // that has gone quiet says so instead of hiding behind the freshest one. Sources
    // with a full feed above (magic_formula, real_estate, funding) are not repeated.
    funding_drift: boardSection('funding_drift', 'funding-drift',
        'No market currently shows a drift worth flagging.'),
    contracts: boardSection('contracts', 'contracts',
        'No recurring lane currently clears the evidence bar.'),
    stock_signals: boardSection('stock_signals', 'stock-signals',
        'No name currently carries a live swing signal.'),
    weather_risk: boardSection('weather_risk', 'weather-risk',
        'No city currently scores a severe-weather risk worth flagging.'),
    ad_capital: boardSection('ad_capital', 'ad-capital',
        'The scan ran and nothing cleared the bar.'),
    polymarket_btc: boardSection('polymarket_btc', 'polymarket-btc',
        'The model does not currently out-forecast the market, which is the finding.'),

    // The paper books, each on its own $100k Alpaca paper account.
    swing_book: bookFeed('predictions/swing_book.json', 'swing-book',
        'The book is in cash -- no signal currently clears the entry bar.'),
    mf_book: bookFeed('predictions/mf_book.json', 'mf-book',
        'No tranche has been bought yet.'),
    // Five strategies in one account, two funded at zero on purpose; the roster is
    // published so the blended P&L cannot be read as though everything were live.
    stock_levels: bookFeed('predictions/stock_levels.json', 'stock-levels',
        'The book is flat -- no sleeve is holding.'),
    // Paper A/B experiments. Status is 'collecting' until the sample reaches the size
    // fixed before the first fill.
    pm_btc_paper: paperFeed('predictions/pm_btc_paper.json', 'pm-btc-paper'),
    kalshi_mm_paper: paperFeed('predictions/kalshi_mm_paper.json', 'kalshi-mm-paper'),
    // The crypto paper funds. Before every hourly step each settles the time since the
    // last one from the venues' own history, so hours the machine was asleep are
    // settled rather than skipped.
    crypto_fund_carry: fundFeed('predictions/crypto_fund_carry.json', 'crypto-fund-carry',
        'The fund is flat -- no route currently clears its cost.'),
    crypto_fund_drift: fundFeed('predictions/crypto_fund_drift.json', 'crypto-fund-drift',
        'The fund is flat -- no market currently shows a drift past the entry threshold.'),
};

// A home card's one-line verdict under its headline numbers: the measured result with its
// sample, or '' while the payload has none. Feeds without one show their top row instead.
function recordVerdict(d) {
    const r = d.published_record || d.track_record;
    return r && r.n_games ? `${pct(r.accuracy)} right on ${r.n_games} published picks; `
        + `${r.baseline_label} ${pct(r.baseline_accuracy)}` : '';
}

function bookVerdict(d) {
    const a = (d.attribution || {}).vs_spy, r = (d.risk || {}).realised;
    if (a && a.alpha_t != null) {
        return `Alpha against SPY ${signedPct(a.alpha_annual)} a year, t = ${a.alpha_t} on ${a.n_days} days`
            + (Math.abs(a.alpha_t) < 2 ? ': not distinguishable from zero' : '');
    }
    return r && r.sharpe_ci95
        ? `Realised Sharpe ${r.sharpe} (95% CI ${r.sharpe_ci95[0]} to ${r.sharpe_ci95[1]}) on ${r.days} days` : '';
}

function fundVerdict(d) {
    const e = d.edge_test;
    return e ? `${signedCents(e.net_per_trade)} a trade after fees on ${e.trades} trades: ${e.verdict}` : '';
}

function paperVerdict(d) {
    const arms = d.arms.filter(a => a.role !== 'control'), g = d.grid, n = {};
    if (g) g.effects.forEach(e => { const s = gridState(g, e); n[s] = (n[s] || 0) + 1; });
    return `${arms.length} arms scored over ${(d.daily || []).length} days: ${paperTally(d, arms)}`
        + (g ? `; grid of ${g.cells} cells, ${g.tests} changes: ${Object.keys(TALLY).filter(s => n[s]).map(s => `${n[s]} ${TALLY[s]}`).join(', ')}` : '');
}

function daySlate(d) {
    const day = parseIsoDay(d.date);
    return isNaN(day) ? '' : `${day.toLocaleDateString('en-US',
        { weekday: 'long', month: 'long', day: 'numeric' })} slate`;
}

// Stale after two sessions: a book that has not reported since the day before last is a
// broken job, not a quiet market.
function bookFeed(file, slug, emptyLabel) {
    return {
        file, container: slug, stamp: `${slug}-updated`,
        cadence: 'daily', noun: 'positions', listKey: 'positions',
        staleAfter: 4 * MS_DAY, emptyLabel,
        slate: bookSlate,
        verdict: bookVerdict,
        render: renderBook,
    };
}

function fundFeed(file, slug, emptyLabel) {
    return {
        file, container: `${slug}-rows`, stamp: `${slug}-updated`,
        cadence: 'every 6 hours', noun: 'positions', listKey: 'positions',
        staleAfter: 2 * MS_DAY, emptyLabel,
        slate: fundSlate,
        verdict: fundVerdict,
        render: renderFund,
    };
}

// Exact dollars at any size: formatMoney rounds to $K from $10K up, which at fund size
// turned the headline into "$13K from $13K".
function fundDollars(v) {
    const n = Math.round(Number(v) || 0);
    return (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US');
}

function fundMoney(v) {
    const n = Number(v) || 0;
    return (n >= 0 ? '+' : '-') + fundDollars(Math.abs(n));
}

function fundSlate(d) {
    const bits = [`${fundDollars(d.equity)} from ${fundDollars(d.starting_equity)}`, signedPct(d.return_pct),
                  `${fundMoney(d.realized_pnl)} realized`, `${fundMoney(d.unrealized_pnl)} open`];
    if (d.closed_trades) bits.push(`${d.closed_trades} closed`);
    return bits.join(' | ');
}

function renderFund(data, fold = rows => rows.join('')) {
    const rows = data.positions.map(p => {
        const cls = p.pnl >= 0 ? 'confidence-high' : 'confidence-low';
        const facts = [p.side ? `${p.side} on ${p.legs}` : p.legs,
                       `${fundDollars(p.margin)} margin`, `${fundMoney(p.funding)} funding`];
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams"><span class="pick-team">${esc(p.coin)}</span></div>
                    <div class="nba-meta">${esc(facts.join(' | '))}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">P&amp;L</div>
                    <div class="nba-confidence ${cls}">${esc(fundMoney(p.pnl))}</div>
                </div>
            </div>
        `;
    });
    return fold(rows) + `<div class="prediction-note">Paper fund, simulated fills at the quoted `
        + `prices, ${fundDollars(data.starting_equity)} of paper capital. ${esc(data.settlement.note)} `
        + `Not advice, and nothing here is traded with real money.</div>`;
}

function paperFeed(file, slug) {
    return {
        file, container: `${slug}-rows`, stamp: `${slug}-updated`,
        cadence: 'daily', noun: 'arms', listKey: 'arms',
        staleAfter: 3 * MS_DAY,
        emptyLabel: 'No arm has reported yet.',
        verdict: paperVerdict,
        render: renderPaperAB,
    };
}

// Per-day P&L by arm. With a restatement the days are the restated cumulative series
// differenced, so the chart, the day rows and the cards all sit on one basis.
function paperDays(data) {
    const days = data.daily || [];
    if (!data.restated) return days;
    const cum = Object.fromEntries(data.arms.map(a => [a.name, a.restated.cumulative]));
    return days.map((d, i) => ({ ...d, pnl: Object.fromEntries(Object.keys(d.pnl).filter(n => cum[n] && d.date in cum[n])
        .map(n => [n, cum[n][d.date] - (i ? cum[n][days[i - 1].date] || 0 : 0)])) }));
}

// An arm's standing in its comparison. A better or worse that fails the correction for
// every comparison run at once is not a finding.
function armVerdict(data, a) {
    if (a.role === 'control') return 'control';
    const src = data.restated || data, mc = src.multiple_comparisons;
    const v = (src.comparisons || []).findLast(c => c.treatment === a.name);
    if (!v || v.verdict === 'collecting') return 'collecting';
    return mc && ['better', 'worse'].includes(v.verdict)
        && !mc.survive_bonferroni.includes(`${v.treatment} vs ${v.control}`) ? 'uncorrected' : v.verdict;
}

// A grid effect's standing: nothing until it has units, and a better or worse counts
// only below the bar the grid's tests share.
function gridState(g, e) {
    if (!e.units || e.verdict === 'collecting') return 'collecting';
    return ['better', 'worse'].includes(e.verdict) && !(e.p_value < g.bonferroni_alpha) ? 'uncorrected' : e.verdict;
}

const TALLY = { better: 'better', worse: 'worse', indistinguishable: 'indistinguishable',
                uncorrected: 'not significant after correction', collecting: 'collecting' };

function paperTally(data, arms) {
    const n = {};
    arms.forEach(a => { const v = armVerdict(data, a); n[v] = (n[v] || 0) + 1; });
    return Object.keys(TALLY).filter(v => n[v]).map(v => `${n[v]} ${TALLY[v]}`).join(', ');
}

// Arms scored against the arm they modify rather than only the control (the book-skew and
// microprice variants) fold as one group; one whose comparison survives the correction
// stays open with the control and the original arms.
function variantFold(data) {
    const src = data.restated || data, mc = src.multiple_comparisons;
    const control = data.arms.find(a => a.role === 'control').name;
    const mine = a => (src.comparisons || []).filter(c => c.treatment === a.name);
    const arms = data.arms.filter(a => mine(a).some(c => c.control !== control)
        && !(mc && mine(a).some(c => mc.survive_bonferroni.includes(`${c.treatment} vs ${c.control}`))));
    const scored = arms.filter(a => armVerdict(data, a) !== 'collecting');
    return { names: new Set(arms.map(a => a.name)),
             summary: `${arms.length} arms that modify another arm: ${arms.length - scored.length} collecting, `
                + `${scored.length} with a verdict` + (scored.length ? ` (${paperTally(data, scored)})` : '') };
}

function renderPaperAB(data, fold = rows => rows.join(''), tuck = (summary, html) => html) {
    // The ledger misstates P&L after a partial close; when the producer restates it from
    // the fills' cash flows, the verdicts and per-unit figures are the restated ones.
    const src = data.restated || data;
    const verdicts = {};
    (src.comparisons || []).forEach(c => { verdicts[c.treatment] = c; });
    const mc = src.multiple_comparisons;
    const last = paperDays(data).slice(-1)[0];
    // Arm descriptions end with the phase rule; when every arm carries the same one it is
    // said once above the cards instead of on each.
    const marker = ` Phase ${data.phase}: `;
    const shared = new Set(data.arms.map(a => a.description.split(marker)[1]).filter(Boolean)).size === 1;
    const group = variantFold(data);
    const arms = data.arms.filter(a => !a.ladder), own = arms.filter(a => !group.names.has(a.name));
    const decided = a => armVerdict(data, a) !== 'collecting';
    const card = a => {
        const facts = [`${a.fills} fills`, `${a.size} ${data.unit === 'window' ? 'shares' : 'contracts'}`];
        if (a.pnl_per_size_c != null) facts.push(`${Number(a.pnl_per_size_c).toFixed(2)}c per unit traded`);
        if (a.breakeven_rebate_bps != null && a.breakeven_rebate_bps > 0) {
            facts.push(`breaks even at a ${Number(a.breakeven_rebate_bps).toFixed(0)}bp maker rebate`);
        }
        if (a.passive_exit_share != null) facts.push(`${(a.passive_exit_share * 100).toFixed(0)}% passive exits`);
        const mk = a.markouts_c || {};
        const h = Object.keys(mk).sort((x, y) => x - y)[0];
        if (h != null) facts.push(`${Number(mk[h]).toFixed(2)}c markout at ${h}s`);
        const rs = a.restated, per = rs || a, pnl = per.pnl;
        if (per.pnl_per_unit != null) {
            const ci = per.pnl_per_unit_ci;
            facts.push(`${signedCents(per.pnl_per_unit)}/${data.unit}`
                + (ci ? ` (95% CI ${signedCents(ci[0])} to ${signedCents(ci[1])})` : ''));
        }
        const v = verdicts[a.name], state = armVerdict(data, a), uncorrected = state === 'uncorrected';
        const label = { control: 'Control', collecting: 'Collecting', indistinguishable: 'Indistinguishable from control',
                        uncorrected: 'Not significant after correction' }[state] || `${state} than control`;
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams"><span class="pick-team">${esc(a.name)}</span></div>
                    <div class="nba-meta">${esc(shared ? a.description.split(marker)[0] : a.description)}</div>
                    <div class="nba-meta">${esc(facts.join(' | '))}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">${esc(label)}</div>
                    <div class="nba-confidence ${!backed(a.units, per.pnl_per_unit_ci) ? '' : pnl >= 0 ? 'confidence-high' : 'confidence-low'}">${esc(signedCents(pnl))}</div>
                    ${rs ? `<div class="nba-meta">${esc(`restated | reported ${signedCents(a.pnl)}`)}</div>` : ''}
                    <div class="nba-meta">${esc((uncorrected ? `p = ${v.p_value} alone, ${mc.tests} tests | ` : '') + `${a.units} ${data.unit}s`
                        + (last && last.pnl[a.name] != null ? ` | ${last.date}: ${signedCents(last.pnl[a.name])}` : ''))}</div>
                </div>
            </div>`;
    };
    const prev = (data.previous_phases || []).map(p => `Phase ${p.phase} (${p.started} to ${p.ended}; ${p.change}) `
        + `is archived in ${p.archive}.` + (p.result ? ` ${p.result}` : ''));
    const phase = data.phase ? tuck(`Phase ${data.phase} rule` + (prev.length ? ` and ${prev.length} earlier phases` : ''),
        `<div class="prediction-note">${esc(`Phase ${data.phase} since ${data.started}: ${data.phase_rule || ''}.`)}</div>`
        + prev.map(t => `<div class="prediction-note">${esc(t)}</div>`).join('')) : '';
    const restated = data.restated ? '<div class="prediction-note">P&amp;L and verdicts on this page are restated from the '
        + 'fills\u2019 cash flows, because the ledger reset a position\u2019s cost basis on a partial close and misstated '
        + 'the reported figure. The reported number stays beside each restated one.</div>' : '';
    return restated + phase + (data.restated ? '' : `<div class="prediction-note">${esc(data.headline)}</div>`)
        + fold(own.map(card), own.findLastIndex(decided) + 1)
        + tuck(group.summary, arms.filter(a => group.names.has(a.name)).map(card).join('')) + renderLatencyCurve(data)
        + tuck(`${(data.caveats || []).length} caveats on how the paper fills are scored`,
            `<div class="prediction-note">${esc((data.caveats || []).join(' '))}</div>`);
}

// One row per strategy: the same strategy at each paper order latency, so how much
// speed is worth reads straight across. The right-hand number is the fastest rung's
// PnL minus the slowest's -- the value of being instant rather than where we are.
function renderLatencyCurve(data) {
    const curves = data.latency_curve || [];
    if (!curves.length) return '';
    const unit = data.unit === 'window' ? 'window' : 'day';
    const rows = curves.map(c => {
        const r = c.rungs;
        const facts = r.map(x => `${x.latency_ms}ms ${signedCents(x.pnl)}`
            + (x.markout_c != null ? ` (${Number(x.markout_c).toFixed(2)}c)` : '')
            + (x.breakeven_rebate_bps > 0 ? ` needs ${Number(x.breakeven_rebate_bps).toFixed(0)}bp` : '')).join(' | ');
        const fast = r[0], slow = r[r.length - 1];
        const gain = fast.fills || slow.fills ? fast.pnl - slow.pnl : null;
        return row(`${c.strategy} by latency`, facts, `${fast.latency_ms}ms vs ${slow.latency_ms}ms`,
            gain == null ? '--' : signedCents(gain), '',
            fast.units != null ? `${fast.units} ${unit}s` : '');
    }).join('');
    return `<div class="prediction-note">Latency ladder: each strategy re-run at several paper order `
        + `latencies on the same feed; markout in brackets at ${esc(curves[0].markout_horizon_s)}s; `
        + `"needs" is the maker rebate that would break a losing rung even.`
        + (data.restated ? ' These rungs are the ledger\u2019s reported figures, not restated.' : '') + '</div>' + rows;
}

// One section of the cross-source board, rendered as its own panel. `staleAfter` is
// generous because these scanners run on very different clocks -- the per-section
// status from the aggregator is the real freshness signal and it is rendered directly.
function boardSection(key, slug, emptyLabel) {
    return {
        file: 'predictions/opportunities.json',
        section: key,
        container: `${slug}-rows`,
        stamp: `${slug}-updated`,
        cadence: 'daily',
        noun: 'rows',
        listKey: 'opportunities',
        staleAfter: 7 * MS_DAY,
        emptyLabel,
        render: renderSectionRows,
    };
}

function renderSectionRows(data) {
    const rows = data.opportunities.map(o => `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams">${extLink(o.link, o.title)}</div>
                    <div class="nba-meta">${esc(o.detail || '')}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-confidence confidence-med">${esc(o.metric_display)}</div>
                </div>
            </div>
        `).join('');
    // The caveat travels with the rows: several of these generators exist mainly to
    // warn about their own output.
    return rows + (data.caveat
        ? `<div class="prediction-note">${esc(data.caveat)}</div>` : '');
}

const SOURCE_LABEL = { empireflippers: 'Empire Flippers', flippa: 'Flippa',
                       bizbuysell: 'BizBuySell' };

// A quarter plus a fortnight of slack. The source refreshes its fundamentals when its
// data provider delivers new filings, so a list older than this predates the current
// quarter's numbers entirely.
const UNIVERSE_STALE = 105 * MS_DAY;

const FEED_LABEL = { swing_book: 'Swing book', mf_book: 'Magic Formula book',
                      funding_drift: 'Funding drift scan', contracts: 'Federal lanes scan',
                      stock_signals: 'Swing signals', weather_risk: 'Severe weather scan',
                      ad_capital: 'AD Capital scan', polymarket_btc: 'Polymarket BTC scan',
                      nba: 'NBA', nfl: 'NFL', mlb: 'MLB', f1: 'F1', real_estate: 'Real estate',
                      business_hunter: 'Business acquisitions',
                      magic_formula: 'Magic Formula', funding: 'Funding carry',
                      stock_levels: 'Stock levels book',
                      polymarket_whales: 'Polymarket whale watch',
                      pm_btc_paper: 'Polymarket maker A/B', kalshi_mm_paper: 'Kalshi market-maker A/B',
                      crypto_fund_carry: 'Funding carry fund', crypto_fund_drift: 'Funding drift fund',
                      news: 'News coverage' };

function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

function extLink(url, text) {
    return url
        ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`
        : esc(text);
}

const pct = v => `${(Number(v) * 100).toFixed(1)}%`;
const signedPct = v => (v >= 0 ? '+' : '') + (Number(v) * 100).toFixed(2) + '%';
// Cents matter at paper size: whole-dollar rounding showed +$0.33 as +$0.
// Colour is a claim. A statistic gets it only on 30 or more observations and an interval
// that excludes the value it is compared with; a position's or a day's own P&L is a fact.
const backed = (n, ci, at = 0) => n >= 30 && ci != null && (ci[0] > at || ci[1] < at);

const signedCents = v => (Number(v) >= 0 ? '+' : '-') + '$' + Math.abs(Number(v) || 0).toFixed(2);

function formatStamp(dateStr) {
    const d = new Date(dateStr);
    if (isNaN(d)) return '';
    return d.toLocaleDateString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
        hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
    });
}

function formatKickoff(dateStr) {
    const d = new Date(dateStr);
    if (isNaN(d)) return '';
    return d.toLocaleString('en-US', {
        weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
    });
}

function relativeAge(ms) {
    const days = Math.floor(ms / MS_DAY);
    if (days >= 60) return `${Math.round(days / 30)} months ago`;
    if (days >= 1) return days === 1 ? 'yesterday' : `${days} days ago`;
    const hours = Math.max(1, Math.floor(ms / MS_HOUR));
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
}

// Two traps in Date() that the contract's date fields hit directly:
//   - a bare YYYY-MM-DD is parsed as UTC midnight, so it renders as the PREVIOUS day
//     for every viewer west of Greenwich -- build it as a local date instead;
//   - Date() also happily parses loose prose ("September 2026" -> Sep 1), so a
//     malformed field yields a confident wrong date rather than a detectable one.
// Accept only the ISO forms the payload contract specifies; anything else is invalid.
function parseIsoDay(value) {
    const str = String(value == null ? '' : value);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    return str.includes('T') ? new Date(str) : new Date(NaN);
}

function formatDay(d) {
    return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

const mmdd = (m, d) => m * 100 + d;

function inSeason(win, now) {
    const cur = mmdd(now.getMonth() + 1, now.getDate());
    const start = mmdd(win.startMonth, win.startDay);
    const end = mmdd(win.endMonth, win.endDay);
    // A window that wraps the new year (NBA Oct->Jun) is the union of both ends.
    return start <= end ? (cur >= start && cur <= end) : (cur >= start || cur <= end);
}

function nextSeasonStart(win, now) {
    let d = new Date(now.getFullYear(), win.startMonth - 1, win.startDay);
    if (d <= now) d = new Date(now.getFullYear() + 1, win.startMonth - 1, win.startDay);
    return d;
}

function note(cls, text) {
    return `<p class="prediction-none ${cls}">${esc(text)}</p>`;
}

// The row most lists are built from: a name and its facts on the left, a labelled
// figure on the right. `sub` adds a line under the figure.
function row(name, facts, label, value, cls, sub) {
    return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams"><span class="pick-team">${esc(name)}</span></div>
                    <div class="nba-meta">${esc(facts)}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">${esc(label)}</div>
                    <div class="nba-confidence ${cls}">${esc(value)}</div>${sub == null ? '' : `
                    <div class="nba-meta">${esc(sub)}</div>`}
                </div>
            </div>`;
}

// --- Renderers ---

function renderTeamGames(data) {
    return data.games.map(g => {
        const conf = Number(g.confidence);
        const confClass = conf >= 0.6 ? 'confidence-high' : 'confidence-med';
        const awayCls = g.pick === g.away_team ? 'pick-team' : '';
        const homeCls = g.pick === g.home_team ? 'pick-team' : '';
        const meta = [];
        // Not every feed predicts a margin -- mlb.json has no pred_spread at all,
        // and Number(undefined) would render a confident "Spread: NaN".
        if (g.pred_spread != null) {
            const spread = Number(g.pred_spread);
            meta.push(`Spread: ${spread > 0 ? '+' : ''}${spread}`);
        }
        meta.push(`Home win: ${(Number(g.ml_win_prob) * 100).toFixed(0)}%`);
        if (g.pred_total != null) meta.push(`Total: ${g.pred_total}`);
        if (g._starters) meta.push(g._starters);
        if (g.kickoff) meta.push(formatKickoff(g.kickoff));
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams">
                        <span class="${awayCls}" title="${esc(g.away_team_full || g.away_team)}">${esc(g.away_team)}</span>
                        @
                        <span class="${homeCls}" title="${esc(g.home_team_full || g.home_team)}">${esc(g.home_team)}</span>
                    </div>
                    <div class="nba-meta">${esc(meta.join(' | '))}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">Pick</div>
                    <div class="nba-confidence ${confClass}">${esc(g.pick)} (${(conf * 100).toFixed(0)}%)</div>
                </div>
            </div>
        `;
    }).join('');
}

// MLB reuses the team-game rows and adds the two things that matter for a
// baseball slate: who is starting, and what the model's record actually is.
function renderMlbGames(data) {
    const games = data.games.map(g => {
        const sp = [g.away_starter, g.home_starter].filter(Boolean);
        return sp.length === 2 ? { ...g, _starters: `${sp[0]} vs ${sp[1]}` } : g;
    });
    return renderMlbRecord(data.track_record) + renderTeamGames({ ...data, games });
}

function renderMlbRecord(tr) {
    if (!tr) {
        return `<div class="deal-record">Track record not established for this `
            + `season yet.</div>`;
    }
    const verdict = `${tr.beats_baseline ? 'beats' : 'does NOT beat'} that baseline `
        + `(McNemar p=${esc(String(tr.mcnemar_p_vs_baseline))})`;
    let calib = '';
    // The confident picks are the number that looks good and is not an edge:
    // they are lopsided matchups a book prices at short odds, where break-even
    // is the model's own stated probability -- not the 52.4% of a pick-em game.
    if (tr.high_conf_stated != null && tr.high_conf_realized != null) {
        const gap = Number(tr.high_conf_realized) - Number(tr.high_conf_stated);
        calib = ` Its ${esc(String(tr.high_conf_n))} picks at `
            + `${esc(pct(tr.high_conf_threshold != null ? tr.high_conf_threshold : 0.6))}+ `
            + `stated confidence realized ${esc(pct(tr.high_conf_realized))} against `
            + `${esc(pct(tr.high_conf_stated))} stated -- `
            + `${gap < 0 ? 'overconfident' : 'well calibrated'} by `
            + `${esc((Math.abs(gap) * 100).toFixed(1))} points, so a high number `
            + `there is matchup lopsidedness, not an edge over the price.`;
    }
    return `
        <div class="deal-record">
            <strong>Measured track record, ${esc(String(tr.season))} season:</strong>
            ${esc(pct(tr.accuracy))} over ${esc(String(tr.n_games))} games against
            ${esc(pct(tr.baseline_accuracy))} for ${esc(tr.baseline_label || 'the baseline')},
            so it ${verdict}.${calib}
            Model output, not a betting recommendation.
        </div>
    `;
}

function renderF1(data) {
    const rows = data.predictions.map((p, i) => `
        <div class="f1-pos f1-pos-${i + 1}">P${i + 1}</div>
        <div class="f1-driver f1-pos-${i + 1}">${esc(p.driver)}</div>
        <div class="f1-score f1-pos-${i + 1}">${p.predicted_pos != null ? Number(p.predicted_pos).toFixed(1) : ''}</div>
    `).join('');
    return `
        <div class="f1-race-name">${esc(data.race_name)} ${esc(data.year)} -- Predicted finishing order</div>
        <div class="f1-grid">${rows}</div>
    `;
}

// Sign OUTSIDE the currency symbol. formatMoney(-23) gives "$-23", which reads as a
// typo rather than a loss, and every P&L on this site is signed.
function formatSigned(v) {
    const n = Number(v);
    if (!isFinite(n)) return '';
    return (n < 0 ? '-' : '+') + formatMoney(Math.abs(n));
}
function formatMoney(v) {
    const n = Number(v);
    if (!isFinite(n)) return '';
    // Exact below $10K: "$1K" for a $1,294 book hides the result.
    const a = Math.abs(n), s = n < 0 ? '-' : '';
    if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
    if (a >= 1e4) return `${s}$${Math.round(a / 1e3)}K`;
    return fundDollars(n);
}

function renderBusinesses(data) {
    const guide = `
        <div class="deal-record">
            <strong>How to read this:</strong> the multiple is judged against a
            fair-value band for that listing's <em>earnings definition and size</em>,
            not a flat number -- SDE is EBITDA plus owner comp, so the same business
            prices at a higher multiple of one than the other. Bands come from IBBA
            Market Pulse and BizBuySell closed medians; online businesses get their own
            flat band. Financials are self-reported. "Vetted" means the marketplace
            screened the P&amp;L, <em>not</em> that anyone audited it. A cheap multiple
            is usually owner wages dressed as profit. The discount is taken on
            trend-adjusted profit. Where the listing's monthly profit is known, that is
            the lower of the trailing twelve months and the last six months annualised.
            Where only a year-on-year trend is published, it is the two-year average
            after growth, one more year of the same fall after a decline. So this is screening output for
            diligence -- not advice, and not a buy signal.
        </div>
    `;
    const rows = data.businesses.map(b => {
        // The score prices the trend-adjusted multiple, so the headline discount does too.
        const adj = Number(b.trend_multiple ?? b.multiple);
        const disc = 1 - adj / Number(b.fair_value);
        const discClass = disc >= 0.5 ? 'confidence-high' : 'confidence-med';
        const facts = [SOURCE_LABEL[b.source] || b.source];
        if (b.vetted) facts.push('vetted P&L');
        if (b.state && b.state !== 'ONLINE') {
            facts.push([b.city, b.state].filter(Boolean).join(', '));
        } else {
            facts.push('online');
        }
        (Array.isArray(b.traits) ? b.traits : [])
            .filter(t => t !== 'online').forEach(t => facts.push(t));
        if (b.operated) facts.push(b.operated === 'owner' ? 'owner-operated' : 'manager-run');
        const r = b.dscr_by_rate || {};
        if (b.dscr != null) facts.push(`DSCR ${Number(b.dscr).toFixed(2)}x` + (r.minus_1pt == null || r.plus_1pt == null ? ''
            : ` (${r.plus_1pt.toFixed(2)}x to ${r.minus_1pt.toFixed(2)}x at a rate 1 point higher or lower)`));
        const title = extLink(b.url, b.title);
        const t = b.profit_trend;
        // The six-month rule can move the multiple of a listing with no year-on-year trend.
        const earnings = [(t == null ? 'year-on-year trend not published'
            : `profit ${t < 0 ? 'down' : 'up'} ${Math.abs(t * 100).toFixed(0)}% on the year before`)
              + (b.trend_multiple == null ? '' : ` -- ${adj.toFixed(2)}x on trend-adjusted profit`)];
        if (b.margin != null) earnings.push(`${(b.margin * 100).toFixed(0)}% margin`);
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams deal-address">${title}</div>
                    <div class="nba-meta">${esc(facts.join(' | '))}</div>
                    <div class="nba-meta deal-prices">
                        ${esc(formatMoney(b.asking_price))} asking on
                        ${esc(formatMoney(b.cash_flow))} 12-month ${esc(b.cash_flow_type)}
                        -- ${esc(Number(b.multiple).toFixed(2))}x vs
                        ${esc(Number(b.fair_value).toFixed(2))}x band
                    </div>
                    <div class="nba-meta">${esc(earnings.join(' | '))}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">Below band</div>
                    <div class="nba-confidence ${discClass}">${(disc * 100).toFixed(0)}%</div>
                    <div class="nba-pick-label">score ${esc(Number(b.score).toFixed(0))}</div>
                </div>
            </div>
        `;
    }).join('');
    const f = data.financing;
    return guide + rows + (f ? `<div class="prediction-note">${esc(`DSCR is self-reported cash flow over debt service, `
        + `assuming ${((1 - f.equity_share) * 100).toFixed(0)}% of the asking price borrowed at ${(f.rate * 100).toFixed(1)}% `
        + `over ${f.years} years; a manager-run listing first pays a ${formatMoney(f.manager_salary)} manager. `
        + `Lenders typically want ${f.min_dscr}x or more.`)}</div>` : '');
}

// Rendered above the list: the picks are not published without their measured record.
function renderTrackRecord(tr) {
    if (!tr) {
        return `<div class="deal-record">Track record not established yet -- `
            + `fewer than 30 flagged listings have resolved.</div>`;
    }
    return `
        <div class="deal-record">
            <strong>Measured track record:</strong>
            ${esc(String(tr.resolved))} flagged listings have since sold.
            Mean acquisition discount to comparable value ${esc(pct(tr.mean_edge))};
            ${esc(pct(tr.share_below_comp_value))} sold below it.
            Score-to-outcome rank correlation
            ${esc(Number(tr.spearman).toFixed(3))}
            (95% CI ${esc(Number(tr.ci_low).toFixed(3))} to ${esc(Number(tr.ci_high).toFixed(3))}),
            so the ranking carries real but modest information --
            about ${esc((Number(tr.spearman) ** 2 * 100).toFixed(0))}% of rank variance.
            Screening output, not advice.
        </div>
    `;
}

// Rent from comparable rentals underwritten at the feed's stated loan terms. Each cost
// carries its source so an assumed tax or HOA figure is not read as the listing's.
function rentalLine(r) {
    const p1 = v => `${(v * 100).toFixed(1)}%`;
    const cost = (name, v, source) => `${name} ${fundDollars(v)} a year` + (source ? ` (${source})` : '');
    return [`Rent ${fundDollars(r.monthly_rent)} a month from ${r.rent_comps} rental comps`,
        `cap rate ${p1(r.cap_rate)}`, `cash-on-cash ${p1(r.cash_on_cash)}`, `DSCR ${r.dscr}x`,
        cost('taxes', r.tax_annual, r.tax_source), cost('HOA', r.hoa_annual, r.hoa_source),
        ...(r.rent_sensitivity || []).map(s => `rent ${signedPct(s.rent_change)}: cash-on-cash ${p1(s.cash_on_cash)}, DSCR ${s.dscr}x`),
    ].join(' | ');
}

function renderDeals(data, full) {
    // The payload's own method says whether flip returns are net; one published before
    // the producer charged costs must not be labelled as if it had.
    const costs = ((data.method || {}).assumed || []).some(s => /^flip\.roi.* net of /.test(s))
        ? 'all-cash, net of 2% buying costs, 6% selling costs and six months\u2019 carry'
        : 'before closing, holding and selling costs';
    const rows = data.deals.map(d => {
        const disc = Number(d.discount_vs_comps);
        const discClass = disc >= 0.3 ? 'confidence-high' : 'confidence-med';
        const facts = [];
        if (d.beds != null && d.baths != null) facts.push(`${d.beds}bd/${d.baths}ba`);
        if (d.sqft != null) facts.push(`${Number(d.sqft).toLocaleString()} sqft`);
        if (d.year_built != null) facts.push(`built ${d.year_built}`);
        if (d.property_type) facts.push(String(d.property_type).replace(/_/g, ' ').toLowerCase());
        // Why it is cheap belongs next to how cheap it is: a big discount on a
        // full-gut candidate is not a big discount on move-in-ready.
        if (d.reno_scope) {
            facts.push(`${d.reno_scope} reno${d.reno_mid != null ? ` ~${formatMoney(d.reno_mid)}` : ''}`);
        }
        const addr = `${d.address}, ${d.city}, ${d.state} ${d.zip_code || ''}`.trim();
        const title = extLink(d.url, addr);
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams deal-address">${title}</div>
                    <div class="nba-meta">${esc(facts.join(' | '))}</div>
                    <div class="nba-meta deal-prices">
                        Listed ${esc(formatMoney(d.list_price))}
                        vs ${esc(formatMoney(d.comp_implied_value))} comparable value
                    </div>${full && d.flip ? `
                    <div class="nba-meta">${esc(`${d.comps} comparable sales put it at ${formatMoney(d.value_low)} to `
                        + `${formatMoney(d.value_high)} | flip return ${signedPct(d.flip.roi)} reselling at `
                        + `${formatMoney(d.flip.arv_target)} after a mid-estimate renovation, `
                        + `${signedPct(d.flip.roi_downside)} at ${formatMoney(d.flip.arv_conservative)} after `
                        + `${formatMoney(d.flip.reno_high)} of work | ${costs}`)}</div>` : ''}${full && d.rental ? `
                    <div class="nba-meta">${esc(rentalLine(d.rental))}</div>` : ''}
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">Below comps</div>
                    <div class="nba-confidence ${discClass}">${(disc * 100).toFixed(0)}%</div>
                    <div class="nba-pick-label">score ${esc(Number(d.score).toFixed(0))}</div>
                </div>
            </div>
        `;
    }).join('');
    return renderTrackRecord(data.track_record) + rows;
}

// The only NESTED feed: each entry is a per-source section with its own freshness and
// its own caveat, rendered as part of the section rather than in a footnote.
function renderOpportunities(data) {
    const sections = Array.isArray(data.sources) ? data.sources : [];
    const quiet = { stale: 'went quiet', missing: 'has not run yet', error: 'could not be read' };

    const blocks = sections.map(s => {
        const items = Array.isArray(s.opportunities) ? s.opportunities : [];
        const age = s.age_hours != null ? `${Number(s.age_hours).toFixed(0)}h ago` : '';
        let body;
        if (items.length) {
            body = items.map(o => {
                const link = extLink(o.link, o.title);
                return `
                    <div class="nba-game">
                        <div class="nba-matchup">
                            <div class="nba-teams">${link}</div>
                            <div class="nba-meta">${esc(o.detail || '')}</div>
                        </div>
                        <div class="nba-pick">
                            <div class="nba-confidence confidence-med">${esc(o.metric_display)}</div>
                        </div>
                    </div>
                `;
            }).join('');
        } else {
            // Distinguish "scanned, found nothing" from "did not scan". They look the
            // same on a page that only shows an empty list, and they mean opposite things.
            const why = quiet[s.status] || 'found nothing that cleared the bar';
            body = `<p class="prediction-none">${esc(s.note || `This source ${why}.`)}</p>`;
        }
        return `
            <div class="opportunity-source">
                <div class="nba-meta opportunity-source-head">
                    <strong>${esc(s.label)}</strong>${age ? ` -- scanned ${esc(age)}` : ''}
                </div>
                ${body}
                <div class="prediction-note">${esc(s.caveat)}</div>
            </div>
        `;
    }).join('');

    return blocks + `<div class="prediction-note">${esc(data.methodology || '')}</div>`;
}

function renderIdeas(data) {
    return data.ideas.map(d => {
        const ey = Number(d.earnings_yield);
        const roc = Number(d.return_on_capital);
        // Earnings yield is the "how cheap" half of the formula, so it carries the
        // emphasis; 10% is roughly the line between cheap and merely reasonable.
        const eyClass = ey >= 0.10 ? 'confidence-high' : 'confidence-med';
        const facts = [];
        if (d.sector) facts.push(String(d.sector));
        if (d.market_cap != null) facts.push(`${formatMoney(d.market_cap)} mkt cap`);
        facts.push(`ROC ${(roc * 100).toFixed(0)}%`);
        if (d.ebit_basis) facts.push(`${d.ebit_basis} EBIT`);
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams"><span class="pick-team">${esc(d.ticker)}</span>
                        <span class="idea-name">${esc(d.name)}</span></div>
                    <div class="nba-meta">${esc(facts.join(' | '))}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">Earnings yield</div>
                    <div class="nba-confidence ${eyClass}">${(ey * 100).toFixed(1)}%</div>
                    <div class="nba-pick-label">rank ${esc(d.rank)}</div>
                </div>
            </div>
        `;
    }).join('');
}

function bookSlate(d) {
    const bits = [`${formatMoney(d.equity)} from ${formatMoney(d.starting_equity)}`];
    if (d.return_pct != null) bits.push(signedPct(d.return_pct));
    if (d.benchmark_return_pct != null) {
        bits.push(`SPY ${signedPct(d.benchmark_return_pct)}`);
    }
    if (d.excess_return_pct != null) bits.push(`${signedPct(d.excess_return_pct)} excess`);
    if (d.ex_downtime) bits.push(`${signedPct(d.ex_downtime.return_pct)} ex-downtime`);
    return bits.join(' | ');
}

// Topics ranked by BREADTH of coverage, not by volume and not by sentiment. A story
// carried by forty outlets is a story; the same count from one outlet's feed is not.
const NEWS_TONE = { positive: 'confidence-high', negative: 'confidence-low' };

function renderNews(data) {
    const rows = data.topics.map(t => {
        const facts = [`${t.sources} outlets`, `${t.articles} articles`];
        if (t.surge != null) {
            // 1.0 is this topic's own recent norm, so the interesting part is the gap.
            const pct = (Number(t.surge) - 1) * 100;
            facts.push(`${pct >= 0 ? '+' : ''}${pct.toFixed(0)}% vs its own norm`);
        }
        const head = t.headline
            ? `<div class="nba-meta">${t.headline_url
                ? `<a href="${esc(t.headline_url)}" target="_blank" rel="noopener">${esc(t.headline)}</a>`
                : esc(t.headline)}${t.headline_source ? ` &mdash; ${esc(t.headline_source)}` : ''}</div>`
            : '';
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams"><span class="pick-team">${esc(t.term)}</span></div>
                    <div class="nba-meta">${esc(facts.join(' | '))}</div>
                    ${head}
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">Tone</div>
                    <div class="nba-confidence ${NEWS_TONE[t.sentiment_direction] || ''}">${
                        esc(t.sentiment_direction)}</div>
                </div>
            </div>`;
    }).join('');
    // Printed from the payload rather than copied, so the page cannot drift from what
    // the tracker actually claims about its own sentiment scoring.
    return rows + `<div class="prediction-note">${esc(data.caveat || '')}</div>`;
}

// Null is a real state -- nothing decided yet -- and must not render as "0%".
function pctOf(rate) {
    return rate == null ? '' : ` (${Math.round(Number(rate) * 100)}%)`;
}

const WHALE_EDGE_LABEL = {
    'late-window': 'edge in the final seconds',
    'late-window-small': 'edge in the final seconds, on a trivial share of its stake',
    broad: 'profitable across the whole window',
    'unprofitable-overall': 'loses money across its full record',
    'insufficient-history': 'too little history to grade',
};
// Wallets ranked by what they made in the window. `edge` is the audit verdict on the
// wallet's OWN full order flow, and "insufficient-history" is the common and honest
// answer -- a wallet seen for a day cannot be graded, and saying so beats a number.
function renderWhales(data, fold = rows => rows.join('')) {
    const rows = data.traders.map(t => {
        const roi = Number(t.net_roi);
        const facts = [`${Number(t.trades).toLocaleString()} trades`];
        if (t.markets_graded) facts.push(`${t.markets_graded} markets graded`);
        // Both rates, always labelled. The window is what put the wallet on the list;
        // the career is what the edge verdict is drawn from. An unlabelled "58W/47L"
        // next to a day's P&L reads as the day's record, which it is not.
        if (t.window_wins != null) facts.push(`window ${t.window_wins}W/${t.window_losses}L${pctOf(t.window_win_rate)}`);
        if (t.wins != null) facts.push(`career ${t.wins}W/${t.losses}L${pctOf(t.win_rate)}`);
        if (t.median_secs_before_close != null) {
            facts.push(`trades ${t.median_secs_before_close}s before close (median)`);
        }
        facts.push(WHALE_EDGE_LABEL[t.edge] || t.edge);
        return row(t.wallet, facts.join(' | '), 'Window',
            (t.window_pnl >= 0 ? '+' : '-') + formatMoney(Math.abs(t.window_pnl || 0)),
            t.window_pnl >= 0 ? 'confidence-high' : 'confidence-low',
            `${(Number(t.win_rate) * 100).toFixed(1)}% wins, `
                + `${roi >= 0 ? '+' : ''}${(roi * 100).toFixed(1)}% ROI`);
    });
    // The disclaimer is rendered from the payload, not written here, so the page cannot
    // drift from the finding it is reporting.
    return fold(rows) + `<div class="prediction-note">${esc(data.disclaimer || '')}</div>`;
}
// Every book renders identically -- they differ in strategy, not in shape.
function renderBook(data, fold = rows => rows.join('')) {
    const rows = data.positions.map(p => {
        const cls = p.return_pct >= 0 ? 'confidence-high' : 'confidence-low';
        const facts = [`${p.qty} sh at ${formatMoney(p.avg_entry)}`,
                       `now ${formatMoney(p.price)}`,
                       `${formatMoney(p.market_value)} position`];
        if (p.dividends) facts.push(`${formatMoney(p.dividends)} dividends`);
        if (p.days_held != null) facts.push(`${p.days_held}d held`);
        if (p.sell_due) facts.push('SELL DUE');
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams"><span class="pick-team">${esc(p.ticker)}</span></div>
                    <div class="nba-meta">${esc(facts.join(' | '))}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">Position</div>
                    <div class="nba-confidence ${cls}">${esc(signedPct(p.return_pct))}</div>
                    <div class="nba-meta">${esc(formatSigned(p.pnl))}</div>
                </div>
            </div>
        `;
    });
    return fold(rows) + `<div class="prediction-note">Paper account, simulated fills. Alpaca `
        + `paper does not model queue position or partial fills, so this is a large `
        + `improvement on a backtest and it is still not what a real book would have `
        + `done. Not advice, and nothing here is traded with real money.</div>`;
}

function renderFunding(data) {
    return data.opportunities.map(o => {
        // Lead with the per-hold return, not the annualised one. A funding carry is
        // held for hours, so "+0.038% over an 8h hold" is what actually happens and
        // "~42% APR" is the extrapolation from it. Showing the extrapolation first
        // is how a board of four-figure percentages stops reading as a claim.
        const hold = `${o.min_hold_h}h`;
        const legs = o.long_instrument === 'spot'
            ? `long ${o.long_venue} spot, short ${o.short_venue} perp`
            : `long ${o.long_venue}, short ${o.short_venue}`;
        const meta = [legs];
        if (o.cost_bps != null) meta.push(`round trip ${Number(o.cost_bps).toFixed(0)}bp`);
        const rate = Number(o.net_at_hold);
        const apr = Number(o.net_apr);
        // Persistence is the reason the row is on the page at all, so show it.
        const hitRate = o.scans ? o.hits / o.scans : 0;
        const confClass = hitRate >= 0.9 ? 'confidence-high' : 'confidence-med';
        return `
            <div class="nba-game">
                <div class="nba-matchup">
                    <div class="nba-teams">${esc(o.base)}</div>
                    <div class="nba-meta">${esc(meta.join(' | '))}</div>
                </div>
                <div class="nba-pick">
                    <div class="nba-pick-label">Net per ${esc(hold)} hold</div>
                    <div class="nba-confidence ${confClass}">${rate >= 0 ? '+' : ''}${rate.toFixed(3)}%</div>
                    <div class="nba-meta">~${apr.toFixed(0)}% APR | ${esc(o.hits)}/${esc(o.scans)} scans</div>
                </div>
            </div>
        `;
    }).join('');
}

// --- Loader ---

// One fetch per file per page load, shared by the cards and the live board. Resolves to
// null for a 404 (never published) and rejects for anything else (could not be read).
const _json = {};
function getJson(file) {
    return _json[file] || (_json[file] = fetch(file, { cache: 'no-cache' }).then(r => {
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
    }));
}

// opts.container / opts.stamp -- render into different element ids (feed.html)
// opts.full                   -- every row, through the feed's fuller renderer if it has one
// Returns the payload it rendered, or null.
async function loadFeed(key, opts = {}) {
    const cfg = FEEDS[key];
    const container = document.getElementById(opts.container || cfg.container);
    const stampEl = document.getElementById(opts.stamp || cfg.stamp);
    if (!container || !stampEl) return null;

    const label = FEED_LABEL[key];
    const now = new Date();

    // A 404 and a failed fetch are different facts: a feed whose file does not exist
    // has never published, and saying it "may be down" invents an outage.
    let data = null, missing = false;
    try {
        data = await getJson(cfg.file);
        missing = data === null;
    } catch (e) {
        data = null;
    }

    // A section feed carries the whole board; unwrap to this panel's source and adopt
    // that section's OWN as_of. The board's generated_at is fresh whenever the
    // aggregator last ran, however long ago the scanner beneath it stopped.
    if (data && cfg.section) {
        const sec = (data.sources || []).find(x => x && x.source === cfg.section);
        data = sec ? { ...sec, generated_at: sec.as_of || data.generated_at } : null;
        missing = !data;
    }

    // A payload may override the built-in (approximate) season window. A feed with no
    // window at all is never off-season.
    const status = data && data.season_status;
    const off = status ? status !== 'in_season' : (cfg.season && !inSeason(cfg.season, now));

    if (off) {
        // An unparseable next_season_start falls back to the computed window.
        const override = data && data.next_season_start ? parseIsoDay(data.next_season_start) : null;
        const when = override && !isNaN(override)
            ? formatDay(override)
            : `${cfg.season.startPhrase} ${nextSeasonStart(cfg.season, now).getFullYear()}`;
        stampEl.textContent = 'Off-season';
        container.innerHTML = note('prediction-offseason',
            `${label} is between seasons. ${cfg.cadence === 'daily' ? 'Daily' : 'Weekly'} ${cfg.noun} resume when the season starts, ${when}.`);
        return data;
    }

    if (!data) {
        stampEl.textContent = missing ? 'Not published yet' : 'Unavailable';
        container.innerHTML = missing
            ? note('prediction-pending', `The ${label} has not published to this page yet.`)
            : note('prediction-error', `Could not load the ${label} model output. The feed may be down.`);
        return null;
    }

    if (!data.generated_at) {
        stampEl.textContent = 'Not published yet';
        container.innerHTML = note('prediction-pending',
            `The ${label} model has not published to this page yet.`);
        return data;
    }

    const generated = new Date(data.generated_at);
    if (isNaN(generated)) {
        stampEl.textContent = 'Unavailable';
        container.innerHTML = note('prediction-error', `The ${label} payload has an unreadable timestamp.`);
        return data;
    }

    const age = now - generated;
    stampEl.textContent = `Updated: ${formatStamp(data.generated_at)}`;

    // The home page asserts "this is current", so it never renders a stale run. A detail
    // page is that model's own record: it keeps the last run under an archive banner,
    // up to twelve times the staleness window.
    let archived = null;
    if (age > cfg.staleAfter) {
        stampEl.textContent = `Last published ${relativeAge(age)}`;
        if (!opts.full || age > cfg.staleAfter * 12) {
            container.innerHTML = note('prediction-stale',
                `${label} ${cfg.noun} are out of date -- last published ${relativeAge(age)} `
                + `(${formatStamp(data.generated_at)}). Showing nothing rather than a stale slate.`
                + (opts.full ? '' : ' The full run is kept on this feed’s own page.'));
            return data;
        }
        archived = `This is the LAST PUBLISHED run, from ${formatStamp(data.generated_at)} `
            + `(${relativeAge(age)}) -- kept here as the record of what was forecast. It is `
            + `not current, and it is not on the home page for that reason.`;
    }

    // The aggregator already decided a section's status and publishes no items past its
    // own budget; surface its words. Match ONLY the health vocabulary: `status` is not
    // reserved, and a domain state read as a health failure hides a healthy feed.
    const unhealthy = HEALTH_STATUS[data.status];
    if (unhealthy) {
        stampEl.textContent = data.status === 'missing'
            ? 'Not published yet' : `Last scan ${relativeAge(age)}`;
        container.innerHTML = note('prediction-stale',
            data.note || `This scanner ${unhealthy}.`)
            + (data.caveat ? `<div class="prediction-note">${esc(data.caveat)}</div>` : '');
        return data;
    }

    // Banners sit ABOVE the content rather than replacing it: a suppressed feed and one
    // that failed to load look identical to a reader.
    const warned = cfg.warn ? cfg.warn(data, now) : null;
    const banner = (archived ? `<p class="prediction-banner prediction-archived">${esc(archived)}</p>` : '')
        + (warned ? `<p class="prediction-banner ${warned.cls}">${esc(warned.text)}</p>` : '');

    const items = data[cfg.listKey];
    if (!Array.isArray(items) || items.length === 0) {
        // A feed may compute its empty message from the payload: WHY there is nothing
        // to show is the useful statement.
        const empty = typeof cfg.emptyLabel === 'function' ? cfg.emptyLabel(data) : cfg.emptyLabel;
        container.innerHTML = banner + note('', empty);
        return data;
    }

    const slate = cfg.slate ? cfg.slate(data) : '';
    const render = (opts.full && cfg.renderFull) ? cfg.renderFull : cfg.render;
    const head = banner + (slate ? `<div class="prediction-slate">${esc(slate)}</div>` : '');
    if (opts.full) {
        container.innerHTML = head + render(data);
        return data;
    }
    // The home page is a summary: headline numbers, the verdict (or the top row where a
    // feed has none) and a link; every list, table and chart is on the feed's own page.
    const verdict = cfg.verdict && cfg.verdict(data);
    container.innerHTML = head
        + (window.UI && Array.isArray(data.equity_curve) ? window.UI.spark(data.equity_curve.map(p => p.equity), 400, 44) : '')
        + (verdict ? `<div class="prediction-verdict">${esc(verdict)}</div>`
            : cfg.verdict ? '' : render({ ...data, [cfg.listKey]: items.slice(0, 1) }))
        + `<a class="prediction-more" href="feed.html?feed=${esc(key)}">`
        + `${items.length} ${items.length === 1 ? cfg.noun.replace(/s$/, '') : cfg.noun} -- full output &rarr;</a>`;
    return data;
}

window.Predictions = {
    FEEDS,
    LABEL: FEED_LABEL,
    load: loadFeed, getJson,
    esc, note, row, pct, signedPct, signedCents, paperDays, variantFold, gridState, backed,
    formatStamp, formatDay, formatMoney, formatSigned, formatKickoff, fundDollars, fundMoney,
    relativeAge, parseIsoDay,
};
