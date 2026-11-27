// Faster drop-in for makefun-diff 1.0.0: run(input) returns the same patch string as
// diffPatch({ old, new }) for every input, computed with integer line ids and a
// furthest-reaching Myers search over typed arrays instead of per-diagonal path objects.
//
// Rule implemented (from the kit RULES and the house baseline header):
// - Lines are cut after every "\n" only ("\r" stays in its line); a final line without
//   "\n" is a line; the empty text has no lines. Lines match only as equal code units.
// - The longest common prefix of lines is kept, then the longest common suffix of the rest.
// - Between them, Myers greedy search: for d = 0,1,2,... and diagonal k = x-y from -d to d
//   step 2, the furthest point is one old line past the furthest (d-1)-point on k-1
//   (deletion) or one new line past the furthest (d-1)-point on k+1 (insertion), whichever
//   reaches further into the old text; deletion wins ties; no move past either end; no
//   edge-diagonal pruning; then follow equal lines as far as possible. The first path to
//   reach both ends is the script.
// - Patch: header "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then per hunk
//   "@ os ol ns nl" and one line per covered line prefixed =/-/+, deletions before
//   insertions in each change run, up to 3 context lines, runs at most 6 kept lines apart
//   share a hunk; a line ending its text without newline is written with one plus a "%"
//   line; identical texts are the header alone.
//
// Speed comes from: interning every distinct line of both texts once into small integers,
// trimming prefix/suffix on integers, and running Myers on Int32Array furthest points with
// a per-d trace for backtracking. The search is banded by an exact upper bound on the edit
// distance (a patience alignment: longest increasing subsequence of lines unique to both
// middles, with each gap between anchors solved exactly): a diagonal k at step d with
// d + |k - (n - m)| over that bound cannot lie on any shortest script, since finishing
// from it needs at least |k - (n - m)| further edits, so skipping it cannot change the
// furthest points or the first path to the ends. No state is kept between run() calls.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Edit distance of a[a0..a1) into b[b0..b1) by LCS dynamic programming (small ranges). */
function segDistDP(a, a0, a1, b, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n === 0) return m;
  if (m === 0) return n;
  let prev = new Int32Array(m + 1);
  let cur = new Int32Array(m + 1);
  for (let i = 0; i < n; i++) {
    cur[0] = 0;
    const av = a[a0 + i];
    for (let j = 0; j < m; j++) {
      if (av === b[b0 + j]) cur[j + 1] = prev[j] + 1;
      else cur[j + 1] = prev[j + 1] >= cur[j] ? prev[j + 1] : cur[j];
    }
    const t = prev;
    prev = cur;
    cur = t;
  }
  return n + m - 2 * prev[m];
}

/** Edit distance of a[a0..a1) into b[b0..b1) by forward Myers search (large ranges). */
function segDistMyers(a, a0, a1, b, b0, b1) {
  const aa = a.slice(a0, a1);
  const bb = b.slice(b0, b1);
  const n = aa.length;
  const m = bb.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const ap = aa.slice();
  ap.push(-1);
  const bp = bb.slice();
  bp.push(-2);
  let x0 = -1;
  let y0 = -1;
  while (ap[x0 + 1] === bp[y0 + 1]) {
    x0++;
    y0++;
  }
  if (x0 + 1 >= n && y0 + 1 >= m) return 0;
  let prev = new Int32Array(1);
  prev[0] = x0 + 2;
  for (let d = 1; d <= n + m; d++) {
    const cur = new Int32Array(d + 1);
    {
      const sPlus = prev[0];
      if (sPlus !== 0 && sPlus - 2 + d < m) {
        let x = sPlus - 2;
        let y = x + d;
        while (ap[x + 1] === bp[y + 1]) {
          x++;
          y++;
        }
        cur[0] = x + 2;
        if (x + 1 >= n && y + 1 >= m) return d;
      }
    }
    for (let idx = 1, k = -d + 2; idx < d; idx++, k += 2) {
      const sMinus = prev[idx - 1];
      const sPlus = prev[idx];
      const canRemove = sMinus !== 0 && sMinus <= n;
      const canAdd = sPlus !== 0 && sPlus - 2 - k < m;
      if (!canRemove && !canAdd) continue;
      const byDeletion = canRemove ? sMinus + 1 : 0;
      const byInsertion = canAdd ? sPlus : 0;
      let x = (byDeletion >= byInsertion ? byDeletion : byInsertion) - 2;
      let y = x - k;
      while (ap[x + 1] === bp[y + 1]) {
        x++;
        y++;
      }
      cur[idx] = x + 2;
      if (x + 1 >= n && y + 1 >= m) return d;
    }
    {
      const sMinus = prev[d - 1];
      if (sMinus !== 0 && sMinus <= n) {
        let x = sMinus - 1;
        let y = x - d;
        while (ap[x + 1] === bp[y + 1]) {
          x++;
          y++;
        }
        cur[d] = x + 2;
        if (x + 1 >= n && y + 1 >= m) return d;
      }
    }
    prev = cur;
  }
  return n + m;
}

