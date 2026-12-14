# Generates the synthetic 3-bet fixtures (engine sizes: the BB's small 3-bet and jam over the open) for
# web/test/fixtures/threebet/. Hand-shaped: class lists / weights / draw tables are borrowed from the shipped a5 / archie
# files; every strategy number is invented. The full-hand tree's pre-draw strategies are the RangeFile tables, so the
# preview guard reads a zero gap when every column maps to the right full-tree action.
#   python3 gen_threebet.py <out dir>
import json, sys, os
R = '/Users/terror/two-seven-gto/web/public/ranges'
OUT = sys.argv[1]
base = json.load(open(f'{R}/a5_cash_100bb.json'))
classes = base['classes']; slugs = [c['slug'] for c in classes]; weights = base['class_weights']
NPRE = len(slugs)
def tab(fn): return {s: fn(i, s) for i, s in enumerate(slugs)}
def norm(d):
    t = sum(d.values()); out = {k: round(v / t, 4) for k, v in d.items()}
    k0 = max(out, key=out.get); out[k0] = round(out[k0] + 1 - sum(out.values()), 4)  # rows sum to exactly 1
    return out
strong = lambda i: max(0.0, 1 - i / 7)
def dump(name, obj):
    with open(os.path.join(OUT, name), 'w') as f: json.dump(obj, f, indent=1); f.write('\n')

# ── A) a5 cash 100bb RangeFile: 3-bet 9.3 / small 6.9 / jam, 4-bets 20.8 / 15.4, two iso sizes ──
SZ = {'open_to': 2.75, 'three_bet_to': 9.3, 'four_bet_to': 20.8, 'three_bet_small_to': 6.9, 'four_bet_small_to': 15.4, 'three_bet_jam': True,
      'iso_to': [3.5, 6.0], 'iso_3bet_to': 10.0, 'iso_big_3bet_to': 17.5, 'open_jam': False}
ranges = {
    'rfi': tab(lambda i, s: norm({'fold': 0.05 + 0.7 * (1 - strong(i)), 'limp': 0.05, 'open': 0.15 + 0.6 * strong(i)})),
    'bb_3bet': tab(lambda i, s: norm({'3bet': 0.05 + 0.3 * strong(i), '3bet_jam': 0.02 + 0.1 * strong(i), '3bet_small': 0.04 + 0.2 * strong(i), 'call': 0.4, 'fold': 0.05 + 0.5 * (1 - strong(i))})),
    'opener_vs_3bet': tab(lambda i, s: norm({'4bet': 0.05 + 0.3 * strong(i), 'call': 0.4, 'fold': 0.1 + 0.5 * (1 - strong(i))})),
    'opener_vs_3bet_small': tab(lambda i, s: norm({'4bet': 0.1 + 0.3 * strong(i), 'call': 0.5, 'fold': 0.05 + 0.4 * (1 - strong(i))})),
    'opener_vs_3bet_jam': tab(lambda i, s: {**norm({'call': 0.05 + 0.9 * strong(i), 'fold': 0.1 + 0.8 * (1 - strong(i))}), '4bet': 0.0}),
    'bb_vs_limp': tab(lambda i, s: norm({'check': 0.6, 'iso': 0.1 + 0.3 * strong(i), 'iso_big': 0.05 + 0.2 * strong(i)})),
    'opener_vs_iso': tab(lambda i, s: norm({'3bet': 0.05 + 0.3 * strong(i), 'call': 0.5, 'fold': 0.1 + 0.4 * (1 - strong(i))})),
    'opener_vs_iso_big': tab(lambda i, s: norm({'3bet': 0.05 + 0.25 * strong(i), 'call': 0.4, 'fold': 0.15 + 0.5 * (1 - strong(i))})),
}
rf = {
    'format': 'cash', 'depth_bb': 100, 'iterations': 60000, 'opener_ev_bb': 0.4, 'exploitability_mbb': 0.01, 'purified_exploitability_mbb': 0.8,
    'post_draw_betting': True, 'sizes': SZ, 'abstraction_version': base['abstraction_version'], 'classes': classes, 'class_weights': weights,
    'ranges': ranges, 'draws': base['draws'],
}
dump('a5_cash_100bb.json', rf)

