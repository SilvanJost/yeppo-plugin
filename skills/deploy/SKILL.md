---
name: deploy
description: Put the current project online with Yeppo (hosting, database, settings, domain, GitHub) and fix deploy failures; also design the app's look and review how it looks, buy a domain, receive contact-form messages, see visitor numbers, get the app on Google and find its first users. Also takes an idea all the way to a finished product (app, own domain, Google) in one go. Use when the user wants to deploy, publish, launch, go live, share a link to the app, put it online, make the app look better or less generic, redesign it, check its design, add animations, connect or buy a domain, add a contact form, read form messages, see visitors, show up on Google or in search (SEO, Search Console, sitemap), get users, promote or market the app, or when a Yeppo deploy failed.
---

# Deploying with Yeppo

Yeppo puts the project in the current folder online with one command. The person you work with may not be a developer: do the technical steps yourself and explain results in plain words (what's live, what's missing, what they need to click). Never ask them to edit DNS, servers or config files by hand when a yeppo command does it.

**Few questions.** Don't ask "shall I put it online?" when the person already said so. Ask first only before something costs money or uses credits, and before you replace or delete something they didn't ask you to change. Collect questions into one message.

## Run the command

Run it as `node "${CLAUDE_SKILL_DIR}/scripts/yeppo.mjs" <command>`. It is written as `yeppo` below and needs Node.js 18 or newer.

If Node.js is missing, install the current LTS version first (on a Mac with Homebrew `brew install node`, otherwise the installer from nodejs.org) and tell the person if it needs their password.

Add `--json` when you need to read the result.

**No terminal, or it can't reach getyeppo.com** (a chat on claude.ai, for example)? Then use Yeppo's own tools instead: `create_app` for a new app, `deploy_app` for a change, `app_status` and `app_logs` when something is wrong. If they are missing, ask the person to connect Yeppo in Claude's connector settings. With a working terminal use the command, not both.

## Steps

1. **Signed in?** Run `yeppo whoami --json`. If it says to sign in, run `yeppo login` with a long timeout (up to 10 minutes): it opens the browser and waits until the person presses "Allow". Tell them a browser tab opened and that they should check the code and press Allow (someone new makes their account right there, with Google, GitHub or email). For a test studio, pass `--url <address>` once.
2. **Deploy:** run `yeppo deploy --json` from the project root, with a timeout of at least 10 minutes (it installs, builds, uploads and starts the server). It also writes AGENTS.md (deploy rules for coding agents), CLAUDE.md (`@AGENTS.md`), yeppo.json (which app this folder is) and the .gitignore entries. Keep those files.
3. **Live:** give the person the address from `url`. If `missingSettings` isn't empty, explain each in one line (what it's for) and ask them for the values, then `yeppo env set KEY=value` and deploy again. Never print secret values back.
   A person's first app is online free for some days (no card; `freeUntil` in the result says until when: tell them the date once). When the command stops with `needs: "plan"`, nothing is wrong with the code: give the person the link and say in one sentence what to do there (type the code we email them, or choose hosting), then run the same command again. Own domains, test copies, more machines, Google and newsletters need a plan.
