#!/usr/bin/env python3
"""Gate a freshly generated predictions payload before it replaces the published one.

Usage: validate_predictions.py {nba|nfl|mlb|f1|real_estate|magicformula|opportunities
                               |business_hunter|funding|contracts}
           <candidate.json>

Exits non-zero on anything the front end cannot render honestly. The point is that a
half-broken generator run fails the workflow loudly instead of publishing a file that
makes the site claim "no games today".

The rules here ARE the contract in predictions/README.md. Four external model repos
generate against it, so every check has to fail with a message that says what to emit,
not just that something was wrong.
"""
import json
import sys
from datetime import date, datetime, timedelta, timezone

# generated_at is stamped by the generator in the same workflow run, so anything older
# than this means the generator reported a cached/derived time instead of "now".
MAX_AGE = timedelta(hours=6)
FUTURE_SLACK = timedelta(hours=1)

SEASON_STATUS = ('preseason', 'in_season', 'offseason')
SEASON_TYPE = ('preseason', 'regular', 'postseason')

# Sale prices are not public record in these twelve states, so Realtor.com reports no
# sold price and the real_estate model's comps silently fall back to the last ASKING
# price. A "38% below comparable value" computed that way is a list-to-list comparison
# wearing the language of a sale, and the page has no way to signal the difference --
# so such a deal may not be published at all. 7,281 of the model's stored deals are
# Texan; this is the check that keeps every one of them off the site.
NON_DISCLOSURE_STATES = frozenset({
    'AK', 'ID', 'KS', 'LA', 'MS', 'MO', 'MT', 'NM', 'ND', 'TX', 'UT', 'WY',
})

# discount_vs_comps is derived, so it can disagree with the two numbers it is derived
# from. Allow rounding only: the generator rounds price and value to whole dollars and
# the ratio to 4dp.
DISCOUNT_TOLERANCE = 0.005

# business_hunter publishes `multiple` alongside the asking price and cash flow it is
# derived from, rounded to 2dp -- so allow a rounding-sized disagreement and nothing more.
MULTIPLE_TOLERANCE = 0.02

# The screener refuses to score these earnings labels, and a refused row must never
# reach the page. Flippa's self-reported monthly "net_profit" has a median of 0.98x, so
# on a page ranked by discount those rows would place FIRST -- the least credible
# listings presented as the best finds. The generator excludes them; this is the
# independent check that they never come back.
REFUSED_CASH_FLOW_TYPES = frozenset({'net_profit', ''})
SCORABLE_CASH_FLOW_TYPES = frozenset({'SDE', 'EBITDA', 'cashflow'})
BUSINESS_TRAITS = frozenset({'absentee', 'recurring', 'online'})

# Earnings yield is a fraction, not a percent, and the two are indistinguishable by
# type. A realistic EY never leaves this band, so 23.0 (meaning 23%) fails here instead
# of rendering as 2300% on the page. Return on capital is genuinely unbounded -- a
# near-zero capital base gives a huge honest number -- so its bound is only a sanity
# check; the EY band is what actually catches a unit error, and since both ratios come
# off the same code path, catching one catches the other.
MAX_EARNINGS_YIELD = 5.0
MAX_RETURN_ON_CAPITAL = 100.0

# Market cap is in dollars. Quoting it in millions ($5722 for a $5.7B company) renders
# as "$5.7K" -- plausible-looking and completely wrong.
MIN_MARKET_CAP = 1e6

# Evidence tiers from sam-contracts/lanes.py, strongest first. Only OBSERVED means this
# machine actually watched the buy repeat across snapshots; the other three are hints
# read off a single posting. The page words them differently, so a tier it does not
# know would render a guess as a finding.
EVIDENCE_TIERS = ('OBSERVED', 'POSTED-HISTORY', 'PERIOD-MARKER', 'CLUSTER')

# Recurrence inferred from one solicitation is not recurrence, and "recurring lane" is
# the entire value proposition of this feed -- a lane is worth a SAM registration only
# if the buy comes back.
MIN_OBSERVED_SOLICITATIONS = 2

# OPEN and small-business are self-certified. HUBZone / 8(a) / SDVOSB / WOSB are hard
# gates needing a formal certification that takes months, so publishing one as
# "biddable now" invites days of work on a bid that cannot be submitted at all.
REACHABLE_ACCESS = ('OPEN', 'small-biz')

# Every link in this feed points back to the authoritative notice. Anything else is
# either a bug or an untrusted URL being published under this site's name.
SAM_LINK_PREFIX = 'https://sam.gov/opp/'

# sport -> (required top-level keys, list key, per-item required keys)
TRADE_STATES = {'open', 'closing', 'closed', 'rejected', 'unfilled'}

PAPER_AB_KEYS = ('generated_at', 'experiment', 'paper', 'started', 'unit', 'status',
                 'min_units_for_verdict', 'headline', 'arms', 'comparisons', 'kill_criteria',
                 'caveats')
PAPER_ARM_KEYS = ('name', 'role', 'description', 'units', 'fills', 'size', 'pnl')
PAPER_STATUS = ('collecting', 'verdict')
PAPER_VERDICTS = ('collecting', 'better', 'worse', 'indistinguishable')


FUND_KEYS = ('generated_at', 'fund', 'paper', 'strategy', 'started', 'starting_equity', 'equity',
             'return_pct', 'realized_pnl', 'unrealized_pnl', 'fees', 'open_positions', 'closed_trades',
             'equity_curve', 'daily', 'positions', 'closes', 'settlement', 'asleep_hours', 'excluded_hours')
FUND_POSITION_KEYS = ('coin', 'legs', 'margin', 'funding', 'pnl')


SPECS = {
    'nba': (('generated_at', 'date', 'games'), 'games',
            ('away_team', 'home_team', 'pick', 'pred_spread', 'ml_win_prob', 'confidence')),
    'nfl': (('generated_at', 'season', 'week', 'games'), 'games',
            ('away_team', 'home_team', 'pick', 'pred_spread', 'ml_win_prob', 'confidence')),
    # MLB carries no pred_spread: the model predicts a win probability and not a
    # run margin, so there is no honest number to put there and a fabricated one
    # is exactly what this contract refuses elsewhere.
    'mlb': (('generated_at', 'date', 'games'), 'games',
            ('away_team', 'home_team', 'pick', 'ml_win_prob', 'confidence')),
    'f1': (('generated_at', 'year', 'race_name', 'predictions'), 'predictions',
           ('driver', 'predicted_pos')),
    # What the news is actually covering. `caveat` is REQUIRED: the ranking is by how
    # many independent outlets carry a topic, NOT by sentiment, because VADER mis-scores
    # news language -- a payload without that sentence would let the page read as a
    # sentiment index, which it is not.
    'news': (('generated_at', 'window_hours', 'articles_in_window', 'caveat', 'topics'),
             'topics', ('term', 'articles', 'sources', 'sentiment_direction')),
    # A snapshot of who is winning on Polymarket's 5-minute BTC markets, not a forecast.
    # `disclaimer` is REQUIRED: the project looked for manipulation, did not find any, and
    # deliberately carries no manipulation field. A payload that lost that sentence would
    # let the page imply the opposite of the finding.
    'polymarket_whales': (('generated_at', 'window', 'markets', 'headline',
                           'disclaimer', 'traders'), 'traders',
                          ('wallet', 'trades', 'win_rate', 'net_roi', 'edge')),
    # A technical scan of a fixed universe. `scanned` and `universe_size` are required so
    # a run that priced too few names cannot pass as "nothing qualifies today".
    'ad_capital': (('generated_at', 'as_of', 'universe_size', 'scanned', 'qualifying',
                    'min_score', 'max_score', 'opportunities'), 'opportunities',
                   ('ticker', 'price', 'score', 'signal')),
    'business_hunter': (('generated_at', 'sources', 'screened', 'scored', 'refused',
                         'flagged', 'businesses'), 'businesses',
                        ('title', 'source', 'url', 'asking_price', 'cash_flow',
                         'cash_flow_type', 'multiple', 'fair_value', 'discount',
                         'score')),
    'real_estate': (('generated_at', 'markets', 'deals'), 'deals',
                    ('address', 'city', 'state', 'score', 'list_price',
                     'comp_implied_value', 'discount_vs_comps')),
    'magicformula': (('generated_at', 'universe_pulled', 'universe_size', 'screened',
                      'ideas'), 'ideas',
                     ('ticker', 'name', 'rank', 'earnings_yield', 'return_on_capital',
                      'market_cap')),
    # The opportunities board is the only NESTED payload: its list holds per-source
    # sections, each with its own status, caveat and item list.
    'opportunities': (('generated_at', 'sources', 'methodology'), 'sources',
                      ('source', 'label', 'status', 'caveat', 'opportunities')),
    # Cross-exchange funding carry. The numbers here are PERCENTS, not
    # probabilities -- net_apr is 42.1 for 42.1%/yr and routinely exceeds 100.
    # Do not "fix" it into the [0, 1] rule the sports feeds use.
    'funding': (('generated_at', 'status', 'scans_seen', 'opportunities'), 'opportunities',
                ('base', 'type', 'long_venue', 'short_venue', 'min_hold_h',
                 'hits', 'scans', 'net_apr', 'net_at_hold')),
    # The two live paper books, on their own dedicated Alpaca paper accounts. Same
    # shape, same checks, two feeds -- they are separate books and merging them into
    # one payload would make the strategies inseparable, which is the entire point of
    # running them in different accounts.
    #
    # `starting_equity` is required because a return with no base is unfalsifiable, and
    # `account` because a book published under the wrong account number is worse than
    # no book at all.
    # The two crypto paper funds (funding-rate-arb, funding-drift). Same shape, two feeds.
    # Paper only: `paper` must be literally true. The equity curve is hourly for the last
    # week and daily before that, so the chart and the book-style return agree.
    'crypto_fund_carry': (FUND_KEYS, 'positions', FUND_POSITION_KEYS),
    'crypto_fund_drift': (FUND_KEYS, 'positions', FUND_POSITION_KEYS),
    'swing_book': (('generated_at', 'account', 'started', 'starting_equity', 'equity',
                    'positions'), 'positions',
                   ('ticker', 'qty', 'avg_entry', 'price', 'market_value', 'pnl',
                    'return_pct')),
    'mf_book': (('generated_at', 'account', 'started', 'starting_equity', 'equity',
                 'positions'), 'positions',
                ('ticker', 'qty', 'avg_entry', 'price', 'market_value', 'pnl',
                 'return_pct')),
    # Fourth paper book, and the successor to options_levels. Same book shape, plus two
    # keys no other book needs:
    #
    #   `strategies` -- five sleeves run in one account, two of them deliberately funded
    #                   at zero. A reader seeing only the blended P&L would have no way
    #                   to know which sleeves were actually live, so the roster travels
    #                   with the numbers.
    #   `research`   -- inherited from the feed this replaces. The book exists because a
    #                   prior strategy was researched and failed; without the note the
    #                   page becomes a claim rather than a record.
    'stock_levels': (('generated_at', 'account', 'paper', 'started', 'starting_equity',
                      'equity', 'strategies', 'research', 'positions'), 'positions',
                     ('ticker', 'qty', 'avg_entry', 'price', 'market_value', 'pnl',
                      'return_pct')),
    # Opening-range level breaks, third paper book. Two requirements no other feed has,
    # because this strategy BACKTESTED NEGATIVE and is published anyway:
    #
    #   `backtest.note`  -- the page's honesty depends on that caveat being present. If a
    #                       generator drops it, the site silently becomes a portfolio
    #                       asserting an edge the author's own research denies. Required
    #                       so that failure is loud rather than cosmetic.
    #   `gate_mode`      -- 'observe' means trades are taken whether or not the Rule Zero
    #                       gate approved them. A reader assuming 'strict' would badly
    #                       misread the P&L, so the mode travels with the numbers.
    'options_levels': (('generated_at', 'account', 'paper', 'started', 'starting_equity',
                        'equity', 'status', 'gate_mode', 'universe_size', 'backtest',
                        'day', 'performance', 'trades', 'levels'),
                       'levels',
                       ('symbol', 'or_high', 'or_low', 'long_trigger', 'short_trigger',
                        'width_pct', 'gap_pct', 'rank')),
    # Federal resale lanes from SAM.gov. The only feed here that CANNOT be regenerated
    # in CI: the daily extract carries just the currently-active notices, so recurrence
    # is visible only to a job that has been recording snapshots on one machine. That
    # makes `snapshots` / `observing_snapshots` the evidence behind every cadence claim
    # rather than decoration, which is why they are required keys.
    #
    # It also carries TWO lists. `lanes` is the ranked recurrence finding and is the
    # list_key; `open` is what a self-cert bidder could quote on today and shares no
    # field with it, so it is checked in the per-feed block below.
    # Paper A/B experiments: an old strategy against its rewrite on the same markets.
    # `headline`, `caveats` and `kill_criteria` are required because the page must never
    # show a running total without saying it is one, and the stopping rules were fixed
    # before the first fill -- publishing without them turns a record into a claim.
    'pm_btc_paper': (PAPER_AB_KEYS, 'arms', PAPER_ARM_KEYS),
    'kalshi_mm_paper': (PAPER_AB_KEYS, 'arms', PAPER_ARM_KEYS),
    'contracts': (('generated_at', 'snapshot_date', 'snapshots', 'observing_snapshots',
                   'notices_tracked', 'lanes', 'open'), 'lanes',
                  ('office', 'agency', 'group', 'lane', 'evidence', 'solicitations',
                   'cadence', 'states', 'link')),
}

# 'building_history' is not a failure: the funding board only publishes routes
# that stayed positive across most of the last day of scans, so a fresh install
# has nothing to say yet and must say that rather than "no opportunities".
FUNDING_STATUS = ('ok', 'building_history')

# A section may only carry items when its own scan is current. 'stale' and 'missing'
# exist precisely so the page can say "this source went quiet" instead of showing old
# numbers as though they were live; publishing items beside them defeats the point.
SOURCE_STATUS = ('fresh', 'empty', 'stale', 'missing', 'error')
PUBLISHABLE_STATUS = ('fresh', 'empty')

