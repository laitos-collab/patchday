<!-- Made by BUSY Bar Emulator from catalog.json. Edit it freely: once you change it, it is yours and is not made again. -->

# Patch Day

Patch Day watches the Steam games you play and shows each one's latest update or news: the game, how long ago, and the title scrolling at an easy reading pace. What came out since your last look gets a NEW! badge and comes first. Without a Steam key it runs a demo on popular games, with their real news.

## Try it in 30 seconds

Needs Internet. Without a Steam key the app runs a demo on popular games, with their real latest news; the demo pretends your last visit was three days ago, so the **NEW!** badges show.
1. Open the app: each game's latest patch note scrolls by, newest first.
2. **Turn the wheel** to go from game to game. **Start** stays on a game, **OK** refreshes.
3. For your own library, put your SteamID64 and a Steam Web API key in the settings.

<img src="screenshots/front-1@8x.png" width="576" alt="Patch Day, the front display">
<img src="screenshots/front-2@8x.png" width="576" alt="Patch Day, the front display">
<img src="screenshots/back-6@8x.png" width="480" alt="Patch Day, the back display">

## How to use

- **Start**: Stays on a game, or goes on turning
- **Wheel turn**: From game to game
- **Wheel press**: Refreshes
- **Back**: Quits

For your own library, put your SteamID64 and a Steam Web API key (steamcommunity.com/dev/apikey) in the settings. The key is stored in the app's settings on your BUSY Bar. An Internet connection is needed.

## Settings

Change them in the BUSY Bar's local web interface.

- **SteamID64 (17 digits; empty: demo)**
- **Steam Web API key (steamcommunity.com/dev/apikey)**
- **Reading speed**: Default: Slow.
- **Games to follow (most recently played)**: Default: 8.

## Build and install

```sh
npm ci
npm run build         # dist/io.github.laitos-collab.patchday.tgz
npm run app:install   # on a BUSY Bar connected over USB
```

Or open the folder in BUSY Bar Emulator and press Refresh.

## License

MIT: see [LICENSE](LICENSE).

Made for [BUSY Bar](https://busy.app).