# ── B) matching full-hand tree: the pre-draw lines of A (strategies = the tables, in each node's action order), plus one
# post-draw node reached by BB call → draws, whose two largest bets share the "(50% pot)" label (the larger capped at the
# stack: the all-in) ──
NPOST = 5
def fa(kind, label, size, to): return {'kind': kind, 'label': label, 'size_bb': size, 'to': to}
def fnode(player, pot, acts, table=None, cols=None, space='pre', phase='preflop', rows=None):
    k = len(acts)
    if table is not None: strat = [[table[s].get(c, 0.0) for c in cols] for s in slugs]
    else: strat = rows or [[round(1 / k, 4)] * k for _ in range(NPRE if space == 'pre' else NPOST)]
    return {'phase': phase, 'player': player, 'space': space, 'pot_bb': pot, 'actions': acts, 'strategy': strat, 'ev': [[0.0] * k for _ in strat]}
term = lambda pot: {'phase': 'terminal', 'player': -1, 'space': '', 'pot_bb': pot, 'actions': [], 'strategy': [], 'ev': []}
draws = lambda nxt: [fa('draw', 'Pat', 0, nxt[0]), fa('draw', 'Draw 1', 1, nxt[1]), fa('draw', 'Draw 2', 2, nxt[2]), fa('draw', 'Draw 3', 3, nxt[3])]
r_ = ranges
nodes = {
    '1': fnode(0, 1.5, [fa('fold', 'Fold', 0.0, 0), fa('open', 'Open to 2.8', 2.75, 10), fa('limp', 'Limp', 1.0, 30)], r_['rfi'], ['fold', 'open', 'limp']),
    '0': term(1.5),
    # BB vs open: fold / call / 3-bet 9.3 / 3-bet small 6.9 / jam (the engine's order)
    '10': fnode(1, 4.25, [fa('fold', 'Fold', 0.0, 11), fa('call', 'Call 2.8', 2.75, 20), fa('3bet', '3-bet to 9.3', 9.3, 12), fa('3bet_small', '3-bet to 6.9', 6.9, 13), fa('jam', 'Jam 100.0', 100.0, 14)],
                r_['bb_3bet'], ['fold', 'call', '3bet', '3bet_small', '3bet_jam']),
    '11': term(4.25),
    '12': fnode(0, 12.55, [fa('fold', 'Fold', 0.0, 15), fa('call', 'Call 9.3', 9.3, 101), fa('4bet', '4-bet to 20.8', 20.8, 102)], r_['opener_vs_3bet'], ['fold', 'call', '4bet']),
    '13': fnode(0, 10.15, [fa('fold', 'Fold', 0.0, 16), fa('call', 'Call 6.9', 6.9, 103), fa('4bet', '4-bet to 15.4', 15.4, 104)], r_['opener_vs_3bet_small'], ['fold', 'call', '4bet']),
    '14': fnode(0, 103.25, [fa('fold', 'Fold', 0.0, 17), fa('call', 'Call 100.0', 100.0, 105)], r_['opener_vs_3bet_jam'], ['fold', 'call']),
    '15': term(12.55), '16': term(10.15), '17': term(103.25),
    # SRP: BB draws, LP draws, then the post-draw node with the colliding "(50% pot)" labels
    '20': fnode(1, 6.0, draws([21, 21, 21, 21]), phase='draw1'),
    '21': fnode(0, 6.0, draws([22, 22, 22, 22]), phase='draw1'),
    '22': fnode(1, 6.0, [fa('check', 'Check', 0.0, 106), fa('bet', 'Bet 4.3 (25% pot)', 4.25, 107), fa('bet', 'Bet 99.8 (50% pot)', 99.8, 108), fa('bet', 'Bet 100.0 (50% pot)', 100.0, 109)],
                space='post', phase='bet1'),
    # limp line: BB check / raise 3.5 / raise 6.0; LP vs each iso
    '30': fnode(1, 2.5, [fa('check', 'Check', 0.0, 110), fa('raise', 'Raise to 3.5', 3.5, 31), fa('raise', 'Raise to 6.0', 6.0, 32)], r_['bb_vs_limp'], ['check', 'iso', 'iso_big']),
    '31': fnode(0, 5.0, [fa('fold', 'Fold', 0.0, 33), fa('call', 'Call 3.5', 3.5, 111), fa('3bet', '3-bet to 10.0', 10.0, 112)], r_['opener_vs_iso'], ['fold', 'call', '3bet']),
    '32': fnode(0, 7.5, [fa('fold', 'Fold', 0.0, 34), fa('call', 'Call 6.0', 6.0, 113), fa('3bet', '3-bet to 17.5', 17.5, 114)], r_['opener_vs_iso_big'], ['fold', 'call', '3bet']),
    '33': term(5.0), '34': term(7.5),
}
fh = {
    'game': 'a5', 'format': 'cash', 'depth_bb': 100, 'iterations': 1000, 'opener_ev_bb': 0.4, 'exploitability_mbb': 0.01,
    'purified_exploitability_mbb': 0.8, 'sizes': SZ, 'pre_classes': classes,
    'post_classes': [{'slug': f'm{i}', 'label': f'tier {i}'} for i in range(NPOST)], 'root': 1, 'nodes': nodes,
}
dump('fullhand_a5_cash_100bb.json', fh)

