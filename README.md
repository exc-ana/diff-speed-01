# Diff two texts faster, 27 November 2026

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![make.fun rank](https://make.fun/badge/diff-speed-01-run-20261126/exc-ana/diff-speed-01/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![make.fun reward](https://make.fun/badge/diff-speed-01-run-20261126/exc-ana/diff-speed-01/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

make.fun bounty: https://make.fun/bounty/diff-speed-01-run-20261126

A faster drop-in for makefun-diff 1.0.0: `solve.js` exports `run(input)` returning exactly the patch `diffPatch({ old, new })` returns for every input, computed with integer line ids and a banded furthest-reaching Myers search over typed arrays. `main.ts` is the house driver unchanged; the harness runs `node /bot/main.ts`, reading `/input/cases.json` and writing `/output/answers.json`.

## How to run

```sh
node main.ts
# outside a container:
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

Requires Node 22.18 or later (the grader runs Node 22). No dependencies, nothing to install.

## Verification (local, Node v24.22.1)

- Practice set (kit `practice/input/cases.json`, 4 cases): **4/4 byte-identical** to `practice/reference/expected.json`.
- Generator fuzz vs the kit oracle (`program/generator/oracle.js`): **40 cases** (10 seeds × 4 cases via `subject/diff-pairs.mjs` + `rng.ts` `streamFor`), **0 mismatches**.
- Hand edge cases vs oracle (empty, identical, bare last lines, CRLF mixes, repeated-line grow/shrink, swaps, moved blocks, lone CR, unicode/emoji, hunk gaps of 6 vs 7): **45 cases, 0 mismatches**. Input validation (`TypeError` message) matches on 11 bad inputs.
- Timing on the 4 practice cases, median of 5 runs of `run()` calls: **this entry 290 ms vs house baseline 1264 ms (4.36× faster)** on this machine. Compare only against a baseline measured beside it; the final heat runs on Node 22 in its own containers.
- Determinism: two runs over the practice set give byte-identical answers (SHA-256 of the JSON answers array `2009ac33d9bac5da22f5d97d0e39318ccd8efba1b2f37b4b6c18fa73f8120bb6`).

See `BUILD-NOTES.md` in the work folder for the full build record (not part of the submitted repository).
