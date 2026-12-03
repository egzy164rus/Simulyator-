// Hand-authored city of Zarechensk (fictional). Units: metres.
// x = east, z = south. Right-hand traffic.

export const CLASSES = {
  // lanes per direction, lane width, median width, sidewalk width, kerb radius at corners, radius of bends
  avenue: { lanes: 3, laneW: 3.5, median: 4.0, sidewalk: 4.5, fillet: 15, bendR: 120, rank: 5 },
  boulevard: { lanes: 2, laneW: 3.5, median: 3.0, sidewalk: 4.0, fillet: 12, bendR: 100, rank: 4 },
  ring: { lanes: 2, laneW: 3.75, median: 0, sidewalk: 3.5, fillet: 12, bendR: 150, rank: 3 },
  street: { lanes: 1, laneW: 3.5, median: 0, sidewalk: 3.0, fillet: 8, bendR: 60, rank: 2 },
  spur: { lanes: 1, laneW: 3.5, median: 0, sidewalk: 2.5, fillet: 6, bendR: 40, rank: 1 },
};

export const BOUNDS = { x0: -2750, x1: 2750, z0: -2350, z1: 2500 };
export const CENTER = [0, -200];

// ---- river -------------------------------------------------------------
export const RIVER = { halfWidth: 55, bankOffset: 28 };
export const riverZ = (x) => 1060 + 70 * Math.sin((x + 300) / 800) + 0.012 * x;
const bankGap = RIVER.halfWidth + RIVER.bankOffset; // embankment street centreline to river centre
export const NAB_N = (x) => [x, riverZ(x) - bankGap];
export const NAB_S = (x) => [x, riverZ(x) + bankGap];
const poly = (fn, x0, x1, step) => {
  const out = [];
  for (let x = x0; x <= x1 + 1e-6; x += step) out.push(fn(x));
  return out;
};

// ---- terminals: turning loops at the end of spurs ------------------------
export const TERMINALS = [
  { id: 'T_W', name: 'Западная', at: [-2320, 0], dir: [-1, 0], street: 'Западный пр.' },
  { id: 'T_E', name: 'Восточная', at: [2320, 0], dir: [1, 0], street: 'Восточный пр.' },
  { id: 'T_N', name: 'Северная', at: [0, -1920], dir: [0, -1], street: 'Северный пр.' },
  { id: 'T_S', name: 'Южная', at: [0, 2120], dir: [0, 1], street: 'Южный пр.' },
  { id: 'T_VOK', name: 'Вокзал', at: [-1000, -1920], dir: [0, -1], street: 'Привокзальный пр.' },
  { id: 'T_NW', name: 'Северо-Западная', at: [-2320, -1200], dir: [-1, 0], street: 'Северо-Западный пр.' },
  { id: 'T_NE', name: 'Северо-Восточная', at: [2320, -1200], dir: [1, 0], street: 'Северо-Восточный пр.' },
  { id: 'T_SW', name: 'Заречная', at: [-2320, 1400], dir: [-1, 0], street: 'Заречный пр.' },
  { id: 'T_SE', name: 'Юго-Восточная', at: [2320, 1400], dir: [1, 0], street: 'Юго-Восточный пр.' },
  { id: 'T_E2', name: 'Восточный', at: [2320, 400], dir: [1, 0], street: 'Восточный проезд' },
  { id: 'T_DEPOT', name: 'Депо', at: [1750, 960], dir: [0, 1], street: 'Депо' },
];
export const LOOP = { R2: 11, beta: Math.PI / 4, a: 4 };

// ---- streets -------------------------------------------------------------
// Every street is a polyline; crossings are found automatically. Diagonals are kept at ~39° or
// more to the grid so that no junction has an acute gore.
const S = (id, name, cls, pts, extra = {}) => ({ id, name, cls, pts, ...extra });

