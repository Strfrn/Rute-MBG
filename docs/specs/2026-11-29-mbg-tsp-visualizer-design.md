---
title: mbg-tsp-visualizer
date: 2026-11-29
status: approved
---

# MBG TSP visualizer: Design

## Problem

The existing `Rute-MBG` web application couples a 1,453-line React and Leaflet GIS interface with OpenStreetMap graph parsing (14,007 nodes and 25,598 edges) and chains two distinct algorithms in sequence (Dijkstra for the distance matrix followed by Held-Karp DP for route ordering). In addition, the baseline route solver (`bruteForce`) is completely replaced by `heldKarp`, leaving zero shared algorithm structure between baseline and upgraded versions. For the Algoritma Kompleksitas coursework under Dr. Hengki Tamando Sihotang, the assignment requires one standalone algorithm solving the MBG delivery route where a small, transparent modification to that same algorithm visibly reduces iteration count and runtime, presented in a simple program without GIS clutter.

## Goals

1. Solve the multi-school MBG delivery loop (starting at SPPG Cinere 2 Depok, visiting every selected school once, and returning to SPPG) using one single recursive DFS algorithm in both baseline and upgraded modes.
2. Share the exact same recursive traversal skeleton between baseline and upgraded solvers while isolating the three targeted branch-and-bound modifications inside `tsp.js` so the code difference is readable side by side.
3. Achieve exact optimal route parity (`Math.abs(baseline.bestCost - pruned.bestCost) < 1e-6`) across all school counts `N` from 4 to 11.
4. Reduce total recursive `iterations` strictly (`pruned.iterations < baseline.iterations`) for every `N >= 5`, demonstrating over 90% iteration reduction by `N = 9` to `11`.
5. Render a dependency-free 2D HTML5 Canvas graph visualizer displaying SPPG and school nodes projected from `data-10schools.json`, search paths, live iteration/leaf/pruning counters, highlighted code diff, and Big-O complexity comparison.
6. Run an automated Node.js verification script (`node test.mjs`) that exits 0 with all optimality, iteration-count, and edge-case assertions passing.

## Non-goals

1. No Leaflet map tiles, OpenStreetMap road network loading (`roads.json`), road blockage editing, or animated delivery vehicle sprites.
2. No two-stage algorithm chaining (no Dijkstra distance matrix step at runtime).
3. No npm packages, React components, Vite bundler, or third-party charting libraries.
4. No multi-vehicle CVRP routing or dynamic traffic weights.

## Constraints

1. The new program lives in a standalone directory `/home/zeority/Downloads/modulkuliah/KOMAL/Rute-MBG-Simple` so `/home/zeority/Downloads/modulkuliah/KOMAL/Rute-MBG` remains untouched as backup.
2. Edge weights use direct Haversine distances in meters computed directly from the real SPPG Cinere 2 Depok and 10 school coordinates in `data-10schools.json`, sliced by a slider for `N` from 4 to 11 locations (1 SPPG plus 3 to 10 schools).
3. Pure runtime timing runs execute without animation frame allocation so `elapsedMs` reflects solver speed accurately, while animated canvas playback caps recorded step frames at 1,500 keyframes to avoid browser memory exhaustion at `N = 10` and `N = 11`.
4. All text, code comments, and documentation follow clean typography and zero-dependency ES6 module standards verifiable in both Node.js and modern browsers via a static HTTP server.

## Approach

Following the user's approval of the smaller zero-framework framing and Approach 1, the application is built as four small vanilla ES6 modules (`data.js`, `tsp.js`, `canvas.js`, `app.js`) paired with `index.html`, `style.css`, and `test.mjs`.

### Architecture and unit boundaries

| Unit | Purpose | Public interface | Dependencies |
| :--- | :--- | :--- | :--- |
| `data.js` | Stores `PLACES` from `data-10schools.json`, computes the `N x N` Haversine distance matrix in meters, and normalizes coordinates to 2D canvas points. | `PLACES`, `haversine(a, b)`, `buildDistanceMatrix(places)`, `projectPoints(places, width, height)` | None |
| `tsp.js` | Implements `solveBaseline` and `solvePruned` using a shared DFS backtracking structure, tracking iterations, leaf evaluations, and pruned branches. | `solveBaseline(matrix, options)`, `solvePruned(matrix, options)` | None |
| `canvas.js` | Renders depot and school nodes, faint distance edges, active search branches, and the final shortest tour on an HTML5 2D canvas scaled by `devicePixelRatio`. | `drawGraph(ctx, points, state)` | Browser 2D canvas context |
| `app.js` | Wires the `N = 4..11` slider, run mode controls, animation playback loop (`requestAnimationFrame`), live comparison metrics, and highlighted code diff panel. | Module loaded by `index.html` | `data.js`, `tsp.js`, `canvas.js` |
| `test.mjs` | Verifies cost parity, exact baseline `(N-1)!` leaf counts, strict pruning speedup, and boundary inputs under Node.js. | Executed via `node test.mjs` | `data.js`, `tsp.js` |

