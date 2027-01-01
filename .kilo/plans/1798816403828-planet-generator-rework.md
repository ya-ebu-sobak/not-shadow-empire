# Planet Generator: полная замена модели гекса + паспорт планеты

Итог обсуждения с пользователем. Реализовывать на отдельной ветке; существующие тесты адаптируются механически под новую модель (разрешено), старые сейвы не поддерживаются.

## Зафиксированные решения

1. **Полная замена модели гекса.** `TerrainType` = 5 базовых типов: `0 liquid, 1 plain, 2 hills, 3 canyon, 4 mountain`. Лес, пустыня и лёд — не базовый террейн, а слой `cover`. Старые id `2/5/7/8` удаляются из рантайма.
2. **Руины — отдельный слой.** `tile.ruins` остаётся единственным источником руин; оверлей `terrain = 8` и `baseTerrain` удаляются вместе с `syncTileRuinsTerrain`/`RUINS_TERRAIN_ID`. Боевые бонусы руин (защита/скрытность) переносятся в хелпер по наличию руин.
3. **Совместимости со старыми сейвами нет.** `STATE_VERSION` увеличивается (`100 -> 101`). `App.tsx` уже отбрасывает сейвы с `version !== STATE_VERSION`; проверку импорта сохранить. Старые тесты адаптируются под новые константы/хелперы.
4. **`planetClass` обязателен в `PlanetConfig`.**
5. **Класс + ключевые оси вводятся пользователем; остальное выводится из класса и seed.** Поля: `planetClass`, `planetAge?`, `gravity?`, `solarOutput?`, `axialTilt?`. Явные override-поля для UI/тестов: `atmosphere?`, `rhl?`, `bhl?`, `waterQuality?`, `seasons?`, `moisture?`, `precipitation?`. Старые `water/climate/ruggedness` остаются необязательными override-ползунками поверх пресета класса.
6. **Дефолт `terran` — нейтральный baseline:** `gravity=1`, `solarOutput=1`, `axialTilt=0` (1 сезон), `atmosphere=breathable`, `rhl=0`, `bhl=0`, `waterQuality=fresh`, фертильность на тех же значениях, что старый террейн. Все новые множители для него = 1, поэтому экономические ожидания существующих тестов не перекалибруются. У остальных 7 классов атмосфера/rhl/bhl/влажность/вода/сезоны выводятся по весам; `breathable` по умолчанию доступен только `terran`.
7. **Сезоны хранятся в `GameState`** (`seasonIndex`), обновляются в `END_TURN` при завершении полного мирового хода; длина сезона — константа `PLANET_SEASON_LENGTH_TURNS = 12`.
8. **Новые здания делаются сразу:** один новый сектор `hydroponics` («Гидропоника / закрытый купол»). Выход не зависит от `fertility`, `rhl/bhl`, сезонов и осадков; высокий расход энергии, минимальная вода, дорогой вход. Открытая ферма остаётся сектором `farm`.
9. **Опасности среды — только модификаторы и ограничения.** Никакой летальности/предметов защиты/скафандров в этом этапе. `rhl/bhl`, радиация, кислотные/пепельные осадки и вулканизм режут/блокируют открытые фермы и ветроуловители, добавляют строительную наценку, отображаются в паспорте/инспекторе/отчёте. `hydroponics` их игнорирует.
10. **Подключаемые механики:** эффективность `solar_panel` (светимость × атмосфера/помутнение), открытая ферма (фертильность × сезон × опасности × качество воды), выход водокачек (качество воды), отопление городов (температура/сезон), `mv`/`fuelPerMove` юнитов (гравитация), стоимость строительства и найма (гравитация × hazardExposure). Авиации в игре нет — не добавлять. Надбавка за стройку должна уходить исполнителям (сохранение денег), не сжигаться.
11. **Ресурсные ключи не расширяются.** `wood` — это существующий запас `tile.forestTimber/forestMaxTimber`; `metal/rare` — существующие `iron`/`rare` и производная сталь; `organics` не вводится (нет потребителей). Новые ключи ломают склады, рынок, UI и тесты без пользы.