# The session state of the options book. A DOMAIN vocabulary, not a health one: these say
# what the book is doing, not whether the job ran. Named so test_status_vocabulary.py can
# prove it never collides with the health words the renderer suppresses on -- it once did
# not, and predictions.js rendered a book holding five live positions as "not reporting".
OPTIONS_SESSION_STATUS = ('armed', 'in_position', 'closed', 'no_session')


class Invalid(Exception):
    """A contract violation. Carries the operator-facing message."""


def require_number(where, key, val):
    # bool is an int subclass; True would sail through an isinstance(val, (int, float)).
    if type(val) is bool or not isinstance(val, (int, float)):
        raise Invalid(f'{where}.{key}={val!r} must be a JSON number, not {type(val).__name__}')
    return float(val)


def require_probability(where, key, val):
    num = require_number(where, key, val)
    if not 0.0 <= num <= 1.0:
        raise Invalid(f'{where}.{key}={val!r} must be a probability in [0, 1] '
                      f'(emit 0.68, not 68)')
    return num


def require_str(where, key, val):
    if not isinstance(val, str) or not val.strip():
        raise Invalid(f'{where}.{key}={val!r} must be a non-empty string')
    return val


def require_int(where, key, val):
    if type(val) is bool or not isinstance(val, int):
        raise Invalid(f'{where}.{key}={val!r} must be a JSON integer')
    return val


def parse_timestamp(stamp):
    """generated_at must carry an offset -- a naive stamp is silently wrong twice.

    The validator would have to guess UTC (mislabelling a run from any other zone as
    stale), and the browser's Date() parses a naive ISO string as *viewer-local*, so the
    published "Updated:" line would shift by every visitor's own UTC offset.
    """
    if not stamp:
        raise Invalid('generated_at is null/empty -- the generator did not actually run')
    try:
        gen = datetime.fromisoformat(str(stamp).replace('Z', '+00:00'))
    except ValueError:
        raise Invalid(f'generated_at {stamp!r} is not ISO 8601 '
                      f'(emit datetime.now(timezone.utc).isoformat())')
    if gen.tzinfo is None:
        raise Invalid(f'generated_at {stamp!r} has no UTC offset. Emit '
                      f'datetime.now(timezone.utc).isoformat() or a "Z" suffix -- a naive '
                      f'stamp renders in each visitor\'s own timezone.')
    return gen


def check_freshness(gen, now):
    age = now - gen
    if age > MAX_AGE:
        raise Invalid(f'generated_at is {age} old -- stale payload, refusing to publish. '
                      f'Stamp the moment the generator ran, not the slate date.')
    if age < -FUTURE_SLACK:
        raise Invalid(f'generated_at {gen.isoformat()} is in the future')


def check_date_string(where, key, val):
    require_str(where, key, val)
    try:
        date.fromisoformat(val)
    except ValueError:
        raise Invalid(f'{where}.{key}={val!r} must be an ISO date (YYYY-MM-DD)')


def check_optional_season_fields(data):
    if 'season_status' in data and data['season_status'] not in SEASON_STATUS:
        # The front end treats anything != 'in_season' as off-season, so a typo here
        # hides a live slate behind a "between seasons" message.
        raise Invalid(f'season_status={data["season_status"]!r} must be one of '
                      f'{list(SEASON_STATUS)} -- any other value forces the site into its '
                      f'off-season state and hides the slate')
    if 'next_season_start' in data and data['next_season_start'] is not None:
        check_date_string('<payload>', 'next_season_start', data['next_season_start'])
    if 'season_type' in data and data['season_type'] is not None:
        if data['season_type'] not in SEASON_TYPE:
            raise Invalid(f'season_type={data["season_type"]!r} must be one of {list(SEASON_TYPE)}')


def check_team_game(where, g, spread_required=True):
    away = require_str(where, 'away_team', g['away_team'])
    home = require_str(where, 'home_team', g['home_team'])
    pick = require_str(where, 'pick', g['pick'])
    if pick not in (away, home):
        raise Invalid(f'{where} pick {pick!r} is neither team ({away!r}/{home!r}) -- '
                      f'it must be byte-equal to away_team or home_team')

    prob = require_probability(where, 'ml_win_prob', g['ml_win_prob'])
    conf = require_probability(where, 'confidence', g['confidence'])
    if spread_required or g.get('pred_spread') is not None:
        # Optional for a spread-less sport, but never unchecked: a string here
        # would render as literal text in the meta line.
        require_number(where, 'pred_spread', g['pred_spread'])
    if g.get('pred_total') is not None:
        require_number(where, 'pred_total', g['pred_total'])

    # ml_win_prob is the HOME team's probability, so picking the side the model itself
    # rates as the underdog is a sign convention bug -- usually an away/home flip.
    if prob > 0.5 and pick != home:
        raise Invalid(f'{where}: ml_win_prob={prob} favours the home team {home!r} but '
                      f'pick is {pick!r}. ml_win_prob is the HOME win probability.')
    if prob < 0.5 and pick != away:
        raise Invalid(f'{where}: ml_win_prob={prob} favours the away team {away!r} but '
                      f'pick is {pick!r}. ml_win_prob is the HOME win probability.')

    # confidence is confidence in `pick`, i.e. max(p, 1-p) -- never below a coin flip.
    if conf < 0.5:
        raise Invalid(f'{where}: confidence={conf} is below 0.5. It is confidence in '
                      f'`pick`, i.e. max(ml_win_prob, 1 - ml_win_prob), not the home '
                      f'team\'s probability.')

    if g.get('kickoff') is not None:
        try:
            datetime.fromisoformat(str(g['kickoff']).replace('Z', '+00:00'))
        except ValueError:
            raise Invalid(f'{where}.kickoff={g["kickoff"]!r} is not ISO 8601')


def require_positive(where, key, val):
    num = require_number(where, key, val)
    if num <= 0:
        raise Invalid(f'{where}.{key}={val!r} must be greater than zero')
    return num


def check_deal(where, d):
    """A published opportunity. Every check here stops the page stating a falsehood."""
    require_str(where, 'address', d['address'])
    require_str(where, 'city', d['city'])
    state = require_str(where, 'state', d['state']).strip().upper()

    if state in NON_DISCLOSURE_STATES:
        raise Invalid(f'{where}: {state} is a non-disclosure state, so its comps carry '
                      f'LIST prices, not sale prices. discount_vs_comps would be a '
                      f'list-to-list comparison presented as a discount to market value. '
                      f'Filter these out in the generator.')

    score = require_number(where, 'score', d['score'])
    if not 0.0 <= score <= 100.0:
        raise Invalid(f'{where}.score={score} must be on the model\'s 0-100 scale')

    price = require_positive(where, 'list_price', d['list_price'])
    value = require_positive(where, 'comp_implied_value', d['comp_implied_value'])
    discount = require_number(where, 'discount_vs_comps', d['discount_vs_comps'])

    # The sign convention, enforced: positive means listed BELOW comparable value.
    # An inverted subtraction turns every bargain into a premium and still renders
    # a completely plausible-looking page.
    expected = (value - price) / value
    if abs(discount - expected) > DISCOUNT_TOLERANCE:
        raise Invalid(
            f'{where}: discount_vs_comps={discount} does not match '
            f'(comp_implied_value - list_price) / comp_implied_value = {expected:.4f}. '
            f'Positive means listed BELOW comparable value; check for a flipped '
            f'subtraction or a percent-vs-fraction mixup. Emit a fraction (0.47), '
            f'never a percent (47).')

    for key in ('reno_mid', 'sqft', 'year_built', 'beds', 'baths'):
        if d.get(key) is not None:
            require_number(where, key, d[key])
    if d.get('url') is not None:
        require_str(where, 'url', d['url'])
    flip = d.get('flip')
    if flip is not None:
        # The detail page prints the comp range and count beside the flip return.
        if require_int(where, 'comps', d.get('comps')) < 1:
            raise Invalid(f'{where}.comps={d["comps"]}: a flip return needs at least one comparable sale')
        check_interval(where, 'value range', [d.get('value_low'), d.get('value_high')])
        for key in ('arv_conservative', 'arv_target', 'reno_high'):
            require_positive(f'{where}.flip', key, flip.get(key))
        check_interval(f'{where}.flip', 'roi range', [flip.get('roi_downside'), flip.get('roi')])
    rental = d.get('rental')
    if rental is not None:
        w = f'{where}.rental'
        require_positive(w, 'monthly_rent', rental.get('monthly_rent'))
        if require_int(w, 'rent_comps', rental.get('rent_comps')) < 1:
            raise Invalid(f'{w}.rent_comps={rental["rent_comps"]}: a rent estimate needs at least one comp')
        for k in ('cap_rate', 'cash_on_cash', 'dscr', 'tax_annual', 'hoa_annual'):
            require_number(w, k, rental.get(k))
        # The page prints the source beside each cost so an assumed figure is not read as the listing's.
        for k in ('tax_source', 'hoa_source'):
            if rental.get(k, 'assumed') not in ('assumed', 'listing') + ('parcel',) * (k == 'tax_source'):
                raise Invalid(f'{w}.{k}={rental[k]!r} must be assumed or listing' + ' or parcel' * (k == 'tax_source'))
        for i, s in enumerate(rental.get('rent_sensitivity') or []):
            for k in ('rent_change', 'cap_rate', 'cash_on_cash', 'dscr'):
                require_number(f'{w}.rent_sensitivity[{i}]', k, s.get(k))


def check_business(where, b):
    """A published acquisition candidate. Each check stops the page asserting
    something the screen does not actually support."""
    require_str(where, 'title', b['title'])
    require_str(where, 'source', b['source'])
    # The feed publishes links, so a row without one is a dead end on the page.
    require_str(where, 'url', b['url'])

    # Membership is tested BEFORE the non-empty check: the empty label is itself a
    # refused type, and the refused message tells a generator author what to do
    # about it where "must be a non-empty string" does not.
    raw_type = b['cash_flow_type']
    cf_type = raw_type.strip() if isinstance(raw_type, str) else raw_type
    if cf_type in REFUSED_CASH_FLOW_TYPES:
        raise Invalid(
            f'{where}.cash_flow_type={cf_type!r} is a refused earnings label -- the '
            f'screener will not score it, so it cannot be published as an opportunity. '
            f'Its multiple is not comparable to a vetted earnings stream and on a page '
            f'ranked by discount it would rank first. Filter it in the generator.')
    cf_type = require_str(where, 'cash_flow_type', raw_type).strip()
    if cf_type not in SCORABLE_CASH_FLOW_TYPES:
        raise Invalid(f'{where}.cash_flow_type={cf_type!r} is not one of '
                      f'{sorted(SCORABLE_CASH_FLOW_TYPES)}')

    price = require_positive(where, 'asking_price', b['asking_price'])
    cash_flow = require_positive(where, 'cash_flow', b['cash_flow'])
    multiple = require_positive(where, 'multiple', b['multiple'])
    fair_value = require_positive(where, 'fair_value', b['fair_value'])
    discount = require_number(where, 'discount', b['discount'])
    score = require_number(where, 'score', b['score'])

    # `multiple` is derived from two numbers published right beside it, so a
    # disagreement means the page is showing a ratio that contradicts its own figures.
    expected_multiple = price / cash_flow
    if abs(multiple - expected_multiple) > MULTIPLE_TOLERANCE:
        raise Invalid(f'{where}: multiple={multiple} does not match asking_price / '
                      f'cash_flow = {expected_multiple:.4f}')

    # The sign convention, enforced: positive means priced BELOW the band for this
    # listing's earnings type and size. A flipped subtraction turns every premium into
    # a bargain and still renders a completely plausible page.
    expected_discount = 1.0 - (multiple / fair_value)
    if abs(discount - expected_discount) > DISCOUNT_TOLERANCE:
        raise Invalid(
            f'{where}: discount={discount} does not match 1 - (multiple / fair_value) '
            f'= {expected_discount:.4f}. Positive means priced BELOW the fair-value '
            f'band; check for a flipped subtraction or a percent-vs-fraction mixup. '
            f'Emit a fraction (0.47), never a percent (47).')

    # A published row must actually be a candidate. The screener's own history is the
    # reason this is checked at the boundary: trait bonuses used to be additive, so
    # absentee/recurring/online keywords manufactured a positive score on businesses
    # priced at or above fair value -- 297 of 640 flagged rows were >= their band.
    if multiple >= fair_value:
        raise Invalid(f'{where}: multiple={multiple} is at or above its fair_value band '
                      f'({fair_value}), so it is not a discount and must not be '
                      f'published as an opportunity')
    if discount <= 0:
        raise Invalid(f'{where}: discount={discount} must be positive for a published '
                      f'opportunity')
    if score <= 0:
        raise Invalid(f'{where}: score={score} must be positive -- a zero score means '
                      f'the listing is at or above its band')

    # The score prices trend_multiple, so a published row sits below its band on it too.
    if b.get('trend_multiple') is not None and \
            require_positive(where, 'trend_multiple', b['trend_multiple']) >= fair_value:
        raise Invalid(f'{where}: trend_multiple={b["trend_multiple"]} is at or above its '
                      f'fair_value band ({fair_value}); on trend-adjusted profit it is no discount')

    if type(b.get('vetted')) is not bool:
        raise Invalid(f'{where}.vetted={b.get("vetted")!r} must be a JSON boolean. It '
                      f'means the source screened the P&L, NOT that anyone audited it.')

    traits = b.get('traits', [])
    if not isinstance(traits, list):
        raise Invalid(f'{where}.traits must be a list')
    if b.get('dscr') is not None:
        require_number(where, 'dscr', b['dscr'])
    by_rate = [v for k in ('minus_1pt', 'base', 'plus_1pt') if (v := (b.get('dscr_by_rate') or {}).get(k)) is not None]
    for v in by_rate:
        require_number(where, 'dscr_by_rate', v)
    # A cheaper loan covers better; an order other than this is a mislabelled column.
    if by_rate != sorted(by_rate, reverse=True):
        raise Invalid(f'{where}.dscr_by_rate={b["dscr_by_rate"]} does not fall as the rate rises')
    if b.get('operated') not in (None, 'owner', 'manager'):
        raise Invalid(f'{where}.operated={b["operated"]!r} must be owner or manager')
    for t in traits:
        if t not in BUSINESS_TRAITS:
            raise Invalid(f'{where}.traits contains {t!r}; expected one of '
                          f'{sorted(BUSINESS_TRAITS)}')


