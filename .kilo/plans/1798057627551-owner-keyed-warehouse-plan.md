# План: единый склад с 4 ключами владельцев (владельческая модель запасов)

## Цель

Перевести физические запасы города на единый склад `Record<PhysicalResourceKey, Record<OwnerKey, number>>` с владельцами `state / workers / specialists / elites`, сохранив вариант A для выручки активов и двухконтейнерную ёмкость. Деньги остаются в существующих кошельках; `credits` в склад не входят.

## Зафиксированные решения

1. **Модель выручки — вариант A.**
   - Свежий выпуск актива (в этом ходу) при продаже оплачивается в `asset.cashCents`, далее распределяется дивидендами по `equityCents` как сейчас.
   - Продажа «чистого запаса» ключа: `state -> treasury`, `workers/specialists/elites -> investPool[key]`.
   - Для различения используется реестр свежего выпуска на текущий ход (см. ниже); в конце хода нераспроданный fresh-выпуск становится обычным запасом ключей.
2. **Выпуск** сразу зачисляется в 4 ключа склада по `equityCents` актива. Старый `unsoldOutputByRes` удаляется; вместо него — локальный per-turn реестр fresh-выпуска по `(assetId, resource, ownerKey)`.
3. **Покупки/стройка:** один атомарный примитив `tradeStockAtomic`. Сначала списываем у «своих» ключей владельцев актива/заказчика пропорционально `equityCents`, затем докупаем в фиксированном порядке `state -> workers -> specialists -> elites`. Всё по рыночной цене, включая «свои» ключи (для сохранения себестоимости и P&L актива). Если денег не хватило — товар не уходит.
4. **Ёмкость:** две ёмкости на ресурс, как сейчас: `state` против `publicCap`, сумма трёх классов против `privateCap`.
5. **Overflow `sell`:** товар реально переходит в ключ покупателя; если покупателя/денег нет — явный sink с записью в аудит. Выручка идёт по общему правилу: fresh-часть -> `asset.cashCents`, чистый запас -> `treasury` / `investPool[key]`.
6. **Перевозки/резервы:** хранить `sourceOwnerKey` и `targetOwnerKey` в `CargoShipment`; `ownerKey` в `reservedMaterials`/`pendingAssetOrders`. При отмене товар возвращается в `sourceOwnerKey`, деньги — покупателю; для резервов/заказов — ключу, который платил/владел материалами.
7. **Нейтралы/частный AI:** без хардкода `elites`; использовать `liveOwnerKeys` (класс существует и имеет ненулевое население, кошелёк, инвестпул, запас или equity в активах города). Порядок фиксированный; для нейтральных городов `state` исключён.
8. **Масштаб склада:** `STOCK_SCALE = 100` (сотые единицы ресурса), все количества хранятся целыми числами.
9. **Адаптеры:** не вешать геттеры на `City` (ломают `structuredClone`/spread); использовать функции `getStockView(city, 'state' | 'privateTotal' | 'total')`, возвращающие совместимую форму `{ raw, derived }` для UI/тестов.
10. **Credits** не входят в `warehouse`; остаются только в `treasuryCents` / кошельках. В `state`-view для UI `derived.credits` подставляется из `treasuryCents`.

---

## Этап 1. Типы, фиксированная точка и низкоуровневые хелперы

### Файлы
- `src/game/types.ts`
- `src/game/constants.ts`
- новый модуль, например `src/game/warehouse.ts` (если принят стиль отдельного файла; иначе — секция в `constants.ts`/`money.ts`, но лучше отдельный модуль, чтобы не раздувать существующие)

### Задачи
1. В `types.ts` добавить:
   - `export type WarehouseMap = Record<PhysicalResourceKey, Record<OwnerKey, number>>;`
   - поле `City.warehouse: WarehouseMap` (канонический склад).
   - Старые `publicStock`/`privateStock` пометить как legacy-поля только для миграции старых сейвов (в новом состоянии не создавать/не писать). Не делать их геттерами.
   - `StockOwnerKey`/`OwnerKey` использовать существующие из `types.ts:113-127`.
   - Расширить `CargoShipment`: `sourceOwnerKey: OwnerKey`, `targetOwnerKey: OwnerKey`, `payerOwnerKey?: OwnerKey` (если нужен для возврата денег/определения покупателя).
   - Расширить `PendingPropertyAssetOrder`: `ownerKey: OwnerKey`, `sourceOwnerKeysByResource?`/`deliveredSteelOwnerKey?` по необходимости; `reservedMaterials` в проектах (`HexConstructionProject`, `CityConstructionProject`, `CityConstructionProject`/`roadProject`) перевести на структуру с владельцем, например:
     `type ReservedMaterialsByOwner = Partial<Record<PhysicalResourceKey, Partial<Record<OwnerKey, number>>>>;`
     или добавить `reservedOwnerKey` на слой резерва. Для простоты и точных возвратов — per-resource/per-owner для резервов, где материалы могут прийти из разных ключей.
   - Если добавляется поле `ownerKey` в проекты — сделать опциональным для миграции старых сейвов.