## Этап 1. Модель данных и слой террейна

Файлы: `src/game/types.ts`, `src/game/constants.ts`, новый `src/game/terrainModel.ts`.

- Ввести типы:
  - `PlanetClass = 'terran'|'desert'|'volcanic'|'oceanic'|'ice'|'barren'|'jungle'|'toxic'`
  - `PlanetAge = 'young'|'mature'|'ancient'|'primordial'`
  - `Atmosphere = 'breathable'|'thin'|'toxic'|'none'`
  - `WaterQuality = 'fresh'|'brackish'|'toxic'`
  - `TerrainType = 0|1|2|3|4` (`liquid, plain, hills, canyon, mountain`)
  - `CoverType = 'none'|'forest'|'swamp'|'arid'|'ice'`
  - `PlanetConfig`: добавить обязательный `planetClass` и опциональные поля из решения 5.
  - `ResolvedPlanet`: `planetClass, planetAge, gravity, solarOutput, axialTilt, atmosphere, rhl, bhl, hazardExposure, seasons, moisture, precipitation, waterQuality, baseTemperatureC, seasonTemperatures[], liquidKind ('water'|'lava'|'acid'), solarEfficiency`.
  - `PlanetReport` и `GameState`-поля `planet: ResolvedPlanet`, `planetReport: PlanetReport`, `seasonIndex: number`.
- `HexTile`:
  - `terrain: TerrainType`;
  - `cover: CoverType`; лесной уровень (`0..3`) вычисляется хелпером из `forestTimber` (пороги `FOREST_COVER_THRESHOLDS`: 0 / 1..4999 редколесье / 5000..9999 лес / ≥10000 чаща);
  - `elevation`, `moisture`, `precipitation`, `temperature`, `distanceToCoast`, `fertility` (0..1+);
  - `hazards: { rad: number; toxin: number; volcanic: number; acid: number }`;
  - `shape?: 'lake'|'dry_channel'` (или отдельные флаги) для валидации рек/озёр;
  - `hasRiver?: boolean` — кэш-флаг «через гекс проходит река» (не источник истины), `frozen?: boolean` для замёрзшей воды/реки;
  - каноническое представление рек остаётся рёберным: `state.riverEdges: string[]` (ключи `riverEdgeKey`, проверка `tileHasRiver`) — `hasRiver` заполняется генератором/при изменении `riverEdges`, отдельные per-tile рёбра не вводим;
  - `ruins` без изменений; `baseTerrain` удалить.
- `terrainModel.ts`: таблицы базового террейна (move/defense/conceal/entrench) + `getEffectiveCover(tile)`, `isForestTile(tile)`, `isTilePassable(state/tile)`, `getTileMoveCost(tile)`, `getTileDefenseMult(tile)`, `getTileConcealMult(tile)`, `getTileEntrenchBase(tile)`. Хелперы учитывают cover и руины (бонус руин при остатке > порога). Матрица совместимости `terrain × cover`: liquid — только none; plain/hills — none/forest/swamp/arid/ice; canyon — none/arid/ice; mountain — none/ice.
- Удалить `RUINS_TERRAIN_ID`, `RUINS_TERRAIN_THRESHOLD`-оверлей, `syncTileRuinsTerrain`, `baseTerrain` из всех вызовов (`planetGen.ts`, `propertyEconomy.ts`, `economy.ts`, `ruinLayerRenderer.ts`).
- Обновить все таблицы `TERRAIN_NAMES/COLORS/MOVE_COST/DEFENSE/FERTILITY/CONCEAL_MULT/ENTRENCH_BASE` на 5 типов. Массово заменить прямые чтения `TERRAIN_MOVE_COST[tile.terrain]`, `TERRAIN_FERTILITY[tile.terrain]`, `tile.terrain === 2/4/7/8` на хелперы/поля в:
  `movement.ts`, `combat.ts`, `economy.ts`, `propertyEconomy.ts`, `catalog/requirements.ts`, `catalog/foundCity.ts`, `commands/economy/shared.ts`, `commands/economy/construction.ts`, `foundCityLifecycle.ts`, AI-модулях, `HexMapCanvas`, `HexInspector`, `HexContextMenu`, рендерерах.
