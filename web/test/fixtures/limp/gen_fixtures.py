# Generates the synthetic limp/size fixtures (data contracts A/B/C) for web/test/fixtures/limp/.
# Hand-shaped: class lists / weights / draw tables are borrowed from the shipped 2-7 files; every strategy number is invented.
import json, sys, os
R = '/Users/terror/two-seven-gto/web/public/ranges'
OUT = sys.argv[1]
base = json.load(open(f'{R}/cash_25bb.json'))
classes = base['classes']; slugs = [c['slug'] for c in classes]; weights = base['class_weights']
def tab(fn):
    return {s: fn(i, s) for i, s in enumerate(slugs)}
def norm(d):
    t = sum(d.values()); return {k: round(v / t, 4) for k, v in d.items()}
strong = lambda i: max(0.0, 1 - i / 7)
def rfi(i, s, jam=True):
    st = strong(i)
    d = {'open': 0.15 + 0.6 * st, 'limp': 0.05 + 0.1 * (1 - st), 'fold': 0.05 + 0.7 * (1 - st)}
    if jam: d['jam'] = 0.2 * st
    return norm(d)
def rangefile(fmt, depth, sizes, two_iso, jam, post=True):
    r = {
        'rfi': tab(lambda i, s: rfi(i, s, jam)),
        'bb_3bet': tab(lambda i, s: norm({'3bet': 0.1 + 0.4 * strong(i), 'call': 0.5, 'fold': 0.05 + 0.6 * (1 - strong(i))})),
        'opener_vs_3bet': tab(lambda i, s: norm({'4bet': 0.05 + 0.3 * strong(i), 'call': 0.4, 'fold': 0.1 + 0.5 * (1 - strong(i))})),
        'bb_vs_limp': tab(lambda i, s: norm({'check': 0.6, 'iso': 0.1 + 0.3 * strong(i), **({'iso_big': 0.05 + 0.2 * strong(i)} if two_iso else {})})),
        'opener_vs_iso': tab(lambda i, s: norm({'3bet': 0.05 + 0.3 * strong(i), 'call': 0.5, 'fold': 0.1 + 0.4 * (1 - strong(i))})),
    }
    if two_iso: r['opener_vs_iso_big'] = tab(lambda i, s: norm({'3bet': 0.05 + 0.25 * strong(i), 'call': 0.4, 'fold': 0.15 + 0.5 * (1 - strong(i))}))
    if jam: r['bb_vs_openjam'] = tab(lambda i, s: norm({'call': 0.05 + 0.8 * strong(i), 'fold': 0.1 + 0.8 * (1 - strong(i))}))
    return {
        'format': fmt, 'depth_bb': depth, 'iterations': 60000, 'opener_ev_bb': 0.31, 'exploitability_mbb': 0.01, 'purified_exploitability_mbb': 0.2,
        'post_draw_betting': post, 'abstraction_version': base['abstraction_version'], 'sizes': sizes,
        'classes': classes, 'class_weights': weights, 'ranges': r, 'draws': base['draws'],
    }
def dump(name, obj):
    with open(os.path.join(OUT, name), 'w') as f: json.dump(obj, f, indent=1, sort_keys=False); f.write('\n')

# A) 2-7 cash 20bb: open-jam + two iso sizes
SZ20 = {'open_to': 2.0, 'three_bet_to': 6.5, 'four_bet_to': 14, 'iso_to': [3.0, 4.5], 'iso_3bet_to': 10, 'iso_big_3bet_to': 15, 'open_jam': True}
dump('cash_20bb.json', rangefile('cash', 20, SZ20, True, True))
# B) matching full-hand tree, pre-draw limp line only (LP limp → BB check / iso 3 / iso 4.5 → LP fold / call / 3-bet);
# every other child is closed (no node). The limper's re-raise is iso_3bet_to over the small iso, iso_big_3bet_to over the big.
NPRE = len(slugs)
def fa(kind, label, size, to): return {'kind': kind, 'label': label, 'size_bb': size, 'to': to}
def fnode(player, pot, acts, phase='preflop'):
    k = len(acts)
    return {'phase': phase, 'player': player, 'space': 'pre', 'pot_bb': pot, 'actions': acts,
            'strategy': [[round(1 / k, 4)] * k for _ in range(NPRE)], 'ev': [[0.0] * k for _ in range(NPRE)]}
