// Render every feed the way a browser would, and fail if a payload comes out blank.
//
//     node tools/render_check.mjs
//
// This exists because the site has shipped two failures that only a render can see, and
// neither showed up in the payload contract tests:
//
//   - a top-level `const esc` in feed.js collided with predictions.js and took the whole
//     page down with a SyntaxError -- every feed blank, nothing in any log;
//   - the renderer read options_levels' session state ("in_position") as a health
//     failure and replaced a book holding five live positions with "This scanner is not
//     reporting", while the payload it was handed was complete and valid.
//
// Both are invisible to validate_predictions.py, which checks what is PUBLISHED. This
// checks what is SHOWN. It runs the real files against the real payloads with a DOM
// stubbed only as far as the renderers actually reach, so there is no second copy of
// any rendering logic here to drift.
import fs from 'fs';
import path from 'path';

const REPO = path.dirname(new URL('.', import.meta.url).pathname.replace(/\/$/, ''));
const read = f => fs.readFileSync(path.join(REPO, f), 'utf8');

// Anything the renderers touch, and nothing else. A missing id must not throw: the page
// legitimately removes panels, and a stub that threw would fail those on purpose.
const mkEl = () => ({
    textContent: '', innerHTML: '', className: '',
    classList: { add() {}, remove() {}, toggle() {} },
    remove() { this.removed = true; }, removed: false,
    addEventListener() {}, setAttribute() {}, appendChild() {},
});

function freshDom(search, patch) {
    const els = {};
    globalThis.document = {
        getElementById: id => (els[id] ||= mkEl()),
        // A stub, not null: feed.js binds the nav toggle unconditionally at boot, so a
        // null here throws before a single feed renders and the harness tests nothing.
        querySelectorAll: () => [], querySelector: () => mkEl(),
        addEventListener() {},
    };
    globalThis.window = globalThis;
    globalThis.location = { search };
    globalThis.fetch = async p => {
        const file = path.join(REPO, p);
        if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => ({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...patch }) };
    };
    return els;
}

// The words the renderer uses when it decides a feed is not worth showing. Seeing one in
// output built from a payload that IS current is the bug this file is here to catch.
const SUPPRESSED = /is not reporting|has gone quiet|could not be read|has not run yet/;

const text = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// A fold: the <details> whose summary matches, the rows inside it and the HTML before it.
function fold(html, summary) {
    const m = (html || '').match(new RegExp(`([\\s\\S]*?)<details class="chart-table"><summary>(${summary})</summary>([\\s\\S]*?)</details>`));
    return m ? { before: m[1], summary: m[2], n: parseInt(m[2], 10), rows: (m[3].match(/class="nba-game"/g) || []).length, inside: text(m[3]) }
             : { before: '', inside: '' };
}
const cards = h => (h.match(/class="nba-game"/g) || []).length;
const unfolded = h => text(h.replace(/<details[\s\S]*?<\/details>/g, ''));