def check_business_counts(data, published):
    """The screen summary is the page's honesty about what it looked at.

    These counts are what let a reader see that 97 rows were refused rather than
    silently dropped, so an inconsistent set is worse than no set at all.
    """
    screened = require_int('<payload>', 'screened', data['screened'])
    scored = require_int('<payload>', 'scored', data['scored'])
    refused = require_int('<payload>', 'refused', data['refused'])
    flagged = require_int('<payload>', 'flagged', data['flagged'])
    for key, val in (('screened', screened), ('scored', scored),
                     ('refused', refused), ('flagged', flagged)):
        if val < 0:
            raise Invalid(f'<payload>.{key}={val} cannot be negative')

    if scored + refused > screened:
        raise Invalid(f'scored ({scored}) + refused ({refused}) exceeds screened '
                      f'({screened}) -- every scored or refused listing was screened')
    if flagged > scored:
        raise Invalid(f'flagged ({flagged}) exceeds scored ({scored}) -- a listing '
                      f'cannot be below its band without having been scored')
    if published > flagged:
        raise Invalid(f'{published} businesses published but only {flagged} flagged -- '
                      f'the page would be showing rows the screen did not flag')

    sources = data['sources']
    if not isinstance(sources, list):
        raise Invalid('sources must be a list of per-source count objects')
    totals = {'listings': 0, 'refused': 0, 'flagged': 0}
    for i, s in enumerate(sources):
        where = f'sources[{i}]'
        if not isinstance(s, dict):
            raise Invalid(f'{where} must be an object')
        require_str(where, 'name', s.get('name'))
        for key in ('listings', 'scored', 'refused', 'flagged'):
            if key not in s:
                raise Invalid(f'{where} missing {key!r}')
            require_int(where, key, s[key])
        for key in totals:
            totals[key] += s[key]
    if totals['listings'] != screened:
        raise Invalid(f'per-source listings sum to {totals["listings"]} but screened is '
                      f'{screened}')
    if totals['flagged'] != flagged:
        raise Invalid(f'per-source flagged sum to {totals["flagged"]} but flagged is '
                      f'{flagged}')


def check_track_record(tr):
    """Optional, but if the page is going to quote the model's skill it must be real."""
    if tr is None:
        return
    if not isinstance(tr, dict):
        raise Invalid('track_record must be an object or null')
    where = 'track_record'
    for key in ('resolved', 'spearman', 'ci_low', 'ci_high'):
        if key not in tr:
            raise Invalid(f'{where} is present but missing {key!r} -- emit null instead '
                          f'of a partial record')
    resolved = require_int(where, 'resolved', tr['resolved'])
    if resolved < 30:
        raise Invalid(f'{where}.resolved={resolved} is below 30. Emit track_record=null '
                      f'rather than quoting a correlation that is noise at that size.')
    rho = require_number(where, 'spearman', tr['spearman'])
    lo = require_number(where, 'ci_low', tr['ci_low'])
    hi = require_number(where, 'ci_high', tr['ci_high'])
    for key, val in (('spearman', rho), ('ci_low', lo), ('ci_high', hi)):
        if not -1.0 <= val <= 1.0:
            raise Invalid(f'{where}.{key}={val} must be a correlation in [-1, 1]')
    if not lo <= rho <= hi:
        raise Invalid(f'{where}: spearman={rho} is outside its own CI [{lo}, {hi}]')
    for key in ('mean_edge', 'median_edge', 'share_below_comp_value'):
        if tr.get(key) is not None:
            require_number(where, key, tr[key])
    quintiles = tr.get('by_quintile')
    if quintiles is not None:
        for i, q in enumerate(quintiles):
            for key in ('score_low', 'score_high', 'mean_edge'):
                require_number(f'{where}.by_quintile[{i}]', key, q.get(key))
            require_int(f'{where}.by_quintile[{i}]', 'n', q.get('n'))
        # Each row is printed with its own count; together they are the same sold listings.
        if sum(q['n'] for q in quintiles) != resolved:
            raise Invalid(f'{where}.by_quintile counts sum to {sum(q["n"] for q in quintiles)}, '
                          f'not resolved={resolved}')


# Minimum games before an accuracy may be quoted at all, per sport. It is not one
# number because the sports are not one size: MLB plays 2,430 games a season, so 100 is
# a fortnight; the NFL plays 272, so a 100-game floor would mean no record until week 7
# of every season and none at all in the first six weeks a feed exists. 10 is most of a
# single NFL week, which is the smallest honest unit here. The floor exists
# to stop a number that is pure noise being read as skill -- below FRAGILE_SAMPLE the
# front end is required to say so in the same breath as the number.
MIN_TRACK_GAMES = {'mlb': 100, 'nfl': 10}
FRAGILE_SAMPLE = 100


def check_mlb_track_record(tr, sport='mlb'):
    """
    MLB's record is accuracy against a baseline, not a rank correlation.

    Deliberately a different shape from check_track_record: forcing an accuracy
    into a `spearman` field would be a false statement about what was measured.
    The calibration pair is the load-bearing part -- accuracy over the -110
    break-even of 0.524 is not an edge when the confident picks are lopsided
    matchups a book prices at short odds, so a page that quotes the model's
    skill has to be able to show realized against stated.
    """
    if tr is None:
        return
    if not isinstance(tr, dict):
        raise Invalid('track_record must be an object or null')
    where = 'track_record'
    for key in ('n_games', 'accuracy', 'baseline_accuracy', 'mcnemar_p_vs_baseline'):
        if key not in tr:
            raise Invalid(f'{where} is present but missing {key!r} -- emit null '
                          f'instead of a partial record')
    n = require_int(where, 'n_games', tr['n_games'])
    floor = MIN_TRACK_GAMES.get(sport, FRAGILE_SAMPLE)
    if n < floor:
        raise Invalid(f'{where}.n_games={n} is below {floor} for {sport}. Emit '
                      f'track_record=null rather than quoting an accuracy that is '
                      f'noise at that size.')
    acc = require_probability(where, 'accuracy', tr['accuracy'])
    base = require_probability(where, 'baseline_accuracy', tr['baseline_accuracy'])
    pval = require_probability(where, 'mcnemar_p_vs_baseline', tr['mcnemar_p_vs_baseline'])

    # beats_baseline is what the page would headline, so it may not disagree
    # with the two numbers next to it.
    if 'beats_baseline' in tr:
        claim = tr['beats_baseline']
        if not isinstance(claim, bool):
            raise Invalid(f'{where}.beats_baseline must be a boolean')
        truth = pval < 0.05 and acc > base
        if claim != truth:
            raise Invalid(
                f'{where}.beats_baseline={claim} contradicts accuracy={acc} vs '
                f'baseline={base} at p={pval}. It is true only when the model is '
                f'both better AND significant at p<0.05.')

    stated = tr.get('high_conf_stated')
    realized = tr.get('high_conf_realized')
    if (stated is None) != (realized is None):
        raise Invalid(f'{where}: high_conf_stated and high_conf_realized must be '
                      f'published together -- realized accuracy without the '
                      f'confidence it was stated at is the misleading half')
    if stated is not None:
        st = require_probability(where, 'high_conf_stated', stated)
        rz = require_probability(where, 'high_conf_realized', realized)
        if tr.get('high_conf_n') is None:
            raise Invalid(f'{where}: high_conf_n is required alongside the '
                          f'confidence pair')
        require_int(where, 'high_conf_n', tr['high_conf_n'])
        if tr.get('calibration_gap') is not None:
            gap = require_number(where, 'calibration_gap', tr['calibration_gap'])
            if abs(gap - (rz - st)) > 5e-4:
                raise Invalid(f'{where}.calibration_gap={gap} is not '
                              f'high_conf_realized - high_conf_stated '
                              f'({rz} - {st} = {round(rz - st, 4)})')


def check_idea(where, item):
    require_str(where, 'ticker', item['ticker'])
    require_str(where, 'name', item['name'])

    ey = require_number(where, 'earnings_yield', item['earnings_yield'])
    if abs(ey) > MAX_EARNINGS_YIELD:
        raise Invalid(f'{where}.earnings_yield={ey} is outside +/-{MAX_EARNINGS_YIELD}. '
                      f'Emit a fraction (0.23), not a percent (23).')

    roc = require_number(where, 'return_on_capital', item['return_on_capital'])
    if abs(roc) > MAX_RETURN_ON_CAPITAL:
        raise Invalid(f'{where}.return_on_capital={roc} is outside '
                      f'+/-{MAX_RETURN_ON_CAPITAL}. Emit a fraction, not a percent.')

    cap = require_number(where, 'market_cap', item['market_cap'])
    if cap < MIN_MARKET_CAP:
        raise Invalid(f'{where}.market_cap={cap} is below {MIN_MARKET_CAP:.0f}. '
                      f'Market cap is in dollars, not millions.')

    rank = require_int(where, 'rank', item['rank'])
    if rank < 1:
        raise Invalid(f'{where}.rank={rank} must be 1-based')


SENTIMENT_DIRECTION = ('positive', 'negative', 'mixed', 'unknown')


def check_news_topic(where: str, t: dict) -> None:
    """One topic. Coverage is the measurement; sentiment is a coarse direction at most."""
    require_str(where, 'term', t['term'])
    arts = require_int(where, 'articles', t['articles'])
    srcs = require_int(where, 'sources', t['sources'])
    if srcs > arts:
        raise Invalid(f'{where}: sources={srcs} exceeds articles={arts}')
    if t['sentiment_direction'] not in SENTIMENT_DIRECTION:
        raise Invalid(f"{where}: sentiment_direction={t['sentiment_direction']!r} must "
                      f"be one of {SENTIMENT_DIRECTION}")
    # A numeric mean is allowed but must not be the only thing carried: the direction is
    # what the page shows, because the mean implies a precision VADER does not have here.
    if 'sentiment_mean' in t and t['sentiment_mean'] is not None:
        require_number(where, 'sentiment_mean', t['sentiment_mean'])


# Must match tracker.py's classifier exactly. It emits four labels and the contract
# listed three of them plus a 'none' nothing produces, so every payload carrying an
# unprofitable wallet was rejected and the feed sat six days stale behind a passing job.
WHALE_EDGE = ('late-window', 'late-window-small', 'broad', 'unprofitable-overall',
              'insufficient-history')


def check_whales_payload(data: dict) -> None:
    """The snapshot's own totals, and the sentence the project refuses to publish without."""
    w = data['window']
    if not isinstance(w, dict) or 'hours' not in w:
        raise Invalid('window must be an object with an hours field')
    m = data['markets']
    if not isinstance(m, dict):
        raise Invalid('markets must be an object')
    for key in ('resolved', 'late_flip'):
        require_int('markets', key, m[key])
    if m['late_flip'] > m['resolved']:
        raise Invalid(f"markets.late_flip={m['late_flip']} exceeds "
                      f"resolved={m['resolved']}")
    require_number('markets', 'traded_notional', m['traded_notional'])
    c = data.get('coverage')
    if c is not None:
        if require_int('coverage', 'priced', c.get('priced')) > require_int('coverage', 'expected_markets', c.get('expected_markets')):
            raise Invalid(f'coverage.priced={c["priced"]} exceeds expected_markets={c["expected_markets"]}')
        if c.get('oracle_checked') is not None:
            checked = require_int('coverage', 'oracle_checked', c['oracle_checked'])
            if not 0 <= require_int('coverage', 'oracle_disagree', c.get('oracle_disagree')) <= checked:
                raise Invalid(f'coverage.oracle_disagree={c["oracle_disagree"]} is not within '
                              f'0..oracle_checked={checked}')
    check_whales_record(data.get('track_record') or {})
    # The project looked for manipulation, did not find any, and deliberately carries no
    # manipulation field. If the page ever implies otherwise it will be because this
    # sentence went missing, so the contract refuses a payload without it.
    d = require_str('<payload>', 'disclaimer', data['disclaimer'])
    if 'NOT a manipulation report' not in d:
        raise Invalid('disclaimer must still state that this is NOT a manipulation '
                      'report -- that is the project\'s own finding')


def check_whales_record(tr: dict) -> None:
    """The verdict, the copy-trading study and the per-wallet test: each optional."""
    if tr.get('verdict') is not None:
        require_str('track_record', 'verdict', tr['verdict'])
    copy = tr.get('copy')
    if copy is not None:
        for k in ('days', 'delay_secs', 'missed'):
            require_int('track_record.copy', k, copy.get(k))
        if copy.get('excess_daily_t') is not None:
            require_number('track_record.copy', 'excess_daily_t', copy['excess_daily_t'])
        cells = [(k, copy.get(k)) for k in ('all', 'baseline')] + [
            (f'{dim}.{label}', c) for dim in ('by_price', 'by_secs') for label, c in (copy.get(dim) or {}).items()]
        for name, c in cells:
            if c is not None:
                w = f'track_record.copy.{name}'
                if require_int(w, 'n', c.get('n')) < 1:
                    raise Invalid(f'{w}.n={c["n"]}: a mean return needs at least one follow')
                require_number(w, 'mean_return', c.get('mean_return'))
                check_interval(w, 'ci95', c.get('ci95'))
    bw = tr.get('by_wallet')
    if bw is not None:
        examined = require_int('track_record.by_wallet', 'wallets_examined', bw.get('wallets_examined'))
        survive = require_int('track_record.by_wallet', 'survive_bonferroni', bw.get('survive_bonferroni'))
        if not isinstance(bw.get('best'), list) or len(bw['best']) > examined:
            raise Invalid('track_record.by_wallet.best must list at most wallets_examined wallets')
        for i, r in enumerate(bw['best']):
            w = f'track_record.by_wallet.best[{i}]'
            require_str(w, 'wallet', r.get('wallet'))
            if require_int(w, 'profitable', r.get('profitable')) > require_int(w, 'days', r.get('days')):
                raise Invalid(f'{w}.profitable={r["profitable"]} exceeds days={r["days"]}')
            require_number(w, 'net_pnl', r.get('net_pnl'))
            if r.get('roi') is not None:
                require_number(w, 'roi', r['roi'])
            require_probability(w, 'p_bonferroni', r.get('p_bonferroni'))
            check_corrected_p(w, r)
        # The page marks a wallet as surviving from its corrected p; the count must cover them.
        if sum(r['p_bonferroni'] < 0.05 for r in bw['best']) > survive:
            raise Invalid(f'track_record.by_wallet.survive_bonferroni={survive} is fewer than the listed wallets under 0.05')


