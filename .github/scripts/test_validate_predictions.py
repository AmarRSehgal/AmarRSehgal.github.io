#!/usr/bin/env python3
"""Tests for the predictions contract gate.

    env -u PYTHONPATH python3.13 -m unittest discover -s .github/scripts -p 'test_*.py'

Four external model repos generate against validate_predictions.py, so a rule that
silently stops firing means a bad payload reaches the published site. Every case below
is a failure this gate has to keep catching; the "README example" cases assert the
documented payloads in predictions/README.md stay valid.
"""
import copy
import json
import pathlib
import unittest
from datetime import datetime, timedelta, timezone

from validate_predictions import (Invalid, check_attribution, check_close_age, check_event_study,
                                  check_published_sample, validate)

NOW = datetime(2026, 9, 9, 13, 4, 22, tzinfo=timezone.utc)
STAMP = '2026-09-09T13:04:22Z'

# Verbatim from predictions/README.md.
NFL = {
    'generated_at': STAMP, 'season': 2026, 'week': 1, 'season_type': 'regular',
    'season_status': 'in_season', 'next_season_start': '2026-09-10',
    'games': [{
        'kickoff': '2026-09-11T00:20:00Z', 'away_team': 'DAL', 'home_team': 'PHI',
        'away_team_full': 'Dallas Cowboys', 'home_team_full': 'Philadelphia Eagles',
        'pick': 'PHI', 'pred_spread': -6.5, 'pred_total': 47.5,
        'ml_win_prob': 0.68, 'confidence': 0.68,
    }],
}
NBA = {
    'generated_at': STAMP, 'date': '2026-10-22',
    'games': [{'away_team': 'BOS', 'home_team': 'NYK', 'pick': 'NYK',
               'pred_spread': -3.5, 'ml_win_prob': 0.63, 'confidence': 0.63}],
}
F1 = {
    'generated_at': STAMP, 'year': 2026, 'race_name': 'Italian Grand Prix',
    'predictions': [{'driver': 'Max Verstappen', 'predicted_pos': 1.4}],
}
REAL_ESTATE = {
    'generated_at': STAMP,
    'markets': ['Phoenix, AZ', 'Tampa, FL'],
    'track_record': {
        'resolved': 498, 'spearman': 0.309, 'ci_low': 0.227, 'ci_high': 0.386,
        'mean_edge': 0.0805, 'median_edge': 0.0823, 'share_below_comp_value': 0.6386,
    },
    'deals': [{
        'address': '926 W Cocopah St', 'city': 'Phoenix', 'state': 'AZ',
        'zip_code': '85007', 'score': 79.1, 'list_price': 270000,
        'comp_implied_value': 514009, 'discount_vs_comps': 0.4747,
        'property_type': 'SINGLE_FAMILY', 'beds': 2, 'baths': 2.0, 'sqft': 1512,
        'year_built': 1940, 'reno_scope': 'full', 'reno_mid': 149688,
        'comp_basis': '85007 SINGLE_FAMILY n=51 from sold prices',
        'rationale': '47% below single family comp median $/sqft', 'url': 'https://x',
    }],
}


BUSINESS_HUNTER = {
    'generated_at': STAMP,
    'sources': [
        {'name': 'empireflippers', 'listings': 184, 'scored': 184, 'refused': 0,
         'flagged': 86},
        {'name': 'flippa', 'listings': 99, 'scored': 0, 'refused': 97, 'flagged': 0},
    ],
    'screened': 283,
    'scored': 184,
    'refused': 97,
    'flagged': 86,
    'bands': [{'population': 'online', 'cash_flow_type': 'SDE',
               'rungs': [{'below': None, 'multiple': 2.5}]}],
    'businesses': [{
        'title': 'Food & Beverages - Amazon FBA #94642', 'source': 'empireflippers',
        'url': 'https://empireflippers.com/listing/94642/', 'state': 'ONLINE',
        'city': '', 'asking_price': 96077, 'cash_flow': 164700,
        'cash_flow_type': 'SDE', 'multiple': 0.58, 'fair_value': 2.5,
        'discount': 0.768, 'score': 62.6, 'vetted': True, 'traits': ['online'],
    }],
}


def payload(base, **top):
    d = copy.deepcopy(base)
    d.update(top)
    return d


CONTRACTS = {
    'generated_at': STAMP, 'snapshot_date': '2026-09-09',
    'snapshots': 15, 'observing_snapshots': 14, 'days_since_new_data': 0,
    'notices_tracked': 71086,
    'lanes': [{
        'office': 'DLA TROOP SUPPORT', 'agency': 'DEPT OF DEFENSE',
        'group': 'Subsistence/FOOD',
        'lane': 'fresh bread bakery products support dow troop customers el paso tx zone',
        'evidence': 'OBSERVED', 'solicitations': 2, 'cadence': 'biweekly',
        'cadence_days': 11, 'cadence_source': 'dates', 'regularity': None,
        'span_days': 11, 'next_expected': '2026-09-12', 'open_deadline': '',
        'states': ['TX'],
        'link': 'https://sam.gov/opp/41d78351541d486da71e43bc4a7b337b/view',
    }],
    'open': [{
        'sol': 'W912L9-26-Q-0042', 'title': '129th Tumbler Cups',
        'office': 'W7MX USPFO ACTIVITY CAANG 129', 'group': 'Food prep/serving equip',
        'state': 'CA', 'deadline': '2026-09-14', 'access': 'small-biz',
        'link': 'https://sam.gov/opp/ba4deab90eac4d968095b250c3212031/view',
    }],
}


SWING_BOOK = {
    'generated_at': STAMP, 'account': 'PA1234ABCD', 'paper': True,
    'strategy': 'MultiFactorV3', 'started': '2026-09-15',
    'starting_equity': 100000.0, 'equity': 101250.0, 'cash': 12000.0,
    'return_pct': 0.0125, 'benchmark': 'SPY', 'benchmark_return_pct': 0.0080,
    'excess_return_pct': 0.0045, 'open_positions': 1,
    'equity_curve': [{'date': '2026-09-15', 'equity': 100000.0},
                     {'date': '2026-09-16', 'equity': 101250.0}],
    'backtest': {'strategy_return': 0.482865, 'benchmark_return': 1.45555},
    'positions': [{'ticker': 'PFE', 'qty': 300.0, 'avg_entry': 27.0, 'price': 27.72,
                   'market_value': 8316.0, 'pnl': 216.0, 'return_pct': 0.0267}],
}


OPTIONS_LEVELS = {
    'generated_at': STAMP, 'account': 'PA35ZGJSY8J9', 'paper': True,
    'started': '2026-09-14', 'starting_equity': 100000.0, 'equity': 100000.0,
    'status': 'armed', 'gate_mode': 'observe', 'universe_size': 574,
    'backtest': {'verdict': 'negative expectancy',
                 'note': 'Signal is ~0.019%/trade against a 0.09% cost hurdle.'},
    'day': {'taken': 1, 'closed': 1, 'open': 0, 'rejected': 0, 'unfilled': 0,
            'realized_pnl': -142.0, 'unrealized_pnl': 0.0, 'wins': 0, 'losses': 1},
    'performance': {'sessions': 3, 'trades': 4, 'closed': 3, 'wins': 1, 'losses': 2,
                    'hit_rate': None, 'realized_pnl': -318.0, 'equity': 99682.0,
                    'starting_equity': 100000.0, 'return_pct': -0.00318},
    'trades': [{'symbol': 'MRVL', 'side': 'long', 'status': 'closed',
                'realized_pnl': -142.0, 'rule_zero_passed': False}],
    'levels': [{'symbol': 'MRVL', 'or_high': 223.39, 'or_low': 213.63,
                'long_trigger': 224.85, 'short_trigger': 212.16,
                'width_pct': 0.0438, 'gap_pct': -0.0853, 'rank': 4}],
}


def game(base, **fields):
    d = copy.deepcopy(base)
    d['games'][0].update(fields)
    return d


class ContractBase(unittest.TestCase):
    def ok(self, sport, data):
        return validate(sport, data, now=NOW)

    def rejects(self, sport, data, contains):
        with self.assertRaises(Invalid) as cm:
            validate(sport, data, now=NOW)
        self.assertIn(contains, str(cm.exception))


class ReadmeExamples(ContractBase):
    def test_documented_payloads_validate(self):
        for sport, data in (('nfl', NFL), ('nba', NBA), ('f1', F1),
                            ('real_estate', REAL_ESTATE),
                            ('business_hunter', BUSINESS_HUNTER)):
            with self.subTest(sport=sport):
                self.assertEqual(len(self.ok(sport, data)), 1)

    def test_empty_slate_is_valid(self):
        # Off day / bye week / no race is a real statement, not a failure.
        self.assertEqual(self.ok('nfl', payload(NFL, games=[])), [])
        self.assertEqual(self.ok('nba', payload(NBA, games=[])), [])
        self.assertEqual(self.ok('f1', payload(F1, predictions=[])), [])
        # "nothing clears the bar right now" is a real statement too.
        self.assertEqual(self.ok('real_estate', payload(REAL_ESTATE, deals=[])), [])

    def test_optional_fields_may_be_omitted(self):
        minimal = payload(NFL, games=[{
            'away_team': 'DAL', 'home_team': 'PHI', 'pick': 'PHI',
            'pred_spread': -6.5, 'ml_win_prob': 0.68, 'confidence': 0.68}])
        for key in ('season_type', 'season_status', 'next_season_start'):
            minimal.pop(key, None)
        self.assertEqual(len(self.ok('nfl', minimal)), 1)


class Timestamp(ContractBase):
    def test_null_generated_at_rejected(self):
        # The state every one of the 70 failed 2026 runs would have published.
        self.rejects('nfl', payload(NFL, generated_at=None), 'did not actually run')

    def test_naive_timestamp_rejected(self):
        # Browsers parse a naive ISO string as viewer-local, so the published
        # "Updated:" line would shift by every visitor's own UTC offset.
        self.rejects('nfl', payload(NFL, generated_at='2026-09-09T13:04:22'), 'no UTC offset')

    def test_unparseable_timestamp_rejected(self):
        self.rejects('nfl', payload(NFL, generated_at='last tuesday'), 'not ISO 8601')

    def test_stale_timestamp_rejected(self):
        old = (NOW - timedelta(days=3)).isoformat()
        self.rejects('nfl', payload(NFL, generated_at=old), 'stale payload')

    def test_future_timestamp_rejected(self):
        ahead = (NOW + timedelta(days=2)).isoformat()
        self.rejects('nfl', payload(NFL, generated_at=ahead), 'in the future')

    def test_small_clock_skew_tolerated(self):
        ahead = (NOW + timedelta(minutes=20)).isoformat()
        self.assertEqual(len(self.ok('nfl', payload(NFL, generated_at=ahead))), 1)

    def test_non_utc_offset_accepted(self):
        self.assertEqual(len(self.ok('nfl', payload(NFL, generated_at='2026-09-09T09:04:22-04:00'))), 1)


class Pick(ContractBase):
    def test_pick_must_be_one_of_the_two_teams(self):
        self.rejects('nfl', game(NFL, pick='NYG'), 'is neither team')

    def test_pick_match_is_byte_equal(self):
        # The front end bolds the pick by exact string match, so 'phi' silently
        # renders a slate where no team is highlighted.
        self.rejects('nfl', game(NFL, pick='phi'), 'is neither team')
        self.rejects('nfl', game(NFL, pick='Philadelphia Eagles'), 'is neither team')

    def test_pick_must_agree_with_home_win_probability(self):
        # The away/home sign flip: model rates PHI at 0.68 but picks the underdog.
        self.rejects('nfl', game(NFL, pick='DAL'), 'HOME win probability')
        self.rejects('nfl', game(NFL, pick='PHI', ml_win_prob=0.32, confidence=0.68),
                     'HOME win probability')

    def test_away_pick_with_away_favoured_is_valid(self):
        self.assertEqual(len(self.ok('nfl', game(NFL, pick='DAL', ml_win_prob=0.32,
                                                 confidence=0.68))), 1)

    def test_pick_em_allows_either_side(self):
        for side in ('DAL', 'PHI'):
            self.assertEqual(len(self.ok('nfl', game(NFL, pick=side, ml_win_prob=0.5,
                                                     confidence=0.5))), 1)


