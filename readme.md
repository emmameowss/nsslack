# nsslack

fetches whatever the hell you're playing on your switch 1/2 and sets it as your slack status (works on the hack club slack only because yeah)

## how it works

you add a bot as a friend on your switch. every minute it checks what its friends are playing and updates their slack status. it won't touch a status you set yourself

## try the site

fake slack and nintendo, no setup needed

```
npm install
npm run preview
```

## run it for real

needs node 24+

1. make a slack app at https://api.slack.com/apps
   - redirect url: `https://your-site/slack/callback`
   - user token scopes: `users.profile:read` and `users.profile:write`
   - leave token rotation off
2. make a spare nintendo account for the bot, with a friend code
3. make a public client at https://nxapi-auth.fancy.org.uk/oauth/clients with the scope `ca:gf ca:er ca:dr`
4. copy `.env.example` to `.env` and fill it in
5. `npm install && npm run build`
6. `npm run bot:login` and sign in as the bot
7. `npm start`

run one copy only. there's a dockerfile too, it needs a disk that sticks around at `/data`

## when things go wrong

- **someone took the wrong switch account:** `npm run release -- <slack user id>`
- **the bot got signed out:** `npm run bot:login`, then restart
- **nintendo changed something:** restart first, then look for a newer `nxapi`
- **the database broke:** stop it, delete any `-wal` and `-shm` files, and copy one over from the `backups` folder. they're on the same disk, so back that up too
- **don't lose `ENCRYPTION_KEY`:** everyone has to sign in again without it

in docker, use `node dist/scripts/bot-login.js` and `node dist/scripts/release.js` instead

## heads up

- this uses an unofficial nintendo api through [nxapi](https://github.com/samuelthomas2774/nxapi). it can break whenever, and nintendo could ban the bot
- nxapi sends the bot's nintendo token to a third party server to sign in. nobody else's nintendo login is involved
- one bot can have 300 friends

agpl-3.0, see [LICENSE](LICENSE)