def check_whale(where: str, t: dict) -> None:
    """One audited wallet. Every field here is measured, none is inferred."""
    require_str(where, 'wallet', t['wallet'])
    for key in ('trades', 'wins', 'losses', 'window_wins', 'window_losses'):
        if key in t and not isinstance(t[key], int):
            raise Invalid(f'{where}: {key} must be an integer')
    require_number(where, 'net_roi', t['net_roi'])
    # Two rates on the same denominator (decided positions): `win_rate` over the
    # wallet's whole career, `window_win_rate` over the 24h that shortlisted it.
    # Both are null when nothing resolved, which is a real state -- a wallet whose
    # positions are all still open has no rate, and rejecting the payload for it
    # would take the whole panel down for one unresolved trader.
    for key in ('win_rate', 'window_win_rate'):
        if t.get(key) is None:
            continue
        require_probability(where, key, t[key])
    # A rate must agree with the counts it claims to summarise; a mismatch means the
    # two were computed on different denominators and are not comparable.
    for rate, w, l in (('win_rate', 'wins', 'losses'),
                       ('window_win_rate', 'window_wins', 'window_losses')):
        if t.get(rate) is None or w not in t or l not in t:
            continue
        decided = t[w] + t[l]
        if decided and abs(float(t[rate]) - t[w] / decided) > 0.001:
            raise Invalid(f"{where}: {rate}={t[rate]} disagrees with "
                          f"{t[w]}W/{t[l]}L -- different denominators")
    if t['edge'] not in WHALE_EDGE:
        raise Invalid(f"{where}: edge={t['edge']!r} must be one of {WHALE_EDGE}")
    # The wallet address must be truncated. Publishing a full address on a portfolio
    # page points a crowd at one identifiable trader over behaviour the project itself
    # concluded was legal and unremarkable.
    if len(t['wallet']) > 24 or '...' not in t['wallet']:
        raise Invalid(f"{where}: wallet={t['wallet']!r} must be truncated (0xabc...1234)")


def check_funding_route(where, r):
    """A published route claims it was worth doing repeatedly, so check that.

    The generator only publishes routes that stayed net-positive across most of
    the last day's scans. If a non-positive or impossible route reaches here the
    persistence filter has broken, and that failure is invisible on the page --
    it just looks like a thin board.
    """
    require_str(where, 'base', r['base'])
    long_venue = require_str(where, 'long_venue', r['long_venue'])
    short_venue = require_str(where, 'short_venue', r['short_venue'])
    opp_type = require_str(where, 'type', r['type'])

    if opp_type not in ('spot-perp', 'perp-perp'):
        raise Invalid(f"{where}.type={opp_type!r} must be 'spot-perp' or 'perp-perp'")
    # A same-venue spot+perp is a real strategy; a same-venue perp+perp is a
    # position against itself and earns exactly nothing.
    if opp_type == 'perp-perp' and long_venue == short_venue:
        raise Invalid(f'{where} is perp-perp with both legs on {long_venue!r} -- '
                      f'that is a position against itself, not a carry')

    hold = require_int(where, 'min_hold_h', r['min_hold_h'])
    if hold < 1:
        raise Invalid(f'{where}.min_hold_h={hold} must be at least 1 hour')

    hits = require_int(where, 'hits', r['hits'])
    scans = require_int(where, 'scans', r['scans'])
    if hits < 1 or scans < 1:
        raise Invalid(f'{where} hits={hits} scans={scans} must both be >= 1')
    if hits > scans:
        raise Invalid(f'{where} hits={hits} exceeds scans={scans} -- a route cannot '
                      f'have been positive more often than it was looked at')

    apr = require_number(where, 'net_apr', r['net_apr'])
    at_hold = require_number(where, 'net_at_hold', r['net_at_hold'])
    if apr <= 0:
        raise Invalid(f'{where}.net_apr={apr} is not positive. Only routes that were '
                      f'worth doing get published, so a non-positive one means the '
                      f'persistence filter let a losing route through.')
    if at_hold <= 0:
        raise Invalid(f'{where}.net_at_hold={at_hold} is not positive but net_apr is '
                      f'{apr} -- these are the same return over different horizons '
                      f'and cannot disagree in sign')


def check_game_result(where, g):
    """The final score attached to a game that has already been played.

    `correct` is the field the page renders a hit/miss mark from, and it is derivable
    from the other three -- so it is checked against them rather than trusted. A
    generator that computed it from a stale pick would otherwise publish a green tick
    on a game it got wrong, which is the single worst thing this feed could do.
    """
    r = g.get('result')
    if r is None:
        return
    if not isinstance(r, dict):
        raise Invalid(f'{where}.result must be an object or absent')
    for key in ('away_pts', 'home_pts', 'winner', 'correct'):
        if key not in r:
            raise Invalid(f'{where}.result missing {key!r} -- omit result entirely '
                          f'rather than publishing a partial one')
    away = require_int(f'{where}.result', 'away_pts', r['away_pts'])
    home = require_int(f'{where}.result', 'home_pts', r['home_pts'])
    if away < 0 or home < 0:
        raise Invalid(f'{where}.result has a negative score')
    winner = require_str(f'{where}.result', 'winner', r['winner'])
    if winner not in (g['away_team'], g['home_team']):
        raise Invalid(f'{where}.result.winner={winner!r} is not one of the two teams')
    if away != home and winner != (g['home_team'] if home > away else g['away_team']):
        raise Invalid(f'{where}.result.winner={winner!r} contradicts the score '
                      f'{away}-{home}')
    if type(r['correct']) is not bool:
        raise Invalid(f'{where}.result.correct must be a boolean')
    if r['correct'] != (g['pick'] == winner):
        raise Invalid(f'{where}.result.correct={r["correct"]} contradicts pick='
                      f'{g["pick"]!r} against winner={winner!r}')


BET_STATUS = ('bet', 'pass', 'unpriced')
BET_RULES = ('value', 'every_pick')


def check_slate_bet(where, g):
    """The bet the value rule takes on a game, published before it is played.

    `status` is derivable from `edge`, and `team` from `selection`, so both are checked
    rather than trusted: a "bet" on a side with no edge is the claim this feed exists
    not to make -- unless the bet says its rule is `every_pick`, which backs the
    model's own pick at any price, and then it must be on the pick and never a pass.
    """
    b = g.get('bet')
    if b is None:
        return
    if not isinstance(b, dict) or b.get('status') not in BET_STATUS:
        raise Invalid(f'{where}.bet.status must be one of {list(BET_STATUS)}')
    if b['status'] == 'unpriced':
        return
    w = f'{where}.bet'
    if b.get('team') not in (g['away_team'], g['home_team']):
        raise Invalid(f'{w}.team={b.get("team")!r} is not one of the two teams')
    want = g.get('home_team_full') if b['team'] == g['home_team'] else g.get('away_team_full')
    if want and b.get('selection') != want:
        raise Invalid(f'{w}.selection={b.get("selection")!r} does not name team {b["team"]!r}')
    price = require_number(w, 'price', b.get('price'))
    if price <= 1.0:
        raise Invalid(f'{w}.price={price} is not a decimal price above 1.0')
    require_probability(w, 'model_prob', b.get('model_prob'))
    edge = require_number(w, 'edge', b.get('edge'))
    require_str(w, 'book', b.get('book'))
    try:
        datetime.fromisoformat(str(b.get('quoted_at')).replace('Z', '+00:00'))
    except ValueError:
        raise Invalid(f'{w}.quoted_at={b.get("quoted_at")!r} is not ISO 8601')
    rule = b.get('rule', 'value')
    if rule not in BET_RULES:
        raise Invalid(f'{w}.rule={rule!r} must be one of {list(BET_RULES)}')
    if rule == 'every_pick':
        if b['status'] != 'bet':
            raise Invalid(f'{w}: every_pick backs every priced game, got status={b["status"]!r}')
        if g.get('pick') and b['team'] != g['pick']:
            raise Invalid(f'{w}.team={b["team"]!r} is not the published pick {g["pick"]!r}')
    elif (b['status'] == 'bet') != (edge > 0):
        raise Invalid(f'{w}: status={b["status"]!r} contradicts edge={edge}')


def check_portfolio(port):
    """Real positions marked against live prices, published beside the screen.

    A ranking has no outcome, so a screen can look good indefinitely on its own. These
    are the entries actually taken off it, which is the only part that can be wrong in
    a way that costs something -- so the totals are checked against the rows.
    """
    if port is None:
        return
    if not isinstance(port, dict):
        raise Invalid('portfolio must be an object or null')
    rows = port.get('positions')
    if not isinstance(rows, list) or not rows:
        raise Invalid('portfolio.positions must be a non-empty list')
    for i, r in enumerate(rows):
        w = f'portfolio.positions[{i}]'
        require_str(w, 'ticker', r.get('ticker'))
        require_str(w, 'buy_date', r.get('buy_date'))
        check_date_string(w, 'buy_date', r['buy_date'])
        if type(r.get('open')) is not bool:
            raise Invalid(f'{w}.open must be a boolean')
        # A position with no fetchable quote must say so rather than be carried at
        # cost, which would score it as exactly flat and drag the total toward zero.
        if r.get('price_unavailable'):
            continue
        require_number(w, 'return_pct', r.get('return_pct'))
        require_number(w, 'pnl', r.get('pnl'))

    cost = require_number('portfolio', 'cost_basis', port.get('cost_basis'))
    value = require_number('portfolio', 'market_value', port.get('market_value'))
    if cost <= 0:
        raise Invalid('portfolio.cost_basis must be positive')
    ret = port.get('return_pct')
    if ret is not None:
        derived = (value - cost) / cost
        if abs(require_number('portfolio', 'return_pct', ret) - derived) > 0.0005:
            raise Invalid(f'portfolio.return_pct={ret} disagrees with market_value '
                          f'{value} against cost_basis {cost} (={derived:.4f})')
    excess = port.get('excess_return_pct')
    if excess is not None and ret is not None:
        bench = require_number('portfolio', 'benchmark_return_pct',
                               port.get('benchmark_return_pct'))
        if abs(excess - (ret - bench)) > 0.0005:
            raise Invalid(f'portfolio.excess_return_pct={excess} is not return_pct '
                          f'minus benchmark_return_pct')


def check_f1_entry(where, p):
    require_str(where, 'driver', p['driver'])
    require_number(where, 'predicted_pos', p['predicted_pos'])


# A paper book must never be published as though it were traded. Every number in
# these feeds comes from simulated fills with no queue position, and the page has to
# say so -- so the flag is required and required to be true, not merely allowed.
def check_book_payload(data, sport):
    """Payload-level checks for a live paper book."""
    if data.get('paper') is not True:
        raise Invalid(f'{sport}: paper must be true. These feeds are simulated fills '
                      f'on a paper account and may not be published as anything else')
    require_str('<payload>', 'account', data['account'])
    check_date_string('<payload>', 'started', data['started'])

    base = require_number('<payload>', 'starting_equity', data['starting_equity'])
    equity = require_number('<payload>', 'equity', data['equity'])
    if base <= 0:
        raise Invalid('starting_equity must be positive -- a return with no base '
                      'cannot be checked')
    ret = data.get('return_pct')
    if ret is not None:
        derived = (equity - base) / base
        if abs(require_number('<payload>', 'return_pct', ret) - derived) > 0.0005:
            raise Invalid(f'return_pct={ret} disagrees with equity {equity} against '
                          f'starting_equity {base} (={derived:.4f})')
    excess = data.get('excess_return_pct')
    if excess is not None and ret is not None:
        bench = require_number('<payload>', 'benchmark_return_pct',
                               data.get('benchmark_return_pct'))
        if abs(excess - (ret - bench)) > 0.0005:
            raise Invalid('excess_return_pct is not return_pct minus '
                          'benchmark_return_pct')

    curve = data.get('equity_curve')
    if curve is not None:
        if not isinstance(curve, list):
            raise Invalid('equity_curve must be a list')
        last = None
        for i, pt in enumerate(curve):
            if not isinstance(pt, dict) or 'date' not in pt or 'equity' not in pt:
                raise Invalid(f'equity_curve[{i}] needs date and equity')
            check_date_string(f'equity_curve[{i}]', 'date', pt['date'])
            require_number(f'equity_curve[{i}]', 'equity', pt['equity'])
            # Out-of-order points render as a line that doubles back on itself, which
            # reads as a crash rather than as bad data.
            if last is not None and pt['date'] < last:
                raise Invalid(f'equity_curve[{i}].date={pt["date"]} is before the '
                              f'previous point {last} -- the curve must be ascending')
            last = pt['date']

    # The whole reason the swing book exists is the gap between a backtest that says
    # the strategy loses and a live result. Publishing the live number without the
    # backtest beside it is how that framing quietly disappears.
    if sport == 'stock_levels':
        if not data['research'].get('note'):
            raise Invalid('research.note is required: the book publishes a record, not a claim')
        funded = [x for x in data['strategies'] if x.get('funded')]
        if not funded:
            raise Invalid('no strategy is funded -- publishing a book nothing trades')

    if sport == 'swing_book' and data.get('backtest') is not None:
        bt = data['backtest']
        if not isinstance(bt, dict):
            raise Invalid('backtest must be an object or null')
        for key in ('strategy_return', 'benchmark_return'):
            if key not in bt:
                raise Invalid(f'backtest is present but missing {key!r}')
        w = bt.get('walk_forward')
        if w is not None:
            if not 0 <= require_int('walk_forward', 'windows_beating_benchmark', w.get('windows_beating_benchmark')) \
                    <= require_int('walk_forward', 'windows', w.get('windows')) or w['windows'] < 1:
                raise Invalid(f'walk_forward: {w.get("windows_beating_benchmark")} of {w.get("windows")} windows is not a count')
            require_number('walk_forward', 'avg_edge', w.get('avg_edge'))


