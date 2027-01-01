import type { PropertyEngineOps } from '../propertyEconomy';
import type { CityTurnSummary } from '../propertyEconomy';
import type { AssetConstruction, AssetConstructionKind, GameState, OwnerKey, PropertyAsset, RoadTier, SocialClassKey } from '../types';
import type { MoneyTransferRecord } from '../types';
import type { WalletRef } from '../money';
import type { FreshOutputRegistry } from '../warehouse';
import {
  createPropertyIntentCollector,
  recordPropertyIntent,
  type PropertyIntent,
  type PropertyIntentCollector,
} from './intents';
import { executeEconomicCommand } from '../commands/economy';
import type { CommandResult } from '../commands/types';

type Ops = PropertyEngineOps;

export interface PropertyIntentExecutorOptions {
  state: GameState;
  cityId: string;
  ledger?: MoneyTransferRecord[];
  freshOutput?: FreshOutputRegistry;
  summary?: CityTurnSummary;
  collector?: PropertyIntentCollector;
  onIntent?: (intent: PropertyIntent) => void;
}

/**
 * Applies a command result state without replacing object identities that callers
 * already hold (city/asset/tile references inside the running turn).
 */
function mergeCommandStateInPlace(target: GameState, nextState: GameState): void {
  const prevCities = target.cities ?? [];
  const prevCityById = new Map(prevCities.map((city) => [city.id, city]));
  const mergedCities = (nextState.cities ?? []).map((city) => {
    const existing = prevCityById.get(city.id);
    if (existing) {
      Object.assign(existing, city);
      return existing;
    }
    return city;
  });
  const prevAssets = target.assets ?? [];
  const prevAssetById = new Map(prevAssets.map((asset) => [asset.id, asset]));
  const mergedAssets = (nextState.assets ?? []).map((asset) => {
    const existing = prevAssetById.get(asset.id);
    if (existing) {
      Object.assign(existing, asset);
      return existing;
    }
    return asset;
  });
  const prevTiles = target.tiles ?? [];
  const mergedTiles = (nextState.tiles ?? []).map((tile, index) => {
    const existing = prevTiles[index];
    if (existing) {
      Object.assign(existing, tile);
      return existing;
    }
    return tile;
  });
  for (const key of Object.keys(nextState) as Array<keyof GameState>) {
    if (key === 'cities' || key === 'assets' || key === 'tiles') continue;
    (target as any)[key] = nextState[key];
  }
  target.cities = mergedCities;
  target.assets = mergedAssets;
  target.tiles = mergedTiles;
}

type AdvanceOpts = Parameters<Ops['advanceAssetConstruction']>[2];
type ConsumeMatOpts = Parameters<Ops['consumeAssetMaterialCost']>[10];
type ConsumeMatResult = ReturnType<Ops['consumeAssetMaterialCost']>;
type TransferBuilderOpts = Parameters<Ops['transferBuilderWages']>[5];
type TransferBuilderResult = ReturnType<Ops['transferBuilderWages']>;
type RefundBuilderOpts = Parameters<Ops['refundBuilderWages']>[5];
type RefundMatOpts = Parameters<Ops['refundMaterialCharges']>[5];
type CreateConstructionParams = Parameters<Ops['createAssetConstruction']>[1];
type CreateAssetParams = Parameters<Ops['createPropertyAsset']>[1];
type TradeEquityOpts = Parameters<Ops['tradeAssetEquity']>[5];
type TradeEquityResult = ReturnType<Ops['tradeAssetEquity']>;
type PoliceOpts = Parameters<Ops['attemptPoliceInvestmentForClass']>[3];
type PoliceResult = ReturnType<Ops['attemptPoliceInvestmentForClass']>;
type TransferOpts = Parameters<Ops['transfer']>[5];

/**
 * Executes PropertyIntent values against the existing economy helpers. The policy
 * layer only decides and emits intents; every credit/stock/asset mutation happens
 * here, through the same ledger-aware helpers used by the engine.
 */
