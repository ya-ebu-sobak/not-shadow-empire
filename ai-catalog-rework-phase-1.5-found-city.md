# Фаза 1.5 — Основание новых городов (FOUND_CITY)

Статус: план согласован с пользователем, готов к реализации с чистого контекста.
Дата: 2026-12-31.
Связанный документ: `ai-catalog-rework-plan.md` (общий план переделки экономического ИИ). Фаза 1 (каталог), фаза 2 (commands/AgentView), фаза 3A/3B (планировщик) в репозитории уже есть — фаза 1.5 реализуется поверх них.

---

## 0. Быстрый старт для нового контекста

Перед кодом прочитать:
- `AGENTS.md` (правила репозитория: консервация денег, дрейф 0, не менять существующие тесты, `npm run lint`, `npm run build`).
- Этот файл целиком.
- Ключевые точки кода:
  - `src/game/types.ts` — `City`, `GameState`, `GameAction`, `HexTile`, `SocialClassKey`.
  - `src/game/planetGen.ts` — `makeInitialCity` (приватная), стартовые города.
  - `src/game/logistics.ts` — `assignRegions`, `runAutomaticCityOrders`, `findLogisticsRoute`, `reclaimTerritory`.
  - `src/game/reducer.ts` — `createSetupState`, `startGameState`, `applyAction`/switch по `GameAction`.
  - `src/game/commands/types.ts`, `src/game/commands/economy/index.ts`, `commands/economy/shared.ts`, `commands/economy/construction.ts`, `commands/economy/admin.ts`.
  - `src/game/catalog/types.ts`, `catalog/requirements.ts`, `catalog/assets.ts`, `catalog/needs.ts`, `catalog/effects.ts`.
  - `src/game/ai/planner.ts`, `ai/intents.ts`, `ai/intentExecutor.ts`, `ai/profiles.ts`, `ai/view.ts`, `ai/journal.ts`.
  - `src/game/economy.ts` — `applyEconomyTurn`, `advanceConstructionTurn`, миграция, потребление, выплаты (settlement).
  - `src/game/propertyEconomy.ts` — `buyEssentialGood` (экстренный паёк), `createPropertyAsset`, `evaluateAssetSite`, `seedInitialAssetsFromWorld`.
  - `src/game/money.ts` — `WalletRef`, `transfer`, `ensureCityClasses`, `applyCityPopDelta`, `syncCityPopFromClasses`, `ensureStateMoneyCents`.
  - `src/game/warehouse.ts` — `makeEmptyWarehouse`, `addResourceToCityWarehouse`, `tradeStockAtomic`, `getWarehouseTotal`, `toStockUnits`/`fromStockUnits`.
  - `src/game/commands/economy/shared.ts` — `reserveProjectMaterialsInSectorCity`, `payBuilderWages`, `refundProjectWithWages`, `findRegionCityForTile`.
  - `src/App.tsx` — `normalizeGameState`, `dispatch`, `roadTool` (образец режима выбора на карте), `HexContextMenu`.
  - `src/components/HexContextMenu.tsx`, `HexInspector.tsx`, `HexMapCanvas.tsx`.
  - `src/game/catalog.test.ts`, `phase3b.test.ts`, `aiRuntime.test.ts`, `commandsParity.test.ts`, `economyAudit.test.ts` — стиль тестов и фикстуры (`createSetupState`/`startGameState`).
  - `package.json` — `npm test` перечисляет тестовые файлы; новый тестовый файл нужно добавить в этот список.

Важно: `BUILD_CITY` (`{ type: 'BUILD_CITY'; cityId; building; material }`) — это строительство городских зданий (сейчас `handleBuildCity` — заглушка). Новый город основывается **другой** командой `FOUND_CITY`.

---

## 1. Итоговые решения (согласованы, менять не нужно)

1. **Основание — стройка N ходов** (`buildTurns` в каталоге). На старте создаётся проект в `state.foundCityProjects`: материалы резервируются, кредиты платятся строителям через ledger, население резервируется из донора. Город создаётся по завершении. Отмена — возврат неиспользованных материалов/запаса и возврат населения; уже выплаченные зарплаты остаются у строителей. Дрейф денег 0.
2. **Платит только казна фракции.** Кредиты — `state`-кошелёк через `payBuilderWages` (перевод жителям/строителям, ledger). Материалы и стартовый запас — `reserveProjectMaterialsInSectorCity` (state-доля города-якоря; если включена автозакупка — казна покупает у частников с проводкой в ledger). Частные классы и нейтралы основание не финансируют.
3. **Население — фиксированное `popRequired` из доноров.** Донор(ы): ближайшие свои города с запасом выше минимума (`pop ≥ minDonorPop`, `workers ≥ minDonorWorkers`), при нехватке — добор из следующих по близости. Доли классов переносятся пропорционально с точным сохранением суммы (largest remainder). Кошельки: переселенцы уносят равную долю (%) кошелька своего класса — при завершении переводится пропорциональная доля кошелька класса донора в кошелёк класса нового города через `transfer()` (ledger). Инвестпулы остаются в доноре. Сохранение денег точное.
4. **Площадка — только своя территория.** Любая клетка, `tile.owner === faction`, кроме клетки города/деревни, клетки с активом, защищённого ядра другого города и т.п. (см. требования). Ничейную землю не основываем; там ничего не делаем. Вода/плодородие/ресурсы/руины/дорога — не жёсткие требования, а оценка ИИ и предупреждения в превью.
5. **Регионы — переразметка по ближайшему городу + защита критичных клеток.** Детерминированно; существующие города не теряют критичные клетки/активы молча; в превью — какие клетки и от каких городов переходят + предупреждения.
6. **Лимитов нет:** ни максимума городов, ни кулдауна. Естественные ограничители: минимум донора, казна, потребность `expansion` у ИИ.
7. **Стартовый пакет (bootstrap):**
   - запас еды/воды на `supplyTurns` (нормы движка: еда `2/1000 чел./ход`, вода `1/1000 чел./ход` без реки) физически переносится из state-склада города-якоря (или докупается казной через ledger) и кладётся в state-склад нового города;
   - стартовый набор публичных активов/зданий из каталога (рабочие места/местное производство) входит в стоимость; стартовые активы получают стартовый cash-буфер из казны через ledger (явно, в превью);
   - временные «подъёмные»: казна N ходов платит гражданам нового города через ledger (`state → classWallet` пропорционально населению классов), статус `city.bootstrapSupport`; зарплатные ставки и миграционные правила не меняются;
   - на время bootstrap у нового города включены обычные `autoOrderConfig` и (если `essentialSupplySharePct > 0`) `stateEssentialSupplyEnabled/SharePct`; по истечении всё возвращается к значениям, сохранённым в `bootstrapSupport`;
   - в превью — сроки, суммы, расход казны, предупреждения (нет воды/реки, нет подходящей клетки под еду, нет маршрута снабжения, нет работы после bootstrap и т.п.).