2. В `constants.ts` (или `warehouse.ts`) ввести:
   - `export const STOCK_SCALE = 100;`
   - `toStockUnits(qty: number): number` — `Math.round(qty * STOCK_SCALE)` с клампом `>= 0`.
   - `fromStockUnits(units: number): number` — `units / STOCK_SCALE` только для UI/расчётов, не для хранения.
   - `makeEmptyWarehouse(): WarehouseMap` — все ресурсы `RAW_RESOURCE_LIST` + `PHYSICAL_DERIVED_LIST` (без `credits`), по всем `OWNER_KEYS` нули.
   - `getWarehouseQty(city, resource, ownerKey): number` (в целых единицах).
   - `setWarehouseQty/addWarehouseQty(city, resource, ownerKey, deltaUnits)` — кламп `>= 0`, целые числа, без `toFixed`.
   - `getWarehouseTotal(city, resource, mode: 'state'|'privateTotal'|'total')` и `getWarehousePhysicalTotal`.
   - `getStockView(city, mode: 'state' | 'privateTotal' | 'total'): FactionStockpile` — возвращает `{ raw, derived }` с числами в обычных единицах (для UI/старых read-путей). `credits` для `state`/`total` брать не из склада (см. Этап 2/UI-адаптер), по умолчанию 0; для UI топбара отдельно подставлять `treasuryCents`.
   - `getLiveOwnerKeys(city, opts?: { includeState?: boolean }): OwnerKey[]`:
     - порядок `state -> workers -> specialists -> elites`;
     - `state` включается только если `includeState !== false && city.owner >= 0`;
     - класс включается, если он есть в `city.classes` и `pop > 0 || walletCents > 0 || investPoolCents > 0 || есть ненулевой запас в warehouse || есть equity в активах города`.
     - Классы, отсутствующие в `city.classes`, пропускаются без падений; хардкод `elites` не используется.
   - `splitStockUnits(totalUnits: number, weights: Partial<Record<OwnerKey, number>>, order: OwnerKey[]): Record<OwnerKey, number>`:
     - целочисленное деление, `Math.floor`/BigInt для больших сумм;
     - остаток от округления — доле с наибольшим весом среди `order`; при равных весах — детерминированный tie-break по `order`;
     - если сумма весов 0 — fallback на переданный `fallbackOrder`/`getLiveOwnerKeys`, а не на `elites`.
   - `getOwnerRevenueWallet(city, ownerKey): WalletRef | null`:
     - `state` -> `{ kind: 'state', faction: city.owner }` (если город не нейтральный);
     - класс -> `{ kind: 'investPool', cityId: city.id, classKey: ownerKey }`.
     - Для нейтрального `state` -> `null`.
3. Обновить `splitProportionalCents`/`getOwnershipShares`/`getLargestOwner`/`OWNER_TIE_ORDER`:
   - убрать fallback `out.elites = amount` в `money.ts:173-176`;
   - принимать явный список допустимых ключей/tie-order или использовать `getLiveOwnerKeys`/переданный порядок;
   - `normalizeEquityMap` оставить как legacy-миграцию (старые сейвы), но не использовать `elites` как runtime-fallback.
4. `getStockpilePhysicalTotal`/`getStockpilePhysicalValue`/`addStockpilePhysicalValue`:
   - оставить как совместимые функции для `FactionStockpile`-view, но новые записи вести только через warehouse-хелперы;
   - не использовать `toFixed` для хранения; округление только на границе отображения.
5. Единая цена для всех торговых операций:
   - каноническая функция — `getCityMarketPriceCents(city, resource)` (`constants.ts:3033`), возвращает целые центы за единицу ресурса;
   - `getCityResourceMarketPrice`/`getCityPhysicalMarketPrice` (float-кредиты) оставить только для отображения/legacy-расчётов, а в `tradeStockAtomic`, продажах, закупках, overflow и стройке использовать `getCityMarketPriceCents`;
   - для операций, где раньше использовалась float-цена (в т.ч. `economy.ts`, `reducer.ts`, `logistics.ts`, `propertyEconomy.ts`), перевести пересчёт в целые центы до расчёта количества/стоимости; одна формула стоимости должна использоваться и в проверке affordability, и в исполнении.

---

## Этап 2. Канонический склад в городах, адаптеры, credits

### Файлы
- `src/game/planetGen.ts`
- `src/game/reducer.ts`
- `src/game/logistics.ts`
- `src/game/money.ts`
- `src/game/propertyEconomy.ts`
- `src/game/economy.ts`

### Задачи
1. `planetGen.ts:162-183`:
   - создавать `warehouse: makeEmptyWarehouse()`;
   - стартовый запас фракционного города — в `state`-ключ;
   - стартовый запас нейтрального города — в `private`-ключи, распределённый по `splitStockUnits` между живыми классами (пропорционально населению/весам, fallback на первый живой ключ), а не в единый `privateStock`.
2. `createStarterStockpile` / `createEmptyPrivateStockpile` (`economy.ts:210-241`):
   - стартовый запас фракции переносить в `state`-ключ столицы/городов при создании/миграции.
   - `createEmptyPrivateStockpile` оставить только для legacy-адаптеров/тестов, не использовать в новой логике.
3. `ensureCityStocks` (`logistics.ts:125-135`):
   - инициализировать `city.warehouse` через `makeEmptyWarehouse()`, если отсутствует;
   - не создавать/не поддерживать `publicStock/privateStock` как самостоятельные хранилища.
4. `syncFactionStockpilesFromCities` (`logistics.ts:137-179`):
   - строить `state.stockpiles[f]` и `state.privateStockpiles[f]` как **производные read-only-view** из `getStockView(city, 'state')` и `getStockView(city, 'privateTotal')` по всем городам фракции;
   - `state.stockpiles[f].derived.credits` брать из `treasuryCents[f]` (как сейчас), `privateStockpiles[f].derived.credits = 0`;
   - запретить прямые записи в `state.stockpiles[faction]` / `privateStockpiles[faction]` из бизнес-логики; все существующие места (`reducer.ts:853`, `2771`, `economy.ts:7279`, `7305`, и т.п.) перевести на `addWarehouseQty`/`addResourceToCityWarehouse`/`tradeStockAtomic` или на явный ключ города.
5. Credits:
   - заменить чтения/записи `stockpiles[f].derived.credits` на `treasuryCents`/`getWalletBalanceCents({kind:'state', faction})` в:
     - `money.ts:398-411, 438-445, 484-495`;
     - `reducer.ts:456`;
     - `economy.ts:2364, 2812, 4034-4037, 4580`;
     - `logistics.ts:492, 2335`;
     - `propertyEconomy.ts:554-569` (клон прогноза);
     - `debugLog.ts:298`.
   - `getStockView(..., 'state')` для UI может возвращать `derived.credits = fromCents(treasuryCents[f])`, но это только read-адаптер.
6. `getTreasuryPropertyFlowForecast` (`propertyEconomy.ts:494-592`):
   - клонировать `warehouse` глубоко (все ресурсы/ключи), а не `publicStock/privateStock`;
   - убедиться, что `runCityPropertyTurn` в прогнозе не мутирует оригинальный `warehouse`;
   - fresh-выпуск в прогнозе локальный (не персистентный), как и в реальном ходе.
7. `structuredClone`:
   - `City.warehouse` — обычный объект с целыми числами, clone-safe;
   - никаких геттеров/Map/Set в сохраняемом состоянии; fresh-выпуск хранить локально в рамках хода.

---

## Этап 3. Производство, fresh-выпуск и продажа (вариант A)