4. **Failed:** read `.yeppo/last-error.md`. It explains the problem in plain words and has a fix prompt with the log. Fix the real cause in the code (don't silence errors, skip type checks or delete features), then deploy again. If the same error comes back twice, stop and tell the person what you found.

5. **Try it privately first** (bigger or risky changes, or when the person wants to see it before visitors do): `yeppo deploy --test --json` puts it on a private test copy with its own link and its own database; the live app stays as it is. Give the person the link. When they are happy, `yeppo promote` puts that exact version live. If `target` in the result is `test` without `--test`, the person chose "test copy first" on Yeppo: then `yeppo promote` is how changes go live.

6. **Live app misbehaves:** run `yeppo logs` yourself (it writes `.yeppo/last-error.md` when it recognises the problem), fix the cause and deploy again. Never ask the person to read logs. `yeppo rollback` undoes a broken version at once.

## Test it yourself, then hand over

After building something new or changing how something works, test it before you say it's done. Testing is your job, not the person's.

- **Go through the main path from start to end** in a browser if you have one, otherwise with requests, and play every role in it: the owner, and also their client, guest or second user. Include what happens afterwards (a change request, a second version, a download, a cancellation). Fix what breaks and go through it again.
- **Use test data and clean it up.** Test on this computer or on the test copy, and on the live app only what is harmless there. Use made-up names and practice payments; never write to real people, spend money or switch off sign-in to get through a test.
- **Leave the person only what you can't do:** signing in with their own account, a code sent to their email, paying, a key only they can get, a decision. Three short steps at most, each one action with its link. If more is left, give only the first three that matter now. Nothing left for them? Say so and give the link.
- **Say honestly what you couldn't test**, in one sentence. Don't turn it into a test plan for them. You may ask for their opinion (would they send this to a customer?), but nothing should depend on it.

## From an idea to a finished product

When the person wants the whole thing (an app that is built, online, on its own domain and on Google), do it in this order. They only answer a few questions, sign in and pay; everything else is yours.

1. **Ask once, at the start, in one message** (skip what they already said): what the app does and for whom; which name or address they'd like; whether everyone may find it on Google. If they want an own domain, also the owner's details that registries require: full name, email, phone with country code, street and number, postcode, town, country. Offer sign-in, payments or a contact form only if the app needs them, and use the building blocks for those.
2. **Build it.** Read Yeppo's design rules (`yeppo guide`, after the project exists), build a small version that does its one job well on a phone, and try it on this computer. For Google: a title and description on every public page, `/robots.txt` and `/sitemap.xml`. Take the address from `process.env.YEPPO_APP_URL` on every request (sitemap, canonical, share links), so it follows the domain by itself. Pages that belong to one person or group (a private list, an account) get `noindex` and stay out of the sitemap.
3. **Deploy** (steps above). If hosting has to be chosen, give the person the link, wait for their "done", deploy again. Check the live app yourself ("Test it yourself" above), and run `yeppo inspect <address>`.
   If the result has `freeUntil`, the app runs on its free days, and an own domain and Google need hosting first. Show the person the live app, then give them `https://getyeppo.com/billing/app/<app id from yeppo.json>` once and say what it is for; the payment page shows what is due when. Wait for their "done" before steps 4 and 5. If they don't want hosting yet, stop here and say what is left. No `freeUntil`: go straight on.
4. **Domain.** `yeppo domain search <name> --json`, suggest the best two or three that are available with their yearly price, wait for a clear yes to one address and its price, then `yeppo domain buy <address> --yes --price <yearly> --holder ... --json`. Give the person `payUrl`. Then run `yeppo domain --wait --json` in the background (some minutes, up to about an hour) and carry on with step 5 on the free address meanwhile. Don't open the new address before it reports `live: true`.
5. **Google** (only if they said yes): `yeppo google --json`, fix every `todo`, deploy, repeat until no `must` is left. When the domain is live, run `yeppo google --json` once more: Google then gets the own domain. If it says waiting, Yeppo keeps trying by itself.
6. **Finish** with one short message: the address, what works, what it costs per month and year, and what is left for them (three short steps at most): confirm the email about their address within 14 days (it comes from the domain registry's side, not from Yeppo), and that Google takes days to weeks to show the app.

If something fails twice in the same way, say in plain words what doesn't work and what you'd do next. Never report a step as done that you haven't checked.

## Rules the project must follow (Yeppo checks these)

- Settings and secrets come from environment variables, never hard-coded and never committed (`.env` stays out of git). Yeppo makes `DATABASE_URL`, auth/session secrets, the app's own address (`APP_URL`, `NEXTAUTH_URL`, `ORIGIN` ...), `YEPPO_DATA_DIR` and `PORT` itself.
- Servers listen on `process.env.PORT` and host `0.0.0.0`, on Node.js 22.
- Databases: Postgres via `DATABASE_URL` is created automatically. SQLite files live at the `DATABASE_URL` path or under `YEPPO_DATA_DIR`, never in the project folder. With Prisma, commit migrations.
- Uploaded files go under `process.env.YEPPO_DATA_DIR`.
- Runs: Next.js, Astro, SvelteKit, Nuxt, Remix / React Router, Vite apps, Express / Fastify / Hono / Koa, plain HTML. Not supported yet: Python, MongoDB, MySQL. If the project needs one of these, say so before changing anything big. Scheduled and background jobs are supported: see the building blocks below.
- The app has its own MCP address (so Claude or ChatGPT can use it): never explain by hand how to add it. Give the person (and show in the app, as an "Add to Claude" button) this link, with the name and the full address percent-encoded: `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=NAME&connectorUrl=ENCODED_URL`. Claude opens with both filled in; they confirm, press Connect and sign in. ChatGPT has no such link: there it is chatgpt.com/plugins, +, Add custom MCP server, and paste the address.

## Ready-made building blocks

Use these instead of wiring up other services. `yeppo add <block>` turns one on: it writes `yeppo.js` into the project (its top comment shows every call) and the app's key into `.env`. `yeppo blocks` shows what's on.

- `sign-in`: sign-in for the app's users with email + code (`signIn()`, `getUser(request)` on the server). `yeppo users` lists sign-ups.
- `payments`: the owner's own Stripe (practice payments until their key is set). Products: `yeppo payments add "Pro plan" 9.50 CHF --monthly`; `payments.checkout('pro-plan')`. `yeppo payments` lists payments.
- `uploads`: file uploads (`files.upload(file)`).
- `email`: sending email from the server (`email.send({...})`).
- `jobs`: scheduled and background jobs with retries. Schedules: `yeppo schedule add fetch-data "every 15 minutes"`; jobs arrive at one route (`/yeppo/jobs`) handled with `jobs.handler({...})`. `yeppo jobs pace <job name> --rate 20` slows jobs down for outside APIs' rate limits.
- `cache`: a small shared cache.

Never send `YEPPO_APP_KEY` to the browser; check users and payments on the server for anything that must stay private.

Busy apps: `yeppo scale --max 3` lets up to 3 machines run when traffic spikes (they sleep when it's quiet; the owner's monthly limit still applies). Needs Postgres (not SQLite) and uploads through `yeppo add uploads`.

## Other commands

- `yeppo status`, `yeppo logs` (server output), `yeppo open`
- `yeppo rollback` goes back to the previous version instantly
- Safety net: `yeppo check` runs the safety check on the live app and prints fix prompts (fix findings properly, never by hiding the check). `yeppo backups` lists data backups, `yeppo backup` makes one. `yeppo rollback --with-data` and `yeppo restore <id> --yes` replace data saved since then: only after the person said yes in plain words.
- `yeppo test` shows the private test link; `yeppo costs` shows this month's usage and the monthly limit. If a deploy says the app is paused at its limit, tell the person to raise it on the app's page on Yeppo (Costs).
- `yeppo domain add example.com` prints the exact records for the person's domain provider; `yeppo domain` checks progress. Email (MX) records are never touched.
- `yeppo domain search name` lists free addresses with their yearly price. Buying costs money every year: tell the person the exact address and price and wait for a clear yes, then `yeppo domain buy example.com --yes --price <yearly number from the search>`. Ask for owner details it says are missing (`--holder --email --phone --street --postcode --city --country`). The person pays in the browser; the address is registered in their name and connected by itself. `yeppo domain --wait` waits until it is live.
- Forms: point a contact (or any) form at `https://getyeppo.com/api/forms/<app id from yeppo.json>` instead of building a backend; add a hidden `formName` and an empty hidden `_hp` field. `yeppo inbox` lists messages, `yeppo inbox show <id>` reads one, `yeppo inbox done <id>` files it. Each one is also emailed to the owner.
- Newsletter: sign-up forms post `email` to `https://getyeppo.com/api/newsletter/<app id>/subscribe` (empty hidden `_website` field; Yeppo handles double opt-in and unsubscribe). `yeppo newsletter write "topic"` drafts one, `yeppo newsletter test <id>` sends a test. Sending can't be undone: show the person the text and the number of recipients, wait for a yes, then `yeppo newsletter send <id> --yes --count <number>`.
- `yeppo stats` (`--days 7|30|90`): visitors, top pages, where they came from, without cookies.
- `yeppo google --json` gets a live, public app on Google (Search Console, free, no Google account needed, free address or own domain). Fix everything in `todo` in the code (sitemap, noindex, titles), deploy, run it again until no `must` is left; later deploys are passed on by themselves. Ask first for internal or private apps. `yeppo google status` shows whether Google has it and which searches find it. Google decides when pages show up (days to weeks): never promise a date or position. `yeppo google access their@gmail.com` also shows it in the person's own Search Console (own domain only).
- `yeppo first-users --json` helps the person find the app's first users (free). The answer has a `guide` for you, where they stand and one `next` step. Offer it once when a public app is live and works, not for private or internal tools. `start --who "..." --problem "..."`, `add "football parents" --kind known|strangers|post` (gives a link to share), `sent <tag> --asked 5`, `result <tag> --tried 3 --again 1 --note "..."`. You draft, the person writes to people and posts themselves. Save groups, never names or addresses. Never promise users.
- `yeppo github` connects GitHub: the next deploy makes a private repository with the code, and every push deploys by itself.
- Design help while you and the person build (free, nothing is sent to an AI):
  - `yeppo guide` writes Yeppo's design rules to `design/CRAFT.md`. Read them before you build or restyle a page.
  - `yeppo inspect <address> --json` checks the running app in this computer's own browser at every window width from phone to big screen: cut-off, overlapping or unreadable text, sideways scrolling, broken images, script errors (`faults`: fix them), and design rules (`hints`: your judgement). A localhost address works; `--pages /,/settings` for more screens. Run it after visible changes.
- Design with AI (uses the person's Yeppo credits; say so once before the first run):
  - `yeppo design "what the app does and who uses it" --json` makes a look for this app (colours for light and dark, fonts, shapes, a signature idea, components) in `design/` (theme.css, DESIGN.md, look.json; tailwind.css / shadcn.css when the project uses them) and a Design section in AGENTS.md. Then restyle every screen following design/DESIGN.md ("Apply it") and design/CRAFT.md: use the `--y-*` variables and `.y-*` classes, remove the old colours and fonts. `--new` makes a different look (ask first, it replaces the current one).
  - `yeppo review <address> --json` is a design critic for milestones: ask the person before each run, once or twice per project is enough. It looks at the running app at 1280 and 390 px plus the findings of `yeppo inspect` (a localhost address works: it uses the browser on this computer; `--pages /,/settings` for more screens, `--shots a.png,b.png` for your own screenshots) and returns scores and a fix list, also in `.yeppo/design-review.md`. Fix "must" and "should" items and check with `yeppo inspect`; don't loop on review.
  - `yeppo motion` adds the motion toolkit (design/motion.js + motion.css, `data-motion` attributes). Free.