class Numbers(ContractBase):
    def test_probability_must_not_be_a_percentage(self):
        self.rejects('nfl', game(NFL, ml_win_prob=68), 'probability in [0, 1]')

    def test_probability_must_be_a_number(self):
        self.rejects('nfl', game(NFL, ml_win_prob='0.68'), 'must be a JSON number')

    def test_booleans_are_not_numbers(self):
        self.rejects('nfl', game(NFL, pred_spread=True), 'must be a JSON number')

    def test_pred_spread_must_be_numeric(self):
        # null would render as "Spread: 0" -- a fabricated number, not a blank.
        self.rejects('nfl', game(NFL, pred_spread=None), 'must be a JSON number')
        self.rejects('nfl', game(NFL, pred_spread='-6.5'), 'must be a JSON number')

    def test_pred_total_checked_only_when_present(self):
        self.rejects('nfl', game(NFL, pred_total='47.5'), 'must be a JSON number')
        no_total = game(NFL)
        del no_total['games'][0]['pred_total']
        self.assertEqual(len(self.ok('nfl', no_total)), 1)

    def test_confidence_below_a_coin_flip_rejected(self):
        self.rejects('nfl', game(NFL, confidence=0.32), 'below 0.5')

    def test_bad_kickoff_rejected(self):
        self.rejects('nfl', game(NFL, kickoff='Sunday 8:20pm'), 'not ISO 8601')


class SeasonFields(ContractBase):
    def test_bogus_season_status_rejected(self):
        # The front end treats anything != 'in_season' as off-season, so a typo here
        # hides a live slate behind a "between seasons" message.
        self.rejects('nfl', payload(NFL, season_status='mid_season'), 'must be one of')
        self.rejects('nfl', payload(NFL, season_status='In_Season'), 'must be one of')

    def test_bogus_season_type_rejected(self):
        self.rejects('nfl', payload(NFL, season_type='regular season'), 'must be one of')

    def test_unparseable_next_season_start_rejected(self):
        # Renders as "resume when the season starts, early September NaN" otherwise.
        self.rejects('nfl', payload(NFL, next_season_start='September 2026'), 'ISO date')

    def test_week_range_enforced(self):
        self.rejects('nfl', payload(NFL, week=0), 'out of range')
        self.rejects('nfl', payload(NFL, week=40), 'out of range')
        self.rejects('nfl', payload(NFL, week='1'), 'must be a JSON integer')

    def test_nba_date_must_be_an_iso_date(self):
        self.rejects('nba', payload(NBA, date=None), 'non-empty string')
        self.rejects('nba', payload(NBA, date='10/22/2026'), 'ISO date')


class Structure(ContractBase):
    def test_missing_top_level_keys_rejected(self):
        for sport, base, key in (('nfl', NFL, 'week'), ('nba', NBA, 'date'),
                                 ('f1', F1, 'race_name')):
            with self.subTest(key=key):
                trimmed = {k: v for k, v in base.items() if k != key}
                self.rejects(sport, trimmed, f"missing required keys ['{key}']")

    def test_list_key_must_be_a_list(self):
        self.rejects('nfl', payload(NFL, games={}), 'must be a list')

    def test_items_must_be_objects(self):
        self.rejects('nfl', payload(NFL, games=['DAL @ PHI']), 'must be an object')

    def test_missing_per_item_keys_rejected(self):
        stripped = copy.deepcopy(NFL)
        del stripped['games'][0]['confidence']
        self.rejects('nfl', stripped, "missing ['confidence']")

    def test_unknown_sport_rejected(self):
        self.rejects('nhl', NFL, 'unknown sport')

    def test_top_level_must_be_an_object(self):
        self.rejects('nfl', [NFL], 'must be an object')


class Formula1(ContractBase):
    def test_driver_and_position_must_be_populated(self):
        self.rejects('f1', payload(F1, predictions=[{'driver': None, 'predicted_pos': 1.4}]),
                     'non-empty string')
        self.rejects('f1', payload(F1, predictions=[{'driver': 'VER', 'predicted_pos': None}]),
                     'must be a JSON number')

    def test_race_name_and_year_validated(self):
        self.rejects('f1', payload(F1, race_name=''), 'non-empty string')
        self.rejects('f1', payload(F1, year='2026'), 'must be a JSON integer')


class RealEstateDeals(ContractBase):
    """The published-opportunity payload. Each case is a falsehood on the page."""

    def deals(self, **over):
        d = copy.deepcopy(REAL_ESTATE['deals'][0])
        d.update(over)
        return payload(REAL_ESTATE, deals=[d])

    UNDERWRITING = {'comps': 51, 'value_low': 400000, 'value_high': 560000,
                    'flip': {'arv_conservative': 514009, 'arv_target': 560000, 'reno_low': 100000,
                             'reno_high': 200000, 'roi': 0.33, 'roi_downside': 0.09}}

    def test_underwriting_passes_and_must_be_ordered(self):
        self.ok('real_estate', self.deals(**self.UNDERWRITING))
        self.rejects('real_estate', self.deals(**{**self.UNDERWRITING, 'value_low': 600000}), 'low above high')
        self.rejects('real_estate', self.deals(**{**self.UNDERWRITING, 'comps': 0}), 'at least one comparable')
        flip = {**self.UNDERWRITING['flip'], 'roi_downside': 0.5}
        self.rejects('real_estate', self.deals(**{**self.UNDERWRITING, 'flip': flip}), 'low above high')

    def test_quintile_counts_must_sum_to_resolved(self):
        d = copy.deepcopy(REAL_ESTATE)
        d['track_record']['by_quintile'] = [{'score_low': 40, 'score_high': 60, 'n': 249, 'mean_edge': 0.05},
                                            {'score_low': 60, 'score_high': 80, 'n': 249, 'mean_edge': 0.11}]
        self.ok('real_estate', d)
        d['track_record']['by_quintile'][0]['n'] = 200
        self.rejects('real_estate', d, 'not resolved=498')

    def test_non_disclosure_state_deals_are_refused(self):
        # TX sold prices are not public record, so the model's comps hold LIST
        # prices there and discount_vs_comps is a list-to-list comparison. 7,281
        # of the model's stored deals are Texan and none may reach the page.
        for state in ('TX', 'MO', 'UT', 'tx'):
            with self.subTest(state=state):
                self.rejects('real_estate', self.deals(state=state, city='Dallas'),
                             'non-disclosure state')

    def test_disclosure_state_deals_pass(self):
        for state in ('AZ', 'FL', 'CA', 'NY'):
            with self.subTest(state=state):
                self.assertEqual(len(self.ok('real_estate', self.deals(state=state))), 1)

    def test_discount_must_match_the_numbers_it_is_derived_from(self):
        # An inverted subtraction turns every bargain into a premium and still
        # renders a page that looks entirely plausible.
        self.rejects('real_estate', self.deals(discount_vs_comps=-0.4747),
                     'does not match')
        # (514009 - 270000) / 514009 = 0.4747, not 0.9
        self.rejects('real_estate', self.deals(discount_vs_comps=0.9), 'does not match')

    def test_rounding_slack_is_allowed(self):
        self.assertEqual(len(self.ok('real_estate', self.deals(discount_vs_comps=0.4748))), 1)

    def test_percent_instead_of_fraction_is_refused(self):
        # Caught by the derivation check, whose message names this exact mixup --
        # a positive list_price makes the ratio strictly below 1, so a percent can
        # never agree with it.
        self.rejects('real_estate', self.deals(discount_vs_comps=47), 'never a percent')

    def test_price_and_value_must_be_positive_numbers(self):
        self.rejects('real_estate', self.deals(list_price=0), 'greater than zero')
        self.rejects('real_estate', self.deals(comp_implied_value=-1), 'greater than zero')
        self.rejects('real_estate', self.deals(list_price='270000'), 'must be a JSON number')
        self.rejects('real_estate', self.deals(comp_implied_value=None), 'must be a JSON number')

    def test_score_stays_on_the_models_scale(self):
        self.rejects('real_estate', self.deals(score=101), '0-100 scale')
        self.rejects('real_estate', self.deals(score=-1), '0-100 scale')
        self.rejects('real_estate', self.deals(score=True), 'must be a JSON number')

    def test_address_and_city_must_be_populated(self):
        self.rejects('real_estate', self.deals(address=''), 'non-empty string')
        self.rejects('real_estate', self.deals(city=None), 'non-empty string')

    def test_markets_must_be_a_list_of_strings(self):
        self.rejects('real_estate', payload(REAL_ESTATE, markets='Phoenix, AZ'),
                     'must be a list')
        self.rejects('real_estate', payload(REAL_ESTATE, markets=['']), 'non-empty string')

    def test_track_record_may_be_null_but_not_partial(self):
        self.assertEqual(len(self.ok('real_estate', payload(REAL_ESTATE, track_record=None))), 1)
        self.rejects('real_estate', payload(REAL_ESTATE, track_record={'resolved': 498}),
                     "missing 'spearman'")

    def test_track_record_below_thirty_resolved_is_refused(self):
        # The CLI refuses to draw a conclusion under 30; the page must not either.
        tr = dict(REAL_ESTATE['track_record'], resolved=12)
        self.rejects('real_estate', payload(REAL_ESTATE, track_record=tr), 'below 30')

    def test_correlations_must_be_correlations(self):
        tr = dict(REAL_ESTATE['track_record'], spearman=30.9)
        self.rejects('real_estate', payload(REAL_ESTATE, track_record=tr), 'in [-1, 1]')

    def test_spearman_must_lie_inside_its_own_ci(self):
        tr = dict(REAL_ESTATE['track_record'], ci_low=0.4, ci_high=0.5)
        self.rejects('real_estate', payload(REAL_ESTATE, track_record=tr),
                     'outside its own CI')

    def test_shared_rules_still_apply(self):
        self.rejects('real_estate', payload(REAL_ESTATE, generated_at=None),
                     'did not actually run')
        self.rejects('real_estate', payload(REAL_ESTATE, generated_at='2026-09-09T13:04:22'),
                     'no UTC offset')
        stale = (NOW - timedelta(hours=9)).isoformat()
        self.rejects('real_estate', payload(REAL_ESTATE, generated_at=stale), 'stale payload')



class GameResults(ContractBase):
    """A result attached to a played game. `correct` drives a hit/miss mark on the
    page and is derivable from the other fields, so it is checked against them --
    a green tick on a game the model got wrong is the worst thing this feed could do."""

    def played(self, **over):
        d = copy.deepcopy(payload(NFL))
        res = {'away_pts': 10, 'home_pts': 13, 'winner': 'PHI', 'correct': True}
        res.update(over)
        d['games'][0]['result'] = res
        return d

    def test_result_is_optional(self):
        self.ok('nfl', payload(NFL))

    def test_played_game_validates(self):
        self.ok('nfl', self.played())

    def test_correct_must_agree_with_pick_and_winner(self):
        self.rejects('nfl', self.played(correct=False), 'contradicts pick')

    def test_winner_must_be_one_of_the_two_teams(self):
        self.rejects('nfl', self.played(winner='SEA', correct=False),
                     'is not one of the two teams')

    def test_winner_losing_on_the_scoreboard_rejected(self):
        self.rejects('nfl', self.played(away_pts=30, correct=False), 'contradicts the score')

    def test_partial_result_rejected(self):
        d = self.played()
        del d['games'][0]['result']['winner']
        self.rejects('nfl', d, 'omit result entirely')



class Portfolio(ContractBase):
    """Real entries taken off the Magic Formula screen. A ranking has no outcome, so
    the screen can look good indefinitely on its own; these are the only part that
    can be wrong in a way that costs money."""

    def book(self, **over):
        d = copy.deepcopy(payload(MAGIC_FORMULA))
        port = {'positions': [{'ticker': 'HRB', 'buy_date': '2026-04-15', 'open': True,
                               'return_pct': 0.4803, 'pnl': 96.05}],
                'cost_basis': 1000.0, 'market_value': 1327.82, 'return_pct': 0.3278,
                'benchmark': 'SPY', 'benchmark_return_pct': 0.0899,
                'excess_return_pct': 0.2379}
        port.update(over)
        d['portfolio'] = port
        return d

    def test_portfolio_is_optional(self):
        self.ok('magicformula', payload(MAGIC_FORMULA))

    def test_valid_portfolio(self):
        self.ok('magicformula', self.book())

    def test_return_must_follow_from_value_and_cost(self):
        self.rejects('magicformula', self.book(return_pct=0.9), 'disagrees with market_value')

    def test_excess_must_be_return_minus_benchmark(self):
        self.rejects('magicformula', self.book(excess_return_pct=0.5),
                     'is not return_pct minus')

    def test_unquotable_position_may_skip_its_numbers(self):
        d = self.book(positions=[{'ticker': 'XYZ', 'buy_date': '2026-04-15',
                                  'open': True, 'price_unavailable': True}])
        self.ok('magicformula', d)