export const STREETS = [
  // north-south
  S('zapad', 'Западная ул.', 'street', [[-2000, -1600], [-2000, 1400]]),
  S('gagarin', 'ул. Гагарина', 'street', [[-1500, -1600], [-1500, 800]]),
  S('pushkin', 'ул. Пушкина', 'street', [[-1000, -1600], [-1000, 1800]]),
  S('chehov', 'ул. Чехова', 'street', [[-500, -1200], [-500, 0]]),
  S('chehov2', 'ул. Чехова', 'street', [[-500, 400], [-500, 800]]),
  S('kirov', 'ул. Кирова', 'street', [[-250, -800], [-250, 400]]),
  S('central', 'Центральный пр.', 'avenue', [[0, -1600], [0, 1800]]),
  S('nekrasov', 'ул. Некрасова', 'street', [[250, -800], [250, 400]]),
  S('mayak', 'ул. Маяковского', 'street', [[500, -1600], [500, 800]]),
  S('michur', 'ул. Мичурина', 'street', [[1000, -1600], [1000, 1800]]),
  S('energ', 'ул. Энергетиков', 'street', [[1500, -1200], [1500, 1400]]),
  S('vostok', 'Восточная ул.', 'street', [[2000, -1600], [2000, 1400]]),
  // west-east
  S('severn', 'Северная ул.', 'street', [[-2000, -1600], [2000, -1600]]),
  S('lomonos', 'ул. Ломоносова', 'street', [[-2000, -1200], [2000, -1200]]),
  S('pavlov', 'ул. Академика Павлова', 'street', [[-2000, -800], [2000, -800]]),
  S('lesnaya', 'ул. Лесная', 'street', [[-1000, -600], [1000, -600]]),
  S('soviet', 'ул. Советская', 'street', [[-1500, -400], [2000, -400]]),
  S('komsomol', 'ул. Комсомольская', 'street', [[-1500, -200], [500, -200]]),
  S('mira', 'Проспект Мира', 'avenue', [[-2000, 0], [2000, 0]]),
  S('oktyabr', 'ул. Октябрьская', 'street', [[-1500, 200], [1500, 200]]),
  S('sadov', 'ул. Садовая', 'street', [[-2000, 400], [2000, 400]]),
  S('marks', 'ул. Карла Маркса', 'street', [[-2000, 800], [2000, 800]]),
  S('molodezh', 'ул. Молодёжная', 'street', [[-2000, 1400], [2000, 1400]]),
  S('yuzhn', 'Южная ул.', 'street', [[-1000, 1800], [1000, 1800]]),
  // embankments follow the river
  S('nabN', 'Набережная', 'street', poly(NAB_N, -2000, 2000, 100)),
  S('nabS', 'Заречная наб.', 'street', poly(NAB_S, -2000, 2000, 100)),
  // ring road (the rest of the ring runs along grid streets)
  S('ring1', 'Кольцевая ул.', 'ring', [[-2000, -800], [-1500, -1200]]),
  S('ring2', 'Кольцевая ул.', 'ring', [[-1500, -1200], [-1000, -1600]]),
  S('ring3', 'Кольцевая ул.', 'ring', [[500, -1600], [1000, -1200]]),
  S('ring4', 'Кольцевая ул.', 'ring', [[1500, -1200], [2000, -800]]),
  S('ring5', 'Кольцевая ул.', 'ring', [[2000, 400], [1500, 800]]),
  // other diagonals
  S('kosmo', 'ул. Космонавтов', 'street', [[500, -1200], [1500, -400]]),
  S('stroy', 'ул. Строителей', 'street', [[-1500, 400], [-1000, 800]]),
  S('inzh', 'ул. Инженерная', 'street', [[500, 400], [1000, 800]]),
  S('shkol', 'ул. Школьная', 'street', [[-1000, -400], [-500, -800]]),
  S('zarech1', 'Заречная ул.', 'street', [[1000, 1400], [500, 1800]]),
  S('zarech2', 'Заречная ул.', 'street', [[-500, 1800], [-1000, 1400]]),
  // terminal spurs
  S('spur_W', 'Западный пр.', 'spur', [[-2000, 0], [-2320, 0]]),
  S('spur_E', 'Восточный пр.', 'spur', [[2000, 0], [2320, 0]]),
  S('spur_N', 'Северный пр.', 'spur', [[0, -1600], [0, -1920]]),
  S('spur_S', 'Южный пр.', 'spur', [[0, 1800], [0, 2120]]),
  S('spur_VOK', 'Привокзальный пр.', 'spur', [[-1000, -1600], [-1000, -1920]]),
  S('spur_NW', 'Северо-Западный пр.', 'spur', [[-2000, -1200], [-2320, -1200]]),
  S('spur_NE', 'Северо-Восточный пр.', 'spur', [[2000, -1200], [2320, -1200]]),
  S('spur_SW', 'Заречный пр.', 'spur', [[-2000, 1400], [-2320, 1400]]),
  S('spur_SE', 'Юго-Восточный пр.', 'spur', [[2000, 1400], [2320, 1400]]),
  S('spur_E2', 'Восточный проезд', 'spur', [[2000, 400], [2320, 400]]),
  S('spur_DEPOT', 'Депо', 'spur', [[1750, 400], [1750, 960]]),
];