- Требования каталога: `isFertile` → `tile.fertility > 0`; `forestTimber` → лесной cover/уровень > 0; `adjacentGlacier`/`requiresGlacier` → `cover === 'ice'`; `waterSource` учитывает реку/море/водоносный слой как раньше.
- `STATE_VERSION = 101`; `createSetupState` создаёт конфиг с `planetClass: 'terran'` и инициализирует `planet/planetReport/seasonIndex=0` (после этапов 2–3).

## Этап 2. Паспорт, пресеты классов, RNG, конфликты

Файлы: новый `src/game/planet/passport.ts`, `src/game/reducer.ts`.

- Таблица 8 пресетов: влажность/осадки, диапазоны гравитации/светимости/наклона, веса атмосферы (terran = 100% breathable; у остальных breathable по умолчанию 0), диапазоны rhl/bhl, waterQuality, доминирующие cover, предрасположенность к hazard, `liquidKind` (lava для volcanic, acid для toxic, water для остальных).
- Детерминированный RNG: отдельные потоки от seed для паспорта, террейна, гидрологии, ресурсов/леса, cover/hazards. Повторный вызов с тем же конфигом даёт идентичные тайлы и отчёт.
- `resolvePlanetConfig(config): { planet: ResolvedPlanet; clampedFields: PlanetReport['clampedFields'] }`:
  - `atmosphere === 'none'` → `precipitation = 0`, запрет открытой воды, `waterQuality = 'fresh'`; `liquidKind` lava/acid только если класс допускает; в отчёт `vacuum`-маркер.
  - Сильный минус (`baseTemperatureC < -5` или зимний сезон ниже 0) → открытая вода/реки помечаются замёрзшими (`frozen`), реки отключаются/замерзают; открытые фермы получают зимний множитель.
  - Экстремальная жара + сухость → минимум осадков, низкая fertility вне оазисов (рядом с водой/водоносным слоем).
  - `toxic`-атмосфера/вулканическая завеса → `solarEfficiency` режется даже при высоком `solarOutput`.
  - `gravity < 0.6` → `breathable` клампится в `thin` (если не задан явный override и не спец-флаг), в `clampedFields`; `gravity > 1.6` зажимает пиковые высоты/ridge; `ancient` снижает вероятность свежей лавы, повышает эрозию, залежи и руины.
  - Все правки пишутся в `clampedFields: { field, from, to, reason }[]`.
- `seasonTemperatures[]` рассчитываются из `solarOutput`, атмосферы, класса и `axialTilt`; `seasons` — из наклона/override (1..4). Для `terran` baseline с `axialTilt=0` — один сезон, температура = базовая.

## Этап 3. Генератор: 6 проходов, валидация, отчёт

Файл: `src/game/planetGen.ts` (переписать `generatePlanetWorld`, сохранив внешний контракт `GeneratedWorld` + добавив `planet`/`report`).