### Файлы
- `src/game/propertyEconomy.ts`
- `src/game/warehouse.ts` / `src/game/constants.ts`

### Задачи
1. Удалить `unsoldOutputByRes`/`unsoldPrivateOutputByRes`/`unsoldPublicOutputByRes` и связанные `addUnsoldOutput`/`setMapQty` в `propertyEconomy.ts:2565-2606, 2794-2798` и использованиях.
2. Ввести локальный на `runCityPropertyTurn` реестр fresh-выпуска:
   ```ts
   type FreshOutputClaim = {
     byAsset: Map<string, Partial<Record<OwnerKey, number>>>; // unitsFixed
   };
   const freshOutputByResource: Partial<Record<PhysicalResourceKey, FreshOutputClaim>>;
   ```
   - При выпуске актива:
     - разделить `outputUnits = toStockUnits(output)` между ключами-владельцами по `equityCents` (только ключи с `equity > 0`; если сумма 0 — fallback на `getLiveOwnerKeys`, для owned/neutral; если и их нет — лог `production_no_owner`, не терять молча);
     - зачислить каждую долю в `city.warehouse[resource][ownerKey]` (с учётом ёмкости — см. Этап 4);
     - записать эти же доли в `freshOutputByResource[resource].byAsset[asset.id][ownerKey]`.
   - Для нейтральных городов `state` не участвует: доли распределяются по классовым equity; если `state` есть в equity нейтрального (старые данные), нормализация/миграция должна его обнулить/перевести в живой класс.
3. Переписать `settleResourceSale` и все продажи (citizens retail, extra, essential, village_buy, asset inputs, выкуп у государства, рыночные продажи) на ключи. `settleResourceSale` остаётся **оркестратором** (выбор продавцов, public offer/резерв, лимит бюджета покупателя), а физическое списание и оплату каждого среза выполняет единый `tradeStockAtomic` (Этап 5); не дублировать расчёт fresh-выпуска/выручки в двух местах:
   - вход: `{ buyerWallet, resource, qtyDisplay/unitsFixed, unitPriceCents, sellerOrder?, maxBuyerSpendCents, ownKeys?, ... }`;
   - для каждого продавца:
     - доступный объём = `warehouse[resource][sellerKey]`;
     - для `state` учитывать `computePublicOffer`/резерв (как сейчас);
     - для классов — доступный объём ключа (и внешние safety reserve, если передан);
     - сначала списывается fresh-часть ключа (пропорционально fresh-claim активов по этому ресурсу/ключу), затем чистый запас ключа;
     - выручка:
       - fresh-часть -> `transfer(buyerWallet, {kind:'asset', assetId}, share, reason, {capToAvailable, ledger})` + `creditAssetRev(assetId, paid)` (как сейчас);
       - чистый запас -> `getOwnerRevenueWallet(city, sellerKey)` (`state -> treasury`, класс -> `investPool[key]`);
     - физическое списание: `warehouse[resource][sellerKey] -= movedQty`;
     - fresh-claim уменьшается на fresh-потреблённую часть; в конце хода оставшиеся fresh-claim просто «истекают» (товар уже лежит в ключах и становится чистым запасом).
   - При покупке «у себя»/внутреннем переводе, если `walletRefKey(buyerWallet) === walletRefKey(sellerRevenueWallet)`: не вызывать `transfer` (он вернёт 0), считать расчёт внутренним (`internal_settlement`), товар списать/зачислить, записать reason в аудит. Это касается, например, покупки госпроектом из `state`-ключа (treasury -> treasury) и покупки класса у собственного ключа из собственного investPool.
   - Все продажи должны возвращать фактические `{ qtySettled, paidCents }` и обновлять `summary`, `flowBreakdowns`, `marketStats`, `recordCityMarketTrade` по тем же правилам, что сейчас, но с разбивкой по ключам/агрегатам.
4. Удалить старую логику `paySlice`/`fromAssets`/`fromStock` на public/private (или переписать её на ключи) в `settleResourceSale` (`propertyEconomy.ts:2800-3061`).
5. `payEssentialGood`/`buyEssentialGood` (`3063-3262`):
   - обычные покупки — через новый keyed-`settleResourceSale`;
   - бесплатное рационирование `publicRation` оставить только для `state`-ключа, уменьшая его запас/fresh-claim; явно логировать как `state_ration`/`subsidy` (это единственный разрешённый безденежный расход, кроме прямых sink);
   - проверки «private exhausted» заменить на сумму классов/живых ключей, а не единый `privateStock`.
6. Step 3c — оплата входов активами (`3626-3708`):
   - потребности входов (`assetInputConsumed`) перевести на `tradeStockAtomic` / keyed-продажу:
     - для каждого актива-покупателя сначала списываются «свои» ключи (владельцы с `equity > 0`, пропорционально `equityCents`) по рыночной цене, затем недостающее — в порядке `state -> workers -> specialists -> elites` среди живых/доступных ключей;
     - оплата идёт с `asset.cashCents` (при нехватке — существующий `callOwnersForDeficit` по `equityCents` ДО покупки или с ограничением бюджета; зафиксировать порядок: собрать дефицит -> купить доступный объём; если денег всё равно не хватает, уменьшить `inRatio`/объём входа);
     - при покупке fresh-выпуска у другого актива выручка идёт в `asset.cashCents` продавца, при покупке чистого запаса — владельцу ключа.
   - Удалить старую связку «входы списываются из opening stock пропорционально public/private (`2517-2545`), затем актив платит через `settleResourceSale`»; вместо неё — единый keyed-путь, иначе двойное списание/двойная оплата.
   - Сохранить `assetInputDueCents`, `lastOperatingCostCents`, `lastRevenueCents`, `lastDividendCents` для варианта A: fresh-выпуск оплачивается в `asset.cashCents`, актив платит расходы и дивиденды как сейчас.
7. Проверить все вызовы `distributeResourceToCityStocks` (`propertyEconomy.ts:1033-1054`): заменить на новый `depositProductionToWarehouse` с `splitStockUnits` по 4 ключам и fresh-claim; вернуть разбивку по ключам/агрегатам для `summary`.

---

## Этап 4. Ёмкость, overflow и `addResourceToCityWarehouse`

### Файлы
- `src/game/logistics.ts`
- `src/game/propertyEconomy.ts`
- `src/game/reducer.ts`
- `src/game/economy.ts`