8. **Инициализация:** общий конструктор города (вынесенный из `makeInitialCity`), уникальный `city.id` (`city-<nextCityId>`), имя через seeded RNG, совместимость сохранений и `normalizeGameState`. RNG-последовательность стартовой генерации не меняется.
9. **Каталог и команда:** `FoundCityEntry` (и `FoundCityProject`), новые `RequirementSpec`, `FOUND_CITY` и `CANCEL_FOUND_CITY` в `GameAction` и `EconomicCommandAction`, `evaluateFoundCity` — единый источник валидности/стоимости/превью для игрока, ИИ, UI и команды.
10. **UI:** «Основать город» в `HexContextMenu`/`HexInspector`, режим подсветки подходящих своих клеток, панель предпросмотра с подтверждением, отмена активного проекта.
11. **ИИ:** вариант `foundCity` только для профиля `public` (государство ИИ-фракции; не private/neutral/autopilot), потребность `expansion`, оценка площадки по данным каталога (плодородие, вода, ресурсы, руины, дорога, расстояние, безопасность), журнал решений, вызов той же команды через intent executor.
12. **Тесты:** валидность = превью = факт; списание/перенос без дрейфа; отмена/возврат; защита регионов; сохранение/загрузка + `normalizeGameState`; детерминизм; паритет игрок/ИИ; синтетическая запись каталога; город выживает в bootstrap без голода/смертей.

---

## 2. Модель данных и каталог

### 2.1 `RequirementSpec` (`src/game/catalog/types.ts`)

Добавить виды:
```ts
| { kind: 'ownedByFaction' }                       // tile.owner === ctx.faction
| { kind: 'noSettlement' }                         // на клетке нет города/деревни
| { kind: 'minDistanceFromCity'; distance: number }// до ближайшего города (любого) >= distance
```
`RequirementContext` в `catalog/requirements.ts` расширить:
- `state?: Pick<GameState, 'tiles' | 'width' | 'height' | 'riverEdges' | 'cities' | 'assets' | 'villages'>`
- `faction?: number`
- `excludeCityId?: string` (для проверки «до ближайшего города, кроме самого нового/якоря» при необходимости)
Реализовать предикаты в `REQUIREMENT_REGISTRY`. Для `minDistanceFromCity` использовать `hexDistance` с `state.width`. Для `noSettlement` проверять `state.cities` и `state.villages` по координатам клетки. `ownedByFaction` — по `ctx.faction`.

### 2.2 `FoundCityEntry` (`src/game/catalog/foundCity.ts` + тип в `catalog/types.ts`)

```ts
export interface FoundCityEntry {
  id: string;                       // 'default'
  name: string;                     // отображаемое имя
  requirements: RequirementSpec[];  // placement-требования (см. дефолт ниже)
  costs: {
    creditsCents: number;           // кредитная часть (идёт строителям через ledger)
    materials: Partial<Record<PhysicalResourceKey, number>>; // материалы строительства
    buildTurns: number;
  };
  population: {
    required: number;               // сколько человек переселяется
    minDonorPop: number;            // донор оставляет минимум
    minDonorWorkers: number;        // и минимум workers
  };
  bootstrap: {
    supplyTurns: number;            // на сколько ходов запас
    suppliesPer1kPopPerTurn: Partial<Record<PhysicalResourceKey, number>>; // food: 2, water: 1
    allowanceTurns: number;         // срок «подъёмных»
    allowanceCentsPerTurn: number;  // сумма в ход (из казны гражданам)
    essentialSupplySharePct: number;// 0..100; 0 = не включать госснабжение
  };
  starter: {
    buildings?: Partial<Record<CityBuildingType, number>>;
    assets?: Array<{
      sector: AssetSector;          // например truck_station, farm, water
      units: number;                // стартовые юниты (обычно 1)
      searchRadius?: number;        // где искать клетку в регионе нового города (0 = только клетка города)
    }>;
  };
}
export const FOUND_CITY_ENTRIES: Record<string, FoundCityEntry>;
export const DEFAULT_FOUND_CITY_ENTRY_ID = 'default';
```
Дефолтные требования:
```ts
requirements: [
  { kind: 'ownedByFaction' },
  { kind: 'noSettlement' },
  { kind: 'terrain', anyOf: [1, 2, 3, 5] }, // суша/проходимая (не вода 0, не горы 4, не...; сверить с TERRAIN_MOVE_COST < 9)
  { kind: 'minDistanceFromCity', distance: 4 },
]
```
(реальные проходимые terrain — те, у которых `TERRAIN_MOVE_COST < 9`; не включать воду/горы/ледник/непроходимые; проверить `constants.ts`/`hexMath.ts`).

Предварительные числа (тюнить тестами/балансом, все — только в каталоге):
- `population.required = 6000`, `minDonorPop = 5000`, `minDonorWorkers = 200`;
- `costs.buildTurns = 4`;
- `bootstrap.supplyTurns = 5`, `suppliesPer1kPopPerTurn = { food: 2, water: 1 }`;
- `bootstrap.allowanceTurns = 4`, `allowanceCentsPerTurn` — подобрать (порядок: поддержка базового потребления/небольшой доход на 6000 чел.; в каталоге);
- `bootstrap.essentialSupplySharePct = 100`;
- `starter.assets`: минимум один публичный актив с рабочими местами и логистикой (например `truck_station`), плюс по возможности `farm`/`water` если площадка удовлетворяет их placement (иначе — предупреждение в превью, не ошибка). Список и допустимые сектора — данные каталога; в коде ИИ имён секторов быть не должно.

Инварианты: `FOUND_CITY_ENTRIES` валидируется тестом (ссылки на существующие `AssetSector`/`CityBuildingType`), синтетическая запись в рантайме должна работать без правок кода.

### 2.3 Состояние (`src/game/types.ts`)