let failures = 0;
function check(name, ok, detail) {
    console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? '  -- ' + detail : ''}`);
    if (!ok) failures++;
}

const predictionsSrc = read('predictions.js');
const feedSrc = read('feed.js');
const uiSrc = read('ui.js');

// --- Home page: every feed, compact ---------------------------------------------
{
    const els = freshDom('');
    (0, eval)(predictionsSrc);
    for (const key of Object.keys(window.Predictions.FEEDS)) {
        const cfg = window.Predictions.FEEDS[key];
        if (!fs.existsSync(path.join(REPO, cfg.file))) continue;
        await window.Predictions.load(key, {});
        const body = els[cfg.container].innerHTML;
        check(`home ${key}`, body.length > 0 && !SUPPRESSED.test(body),
              body.length === 0 ? 'rendered nothing' : text(body).slice(0, 80));
        if (key === 'business_hunter') {
            check(`home ${key} debt cover`, /(owner-operated|manager-run) \| DSCR [\d.]+x .*DSCR is self-reported cash flow over debt service, assuming \d+% .* over \d+ years/.test(text(body)), 'DSCR and operator');
        }
    }
}

// --- Detail page: every feed, in full, through feed.js's own boot ----------------
for (const key of ['stock_levels', 'swing_book', 'mf_book', 'funding', 'nfl', 'nba',
                   'mlb', 'f1', 'real_estate', 'magic_formula', 'polymarket_whales', 'news', 'opportunities', 'contracts',
                   'pm_btc_paper', 'kalshi_mm_paper', 'crypto_fund_carry', 'crypto_fund_drift']) {
    const els = freshDom(`?feed=${key}`);
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const body = els['feed-content'].innerHTML;
    if (els['feed-content'].removed || !body) { check(`feed ${key}`, false, 'no content'); continue; }
    check(`feed ${key}`, !SUPPRESSED.test(body), text(body).slice(0, 70));

    const live = JSON.parse(read(window.Predictions.FEEDS[key].file));
    // Reference detail folds behind a <details>; the result stays open and the folded rows stay in the DOM.
    const sessions = els['feed-sessions'].innerHTML;
    const about = fold(els['feed-project'].innerHTML, '[^<]+');
    check(`feed ${key} method folded`, /What it predicts/.test(about.before) && about.summary
          && about.summary.split(' | ').every(h => about.inside.includes(h)), about.summary);
    if (key === 'nba' || key === 'nfl') {
        // A slate of ten or fewer has nothing to fold.
        const games = fold(body, '\\d+ more games'), n = live.games.length;
        check(`feed ${key} games folded`, n <= 10 ? cards(body) >= n && !games.n : cards(games.before) === 10 && games.rows === games.n,
              `${n} games, ${games.rows} folded`);
        const cal = fold(sessions, '\\d+ calibration buckets');
        check(`feed ${key} calibration folded`, cal.rows === cal.n && /Picks rated/.test(cal.inside)
              && /class="ichart/.test(cal.before) && (key === 'nfl' || /Against the bookmaker \d+ priced picks/.test(unfolded(sessions))), `${cal.rows} buckets folded`);
    }
    if (key === 'mlb') {
        const cal = fold(sessions, '\\d+ calibration buckets'), cells = fold(sessions, '\\d+ cells by edge, side and price');
        check(`feed ${key} record folded`, cal.rows === live.published_record.calibration.length && /Picks rated/.test(cal.inside)
              && cells.rows === cells.n && /Edge .*Side .*Price /.test(cells.inside)
              && /Log loss \d+ priced games .*not corrected for multiple comparisons/.test(unfolded(sessions)), `${cal.rows} buckets and ${cells.rows} cells folded`);
    }
    if (key === 'nba') {
        const rel = fold(sessions, '\\d+ reliability buckets');
        check(`feed ${key} reliability folded`, rel.rows === rel.n && /Home win rated/.test(rel.inside)
              && /Expected calibration error \d+ games \| model [\d.]+% against a noise floor/.test(unfolded(sessions))
              && /not significant after correction/.test(unfolded(sessions)), `${rel.rows} buckets folded`);
    }
    if (key === 'nfl') {
        const age = fold(sessions, '\\d+ cuts by age of the closing quote');
        check(`feed ${key} close age folded`, age.rows === age.n && /Quote within/.test(age.inside)
              && /Log loss \d+ priced games .*Age of the &quot;closing&quot; quote/.test(unfolded(sessions)), `${age.rows} cuts folded`);
    }
    if (key === 'polymarket_whales') {
        const cuts = fold(sessions.split('Copying the calls')[1], '\\d+ more cuts');
        check(`feed ${key} copy cuts folded`, cards(cuts.before) === 10 && cuts.rows === cuts.n && /Every follow .*Baseline/.test(text(cuts.before)),
              `10 open, ${cuts.rows} folded`);
    }
    if (key === 'swing_book' || key === 'mf_book') {
        const a = live.attribution, h = els['feed-history'].innerHTML, t = text(h);
        const sectors = fold(h, `${a.by_sector.length - 5} more`);
        check(`feed ${key} sector attribution`, t.includes(`Contribution by sector, ${a.by_sector.length} sectors ${a.by_sector[0].sector} `)
              && a.by_sector.every(s => t.includes(`${s.sector} `)) && sectors.inside.includes(a.by_sector[5].sector)
              && /Against its universe held equal-weight, daily returns \d+ (days \| beta|of the \d+ days needed)/.test(t) && !/undefined|NaN/.test(t),
              (t.match(/Contribution by sector.{0,80}|undefined.{0,40}/) || ['no sector row'])[0]);
        if (a.closed) {
            check(`feed ${key} closed positions`, t.includes(`Closed positions, ${a.closed.length} tickers in the ${a.fills_recorded} fills recorded since ${a.fills_from} ${a.closed[0].ticker} `)
                  && a.closed.every(c => t.includes(`${c.ticker} `)), (t.match(/Closed positions.{0,80}/) || ['no closed row'])[0]);
        }
    }
    if (key === 'pm_btc_paper' || key === 'kalshi_mm_paper') {
        const phase = fold(body, `Phase ${live.phase} rule and ${live.previous_phases.length} earlier phases`);
        const caveats = fold(body, `${live.caveats.length} caveats on how the paper fills are scored`);
        check(`feed ${key} notes folded`, phase.inside.includes(`Phase ${live.phase} since `) && caveats.inside.includes('Paper fills.')
              && (live.restated ? /restated from the fills/.test(unfolded(body)) : unfolded(body).includes(text(live.headline).slice(0, 40))),
              'phase notes and caveats folded, headline or restatement open');
        // An arm with no comparison yet (a grid cell) is collecting, the same as one whose comparison says so.
        const scored = (live.restated || live).comparisons.filter(c => c.verdict !== 'collecting').map(c => c.treatment);
        const collecting = live.arms.some(a => a.role !== 'control' && !a.ladder && !scored.includes(a.name));
        const arms = fold(body, '\\d+ arms still collecting'), parts = fold(sessions.split('Where the P&amp;L came from')[1], '\\d+ arms still collecting');
        check(`feed ${key} collecting arms folded`, collecting
              ? arms.rows === arms.n && (arms.inside.match(/ Collecting /g) || []).length === arms.n
                && / Control /.test(text(arms.before)) && !/ Collecting /.test(text(arms.before))
                && parts.rows === parts.n && cards(parts.before) > 0
              : !arms.n && !parts.n && !/ Collecting /.test(text(body)), `${arms.rows || 0} cards and ${parts.rows || 0} decomposition rows folded`);
        const g = live.grid;
        check(`feed ${key} grid panel`, g ? g.effects.every(e => text(sessions).includes(`${e.change}: ${e.note} ${e.pairs} pairs | ${e.units} ${live.unit}s | `))
              && new RegExp(`that change alone\\. The ${g.tests} tests share one correction`).test(text(sessions))
              && window.Predictions.FEEDS[key].verdict(live).includes(`grid of ${g.cells} cells, ${g.tests} changes: `) : !/Grid|grid of/.test(text(sessions)), g ? `${g.effects.length} effects` : 'no grid, no panel');
        const rungs = fold(sessions, '\\d+ tilt sensitivity rungs');
        check(`feed ${key} tilt rungs folded`, !(live.skew_sensitivity || []).length
              || (rungs.rows === live.skew_sensitivity.length && /lean against the fill/.test(text(rungs.before))), `${rungs.rows || 0} rungs folded`);
    }
    if (key === 'crypto_fund_drift') {
        const whatIf = fold(body, '\\d+ other scenarios'), buckets = fold(body, '\\d+ buckets that do not survive correction');
        const open = cards(whatIf.before.split('What if')[1] || '');
        check(`feed ${key} what-if folded`, whatIf.rows === whatIf.n && open === 1 + live.counterfactuals.rows.filter(r => /^book cost/.test(r.scenario)).length
              && !/book cost/.test(whatIf.inside), `${open} open, ${whatIf.rows} folded`);
        check(`feed ${key} buckets folded`, buckets.rows === buckets.n && !/\| survives correction/.test(buckets.inside)
              && /none of them reach it|\d+ of them reach/.test(unfolded(body)), `${buckets.rows} folded`);
    }
    // Long position and close lists fold past the tenth row, and the phase rule is said once.
    if (key === 'stock_levels' || key === 'crypto_fund_drift') {
        const noun = key === 'stock_levels' ? 'more positions' : 'earlier closes';
        const n = (key === 'stock_levels' ? live.positions : live.closes).length;
        check(`feed ${key} list folded`, n <= 10 || body.includes(`<summary>${n - 10} ${noun}</summary>`), `${n} rows`);
    }
    if (key === 'pm_btc_paper') {
        const said = body.split(` Phase ${live.phase}: `).length - 1;
        check(`feed ${key} phase rule once`, said === 0 && body.includes(`Phase ${live.phase} since `), `on ${said} cards`);
    }
    // Every book and fund page carries its performance chart against a baseline.
    if (['stock_levels', 'swing_book', 'mf_book'].includes(key)) {
        check(`feed ${key} chart`, /class="ichart"/.test(body) && /ich-line/.test(body), 'equity chart');
    }
    if (key.startsWith('crypto_fund_')) {
        const t = text(body);
        check(`feed ${key} benchmark`, /ich-line[\s\S]*ich-line/.test(body) && /BTC buy and hold starts at the fund/.test(t), 'benchmark line');
        check(`feed ${key} attribution`, /\$[\d,.]+ funding \| [+-]\$[\d,.]+ (price|basis)/.test(t),
              (t.match(/[+-]\$[\d,.]+ funding.{0,30}/) || ['no attribution'])[0]);
        check(`feed ${key} edge test`, /Edge test \d+ trades.*gross per trade \(t = /.test(t), 'edge test with n and t');
    }
    if (key === 'crypto_fund_drift') {
        check(`feed ${key} buckets`, /Edge by bucket.*\d+ trades \|.*95% CI.*trades cut into \d+ buckets/.test(text(body)), 'buckets');
    }
    if (key === 'crypto_fund_carry') {
        check(`feed ${key} exposure`, /Exposure \d+ positions \|.*gross notional.*cap per venue/.test(text(body)), 'exposure');
    }
    if (key === 'opportunities') {
        check(`feed ${key} history chart`, /History<.h2><figure class="ichart"/.test(body), 'history chart');
    }
    // Contracts is a board section: its history is in its own payload, not the board's.
    if (key === 'contracts') {
        check(`feed ${key} history chart`, /History<.h2><figure class="ichart"/.test(els['feed-sessions'].innerHTML), 'history chart');
    }
    if (['nfl', 'nba', 'mlb', 'pm_btc_paper', 'kalshi_mm_paper'].includes(key)) {
        check(`feed ${key} record chart`, /class="ichart"/.test(els['feed-sessions'].innerHTML), 'record chart');
    }

    if (['pm_btc_paper', 'kalshi_mm_paper'].includes(key)) {
        const t = text(els['feed-sessions'].innerHTML);
        check(`feed ${key} power`,
              /Statistical power .* vs .*\d+ (day|window)s \| p [<=] [\d.]+ \|.*could detect \$[\d.]+ per.*95% CI.*\d+ comparisons were tested together.*Bonferroni/.test(t),
              (t.match(/Statistical power.{0,90}/) || ['no power panel'])[0]);
    }
    if (key === 'pm_btc_paper') {
        // The arms that modify another arm fold as one group in all three panels, unless a comparison survives.
        const survive = live.multiple_comparisons.survive_bonferroni, mine = a => live.comparisons.filter(c => c.treatment === a.name);
        const group = live.arms.filter(a => mine(a).some(c => c.control !== 'taker_v1')
            && !mine(a).some(c => survive.includes(`${c.treatment} vs ${c.control}`)));
        const summary = `${group.length} arms that modify another arm: \\d+ collecting, \\d+ with a verdict[^<]*`;
        const [power, parts] = sessions.split('Where the P&amp;L came from');
        const folds = [fold(body, summary), fold(parts, summary), fold(power.split('Statistical power')[1], summary)];
        if (group.length) check(`feed ${key} variant arms folded`, folds[0].rows === group.length && folds[1].rows === group.length
              && folds[2].rows === group.reduce((n, a) => n + mine(a).length, 0)
              && / Control /.test(text(folds[0].before)) && folds.every(f => /maker_mid /.test(text(f.before))
                  && group.every(a => !text(f.before).includes(`${a.name} `) && f.inside.includes(a.name))),
              folds.map(f => `${f.rows} rows in "${f.summary}"`).join('; '));
        const t = text(els['feed-sessions'].innerHTML);
        check(`feed ${key} decomposition`, /Where the P&amp;L came from .*\d+ fills over \d+ windows \| spread .*adverse selection .*Net P&amp;L/.test(t),
              (t.match(/Where the P&amp;L came from.{0,90}/) || ['no decomposition panel'])[0]);
    }

    if (key === 'real_estate') {
        check(`feed ${key} underwriting`, /\d+ comparable sales put it at \$.* flip return [+-][\d.]+% .*(before closing|net of 2% buying costs)/.test(text(body)), 'flip line');
        const trends = body.split('Sale price against list price')[1] || '';
        const n = JSON.parse(read('predictions/real_estate.json')).market_trends.length;
        check(`feed ${key} market trends`, n > 0 && (trends.match(/class="ichart"/g) || []).length === n
              && new Set(trends.match(/stroke="#[0-9a-f]+"/g)).size === 1 && /, [\d,]+ sales/.test(text(trends))
              && (trends.split(`<summary>${n - 1} more markets</summary>`)[0].match(/class="ichart"/g) || []).length === 1,
              `${n} markets, one chart each, the first open`);
        const h = text(els['feed-history'].innerHTML);
        check(`feed ${key} quintiles`, /Score [\d.]+ to [\d.]+, \d+ sold [\d.-]+% mean discount/.test(h),
              (h.match(/Score [\d.]+ to.{0,40}/) || ['no quintile rows'])[0]);
    }
    if (key === 'news') {
        const h = text(els['feed-history'].innerHTML);
        check(`feed ${key} event study`, /up on [\d.]+% of \d+ days.*Difference, above less below [+-][\d.]+% \(95% CI .*, \d+ days\)(, t = [-\d.]+, p = [\d.]+ alone, [\d.]+ after correcting for \d+ specifications)? Verdict (The interval excludes zero|Not distinguishable from zero) on \d+ days/.test(h),
              (h.match(/Difference, above.{0,70}/) || ['no event study'])[0]);
    }
    if (key === 'polymarket_whales') {
        const f = text(els['feed-facts'].innerHTML);
        const first = live.history.find(r => r.called_profitable_rate != null).date, hist = body.slice(body.indexOf('>History<'));
        check(`feed ${key} history axis`, hist.includes(first) && !hist.includes(live.history[0].date), `starts ${first}`);
        check(`feed ${key} coverage`, /Markets priced \d+ of \d+ expected Days scored \d+/.test(f), (f.match(/Markets priced.{0,40}/) || ['no coverage'])[0]);
    }
    if (key === 'swing_book') {
        // A long label beside a long value wrapped one character a line on a phone.
        check(`feed ${key} long fact`, els['feed-history'].innerHTML.includes('feed-fact-long"><dt>Walk-forward windows ahead of the benchmark'), 'value under its label');
        const h = text(els['feed-history'].innerHTML);
        check(`feed ${key} walk-forward`, /Backtest Sharpe [\d.-]+ against [\d.-]+ for the benchmark Walk-forward windows ahead of the benchmark \d+ of \d+ \(mean edge [+-][\d.]+% per window\)/.test(h),
              (h.match(/Walk-forward.{0,70}/) || ['no walk-forward row'])[0]);
    }
    if (key === 'magic_formula') {
        const f = text(els['feed-facts'].innerHTML);
        check(`feed ${key} sectors`, /Sector mix \w.* \d.*List changes since \d{4}-\d\d-\d\d: in /.test(f),
              (f.match(/Sector mix.{0,60}/) || ['no sector mix'])[0]);
        check(`feed ${key} cohorts`, /Weekly cohorts.*All cohorts \d+ cohorts, \d+ ahead of the benchmark/.test(text(els['feed-sessions'].innerHTML)), 'cohorts');
    }
    const sessHtml = els['feed-sessions'].innerHTML, sessText = text(sessHtml);
    // A market row is green or red only when its interval excludes zero.
    for (const r of [(live.published_record || live.track_record || {}).market].filter(Boolean).flatMap(m => [m, ...(m.by_close_age || []).filter(x => x.n)])) {
        const want = r.n >= 30 && (r.ci_low > 0 || r.ci_high < 0);
        const cls = (sessHtml.match(new RegExp(`Model minus market</div>\\s*<div class="nba-confidence ([a-z-]*)">[^<]*</div>\\s*<div class="nba-meta">95% CI ${r.ci_low.toFixed(4)} to`)) || [])[1];
        check(`feed ${key} market colour, n=${r.n}`, cls != null && (cls !== '') === want, `CI ${r.ci_low} to ${r.ci_high}, class "${cls}"`);
    }
    if (key === 'kalshi_mm_paper') {
        const usd = window.Predictions.signedCents, rs = live.restated, mc = rs.multiple_comparisons;
        const arm = n => live.arms.find(a => a.name === n);
        check(`feed ${key} restated cards`, text(body).startsWith('P&amp;L and verdicts on this page are restated from the fills’ cash flows')
              && !body.includes(live.headline.slice(0, 40))
              && text(body).includes('These rungs are the ledger’s reported figures, not restated.')
              && ['v2_niche', 'v2_crypto'].every(n => text(body).includes(`${usd(arm(n).restated.pnl)} restated | reported ${usd(arm(n).pnl)}`)),
              text(body).slice(0, 60));
        // Colour and wording follow the restated correction, pair by pair.
        for (const c of rs.comparisons.filter(c => c.control === 'baseline' && c.p_value != null && !/_\d+ms$/.test(c.treatment))) {
            const pair = `${c.treatment} vs ${c.control}`, survives = mc.survive_bonferroni.includes(pair);
            const at = sessHtml.indexOf(`>${pair}<`), seg = sessHtml.slice(at, sessHtml.indexOf('95% CI', at));
            const card = body.slice(body.indexOf(`>${c.treatment}<`)).split('nba-pick-label">')[1].split('<')[0];
            check(`feed ${key} restated card ${pair}`, card === (survives ? `${c.verdict} than control` : 'Not significant after correction'), card);
            check(`feed ${key} restated power ${pair}`, at > 0 && seg.includes(usd(c.diff)) && /confidence-(high|low)/.test(seg) === survives
                  && text(seg).includes(survives ? '| survives correction |' : c.p_value < mc.alpha ? 'does not survive correction' : 'not distinguishable from zero'),
                  `p = ${c.p_value}, survives ${survives}`);
        }
        // Chart and day rows are the restated cumulative series, not the ledger's daily.
        const cum = n => Object.values(arm(n).restated.cumulative), day = n => usd(cum(n).at(-1) - cum(n).at(-2));
        const newest = live.daily.at(-1);
        check(`feed ${key} restated days`, sessText.includes(`${newest.date} baseline ${day('baseline')} | v2_niche ${day('v2_niche')} | v2_crypto ${day('v2_crypto')} |`)
              && sessHtml.includes('Cumulative paper P&amp;L, net of fees, restated from the fills’ cash flows')
              && sessHtml.includes(cum('v2_crypto').at(-1).toFixed(2)),
              (sessText.match(new RegExp(`${newest.date} baseline.{0,60}`)) || ['no day row'])[0]);
        // The decomposition still sums to the ledger's figure, and says so.
        const a = live.arms.find(a => a.decomposition && a.decomposition.ledger_gap != null);
        check(`feed ${key} decomposition basis`, sessText.includes(`Reported P&amp;L ${usd(a.pnl)} ledger gap ${usd(a.decomposition.ledger_gap)} | restated ${usd(a.restated.pnl)} `)
              && sessText.includes('the four parts sum to the P&amp;L the ledger reported, not the restated figure used elsewhere on this page.')
              && !/Where the P&amp;L came from[\s\S]*?confidence-(high|low)[\s\S]*?Book skew/.test(sessHtml),
              (sessText.match(/Reported P&amp;L.{0,70}/) || ['no reported line'])[0]);
        check(`feed ${key} sessions folded`, /<summary>\d+ earlier rows<\/summary>/.test(sessHtml), 'day rows past the fifth fold');
    }
    if (key === 'crypto_fund_carry' || key === 'crypto_fund_drift') {
        const [lo, hi] = live.risk.sharpe_ci95, m = text(body).match(/Sharpe -?[\d.]+ annualised \(95% CI (-?[\d.]+) to (-?[\d.]+) on \d+ days(, not distinguishable from zero)?\)/);
        check(`feed ${key} Sharpe interval`, m && +m[1] === lo && +m[2] === hi && !!m[3] === (lo <= 0 && hi >= 0), m ? m[0] : 'no interval');
    }
    if (key === 'crypto_fund_drift') {
        // Rows in order: actual, then the book-cost rows, then the rest; a re-sum is never toned.
        const w = live.counterfactuals, book = r => /^book cost/.test(r.scenario);
        const panel = body.slice(body.indexOf('What if'), body.indexOf('Open positions')), pt = text(panel);
        const at = [w.rows[0], ...w.rows.slice(1).filter(book), ...w.rows.slice(1).filter(r => !book(r))]
            .map(r => pt.indexOf(`${r.scenario} ${r.n} trades`));
        check(`feed ${key} what if`, at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])) && !/confidence-(high|low)/.test(panel)
              && pt.includes('A drawdown beyond -100% means that scenario’s equity went below zero') === w.rows.some(r => r.max_drawdown_pct < -100),
              (pt.match(/What if.{0,120}/) || ['no what-if panel'])[0]);
    }
    // No statistic is coloured on fewer than 30 observations, on any page.
    for (const m of (body + sessHtml).matchAll(/nba-meta">(\d+) (games|bets|follows|days|trades|fills|calls|picks)\b[^<]*<\/div>\s*<\/div>\s*<div class="nba-pick">\s*<div class="nba-pick-label">[^<]*<\/div>\s*<div class="nba-confidence confidence-(high|low)"/g)) {
        check(`feed ${key} colour on n=${m[1]} ${m[2]}`, +m[1] >= 30);
    }
    if (key === 'mlb') {
        check(`feed ${key} published record`, /Calibration of the published picks \d+ calibration buckets Picks rated [\d.-]+ \d+ games .*Against the market Log loss \d+ priced games .*Model minus market .*Bets by cell \d+ cells by edge, side and price Edge .*Side home .*Price .*Bankroll Flat \$100 \d+ bets from \$10,000 Final \$[\d,]+ max drawdown [\d.]+% Quarter Kelly/.test(sessText),
              (sessText.match(/Bankroll.{0,80}/) || ['no bankroll panel'])[0]);
    }
    if (key === 'contracts') {
        const own = JSON.parse(read('predictions/contracts.json'));
        const won = own.lanes.filter(l => (l.office_awards || []).length).length;
        // Fit reasons render on the candidate-incumbent rows only.
        const held = own.open.find(n => (n.incumbents || []).length && n.fit_reasons);
        check(`feed ${key} office awards`, won > 0 && new RegExp(`Who the lane offices already buy from .* Awards recorded \\d .* on \\d{4}-\\d\\d-\\d\\d.* on ${won} of ${own.lanes.length} lanes`).test(sessText)
              && (!held || sessText.includes(`fit ${held.fit}: ${text(held.fit_reasons.join(', '))}`)),
              (sessText.match(/Who the lane offices.{0,90}/) || ['no office awards panel'])[0]);
    }
    if (key === 'opportunities') {
        const biz = live.sources.find(s => s.source === 'businesses');
        check(`feed ${key} businesses source`, biz.opportunities.length > 0 && text(body).includes(`${biz.label} -- scanned`)
              && body.includes(biz.opportunities[0].link) && text(body).includes(biz.opportunities[0].metric_display),
              `${biz.opportunities.length} listings, first ${biz.opportunities[0].metric_display}`);
    }
    if (key === 'f1') {
        const h = text(els['feed-history'].innerHTML);
        check(`feed ${key} grid baseline`, /Starting grid: winner, podium \d+%, \d+ of \d+ Starting grid: error, rho [\d.]+ places, [\d.]+ Rho, model less grid [+-][\d.]+, t = -?[\d.]+ on \d+ races: (not )?distinguishable from zero/.test(h)
              && /starting grid alone: podium \d\/3, mean error [\d.]+ places, rho -?[\d.]+/.test(sessText), (h.match(/model less grid.{0,60}/) || ['no baseline row'])[0]);
    }
    if (['nba', 'mlb', 'nfl'].includes(key)) {
        const h = text(els['feed-history'].innerHTML);
        check(`feed ${key} ROI interval`, /% ROI, 95% CI -?[\d.]+% to -?[\d.]+% on \d+ bets/.test(h),
              (h.match(/[\d.-]+% ROI.{0,50}/) || ['no ROI interval'])[0]);
    }

    // The books are the reason the session panel exists; a silent regression there is
    // the panel quietly removing itself, which looks identical to a feed that has none.
    if (['stock_levels', 'swing_book', 'mf_book', 'f1', 'nfl', 'mlb', 'pm_btc_paper', 'kalshi_mm_paper'].includes(key)) {
        const sess = els['feed-sessions'];
        const html = sess.innerHTML;
        check(`feed ${key} sessions`,
              !sess.removed && /<h2[^>]*>.+?<\/h2>/.test(html) && /nba-game/.test(html),
              sess.removed ? 'panel removed' : text(sess.innerHTML).slice(0, 70));
    }
}

// The risk panel, on a payload shaped like strat/risk.py's: the live file may not carry it yet.
{
    const els = freshDom('?feed=stock_levels', {
        risk: { gross_pct: 1.2, net_pct: 0.02, largest_name_pct: 0.03,
                sectors: [{ sector: 'Tech', net_pct: -0.01, gross_pct: 0.3 }],
                ex_ante: { vol_annual: 0.08, beta_spy: 0.05, var_95_1d_pct: -0.008 },
                realised: { days: 40, max_drawdown_pct: -0.03, sharpe: 1.1, sharpe_ci95: [-2.9, 5.1] } },
        tca: { orders: 12, slippage_bps: 1.5, median_bps: 0.9, t_stat: null, cost_usd: 4.2, by_size: [
            { bucket: 'small', orders: 4, max_notional: 900, slippage_bps: 2.1, t_stat: null },
            { bucket: 'large', orders: 8, max_notional: 5200, slippage_bps: 1.2, t_stat: 1.4 }] },
        breaks: [{ ticker: 'AAPL', target_qty: 10, qty: 8, gap_usd: 400 }],
    });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const body = text(els['feed-content'].innerHTML);
    check('feed stock_levels risk',
          /Risk gross 120\.0%.*Sharpe 1\.1 \(95% CI -2\.9 to 5\.1, 40 days\).*Tech.*12 orders.*AAPL/.test(body),
          (body.match(/Risk gross.{0,60}/) || ['no risk panel'])[0]);
    check('feed stock_levels cost by size',
          /small orders 4 orders \| up to \$900 each Slippage 2\.1 bps too few orders for a t-stat .*large orders 8 orders \| up to \$5,200 each Slippage 1\.2 bps t = 1\.4/.test(body),
          (body.match(/Risk gross.{0,60}/) || ['no risk panel'])[0]);
}

{
    const els = freshDom('?feed=polymarket_whales');
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const sess = text(els['feed-content'].innerHTML);
    check('feed polymarket_whales record', /Next-day record.*calls \| .*profitable \(95% CI.*Baseline.*wallet-days/.test(sess),
          (sess.match(/Next-day record.{0,60}/) || ['no record panel'])[0]);
}

// An arm card may claim a difference only when it survives the published correction.
for (const [survive, want] of [[[], /Not significant after correction [+-]\$[\d.]+ restated \| reported [+-]\$[\d.]+ p = 0\.033 alone, 2 tests \| \d+ days/], [['v2_crypto vs baseline'], /worse than control/]]) {
    const els = freshDom('', { restated: {
        comparisons: [{ treatment: 'v2_crypto', control: 'baseline', verdict: 'worse', p_value: 0.033 }],
        multiple_comparisons: { tests: 2, survive_bonferroni: survive } } });
    (0, eval)(predictionsSrc);
    await window.Predictions.load('kalshi_mm_paper', { full: true });
    const box = els[window.Predictions.FEEDS.kalshi_mm_paper.container];
    const t = text(box.innerHTML);
    check(`kalshi_mm_paper arm verdict, ${survive.length} surviving`, want.test(t) && (survive.length > 0 || !/(worse|better) than control/.test(t)),
          (t.match(want) || ['wrong label'])[0]);
    await window.Predictions.load('kalshi_mm_paper', {});
    const home = text(box.innerHTML), tally = survive.length ? /days: 1 worse, / : /days: 1 not significant after correction, /;
    check(`home kalshi_mm_paper tally, ${survive.length} surviving`, tally.test(home) && !/fills \|/.test(home), home.slice(0, 120));
}

// The what-if table's null-t row and a split sample that removes trades: branches the live file lacks.
{
    const r = (scenario, final_equity, t) => ({ scenario, n: 400, final_equity, net_per_trade: -1.25, t, max_drawdown_pct: -12.5 });
    const els = freshDom('?feed=crypto_fund_drift', { counterfactuals: {
        note: 'Closed trades re-summed under rules the fund does not run; cooldown_split_sample is the out-of-sample check.',
        rows: [r('actual', 6500, -1.9), r('cooldown 1h after a stop', 6600, -1.7), r('book cost 26.6 bps round trip', 5100, null)],
        cooldown_split_sample: { chosen_hours: 4, n_first: 200, n_second: 200, second_net: -250.5, second_net_with_rule: -200.25,
                                 removed: 12, removed_net_per_trade: -4.19, removed_t: -1.3 } } });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const html = els['feed-content'].innerHTML, t = text(html), panel = html.slice(html.indexOf('What if'), html.indexOf('Open positions'));
    check('feed crypto_fund_drift what if',
          /Risk .* What if actual 400 trades \| -\$1\.25 net per trade \| t = -1\.9 \| max drawdown -12\.5% Final equity \$6,500 book cost 26\.6 bps round trip 400 trades \| -\$1\.25 net per trade \| too few trades for a t-stat .* cooldown 1h after a stop .*Closed trades re-summed under rules the fund does not run; the split-sample line below is the out-of-sample check\. Split sample: a 4h cooldown did best on the first 200 trades; on the next 200 it removes 12, which made -\$4\.19 each \(t = -1\.3\), moving that half from -\$251 to -\$200\./.test(t)
          && !/confidence-(high|low)/.test(panel),
          (t.match(/What if.{0,120}/) || ['no what-if panel'])[0]);
}

// The market panel, on a payload shaped like the scorer's: the live file may not carry it yet.
{
    const els = freshDom('?feed=nba', { published_record: {
        ...JSON.parse(read('predictions/nba.json')).published_record,
        market: { n: 300, basis: 'b', model_log_loss: 0.61, market_log_loss: 0.6, log_loss_diff: 0.01,
                  ci_low: -0.005, ci_high: 0.025, model_brier: 0.21, market_brier: 0.2,
                  reliability: {
                      model: { ece: 0.041, ece_if_calibrated: 0.035, buckets: [{ bucket: '40-60%', n: 120, stated: 0.51, won: 0.49 }, { bucket: '60-80%', n: 180, stated: 0.68, won: 0.7 }] },
                      market: { ece: 0.02, ece_if_calibrated: 0.03, buckets: [{ bucket: '60-80%', n: 300, stated: 0.66, won: 0.65 }] } } },
        clv: { n: 280, mean: 0.004, ci_low: -0.002, ci_high: 0.01, beat_close: 0.53, basis: 'c' },
        disagreement: { n: 90, subsets_tried: 6, interval: '99.17% bootstrap', basis: 'b', subsets: [
            { subset: 'model 5+ pts above the quote', n: 40, won: 0.55, clv: 0.004, clv_ci: [-0.01, 0.02], roi: 0.03, roi_ci: [-0.2, 0.26], survives: false },
            { subset: 'pick is the market underdog', n: 30, won: 0.6, clv: 0.02, clv_ci: [0.005, 0.03], roi: 0.2, roi_ci: [0.01, 0.4], survives: true }] } } });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const sess = text(els['feed-sessions'].innerHTML);
    check('feed nba market', /Against the market.*model 0\.6100, market 0\.6000.*\+0\.0100.*53% beat the close/.test(sess),
          (sess.match(/Against the market.{0,60}/) || ['no market panel'])[0]);
    check('feed nba reliability', /Home win rated 40-60% model: 120 games, stated 51\.0%, won 49\.0% \| close: no games.*300 games \| model 4\.1% against a noise floor of 3\.5% \| close 2\.0% against a noise floor of 3\.0%/.test(sess),
          (sess.match(/Reliability against the close.{0,60}/) || ['no reliability panel'])[0]);
    const html = (els['feed-sessions'].innerHTML.split('Where the model disagrees')[1] || '').split('<h2')[0];
    check('feed nba disagreement', /40 bets \| won 55%.*not significant after correction.*30 bets.*survives correction.*90 staked picks, 6 subsets tried/.test(sess)
          && (html.match(/nba-confidence confidence-/g) || []).length === 1, 'one surviving subset coloured');
}

{
    const tr = JSON.parse(read('predictions/nfl.json')).track_record;
    const cell = { model_log_loss: 0.66, market_log_loss: 0.62, log_loss_diff: 0.04, ci_low: -0.02, ci_high: 0.1, model_brier: 0.23, market_brier: 0.21 };
    const els = freshDom('?feed=nfl', { track_record: { ...tr, market: { n: 40, basis: 'b', ...cell,
        median_close_age_minutes: 190, by_close_age: [{ within_minutes: 15, n: 0 }, { within_minutes: 60, n: 12, ...cell }] } } });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const sess = text(els['feed-sessions'].innerHTML);
    check('feed nfl close age', /Age of the &quot;closing&quot; quote 40 priced games .* Median before kickoff 3\.2 hours 1 cuts by age of the closing quote Quote within 60 minutes of kickoff 12 priced games/.test(sess)
          && !/within 15 minutes/.test(sess), (sess.match(/Age of the.{0,80}/) || ['no close-age line'])[0]);
}

{
    const cell = { n: 400, mean_return: -0.021, ci95: [-0.06, 0.018] };
    const els = freshDom('?feed=polymarket_whales', { track_record: {
        ...JSON.parse(read('predictions/polymarket_whales.json')).track_record, verdict: 'No edge found. 0 of 30 wallets.',
        copy: { days: 9, delay_secs: 5, missed: 12, all: cell, baseline: { ...cell, n: 9000 }, excess_daily_t: -0.8,
                by_price: { 'under 30c': { n: 50, mean_return: 0.2, ci95: [0.05, 0.35] } }, by_secs: { 'last 60s': null } },
        by_wallet: { wallets_examined: 30, survive_bonferroni: 0, best: [
            { wallet: '0x12..ab', days: 6, profitable: 5, net_pnl: 310.5, roi: null, p_value: 0.02, p_bonferroni: 0.6 }] } } });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const html = els['feed-sessions'].innerHTML, sess = text(html), top = els['feed-content'].innerHTML;
    check('feed polymarket_whales verdict', /Verdict No edge found\. 0 of 30 wallets\. Next-day record/.test(text(top))
          && top.split('Wallets by window profit')[1].split('<details')[0].split('class="nba-game"').length === 6,
          (text(top).match(/Verdict.{0,50}/) || ['no verdict'])[0]);
    check('feed polymarket_whales copy', /Copying the calls 5 seconds late Every follow 400 follows Return per dollar −2\.1% 95% CI −6\.0% to \+1\.8% .*9000 follows.*Price paid under 30c 50 follows.*t = -0\.8 on 9 days/.test(sess)
          && (html.split('Copying the calls')[1].split('<h2')[0].match(/nba-confidence confidence-/g) || []).length === 1,
          (sess.match(/Copying the calls.{0,70}/) || ['no copy panel'])[0]);
    check('feed polymarket_whales wallets', /Wallet by wallet 0x12\.\.ab 5 of 6 days profitable \| net \+\$311 \| p = 0\.02 alone Corrected p 0\.6 not significant after correction 30 wallets tested.*0 survive/.test(sess),
          (sess.match(/Wallet by wallet.{0,80}/) || ['no wallet panel'])[0]);
}

for (const [tripped, want] of [['2026-09-20 08:00', /now -41\.2% from the peak.*A 20% stop would have tripped on 2026-09-20 08:00 UTC at \$5,590; P&amp;L since -\$1,633\. Reported only/],
                               [null, /A 20% stop would not have tripped\. Reported only: the fund runs no stop\./]]) {
    const els = freshDom('?feed=crypto_fund_drift', { risk: { ...JSON.parse(read('predictions/crypto_fund_drift.json')).risk, drawdown_pct: -41.2,
        kill_switch: { at_drawdown_pct: -20.0, tripped, equity_then: tripped && 5590.0, pnl_since: tripped && -1633.0 } } });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const body = text(els['feed-content'].innerHTML);
    check(`feed crypto_fund_drift stop, ${tripped ? 'tripped' : 'not tripped'}`, want.test(body), (body.match(/A 20% stop.{0,70}/) || ['no stop line'])[0]);
}

{
    const notice = { ...JSON.parse(read('predictions/contracts.json')).open[0], title: 'TUMBLER CUPS', set_aside: 'SBA', deadline: '2027-01-02', days_left: 8 };
    const els = freshDom('?feed=contracts', {
        closing_soon: [notice], incumbents_note: 'USAspending lookup failed: timeout',
        open: [{ ...notice, incumbents: [{ awardee: 'ACME LLC', amount: 81000, end_date: '2026-12-31', award_id: 'W9' }, { awardee: 'BETA INC', amount: null, end_date: null, award_id: 'W8' }] }],
        fit_validation: { k: 20, top_k_hits: 6, precision_at_k: 0.3, n: 60, base_hits: 15, base_rate: 0.25, z: 0.52, verdict: 'fit is not shown to rank them above chance.' } });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const sess = text(els['feed-sessions'].innerHTML);
    check('feed contracts fit validation', /The fit score is not validated fit is not shown to rank them above chance\. Precision at 20: 6 of 20 \(30%\) \| base rate 15 of 60 \(25%\) \| z = 0\.52/.test(sess), sess.slice(0, 60));
    check('feed contracts closing soon', /Closing soonest TUMBLER CUPS .*\| SBA Closes 2027-01-02 8 days left/.test(sess), (sess.match(/Closing soonest.{0,60}/) || ['no closing panel'])[0]);
    check('feed contracts incumbents', /Candidate incumbents TUMBLER CUPS .* Most recent award ended 2026-12-31 ACME LLC \$81,000; BETA INC .*candidates, not a confirmed incumbent\. Matched on 1 of 1 open notices\. USAspending lookup failed: timeout/.test(sess),
          (sess.match(/Candidate incumbents.{0,60}/) || ['no incumbents panel'])[0]);
}

{
    const els = freshDom('?feed=news', { event_study: { ...JSON.parse(read('predictions/news.json')).event_study, duplicate_rate_pct: 31.4,
        out_of_sample: { bonferroni_t: 2.39, verdict: 'No edge: 1d t=-0.80 (n=40).', horizons: [{ days: 1, n: 40, slope_pct_per_decile: -0.02, t: -0.8,
            deciles: [{ decile: 1, n: 22, mean_abnormal_pct: 0.1 }, { decile: 10, n: 18, mean_abnormal_pct: -0.1 }] }] } } });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const h = text(els['feed-history'].innerHTML);
    check('feed news out of sample', /Out of sample, 1-day horizon slope [-−]0\.02% per sentiment decile, t = -0\.8 on 40 days: not significant after correction \(\|t\| must exceed 2\.39\) Abnormal return by decile, 1-day 1: \+0\.10% \(n=22\), 10: [-−]0\.10% \(n=18\) Out-of-sample verdict No edge.*Syndicated copies dropped 31\.4% of articles/.test(h),
          (h.match(/Out of sample.{0,90}/) || ['no out-of-sample rows'])[0]);
    const e = JSON.parse(read('predictions/news.json')).event_study;
    check('feed news corrected p', h.includes(`, t = ${e.t}, p = ${e.p_value} alone, ${e.p_bonferroni} after correcting for ${e.specifications} specifications Verdict `)
          && (e.p_bonferroni < 0.05 || !e.significant || /excludes zero on \d+ days, but not after correcting for the other specifications tried: not a finding/.test(h))
          && h.includes(`${e.retitled_copies} of them re-titled`),
          (h.match(/Difference, above less below.{0,200}/) || ['no difference row'])[0]);
}

{
    const els = freshDom('?feed=swing_book', { attribution: { n_days: 60, min_days: 20, max_drawdown_pct: -0.04, turnover: 3.1, turnover_trade_days: 14,
        realized_contribution_pct: 0.012, contribution: [{ ticker: 'AAPL', contribution_pct: -0.004 }],
        vs_spy: { n_days: 60, return_pct: 0.031, baseline_return_pct: 0.052, excess_return_pct: -0.021, beta: 0.62, alpha_annual: -0.04,
                  alpha_t: -0.7, tracking_error_annual: 0.09, information_ratio: -0.5 } } });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const h = text(els['feed-history'].innerHTML);
    check('feed swing_book attribution', /Against SPY, daily returns 60 days \| beta 0\.62 \| alpha .{1,3}4\.\d+% a year, t = -0\.7: not significant \| tracking error 9\.0% a year \| information ratio -0\.5 Max drawdown .*over 60 days Turnover 3\.1x mean equity, one way, over 14 trading days Contribution .*AAPL .*; closed positions/.test(h),
          (h.match(/Against SPY, daily.{0,90}/) || ['no attribution rows'])[0]);
}

{
    const tr = JSON.parse(read('predictions/ad_capital.json')).track_record;
    const els = freshDom('?feed=ad_capital', { track_record: { ...tr, published: null, published_sample: { picks: 36, n: 12, dates: 4, min_n: 30 } } });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const sess = text(els['feed-sessions'].innerHTML);
    check('feed ad_capital sample', /Published picks 36 picks \| 4 dates Matured 12 of 30 no rate shown yet/.test(sess) && !/Published picks.*Mean excess.*Replay/.test(sess.split('Replay on past bars')[0] + 'Replay'),
          (sess.match(/Published picks.{0,70}/) || ['no sample row'])[0]);
}

{
    const b = JSON.parse(read('predictions/businesses.json')).businesses;
    const els = freshDom('', { businesses: b.map(x => ({ ...x, dscr: 1.5, dscr_by_rate: { minus_1pt: 1.58, base: 1.5, plus_1pt: 1.43 } })) });
    (0, eval)(predictionsSrc);
    await window.Predictions.load('business_hunter', {});
    const t = text(els[window.Predictions.FEEDS.business_hunter.container].innerHTML);
    check('home business_hunter trend rule', /last six months annualised/.test(t) && /(published|year before) -- [\d.]+x on trend-adjusted profit/.test(t),
          (t.match(/.{0,40}on trend-adjusted profit/) || ['no trend line'])[0]);
    check('home business_hunter DSCR by rate', /DSCR 1\.50x \(1\.43x to 1\.58x at a rate 1 point higher or lower\)/.test(t), (t.match(/DSCR 1\.50x.{0,60}/) || ['no rate range'])[0]);
}

{
    const deals = JSON.parse(read('predictions/real_estate.json')).deals;
    const els = freshDom('?feed=real_estate', { method: { assumed: ['flip.roi takes the mid estimate. Both are all-cash and net of 2% of price to buy.'] },
        deals: [{ ...deals[0], rental: { monthly_rent: 2400, rent_comps: 7, tax_annual: 4100, tax_source: 'assumed',
        hoa_annual: 0, hoa_source: 'listing', cap_rate: 0.052, cash_on_cash: -0.031, dscr: 0.91,
        rent_sensitivity: [{ rent_change: -0.1, cap_rate: 0.045, cash_on_cash: -0.06, dscr: 0.8 }] } }, ...deals.slice(1)] });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const body = text(els['feed-content'].innerHTML);
    check('feed real_estate flip costs', / of work \| all-cash, net of 2% buying costs, 6% selling costs and six months\u2019 carry/.test(body) && !/before closing/.test(body),
          (body.match(/ of work \|.{0,60}/) || ['no flip line'])[0]);
    check('feed real_estate rental', /Rent \$2,400 a month from 7 rental comps \| cap rate 5\.2% \| cash-on-cash -3\.1% \| DSCR 0\.91x \| taxes \$4,100 a year \(assumed\) \| HOA \$0 a year \(listing\) \| rent .10\.\d+%: cash-on-cash -6\.0%, DSCR 0\.8x/.test(body)
          && (body.match(/Rent \$2,400 a month/g) || []).length === 1, (body.match(/Rent \$.{0,80}/) || ['no rental line'])[0]);
}

{
    const lanes = JSON.parse(read('predictions/contracts.json')).lanes;
    const els = freshDom('?feed=contracts', { lanes: [{ ...lanes[0], awards_n: 6, top_awardee: 'ACME LLC', top_awardee_share: 0.333, median_award: 1945371.95,
        office_awards: [{ awardee: 'ACME LLC', amount: 81000, date: '2026-12-01' }] }, ...lanes.slice(1)] });
    (0, eval)(predictionsSrc);
    (0, eval)(uiSrc);
    (0, eval)(feedSrc);
    await new Promise(r => setTimeout(r, 0));
    const sess = text(els['feed-sessions'].innerHTML);
    check('feed contracts concentration', /Awards recorded 6 Office-wide, a lower bound: top vendor 33(\.3)?% of 6 awards, median \$1,945,372\. ACME LLC/.test(sess),
          (sess.match(/Office-wide.{0,80}/) || ['no concentration line'])[0]);
}

for (const [key, patch, want] of [
    ['real_estate', { markets_missing: ['Los Angeles, CA'] },
        /Not scanned this week: Los Angeles, CA\. Its listings are absent, not unattractive\./],
    ['polymarket_whales', { coverage: { priced: 287, expected_markets: 288, oracle_checked: 287, oracle_disagree: 55 } },
        /flipped late \([\d.]+%\) \| Binance disagreed with settlement in 55 of 287 windows/]]) {
    const els = freshDom('', patch);
    (0, eval)(predictionsSrc);
    await window.Predictions.load(key, {});
    const t = text(els[window.Predictions.FEEDS[key].container].innerHTML);
    check(`home ${key} new fields`, want.test(t), (t.match(/(Not scanned|Binance disagreed).{0,60}/) || ['line missing'])[0]);
}

console.log(failures ? `\n${failures} FAILED` : '\nall rendered');
process.exit(failures ? 1 : 0);
