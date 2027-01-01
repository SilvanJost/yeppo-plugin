# Yeppo

Put a website or web app you build with Claude online. Yeppo provides the hosting, a database, settings, a free web address or your own domain, and explains in plain words what to fix when something fails.

## Use it

Say "put this online with Yeppo". The first time, a Yeppo page opens in your browser: sign in or make an account, and press Allow. Your first app is online free for some days, without a card; after that you choose a plan on getyeppo.com.

- **In a chat or in Cowork:** connect Yeppo on the plugin's Connectors tab. Claude sends the files of your app and gives you the link.
- **In Claude Code:** Claude runs the `yeppo` command that is part of this plugin, in your project folder. It needs Node.js 18 or newer.

Other things to ask: "show me why my app has an error", "go back to the version before", "connect my domain example.com", "get my app on Google".

## What it runs, reads and sends

The skill `deploy` tells Claude how to work with Yeppo. There are no hooks and nothing runs by itself.

The command is one readable file, `skills/deploy/scripts/yeppo.mjs`. When you ask to put a project online, it:

- installs the project's packages and runs its own build script on your computer
- sends the project to your Yeppo account at getyeppo.com: the finished files, or for apps with a server the code. Files called `.env`, private keys, `.git` and `node_modules` are left out
- copies settings that your code reads (API keys, for example) from the project's `.env` file to your app's settings on Yeppo, because the app needs them to run. `--no-env` turns this off. It never reads settings of other projects
- writes `AGENTS.md`, `CLAUDE.md`, `yeppo.json` and entries in `.gitignore` in the project, and a report in `.yeppo/last-error.md` when something fails
- keeps your Yeppo sign-in in the folder `.yeppo` in your home folder, readable only by you
- saves the code in a private repository on your GitHub account, only if you connected GitHub to Yeppo

Buying a domain, sending a newsletter, putting back an old backup and using design credits need your yes first. Payments happen on getyeppo.com in your browser.

## Data

Everything goes to getyeppo.com, the service behind this plugin, and to nobody else from here. What Yeppo stores and for how long is in the [privacy policy](https://getyeppo.com/privacy); the rules are in the [terms](https://getyeppo.com/terms). Help: hello@getyeppo.com