```ts
export interface FoundCityProject {
  id: string;                 // `fp-${nextFoundCityProjectId++}`
  faction: number;
  x: number;
  y: number;
  entryId: string;
  anchorCityId: string;       // откуда материалы/запас/строители
  turnsDone: number;
  turnsTotal: number;
  popRequired: number;
  popSources: Array<{
    cityId: string;
    workers: number; specialists: number; elites: number; // снято с донора
    walletShare: {               // доля класса, уехавшая (числитель/знаменатель на момент старта)
      workers?: { num: number; den: number };
      specialists?: { num: number; den: number };
      elites?: { num: number; den: number };
    };
  }>;
  cost: ResourceCost;           // credits + materials основания
  supplyCost: ResourceCost;     // физ. запас (water/food...) для возврата/резерва
  requiredMaterials: Partial<Record<PhysicalResourceKey, number>>;
  reservedMaterials: Partial<Record<PhysicalResourceKey, number>>;
  reservedByOwner: ReservedMaterialsByOwner;
  reservedSupplies: Partial<Record<PhysicalResourceKey, number>>;
  supplyReservedByOwner: ReservedMaterialsByOwner;
  procurementCredits: number;
  supplyProcurementCredits: number;
  supplyCityId: string;
}
```
`GameState`:
- `foundCityProjects?: FoundCityProject[];`
- `nextCityId?: number;`
- `nextFoundCityProjectId?: number;`
(поля опциональные для совместимости; нормализуются при старте/загрузке).

`City`:
```ts
bootstrapSupport?: {
  turnsLeft: number;
  allowanceCentsPerTurn: number;
  prevEssentialSupplyEnabled?: boolean;
  prevEssentialSupplySharePct?: number;
};
```
`GameAction`:
```ts
| { type: 'FOUND_CITY'; x: number; y: number; entryId?: string }
| { type: 'CANCEL_FOUND_CITY'; projectId: string }
```
`EconomicCommandAction` (`commands/types.ts`) включить оба типа.
`MoneyFlowStage` — можно переиспользовать `'economy'`/`'action'`; новых значений не обязательно.

---

## 3. Команда `FOUND_CITY`: валидация, превью, старт/прогресс/отмена/завершение

Новый файл `src/game/commands/economy/foundCity.ts`. Зарегистрировать в `ECONOMIC_COMMAND_HANDLERS` (`commands/economy/index.ts`). В `reducer.ts` — тонкие кейсы: `FOUND_CITY`/`CANCEL_FOUND_CITY` вызывают `executeEconomicCommand` (как остальные экономические действия) и возвращают `state`/логи.

### 3.1 Единый evaluator/превью

```ts
export interface FoundCityPreview {
  ok: boolean;
  reason?: string;
  entryId: string;
  x: number; y: number;
  turnsTotal: number;
  costs: {
    creditsCents: number;
    treasuryCents: number;
    materials: Partial<Record<PhysicalResourceKey, number>>;
    materialsAvailable: Partial<Record<PhysicalResourceKey, number>>;
    materialsProcurementCents: number;
    supplies: Partial<Record<PhysicalResourceKey, number>>;
    suppliesAvailable: Partial<Record<PhysicalResourceKey, number>>;
    suppliesProcurementCents: number;
    allowancePerTurnCents: number;
    allowanceTurns: number;
    allowanceTotalCents: number;
    starterCashCents: number;
    totalTreasuryNowCents: number;    // что нужно иметь сейчас (кредиты + закупки)
    totalBootstrapCents: number;      // оценка полной нагрузки (allowance+starterCash)
  };
  population: {
    required: number;
    donors: Array<{
      cityId: string; name: string; distance: number;
      take: { workers: number; specialists: number; elites: number; total: number };
      walletTakeCents: { workers: number; specialists: number; elites: number };
      remaining: { pop: number; workers: number };
    }>;
    warnings: string[];
  };
  regions: {
    transfers: Array<{ fromCityId: string; toCityId: string; tiles: Array<[number, number]> }>;
    warnings: string[];
  };
  starter: {
    buildings: Partial<Record<CityBuildingType, number>>;
    assets: Array<{ sector: AssetSector; x?: number; y?: number; ok: boolean; reason?: string }>;
  };
  warnings: string[];
}
export function evaluateFoundCity(
  state: GameState, faction: number, x: number, y: number, entryId?: string
): FoundCityPreview;
export function handleFoundCity(state, faction, action): CommandResult;
export function handleCancelFoundCity(state, faction, action): CommandResult;
```

Валидация (все причины — человекочитаемые, для UI и журнала):
- phase play, город не в winner, faction валиден;
- клетка существует;
- `evaluateRequirements(entry.requirements, ctx)` (ctx: state, tile, faction, cities/villages/assets, techs/planetTraits по необходимости);
- клетка не занята городом/деревней/активом/проектом; не в защищённом ядре другого города (см. §4);
- нет города/деревни/поселения на клетке; нет уже проекта основания на этой клетке;
- доноры: суммарно можно набрать `popRequired` (после резерва текущих активных проектов основания фракции! учитывать уже зарезервированное население в других `foundCityProjects`);
- казна: хватает на кредитную часть + возможную закупку недостающих материалов/запаса (считать как `reserveProjectMaterialsInSectorCity` без мутации: сначала state-доля, затем при autoProcure — оценка по рыночным ценам с бюджетом; либо выполнить проверку на клоне штатным вызовом); кредиты строителям + закупки ≤ казна;
- стартовые ассеты: для каждого проверить placement в подходящей клетке (клетка города или в новом регионе в пределах `searchRadius` после переразметки на клоне); если актив обязателен и не размещается — предупреждение/ошибка по данным каталога (флаг `optional` можно добавить в запись стартового ассета; по умолчанию `truck_station`-подобный обязателен, farm/water — опциональны);
- оценка достаточности запаса: `supplies >= popRequired/1000 * rate * supplyTurns`; если донор/рынок не даёт — предупреждение/ошибка.

Превью обязано совпадать с фактом: тест сравнивает `evaluateFoundCity` на состоянии до команды с фактическими списаниями/переносом/регионами/именем/классами после завершения.

### 3.2 Старт (`handleFoundCity`)