### First algorithm vs upgraded algorithm

Both solvers run recursive depth-first search over bitmask `visitedMask` starting at node `0` (SPPG Cinere 2 Depok). The baseline (`solveBaseline`) is classic exhaustive DFS backtracking: at each depth it tries unvisited schools `1..N-1` in fixed index order, recurses until `depth === N`, sums the entire tour length along `path` at the leaf, and updates `bestCost` and `bestRoute`. Baseline visits `(N-1)!` leaves and `sum_{k=0}^{N-1} (N-1)! / (N-1-k)!` total recursive nodes, running in `O((N-1)! * N)` leaf-evaluation time.

The upgraded solver (`solvePruned`) keeps the exact same recursive DFS backtracking structure and adds three targeted modifications inside `tsp.js`. First, it passes cumulative distance `nextCost = cost + matrix[u][v]` down each recursive call instead of re-summing the full path at leaves. Second, it precomputes each row's minimum outgoing edge `minOut[i] = min_{j != i} matrix[i][j]` and maintains `afterLeaveMin = (u === 0 ? remMin : remMin - minOut[u])` in `O(1)` per node, skipping any candidate edge where `nextCost + afterLeaveMin >= bestCost` because `afterLeaveMin` is an admissible lower bound that never overestimates the remaining tour back to `0`. Third, it sorts each node's candidate edges once by ascending distance before DFS so the first leaf establishes a tight `bestCost` immediately and triggers early pruning across the remaining search tree.

### Why each modification works and resulting complexity

Accumulating cost incrementally removes the `O(N)` summation loop at every leaf (`O(N)` down to `O(1)` per leaf). Sorting outgoing edges visits strong near-optimal tours first, driving `bestCost` down early. Admissible lower-bound pruning cuts entire subtrees high in the recursion tree without sacrificing exact global optimality. Theoretically, worst-case time complexity remains `O((N-1)!)` when all edge weights are identical and pruning never fires, while average-case work on real spatial coordinates drops exponentially, slashing recursive iterations by over 95% on `N = 9..11` while keeping `O(N)` auxiliary recursion stack space.

### Data flow and UI presentation

Adjusting `N` slices `PLACES.slice(0, N)`, builds `M = buildDistanceMatrix(activePlaces)`, and redraws the projected 2D nodes. Triggering Baseline, Upgraded, or Compare Both runs pure timing calls (`recordSteps: false`) to capture uncontaminated `elapsedMs`, `iterations`, `leafEvaluations`, and `prunedBranches`, then runs a bounded step-capture pass (`maxFrames: 1500`) if animated playback is active, cancelling any prior `requestAnimationFrame` handle cleanly on state change. The right-hand UI panel presents the baseline algorithm name, modified algorithm name, highlighted side-by-side code diff explaining what changed and why, numeric reduction metrics, and Big-O complexity summary.

## Alternatives considered

A single-file self-contained HTML app (`mbg-visualizer.html`) with simple `cost >= bestCost` pruning was considered because double-clicking the file requires no local HTTP server. It was not chosen because mixing UI rendering and solver logic in one script makes it harder for the lecturer to inspect the pure algorithm file, and omitting the `afterLeaveMin` lower bound prunes fewer branches.

A polynomial 2-opt local search comparison (`O(N^3)` full tour re-sum baseline upgraded to `O(N^2)` four-edge delta checks with early edge-length skips) was also considered because untangling edges on canvas is visually clear. It was not chosen because 2-opt is a greedy heuristic that does not guarantee the globally shortest MBG route and exhibits a smaller raw iteration gap on `N = 4..11`.

## Testing

1. Run `node test.mjs` from `Rute-MBG-Simple` to assert exact `bestCost` equality between `solveBaseline` and `solvePruned` for all `N` from 4 to 11.
2. Assert `baseline.leafEvaluations === factorial(N - 1)` for all `N` from 4 to 11, `baseline.prunedBranches === 0`, and `pruned.iterations < baseline.iterations` for all `N >= 5`.
3. Assert safe boundary handling for `N = 1` (returns `[0, 0]`, cost `0`), `N = 2` (returns `[0, 1, 0]`), and graphs containing `Infinity` edges where no full tour exists (returns `{ bestRoute: [], bestCost: Infinity }` without throwing).
4. Serve `Rute-MBG-Simple` with `python3 -m http.server` and verify in a headless or live browser that canvas drawing, `N` slider changes, instant runs, step animations, and code-diff panels execute with zero console errors.

## Open questions

N/A: All design decisions (location, format, dataset, `N` range, single-algorithm upgrade, and verification rules) are resolved and approved.
