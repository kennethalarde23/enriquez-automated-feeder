// Feeding anomaly rules. Pure functions, testable without Firebase.
const SETTINGS = Object.freeze({tolerancePercent:10, lowFeedPercent:20, maxDispenseMs:120000, minimumMotionObservationMs:60000});
const finite = x => typeof x === 'number' && Number.isFinite(x);
function analyze(event) {
  const alerts=[];
  const add=(rule,title,message,severity='warning')=>alerts.push({rule,title,message,severity,type:severity});
  if(event.kind==='feeding_progress') return alerts; // Do not classify unfinished feeding as under-dispensed.
  if(event.kind!=='feeding_complete') return alerts;
  const target=event.targetGrams, actual=event.amountGrams;
  if(!finite(target)||target<=0||!finite(actual)||actual<0) add('RB_SENSOR','Invalid weight measurement','Target or measured weight is invalid','danger');
  else {
    const pct=(actual-target)/target*100;
    if(pct < -SETTINGS.tolerancePercent) add('RB_UNDER','Under-dispensing',`Target ${target}g, measured ${actual}g (${Math.abs(pct).toFixed(1)}% short)`);
    if(pct > SETTINGS.tolerancePercent) add('RB_OVER','Over-dispensing',`Target ${target}g, measured ${actual}g (${pct.toFixed(1)}% excess)`,'danger');
  }
  if(event.endReason==='timeout') add('RB_TIMEOUT','Dispensing timeout','Local controller stopped dispensing after its safety timeout','danger');
  if(event.endReason==='sensor_fault') add('RB_SENSOR','Load-cell fault','Local controller stopped because the weight reading was invalid','danger');
  if(finite(event.dispenseDurationMs)&&event.dispenseDurationMs>SETTINGS.maxDispenseMs) add('RB_DURATION','Long dispensing duration',`Elapsed ${event.dispenseDurationMs}ms exceeds configured ${SETTINGS.maxDispenseMs}ms`);
  if(finite(event.feedLevelPercent)&&event.feedLevelPercent<=SETTINGS.lowFeedPercent) add('RB_LOW','Low hopper feed level',`Hopper feed level ${event.feedLevelPercent}%`);
  if(event.pir && event.pir.valid===true && event.pir.motionSeen===false && finite(event.pir.observationMs) && event.pir.observationMs>=SETTINGS.minimumMotionObservationMs) add('RB_MOTION','No movement observed','No motion at this hog feeding position during the observation window');
  return alerts;
}
module.exports={analyze,SETTINGS};