1. `clone` состояния; `evaluateFoundCity` (та же функция; при `!ok` вернуть `{ ok:false, state, reason }`).
2. Определить доноров детерминированно (см. §3.4) и зарезервировать население: для каждого донора `applyCityPopDelta(city, -takeClass, classKey)` по каждому классу; записать `popSources` с `walletShare` (см. §3.4).
3. Выбрать город-якорь: ближайший свой город с достаточным state-складом/донор (детерминированно; для `payBuilderWages`/`reserveProjectMaterialsInSectorCity` передать `anchorCityId`). Можно использовать первого донора или ближайший город к площадке; зафиксировать правило: **ближайший свой город к (x,y) (tie → city.id), у которого есть доступ к складу; для списаний использовать его как supplyCityId**.
4. Материалы: собрать `ResourceCost` из `entry.costs.materials` (`raw` — сырьё, `derived` — производные физ. ресурсы, `derived.credits = 0`) и вызвать `reserveProjectMaterialsInSectorCity(next, faction, materialsCost, x, y, anchorCityId, false)` — получить `requiredMaterials/reservedMaterials/reservedByOwner/procurementCredits`; затем тем же способом `supplyCost` (из `bootstrap.suppliesPer1kPopPerTurn` × `popRequired/1000` × `supplyTurns`) → `reservedSupplies/supplyReservedByOwner/supplyProcurementCredits`. Проверить `rRes.ok`.
   - Важно: `reserveProjectMaterialsInSectorCity` списывает state-долю с города-якоря (и докупает у частников при autoProcure); деньги за закупку уходят частникам через ledger. Если не хватает денег/материалов — команда не начинается (state не меняется).
5. Кредитная часть: `payBuilderWages(next, faction, x, y, fromCents(entry.costs.creditsCents), anchorCityId, 'found_city_wages')` — перевод state → классы жителей города-строителя (anchor) через ledger. Это зарплаты строителям (они не возвращаются при отмене как заработанные; возврат — только `refundProjectWithWages` по неиспользованной доле).
6. Создать `FoundCityProject` (`id: fp-${nextFoundCityProjectId++}`, `turnsDone: 0`, `turnsTotal: entry.costs.buildTurns`), запушить в `next.foundCityProjects`.
7. Лог в `next.log` (короткое сообщение), `syncFactionStockpilesFromCities`, вернуть `{ ok: true, state: next }`.

### 3.3 Прогресс и завершение

- Прогресс — в `advanceConstructionTurn(state, faction, auditSink)` (`economy.ts`, вызывается в construction-фазе `processTurn`/редьюсера): для каждого проекта `foundCityProjects` с `faction` тик `turnsDone++` (если не заморожен; заморозки/паузы в 1.5 не обязательны). Материалы/запас уже зарезервированы на старте; доставка не нужна (проект «строится» на месте, площадка зарезервирована).
- На завершении (`turnsDone >= turnsTotal`):
  1. Создать город общим конструктором (см. §5) с `pop` из `popSources` (классы: workers/specialists/elites = суммы по источникам), `id: city-${nextCityId++}`, `name: generateCityName(...)` через seeded RNG (см. §5.2), `owner: faction`, `isCapital: false`, пустой склад, начальные поля (как у стартовых, но без «создания» денег).
  2. Перенести кошельки: для каждого источника и класса `walletTake = min(floor/round(currentClassWallet * num/den), currentClassWallet)`; `transfer(next, {kind:'classWallet', cityId: donorId, classKey}, {kind:'classWallet', cityId: newCityId, classKey}, walletTake, 'found_city_resettle', { ledger: next.lastTransferLedger })`. Сумма переводов == списанное с доноров; новых денег нет. Если у класса донора уже 0 — 0.
  3. Положить запас `reservedSupplies` в state-склад нового города: `addResourceToCityWarehouse(next, newCity, 'state', r, toStockUnits(qty), true)`. (Запас уже списан с якоря/куплен у частников на старте; физический перенос без создания.)
  4. Применить стартовые здания/активы из `entry.starter`:
     - здания: увеличить `newCity.buildings[type]` (легаси-зеркала) и/или создать через `createPropertyAsset` для городских секторов (см. существующий `seedInitialAssetsFromWorld` как образец; для нового города не вызывать seed всего мира). Для каждого стартового актива: найти клетку (клетка города или в радиусе `searchRadius` в регионе нового города после переразметки, по `evaluateAssetSite`/`evaluateRequirements`), создать `PropertyAsset` с `cityId: newCity.id`, `units`, `hardCap`, `equityCents: { state: bookVal, ... }` (государственное финансирование — стартовый актив оплачен казной в стоимости основания; без дрейфа денег), `cashCents`: cash-буфер `starterAssetCashTurns` (например 2 хода расходов; считать по образцу `computeStarterCashCents`) — **перевести из казны на кошелёк актива через `transfer(state → {kind:'asset', assetId}, cash, 'found_city_starter_cash')`**; если денег нет — буфер 0 (или команда требует запас; зафиксировать в валидации). В превью показать сумму.
     - проверить, что создание актива не нарушает существующие инварианты (equity/ledger).
  5. Регионы: `reassignRegionsWithProtection(next, newCity.id)` (§4) — после появления города на карте; клетка города получает `regionCityId = newCity.id`.
  6. Bootstrap-поля города: `newCity.autoOrderConfig = { enabled: true, criticalTurns: 4, normalTurns: 2 }`; `newCity.bootstrapSupport = { turnsLeft: entry.bootstrap.allowanceTurns, allowanceCentsPerTurn, prevEssentialSupplyEnabled: newCity.policy.stateEssentialSupplyEnabled, prevEssentialSupplySharePct: newCity.policy.stateEssentialSupplySharePct }`; если `essentialSupplySharePct > 0`: `newCity.policy.stateEssentialSupplyEnabled = true; newCity.policy.stateEssentialSupplySharePct = entry.bootstrap.essentialSupplySharePct`.
  7. Убедиться, что `tile.owner === faction` (уже своя), при необходимости клетка города = `regionCityId = newCity.id`; удалить проект из `foundCityProjects`.
  8. `syncFactionStockpilesFromCities`, лог о основании города; `reclaimTerritory` не обязателен (клетка уже своя).

### 3.4 Алгоритм выбора доноров и переноса населения/кошельков

Детерминированно (по `hexDistance` до (x,y), tie → `city.id`):
1. Кандидаты — города фракции (не нейтралы), кроме? можно любой свой город, в т.ч. будущий якорь; учитывать уже зарезервированное в других активных `foundCityProjects` население (вычесть `popSources` по городам).
2. Для города: `freePop = pop - minDonorPop`, `freeWorkers = workers.pop - minDonorWorkers`; если `freePop <= 0` или `freeWorkers <= 0` — пропустить. Максимально можно взять `maxTake = min(freePop, floor(freeWorkers * pop / max(1, workers.pop)))` (чтобы после пропорционального изъятия workers осталось ≥ minDonorWorkers; проверить на округлении). `take = min(remaining, maxTake)`. Если `take > 0` — распределить по классам пропорционально текущему населению класса (largest remainder, сумма ровно `take`, не больше доступного класса). Для каждого класса: `share = { num: takeClass, den: classPop }` (до изъятия) — доля кошелька, которую переселенцы унесут. Сразу списать население с донора (`class.pop -= takeClass; syncCityPopFromClasses`).
3. Если после всех городов `remaining > 0` — валидация не проходит (доноров не хватает).
4. В превью показать по каждому донору: `take`, `walletTakeCents` (оценка `floor(currentClassWallet * num/den)` на момент превью; в тесте сверять с фактом на момент завершения — либо перенести кошельки на старте? Нет, на завершении; в предпросмотре показывать «≈» и долю; для теста «превью = факт» использовать неизменное состояние, где кошельки не менялись до завершения, либо проверять инвариант суммы/долей).

