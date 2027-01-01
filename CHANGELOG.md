# Changelog

Notable product changes in Rakazo. This is for people following the repo, not a dump of every commit. GitHub Releases still mark tagged builds.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Electron first-run: Docker (default) or this Mac. This Mac runs the bot shell as you, with working directories under your home folder. macOS does not show its own permission dialog; the consent is Rakazo's. The choice is owner-only and is refused when `SANDBOX_PROVIDER` is not `docker` (so E2B and test fakes cannot enable it).
- GitHub Copilot and SuperGrok / X Premium sign-in via Pi device-code OAuth (`openai-codex`, `github-copilot`, `xai`). Claude Pro is still omitted because Pi's Claude login uses a localhost callback that does not work from the web app.
- Spawn peer bots (each with its own thread and computer) and short-lived in-thread subagents.
- ChatGPT Plus or Pro sign-in for model access.
- Mobile: point the app at a self-hosted API origin, a native iOS inbox, and take control of the live desktop.
- Revoke for connected Composio plugins.
- Routines in plain language instead of raw cron.
- Backup models: when a bot's model is busy, out of credit, unavailable or refusing its key, FlowBots retries and can then finish the task on another provider you connected. That spends the other provider's credit, so it is off until you turn it on in Models or from the offer under a failed answer. A model on this computer is free and steps in by itself. The chat says which one answered and why.
- Chat on a phone: the chat list is a drawer, and the computer, routine and settings panels use the full width.
- Quick switcher (Ctrl or Command K) for chats, rooms and tools.
- Drafts are kept for each chat, including after a reload, and a failed send keeps your text.
- Unread marks, message times, copy, and paste or drop files into the message box.
- Starter bots (Planner, Researcher, Developer, Writer) and example first tasks.
- Delete a group chat from its editor, and pause or resume a routine.
- Personalities are back: eight voices with humor, spice, energy and verbosity sliders, a swearing switch and a custom voice, next to roles and Steering Studio. Bots without one behave as before.
- Tone for one message: pick it in the "+" menu or start a message with `/brief`, `/funny`, `/serious` and so on.
- Buzz, a feed of what your bots are up to; a Nudge button in each chat; and the Lounge, where two to four bots talk about a topic on your default model, without tools.
- Keys already set on this computer can be added with one press during setup or in Models. Only the owner of a local FlowBots sees them, and only their names reach the browser.

### Changed

- The app appears after about 40 percent less code has loaded. Studios, settings and overlays load when opened.
- Group chat lists use a fixed number of database queries instead of reading every message of every room.
- New routines use this computer's time zone instead of UTC.
- Model failures are explained in plain words with a next step.

### Fixed

- Rooms with more than 500 messages opened at the oldest messages and never showed new ones.
- Attached text files lost their line breaks.
- The approval "Edit first" button did nothing.
- Avatar moods and work signs were drawn without their stylesheet.
- The desktop toolbar covered the computer panel.

### Removed

- Unused Grant folder picker in the desktop app. Bots never got a host folder that way.

## [0.1.0-beta] - 2026-08-13

Initial public beta: web, Electron, and Expo clients; Pi runtime; Docker and E2B computers; plugins; one thread, computer, memory, routines, and history per bot.
