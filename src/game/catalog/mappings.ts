import type { AssetSector, CityBuildingType, HexBuildingType } from '../types';
import { ASSET_ENTRY_LIST } from './assets';

/**
 * Building -> sector compatibility maps are generated from catalog entries,
 * never maintained as separate handwritten tables.
 */
export const HEX_BUILDING_TO_SECTOR: Record<HexBuildingType, AssetSector> = Object.fromEntries(
  ASSET_ENTRY_LIST.filter((e) => e.buildingKind === 'hex').map((e) => [e.buildingType, e.id])
) as Record<HexBuildingType, AssetSector>;

export const CITY_BUILDING_TO_SECTOR: Record<CityBuildingType, AssetSector> = Object.fromEntries(
  ASSET_ENTRY_LIST.filter((e) => e.buildingKind === 'city').map((e) => [e.buildingType, e.id])
) as Record<CityBuildingType, AssetSector>;

export const SECTOR_BY_BUILDING_TYPE: Partial<
  Record<HexBuildingType | CityBuildingType, AssetSector>
> = {
  ...HEX_BUILDING_TO_SECTOR,
  ...CITY_BUILDING_TO_SECTOR,
};