// ---- land use ------------------------------------------------------------
export const ZONES = {
  centerRadius: 950, // dense multi-storey centre
  midRadius: 1750,
  parks: [
    { name: 'Центральный парк', x0: 500, x1: 1000, z0: -400, z1: 0 },
    { name: 'Парк Победы', x0: -500, x1: 0, z0: 400, z1: 800 },
  ],
  // low-density detached houses
  private: [
    { x0: -2000, x1: -1000, z0: 1400, z1: 1800 },
    { x0: 1500, x1: 2000, z0: -1600, z1: -1200 },
    { x0: -2000, x1: -1500, z0: -1600, z1: -1200 },
    { x0: 1000, x1: 2000, z0: 1400, z1: 1800 },
  ],
  // sheds, depots, factories
  industrial: [
    { x0: 1500, x1: 2000, z0: 800, z1: 1400, depot: [1750, 960] },
    { x0: -2000, x1: -1500, z0: 400, z1: 800 },
  ],
  // extra green wedges (forest belts) — no buildings
  forest: [
    { x0: -2700, x1: -2350, z0: -2300, z1: 2450 },
    { x0: 2350, x1: 2700, z0: -2300, z1: 2450 },
    { x0: -2700, x1: 2700, z0: -2300, z1: -2050 },
    { x0: -2700, x1: 2700, z0: 2250, z1: 2450 },
  ],
};

export const POIS = [
  { name: 'Вокзал', x: -1000, z: -1800, r: 260 },
  { name: 'Центральная площадь', x: 0, z: 0, r: 160 },
  { name: 'Парк культуры', x: 750, z: -200, r: 330 },
  { name: 'Парк Победы', x: -250, z: 600, r: 330 },
  { name: 'Депо', x: 1750, z: 960, r: 200 },
  { name: 'Университет', x: 500, z: -800, r: 170 },
  { name: 'Городская больница', x: -1000, z: -400, r: 170 },
  { name: 'Стадион', x: 1250, z: 930, r: 170 },
  { name: 'Рынок', x: -1500, z: 0, r: 170 },
  { name: 'Дворец культуры', x: 1000, z: 0, r: 170 },
  { name: 'Заречье', x: 0, z: 1400, r: 200 },
  { name: 'Мост', x: 0, z: 1085, r: 120 },
  { name: 'Поликлиника', x: -500, z: -800, r: 150 },
  { name: 'Технопарк', x: 1500, z: 800, r: 150 },
  { name: 'Набережная', x: -1000, z: 900, r: 120 },
];

