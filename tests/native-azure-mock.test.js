'use strict';

const assert=require('node:assert/strict');
const test=require('node:test');
const {createAdapters}=require('../full-mock/adapters');
const {STRICT_VERSION}=require('../speaking-delivery');
const {AZURE_CONTENT_V2}=require('../speaking-fluency');

test('Full Mock keeps the completed Azure receipt when OpenAI rejects Content',async()=>{
  const recording={hash:'saved-hash',mime:'audio/webm',data:'c2F2ZWQgYXVkaW8='};
  const q={type:'di'};
  const response={sealed:true,segments:[{chunkCount:1}]};
  let azureCalls=0;
  const adapter=createAdapters({
    transcribe:()=>assert.fail('This task has no separate transcription stage'),
    gradePearsonContent:async()=>{throw Object.assign(Error('Rejected'),{providerStatus:429,providerCode:'insufficient_quota'});},
    assessNativeDelivery:async (audio,options)=>{
      azureCalls++;
      assert.equal(audio,recording);
      assert.equal(options.nativeFeedback,true);
      return {deliveryProvider:'azure-speech-pronunciation',pronunciation:{raw:90,score:4},fluency:{raw:80,score:3},
        nativeFeedback:{locale:'en-US',accuracy:90,fluency:80,prosody:73,monotone:true}};
    }
  });
  const options={recording,fluencyPolicy:AZURE_CONTENT_V2,savedDelivery:STRICT_VERSION,nativeAzureFeedback:true};
  const first=await adapter.assess(q,response,options);
  assert.equal(first.reason,'content-unavailable');
  assert.equal(first.stages.content.providerCode,'insufficient_quota');
  assert.equal(first.stages.nativeAzure.value.nativeFeedback.prosody,73);
  const second=await adapter.assess(q,response,{...options,run:2,previous:first.stages});
  assert.deepEqual(second.stages.nativeAzure,first.stages.nativeAzure);
  assert.equal(azureCalls,1);
});