1. **Тектоника и высоты.** `elevation/ridge/fault`, маски `liquid/canyon/mountain` с учётом класса, возраста и гравитации. Каньоны — новые непроходимые коридоры (новый TerrainType), горы/жидкость непроходимы. Капиталы ставятся на проходимые равнины; существующую гарантию связности (BFS + прорубка проходимого пути) сохранить.
2. **Климат и сезоны.** `temperature`, `precipitation`, `moisture` по классу, `solarOutput`, атмосфере, наклону, широте и шуму. Ветры/дождевая тень для arid/swamp.
3. **Гидрология.** Истоки на `mountain`/`hills` (или высоком ridge), движение строго по градиенту высот, сток в `liquid` или замкнутый бассейн/озеро. Реки, не дошедшие до стока, превращаются в озеро (liquid-тайл, если вода не запрещена) или сухое русло (`dry_channel`), без «рек в никуда». Дистанция до берега для cover/fertility. При вакууме/мерзлоте — без открытых рек.
4. **Ресурсы, древесина, фертильность, руины.** Залежи по существующим правилам (с учётом класса/возраста, без затирания руин и стартовых гексов); лесной запас `forestTimber/forestMaxTimber` из влажности/осадков/класса; `fertility` из класса, осадков, близости воды, рельефа/cover, с учётом rhl/bhl/температуры (terran baseline повторяет старые значения: plain 1.0, forest 0.85, hills 0.6, arid 0.3, ice/canyon/mountain 0). Руины генерируются здесь и дальше не перезаписываются; существующие кластеры/центры/плотность по pre-fall population сохранить; на руинных гексах cover не ставится (или очищается), `ruins` не трогать.
5. **Cover и опасности.** Cover по матрице: лес по порогам `forestTimber`; болота в низинах/у берегов/у рек; arid в сухих/дождевых тенях; ice в холодных/высоких зонах; сглаживание пятен; `hazards` (rad/toxin/volcanic/acid) по классу и вулканизму; прибрежные/морские cover не ставить в глубине суши.
6. **Валидация и отчёт.** BFS/A* связности ключевых точек и стартов; проверка стартовых условий выживания (доступный источник воды + хотя бы один пригодный участок еды: фертильная земля или площадка под гидропонику с энергопотенциалом); при провале — reroll кандидатов с записью в `rerolledSeeds`/`unreachableSpawns`. `PlanetReport`: `clampedFields`, `rerolledSeeds`, `unreachableSpawns`, `typeShares` (terrain+cover), `riverStats`, `startChecks`, `invalidTiles`. Отчёт и `ResolvedPlanet` сохраняются в `GameState` при создании мира/старте игры.

## Этап 4. Экономика, сезоны, гидропоника, ИИ

Файлы: новый `src/game/planet/modifiers.ts`; `propertyEconomy.ts`, `economy.ts`, `catalog/*`, `design.ts`, `movement.ts`, `reducer.ts`, AI-модули.

- **`modifiers.ts`** — единые функции от `ResolvedPlanet`/`GameState`:
  - `getSolarEfficiency(planet)` — эффективная выработка СЭС;
  - `getOpenFarmMultiplier(state, tile)` — fertility × сезон × (rhl/bhl/acid/rad) × waterQuality (toxic-вода блокирует, brackish режет);
  - `getWaterQualityMult(planet)` — fresh 1 / brackish ~0.75 / toxic ~0.4 для водокачек;
  - `getHeatDemandMult(state, city)` — существующая широтная `0.75 + latitude*0.35`, умноженная на сезонно-температурный множитель (terran baseline = 1);
  - `getGravityBuildCostMult(planet)`, `getHazardBuildCostMult(planet)`, `getUnitGravityMobilityMult(planet)`.
