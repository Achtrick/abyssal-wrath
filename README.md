# ABYSSAL WRATH

*The gods are dead. Something worse ate them.*

A dark-fantasy **horror action game** for **iOS and Android**. You are **Varn the Ashborn**, a lone warrior
trapped in a blood-soaked ritual circle beneath a red moon. Wave after wave of nightmares claw their way out of
the ground, and every fifth wave a colossal abomination rises to devour you.

The world is a large, explorable wasteland of zones: a ritual circle, a ruined temple, a bone field, a dead
forest and lava pools. It uses free CC0 PBR textures, rigged and animated character models, real recorded sound
effects, adaptive horror music and cinematic post-processing. Everything falls back to procedural models and
synthesized audio if an asset fails to load. See [CREDITS.md](CREDITS.md) for every asset's source and license.

**New:** a 5-skin picker on the title screen (Ashborn, Bloodsworn, Bone King, Voidwalker and Frostbitten),
unlocked by reaching deeper waves.

## Features

- **Brutal melee combat**: a 3-hit combo with the *Cinderfang* greatcleaver, a leaping **Cleave** ground-slam,
  an **Evade** roll with invincibility frames, and **Wrath** mode (double damage, lifesteal, super-armor).
- **Game feel**: hit-stop, trauma-based screen shake, blood that pools on the floor, slow-motion boss kills,
  auto-aim tuned for touch screens, input buffering, haptics.
- **Horror atmosphere**: fog, a blood moon, red lightning, guttering braziers, impaled corpses, a dead god's skull
  on the horizon, procedural whispers and distant screams, enemies that rise out of the ground behind you,
  and a heartbeat with a pulsing vignette when you are near death.
- **Enemies**
  - **The Hollowed**: twitching, emaciated ghouls with unhinged jaws that attack in packs.
  - **The Gravebound**: hulking corpse-giants that swing their own tombstones.
  - **The Shriekwraith**: floating rag-wraiths that hurl soul bolts and teleport away when cornered.
- **Bosses** (each has a second phase)
  - **The Weeping Colossus**: a nine-metre giant with seven eyes that cry black tar. Slams, sweeps, rains
    burning tears and summons the Hollowed.
  - **The Mother of Maws**: a pulsing mass of mouths. Spits bile, makes tendrils erupt beneath you,
    lunges to devour you and gives birth to her brood.
- **Endless mode**: waves scale forever, and the bosses return stronger. Your best wave is saved.

## Controls

| Touch | Keyboard | Action |
|---|---|---|
| Left thumb (floating stick) | WASD / arrows | Move |
| Drag on the right side | Q / E | Rotate camera |
| STRIKE | J | Combo attack |
| CLEAVE | K | Leaping ground slam (area damage) |
| EVADE | Space / Shift | Roll (invulnerable) |
| WRATH | L / F | Unleash rage when the red bar is full |
| ❚❚ | Esc / P | Pause |

## Tech

- [Three.js](https://threejs.org) for real-time 3D (WebGL)
- [Vite](https://vitejs.dev) for dev server and bundling
- [Capacitor](https://capacitorjs.com) to ship native **iOS** (`ios/`) and **Android** (`android/`) apps
- Web Audio API for fully synthesized sound

```
src/
  main.js              entry point: screens, pause, orientation lock
  game/game.js         core loop, combat feedback, hazards, projectiles, camera
  game/waves.js        wave director, boss waves, spawn scares
  entities/player.js   Varn: state machine, combos, procedural animation
  entities/enemy.js    base enemy AI: spawn, telegraphs, stagger, death
  entities/creatures.js  Hollowed, Gravebound, Shriekwraith
  entities/bosses.js   Weeping Colossus, Mother of Maws
  world/arena.js       arena, lighting, lightning, braziers
  engine/audio.js      procedural horror audio
  engine/particles.js  pooled particle systems (blood, embers, souls, dust)
  engine/input.js      virtual joystick, buttons, camera drag, keyboard
  ui/hud.js            health/rage/boss bars and announcements
```

## Getting started

Requires **Node.js 24+** (the Capacitor 9 CLI needs it).

```bash
npm install
npm run dev          # play in the browser at http://localhost:5173 (phones on the same Wi-Fi can open it too)
```

### Android

Requires Android Studio (JDK 21).

```bash
npm run android      # builds the web app, syncs it to android/, and opens Android Studio
```

Then press **Run** to install it on a device or emulator. Every push to `main` also builds a debug APK
in GitHub Actions; download it from the run's **Artifacts**.

### iOS

Requires a Mac with Xcode.

```bash
npm run ios          # builds, syncs to ios/, and opens Xcode
```

Select your team under *Signing & Capabilities*, choose a device, and press **Run**.

## Content warning

Blood, gore and intense horror imagery. Headphones recommended.

## License

MIT
