# CHAOS PROTOCOL

A first-person destruction sandbox that runs in the browser. You explore a large modern
city and use the **CHAOS GUN** to wreck it. Its seven modes are Black Hole, Tornado,
Tsunami, Spawner, Meteor, Disintegrator and Explosive.

Built with **three.js** (WebGL, PBR, GTAO, bloom, SMAA, colour grading and gravitational
lensing), **Rapier** rigid-body physics and a custom voxel structural solver. The 3D
assets are modelled in **Blender** through its Python API.

## Running

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static build in dist/ (relative paths, host anywhere)
```

### GitHub Pages

The repository includes `.github/workflows/pages.yml`, which builds the game and deploys
`dist/`. In the repository go to **Settings → Pages** and set **Source** to
**GitHub Actions**. The site then redeploys on every push to `main` or to the
development branch. Serving the repository files directly does not work, because the
source has to be built by Vite first.

You need a desktop browser with WebGL2 and a mouse. Click the view to capture the
mouse. If pointer lock is unavailable, hold the right mouse button to look around.

## Controls

| Key | Action |
| --- | --- |
| WASD / Mouse | Move / look |
| Left click | Fire (hold for the Disintegrator) |
| 1–7, mouse wheel | Select gun mode |
| Shift / Space / C | Sprint / jump or fly up / fly down |
| F | Toggle flight |
| Z / X | Power (size) down / up |
| [ / ] | Duration down / up (Black Hole, Tornado) |
| Tab | Spawner catalogue |
| Q / E, Shift+click | Rotate the spawn preview / spawn a group |
| B | Sandbox panel: time of day, weather, simulation speed, repair, reset |
| T | Slow motion |
| L | Lightning strike at the aim point |
| H | Hide the HUD |
| Esc | Pause |

## How the destruction works

* Every building is pre-fractured into structural cells: floors × bays, each a few
  metres. The cells render as GPU instances with a procedural facade shader (windows,
  storefronts, damage, night lighting) and get colliders only where they are exposed.
* Damage lowers a cell's HP. Windows shatter into glass shards, and destroyed cells
  spawn rubble fragments and dust.
* After any change, a **structural solver** checks vertical support and how far
  floors can cantilever. Unsupported regions split off into rigid chunks that fall
  under Rapier physics and damage whatever they land on. When a storey is mostly gone,
  the floors above pancake down onto it.
* Bridges, highway decks, cranes and gas-station canopies use the same system, so
  removing a pillar drops the deck.
* Vehicles dent, catch fire and explode. Props (barrels, fuel pumps, hydrants,
  streetlights…) are static until something disturbs them, then turn into physics
  bodies.
* Debris runs in three tiers: rigid chunks (capped by the *Debris limit* setting),
  CPU ballistic fragments, and glass shards. All three use pooled instancing.

## City life

Traffic drives on a road graph with signals, turns and highway lanes. When a disaster
starts, drivers re-route away from it and pedestrians flee. Police, fire and ambulance
crews are dispatched to incidents. Police set up roadblocks, firefighters spray fires
and medics attend to the injured.

## Blender asset pipeline

`blender/build_assets.py` models every GLB in `src/models/` procedurally: the Chaos
Gun, cars, bus, trucks, emergency vehicles, airliner, street furniture, trees and the
articulated pedestrian rig. To rebuild them:

```bash
pip install bpy            # Blender as a Python module (Python 3.13 for bpy 5.x)
python blender/build_assets.py src/models
```

Textures (facade atlas, asphalt, sidewalks, grass, water normals, smoke and flame) and
all audio (explosions, collapses, glass, wind, ocean, sirens, alarms, music) are
generated procedurally at runtime.

## Project layout

```
src/main.js              game loop and orchestration
src/engine/              renderer, post-processing, procedural textures
src/world/               city generator, buildings & solver, debris, props, vehicles, pedestrians
src/disasters/           black hole, tornado, tsunami/flood, meteor
src/fx/                  particles, effects (fire, smoke, craters, lightning), weather & day/night
src/weapon.js            Chaos Gun
src/spawner.js           spawner catalogue & placement
src/ui.js                menus, HUD, sandbox panel
src/audio.js             procedural spatial audio
```