- **Две экономические ветки.** Применить множители и в `PropertyAsset` (`propertyEconomy.ts`), и в легаси `HexBuilding`-производстве (`economy.ts`, в т.ч. `computeHexBuildingOutput`/превью, солнечная выработка ~строка 2486, ферма ~строка 1185, вода, отопление ~строки 3521 и дубликаты в `propertyEconomy.ts`, `foundCityLifecycle.ts`). Заменить дублирующий расчёт `climateHeatMult` единым хелпером.
- **Сезон в reducer.** `seasonIndex` инициализируется 0; в `END_TURN` после `next.turn++` (при завершении мирового хода) увеличивать каждые `PLANET_SEASON_LENGTH_TURNS` ходов по модулю `planet.seasons`. Хранится в сейве.
- **СЭС.** В обоих расчётах энергии умножать выработку `solar_panel` на `getSolarEfficiency(planet)` (абсолютный множитель, не менять `SECTOR_DEFS`).
- **Ферма и гидропоника.** `computeAssetSiteInfo` для `farm`: `siteMult = tile.fertility * getOpenFarmMultiplier(...)`; для нового `hydroponics`: `siteMult = 1` без fertility/сезонов/rhl/bhl/waterQuality, но с обычной зависимостью от энергии. Потребление энергии у существующей `farm` не меняется (`energyNeedPerUnit: 0.2`), вход по воде остаётся `0.4`; у `hydroponics` энергия ×5 (`energyNeedPerUnit: 1.0`), вода ÷5 (`inputsPerUnit.water: 0.08`). В легаси-ветке `economy.ts` те же правила для `farm`/`hydroponics`.
- **Новый сектор `hydroponics`:**
  - `HexBuildingType`, `AssetSector`, `ASSET_ENTRY_LIST/ASSET_SECTOR_LIST`, `META`/`RAW_SECTOR_DEFS`, `HEX_BUILDING_DEFS`, `HEX_BUILDING_TO_SECTOR`, `SECTOR_DEFS`, `PRIVATE_POOL_BUILD_COST`, staffing, needs.
  - placement: `nonUrban` + только проходимый не-жидкий террейн (`plain`, `hills`); `canyon`/`mountain`/`liquid` запрещены (непроходимы); effect `closedAgriculture` (новый `EffectId`), `iconKey` — переиспользовать `farm` или добавить отдельную иконку по правилам `TASK.md`.
  - экономика: `energyNeedPerUnit: 1.0` (×5 от `farm`), `inputsPerUnit.water: 0.08` (÷5 от `farm`), сталь + hitech на 10 юнитов, дорогие `setupCents`/`unitCostCents`, выход ~3 единицы еды/юнит; параметры вынести в каталог и откалибровать.
- **ИИ:** при выборе еды учитывать вилку: `farm` только если есть валидная площадка и множитель > 0; `hydroponics` как фолбэк при отсутствии фертильной земли/высоких rhl/bhl/сезонах, но при наличии энергомощностей; обновить needs/эвристики и проверки размещения.
- **Гравитация для юнитов.** В `design.ts` (`buildModelStats`) умножать `mv` и `fuelPerMove` на гравитационный множитель (нейтральный 1g = 1; `mv >= 1`). Проверить, что множитель не применяется повторно в `movement.ts`/`combat.ts`.
- **Строительная наценка.** Множитель `gravity × hazardExposure` применять только к кредитно-трудовой части стоимости (юниты, hex/city-постройки, open/expand ассетов), не к материалам. Дополнительные кредиты должны проходить существующими платежами исполнителям (не быть денежным стоком); проверить ledger/money-drift тесты.
- `solar_panel`/`water`/`wind_water` требования и выходы согласовать с `frozen`/вакуумом/классом (ветроуловитель штрафуется/блокируется при токсичной/пепельной атмосфере, при вакууме — без открытой воды).

## Этап 5. UI и рендер

- `PlanetSetupPanel.tsx`: выбор класса (8), возраста, гравитации, светимости, наклона; старые `water/climate/ruggedness` — как override; блок паспорта/отчёта (производные значения, `clampedFields`, доли типов, проверки старта).
- Брифинг/индикатор сезона: текущий сезон и его эффект в UI (панель/шапка/инспектор).
- `terrainRenderer.ts`, `terrainRaster.worker.ts`, `satelliteTerrain.ts`: отрисовка 5 базовых террейнов и cover-слоёв. Переиспользовать существующие текстуры (`carto_plains/hills/mountains/desert/glacier/forest`): liquid — вода, plain/hills/mountain — соответствующие, canyon — производная от гор; forest/arid/ice/swamp — оверлеи поверх базового террейна. Все режимы карты читают одни и те же поля.
- `forestLayerRenderer.ts` — лес по `cover === 'forest'`/уровню из `forestTimber`; `ruinLayerRenderer.ts` — только по `tile.ruins` (без terrain 8).
- `HexInspector.tsx`, `HexContextMenu.tsx`: террейн + cover, `fertility`, запас древесины/уровень леса, температура/осадки, опасности; заменить проверки `terrain === 2/4/6/7/8` на хелперы; показывать причину блокировки фермы/воды.
- Иконки/подсказки нового сектора `hydroponics` в `mapIcons.ts`/`buildingLayerRenderer.ts` (или переиспользовать иконку фермы до появления отдельного SVG).

