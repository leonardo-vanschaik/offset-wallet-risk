import test from 'node:test';
import assert from 'node:assert/strict';
import {DAY, TRAIN, TEST, closes, replay, route, SOL_MINT} from '../risk.js';
const sol={symbol:"SOL",metadata:{coinGeckoId:"solana"},marketStatus:"active",marketPubkey:"71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2"};
const path = Array.from({length:TRAIN+TEST+1},(_,i)=>90+i+2*Math.sin(i));
test("verified direct, distinct mint, proxy, unpriced and stable assets",()=>{
  assert.equal(route({coin:"solana",mint:SOL_MINT},[sol]).kind,"Direct");
  assert.equal(route({coin:"solana",mint:"other"},[sol]).kind,"Unavailable");
  assert.equal(route({coin:"dogwifcoin"},[sol]).kind,"SOL proxy");
  assert.equal(route({coin:null},[sol]).kind,"Unavailable");
  assert.equal(route({coin:"usd-coin"},[sol]).kind,"Cash");
  assert.equal(route({coin:"dogwifcoin"},[]).kind,"Unavailable");
});
test("held-out prices cannot influence a fitted proxy or initial hedge size",()=>{
  const one=replay(path,path,15,"SOL proxy");
  const moved=path.map((p,i)=>i>TRAIN?p*.2:p);
  const two=replay(moved,path,15,"SOL proxy");
  assert.equal(one.beta,two.beta);assert.equal(one.hedgeUnits,two.hedgeUnits);
  assert.ok(one.tradable);assert.ok(two.path.at(-1).spot+two.path.at(-1).hedge < -100);
});
test("direct paper hedge and flat training history",()=>{
  const m=replay(path,path,4,"Direct");assert.equal(m.hedgeUnits,4);
  assert.equal(m.path.at(-1).spot+m.path.at(-1).hedge,0);
  assert.equal(replay(path,path.map(()=>1),4,"SOL proxy").tradable,false);
});
test("missing dates refuse the replay",()=>{
  const days=path.map((p,i)=>[DAY*i,p]);const last=days.at(-1)[0];
  assert.deepEqual(closes(days,last),path);assert.throws(()=>closes(days.slice(1),last),/Missing/);
});
