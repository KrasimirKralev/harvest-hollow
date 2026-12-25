# Harvey, the in-game helper

Harvey changes your farm when you ask. The purple wand button opens him; on a phone the farm menu has a tile too. Type or
speak a wish, "a pale blue melon that glows at dusk, and a pie from it", and keep playing.

1. **He builds it** as a mod: data files, never game code.
2. **He tests it** on a copy of your farm.
3. **You decide.** A "changes ready" pop-up lists the changes and the test results. **Apply** puts them on the farm for both
   farmers without a reload.
4. **You can take it back.** **History** undoes any change in one tap. What you already have keeps working; nothing new of it
   is sold.

One change at a time per farm. Prices and XP come from the game's own economy model, and Harvey keeps the game's rules:
levels, grow-time ladders, nothing new that beats the game's own. When a wish cannot be built he says so, and why. The rules
for mods are in the [mod guide](mod-guide.md).

Don't want him? Settings › Harvey › Show Harvey hides his button on that device.

## Your own plan, no API keys

Each farmer signs in with their **own plan**:

- **Claude**: the server runs the unmodified Claude Code binary and you sign in to it through Anthropic's own sign-in.
  Install it yourself, for example `npm i -g @anthropic-ai/claude-code`; it is never a dependency of this project.
- **ChatGPT**: Sign in with ChatGPT.

On a phone or a second computer you paste back the code or the final address the sign-in page shows. Sharing your requests
with the team is off until you say yes (Settings › Harvey). [PRIVACY.md](../PRIVACY.md) says exactly what is sent, and to
whom.

Harvey is on for self-hosted farms. The public host turns him on once both providers have cleared him for a hosted site.

## Settings of the server

| Variable | Default | What it does |
|---|---|---|
| `HH_HELPER` | `on` (single), `off` (multi) | the whole helper; the public host stays off until its owner turns it on (`HH_HARNESS` is the older name) |
| `HH_HELPER_CLAUDE` / `HH_HELPER_CHATGPT` | `on` | offer that provider (off: listed as "turned off on this server") |
| `HH_CLAUDE_HOSTING=accepted` | unset | multi mode: Claude only after the operator accepted Anthropic's Commercial Terms |
| `HH_CHATGPT_HOSTING=approved` | unset | multi mode: ChatGPT only after OpenAI approved the hosted app |
| `HH_CLAUDE_BIN` | `claude` on `PATH` | the Claude Code binary (refused if it lacks a restriction flag) |
| `HH_TELEMETRY` / `HH_TELEMETRY_URL` | on / the official host | shared events (only with a farmer's yes); `off` sends nothing |
| `HH_HARNESS_MOCK=1` | unset | a scripted pretend provider for tests and dev (refused with `NODE_ENV=production`) |

## Tests

```sh
node tools/e2e-harness.mjs --port 4353
```

Two farmers, one on a desktop in English and one on an iPhone 13 profile in Bulgarian, take the whole walk with the mock
provider. `--multi` adds a second farm that never sees it, `--signin` signs in to a fake Claude Code and a stand-in for
OpenAI, and `--fake` goes through every screen state. A manual test of the real sign-ins:
[harness/manual-test.md](harness/manual-test.md).
