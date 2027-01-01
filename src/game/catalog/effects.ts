import type { AssetEntry, EffectId, EffectSpec, OutputKey } from './types';

export const EFFECT_META: Record<EffectId, { label: string }> = {
  ruinRecycling: { label: 'Переработка руин' },
  forestTimberFuel: { label: 'Сжигание древесины в энергию' },
  forestTimberCoal: { label: 'Выжиг угля из древесины' },
  renewableEnergy: { label: 'Неисчерпаемая энергия' },
  fuelEnergyPlant: { label: 'Топливная электростанция' },
  nuclearEnergyPlant: { label: 'Атомная электростанция' },
  depositExtraction: { label: 'Добыча месторождения' },
  deepExtraction: { label: 'Глубинная добыча' },
  fertileAgriculture: { label: 'Сельское хозяйство' },
  closedAgriculture: { label: 'Закрытое земледелие (гидропоника)' },
  waterExtraction: { label: 'Водоснабжение' },
  urbanHeating: { label: 'Городское отопление' },
  policeService: { label: 'Полицейская служба' },
  healthService: { label: 'Медицинская служба' },
  entertainmentService: { label: 'Культура и досуг' },
  housingCapacity: { label: 'Жилищная вместимость' },
  logisticsHub: { label: 'Логистический узел' },
  storageBonus: { label: 'Складская вместимость' },
  defenseOutpost: { label: 'Оборона гекса' },
  consumerGoodsFactory: { label: 'Производство товаров' },
  hitechFactory: { label: 'Производство Hi-Tech' },
  cityBuilding: { label: 'Городское здание' },
};

export function hasEffect(entry: Pick<AssetEntry, 'effects'>, id: EffectId): boolean {
  return entry.effects.some((e) => e.id === id);
}

export function getEffect(
  entry: Pick<AssetEntry, 'effects'>,
  id: EffectId
): EffectSpec | undefined {
  return entry.effects.find((e) => e.id === id);
}

export function getEffectNumber(
  entry: Pick<AssetEntry, 'effects'>,
  id: EffectId,
  param: string,
  fallback = 0
): number {
  const value = getEffect(entry, id)?.params?.[param];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Output per unit from the catalog, falling back to legacy output fields. */
export function getAssetOutputPerUnit(entry: AssetEntry, key: OutputKey): number {
  return entry.io.outputsPerUnit[key] ?? 0;
}

export function getEntryEnergyTariffCents(entry: AssetEntry): number {
  return entry.serviceTariffCentsPerUnit ?? 0;
}
