# nsslack

<img width="3836" height="2078" alt="20270101194147@2x" src="https://github.com/user-attachments/assets/cad856bc-5176-40cf-a291-4583bebdecfc" />


fetches whatever the hell you're playing on your switch 1/2 and sets it as your slack status (works on the hack club slack only because yeah)

## how it works

you add a bot as a friend on your switch. every minute it checks what its friends are playing and updates their slack status. if you already had a status, it puts it back when you stop playing

it also keeps a history of what you played and when. only you can see it unless you share it, and it's deleted when you disconnect

you can move to another slack account from "my switch" and keep everything

if you share what you're playing or your history, you get a profile with your most played games. only people signed in can see it, unless you make it public

## api

make a key on the api page (in the menu under your name), then use it to read everything nsslack has about you, except your slack token. it's read only

```sh
curl -H "Authorization: Bearer YOUR_KEY" https://your-nsslack-site/api/me
```

- `/api/me`: your account, status, profile and game settings
- `/api/me/history`: your play times and every session, including hidden games

you can make up to 60 requests a minute
