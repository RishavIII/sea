# Sea

Play the latest version at **https://rishaviii.github.io/sea/** (published from `main` on every push).

Install [Node](https://nodejs.org) once, then in this folder:

    npm install      # first time only
    npm run dev      # play while editing; saves show up instantly
    npm test         # check the game rules
    npm run build    # make dist/index.html, one file you can send to anyone
    npm run art      # redraw the sprites after changing tools/bake-art.mjs

## Where things are

- `src/sim/` is the rules: the tile grid (`world.ts`), what a tile can hold (`tiles.ts`), sailing (`sim.ts`) and the creature (`beast.ts`). It never touches drawing, input or the network, so it can later run on a server.
- `src/view/` is the drawing (PixiJS). It reads the sim and never changes it.
  - `shaders.ts` is the water, waves, reflections, sunlight, night light and bloom.
  - `land.ts` paints the ground grid, block by block.
  - `decor.ts` turns the object grid into sprites and lights, and plans where the fish swim.
  - `beastView.ts` draws the creature as one bending ribbon of skin.
  - `view.ts` puts each frame together.
- `src/art/` is the sprite sheets. `tools/bake-art.mjs` makes them. Palms, bushes and sea life are drawn in `tools/nature.mjs`; the ship and rocks are small 3D shapes. You can paint over `color.png` by hand, but `npm run art` will overwrite it.
- `src/input.ts` turns keys, mouse and touch into steering.
- `src/main.ts` connects them and runs the loop.
- `tools/photo.py` takes test pictures of the game.
- `test/prototype.html` is the first version, kept so the tests can check the islands haven't changed.
