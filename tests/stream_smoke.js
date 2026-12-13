// Offline protocol test. Simulate both types of event streams in tiny UTF-8 chunks.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
let source;
function response() {
  const bytes = Buffer.from(source,'utf8');
  return new Response(new ReadableStream({
    start(c) {
      for (let i=0;i<bytes.length;i+=5) c.enqueue(bytes.subarray(i,i+5));
      c.close();
    }
  }),{headers:{'Content-Type':'text/event-stream; charset=utf-8'}});
}
const window = {ReadableStream,TextDecoder};
const context = {window, TextDecoder, fetch:async (_,req)=>{
  assert.equal(JSON.parse(req.body).payload.stream,true);
  return response();
}};
vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../js/ai.js'),'utf8'),context);
const received = [];
const chat = provider=>window.AI.chat([{role:'user',content:'总结'}],{provider,key:'test',model:'example'},
  undefined,text=>received.push(text));
(async()=>{
  source=': heartbeat\n\n'+[
    {model:'real',choices:[{delta:{reasoning_content:'hidden'}}]},
    {choices:[{delta:{content:'你好'}}]},
    {choices:[{delta:{content:'，世界！'},finish_reason:'stop'}]},
    {choices:[],usage:{total_tokens:5}}
  ].map(r=>'data: '+JSON.stringify(r)+'\r\n\r\n').join('')+'data: [DONE]\r\n\r\n';
  let result=await chat('deepseek');
  assert.deepEqual(received,['你好','你好，世界！']);
  assert.equal(result.text,'你好，世界！');
  assert.equal(result.returnedModel,'real');
  assert.equal(result.usage.total_tokens,5);
  source=[
    {type:'message_start',message:{model:'claude',usage:{input_tokens:6}}},
    {type:'content_block_delta',delta:{type:'thinking_delta',thinking:'hidden'}},
    {type:'content_block_delta',delta:{type:'text_delta',text:'答复'}},
    {type:'message_delta',usage:{output_tokens:2},delta:{stop_reason:'end_turn'}},
    {type:'message_stop'}
  ].map(r=>'data: '+JSON.stringify(r)+'\n\n').join('');
  result=await chat('anthropic');
  assert.equal(result.text,'答复');
  assert.equal(result.usage.input_tokens,6);
  assert.equal(result.usage.output_tokens,2);
  assert.equal(received.length,3);
  source='data: {"choices":[{"delta":{"content":"未完"}}]}\n\n';
  assert.equal((await chat('openai')).ok,false);
  console.log('SSE text, metadata, interruption and UTF-8 test passed');
})().catch(e=>{console.error(e);process.exitCode=1});