function segDist(a, a0, a1, b, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n === 0) return m;
  if (m === 0) return n;
  if (n * m <= 8192) return segDistDP(a, a0, a1, b, b0, b1);
  return segDistMyers(a, a0, a1, b, b0, b1);
}

/**
 * An upper bound on the edit distance of a into b: the length of a patience alignment
 * (anchors are a longest increasing subsequence of lines occurring once in each middle;
 * each gap between anchors is solved exactly). Any alignment's length bounds the optimum
 * from above, so the band in middleRuns stays exact.
 */
function patienceBound(a, b, uniqCount) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const cntA = new Int32Array(uniqCount);
  const cntB = new Int32Array(uniqCount);
  const posB = new Int32Array(uniqCount);
  for (let i = 0; i < n; i++) cntA[a[i]]++;
  for (let j = 0; j < m; j++) {
    cntB[b[j]]++;
    posB[b[j]] = j;
  }
  const pairI = [];
  const pairJ = [];
  for (let i = 0; i < n; i++) {
    const id = a[i];
    if (cntA[id] === 1 && cntB[id] === 1) {
      pairI.push(i);
      pairJ.push(posB[id]);
    }
  }
  const u = pairI.length;
  const piles = [];
  const prevIdx = new Int32Array(u).fill(-1);
  for (let pi = 0; pi < u; pi++) {
    const j = pairJ[pi];
    let lo = 0;
    let hi = piles.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairJ[piles[mid]] < j) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prevIdx[pi] = piles[lo - 1];
    if (lo === piles.length) piles.push(pi);
    else piles[lo] = pi;
  }
  const anchorsI = [];
  const anchorsJ = [];
  if (piles.length > 0) {
    const rev = [];
    let cur = piles[piles.length - 1];
    while (cur !== -1) {
      rev.push(cur);
      cur = prevIdx[cur];
    }
    rev.reverse();
    for (const pi of rev) {
      anchorsI.push(pairI[pi]);
      anchorsJ.push(pairJ[pi]);
    }
  }
  let total = 0;
  let ai = 0;
  let bj = 0;
  for (let t = 0; t < anchorsI.length; t++) {
    total += segDist(a, ai, anchorsI[t], b, bj, anchorsJ[t]);
    ai = anchorsI[t] + 1;
    bj = anchorsJ[t] + 1;
  }
  total += segDist(a, ai, n, b, bj, m);
  return total;
}