class PaperBooks(ContractBase):
    """Two live paper books. Every number is a simulated fill with no queue position,
    so the rules here are mostly about not letting that get lost."""

    def test_readme_example_is_valid(self):
        self.assertEqual(len(self.ok('swing_book', payload(SWING_BOOK))), 1)

    def test_same_contract_serves_both_books(self):
        self.ok('mf_book', payload(SWING_BOOK))

    def test_empty_book_is_valid(self):
        """All cash is a real state -- MultiFactorV3 goes flat in a downtrend."""
        self.assertEqual(self.ok('swing_book', payload(SWING_BOOK, positions=[])), [])

    def test_paper_flag_must_be_present_and_true(self):
        self.rejects('swing_book', payload(SWING_BOOK, paper=False),
                     'may not be published as anything else')

    def test_return_must_follow_from_equity_and_base(self):
        self.rejects('swing_book', payload(SWING_BOOK, return_pct=0.5),
                     'disagrees with equity')

    def test_excess_must_be_return_minus_benchmark(self):
        self.rejects('swing_book', payload(SWING_BOOK, excess_return_pct=0.4),
                     'not return_pct minus')

    def test_zero_starting_equity_rejected(self):
        self.rejects('swing_book', payload(SWING_BOOK, starting_equity=0.0),
                     'cannot be checked')

    def test_descending_equity_curve_rejected(self):
        """A curve that doubles back renders as a crash rather than as bad data."""
        d = payload(SWING_BOOK, equity_curve=[{'date': '2026-09-16', 'equity': 1.0},
                                              {'date': '2026-09-15', 'equity': 2.0}])
        self.rejects('swing_book', d, 'must be ascending')

    def test_short_position_rejected(self):
        d = copy.deepcopy(payload(SWING_BOOK))
        d['positions'][0]['qty'] = -10
        self.rejects('swing_book', d, 'long only')

    def test_stock_levels_short_position_accepted(self):
        """stock_levels is dollar-neutral; its shorts are the strategy, not a reconcile bug."""
        d = copy.deepcopy(payload(SWING_BOOK))
        del d['backtest']
        d['positions'][0]['qty'] = -10
        d.update(strategies=[{'name': 'momentum', 'alloc_pct': 1.0, 'names': 40, 'asof': '2026-10-01', 'funded': True}], research={'note': 'record'})
        self.assertEqual(len(self.ok('stock_levels', d)), 1)
        d['tca'] = {'by_size': [{'bucket': 'small', 'orders': 4, 'max_notional': 900.0, 'slippage_bps': 2.1, 't_stat': None}]}
        self.ok('stock_levels', d)
        d['tca']['by_size'][0]['orders'] = 0
        self.rejects('stock_levels', d, 'no orders')

    def test_backtest_must_carry_the_comparison(self):
        """The swing book exists BECAUSE the backtest says the strategy loses.
        Publishing the live number alone loses that framing."""
        self.rejects('swing_book', payload(SWING_BOOK, backtest={'sharpe': 0.4}),
                     'missing')



class OptionsLevelsContract(ContractBase):
    """The one feed publishing a strategy its own backtest rejected.

    Two of these rules exist only because of that: the caveat and the gate mode are what
    keep the page from reading as a claim of edge.
    """

    def test_valid_payload(self):
        self.assertEqual(len(self.ok('options_levels', OPTIONS_LEVELS)), 1)

    def test_no_levels_is_valid(self):
        """A holiday, or a day no name cleared the screen. Both are real states."""
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['levels'] = []
        self.assertEqual(self.ok('options_levels', d), [])

    def test_backtest_note_is_required(self):
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['backtest'] = {'verdict': 'negative expectancy'}
        self.rejects('options_levels', d, 'backtest.note is required')

    def test_blank_note_does_not_satisfy_the_caveat(self):
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['backtest']['note'] = '   '
        self.rejects('options_levels', d, 'backtest.note is required')

    def test_gate_mode_must_be_known(self):
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['gate_mode'] = 'off'
        self.rejects('options_levels', d, "must be 'observe' or 'strict'")

    def test_paper_flag_must_be_true(self):
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['paper'] = False
        self.rejects('options_levels', d, 'may not be published as anything else')

    def test_long_trigger_must_sit_above_the_range(self):
        """A trigger inside the opening range fires on the marginal tag the buffer
        exists to reject -- that is a different strategy than the page names."""
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['levels'][0]['long_trigger'] = 220.00
        self.rejects('options_levels', d, 'is not above or_high')

    def test_short_trigger_must_sit_below_the_range(self):
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['levels'][0]['short_trigger'] = 218.00
        self.rejects('options_levels', d, 'is not below or_low')

    def test_closed_trade_must_carry_a_realised_number(self):
        """A blank where a P&L belongs reads as break-even, not as unknown."""
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['trades'][0]['realized_pnl'] = None
        self.rejects('options_levels', d, 'closed trade has no realized_pnl')

    def test_unknown_trade_status_rejected(self):
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['trades'][0]['status'] = 'maybe'
        self.rejects('options_levels', d, 'not in')

    def test_open_trade_needs_no_realised_number(self):
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['trades'][0] = {'symbol': 'MRVL', 'status': 'open'}
        self.ok('options_levels', d)

    def test_hit_rate_may_be_null_while_the_sample_is_thin(self):
        """Three trades do not have a hit rate; they have three outcomes."""
        assert OPTIONS_LEVELS['performance']['hit_rate'] is None
        self.ok('options_levels', OPTIONS_LEVELS)

    def test_hit_rate_out_of_range_rejected(self):
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['performance']['hit_rate'] = 1.4
        self.rejects('options_levels', d, 'probability in [0, 1]')

    def test_wins_cannot_exceed_closed(self):
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['performance']['wins'] = 9
        self.rejects('options_levels', d, 'exceeds closed')

    def test_inverted_range_rejected(self):
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['levels'][0]['or_low'] = 300.0
        self.rejects('options_levels', d, 'is above or_high')

    def test_unknown_status_rejected(self):
        d = copy.deepcopy(OPTIONS_LEVELS)
        d['status'] = 'running'
        self.rejects('options_levels', d, 'not a known session state')

if __name__ == '__main__':
    unittest.main()


OPPORTUNITIES = {
    'generated_at': STAMP,
    'methodology': 'Ranked within each source; no cross-source score.',
    'sources': [{
        'source': 'funding_drift',
        'label': 'Perp funding vs realized drift',
        'status': 'fresh',
        'caveat': 'An observation, not a trade recommendation.',
        'opportunities': [
            {'title': 'BTR on HTX', 'metric_value': 1.085, 'metric_display': '+108.5%'},
        ],
    }],
}


class BusinessHunter(ContractBase):
    """The acquisition screen. Each case is a falsehood the page would state."""

    def biz(self, **over):
        b = copy.deepcopy(BUSINESS_HUNTER['businesses'][0])
        b.update(over)
        return payload(BUSINESS_HUNTER, businesses=[b])

    def counts(self, **over):
        return payload(BUSINESS_HUNTER, **over)

    def test_documented_payload_validates(self):
        self.assertEqual(len(self.ok('business_hunter', BUSINESS_HUNTER)), 1)

    def test_empty_screen_is_valid(self):
        # "nothing prices below its band tonight" is a real statement.
        self.assertEqual(
            self.ok('business_hunter', self.counts(businesses=[])), [])

    def test_refused_earnings_labels_can_never_be_published(self):
        # Flippa's self-reported monthly net_profit has a ~0.98x median, so on a
        # page ranked by discount these would place FIRST -- the least credible
        # listings presented as the best finds. The screener refuses to score
        # them; this is the independent check that they never come back.
        for label in ('net_profit', ''):
            with self.subTest(label=label):
                self.rejects('business_hunter', self.biz(cash_flow_type=label),
                             'refused earnings label')

    def test_unknown_earnings_label_refused(self):
        self.rejects('business_hunter', self.biz(cash_flow_type='vibes'),
                     'not one of')

    def test_scorable_labels_pass(self):
        # cashflow is BizBuySell's own field name for SDE.
        for label in ('SDE', 'EBITDA', 'cashflow'):
            with self.subTest(label=label):
                self.assertEqual(
                    len(self.ok('business_hunter', self.biz(cash_flow_type=label))), 1)

    def test_multiple_must_match_the_numbers_beside_it(self):
        # The page prints price, cash flow AND the ratio; a disagreement means it
        # is contradicting itself in a single row.
        self.rejects('business_hunter', self.biz(multiple=9.9), 'does not match')

    def test_discount_must_match_multiple_and_band(self):
        # An inverted subtraction turns every premium into a bargain and still
        # renders an entirely plausible page.
        self.rejects('business_hunter', self.biz(discount=-0.768), 'does not match')
        self.rejects('business_hunter', self.biz(discount=0.1), 'does not match')

    def test_percent_instead_of_fraction_refused(self):
        self.rejects('business_hunter', self.biz(discount=76.8), 'does not match')

    def test_rounding_slack_allowed(self):
        self.assertEqual(len(self.ok('business_hunter', self.biz(discount=0.7681))), 1)

    def test_listing_at_or_above_its_band_is_not_an_opportunity(self):
        """The regression this check exists for: trait bonuses used to be additive,
        so absentee/recurring/online keywords manufactured a positive score on
        businesses priced at or above fair value -- 297 of 640 flagged rows."""
        self.rejects('business_hunter',
                     self.biz(multiple=2.5, fair_value=2.5, discount=0.0,
                              asking_price=411750, cash_flow=164700),
                     'at or above its fair_value band')

    def test_zero_score_refused(self):
        self.rejects('business_hunter', self.biz(score=0), 'must be positive')

    def test_url_required_because_the_feed_publishes_links(self):
        self.rejects('business_hunter', self.biz(url=''), 'non-empty string')

    def test_vetted_must_be_a_boolean(self):
        # "vetted" claims the marketplace screened the P&L; a truthy string would
        # let any value assert that.
        self.rejects('business_hunter', self.biz(vetted='yes'), 'must be a JSON boolean')

    def test_unknown_trait_refused(self):
        self.rejects('business_hunter', self.biz(traits=['moonshot']), 'expected one of')

    def test_negative_or_zero_money_refused(self):
        for field in ('asking_price', 'cash_flow', 'multiple', 'fair_value'):
            with self.subTest(field=field):
                self.rejects('business_hunter', self.biz(**{field: 0}),
                             'greater than zero')

    def test_cannot_publish_more_than_were_flagged(self):
        self.rejects('business_hunter', self.counts(flagged=0),
                     'only 0 flagged')

    def test_flagged_cannot_exceed_scored(self):
        self.rejects('business_hunter', self.counts(scored=1, flagged=86),
                     'exceeds scored')

    def test_scored_plus_refused_cannot_exceed_screened(self):
        self.rejects('business_hunter', self.counts(screened=10), 'exceeds screened')

    def test_per_source_counts_must_sum_to_the_totals(self):
        bad = copy.deepcopy(BUSINESS_HUNTER['sources'])
        bad[0]['listings'] = 1
        self.rejects('business_hunter', self.counts(sources=bad),
                     'per-source listings sum to')

    def test_per_source_flagged_must_sum_to_the_total(self):
        bad = copy.deepcopy(BUSINESS_HUNTER['sources'])
        bad[0]['flagged'] = 0
        self.rejects('business_hunter', self.counts(sources=bad),
                     'per-source flagged sum to')

    def test_negative_counts_refused(self):
        self.rejects('business_hunter', self.counts(refused=-1), 'cannot be negative')

    def test_naive_generated_at_refused(self):
        self.rejects('business_hunter',
                     self.counts(generated_at='2026-09-01T08:00:00'), 'no UTC offset')


