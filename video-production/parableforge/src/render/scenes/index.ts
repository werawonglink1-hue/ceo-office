import type { Scene } from './types.ts';
import { factoryFloor } from './factory_floor.ts';
import { kitchenNight } from './kitchen_night.ts';
import { nightBus } from './night_bus.ts';
import { rentedRoom } from './rented_room.ts';
import { stormMountain } from './storm_mountain.ts';
import { voidScene } from './void.ts';

const REGISTRY = new Map<string, Scene>();

export function registerScene(s: Scene): void {
  REGISTRY.set(s.id, s);
}

[kitchenNight, factoryFloor, nightBus, rentedRoom, stormMountain, voidScene].forEach(registerScene);

export function getScene(id: string): Scene {
  const s = REGISTRY.get(id);
  if (!s) throw new Error(`Scene "${id}" is not implemented`);
  return s;
}

export function sceneRegistryIds(): string[] {
  return [...REGISTRY.keys()];
}