term = lambda pot: {'phase': 'terminal', 'player': -1, 'space': '', 'pot_bb': pot, 'actions': [], 'strategy': [], 'ev': []}
fh = {
    'game': 'deuce', 'format': 'cash', 'depth_bb': 20, 'iterations': 1000, 'opener_ev_bb': 0.3, 'exploitability_mbb': 0.01,
    'purified_exploitability_mbb': 0.2, 'sizes': SZ20, 'pre_classes': classes,
    'post_classes': [{'slug': f'm{i}', 'label': f'tier {i}'} for i in range(5)], 'root': 1,
    'nodes': {
        '1': fnode(0, 1.5, [fa('fold', 'Fold', 0.0, 0), fa('open', 'Open to 2.0', 2.0, 100), fa('limp', 'Limp', 1.0, 2), fa('jam', 'Jam 20.0', 20.0, 101)]),
        '0': term(1.5),
        '2': fnode(1, 2.5, [fa('check', 'Check', 0.0, 102), fa('raise', 'Raise to 3.0', 3.0, 3), fa('raise', 'Raise to 4.5', 4.5, 4)]),
        '3': fnode(0, 4.5, [fa('fold', 'Fold', 0.0, 5), fa('call', 'Call 3.0', 3.0, 103), fa('3bet', '3-bet to 10.0', 10.0, 104)]),
        '4': fnode(0, 6.0, [fa('fold', 'Fold', 0.0, 6), fa('call', 'Call 4.5', 4.5, 105), fa('3bet', '3-bet to 15.0', 15.0, 106)]),
        '5': term(4.5), '6': term(6.0),
    },
}
dump('fullhand_deuce_cash_20bb.json', fh)
# A) 2-7 MTT 75bb: one iso size, no jam
dump('mtt_75bb.json', rangefile('mtt', 75, {'open_to': 2.3, 'three_bet_to': 8.5, 'four_bet_to': 19, 'iso_to': [4.5], 'iso_3bet_to': 13, 'open_jam': False}, False, False))
# A) humc real-card 25bb with the limp line + open-jam
h = json.load(open(f'{R}/humc_deuce_cash_25bb.json'))
rf = rangefile('cash', 25, {'open_to': 2.0, 'three_bet_to': 6.5, 'four_bet_to': 14, 'iso_to': [3.5], 'iso_3bet_to': 11, 'open_jam': True}, False, True)
h['ranges'] = rf['ranges']; h['sizes'] = rf['sizes']; h['post_draw_betting'] = True
h['snow']['ip_bluff_after_pat'] = [0.3, 0.1, 0.05]; h['snow']['ip_bluff_after_draw'] = [0.2, 0.1, 0.02]
dump('humc_deuce_cash_25bb.json', h)