class OpportunitiesBoard(ContractBase):
    def section(self, **over):
        sec = dict(OPPORTUNITIES['sources'][0])
        sec.update(over)
        return payload(OPPORTUNITIES, sources=[sec])

    def test_documented_payload_validates(self):
        self.assertEqual(len(self.ok('opportunities', OPPORTUNITIES)), 1)

    def test_quiet_source_is_valid(self):
        # "the scan ran and found nothing" is a real statement about the market.
        self.assertEqual(len(self.ok('opportunities',
                                     self.section(status='empty', opportunities=[]))), 1)

    def test_stale_source_may_publish_nothing(self):
        self.assertEqual(len(self.ok('opportunities',
                                     self.section(status='stale', opportunities=[]))), 1)

    def test_stale_source_may_not_publish_items(self):
        # The whole point of the stale state is to stop old numbers being shown as live.
        self.rejects('opportunities', self.section(status='stale'), 'must show nothing')

    def test_missing_source_may_not_publish_items(self):
        self.rejects('opportunities', self.section(status='missing'), 'must show nothing')

    def test_unknown_status_rejected(self):
        self.rejects('opportunities', self.section(status='Fresh'), 'must be one of')

    def test_caveat_is_required(self):
        sec = dict(OPPORTUNITIES['sources'][0])
        del sec['caveat']
        self.rejects('opportunities', payload(OPPORTUNITIES, sources=[sec]), 'missing')

    def test_empty_caveat_rejected(self):
        self.rejects('opportunities', self.section(caveat=''), 'caveat')

    def test_metric_value_must_be_a_number(self):
        # A string sorts lexicographically and silently reorders the board.
        bad = [{'title': 'X', 'metric_value': '1.5', 'metric_display': '1.5'}]
        self.rejects('opportunities', self.section(opportunities=bad), 'metric_value')

    def test_metric_value_may_not_be_a_bool(self):
        bad = [{'title': 'X', 'metric_value': True, 'metric_display': 'yes'}]
        self.rejects('opportunities', self.section(opportunities=bad), 'metric_value')

    def test_item_needs_a_display_string(self):
        bad = [{'title': 'X', 'metric_value': 1.0}]
        self.rejects('opportunities', self.section(opportunities=bad), 'metric_display')

    def test_duplicate_source_keys_rejected(self):
        two = OPPORTUNITIES['sources'] * 2
        self.rejects('opportunities', payload(OPPORTUNITIES, sources=two), 'duplicate source')

    def test_methodology_is_required(self):
        d = payload(OPPORTUNITIES)
        del d['methodology']
        self.rejects('opportunities', d, 'missing required keys')

    def test_stale_generated_at_rejected(self):
        old = (NOW - timedelta(hours=9)).isoformat()
        self.rejects('opportunities', payload(OPPORTUNITIES, generated_at=old), 'stale payload')


# Verbatim from predictions/README.md.
MAGIC_FORMULA = {
    'generated_at': STAMP, 'universe_pulled': '2026-04-15', 'universe_size': 50,
    'screened': 18, 'unrankable': 9, 'min_market_cap_m': 1000.0,
    'ideas': [{
        'ticker': 'VSNT', 'name': 'Versant Media Group, Inc.',
        'sector': 'Communication Services', 'rank': 1,
        'earnings_yield': 0.230031, 'return_on_capital': 0.752497,
        'market_cap': 5722673664.0, 'ebit_basis': 'TTM',
    }],
}


def idea(**fields):
    d = copy.deepcopy(MAGIC_FORMULA)
    d['ideas'][0].update(fields)
    return d


class MagicFormulaScreen(ContractBase):
    def test_documented_payload_validates(self):
        self.assertEqual(len(self.ok('magicformula', MAGIC_FORMULA)), 1)

    def test_sector_mix_changes_and_cohorts_ahead(self):
        extras = {'sectors': {'Communication Services': 1},
                  'changes': {'since': '2026-04-08', 'entered': ['VSNT'], 'left': []},
                  'track_record': {'cohorts_ahead': 1, 'cohorts': [{'date': '2026-04-08'}]}}
        self.ok('magicformula', payload(MAGIC_FORMULA, **extras))
        self.rejects('magicformula', payload(MAGIC_FORMULA, sectors={'Energy': 2}), 'ideas are published')
        self.rejects('magicformula', payload(MAGIC_FORMULA, changes={'since': '2026-04-08', 'entered': 'VSNT', 'left': []}),
                     'list of tickers')
        self.rejects('magicformula', payload(MAGIC_FORMULA, track_record={'cohorts_ahead': 2, 'cohorts': [{}]}),
                     'exceeds the cohorts')

    # universe_pulled is a second staleness axis: generated_at says when the screen was
    # re-ranked (a weekly job keeps it permanently fresh), universe_pulled says when the
    # name list was last pasted in by hand. The front end gates on it separately and
    # cannot do that without a parseable date.
    def test_universe_pulled_is_required(self):
        d = copy.deepcopy(MAGIC_FORMULA)
        del d['universe_pulled']
        self.rejects('magicformula', d, 'universe_pulled')

    def test_universe_pulled_must_be_an_iso_date(self):
        self.rejects('magicformula', payload(MAGIC_FORMULA, universe_pulled='last April'),
                     'ISO date')

    def test_next_snapshot_due_is_optional_but_must_be_a_date(self):
        self.assertEqual(len(self.ok('magicformula',
                                     payload(MAGIC_FORMULA, next_snapshot_due='2027-03-25'))), 1)
        self.rejects('magicformula', payload(MAGIC_FORMULA, next_snapshot_due='March'), 'ISO date')

    def test_an_old_universe_is_still_a_valid_payload(self):
        """Staleness is the front end's call to make. The gate only checks shape."""
        self.assertEqual(len(self.ok('magicformula',
                                     payload(MAGIC_FORMULA, universe_pulled='2001-01-01'))), 1)

    def test_screened_cannot_exceed_the_universe(self):
        self.rejects('magicformula', payload(MAGIC_FORMULA, universe_size=10, screened=18),
                     'between 0 and universe_size')

    def test_cannot_publish_more_ideas_than_names_that_passed(self):
        self.rejects('magicformula', payload(MAGIC_FORMULA, screened=0),
                     'only 0 names passed')

    def test_empty_screen_is_a_valid_payload(self):
        self.assertEqual(self.ok('magicformula',
                                 payload(MAGIC_FORMULA, screened=0, ideas=[])), [])

    # The unit traps. Both of these are type-valid and render as a plausible-looking
    # wrong number, which is the only reason they are checked at all.
    def test_earnings_yield_as_a_percent_is_rejected(self):
        self.rejects('magicformula', idea(earnings_yield=23.0), 'not a percent')

    def test_negative_earnings_yield_is_allowed(self):
        """A loss-making name has a genuinely negative yield; only the magnitude is odd."""
        self.assertEqual(len(self.ok('magicformula', idea(earnings_yield=-0.43))), 1)

    def test_return_on_capital_above_100x_is_rejected(self):
        self.rejects('magicformula', idea(return_on_capital=309.0), 'not a percent')

    def test_a_genuinely_large_return_on_capital_is_allowed(self):
        """GIB really does earn 3.1x its invested capital -- a small denominator, not a bug."""
        self.assertEqual(len(self.ok('magicformula', idea(return_on_capital=3.0966))), 1)

    def test_market_cap_in_millions_is_rejected(self):
        self.rejects('magicformula', idea(market_cap=5722.0), 'not millions')

    # A list labelled by rank that is not in rank order renders as a ranking that is not
    # one, and nothing about the output looks wrong.
    def test_ideas_must_be_in_ascending_rank_order(self):
        d = copy.deepcopy(MAGIC_FORMULA)
        second = copy.deepcopy(d['ideas'][0])
        second['ticker'], second['rank'] = 'CROX', 2
        d['ideas'] = [second, d['ideas'][0]]
        d['screened'] = 18
        self.rejects('magicformula', d, 'ascending rank order')

    def test_rank_must_be_one_based(self):
        self.rejects('magicformula', idea(rank=0), '1-based')

    def test_rank_must_be_an_integer(self):
        self.rejects('magicformula', idea(rank=1.5), 'integer')

    def test_ticker_and_name_are_required_strings(self):
        self.rejects('magicformula', idea(ticker=''), 'ticker')
        self.rejects('magicformula', idea(name=None), 'name')

    def test_ratios_must_be_numbers_not_strings(self):
        self.rejects('magicformula', idea(earnings_yield='0.23'), 'must be a JSON number')


# Verbatim from predictions/README.md.
FUNDING = {
    'generated_at': STAMP, 'status': 'ok', 'scans_seen': 24,
    'window_scans': 24, 'min_hits': 18,
    'opportunities': [{
        'base': 'BTC', 'type': 'spot-perp', 'long_venue': 'Binance',
        'short_venue': 'Hyperliquid', 'long_instrument': 'spot', 'min_hold_h': 8,
        'hits': 22, 'scans': 24, 'net_apr': 42.13, 'net_at_hold': 0.03847,
        'cost_bps': 21.5,
    }],
}


class FundingBoard(ContractBase):
    """The funding board publishes routes that stayed positive across a day of
    scans. Every rule here exists because the corresponding failure is INVISIBLE
    on the page -- a broken persistence filter just looks like a thin board."""

    def test_readme_example_is_valid(self):
        self.ok('funding', payload(FUNDING))

    def test_empty_board_is_valid(self):
        """Usually there is genuinely nothing persistent. That is the finding."""
        self.ok('funding', payload(FUNDING, opportunities=[]))

    def test_building_history_with_an_empty_board_is_valid(self):
        self.ok('funding', payload(FUNDING, status='building_history',
                                   scans_seen=3, opportunities=[]))

    def test_building_history_may_not_carry_a_board(self):
        """The page would show routes while saying it has no basis for any."""
        d = payload(FUNDING, status='building_history', scans_seen=3)
        self.rejects('funding', d, 'no basis for one')

    def test_unknown_status_rejected(self):
        self.rejects('funding', payload(FUNDING, status='fresh'), 'must be one of')

    def test_negative_scans_seen_rejected(self):
        self.rejects('funding', payload(FUNDING, scans_seen=-1), 'cannot be negative')

    def test_non_positive_apr_rejected(self):
        """Only routes worth doing get published; a losing one means the filter broke."""
        d = copy.deepcopy(payload(FUNDING))
        d['opportunities'][0]['net_apr'] = -3.0
        self.rejects('funding', d, 'persistence filter')

    def test_sign_disagreement_between_horizons_rejected(self):
        d = copy.deepcopy(payload(FUNDING))
        d['opportunities'][0]['net_at_hold'] = -0.01
        self.rejects('funding', d, 'cannot disagree in sign')

    def test_hits_cannot_exceed_scans(self):
        d = copy.deepcopy(payload(FUNDING))
        d['opportunities'][0]['hits'] = 30
        self.rejects('funding', d, 'exceeds scans')

    def test_same_venue_perp_perp_rejected(self):
        """Both legs on one venue is a position against itself, not a carry."""
        d = copy.deepcopy(payload(FUNDING))
        d['opportunities'][0].update(type='perp-perp', long_venue='Bybit',
                                     short_venue='Bybit')
        self.rejects('funding', d, 'position against itself')

    def test_same_venue_spot_perp_is_fine(self):
        d = copy.deepcopy(payload(FUNDING))
        d['opportunities'][0].update(long_venue='Binance', short_venue='Binance')
        self.ok('funding', d)

    def test_unknown_type_rejected(self):
        d = copy.deepcopy(payload(FUNDING))
        d['opportunities'][0]['type'] = 'perp-spot'
        self.rejects('funding', d, "must be 'spot-perp' or 'perp-perp'")

    def test_zero_hold_rejected(self):
        d = copy.deepcopy(payload(FUNDING))
        d['opportunities'][0]['min_hold_h'] = 0
        self.rejects('funding', d, 'at least 1 hour')

    def test_apr_over_one_is_not_a_probability_error(self):
        """net_apr is a PERCENT and routinely exceeds 100. The [0,1] rule the
        sports feeds use must not be applied here."""
        d = copy.deepcopy(payload(FUNDING))
        d['opportunities'][0]['net_apr'] = 1450.0
        self.ok('funding', d)

    def test_stringified_number_rejected(self):
        d = copy.deepcopy(payload(FUNDING))
        d['opportunities'][0]['net_apr'] = '42.13'
        self.rejects('funding', d, 'must be a JSON number')

    def test_missing_route_field_rejected(self):
        d = copy.deepcopy(payload(FUNDING))
        del d['opportunities'][0]['hits']
        self.rejects('funding', d, "missing ['hits']")

    def test_stale_generated_at_rejected(self):
        old = (NOW - timedelta(hours=9)).isoformat()
        self.rejects('funding', payload(FUNDING, generated_at=old), 'stale payload')

WHALES = {
    'generated_at': STAMP,
    'window': {'hours': 24},
    'markets': {'resolved': 288, 'late_flip': 41, 'traded_notional': 4_120_000.0},
    'headline': '5 wallet(s) audited; 0 with a late-window edge',
    'disclaimer': ('This is NOT a manipulation report. The audit found no evidence '
                   'of manipulation; these are the day\'s largest traders, graded.'),
    'traders': [{
        'wallet': '0x6d0194...7137', 'trades': 1840, 'wins': 322, 'losses': 227,
        'win_rate': 0.5865, 'net_roi': -0.089, 'edge': 'unprofitable-overall',
        'window_wins': 9, 'window_losses': 4, 'window_win_rate': 0.6923,
        'markets_graded': 549, 'median_secs_before_close': 14}],
}


