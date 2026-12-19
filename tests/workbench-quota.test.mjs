import assert from 'node:assert/strict';
import test from 'node:test';
import session from '../js/workbench-session.js';
import modes from '../js/workbench-mode.js';

function fixture() {
  const pending = [], paints = [];
  let user = { username: 'first' }, quota = null;
  const backend = {
    getQuota: () => new Promise(resolve => pending.push(data => resolve({ data }))),
    logout: async () => {}
  };
  const ctrl = new session.WorkbenchSessionController({
    getMode: () => modes.WORKBENCH_MODE.LEGACY_BACKEND,
    getUser: () => user, setUser: value => { user = value; },
    setQuota: value => { quota = value; },
    onRenderQuota: value => paints.push(value), onClearQuota: () => paints.push(null),
    getBackendApi: () => backend, isGenerating: () => false,
    doc: {getElementById: () => null}, getAuthModal: () => null, getApiStatus: () => null
  });
  return { ctrl, pending, paints, quota: () => quota };
}

test('a response to the initial quota read cannot undo a newer post-generation refresh', async () => {
  const f = fixture();
  const first = f.ctrl.loadQuota(), second = f.ctrl.loadQuota();
  const fresh = { image: { used: 8, limit: 10 } };
  f.pending[1](fresh);
  await second;
  f.pending[0]({ image: { used: 7, limit: 10 } });
  await first;
  assert.deepEqual(f.quota(), fresh);
  assert.deepEqual(f.paints, [fresh]);
});

test('a delayed quota read cannot bring the cleared display back after logout', async () => {
  const f = fixture();
  const loading = f.ctrl.loadQuota();
  await f.ctrl.handleLogout();
  f.pending[0]({ image: { used: 9, limit: 10 } });
  await loading;
  assert.equal(f.quota(), null);
  assert.deepEqual(f.paints, [null]);
});