# ── C) shallow archie-like MTT 10bb: open 3.5 → the 3-bet 11.9 is all-in (no jam flag; a zero `3bet_jam` column), the
# small 3-bet 8.8 stays below the stack and the 4-bet over it (19.7) is all-in; open-jam; no limp tables (rfi limp 0) ──
SZ10 = {'open_to': 3.5, 'three_bet_to': 11.9, 'four_bet_to': 26.6, 'three_bet_small_to': 8.8, 'four_bet_small_to': 19.7, 'three_bet_jam': False,
        'iso_to': [5.0, 10.0], 'iso_3bet_to': 14.5, 'open_jam': True}
r10 = {
    'rfi': tab(lambda i, s: norm({'fold': 0.1 + 0.7 * (1 - strong(i)), 'jam': 0.3 * strong(i) + 0.01, 'limp': 0.0, 'open': 0.1 + 0.5 * strong(i)})),
    'bb_3bet': tab(lambda i, s: norm({'3bet': 0.05 + 0.5 * strong(i), '3bet_jam': 0.0, '3bet_small': 0.02 + 0.1 * strong(i), 'call': 0.3, 'fold': 0.05 + 0.6 * (1 - strong(i))})),
    'opener_vs_3bet': tab(lambda i, s: {**norm({'call': 0.1 + 0.8 * strong(i), 'fold': 0.1 + 0.8 * (1 - strong(i))}), '4bet': 0.0}),
    'opener_vs_3bet_small': tab(lambda i, s: norm({'4bet': 0.05 + 0.5 * strong(i), 'call': 0.3, 'fold': 0.1 + 0.5 * (1 - strong(i))})),
    'bb_vs_openjam': tab(lambda i, s: norm({'call': 0.05 + 0.8 * strong(i), 'fold': 0.1 + 0.8 * (1 - strong(i))})),
}
dump('archie_mtt_10bb.json', {**rf, 'format': 'mtt', 'depth_bb': 10, 'sizes': SZ10, 'post_draw_betting': False, 'ranges': r10})

# ── D) humc (real-card) archie MTT 50bb: engine sizes, no limp tables (rfi limp 0) — the limp tables stay optional ──
h = json.load(open(f'{R}/humc_archie_mtt_50bb.json'))
SZ50 = {'open_to': 3.5, 'three_bet_to': 11.9, 'four_bet_to': 26.6, 'three_bet_small_to': 8.8, 'four_bet_small_to': 19.7, 'three_bet_jam': True,
        'iso_to': [5.0, 9.0], 'iso_3bet_to': 14.5, 'iso_big_3bet_to': 26.0, 'open_jam': False}
hs = [c['slug'] for c in h['classes']]
htab = lambda fn: {s: fn(i, s) for i, s in enumerate(hs)}
h['sizes'] = SZ50
h['ranges'] = {
    'rfi': htab(lambda i, s: norm({'fold': 0.2 + 0.6 * (1 - strong(i)), 'limp': 0.0, 'open': 0.2 + 0.6 * strong(i)})),
    'bb_3bet': htab(lambda i, s: norm({'3bet': 0.05 + 0.3 * strong(i), '3bet_jam': 0.01 + 0.05 * strong(i), '3bet_small': 0.03 + 0.2 * strong(i), 'call': 0.4, 'fold': 0.05 + 0.5 * (1 - strong(i))})),
    'opener_vs_3bet': htab(lambda i, s: norm({'4bet': 0.05 + 0.3 * strong(i), 'call': 0.4, 'fold': 0.1 + 0.5 * (1 - strong(i))})),
    'opener_vs_3bet_small': htab(lambda i, s: norm({'4bet': 0.1 + 0.3 * strong(i), 'call': 0.5, 'fold': 0.05 + 0.4 * (1 - strong(i))})),
    'opener_vs_3bet_jam': htab(lambda i, s: {**norm({'call': 0.05 + 0.9 * strong(i), 'fold': 0.1 + 0.8 * (1 - strong(i))}), '4bet': 0.0}),
}
dump('humc_archie_mtt_50bb.json', h)
print('ok')
