// Nonogram solver.
//
// Method: exact line deduction by dynamic programming, iterated over all
// rows and columns to a fixed point, then depth-first search (with the same
// propagation at every node) for whatever line deduction alone cannot
// settle. The search branches on an unknown cell of the line with the
// fewest unknown cells, where a wrong value is refuted soonest, and its
// work is budgeted in search nodes, never in wall-clock time, so the
// program's output is byte-for-byte reproducible.
//
// For one line, the DP computes two tables:
//   pre[pos][j] - blocks 0..j-1 can tile the prefix [0, pos) exactly,
//   suf[pos][j] - blocks j..k-1 can be placed inside the suffix [pos, n).
// From them, for every cell we learn whether some consistent placement fills
// it and whether some consistent placement leaves it empty; a cell that only
// one kind of placement reaches is deduced, and a cell no placement reaches
// proves the line (and so the current search branch) impossible. This is the
// full intersection of all placements of the line, computed in O(n * k)
// instead of enumerating placements.
//
// The search is deterministic: fixed cell-choice heuristic, fixed branch
// order, and a budget counted in search nodes, never in wall-clock time, so
// two executions of this program write byte-identical output.
//
// Input:  /input/<id>/puzzle.txt - "<width> <height>", then the row clues
//         (one line each, top to bottom), then the column clues (left to
//         right); a line with no blocks is written "0".
// Output: /output/<id>/solution.txt - one line per row of '#' and '.'.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Deterministic work budget, in search nodes, shared across the whole set so
// a single pathological puzzle cannot starve the rest. The puzzles that
// yield to search at all do so within a few thousand nodes; the budgets
// bound the time spent proving the hardest ones hard, so the whole set
// stays well inside its wall on a slower machine too.
const NODE_BUDGET_PER_PUZZLE = 2000;
const NODE_BUDGET_TOTAL = 12000;
let nodesLeftTotal = NODE_BUDGET_TOTAL;

// ---------------------------------------------------------------------------
// Line deduction
// ---------------------------------------------------------------------------