export interface PropertyIntentExecutor {
  readonly intents: PropertyIntent[];
  readonly collector: PropertyIntentCollector;
  getCity(): NonNullable<GameState['cities'][number]>;
  transfer(
    from: WalletRef,
    to: WalletRef,
    amountCents: number,
    reason: string,
    options?: TransferOpts
  ): number;
  transferBuilderWages(
    payer: WalletRef,
    creditsCents: number,
    reason: string,
    options?: TransferBuilderOpts
  ): TransferBuilderResult;
  refundBuilderWages(
    payer: WalletRef,
    paidRes: TransferBuilderResult,
    reason: string,
    options?: RefundBuilderOpts
  ): ReturnType<Ops['refundBuilderWages']>;
  consumeAssetMaterialCost(
    owner: OwnerKey,
    sector: Parameters<Ops['consumeAssetMaterialCost']>[2],
    units: number,
    isOpening: boolean | undefined,
    x?: number,
    y?: number,
    prevUnits?: number,
    reserveRatio?: number,
    options?: ConsumeMatOpts
  ): ConsumeMatResult;
  refundMaterialCharges(
    payer: WalletRef,
    charges: Parameters<Ops['refundMaterialCharges']>[3],
    reason: string,
    options?: RefundMatOpts
  ): number;
  createAssetConstruction(params: CreateConstructionParams): AssetConstruction;
  advanceAssetConstruction(
    construction: AssetConstruction,
    params?: AdvanceOpts
  ): ReturnType<Ops['advanceAssetConstruction']>;
  removeConstruction(constructionId: string): void;
  removeConstructions(constructionIds: string[]): void;
  cancelAssetConstructionsForAsset(
    assetId: string,
    reason?: string,
    originFilter?: 'private_ai' | 'player'
  ): number;
  createPropertyAsset(params: CreateAssetParams): PropertyAsset;
  tradeAssetEquity(
    assetId: string,
    from: OwnerKey,
    to: OwnerKey,
    amountCents: number,
    options: TradeEquityOpts
  ): TradeEquityResult;
  returnInvestmentBufferCents(
    asset: PropertyAsset,
    amountCents: number,
    reasonPrefix: string,
    ledger?: MoneyTransferRecord[],
    diagnosticReason?: string
  ): number;
  buildRoadPath(
    path: [number, number][],
    tier: RoadTier,
    owner: OwnerKey,
    reason: string
  ): CommandResult;
  attemptPoliceInvestmentForClass(
    classKey: SocialClassKey,
    options: PoliceOpts
  ): PoliceResult;
  depositAssetBufferByOwner(
    asset: PropertyAsset,
    owner: OwnerKey,
    amountCents: number
  ): void;
  spendAssetBufferForUnits(
    asset: PropertyAsset,
    spentCents: number,
    paidCents: number,
    preSpendByOwner: Parameters<Ops['spendAssetBufferForUnits']>[3],
    liveOwners?: readonly OwnerKey[]
  ): ReturnType<Ops['spendAssetBufferForUnits']>;
  updateAsset(
    assetId: string,
    patch: {
      unitsDelta?: number;
      lastFundingSource?: string;
      lastExpandedTurn?: number;
      bufferIdleTurns?: number;
      coInvestCooldownUntilTurn?: number;
    },
    reason?: string
  ): void;
  updateConstruction(
    constructionId: string,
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
    >
  ): void;
  applyCoInvestment(params: {
    constructionId: string;
    construction?: AssetConstruction;
    assetId?: string;
    leadClass: SocialClassKey;
    ownerCredited: number;
    coInvestedCents: number;
    completed: boolean;
    appliedKeys: SocialClassKey[];
    spentByClass: Partial<Record<SocialClassKey, number>>;
  }): void;
  rememberInvestmentNeed(category: string, turn: number): void;
  foundCity(
    x: number,
    y: number,
    entryId: string,
    reason: string
  ): CommandResult;
}