### Задачи
1. Ввести `getCityCapacityForOwnerKey(city, resource, ownerKey)`:
   - `state` -> `getCityPublicCapacity(state, city)`;
   - класс -> `getCityPrivateCapacity(city)`;
   - для классов проверять **суммарный** запас трёх классов по ресурсу против `privateCap`, а не индивидуальный лимит.
2. `addResourceToCityWarehouse(state, city, ownerKey, resource, amountUnitsFixed, allowOverflowSell)`:
   - вычислить `free = max(0, cap - usedTotal)` для `state` или `privateTotal`;
   - если добавляем несколько ключей (выпуск), сначала посчитать `acceptedTotal = min(totalAmount, free)` и пропорционально отмасштабировать доли ключей, чтобы не нарушать `equityCents`;
   - излишек `excess = amount - accepted`:
     - `overflowMode === 'block'`: не добавлять, вернуть `blocked`;
      - `overflowMode === 'sell'`:
        - определить владельцев/ключи-продавцы для излишка: для выпуска — пропорционально номинальным долям ключей / fresh-claim, для обычного добавления — ключ, чей вклад вытесняется;
        - продать излишек покупателям в фиксированном порядке `state -> workers -> specialists -> elites`, исключая продавца; для нейтральных `state` исключён;
        - цена = `Math.max(1, Math.floor(getCityMarketPriceCents(city, resource) * 0.75))` (целые центы, без float-цены; сохранить дисконт overflow);
        - покупатель платит из `investPool[buyerKey]` (или `treasury` для `state`) через `tradeStockAtomic`: товар переходит в `warehouse[resource][buyerKey]`, деньги — по общему правилу выручки (fresh-часть -> `asset.cashCents`, чистый запас -> `treasury`/`investPool[sellerKey]`);
        - если покупателей/денег нет — **явный sink**: товар списывается, fresh-claim (если был) уменьшается без оплаты, в `logisticsStats.overflowSold`/аудит пишется `overflow_sink` с городом, ресурсом, ключом и количеством; деньги не двигаются; товар не исчезает молча;
   - вернуть `{ addedByKey, blockedByKey, soldByKey, sinkByKey, revenueCents }` для UI/статистики.
3. Обновить `logisticsStats.publicUsed/privateUsed`, `createEmptyCityLogisticsStats` (`logistics.ts:1434-1454`), UI-полосы ёмкости, `MARKET_TRADE_RESOURCE` (`reducer.ts:3276-3278, 3321-3324`) под `getStockView`/keyed capacity.
4. `MARKET_TRADE_RESOURCE` (`reducer.ts:3245-3360`):
   - покупка гос-ом: заказчик — `state` (свой ключ `state` списывается первым, если в нём есть товар), затем недостающее у остальных живых ключей в порядке `state -> workers -> specialists -> elites` (state уже исчерпан/пропущен); оплата из treasury в revenue-кошелёк продавца; зачисление в `state`-ключ;
   - продажа гос-ом: списание из `state`-ключа; покупатели — живые ключи в фиксированном порядке `state -> workers -> specialists -> elites`, исключая продавца (`state`); оплата из `investPool[buyerKey]` (или treasury для `state`) в treasury; зачисление в ключ покупателя;
   - убрать `privateStock`/`publicStock` и `privatePool` из этого действия.

---

## Этап 5. Атомарный `tradeStockAtomic`

### Файл
- `src/game/warehouse.ts` (или `economy.ts` / `money.ts` — по месту, но один экспортируемый примитив)

### Задачи
1. Реализовать:
   ```ts
   tradeStockAtomic(state, {
     cityId,
     resource,
     qtyUnitsFixed,
     sellerKey,
     buyerWallet,          // откуда платим
     buyerKey?,            // если товар зачисляется в склад покупателя
     consume?: boolean,    // если товар сразу потребляется/резервируется
     unitPriceCents,       // рыночная цена в целых центах
     reason,
     ledger?,
     freshOutput?,         // локальный реестр хода для оплаты fresh-части
   }): { movedUnits, paidCents, sellerKey, buyerKey?, assetPayments: ... }
   ```
2. Инварианты и формула округления:
   - до любых мутаций проверить `stock >= qtyUnitsFixed` и `buyerBalance >= costCents`;
   - стоимость считать **вниз**, а не `round`: `costCents = Math.max(1, Math.floor(movedUnits * unitPriceCents / STOCK_SCALE))` для `movedUnits > 0` (минимум 1 цент за ненулевую сделку). Причина: `Math.round` может округлить вверх и дать `costCents > balance` при `movedUnits = floor(balance * STOCK_SCALE / unitPriceCents)`;
   - `maxAffordableUnits` считать как `Math.floor(balance * STOCK_SCALE / unitPriceCents)` (BigInt для больших значений), затем обязательно проверить обратной формулой: `while (units > 0 && calcCostCents(units, unitPriceCents) > balance) units -= 1` (либо `if (costCents > balance) movedUnits -= 1`). Это закрывает и границу округления, и минимум 1 цент;
   - `movedUnits = min(qtyUnitsFixed, stock, maxAffordableUnits)`; после выбора `movedUnits` пересчитать `costCents` той же функцией и ещё раз проверить `costCents <= balance` и `movedUnits <= stock` **до** мутаций;
   - оплата ровно `costCents` (без повторного округления); одна и та же функция `calcCostCents(qtyUnits, unitPriceCents)` используется в проверке affordability, в `tradeStockAtomic` и в UI-прогнозе;
   - если `walletRefKey(buyerWallet) === walletRefKey(sellerRevenueWallet)` — внутренний расчёт без `transfer`, но с физическим перемещением и записью в аудит;
   - свежий выпуск продавца: сначала оплатить fresh-часть в `asset.cashCents` соответствующих активов (пропорционально их claim), остаток — в `getOwnerRevenueWallet(city, sellerKey)`;
   - при `consume: true` товар не зачисляется в `buyerKey`, а списывается как потреблённый; при `buyerKey` — зачисляется в `warehouse[resource][buyerKey]`;
   - записывать денежный леджер и (в `debugLog`/stock-ledger) физическое перемещение с `reason`, `resource`, `fromKey`, `toKey/consume`, `assetId` (если fresh).
