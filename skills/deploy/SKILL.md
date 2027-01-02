---
name: deploy
description: Put a website or web app online with Yeppo, update it, or find out why it doesn't work. Use when the person asks to put something online with Yeppo, deploy or publish a project there, get a link to share, repair or undo a version of an app on Yeppo, connect their own domain to it, get it on Google, find its first users, or improve how it looks.
---

# Put it online with Yeppo

The person may not be a developer. Do the technical steps yourself and explain results in plain words: what is live, what is missing, what they need to click.

Everything goes through the Yeppo connector's tools. If they are missing or ask for a sign-in, the person connects Yeppo first: on the plugin's Connectors tab, or with `/mcp` in Claude Code.

## A new app

1. **Look at the project.** Four kinds work:
   - Plain files: an `index.html` with its CSS and JavaScript.
   - A Node.js server in plain JavaScript that starts without a build: a `package.json` with a start script. It listens on host `0.0.0.0` and on the port that the environment gives it.
   - A Python web app (FastAPI, Flask, Django, Streamlit, Gradio): the .py files and a `requirements.txt`. Yeppo works out how to start it. SQLite files and uploads go in the folder from `YEPPO_DATA_DIR`. Very large packages such as PyTorch don't fit. Keep an existing Python app in Python.
   - A project that needs a build step, such as Next.js, Vite or TypeScript: send its source as it is, without installed packages or build output. Yeppo builds it, which takes a minute or two. Don't rewrite a working project to avoid this.
2. **Check what it needs.** Yeppo makes a Postgres database when the app uses one. MySQL and MongoDB are not available: say so before you change anything big. Data and uploaded files never go next to the code, because an update replaces that folder.
3. **Send it.** Call `create_app` once with every file the app needs, and share the link it returns. Leave out installed packages, the git history, files that hold secrets, and build output that the project makes again.

## A change

Find the app with `list_apps`. If the code isn't in this project, read it with `get_app_files`. Then call `deploy_app` with only the files that changed, and put all changes into one call. It replaces the live version, so do it when the person asked for the change to go online. `undo_deploy` brings an earlier version back.

## When something fails

Read the explanation and the `fixPrompt` in the answer, or use `app_status` and `app_logs`. Fix the real cause in the code and send it again. Don't hide errors or remove features. If the same error comes back twice, stop and tell the person what you found.

## Secret keys

Keys never go into code or into a reply. `app_settings` lists what the app still needs. Say what each one is for, and let the person enter it on the app's page on Yeppo.

## Before you say it's done

Check `app_status`, open the app if you have a browser, and go through its main path in every role (the owner, and also a guest or customer) with made-up data. Leave the person only what you can't do, in three short steps at most. Say in one sentence what you couldn't test.

## More it can do

- **Own domain:** `connect_domain` gives the records to add at the domain provider, `check_domain` looks whether they work.
- **Google:** for public apps, `get_on_google` lists what to fix in the code. Google decides when pages show up, so never promise a date or a position.
- **First users:** `first_users` shows tips and where the person stands. They write to people themselves.
- **Online shop:** Yeppo has no ready-made shop yet, so say so. A small one can be built as an app with the person's own Stripe account: Stripe's hosted checkout page, prices and stock checked on the server, and orders marked as paid only by Stripe's signed webhook. The person is the seller and decides on tax, shipping and returns.
- **Design:** `design_craft` and `motion_kit` are free. `design_look` and `review_design` use the person's Yeppo credits, so ask before each one.

When Yeppo asks to confirm an email address or to choose hosting, give the person the link and say what to do there. Buying a domain, changing a plan and paying happen on getyeppo.com.