Примечание по кошелькам: `applyCityPopDelta` меняет `pop`/классы; `ensureCityClasses` синхронизирует `city.pop`. После снятия населения на старте донор сразу теряет pop; при отмене — возвращаем `take` по классам (`applyCityPopDelta(city, +takeClass, classKey)`), кошельки не двигались — всё точно. При завершении кошельки переводятся по сохранённым долям; если у класса донора на момент завершения кошелёк изменился, берётся `floor(current * num / den)` (доля от актуального), это консервативно и без создания денег. Зафиксировать это правило в тестах.

### 3.5 Отмена (`handleCancelFoundCity`)

1. Найти проект по `id` и `faction`; если нет — `{ ok:false }`.
2. Вернуть материалы: `refundProjectWithWages(next, faction, proj.cost, proj.turnsDone, proj.turnsTotal, proj.x, proj.y, proj.supplyCityId, { projectId: proj.id, reservedMaterials, reservedByOwner, ownerKey: 'state' })` — вернёт неиспользованную долю `1 - turnsDone/turnsTotal` в город-якорь (по owner keys), кредиты — через `refundBuilderWages` в `refundProjectWithWages` (уже есть, ledger). Проверить, что `cost` не включает запас (иначе вернётся не то): для запаса вызвать отдельно с `turnsDone: 0` и `cost: proj.supplyCost` (100% возврат неиспользованного запаса) и своими `reservedMaterials: proj.reservedSupplies`, `reservedByOwner: proj.supplyReservedByOwner`.
3. Вернуть население по `popSources` в исходные города по классам; пересчитать `syncCityPopFromClasses`.
4. Удалить проект, лог, `syncFactionStockpilesFromCities`. Дрейф 0.

Если `turnsDone === 0`: полный возврат материалов/запаса; кредиты — по правилам `refundProjectWithWages` (`unspentShare = 1` → `refundBuilderWages` возвращает всю зарплату из кошельков строителей обратно в казну — проверить существующую семантику и оставить как есть; тест «отмена до старта → казна как была»). Если `turnsDone > 0`: возврат только неиспользованной доли (как у дорог/строек), зарплаты за прошедшие ходы остаются у строителей.

### 3.6 Bootstrap-выплаты в экономической фазе

В `applyEconomyTurn` (до расчёта потребления/расходов жителей; в рамках существующей money-стадии, чтобы аудит видел переводы):
- для каждого города фракции с `bootstrapSupport && turnsLeft > 0`:
  - сумма `allowanceCentsPerTurn`; если казна меньше — `capToAvailable` (перевод сколько есть, не в минус);
  - распределить по классам пропорционально их `pop` (largest remainder, сумма точно равна доступной сумме);
  - для каждого класса с суммой > 0: `transfer(state → { kind:'classWallet', cityId: city.id, classKey }, amount, 'found_city_allowance', { ledger })`; добавить в `lastTransferLedger` (и при необходимости в city/аудит — ledger уже покрывает дрейф);
  - `turnsLeft--`; если стало 0: восстановить `city.policy.stateEssentialSupplyEnabled/stateEssentialSupplySharePct` из `prev*` (если `prev*` undefined — выключить/0) и удалить `bootstrapSupport`.
- Проверить, что `applyEconomyTurn` не вызывается для нейтралов с новым полем; neutral sim не должен иметь bootstrap.
- `ensureStateMoneyCents` перед переводами; синхронизация зеркал после.

---

## 4. Регионы: защищённая переразметка

Текущее: `assignRegions(state)` в `logistics.ts` — сбрасывает `regionCityId` у всех клеток, группирует города по `owner`, даёт каждому городу лимит `max(10, min(20, 10 + floor((pop-5000)/1000)))`, назначает city tile, затем жадный проход по всем парам (клетка, город) с сортировкой `distance + capitalBias`, затем `index`, затем `cityId`; неиспользованные клетки фракции остаются без региона. Используется и в `runCityPropertyEconomy`/нейтральной симуляции — **поведение по умолчанию не менять**, чтобы не сломать существующие тесты/снимки.

Добавить в `logistics.ts`:
```ts
export interface RegionTransfer { fromCityId: string | null; toCityId: string; tiles: Array<[number, number]>; }
export interface RegionReassignResult {
  transfers: RegionTransfer[];
  warnings: string[];
}
export function computeProtectedRegionTilesForCity(state: GameState, city: City): Set<number>;
export function reassignRegionsWithProtection(
  state: GameState,
  newCityId: string,
  opts?: { preview?: boolean }
): RegionReassignResult;
export function previewFoundCityRegions(state: GameState, faction: number, x: number, y: number, pop: number, opts?: ...): {
  // чистая функция: клонирует/симулирует добавление города и переразметку, возвращает diff и warnings
  transfers; warnings; newCityRegionTiles;
};
```
Алгоритм (только для фракции нового города):
- Все клетки фракции делятся на защищённые (закреплены за существующими городами) и перераспределяемые.
- Защищённые клетки существующего города `c`:
  - клетка центра города (`c.x,c.y`), если принадлежит фракции;
  - клетки в `hexDistance <= 1` от центра, принадлежащие фракции (стартовое ядро 7 гексов);
  - клетки региона `c` (`tile.regionCityId === c.id`) с ценными вложениями: любой `state.assets` с `cityId === c.id` и `hexId` на клетке, любые `tile.buildings.length > 0`, `tile.buildingProjects.length > 0`, `tile.roadProject`, `tile.localStock` (ненулевой), клетки с `state.cities`/`villages` на них;
  - если у `c` после переразметки иначе останется меньше `minCore` (например, `min(7, было)` клеток) — добирать ближайшие незащищённые клетки его старого региона, пока не наберётся `minCore` (детерминированно по distance/index).
