import { createSetupState, gameReducer, startGameState } from './src/game/reducer';
import { syncDisplayCreditsFromCents } from './src/game/money';
import { ensureCityStocks, addStockpilePhysicalValue, getStockpilePhysicalValue } from './src/game/constants';

const setup = createSetupState();
setup.config.seed = 42;
let state = startGameState(setup);
const faction = state.currentFaction;
let city = state.cities.find((c) => c.owner === faction)!;
// give resources/credits and ensure coal
state.treasuryCents[faction] = 5_000_000;
city.publicStock.derived.steel = 1000;
city.publicStock.raw.timber = 1000;
city.publicStock.raw.iron = 1000;
city.publicStock.raw.coal = 1000;
syncDisplayCreditsFromCents(state);
const res = gameReducer(state, { type: 'OPEN_HEX_ASSET', x: city.x, y: city.y, sector: 'steel_mill' });
console.log('open error', res.lastAssetOpenError, 'assets steel_mill', res.assets.filter(a => a.sector === 'steel_mill'));
state = res;
city = state.cities.find((c) => c.id === city.id)!;

for (let t = 0; t < 3; t++) {
  const b = {
    ironPub: city.publicStock.raw.iron,
    ironPriv: city.privateStock.raw.iron,
    coalPub: city.publicStock.raw.coal,
    steelPub: city.publicStock.derived.steel,
    mill: state.assets.find(a => a.sector === 'steel_mill') ? {
      units: state.assets.find(a => a.sector === 'steel_mill')!.units,
      out: state.assets.find(a => a.sector === 'steel_mill')!.lastOutput,
      inR: state.assets.find(a => a.sector === 'steel_mill')!.lastInputRatio,
      w: state.assets.find(a => a.sector === 'steel_mill')!.lastWorkersAllocated,
      cash: state.assets.find(a => a.sector === 'steel_mill')!.cashCents,
    } : null,
  };
  let guard = 0;
  do {
    state = gameReducer(state, { type: 'END_TURN' });
    guard++;
  } while (state.currentFaction !== faction && guard < 10);
  city = state.cities.find((c) => c.id === city.id)!;
  const mill = state.assets.find(a => a.sector === 'steel_mill');
  console.log('after turn', t + 1, 'BEFORE', b, 'AFTER', {
    ironPub: city.publicStock.raw.iron,
    ironPriv: city.privateStock.raw.iron,
    coalPub: city.publicStock.raw.coal,
    steelPub: city.publicStock.derived.steel,
    mill: mill ? { units: mill.units, out: mill.lastOutput, inR: mill.lastInputRatio, w: mill.lastWorkersAllocated, cash: mill.cashCents } : null,
    statsIron: city.marketStats?.iron,
  });
}
