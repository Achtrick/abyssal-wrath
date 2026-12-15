# World assets: credits and licences

Every world asset (textures, sky and scanned models) comes from **Poly Haven** (https://polyhaven.com).
Poly Haven releases all its assets under **CC0 1.0 Universal (public domain)**: https://polyhaven.com/license.
No attribution is required, but we credit the authors anyway.

We downloaded the files from the CC0 mirrors kept by `zuujis-cc0` on GitHub, which hold Poly Haven's
original files unchanged. Each mirror repository has a CC0 `LICENSE` file and a `MANIFEST.tsv` that
lists every file's SHA-256 and its original `dl.polyhaven.org` URL.

We modified the files for this game:
- Textures: the 1K JPG maps were re-encoded to WebP. The maps used are `diff` (albedo),
  `nor_gl` (OpenGL normal) and `arm` (AO/roughness/metal).
- Sky: the 2K HDR was tone-mapped and colour-graded into a blood-red LDR equirectangular JPG.
- Models: the meshes were simplified with glTF-Transform (meshoptimizer), and the textures were
  re-encoded at 1K and packed into a GLB.

## Textures (`public/assets/textures/`)

| Files | Asset | Author(s) | Source | Licence |
|---|---|---|---|---|
| `dry_mud_field_001_{diff,nor_gl,arm}.webp` | Dry Mud Field 001 | Rico Cilliers, Rob Tuytel | https://polyhaven.com/a/dry_mud_field_001 (mirror: https://github.com/zuujis-cc0/polyhaven-textures-ground-and-terrain-2/tree/main/dry_mud_field_001) | CC0 |
| `forest_floor_{diff,nor_gl,arm}.webp` | Forest Floor | eye-candy.xyz | https://polyhaven.com/a/forest_floor (mirror: https://github.com/zuujis-cc0/polyhaven-textures-ground-and-terrain-2/tree/main/forest_floor) | CC0 |
| `monastery_stone_floor_{diff,nor_gl,arm}.webp` | Monastery Stone Floor | Amal Kumar | https://polyhaven.com/a/monastery_stone_floor (mirror: https://github.com/zuujis-cc0/polyhaven-textures-stone-2/tree/main/monastery_stone_floor) | CC0 |
| `lichen_rock_{diff,nor_gl,arm}.webp` | Lichen Rock | Rico Cilliers | https://polyhaven.com/a/lichen_rock (mirror: https://github.com/zuujis-cc0/polyhaven-textures-stone-2/tree/main/lichen_rock) | CC0 |
| `medieval_blocks_05_{diff,nor_gl,arm}.webp` | Medieval Blocks 05 | Rob Tuytel | https://polyhaven.com/a/medieval_blocks_05 (mirror: https://github.com/zuujis-cc0/polyhaven-textures-stone-2/tree/main/medieval_blocks_05) | CC0 |

## Sky (`public/assets/env/`)

| File | Asset | Author(s) | Source | Licence |
|---|---|---|---|---|
| `blood_sky.jpg` | Wasteland Clouds (Pure Sky) HDRI, 2K, colour-graded | Jarod Guest, Sergej Majboroda | https://polyhaven.com/a/wasteland_clouds_puresky (mirror: https://github.com/zuujis-cc0/polyhaven-hdris-pure-skies/tree/main/wasteland_clouds_puresky) | CC0 |

## Models (`public/assets/models/world/`)

| File | Asset | Author(s) | Source | Licence |
|---|---|---|---|---|
| `dead_quiver_trunk.glb` | Dead Quiver Trunk (standing dead trees) | Dario Barresi, James Ray Cock, Rico Cilliers | https://polyhaven.com/a/dead_quiver_trunk (mirror: https://github.com/zuujis-cc0/polyhaven-models-nature/tree/main/dead_quiver_trunk) | CC0 |
| `dead_tree_trunk_02.glb` | Dead Tree Trunk 02 (fallen logs) | Jenelle van Heerden, Rico Cilliers | https://polyhaven.com/a/dead_tree_trunk_02 (mirror: https://github.com/zuujis-cc0/polyhaven-models-nature/tree/main/dead_tree_trunk_02) | CC0 |

Everything else in the world (the ritual circle, pillars, ribcages, bones, braziers, lava, fire, mist and
the moon) is generated procedurally in code: see `src/world/`.