class PolymarketWhales(ContractBase):
    """The feed shipped without a test and the enum drifted from the tracker on day
    one: tracker.py emits `unprofitable-overall`, the contract listed a `none`
    nothing produces. Every payload with an unprofitable wallet was rejected, so the
    panel sat six days stale while the job exited 0 every morning."""

    def test_readme_example_is_valid(self):
        self.ok('polymarket_whales', payload(WHALES))

    def test_every_edge_the_tracker_emits_is_accepted(self):
        """Pinned as a list, not as `in WHALE_EDGE` -- reading the enum back from the
        module under test would pass no matter what the enum said."""
        for edge in ('late-window', 'late-window-small', 'broad',
                     'unprofitable-overall', 'insufficient-history'):
            with self.subTest(edge=edge):
                d = copy.deepcopy(payload(WHALES))
                d['traders'][0]['edge'] = edge
                self.ok('polymarket_whales', d)

    def test_both_win_rates_may_be_null(self):
        """A wallet whose positions are all still open has no rate. Rejecting the
        payload for it would take the whole panel down over one trader."""
        d = copy.deepcopy(payload(WHALES))
        d['traders'][0].update(win_rate=None, window_win_rate=None)
        self.ok('polymarket_whales', d)

    def test_career_rate_must_match_career_counts(self):
        d = copy.deepcopy(payload(WHALES))
        d['traders'][0]['win_rate'] = 0.95
        self.rejects('polymarket_whales', d, 'different denominators')

    def test_window_rate_must_match_window_counts(self):
        """The window rate is over decided positions, not markets traded. Computing it
        against a different denominator makes it silently incomparable to the career
        rate sitting next to it on the same row."""
        d = copy.deepcopy(payload(WHALES))
        d['traders'][0]['window_win_rate'] = 0.45
        self.rejects('polymarket_whales', d, 'different denominators')

    def test_window_rate_outside_zero_one_rejected(self):
        d = copy.deepcopy(payload(WHALES))
        d['traders'][0].update(window_win_rate=1.4, window_wins=9, window_losses=4)
        self.rejects('polymarket_whales', d, 'probability in [0, 1]')

    def test_unknown_edge_rejected(self):
        d = copy.deepcopy(payload(WHALES))
        d['traders'][0]['edge'] = 'none'
        self.rejects('polymarket_whales', d, 'must be one of')

    def test_empty_slate_is_valid(self):
        """Nobody clearing the notional threshold is a real day, not a failure."""
        self.ok('polymarket_whales', payload(WHALES, traders=[]))

    def test_untruncated_wallet_rejected(self):
        """The mirror points at public.json for this reason; if it were ever aimed at
        daily.json instead, this is the only thing standing between a full address
        and the public site."""
        d = copy.deepcopy(payload(WHALES))
        d['traders'][0]['wallet'] = '0x6d019472c0f1a4e35b7d9f0c2a8e6b4d13457137'
        self.rejects('polymarket_whales', d, 'must be truncated')

    def test_disclaimer_must_keep_the_projects_own_finding(self):
        d = copy.deepcopy(payload(WHALES))
        d['disclaimer'] = 'Wallets ranked by profit over the window.'
        self.rejects('polymarket_whales', d, 'NOT a manipulation')


class FederalContractLanes(ContractBase):
    """The lanes feed asserts that a federal buy RECURS -- which is the only reason
    to spend weeks on a SAM registration for it. Every rule here guards a claim the
    page makes that the underlying data may not support, and none of them are visible
    as wrongness on the rendered panel: a lane inferred from one posting looks exactly
    like one watched for a month."""

    def test_readme_example_is_valid(self):
        self.assertEqual(len(self.ok('contracts', payload(CONTRACTS))), 1)

    def test_empty_is_valid(self):
        """No recurring lane and nothing open is a real finding, not a failure."""
        self.assertEqual(self.ok('contracts', payload(CONTRACTS, lanes=[], open=[])), [])

    def test_f1_keys_are_not_demanded(self):
        """contracts once fell through to the f1 branch and was asked for a race name."""
        d = payload(CONTRACTS)
        self.assertNotIn('year', d)
        self.ok('contracts', d)

    def test_unknown_evidence_tier_rejected(self):
        d = copy.deepcopy(payload(CONTRACTS))
        d['lanes'][0]['evidence'] = 'LIKELY'
        self.rejects('contracts', d, 'must be one of')

    def test_observed_on_a_single_solicitation_rejected(self):
        """OBSERVED asserts the buy was watched to repeat. Once is not a repeat."""
        d = copy.deepcopy(payload(CONTRACTS))
        d['lanes'][0]['solicitations'] = 1
        self.rejects('contracts', d, 'watched the buy REPEAT')

    def test_weaker_tier_on_a_single_solicitation_is_fine(self):
        d = copy.deepcopy(payload(CONTRACTS))
        d['lanes'][0].update(evidence='CLUSTER', solicitations=1)
        self.ok('contracts', d)

    def test_observed_without_enough_recorded_history_rejected(self):
        """The store is the evidence. Two days of it cannot show a monthly cadence."""
        d = copy.deepcopy(payload(CONTRACTS, observing_snapshots=1))
        self.rejects('contracts', d, 'recurrence cannot have been observed yet')

    def test_observing_snapshots_cannot_exceed_snapshots(self):
        self.rejects('contracts', payload(CONTRACTS, observing_snapshots=16),
                     'must be between 0 and')

    def test_cadence_without_a_measured_gap_rejected(self):
        """A cadence label with no cadence_days behind it is a word, not a finding."""
        d = copy.deepcopy(payload(CONTRACTS))
        d['lanes'][0]['cadence_days'] = None
        self.rejects('contracts', d, 'emit the measured gap')

    def test_no_cadence_claim_is_fine(self):
        d = copy.deepcopy(payload(CONTRACTS))
        d['lanes'][0].update(cadence='', cadence_days=None)
        self.ok('contracts', d)

    def test_unreachable_set_aside_rejected(self):
        """HUBZone/8(a)/SDVOSB/WOSB need a certification that takes months. Listing one
        as biddable costs a reader days on a bid they cannot submit."""
        d = copy.deepcopy(payload(CONTRACTS))
        d['open'][0]['access'] = 'restricted'
        self.rejects('contracts', d, 'self-cert bidder')

    def test_closed_notice_in_the_open_list_rejected(self):
        d = copy.deepcopy(payload(CONTRACTS))
        d['open'][0]['deadline'] = '2026-09-08'
        self.rejects('contracts', d, 'already closed')

    def test_deadline_on_the_snapshot_day_is_still_open(self):
        d = copy.deepcopy(payload(CONTRACTS))
        d['open'][0]['deadline'] = d['snapshot_date']
        self.ok('contracts', d)

    def test_offsite_link_rejected(self):
        """Every row is a pointer back to the authoritative notice."""
        d = copy.deepcopy(payload(CONTRACTS))
        d['lanes'][0]['link'] = 'https://example.com/opp/1/view'
        self.rejects('contracts', d, 'must point at')

    def test_open_list_must_be_present(self):
        d = copy.deepcopy(payload(CONTRACTS))
        del d['open']
        self.rejects('contracts', d, "missing required keys ['open']")


PAPER_AB = {
    'generated_at': STAMP, 'experiment': 'x', 'paper': True, 'started': '2026-09-25',
    'unit': 'window', 'status': 'collecting', 'min_units_for_verdict': 200,
    'headline': 'Collecting: 3 of 200 settled windows.',
    'arms': [{'name': 'taker_v1', 'role': 'control', 'description': 'd', 'units': 3,
              'fills': 2, 'size': 2.0, 'pnl': -0.1},
             {'name': 'maker_mid', 'role': 'treatment', 'description': 'd', 'units': 3,
              'fills': 9, 'size': 45.0, 'pnl': 0.4}],
    'comparisons': [{'treatment': 'maker_mid', 'control': 'taker_v1', 'verdict': 'collecting'}],
    'kill_criteria': ['k'], 'caveats': ['c'],
}


class RoiIntervals(unittest.TestCase):
    def test_roi_must_sit_inside_its_interval(self):
        from validate_predictions import check_roi_intervals
        check_roi_intervals(None)
        check_roi_intervals({'roi': 0.01, 'roi_ci95': [-0.1, 0.1], 'every_pick': {'roi': 0.0}})
        for bad in ({'roi': 0.2, 'roi_ci95': [-0.1, 0.1]},
                    {'roi': 0.0, 'value_rule': {'roi': 0.0, 'roi_ci95': [0.1, -0.1]}}):
            with self.assertRaises(Invalid):
                check_roi_intervals(bad)


class PaperAB(ContractBase):
    def test_valid(self):
        self.assertEqual(len(self.ok('pm_btc_paper', PAPER_AB)), 2)
        self.assertEqual(len(self.ok('kalshi_mm_paper', PAPER_AB)), 2)

    def test_no_verdict_below_the_preregistered_sample(self):
        d = copy.deepcopy(PAPER_AB)
        d['status'] = 'verdict'
        d['comparisons'][0]['verdict'] = 'better'
        self.rejects('pm_btc_paper', d, 'below the pre-registered')

    def test_collecting_cannot_carry_a_verdict(self):
        d = copy.deepcopy(PAPER_AB)
        d['min_units_for_verdict'] = 2
        d['comparisons'][0]['verdict'] = 'worse'
        self.rejects('pm_btc_paper', d, 'status=collecting')

    def test_needs_exactly_one_control(self):
        d = copy.deepcopy(PAPER_AB)
        d['arms'][1]['role'] = 'control'
        self.rejects('kalshi_mm_paper', d, 'exactly one arm')

    def test_caveats_and_kill_criteria_are_required(self):
        for k in ('caveats', 'kill_criteria'):
            d = copy.deepcopy(PAPER_AB)
            d[k] = []
            self.rejects('pm_btc_paper', d, k)

    def test_must_be_paper(self):
        d = copy.deepcopy(PAPER_AB)
        d['paper'] = False
        self.rejects('pm_btc_paper', d, 'paper=true')

    def powered(self):
        d = copy.deepcopy(PAPER_AB)
        d['comparisons'][0].update(diff=0.2, ci=[0.1, 0.3], p_value=0.001, mde=0.05, sessions_to_detect=0)
        d['multiple_comparisons'] = {'tests': 2, 'alpha': 0.05, 'bonferroni_alpha': 0.025, 'expected_false_positives': 0.1,
                                     'nominal': ['maker_mid vs taker_v1'], 'survive_bonferroni': ['maker_mid vs taker_v1']}
        d['arms'][1].update(decomposition={'horizon_s': 5, 'spread': 0.5, 'adverse': -0.2, 'carry': 0.1, 'unattributed': 0.0},
                            inventory={'mean_abs': 2.0, 'limit': 10.0, 'time_at_limit': 0.1},
                            fill_stats={'median_age_s': 0.8})
        d['quote_uptime'] = {'quoting': {'maker_mid': 0.6}}
        return d

    def test_power_blocks_pass(self):
        self.ok('pm_btc_paper', self.powered())

    def gridded(self, **effect):
        d = copy.deepcopy(PAPER_AB)
        d['arms'].append({'name': 'maker_mid_late', 'role': 'treatment', 'description': 'd (grid cell).',
                          'units': 0, 'fills': 0, 'size': 0.0, 'pnl': 0})
        d['grid'] = {'started': '2027-01-03', 'cells': 44, 'tests': 3, 'bonferroni_alpha': 0.0167, 'effects': [
            {'change': 'late', 'note': 'no quotes in the first 120s', 'pairs': 22, 'units': 0, 'diff': None, 'ci': None,
             'verdict': 'collecting', 'p_value': None, 'mde': None, 'sessions_to_detect': None, **effect}]}
        return d

    def test_grid_and_an_arm_without_a_comparison_pass(self):
        self.ok('pm_btc_paper', self.gridded())
        self.ok('pm_btc_paper', self.gridded(units=400, diff=0.02, ci=[0.01, 0.03], verdict='better', p_value=0.001, mde=0.01))
        self.ok('pm_btc_paper', self.gridded(units=400, diff=0.0, ci=[-0.01, 0.01], verdict='indistinguishable', p_value=0.9))

    def test_malformed_grid_is_refused(self):
        scored = dict(units=400, diff=0.02, ci=[0.01, 0.03], verdict='better', p_value=0.001)
        for effect, msg in (({'change': 'early'}, 'must be one of'),
                            ({'verdict': 'winning'}, 'not in'),
                            ({'units': -1}, 'cannot be negative'),
                            ({'pairs': 2.5}, 'JSON integer'),
                            ({'p_value': 1.2}, 'probability'),
                            ({'ci': [0.3, 0.1]}, 'low above high'),
                            ({'mde': -1}, 'cannot be negative'),
                            ({'verdict': 'better'}, 'zero units'),
                            ({**scored, 'ci': None}, 'must be [low, high]'),
                            ({**scored, 'p_value': None}, 'JSON number')):
            self.rejects('pm_btc_paper', self.gridded(**effect), msg)
        for k, bad, msg in (('effects', None, 'effects list'), ('tests', 0, 'must be positive'),
                            ('bonferroni_alpha', 2, 'probability'), ('started', '', 'non-empty string')):
            d = self.gridded()
            d['grid'][k] = bad
            self.rejects('pm_btc_paper', d, msg)

    def test_a_survivor_must_clear_the_bonferroni_bar(self):
        d = self.powered()
        d['comparisons'][0]['p_value'] = 0.03
        self.rejects('pm_btc_paper', d, 'surviving Bonferroni')

    def test_decomposition_must_sum_to_the_arm_pnl(self):
        d = self.powered()
        d['arms'][1]['decomposition']['adverse'] = -1.2
        self.rejects('pm_btc_paper', d, 'decomposition sums to')

    def test_malformed_power_figures_are_refused(self):
        for path, bad, msg in ((('comparisons', 0, 'p_value'), 1.2, 'probability'),
                               (('comparisons', 0, 'ci'), [0.3, 0.1], 'low above high'),
                               (('comparisons', 0, 'mde'), -1, 'cannot be negative'),
                               (('comparisons', 0, 'sessions_to_detect'), 3.5, 'JSON integer'),
                               (('multiple_comparisons', 'nominal'), None, 'must be a list'),
                               (('arms', 1, 'inventory', 'time_at_limit'), 2, 'probability'),
                               (('quote_uptime', 'quoting', 'maker_mid'), 61, 'probability')):
            d = self.powered()
            node = d
            for k in path[:-1]:
                node = node[k]
            node[path[-1]] = bad
            self.rejects('pm_btc_paper', d, msg)


