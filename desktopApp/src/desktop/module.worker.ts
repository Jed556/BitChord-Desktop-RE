import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSDeferredPromise,
} from 'quickjs-emscripten-core';
import RELEASE_SYNC from '@jitl/quickjs-wasmfile-release-sync';
import wasmLocation from '@jitl/quickjs-wasmfile-release-sync/wasm?url';
import { androidPolyfills } from './modulePolyfills';
import type { Source, SpineModule } from './sources';

let vm: QuickJSContext | null = null;
let deadline = Infinity;
let base = '';
let nextFetch = 0;
const requests = new Map<number, QuickJSDeferredPromise>();

export function preprocessModule(code: string): string {
  code = code.trim();
  const template = /^export\s+const\s+\w+\s*=\s*`/.exec(code);
  if (template) {
    for (let i = template[0].length; i < code.length; i++) {
      if (code[i] === '\\') {
        i++;
        continue;
      }
      if (code[i] === '`') return code.slice(template[0].length, i).trim();
    }
  }
  return code
    .replace(/\bexport\s+default\s+(?=function|class|const|let|var|async)/g, '')
    .replace(/\bexport\s+(const|let|var|function|class|async)\b/g, '$1')
    .replace(/\bexport\s*\{[^}]*\}\s*;?/g, '');
}

function pump() {
  if (!vm?.alive) return;
  const idle = deadline === Infinity;
  if (idle) deadline = Date.now() + 1000;
  const result = vm.runtime.executePendingJobs();
  if (result.error) result.error.dispose();
  if (idle) deadline = Infinity;
}

async function initialize(code: string, source: Source, module: SpineModule) {
  const QuickJS = await newQuickJSWASMModuleFromVariant(newVariant(RELEASE_SYNC, { wasmLocation }));
  vm = QuickJS.newContext();
  vm.runtime.setMemoryLimit(16 * 1024 * 1024);
  vm.runtime.setMaxStackSize(512 * 1024);
  vm.runtime.setInterruptHandler(() => Date.now() > deadline);
  base = new URL('.', new URL(module.download, source.url)).toString();
  const fetchFn = vm.newFunction('__fetch', (urlHandle, initHandle) => {
    const url = new URL(vm!.getString(urlHandle), base).toString();
    const init = JSON.parse(vm!.getString(initHandle) || '{}');
    const deferred = vm!.newPromise();
    if (requests.size >= 64) throw new Error('Too many concurrent module requests');
    const id = ++nextFetch;
    requests.set(id, deferred);
    self.postMessage({ type: 'fetch', id, url, init });
    return deferred.handle;
  });
  vm.setProp(vm.global, '__fetch', fetchFn);
  fetchFn.dispose();
  const delayFn = vm.newFunction('__delay', (msHandle) => {
    const promise = vm!.newPromise();
    setTimeout(
      () => {
        if (!vm?.alive) return;
        promise.resolve();
        pump();
        promise.dispose();
      },
      Math.min(3600000, Math.max(0, vm!.getNumber(msHandle))),
    );
    return promise.handle;
  });
  vm.setProp(vm.global, '__delay', delayFn);
  delayFn.dispose();
  const bootstrap = `
    var console={log:function(){},warn:function(){},error:function(){},debug:function(){}};
    ${androidPolyfills}
    var fetch=async function(url,options){
      options=options||{};
      if(options.signal&&options.signal.aborted)throw new Error('Aborted');
      var result=JSON.parse(await __fetch(String(url),JSON.stringify({method:options.method||'GET',headers:options.headers||{},body:options.body==null?undefined:typeof options.body==='string'?options.body:JSON.stringify(options.body)})));
      var body=result.bodyEncoding==='base64'?atob(result.body):result.body;
      return {status:result.status,ok:result.status>=200&&result.status<300,url:result.url,
        text:function(){return body;},json:function(){return JSON.parse(body);},
        arrayBuffer:function(){return Uint8Array.from(body,function(c){return c.charCodeAt(0);}).buffer;},
        headers:{get:function(key){return result.headers[String(key).toLowerCase()]||null;}},clone:function(){return this;}};
    };
    var __timers={},__timerId=0;
    var setTimeout=function(fn,ms){var id=++__timerId;__timers[id]=true;__delay(ms||0).then(function(){if(__timers[id]){delete __timers[id];fn();}});return id;};
    var clearTimeout=function(id){delete __timers[id];};
    var setInterval=function(fn,ms){var id=++__timerId;__timers[id]=true;function tick(){__delay(ms||0).then(function(){if(__timers[id]){fn();tick();}});}tick();return id;};
    var clearInterval=clearTimeout;
    var __module=(function(){var module={exports:{}};var exports=module.exports;var self={};${preprocessModule(code)};return module.exports;})();
  `;
  vm.unwrapResult(vm.evalCode(bootstrap)).dispose();
  pump();
}

async function call(data: {
  id: number;
  code: string;
  source: Source;
  module: SpineModule;
  method: string;
  args: unknown[];
}) {
  deadline = Date.now() + 40_000;
  let handle;
  try {
    if (!['searchTracks', 'getTrackStreamUrl', 'getSettings'].includes(data.method))
      throw new Error('Unsupported module export');
    if (!vm) await initialize(data.code, data.source, data.module);
    const context = vm!;
    handle = context.unwrapResult(
      context.evalCode(
        `Promise.resolve(__module[${JSON.stringify(data.method)}](...${JSON.stringify(data.args)})).then(function(value){return JSON.stringify(value);})`,
      ),
    );
    const pending = context.resolvePromise(handle);
    pump();
    const result = await pending;
    const value = context.unwrapResult(result);
    try {
      self.postMessage({
        type: 'result',
        id: data.id,
        value: JSON.parse(context.getString(value) || 'null'),
      });
    } finally {
      value.dispose();
    }
  } catch (error) {
    self.postMessage({
      type: 'result',
      id: data.id,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    handle?.dispose();
    deadline = Infinity;
  }
}

let serial = Promise.resolve();
self.onmessage = ({ data }) => {
  if (data.type === 'fetch-result') {
    const deferred = requests.get(data.id);
    if (!deferred || !vm?.alive) return;
    requests.delete(data.id);
    const handle = data.error ? vm.newError(String(data.error)) : vm.newString(JSON.stringify(data.response));
    if (data.error) deferred.reject(handle);
    else deferred.resolve(handle);
    handle.dispose();
    pump();
    deferred.dispose();
    return;
  }
  if (data.type === 'call') serial = serial.then(() => call(data));
};
