# Character model credits

All character models in `public/assets/models/characters/` are free assets released under
**CC0 1.0 (public domain)**. No attribution is required, but we credit the authors anyway.
Every file was re-processed for mobile with glTF-Transform and meshoptimizer: decimated where noted,
textures resized to at most 1024 px and re-encoded as JPEG, and meshopt-compressed.
In game they are recoloured with shaders (desaturated, tinted, darkened, rim-lit) and dressed with
procedural parts (helms, horns, eyes, cape, weapon, tombstone, maws).

| File | Used for | Original asset | Author | Licence | Source |
|---|---|---|---|---|---|
| `hero_knight.glb` | Varn, the player (body, rig and 12 animation clips). Our horned helm, pauldrons, cape, belt and the Cinderfang are attached in code. | Animated Knight Pack: KnightCharacter | Quaternius | CC0 1.0 | https://quaternius.com/packs/knightcharacter.html (mirror: https://github.com/trebeljahr/quaternius-showcase, `public/glb/single_knight_pack/`) |
| `helm_great.glb`, `helm_visor.glb`, `helm_crusader.glb` | Skin helms | Animated Knight Pack: Helmet1, Helmet2, Helmet3 | Quaternius | CC0 1.0 | same as above |
| `hollowed_zombie.glb` | The Hollowed (walk/run clips) | Stylized Zombie (rigged), decimated from 267k to 12k triangles | Grab3D | CC0 1.0 | https://grab3d.com/models/creatures/stylized-zombie/ (mirror: https://github.com/oosawak/cc0-monsters, `files/grab3d/stylized-zombie/rigged/`) |
| `gravebound_orc.glb` | The Gravebound (walk/idle/run/attack/hurt clips) | Orc Cook | founden-bot / Almighty | CC0 1.0 | https://github.com/founden-bot/free-rigged-game-characters (`orc-cook/orc-cook.glb`) |
| `wraith_horror.glb` | The Shriekwraith (static sculpt, animated procedurally) | Horror Monster, decimated from 300k to 12k triangles | Grab3D | CC0 1.0 | https://grab3d.com/models/creatures/horror-monster/ (mirror: https://github.com/oosawak/cc0-monsters, `files/grab3d/horror-monster/`) |
| `colossus_werewolf.glb` | The Weeping Colossus (walk/run clips, attacks layered procedurally) | Werewolf (rigged), decimated from 298k to 12k triangles | Grab3D | CC0 1.0 | https://grab3d.com/models/creatures/werewolf/ (mirror: https://github.com/oosawak/cc0-monsters, `files/grab3d/werewolf/rigged/`) |
| `maws_kraken.glb` | The Mother of Maws (static sculpt; tentacles writhe in a vertex shader) | Kraken, decimated from 300k to 15k triangles | Grab3D | CC0 1.0 | https://grab3d.com/models/creatures/kraken/ (mirror: https://github.com/oosawak/cc0-monsters, `files/grab3d/kraken/`) |
| `dragon/dragon.glb` | Vhorgrath, the Cinder Wyrm (static sculpt, auto-rigged in code with 40+ procedural bones) | Red Dragon (AI-assisted, generated with Meshy and cleaned up by Grab3D) | Grab3D | CC0 1.0 | https://grab3d.com/models/creatures/dragon/ (mirror: https://github.com/oosawak/cc0-monsters, `grab3d/dragon/preview.glb`) |

Licence text: https://creativecommons.org/publicdomain/zero/1.0/

If a model fails to load, the game falls back to its built-in procedural models.
