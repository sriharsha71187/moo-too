# Moo Too

A room-based party game for 3 to 20 people, each on their own phone. Everyone answers the same question. Match the biggest herd and you win a cow. Be the only odd one out and you're stuck with the pink cow.

**Play:** https://sriharsha71187.github.io/moo-too/

One person starts a room and sends the link, the QR code or the five-letter code. There is no sign-up.

## Rules

- Everyone in the biggest herd wins a cow. A tie for biggest pays nobody.
- The only player with an unmatched answer takes the pink cow. If two or more are unmatched, it stays where it is.
- First to the target (5, 8 or 10) without the pink cow wins. If players are level at the top, play on.
- Small differences such as "Dogs" and "the dog" are matched automatically. The host can join answers that mean the same thing.

## How it works

It is a static site with no build step and no server of its own.

- Phones talk through two free public MQTT relays (`broker.emqx.io` and `broker.hivemq.com`), used together so either can fail. Messages are encrypted with a key made from the room code. Anyone who has the code can read the room, so don't type anything private.
- The host's phone keeps score. If it drops off, any player can take over with scores and answers intact.
- `js/logic.js` holds the rules, `js/net.js` the connection, `js/app.js` the screens and `js/questions.js` the questions (one per line).

## Run and test

```sh
npx serve .     # any static file server works
npm test        # checks the game rules
```

`vendor/` holds MQTT.js and qrcode-generator (both MIT). `fonts/` holds Gabarito and Manrope (both OFL).

Moo Too is an independent game with its own questions and art. It is not connected with Herd Mentality or Big Potato Games.
