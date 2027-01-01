import type {
  AssetConstruction,
  AssetConstructionKind,
  AssetSector,
  City,
  EquityMap,
  GameState,
  OwnerKey,
  PhysicalResourceKey,
  SocialClassKey,
} from '../types';
import type { WalletRef } from '../money';

/** Serialisable description of one economic intent emitted by the legacy policy. */
export type PropertyIntent =
  | {
      kind: 'transferCredits';
      from: WalletRef;
      to: WalletRef;
      amountCents: number;
      reason: string;
      capToAvailable?: boolean;
    }
  | {
      kind: 'payBuilderWages';
      cityId: string;
      payer: WalletRef;
      creditsCents: number;
      reason: string;
      capToAvailable?: boolean;
    }
  | {
      kind: 'refundBuilderWages';
      cityId: string;
      payer: WalletRef;
      reason: string;
      paidCents: number;
    }
  | {
      kind: 'consumeMaterials';
      cityId: string;
      owner: OwnerKey;
      sector: AssetSector;
      units: number;
      isOpening: boolean;
      x: number;
      y: number;
      prevUnits: number;
      reserveRatio: number;
      reason?: string;
    }
  | {
      kind: 'refundMaterials';
      cityId: string;
      payer: WalletRef;
      reason: string;
      chargeCount: number;
    }
  | {
      kind: 'createConstruction';
      cityId: string;
      constructionKind: AssetConstructionKind;
      sector: AssetSector;
      owner: OwnerKey;
      assetId?: string;
      targetUnits: number;
    }
  | {
      kind: 'advanceConstruction';
      constructionId: string;
      dryRun?: boolean;
      maxBudgetCents?: number;
      requireMinFirstInstallment?: boolean;
    }
  | { kind: 'removeConstruction'; constructionId: string }
  | { kind: 'removeConstructions'; constructionIds: string[] }
  | {
      kind: 'cancelAssetConstructions';
      assetId: string;
      reason: string;
      originFilter?: 'private_ai' | 'player';
    }
  | {
      kind: 'createAsset';
      cityId: string;
      sector: AssetSector;
      hexId: string | null;
      units: number;
      fundingSource?: string;
    }
  | {
      kind: 'tradeAssetEquity';
      assetId: string;
      fromOwner: OwnerKey;
      toOwner: OwnerKey;
      amountCents: number;
      reason: string;
      preview: boolean;
    }
  | {
      kind: 'returnInvestmentBuffer';
      assetId: string;
      amountCents: number;
      reasonPrefix: string;
      diagnosticReason?: string;
    }
  | {
      kind: 'buildRoadPath';
      cityId: string;
      path: [number, number][];
      tier: import('../types').RoadTier;
      owner: OwnerKey;
      reason: string;
    }
  | {
      kind: 'runPoliceInvestment';
      cityId: string;
      classKey: SocialClassKey;
      extraUnitsAddedThisTurn: number;
    }
  | {
      kind: 'depositAssetBuffer';
      assetId: string;
      owner: OwnerKey;
      amountCents: number;
    }
  | {
      kind: 'spendAssetBuffer';
      assetId: string;
      spentCents: number;
      paidCents: number;
    }
  | {
      kind: 'updateAsset';
      assetId: string;
      unitsDelta?: number;
      lastFundingSource?: string;
      lastExpandedTurn?: number;
      bufferIdleTurns?: number;
      coInvestCooldownUntilTurn?: number;
      reason?: string;
    }
  | {
      kind: 'updateConstruction';
      constructionId: string;
      patch: Partial<
        Pick<
          AssetConstruction,
          | 'status'
          | 'waitReason'
          | 'stalledTurns'
          | 'frozenTurns'
          | 'coInvestMaterialBlockedTurn'
          | 'coInvestMaterialBlockedResource'
          | 'coInvestMaterialBlockedPriceCents'
          | 'coInvestMaterialBlockedAvailUnits'
          | 'coInvestCooldownUntilTurn'
        >
      >;
    }
  | {
      kind: 'applyCoInvestment';
      constructionId: string;
      assetId?: string;
      leadClass: SocialClassKey;
      coInvestedCents: number;
      completed: boolean;
      appliedKeys: SocialClassKey[];
      spentByClass: Partial<Record<SocialClassKey, number>>;
    }
  | {
      kind: 'rememberInvestmentNeed';
      cityId: string;
      category: string;
      turn: number;
      streak: number;
    }
  | {
      kind: 'foundCity';
      x: number;
      y: number;
      entryId: string;
      cityId: string;
      reason: string;
    };

export interface PropertyIntentJournalEntry {
  turn: number;
  cityId: string;
  intent: PropertyIntent;
}

export interface PropertyIntentCollector {
  intents: PropertyIntent[];
  onIntent?: (intent: PropertyIntent) => void;
}

export function createPropertyIntentCollector(
  onIntent?: (intent: PropertyIntent) => void
): PropertyIntentCollector {
  return { intents: [], onIntent };
}

export function recordPropertyIntent(
  collector: PropertyIntentCollector,
  intent: PropertyIntent
): void {
  collector.intents.push(intent);
  collector.onIntent?.(intent);
}

export type TransferIntent = Extract<PropertyIntent, { kind: 'transferCredits' }>;

export type PropertyPolicyContext = {
  state: GameState;
  city: City;
  turn: number;
};