## Этап 6. Тесты и проверка

- Механически адаптировать существующие тесты (разрешено):
  - всем конфигам добавить `planetClass: 'terran'`;
  - старые числовые террейны заменить: `0→liquid`, `1→plain`, `2→plain + cover forest (+timber)`, `3→hills`, `4/6→mountain`, `5→plain + arid`, `7→plain + ice`, `8` (руины-оверлей) → проверки по `tile.ruins`;
  - проверки `TERRAIN_*[t]`/`tile.terrain === N` заменить на новые константы/хелперы, сохраняя смысл проверок. `ruinsRework.test.ts` переписать под отдельный слой руин (без `terrain===8`/`baseTerrain`), сохранив проверки порогов, переработки и масштабирования от pre-fall population.
- Добавить `src/game/planetGenerator.test.ts` (и включить в `package.json` test script):
  - детерминизм: одинаковый конфиг → идентичные `tiles`, `planet`, `planetReport`; серия сидов для всех 8 классов;
  - `terran` всегда breathable; вакуум → `precipitation=0`, нет открытой воды; холод → `frozen`/лёд; жара+сухость → минимум осадков;
  - непроходимость `liquid/canyon/mountain`; связность стартов; реки всегда доходят до стока/озера/сухого русла;
  - cover согласован с `forestTimber`, руины не перезаписываются;
  - `resolvePhysicsConflicts` пишет `clampedFields` при low-g+breathable, vacuum+water и т.п.;
  - сезон: `seasonIndex` меняется в `END_TURN` строго по `PLANET_SEASON_LENGTH_TURNS`; зимний множитель режет открытую ферму и не трогает `hydroponics`;
  - множители на terran baseline = 1 (СЭС, ферма, вода, отопление, стройка, юниты);
  - классовые отличия: solar/waterQuality/gravity/heating/unit mobility и `hydroponics` vs `farm` при rhl/bhl;
  - деньги: строительная наценка не создаёт drift/сток.
- Команды: `npm run lint`, `npm run test`, `npm run build`. Дополнительно ручной прогон в клиенте: все 8 классов, переключение слоёв карты, инспектор, старт партии, смена сезона.

## Ключевые риски и что не забыть

- Миграция «полной заменой» затрагивает почти все чтения `tile.terrain`/`TERRAIN_*`; двигаться компилятором и хелперами, не оставлять прямых числовых сравнений.
- Две экономические ветки (`HexBuilding` и `PropertyAsset`) — множители вводить в обе либо доказать, что путь мёртв; иначе получим расхождение превью/симуляции.
- Генератор вызывается на каждое изменение конфига (`createSetupState`); 6 проходов + BFS/A* держать в пределах приемлемого времени на карте 30×20.
- Порядок проходов: руины и стартовые объекты не должны затираться cover/hazards/ресурсами; связность и стартовая вода/еда проверяются после всех проходов.
- Сохранение денег: любые наценки — только в оплачиваемую исполнителям часть; никаких `sink` без явного решения пользователя.
- `AGENTS.md` устарел в части тестов: `npm run test` в `package.json` уже есть; новые тесты добавлять отдельным файлом и дописывать в скрипт, не ослабляя существующие проверки.
