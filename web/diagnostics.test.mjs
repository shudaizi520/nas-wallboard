import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnosticRows,monthlyEstimate} from './diagnostics.js';
import {buildLabel} from './overview.js';

test('weather budget counts enabled components and uses calendar months in China',()=>{
  const rows=[600,300,300,3600,1800].map(every=>({weather:true,every}));
  rows.push({every:5});
  assert.equal(monthlyEstimate(rows,Date.parse('2026-01-31T15:59Z')),792*31);
  assert.equal(monthlyEstimate(rows,Date.parse('2026-01-31T16:00Z')),792*28);
  assert.equal(monthlyEstimate(rows.slice(0,4),Date.parse('2026-01-01T10:00Z')),744*31);
});
test('a failure preserves last success, a missing sample never implies zero latency',()=>{
  const rows=diagnosticRows({sampled_at:'2026-12-16T04:00:00Z',integrations:[{type:'truenas',sources:[
    {name:'realtime',reason:'请求超时',last_success:'2026-12-16T03:59:45Z',failures:2,interval_seconds:5},
    {name:'system', interval_seconds:60},
  ]}]});
  assert.equal(rows[0].last,'15 秒前');
  assert.equal(rows[0].state,'请求超时');
  assert.equal(rows[0].failures,2);
  assert.equal(rows[1].duration,'—');
  assert.equal(rows[1].state,'等待采集');
});
test('preview, production and a locally mounted build stay distinct',()=>{
  assert.equal(buildLabel('v1.0.33+sixdays.1'),'本地补丁');
  assert.equal(buildLabel('v1.0.34-preview.3'),'预览版');
  assert.equal(buildLabel('v1.0.34'),'正式版');
});
