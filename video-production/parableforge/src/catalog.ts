// Everything a story may use. The schema validates against these lists, the Claude provider
// sends them in its prompt, and a test checks that the renderer and audio engine implement
// every entry.

export interface SceneInfo {
  id: string;
  description: string;
  spots: Record<string, string>;
  params: Record<string, string>;
}

export const SCENES: SceneInfo[] = [
  {
    id: 'kitchen_night',
    description:
      'Small kitchen at night. One hanging warm bulb, a table with a glowing laptop on the left, a sink counter under a night window on the right. Ground y=1380.',
    spots: {
      table_seat: 'seated at the table, x≈300, facing right',
      sink: 'standing at the sink, x≈830, facing right (back to the table)',
      table_stand: 'standing beside the table, x≈760, facing left (toward the seat)',
    },
    params: {
      laptop: 'screen glow 0..1; -1 removes the laptop (default 1)',
      teapot: '0/1 teapot on the table (default 0)',
      cups: '0..2 cups on the table (default 0)',
    },
  },
  {
    id: 'factory_floor',
    description:
      'Garment factory at night. Rows of sewing machines, flickering neon tubes, faceless background workers sewing. Ground y=1380.',
    spots: { machine_seat: 'seated at the front sewing machine, x≈360, facing right' },
    params: { workers: 'number of background workers 0–8 (default 8)', flicker: '0..1 neon flicker strength (default 0.4)' },
  },
  {
    id: 'night_bus',
    description: 'Inside the last bus at night. Seats, rain on the windows, streetlights streaking past. Ground y=1380.',
    spots: { seat: 'seated by the window, x≈540, facing right' },
    params: { speed: 'how fast lights pass 0..2 (default 1)', sway: '0..1 bus sway (default 0.5)' },
  },
  {
    id: 'rented_room',
    description:
      'Tiny rented room at night. Bare bulb, small table by a window, a family photo on the wall. Ground y=1380.',
    spots: { table_seat: 'seated at the table, x≈420, facing right' },
    params: { envelope: '0/1 envelope on the table (default 1)', notes: 'banknotes on the table 0–5 (default 2)' },
  },
  {
    id: 'storm_mountain',
    description:
      'Steep rocky slope at night in a storm. Cliff edge at the bottom-left above an abyss, a flat summit at the top-right. World is 1080x3000; the abyss lies below y=1600. Characters and the boulder move along the slope with s (0 = cliff edge, 1 = summit).',
    spots: { slope: 'on the slope; set the position with the track char.<id>.s' },
    params: {
      dawn: '0..1 sky turns to sunrise (default 0)',
      storm: '0..1 clouds and darkness (default 1)',
      boulderS: 'boulder position along the slope (default 0.3; animate with the track prop.boulder.s)',
      boulderR: 'boulder radius in px (default 165)',
      boulderVisible: '0/1 draw the boulder (default 1)',
      cracks: '0..1 how far the cracks have spread over the boulder (default 0.35)',
      boulderCrack: '0..1 glow inside the cracks (default 0)',
      boulderX: 'world x of the boulder centre; with boulderY it overrides boulderS (set by a physics-driven performance, not by stories)',
      boulderY: 'world y of the boulder centre (see boulderX)',
      boulderRot: 'boulder turn in radians (default: rolled distance / radius)',
      boulderDeferred: '0/1 skip the boulder in the background pass; the caller draws it later (default 0)',
    },
  },
  {
    id: 'void',
    description: 'Plain dark gradient for title cards.',
    spots: { center: 'x=540' },
    params: { glow: '0..1 warm centre glow (default 0.6)' },
  },
];

export const POSES = [
  'idle_stand',
  'idle_sit',
  'slump_stand',
  'slump_table',
  'plead_open_palms',
  'cry_face_in_hands',
  'look_down_sit',
  'wash_dishes',
  'pour_tea',
  'offer_cup',
  'sew',
  'sleep_seated',
  'count_money',
  'walk_determined',
  'crawl',
  'push_heavy',
  'push_strain',
  'brace_back',
  'kneel_brace',
  'power_stance',
  'push_triumph',
  'cling_edge',
  'hang',
  'fall',
] as const;