- Сброс `regionCityId = null` у перераспределяемых клеток фракции (клетки других владельцев не трогать!); назначение:
  - клетка нового города → `newCity.id`;
  - затем тот же жадный проход по всем городам фракции (включая новый), сортировка `distance + capitalBias` (new city `isCapital=false`), `index`, `cityId`, с лимитами как в `assignRegions`; **защищённые клетки не переназначаются другим городам** (они уже закреплены и учитываются в счётчике региона своего города); новый город получает свой лимит по своей `pop`.
- `transfers`: для каждой клетки, у которой `regionCityId` изменился (было/стало), сгруппировать по `(from, to)`; клетки `fromCityId === null` — «ничейные внутри фракции». В warnings: если существующий город теряет клетки (перечислить количество/координаты в превью), если у города отобрали бы клетки с вложениями (не должно случаться из-за защиты — тест), если город потерял более X% региона / опустился ниже minCore (не должно), если клетки с руинами/лесом/дорогами переходят (информационно).
- Детерминизм: только сортировки с tie-break по индексу/`cityId`; никаких `Math.random`.
- `previewFoundCityRegions` не мутирует исходное состояние (работать на `structuredClone` или чистой копии релевантных полей); `reassignRegionsWithProtection` мутирует state (вызывается при завершении).
- Нейтральные города/`owner === -1` не затрагиваются: переразметка только для `city.owner === faction`.

Тесты: сценарий с двумя городами и активами/постройками; после основания третьего существующие города сохраняют свои активы/постройки/ядро; проверка, что `assignRegions` без опций даёт прежний результат; превью-диф равен фактическому.

---

## 5. Инициализация города и совместимость

### 5.1 Общий конструктор

Вынести из `planetGen.ts` (`makeInitialCity`, строки ~56–260) базовую часть в новый модуль (например `src/game/cityInit.ts`):
```ts
export function createCityRecord(params: {
  id: string; name: string; x: number; y: number; owner: number; isCapital: boolean;
  pop?: number; classes?: { workers: number; specialists: number; elites: number };
  rng?: () => number; // для дефолтов как в planetGen
  bootstrap?: CityBootstrapSupport;
}): City
```
- Внутри — те же дефолты, что в `makeInitialCity`: `civTier: 0`, `qol`, `health`, `safety`, `entertainment`, `qolBreakdown`, `demographics`, `workerWageCents`/`specialistWageCents` (DEFAULT_*), `policy` (incomeTaxRate 0, salesTaxRate 0, subsidyPerTurn 0, `stateEssentialSupplyEnabled: false`, `stateEssentialSupplySharePct: 0`, ... — скопировать из текущего `makeInitialCity`), `privateEco` (все поля), `classes` (если заданы — из них; если нет — `ensureCityClasses` создаст как для стартовых), `warehouse: makeEmptyWarehouse()`, `buildings` (нули или переданные), `builtUnitTurn`/`builtBuildingTurn` (текущий turn), `construction: null`, `marketPricesCents`/`servicePricesCents` инициализируются существующими хелперами (`ensureCityMarketPricesCents`/`ensureCityServicePricesCents` или аналог), `region` — через `assignRegions`.
- `makeInitialCity` в `planetGen.ts` становится тонкой обёрткой над конструктором **без изменения порядка вызовов RNG** (имя → pop → makeInitialCity(r) и т.д.). Проверить, что `phase0Characterization`/существующие снимки не меняются.
- «Стартовые» деньги нового города не создаются: `citizenCredits`/`regionalPool` нового города = 0 (или из перенесённых кошельков донора); никаких `Math.round(650 * pop/15000)` и т.п. для основанного города. В `createCityRecord` разделить «структурные дефолты» и «стартовые денежные дефолты»: для FOUND_CITY денежная часть = 0 + перенос кошельков + bootstrap.

### 5.2 ID и имя

- Уникальный id: `city-${state.nextCityId ?? initialNext}`; нормализация: если `nextCityId` нет, вычислить `max(числовой суффикс существующих id) + 1` (учитывая `cap-N`, `neu-N`, `city-N`; проще — счётчик от 1, проверять уникальность в цикле `while (cities.some(c => c.id === id))`).
- Имя: детерминированный seeded RNG (использовать `createRng`/`hash` из `ai/rng.ts` или `hexMath.createRng`): ключ `(state.config.seed, state.turn, faction, 'found_city', projectId)`; `generateCityName(rng, faction, false)`. Не использовать `Math.random`. В превью можно показать имя (то же RNG на том же ключе).

### 5.3 `normalizeGameState` (`src/App.tsx`) и `startGameState`/`createSetupState`

- В `createSetupState`/`startGameState` (или в `normalizeGameState`) инициализировать `foundCityProjects: []`, `nextCityId`, `nextFoundCityProjectId`.
- В `normalizeGameState`:
  - `parsed.foundCityProjects ?? []`, нормализовать поля проекта (числа, массивы, невалидные отфильтровать);
  - `nextCityId`/`nextFoundCityProjectId` по умолчанию (если нет — вычислить из существующих id/проектов);
  - у городов `bootstrapSupport`: если объект есть — валидировать числа (`turnsLeft >= 0`), если `turnsLeft <= 0` — удалить; восстановить политику при необходимости;
  - старые сейвы без новых полей грузятся без ошибок; тест: сохранить/загрузить состояние с активным проектом и с городом в bootstrap.

---

## 6. UI

Файлы: `src/App.tsx`, `src/components/HexContextMenu.tsx`, `HexInspector.tsx`, `HexMapCanvas.tsx`, новый `src/components/FoundCityPreviewPanel.tsx` (или встроить в контекстное меню/модалку по стилю проекта).

1. **Точки входа:**
   - `HexContextMenu`: пункт «Основать город» при `state.phase === 'play'`, `canAct`, клетка принадлежит фракции; disabled с причиной (`evaluateFoundCity(...).reason`), если нельзя; клик → открыть предпросмотр (или сразу панель подтверждения).
   - `HexInspector`: информация о клетке + кнопка «Основать город» на подходящей клетке (та же проверка).