3. **Единый примитив записи:** `tradeStockAtomic` — единственное низкоуровневое место, которое одновременно двигает товар и деньги (включая fresh-выручку, внутренние расчёты и проверку бюджета). `settleResourceSale`, `addResourceToCityWarehouse`/overflow, продажи, стройка и закупки вызывают его; безденежные операции (`state_ration`, `overflow_sink`) идут через отдельные явные `consumeStock`/`sinkStock` helpers с аудитом, а не через обход `tradeStockAtomic`.
4. Заменить на `tradeStockAtomic`:
   - входы активов (Этап 3);
   - закупки материалов для стройки в `applyProcurementCost`, `reserveProjectMaterialsInSectorCity`, `resolveCostWithProcurement`, `commitPrivateCost`, `deliverProjectMaterials`, `checkPrivateCost`;
   - `resolveCostWithProcurement` расширить возвратом per-key продавцов/стоимости (при сохранении агрегированных `stateCost`/`privateCost`/`procurementCredits` для UI);
   - проверку affordability в `CostLabel`/UI — по `state`-ключу и, при включённой автозакупке, по `privateTotal`/живым ключам.
5. `checkPrivateCost`/`commitPrivateCost` (`economy.ts:5000-5197`) больше не используют `privStock/stateStock` как единые контейнеры:
   - принимают `customerOwner`/`liveOwnerKeys`;
   - собственные материалы списываются из ключей покупателя (при collective AI — из выбранного/живых ключей);
   - недостающее покупается через `tradeStockAtomic` у других ключей в фиксированном порядке `state -> workers -> specialists -> elites`;
   - оплата идёт из `investPool[customerKey]` (или treasury для state/проектов).

---

## Этап 6. Стройка, активы, заказы и резервы

### Файлы
- `src/game/propertyEconomy.ts`
- `src/game/reducer.ts`
- `src/game/economy.ts`
- `src/game/logistics.ts`

### Задачи
1. `getOwnerMaterialStock(city, owner)` (`propertyEconomy.ts:670-673`) заменить на key-aware helpers:
   - `getOwnerWarehouseKeysForCustomer(city, owner)` — для актива/заказа; для `state` — `state`, для класса — ключ класса + (если mixed/collective) ключи владельцев по equity.
2. `checkAssetMaterialCost` / `consumeAssetMaterialCost` (`717-800`):
   - проверять и списывать материалы по правилу «свои ключи (equity) первыми, затем докупка через `tradeStockAtomic`»;
   - `consumeAssetMaterialCost` должен возвращать фактические списания по ключам и суммы оплаты, а не только `{ok, cost}`; вызывающий код (`openHexAssetForOwner`, `expandAssetForOwner`, `runCityPaybackInvestment`, `queueAssetSteelOrder`) передаёт кошелёк-плательщик (asset/owner investPool/treasury) и леджер;
   - убрать безмолвное `addStockpilePhysicalValue(stock, ..., -cost)` без оплаты/привязки ключа.
3. `findAssetSteelDonors` (`682-715`):
   - искать сталь не только в `donor.publicStock`, а в ключах города-донора (сначала `state`, затем живые классы, с учётом резервов); возвращать `sourceOwnerKey` и цену;
   - `queueAssetSteelOrder`:
     - убрать `sourceSector: 'public'` hardcode (`868`), передавать `sourceOwnerKey: donor.sourceOwnerKey`;
     - для `state`-владельца тоже считать рыночную цену (или внутренний расчёт, если продавец — `state` того же государства; зафиксировать: рыночная цена, но `treasury -> treasury` является внутренним расчётом);
     - `PendingPropertyAssetOrder` хранит `ownerKey` покупателя и информацию об источниках/оплаченности;
   - `completePendingAssetSteelOrders` (`970-1028`): оплата стали идёт продавцам (`sourceOwnerKey`), а не всегда в `state`; `deliveredSteel` зачисляется в `ownerKey` покупателя после оплаты.
4. `cancelPendingAssetSteelOrder` (`924-967`):
   - `localSteel/timber/hitech` возвращать в `ownerKey` покупателя;
   - `deliveredSteel`: если сталь уже оплачена — в `ownerKey` покупателя; если не оплачена/перевозка отменяется — в `sourceOwnerKey` отправителя; деньги возвращать плательщику;
   - `refundAndCancelCargoShipment` (`logistics.ts:445-506`): использовать `sourceOwnerKey`/`targetOwnerKey`/`payerOwnerKey`; товар — в `sourceOwnerKey` исходного города, деньги — покупателю; не использовать `srcSector` как единственный ключ.
5. `refundProjectWithWages` (`reducer.ts:810-872`):
   - возвращать материалы в `reservedOwnerKey`/per-owner срезы проекта, а не всегда в `publicStock` (`846`);
   - `reserveProjectMaterialsInSectorCity` (`713-808`) должен фиксировать `ownerKey` покупателя (для госпроекта — `state`, для частного — выбранный живой private key) и возвращать в результате ключи резерва.
6. `openHexAssetForOwner`/`expandAssetForOwner` (`5040-5214`):
   - материалы — через новый keyed-consume/trade;
   - оплата строительных работ (`workersWalletRef`) сохраняется как денежный перевод, но материалы больше не берутся из абстрактного `ownerStock` без ключа;
   - `equity[owner]` пополняется только на оплаченную часть (как сейчас).
7. `queuePrivateRoad` (`5210-5356`), `commitPrivateCost`, `deliverProjectMaterials`:
   - выбирать `customerOwner` для collective private AI: первый живой private key (в фиксированном порядке) с достаточным `investPool`, иначе следующий; если никто не может оплатить — пропустить проект;
   - сохранять `ownerKey` в проекте/резервах, при отмене возвращать в него.
8. `runCityPaybackInvestment` (`4513+`):
   - `tryOpenSectorForOwner`, `fundAssetBuffer`, `convertBufferToUnits` уже работают по конкретному `owner`; заменить `checkAssetMaterialCost`/`consumeAssetMaterialCost` на keyed-версии с `owner` как покупателем и рыночной оплатой «своих» материалов;
   - `returnInvestmentBufferCents` и `closeAssetAndLiquidate` (`4486-4505`, `5300-5322`): убрать fallback `elitesPoolRef`; для отсутствующего кошелька использовать `getAllowedOwners`/пропорциональное распределение среди живых ключей или явный аудит, не отправлять молча в `elites`.

