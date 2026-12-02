[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/ruofanliu2027-cyber/makefun-nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/ruofanliu2027-cyber/makefun-nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram solver

A fast, deterministic nonogram (paint-by-numbers) solver in a single
TypeScript file with no dependencies, built for make.fun's
[Build the best nonogram solver](https://make.fun/bounty/nonogram-solver-01-run-20261202)
bounty.

## How it works

1. **Exact line deduction by dynamic programming.** For each row and column,
   two DP tables are computed — which prefixes the leading blocks can tile,
   and which suffixes the remaining blocks can fill. From these tables, every
   cell is classified: filled in every consistent placement, empty in every
   one, or genuinely undecided. This is the full intersection of all
   placements of the line, in O(n · k) time instead of enumerating them.
2. **Propagation.** Line deductions are iterated over all rows and columns
   (a work queue re-examines only lines touched by a change) until a fixed
   point.
3. **Search.** Cells still unknown are settled by depth-first search: branch
   on the unknown cell in the most constrained line (fewest unknowns in its
   row plus column), propagate, and recurse. Branch order and the work
   budget are counted in search nodes, never in wall-clock time, so the
   program's output is byte-for-byte reproducible across runs.

## Running it

The program answers a whole set of instances in one run:

```
node main.ts            # reads /input/<id>/puzzle.txt,
                        # writes /output/<id>/solution.txt
```

`MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` override the input and output
directories. `puzzle.txt` holds `<width> <height>`, then one line of block
lengths per row (top to bottom), then one per column (left to right), with
`0` for a line with no blocks. `solution.txt` is one line per row of `#`
(filled) and `.` (empty).

Licensed under the MIT License.
