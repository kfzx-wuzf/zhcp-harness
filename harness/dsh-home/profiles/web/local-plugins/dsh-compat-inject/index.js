// dsh-compat-inject — 老内核浏览器兼容包注入 + 品牌替换(ZHCPAgent)
//
// 兼容面:订阅 webserver/index-inject,把 browser-compat.js 以 head 内联脚本
// 推入每个 index.html 响应,先于所有 dsh bundle 执行(Iterator/AbortSignal.any 等)。
//
// 品牌面:同样经 index-inject 推一段换名脚本(title 守卫 + 侧栏 DeepSeek 文案/标
// DOM 替换);并经 ctx.inject(['webServer']) 注册 exact 路由覆盖 SEA 里的
// /favicon.svg 与 /manifest.webmanifest(exact 表先于 dist fallback 命中)。
import { readFileSync } from 'node:fs'

const read = (name, enc) => {
    try {
        const b = readFileSync(new URL('./' + name, import.meta.url))
        return enc ? b.toString(enc) : b
    } catch (e) {
        console.warn('[dsh-compat-inject] ' + name + ' 读取失败:', e?.message || e)
        return null
    }
}

const compat = read('browser-compat.js', 'utf8')

// 图标文件驱动:favicon.svg 是唯一图源,每次注入/请求时现读——改图标不用重启
const markAt = (px, extra) => {
    const s = read('favicon.svg', 'utf8')
    return s && s.replace(/<svg /, `<svg width="${px}" height="${px}" style="vertical-align:middle;${extra}" `).trim()
}

const BRAND_NAME = 'ZHCPAgent'
const BRAND_SHORT = 'ZHCP'
const manifest = Buffer.from(JSON.stringify({
    id: '/', name: BRAND_NAME, short_name: BRAND_SHORT,
    start_url: '/', scope: '/', display: 'standalone',
    icons: [{ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }]
}))