2. **Режим выбора площадки:** в `App.tsx` состояние `foundCityMode: { active: boolean; entryId?: string }` по аналогии с `roadTool`; на карте подсветка клеток, где `evaluateFoundCity` даёт `ok` (и отдельно — свои клетки с предупреждениями), клик по клетке открывает превью; ПКМ/Esc — выход. В `HexMapCanvas` добавить проп для подсветки/оверлея (как для дорожного инструмента), не ломать существующие пропсы.
3. **Превью (обязательные данные):**
   - название/entry, площадка;
   - стоимость: кредиты (есть/нужно), материалы (есть/нужно/закупка), запас (еда/вода/др., откуда: склад якоря/закупка, на сколько ходов), подъёмные (в ход × N, всего), стартовый cash активов; «в казне сейчас»;
   - сроки (`buildTurns`);
   - население: доноры, по классам сколько уходит, сколько остаётся, доля кошельков;
   - регионы: список переходов клеток/регионов, предупреждения;
   - стартовые здания/активы: что появится и где (или почему не размещается);
   - предупреждения (нет воды/реки, нет клетки под еду, нет маршрута снабжения, нет работы после bootstrap, не хватает донорского населения и т.п.);
   - кнопки «Основать» (dispatch `FOUND_CITY {x,y,entryId}`) и «Отмена».
4. **Активные проекты:** отображение в инспекторе города-якоря/поселения или отдельная секция: площадка, прогресс `turnsDone/turnsTotal`, кнопка «Отменить основание» → `CANCEL_FOUND_CITY { projectId }`. После завершения — город появляется на карте как обычный.
5. Ошибки команды показываются в UI (как `lastAssetOpenError`/локальный `actionError` в `HexContextMenu`); можно добавить `state.lastFoundCityError?: string | null` или обрабатывать через reason/локальный стейт — проще локально + опционально поле для ошибок как у asset open.

---

## 7. ИИ

Файлы: `ai/intents.ts`, `ai/intentExecutor.ts`, `ai/planner.ts`, `ai/profiles.ts`, `catalog/needs.ts`, `ai/journal.ts` (уже есть), `catalog/foundCity.ts` (оценка площадки — данные/функция каталога, чтобы в `ai/**` не было имён секторов/ресурсов).

1. **Намерение:** в `PropertyIntent` добавить:
```ts
| { kind: 'foundCity'; x: number; y: number; entryId: string; cityId: string; reason: string }
```
В `intentExecutor.ts` обработать: вызвать `executeEconomicCommand(state, faction, { type: 'FOUND_CITY', x, y, entryId }, { source: 'ai', correlationId })` (или общий `handleFoundCity`) — тот же путь, что у игрока. Запись в журнал/ledger — как у остальных intents.
2. **Планировщик:** в `planner.ts` расширить `PlanOptionKind` значением `'foundCity'`; в `enumerateCatalogOptions` добавить перечисление вариантов основания **только если**:
   - профиль `public` и город принадлежит ИИ-фракции (`state.players[city.owner]?.isAI`), профиль не `private`/`neutral`/`autopilot`;
   - потребность `expansion` имеет `urgency > 0` (см. п.3);
   - `evaluateFoundCity(state, city.owner, x, y, entry.id).ok` для кандидатов-клеток (свои клетки, удовлетворяющие требованиям, вне защищённых ядер; перебор детерминированный, без O(N^2) — каталог мал, карта конечна; ограничить число кандидатов разумно, но без изменения результата: сортировка по индексу/score);
   - предварительная проверка бюджета state (казна ≥ кредиты + закупки) и донорского запаса.
   Оценка площадки: функция в `catalog/foundCity.ts`, например `scoreFoundCitySite(state, faction, x, y, entry): number` по факторам: плодородие (`TERRAIN_FERTILITY[tile.terrain]` и соседи), вода (река/море/водоносный слой на клетке/в радиусе 1–2), ресурсы (депозиты в радиусе 2, ценность по данным каталога/цен), руины (`ruinsTotal` рядом), дорога (наличие road/edge, расстояние до сети), расстояние до своих городов и ближайшего чужого/нейтрала (безопасность/изоляция), близость к границе; веса — в `profiles.ts` (`AgentProfile.siteWeights`/`foundCityWeights`, данные), либо в записи каталога. В `ai/planner.ts` не должно быть имён ресурсов/секторов (статический тест из фазы 3B — проверить существующий тест на отсутствие имён; не сломать его).
   Утилита: `needSignal(expansion) * siteScore / (1 + cost/… + buildTurns/…)` в общем стиле; учесть стоимость/срок; `option.costCents` = кредиты + оценка материалов/запаса/подкуп; `option.kind = 'foundCity'`, `owner: 'state'`, `tile`.
3. **Потребность `expansion`:** в `catalog/needs.ts` сейчас есть заглушка (`expansion`, `tags: ['growth','optional']`, `urgency` почти всегда 0). Переписать measure по `AgentView`/`cityView`: давление населения/жилья (overCap, housingScore), размер популяции, число городов, свободные свои клетки под основание, доля безработных/нагрузка на инфраструктуру; вернуть осмысленные `deficit/urgency` (например, при переполнении жилья/росте населения > порога; не делать её постоянной — иначе ИИ будет спамить, ведь лимитов нет). Порог/формула — в данных/`NEED_DEFS`, без хардкода в планировщике.
4. **Профиль `public`:** добавить веса для `expansion`/`foundCity` (например `tagWeights.growth` влияет; `foundCity` доступен только public). `savingsShare` уже есть. Никаких ограничений на число городов/кулдаун не вводить (решение пользователя). Если в автопрогонах ИИ начнёт спамить — сигнал пересмотреть `expansion` measure/веса, а не добавлять скрытый лимит.
5. **Журнал:** каждый найденный вариант — `AiDecisionRecord` с `needId: 'expansion'`, `options` (топ кандидатов с оценкой), `chosen`, `rejected` (причины: `no_valid_site`, `insufficient_donors`, `insufficient_treasury`, `site_invalid:*`, `protection:*`).

---

## 8. Тесты (новый файл, например `src/game/phase15FoundCity.test.ts`)

Добавить файл в `package.json` → `scripts.test` (список через `tsx --test ...`). Использовать `createSetupState`/`startGameState` (seed 42 и др.), хелперы `ensureCityClasses`, `sumAllMoneyCents`, `setWarehouseQty`, `PHYSICAL_RESOURCE_KEYS`, `toCents`.

