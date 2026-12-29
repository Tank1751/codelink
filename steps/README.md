# Stepoff

Step challenges for a small group of friends. No accounts: an invite link gets you in, and a personal link gets you back in.

- `server/` one Cloudflare Worker. The whole group lives in one SQLite Durable Object (`group.js`); the rules for challenges, streaks and reading step data are in `logic.js`.
- `web/` the pages, plain JavaScript without a build step. The Worker serves them.
- `android/` a small app that shows the pages and sends step totals from Health Connect. Built file: `web/stepoff.apk`.
- iPhones send steps with an Apple Shortcut; the app shows how to set it up.

## Run and test

    npm install
    npm start     # http://localhost:8787
    npm test

## Put it online (free Cloudflare account)

In the Cloudflare dashboard: Workers & Pages, Create, import this GitHub repository. Name it `stepoff`, set the root directory to `steps`, leave the build command empty and keep the deploy command `npx wrangler deploy`. Every push to the chosen branch then updates the app.

Open the address it gives you **first**, before sharing it: whoever opens a new server first starts the group.

## How steps count

- Days are calendar days on each person's phone. The group's own time zone (from whoever started it) decides when challenges start and end.
- Late steps count until noon after the last day. Then the result is fixed.
- If a day has both synced and typed steps, the higher number counts. Typed ones show a pencil.
- People who hide their steps are asked before they are part of a challenge.