class MarketTrends(ContractBase):
    MONTH = {'month': '2026-11', 'sales': 291, 'median_ppsf': 657, 'sale_to_list': 0.9857}

    def trends(self, **over):
        return payload(REAL_ESTATE, market_trends=[{'market': 'Boston, MA', 'months': [{**self.MONTH, **over}]}])

    def test_trends_pass_and_are_optional(self):
        self.ok('real_estate', self.trends())
        self.ok('real_estate', payload(REAL_ESTATE))

    def test_malformed_months_are_refused(self):
        for over, msg in (({'month': 'Nov'}, 'ISO date'), ({'sales': 0}, 'no sales'),
                          ({'sales': 2.5}, 'JSON integer'), ({'sale_to_list': None}, 'JSON number')):
            self.rejects('real_estate', self.trends(**over), msg)


class RentalUnderwriting(ContractBase):
    RENTAL = {'monthly_rent': 2400, 'rent_comps': 7, 'tax_annual': 4100, 'tax_source': 'assumed', 'hoa_annual': 0,
              'hoa_source': 'listing', 'cap_rate': 0.052, 'cash_on_cash': -0.031, 'dscr': 0.91,
              'rent_sensitivity': [{'rent_change': -0.1, 'cap_rate': 0.045, 'cash_on_cash': -0.06, 'dscr': 0.8}]}

    def deal(self, **over):
        d = copy.deepcopy(REAL_ESTATE)
        d['deals'][0]['rental'] = {**self.RENTAL, **over}
        return d

    def test_rental(self):
        self.ok('real_estate', self.deal())
        self.ok('real_estate', payload(REAL_ESTATE))
        self.rejects('real_estate', self.deal(hoa_source='guess'), 'assumed or listing')
        self.ok('real_estate', self.deal(tax_source='parcel'))
        self.rejects('real_estate', self.deal(hoa_source='parcel'), 'assumed or listing')
        self.rejects('real_estate', self.deal(rent_comps=0), 'at least one comp')
        self.rejects('real_estate', self.deal(dscr=None), 'JSON number')
        self.rejects('real_estate', self.deal(rent_sensitivity=[{'rent_change': 0.1}]), 'JSON number')


class UnreadBlocks(ContractBase):
    STUDY = {'ticker': 'SPY', 'above': {'n': 34, 'mean_return_pct': -0.308, 'up_pct': 38.2},
             'below': {'n': 30, 'mean_return_pct': 0.369, 'up_pct': 60.0},
             'all': {'n': 64, 'mean_return_pct': 0.009, 'up_pct': 48.4},
             'diff_pct': -0.677, 'diff_ci95_pct': [-1.335, -0.019], 'significant': True, 'method': 'm'}

    def business(self, **over):
        d = copy.deepcopy(BUSINESS_HUNTER)
        d['businesses'][0].update(over)
        return d

    def test_business_debt_cover(self):
        self.ok('business_hunter', self.business(dscr=3.52, operated='manager'))
        self.ok('business_hunter', payload(BUSINESS_HUNTER, financing={
            'equity_share': 0.1, 'rate': 0.105, 'years': 10, 'manager_salary': 80000, 'min_dscr': 1.25}))
        self.rejects('business_hunter', self.business(dscr='3.5x'), 'JSON number')
        self.rejects('business_hunter', self.business(operated='absentee'), 'owner or manager')
        self.rejects('business_hunter', self.business(trend_multiple=99.0), 'trend-adjusted')
        self.rejects('business_hunter', payload(BUSINESS_HUNTER, financing={'equity_share': 10}), 'probability')

    def test_event_study(self):
        check_event_study(self.STUDY)
        for over, msg in (({'significant': False}, 'disagrees with its interval'),
                          ({'diff_ci95_pct': [0.1, -0.1]}, 'low above high'),
                          ({'above': {'mean_return_pct': 0.1, 'up_pct': 50}}, 'JSON integer'),
                          ({'all': {'n': 0, 'mean_return_pct': 0.1, 'up_pct': 50}}, 'sample size')):
            with self.assertRaises(Invalid) as cm:
                check_event_study({**self.STUDY, **over})
            self.assertIn(msg, str(cm.exception))

    def test_event_study_corrected_p(self):
        horizon = lambda **h: {'out_of_sample': {'bonferroni_t': 2.39, 'verdict': 'No edge', 'horizons': [{
            'days': 1, 'n': 1, 'slope_pct_per_decile': -0.02, 't': -0.8, 'deciles': [{'decile': 1, 'n': 1, 'mean_abnormal_pct': 0.1}], **h}]}}
        ok = {'t': -2.13, 'p_value': 0.0332, 'p_bonferroni': 0.3987, 'specifications': 12, 'retitled_copies': 427}
        check_event_study({**self.STUDY, **ok, **horizon(p_value=0.42, p_bonferroni=1.0)})
        for over, msg in (({'p_bonferroni': 0.01}, 'is below its p_value'),
                          ({'p_value': None}, 'JSON number'),
                          ({'p_value': 1.2, 'p_bonferroni': None}, 'probability'),
                          ({'specifications': 0}, 'at least 1'),
                          ({'t': '-2.13'}, 'JSON number'),
                          ({'retitled_copies': -1}, 'cannot be negative'),
                          (horizon(p_value=0.42, p_bonferroni=0.2), 'is below its p_value')):
            with self.assertRaises(Invalid) as cm:
                check_event_study({**self.STUDY, **ok, **over})
            self.assertIn(msg, str(cm.exception))

    def test_event_study_out_of_sample(self):
        def study(verdict='No edge: 1d t=-0.80 (n=40)', **h):
            return {**self.STUDY, 'duplicate_rate_pct': 31.4, 'out_of_sample': {'bonferroni_t': 2.39, 'verdict': verdict, 'horizons': [{
                'days': 1, 'n': 40, 'slope_pct_per_decile': -0.02, 't': -0.8,
                'deciles': [{'decile': 1, 'n': 22, 'mean_abnormal_pct': 0.1}, {'decile': 10, 'n': 18, 'mean_abnormal_pct': -0.1}], **h}]}}
        check_event_study(study())
        check_event_study(study('Passes at 1d: t=-2.60', t=-2.6))
        for bad, msg in ((study(t=-2.6), 'disagrees with its t-stats'),
                         (study('Passes at 1d'), 'disagrees with its t-stats'),
                         (study(n=41), 'do not add up'),
                         (study(slope_pct_per_decile=None), 'JSON number'),
                         ({**study(), 'duplicate_rate_pct': 131.0}, 'probability')):
            with self.assertRaises(Invalid) as cm:
                check_event_study(bad)
            self.assertIn(msg, str(cm.exception))

    def test_dscr_by_rate(self):
        self.ok('business_hunter', self.business(dscr=1.5, dscr_by_rate={'minus_1pt': 1.58, 'base': 1.5, 'plus_1pt': 1.43}))
        self.ok('business_hunter', self.business(dscr_by_rate={'minus_1pt': None, 'base': None, 'plus_1pt': None}))
        self.rejects('business_hunter', self.business(dscr_by_rate={'minus_1pt': 1.4, 'base': 1.5, 'plus_1pt': 1.6}), 'does not fall')
        self.rejects('business_hunter', self.business(dscr_by_rate={'base': '1.5x'}), 'JSON number')

    def test_published_sample(self):
        sample = {'picks': 36, 'n': 12, 'dates': 4, 'min_n': 30}
        check_published_sample({'published': None, 'published_sample': sample})
        check_published_sample({'published': {'n': 19}})
        for bad, msg in (({'published': {'n': 12}, 'published_sample': sample}, 'below min_n'),
                         ({'published_sample': {**sample, 'n': None}}, 'JSON integer')):
            with self.assertRaises(Invalid) as cm:
                check_published_sample(bad)
            self.assertIn(msg, str(cm.exception))

    def test_attribution(self):
        vs = {'n_days': 60, 'return_pct': 0.031, 'baseline_return_pct': 0.052, 'excess_return_pct': -0.021, 'beta': 0.62,
              'alpha_annual': -0.04, 'alpha_t': -0.7, 'tracking_error_annual': 0.09, 'information_ratio': -0.5}
        full = {'n_days': 60, 'min_days': 20, 'max_drawdown_pct': -0.04, 'turnover': 3.1, 'turnover_trade_days': 14,
                'realized_contribution_pct': 0.012, 'vs_spy': vs, 'contribution': [{'ticker': 'AAPL', 'contribution_pct': -0.004}]}
        check_attribution(full)
        sector = {'sector': 'Energy', 'open_contribution_pct': 0.0, 'realized_contribution_pct': 0.0007}
        closed = {'closed': [{'ticker': 'XOM', 'exits': 1, 'realized_pnl': 74.7, 'contribution_pct': 0.0007}],
                  'fills_recorded': 40, 'fills_from': '2026-12-11'}
        check_attribution({**full, **closed, 'vs_equal_weight': vs, 'vs_universe': {'n_days': 0}, 'unattributed_pct': 0.0002,
                           'by_sector': [sector, {'sector': 'Healthcare', 'positions': 3, 'contribution_pct': 0.006}]})
        check_attribution({'n_days': 3, 'min_days': 20, 'vs_spy': {'n_days': 3}, 'contribution': []})
        self.ok('swing_book', payload(SWING_BOOK, attribution=full))
        for bad, msg in (({**full, 'vs_spy': {**vs, 'excess_return_pct': 0.021}}, 'less baseline'),
                         ({**full, 'vs_spy': {**vs, 'beta': None}}, 'JSON number'),
                         ({**full, 'min_days': None}, 'JSON integer'),
                         ({**full, 'vs_equal_weight': {**vs, 'beta': None}}, 'JSON number'),
                         ({**full, 'by_sector': [{**sector, 'realized_contribution_pct': None}]}, 'JSON number'),
                         ({**full, 'by_sector': [{'sector': 'Healthcare', 'contribution_pct': 0.006}]}, 'JSON integer'),
                         ({**full, **closed, 'closed': [{'ticker': 'XOM', 'contribution_pct': 0.0007}]}, 'JSON integer'),
                         ({**full, **closed, 'fills_from': None}, 'fills_from'),
                         ({**full, 'contribution': [{'ticker': 'AAPL'}]}, 'JSON number')):
            with self.assertRaises(Invalid) as cm:
                check_attribution(bad)
            self.assertIn(msg, str(cm.exception))

    def test_whales_coverage(self):
        self.ok('polymarket_whales', payload(WHALES, coverage={'expected_markets': 288, 'priced': 287}))
        self.rejects('polymarket_whales', payload(WHALES, coverage={'expected_markets': 288, 'priced': 300}), 'exceeds')
        self.rejects('polymarket_whales', payload(WHALES, coverage={'expected_markets': 288}), 'JSON integer')

    def test_walk_forward(self):
        def book(**w):
            return payload(SWING_BOOK, backtest={**SWING_BOOK['backtest'], 'walk_forward': {
                'windows': 17, 'windows_beating_benchmark': 3, 'avg_edge': -0.032, **w}})
        self.ok('swing_book', book())
        self.rejects('swing_book', book(windows_beating_benchmark=18), 'is not a count')
        self.rejects('swing_book', book(avg_edge=None), 'JSON number')