export const ACCESSORIES = ['cap', 'beard', 'brows', 'ponytail', 'bun', 'short_hair', 'apron', 'bandage'] as const;
export const HOLDS = ['none', 'teapot', 'cup', 'envelope', 'banknotes', 'dish', 'rice_bag', 'phone'] as const;
export const FACES = ['none', 'closed', 'closed_smile', 'closed_sad'] as const;
export const ARCHETYPES = ['elder', 'youth', 'everyman', 'rival', 'companion', 'parent', 'worker'] as const;

export const VFX = [
  'rain',
  'embers',
  'debris',
  'dust',
  'sky_lightning',
  'aura',
  'light_cracks',
  'lightning_arcs',
  'white_flash',
  'shake',
  'heartbeat_pulse',
  'god_rays',
] as const;

export const GRADES = ['neutral', 'warm_night', 'warm_room', 'cool_night', 'flashback_desat', 'storm_night', 'hell_slope', 'aura_peak', 'dawn'] as const;

export const MUSIC = [
  'none',
  'sparse_piano',
  'soft_piano',
  'silence_then_soft_chord',
  'flashback_pad',
  'low_drone_heartbeat',
  'heartbeat_only',
  'tension_pulse',
  'epic_rise',
  'impact_boom',
  'tail_pad',
] as const;

export const AMBIENCE = [
  'none',
  'kitchen_night',
  'factory_room',
  'bus_interior',
  'quiet_room',
  'storm',
  'wind_light',
  'dawn_air',
] as const;

export const SFX = [
  'dish_clink',
  'water_splash',
  'chair_scrape',
  'bubble_pop',
  'heartbeat',
  'paper_rustle',
  'coins',
  'tea_pour',
  'cup_set',
  'rock_scrape',
  'foot_slip',
  'rock_crumble',
  'boulder_roll',
  'impact_boom',
  'whoosh',
  'thunder',
  'riser',
  'power_surge',
  'bus_brake',
  'sewing_burst',
] as const;

export const TRANSITIONS = ['cut', 'dissolve', 'white_flash', 'match_cut'] as const;
export const FRAMINGS = ['wide', 'medium', 'close', 'extreme_close'] as const;
export const CAMERA_MOVES = ['static', 'push_in', 'pull_out', 'pan', 'tilt', 'shake'] as const;

export const sceneIds = SCENES.map((s) => s.id);

/** A compact text version of the catalog, used in LLM prompts. */
export function catalogText(): string {
  const scenes = SCENES.map(
    (s) =>
      `- ${s.id}: ${s.description}\n  spots: ${Object.entries(s.spots)
        .map(([k, v]) => `${k} (${v})`)
        .join('; ')}\n  params: ${Object.entries(s.params)
        .map(([k, v]) => `${k} = ${v}`)
        .join('; ')}`,
  ).join('\n');
  return [
    'SCENES:',
    scenes,
    `POSES: ${POSES.join(', ')}`,
    `ACCESSORIES (character props): ${ACCESSORIES.join(', ')}`,
    `HOLDS (item in the near hand): ${HOLDS.join(', ')}`,
    `FACES: ${FACES.join(', ')}`,
    `VFX: ${VFX.join(', ')}`,
    `GRADES: ${GRADES.join(', ')}`,
    `MUSIC: ${MUSIC.join(', ')}`,
    `AMBIENCE: ${AMBIENCE.join(', ')}`,
    `SFX: ${SFX.join(', ')}`,
    `TRANSITIONS: ${TRANSITIONS.join(', ')}`,
    `CAMERA MOVES: ${CAMERA_MOVES.join(', ')}`,
  ].join('\n');
}
