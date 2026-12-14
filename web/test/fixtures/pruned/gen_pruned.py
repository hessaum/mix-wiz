# Generates web/test/fixtures/pruned/sixmax_deuce_3max_cash_100bb.json: the synthetic contract-C multiway fixture
# (../limp/sixmax_deuce_3max_cash_100bb.json, every strategy number invented) re-exported the way the current engine
# writes it: every action whose child is a real continuation (a decision node, or a closed blind-vs-blind pot that goes
# on to the draw) but was cut for low line reach carries `pruned: true`; hand-ending actions (fold win, showdown, the
# all-in draw-equity leaf of a non-BvB pot) carry no flag. Run: python3 gen_pruned.py (from this directory).
import json, os
HERE = os.path.dirname(os.path.abspath(__file__))
src = json.load(open(os.path.join(HERE, '..', 'limp', 'sixmax_deuce_3max_cash_100bb.json')))
# (node history, action kind, size) of the low-reach continuations of the fixture tree
PRUNED = {
    ('1', 'raise', 2.3),                       # BTN open 2.3: SB / BB still to act
    ('10', 'raise', 2.0), ('10', 'raise', 2.3),  # SB open vs the BB
    ('101', 'raise', 4.5),                     # BB big iso vs the SB limp
    ('1011', 'call', 3.0),                     # SB calls the iso: blind-vs-blind pot closes -> the draw (NOT a leaf)
    ('1011', 'raise', 9.0),                    # SB re-raises the iso
    ('1010', 'draw1', 1), ('1010', 'draw2', 2), ('1010', 'draw3', 3),     # SB draw decisions (BB draws next)
    ('10100', 'draw1', 1), ('10100', 'draw2', 2), ('10100', 'draw3', 3),  # BB draw decisions (post-draw betting next)
    ('1010000', 'bet', 2.5),                   # BB bets after the SB check: SB to respond
    ('1010001', 'allin', 100),                 # BB jams over the post-draw bet: SB to respond
    ('11', 'call', 2.0), ('11', 'raise', 7.0), # SB flat / 3-bet vs the BTN open: BB still to act
    ('110', 'raise', 7.5),                     # BB 3-bets the BTN open
}
seen = set()
for nid, node in src['tree'].items():
    for a in node['actions']:
        k = (nid, a['kind'], a['size_bb'])
        if k in PRUNED:
            assert a['to'] not in src['tree'], k
            a['pruned'] = True
            seen.add(k)
assert seen == PRUNED, PRUNED - seen
src['note'] += (' The tree export keeps only lines with reach >= 0.03% (preflop) / 0.002% (post-draw): an action whose `to`'
                ' child is absent from `tree` ends the hand (fold, showdown or all-in equity leaf) unless it carries'
                ' `pruned: true`, which marks a low-reach continuation the solver did play but that is not exported.')
with open(os.path.join(HERE, 'sixmax_deuce_3max_cash_100bb.json'), 'w') as f:
    json.dump(src, f, separators=(',', ':'))
print('ok', len(seen), 'flags')
