// Global constants, mode definitions and persisted settings.

export const MODES = [
  { id: 'blackhole', name: 'BLACK HOLE', key: '1', color: 0x9b5cff, cost: 55, cooldown: 2.0, desc: 'Gravitational singularity. Pulls and crushes everything nearby.' },
  { id: 'tornado', name: 'TORNADO', key: '2', color: 0x9fb6c8, cost: 45, cooldown: 2.0, desc: 'A roaming vortex that shreds structures and lifts vehicles.' },
  { id: 'tsunami', name: 'TSUNAMI', key: '3', color: 0x1fa3ff, cost: 80, cooldown: 6.0, desc: 'Summons a wall of ocean from the eastern sea toward your aim.' },
  { id: 'spawner', name: 'SPAWNER', key: '4', color: 0x3dffa2, cost: 0, cooldown: 0.12, desc: 'Materialise vehicles, props, buildings and people.' },
  { id: 'meteor', name: 'METEOR', key: '5', color: 0xff6a1f, cost: 45, cooldown: 1.5, desc: 'Calls a meteor strike onto the targeted point.' },
  { id: 'disintegrator', name: 'DISINTEGRATOR', key: '6', color: 0x22f0ff, cost: 22, cooldown: 0, desc: 'Continuous beam that dissolves matter piece by piece. Hold to fire.' },
  { id: 'explosion', name: 'EXPLOSIVE', key: '7', color: 0xffc23a, cost: 9, cooldown: 0.35, desc: 'Launches high-yield explosive charges.' },
];

export const QUALITY_PRESETS = {
  low: { pixelRatio: 0.75, shadows: true, shadowSize: 1024, ao: false, bloom: true, debris: 140, fragments: 500, particles: 0.5, lens: true },
  medium: { pixelRatio: 1.0, shadows: true, shadowSize: 2048, ao: false, bloom: true, debris: 260, fragments: 900, particles: 0.8, lens: true },
  high: { pixelRatio: 1.25, shadows: true, shadowSize: 4096, ao: false, bloom: true, debris: 420, fragments: 1400, particles: 1.0, lens: true },
  ultra: { pixelRatio: 2.0, shadows: true, shadowSize: 4096, ao: true, bloom: true, debris: 650, fragments: 2000, particles: 1.0, lens: true },
};

const DEFAULTS = {
  quality: 'high',
  debrisLimit: 420,
  destructionQuality: 'high', // low|medium|high -> how many pieces each break produces
  intensity: 1.0, // disaster intensity multiplier
  blackHoleDuration: 14,
  tornadoDuration: 30,
  sensitivity: 1.0,
  fov: 75,
  volume: 0.8,
  musicVolume: 0.5,
  showFps: true,
  invertY: false,
  trafficDensity: 1.0,
  pedestrians: true,
};

const KEY = 'chaos-protocol-settings-v1';

export const settings = { ...DEFAULTS };
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  Object.assign(settings, saved);
} catch (e) { /* storage unavailable */ }

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
}

export function resetSettings() {
  Object.assign(settings, DEFAULTS);
  saveSettings();
}

// City layout constants (metres)
export const CITY = {
  NX: 11, NZ: 11,
  BLOCK: 72, // block size including sidewalk ring
  ROAD: 16,
  get PITCH() { return this.BLOCK + this.ROAD; },
  get HALF() { return (this.NX * this.PITCH) / 2; },
  SIDEWALK: 4,
  SEA_X: 600, // ocean starts here (east)
  BEACH_X: 520,
  RIVER_X0: -560, RIVER_X1: -510, // river channel (west)
  AIRPORT_X0: -1150, AIRPORT_X1: -580,
  HIGHWAY_Z: -540,
  HIGHWAY_X0: -1180, HIGHWAY_X1: 640,
  WORLD_MIN_X: -1250, WORLD_MAX_X: 900,
  WORLD_MIN_Z: -800, WORLD_MAX_Z: 650,
};

// Physics collision groups (membership << 16 | filter)
export const GROUP = {
  STATIC: 0x0001,
  DEBRIS: 0x0002,
  VEHICLE: 0x0004,
  PLAYER: 0x0008,
  PROP: 0x0010,
};
export function groups(member, filter) { return (member << 16) | filter; }
