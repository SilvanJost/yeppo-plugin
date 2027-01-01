#!/usr/bin/env node
// yeppo: put a project you built with an AI coding tool online, with one command.
//
//   yeppo deploy        look at the project, build it here, upload it, print the live address
//   yeppo login         sign in (opens the browser; no password typed here)
//   yeppo deploy --test a private test copy first (own address, own database); yeppo promote puts it live
//   yeppo status | test | promote | costs | logs | open | env | rollback | backups | backup | restore | check | domain | inbox | stats | google | first-users | github | init | logout
//   yeppo guide | inspect            Yeppo's design rules as a file; free checks of the running app in this computer's browser
//   yeppo design | review | motion   Yeppo's design engine for the app: a look, a design critic for the running app, motion
//
// One file, no packages needed (Node.js 18 or newer). Your coding agent (Claude Code, Codex, Cursor...) reads
// AGENTS.md in your project, which yeppo writes, to know how to use it.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

export const VERSION = '0.3.6';
const DEFAULT_URL = 'https://getyeppo.com';
const HOME = path.join(os.homedir(), '.yeppo');
const CREDS = path.join(HOME, 'credentials.json');

// ---------------------------------------------------------------- small helpers
const isTTY = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (isTTY ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = c(1), dim = c(2), green = c(32), red = c(31), yellow = c(33), cyan = c(36);
let JSON_OUT = false;
const say = (...a) => { if (!JSON_OUT) console.log(...a); };
const warn = (...a) => { if (!JSON_OUT) console.error(...a); };
class Fail extends Error { constructor(msg, extra = {}) { super(msg); Object.assign(this, extra); } }

function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function writeJson(file, data, mode) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', mode ? { mode } : undefined); }

function creds() {
  const saved = readJson(CREDS, {}) || {};
  const url = (process.env.YEPPO_URL || saved.url || DEFAULT_URL).replace(/\/+$/, '');
  return { url, token: process.env.YEPPO_TOKEN || saved.token || null, user: saved.user || null };
}

async function api(method, p, body, opts = {}) {
  const { url, token } = creds();
  if (!token && !opts.anonymous) throw new Fail('You’re not signed in yet. Run: yeppo login', { code: 'signin' });
  const headers = { 'user-agent': `yeppo/${VERSION}`, ...(token && !opts.anonymous ? { authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) };
  let payload;
  if (Buffer.isBuffer(body)) { payload = body; headers['content-type'] = 'application/gzip'; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  let res;
  try { res = await fetch(`${url}${p}`, { method, headers, body: payload, signal: AbortSignal.timeout(opts.timeout || 15 * 60_000) }); }
  catch (e) { throw new Fail(`Couldn’t reach Yeppo at ${url} (${e.cause?.code || e.message}). Check your internet connection${url.includes('localhost') ? ', and that the studio is running' : ''}.`); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Fail('Your sign-in has expired. Run: yeppo login', { code: 'signin' });
  if (!res.ok) throw new Fail(data.error || `Yeppo answered ${res.status}.`, { explanation: data.explanation, status: res.status });
  return data;
}

function openBrowser(u) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', u] : [u];
  // No browser here (a server, a cloud session): that arrives as an event, and the address is printed anyway.
  try { const p = spawn(cmd, args, { stdio: 'ignore', detached: true }); p.on('error', () => {}); p.unref(); return true; } catch { return false; }
}

const VALUE_FLAGS = ['max', 'per-machine', 'rate', 'concurrency', 'url', 'name', 'dir', 'message', 'code', 'days', 'status', 'price', 'holder', 'company', 'email', 'phone', 'street', 'postcode', 'city', 'country', 'subject', 'body', 'file', 'to', 'count', 'from-name', 'reply-to', 'address', 'prompt', 'about', 'pages', 'shots', 'from', 'who', 'problem', 'kind', 'tag', 'asked', 'tried', 'again', 'note'];
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const [k, v] = a.slice(2).split('='); out[k] = v ?? (argv[i + 1] && !argv[i + 1].startsWith('-') && VALUE_FLAGS.includes(k) ? argv[++i] : true); }
    else out._.push(a);
  }
  return out;
}

// ---------------------------------------------------------------- tar.gz (no system tar needed)
function tarHeader(name, size, mode, type = '0') {
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 100), 0, 'utf8');
  h.write(mode.toString(8).padStart(7, '0') + '\0', 100);
  h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(size.toString(8).padStart(11, '0') + '\0', 124);
  h.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136);
  h.write('        ', 148); h.write(type, 156); h.write('ustar\0', 257); h.write('00', 263);
  let sum = 0; for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}
export function tarGz(entries) {
  const parts = [];
  const pad = (n) => Buffer.alloc((512 - (n % 512)) % 512);
  for (const e of entries) {
    const name = Buffer.from(e.path, 'utf8');
    if (name.length > 100) parts.push(tarHeader('././@LongLink', name.length + 1, 0o644, 'L'), name, Buffer.alloc(1), pad(name.length + 1));
    parts.push(tarHeader(e.path, e.data.length, e.mode || 0o644), e.data, pad(e.data.length));
  }
  parts.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(parts), { level: 6 });
}

// ---------------------------------------------------------------- reading the project
const SKIP_DIRS = new Set(['node_modules', '.git', '.yeppo', '.vercel', '.netlify', '.turbo', '.cache', 'coverage', '.idea', '.vscode', '.DS_Store', '__pycache__', '.venv', 'venv', '.parcel-cache', '.wrangler']);
const BUILD_DIRS = new Set(['dist', 'build', '.next', '.output', 'out', '.svelte-kit', '.nuxt', '.astro', 'public/build', '.vinxi']);
const SECRET_FILE = /^\.env(\..*)?$|\.pem$|\.key$|^id_rsa|\.p12$/;
const isExample = (f) => /^\.env\.(example|sample|template|defaults)$/.test(f);

export function walk(root, { skipBuild = true, limit = 20000 } = {}) {
  const out = [];
  const visit = (dir, rel) => {
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      if (out.length >= limit) return;
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.isDirectory()) {
        if (SKIP_DIRS.has(it.name)) continue;
        if (skipBuild && (BUILD_DIRS.has(r) || BUILD_DIRS.has(it.name) && !rel)) continue;
        visit(path.join(dir, it.name), r);
      } else if (it.isFile()) out.push(r);
    }
  };
  visit(root, '');
  return out;
}

