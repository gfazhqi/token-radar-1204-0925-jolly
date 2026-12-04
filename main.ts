// main.ts — the token-radar entry point.
//
// Reads the sealed snapshot, scores every pre-token protocol with lib/model.ts, checks the board
// against the gate's own shape, then writes, under MAKEFUN_OUTPUT_DIR (else ./output):
//
//   board.json    the ranked rows, every model input visible
//   data.js       window.RADAR = {...} for the static dashboard
//   dashboard/    a copy of this repository's dashboard/
//   screenshots/  a copy of this repository's screenshots/
//   dossier.json  what make.fun's own buildDossier writes from the two directories above
//
// Standard library only, no network, deterministic: two runs write the same bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot, SnapshotError } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** --name <value> or --name=<value> out of the arguments, else the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

// The sealed snapshot ships with the kit, not with this repository: commit no copy of the input
// data the program reads from the path the rules give. Prefer the rules' own /input, then the
// kit path the caller passes with --input, then $MAKEFUN_SNAPSHOT.
const inputArg = arg('input', existsSync('/input/snapshot.json') ? '/input' : (process.env.MAKEFUN_SNAPSHOT ?? '/input'));
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}

let snapshot;
try {
  snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
} catch (err) {
  if (err instanceof SnapshotError) {
    process.stderr.write(`token radar: the snapshot at ${inputFile} is not one this model reads: ${err.message}\n`);
    process.exit(2);
  }
  throw err;
}

const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

// The output directory: MAKEFUN_OUTPUT_DIR when set, else ./output beside the working directory.
// The kit's own run line sets MAKEFUN_OUTPUT_DIR=out and runs from the repository, so both agree.
const out = resolve(arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? join(process.cwd(), 'output')));
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** The gate reads 3 or 4 whole images, 800..1440 px a side, 300..512 KiB each. */
const MIN_SHOTS = 3;
const MAX_SHOTS = 4;

/** Copy one directory's regular files into `to`, skipping dot-names. Returns the names copied. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < MIN_SHOTS || shots.length > MAX_SHOTS) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image(s): hand in ${MIN_SHOTS} or ${MAX_SHOTS}\n`);
  process.exit(1);
}

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536 }));

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ` +
    `${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: wrote board.json, data.js, dashboard/ and dossier.json under ${out}\n`,
);
