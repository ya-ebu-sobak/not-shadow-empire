import type { AssetSector } from '../types';
import { ASSET_ENTRIES } from './assets';
import { hasEffect } from './effects';
import type { AssetEntry } from './types';

export interface AssetCatalogIndexes {
  /** Entries in catalog declaration order (Object.values(ASSET_ENTRIES) order). */
  entries: AssetEntry[];
  /** Entries that produce a given catalog output key. */
  byOutput: Map<string, AssetEntry[]>;
  /** Entries that consume a given catalog input key. */
  byInput: Map<string, AssetEntry[]>;
  /** Entries with a positive energy output. */
  energyProducers: AssetEntry[];
  /** Output key that matches each energy producer's energyProdPerUnit. */
  energyOutputKey: string | null;
  /** Sectors whose catalog effects provide housing capacity. */
  housingSectors: Set<AssetSector>;
}

let cachedIndexes: AssetCatalogIndexes | null = null;
let cachedSignature = '';

function catalogSignature(): string {
  const keys = Object.keys(ASSET_ENTRIES);
  let signature = String(keys.length);
  for (const key of keys) {
    const entry = (ASSET_ENTRIES as Record<string, AssetEntry>)[key];
    signature += `|${key}:${entry?.id ?? ''}`;
  }
  return signature;
}

/**
 * Builds catalog lookup tables once and reuses them until the catalog shape
 * changes (runtime synthetic entries in tests invalidate the cache).
 */
export function getAssetCatalogIndexes(): AssetCatalogIndexes {
  const signature = catalogSignature();
  if (cachedIndexes && signature === cachedSignature) return cachedIndexes;

  const entries = Object.values(ASSET_ENTRIES);
  const byOutput = new Map<string, AssetEntry[]>();
  const byInput = new Map<string, AssetEntry[]>();
  const energyProducers: AssetEntry[] = [];
  const housingSectors = new Set<AssetSector>();
  let energyOutputKey: string | null = null;

  for (const entry of entries) {
    const outputKeys = new Set<string>(Object.keys(entry.io?.outputsPerUnit ?? {}));
    if (entry.outputResource) outputKeys.add(entry.outputResource);
    for (const key of outputKeys) {
      const list = byOutput.get(key);
      if (list) list.push(entry);
      else byOutput.set(key, [entry]);
    }
    for (const key of Object.keys(entry.io?.inputsPerUnit ?? {})) {
      const list = byInput.get(key);
      if (list) list.push(entry);
      else byInput.set(key, [entry]);
    }
    if ((entry.io?.energyProdPerUnit ?? 0) > 0) {
      energyProducers.push(entry);
      if (!energyOutputKey) {
        for (const [key, value] of Object.entries(entry.io.outputsPerUnit ?? {})) {
          if (typeof value === 'number' && Math.abs(value - entry.io.energyProdPerUnit) < 1e-6) {
            energyOutputKey = key;
            break;
          }
        }
      }
    }
    if (hasEffect(entry, 'housingCapacity')) housingSectors.add(entry.id);
  }

  cachedIndexes = {
    entries,
    byOutput,
    byInput,
    energyProducers,
    energyOutputKey,
    housingSectors,
  };
  cachedSignature = signature;
  return cachedIndexes;
}

export function getEntriesProducingOutput(key: string): readonly AssetEntry[] {
  return getAssetCatalogIndexes().byOutput.get(key) ?? [];
}

export function getEntriesConsumingInput(key: string): readonly AssetEntry[] {
  return getAssetCatalogIndexes().byInput.get(key) ?? [];
}

export function getEnergyProducerEntries(): readonly AssetEntry[] {
  return getAssetCatalogIndexes().energyProducers;
}

export function getEnergyOutputKey(): string | null {
  return getAssetCatalogIndexes().energyOutputKey;
}

export function getHousingSectors(): ReadonlySet<AssetSector> {
  return getAssetCatalogIndexes().housingSectors;
}