def check_level(where, lv):
    """One armed opening-range level.

    The buffer is the whole rule (Rulebook Sec.10): a trigger sitting inside the opening
    range would fire on exactly the marginal tag the buffer exists to reject, so a payload
    like that describes a different strategy than the one the page names.
    """
    require_str(where, 'symbol', lv['symbol'])
    hi = require_number(where, 'or_high', lv['or_high'])
    lo = require_number(where, 'or_low', lv['or_low'])
    lng = require_number(where, 'long_trigger', lv['long_trigger'])
    sht = require_number(where, 'short_trigger', lv['short_trigger'])
    require_number(where, 'width_pct', lv['width_pct'])
    require_number(where, 'gap_pct', lv['gap_pct'])
    require_int(where, 'rank', lv['rank'])
    if lo > hi:
        raise Invalid(f'{where}: or_low={lo} is above or_high={hi}')
    if lng <= hi:
        raise Invalid(f'{where}: long_trigger={lng} is not above or_high={hi}')
    if sht >= lo:
        raise Invalid(f'{where}: short_trigger={sht} is not below or_low={lo}')


def check_book_position(where, pos, long_only=True):
    require_str(where, 'ticker', pos['ticker'])
    for key in ('qty', 'avg_entry', 'price', 'market_value', 'pnl', 'return_pct'):
        require_number(where, key, pos[key])
    if pos['qty'] == 0 or (long_only and pos['qty'] < 0):
        raise Invalid(f'{where}.qty={pos["qty"]} -- these books are long only, and a '
                      f'zero or short quantity means the reconcile went wrong')
    if pos['avg_entry'] <= 0 or pos['price'] <= 0:
        raise Invalid(f'{where} has a non-positive price')


def check_fund_payload(data, sport):
    """A crypto paper fund: paper only, a return that matches its own equity and base,
    and counts that match the lists they summarise."""
    if data['paper'] is not True:
        raise Invalid('paper must be true -- these funds trade no real money, and the page says so')
    if data['fund'] != sport.removeprefix('crypto_fund_'):
        raise Invalid(f'fund={data["fund"]!r} published as {sport}')
    require_str('<payload>', 'strategy', data['strategy'])
    if data['started'] is not None:
        check_date_string('<payload>', 'started', data['started'])
    base = require_number('<payload>', 'starting_equity', data['starting_equity'])
    if base <= 0:
        raise Invalid('starting_equity must be positive -- a return with no base is unfalsifiable')
    eq = require_number('<payload>', 'equity', data['equity'])
    ret = require_number('<payload>', 'return_pct', data['return_pct'])
    if abs((eq / base - 1) - ret) > 1e-4:
        raise Invalid(f'return_pct={ret} does not match equity/starting_equity-1={eq / base - 1:.6f}')
    for k in ('realized_pnl', 'unrealized_pnl', 'fees', 'asleep_hours', 'excluded_hours'):
        require_number('<payload>', k, data[k])
    for k, lst in (('open_positions', 'positions'), ('closed_trades', 'closes')):
        n = require_int('<payload>', k, data[k])
        if not isinstance(data[lst], list):
            raise Invalid(f'{lst} must be a list')
        if k == 'open_positions' and n != len(data[lst]):
            raise Invalid(f'{k}={n} but {len(data[lst])} {lst} are listed')
    for key in ('equity_curve', 'daily'):
        if not isinstance(data[key], list):
            raise Invalid(f'{key} must be a list')
        for i, pt in enumerate(data[key]):
            require_str(f'{key}[{i}]', 'date', pt.get('date'))
            require_number(f'{key}[{i}]', 'equity', pt.get('equity'))
    for i, c in enumerate(data['closes']):
        require_str(f'closes[{i}]', 'coin', c.get('coin'))
        require_str(f'closes[{i}]', 'what', c.get('what'))
        require_number(f'closes[{i}]', 'pnl', c.get('pnl'))
    if not isinstance(data['settlement'], dict):
        raise Invalid('settlement must be an object')
    require_str('settlement', 'note', data['settlement'].get('note'))
    check_fund_extras(data)


def check_fund_extras(data):
    """Blocks the fund page draws when present: absent or null is fine, malformed is not."""
    for k in ('price_pnl', 'basis_pnl', 'funding_pnl'):
        if data.get(k) is not None:
            require_number('<payload>', k, data[k])
    bench = data.get('benchmark')
    if bench is not None:
        require_str('benchmark', 'name', bench.get('name'))
        dates = [require_str(f'benchmark.curve[{i}]', 'date', pt.get('date'))
                 for i, pt in enumerate(bench.get('curve') or [])]
        for i, pt in enumerate(bench.get('curve') or []):
            require_positive(f'benchmark.curve[{i}]', 'equity', pt.get('equity'))
        # The page walks this curve in step with the equity curve, so order is load-bearing.
        if dates != sorted(dates):
            raise Invalid('benchmark.curve must be ascending by date')
    eb = data.get('edge_by_bucket')
    if eb is not None:
        for k in ('trades', 'cells'):
            require_int('edge_by_bucket', k, eb.get(k))
        bar = require_number('edge_by_bucket', 'bonferroni_t', eb.get('bonferroni_t'))
        t_of = {}
        for i, r in enumerate(eb.get('rows') or []):
            where = f'edge_by_bucket.rows[{i}]'
            for k in ('by', 'bucket'):
                require_str(where, k, r.get(k))
            if require_int(where, 'n', r.get('n')) < 2:
                raise Invalid(f'{where}.n={r["n"]}: a t-stat needs at least two trades')
            for k in ('gross', 'net'):
                require_number(where, k, r.get(k))
            t_of[f'{r["by"]}={r["bucket"]}'] = require_number(where, 't', r.get('t'))
            check_interval(where, 'ci95', r.get('ci95'))
        if not isinstance(eb.get('survive_bonferroni'), list):
            raise Invalid('edge_by_bucket.survive_bonferroni must be a list')
        # The page calls these buckets evidence; one below the bar is a false claim.
        for name in eb['survive_bonferroni']:
            if abs(t_of.get(name, 0.0)) < bar:
                raise Invalid(f'edge_by_bucket: {name!r} is listed as surviving Bonferroni '
                              f'but its |t| is below {bar}')
    cf = data.get('counterfactuals')
    if cf is not None:
        require_str('counterfactuals', 'note', cf.get('note'))
        if not isinstance(cf.get('rows'), list) or not cf['rows']:
            raise Invalid('counterfactuals.rows must be a non-empty list')
        for i, r in enumerate(cf['rows']):
            where = f'counterfactuals.rows[{i}]'
            require_str(where, 'scenario', r.get('scenario'))
            if require_int(where, 'n', r.get('n')) < 1:
                raise Invalid(f'{where}.n={r["n"]} has no trades')
            for k in ('final_equity', 'net_per_trade'):
                require_number(where, k, r.get(k))
            if r.get('t') is not None:
                require_number(where, 't', r['t'])
            if require_number(where, 'max_drawdown_pct', r.get('max_drawdown_pct')) > 0:
                raise Invalid(f'{where}.max_drawdown_pct={r["max_drawdown_pct"]} cannot be positive')
        ss = cf.get('cooldown_split_sample')
        if not isinstance(ss, dict):
            raise Invalid('counterfactuals.cooldown_split_sample must be an object')
        for k in ('n_first', 'n_second', 'removed'):
            require_int('counterfactuals.cooldown_split_sample', k, ss.get(k))
        for k in ('chosen_hours', 'second_net', 'second_net_with_rule'):
            require_number('counterfactuals.cooldown_split_sample', k, ss.get(k))
        for k in ('removed_net_per_trade', 'removed_t'):
            if ss.get(k) is not None:
                require_number('counterfactuals.cooldown_split_sample', k, ss[k])
        if ss['removed'] and ss.get('removed_net_per_trade') is None:
            raise Invalid('counterfactuals.cooldown_split_sample removes trades but gives no net per trade')
    risk = data.get('risk') or {}
    if risk.get('drawdown_pct') is not None and require_number('risk', 'drawdown_pct', risk['drawdown_pct']) > 0:
        raise Invalid(f'risk.drawdown_pct={risk["drawdown_pct"]} is above zero: equity cannot sit above its own peak')
    if risk.get('sharpe_ci95') is not None:
        check_interval('risk', 'sharpe_ci95', risk['sharpe_ci95'])
        sharpe = require_number('risk', 'sharpe_annualized', risk.get('sharpe_annualized'))
        if not risk['sharpe_ci95'][0] <= sharpe <= risk['sharpe_ci95'][1]:
            raise Invalid(f'risk.sharpe_annualized={sharpe} is outside its own sharpe_ci95={risk["sharpe_ci95"]}')
    ks = risk.get('kill_switch')
    if ks is not None:
        if require_number('risk.kill_switch', 'at_drawdown_pct', ks.get('at_drawdown_pct')) >= 0:
            raise Invalid(f'risk.kill_switch.at_drawdown_pct={ks["at_drawdown_pct"]} must be a negative percentage')
        if ks.get('tripped') is not None:
            require_str('risk.kill_switch', 'tripped', ks['tripped'])
            for k in ('equity_then', 'pnl_since'):
                require_number('risk.kill_switch', k, ks.get(k))
    ex = data.get('exposure')
    if ex is not None:
        for k in ('gross_notional', 'largest_position_pct', 'venue_limit'):
            require_number('exposure', k, ex.get(k))
    ff = data.get('funding_forecast')
    if ff is not None:
        require_str('funding_forecast', 'since', ff.get('since'))
        for k in ('forecast', 'settled'):
            require_number('funding_forecast', k, ff.get(k))
        if ff.get('capture') is not None:
            require_number('funding_forecast', 'capture', ff['capture'])


def check_comparisons(block, tag=''):
    p_of = {}
    for c in block['comparisons']:
        where = f'{tag}{c.get("treatment")} vs {c.get("control")}'
        if c.get('p_value') is not None:
            p_of[where] = require_probability(where, 'p_value', c['p_value'])
            check_interval(where, 'ci', c.get('ci'))
            require_number(where, 'diff', c.get('diff'))
            if require_number(where, 'mde', c.get('mde')) < 0:
                raise Invalid(f'{where}.mde={c["mde"]} cannot be negative')
        if c.get('sessions_to_detect') is not None and require_int(where, 'sessions_to_detect', c['sessions_to_detect']) < 0:
            raise Invalid(f'{where}.sessions_to_detect={c["sessions_to_detect"]} cannot be negative')
    mc, where = block.get('multiple_comparisons'), f'{tag}multiple_comparisons'
    if mc is not None:
        require_int(where, 'tests', mc.get('tests'))
        for k in ('alpha', 'expected_false_positives'):
            require_number(where, k, mc.get(k))
        bar = require_probability(where, 'bonferroni_alpha', mc.get('bonferroni_alpha'))
        for k in ('nominal', 'survive_bonferroni'):
            if not isinstance(mc.get(k), list):
                raise Invalid(f'{where}.{k} must be a list')
        # The page tones a difference as real only for these; one above the bar is a false claim.
        for name in mc['survive_bonferroni']:
            if p_of.get(tag + name, 1.0) >= bar:
                raise Invalid(f'{where}: {name!r} is listed as surviving Bonferroni '
                              f'but its p-value is not below {bar}')


GRID_CHANGES = ('late', 'hold', 'thr2')


def check_grid(g):
    if not isinstance(g, dict) or not isinstance(g.get('effects'), list):
        raise Invalid('grid must be an object with an effects list')
    require_str('grid', 'started', g.get('started'))
    for k in ('cells', 'tests'):
        if require_int('grid', k, g.get(k)) < 1:
            raise Invalid(f'grid.{k}={g[k]} must be positive')
    require_probability('grid', 'bonferroni_alpha', g.get('bonferroni_alpha'))
    for e in g['effects']:
        if not isinstance(e, dict) or e.get('change') not in GRID_CHANGES:
            raise Invalid(f'grid effect change must be one of {list(GRID_CHANGES)}, got {e!r}')
        where = f'grid.{e["change"]}'
        require_str(where, 'note', e.get('note'))
        for k in ('pairs', 'units'):
            if require_int(where, k, e.get(k)) < 0:
                raise Invalid(f'{where}.{k}={e[k]} cannot be negative')
        if e.get('verdict') not in PAPER_VERDICTS:
            raise Invalid(f'{where}.verdict={e.get("verdict")!r} not in {list(PAPER_VERDICTS)}')
        if e.get('p_value') is not None:
            require_probability(where, 'p_value', e['p_value'])
        if e.get('ci') is not None:
            check_interval(where, 'ci', e['ci'])
        if e['verdict'] != 'collecting':
            # The page prints these for any effect past collecting.
            if e['units'] == 0:
                raise Invalid(f'{where}: verdict {e["verdict"]!r} on zero units')
            require_number(where, 'diff', e.get('diff'))
            check_interval(where, 'ci', e.get('ci'))
            require_probability(where, 'p_value', e.get('p_value'))
        if e.get('mde') is not None and require_number(where, 'mde', e['mde']) < 0:
            raise Invalid(f'{where}.mde={e["mde"]} cannot be negative')


def check_paper_power(data):
    """The power figures and P&L split the A/B page draws when present."""
    check_comparisons(data)
    if data.get('grid') is not None:
        check_grid(data['grid'])
    r = data.get('restated')
    if r is not None:
        # The page takes its verdicts from this block instead of the reported one.
        if not isinstance(r.get('comparisons'), list) or not isinstance(r.get('multiple_comparisons'), dict):
            raise Invalid('restated needs a comparisons list and a multiple_comparisons object')
        check_comparisons(r, 'restated.')
    for a in data['arms']:
        name = a.get('name', '<arm>')
        rs = a.get('restated')
        if rs is not None:
            gap = require_number(name, 'restated.ledger_gap', rs.get('ledger_gap'))
            if abs(require_number(name, 'restated.pnl', rs.get('pnl')) + gap - a['pnl']) > 0.02:
                raise Invalid(f'{name}: restated.pnl {rs["pnl"]} plus ledger_gap {gap} is not its reported pnl {a["pnl"]}')
            if not isinstance(rs.get('cumulative'), dict) or not rs['cumulative']:
                raise Invalid(f'{name}: restated.cumulative must map dates to dollars')
            for day, v in rs['cumulative'].items():
                require_number(name, f'restated.cumulative[{day}]', v)
            if abs(list(rs['cumulative'].values())[-1] - rs['pnl']) > 0.02:
                raise Invalid(f'{name}: restated.cumulative does not end at restated.pnl {rs["pnl"]}')
            if rs.get('pnl_per_unit') is not None:
                require_number(name, 'restated.pnl_per_unit', rs['pnl_per_unit'])
            if rs.get('pnl_per_unit_ci') is not None:
                check_interval(name, 'restated.pnl_per_unit_ci', rs['pnl_per_unit_ci'])
        d = a.get('decomposition')
        if d is not None:
            require_int(name, 'decomposition.horizon_s', d.get('horizon_s'))
            parts = sum(require_number(name, f'decomposition.{k}', d.get(k))
                        for k in ('spread', 'adverse', 'carry', 'unattributed'))
            if abs(parts - a['pnl']) > 0.05:
                raise Invalid(f'{name}: decomposition sums to {parts:.2f}, not its pnl {a["pnl"]}')
            if d.get('ledger_gap') is not None:
                require_number(name, 'decomposition.ledger_gap', d['ledger_gap'])
        inv = a.get('inventory')
        if inv is not None:
            for k in ('mean_abs', 'limit'):
                require_number(name, f'inventory.{k}', inv.get(k))
            require_probability(name, 'inventory.time_at_limit', inv.get('time_at_limit'))
        if a.get('fill_stats') is not None:
            require_number(name, 'fill_stats.median_age_s', a['fill_stats'].get('median_age_s'))
    for name, v in ((data.get('quote_uptime') or {}).get('quoting') or {}).items():
        require_probability('quote_uptime.quoting', name, v)