// cells: Int8Array of UNKNOWN/FILLED/EMPTY, clue: array of block lengths.
// Returns an Int8Array of deduced states, or null on contradiction.
function solveLine(cells, clue) {
  const n = cells.length;
  const k = clue.length;

  // Prefix counts of forced cells, for O(1) range queries.
  const filledPref = new Int32Array(n + 1);
  const emptyPref = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    filledPref[i + 1] = filledPref[i] + (cells[i] === FILLED ? 1 : 0);
    emptyPref[i + 1] = emptyPref[i] + (cells[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => filledPref[b] - filledPref[a] === 0; // [a, b)
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;

  // pre[pos][j], stored flat as pre[pos * (k + 1) + j].
  const W = k + 1;
  const pre = new Uint8Array((n + 1) * W);
  const suf = new Uint8Array((n + 1) * W);
  pre[0] = 1; // pre[0][0]
  for (let pos = 1; pos <= n; pos++) {
    for (let j = 0; j <= k; j++) {
      let ok = cells[pos - 1] !== FILLED && pre[(pos - 1) * W + j] === 1;
      if (!ok && j > 0) {
        const L = clue[j - 1];
        const s = pos - L;
        if (s >= 0 && noEmpty(s, pos)) {
          ok = s === 0 ? pre[j - 1] === 1
            : cells[s - 1] !== FILLED && pre[(s - 1) * W + (j - 1)] === 1;
        }
      }
      pre[pos * W + j] = ok ? 1 : 0;
    }
  }
  suf[n * W + k] = 1;
  for (let pos = n - 1; pos >= 0; pos--) {
    for (let j = k; j >= 0; j--) {
      let ok = cells[pos] !== FILLED && suf[(pos + 1) * W + j] === 1;
      if (!ok && j < k) {
        const L = clue[j];
        const e = pos + L;
        if (e <= n && noEmpty(pos, e)) {
          ok = e === n ? j + 1 === k
            : cells[e] !== FILLED && suf[(e + 1) * W + (j + 1)] === 1;
        }
      }
      suf[pos * W + j] = ok ? 1 : 0;
    }
  }
  if (pre[n * W + k] !== 1) return null; // no placement at all

  const out = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    // Can cell i be filled? Some block j placed at s <= i < s + len must be
    // viable: prefix before it tiles blocks 0..j-1 ending in a separator,
    // the block covers no forced-empty cell, and the suffix after a
    // separator can hold blocks j+1...
    let canFill = false;
    for (let j = 0; j < k && !canFill; j++) {
      const L = clue[j];
      for (let s = Math.max(0, i - L + 1); s <= i && s + L <= n; s++) {
        const startOk = s === 0 ? j === 0
          : cells[s - 1] !== FILLED && pre[(s - 1) * W + j] === 1;
        if (!startOk || !noEmpty(s, s + L)) continue;
        const e = s + L;
        const endOk = e === n ? j + 1 === k
          : cells[e] !== FILLED && suf[(e + 1) * W + (j + 1)] === 1;
        if (endOk) { canFill = true; break; }
      }
    }
    // Can cell i be empty? Split the clue at i: blocks 0..j-1 tile [0, i)
    // and blocks j.. tile [i+1, n), for some j.
    let canEmpty = false;
    if (cells[i] !== FILLED) {
      for (let j = 0; j <= k; j++) {
        if (pre[i * W + j] === 1 && suf[(i + 1) * W + j] === 1) {
          canEmpty = true;
          break;
        }
      }
    }
    if (!canFill && !canEmpty) return null;
    out[i] = canFill && canEmpty ? UNKNOWN : canFill ? FILLED : EMPTY;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Propagation over the whole grid
// ---------------------------------------------------------------------------

// A puzzle in progress. grid is row-major Int8Array(width * height).
class Puzzle {
  constructor(width, height, rowClues, colClues) {
    this.width = width;
    this.height = height;
    this.rowClues = rowClues;
    this.colClues = colClues;
    this.grid = new Int8Array(width * height);
  }

  // Propagate line deductions. dirtyRows/dirtyCols are Sets of line indexes
  // to (re)examine; pass null for "all lines" (the initial pass). Mutates
  // this.grid. Returns false on contradiction.
  propagate(dirtyRows, dirtyCols) {
    const { width: Wd, height: H } = this;
    const grid = this.grid;
    const rows = dirtyRows ?? new Set(Array.from({ length: H }, (_, i) => i));
    const cols = dirtyCols ?? new Set(Array.from({ length: Wd }, (_, i) => i));
    const buf = new Int8Array(Math.max(Wd, H));
    while (rows.size > 0 || cols.size > 0) {
      while (rows.size > 0) {
        const r = rows.values().next().value;
        rows.delete(r);
        const base = r * Wd;
        for (let x = 0; x < Wd; x++) buf[x] = grid[base + x];
        const res = solveLine(buf.subarray(0, Wd), this.rowClues[r]);
        if (res === null) return false;
        for (let x = 0; x < Wd; x++) {
          if (res[x] !== UNKNOWN && grid[base + x] === UNKNOWN) {
            grid[base + x] = res[x];
            cols.add(x);
          } else if (res[x] !== UNKNOWN && grid[base + x] !== res[x]) {
            return false; // cannot happen if solveLine is consistent
          }
        }
      }
      while (cols.size > 0) {
        const c = cols.values().next().value;
        cols.delete(c);
        for (let y = 0; y < H; y++) buf[y] = grid[y * Wd + c];
        const res = solveLine(buf.subarray(0, H), this.colClues[c]);
        if (res === null) return false;
        for (let y = 0; y < H; y++) {
          if (res[y] !== UNKNOWN && grid[y * Wd + c] === UNKNOWN) {
            grid[y * Wd + c] = res[y];
            rows.add(y);
          } else if (res[y] !== UNKNOWN && grid[y * Wd + c] !== res[y]) {
            return false;
          }
        }
      }
    }
    return true;
  }
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

// Depth-first search with propagation. budget is an object {left} for this
// puzzle, additionally capped by the set-wide nodesLeftTotal. Returns a
// solved grid (Int8Array) or null.
function search(puzzle, budget) {
  const { width: Wd, height: H } = puzzle;
  const grid = puzzle.grid;

  // Pick the unknown cell in the most constrained line: fewest unknowns in
  // its row plus its column.
  const rowUnknown = new Int32Array(H);
  const colUnknown = new Int32Array(Wd);
  let anyUnknown = false;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < Wd; x++) {
      if (grid[y * Wd + x] === UNKNOWN) {
        anyUnknown = true;
        rowUnknown[y]++;
        colUnknown[x]++;
      }
    }
  }
  if (!anyUnknown) return grid;

  let best = -1;
  let bestScore = Infinity;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < Wd; x++) {
      if (grid[y * Wd + x] === UNKNOWN) {
        const s = rowUnknown[y] + colUnknown[x];
        if (s < bestScore) { bestScore = s; best = y * Wd + x; }
      }
    }
  }
  const bx = best % Wd;
  const by = (best / Wd) | 0;

  for (const value of [FILLED, EMPTY]) {
    if (budget.left <= 0 || nodesLeftTotal <= 0) return null;
    budget.left--;
    nodesLeftTotal--;
    const child = new Puzzle(Wd, H, puzzle.rowClues, puzzle.colClues);
    child.grid.set(grid);
    child.grid[best] = value;
    if (child.propagate(new Set([by]), new Set([bx]))) {
      const solved = search(child, budget);
      if (solved !== null) return solved;
    }
  }
  return null;
}

function solvePuzzle(width, height, rowClues, colClues) {
  const puzzle = new Puzzle(width, height, rowClues, colClues);
  if (!puzzle.propagate(null, null)) return puzzle.grid; // unsolvable input
  if (!puzzle.grid.includes(UNKNOWN)) return puzzle.grid;
  const solved = search(puzzle, { left: NODE_BUDGET_PER_PUZZLE });
  return solved ?? puzzle.grid;
}

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l) => {
    const t = l.trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number).filter((v) => v > 0);
  };
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(INPUT_DIR).sort()) {
  const text = readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8');
  const { width, height, rows, cols } = parsePuzzle(text);
  const grid = solvePuzzle(width, height, rows, cols);
  const out = [];
  for (let y = 0; y < height; y++) {
    let line = '';
    for (let x = 0; x < width; x++) {
      line += grid[y * width + x] === FILLED ? '#' : '.';
    }
    out.push(line);
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), out.join('\n') + '\n');
}