# C) multiway 3-max cash 100bb: SB complete (kind "limp"), per-seat in-band opens, BvB post-draw subtree
NPOST = 5
post_classes = [{'slug': f'm{i}', 'label': 'best made' if i == 0 else ('worst / busted' if i == NPOST - 1 else f'tier {i}')} for i in range(NPOST)]
def rows(fn, n=len(slugs)): return [fn(i) for i in range(n)]
def mix(*ws): t = sum(ws); return [round(w / t, 3) for w in ws]
A = lambda kind, size, to: {'kind': kind, 'size_bb': size, 'to': str(to)}
tree = {
  # BTN first in: fold / open 2.0 / open 2.3 (no open-jam at 100bb: the engine offers it at <=30bb only)
  '1': {'seat': 0, 'bet_to': 1.0, 'actions': [A('fold', 0, 10), A('raise', 2.0, 11), A('raise', 2.3, 12)],
        'strategy': rows(lambda i: mix(0.2 + 0.1 * i, 0.3 * strong(i), 0.4 * strong(i)))},
  # folded to the SB: fold / limp (complete) / open 2.0 / open 2.3
  '10': {'seat': 1, 'bet_to': 1.0, 'actions': [A('fold', 0, 100), A('limp', 1.0, 101), A('raise', 2.0, 102), A('raise', 2.3, 103)],
         'strategy': rows(lambda i: mix(0.1 + 0.15 * i, 0.3, 0.2 * strong(i), 0.3 * strong(i)))},
  # BB vs the SB limp: check (to the draw) / raise 3 / raise 4.5
  '101': {'seat': 2, 'bet_to': 1.0, 'actions': [A('check', 1.0, 1010), A('raise', 3.0, 1011), A('raise', 4.5, 1012)],
          'strategy': rows(lambda i: mix(0.6, 0.2 * strong(i) + 0.02, 0.2 * strong(i) + 0.01))},
  # SB limper vs the 3bb iso: fold / call (BvB, to the draw) / raise 9
  '1011': {'seat': 1, 'bet_to': 3.0, 'actions': [A('fold', 0, 10110), A('call', 3.0, 10111), A('raise', 9.0, 10112)],
           'strategy': rows(lambda i: mix(0.1 + 0.5 * (1 - strong(i)), 0.5, 0.2 * strong(i)))},
  # limped pot, draw: SB draws first, then BB (draw nodes export bet_to 0)
  '1010': {'seat': 1, 'bet_to': 0.0, 'actions': [A('pat', 0, 10100), A('draw1', 1, 10101), A('draw2', 2, 10102), A('draw3', 3, 10103)],
           'strategy': rows(lambda i: mix(*( [1, 0, 0, 0] if i < 4 else [0, 1, 0, 0] if i < 8 else [0, 0, 1, 0.2] )))},
  '10100': {'seat': 2, 'bet_to': 0.0, 'actions': [A('pat', 0, 101000), A('draw1', 1, 101001), A('draw2', 2, 101002), A('draw3', 3, 101003)],
            'strategy': rows(lambda i: mix(*( [1, 0, 0, 0] if i < 4 else [0, 1, 0, 0] if i < 8 else [0, 0.2, 1, 0.2] )))},
  # post-draw betting (rows = post_classes): SB first, check / bet to 2.5 (0.75 × pot 2); BB vs check; BB vs bet
  '101000': {'seat': 1, 'bet_to': 1.0, 'post': True, 'actions': [A('check', 1.0, 1010000), A('bet', 2.5, 1010001)],
             'strategy': [mix(0.3, 0.7), mix(0.6, 0.4), mix(0.8, 0.2), mix(0.9, 0.1), mix(0.6, 0.4)]},
  '1010000': {'seat': 2, 'bet_to': 1.0, 'post': True, 'actions': [A('check', 1.0, 10100000), A('bet', 2.5, 10100001)],
              'strategy': [mix(0.2, 0.8), mix(0.5, 0.5), mix(0.8, 0.2), mix(0.95, 0.05), mix(0.5, 0.5)], 'unvisited': [4]},
  '1010001': {'seat': 2, 'bet_to': 2.5, 'post': True, 'actions': [A('fold', 0, 10100010), A('call', 2.5, 10100011), A('allin', 100, 10100012)],
              'strategy': [mix(0, 0.3, 0.7), mix(0.1, 0.8, 0.1), mix(0.4, 0.6, 0), mix(0.8, 0.2, 0), mix(1, 0, 0)]},
  # BTN opened 2.0: SB fold / call / raise 7 ; BB vs BTN after SB folds: fold / call (closed: equity leaf) / raise 7.5
  '11': {'seat': 1, 'bet_to': 2.0, 'actions': [A('fold', 0, 110), A('call', 2.0, 111), A('raise', 7.0, 112)],
         'strategy': rows(lambda i: mix(0.5 + 0.4 * (1 - strong(i)), 0.1, 0.2 * strong(i)))},
  '110': {'seat': 2, 'bet_to': 2.0, 'actions': [A('fold', 0, 1100), A('call', 2.0, 1101), A('raise', 7.5, 1102)],
          'strategy': rows(lambda i: mix(0.2 + 0.5 * (1 - strong(i)), 0.5, 0.2 * strong(i)))},
}
mw = {
  'game': 'deuce', 'format': 'cash', 'depth_bb': 100, 'seats': 3, 'max_in': 3, 'iterations': 80000000,
  'positions': ['BTN', 'SB', 'BB'], 'classes': classes, 'post_classes': post_classes, 'post_draw': True,
  'class_weights': weights,
  # every engine rfi table carries a zero `call` column (the exporter's legacy limp slot); the SB adds `limp`
  'rfi': {'BTN': tab(lambda i, s: {'fold': 0.6, 'call': 0.0, 'open': 0.4}), 'SB': tab(lambda i, s: {'fold': 0.4, 'call': 0.0, 'limp': 0.35, 'open': 0.25})},
  'vs_open': {'BTN_v_SB': tab(lambda i, s: {'fold': 0.7, 'call': 0.1, '3bet': 0.2}), 'BTN_v_BB': tab(lambda i, s: {'fold': 0.4, 'call': 0.5, '3bet': 0.1}), 'SB_v_BB': tab(lambda i, s: {'fold': 0.4, 'call': 0.45, '3bet': 0.15})},
  'vs_3bet': {'BTN_v_BB': tab(lambda i, s: {'fold': 0.5, 'call': 0.4, '4bet': 0.1})},
  'tree': tree, 'tree_root': '1', 'preflop_infosets': 1234, 'nash_gap_bb': 0.012, 'mc_br_bb': 0.9, 'mc_br_by_seat': [0.9, 0.5, 0.4],
  'limp': {'sb_complete': True, 'post_draw_bvb': True},
  'open_sizes_by_seat': {'BTN': [2.0, 2.3], 'SB': [2.0, 2.3]},
  'note': 'SYNTHETIC FIXTURE (web tests). `mc_br_bb` is not a valid certificate through the post-draw subgames.',
}
dump('sixmax_deuce_3max_cash_100bb.json', mw)
print('ok')