Обязательные тесты:
1. **Каталог:** `FoundCityEntry` валиден; синтетическая запись (например, рантайм-добавление в `FOUND_CITY_ENTRIES` с другими `buildTurns`/`requirements`) работает в команде и выбирается планировщиком без правок кода ИИ; новые `RequirementSpec` проверяют owner/noSettlement/minDistance.
2. **Валидность = превью = факт:** `evaluateFoundCity` на состоянии до старта совпадает с фактическими списаниями материалов/запаса, донорами/классами, переходами регионов, стартовыми активами, сроками; запрет на ничейной/чужой клетке, на клетке города/деревни/актива, слишком близко к городу; ошибка при нехватке казны/доноров.
3. **Деньги/ресурсы без дрейфа:** после `FOUND_CITY` + завершения: `sumAllMoneyCents` до/после с учётом ledger совпадает (дрейф 0); сумма по всем кошелькам (казна, классы всех городов, активы) сохраняется; материалы и запас физически перемещены (сумма складов якоря+нового города+резервов не выросла, кроме купленного у частников с переводом денег); `lastMoneyDriftCents === 0`/аудит-снапшот не ломается.
4. **Население и кошельки:** перенос из донора(ов) по классам сохраняет сумму населения; донор не ниже `minDonorPop`/`minDonorWorkers`; доли кошельков перенесены пропорционально (точная сумма, без создания); при нехватке одного донора — добор из следующего; при отмене население возвращается, кошельки не двигались.
5. **Отмена/возврат:** отмена на `turnsDone=0` — материалы/запас/население возвращены, кредиты по `refundProjectWithWages` (сверить с существующей семантикой); отмена на середине — возврат неиспользованной доли, зарплаты за прошедшие ходы остались у строителей, дрейф 0; после отмены клетка свободна и можно основать снова.
6. **Bootstrap:** после завершения у города есть запас еды/воды на `supplyTurns`; в течение bootstrap-периода город не теряет население от голода/жажды и не умирает (`starvationDeaths`/`waterShortageDeaths` = 0 при наличии запаса); `found_city_allowance` переводит деньги из казны классам (ledger), по истечении `turnsLeft` политика `stateEssentialSupply*` восстанавливается, поле очищается; казна не уходит в минус.
7. **Регионы:** после основания существующие города сохраняют клетки с активами/постройками/проектами и ядро; `previewFoundCityRegions.transfers` совпадает с фактическим diff; предупреждения есть; переразметка детерминирована (два одинаковых прогона дают одинаковые `regionCityId`).
8. **Сохранение/загрузка:** состояние с активным проектом и с городом после завершения (bootstrap) сериализуется/десериализуется, `normalizeGameState` восстанавливает поля; старый сейв без новых полей загружается и нормализуется; `nextCityId` не даёт дубликатов id городов.
9. **Детерминизм:** одинаковый seed/состояние → одинаковые проект (включая имя, порядок доноров, регионы, journal); нет `Math.random` в новом коде.
10. **Паритет игрок/ИИ:** один и тот же состояние → `FOUND_CITY` через reducer (игрок) и через `foundCity` intent/`executeEconomicCommand` (ИИ) дают идентичные state/ledger/journal (с поправкой на профиль/источник в журнале); ИИ не основывает города для `private`/`neutral`/`autopilot`; планировщик `public` при созданной потребности `expansion` выбирает `foundCity` и вызывает ту же команду.
11. **Регрессия:** существующие тесты (`npm test`) зелёные; `npm run lint`, `npm run build`.

---

## 9. Порядок реализации (рекомендуемый)

1. Каталог: `RequirementSpec` + предикаты, `FoundCityEntry`/`foundCity.ts` (дефолт + `evaluateRequirements` + `scoreFoundCitySite`), тесты каталога.
2. Типы/состояние: `FoundCityProject`, поля `GameState`/`City`, `GameAction`, `EconomicCommandAction`; нормализация в `normalizeGameState`.
3. Общий конструктор города (`cityInit.ts`) + перевод `makeInitialCity` на него; проверить снимки/тесты, что старт не изменился.
4. Регионы: защита + `reassignRegionsWithProtection` + `previewFoundCityRegions`.
5. Команда `foundCity.ts`: `evaluateFoundCity`, `handleFoundCity`, `handleCancelFoundCity`, прогресс/завершение в `advanceConstructionTurn`; bootstrap-выплаты в `applyEconomyTurn`; регистрация в `ECONOMIC_COMMAND_HANDLERS`; тонкие кейсы в `reducer.ts`.
6. Тесты команды/консервации/отмены/bootstrap/регионов/сохранения/детерминизма.
7. UI: пункты меню/инспектора, режим подсветки, панель превью, отмена активных проектов.
8. ИИ: потребность `expansion`, оценка площадки/веса профиля, `foundCity` в планировщике, intent/executor, журнал; паритет-тесты.
9. Финальный прогон: `npm test`, `npm run lint`, `npm run build`; проверить, что в `src/game/ai/**` нет имён секторов/ресурсов/зданий (статический тест фазы 3B/новый).

---

## 10. Критерии приёмки (DoD фазы 1.5)

- `FOUND_CITY` / `CANCEL_FOUND_CITY` работают для игрока (UI → reducer → команда) и ИИ (намерение → та же команда); поведение идентично.
- Основание стадийное (`buildTurns`), с резервом материалов/запаса/населения, отменой и возвратом; дрейф денег 0; население и кошельки консервативны; запас физически перенесён.
- Город инициализируется общим путём (классы, кошельки, склад, рынок, политика, регион), уникальный `city.id`, старые сейвы грузятся, `normalizeGameState` покрывает новые поля.
- Регионы переразмечаются детерминированно с защитой критичных клеток/активов существующих городов; превью показывает переходы и предупреждения и совпадает с фактом.
- Bootstrap: город не голодает в стартовый период, временные подъёмные идут из казны через ledger и автоматически заканчиваются; зарплатные ставки/миграционные правила не изменены.
- ИИ: вариант `foundCity` только для `public`, потребность `expansion`, оценка площадки по данным каталога, журнал решений; без имён секторов/ресурсов в `ai/**`; нет искусственных лимитов числа городов/кулдауна.
- Все тесты из §8 добавлены и проходят; существующие тесты, `npm run lint`, `npm run build` зелёные.

---

## 11. Явные не-цели и ограничения

- Не менять военный ИИ, `neutralArmyAI.ts`, `raiders.ts`, `UNIT_DEFS`, нейтральную логику (кроме общего конструктора города/нормализации, не влияя на их поведение).
- Не менять существующие экономические формулы/ledger и существующие тесты (новые проверки — только в новых тестах; при необходимости новый тестовый файл).
- Не вводить лимиты числа городов/кулдаун (решение пользователя); не менять правила миграции и зарплатные ставки ради удержания переселенцев.
- Не разрешать основание на ничейной/чужой территории; не создавать/не уничтожать деньги, ресурсы или население.
- Не хардкодить в `src/game/ai/**` имена секторов/ресурсов/зданий — только данные каталога/профилей; синтетическая запись каталога обязана работать без правок кода ИИ.