export function parseDotenv(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const m = raw.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if (/^(['"`]).*\1$/.test(v)) v = v.slice(1, -1).replace(/\\n/g, '\n');
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

const ENV_RE = [
  /process\.env\.([A-Z_][A-Z0-9_]*)/g, /process\.env\[['"`]([A-Z_][A-Z0-9_]*)['"`]\]/g, /import\.meta\.env\.([A-Z_][A-Z0-9_]*)/g,
  /Deno\.env\.get\(['"`]([A-Z_][A-Z0-9_]*)['"`]\)/g, /\benv\(\s*["']([A-Z_][A-Z0-9_]*)["']\s*\)/g, /useRuntimeConfig\(\)\.([a-zA-Z]+)/g,
];
const CODE = /\.(m?[jt]sx?|cjs|cts|vue|svelte|astro|prisma)$/;

export function summarize(root) {
  const files = walk(root);
  const pkg = readJson(path.join(root, 'package.json'));
  const refs = new Set();
  for (const f of files) {
    if (!CODE.test(f) || f.includes('.test.') || f.includes('.spec.')) continue;
    let text;
    try { const st = fs.statSync(path.join(root, f)); if (st.size > 600_000) continue; text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    for (const re of ENV_RE.slice(0, 5)) for (const m of text.matchAll(re)) refs.add(m[1]);
    for (const m of text.matchAll(/import\s*{([^}]+)}\s*from\s*['"]\$env\/(?:static|dynamic)\/(?:private|public)['"]/g)) for (const n of m[1].split(',')) { const k = n.trim().split(/\s+as\s+/)[0]; if (/^[A-Z_][A-Z0-9_]*$/.test(k)) refs.add(k); }
  }
  const example = [];
  for (const f of ['.env.example', '.env.sample', '.env.template', '.env.defaults']) {
    try { example.push(...Object.keys(parseDotenv(fs.readFileSync(path.join(root, f), 'utf8')))); } catch {}
  }
  const configs = {};
  for (const f of files) {
    if (/^(next|astro|svelte|nuxt|vite)\.config\.[mc]?[jt]s$/.test(f) || f === 'prisma/schema.prisma' || f.endsWith('/schema.prisma') && !f.includes('node_modules')) {
      try { configs[f] = fs.readFileSync(path.join(root, f), 'utf8').slice(0, 40_000); } catch {}
    }
  }
  return { name: pkg?.name || path.basename(root), packageJson: pkg, files: files.filter((f) => !SECRET_FILE.test(path.basename(f)) || isExample(path.basename(f))), envRefs: [...refs], envExample: example, localEnvKeys: Object.keys(localEnv(root)), configs };
}

export function localEnv(root) {
  const out = {};
  for (const f of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    try { Object.assign(out, parseDotenv(fs.readFileSync(path.join(root, f), 'utf8'))); } catch {}
  }
  return out;
}

function pack(root, rels) {
  return tarGz(rels.map((r) => { const full = path.join(root, r); const st = fs.statSync(full); return { path: r, data: fs.readFileSync(full), mode: st.mode & 0o111 ? 0o755 : 0o644 }; }));
}

/** The source code, for GitHub: no packages, no build output, no secrets. */
export function sourceFiles(root) { return walk(root).filter((f) => !SECRET_FILE.test(path.basename(f)) || isExample(path.basename(f))); }

/** What a server app needs on its own computer: the code plus the build output, no packages and no secrets. */
export function serverFiles(root) {
  return walk(root, { skipBuild: false }).filter((f) => (!SECRET_FILE.test(path.basename(f)) || isExample(path.basename(f))) && !f.startsWith('.next/cache/') && !f.startsWith('.svelte-kit/') && !f.startsWith('.nuxt/') && !f.startsWith('.astro/'));
}

// ---------------------------------------------------------------- project files yeppo writes
const AGENTS_START = '<!-- yeppo:start -->', AGENTS_END = '<!-- yeppo:end -->';
export function mergeAgents(existing, section) {
  if (!existing || !existing.trim()) return `# Notes for coding agents\n\n${section}\n`;
  const a = existing.indexOf(AGENTS_START), b = existing.indexOf(AGENTS_END);
  if (a >= 0 && b > a) return existing.slice(0, a) + section + existing.slice(b + AGENTS_END.length);
  return `${existing.replace(/\s*$/, '')}\n\n${section}\n`;
}

function writeProjectFiles(root, plan, opts) {
  const changed = [];
  const upd = (rel, fn) => {
    const f = path.join(root, rel);
    let cur = null; try { cur = fs.readFileSync(f, 'utf8'); } catch {}
    const next = fn(cur);
    if (next != null && next !== cur) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, next); changed.push(rel); }
  };
  if (!opts['no-agents'] && plan.agents) {
    upd('AGENTS.md', (cur) => mergeAgents(cur, plan.agents));
    upd('CLAUDE.md', (cur) => (!cur || !cur.trim() ? '@AGENTS.md\n' : /@AGENTS\.md/i.test(cur) ? null : `${cur.replace(/\s*$/, '')}\n\n@AGENTS.md\n`));
  }
  upd('.gitignore', (cur) => {
    const lines = (cur || '').split(/\r?\n/);
    const want = ['node_modules', '.env', '.env*.local', '.yeppo/'].filter((w) => !lines.some((l) => l.trim() === w || l.trim() === `/${w}` || (w === '.env' && /^\.env\*?$/.test(l.trim()))));
    return want.length ? `${(cur || '').replace(/\s*$/, '')}${cur ? '\n\n' : ''}# Yeppo\n${want.join('\n')}\n` : null;
  });
  if (plan.github?.connected && plan.github.workflow) upd(plan.github.workflow.path, () => plan.github.workflow.content);
  return changed;
}

function writeError(root, explanation, raw) {
  const dir = path.join(root, '.yeppo');
  fs.mkdirSync(dir, { recursive: true });
  const md = [`# Yeppo deploy failed (${new Date().toISOString()})`, '', `**${explanation.title}**`, '', explanation.plain, '', '## Prompt for your coding agent', '', explanation.fixPrompt, '', raw ? '## Full log (last part)\n\n```\n' + String(raw).split('\n').slice(-200).join('\n') + '\n```\n' : ''].join('\n');
  fs.writeFileSync(path.join(dir, 'last-error.md'), md);
  return path.join('.yeppo', 'last-error.md');
}

function showFailure(root, stage, explanation, raw) {
  const file = writeError(root, explanation, raw);
  // GitHub Actions: show the explanation on the run's summary page too.
  if (process.env.GITHUB_STEP_SUMMARY) { try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${explanation.title}\n\n${explanation.plain}\n\n### Prompt for your coding agent\n\n${explanation.fixPrompt}\n`); } catch {} }
  warn('');
  warn(red(bold(`✗ ${explanation.title}`)));
  warn(explanation.plain);
  warn('');
  warn(dim(`Details and a ready prompt for your coding agent: ${file}`));
  warn(dim('In Claude Code just say: "fix the yeppo deploy error". It reads that file.'));
  throw new Fail(explanation.title, { explanation, reported: true });
}

function run(cmd, cwd, env) {
  return new Promise((resolve) => {
    const p = spawn(cmd, { cwd, env: { ...process.env, ...env }, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const take = (b) => { const s = b.toString(); out += s; if (out.length > 400_000) out = out.slice(-200_000); if (!JSON_OUT && process.env.YEPPO_VERBOSE) process.stdout.write(dim(s)); };
    p.stdout.on('data', take); p.stderr.on('data', take);
    p.on('close', (code) => resolve({ code: code ?? 1, out }));
    p.on('error', (e) => resolve({ code: 1, out: out + String(e) }));
  });
}

function gitInfo(root) {
  const g = (args) => { const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : ''; };
  return { sha: process.env.GITHUB_SHA || g(['rev-parse', 'HEAD']), message: g(['log', '-1', '--pretty=%s']) };
}

// ---------------------------------------------------------------- commands
async function login(args) {
  const saved = readJson(CREDS, {}) || {};
  const url = String(args.url || process.env.YEPPO_URL || saved.url || DEFAULT_URL).replace(/\/+$/, '');
  writeJson(CREDS, { ...saved, url }, 0o600);
  if (typeof args.code === 'string') return redeem(args, url);
  const start = await api('POST', '/api/cli/login', { label: `yeppo on ${os.hostname()}` }, { anonymous: true });
  // Always shown (also with --json, on stderr): the person has to see where to press Allow.
  console.error(`\nTo sign in, open ${cyan(start.verifyUrl)}`);
  console.error(`and check that it shows the code ${bold(start.userCode)}.\n`);
  if (!args['no-browser']) openBrowser(start.verifyUrl);
  console.error(dim('Waiting for you to press Allow in the browser…'));
  const until = Date.now() + start.expiresIn * 1000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, (start.interval || 2) * 1000));
    const r = await api('POST', '/api/cli/login/poll', { deviceCode: start.deviceCode }, { anonymous: true });
    if (r.status === 'ok') {
      writeJson(CREDS, { url, token: r.token, user: r.user }, 0o600);
      say(green(`✓ Signed in${r.user ? ` as ${r.user.name} (${r.user.email})` : ''}.`));
      return { ok: true, user: r.user };
    }
    if (r.status === 'denied') throw new Fail('The sign-in was declined in the browser.');
    if (r.status === 'expired') break;
  }
  throw new Fail('The sign-in code expired. Run yeppo login again.');
}

/** Signs in with the one-time code from the start page's prompt (no browser needed). */
async function redeem(args, url) {
  const saved = readJson(CREDS, {}) || {};
  if (saved.url !== url) writeJson(CREDS, { url }, 0o600); // api() talks to the saved address
  const r = await api('POST', '/api/cli/redeem', { code: String(args.code), label: `yeppo on ${os.hostname()}` }, { anonymous: true });
  writeJson(CREDS, { url, token: r.token, user: r.user }, 0o600);
  say(green(`✓ Signed in${r.user ? ` as ${r.user.name} (${r.user.email})` : ''}.`));
  return { ok: true, user: r.user };
}

const NO_SIGNIN = new Set(['login', 'logout', 'version', '--version', 'help', 'init']);

/** Before any command that needs an account: use --code if given, else sign in through the browser when needed. */
async function ensureSignedIn(cmd, args) {
  if (NO_SIGNIN.has(cmd) || process.env.YEPPO_TOKEN) return;
  const saved = readJson(CREDS, {}) || {};
  const url = String(args.url || process.env.YEPPO_URL || saved.url || DEFAULT_URL).replace(/\/+$/, '');
  if (typeof args.code === 'string') {
    // A code is only needed once: if this computer is already signed in to the same Yeppo, keep that sign-in.
    if (saved.token && saved.url === url) {
      try { await api('GET', '/api/cli/whoami'); return; } catch { /* expired: use the code */ }
    }
    try { await redeem(args, url); return; }
    catch (e) { if (saved.token && saved.url === url) return; throw e; }
  }
  if (args.url && saved.url !== url) writeJson(CREDS, { url }, 0o600);
  if (creds().token || args.ci) return;
  await login({ ...args, url });
}

function projectRoot(args) { return path.resolve(String(args.dir || process.cwd())); }
const projectFile = (root) => path.join(root, 'yeppo.json');

async function ensureApp(root, args) {
  const pf = readJson(projectFile(root));
  if (pf?.app) {
    try { await api('GET', `/api/apps/${pf.app}`); return pf; } catch (e) { if (e.status !== 404 || args.ci) throw e; warn(yellow('This folder was linked to an app that no longer exists for your account. Making a new one.')); }
  }
  if (args.ci) throw new Fail('yeppo.json is missing, so GitHub Actions doesn’t know which app to deploy. Run yeppo deploy once on your computer and commit yeppo.json.');
  const pkg = readJson(path.join(root, 'package.json'));
  const name = String(args.name || pkg?.name || path.basename(root)).replace(/^@[^/]+\//, '');
  const app = await api('POST', '/api/apps', { name });
  const data = { app: app.id, name: app.name, $comment: 'Links this folder to its app on Yeppo. Safe to commit (no secrets).' };
  writeJson(projectFile(root), data);
  say(green(`✓ Made the app "${app.name}" on Yeppo.`));
  return data;
}

/** --test: the private test copy; --live: the live app; neither: whatever the app is set to (see the app page). */
const targetHeader = (args) => (args.test ? { 'x-yeppo-target': 'test' } : args.live ? { 'x-yeppo-target': 'live' } : {});

async function plan(root, appId, args = {}) {
  const summary = summarize(root);
  return api('POST', `/api/apps/${appId}/plan`, { summary }, { headers: targetHeader(args) });
}

async function deploy(args) {
  const root = projectRoot(args);
  if (!fs.existsSync(root)) throw new Fail(`The folder ${root} doesn’t exist.`);
  const linked = await ensureApp(root, args);
  say(dim('Looking at the project…'));
  const p = await plan(root, linked.app, args);
  const toTest = p.target === 'test';
  if (toTest) say(cyan('Deploying to your private test copy (the live app stays as it is).'));
  say(`${bold(p.plan.framework.name)} ${dim(p.plan.kind === 'static' ? '(files only, no server)' : '(with its own server)')}`);
  for (const n of p.plan.notes) say(dim(`  · ${n}`));
  if (p.practice) say(yellow('  · Practice mode: Yeppo runs on a test computer, so the app goes live there, not on the internet.'));
  if (p.plan.problems.length) {
    const pr = p.plan.problems[0];
    showFailure(root, 'plan', { title: pr.message, plain: 'This needs a change in the project before it can go online.', fixPrompt: pr.fixPrompt });
  }

  const written = args.ci ? [] : writeProjectFiles(root, p, args);
  if (written.length) say(dim(`  · Updated ${written.join(', ')} (so your coding agent knows how to deploy).`));

  // Settings: copy what the code reads from .env (never the ones Yeppo makes itself).
  if (!args['no-env'] && !args.ci) {
    const local = localEnv(root);
    const want = Object.fromEntries(p.env.filter((e) => !e.set && !e.auto && local[e.key]).map((e) => [e.key, local[e.key]]));
    if (Object.keys(want).length) {
      const r = await api('POST', `/api/apps/${linked.app}/env`, { fromLocal: want });
      if (r.added?.length) say(dim(`  · Copied ${r.added.length} setting${r.added.length === 1 ? '' : 's'} from your .env: ${r.added.join(', ')}`));
      p.env = r.env;
    }
  }
  const missing = p.env.filter((e) => !e.set && !e.auto);
  if (missing.length) {
    warn(yellow(`  · Still missing ${missing.length} setting${missing.length === 1 ? '' : 's'}: ${missing.map((m) => m.key).join(', ')}`));
    for (const m of missing.slice(0, 5)) warn(dim(`      ${m.key}: ${m.label}. ${m.help}${m.url ? ` ${m.url}` : ''}`));
    warn(dim('    Add with: yeppo env set KEY=value (the app goes live anyway; those features won’t work yet).'));
  }

  // No hosting plan yet: stop before building, with the link (a promo code works there too).
  if (p.hosting?.url) {
    const title = p.hosting.title || 'Choose app hosting to go online';
    const plain = `${p.hosting.plain || `To put it online, choose app hosting (${p.hosting.price} a month) on this page, or enter your promo code there under "Have a code?": ${p.hosting.url}`}\nThen deploy again.`;
    const file = writeError(root, { title, plain, fixPrompt: `Nothing is wrong with the code. Give the person this link and tell them in one sentence what to do there: ${p.hosting.url} (${p.hosting.reason === 'email' ? 'confirm their email address; the first app is then online free, no card needed' : `choose app hosting for ${p.hosting.price} a month, or enter a promo code under "Have a code?"`}). When they say it's done, run the same deploy command again.` }, '');
    warn('');
    warn(yellow(bold(`! ${title}`)));
    warn(plain);
    if (!args.ci && !JSON_OUT && process.stdout.isTTY && !args['no-browser']) openBrowser(p.hosting.url);
    warn(dim(`(Also in ${file}.)`));
    throw new Fail(title, { code: 'plan', planUrl: p.hosting.url, reported: true });
  }

  if (p.free?.plain) say(dim(`  · ${p.free.plain}`));

  // Build here.
  const pl = p.plan;
  if (pl.build) {
    if (!fs.existsSync(path.join(root, 'node_modules')) && pl.install) {
      say(dim(`Installing packages (${pl.install})…`));
      const i = await run(pl.install, root, {});
      if (i.code !== 0) await failRemote(root, linked.app, 'install', i.out);
    }
    say(dim(`Building (${pl.build})…`));
    const b = await run(pl.build, root, { ...p.buildEnv, NODE_ENV: 'production' });
    if (b.code !== 0) await failRemote(root, linked.app, 'build', b.out);
  }

  // Pack and upload.
  let bundle, count;
  if (pl.kind === 'static') {
    const out = path.join(root, pl.outputDir || 'dist');
    if (!fs.existsSync(path.join(out, 'index.html'))) await failRemote(root, linked.app, 'build', `After building, ${pl.outputDir || 'dist'}/index.html doesn't exist. The build output folder is missing or empty.`);
    // Yeppo's own files and the project's notes never go online (they matter when the site is the folder itself).
    const PRIVATE = new Set(['yeppo.json', 'AGENTS.md', 'CLAUDE.md', 'package.json', 'package-lock.json', 'README.md']);
    const files = walk(out, { skipBuild: false }).filter((f) => !SECRET_FILE.test(path.basename(f)) && !(out === root && (PRIVATE.has(f) || f.split('/').some((seg) => seg.startsWith('.') && seg !== '.well-known'))));
    bundle = pack(out, files); count = files.length;
  } else {
    const files = serverFiles(root);
    bundle = pack(root, files); count = files.length;
  }
  say(dim(`Uploading ${count} files (${(bundle.length / 1e6).toFixed(1)} MB)${pl.kind === 'server' ? ' and starting the server, this can take a minute or two the first time' : ''}…`));
  const git = gitInfo(root);
  const message = String(args.message || git.message || 'Deploy');
  let result;
  try {
    result = await api('POST', `/api/apps/${linked.app}/deploys`, bundle, { headers: { ...targetHeader(toTest ? { test: true } : { live: true }), 'x-yeppo-async': '1', 'x-yeppo-source': args.ci ? 'github' : 'cli', 'x-yeppo-commit': git.sha || '', 'x-yeppo-message': encodeURIComponent(message) } });
    // The studio answers at once with a job and keeps going (a server's first start can take a few minutes).
    if (result?.pending && result.job) {
      const job = result.job;
      const until = Date.now() + 20 * 60_000;
      let ticks = 0;
      while (result?.pending) {
        if (Date.now() > until) throw new Fail('The deploy is taking unusually long. Check with: yeppo status');
        await new Promise((r) => setTimeout(r, 3000));
        if (++ticks % 10 === 0) say(dim(`  · still starting (${ticks * 3} seconds)…`));
        result = await api('GET', `/api/apps/${linked.app}/deploys?job=${encodeURIComponent(job)}`);
      }
    }
  } catch (e) {
    if (e.explanation) showFailure(root, 'start', e.explanation, e.explanation.log);
    throw e;
  }
  try { fs.rmSync(path.join(root, '.yeppo', 'last-error.md'), { force: true }); } catch {}
  writeJson(path.join(root, '.yeppo', 'last-deploy.json'), { at: new Date().toISOString(), url: result.url, deploy: result.deploy.id, target: toTest ? 'test' : 'live' });
  say('');
  if (toTest) {
    say(green(bold(`✓ Test version at ${result.url}`)));
    say(dim('  · Private: only people with this link can open it. It has its own database, so trying things here never touches real data.'));
    say(dim('  · Happy with it? Run yeppo promote (or press "Make this version live" on the app’s page on Yeppo).'));
  } else say(green(bold(`✓ Live at ${result.url}`)));
  for (const n of result.notes || []) say(dim(`  · ${n}`));
  for (const w of result.warnings || []) warn(yellow(`  ! Safety check: ${w.title}. ${w.plain}`));
  if ((result.warnings || []).length) say(dim('  · Fix prompts for these: yeppo check'));

  // Save the code to GitHub (from the person's computer only; pushes on GitHub deploy by themselves).
  let github = null;
  if (p.github.connected && !args.ci && !args['no-github']) {
    try {
      const src = pack(root, sourceFiles(root));
      github = await api('POST', `/api/apps/${linked.app}/source${args['force-github'] ? '?force=1' : ''}`, src, { headers: { 'x-yeppo-message': encodeURIComponent(message) } });
      if (github.skipped) warn(yellow(`  · ${github.skipped}`));
      else say(dim(`  · ${github.created ? 'Made a private GitHub repository' : 'Saved to GitHub'}: ${github.repo}${github.created ? ' (every push now deploys by itself)' : ''}`));
    } catch (e) { warn(yellow(`  · Saving to GitHub didn’t work: ${e.message}`)); }
  } else if (!p.github.connected && !args.ci && !JSON_OUT) {
    say(dim(`  · Tip: run "yeppo github" to keep your code on GitHub and deploy every push.`));
  }
  return { ok: true, url: result.url, target: toTest ? 'test' : 'live', deploy: result.deploy, app: linked.app, github, missingSettings: missing.map((m) => m.key), freeUntil: p.free?.until, freeNote: p.free?.plain };
}

async function test(args) {
  const { appId } = await linkedApp(args);
  const t = await api('GET', `/api/apps/${appId}/test`);
  if (!t.exists || !t.url) { say(dim('No test copy yet. Make one with: yeppo deploy --test')); return t; }
  say(`${bold('Private test link')} ${cyan(t.url)}`);
  if (t.version) say(dim(`  · Version ${t.version.id} from ${new Date(t.version.at).toLocaleString()}: ${t.version.message}`));
  if (t.lastFailed) say(yellow(`  · The last test deploy failed: ${t.lastFailed.title}`));
  say(dim(t.testFirst ? '  · Every deploy goes here first. Put it live with: yeppo promote' : '  · Put it live with: yeppo promote'));
  return t;
}

async function promote(args) {
  const { appId } = await linkedApp(args);
  say(dim('Putting the test version live…'));
  const r = await api('POST', `/api/apps/${appId}/test`, { action: 'promote' });
  say(green(bold(`✓ Live at ${r.url}`)) + dim(' (the exact version from the test copy)'));
  return r;
}

async function costs(args) {
  const { appId } = await linkedApp(args);
  const c = await api('GET', `/api/apps/${appId}/costs`);
  if (c.text?.left) say(`${bold('Credits')} ${c.text.left} left ${dim(`(Yeppo credits pay for server time and Yeppo AI changes)`)}`);
  if (!c.measured) say(dim('This app has no server of its own (or runs in practice mode), so its server costs no credits.'));
  else {
    say(`${bold('This month')} ${c.text.credits} for server and database ${c.extra ? yellow(`(${c.text.extra} beyond the monthly credits)`) : green('(inside the monthly credits)')} ${dim(`${c.includedPct}% of them`)}`);
    if (c.text.projected && c.projected) say(dim(`  · At this pace: about ${c.text.projected} beyond them by the end of the month.`));
  }
  say(dim(`  · Monthly limit beyond the monthly credits: ${c.text.limit}. At the limit, or when bought credits run out, the app ${c.guard.atLimit === 'pause' ? 'takes a break until the new month' : 'keeps running and the owner gets an email'}.`));
  if (c.paused) say(yellow('  · Paused. The owner can add credits or raise the limit on the app’s page on Yeppo.'));
  return c;
}

async function failRemote(root, appId, stage, log) {
  let explanation;
  try { explanation = (await api('POST', `/api/apps/${appId}/explain`, { stage, log: log.slice(-30_000), record: !!process.env.GITHUB_ACTIONS })).explanation; }
  catch { explanation = { title: `The ${stage} step failed`, plain: 'See the log below.', fixPrompt: `Deploying with Yeppo failed during ${stage}. Log:\n\n${log.slice(-4000)}\n\nFix the cause, then run yeppo deploy again.` }; }
  showFailure(root, stage, explanation, log);
}

async function linkedApp(args) {
  const root = projectRoot(args);
  const pf = readJson(projectFile(root));
  if (!pf?.app) throw new Fail('This folder isn’t linked to an app yet. Run yeppo deploy first.');
  return { root, appId: pf.app };
}

async function status(args) {
  const { appId } = await linkedApp(args);
  const s = await api('GET', `/api/apps/${appId}`);
  say(`${bold(s.name)} ${s.live ? green('live') : yellow(s.deploys.length ? 'offline' : 'not deployed yet')} ${s.url ? cyan(s.url) : ''}`);
  if (s.framework) say(dim(`${s.framework}, ${s.kind === 'static' ? 'files only' : 'own server'}${s.database ? `, ${s.database.kind} database` : ''}${s.github ? `, GitHub ${s.github.url}` : ''}`));
  for (const d of s.deploys.slice(0, 5)) say(`  ${d.id === s.liveDeployId ? green('●') : d.status === 'failed' ? red('✗') : dim('○')} ${d.id}  ${dim(new Date(d.at).toLocaleString())}  ${d.message || ''} ${d.status === 'failed' && d.error ? red(d.error.title) : ''}`);
  const missing = s.env.filter((e) => !e.set && !e.auto);
  if (missing.length) say(yellow(`Missing settings: ${missing.map((m) => m.key).join(', ')}`));
  for (const d of s.domains) say(`  ${d.hostname}: ${d.status}${d.message ? dim(` (${d.message})`) : ''}`);
  return s;
}

async function logs(args) {
  const { appId } = await linkedApp(args);
  const r = await api('GET', `/api/apps/${appId}/logs`);
  say(r.log || dim('(nothing yet)'));
  if (r.explanation) {
    // The server's output shows a known problem: explain it and leave the fix prompt where the agent looks.
    const file = writeError(projectRoot(args), r.explanation, r.log);
    warn('');
    warn(yellow(bold(`! ${r.explanation.title}`)));
    warn(r.explanation.plain);
    warn(dim(`Details and a prompt for your coding agent: ${file}`));
  }
  return r;
}

async function env(args) {
  const { appId } = await linkedApp(args);
  const [sub, ...rest] = args._.slice(1);
  if (sub === 'set') {
    const set = {};
    for (const kv of rest) { const i = kv.indexOf('='); if (i < 1) throw new Fail(`Write it as KEY=value (got "${kv}").`); set[kv.slice(0, i)] = kv.slice(i + 1); }
    const r = await api('POST', `/api/apps/${appId}/env`, { set });
    say(green(`✓ Saved ${Object.keys(set).join(', ')}. Deploy again for the app to use it.`));
    return r;
  }
  if (sub === 'unset' || sub === 'remove') {
    const r = await api('POST', `/api/apps/${appId}/env`, { remove: rest });
    say(green(`✓ Removed ${rest.join(', ')}.`));
    return r;
  }
  const r = await api('GET', `/api/apps/${appId}/env`);
  for (const e of r.env) say(`${e.set ? green('✓') : yellow('…')} ${bold(e.key)} ${dim(e.label)}${e.auto ? dim(' (made by Yeppo)') : e.set ? '' : `  ${dim(e.help)}`}`);
  return r;
}

async function rollback(args) {
  const { appId } = await linkedApp(args);
  let id = args._[1];
  if (!id) {
    const s = await api('GET', `/api/apps/${appId}`);
    const prev = s.deploys.find((d) => d.id !== s.liveDeployId && d.status !== 'failed');
    if (!prev) throw new Fail('There’s no earlier version to go back to.');
    id = prev.id;
  }
  const withData = !!args['with-data'];
  const s = await api('POST', `/api/apps/${appId}/rollback`, { deployId: id, withData });
  say(green(`✓ Version ${id} is live again at ${s.url}${withData ? ', with the data as it was then (today’s data was saved first)' : ''}`));
  return s;
}

async function backups(args) {
  const { appId } = await linkedApp(args);
  const r = await api('GET', `/api/apps/${appId}/backups`);
  if (!r.possible) { say(dim('This app has no data to back up (files-only sites keep everything in their versions).')); return r; }
  if (!r.backups.length) say(dim('No backups yet. One is made before every new version and once a day; yeppo backup makes one now.'));
  for (const b of r.backups.slice(0, 20)) say(`  ${b.id}  ${dim(new Date(b.at).toLocaleString())}  ${b.reasonText} · ${b.what}${b.pending ? dim(' (being saved)') : ''}`);
  return r;
}

async function backupNow(args) {
  const { appId } = await linkedApp(args);
  const r = await api('POST', `/api/apps/${appId}/backups`, { action: 'create' });
  say(green('✓ Saved a backup of the data.'));
  return r;
}

async function restore(args) {
  const { appId } = await linkedApp(args);
  const id = args._[1];
  if (!id) throw new Fail('Which backup? Run yeppo backups to see them, then yeppo restore <id> --yes');
  // Replaces the live data: only with a clear yes (agents must ask the person first).
  if (!args.yes) throw new Fail('This replaces the app’s current data with the backup (today’s data is saved first). Ask the person, then run it again with --yes.');
  const s = await api('POST', `/api/apps/${appId}/backups`, { action: 'restore', id });
  say(green(`✓ The data is back as it was in ${id}. The data from before is saved as a backup.`));
  return s;
}

async function check(args) {
  const { appId } = await linkedApp(args);
  const r = await api('POST', `/api/apps/${appId}/safety`);
  const all = [...(r.safety?.live?.findings || []), ...(r.safety?.files || [])];
  if (!r.safety) { say(dim('No check yet: it runs with every deploy.')); return r; }
  if (!all.length) say(green('✓ Safety check: no problems found.'));
  for (const f of all) {
    warn((f.level === 'danger' ? red : yellow)(bold(`${f.level === 'danger' ? '✗' : '!'} ${f.title}`)));
    warn(`  ${f.plain}`);
    warn(dim(`  Fix: ${f.fixPrompt}`));
  }
  if (all.some((f) => f.level === 'danger')) process.exitCode = 1;
  return r;
}

async function domain(args) {
  const { appId } = await linkedApp(args);
  const [, sub, name] = args._;
  if (sub === 'add') {
    if (!name) throw new Fail('Which domain? yeppo domain add example.com');
    const r = await api('POST', `/api/apps/${appId}/domains`, { action: 'add', domain: name });
    printDomains(r);
    return r;
  }
  if (sub === 'search') return domainSearch(appId, args._.slice(2).join(' '));
  if (sub === 'buy') return domainBuy(appId, name, args);
  if (sub === 'remove') {
    const r = await api('POST', `/api/apps/${appId}/domains`, { action: 'remove', hostname: name });
    say(green(`✓ Removed ${name}.`));
    for (const x of r.restore || []) say(`  Put back: ${x.type} ${x.host} → ${x.previous.join(', ')}`);
    return r;
  }
  if (args.wait) return domainWait(appId, sub);
  const { r, orders } = await domainLook(appId);
  printDomains(r);
  for (const o of orders.filter((x) => x.status !== 'expired')) say(`${bold(o.domain)}  ${dim(o.status === 'open' ? 'waiting for payment' : `bought, ${o.status}`)}${o.message ? `  ${dim(o.message)}` : ''}`);
  return { ...r, orders };
}

/** Where the app's own addresses stand; everything unfinished is looked at again first. */
async function domainLook(appId) {
  let r = await api('GET', `/api/apps/${appId}/domains`);
  for (const d of r.domains) if (d.status !== 'live') await api('POST', `/api/apps/${appId}/domains`, { action: 'check', hostname: d.hostname }).catch(() => {});
  r = await api('GET', `/api/apps/${appId}/domains`);
  // Bought addresses that are still being set up: carry on (safe to repeat), then show where they are.
  const shop = await api('GET', `/api/apps/${appId}/domain-shop`).catch(() => ({ orders: [] }));
  const orders = [];
  for (const o of shop.orders || []) orders.push(['open', 'paid', 'registering', 'registered'].includes(o.status) ? (await api('POST', `/api/apps/${appId}/domain-shop`, { action: 'check', orderId: o.id }).catch(() => ({ order: o }))).order : o);
  if (orders.some((o) => o.status === 'connected')) r = await api('GET', `/api/apps/${appId}/domains`);
  return { r, orders };
}

/** yeppo domain --wait [address]: waits until the address (default: the newest unfinished one) shows the app. */
async function domainWait(appId, wanted) {
  const bare = (h) => String(h || '').trim().toLowerCase().replace(/^www\./, '');
  let want = bare(wanted), last = '';
  const until = Date.now() + (Number(process.env.YEPPO_WAIT_MINUTES) || 60) * 60_000;
  for (;;) {
    // One lost connection in an hour of waiting is no reason to stop.
    const look = await domainLook(appId).catch((e) => { if (e.status && e.status < 500) throw e; return null; });
    if (look) {
      const orders = look.orders.filter((o) => o.status !== 'expired');
      if (!want) {
        const open = orders.find((o) => o.status !== 'connected' && o.status !== 'failed');
        want = bare(open?.domain || (look.r.domains.find((d) => d.status !== 'live') || look.r.domains[0])?.hostname);
      }
      if (!want) throw new Fail('This app has no own address yet. Find one with: yeppo domain search <name>');
      const order = orders.find((o) => o.domain === want), d = look.r.domains.find((x) => bare(x.hostname) === want);
      if (!order && !d) throw new Fail(`${want} isn’t connected to this app.`);
      if (order?.status === 'failed') throw new Fail(order.message || `${want} could not be registered.`);
      if (d?.status === 'live') {
        const url = `https://${d.hostname}`;
        say(green(bold(`✓ Live at ${url}`)));
        if (order?.message) say(dim(order.message));
        return { ok: true, live: true, url, domain: want, order: order || null };
      }
      const now = !order || order.status === 'connected' ? d?.message || 'Connecting…' : order.status === 'open' ? 'Waiting for the payment in the browser…' : order.message || 'Setting it up…';
      if (now !== last) { say(dim(`  · ${now}`)); last = now; }
    }
    if (Date.now() > until) {
      say(yellow(`${want || 'The address'} isn’t live yet. Yeppo carries on by itself; look again later with: yeppo domain`));
      return { ok: true, live: false, domain: want, message: last };
    }
    await new Promise((r) => setTimeout(r, Number(process.env.YEPPO_WAIT_STEP_MS) || 30_000));
  }
}

const chfText = (rappen) => `CHF ${(rappen / 100).toFixed(2).replace(/\.00$/, '')}`;

async function domainSearch(appId, q) {
  if (!q) throw new Fail('What should the address be? yeppo domain search my-bakery (or my-bakery.ch)');
  const r = await api('GET', `/api/apps/${appId}/domain-shop?q=${encodeURIComponent(q)}`);
  if (r.practice) say(yellow('Practice mode: nothing is really bought or charged.'));
  for (const o of r.offers) say(o.available ? `${green('✓')} ${bold(o.domain.padEnd(32))} ${chfText(o.yearly)} a year${o.renew && o.renew !== o.yearly ? dim(` (then ${chfText(o.renew)})`) : ''}` : `${dim('·')} ${o.domain.padEnd(32)} ${dim(o.why || 'not available')}`);
  if (r.offers.some((o) => o.available)) say(dim('\nTo buy one: yeppo domain buy <address> (shows the price and asks first; you pay in the browser).'));
  return r;
}

/**
 * Buying is never silent: the price is shown and must be confirmed (typed "yes" here, or --yes --price <Rappen>
 * after the person agreed in the chat). Payment itself happens in the browser (Stripe), yearly, cancel any time.
 */
async function domainBuy(appId, domain, args) {
  if (!domain) throw new Fail('Which address? yeppo domain buy my-bakery.ch');
  domain = String(domain).trim().toLowerCase();
  const found = await api('GET', `/api/apps/${appId}/domain-shop?q=${encodeURIComponent(domain)}`);
  const offer = found.offers.find((o) => o.domain === domain);
  if (!offer?.available) throw new Fail(`${domain} can’t be bought${offer?.why ? ` (${offer.why.toLowerCase()})` : ''}. Try: yeppo domain search ${domain.split('.')[0]}`);
  const price = `${chfText(offer.yearly)} a year${offer.renew && offer.renew !== offer.yearly ? ` (then ${chfText(offer.renew)} a year)` : ''}`;
  const shop = await api('GET', `/api/apps/${appId}/domain-shop`);
  const pick = (flag) => (typeof args[flag] === 'string' && args[flag].trim() ? args[flag].trim() : undefined);
  // Details used last time (or the account's name and email), with anything given as flags on top.
  const registrant = { ...(shop.registrant || {}) };
  for (const [k, flag] of [['name', 'holder'], ['company', 'company'], ['email', 'email'], ['phone', 'phone'], ['street', 'street'], ['postcode', 'postcode'], ['city', 'city'], ['country', 'country']]) if (pick(flag)) registrant[k] = pick(flag);
  const need = ['name', 'email', 'phone', 'street', 'postcode', 'city', 'country'].filter((k) => !registrant[k]);
  say(`${bold(domain)}: ${bold(price)}, renews every year until cancelled.${found.practice ? yellow(' (Practice mode: nothing is charged.)') : ''}`);
  say(dim('Registered in the owner’s name (the person below), connected to this app automatically. Email at the address is not touched.'));
  if (need.length) {
    const flags = { name: '--holder "Full name"', email: '--email you@example.com', phone: '--phone "+41 79 123 45 67"', street: '--street "Street 1"', postcode: '--postcode 8000', city: '--city Zürich', country: '--country CH' };
    throw new Fail(`Domain registries need the owner’s contact details. Ask the person, then add: ${need.map((k) => flags[k]).join(' ')}`, { code: 'details', missing: need, yearly: offer.yearly });
  }
  say(dim(`Owner: ${registrant.name}${registrant.company ? `, ${registrant.company}` : ''}, ${registrant.street}, ${registrant.postcode} ${registrant.city}, ${registrant.country}, ${registrant.email}`));
  let agreed = false;
  if (args.yes) {
    // Agents: --yes only together with the exact price the person agreed to, so a changed price never slips through.
    if (Number(args.price) !== offer.yearly) throw new Fail(`Ask the person first: "${domain} costs ${price}. Buy it?" When they say yes, run: yeppo domain buy ${domain} --yes --price ${offer.yearly}`, { code: 'confirm', yearly: offer.yearly, price });
    agreed = true;
  } else if (process.stdin.isTTY && !JSON_OUT) {
    agreed = /^(y|yes|ja|j|oui)$/i.test(await ask(`Buy ${domain} for ${price}? Type yes to continue: `));
    if (!agreed) { say('Nothing bought.'); return { ok: false, bought: false }; }
  } else {
    throw new Fail(`Ask the person first: "${domain} costs ${price}. Buy it?" When they say yes, run: yeppo domain buy ${domain} --yes --price ${offer.yearly}`, { code: 'confirm', yearly: offer.yearly, price });
  }
  const r = await api('POST', `/api/apps/${appId}/domain-shop`, { action: 'buy', domain, yearly: offer.yearly, registrant });
  if (r.url) {
    say(`\nPay in the browser to finish: ${cyan(r.url)}`);
    if (!args['no-browser']) openBrowser(r.url);
    say(dim('After paying, it’s registered and connected by itself (usually within an hour). Wait for it with: yeppo domain --wait'));
    say(dim('Don’t open the new address before it’s live: browsers remember for a while that it didn’t exist.'));
  } else say(green(`✓ ${r.order.message || `${domain} is set up.`}`));
  return { ok: true, payUrl: r.url || null, order: r.order };
}

function ask(question) {
  return new Promise((resolve) => {
    process.stdout.write(question);
    process.stdin.setEncoding('utf8');
    process.stdin.once('data', (d) => { process.stdin.pause(); resolve(String(d).trim()); });
  });
}

// ---------------------------------------------------------------- inbox and stats
async function inbox(args) {
  const { appId } = await linkedApp(args);
  const [, sub, itemId] = args._;
  const when = (x) => new Date(x).toLocaleString();
  if (sub === 'show' || sub === 'read') {
    if (!itemId) throw new Fail('Which message? yeppo inbox show <id> (ids are in yeppo inbox)');
    const { item } = await api('GET', `/api/apps/${appId}/inbox/${encodeURIComponent(itemId)}`);
    say(`${bold(item.subject)}  ${dim(when(item.receivedAt))}${item.page ? dim(`  from ${item.page}`) : ''}`);
    for (const [k, v] of Object.entries(item.fields)) say(`${bold(k)}: ${v}`);
    return { item };
  }
  if (['done', 'open', 'spam'].includes(sub)) {
    if (!itemId) throw new Fail(`Which message? yeppo inbox ${sub} <id>`);
    const r = await api('PATCH', `/api/apps/${appId}/inbox/${encodeURIComponent(itemId)}`, { status: sub });
    say(green(`✓ Marked ${sub}.`));
    return r;
  }
  if (sub === 'delete') {
    if (!itemId) throw new Fail('Which message? yeppo inbox delete <id>');
    const r = await api('DELETE', `/api/apps/${appId}/inbox/${encodeURIComponent(itemId)}`);
    say(green('✓ Deleted for good.'));
    return r;
  }
  const status = args.all ? 'all' : typeof args.status === 'string' ? args.status : 'open';
  const r = await api('GET', `/api/apps/${appId}/inbox?status=${encodeURIComponent(status)}`);
  if (!r.items.length) say(dim(`No ${status === 'all' ? '' : `${status} `}messages.`));
  for (const i of r.items.slice(0, 50)) {
    const who = i.from?.name || i.from?.email || '';
    const first = Object.entries(i.fields).find(([k]) => !/e-?mail|name|phone|telefon/i.test(k))?.[1] || '';
    say(`${i.unread ? cyan('●') : dim('○')} ${dim(i.id)}  ${bold(i.subject)}${who ? `  ${who}` : ''}  ${dim(when(i.receivedAt))}${first ? `\n    ${dim(first.slice(0, 120).replace(/\s+/g, ' '))}` : ''}`);
  }
  say(dim(`\nForms post to ${r.formUrl}`));
  return r;
}

async function stats(args) {
  const { appId } = await linkedApp(args);
  const days = [7, 30, 90].includes(Number(args.days)) ? Number(args.days) : 30;
  const r = await api('GET', `/api/apps/${appId}/analytics?days=${days}`);
  if (!r.on) say(yellow('The visitor counter is switched off for this app (switch it on on the app’s stats page).'));
  const change = (a, b) => (b ? ` ${dim(`(${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}% vs the ${days} days before)`)}` : '');
  say(`${bold(`Last ${days} days`)}: ${bold(r.totals.visitors)} visitors, ${r.totals.views} page views${change(r.totals.visitors, r.previous.visitors)}`);
  if (r.pages.length) say(`Top pages: ${r.pages.slice(0, 5).map((p) => `${p.path} ${dim(p.views)}`).join(', ')}`);
  if (r.referrers.length) say(`Came from: ${r.referrers.slice(0, 5).map((x) => `${x.host} ${dim(x.visitors)}`).join(', ')}`);
  const dev = Object.entries(r.devices).filter(([, n]) => n);
  if (dev.length) say(`Devices: ${dev.map(([k, n]) => `${k} ${dim(n)}`).join(', ')}`);
  say(dim('Cookie-free: no personal data is stored, so no cookie banner is needed.'));
  return r;
}

function printDomains(r) {
  if (!r.domains.length) { say(dim('No own domain yet. Add one with: yeppo domain add example.com')); return; }
  for (const d of r.domains) {
    say(`${bold(d.hostname)}  ${d.status === 'live' ? green('live') : yellow(d.status)}  ${d.message ? dim(d.message) : ''}`);
    if (d.status === 'live') continue;
    say(dim(`  At ${d.guide?.name || 'your domain provider'}${d.guide?.loginUrl ? ` (${d.guide.loginUrl})` : ''}, add:`));
    for (const rec of d.records.filter((x) => x.step === (d.status === 'prepare' ? 'prepare' : 'switch'))) say(`  ${rec.found ? green('✓') : '·'} ${rec.type.padEnd(7)} ${rec.host.padEnd(36)} ${rec.value}`);
    say(dim('  Then run "yeppo domain" again to check. Your email keeps working: we never touch MX records.'));
  }
}

/** What Google knows about the app, as printed by yeppo google. */
function printGoogle(r) {
  const mark = r.status === 'off' ? dim('·') : r.home?.onGoogle ? green('✓') : r.status === 'connected' && !r.todo.some((t) => t.level === 'must') ? green('✓') : yellow('!');
  say(`${mark} ${bold(r.message)}${r.url && r.status !== 'off' ? ` ${cyan(r.url)}` : ''}`);
  if (r.sitemap) say(dim(`  · Sitemap handed in: ${r.sitemap}`));
  if (r.home && !r.home.onGoogle) say(dim(`  · Google about the home page: ${r.home.state}`));
  for (const t of r.todo) { say(`  ${t.level === 'must' ? red('Fix') : yellow('Better')}: ${t.title}`); say(dim(`    ${t.fix}`)); }
  if (r.stats && r.status === 'connected') {
    say(`Last 28 days on Google: shown ${bold(r.stats.impressions)} times, ${bold(r.stats.clicks)} clicks${r.stats.position ? `, average position ${r.stats.position}` : ''}`);
    if (r.stats.queries.length) say(`Searches: ${r.stats.queries.slice(0, 8).map((q) => `${q.query} ${dim(q.impressions)}`).join(', ')}`);
  }
}

async function google(args) {
  const { appId } = await linkedApp(args);
  const [, sub, email] = args._;
  let r;
  if (sub === 'status') r = await api('GET', `/api/apps/${appId}/google`);
  else if (sub === 'off') r = await api('POST', `/api/apps/${appId}/google`, { action: 'off' });
  else if (sub === 'access') {
    if (!email) throw new Fail('Which Google account? yeppo google access you@gmail.com');
    r = await api('POST', `/api/apps/${appId}/google`, { action: 'access', email });
    say(green(`✓ ${email} now sees this app in Google Search Console.`));
  } else if (sub) throw new Fail(`Unknown: yeppo google ${sub}. Use yeppo google, or with status, access <email>, off.`);
  else { say(dim('Setting it up with Google…')); r = await api('POST', `/api/apps/${appId}/google`, { action: 'connect' }); }
  printGoogle(r);
  return r;
}

/** Getting the first users: who was asked, what came of it, one next step. The person writes and posts themselves. */
function printFirstUsers(r) {
  if (r.started) {
    say(`${bold('For')}: ${r.who}`);
    say(`${bold('Problem')}: ${r.problem}`);
    for (const g of r.groups) {
      const facts = [
        g.sentAt ? `sent ${new Date(g.sentAt).toLocaleDateString()}` : 'not sent yet',
        g.asked !== undefined ? `${g.asked} asked` : '',
        g.opens === null ? '' : `opened ${g.opens} ${g.opens === 1 ? 'time' : 'times'}`,
        g.tried !== undefined ? `${g.tried} tried it` : '', g.again !== undefined ? `${g.again} used it again` : '',
      ].filter(Boolean).join(', ');
      say(`  · ${g.label} ${dim(`(${g.tag})`)}: ${facts}`);
      say(`    ${cyan(g.link)}${g.note ? dim(`  ${g.note}`) : ''}`);
    }
    if (r.visitors !== null) say(dim(`Since the start: ${r.visitors} visitors${r.signUps !== undefined ? `, ${r.signUps} sign-ups` : ''}`));
    else say(yellow('The visitor counter is off for this app, so opened links aren’t counted.'));
  }
  say(`${bold(`Next: ${r.next.title}.`)} ${r.next.text}`);
}

async function firstUsers(args) {
  const { appId } = await linkedApp(args);
  const [, sub, what] = args._;
  const given = (...keys) => Object.fromEntries(keys.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
  let r;
  if (!sub || sub === 'guide') {
    r = await api('GET', `/api/apps/${appId}/first-users`);
    if (!r.started || sub === 'guide') say(`${r.guide}\n`);
  } else {
    const body = sub === 'start' ? given('who', 'problem')
      : sub === 'add' ? { group: what, ...given('kind', 'tag') }
        : sub === 'sent' ? { tag: what, ...given('asked') }
          : sub === 'result' ? { tag: what, ...given('asked', 'tried', 'again', 'note') }
            : sub === 'remove' ? { tag: what } : null;
    if (!body) throw new Fail(`Unknown: yeppo first-users ${sub}. Use start, add, sent, result, remove or guide.`);
    if (sub === 'start' && !(typeof args.who === 'string' && typeof args.problem === 'string')) throw new Fail('yeppo first-users start --who "who has the problem" --problem "what it solves for them"');
    if (sub !== 'start' && !what) throw new Fail(sub === 'add' ? 'yeppo first-users add "football parents" --kind known (or strangers, post)' : `Which group? yeppo first-users ${sub} <tag> (yeppo first-users lists them)`);
    r = await api('POST', `/api/apps/${appId}/first-users`, { action: sub, ...body });
  }
  printFirstUsers(r);
  return r;
}

async function github(args) {
  const me = await api('GET', '/api/cli/whoami');
  if (me.github) { say(green(`✓ GitHub is connected (${me.github.login}).`) + dim(' Your next deploy saves the code there and sets up deploy-on-push.')); return me; }
  say(`Connect GitHub in the browser: ${cyan(me.connectGithubUrl)}`);
  if (!args['no-browser']) openBrowser(me.connectGithubUrl);
  say(dim('Then run yeppo deploy: it makes a private repository with your code, and every push deploys by itself.'));
  return { ...me, opened: true };
}

async function init(args) {
  const root = projectRoot(args);
  const linked = await ensureApp(root, args);
  const p = await plan(root, linked.app);
  const written = writeProjectFiles(root, p, args);
  say(green(`✓ Linked to "${p.app.name}". ${written.length ? `Wrote ${written.join(', ')}.` : ''}`));
  say(dim('Deploy with: yeppo deploy'));
  return { ok: true, app: linked.app, written };
}

// ---------------------------------------------------------------- building blocks (sign-in, payments, uploads, email)
// `yeppo add <block>` switches a block on and writes yeppo.js (the app's one file for them; no secrets) plus the
// app's id and key into .env for trying things locally. Usage is explained at the top of yeppo.js.
const SDK_PLACES = ['src/lib/yeppo.js', 'src/yeppo.js', 'lib/yeppo.js', 'yeppo.js'];
export function sdkPlace(root) {
  const found = SDK_PLACES.find((f) => fs.existsSync(path.join(root, f)));
  if (found) return found;
  if (fs.existsSync(path.join(root, 'src', 'lib'))) return 'src/lib/yeppo.js';
  if (fs.existsSync(path.join(root, 'src'))) return 'src/yeppo.js';
  return 'yeppo.js';
}

/** Sets KEY=value lines in .env (keeps everything else) and makes sure .env is never committed. */
export function writeLocalEnv(root, values) {
  const f = path.join(root, '.env');
  let cur = ''; try { cur = fs.readFileSync(f, 'utf8'); } catch {}
  let next = cur;
  for (const [k, v] of Object.entries(values)) {
    const line = `${k}=${v}`;
    const re = new RegExp(`^${k}=.*$`, 'm');
    next = re.test(next) ? next.replace(re, line) : `${next.replace(/\s*$/, '')}${next.trim() ? '\n' : ''}${line}\n`;
  }
  if (next !== cur) fs.writeFileSync(f, next, { mode: 0o600 });
  const gi = path.join(root, '.gitignore');
  let g = ''; try { g = fs.readFileSync(gi, 'utf8'); } catch {}
  if (!g.split(/\r?\n/).some((l) => /^\/?\.env\*?$/.test(l.trim()))) fs.writeFileSync(gi, `${g.replace(/\s*$/, '')}${g ? '\n' : ''}.env\n`);
}

function saveSdk(root, r) {
  const rel = sdkPlace(root);
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), r.sdk);
  writeLocalEnv(root, r.env);
  return rel;
}

async function addBlocks(args) {
  const root = projectRoot(args);
  const appId = readJson(projectFile(root))?.app || (await ensureApp(root, args)).app;
  const names = args._.slice(1);
  if (!names.length) throw new Fail('Which one? yeppo add sign-in | payments | uploads | email | jobs | cache');
  let r, rel;
  const added = [];
  for (const block of names) {
    r = await api('POST', `/api/apps/${appId}/blocks`, { action: 'add', block });
    added.push(r.block);
    say(green(`✓ ${r.label} is on.`));
    for (const line of r.howto || []) say(dim(`  · ${line}`));
    if (r.tip) say(yellow(`  · ${r.tip}`));
  }
  rel = saveSdk(root, r);
  say(dim(`Wrote ${rel} (how to use it is at the top of the file) and the app’s key into .env. Deploy again to use it live.`));
  return { ok: true, added, file: rel, on: r.on };
}

async function blocks(args) {
  const { root, appId } = await linkedApp(args);
  const [, sub, name] = args._;
  if (sub === 'off') { await api('POST', `/api/apps/${appId}/blocks`, { action: 'off', block: name }); say(green(`✓ ${name} is off.`)); }
  if (sub === 'sdk') { const r = await api('POST', `/api/apps/${appId}/blocks`, { action: 'sdk' }); say(green(`✓ Wrote ${saveSdk(root, r)}.`)); return r; }
  const r = await api('GET', `/api/apps/${appId}/blocks`);
  for (const b of r.blocks) say(`${b.on ? green('●') : dim('○')} ${bold(b.block.padEnd(9))} ${b.label}${b.on ? '' : dim(`  (yeppo add ${b.block})`)}`);
  if (r.on.includes('sign-in')) say(dim(`  users: ${r.users.count}`));
  if (r.on.includes('payments')) say(dim(`  payments: ${r.payments.count}, ${r.payments.mode === 'practice' ? 'practice mode (no Stripe key yet)' : 'Stripe'}; products: ${r.products.map((p) => p.id).join(', ') || 'none'}`));
  if (r.on.includes('uploads')) say(dim(`  files: ${r.files.count}, ${(r.files.bytes / 1e6).toFixed(1)} of ${(r.files.limitBytes / 1e9).toFixed(0)} GB`));
  if (r.on.includes('email')) say(dim(`  emails this month: ${r.email.thisMonth} of ${r.email.limit}`));
  return r;
}

async function blockUsers(args) {
  const { appId } = await linkedApp(args);
  const [, sub, who] = args._;
  if (sub === 'remove') {
    const r = await api('POST', `/api/apps/${appId}/blocks`, { action: 'user-remove', user: who });
    say(r.removed ? green(`✓ Removed ${who}.`) : yellow(`No user ${who}.`));
    return r;
  }
  const r = await api('GET', `/api/apps/${appId}/blocks`);
  say(`${r.users.count} user${r.users.count === 1 ? '' : 's'}${r.users.count ? ', newest:' : ''}`);
  for (const u of r.users.recent) say(`  ${u.email}${u.name ? dim(` (${u.name})`) : ''}  ${dim(new Date(u.createdAt).toLocaleDateString())}`);
  return r.users;
}

async function blockPayments(args) {
  const { appId } = await linkedApp(args);
  const [, sub, ...rest] = args._;
  if (sub === 'add') {
    // yeppo payments add "Pro plan" 9.50 CHF --monthly
    const [name, price, currency] = rest;
    if (!name || !price) throw new Fail('Write it as: yeppo payments add "Pro plan" 9.50 CHF [--monthly | --yearly]');
    const interval = args.monthly ? 'month' : args.yearly ? 'year' : undefined;
    const r = await api('POST', `/api/apps/${appId}/blocks`, { action: 'product-add', name, price, currency: currency || 'CHF', interval });
    say(green(`✓ Product "${r.product.id}": ${r.product.name}, ${r.price}.`) + dim(` In the app: payments.checkout("${r.product.id}")`));
    if (r.payments.mode === 'practice') say(dim('  · Payments are practice ones until the owner’s Stripe key is set: yeppo env set STRIPE_SECRET_KEY=sk_live_...'));
    return r;
  }
  if (sub === 'remove') { const r = await api('POST', `/api/apps/${appId}/blocks`, { action: 'product-remove', id: rest[0] }); say(green(`✓ Removed ${rest[0]}.`)); return r; }
  const r = await api('GET', `/api/apps/${appId}/blocks`);
  say(bold('Products'));
  if (!r.products.length) say(dim('  none yet: yeppo payments add "Pro plan" 9.50 CHF --monthly'));
  for (const p of r.products) say(`  ${p.id.padEnd(20)} ${p.name}  ${dim(`${p.currency.toUpperCase()} ${(p.amount / 100).toFixed(2)}${p.interval ? ` per ${p.interval}` : ''}`)}`);
  say(bold(`Payments (${r.payments.count})`) + dim(r.payments.mode === 'practice' ? '  practice mode: no Stripe key yet' : ''));
  for (const p of r.payments.recent) say(`  ${p.status.padEnd(9)} ${p.name}  ${dim(`${p.currency.toUpperCase()} ${(p.amount / 100).toFixed(2)} ${p.email || ''} ${new Date(p.at).toLocaleDateString()}`)}`);
  return r;
}

// ---------------------------------------------------------------- newsletter
/**
 * The app's newsletter (docs/newsletter.md). Sign-up forms post `email` to /api/newsletter/<app id>/subscribe
 * (double opt-in). Sending reaches real people and can't be undone, so like buying a domain it needs the person's
 * yes: --yes --count <number of subscribers it goes to>.
 */
async function newsletter(args) {
  const { appId } = await linkedApp(args);
  const [, sub, a1] = args._;
  const base = `/api/apps/${appId}/newsletter`;
  const post = (body) => api('POST', base, body);
  const str = (k) => (typeof args[k] === 'string' ? args[k] : undefined);
  const bodyText = () => {
    if (str('file')) { try { return fs.readFileSync(path.resolve(str('file')), 'utf8'); } catch { throw new Fail(`Couldn’t read ${str('file')}.`); } }
    return str('body');
  };
  const issueById = async (id) => {
    const o = await api('GET', base);
    const it = id ? o.issues.find((i) => i.id === id) : o.issues.find((i) => i.status === 'draft');
    if (!it) throw new Fail(id ? `No newsletter ${id}. See: yeppo newsletter` : 'No draft yet. Make one: yeppo newsletter draft --subject "..." --file text.md');
    return { o, it };
  };
  switch (sub) {
    case undefined: case 'status': {
      const o = await api('GET', base);
      const studio = creds().url;
      say(`${bold('Newsletter')}: ${bold(o.counts.active)} subscribed, ${o.counts.pending} waiting for confirmation, ${o.counts.unsubscribed} unsubscribed`);
      say(dim(`Sign-up form: POST ${studio}${o.endpoints.subscribe} with field "email" (and "name"), plus an empty hidden "_website" field.`));
      if (!o.mailReady) say(yellow('E-mail isn’t set up on Yeppo yet, so nothing can be sent.'));
      if (!o.sender?.address) say(yellow('Sending needs a postal address (by law): yeppo newsletter sender --address "Street 1, 8000 Zürich"'));
      for (const i of o.issues.slice(0, 10)) say(`  ${i.status === 'sent' ? green('✓') : i.status === 'sending' ? yellow('…') : dim('○')} ${dim(i.id)}  ${bold(i.subject || '(no subject)')}  ${dim(i.status === 'draft' ? 'draft' : `${i.status}${i.total ? `, ${i.sent || 0}/${i.total}` : ''}`)}`);
      return o;
    }
    case 'subscribers': case 'list': {
      const o = await api('GET', base);
      const status = str('status');
      const list = o.subscribers.filter((x) => !status || x.status === status);
      for (const x of list.slice(0, 200)) say(`${dim(x.id)}  ${x.email}${x.name ? ` ${dim(x.name)}` : ''}  ${x.status === 'active' ? green('subscribed') : dim(x.status)}`);
      if (!list.length) say(dim('Nobody yet.'));
      return { counts: o.counts, subscribers: list };
    }
    case 'write': {
      const prompt = str('prompt') || args._.slice(2).join(' ');
      if (!prompt) throw new Fail('What is it about? yeppo newsletter write "Christmas opening hours and the new bread"');
      const d = await post({ action: 'write', prompt });
      const r = await post({ action: 'save', subject: d.subject, body: d.body });
      say(`${bold(d.subject)}\n\n${d.body}\n`);
      say(dim(`Saved as draft ${r.issue.id}. Show it to the person; change it with: yeppo newsletter draft ${r.issue.id} --subject "..." --file text.md`));
      return { issue: r.issue };
    }
    case 'draft': case 'save': {
      const subject = str('subject'), text = bodyText();
      let id = a1;
      if (id && (subject === undefined || text === undefined)) { const { it } = await issueById(id); const r = await post({ action: 'save', id, subject: subject ?? it.subject, body: text ?? it.body }); say(green(`✓ Saved ${r.issue.id}.`)); return { issue: r.issue }; }
      if (!subject || !text) throw new Fail('Give a subject and the text: yeppo newsletter draft --subject "..." --file text.md (or --body "...")');
      const r = await post({ action: 'save', id, subject, body: text });
      say(green(`✓ Saved draft ${r.issue.id}.`) + dim(' Send a test with: yeppo newsletter test ' + r.issue.id));
      return { issue: r.issue };
    }
    case 'test': {
      const { it } = await issueById(a1);
      const r = await post({ action: 'test', subject: it.subject, body: it.body, to: str('to') });
      say(green(`✓ Test sent to ${r.to}.`));
      return r;
    }
    case 'send': {
      const { o, it } = await issueById(a1);
      const n = o.counts.active;
      const ask1 = `Ask the person first: "Send '${it.subject}' to ${n} subscriber${n === 1 ? '' : 's'} now? It can’t be taken back." When they say yes, run: yeppo newsletter send ${it.id} --yes --count ${n}`;
      if (args.yes) {
        if (Number(args.count) !== n) throw new Fail(ask1, { code: 'confirm', count: n });
      } else if (process.stdin.isTTY && !JSON_OUT) {
        if (!/^(y|yes|ja|j|oui)$/i.test(await ask(`Send "${it.subject}" to ${n} subscriber${n === 1 ? '' : 's'} now? Type yes: `))) { say('Nothing sent.'); return { ok: false, sent: false }; }
      } else throw new Fail(ask1, { code: 'confirm', count: n });
      const r = await post({ action: 'send', id: it.id });
      say(green(`✓ Sending to ${n} people. Check progress with: yeppo newsletter`));
      return { ok: true, issue: r.issues.find((i) => i.id === it.id) };
    }
    case 'add': {
      if (!a1) throw new Fail('Who? yeppo newsletter add person@example.com --agreed');
      if (!args.agreed) throw new Fail('Only add people who agreed to get the newsletter. Ask the person, then add --agreed.', { code: 'agreed' });
      const r = await post({ action: 'add', email: a1, name: str('name'), agreed: true });
      say(green(`✓ Added ${a1}.`));
      return r.report;
    }
    case 'import': {
      if (!a1) throw new Fail('Which file? yeppo newsletter import subscribers.csv --agreed');
      if (!args.agreed) throw new Fail('Only import people who agreed to get the newsletter. Ask the person, then add --agreed.', { code: 'agreed' });
      let csv; try { csv = fs.readFileSync(path.resolve(a1), 'utf8'); } catch { throw new Fail(`Couldn’t read ${a1}.`); }
      const r = await post({ action: 'import', csv, from: str('from-name') ? undefined : path.basename(a1), agreed: true });
      say(green(`✓ Imported.`) + dim(` ${JSON.stringify(r.report)}`));
      return r.report;
    }
    case 'remove': case 'unsubscribe': case 'delete': {
      if (!a1) throw new Fail('Who? yeppo newsletter remove <subscriber id> (ids in yeppo newsletter subscribers)');
      await post({ action: 'remove', id: a1, how: sub === 'delete' ? 'delete' : 'unsubscribe' });
      say(green(sub === 'delete' ? '✓ Deleted for good.' : '✓ Unsubscribed.'));
      return { ok: true };
    }
    case 'sender': {
      const cur = (await api('GET', base)).prefs || {}; // the studio replaces all three, so keep what isn't given
      const r = await post({ action: 'prefs', fromName: str('from-name') ?? cur.fromName, replyTo: str('reply-to') ?? cur.replyTo, address: str('address') ?? cur.address });
      say(green('✓ Saved.') + dim(` From ${r.sender?.name || ''}${r.sender?.address ? `, ${r.sender.address}` : ''}`));
      return { sender: r.sender, prefs: r.prefs };
    }
    default: throw new Fail('Use: yeppo newsletter [subscribers|write|draft|test|send|add|import|remove|sender]');
  }
}

async function blockSchedule(args) {
  const { appId } = await linkedApp(args);
  const [, sub, name, ...when] = args._;
  if (sub === 'add' || sub === 'set') {
    // yeppo schedule add fetch-matches "every 15 minutes"
    if (!name || !when.length) throw new Fail('Write it as: yeppo schedule add fetch-matches "every 15 minutes"');
    const r = await api('POST', `/api/apps/${appId}/blocks`, { action: 'schedule-set', name, every: when.join(' ') });
    say(green(`✓ "${name}" runs ${r.schedule.every}. Next: ${new Date(r.schedule.next).toLocaleString()}.`));
    say(dim(`  · Yeppo sends it to ${r.jobs.path} in your app: handle "${name}" there with jobs.handler (see yeppo.js).`));
    return r;
  }
  if (sub === 'remove') { const r = await api('POST', `/api/apps/${appId}/blocks`, { action: 'schedule-remove', name }); say(green(`✓ Removed ${name}.`)); return r; }
  return blockJobs({ ...args, _: ['jobs'] });
}

async function blockJobs(args) {
  const { appId } = await linkedApp(args);
  const [, sub, a] = args._;
  if (sub === 'pace') {
    if (!a) throw new Fail('Write it as: yeppo jobs pace <job name> --rate 20 [--concurrency 2]');
    const r = await api('POST', `/api/apps/${appId}/blocks`, { action: 'queue-set', name: a, rate: args.rate === 'off' ? null : args.rate, concurrency: args.concurrency });
    say(green(`✓ "${a}": ${r.queue.rate ? `at most ${r.queue.rate} a minute` : 'no rate limit'}, ${r.queue.concurrency || 1} at a time.`));
    return r;
  }
  if (sub === 'path') { const r = await api('POST', `/api/apps/${appId}/blocks`, { action: 'jobs-path', path: a }); say(green(`✓ Jobs go to ${r.path}.`)); return r; }
  if (sub === 'retry') { const r = await api('POST', `/api/apps/${appId}/blocks`, { action: 'jobs-retry', id: a }); say(green(`✓ Trying ${r.retried} again.`)); return r; }
  const r = (await api('GET', `/api/apps/${appId}/blocks`)).jobs;
  say(`${bold('Jobs')} go to ${r.path}. ${r.waiting} waiting, ${r.runsThisMonth} of ${r.limit} runs this month${r.overLimit ? red(' (limit reached: jobs wait for next month)') : ''}.`);
  for (const sch of r.schedules) say(`  ⏱ ${bold(sch.name)} ${sch.every}${sch.paused ? yellow(' paused') : ''}  ${dim(`next ${new Date(sch.next).toLocaleString()}${sch.lastStatus ? `, last: ${sch.lastStatus}` : ''}`)}`);
  for (const [n, q] of Object.entries(r.queues)) say(dim(`  pace ${n}: ${q.rate ? `${q.rate}/minute` : 'no limit'}, ${q.concurrency || 1} at a time`));
  for (const x of r.recent.slice(0, 8)) say(`  ${x.ok ? green('✓') : red('✗')} ${x.name} ${dim(`${new Date(x.at).toLocaleTimeString()} ${x.ms} ms`)}${x.error ? ` ${red(x.error.slice(0, 120))}` : ''}`);
  if (r.failed.length) say(yellow(`  ${r.failed.length} failed for good (yeppo jobs retry to send them again): ${r.failed.slice(0, 3).map((f) => `${f.name}: ${f.error}`).join('; ')}`));
  return r;
}

async function blockCache(args) {
  const { appId } = await linkedApp(args);
  if (args._[1] === 'clear') { await api('POST', `/api/apps/${appId}/blocks`, { action: 'cache-clear' }); say(green('✓ Cache emptied.')); return { ok: true }; }
  const r = (await api('GET', `/api/apps/${appId}/blocks`)).cache;
  say(`${r.entries} entries, ${(r.bytes / 1e6).toFixed(1)} of ${(r.limitBytes / 1e6).toFixed(0)} MB. Empty it with: yeppo cache clear`);
  return r;
}

async function scale(args) {
  const { appId } = await linkedApp(args);
  if (args.max !== undefined || args['per-machine'] !== undefined) {
    say(dim('Applying (the app restarts with the new machines, about a minute)…'));
    const r = await api('POST', `/api/apps/${appId}/scale`, { max: args.max, perMachine: args['per-machine'] });
    say(green(r.scale.max > 1 ? `✓ Up to ${r.scale.max} machines; another one starts when each has more than ${r.scale.perMachine} requests at once.` : '✓ One machine.'));
    for (const n of r.notes || []) say(yellow(`  · ${n}`));
    return r;
  }
  const r = await api('GET', `/api/apps/${appId}/scale`);
  say(r.scale.max > 1 ? `Up to ${r.scale.max} machines (${r.machines} set up), more start above ${r.scale.perMachine} requests at once each.` : 'One machine (it sleeps when idle).');
  say(dim(`Change: yeppo scale --max 3 [--per-machine 25]. Extra machines only run (and cost) while traffic needs them; the app's monthly limit still applies.`));
  return r;
}

// ---------------------------------------------------------------- design: yeppo guide | inspect | design | review | motion
// Yeppo's design engine for the app in this folder (server/devdesign on the studio). design and review use credits;
// guide, inspect and motion are free.
const D_UI = /\.(html?|jsx|tsx|vue|svelte|astro)$/i, D_STYLE = /\.(css|scss|sass|less|pcss)$/i;
const D_SCREENS = /^(?:src\/)?(?:app|pages|routes|views|screens)\/(.+)$/;
const DESIGN_START = '<!-- yeppo:design:start -->', DESIGN_END = '<!-- yeppo:design:end -->';
const CRAFT_START = '<!-- yeppo:craft:start -->', CRAFT_END = '<!-- yeppo:craft:end -->';
const MOTION_START = '<!-- yeppo:motion:start -->', MOTION_END = '<!-- yeppo:motion:end -->';

/** The files the design engine reads to understand the app (same order as server/devdesign/digest.ts pickDigestFiles). */
export function designFilesOf(paths) {
  const score = (p) => {
    if (p === 'package.json') return 0;
    if (/^readme(\.md)?$/i.test(p)) return 1;
    if (p === 'components.json' || /^tailwind\.config\.[cm]?[jt]s$/.test(p)) return 2;
    if (D_STYLE.test(p) && /(globals?|index|app|main|styles?|theme)\.(s?css)$/i.test(p)) return 3;
    if (D_SCREENS.test(p) && D_UI.test(p)) return 4;
    if (/^(src\/)?(App|main|index)\.(jsx|tsx|vue|svelte)$/.test(p) || /^(public\/)?index\.html$/.test(p)) return 4;
    if (D_STYLE.test(p)) return 5;
    if (D_UI.test(p) && /components\//.test(p) && !/components\/ui\//.test(p)) return 6;
    return 99;
  };
  return paths.filter((p) => score(p) < 99 && !/(^|\/)(node_modules|dist|build|\.next|\.git|design)\//.test(p))
    .sort((a, b) => score(a) - score(b) || a.length - b.length).slice(0, 60);
}

export function mergeMarked(existing, section, start, end) {
  if (!existing || !existing.trim()) return `# Notes for coding agents\n\n${section}\n`;
  const a = existing.indexOf(start), b = existing.indexOf(end);
  if (a >= 0 && b > a) return existing.slice(0, a) + section + existing.slice(b + end.length);
  return `${existing.replace(/\s*$/, '')}\n\n${section}\n`;
}

function writeFiles(root, files) {
  const changed = [];
  for (const f of files) {
    const full = path.join(root, f.path);
    if (!full.startsWith(root + path.sep)) continue;
    let cur = null; try { cur = fs.readFileSync(full, 'utf8'); } catch {}
    if (cur === f.content) continue;
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, f.content);
    changed.push(f.path);
  }
  return changed;
}

function agentsNote(root, section, start, end) {
  const changed = [];
  const a = path.join(root, 'AGENTS.md');
  let cur = null; try { cur = fs.readFileSync(a, 'utf8'); } catch {}
  const next = mergeMarked(cur, section, start, end);
  if (next !== cur) { fs.writeFileSync(a, next); changed.push('AGENTS.md'); }
  const c = path.join(root, 'CLAUDE.md');
  let cl = null; try { cl = fs.readFileSync(c, 'utf8'); } catch {}
  if (!cl || !cl.trim()) { fs.writeFileSync(c, '@AGENTS.md\n'); changed.push('CLAUDE.md'); }
  else if (!/@AGENTS\.md/i.test(cl)) { fs.writeFileSync(c, `${cl.replace(/\s*$/, '')}\n\n@AGENTS.md\n`); changed.push('CLAUDE.md'); }
  return changed;
}

async function waitDesignJob(appId, start) {
  let job = start, last = '';
  const until = Date.now() + 10 * 60_000;
  while (!job.done) {
    if (job.step && job.step !== last) { say(dim(`  ${job.step}…`)); last = job.step; }
    if (Date.now() > until) throw new Fail('The design engine is taking unusually long. Try again in a few minutes.');
    await new Promise((r) => setTimeout(r, 3000));
    job = await api('GET', `/api/apps/${appId}/design?job=${encodeURIComponent(job.job)}`);
  }
  if (job.error) throw new Fail(job.error);
  return job.result;
}

function frameworkHint(root) {
  const pkg = readJson(path.join(root, 'package.json')) || {};
  const d = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  return d.next ? 'next' : d.astro ? 'astro' : d['@sveltejs/kit'] || d.svelte ? 'svelte' : d.nuxt || d.vue ? 'vue' : d.react ? 'react vite' : d.vite ? 'vite' : 'html';
}

async function design(args) {
  const root = projectRoot(args);
  const about = String(args.about || args._.slice(1).join(' ') || '').trim();
  const current = readJson(path.join(root, 'design', 'look.json'));
  if (current?.name && !args.new && !args.again) {
    say(`This app already has the look ${bold(`"${current.name}"`)} (design/DESIGN.md).`);
    say(dim('A different look: yeppo design --new (it replaces this one and uses credits). Check the screens: yeppo inspect <address> (free).'));
    const files = await writeGuide(root).catch(() => []);
    if (files.length) say(dim(`Updated Yeppo’s general design rules (${files.join(', ')}). Free.`));
    return { ok: true, look: current, unchanged: true, files };
  }
  const pf = await ensureApp(root, args);
  const all = walk(root);
  const picked = designFilesOf(all);
  let budget = 250_000;
  const files = [];
  for (const p of picked) {
    if (budget <= 0) break;
    try { const st = fs.statSync(path.join(root, p)); if (st.size > 400_000) continue; const content = fs.readFileSync(path.join(root, p), 'utf8').slice(0, 8000); budget -= content.length; files.push({ path: p, content }); } catch {}
  }
  if (!files.length && !about) throw new Fail('Say what the app does and who uses it: yeppo design "a shift planner for night nurses"');
  let screenshots;
  if (typeof args.from === 'string') {
    const shots = await localShots(/^https?:\/\//.test(args.from) ? args.from : `http://${args.from}`, ['/'], { overview: false });
    screenshots = shots.slice(0, 2).map((s) => ({ mediaType: s.mediaType, data: s.data }));
  }
  const est = await api('GET', `/api/apps/${pf.app}/design`).catch(() => null);
  say(`${bold('Designing a look for this app')}${est?.estimate?.look ? dim(` (about ${est.estimate.look} credits)`) : ''}. This takes one to three minutes.`);
  const job = await api('POST', `/api/apps/${pf.app}/design`, { action: 'look', about, files, fresh: !!args.new, current: args.new ? current : null, screenshots, motionInstalled: fs.existsSync(path.join(root, 'design', 'motion.js')) });
  const r = await waitDesignJob(pf.app, job);
  const changed = [...writeFiles(root, r.files), ...agentsNote(root, r.agents, DESIGN_START, DESIGN_END)];
  say(green(`✓ ${r.summary}`));
  say(dim(`Wrote ${changed.join(', ')}. Used ${r.credits} credits.`));
  say(`\nNext: restyle the app with it. Follow ${bold('design/DESIGN.md')} ("Apply it"), then check the screens with ${bold('yeppo inspect <address>')} (free). When it feels finished: ${bold('yeppo review <address>')} (a design critic, uses credits).`);
  return { ok: true, look: r.look, files: changed, credits: r.credits, next: 'Restyle every screen following design/DESIGN.md and design/CRAFT.md; run yeppo inspect with the app’s address after changes (free). Ask the person before yeppo review (uses credits).' };
}

// Screenshots of a page on this computer (the studio can't open localhost): the installed Chrome, Edge, Brave or Chromium.
function findLocalChrome() {
  if (process.env.YEPPO_CHROME && fs.existsSync(process.env.YEPPO_CHROME)) return process.env.YEPPO_CHROME;
  const list = process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', '/Applications/Arc.app/Contents/MacOS/Arc']
    : process.platform === 'win32'
      ? [`${process.env['PROGRAMFILES'] || 'C:\\Program Files'}\\Google\\Chrome\\Application\\chrome.exe`, `${process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'}\\Microsoft\\Edge\\Application\\msedge.exe`, `${process.env.LOCALAPPDATA || ''}\\Google\\Chrome\\Application\\chrome.exe`]
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/snap/bin/chromium'];
  const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  for (const p of list) if (p && isFile(p)) return p;
  for (const n of ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    const w = spawnSync(process.platform === 'win32' ? 'where' : 'which', [n], { encoding: 'utf8' });
    if (w.status === 0 && w.stdout.trim()) return w.stdout.trim().split(/\r?\n/)[0];
  }
  return null;
}

export function isLocalAddress(u) {
  try { const h = new URL(u).hostname.replace(/^\[|\]$/g, ''); return /^(localhost|.*\.localhost|.*\.local|127\.\d+\.\d+\.\d+|0\.0\.0\.0|::1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/i.test(h) || !h.includes('.'); } catch { return true; }
}

/** A browser on this computer, driven over a pipe (no packages needed): send(method, params, sessionId). */
function startChrome(exe, profile) {
  const child = spawn(exe, ['--headless=new', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), '--remote-debugging-pipe', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const waiting = new Map(), listeners = new Set();
  let id = 0, rest = Buffer.alloc(0), gone = null;
  const end = (why) => { gone ||= new Error(why); for (const w of waiting.values()) { clearTimeout(w.timer); w.no(gone); } waiting.clear(); };
  child.on('error', (e) => end(e.message));
  child.on('exit', () => end('the browser closed'));
  child.stdio[3].on('error', () => end('the browser closed'));
  child.stdio[4].on('error', () => {});
  child.stdio[4].on('data', (d) => {
    rest = Buffer.concat([rest, d]);
    for (let i = rest.indexOf(0); i >= 0; i = rest.indexOf(0)) {
      const m = JSON.parse(rest.subarray(0, i).toString('utf8'));
      rest = rest.subarray(i + 1);
      const w = m.id && waiting.get(m.id);
      if (w) { waiting.delete(m.id); clearTimeout(w.timer); if (m.error) w.no(new Error(m.error.message)); else w.yes(m.result); }
      else for (const l of listeners) l(m);
    }
  });
  return {
    send: (method, params = {}, sessionId, ms = 45_000) => new Promise((yes, no) => {
      if (gone) return no(gone);
      const n = ++id;
      waiting.set(n, { yes, no, timer: setTimeout(() => { waiting.delete(n); no(new Error(`the browser did not answer (${method})`)); }, ms) });
      child.stdio[3].write(`${JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    }),
    on: (f) => { listeners.add(f); return () => listeners.delete(f); },
    async stop() {
      if (child.exitCode != null || gone) return;
      const closed = new Promise((r) => child.once('exit', r));
      await Promise.race([this.send('Browser.close').catch(() => {}).then(() => closed), new Promise((r) => setTimeout(r, 4000).unref())]);
      if (child.exitCode == null) child.kill('SIGKILL');
    },
  };
}

/** Opens each page once in this computer's browser, resizes it from wide to narrow, runs Yeppo's page checks and takes screenshots. */
async function lookLocally(base, pages, { checks, shots: wantShots }) {
  const exe = findLocalChrome();
  if (!exe) throw new Fail('No Chrome, Edge or Chromium found on this computer. Install Google Chrome or set YEPPO_CHROME to a browser.');
  try { await fetch(base, { signal: AbortSignal.timeout(8000) }); }
  catch { throw new Fail(`Nothing answers at ${base}. Start the app first (for example npm run dev) and pass the address it prints.`); }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yeppo-look-'));
  const chrome = startChrome(exe, profile);
  const measured = [], shots = [];
  let unread = '';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // A timer left running would keep the command open after its work is done.
  const upTo = (ms, what) => { let t; return Promise.race([what, new Promise((r) => { t = setTimeout(r, ms); })]).finally(() => clearTimeout(t)); };
  try {
    const { targetId: blank } = await chrome.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: reader } = await chrome.send('Target.attachToTarget', { targetId: blank, flatten: true });
    await chrome.send('Runtime.enable', {}, reader);
    await chrome.send('Runtime.addBinding', { name: 'yeppoHand' }, reader);
    for (const p of pages.slice(0, 3)) {
      const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
      const send = (m, a, ms) => chrome.send(m, a, sessionId, ms);
      const run = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || 'a check failed'); return r.result.value; };
      const errors = [], open = new Set();
      let loaded, status = 0, lastNet = Date.now();
      const isLoaded = new Promise((r) => { loaded = r; });
      const off = chrome.on((m) => {
        if (m.sessionId !== sessionId) return;
        if (m.method === 'Page.loadEventFired') loaded();
        else if (m.method === 'Network.requestWillBeSent') { open.add(m.params.requestId); lastNet = Date.now(); }
        else if (m.method === 'Network.loadingFinished' || m.method === 'Network.loadingFailed') { open.delete(m.params.requestId); lastNet = Date.now(); }
        else if (m.method === 'Network.responseReceived' && m.params.type === 'Document' && !status) status = m.params.response.status;
        else if (m.method === 'Runtime.exceptionThrown' && errors.length < 3) errors.push(`script error: ${String(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 160)}`);
        else if (m.method === 'Page.javascriptDialogOpening') chrome.send('Page.handleJavaScriptDialog', { accept: false }, sessionId).catch(() => {});
      });
      const size = (v) => send('Emulation.setDeviceMetricsOverride', { width: v.width, height: v.height, deviceScaleFactor: 1, mobile: false });
      // Every line of text against what is really painted behind it. The script runs in the blank tab and looks at this
      // page only through these two hands.
      const offHand = chrome.on(async (m) => {
        if (m.sessionId !== reader || m.method !== 'Runtime.bindingCalled' || m.params.name !== 'yeppoHand') return;
        const { id, op, args } = JSON.parse(m.params.payload);
        let ok = true, value = null;
        try {
          if (op === 'evaluate') value = (await run(args.expression)) ?? null;
          else if (op === 'screenshot') value = (await send('Page.captureScreenshot', { format: 'png', ...(args.clip ? { captureBeyondViewport: true, clip: { ...args.clip, scale: 1 } } : {}) })).data;
          else throw new Error(`unknown: ${op}`);
        } catch (e) { ok = false; value = String(e.message || e); }
        chrome.send('Runtime.evaluate', { expression: `__yeppoAnswer(${JSON.stringify(id)}, ${ok}, ${JSON.stringify(value)})` }, reader).catch(() => {});
      });
      const readable = async (v) => {
        if (!checks.readPage) return [];
        try {
          const r = await chrome.send('Runtime.evaluate', { expression: `(${checks.readPage})(${JSON.stringify({ width: v.width, height: v.height })})`, awaitPromise: true, returnByValue: true }, reader, 60_000);
          if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'failed');
          return r.result.value || [];
        } finally { await run(checks.restore).catch(() => {}); }
      };
      let width = checks.viewports[0].width;
      try {
        for (const d of ['Page', 'Network', 'Runtime']) await send(`${d}.enable`);
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        await size(checks.viewports[0]);
        const nav = await send('Page.navigate', { url: new URL(p, base).toString() });
        if (nav.errorText) throw new Error(`the page did not open (${nav.errorText})`);
        await upTo(30_000, isLoaded);
        // Quiet for half a second, at most 6 seconds (a dev server's open connection never ends).
        for (const until = Date.now() + 6000; Date.now() < until && (open.size || Date.now() - lastNet < 500);) await sleep(100);
        if (status >= 400) throw new Error(`the page answered ${status}`);
        for (const [n, v] of checks.viewports.entries()) {
          width = v.width;
          await size(v);
          await sleep(v.main ? 400 : 150);
          if (v.main || !n) await run(checks.prepare).catch(() => {});
          if (v.main && wantShots) {
            const height = Math.min(3600, Number(await run('document.documentElement.scrollHeight')) || v.height);
            const snap = async (label, h, quality) => { const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality, captureBeyondViewport: h > v.height, clip: { x: 0, y: 0, width: v.width, height: h, scale: 1 } }); shots.push({ label: `${p} at ${v.width}px, ${label}`, width: v.width, mediaType: 'image/jpeg', data }); };
            await snap('first screen', v.height, 75);
            if (height > v.height * 1.2) await snap(`whole page${height >= 3600 ? ' (cut)' : ''}`, height, 65);
          }
          const raw = await run(`${checks.measure}(${v.width}, ${p === '/'})`);
          measured.push({ page: p, width: v.width, raw, unreadable: await readable(v).catch((e) => { unread = String(e.message || e); return []; }) });
        }
      } catch (e) { errors.push(String(e.message || e).slice(0, 200)); }
      if (errors.length) measured.push({ page: p, width, errors });
      off(); offHand();
      await chrome.send('Target.closeTarget', { targetId }).catch(() => {});
    }
  } finally {
    await chrome.stop();
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the system clears its temp folder */ }
  }
  // At most 8 pictures reach the critic: the first screens of every page come before the overviews.
  shots.sort((a, b) => Number(/whole page/.test(a.label)) - Number(/whole page/.test(b.label)));
  if (unread) warn(yellow(`  The check for unreadable text did not run at every width (${unread.split('\n')[0].slice(0, 120)}). The other checks did.`));
  return { measured, shots };
}

/** The address and pages to look at: the one given, or the live app. */
async function lookTarget(args, pf, command) {
  let url = String(args._[1] || '').trim();
  const pages = String(args.pages || '/').split(',').map((s) => s.trim()).filter(Boolean).map((s) => (s.startsWith('/') ? s : `/${s}`));
  if (!url) {
    if (pf?.app) { const s = await api('GET', `/api/apps/${pf.app}`).catch(() => null); url = s?.url || ''; }
    if (!url) throw new Fail(`Give the address to check: yeppo ${command} http://localhost:5173 (while the app runs), or the live link.`);
    say(dim(`Checking the live app at ${url}. For the version on this computer: yeppo ${command} http://localhost:<port>`));
  }
  if (!/^https?:\/\//.test(url)) url = `http://${url}`;
  return { url, pages };
}

/** Free page checks in this computer's own browser: no AI, no credits. */
async function inspect(args) {
  const root = projectRoot(args);
  const { url, pages } = await lookTarget(args, readJson(projectFile(root)), 'inspect');
  const checks = await api('GET', '/api/design/checks');
  const { measured } = await lookLocally(url, pages, { checks, shots: false });
  const { findings } = await api('POST', '/api/design/checks', { measured });
  const faults = findings.filter((f) => f.level === 'fault'), hints = findings.filter((f) => f.level !== 'fault');
  const show = (f) => say(`- ${bold(`${f.page} at ${f.at}px`)} ${dim(`[${f.kind}]`)} ${f.detail}`);
  if (faults.length) { say(red(`${faults.length} fault${faults.length === 1 ? '' : 's'} to fix`)); faults.forEach(show); }
  else say(green(`✓ No faults found at ${checks.viewports.length} window widths from ${checks.viewports.at(-1).width} to ${checks.viewports[0].width}px.`));
  if (hints.length) { say(yellow(`${hints.length} design rule${hints.length === 1 ? '' : 's'} to look at (your call: a working screen can have a good reason)`)); hints.forEach(show); }
  say(dim('This finds faults, not taste: look at the page yourself too. Free, no credits.'));
  return { ok: true, passed: !faults.length, faults, hints };
}

/** Yeppo's design rules as a file the coding agent reads (free). */
async function writeGuide(root) {
  const r = await api('GET', '/api/design/craft');
  const changed = writeFiles(root, r.files);
  let agents = ''; try { agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'); } catch {}
  // A project with a look already names the file in its design section.
  if (!agents.replace(/<!-- yeppo:craft:start -->[\s\S]*?<!-- yeppo:craft:end -->/, '').includes(r.files[0].path)) changed.push(...agentsNote(root, r.note, CRAFT_START, CRAFT_END));
  return changed;
}

async function guide(args) {
  const changed = await writeGuide(projectRoot(args));
  say(green('✓ Yeppo’s design rules are in design/CRAFT.md.'));
  say(dim(`Wrote ${changed.join(', ') || 'nothing new (already up to date)'}. Your coding agent reads it while you build. Free, no credits.`));
  return { ok: true, files: changed, next: 'Read design/CRAFT.md before building or restyling a page; run yeppo inspect <address> after visible changes.' };
}

async function localShots(base, pages, opts = {}) {
  const exe = findLocalChrome();
  if (!exe) throw new Fail('No Chrome, Edge or Chromium found on this computer for the screenshots. Install Google Chrome, set YEPPO_CHROME to a browser, or pass your own screenshots with --shots a.png,b.png.');
  try { await fetch(base, { signal: AbortSignal.timeout(8000) }); }
  catch { throw new Fail(`Nothing answers at ${base}. Start the app first (for example npm run dev) and pass the address it prints.`); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yeppo-shots-'));
  const shots = [];
  const sizes = [[1280, 800, 'first screen'], [390, 844, 'first screen']];
  try {
    for (const p of pages.slice(0, 3)) {
      const url = new URL(p, base).toString();
      const list = [...sizes, ...(opts.overview !== false && p === pages[0] ? [[1280, 2400, 'longer view (tall window: full-height parts look stretched)'], [390, 2000, 'longer view (tall window)']] : [])];
      for (const [w, h, label] of list) {
        const out = path.join(tmp, `s${shots.length}.jpeg`);
        const res = spawnSync(exe, ['--headless=new', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--force-device-scale-factor=1', `--user-data-dir=${path.join(tmp, 'profile')}`, `--window-size=${w},${h}`, '--virtual-time-budget=8000', `--screenshot=${out}`, url], { timeout: 90_000, stdio: 'ignore' });
        const file = fs.existsSync(out) ? out : fs.existsSync(path.join(process.cwd(), 'screenshot.png')) ? path.join(process.cwd(), 'screenshot.png') : null;
        if (!file) { warn(yellow(`  Couldn’t take a screenshot of ${url} at ${w}px${res.error ? ` (${res.error.message})` : ''}.`)); continue; }
        const data = fs.readFileSync(file);
        if (file !== out) fs.rmSync(file, { force: true });
        shots.push({ label: `${p} at ${w}px, ${label}`, width: w, mediaType: data[0] === 0x89 ? 'image/png' : 'image/jpeg', data: data.toString('base64') });
      }
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  if (!shots.length) throw new Fail('The browser didn’t take any screenshots. Pass your own with --shots a.png,b.png.');
  return shots;
}

async function review(args) {
  const root = projectRoot(args);
  const pf = readJson(projectFile(root));
  let shots, measured, url = String(args._[1] || '').trim(), pages = ['/'];
  if (typeof args.shots === 'string') {
    shots = args.shots.split(',').map((f) => f.trim()).filter(Boolean).map((f, i) => {
      const data = fs.readFileSync(path.resolve(root, f));
      const mediaType = /\.png$/i.test(f) ? 'image/png' : /\.webp$/i.test(f) ? 'image/webp' : 'image/jpeg';
      return { label: `Screenshot ${i + 1} (${path.basename(f)})`, width: 0, mediaType, data: data.toString('base64') };
    });
  }
  if (url || !shots) ({ url, pages } = await lookTarget(args, pf, 'review'));
  const app = pf?.app ? pf : await ensureApp(root, args);
  if (!shots && isLocalAddress(url)) {
    say(dim('Taking screenshots on this computer…'));
    try {
      const got = await lookLocally(url, pages, { checks: await api('GET', '/api/design/checks'), shots: true });
      if (got.shots.length) ({ shots, measured } = got);
    } catch (e) { if (e instanceof Fail) throw e; }
    // A browser that can't be driven still takes plain screenshots.
    shots ||= await localShots(url, pages);
  }
  const look = readJson(path.join(root, 'design', 'look.json'));
  const pkg = readJson(path.join(root, 'package.json'));
  const est = await api('GET', `/api/apps/${app.app}/design`).catch(() => null);
  say(`${bold('Reviewing the design')}${est?.estimate?.review ? dim(` (about ${est.estimate.review} credits)`) : ''}…`);
  const job = await api('POST', `/api/apps/${app.app}/design`, { action: 'review', url: shots ? undefined : url, pages, shots, measured, about: args.about || look?.idea || pkg?.description || '', look });
  const r = await waitDesignJob(app.app, job);
  const report = r.markdown.replace(/^# Design review[^\n]*/, `# Design review${url ? ` of ${url}` : ''}`);
  fs.mkdirSync(path.join(root, '.yeppo'), { recursive: true });
  fs.writeFileSync(path.join(root, '.yeppo', 'design-review.md'), report);
  say(r.review.passed ? green(`✓ ${r.review.verdict}`) : yellow(r.review.verdict));
  const s = r.review.scores;
  say(dim(`Scores (4 = good): made for this app ${s.notGeneric}, no bugs ${s.polish}, follows the look ${s.look}, clear ${s.clarity}, memorable ${s.memorable}${s.refined ? `, calm and precise ${s.refined}` : ''}`));
  for (const [i, x] of r.review.issues.entries()) say(`${i + 1}. ${x.severity === 'must' ? red('must') : x.severity === 'should' ? yellow('should') : dim('could')} ${bold(x.where)}: ${x.problem}\n   ${dim(`Fix: ${x.fix}`)}`);
  say(dim(`\nThe full review is in .yeppo/design-review.md. Used ${r.credits} credits.`));
  return { ok: true, passed: r.review.passed, review: r.review, file: '.yeppo/design-review.md', credits: r.credits };
}

async function motion(args) {
  const root = projectRoot(args);
  const look = readJson(path.join(root, 'design', 'look.json'));
  const q = new URLSearchParams({ framework: frameworkHint(root), ...(look?.motion?.idea ? { signature: look.motion.idea } : {}) });
  const r = await api('GET', `/api/design/motion?${q}`);
  const changed = writeFiles(root, r.files);
  const dm = path.join(root, 'design', 'DESIGN.md');
  let md = null; try { md = fs.readFileSync(dm, 'utf8'); } catch {}
  if (md != null) {
    const i = md.indexOf('\n## Motion');
    const next = `${(i >= 0 ? md.slice(0, i) : md).replace(/\s*$/, '')}\n\n${r.guide}`;
    if (next !== md) { fs.writeFileSync(dm, next); changed.push('design/DESIGN.md'); }
  } else {
    changed.push(...writeFiles(root, [{ path: 'design/MOTION.md', content: `# Motion\n\n${r.guide.replace(/^## Motion\s*/, '')}` }]));
    changed.push(...agentsNote(root, `${MOTION_START}\n## Motion (Yeppo)\n\nThe motion toolkit is in design/ (\`design/MOTION.md\` says how to use it). Use its \`data-motion\` pieces instead of writing your own animations; keep motion for the few places that carry the app's character.\n${MOTION_END}`, MOTION_START, MOTION_END));
  }
  say(green('✓ Added the motion toolkit: design/motion.js and design/motion.css.'));
  say(dim(`Wrote ${changed.join(', ') || 'nothing new (already up to date)'}. How to use it: ${md != null ? 'design/DESIGN.md' : 'design/MOTION.md'} (Motion). Free, no credits.`));
  return { ok: true, files: changed };
}

const HELP = `${bold('yeppo')} ${VERSION}: put the project in this folder online.

  ${bold('yeppo deploy')}            look at the project, build it, upload it, print the address
  yeppo deploy --test     put it on a private test copy first (own link, own database)
  yeppo test              the private test link and which version is on it
  yeppo promote           put the version from the test copy live
  yeppo costs             this month’s credits, usage and the monthly limit
  yeppo login             sign in (opens your browser)   --url <studio address>, --code <one-time code>
  yeppo status            is it live, which versions, what’s missing
  yeppo logs              what the app’s server printed recently
  yeppo open              open the live app in the browser
  yeppo env [set K=V | unset K]   the app’s settings (API keys etc.)
  yeppo rollback [version]        go back to the previous (or a given) version   --with-data: the data too
  yeppo backups           saved copies of the app’s data (made daily and before every version)
  yeppo backup            save a copy of the data now
  yeppo restore <id> --yes        put a backup of the data back (today’s data is saved first)
  yeppo check             safety check: leaked keys, files anyone can download, open databases
  yeppo domain [add example.com]  connect your own domain (step-by-step records)
  yeppo domain search <name>      free addresses with their yearly price
  yeppo domain buy <address>      buy one (shows the price, asks first, you pay in the browser)
  yeppo domain --wait             wait until the new address shows your app
  yeppo inbox [show|done|spam|delete <id>]   messages sent through the app's forms
  yeppo stats [--days 7|30|90]    visitors, top pages, where they came from
  yeppo google [status]   get the app on Google (no Google account needed), what to fix, which searches find it
  yeppo google access <email> | off   also show it in your own Search Console (own domain) | stop
  yeppo first-users       get the first people using the app: a guide for your coding agent, and where you stand
  yeppo first-users start --who "…" --problem "…" | add "football parents" --kind known|strangers|post
  yeppo first-users sent <tag> --asked 5 | result <tag> --tried 3 --again 1 --note "…" | remove <tag>
  yeppo newsletter [subscribers|write|draft|test|send|add|import|remove|sender]   newsletter sign-ups and sending
  yeppo github            keep the code on GitHub, deploy every push
  yeppo add <block>       ready-made parts: sign-in, payments, uploads, email (writes yeppo.js)
  yeppo blocks            which are on, and how much they are used
  yeppo users [remove <email>]    people who signed in to the app
  yeppo payments [add "Pro plan" 9.50 CHF --monthly | remove <id>]   products and payments
  yeppo schedule add <job> "every 15 minutes"    run a job on a schedule (remove <job>)
  yeppo jobs [pace <job> --rate 20 | retry | path /api/jobs]   background jobs: runs, failures, pace
  yeppo cache [clear]     how full the app's cache is
  yeppo scale [--max 3]   more machines when traffic spikes (they sleep when it's quiet)
  yeppo guide             Yeppo’s design rules as a file for your coding agent (design/CRAFT.md), free
  yeppo inspect <address> free checks of the running app at every window width, on this computer   --pages /,/settings
  yeppo design "what the app is and who uses it"   Yeppo designs a look for the app (design/, AGENTS.md)   --new: a different one, --from <address>: start from how it looks now
  yeppo review <address>  a design critic looks at the running app and lists what to fix (uses credits: for milestones)   --pages /,/settings  --shots a.png
  yeppo motion            add the motion toolkit (design/motion.js + motion.css)
  yeppo init              link this folder and write AGENTS.md, without deploying
  yeppo logout

Options: --json (machine-readable), --test / --live, --no-env (don’t copy .env), --no-github, --force-github, --ci
When something fails, .yeppo/last-error.md explains it and has a prompt for your coding agent.`;

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  JSON_OUT = !!args.json;
  const cmd = args._[0] || (args.help || args.h ? 'help' : 'deploy');
  try {
    let result;
    if (cmd !== 'login') await ensureSignedIn(cmd, args);
    switch (cmd) {
      case 'login': result = await login(args); break;
      case 'logout': { const s = readJson(CREDS, {}) || {}; writeJson(CREDS, { url: s.url }, 0o600); say('Signed out.'); result = { ok: true }; break; }
      case 'whoami': result = await api('GET', '/api/cli/whoami'); say(`${result.user.name} (${result.user.email})${result.github ? `, GitHub ${result.github.login}` : ''}`); break;
      case 'deploy': case 'up': result = await deploy(args); break;
      case 'status': result = await status(args); break;
      case 'logs': result = await logs(args); break;
      case 'env': result = await env(args); break;
      case 'rollback': result = await rollback(args); break;
      case 'test': result = await test(args); break;
      case 'promote': case 'golive': result = await promote(args); break;
      case 'costs': case 'usage': result = await costs(args); break;
      case 'backups': result = await backups(args); break;
      case 'backup': result = await backupNow(args); break;
      case 'restore': result = await restore(args); break;
      case 'check': case 'safety': result = await check(args); break;
      case 'domain': case 'domains': result = await domain(args); break;
      case 'github': result = await github(args); break;
      case 'inbox': case 'messages': result = await inbox(args); break;
      case 'stats': result = await stats(args); break;
      case 'google': case 'seo': result = await google(args); break;
      case 'first-users': case 'firstusers': result = await firstUsers(args); break;
      case 'newsletter': case 'news': result = await newsletter(args); break;
      case 'init': result = await init(args); break;
      case 'add': result = await addBlocks(args); break;
      case 'blocks': result = await blocks(args); break;
      case 'users': result = await blockUsers(args); break;
      case 'payments': result = await blockPayments(args); break;
      case 'schedule': case 'schedules': case 'cron': result = await blockSchedule(args); break;
      case 'jobs': case 'queue': result = await blockJobs(args); break;
      case 'cache': result = await blockCache(args); break;
      case 'scale': result = await scale(args); break;
      case 'design': case 'look': result = await design(args); break;
      case 'guide': case 'craft': result = await guide(args); break;
      case 'inspect': result = await inspect(args); break;
      case 'review': result = await review(args); break;
      case 'motion': result = await motion(args); break;
      case 'open': { const s = await status({ ...args, json: true }); if (s.url) openBrowser(s.url); result = { url: s.url }; break; }
      case 'version': case '--version': say(VERSION); result = { version: VERSION }; break;
      case 'help': default: say(HELP); result = { help: true }; if (cmd !== 'help') process.exitCode = 1;
    }
    if (JSON_OUT) console.log(JSON.stringify(result, null, 2));
  } catch (e) {
    if (JSON_OUT) console.log(JSON.stringify({ ok: false, error: e.message, explanation: e.explanation, signIn: e.code === 'signin', planUrl: e.planUrl, needs: e.code && e.code !== 'signin' ? e.code : undefined, missing: e.missing, yearly: e.yearly, price: e.price, count: e.count }, null, 2));
    else if (!e.reported) warn(red(`✗ ${e.message}`));
    process.exitCode = 1;
  }
}

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const invoked = process.argv[1] && real(process.argv[1]) === real(new URL(import.meta.url).pathname);
if (invoked) main();
