/**
 * Boots the *built* bundle (dist/) in jsdom to prove the production output
 * actually runs, not just that Vite emitted files.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
const dist = new URL('../dist/', import.meta.url);
const html = readFileSync(new URL('index.html', dist), 'utf8');
const jsFile = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(html)[1];
const dom = new JSDOM(html, { url: 'http://localhost:4173/', pretendToBeVisual: true, runScripts: 'outside-only' });
const { window } = dom;
for (const k of ['window','document','Node','Element','HTMLElement','SVGElement','SVGGeometryElement','NodeList','HTMLCollection','DocumentFragment','HTMLTemplateElement','requestAnimationFrame','cancelAnimationFrame']) global[k]=window[k];
global.requestAnimationFrame=(cb)=>setTimeout(()=>cb(performance.now()),16);
global.cancelAnimationFrame=(id)=>clearTimeout(id);
Object.defineProperty(global,'navigator',{value:window.navigator,configurable:true});
window.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
global.IntersectionObserver=window.IntersectionObserver=class{constructor(cb){this.cb=cb}observe(el){this.cb([{isIntersecting:true,target:el}],this)}unobserve(){}disconnect(){}};
global.ResizeObserver=window.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};
global.getComputedStyle=window.getComputedStyle=()=>({getPropertyValue:()=>'',position:'static'});
Object.defineProperty(window.document,'fonts',{value:{status:'loaded',ready:Promise.resolve()},configurable:true});
window.Element.prototype.getBoundingClientRect=()=>({x:0,y:0,top:100,left:0,right:800,bottom:600,width:800,height:500});
const errors=[]; console.error=(...a)=>errors.push(a.join(' '));
const code = readFileSync(new URL(`assets/${jsFile}`, dist), 'utf8');
window.eval(code);
window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
await new Promise((r)=>setTimeout(r,120));
const train = window.document.querySelectorAll('#train .gear');
const cards = window.document.querySelectorAll('.project');
const paths = [...window.document.querySelectorAll('[data-gear-body]')].filter(p=>(p.getAttribute('d')||'').length>40);
console.log(`bundle ${jsFile}`);
console.log('gears:', train.length, 'cards:', cards.length, 'gear paths:', paths.length);
console.log('errors:', errors.length ? errors.slice(0,3) : 'none');
process.exit(train.length===3 && cards.length===3 && !errors.length ? 0 : 1);
