// Facade composition from a kit: turns "floors of 3 m modules" into part placements in a wall-local
// frame (x along the wall, y up from the datum = bottom of the ground-floor wall, z out of the wall).

export const APT = {
  plain: { wall: 'wall_standard_standard_01' },
  winL: { wall: 'wall_window_centered_large_01' },
  winS: { wall: 'wall_window_centered_small_01' },
  winD: { wall: 'wall_window_centered_double_01' },
  winO: { wall: 'wall_window_offset_small_01' },
  shop: { wall: 'wall_door_window_small_01' },
  doorL: { wall: 'wall_door_centered_large_01', dado: 'dado_door_centered_large_01' },
  doorS: { wall: 'wall_door_centered_small_01', dado: 'dado_door_centered_small_01' },
  doorO: { wall: 'wall_door_offset_small_01', dado: 'dado_door_offset_small_01' },
};
export const APT_TRIM = {
  cornice: 'cornice_standard_standard_01', crown: 'crown_standard_standard_01',
  dado: 'dado_standard_standard_01', base: 'base_standard_01',
};
export const APT_PIER = {
  wall: 'wall_pier_standard_01', cornice: 'cornice_pier_standard_01',
  crown: 'crown_pier_pedestal_01', dado: 'dado_pier_pedestal_01',
};

export const MODULE_W = 3.0; // module width, m
export const FLOOR_PITCH = 3.2; // wall (3.0) + cornice (0.2)
export const PLINTH_H = 1.25; // base (0.75) + dado (0.5) below the datum

// placements: [{ part, x, y, z }]; `part` is a kit Part
export function facadePlacements(kit, floors, mods, { piers = true, defs = APT, trim = APT_TRIM, pier = APT_PIER } = {}) {
  const out = [];
  const add = (name, x, y, z = 0) => out.push({ part: kit.get(name), x, y, z });
  const F = floors.length;
  const W = mods * MODULE_W;
  for (let f = 0; f < F; f++) {
    const Y = f * FLOOR_PITCH;
    for (let i = 0; i < mods; i++) {
      const def = defs[floors[f][i % floors[f].length]];
      const wall = kit.get(def.wall);
      const x = i * MODULE_W;
      const wy = Y - wall.box.min.y;
      add(def.wall, x, wy);
      for (const c of kit.childrenOf(def.wall)) add(c.name, x, wy);
      // cornice on top of the wall
      const cor = kit.get(trim.cornice);
      add(trim.cornice, x, Y + FLOOR_PITCH - 0.2 - cor.box.min.y);
      if (f === 0) {
        const dadoName = def.dado || trim.dado;
        const dado = kit.get(dadoName);
        add(dadoName, x, -0.5 - dado.box.min.y);
        add(trim.base, x, -PLINTH_H - kit.get(trim.base).box.min.y);
      }
    }
    if (piers) {
      for (const px of [0.145, W - 0.145]) {
        const pw = kit.get(pier.wall);
        add(pier.wall, px, Y - pw.box.min.y);
        const pc = kit.get(pier.cornice);
        add(pier.cornice, px, Y + FLOOR_PITCH - 0.2 - pc.box.min.y);
      }
    }
  }
  const crown = kit.get(trim.crown);
  for (let i = 0; i < mods; i++) add(trim.crown, i * MODULE_W, F * FLOOR_PITCH - (crown.box.min.y - 4.0));
  if (piers) {
    const pcw = kit.get(pier.crown);
    for (const px of [0.145, W - 0.145]) add(pier.crown, px, F * FLOOR_PITCH - (pcw.box.min.y - 4.0));
    const pd = kit.get(pier.dado);
    for (const px of [0.145, W - 0.145]) add(pier.dado, px, -0.5 - pd.box.min.y);
  }
  return out;
}

// height of the wall above the datum (floors: number of floors or the array of floors)
export const facadeHeight = (floors) => (Array.isArray(floors) ? floors.length : floors) * FLOOR_PITCH + 0.75;
