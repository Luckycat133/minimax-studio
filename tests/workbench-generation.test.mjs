import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const html = readFileSync(new URL('../index.html',import.meta.url),'utf8');
const scripts = [...html.matchAll(/<script\s+src="([^"]+)"><\/script>/g)]
  .map(match=>readFileSync(new URL('../'+match[1],import.meta.url),'utf8')).join('\n');

function deferred() {
  let resolve;
  const promise = new Promise(done=>{resolve=done;});
  return {promise,resolve};
}

async function until(predicate) {
  for (let i=0;i<100;i++) {
    if (predicate()) return;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.fail('Timed out waiting for workbench state');
}

async function fixture(t, onRequest) {
  const dom = new JSDOM(html,{ url:'http://127.0.0.1:4174/', runScripts:'outside-only' });
  t.after(()=>dom.window.close());
  const win=dom.window, doc=win.document, calls=[], revoked=[];
  const json=data=>Response.json({success:true,data});
  win.AbortController=AbortController;
  win.AbortSignal=AbortSignal;
  win.Blob=Blob;
  let nextBlob=0;
  win.URL.createObjectURL=()=> 'blob:fixture-'+(++nextBlob);
  win.URL.revokeObjectURL=url=>revoked.push(url);
  win.confirm=()=>true;
  win.requestAnimationFrame=callback=>win.setTimeout(callback,0);
  win.fetch=async (url,options={})=>{
    const path=new URL(url,win.location.origin).pathname;
    calls.push([path,options.method || 'GET']);
    if (path==='/api/health') return Response.json({service:'minimax-studio-backend',status:'ok'});
    if (path==='/api/auth/login') return json({accessToken:'fixture-access',refreshToken:'fixture-refresh',user:{username:'first'}});
    if (path==='/api/generate/quota') return json({});
    return onRequest(path,options,json);
  };
  const getApp=win.eval(scripts+'\n(() => app)');
  await until(()=>getApp()?.modeReady);
  const app=getApp();
  doc.querySelector('#auth-email').value='fixture@example.test';
  doc.querySelector('#auth-password').value='fixture-password';
  await app.handleAuthSubmit();
  assert.equal(app.user.username,'first');
  doc.querySelector('[data-key="prompt"]').value='offline fixture image';
  return {app,doc,calls,revoked};
}
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrpQAAAAASUVORK5CYII=';

test('legacy logout discards the old prompt and in-flight reference upload but keeps new signed-out drafts', async t => {
  const {app, doc} = await fixture(t, async (path, options, json) => {
    assert.equal(path, '/api/auth/logout');
    return json({});
  });
  const win = doc.defaultView;
  let reader;
  win.FileReader = class {
    readAsDataURL() { reader = this; }
  };
  const mode = doc.querySelector('[data-key="mode"]');
  mode.value = 'i2i';
  mode.dispatchEvent(new win.Event('change'));
  const input = doc.querySelector('[data-key="subject_reference_image"]');
  Object.defineProperty(input, 'files', {value:[new win.File(['fixture'], 'private.png', {type:'image/png'})]});
  input.dispatchEvent(new win.Event('change'));
  assert.ok(reader);
  await app.handleLogout();
  assert.equal(app.getParams().prompt, '');
  assert.equal(app.getParams().mode, 't2i');
  assert.equal(doc.querySelector('#user-name').textContent, '');
  doc.querySelector('[data-key="prompt"]').value = 'new draft entered before login';
  doc.querySelector('#auth-email').value = 'fixture@example.test';
  doc.querySelector('#auth-password').value = 'fixture-password';
  await app.handleAuthSubmit();
  reader.onload({target:{result:'data:image/png;base64,' + png}});
  assert.equal(app.uploadedImageData, null);
  assert.equal(doc.querySelector('.file-upload-preview'), null);
  assert.equal(app.getParams().prompt, 'new draft entered before login');
  assert.equal(doc.querySelector('#auth-password').value, '');
});

test('pending legacy logout blocks a second logout and generation through the actual workbench', async t=>{
  const release=deferred();
  const f=await fixture(t,async (path,_options,json)=>{
    if(path==='/api/auth/logout') return release.promise;
    if(path==='/api/generate/image') return json({images:[png]});
    if(path==='/api/works') return json({});
    throw new Error(path);
  });
  const logout=f.app.handleLogout();
  await until(()=>f.calls.some(([path])=>path==='/api/auth/logout'));
  const blocked=f.doc.querySelector('#generate-btn').disabled;
  const competing=[f.app.handleLogout(),f.app.handleGenerate(),f.app.showWorksModal(),f.app.viewWork('1'),f.app.toggleFavorite('1',true),f.app.deleteWork('1')];
  release.resolve(Response.json({success:true,data:{}}));
  await Promise.all([logout,...competing]);
  assert.equal(blocked,true);
  assert.equal(f.calls.filter(([path])=>path==='/api/auth/logout').length,1);
  assert.equal(f.calls.filter(([path])=>path==='/api/generate/image').length,0);
  assert.equal(f.calls.filter(([path])=>path.startsWith('/api/works')).length,0);
  assert.equal(f.app.user,null);
  assert.equal(f.doc.querySelector('#generate-btn').disabled,false);
});

test('a delayed response belongs to the original account and cannot render or save under a replacement session',async t=>{
  const pending=deferred();
  const f=await fixture(t,async (path,_options,json)=>{
    if(path==='/api/generate/image') return pending.promise;
    if(path==='/api/works' && _options.method==='GET') {
      return Response.json({code:'TOKEN_EXPIRED',error:'fixture expiry'},{status:401});
    }
    if(path==='/api/auth/refresh') {
      return Response.json({success:false,error:'fixture refresh refused'},{status:401});
    }
    if(path==='/api/works') return json({});
    throw new Error(path);
  });
  f.doc.querySelector('[data-key="response_format"]').value='base64';
  const generation=f.app.handleGenerate();
  await until(()=>f.calls.some(([path])=>path==='/api/generate/image'));
  const originalUser=f.app.user;
  // A concurrent gallery GET loses auth. Exercise the real refresh-failure
  // and login handlers while the original generation is still in transit.
  await f.app.showWorksModal();
  assert.equal(f.app.user,null);
  assert.equal(f.doc.querySelector('#auth-modal').classList.contains('open'),true);
  f.app.closeWorksModal();
  f.doc.querySelector('#auth-email').value='fixture@example.test';
  f.doc.querySelector('#auth-password').value='fixture-password';
  await f.app.handleAuthSubmit();
  assert.notEqual(f.app.user,originalUser);
  assert.equal(f.app.user.username,originalUser.username);
  pending.resolve(Response.json({success:true,data:{images:[png]}}));
  await generation;
  assert.equal(f.calls.filter(([path,method])=>path==='/api/works'&&method==='POST').length,0);
  assert.equal(f.doc.querySelector('.image-card'),null);
  assert.equal(f.app.isGenerating,false);
  assert.equal(f.doc.querySelector('#generate-btn').disabled,false);
});


test('an account change during quota refresh cannot render or save the previous generation',async t=>{
  const refreshing=deferred(), reachedRefresh=deferred();
  const f=await fixture(t,async(path,_options,json)=>{
    if(path==='/api/generate/image') return json({images:[png]});
    if(path==='/api/works') return json({});
    throw new Error(path);
  });
  f.app.loadQuota=()=>{reachedRefresh.resolve();return refreshing.promise;};
  f.doc.querySelector('[data-key="response_format"]').value='base64';
  const generation=f.app.handleGenerate();
  await reachedRefresh.promise;
  f.app.user={username:'second'};
  refreshing.resolve();
  await generation;
  assert.equal(f.calls.filter(([path])=>path==='/api/works').length,0);
  assert.equal(f.doc.querySelector('.image-card'),null);
  assert.equal(f.app.isGenerating,false);
});

test('an unchanged account renders and saves exactly once with the original parameters',async t=>{
  let saved;
  const f=await fixture(t,async(path,options,json)=>{
    if(path==='/api/generate/image') return json({images:[png]});
    if(path==='/api/works') {
      saved=JSON.parse(options.body);
      return json({});
    }
    throw new Error(path);
  });
  f.doc.querySelector('[data-key="response_format"]').value='base64';
  await f.app.handleGenerate();
  assert.equal(f.calls.filter(([path])=>path==='/api/generate/image').length,1);
  assert.equal(f.calls.filter(([path])=>path==='/api/works').length,1);
  assert.equal(saved.prompt,'offline fixture image');
  assert.deepEqual(JSON.parse(saved.result_data),[png]);
  assert.ok(f.doc.querySelector('.image-card'));
  assert.equal(f.app.isGenerating,false);
  assert.equal(f.doc.querySelector('#generate-btn').disabled,false);
});


test('real legacy logout and re-login clears old gallery and media, and old mutations cannot touch replacement works',async t=>{
  const favorite=deferred(), deletion=deferred();
  let newAccount=false;
  const f=await fixture(t,async(path,options,json)=>{
    if(path==='/api/auth/logout') return json({});
    if(path==='/api/works') return json({works:newAccount ? [
      {id:1,work_type:'speech',title:'NEW ACCOUNT AUDIO',is_favorite:false},
      {id:2,work_type:'image',title:'NEW ACCOUNT IMAGE',is_favorite:false}
    ] : [
      {id:1,work_type:'speech',title:'OLD ACCOUNT AUDIO',is_favorite:false},
      {id:2,work_type:'image',title:'OLD ACCOUNT IMAGE',is_favorite:false}
    ]});
    if(path==='/api/works/1' && options.method==='GET') {
      return json({id:1,work_type:'speech',result_data:'52494646',params:{audio_format:'wav'}});
    }
    if(path==='/api/works/1'&&options.method==='PUT') return favorite.promise;
    if(path==='/api/works/2'&&options.method==='DELETE') return deletion.promise;
    throw new Error(path);
  });
  await f.app.showWorksModal();
  await f.app.viewWork('1');
  const oldLink=f.doc.querySelector('.audio-download').href;
  assert.ok(oldLink.startsWith('blob:'));
  await f.app.showWorksModal();
  f.app.searchWorks('OLD ACCOUNT');
  const pending=[f.app.toggleFavorite('1',true),f.app.deleteWork('2')];
  await until(()=>f.calls.some(([path,method])=>path==='/api/works/1'&&method==='PUT')&&
    f.calls.some(([path,method])=>path==='/api/works/2'&&method==='DELETE'));
  f.app._ensureViewer().lastLyricsResult={lyrics:'old account lyrics'};
  await f.app.handleLogout();
  const cleared = {
    galleryClosed:!f.doc.querySelector('#works-modal').classList.contains('open'),
    galleryEmpty:!f.doc.querySelector('#works-content').textContent,
    resultEmpty:!f.doc.querySelector('.audio-download'),
    revoked:f.revoked.includes(oldLink),
    quotaEmpty:f.app.quota===null&&!f.doc.querySelector('#quota-display').textContent,
    oldLyricsCleared:f.app._ensureViewer().lastLyricsResult===null
  };
  newAccount=true;
  f.doc.querySelector('#auth-email').value='fixture@example.test';
  f.doc.querySelector('#auth-password').value='fixture-password';
  await f.app.handleAuthSubmit();
  await f.app.showWorksModal();
  favorite.resolve(Response.json({success:true,data:{}}));
  deletion.resolve(Response.json({success:true,data:{}}));
  await Promise.all(pending);
  assert.deepEqual(cleared,{galleryClosed:true,galleryEmpty:true,resultEmpty:true,revoked:true,quotaEmpty:true,oldLyricsCleared:true});
  assert.deepEqual([...f.doc.querySelectorAll('.work-item')].map(card=>card.dataset.id),['1','2']);
  assert.equal(f.doc.querySelector('[data-id="1"] .work-favorite-badge'),null);
  assert.doesNotMatch(f.doc.querySelector('#works-content').textContent,/OLD ACCOUNT/);
});

test('refresh failure closes the old gallery and lightbox and removes its previously displayed image',async t=>{
  let expired=false;
  const f=await fixture(t,async(path,options,json)=>{
    if(path==='/api/works') {
      if(expired) return Response.json({code:'TOKEN_EXPIRED',error:'fixture expiry'},{status:401});
      return json({works:[{id:9,work_type:'image',title:'OLD PRIVATE IMAGE'}]});
    }
    if(path==='/api/works/9') return json({id:9,work_type:'image',result_data:JSON.stringify([png]),params:{response_format:'base64'}});
    if(path==='/api/auth/refresh') return Response.json({success:false,error:'fixture refresh refused'},{status:401});
    throw new Error(path);
  });
  await f.app.showWorksModal();
  await f.app.viewWork('9');
  assert.ok(f.doc.querySelector('.image-card'));
  f.doc.querySelector('[data-lightbox-index]').click();
  assert.equal(f.doc.querySelector('#image-lightbox').classList.contains('open'),true);
  f.doc.querySelector('[data-key="prompt"]').value = 'private description';
  f.app.uploadedImageData = 'data:image/png;base64,' + png;
  expired=true;
  await f.app.showWorksModal();
  assert.equal(f.app.user,null);
  assert.equal(f.app.getParams().prompt, '');
  assert.equal(f.app.uploadedImageData, null);
  assert.equal(f.doc.querySelector('#image-lightbox').classList.contains('open'),false);
  assert.equal(f.doc.querySelector('#lightbox-image').getAttribute('src'),'');
  assert.equal(f.doc.querySelector('.image-card'),null);
  assert.equal(f.doc.querySelector('#works-modal').classList.contains('open'),false);
  assert.equal(f.doc.querySelector('#works-content').textContent,'');
  assert.equal(f.app._allWorks.length,0);
});