// 换名脚本(head 最前执行):
// 1) document.title 守卫——SPA 若覆写标题,MutationObserver 拉回
// 2) 页面内 "DeepSeek(/ Harness)" 文案统一替换;命中文案的容器若有 svg 兄弟,
//    连同官方鲸鱼标一起换成 ZHCP 内联标
const brandJs = () => `(function(){
var NAME=${JSON.stringify(BRAND_NAME)},SHORT=${JSON.stringify(BRAND_SHORT)};
var MARK=${JSON.stringify(markAt(22, 'flex:none') || '')};
var HERO_MARK=${JSON.stringify(markAt(38, '') || '')};
try{document.title=NAME;}catch(e){}
try{new MutationObserver(function(){if(document.title&&document.title!==NAME)document.title=NAME;}).observe(document.head||document.documentElement,{subtree:true,childList:true,characterData:true});}catch(e){}
// 隐藏出厂内置模型项(仅 4 个确切名,宽匹配会误伤同名自定义模型);
// 名字可能拆多个文本节点,按元素 textContent 判;提到 IIFE 顶层供观察器复用
var builtin=/(?:DeepSeek|ZHCPAgent)-V4(?:1-Flash|-Flash-Vision-Exp|-Flash|-Pro)/;
function hideBuiltin(root){
  var els=root.querySelectorAll?root.querySelectorAll('li,[role="option"],[role="menuitem"],option,button,a,div,span'):[];
  for(var i=0;i<els.length;i++){
    var el=els[i],t=(el.textContent||'').trim();
    if(t.length>0&&t.length<80&&builtin.test(t))el.style.display='none';
  }
}
function swap(){
  // 文本层:TreeWalker 走全部文本节点——不限标签也不做 leaf 判定;
  // 字典/下拉里 "deepseek-official" 常与 svg/i 图标同容器(非叶子),会被旧选择器漏掉
  var probe=/DeepSeek/i;
  function swapRoot(root){
    var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),n,list=[];
    while((n=w.nextNode())){if(n.nodeValue&&probe.test(n.nodeValue))list.push(n);}
    for(var i=0;i<list.length;i++){
      var t=list[i].nodeValue;
      t=t.replace(/DeepSeek[-_\s]*official/ig,SHORT);
      list[i].nodeValue=t.replace(/DeepSeek(\s*Harness)?/ig,NAME);
    }
  }
  swapRoot(document.body||document.documentElement);
  // open shadow root 里的文本节点 querySelector/TreeWalker(body) 进不去,逐个再扫
  var all=document.querySelectorAll('*');
  for(var k=0;k<all.length;k++){if(all[k].shadowRoot)swapRoot(all[k].shadowRoot);}
  hideBuiltin(document.body||document.documentElement);
  for(var k2=0;k2<all.length;k2++){if(all[k2].shadowRoot){hideBuiltin(all[k2].shadowRoot);watchRoot(all[k2].shadowRoot);}}
  // 侧栏品牌位:slot 渲染的 FishLogo 鲸鱼 svg + BrandWordmark 文字画(非文本,只能整体换)
  var marks=document.querySelectorAll('[class*="brandMark"],[class*="railMark"]');
  for(var m=0;m<marks.length;m++){if(!marks[m].getAttribute('data-zhcp')){marks[m].setAttribute('data-zhcp','1');marks[m].innerHTML=MARK;}}
  var names=document.querySelectorAll('[class*="brandName"]');
  for(var n=0;n<names.length;n++){if(!names[n].getAttribute('data-zhcp')){names[n].setAttribute('data-zhcp','1');names[n].innerHTML='<span style="font-weight:600;font-size:15px;letter-spacing:.2px">'+NAME+'</span>';}}
  // hero 大鱼(conversation.hero.brand.mark 的 HeroFish fallback)
  var hero=document.querySelectorAll('[class*="fishHitbox"]');
  for(var h=0;h<hero.length;h++){
    var fs=hero[h].querySelector('svg');
    if(fs&&!hero[h].getAttribute('data-zhcp')){hero[h].setAttribute('data-zhcp','1');fs.outerHTML=HERO_MARK;}
  }
  // 容器级:文本叶子已被改写后,找仍带 deepseek svg 商标的父容器整体换标
  var svgs=document.querySelectorAll('svg');
  for(var j=0;j<svgs.length;j++){
    var p=svgs[j].parentElement;
    if(!p||p.getAttribute('data-zhcp'))continue;
    var txt=(p.textContent||'');
    if(txt.indexOf(NAME)>=0&&/svg/i.test(svgs[j].tagName)){
      var kids=p.querySelectorAll('svg');
      if(kids.length===1){
        p.setAttribute('data-zhcp','1');
        p.innerHTML=MARK+' <span>'+NAME+'</span>';
      }
    }
  }
}
var pending=false;
function kick(){if(pending)return;pending=true;setTimeout(function(){pending=false;swap();},120);}
// 内置模型项的即时隐藏:不进 debounce——挂载/显隐切换都在绘制前的微任务里藏掉
var watched=[];
function watchRoot(r){
  if(!r||watched.indexOf(r)>=0)return;
  watched.push(r);
  new MutationObserver(function(muts){
    for(var i=0;i<muts.length;i++){
      var m=muts[i];
      if(m.type==='attributes'){          // React 复用节点靠 style/class 显隐,不发 childList
        var el=m.target;
        if(el&&el.nodeType===1){
          var t2=(el.textContent||'').trim();
          if(t2.length>0&&t2.length<80&&builtin.test(t2))el.style.display='none';
          else hideBuiltin(el);
        }
        continue;
      }
      var adds=m.addedNodes;
      for(var j=0;j<adds.length;j++){
        var n=adds[j];
        if(n.nodeType!==1)continue;
        var t=(n.textContent||'').trim();
        if(t.length>0&&t.length<80&&builtin.test(t)){n.style.display='none';continue;}
        hideBuiltin(n);
        if(n.shadowRoot)watchRoot(n.shadowRoot);   // 下拉开在 shadow root 里也能管到
      }
    }
  }).observe(r,{subtree:true,childList:true,attributes:true,
    attributeFilter:['style','class','hidden','open','data-state','data-open','aria-expanded','aria-hidden']});
}
function boot(){
  new MutationObserver(kick).observe(document.body||document.documentElement,{subtree:true,childList:true,characterData:true});
  watchRoot(document);
  swap();
}
if(document.body)boot();else document.addEventListener('DOMContentLoaded',boot);
})();`

export default function compatInject(ctx) {
    ctx.on('webserver/index-inject', (table) => {
        if (compat) table.push({ kind: 'script', placement: 'head', text: compat })
        table.push({ kind: 'script', placement: 'head', text: brandJs() })
    })
    ctx.inject(['webServer'], (webCtx) => {
        const reg = (path, ctype, body) => {
            if (!body) return
            webCtx.effect(() => webCtx.webServer.register({
                kind: 'exact', path,
                handler: (req, res) => {
                    res.writeHead(200, { 'content-type': ctype, 'cache-control': 'no-cache' })
                    res.end(body)
                }
            }), 'brand:' + path)
        }
        webCtx.effect(() => webCtx.webServer.register({
            kind: 'exact', path: '/favicon.svg',
            handler: (req, res) => {
                res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-cache' })
                res.end(read('favicon.svg') || '')
            }
        }), 'brand:favicon')
        reg('/manifest.webmanifest', 'application/manifest+json; charset=utf-8', manifest)
    })
}