class NbaMarketBlocks(ContractBase):
    SIDE = {'ece': 0.04, 'ece_if_calibrated': 0.035,
            'buckets': [{'bucket': '40-60%', 'n': 120, 'stated': 0.51, 'won': 0.49}]}
    SUBSET = {'subset': 'model 5+ pts above the quote', 'n': 40, 'won': 0.55, 'clv': 0.004,
              'clv_ci': [-0.01, 0.02], 'roi': 0.03, 'roi_ci': [-0.2, 0.26], 'survives': False}

    def nba(self, side=None, subset=None, **dis):
        return payload(NBA, published_record={
            'market': {'reliability': {'model': {**self.SIDE, **(side or {})}, 'market': self.SIDE}},
            'disagreement': {'n': 90, 'subsets_tried': 6, 'interval': 'i', 'basis': 'b',
                             'subsets': [{**self.SUBSET, **(subset or {})}], **dis}})

    def test_blocks_pass_and_are_optional(self):
        self.ok('nba', self.nba())
        self.ok('nba', payload(NBA, published_record={'market': {'n': 3}, 'disagreement': None}))

    def test_malformed_blocks_are_refused(self):
        for bad, msg in ((self.nba(side={'ece': None}), 'ece'),
                         (self.nba(side={'buckets': [{'bucket': '0-20%', 'n': 0, 'stated': 0.1, 'won': 0.0}]}), 'empty bucket'),
                         (self.nba(side={'buckets': None}), 'buckets list'),
                         (self.nba(subset={'survives': True}), 'disagrees with its corrected intervals'),
                         (self.nba(subset={'n': 91}), 'staked picks'),
                         (self.nba(subset={'roi_ci': [0.3, 0.1]}), 'low above high'),
                         (self.nba(subsets_tried=0), 'at most subsets_tried')):
            self.rejects('nba', bad, msg)


class NflCloseAge(unittest.TestCase):
    ROW = {'within_minutes': 60, 'n': 12, 'model_log_loss': 0.66, 'market_log_loss': 0.62, 'log_loss_diff': 0.04,
           'ci_low': -0.02, 'ci_high': 0.1, 'model_brier': 0.23, 'market_brier': 0.21}

    def test_close_age(self):
        check_close_age({'n': 3})
        check_close_age({'median_close_age_minutes': 95, 'by_close_age': [self.ROW, {'within_minutes': 15, 'n': 0}]})
        for bad, msg in (({'median_close_age_minutes': 95.5}, 'JSON integer'),
                         ({'by_close_age': [{**self.ROW, 'ci_low': 0.2}]}, 'low above high'),
                         ({'by_close_age': [{'within_minutes': 60, 'n': 4}]}, 'JSON number')):
            with self.assertRaises(Invalid) as cm:
                check_close_age(bad)
            self.assertIn(msg, str(cm.exception))


class WhalesRecord(ContractBase):
    CELL = {'n': 400, 'mean_return': -0.021, 'ci95': [-0.06, 0.018]}
    WALLET = {'wallet': '0x12..ab', 'days': 6, 'profitable': 5, 'net_pnl': 310.5, 'roi': 0.04,
              'p_value': 0.02, 'p_bonferroni': 0.6}

    def whales(self, cell=None, wallet=None, **by_wallet):
        return payload(WHALES, track_record={'verdict': 'No edge found.', 'copy': {
            'days': 9, 'delay_secs': 5, 'missed': 12, 'all': {**self.CELL, **(cell or {})}, 'baseline': self.CELL,
            'excess_daily_t': None, 'by_price': {'under 30c': self.CELL}, 'by_secs': {}},
            'by_wallet': {'wallets_examined': 30, 'survive_bonferroni': 0,
                          'best': [{**self.WALLET, **(wallet or {})}], **by_wallet}})

    def test_blocks_pass_and_are_optional(self):
        self.ok('polymarket_whales', self.whales())
        self.ok('polymarket_whales', payload(WHALES, track_record={'verdict': None, 'copy': None, 'by_wallet': None}))

    def test_malformed_blocks_are_refused(self):
        for bad, msg in ((self.whales(cell={'ci95': [0.1]}), '[low, high]'),
                         (self.whales(cell={'n': 0}), 'at least one follow'),
                         (self.whales(wallet={'profitable': 7}), 'exceeds days'),
                         (self.whales(wallet={'p_bonferroni': 0.01}), 'is below its p_value'),
                         (self.whales(wallet={'p_value': 0.001, 'p_bonferroni': 0.03}), 'fewer than the listed'),
                         (self.whales(wallets_examined=0), 'at most wallets_examined')):
            self.rejects('polymarket_whales', bad, msg)


class ProducerFields0102(ContractBase):
    """Optional fields four producers gained on 2027-01-02."""
    SHARE = {'awards_n': 6, 'top_awardee': 'ACME LLC', 'top_awardee_share': 0.333, 'median_award': 1945371.95}

    def lanes(self, **over):
        return payload(CONTRACTS, lanes=[{**CONTRACTS['lanes'][0], **self.SHARE, **over}])

    def test_lane_concentration(self):
        self.ok('contracts', self.lanes())
        self.ok('contracts', self.lanes(median_award=None))
        for over, msg in (({'top_awardee_share': 1.2}, 'probability'), ({'top_awardee_share': 0.1}, 'under one award'),
                          ({'awards_n': 0}, 'under one award'), ({'awards_n': 6.0}, 'JSON integer'),
                          ({'top_awardee': ''}, 'non-empty string'), ({'median_award': '4m'}, 'JSON number')):
            self.rejects('contracts', self.lanes(**over), msg)

    def test_markets_missing(self):
        self.ok('real_estate', payload(REAL_ESTATE, markets_missing=['Los Angeles, CA']))
        self.ok('real_estate', payload(REAL_ESTATE, markets_missing=[]))
        self.rejects('real_estate', payload(REAL_ESTATE, markets_missing='Los Angeles, CA'), 'must be a list')
        self.rejects('real_estate', payload(REAL_ESTATE, markets_missing=[None]), 'non-empty string')
        self.rejects('real_estate', payload(REAL_ESTATE, markets_missing=REAL_ESTATE['markets'][:1]), 'not both')

    def test_oracle_disagreement(self):
        cov = {'priced': 287, 'expected_markets': 288}
        self.ok('polymarket_whales', payload(WHALES, coverage=cov))
        self.ok('polymarket_whales', payload(WHALES, coverage={**cov, 'oracle_checked': 287, 'oracle_disagree': 55}))
        for bad, msg in (({'oracle_checked': 50, 'oracle_disagree': 55}, 'not within'),
                         ({'oracle_checked': 50, 'oracle_disagree': -1}, 'not within'),
                         ({'oracle_checked': 50}, 'JSON integer'), ({'oracle_checked': 0.5, 'oracle_disagree': 0}, 'JSON integer')):
            self.rejects('polymarket_whales', payload(WHALES, coverage={**cov, **bad}), msg)


class ContractsExtras(ContractBase):
    FIT = {'k': 20, 'top_k_hits': 6, 'precision_at_k': 0.3, 'n': 60, 'base_hits': 15, 'base_rate': 0.25,
           'z': 0.52, 'verdict': 'fit is not shown to rank them above chance.'}

    def notice(self, **over):
        return {**CONTRACTS['open'][0], 'days_left': 5, 'set_aside': '', 'incumbents': [
            {'awardee': 'ACME LLC', 'amount': 81000.0, 'end_date': '2026-12-31', 'award_id': 'W912'}], **over}

    def test_extras_pass_and_are_optional(self):
        self.ok('contracts', payload(CONTRACTS, open=[self.notice()], closing_soon=[self.notice()],
                                     fit_validation=self.FIT, incumbents_note='USAspending lookup failed: timeout'))
        self.ok('contracts', payload(CONTRACTS, fit_validation={'n': 8, 'verdict': 'Cannot be validated: 8 open notices.'}))
        self.ok('contracts', payload(CONTRACTS, open=[self.notice(incumbents=[{'awardee': 'ACME LLC', 'amount': None, 'end_date': None}])]))

    def test_malformed_extras_are_refused(self):
        for bad, msg in ((payload(CONTRACTS, closing_soon=[self.notice(deadline='2026-09-01')]), 'already closed'),
                         (payload(CONTRACTS, closing_soon=[self.notice(days_left=None)]), 'JSON integer'),
                         (payload(CONTRACTS, open=[self.notice(incumbents=[{'amount': 5}])]), 'non-empty string'),
                         (payload(CONTRACTS, open=[self.notice(incumbents='ACME')]), 'must be a list'),
                         (payload(CONTRACTS, open=[self.notice(set_aside=None)]), 'must be a string'),
                         (payload(CONTRACTS, fit_validation={**self.FIT, 'top_k_hits': 21}), 'do not nest'),
                         (payload(CONTRACTS, fit_validation={'n': 8}), 'non-empty string'),
                         (payload(CONTRACTS, incumbents_note=''), 'non-empty string')):
            self.rejects('contracts', bad, msg)


class PaperABDaily(ContractBase):
    def test_daily_series(self):
        d = copy.deepcopy(PAPER_AB)
        d['daily'] = [{'date': '2026-09-25', 'pnl': {'taker_v1': -1.0, 'maker_mid': 2.0}},
                      {'date': '2026-09-26', 'pnl': {'taker_v1': 0.5, 'maker_mid': 0.1}}]
        self.ok('pm_btc_paper', d)
        d['daily'].reverse()
        self.rejects('pm_btc_paper', d, 'ascending')
        d['daily'] = [{'date': '2026-09-25', 'pnl': {'taker_v1': '1'}}]
        self.rejects('pm_btc_paper', d, 'must be a number')


class SlateBetRuleTest(unittest.TestCase):
    """check_slate_bet: the value rule ties status to edge; every_pick ties it to the pick."""

    def _game(self, **bet):
        b = {"status": "bet", "team": "IND", "selection": "Indiana Pacers", "price": 1.4,
             "model_prob": 0.65, "edge": -0.064, "book": "FanDuel",
             "quoted_at": "2026-11-18T19:30:00Z", **bet}
        return {"away_team": "WSH", "home_team": "IND", "away_team_full": "Washington Wizards",
                "home_team_full": "Indiana Pacers", "pick": "IND", "bet": b}

    def _check(self, g):
        from validate_predictions import check_slate_bet
        check_slate_bet("games[0]", g)

    def test_value_rule_rejects_bet_without_edge(self):
        with self.assertRaises(Invalid):
            self._check(self._game())

    def test_every_pick_accepts_negative_edge_on_the_pick(self):
        self._check(self._game(rule="every_pick"))

    def test_every_pick_must_be_on_the_pick(self):
        with self.assertRaises(Invalid):
            self._check(self._game(rule="every_pick", team="WSH", selection="Washington Wizards"))

    def test_every_pick_never_passes(self):
        with self.assertRaises(Invalid):
            self._check(self._game(rule="every_pick", status="pass"))

    def test_unknown_rule_rejected(self):
        with self.assertRaises(Invalid):
            self._check(self._game(rule="martingale"))


