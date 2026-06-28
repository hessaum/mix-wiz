#!/usr/bin/env python3
"""Preflop RAISE-or-FOLD solver, by the exact 5-card combination.
When first into the pot you can only open or fold, so the solved RFI strategy IS a
raise/fold solver. Maps your exact hand -> its solved class -> the GTO open frequency.

  rfi.py <game> <cash|mtt> <depth> <seats> <pos> "<5 cards>"   # one hand
  rfi.py <game> <cash|mtt> <depth> <seats> <pos> chart          # all classes
games: deuce(2-7) a5 high badeucy badacey archie  ·  seats: 2(=HU) 3..8
"""
import json, sys, subprocess, os, glob
REPO = "/Users/terror/two-seven-gto"
PREFIX = {"deuce":"","a5":"a5_","high":"high_","badeucy":"badeucy_","badacey":"badacey_","archie":"archie_"}
GAMENAME = {"deuce":"2-7 Single Draw","a5":"A-5 Single Draw","high":"5-Card High",
            "badeucy":"Badeucy","badacey":"Badacey","archie":"Archie 66"}

def classify(game, hand):
    r = subprocess.run([f"{REPO}/target/release/deuce","classify",game,hand],
                       capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit(f"bad hand: {r.stderr.strip()}")
    return json.loads(r.stdout.strip())

def find(paths):
    for p in paths:
        if os.path.exists(p): return p
    return None

def depths_available(game, seats, fmt):
    if seats == 2:
        pat = f"{REPO}/web/public/ranges/{PREFIX[game]}{fmt}_*bb.json"
    else:
        pat = f"{REPO}/ranges/sixmax_{game}_{seats}max_{fmt}_*bb.json"
    ds = []
    for p in glob.glob(pat) + glob.glob(pat.replace("/ranges/","/web/public/ranges/")):
        try: ds.append(int(os.path.basename(p).split("_")[-1].replace("bb.json","")))
        except: pass
    return sorted(set(ds))

def load(game, fmt, depth, seats):
    if seats == 2:
        p = find([f"{REPO}/web/public/ranges/{PREFIX[game]}{fmt}_{depth}bb.json",
                  f"{REPO}/ranges/{PREFIX[game]}{fmt}_{depth}bb.json"])
        if not p: return None, None
        d = json.load(open(p)); return d["ranges"]["rfi"], None   # HU: rfi[class]
    p = find([f"{REPO}/ranges/sixmax_{game}_{seats}max_{fmt}_{depth}bb.json",
              f"{REPO}/web/public/ranges/sixmax_{game}_{seats}max_{fmt}_{depth}bb.json"])
    if not p: return None, None
    d = json.load(open(p)); return d["rfi"], d.get("positions")    # MP: rfi[pos][class]

def verdict(openf):
    if openf is None: return "n/a", ""
    pct = openf*100
    if pct >= 99.5: return "RAISE", ""
    if pct <= 0.5:  return "FOLD", ""
    if pct >= 50:   return "RAISE", f"(mixed {pct:.0f}%)"
    return "FOLD", f"(mixed {pct:.0f}%)"

def main():
    a = sys.argv[1:]
    if len(a) < 6: sys.exit(__doc__)
    game, fmt, depth, seats, pos = a[0], a[1], int(a[2]), int(a[3]), a[4].upper()
    arg6 = a[5]
    avail = depths_available(game, seats, fmt)
    if depth not in avail and avail:
        near = min(avail, key=lambda d: abs(d-depth))
        print(f"(no {depth}bb solve for this spot; using nearest = {near}bb)")
        depth = near
    rfi, positions = load(game, fmt, depth, seats)
    if rfi is None:
        sys.exit(f"no solved RFI for {game} {seats}-max {fmt} (have depths: {avail or 'none'}; "
                 f"3/4/5-max currently solved for 2-7 only).")
    seatlbl = "heads-up" if seats==2 else f"{seats}-max · {pos}"
    head = f"{GAMENAME[game]} · {fmt.upper()} · {depth}bb · {seatlbl}"
    def row_for(slug):
        if seats == 2: return rfi.get(slug, {}).get("open")
        return rfi.get(pos, {}).get(slug, {}).get("open")

    if arg6.lower() == "chart":
        print(f"\n{head}  —  RFI raise/fold by class\n")
        # class order from the HU classes / sixmax classes
        order = (["pat7","pat8","pat9","pat10","draw1_7","draw1_8","draw1_9","draw1_10","draw2_strong","draw2_weak","draw3_plus"]
                 if game in ("deuce",) else None)
        keys = order or (list(rfi.keys()) if seats==2 else list(rfi.get(pos,{}).keys()))
        for slug in keys:
            o = row_for(slug)
            if o is None: continue
            v, note = verdict(o)
            col = "  " if v=="RAISE" else "  "
            print(f"  {slug:13s}  open {o*100:5.1f}%   {v:5s} {note}")
        if seats != 2:
            print(f"\n  positions available: {positions}  (BB has no open — it's the last seat)")
        return
    # single hand
    cl = classify(game, arg6)
    o = row_for(cl["class_slug"])
    v, note = verdict(o)
    print(f"\n{head}")
    print(f"  hand: {arg6}   →   class: {cl['class_label']}  ({cl['class_slug']})")
    if o is None:
        print(f"  (no entry — is '{pos}' a valid opening seat? positions: {positions})")
    else:
        print(f"  GTO open: {o*100:.1f}%      →      ***  {v}  ***  {note}")
    print()

if __name__ == "__main__":
    main()
