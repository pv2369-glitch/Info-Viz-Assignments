// Top 10 delay chains for a filter, from the files written by analysis/74_chain_files.py
export const CHAIN_SHARDS = 2048;

// split lo..hi into aligned power-of-two blocks, coded level * base + index like the rank files
function blocks(lo, hi, maxLevel, base) {
  const out = [];
  while (lo <= hi) {
    let l = 0;
    while (l < maxLevel && lo % (1 << (l + 1)) === 0 && lo + (1 << (l + 1)) - 1 <= hi) l++;
    out.push(l * base + (lo >> l));
    lo += 1 << l;
  }
  return out;
}

// f = { w0, w1, h0, h1, airlines: [], airport: IATA code or null }; load(path) returns parsed JSON
export async function topChains(f, load, root = "data/chains") {
  const best = [];
  const keep = (m, c) => best.push([m, c]);
  if (f.airport) {
    const d = await load(`${root}/airport/${f.airport}.json`);
    const as = f.airlines.length ? new Set(f.airlines) : null;
    // already biggest first, so stop at the tenth match
    for (let i = 0; i < d.c.length && best.length < 10; i++) {
      if (d.w[i] >= f.w0 && d.w[i] <= f.w1 && d.h[i] >= f.h0 && d.h[i] <= f.h1 && (!as || as.has(d.a[i]))) keep(d.m[i], d.c[i]);
    }
  } else {
    const hk = new Set(blocks(f.h0, f.h1, 5, 32));
    const as = new Set(f.airlines.length ? f.airlines : [-1]);
    const files = await Promise.all(blocks(f.w0, f.w1, 8, 256).map((k) => load(`${root}/rank/${k}.json`)));
    for (const d of files) {
      for (let i = 0; i < d.c.length; i++) if (as.has(d.a[i]) && hk.has(d.h[i])) keep(d.m[i], d.c[i]);
    }
    best.sort((x, y) => y[0] - x[0] || x[1] - y[1]);
    best.length = Math.min(best.length, 10);
  }
  const shards = await Promise.all(best.map(([, c]) => load(`${root}/legs/${c % CHAIN_SHARDS}.json`)));
  return best.map(([, cid], i) => {
    const [a, w, h, min, date, tail, legs] = shards[i][cid];
    return { cid, a, w, h, min, date, tail, legs };
  });
}