def check_roi_intervals(betting):
    """A flat-stake ROI is printed with its interval; one that excludes its own point
    estimate was computed on different bets."""
    for name in (None, 'every_pick', 'value_rule'):
        b = (betting or {}).get(name) if name else betting
        if b and b.get('roi_ci95') is not None:
            where = f'betting.{name}' if name else 'betting'
            check_interval(where, 'roi_ci95', b['roi_ci95'])
            if not b['roi_ci95'][0] <= b['roi'] <= b['roi_ci95'][1]:
                raise Invalid(f'{where}: roi={b["roi"]} is outside its own roi_ci95 {b["roi_ci95"]}')


def check_reliability(where, r):
    """Model and closing-line reliability side by side, each ECE beside its noise floor."""
    for side in ('model', 'market'):
        s = r.get(side)
        if not isinstance(s, dict) or not isinstance(s.get('buckets'), list):
            raise Invalid(f'{where}.{side} must be an object with a buckets list')
        for k in ('ece', 'ece_if_calibrated'):
            require_probability(f'{where}.{side}', k, s.get(k))
        for i, b in enumerate(s['buckets']):
            w = f'{where}.{side}.buckets[{i}]'
            require_str(w, 'bucket', b.get('bucket'))
            if require_int(w, 'n', b.get('n')) < 1:
                raise Invalid(f'{w}.n={b["n"]}: an empty bucket has no rate')
            for k in ('stated', 'won'):
                require_probability(w, k, b.get(k))


def check_close_age(m):
    """How old the "closing" quote is, and the market comparison inside each age window."""
    if m.get('median_close_age_minutes') is not None:
        require_int('track_record.market', 'median_close_age_minutes', m['median_close_age_minutes'])
    for i, r in enumerate(m.get('by_close_age') or []):
        w = f'track_record.market.by_close_age[{i}]'
        require_int(w, 'within_minutes', r.get('within_minutes'))
        if require_int(w, 'n', r.get('n')):
            for k in ('model_log_loss', 'market_log_loss', 'log_loss_diff', 'model_brier', 'market_brier'):
                require_number(w, k, r.get(k))
            check_interval(w, 'ci', [r.get('ci_low'), r.get('ci_high')])


def check_disagreement(d):
    n = require_int('disagreement', 'n', d.get('n'))
    tried = require_int('disagreement', 'subsets_tried', d.get('subsets_tried'))
    for k in ('interval', 'basis'):
        require_str('disagreement', k, d.get(k))
    if not isinstance(d.get('subsets'), list) or len(d['subsets']) > tried:
        raise Invalid(f'disagreement.subsets must list at most subsets_tried={tried} subsets')
    for i, s in enumerate(d['subsets']):
        w = f'disagreement.subsets[{i}]'
        require_str(w, 'subset', s.get('subset'))
        if not 1 <= require_int(w, 'n', s.get('n')) <= n:
            raise Invalid(f'{w}.n={s["n"]} is not between 1 and the {n} staked picks')
        require_probability(w, 'won', s.get('won'))
        for k in ('clv', 'roi'):
            require_number(w, k, s.get(k))
            check_interval(w, f'{k}_ci', s.get(f'{k}_ci'))
        # The page colours a surviving subset as a finding; the flag must be the intervals'.
        if s.get('survives') is not (s['clv_ci'][0] > 0 and s['roi_ci'][0] > 0):
            raise Invalid(f'{w}.survives={s.get("survives")!r} disagrees with its corrected intervals')


def check_published_sample(tr):
    s = tr.get('published_sample')
    if s is not None:
        for k in ('picks', 'dates', 'min_n'):
            require_int('track_record.published_sample', k, s.get(k))
        # The producer withholds the rate below min_n; a rate beside a short sample is a bug.
        if require_int('track_record.published_sample', 'n', s.get('n')) < s['min_n'] and tr.get('published') is not None:
            raise Invalid(f'track_record.published quotes a rate on n={s["n"]}, below min_n={s["min_n"]}')


def check_attribution(a):
    """A book against SPY and its own universe. Below min_days a comparison carries day counts only."""
    require_int('attribution', 'n_days', a.get('n_days'))
    require_int('attribution', 'min_days', a.get('min_days'))
    for k in ('max_drawdown_pct', 'turnover', 'realized_contribution_pct', 'unattributed_pct'):
        if a.get(k) is not None:
            require_number('attribution', k, a[k])
    for key in ('vs_spy', 'vs_equal_weight', 'vs_universe'):
        vs, where = a.get(key), f'attribution.{key}'
        if vs is None:
            continue
        require_int(where, 'n_days', vs.get('n_days'))
        if 'alpha_t' in vs:
            for k in ('return_pct', 'baseline_return_pct', 'excess_return_pct', 'beta', 'alpha_annual', 'alpha_t',
                      'tracking_error_annual', 'information_ratio'):
                require_number(where, k, vs.get(k))
            if abs(vs['return_pct'] - vs['baseline_return_pct'] - vs['excess_return_pct']) > 1e-3:
                raise Invalid(f'{where}.excess_return_pct is not return_pct less baseline_return_pct')
    for i, s in enumerate(a.get('by_sector') or []):
        where = f'attribution.by_sector[{i}]'
        require_str(where, 'sector', s.get('sector'))
        if 'contribution_pct' in s:
            require_number(where, 'contribution_pct', s['contribution_pct'])
            require_int(where, 'positions', s.get('positions'))
        else:
            for k in ('open_contribution_pct', 'realized_contribution_pct'):
                require_number(where, k, s.get(k))
    for i, c in enumerate(a.get('closed') or []):
        where = f'attribution.closed[{i}]'
        require_str(where, 'ticker', c.get('ticker'))
        require_int(where, 'exits', c.get('exits'))
        require_number(where, 'contribution_pct', c.get('contribution_pct'))
    if a.get('closed'):
        require_int('attribution', 'fills_recorded', a.get('fills_recorded'))
        require_str('attribution', 'fills_from', a.get('fills_from'))
    for i, c in enumerate(a.get('contribution') or []):
        require_str(f'attribution.contribution[{i}]', 'ticker', c.get('ticker'))
        require_number(f'attribution.contribution[{i}]', 'contribution_pct', c.get('contribution_pct'))


def check_corrected_p(where, x):
    """The page prints the corrected p beside the raw one; a correction cannot lower it."""
    if x.get('p_bonferroni') is not None:
        if require_probability(where, 'p_bonferroni', x['p_bonferroni']) < require_probability(where, 'p_value', x.get('p_value')):
            raise Invalid(f'{where}.p_bonferroni={x["p_bonferroni"]} is below its p_value={x["p_value"]}')
    elif x.get('p_value') is not None:
        require_probability(where, 'p_value', x['p_value'])


def check_event_study(e):
    require_str('event_study', 'ticker', e.get('ticker'))
    for leg in ('above', 'below', 'all'):
        g = e.get(leg)
        if not isinstance(g, dict) or require_int(f'event_study.{leg}', 'n', g.get('n')) < 1:
            raise Invalid(f'event_study.{leg} must carry its sample size n >= 1')
        require_number(f'event_study.{leg}', 'mean_return_pct', g.get('mean_return_pct'))
        require_probability(f'event_study.{leg}', 'up_pct / 100', require_number(f'event_study.{leg}', 'up_pct', g.get('up_pct')) / 100)
    require_number('event_study', 'diff_pct', e.get('diff_pct'))
    check_interval('event_study', 'diff_ci95_pct', e.get('diff_ci95_pct'))
    low, high = e['diff_ci95_pct']
    if e.get('significant') is not (low > 0 or high < 0):
        raise Invalid(f'event_study.significant={e.get("significant")!r} disagrees with its interval {e["diff_ci95_pct"]}')
    require_str('event_study', 'method', e.get('method'))
    check_corrected_p('event_study', e)
    if e.get('t') is not None:
        require_number('event_study', 't', e['t'])
    if e.get('p_bonferroni') is not None and require_int('event_study', 'specifications', e.get('specifications')) < 1:
        raise Invalid(f'event_study.specifications={e["specifications"]} must be at least 1')
    if e.get('retitled_copies') is not None and require_int('event_study', 'retitled_copies', e['retitled_copies']) < 0:
        raise Invalid(f'event_study.retitled_copies={e["retitled_copies"]} cannot be negative')
    if e.get('duplicate_rate_pct') is not None:
        require_probability('event_study', 'duplicate_rate_pct / 100',
                            require_number('event_study', 'duplicate_rate_pct', e['duplicate_rate_pct']) / 100)
    o = e.get('out_of_sample')
    if o is not None:
        where = 'event_study.out_of_sample'
        bar = require_number(where, 'bonferroni_t', o.get('bonferroni_t'))
        if not isinstance(o.get('horizons'), list) or not o['horizons']:
            raise Invalid(f'{where}.horizons must be a non-empty list')
        for i, h in enumerate(o['horizons']):
            w = f'{where}.horizons[{i}]'
            require_int(w, 'days', h.get('days'))
            require_number(w, 'slope_pct_per_decile', h.get('slope_pct_per_decile'))
            require_number(w, 't', h.get('t'))
            check_corrected_p(w, h)
            for j, d in enumerate(h.get('deciles') or []):
                require_int(f'{w}.deciles[{j}]', 'decile', d.get('decile'))
                require_number(f'{w}.deciles[{j}]', 'mean_abnormal_pct', d.get('mean_abnormal_pct'))
            if sum(require_int(f'{w}.deciles', 'n', d.get('n')) for d in h.get('deciles') or []) != require_int(w, 'n', h.get('n')):
                raise Invalid(f'{w}: the deciles do not add up to n={h["n"]}')
        # The page prints this sentence as the result; it cannot say "no edge" over a passing t.
        if require_str(where, 'verdict', o.get('verdict')).startswith('No edge') is any(abs(h['t']) > bar for h in o['horizons']):
            raise Invalid(f'{where}.verdict disagrees with its t-stats against bonferroni_t={bar}')


def check_f1_vs_grid(tr):
    """The starting-grid baseline, per race and in total. The page prints the baseline's
    podium count over the model's podium_slots, so the two must be scored on the same races."""
    races = tr.get('races') or []
    for i, r in enumerate(races):
        g = r.get('grid_baseline')
        if g is None:
            continue
        w = f'track_record.races[{i}].grid_baseline'
        if not 0 <= require_int(w, 'podium_hits', g.get('podium_hits')) <= 3:
            raise Invalid(f'{w}.podium_hits={g["podium_hits"]} must be 0 to 3')
        for k in ('mean_abs_position_error', 'spearman'):
            require_number(w, k, g.get(k))
    g = tr.get('vs_grid')
    if g is None:
        return
    w = 'track_record.vs_grid'
    require_str(w, 'baseline_label', g.get('baseline_label'))
    require_probability(w, 'baseline_winner_hit_rate', g.get('baseline_winner_hit_rate'))
    for k in ('baseline_mean_abs_position_error', 'baseline_mean_spearman', 'spearman_diff', 'spearman_diff_t'):
        require_number(w, k, g.get(k))
    if require_int(w, 'n_races', g.get('n_races')) != tr.get('races_scored'):
        raise Invalid(f'{w}.n_races={g["n_races"]} does not match races_scored={tr.get("races_scored")}')
    if not 0 <= require_int(w, 'baseline_podium_hits', g.get('baseline_podium_hits')) <= 3 * g['n_races']:
        raise Invalid(f'{w}.baseline_podium_hits={g["baseline_podium_hits"]} exceeds 3 per race')


def check_mlb_published(pr):
    """Calibration buckets, market log loss, bet cells and bankroll paths of the published picks."""
    if pr.get('calibration') is not None:
        if not isinstance(pr['calibration'], list):
            raise Invalid('published_record.calibration must be a list')
        for i, r in enumerate(pr['calibration']):
            w = f'published_record.calibration[{i}]'
            require_str(w, 'bucket', r.get('bucket'))
            require_int(w, 'n', r.get('n'))
            for k in ('stated', 'realized'):
                require_probability(w, k, r.get(k))
            check_interval(w, 'realized_ci95', r.get('realized_ci95'))
    v = pr.get('vs_market')
    if v is not None:
        w = 'published_record.vs_market'
        require_int(w, 'n', v.get('n'))
        for k in ('model_log_loss', 'market_log_loss', 'coin_flip_log_loss'):
            require_number(w, k, v.get(k))
        check_interval(w, 'diff_ci95', v.get('diff_ci95'))
        if abs(require_number(w, 'diff', v.get('diff')) - (v['model_log_loss'] - v['market_log_loss'])) > 0.001:
            raise Invalid(f'{w}.diff={v["diff"]} is not model_log_loss minus market_log_loss')
    b = pr.get('bet_breakdown')
    if b is not None:
        for cut in ('by_edge', 'by_side', 'by_price'):
            for i, r in enumerate(b.get(cut) or []):
                w = f'published_record.bet_breakdown.{cut}[{i}]'
                require_str(w, 'cell', r.get('cell'))
                require_int(w, 'n', r.get('n'))
                require_probability(w, 'hit_rate', r.get('hit_rate'))
                require_number(w, 'roi', r.get('roi'))
                check_interval(w, 'roi_ci95', r.get('roi_ci95'))
    k = pr.get('bankroll')
    if k is not None:
        require_int('published_record.bankroll', 'n', k.get('n'))
        require_number('published_record.bankroll', 'start', k.get('start'))
        for path in ('flat_100', 'quarter_kelly'):
            w = f'published_record.bankroll.{path}'
            if not isinstance(k.get(path), dict):
                raise Invalid(f'{w} must be an object')
            require_number(w, 'final', k[path].get('final'))
            require_probability(w, 'max_drawdown', k[path].get('max_drawdown'))