/** Banded Myers runs for a into b with edit-distance bound dub; null if not reached. */
function bandedRuns(a, b, dub, kinds, counts) {
  const n = a.length;
  const m = b.length;
  const ap = a.slice();
  ap.push(-1);
  const bp = b.slice();
  bp.push(-2);

  // Furthest points are stored shifted by +2 (sx = x + 2) so a zero-filled typed array
  // already means "no path on this diagonal" and no fill pass is needed. Valid x >= -1
  // gives sx >= 1; 0 is invalid.
  let x0 = -1;
  let y0 = -1;
  while (ap[x0 + 1] === bp[y0 + 1]) {
    x0++;
    y0++;
  }
  if (x0 + 1 >= n && y0 + 1 >= m) {
    kinds.push(KEEP);
    counts.push(n);
    return true;
  }

  const kstar = n - m;
  const trace = [];
  const lows = [];
  const t0 = new Int32Array(1);
  t0[0] = x0 + 2;
  trace.push(t0);
  lows.push(0);

  let foundD = -1;
  for (let d = 1; d <= dub; d++) {
    let low = Math.max(-d, kstar - (dub - d));
    if (((low + d) & 1) !== 0) low++;
    let high = Math.min(d, kstar + (dub - d));
    if (((high + d) & 1) !== 0) high--;
    if (low > high) break;
    const count = ((high - low) >> 1) + 1;
    const cur = new Int32Array(count);
    const prev = trace[d - 1];
    const prevLow = lows[d - 1];
    const prevLen = prev.length;
    // Predecessor indices for k = low, stepping by 1 as k steps by 2.
    let im = (low - 1 - prevLow) >> 1;
    let ip = (low + 1 - prevLow) >> 1;
    let found = false;
    for (let idx = 0, k = low; idx < count; idx++, k += 2, im++, ip++) {
      const sMinus = im >= 0 ? prev[im] : 0;
      const sPlus = ip < prevLen ? prev[ip] : 0;
      const canRemove = sMinus !== 0 && sMinus <= n;
      const canAdd = sPlus !== 0 && sPlus - 2 - k < m;
      if (!canRemove && !canAdd) continue;
      const byDeletion = canRemove ? sMinus + 1 : 0;
      const byInsertion = canAdd ? sPlus : 0;
      let x = (byDeletion >= byInsertion ? byDeletion : byInsertion) - 2;
      let y = x - k;
      while (ap[x + 1] === bp[y + 1]) {
        x++;
        y++;
      }
      cur[idx] = x + 2;
      if (x + 1 >= n && y + 1 >= m) {
        foundD = d;
        found = true;
        break;
      }
    }
    trace.push(cur);
    lows.push(low);
    if (found) break;
  }
  if (foundD === -1) return false;

  // Backtrack from (n-1, m-1), recomputing the same predecessor choice at each d.
  const revKinds = [];
  const revCounts = [];
  let x = n - 1;
  let y = m - 1;
  for (let d = foundD; d >= 1; d--) {
    const k = x - y;
    const p = trace[d - 1];
    const prevLow = lows[d - 1];
    let sMinus = 0;
    let sPlus = 0;
    if (k > -d) {
      const im = (k - 1 - prevLow) >> 1;
      if (im >= 0 && im < p.length) sMinus = p[im];
    }
    if (k < d) {
      const ip = (k + 1 - prevLow) >> 1;
      if (ip >= 0 && ip < p.length) sPlus = p[ip];
    }
    const canRemove = sMinus !== 0 && sMinus <= n;
    const canAdd = sPlus !== 0 && sPlus - 2 - k < m;
    const byDeletion = canRemove ? sMinus + 1 : 0;
    const byInsertion = canAdd ? sPlus : 0;
    if (byDeletion >= byInsertion) {
      const snake = x - (byDeletion - 2);
      if (snake > 0) {
        revKinds.push(KEEP);
        revCounts.push(snake);
      }
      revKinds.push(DELETE);
      revCounts.push(1);
      x = sMinus - 2;
      y = x - (k - 1);
    } else {
      const snake = x - (byInsertion - 2);
      if (snake > 0) {
        revKinds.push(KEEP);
        revCounts.push(snake);
      }
      revKinds.push(INSERT);
      revCounts.push(1);
      x = sPlus - 2;
      y = x - (k + 1);
    }
  }
  const rest = x + 1;
  if (rest > 0) {
    revKinds.push(KEEP);
    revCounts.push(rest);
  }
  for (let i = revKinds.length - 1; i >= 0; i--) {
    const kk = revKinds[i];
    const cc = revCounts[i];
    const last = kinds.length - 1;
    if (last >= 0 && kinds[last] === kk) counts[last] += cc;
    else {
      kinds.push(kk);
      counts.push(cc);
    }
  }
  return true;
}

