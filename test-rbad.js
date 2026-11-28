const assert=require('node:assert/strict');const {analyze}=require('./rbad');
const base={kind:'feeding_complete',targetGrams:1000,amountGrams:1000,endReason:'target_reached'};
assert.equal(analyze(base).length,0);
assert(analyze({...base,amountGrams:650}).some(a=>a.rule==='RB_UNDER'));
assert(analyze({...base,amountGrams:1250}).some(a=>a.rule==='RB_OVER'));
assert(analyze({...base,endReason:'timeout',amountGrams:500}).some(a=>a.rule==='RB_TIMEOUT'));
assert.equal(analyze({kind:'feeding_progress',targetGrams:1000,amountGrams:200}).length,0);
assert(analyze({...base,pir:{valid:true,motionSeen:false,observationMs:300000}}).some(a=>a.rule==='RB_MOTION'));
console.log('RBAD tests passed');