class CryptoFundTest(unittest.TestCase):
    """crypto_fund_carry / crypto_fund_drift: paper only, a self-consistent return,
    counts that match their lists."""

    def _payload(self, **over):
        d = {"generated_at": NOW.isoformat(), "fund": "drift", "paper": True,
             "strategy": "Funding vs realized drift", "started": "2026-09-08",
             "starting_equity": 7000.0, "equity": 7070.0, "return_pct": 0.01,
             "realized_pnl": 50.0, "unrealized_pnl": 20.0, "fees": 10.0,
             "open_positions": 1, "closed_trades": 1,
             "equity_curve": [{"date": "2026-09-08 01:00", "equity": 7000.0}, {"date": "2026-09-09 01:00", "equity": 7070.0}],
             "daily": [{"date": "2026-09-09", "equity": 7070.0, "pnl": 70.0}],
             "positions": [{"coin": "ABC", "legs": "Gate", "side": "long", "margin": 1000.0, "funding": 1.0, "pnl": 20.0}],
             "closes": [{"date": "2026-09-08 20:00", "coin": "XYZ", "what": "long closed: stop", "pnl": 50.0}],
             "settlement": {"real": 3, "estimated": 0, "note": "from venue history"},
             "asleep_hours": 0, "excluded_hours": 0}
        d.update(over)
        return d

    def test_a_valid_fund_passes(self):
        validate("crypto_fund_drift", self._payload(), now=NOW)

    def test_real_money_is_refused(self):
        with self.assertRaises(Invalid):
            validate("crypto_fund_drift", self._payload(paper=False), now=NOW)

    def test_return_must_match_equity_and_base(self):
        with self.assertRaises(Invalid):
            validate("crypto_fund_drift", self._payload(return_pct=0.05), now=NOW)

    def test_open_count_must_match_positions(self):
        with self.assertRaises(Invalid):
            validate("crypto_fund_drift", self._payload(open_positions=3), now=NOW)

    EXTRAS = {
        "price_pnl": 12.0, "funding_pnl": 3.0,
        "benchmark": {"name": "BTC buy and hold", "curve": [{"date": "2026-09-08 01:00", "equity": 7000.0},
                                                             {"date": "2026-09-09 01:00", "equity": 7010.0}]},
        "edge_by_bucket": {"trades": 90, "cells": 2, "bonferroni_t": 2.24, "survive_bonferroni": ["side=long"],
                           "rows": [{"by": "side", "bucket": "long", "n": 50, "gross": 4.0, "net": 3.0, "t": 2.9, "ci95": [1.0, 5.0]},
                                    {"by": "side", "bucket": "short", "n": 40, "gross": 1.0, "net": 0.1, "t": 0.2, "ci95": [-2.0, 2.2]}]},
        "exposure": {"gross_notional": 2000.0, "largest_position_pct": 14.1, "venue_limit": 1000.0},
        "funding_forecast": {"since": "2026-09-08", "forecast": 10.0, "settled": 2.0, "capture": 0.2},
        "counterfactuals": {"note": "Closed trades re-summed.", "rows": [
            {"scenario": "actual", "n": 90, "final_equity": 6800.0, "net_per_trade": -2.2, "t": -1.1, "max_drawdown_pct": -9.5},
            {"scenario": "kill switch at 20% drawdown, no re-arm", "n": 1, "final_equity": 6990.0, "net_per_trade": -10.0, "t": None, "max_drawdown_pct": -0.14}],
            "cooldown_split_sample": {"chosen_hours": 4, "n_first": 45, "n_second": 45, "second_net": -80.0,
                                      "second_net_with_rule": -60.0, "removed": 5, "removed_net_per_trade": -4.0, "removed_t": -0.9}},
    }

    def _extras(self, block, **over):
        d = self._payload(**copy.deepcopy(self.EXTRAS))
        d[block].update(over)
        return d

    def test_extra_blocks_pass_and_null_ones_are_absent(self):
        validate("crypto_fund_drift", self._payload(**self.EXTRAS), now=NOW)
        validate("crypto_fund_drift", self._payload(funding_forecast=None, benchmark=None, counterfactuals=None), now=NOW)

    def test_malformed_extra_blocks_are_refused(self):
        row = dict(self.EXTRAS["edge_by_bucket"]["rows"][0])
        for bad in (self._payload(price_pnl="12"),
                    self._extras("benchmark", curve=[{"date": "2026-09-09", "equity": 1.0}, {"date": "2026-09-08", "equity": 1.0}]),
                    self._extras("benchmark", curve=[{"date": "2026-09-09", "equity": 0}]),
                    self._extras("edge_by_bucket", survive_bonferroni=["side=short"]),
                    self._extras("edge_by_bucket", rows=[{**row, "n": 1}]),
                    self._extras("edge_by_bucket", rows=[{**row, "ci95": [5.0, 1.0]}]),
                    self._extras("exposure", gross_notional=None),
                    self._extras("counterfactuals", note=None),
                    self._extras("counterfactuals", rows=[]),
                    self._extras("counterfactuals", rows=[{**self.EXTRAS["counterfactuals"]["rows"][0], "max_drawdown_pct": 9.5}]),
                    self._extras("counterfactuals", rows=[{**self.EXTRAS["counterfactuals"]["rows"][0], "n": 0}]),
                    self._extras("counterfactuals", cooldown_split_sample=None),
                    self._extras("counterfactuals", cooldown_split_sample={
                        **self.EXTRAS["counterfactuals"]["cooldown_split_sample"], "removed_net_per_trade": None}),
                    self._extras("funding_forecast", settled="2")):
            with self.assertRaises(Invalid):
                validate("crypto_fund_drift", bad, now=NOW)

    def test_kill_switch_report(self):
        def fund(**ks):
            return self._payload(risk={"days": 30, "drawdown_pct": -41.2, "kill_switch": {
                "at_drawdown_pct": -20.0, "tripped": "2026-09-20 08:00", "equity_then": 5590.0, "pnl_since": -1633.0, **ks}})
        validate("crypto_fund_drift", fund(), now=NOW)
        validate("crypto_fund_drift", fund(tripped=None, equity_then=None, pnl_since=None), now=NOW)
        validate("crypto_fund_drift", self._payload(risk={"days": 30}), now=NOW)
        for bad in (fund(at_drawdown_pct=20.0), fund(pnl_since=None), fund(tripped=20260920),
                    self._payload(risk={"drawdown_pct": 3.0})):
            with self.assertRaises(Invalid):
                validate("crypto_fund_drift", bad, now=NOW)

    def test_fund_must_match_the_feed_it_is_published_as(self):
        with self.assertRaises(Invalid):
            validate("crypto_fund_carry", self._payload(), now=NOW)

    def test_side_is_long_short_or_null(self):
        bad = self._payload()
        bad["positions"][0]["side"] = "both"
        with self.assertRaises(Invalid):
            validate("crypto_fund_drift", bad, now=NOW)


LIVE = pathlib.Path(__file__).resolve().parents[2] / 'predictions'
FEED_OF = {'businesses': 'business_hunter'}


def live(name):
    data = json.loads((LIVE / f'{name}.json').read_text())
    return data, datetime.fromisoformat(data['generated_at'].replace('Z', '+00:00'))


class LivePayloads(unittest.TestCase):
    """The published files themselves, each judged at its own generated_at."""

    def refused(self, name, edit):
        data, now = live(name)
        edit(data)
        with self.assertRaises(Invalid):
            validate(FEED_OF.get(name, name), data, now=now)

    def accepted(self, name, edit):
        data, now = live(name)
        edit(data)
        validate(FEED_OF.get(name, name), data, now=now)

    def test_every_live_file_passes(self):
        for path in sorted(LIVE.glob('*.json')):
            with self.subTest(path.stem):
                data, now = live(path.stem)
                validate(FEED_OF.get(path.stem, path.stem), data, now=now)

    def test_fund_sharpe_interval(self):
        for fund in ('crypto_fund_carry', 'crypto_fund_drift'):
            self.accepted(fund, lambda d: d['risk'].pop('sharpe_ci95'))
            self.refused(fund, lambda d: d['risk'].update(sharpe_ci95=[1.0]))
            self.refused(fund, lambda d: d['risk'].update(sharpe_ci95=[5.0, -5.0]))
            self.refused(fund, lambda d: d['risk'].update(sharpe_ci95=[d['risk']['sharpe_annualized'] + 1, d['risk']['sharpe_annualized'] + 2]))

    def test_kalshi_ledger_gap(self):
        arm = lambda d: next(a for a in d['arms'] if a.get('decomposition'))['decomposition']
        self.accepted('kalshi_mm_paper', lambda d: arm(d).pop('ledger_gap'))
        self.refused('kalshi_mm_paper', lambda d: arm(d).update(ledger_gap='57.18'))

    def test_kalshi_restated(self):
        def add(d, **over):
            a = d['arms'][1]
            a['restated'] = {'pnl': round(a['pnl'] - 5, 2), 'ledger_gap': 5.0, 'cumulative': {'2026-12-25': round(a['pnl'] - 5, 2)},
                             'pnl_per_unit': -0.4, 'pnl_per_unit_ci': [-1.0, 0.2], **over}
            d['restated'] = {'comparisons': d['comparisons'], 'multiple_comparisons': d['multiple_comparisons']}
        self.accepted('kalshi_mm_paper', add)
        self.accepted('kalshi_mm_paper', lambda d: add(d, pnl_per_unit=None, pnl_per_unit_ci=None))
        self.refused('kalshi_mm_paper', lambda d: add(d, ledger_gap=9.0))
        self.refused('kalshi_mm_paper', lambda d: add(d, cumulative=[1.0]))
        self.refused('kalshi_mm_paper', lambda d: add(d, cumulative={}))
        self.refused('kalshi_mm_paper', lambda d: add(d, cumulative={'2026-12-25': d['arms'][1]['pnl'] - 9}))
        self.refused('kalshi_mm_paper', lambda d: add(d, cumulative={'2026-12-25': None}))
        self.refused('kalshi_mm_paper', lambda d: add(d, pnl_per_unit_ci=[1.0, -1.0]))
        self.refused('kalshi_mm_paper', lambda d: (add(d), d['restated'].pop('multiple_comparisons')))
        self.refused('kalshi_mm_paper', lambda d: (add(d), d.update(restated={
            'comparisons': [{**d['comparisons'][0], 'p_value': 0.5}],
            'multiple_comparisons': {**d['multiple_comparisons'], 'survive_bonferroni': [
                f"{d['comparisons'][0]['treatment']} vs {d['comparisons'][0]['control']}"]}})))

    def test_f1_grid_baseline(self):
        tr = lambda d: d['track_record']
        self.accepted('f1', lambda d: (tr(d).pop('vs_grid'), [r.pop('grid_baseline') for r in tr(d)['races']]))
        self.refused('f1', lambda d: tr(d)['vs_grid'].update(n_races=tr(d)['races_scored'] + 1))
        self.refused('f1', lambda d: tr(d)['vs_grid'].update(baseline_winner_hit_rate=1.5))
        self.refused('f1', lambda d: tr(d)['vs_grid'].update(baseline_podium_hits=99))
        self.refused('f1', lambda d: tr(d)['vs_grid'].pop('spearman_diff_t'))
        self.refused('f1', lambda d: tr(d)['races'][0]['grid_baseline'].update(podium_hits=4))

    def test_contracts_office_awards_and_fit_reasons(self):
        lane = lambda d: next(x for x in d['lanes'] if x.get('office_awards'))
        self.accepted('contracts', lambda d: ([x.pop('office_awards', None) for x in d['lanes']], [n.pop('fit_reasons') for n in d['open']]))
        self.refused('contracts', lambda d: lane(d)['office_awards'][0].update(awardee=''))
        self.refused('contracts', lambda d: lane(d)['office_awards'][0].update(amount='9M'))
        self.refused('contracts', lambda d: lane(d)['office_awards'][0].update(date='22 Dec'))
        self.refused('contracts', lambda d: lane(d)['office_awards'][0].pop('lane_solicitation'))
        self.refused('contracts', lambda d: d['open'][0].update(fit_reasons='+40 OBSERVED lane'))
        self.refused('contracts', lambda d: d['open'][0].update(fit=None))

    def test_mlb_published_blocks(self):
        pr = lambda d: d['published_record']
        self.accepted('mlb', lambda d: [pr(d).pop(k) for k in ('calibration', 'vs_market', 'bet_breakdown', 'bankroll')])
        self.refused('mlb', lambda d: pr(d)['calibration'][0].update(realized=1.2))
        self.refused('mlb', lambda d: pr(d)['calibration'][0].update(realized_ci95=[0.6, 0.4]))
        self.refused('mlb', lambda d: pr(d)['vs_market'].update(diff=-pr(d)['vs_market']['diff']))
        self.refused('mlb', lambda d: pr(d)['vs_market'].pop('diff_ci95'))
        self.refused('mlb', lambda d: pr(d)['bet_breakdown']['by_side'][0].pop('roi_ci95'))
        self.refused('mlb', lambda d: pr(d)['bankroll'].pop('quarter_kelly'))
        self.refused('mlb', lambda d: pr(d)['bankroll']['flat_100'].update(max_drawdown=-0.1))