---

## Этап 7. Торговля, деревни, услуги, нейтралы и private AI

### Файлы
- `src/game/propertyEconomy.ts`
- `src/game/money.ts`
- `src/game/neutralArmies.ts`
- `src/game/neutralArmyAI.ts`
- `src/game/economy.ts`
- `src/game/logistics.ts`

### Задачи
1. **Убрать `privatePool` как алиас элит** из бизнес-логики (`money.ts:386-395`):
   - определить helper `getLivePrivatePools(city)` (живые классы) и `payFromLivePrivatePools(state, city, amountCents, reason, ledger, opts)` — водопад/пропорциональное списание из `investPool[key]` живых классов;
   - `village_sell` (`propertyEconomy.ts:3521-3553`): плательщик — живые частные пулы (водопад по фиксированному порядку); купленный `timber/food` зачислять в ключи, пропорционально фактическим взносам; если платит один ключ — в него;
   - `payServiceAsset` (`3266-3375`): ветки `'pool'`/`'elitesPool'` заменить на водопад live private investPools; `'citizens'` — по живым классовым кошелькам, без доступа к `elites` при его отсутствии; `'state'` — treasury;
   - `service:...:elitesPool`/`privatePool` причины заменить на key-specific (`investPool:workers`, и т.п.);
   - `dividend` fallback `getOwnerDividendWallet(...) ?? classWallet.elites` (`3822-3828`) заменить на явный выбор живого владельца/ошибку/аудит.
2. **`village_buy`** (продажа городу? `propertyEconomy.ts:3487-3519`) и все `settleResourceSale` с `usePubOfferLimit`:
   - продавцы — `state` (с `computePublicOffer` reserve/offer) и живые частные ключи в фиксированном порядке;
   - `maxPrivOffer`/`maxPubOffer` пересчитать на ключи; физическое списание и оплата по одному ключу;
   - `village.creditsCents` меняется только через `transfer` с/на `vRef`; обновлять `villageNetInflowCents` для neutral conservation.
3. **`private AI`:**
   - `liveOwnerKeys` заменить `ALL_OWNERS`/жёсткие списки инвесторов (`4916-4918`) на динамический список с приоритетом `state` (если разрешён) и живых классов;
   - `getFreeInvestPoolCents`/reserve floors: убрать отдельные ветки `elites` в пользу `liveOwnerKeys`/конфига по ключу;
   - частные коллективные стройки/`village_sell`/услуги — через `liveOwnerKeys` (см. выше), без `elites` fallback.
4. **Нейтралы:**
   - `neutralArmies.ts`: убрать `investPool.elites` (`73-99`), `takePrivateDerived` (`47-52`), прямые записи `privateStock.derived.ammo/steel/food` (`112-161`); использовать keyed helpers (`takeStockFromLiveKeys` / `tradeStockAtomic` с `consume: true`), платить из живых private investPools в фиксированном порядке;
   - `neutralArmyAI.ts:171-181` — то же;
   - `planetGen.ts` начальный запас нейтралов — по живым ключам;
   - при отсутствии живых классов — явный fallback/лог, не обращение к удалённому `elites`.
5. **`money.ts`:** `sumAllMoneyCents`/`sumCityMoneyCents`/`ensureCityClasses`/`resetCityClassTurnTelemetry` и прочие циклы по классам — заменить фиксированные `['workers','specialists','elites']` на динамический список существующих классов (с сохранением типов, если классы опциональны); `ensureCityClasses` не должен принудительно воссоздавать удалённый класс; `syncCityLegacyMirrors`: `regionalPoolCents` — сумма живых investPool (или явно deprecated-поле, обновляемое по новому правилу), `citizenCreditsCents` — сумма кошельков.
6. **`debugLog.ts`:** ключи `investPool.elites`/`privatePool`/`elitesWallet` сделать агрегируемыми по живым классам; не требовать существования elites; UI-таблицы (`EconomyLedgerModal`, `EconomyLogModal`) — колонки по живым ключам/4 ключам с `—`/скрытием отсутствующих.

---

## Этап 8. Перевозки, логистика, автозакупка

### Файлы
- `src/game/logistics.ts`
- `src/game/reducer.ts`
- `src/game/economy.ts`

### Задачи
1. `dispatchCargoShipment` (`logistics.ts:508-559`):
   - параметры `sourceOwnerKey`, `targetOwnerKey`, `payerOwnerKey?`;
   - списание из `warehouse[resource][sourceOwnerKey]`; проверка ёмкости/резервов по ключу;
   - при отправке писать `sourceOwnerKey/targetOwnerKey` в `CargoShipment`.
2. Доставка (`logistics.ts:1380-1431`):
   - зачислять в `warehouse[resource][targetOwnerKey]` целевого города с проверкой ёмкости/overflow;
   - `addResourceToCityWarehouse` вызывать с ownerKey и `mode`.
3. Автозакупка/заказы (`logistics.ts:2306+`, `reducer.ts:1440-1520`, `economy.ts:7106-7155`):
   - продавцы/покупатели — keyed; для госзакупки продавцы `state -> workers -> specialists -> elites`; оплата продавцу в его revenue-кошелёк;
   - убрать `privatePool` и `publicStock/privateStock` как единые контейнеры.
4. `refundAndCancelCargoShipment`: возврат товара в `sourceOwnerKey` исходного города; возврат денег покупателю (`payerOwnerKey`/валюта); синхронизировать с ownership при отмене (по выбранному правилу: товар в sourceOwnerKey, деньги покупателю).
5. `addResourceToCityWarehouse` и `createEmptyCityLogisticsStats` — на keyed-ёмкость и `getStockView` для агрегатов.

---

## Этап 9. UI и адаптеры

### Файлы
- `src/App.tsx`
- `src/components/*` (`ResourceStrip`, `CostLabel`, `HexInspector`, `EconomyLedgerModal`, `EconomyLogModal`, `ArtisanalAmmoModal`, `ReservesPanel`, `PropertyAssetsPanel`, `HexContextMenu`, `ModelDesignPanel`)
- `src/game/debugLog.ts`

### Задачи
1. В `App.tsx`:
   - `ResourceStrip` topbar: передавать state-view `getStockView`/агрегат state; `privateStockpile` — privateTotal-view; credits для топбара — из `treasuryCents` через адаптер;
   - удалить зависимость от прямых `state.privateStockpiles`/`city.publicStock/privateStock`, где возможно.