// ---- trolleybus routes ---------------------------------------------------
// Each route is a closed cycle: terminal A -> via... -> terminal B -> back along the same streets.
// Waypoints are snapped to the nearest junction; the path between them is the shortest one.
export const ROUTES = [
  { n: 1, name: 'Западная — Южная', color: '#e53935', from: 'T_W', to: 'T_S', via: [[-2000, 0], [0, 0], [0, 1800]] },
  { n: 2, name: 'Большое кольцо', color: '#1e88e5', from: 'T_NW', to: 'T_NW', loop: true,
    via: [[-2000, -1200], [-2000, -800], [-1500, -1200], [-1000, -1600], [500, -1600], [1000, -1200], [1500, -1200], [2000, -800],
      [2000, 400], [1500, 800], [1500, 1400], [-2000, 1400], [-2000, -1200]] },
  { n: 3, name: 'Вокзал — Заречная', color: '#43a047', from: 'T_VOK', to: 'T_SW', via: [[-1000, -1600], [-1000, 1400], [-2000, 1400]] },
  { n: 4, name: 'Северная — Восточная', color: '#fb8c00', from: 'T_N', to: 'T_E', via: [[0, -1600], [2000, -1600], [2000, 0]] },
  { n: 5, name: 'Северо-Восточная — Заречная', color: '#8e24aa', from: 'T_NE', to: 'T_SW',
    via: [[2000, -1200], [1500, -1200], [1500, -400], [500, -400], [500, 0], [0, 0], [0, 1400], [-2000, 1400]] },
  { n: 6, name: 'Депо — Вокзал', color: '#00acc1', from: 'T_DEPOT', to: 'T_VOK', via: [[1750, 800], [1000, 800], [1000, -1600], [-1000, -1600]] },
  { n: 7, name: 'Космонавтов', color: '#d81b60', from: 'T_NE', to: 'T_W',
    via: [[2000, -1200], [1500, -1200], [1000, -800], [500, -1200], [-500, -1200], [-500, 0], [-2000, 0]] },
  { n: 8, name: 'Набережная', color: '#5e35b1', from: 'T_W', to: 'T_E2',
    via: [[-2000, 0], NAB_N(-2000), NAB_N(1500), [1500, 400], [2000, 400]] },
  { n: 9, name: 'Юго-Восточная — Вокзал', color: '#f4511e', from: 'T_SE', to: 'T_VOK',
    via: [[2000, 1400], [1000, 1400], [1000, 800], [0, 800], [0, 0], [-1500, 0], [-1500, -800], [-1000, -800], [-1000, -1600]] },
  { n: 10, name: 'Строителей — Южная', color: '#6d4c41', from: 'T_SW', to: 'T_S',
    via: [[-2000, 1400], [-2000, 400], [-1500, 400], [-1000, 800], [-500, 800], [0, 800], [0, 1800]] },
  { n: 11, name: 'Северная — Юго-Восточная', color: '#039be5', from: 'T_N', to: 'T_SE',
    via: [[0, -1600], [0, 400], [1000, 400], [1000, 1400], [2000, 1400]] },
  { n: 12, name: 'Инженерная — Южная', color: '#7cb342', from: 'T_E', to: 'T_S',
    via: [[2000, 0], [500, 0], [500, 400], [1000, 800], [1000, 1800], [0, 1800]] },
  { n: 13, name: 'Северо-Западная — Депо', color: '#c0ca33', from: 'T_NW', to: 'T_DEPOT',
    via: [[-2000, -1200], [-1000, -1200], [-1000, -400], [-500, -800], [0, -800], [0, 400], [1750, 400]] },
  { n: 14, name: 'Заречье', color: '#546e7a', from: 'T_SW', to: 'T_SE',
    via: [[-2000, 1400], [-1000, 1400], [-1000, 1800], [1000, 1800], [1000, 1400], [2000, 1400]] },
];
