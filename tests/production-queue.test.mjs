import test from 'node:test';
import assert from 'node:assert/strict';
import { ProductionQueue } from '../js/production-queue.mjs';

test('pause stops subsequent jobs and cancelPending cancels queued jobs', async () => {
  const events = [];
  const queue = new ProductionQueue({
    onChange: (jobs, state) => events.push({ statuses: jobs.map(j => j.status), ...state }),
    run: async (job) => {
      events.push(`run:${job.line_id}`);
      if (job.line_id === 'L1') queue.pause();
    }
  });
  queue.add([
    { line_id: 'L1', fingerprint: 'f1', operation_id: 'op1' },
    { line_id: 'L2', fingerprint: 'f2', operation_id: 'op2' },
    { line_id: 'L3', fingerprint: 'f3', operation_id: 'op3' }
  ]);
  await queue.start();
  assert.deepEqual(queue.jobs.map(j => j.status), ['done', 'queued', 'queued']);
  assert.equal(queue.paused, true);
  queue.cancelPending();
  assert.deepEqual(queue.jobs.map(j => j.status), ['done', 'cancelled', 'cancelled']);
  assert.equal(queue.paused, true);
});

test('AbortError marks job uncertain and pauses queue', async () => {
  const queue = new ProductionQueue({
    run: async () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }
  });
  queue.add([
    { line_id: 'L1', fingerprint: 'f1', operation_id: 'op1' },
    { line_id: 'L2', fingerprint: 'f2', operation_id: 'op2' }
  ]);
  await queue.start();
  assert.equal(queue.jobs[0].status, 'uncertain');
  assert.equal(queue.jobs[0].uncertain, true);
  assert.equal(queue.jobs[1].status, 'queued');
  assert.equal(queue.paused, true);
});

test('retry rejects non-terminal statuses and re-enqueues failed/cancelled jobs with new operation_id', async () => {
  const queue = new ProductionQueue({
    run: async (job) => {
      if (job.operation_id === 'op1') throw new Error('boom');
    }
  });
  queue.add([{ line_id: 'L1', fingerprint: 'f1', operation_id: 'op1' }]);
  await queue.start();
  assert.equal(queue.jobs[0].status, 'failed');
  assert.throws(() => queue.retry(999, 'op1-retry'), /该任务不能重试/);
  queue.retry(1, 'op1-retry');
  assert.equal(queue.jobs.length, 2);
  assert.equal(queue.jobs[1].status, 'queued');
  assert.equal(queue.jobs[1].operation_id, 'op1-retry');
  await queue.start();
  assert.equal(queue.jobs[1].status, 'done');
  assert.throws(() => queue.retry(2, 'op1-retry-2'), /该任务不能重试/);
});

test('resume continues paused queue and deduplicates pending items', async () => {
  let runs = 0;
  const queue = new ProductionQueue({
    run: async () => { runs++; }
  });
  const item = { line_id: 'L1', fingerprint: 'f1', operation_id: 'op1' };
  queue.add([item, item]);
  assert.equal(queue.jobs.length, 1);
  queue.pause();
  await queue.start();
  assert.equal(runs, 1);
  assert.equal(queue.jobs[0].status, 'done');
});
