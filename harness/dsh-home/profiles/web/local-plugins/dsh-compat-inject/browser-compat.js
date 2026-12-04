/*
 * 老旧内核(奇安信等定制 Chromium)现代 API 兼容包
 * 必须在所有业务脚本之前加载。只补缺失项,不覆盖原生实现。
 */
(function (g) {
'use strict';

/* ---------- globalThis ---------- */
if (typeof g.globalThis === 'undefined') {
  try { Object.defineProperty(g, 'globalThis', { value: g, configurable: true, writable: true }); }
  catch (e) { g.globalThis = g; }
}

/* ---------- Object ---------- */
if (!Object.hasOwn) {
  Object.hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(Object(o), k); };
}
if (!Object.groupBy) {
  Object.groupBy = function (it, f) {
    var o = Object.create(null), i = 0, r, it2 = it[Symbol.iterator]();
    while (!(r = it2.next()).done) { var k = String(f(r.value, i++)); (o[k] = o[k] || []).push(r.value); }
    return o;
  };
}
if (typeof Map !== 'undefined' && !Map.groupBy) {
  Map.groupBy = function (it, f) {
    var m = new Map(), i = 0, r, it2 = it[Symbol.iterator]();
    while (!(r = it2.next()).done) { var k = f(r.value, i++); var a = m.get(k); if (a) a.push(r.value); else m.set(k, [r.value]); }
    return m;
  };
}

/* ---------- structuredClone(JSON 兜底,够用) ---------- */
if (typeof g.structuredClone !== 'function') {
  g.structuredClone = function (v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
}

/* ---------- Promise ---------- */
if (!Promise.withResolvers) {
  Promise.withResolvers = function () {
    var res, rej, p = new Promise(function (r, j) { res = r; rej = j; });
    return { promise: p, resolve: res, reject: rej };
  };
}
if (!Promise.try) {
  Promise.try = function (f) {
    var a = Array.prototype.slice.call(arguments, 1);
    return new Promise(function (res) { res(f.apply(null, a)); });
  };
}
if (!Promise.prototype.finally) {
  Promise.prototype.finally = function (cb) {
    return this.then(function (v) { return Promise.resolve(cb && cb()).then(function () { return v; }); },
                     function (e) { return Promise.resolve(cb && cb()).then(function () { throw e; }); });
  };
}

/* ---------- Array ---------- */
if (!Array.prototype.at) {
  Array.prototype.at = function (i) { var n = Math.trunc(i) || 0; if (n < 0) n += this.length; return this[n]; };
}
if (!String.prototype.at) {
  String.prototype.at = function (i) { var n = Math.trunc(i) || 0; if (n < 0) n += this.length; return this.charAt(n); };
}
if (!Array.prototype.findLast) {
  Array.prototype.findLast = function (f, t) {
    for (var i = this.length - 1; i >= 0; i--) if (f.call(t, this[i], i, this)) return this[i];
  };
  Array.prototype.findLastIndex = function (f, t) {
    for (var i = this.length - 1; i >= 0; i--) if (f.call(t, this[i], i, this)) return i; return -1;
  };
}
if (!Array.prototype.flat) {
  Array.prototype.flat = function (d) {
    d = d === undefined ? 1 : d;
    var out = [];
    (function rec(a, n) {
      for (var i = 0; i < a.length; i++) {
        if (n > 0 && Array.isArray(a[i])) rec(a[i], n - 1); else out.push(a[i]);
      }
    })(this, d);
    return out;
  };
  Array.prototype.flatMap = function (f, t) { return this.map(f, t).flat(); };
}
if (!Array.prototype.toReversed) {
  Array.prototype.toReversed = function () { return this.slice().reverse(); };
  Array.prototype.toSorted = function (f) { return this.slice().sort(f); };
  Array.prototype.toSpliced = function (s, d) {
    var a = this.slice(), ins = Array.prototype.slice.call(arguments, 2);
    Array.prototype.splice.apply(a, [s, d].concat(ins)); return a;
  };
  Array.prototype['with'] = function (i, v) { var a = this.slice(); a[i < 0 ? i + a.length : i] = v; return a; };
}
if (!Array.fromAsync) {
  Array.fromAsync = function (it, f, t) {
    var map = f || function (x) { return x; };
    if (it && typeof it[Symbol.asyncIterator] === 'function') {
      return (async function () {
        var a = [], i = 0;
        for await (var v of it) { a.push(await map.call(t, v, i++)); }
        return a;
      })();
    }
    var s = it[Symbol.iterator](), a = [], i = 0;
    return (async function () {
      var r;
      while (!(r = s.next()).done) { a.push(await map.call(t, await r.value, i++)); }
      return a;
    })();
  };
}

/* ---------- String ---------- */
if (!String.prototype.replaceAll) {
  String.prototype.replaceAll = function (s, r) {
    if (s instanceof RegExp) { if (!s.global) throw new TypeError('replaceAll needs /g'); return this.replace(s, r); }
    return this.split(String(s)).join(r);
  };
}
if (!String.prototype.trimStart) { String.prototype.trimStart = String.prototype.trimLeft; String.prototype.trimEnd = String.prototype.trimRight; }

/* ---------- Iterator helpers(ES2025,Chrome 117 才有) ----------
   老内核没有 %IteratorPrototype%,给所有原生迭代器原型挂上一组 helpers */
var iterProto = null;
try { iterProto = Object.getPrototypeOf([][Symbol.iterator]()); } catch (e) {}
if (typeof g.Iterator === 'undefined' && iterProto) {
  var helpers = {
    map: function* (f) { var r, i = 0, s = this; while (!(r = s.next()).done) yield f(r.value, i++); },
    filter: function* (f) { var r, i = 0, s = this; while (!(r = s.next()).done) if (f(r.value, i++)) yield r.value; },
    take: function* (n) { var r, i = 0, s = this; while (!(r = s.next()).done) { yield r.value; if (++i >= n) return; } },
    drop: function* (n) { var r, i = 0, s = this; while (!(r = s.next()).done) { if (i++ >= n) yield r.value; } },
    flatMap: function* (f) {
      var r, i = 0, s = this, inner;
      while (!(r = s.next()).done) {
        inner = f(r.value, i++);
        inner = inner && inner[Symbol.iterator] ? inner[Symbol.iterator]() : inner;
        var ir; while (!(ir = inner.next()).done) yield ir.value;
      }
    },
    forEach: function (f) { var r, i = 0; while (!(r = this.next()).done) f(r.value, i++); },
    reduce: function (f, init) {
      var r, acc, i = 0;
      if (arguments.length < 2) { r = this.next(); if (r.done) throw new TypeError('reduce of empty'); acc = r.value; i = 1; }
      else acc = init;
      while (!(r = this.next()).done) acc = f(acc, r.value, i++);
      return acc;
    },
    toArray: function () { var a = [], r; while (!(r = this.next()).done) a.push(r.value); return a; },
    some: function (f) { var r, i = 0; while (!(r = this.next()).done) if (f(r.value, i++)) return true; return false; },
    every: function (f) { var r, i = 0; while (!(r = this.next()).done) if (!f(r.value, i++)) return false; return true; },
    find: function (f) { var r, i = 0; while (!(r = this.next()).done) { if (f(r.value, i++)) return r.value; } }
  };
  // 挂到所有常见迭代器原型:Array/Map/Set/String/Generator/AsyncGenerator
  var protos = [iterProto];
  try { protos.push(Object.getPrototypeOf(new Map()[Symbol.iterator]())); } catch (e) {}
  try { protos.push(Object.getPrototypeOf(new Set()[Symbol.iterator]())); } catch (e) {}
  try { protos.push(Object.getPrototypeOf(''[Symbol.iterator]())); } catch (e) {}
  try { protos.push(Object.getPrototypeOf((function* () {})())); } catch (e) {}
  try { protos.push(Object.getPrototypeOf((async function* () {})())); } catch (e) {}
  try { var re = 'x'.matchAll(/x/g); protos.push(Object.getPrototypeOf(re)); } catch (e) {}
  protos.forEach(function (P) {
    if (!P) return;
    Object.keys(helpers).forEach(function (k) {
      if (!P[k]) try { Object.defineProperty(P, k, { value: helpers[k], writable: true, configurable: true }); } catch (e) {}
    });
  });
  // Iterator 全局:prototype 挂 helpers,from 直接返回原生迭代器(已带 helpers)
  function ItCtor() { throw new TypeError('Iterator is not constructible'); }
  var iterProtoObj = {};
  Object.keys(helpers).forEach(function (k) { iterProtoObj[k] = helpers[k]; });
  try { iterProtoObj[Symbol.iterator] = function () { return this; }; } catch (e) {}
  ItCtor.prototype = iterProtoObj;
  ItCtor.from = function (o) {
    var it = (o && o[Symbol.iterator]) ? o[Symbol.iterator]() : o;
    if (it && typeof it.next === 'function') return it;
    throw new TypeError('Iterator.from requires an iterable or iterator');
  };
  g.Iterator = ItCtor;
}

/* ---------- crypto.randomUUID ---------- */
if (g.crypto && !crypto.randomUUID) {
  crypto.randomUUID = function () {
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = []; for (var i = 0; i < 16; i++) h.push(('0' + b[i].toString(16)).slice(-2));
    return h[0]+h[1]+h[2]+h[3]+'-'+h[4]+h[5]+'-'+h[6]+h[7]+'-'+h[8]+h[9]+'-'+h[10]+h[11]+h[12]+h[13]+h[14]+h[15];
  };
}

/* ---------- DOM 观察器 noop 兜底(缺了只影响响应式,不至于白屏) ---------- */
if (typeof g.ResizeObserver === 'undefined') {
  g.ResizeObserver = function (cb) { this.observe = function () {}; this.unobserve = function () {}; this.disconnect = function () {}; };
}
if (typeof g.AbortController === 'undefined') {
  g.AbortController = function () {
    var sig = { aborted: false, reason: undefined, listeners: [],
      addEventListener: function (t, f) { this.listeners.push(f); },
      removeEventListener: function () {},
      throwIfAborted: function () { if (this.aborted) throw this.reason || new Error('aborted'); } };
    this.signal = sig;
    this.abort = function (r) { sig.aborted = true; sig.reason = r; sig.listeners.forEach(function (f) { try { f(); } catch (e) {} }); };
  };
}
if (typeof g.AbortSignal !== 'undefined') {
  // AbortSignal.any(Chrome 116):任一输入信号中止则中止——dsh session 控制流硬依赖
  if (!AbortSignal.any) {
    AbortSignal.any = function (signals) {
      var ctl = new AbortController();
      if (!signals || !signals.length) return ctl.signal;
      var i, s;
      for (i = 0; i < signals.length; i++) {
        s = signals[i];
        if (s && s.aborted) { ctl.abort(s.reason); return ctl.signal; }
      }
      var onAbort = function (e) { ctl.abort(e && e.target ? e.target.reason : undefined); };
      for (i = 0; i < signals.length; i++) {
        s = signals[i];
        if (s && s.addEventListener) s.addEventListener('abort', onAbort, { once: true });
      }
      return ctl.signal;
    };
  }
  // AbortSignal.abort(Chrome 93):立即中止的信号
  if (!AbortSignal.abort) {
    AbortSignal.abort = function (reason) {
      var c = new AbortController(); c.abort(reason); return c.signal;
    };
  }
  // AbortSignal.timeout(Chrome 103)
  if (!AbortSignal.timeout) {
    AbortSignal.timeout = function (ms) {
      var c = new AbortController();
      setTimeout(function () {
        c.abort(typeof DOMException !== 'undefined' ? new DOMException('signal timed out', 'TimeoutError') : new Error('timeout'));
      }, ms);
      return c.signal;
    };
  }
  // throwIfAborted(Chrome 100)
  if (!AbortSignal.prototype.throwIfAborted) {
    AbortSignal.prototype.throwIfAborted = function () {
      if (this.aborted) throw this.reason || new Error('aborted');
    };
  }
}

/* ---------- queueMicrotask ---------- */
if (typeof g.queueMicrotask !== 'function') {
  g.queueMicrotask = function (f) { Promise.resolve().then(f); };
}

})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this));