def check_interval(where, key, val):
    if not isinstance(val, list) or len(val) != 2:
        raise Invalid(f'{where}.{key}={val!r} must be [low, high]')
    low, high = (require_number(where, key, v) for v in val)
    if low > high:
        raise Invalid(f'{where}.{key}={val!r} has low above high')


def check_fund_position(where, pos):
    require_str(where, 'coin', pos['coin'])
    require_str(where, 'legs', pos['legs'])
    if require_number(where, 'margin', pos['margin']) < 0:
        raise Invalid(f'{where}.margin is negative')
    require_number(where, 'funding', pos['funding'])
    require_number(where, 'pnl', pos['pnl'])
    if pos.get('side') not in (None, 'long', 'short'):
        raise Invalid(f'{where}.side={pos.get("side")!r} must be long, short or null')

def check_contracts_payload(data):
    """Payload-level checks for the federal-lanes feed: the counters and the `open` list.

    The counters are not decoration. Every cadence on the page is an inference from how
    many days this machine has actually recorded, so a payload claiming observed
    recurrence off one snapshot is claiming something it cannot know.
    """
    check_date_string('<payload>', 'snapshot_date', data['snapshot_date'])
    snapshot_day = data['snapshot_date']

    snapshots = require_int('<payload>', 'snapshots', data['snapshots'])
    observing = require_int('<payload>', 'observing_snapshots', data['observing_snapshots'])
    tracked = require_int('<payload>', 'notices_tracked', data['notices_tracked'])
    if snapshots < 1:
        raise Invalid('snapshots=0 -- nothing has been recorded, so there is nothing to publish')
    if not 0 <= observing <= snapshots:
        raise Invalid(f'observing_snapshots={observing} must be between 0 and '
                      f'snapshots={snapshots}. It counts the snapshots that actually saw '
                      f'new data; re-ingesting an unchanged extract is not a day of history')
    if tracked < 1:
        raise Invalid('notices_tracked=0 with a payload to publish')

    # OBSERVED means "seen repeat across distinct snapshot days". With fewer than two
    # days of real history no lane can honestly carry it, whatever the generator said.
    if observing < MIN_OBSERVED_SOLICITATIONS:
        claimed = [i for i, l in enumerate(data['lanes'])
                   if isinstance(l, dict) and l.get('evidence') == 'OBSERVED']
        if claimed:
            raise Invalid(f'lanes{claimed} claim evidence=OBSERVED on only {observing} '
                          f'snapshot(s) with new data -- recurrence cannot have been '
                          f'observed yet')

    # closing_soon is the same notices re-sorted by deadline, so it is held to the same rules.
    for key in ('open', 'closing_soon'):
        notices = data[key] if key == 'open' else data.get(key, [])
        if not isinstance(notices, list):
            raise Invalid(f'{key} must be a list of currently-biddable notices')
        for i, n in enumerate(notices):
            where = f'{key}[{i}]'
            if not isinstance(n, dict):
                raise Invalid(f'{where} must be an object')
            missing = [k for k in ('title', 'office', 'group', 'deadline', 'access', 'link')
                       if k not in n]
            if missing:
                raise Invalid(f'{where} missing {missing}')
            check_open_notice(where, n, snapshot_day)
            if key == 'closing_soon':
                require_int(where, 'days_left', n.get('days_left'))

    v = data.get('fit_validation')
    if v is not None:
        n = require_int('fit_validation', 'n', v.get('n'))
        require_str('fit_validation', 'verdict', v.get('verdict'))
        if 'k' in v:
            k = require_int('fit_validation', 'k', v['k'])
            if not (require_int('fit_validation', 'top_k_hits', v.get('top_k_hits')) <= k <= n
                    and require_int('fit_validation', 'base_hits', v.get('base_hits')) <= n):
                raise Invalid(f'fit_validation: hits, k={k} and n={n} do not nest')
            for key in ('precision_at_k', 'base_rate'):
                require_probability('fit_validation', key, v.get(key))
            require_number('fit_validation', 'z', v.get('z'))
    if data.get('incumbents_note') is not None:
        require_str('<payload>', 'incumbents_note', data['incumbents_note'])


def check_lane(where, lane):
    """One recurring-buy lane. The evidence tier is the load-bearing field."""
    require_str(where, 'office', lane['office'])
    require_str(where, 'agency', lane['agency'])
    require_str(where, 'group', lane['group'])
    require_str(where, 'lane', lane['lane'])
    check_sam_link(where, lane['link'])

    evidence = require_str(where, 'evidence', lane['evidence'])
    if evidence not in EVIDENCE_TIERS:
        raise Invalid(f'{where}: evidence={evidence!r} must be one of {EVIDENCE_TIERS} -- '
                      f'the page words each tier differently and cannot render an '
                      f'unknown one without overstating it')

    n = require_int(where, 'solicitations', lane['solicitations'])
    if n < 1:
        raise Invalid(f'{where}: solicitations={n} -- a lane nothing was seen in is not a lane')
    if evidence == 'OBSERVED' and n < MIN_OBSERVED_SOLICITATIONS:
        raise Invalid(f'{where}: evidence=OBSERVED on {n} solicitation(s). OBSERVED asserts '
                      f'this machine watched the buy REPEAT; emit a weaker tier instead')

    states = lane['states']
    if not isinstance(states, list):
        raise Invalid(f'{where}: states must be a list of two-letter codes')
    for i, st in enumerate(states):
        require_str(f'{where}.states[{i}]', 'value', st)

    # cadence may be '' (unknown), but if a cadence is claimed it has to be backed by a
    # measured gap. "biweekly" with no cadence_days is a label with nothing behind it.
    cadence = lane['cadence']
    if not isinstance(cadence, str):
        raise Invalid(f'{where}: cadence={cadence!r} must be a string ("" when unknown)')
    if not isinstance(lane.get('office_awards', []), list):
        raise Invalid(f'{where}.office_awards must be a list')
    if lane.get('awards_n') is not None:
        n = require_int(where, 'awards_n', lane['awards_n'])
        require_str(where, 'top_awardee', lane.get('top_awardee'))
        # The top vendor won at least one of the n awards.
        if n < 1 or not 1 / n - 0.001 <= require_probability(where, 'top_awardee_share', lane.get('top_awardee_share')):
            raise Invalid(f'{where}: top_awardee_share={lane["top_awardee_share"]} is under one award in awards_n={n}')
        if lane.get('median_award') is not None:
            require_number(where, 'median_award', lane['median_award'])
    for j, a in enumerate(lane.get('office_awards', [])):
        w = f'{where}.office_awards[{j}]'
        require_str(w, 'awardee', a.get('awardee'))
        if a.get('amount') is not None:
            require_number(w, 'amount', a['amount'])
        check_date_string(w, 'date', a.get('date'))
        if not isinstance(a.get('lane_solicitation'), bool):
            raise Invalid(f'{w}.lane_solicitation={a.get("lane_solicitation")!r} must be true or false')
    if cadence and lane.get('cadence_days') is None:
        raise Invalid(f'{where}: cadence={cadence!r} claimed with cadence_days=null -- '
                      f'emit the measured gap or emit no cadence')


def check_open_notice(where, n, snapshot_day):
    """One notice presented as biddable RIGHT NOW."""
    require_str(where, 'title', n['title'])
    require_str(where, 'office', n['office'])
    check_sam_link(where, n['link'])
    check_date_string(where, 'deadline', n['deadline'])

    if not isinstance(n.get('set_aside', ''), str):
        raise Invalid(f'{where}.set_aside={n["set_aside"]!r} must be a string')
    if n.get('fit_reasons') is not None:
        require_number(where, 'fit', n.get('fit'))
        if not isinstance(n['fit_reasons'], list) or not all(isinstance(r, str) and r for r in n['fit_reasons']):
            raise Invalid(f'{where}.fit_reasons must be a list of non-empty strings')
    if not isinstance(n.get('incumbents', []), list):
        raise Invalid(f'{where}.incumbents must be a list')
    for j, a in enumerate(n.get('incumbents', [])):
        require_str(f'{where}.incumbents[{j}]', 'awardee', a.get('awardee'))
        if a.get('amount') is not None:
            require_number(f'{where}.incumbents[{j}]', 'amount', a['amount'])
        if a.get('end_date') is not None:
            check_date_string(f'{where}.incumbents[{j}]', 'end_date', a['end_date'])

    access = require_str(where, 'access', n['access'])
    if access not in REACHABLE_ACCESS:
        raise Invalid(f'{where}: access={access!r} must be one of {REACHABLE_ACCESS}. A '
                      f'set-aside needing formal certification is not biddable by a '
                      f'self-cert bidder and must not be published as an opportunity')

    # Compared against the payload's own snapshot date rather than the wall clock, so
    # the check is about generator correctness and cannot fail on a midnight race.
    if n['deadline'] < snapshot_day:
        raise Invalid(f'{where}: deadline={n["deadline"]} already closed as of '
                      f'snapshot_date={snapshot_day} -- publishing it as open is the '
                      f'one thing this panel must never do')


def check_sam_link(where, link):
    require_str(where, 'link', link)
    if not link.startswith(SAM_LINK_PREFIX):
        raise Invalid(f'{where}: link={link!r} must point at {SAM_LINK_PREFIX}...')


def check_source_section(where, sec):
    """One per-source section of the opportunities board."""
    status = require_str(where, 'status', sec['status'])
    if status not in SOURCE_STATUS:
        raise Invalid(f'{where}: status={status!r} must be one of {SOURCE_STATUS}')
    require_str(where, 'source', sec['source'])
    require_str(where, 'label', sec['label'])
    # Every section carries a caveat by construction. The board mixes sources whose
    # numbers mean very different things, and several generators feeding it exist to
    # warn about their own output -- dropping the caveat is how a page ends up
    # presenting a momentum ranking as a trade signal.
    require_str(where, 'caveat', sec['caveat'])

    items = sec['opportunities']
    if not isinstance(items, list):
        raise Invalid(f'{where}: opportunities must be a list')
    if items and status not in PUBLISHABLE_STATUS:
        raise Invalid(f'{where}: status={status!r} but {len(items)} item(s) published; '
                      f'a section outside {PUBLISHABLE_STATUS} must show nothing')

    for i, item in enumerate(items):
        iw = f'{where}.opportunities[{i}]'
        if not isinstance(item, dict):
            raise Invalid(f'{iw} must be an object')
        missing = [k for k in ('title', 'metric_value', 'metric_display') if k not in item]
        if missing:
            raise Invalid(f'{iw} missing {missing}')
        require_str(iw, 'title', item['title'])
        require_str(iw, 'metric_display', item['metric_display'])
        # metric_value is what the section is sorted by. A string here sorts
        # lexicographically and silently reorders the board.
        require_number(iw, 'metric_value', item['metric_value'])



def check_paper_ab(data):
    if data['paper'] is not True:
        raise Invalid('paper A/B payloads must be paper=true; nothing here trades real money')
    if data['status'] not in PAPER_STATUS:
        raise Invalid(f'status={data["status"]!r} must be one of {list(PAPER_STATUS)}')
    for k in ('headline',):
        if not isinstance(data[k], str) or not data[k].strip():
            raise Invalid(f'{k} must be a non-empty string')
    for k in ('caveats', 'kill_criteria'):
        if not isinstance(data[k], list) or not data[k]:
            raise Invalid(f'{k} must be a non-empty list')
    need = require_int('<payload>', 'min_units_for_verdict', data['min_units_for_verdict'])
    roles = [a.get('role') for a in data['arms'] if isinstance(a, dict)]
    if data['arms'] and roles.count('control') != 1:
        raise Invalid(f'exactly one arm must be the control, got roles {roles}')
    for c in data['comparisons']:
        if c.get('verdict') not in PAPER_VERDICTS:
            raise Invalid(f'comparison verdict {c.get("verdict")!r} not in {list(PAPER_VERDICTS)}')
        # A verdict published on a sample below the size fixed in advance is the exact
        # failure this feed exists to avoid.
        units = max((a.get('units') or 0) for a in data['arms']) if data['arms'] else 0
        if c['verdict'] != 'collecting' and units < need:
            raise Invalid(f'verdict {c["verdict"]!r} published on {units} {data["unit"]}s, '
                          f'below the pre-registered {need}')
        if data['status'] == 'collecting' and c['verdict'] != 'collecting':
            raise Invalid('status=collecting but a comparison carries a verdict')
    check_paper_power(data)
    daily = data.get('daily', [])
    if not isinstance(daily, list):
        raise Invalid('daily must be a list')
    dates = []
    for i, d in enumerate(daily):
        if not isinstance(d, dict) or not isinstance(d.get('pnl'), dict) or 'date' not in d:
            raise Invalid(f'daily[{i}] needs a date and a pnl object')
        for n, v in d['pnl'].items():
            if isinstance(v, bool) or not isinstance(v, (int, float)):
                raise Invalid(f'daily[{i}].pnl.{n} must be a number')
        dates.append(d['date'])
    if dates != sorted(set(dates)):
        raise Invalid('daily must be strictly ascending by date')
    for a in data['arms']:
        for k in ('fills', 'units'):
            require_int(a.get('name', '<arm>'), k, a[k])
        for k in ('pnl', 'size'):
            if isinstance(a[k], bool) or not isinstance(a[k], (int, float)):
                raise Invalid(f'{a.get("name")}.{k} must be a number')