/** Middle edit runs for integer line ids a (old) and b (new), appended to kinds/counts. */
function middleRuns(a, b, uniqCount, kinds, counts) {
  const n = a.length;
  const m = b.length;
  if (n === 0) {
    if (m > 0) {
      kinds.push(INSERT);
      counts.push(m);
    }
    return;
  }
  if (m === 0) {
    kinds.push(DELETE);
    counts.push(n);
    return;
  }
  const dub = patienceBound(a, b, uniqCount);
  if (bandedRuns(a, b, dub, kinds, counts)) return;
  // The bound is an alignment length, so this is unreachable; fall back to the full
  // search (bound n + m bands nothing) rather than fail.
  if (!bandedRuns(a, b, n + m, kinds, counts)) {
    throw new Error('makefun-diff: the search ended without reaching both ends');
  }
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;

  // Tokenize (cut after each "\n") and intern lines of both texts into one id space.
  // split('\n') gives the line bodies; every body except a bare final line stands for
  // body + "\n". Map keys are the bodies for newline lines and body + "\n" for a bare
  // final line (bodies never contain "\n", so the two key sets cannot collide), which
  // keeps "a" and "a\n" as distinct lines as the rule requires.
  const map = new Map();
  const uniq = [];
  const hasNL = [];

  function tokenize(text) {
    const parts = text.split('\n');
    const last = parts.length - 1;
    const hasBare = parts[last] !== '';
    const ids = [];
    for (let i = 0; i < last; i++) {
      const part = parts[i];
      let id = map.get(part);
      if (id === undefined) {
        id = uniq.length;
        map.set(part, id);
        uniq.push(part + '\n');
        hasNL.push(1);
      }
      ids.push(id);
    }
    if (hasBare) {
      const part = parts[last];
      const key = part + '\n';
      let id = map.get(key);
      if (id === undefined) {
        id = uniq.length;
        map.set(key, id);
        uniq.push(part);
        hasNL.push(0);
      }
      ids.push(id);
    }
    return ids;
  }

  const aIds = tokenize(oldText);
  const bIds = tokenize(newText);
  const n = aIds.length;
  const m = bIds.length;

  // Longest common prefix, then longest common suffix of what is left.
  const minNM = n < m ? n : m;
  let prefix = 0;
  while (prefix < minNM && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  const maxSuffix = minNM - prefix;
  while (suffix < maxSuffix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const kinds = [];
  const counts = [];
  if (prefix > 0) {
    kinds.push(KEEP);
    counts.push(prefix);
  }
  middleRuns(aIds.slice(prefix, n - suffix), bIds.slice(prefix, m - suffix), uniq.length, kinds, counts);
  if (suffix > 0) {
    const last = kinds.length - 1;
    if (last >= 0 && kinds[last] === KEEP) counts[last] += suffix;
    else {
      kinds.push(KEEP);
      counts.push(suffix);
    }
  }

  // Change runs: each a stretch of deletions/insertions between kept lines.
  const chO = [];
  const chP = [];
  const chD = [];
  const chI = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < kinds.length; i++) {
    const kk = kinds[i];
    const cc = counts[i];
    if (kk === KEEP) {
      o += cc;
      p += cc;
      continue;
    }
    let ci = chO.length - 1;
    if (ci < 0 || chO[ci] + chD[ci] !== o || chP[ci] + chI[ci] !== p) {
      chO.push(o);
      chP.push(p);
      chD.push(0);
      chI.push(0);
      ci++;
    }
    if (kk === DELETE) {
      chD[ci] += cc;
      o += cc;
      deleted += cc;
    } else {
      chI[ci] += cc;
      p += cc;
      inserted += cc;
    }
  }

  // Hunks: change runs at most 6 kept lines apart share one.
  const hunkStarts = [];
  for (let i = 0; i < chO.length; i++) {
    if (i === 0) {
      hunkStarts.push(0);
      continue;
    }
    const prevI = i - 1;
    if (chO[i] - (chO[prevI] + chD[prevI]) > 6) hunkStarts.push(i);
  }
  const hunkCount = chO.length === 0 ? 0 : hunkStarts.length;

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunkCount} deleted=${deleted} inserted=${inserted}\n`];
  for (let h = 0; h < hunkCount; h++) {
    const hs = hunkStarts[h];
    const he = h + 1 < hunkCount ? hunkStarts[h + 1] : chO.length;
    const firstO = chO[hs];
    const firstP = chP[hs];
    const li = he - 1;
    const lastO = chO[li];
    const lastP = chP[li];
    const lastD = chD[li];
    const lastI = chI[li];
    const oldStart = firstO > 3 ? firstO - 3 : 0;
    const newStart = firstP - (firstO - oldStart);
    let after = n - (lastO + lastD);
    if (after > 3) after = 3;
    const oldEnd = lastO + lastD + after;
    const newEnd = lastP + lastI + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = hs; ci < he; ci++) {
      const co = chO[ci];
      const cp = chP[ci];
      const cd = chD[ci];
      const cin = chI[ci];
      while (at < co) {
        const id = aIds[at];
        const line = uniq[id];
        out.push(hasNL[id] ? '=' + line : '=' + line + '\n%\n');
        at++;
      }
      for (let i = 0; i < cd; i++) {
        const id = aIds[co + i];
        const line = uniq[id];
        out.push(hasNL[id] ? '-' + line : '-' + line + '\n%\n');
      }
      for (let i = 0; i < cin; i++) {
        const id = bIds[cp + i];
        const line = uniq[id];
        out.push(hasNL[id] ? '+' + line : '+' + line + '\n%\n');
      }
      at = co + cd;
    }
    while (at < oldEnd) {
      const id = aIds[at];
      const line = uniq[id];
      out.push(hasNL[id] ? '=' + line : '=' + line + '\n%\n');
      at++;
    }
  }
  return out.join('');
}
