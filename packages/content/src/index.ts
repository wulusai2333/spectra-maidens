import {
  ContentRegistry,
  registerBuiltinEmitters,
  registerBuiltinMotions,
  type CompiledCatalog,
} from '@danmaku/engine';
import { registerBulletRecipes } from './bullets';
import { registerCharacters } from './characters';
import { registerEnemies } from './enemies';
import { registerSynergies } from './synergies';
import { registerVisualCatalog } from './visuals';
import { registerWeapons } from './weapons';

/**
 * Single assembly point compiling all 6 orthogonal registries into a zero-allocation runtime catalog.
 */
export function buildDefaultCatalog(): CompiledCatalog {
  const registry = new ContentRegistry();
  registerBuiltinMotions(registry);
  registerBuiltinEmitters(registry);
  registerVisualCatalog(registry);
  registerBulletRecipes(registry);
  registerWeapons(registry);
  registerSynergies(registry);
  registerEnemies(registry);
  registerCharacters(registry);
  return registry.compile();
}

export { registerVisualCatalog, registerBulletRecipes, registerWeapons, registerSynergies, registerEnemies, registerCharacters };