def validate(sport, data, now=None):
    """Raise Invalid on the first contract violation. Returns the item list on success."""
    now = now or datetime.now(timezone.utc)
    if sport not in SPECS:
        raise Invalid(f'unknown sport {sport!r}')
    required, list_key, item_keys = SPECS[sport]

    if not isinstance(data, dict):
        raise Invalid('top level must be an object')

    missing = [k for k in required if k not in data]
    if missing:
        raise Invalid(f'missing required keys {missing}')

    check_freshness(parse_timestamp(data['generated_at']), now)
    check_optional_season_fields(data)

    if sport == 'funding':
        if data['status'] not in FUNDING_STATUS:
            raise Invalid(f'status={data["status"]!r} must be one of {list(FUNDING_STATUS)}')
        seen = require_int('<payload>', 'scans_seen', data['scans_seen'])
        if seen < 0:
            raise Invalid(f'scans_seen={seen} cannot be negative')
        # "Still building history" and "nothing is worth doing" are different
        # claims and the page renders them differently. Publishing a board while
        # status says the history is too thin to judge asserts both at once.
        if data['status'] == 'building_history' and data['opportunities']:
            raise Invalid(f'status=building_history but {len(data["opportunities"])} '
                          f'opportunities are published -- the page would show a board '
                          f'while saying it has no basis for one')
    elif sport == 'nba':
        check_date_string('<payload>', 'date', data['date'])
        pr = data.get('published_record') or {}
        check_roi_intervals(pr.get('betting'))
        if (pr.get('market') or {}).get('reliability') is not None:
            check_reliability('published_record.market.reliability', pr['market']['reliability'])
        if pr.get('disagreement') is not None:
            check_disagreement(pr['disagreement'])
    elif sport == 'mlb':
        check_date_string('<payload>', 'date', data['date'])
        check_mlb_track_record(data.get('track_record'))
        check_roi_intervals((data.get('published_record') or {}).get('betting'))
        check_mlb_published(data.get('published_record') or {})
    elif sport == 'nfl':
        # Same shape as mlb's, and checked by the same function on purpose: both are
        # "accuracy against a baseline, plus calibration of the confident picks", and
        # two copies of that rule would drift.
        check_mlb_track_record(data.get('track_record'), sport='nfl')
        check_roi_intervals((data.get('track_record') or {}).get('betting'))
        check_close_age((data.get('track_record') or {}).get('market') or {})
        require_int('<payload>', 'season', data['season'])
        week = require_int('<payload>', 'week', data['week'])
        if not 1 <= week <= 25:
            raise Invalid(f'week={week} is out of range (1-18 regular, 19+ playoffs)')
    elif sport == 'business_hunter':
        f = data.get('financing')
        if f is not None:
            for key in ('equity_share', 'rate'):
                require_probability('financing', key, f.get(key))
            for key in ('years', 'manager_salary', 'min_dscr'):
                require_positive('financing', key, f.get(key))
        check_business_counts(data, len(data['businesses'])
                              if isinstance(data.get('businesses'), list) else 0)
    elif sport == 'real_estate':
        markets = data['markets']
        if not isinstance(markets, list):
            raise Invalid('markets must be a list of "City, ST" strings')
        for i, m in enumerate(markets):
            require_str(f'markets[{i}]', 'value', m)
        missing = data.get('markets_missing', [])
        if not isinstance(missing, list):
            raise Invalid('markets_missing must be a list of "City, ST" strings')
        for i, m in enumerate(missing):
            if require_str(f'markets_missing[{i}]', 'value', m) in markets:
                raise Invalid(f'markets_missing[{i}]={m!r} is also in markets: scanned or not, not both')
        check_track_record(data.get('track_record'))
        for i, m in enumerate(data.get('market_trends') or []):
            where = f'market_trends[{i}]'
            require_str(where, 'market', m.get('market'))
            if not isinstance(m.get('months'), list):
                raise Invalid(f'{where}.months must be a list')
            for x in m['months']:
                check_date_string(where, 'month', f'{x.get("month")}-01')
                if require_int(where, 'sales', x.get('sales')) < 1:
                    raise Invalid(f'{where}: a month with no sales has no ratio to publish')
                require_positive(where, 'sale_to_list', x.get('sale_to_list'))
    elif sport == 'opportunities':
        require_str('<payload>', 'methodology', data['methodology'])
        keys = [x.get('source') for x in data['sources'] if isinstance(x, dict)]
        if len(set(keys)) != len(keys):
            raise Invalid(f'duplicate source keys in sources: {keys}')
    elif sport == 'options_levels':
        if data['paper'] is not True:
            raise Invalid('paper must be true: this book may not be published as anything else')
        if data['gate_mode'] not in ('observe', 'strict'):
            raise Invalid(f"gate_mode={data['gate_mode']!r} must be 'observe' or 'strict'")
        if data['status'] not in OPTIONS_SESSION_STATUS:
            raise Invalid(f"status={data['status']!r} is not a known session state")
        for key in ('day', 'performance'):
            if not isinstance(data[key], dict):
                raise Invalid(f'{key} must be an object')
        require_number('<payload>', 'equity', data['equity'])
        require_number('<payload>', 'starting_equity', data['starting_equity'])
        require_number('day', 'realized_pnl', data['day']['realized_pnl'])
        perf = data['performance']
        require_number('performance', 'realized_pnl', perf['realized_pnl'])
        # A hit rate off a handful of trades is noise presented as a statistic, so the
        # generator publishes null until the sample is worth quoting. Enforce the range
        # when it is present, and allow the null.
        hr = perf.get('hit_rate')
        if hr is not None:
            require_probability('performance', 'hit_rate', hr)
        closed = require_int('performance', 'closed', perf['closed'])
        wins = require_int('performance', 'wins', perf['wins'])
        if wins > closed:
            raise Invalid(f'performance.wins={wins} exceeds closed={closed}')
        if not isinstance(data['trades'], list):
            raise Invalid('trades must be a list')
        for i, t in enumerate(data['trades']):
            where = f'trades[{i}]'
            if not isinstance(t, dict):
                raise Invalid(f'{where} must be an object')
            require_str(where, 'symbol', t.get('symbol'))
            if t.get('status') not in TRADE_STATES:
                raise Invalid(f'{where}: status={t.get("status")!r} not in '
                              f'{sorted(TRADE_STATES)}')
            # A closed trade with no realised number renders a blank where a P&L belongs,
            # which reads as break-even rather than as unknown.
            if t['status'] == 'closed' and t.get('realized_pnl') is None:
                raise Invalid(f'{where}: closed trade has no realized_pnl')
        bt = data['backtest']
        if not isinstance(bt, dict) or not str(bt.get('note', '')).strip():
            raise Invalid('backtest.note is required: this strategy tested negative and '
                          'the page has to say so on every load')
    elif sport == 'magicformula':
        check_date_string('<payload>', 'universe_pulled', data['universe_pulled'])
        if data.get('next_snapshot_due') is not None:
            check_date_string('<payload>', 'next_snapshot_due', data['next_snapshot_due'])
        size = require_int('<payload>', 'universe_size', data['universe_size'])
        screened = require_int('<payload>', 'screened', data['screened'])
        if not 0 <= screened <= size:
            raise Invalid(f'screened={screened} must be between 0 and '
                          f'universe_size={size}')
        check_portfolio(data.get('portfolio'))
        sectors = data.get('sectors')
        if sectors is not None:
            if sum(require_int('sectors', s, n) for s, n in sectors.items()) != len(data['ideas']):
                raise Invalid(f'sectors count {sum(sectors.values())} names, but {len(data["ideas"])} ideas are published')
        changes = data.get('changes')
        if changes is not None:
            check_date_string('changes', 'since', changes.get('since'))
            for key in ('entered', 'left'):
                if not isinstance(changes.get(key), list):
                    raise Invalid(f'changes.{key} must be a list of tickers')
                for t in changes[key]:
                    require_str('changes', key, t)
        tr = data.get('track_record') or {}
        if tr.get('cohorts_ahead') is not None and not 0 <= require_int(
                'track_record', 'cohorts_ahead', tr['cohorts_ahead']) <= len(tr.get('cohorts') or []):
            raise Invalid(f'track_record.cohorts_ahead={tr["cohorts_ahead"]} exceeds the cohorts published')
    elif sport == 'contracts':
        check_contracts_payload(data)
    elif sport == 'stock_levels':
        check_book_payload(data, sport)
        if not isinstance(data['strategies'], list) or not data['strategies']:
            raise Invalid('strategies must be a non-empty list')
        for st in data['strategies']:
            for k in ('name', 'alloc_pct', 'funded'):
                if k not in st:
                    raise Invalid(f'strategy entry missing {k!r}')
        if not isinstance(data['research'], dict):
            raise Invalid('research must be an object')
        for i, s in enumerate((data.get('tca') or {}).get('by_size') or []):
            where = f'tca.by_size[{i}]'
            require_str(where, 'bucket', s.get('bucket'))
            if require_int(where, 'orders', s.get('orders')) < 1:
                raise Invalid(f'{where}.orders={s["orders"]}: a bucket with no orders has no slippage')
            for k in ('max_notional', 'slippage_bps'):
                require_number(where, k, s.get(k))
            if s.get('t_stat') is not None:
                require_number(where, 't_stat', s['t_stat'])
    elif sport in ('crypto_fund_carry', 'crypto_fund_drift'):
        check_fund_payload(data, sport)
    elif sport in ('swing_book', 'mf_book'):
        check_book_payload(data, sport)
        if data.get('attribution') is not None:
            check_attribution(data['attribution'])
    elif sport in ('pm_btc_paper', 'kalshi_mm_paper'):
        check_paper_ab(data)
    elif sport == 'polymarket_whales':
        check_whales_payload(data)
    elif sport == 'news':
        require_int('<payload>', 'window_hours', data['window_hours'])
        require_int('<payload>', 'articles_in_window', data['articles_in_window'])
        c = require_str('<payload>', 'caveat', data['caveat'])
        if 'not by sentiment' not in c:
            raise Invalid('caveat must still say the ranking is not by sentiment -- '
                          'that is what stops the page reading as a sentiment index')
        if data.get('event_study') is not None:
            check_event_study(data['event_study'])
    elif sport == 'f1':
        require_int('<payload>', 'year', data['year'])
        require_str('<payload>', 'race_name', data['race_name'])
        check_f1_vs_grid(data.get('track_record') or {})
    elif sport == 'ad_capital':
        scanned = require_int('<payload>', 'scanned', data['scanned'])
        universe = require_int('<payload>', 'universe_size', data['universe_size'])
        if not 0 < scanned <= universe:
            raise Invalid(f'scanned={scanned} must be between 1 and universe_size={universe}')
        if len(data['opportunities']) > require_int('<payload>', 'qualifying', data['qualifying']):
            raise Invalid('more opportunities published than qualified')
        check_published_sample(data.get('track_record') or {})
    else:
        # Was an `else` that assumed F1, so every feed added after it was silently
        # checked against F1's top-level keys and failed on a missing 'year'. An
        # unrecognised sport is a contract gap and must say so.
        raise Invalid(f'no top-level checks defined for sport={sport!r}; add a branch '
                      f'rather than letting it fall through')

    items = data[list_key]
    if not isinstance(items, list):
        raise Invalid(f'{list_key} must be a list')

    for i, item in enumerate(items):
        where = f'{list_key}[{i}]'
        if not isinstance(item, dict):
            raise Invalid(f'{where} must be an object')
        item_missing = [k for k in item_keys if k not in item]
        if item_missing:
            raise Invalid(f'{where} missing {item_missing}')
        if sport == 'opportunities':
            check_source_section(where, item)
        elif sport == 'contracts':
            check_lane(where, item)
        elif sport in ('crypto_fund_carry', 'crypto_fund_drift'):
            check_fund_position(where, item)
        elif sport in ('swing_book', 'mf_book', 'stock_levels'):
            # stock_levels is dollar-neutral: its shorts are the strategy, not a reconcile bug.
            check_book_position(where, item, long_only=sport != 'stock_levels')
        elif sport == 'options_levels':
            check_level(where, item)
        elif sport == 'f1':
            check_f1_entry(where, item)
        elif sport in ('pm_btc_paper', 'kalshi_mm_paper'):
            pass    # checked as a set in check_paper_ab: one control, typed numbers
        elif sport == 'polymarket_whales':
            check_whale(where, item)
        elif sport == 'news':
            check_news_topic(where, item)
        elif sport == 'funding':
            check_funding_route(where, item)
        elif sport == 'magicformula':
            check_idea(where, item)
        elif sport == 'business_hunter':
            check_business(where, item)
        elif sport == 'real_estate':
            check_deal(where, item)
        elif sport == 'ad_capital':
            require_str(where, 'ticker', item['ticker'])
            if isinstance(item['score'], bool) or not isinstance(item['score'], (int, float)):
                raise Invalid(f'{where}.score must be a number')
        elif sport == 'mlb':
            check_team_game(where, item, spread_required=False)
            check_game_result(where, item)
            check_slate_bet(where, item)
        else:
            check_team_game(where, item)
            if sport in ('nfl', 'nba'):
                check_game_result(where, item)
                check_slate_bet(where, item)

    if sport == 'magicformula':
        if len(items) > data['screened']:
            raise Invalid(f'{len(items)} ideas published but only {data["screened"]} '
                          f'names passed the screen')
        # A list labelled by rank that is not in rank order renders as a ranking that
        # is not one, and nothing about the output looks wrong.
        ranks = [item['rank'] for item in items]
        if ranks != sorted(ranks):
            raise Invalid(f'ideas are not in ascending rank order: {ranks}')

    return items


def main(argv):
    if len(argv) != 3:
        # Derived from SPECS, not typed: a hand-maintained list here silently
        # drops a feed every time two people add one at once.
        print('::error::usage: validate_predictions.py '
              '{' + '|'.join(sorted(SPECS)) + '} <candidate.json>')
        return 1
    sport, path = argv[1], argv[2]

    try:
        with open(path) as fh:
            data = json.load(fh)
    except Exception as exc:
        print(f'::error::{path}: not readable as JSON ({exc})')
        return 1

    try:
        items = validate(sport, data)
    except Invalid as exc:
        print(f'::error::{path}: {exc}')
        return 1

    list_key = SPECS[sport][1]
    # An empty slate is legitimate (off day, bye week) but should be deliberate, not a
    # silent generator failure -- so it is allowed and only logged.
    if not items:
        print(f'::notice::{path}: empty {list_key} -- publishing an explicit "no slate" payload')

    print(f'{path}: OK ({len(items)} {list_key}, generated {data["generated_at"]})')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
