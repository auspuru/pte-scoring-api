'use strict';

const { createHash, timingSafeEqual } = require('node:crypto');
const { aggregate } = require('./aggregation');
const { digest } = require('./paper');
const { projection } = require('./independent-recovery');

function createRecoveryObservation({store,approval,access,now=Date.now}) {
  if (!approval || !access) return null;
  let target, auth;
  try { target=JSON.parse(approval); auth=JSON.parse(access); } catch { return null; }
  if (!target || typeof target.owner!=='string' || typeof target.attempt!=='string' || typeof target.operation!=='string' ||
      !/^[a-f0-9]{64}$/.test(auth?.keyHash) || !Number.isSafeInteger(auth.expiresAt)) return null;
  const expected = Buffer.from(auth.keyHash,'hex');
  return async function observe(req,res) {
    res.set('Cache-Control','no-store');
    const token=req.get('x-recovery-observation');
    if (now()>=auth.expiresAt || typeof token!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(token) ||
        !timingSafeEqual(createHash('sha256').update(token).digest(),expected)) return res.sendStatus(404);
    try {
      const record=await store.get(target.owner,target.attempt);
      const operation=record?.state.assessment?.independentRecovery;
      if (!record || record.paper.id!==target.paper || record.paper.version!==target.paperVersion ||
          !operation || operation.operation!==target.operation && operation.operation!==target.continuationOf) return res.sendStatus(404);
      const {ready,assessedCount,excludedCount,partialCount,items}=aggregate(record.paper,record.state);
      const assessment=record.state.assessment;
      const earlierMarks=Object.fromEntries(Object.entries(assessment.items||{}).filter(([id,job])=>job.status==='assessed'&&!Object.hasOwn(operation.items,id)));
      const previousMarksPreserved=typeof operation.confirmedHash==='string' && digest(earlierMarks)===operation.confirmedHash;
      const unavailableTraits=items.flatMap((item,index)=>target.questions?.includes(item.id)&&item.unavailableTraits?.length
        ? [{number:index+1,traits:item.unavailableTraits}] : []);
      return res.json({ready,assessedCount,excludedCount,partialCount,unavailableTraits,previousMarksPreserved,
        observing:operation.operation===target.operation?'current':'prior',recovery:projection(record.state)});
    } catch { return res.status(503).json({status:'inspection-unavailable'}); }
  };
}

module.exports={createRecoveryObservation};