2. `ResourceStrip`:
   - топбар показывает только `state`-ключ (как требуется);
   - tooltip: `state`, `privateTotal`, и разбивка `Гос / Раб / Спец / Элит` (отсутствующие ключи — `—`/скрыты);
   - потоки `publicProd/publicCons/privateProd/privateCons` оставить агрегатами (state vs private) или добавить keyed-разбивку, если требуется.
3. `CostLabel`/affordability:
   - проверять state-view; если `autoProcure` включён — учитывать `privateTotal`/живые ключи и показывать отдельно «на госскладе» и «с закупкой»;
   - `resolveCostWithProcurement` возвращает агрегированные поля + per-key детали.
4. `HexInspector`/`EconomyLedgerModal`:
   - город/склад: таблица по ключам (4 колонки или state/privateTotal + раскрытие), две полосы ёмкости (state/publicCap и privateTotal/privateCap);
   - `EconomyLedgerModal`/`EconomyLogModal` — обновить колонки/агрегаты privatePool; `debugLog` CSV/аудит — без elites-хардкода.
5. Все компоненты, читающие `city.publicStock`/`privateStock` (`HexInspector`, `EconomyLedgerModal`, `PropertyAssetsPanel`, `HexContextMenu`, `ArtisanalAmmoModal`, `ReservesPanel`, `ModelDesignPanel`), перевести на `getStockView`/`getWarehouseQty`; для `CostLabel` передавать view.

---

## Этап 10. Миграция и совместимость

### Файлы
- `src/App.tsx` (`normalizeGameState`, `loadSavedState`, `handleImportJson`)
- `src/game/reducer.ts`
- `src/game/economy.ts`

### Задачи
1. Определить версию/детект формы:
   - сейчас `loadSavedState`/`handleImportJson` требуют `parsed.version === STATE_VERSION` (`App.tsx:327-345`, `916-930`); либо поднять версию и принимать предыдущую в миграции, либо оставить `STATE_VERSION` и определять старую форму по наличию `city.publicStock/privateStock` и отсутствию `city.warehouse`. Зафиксировать в коде: поддержать старую форму явно, не полагаться на мёртвую миграцию `< 15`.
2. Миграция города:
   - если есть `warehouse` — нормализовать целые единицы (`Math.round`/кламп >= 0) по `STOCK_SCALE`; отсутствующие ресурсы/ключи заполнить нулями;
   - если есть старые `publicStock`/`privateStock`:
     - `publicStock` -> `warehouse[res].state` (для owned; для neutral перенести в живой частный ключ, т.к. `state` в нейтральном не используется);
     - `privateStock` -> если `elites` является живым ключом — в `elites` (сохраняет текущее поведение), иначе распределить через `splitStockUnits` между живыми частными ключами пропорционально населению (fallback — равные доли; если живых нет — создать/использовать первый живой класс, для neutral — workers);
     - все числа перевести в `toStockUnits` (сотые), сумма по ключам должна точно равняться старой сумме после округления;
   - старые `state.stockpiles[f]`/`privateStockpiles[f]`: добавлять в городские склады только если у городов вообще не было старых складов (сценарий pre-v15); для сейвов, где городские склады уже есть, не добавлять повторно; после миграции пересобрать `syncFactionStockpilesFromCities`.
3. Миграция процессов:
   - `cargoShipments` без ownerKey: `sourceOwnerKey`/`targetOwnerKey` по `sourceSector`/`sector` (`public -> state` для owned, иначе первый живой; `private -> первый живой private key`, предпочтительно elites если жив);
   - `pendingAssetOrders`: `ownerKey` по `owner` (state/класс) или первому живому; `deliveredSteel` и локальные материалы — по тому же правилу;
   - проекты/резервы (`roadProject`, `buildingProjects`, `construction`): `reservedMaterials` распределить в per-owner по `fundedByPool`/ownership (public -> state, private -> выбранный живой private key); сохранить суммы;
   - записать в лог миграции количество перенесённых единиц/ключей.
4. Credits:
   - не переносить в склад; `treasuryCents` остаётся авторитетным;
   - если старый `state.stockpiles[f].derived.credits` расходится с `treasuryCents`, приоритет у `treasuryCents` (как сейчас `ensureStateMoneyCents`).
5. Новые игры:
   - `createSetupState` и `createSetup` создают `warehouse`; стартовый запас — в `state`-ключ; старые поля не создавать.
6. Сохранение:
   - сохранять только `warehouse` (и совместимые производные поля не делать авторитетными); при загрузке пересчитывать views/агрегаты. Не сохранять одновременно старые и новые склады, чтобы не было двойного учёта.

---

## Этап 11. Аудит, тесты и проверки

### Файлы
- `src/game/economyAudit.test.ts`
- `src/game/debugLog.ts`
- новые тесты/хелперы

### Задачи
1. Обновить `economyAudit.test.ts`:
   - заменить прямые `city.publicStock.raw.*`/`privateStock.derived.*` (строки 250-251, 301, 376-377, 444-450, 680-681, 743-746, 785-792, 829-836, 914-915, 983-1030, 1049-1050, 1202-1245, 1390-1397, 1454-1459, 1516-1559, 1570, 1606-1609, 1679-1688, 1800-1805, 1972-1974, 2096-2099) на `seedStock`/`warehouse`-хелперы;
   - существующие проверки `driftCents === 0`/`sumAllMoneyCents` сохранить.
2. Добавить хелперы тестов:
   - `seedWarehouse(city, resource, { state, workers, specialists, elites })` с переводом в целые единицы;
   - `assertStockConservation(before, after, flows)` — проверка целочисленного изменения по ключам/ресурсам с учётом fresh-выпуска, продаж, стройки, деревни, overflow/sink, перевозок и резервов;
   - `assertNoElitesHardcode`/тест с `city.classes` без `elites` (или с нулевым/отсутствующим классом) для нейтралов, private AI, `splitProportionalCents`, UI-адаптеров.
