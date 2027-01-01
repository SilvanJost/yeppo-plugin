# Yeppo

Put a website or web app you build with Claude online. Yeppo provides the hosting, a database, settings, a free web address or your own domain, and explains in plain words what to fix when something fails.

## Use it

1. Install the plugin and connect Yeppo: on the plugin's Connectors tab, or with `/mcp` in Claude Code. Sign in or make an account, and press Allow.
2. Say "put this online with Yeppo". Claude sends the files of your app and gives you the link.

Your first app is online free for some days, without a card. After that you choose a plan on getyeppo.com.

Other things to ask: "show me why my app has an error", "go back to the version before", "connect my domain example.com", "get my app on Google", "review how my app looks".

## What works

Websites, and web apps with a Node.js server and a Postgres database. Projects that need a build step (Next.js or Vite, for example) are built in your own GitHub account, after you connect GitHub on getyeppo.com. MySQL and MongoDB are not available.

## What is in it

- One skill, `deploy`: instructions that tell Claude how to work with Yeppo.
- The Yeppo connector at `https://getyeppo.com/mcp`, the same one as in Claude's connector directory.

There are no scripts, programs or hooks, and nothing is installed on your computer.

## What is sent

When you ask for it, Claude sends the code of your app and the settings you give it to your Yeppo account. The skill tells Claude to leave out secrets, installed packages and the git history. Buying a domain, changing your plan and paying are not possible from here: that happens on getyeppo.com in your browser. Design looks and design reviews use your Yeppo credits.

Everything goes to getyeppo.com, the service behind this plugin. What Yeppo stores and for how long is in the [privacy policy](https://getyeppo.com/privacy); the rules are in the [terms](https://getyeppo.com/terms). Help: hello@getyeppo.com