export function createPropertyIntentExecutor(
  options: PropertyIntentExecutorOptions,
  ops: Ops
): PropertyIntentExecutor {
  const state = options.state;
  const cityId = options.cityId;
  const collector = options.collector ?? createPropertyIntentCollector(options.onIntent);
  const turn = state.turn ?? 1;
  const getCity = () => {
    const city = state.cities.find((c) => c.id === cityId);
    if (!city) throw new Error(`Intent executor: city ${cityId} not found`);
    return city;
  };
  const findAsset = (assetId: string): PropertyAsset => {
    const asset = state.assets.find((a) => a.id === assetId);
    if (!asset) throw new Error(`Intent executor: asset ${assetId} not found`);
    return asset;
  };
  const findConstruction = (constructionId: string): AssetConstruction => {
    const construction = (state.assetConstructions ?? []).find((c) => c.id === constructionId);
    if (!construction) throw new Error(`Intent executor: construction ${constructionId} not found`);
    return construction;
  };
  const emit = (intent: PropertyIntent) => recordPropertyIntent(collector, intent);

  const executor: PropertyIntentExecutor = {
    get intents() {
      return collector.intents;
    },
    collector,
    getCity,
    transfer(from, to, amountCents, reason, transferOptions) {
      emit({
        kind: 'transferCredits',
        from,
        to,
        amountCents,
        reason,
        capToAvailable: transferOptions?.capToAvailable,
      });
      return ops.transfer(state, from, to, amountCents, reason, transferOptions);
    },
    transferBuilderWages(payer, creditsCents, reason, payOptions) {
      const city = getCity();
      emit({
        kind: 'payBuilderWages',
        cityId: city.id,
        payer,
        creditsCents,
        reason,
        capToAvailable: payOptions?.capToAvailable,
      });
      return ops.transferBuilderWages(state, city, payer, creditsCents, reason, payOptions);
    },
    refundBuilderWages(payer, paidRes, reason, refundOptions) {
      const city = getCity();
      emit({
        kind: 'refundBuilderWages',
        cityId: city.id,
        payer,
        reason,
        paidCents: paidRes.paidCents,
      });
      return ops.refundBuilderWages(state, city, payer, paidRes, reason, refundOptions);
    },
    consumeAssetMaterialCost(
      owner,
      sector,
      units,
      isOpening,
      x,
      y,
      prevUnits,
      reserveRatio,
      materialOptions
    ) {
      const city = getCity();
      emit({
        kind: 'consumeMaterials',
        cityId: city.id,
        owner,
        sector,
        units,
        isOpening: Boolean(isOpening),
        x: x ?? city.x,
        y: y ?? city.y,
        prevUnits: prevUnits ?? 0,
        reserveRatio: reserveRatio ?? 1,
        reason: materialOptions?.reason,
      });
      return ops.consumeAssetMaterialCost(
        city,
        owner,
        sector,
        units,
        isOpening,
        state,
        x,
        y,
        prevUnits,
        reserveRatio,
        materialOptions
      );
    },
    refundMaterialCharges(payer, charges, reason, refundOptions) {
      const city = getCity();
      emit({
        kind: 'refundMaterials',
        cityId: city.id,
        payer,
        reason,
        chargeCount: charges?.length ?? 0,
      });
      return ops.refundMaterialCharges(state, city, payer, charges, reason, refundOptions);
    },
    createAssetConstruction(params) {
      emit({
        kind: 'createConstruction',
        cityId: params.cityId,
        constructionKind: params.kind,
        sector: params.sector,
        owner: params.owner,
        assetId: params.assetId,
        targetUnits: params.targetUnits,
      });
      return ops.createAssetConstruction(state, params);
    },
    advanceAssetConstruction(construction, params) {
      if (!params?.dryRun) {
        emit({
          kind: 'advanceConstruction',
          constructionId: construction.id,
          dryRun: false,
          maxBudgetCents: params?.maxBudgetCents,
          requireMinFirstInstallment: params?.requireMinFirstInstallment,
        });
      }
      return ops.advanceAssetConstruction(state, construction, params);
    },
    removeConstruction(constructionId) {
      emit({ kind: 'removeConstruction', constructionId });
      state.assetConstructions = (state.assetConstructions ?? []).filter(
        (item) => item.id !== constructionId
      );
    },
    removeConstructions(constructionIds) {
      if (constructionIds.length === 0) return;
      emit({ kind: 'removeConstructions', constructionIds: [...constructionIds] });
      const idSet = new Set(constructionIds);
      state.assetConstructions = (state.assetConstructions ?? []).filter(
        (item) => !idSet.has(item.id)
      );
    },
    cancelAssetConstructionsForAsset(assetId, reason, originFilter) {
      emit({ kind: 'cancelAssetConstructions', assetId, reason: reason ?? '', originFilter });
      return ops.cancelAssetConstructionsForAsset(state, assetId, reason, originFilter);
    },
    createPropertyAsset(params) {
      emit({
        kind: 'createAsset',
        cityId: params.cityId,
        sector: params.sector,
        hexId: params.hexId,
        units: params.units,
        fundingSource: params.lastFundingSource,
      });
      return ops.createPropertyAsset(state, params);
    },
    tradeAssetEquity(assetId, from, to, amountCents, equityOptions) {
      emit({
        kind: 'tradeAssetEquity',
        assetId,
        fromOwner: from,
        toOwner: to,
        amountCents,
        reason: equityOptions?.reason ?? '',
        preview: false,
      });
      return ops.tradeAssetEquity(state, assetId, from, to, amountCents, equityOptions);
    },
    returnInvestmentBufferCents(asset, amountCents, reasonPrefix, ledger, diagnosticReason) {
      emit({
        kind: 'returnInvestmentBuffer',
        assetId: asset.id,
        amountCents,
        reasonPrefix,
        diagnosticReason,
      });
      return ops.returnInvestmentBufferCents(
        state,
        getCity(),
        asset,
        amountCents,
        reasonPrefix,
        ledger,
        diagnosticReason
      );
    },
    buildRoadPath(path, tier, owner, reason) {
      const city = getCity();
      emit({
        kind: 'buildRoadPath',
        cityId: city.id,
        path,
        tier,
        owner,
        reason,
      });
      const activeLedger = options.ledger ?? state.lastTransferLedger;
      const ledgerRef = activeLedger ?? (state.lastTransferLedger = []);
      const beforeLen = ledgerRef.length;
      const prevLastLedger = state.lastTransferLedger;
      state.lastTransferLedger = ledgerRef;
      const res = executeEconomicCommand(
        state,
        city.owner,
        { type: 'BUILD_ROAD_PATH', path, tier, owner },
        { source: 'ai' }
      );
      state.lastTransferLedger = prevLastLedger;
      if (!res.ok) return res;
      const appended = res.state.lastTransferLedger ?? ledgerRef;
      const newEntries = appended.slice(beforeLen);
      mergeCommandStateInPlace(state, res.state);
      if (options.ledger) {
        options.ledger.push(...newEntries);
        state.lastTransferLedger = options.ledger;
      } else if (appended !== ledgerRef) {
        ledgerRef.push(...newEntries);
        state.lastTransferLedger = ledgerRef;
      }
      return res;
    },
    attemptPoliceInvestmentForClass(classKey, policeOptions) {
      emit({
        kind: 'runPoliceInvestment',
        cityId: getCity().id,
        classKey,
        extraUnitsAddedThisTurn: policeOptions.extraUnitsAddedThisTurn,
      });
      return ops.attemptPoliceInvestmentForClass(state, getCity(), classKey, policeOptions);
    },
    depositAssetBufferByOwner(asset, owner, amountCents) {
      emit({
        kind: 'depositAssetBuffer',
        assetId: asset.id,
        owner,
        amountCents,
      });
      ops.depositAssetBufferByOwner(asset, owner, amountCents, getCity());
    },
    spendAssetBufferForUnits(asset, spentCents, paidCents, preSpendByOwner, liveOwners) {
      emit({
        kind: 'spendAssetBuffer',
        assetId: asset.id,
        spentCents,
        paidCents,
      });
      return ops.spendAssetBufferForUnits(asset, spentCents, paidCents, preSpendByOwner, getCity(), liveOwners);
    },
    updateAsset(assetId, patch, reason) {
      emit({
        kind: 'updateAsset',
        assetId,
        ...patch,
        reason,
      });
      const asset = findAsset(assetId);
      if (patch.unitsDelta !== undefined) asset.units += patch.unitsDelta;
      if (patch.lastFundingSource !== undefined) asset.lastFundingSource = patch.lastFundingSource;
      if (patch.lastExpandedTurn !== undefined) asset.lastExpandedTurn = patch.lastExpandedTurn;
      if (patch.bufferIdleTurns !== undefined) asset.bufferIdleTurns = patch.bufferIdleTurns;
      if (patch.coInvestCooldownUntilTurn !== undefined) {
        asset.coInvestCooldownUntilTurn = patch.coInvestCooldownUntilTurn;
      }
    },
    updateConstruction(constructionId, patch) {
      emit({ kind: 'updateConstruction', constructionId, patch });
      const construction = findConstruction(constructionId);
      for (const [key, value] of Object.entries(patch)) {
        (construction as any)[key] = value;
      }
    },
    applyCoInvestment(params) {
      emit({
        kind: 'applyCoInvestment',
        constructionId: params.constructionId,
        assetId: params.assetId,
        leadClass: params.leadClass,
        coInvestedCents: params.coInvestedCents,
        completed: params.completed,
        appliedKeys: [...params.appliedKeys],
        spentByClass: { ...params.spentByClass },
      });
      const c =
        (state.assetConstructions ?? []).find((item) => item.id === params.constructionId) ??
        params.construction;
      if (!c) return;
      const leadClass = params.leadClass;
      if (params.coInvestedCents > 0) {
        c.contributionsCents[leadClass] = params.ownerCredited - params.coInvestedCents;
        for (const ck of params.appliedKeys) {
          const share = params.spentByClass[ck] ?? 0;
          if (share > 0) {
            c.contributionsCents[ck] =
              Math.max(0, Math.trunc(c.contributionsCents[ck] ?? 0)) + share;
          }
        }
        if (params.completed && params.assetId) {
          const asset = findAsset(params.assetId);
          const eq = asset.equityCents;
          eq[leadClass] = Math.max(0, Math.trunc(eq[leadClass] ?? 0)) - params.coInvestedCents;
          for (const ck of params.appliedKeys) {
            const share = params.spentByClass[ck] ?? 0;
            if (share > 0) eq[ck] = Math.max(0, Math.trunc(eq[ck] ?? 0)) + share;
          }
          asset.lastFundingSource = 'investPool:co-invest';
        }
        c.hasCoInvestors = true;
      }
    },
    foundCity(x, y, entryId, reason) {
      const city = getCity();
      emit({
        kind: 'foundCity',
        x,
        y,
        entryId,
        cityId: city.id,
        reason,
      });
      const res = executeEconomicCommand(
        state,
        city.owner,
        { type: 'FOUND_CITY', x, y, entryId },
        { source: 'ai' }
      );
      if (res.ok && res.state !== state) {
        mergeCommandStateInPlace(state, res.state);
      }
      return res;
    },
    rememberInvestmentNeed(category, rememberTurn) {
      const city = getCity();
      if (!city.investNeedRepeat) city.investNeedRepeat = {};
      const prev = city.investNeedRepeat[category];
      const streak = prev && prev.lastTurn >= rememberTurn - 1 ? prev.streak + 1 : 1;
      emit({
        kind: 'rememberInvestmentNeed',
        cityId: city.id,
        category,
        turn: rememberTurn,
        streak,
      });
      city.investNeedRepeat[category] = { streak, lastTurn: rememberTurn };
      for (const [k, v] of Object.entries(city.investNeedRepeat)) {
        if (!v || rememberTurn - v.lastTurn > 4) delete city.investNeedRepeat[k];
      }
    },
  };
  void turn;
  return executor;
}