3. Новые тесты:
   - **Производство:** выпуск актива делится по `equityCents`, сумма 4 ключей точно равна выпуску (в целых единицах), остаток — доле с наибольшим весом; при нулевом equity — fallback на живые ключи без `elites`;
   - **Fresh-выпуск:** продажа в этом же ходу оплачивает `asset.cashCents` до объёма fresh-claim, остаток — `treasury`/`investPool[key]`; нераспроданный fresh в конце хода становится чистым запасом, следующая продажа идёт владельцам ключей;
   - **`tradeStockAtomic`:** нехватка денег/товара — нет частичного списания; `costCents` считается через `Math.floor` (не `round`), проверка границы `balance * STOCK_SCALE % priceCents` (раньше `round` мог дать +1 цент сверх баланса), `movedUnits -= 1` при превышении, минимум 1 цент; внутренний расчёт при совпадении кошельков; «свои» ключи первыми, затем `state -> workers -> specialists -> elites`;
   - **Выручка:** state-ключ -> treasury, класс -> `investPool[key]`; дивиденды по `equityCents` как раньше;
   - **Ёмкость/overflow:** state vs publicCap, сумма классов vs privateCap; overflow `block`; overflow `sell` переводит товар в ключ покупателя и деньги продавцу; при отсутствии покупателя — явный sink в `logisticsStats`/аудите;
   - **Перевозки/резервы:** отмена возвращает товар в `sourceOwnerKey`, деньги покупателю; `pendingAssetOrders` возвращают локальные/доставленные материалы тому, кто платил;
   - **Нейтралы:** нет `elites` — militia и neutral AI работают через `liveOwnerKeys`;
   - **Миграция:** старый город с `publicStock/privateStock` -> `warehouse` без потерь (с учётом `STOCK_SCALE`), credits не попали в склад, старые агрегаты не задвоились; старые `cargoShipments`/проекты получили ownerKey;
   - **Conservation:** после каждого хода сумма 4 ключей = total (без округления), физический drift по учтённым потокам = 0 в целых единицах, денежный drift = 0.
4. Обновить `debugLog.ts`:
   - добавить stock-аудит по городам/фракциям (по аналогии с `checkWalletDrift`/`finalizeFactionTurnAudit`), с записью расхождений по `city/resource/key`;
   - убрать жёсткие wallet-ключи `investPool.elites`/`elitesWallet`/`privatePool` из обязательных проверок; агрегировать по живым классам; CSV/UI-экспорт обновить.
5. Проверки реализации:
   - `npm run lint` (`tsc --noEmit`);
   - `npm test` (`tsx --test src/game/economyAudit.test.ts`) — в `package.json` скрипт есть;
   - `npm run build`.
   - После каждого этапа (особенно 3, 5, 6, 7) прогонять lint/test, чтобы ловить регрессии поэтапно.

---

## Порядок реализации и контрольные точки

1. **Этап 1-2:** типы, `warehouse`, `STOCK_SCALE`, `getStockView`, `liveOwnerKeys`; credits-писатели; `planetGen`/`ensureCityStocks`/`syncFactionStockpilesFromCities`.
   - Контрольная точка: проект компилируется; старые UI-чтения работают через `getStockView`; деньги не изменились; `npm run lint`.
2. **Этап 3-4:** свежий выпуск, keyed-продажи, входы, capacity/overflow.
   - Контрольная точка: тесты производства/продаж/ёмкости/денежного drift; старые `publicStock/privateStock` больше не мутируются в `propertyEconomy`.
3. **Этап 5-6:** `tradeStockAtomic`, стройка/активы/заказы/резервы/возвраты.
   - Контрольная точка: тесты атомарности, возвратов, `liveOwnerKeys` для смешанных активов; нет прямых `addStockpilePhysicalValue(city.publicStock/privateStock)` в этих путях.
4. **Этап 7-8:** торговля, деревни, услуги, нейтралы, private AI, перевозки/автозакупка.
   - Контрольная точка: тест «без elites» проходит; нейтралы и private AI не используют `privatePool/elites`; отмены перевозок сохраняют деньги/товар.
5. **Этап 9-10:** UI-адаптеры, миграция, старые сейвы.
   - Контрольная точка: загрузка старого и нового сейва; тултипы/склад показывают 4 ключа; топбар — state; миграция без потерь; `npm test`, `npm run build`.
6. **Этап 11:** полный аудит/тесты, удаление оставшихся legacy-записей и хардкодов `elites`.

## Риски и заметки

- **Fresh-выпуск не персистится:** реестр живёт только внутри `runCityPropertyTurn`; в прогнозе (`getTreasuryPropertyFlowForecast`) он тоже должен быть локальным. В конце хода остаток fresh-claim истекает, товар остаётся в ключах как чистый запас — это сохраняет текущее поведение pay-on-sale только для выпуска текущего хода.
- **Актив без выручки от старого запаса:** при варианте A актив получает деньги только за fresh-выпуск текущего хода. Если товар не продан в этом ходу, в следующем продажа пойдёт владельцам ключей; актив не получит `lastRevenueCents`/`lastDividendCents` за этот товар. Это ожидаемо, но может влиять на payback/downsizing; проверить на тестах и при необходимости скорректировать P&L-метрики, не меняя правило выручки.
- **Внутренние расчёты:** `treasury -> treasury` и `investPool[key] -> investPool[key]` не должны падать из-за `transfer(...) === 0`; вводить явный `internal_settlement` без денежной ноги.
- **Округления:** все проверки/переводы делать в целых единицах склада и целых центах; не смешивать `fromCents`/`toCents`/`Number.toFixed` в хранимых значениях. Цена — одна функция в целых центах. Стоимость покупки считать через `Math.floor` (с минимумом 1 цент), а не `Math.round`; после расчёта `maxAffordableUnits` обязательно проверять `calcCostCents(units, price) <= balance` и уменьшать `movedUnits` на 1 при превышении, иначе округление вверх может списать на 1 цент больше баланса.
- **Старые поля:** не оставлять `publicStock/privateStock` как самостоятельные записываемые объекты; иначе `syncFactionStockpilesFromCities` и прямые записи снова разойдутся. Для UI/тестов — только функции-views.
- **Классы:** если класс отсутствует в `city.classes`, ни один helper не должен обращаться к `classes.elites` напрямую; типы `CityClasses`/`ALL_CLASSES` придётся либо сделать опциональными, либо покрыть runtime-проверками `liveOwnerKeys`. Для удаления класса из сейва миграция должна явно перераспределить его склад/equity/кошельки по правилам, согласованным отдельно.
