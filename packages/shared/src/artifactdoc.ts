import { colourOf, sameGround } from "./colourof.js";

/**
 * The documents an HTML page runs as: the page itself, held in a wrapper.
 *
 * Both are sandboxed srcdoc frames on opaque origins. Each layer stops
 * something the others do not, and each was proven in Chrome by a page trying
 * every way out (artifact.chrome.test.ts):
 *
 *  - The sandbox (scripts only) stops popups, forms, downloads' windows, and
 *    navigating the dashboard or any frame but the page's own.
 *  - The page's policy, first in its head, allows no network: no fetch, no
 *    socket, no external script, style, image, font, object or frame.
 *  - The wrapper's policy says what the page's frame may load: about: and
 *    nothing else. A frame's navigation is checked against its parent's
 *    policy, so a page sending itself elsewhere (location, a link, a meta
 *    refresh) is refused before any request goes; and since a srcdoc frame
 *    inherits its parent's policy, the page can only narrow it, never widen it.
 *  - Trusted Types and the guard script, which run before the page's own,
 *    keep the page from making a <link>, <meta>, <iframe>, <form> or
 *    <script>, which no policy covers: `<link rel=prerender>` makes a real
 *    request whatever the policy says, and a new frame is a fresh realm. The
 *    page's own markup is held to the same at write time (htmlpage.ts).
 *
 * What still leaves: Chrome opens a connection (a DNS lookup and a TCP
 * connect, no request) to the host a navigation is aimed at, before it checks
 * the policy. No path, query or body is sent. An opaque frame has no
 * Navigation API to cancel the navigation earlier, so this one is held at
 * write time only.
 */

/** The kinds whose frame is as tall as their content; a deck keeps its stage and a sheet its grid. */
export const FIT_KINDS: readonly string[] = ["page", "doc"];

/** Whether an artifact of this kind takes its content's height in the dashboard. */
export const fitsContent = (kind: string | undefined): boolean => FIT_KINDS.includes(kind ?? "page");

/** The tallest the dashboard lets a page's frame grow: the height is the page's to say, so it is capped. */
export const FRAME_HEIGHT_MAX = 50_000;

/**
 * Queries one frame has with the server at once. The server lets a page have
 * one running and four waiting (pagequeries.ts); the bridge holds the rest,
 * so a page that asks for ten at once gets ten answers, and two frames of the
 * same artifact (the viewer and a check's render) still fit.
 */
export const FRAME_QUERIES = 2;

/**
 * How long a frame waits on one query's answer before giving its turn up:
 * the server stops a query at 2 s, so a reply this late is one that is not
 * coming (the relay dropped it, the dashboard went away). It is refused in
 * words the page can show, and a late answer is ignored.
 */
export const FRAME_QUERY_WAIT_MS = 10_000;

/** What a page may load: nothing from the network. */
export const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/** The page's own policy on top: no frames at all, and HTML only through the guard. */
export const PAGE_GUARD_CSP = `${PAGE_CSP}; frame-src 'none'; child-src 'none'; require-trusted-types-for 'script'; trusted-types default`;

/** The wrapper's: what the page's frame may navigate to, which is about: alone. */
export const WRAPPER_CSP = `${PAGE_CSP}; frame-src about:`;

/**
 * What runs before anything the page wrote.
 *
 * The elements no Content Security Policy governs (a <link>, which can
 * prerender; a <meta>, which can refresh; a frame, a fresh realm; a <form>, a
 * <base>, a <script>) are kept off the page at every way an element is made
 * or placed, whatever namespace it claims:
 *
 *  - Trusted Types send every string the page turns into HTML through one
 *    policy, which refuses their markup, prefixed or not; where a browser
 *    has no Trusted Types, the same refusal is set on each of those sinks
 *    (innerHTML, outerHTML, insertAdjacentHTML, document.write, DOMParser,
 *    ranges, setHTML, setHTMLUnsafe) instead, so the rest of the guard still
 *    runs; and editing's insertHTML command, which no policy covers, is held
 *    to the same refusal in every browser;
 *  - the factories (createElement, createElementNS, createDocument) refuse
 *    them by name;
 *  - and since a parser can still make one (an XML document's entities, a
 *    document made elsewhere), nothing holding one may be adopted, imported
 *    or put into a document, by any of the methods that place a node.
 *
 * A <link> that exists anyway takes no rel or href. XSLT, which builds
 * elements from data, is taken away; WebRTC is RTC_GUARD's, before this. Every replacement is fixed in place, and what it checks
 * with (a node's type and name, querySelector) is held from before the page
 * could change it.
 */
export const GUARD_SCRIPT = String.raw`(function(){
"use strict";
var R=Reflect.apply,Str=String,exec=RegExp.prototype.exec,lower=String.prototype.toLowerCase,cut=String.prototype.slice,last=String.prototype.lastIndexOf,define=Object.defineProperty;
var TAGS="link,meta,iframe,frame,frameset,object,embed,base,form,portal,fencedframe,script";
var BAD=Object.create(null);TAGS.split(",").forEach(function(t){BAD[t]=true});
var ATTRS=Object.create(null);["rel","href","as","imagesrcset","imagesizes","http-equiv","content","src","action","target"].forEach(function(a){ATTRS[a]=true});
var inMarkup=new RegExp("<\\/?([\\w-]+:)?("+TAGS.replace(/,/g,"|")+")(?![\\w-])","i"),inXsl=/xsl:/i;
function refuse(what){throw new TypeError("A KOS page cannot make "+what+": it has no network to use it.")}
function fix(o,k,v){define(o,k,{value:v,writable:false,configurable:false})}
function getter(o,k){return Object.getOwnPropertyDescriptor(o,k).get}
function local(n){var i=R(last,n,[":"]);return R(lower,R(cut,n,[i+1]),[])}
function bad(n){return BAD[local(n)]===true}
var typeOf=getter(Node.prototype,"nodeType"),nameOf=getter(Element.prototype,"localName");
var finds={1:Element.prototype.querySelector,9:Document.prototype.querySelector,11:DocumentFragment.prototype.querySelector};
function holds(n){
if(n===null||typeof n!=="object")return false;
var t;try{t=R(typeOf,n,[])}catch(_){return false}
if(t===1&&bad(R(nameOf,n,[])))return true;
var find=finds[t];return find!==undefined&&R(find,n,[TAGS])!==null}
function check(nodes){for(var i=0;i<nodes.length;i++)if(holds(nodes[i]))refuse("that element")}
function vet(s){s=Str(s);if(R(exec,inMarkup,[s])!==null||R(exec,inXsl,[s])!==null)refuse("that markup");return s}
if(typeof trustedTypes==="object"&&trustedTypes&&typeof trustedTypes.createPolicy==="function"){trustedTypes.createPolicy("default",{createHTML:vet,createScript:function(){refuse("a script")},createScriptURL:function(){refuse("a script URL")}})}
else{
var setOf=function(o,k){var d=o&&Object.getOwnPropertyDescriptor(o,k);if(!d||!d.set)return;define(o,k,{get:d.get,set:function(v){R(d.set,this,[vet(v)])},enumerable:d.enumerable,configurable:false})};
var argOf=function(o,k,i){var f=o&&o[k];if(typeof f!=="function")return;fix(o,k,function(){var a=[];for(var j=0;j<arguments.length;j++)a[j]=arguments[j];if(i<0){for(var n=0;n<a.length;n++)a[n]=vet(a[n])}else a[i]=vet(a[i]);return R(f,this,a)})};
setOf(Element.prototype,"innerHTML");setOf(Element.prototype,"outerHTML");if(typeof ShadowRoot==="function")setOf(ShadowRoot.prototype,"innerHTML");
argOf(Element.prototype,"insertAdjacentHTML",1);argOf(Element.prototype,"setHTMLUnsafe",0);if(typeof ShadowRoot==="function")argOf(ShadowRoot.prototype,"setHTMLUnsafe",0);
argOf(Document.prototype,"write",-1);argOf(Document.prototype,"writeln",-1);argOf(DOMParser.prototype,"parseFromString",0);argOf(Range.prototype,"createContextualFragment",0);argOf(Document,"parseHTMLUnsafe",0);argOf(Element.prototype,"setHTML",0);
}
var command=Document.prototype.execCommand;
if(typeof command==="function")fix(Document.prototype,"execCommand",function(c,u,v){var a=[];for(var j=0;j<arguments.length;j++)a[j]=arguments[j];if(R(lower,Str(c),[])==="inserthtml")a[2]=vet(v);return R(command,this,a)});
var make=Document.prototype.createElement,makeNS=Document.prototype.createElementNS,makeDoc=DOMImplementation.prototype.createDocument;
fix(Document.prototype,"createElement",function(n,o){n=Str(n);if(bad(n))refuse("<"+n+">");return R(make,this,[n,o])});
fix(Document.prototype,"createElementNS",function(ns,n,o){n=Str(n);if(bad(n))refuse("<"+n+">");return R(makeNS,this,[ns,n,o])});
fix(DOMImplementation.prototype,"createDocument",function(ns,n,d){n=n==null?"":Str(n);if(bad(n))refuse("<"+n+">");return R(makeDoc,this,[ns,n,d])});
function guard(o,k,pick){var f=o[k];if(typeof f!=="function")return;fix(o,k,function(){var a=[];for(var i=0;i<arguments.length;i++)a[i]=arguments[i];check(pick(a));return R(f,this,a)})}
var first=function(a){return [a[0]]},second=function(a){return [a[1]]},all=function(a){return a};
[[Document.prototype,"adoptNode",first],[Document.prototype,"importNode",first],
[Node.prototype,"appendChild",first],[Node.prototype,"insertBefore",first],[Node.prototype,"replaceChild",first],
[Element.prototype,"insertAdjacentElement",second],[Range.prototype,"insertNode",first],[Range.prototype,"surroundContents",first]].forEach(function(g){guard(g[0],g[1],g[2])});
[Element.prototype,Document.prototype,DocumentFragment.prototype].forEach(function(p){["append","prepend","replaceChildren"].forEach(function(k){guard(p,k,all)});guard(p,"moveBefore",first)});
[Element.prototype,CharacterData.prototype,DocumentType.prototype].forEach(function(p){["replaceWith","before","after"].forEach(function(k){guard(p,k,all)})});
["rel","href","as","imageSrcset","imageSizes"].forEach(function(k){var d=Object.getOwnPropertyDescriptor(HTMLLinkElement.prototype,k);if(d)define(HTMLLinkElement.prototype,k,{get:d.get,set:function(){},configurable:false})});
var setA=Element.prototype.setAttribute,setANS=Element.prototype.setAttributeNS;
function inert(el,n){return bad(R(nameOf,el,[]))&&ATTRS[local(n)]===true}
fix(Element.prototype,"setAttribute",function(n,v){n=Str(n);if(inert(this,n))return;return R(setA,this,[n,v])});
fix(Element.prototype,"setAttributeNS",function(ns,n,v){n=Str(n);if(inert(this,n))return;return R(setANS,this,[ns,n,v])});
["XSLTProcessor"].forEach(function(k){fix(window,k,undefined)});
})();`;

/**
 * WebRTC taken away, first and on its own: it reaches the network beside
 * any policy (a STUN request carries what the page puts in it). And since a
 * frame is a fresh realm with its own RTCPeerConnection, no frame, object or
 * embed hands its window or document to the page either. Neither waits on
 * the guard.
 */
export const RTC_GUARD = `(function(){var d=Object.defineProperty;["RTCPeerConnection","webkitRTCPeerConnection","RTCDataChannel","RTCRtpSender","RTCRtpReceiver","RTCRtpTransceiver"].forEach(function(k){try{d(window,k,{value:undefined,writable:false,configurable:false})}catch(e){}});["HTMLIFrameElement","HTMLFrameElement","HTMLObjectElement"].forEach(function(c){var p=window[c]&&window[c].prototype;if(p)["contentWindow","contentDocument"].forEach(function(k){try{d(p,k,{get:function(){return null},configurable:false})}catch(e){}})})})();`;

/**
 * Text that holds no tags of the page's: a comment, and what a raw element
 * holds (a script, a style, a textarea, a title), as the HTML parser reads
 * them. A "<body>" in a script's string is not the page's body.
 */
const RAW = /<!--[\s\S]*?(?:-->|$)|(<(script|style|textarea|title|xmp|noscript)(?=[\s>/])[^>]*>)([\s\S]*?)(<\/\2\s*>|$)/gi;

/** The page with that text blanked, at the same length, so a tag found in it is at the same place in the page. */
function masked(html: string): string {
  return html.replace(RAW, (whole: string, open: string | undefined, _tag: string | undefined, inner: string | undefined, close: string | undefined) =>
    open === undefined ? " ".repeat(whole.length) : `${open}${" ".repeat(inner!.length)}${close}`,
  );
}

/** A page's own head and body, from a whole document or a fragment; tags are looked for only where the parser would read them. */
export function splitHtml(html: string): { head: string; body: string } {
  // The doctype and the html tags go, from the page and its blanked copy alike, so the two stay aligned.
  let text = "";
  let blank = "";
  const plain = masked(html);
  let at = 0;
  for (const m of plain.matchAll(/<!doctype[^>]*>|<\/?html(?=[\s>/])[^>]*>/gi)) {
    text += html.slice(at, m.index);
    blank += plain.slice(at, m.index);
    at = m.index + m[0].length;
  }
  text += html.slice(at);
  blank += plain.slice(at);
  const head = /<head(?=[\s>/])[^>]*>([\s\S]*?)<\/head\s*>/i.exec(blank);
  // What a tag holds, cut from the page where the blanked copy found it: after the tag's own ">", for as long as it held.
  const inner = (from: string, m: RegExpExecArray): string => from.substr(m.index + m[0].indexOf(">") + 1, m[1]!.length);
  const headText = head ? inner(text, head) : "";
  const restText = head ? text.slice(0, head.index) + text.slice(head.index + head[0].length) : text;
  const restBlank = head ? blank.slice(0, head.index) + blank.slice(head.index + head[0].length) : blank;
  const body = /<body(?=[\s>/])[^>]*>([\s\S]*?)(<\/body\s*>|$)/i.exec(restBlank);
  return { head: headText, body: body ? inner(restText, body) : restText };
}

/** The tokens as one :root rule, for the page and for a change of theme. */
export function tokenRule(tokens: Record<string, string>, mode: "light" | "dark"): string {
  return `:root{--scheme:${mode};${Object.entries(tokens)
    .map(([name, value]) => `${name}:${value.replace(/[;{}<]/g, "")}`)
    .join(";")}}`;
}

/**
 * The page's side of window.kos. Calls go to the shell as messages and come
 * back as promises; a link to a place on the page (#id) scrolls there,
 * since in a srcdoc frame it would resolve against the dashboard's address
 * and send the frame away; the shell answers only this frame, and the server checks
 * each call against what the page declared. Errors the page throws are told
 * to the shell, which shows them with a way to ask KOS to fix the page.
 *
 * A page or a doc is as tall as its content: the bridge reports the height
 * (a ResizeObserver, debounced) and the shell sizes the frame, so the
 * dashboard scrolls as one page. With no scroll of its own, a jump to a
 * place on the page (a #id link, scrollIntoView) is reported with the same
 * message, as where the place is, and the shell scrolls the dashboard. The
 * frame keeps its own scrollbar only while it is shorter than its content,
 * as in the check's fixed view, past the shell's cap, or while the shell
 * holds a height; then a jump scrolls inside it too. While the frame is not
 * the height reported, the report is sent again, backing off, so a height
 * the shell set aside is asked for once the page settles.
 *
 * Before any of the page's own code runs, the bridge hands the shell a
 * channel of its own and tells it over that channel each time the owner
 * presses or types in the frame (trusted events only, caught first). The
 * page never holds the channel, so it cannot claim a press; the shell lets
 * a jump scroll the dashboard only just after one. A save is the shell's to
 * allow, not the page's: it is relayed while the owner's hand is in the
 * frame, or just after the shell's own Done.
 *
 * A page that paints a ground of its own (its body's background is not
 * KOS's --bg) is marked data-ground="own" on its root, now and on each theme
 * change (read once a background transition on either has settled, so a
 * colour caught mid-fade is never taken for one of its own), so the kit and
 * the runtimes give it back the gutter the dashboard's
 * column otherwise gives: its text never runs to the edge of its colour.
 * One within sameGround of --bg (and not the kit's --panel or --panel-2)
 * is KOS's: marked "near", it is painted --bg (page.css), with no slab and
 * no gutter. Each theme is decided on its own, against that theme's
 * tokens, so a ground near KOS's in one theme only is "near" there and
 * "own" in the other. The repaint is the document's own #kos-near sheet,
 * lifted (its disabled flag, no attribute) for the moment the page's own
 * colour is read, so reading it changes nothing a page can observe; the
 * mark is written only when it changes. One whose background fades cannot
 * be repainted without setting the fade going, so it is "own" and keeps
 * its gutter.
 *
 * A deck's or a sheet's scrollIntoView scrolls only what scrolls inside the
 * frame: Chrome's own would scroll the dashboard holding it too.
 *
 * Queries go out FRAME_QUERIES at a time, in the order asked; the rest wait
 * in the frame, so how many a page asks at once is never a refusal. One with
 * no answer in FRAME_QUERY_WAIT_MS gives its turn up and is refused.
 * Its calls that are out (sent and not answered) or still queued, each by its
 * id and what it asks, are kos.pending, read-only, kept in the bridge's own
 * closure: an export waits until they only ask again, so a read the frame
 * made but KOS has not heard yet is not frozen as missing; kos.dropped, how many it gave up on unanswered,
 * tells an export that a read never reached KOS in time. A page can only
 * mislead its own export with either.
 */
/**
 * Picking a part for KOS, inside the bridge, so it runs before the page's own
 * code and its listeners come first. The dashboard turns it on (`pick`);
 * then the owner's press picks the part under it, on the press's release (a
 * click can be cancelled by a page's touch handling, a deck's swipe), and
 * nothing of the page's own runs for it (its default is kept only for the
 * press itself, which focuses the frame for the owner's hand; text is not
 * selected). A slide by its `data-kos-part`; a doc's section anywhere in it,
 * its heading carrying the id and the section running to the next one; a
 * sheet's tab (`data-kos-tab`, which the sheet runtime sets) or a cell or
 * range on it (shift extends one); on a page, the nearest element with an id
 * of its own: each only on its kind. A press on nothing pickable keeps the
 * pick as it was. What goes up is an id only, over the bridge's own channel
 * (the gesture port the page never holds), once per trusted release, read
 * with the DOM's own methods kept from before the page ran, so a page cannot
 * pick for the owner or forge one. It can still move ids about its own DOM,
 * or draw an outline of its own: the dashboard's chip, in the artifact's
 * words read on the server, is what was picked.
 * The bridge draws boxes over the page, a little outside all a part covers:
 * the pick, solid, its "Selected for KOS" tag on its top edge at the right,
 * clear of the part's own title (at the left over a sheet's column head,
 * where its name sits right; inside the corner only where there is no room
 * above) (and the sheet's
 * own cell cursor hidden under it); a place the dashboard shows (`mark` with
 * `show`, a comment's), dashed, with no tag; and what a press would pick,
 * lighter. With `reveal` it says where the place is (`marked`, numbers only)
 * so the dashboard can scroll there. Escape in the frame asks to stop. While
 * the owner edits the text in place, the boxes are put away (`marks`).
 */
const PICK_SCRIPT = String.raw`var picking=false,hovered=null,from=null,loop=0,kind=root.dataset.kind||"page",PART=/^[a-z0-9][a-z0-9-]{0,47}$/,EL=/^[A-Za-z][\w-]{0,63}$/;
var EP=Element.prototype,atPoint=Document.prototype.elementFromPoint,near=EP.closest,attr=EP.getAttribute,all=EP.querySelectorAll,within=Node.prototype.contains,up=Object.getOwnPropertyDescriptor(Node.prototype,"parentElement").get,prev=Object.getOwnPropertyDescriptor(Element.prototype,"previousElementSibling").get,next=Object.getOwnPropertyDescriptor(Element.prototype,"nextElementSibling").get,rx=RegExp.prototype.test,rect=EP.getBoundingClientRect;
function A(e,n){return apply(attr,e,[n])}function C(e,s){return apply(near,e,[s])}function ok(re,v){return typeof v==="string"&&apply(rx,re,[v])}
function letter(n){var s="";n=n+1;while(n>0){var m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26)}return s}
function cellsOf(sheet,a,b){var r0=Math.min(a.r,b.r),r1=Math.max(a.r,b.r),c0=Math.min(a.c,b.c),c1=Math.max(a.c,b.c),out=[],tds=apply(all,sheet,["td[data-row][data-col]"]);for(var i=0;i<tds.length;i++){var r=+A(tds[i],"data-row"),c=+A(tds[i],"data-col");if(r>=r0&&r<=r1&&c>=c0&&c<=c1)out.push(tds[i])}return{els:out,range:letter(c0)+r0+(r0===r1&&c0===c1?"":":"+letter(c1)+r1)}}
function run(p){var art=apply(up,p,[]),out=[p];if(kind!=="doc"||!art||!C(art,"[data-doc]")||A(art,"data-doc")===null)return out;for(var s=apply(next,p,[]);s&&A(s,"data-kos-part")===null;s=apply(next,s,[]))out.push(s);return out}
function part(e){var p=C(e,"[data-kos-part]");if(!p&&kind==="doc"){var x=e;while(x&&apply(up,x,[])&&A(apply(up,x,[]),"data-doc")===null)x=apply(up,x,[]);for(var s=x;s;s=apply(prev,s,[]))if(A(s,"data-kos-part")!==null){p=s;break}}if(!p){var inside=apply(all,e,["[data-kos-part]"]);if(inside.length===1)p=inside[0]}return p}
function under(node,shift){var e=node&&node.nodeType===1?node:node&&apply(up,node,[]);if(!e)return null;
if(kind==="sheet"){var sh=C(e,".sheet[data-kos-tab]"),tab=sh&&A(sh,"data-kos-tab");if(!sh||!ok(PART,tab))return null;var td=C(e,"td[data-row][data-col]");
if(td&&apply(within,sh,[td])){var at={r:+A(td,"data-row"),c:+A(td,"data-col"),tab:tab};if(!(at.r>=1&&at.c>=0))return null;var base=shift&&from&&from.tab===tab?from:at;var got=cellsOf(sh,base,at);return{anchor:{tab:tab,range:got.range},els:got.els,cell:base===at?at:from}}
return{anchor:{tab:tab},els:[sh],cell:null}}
if(kind==="deck"||kind==="doc"){var p=part(e),id=p&&A(p,"data-kos-part");return ok(PART,id)?{anchor:{part:id},els:run(p)}:null}
for(var x=e;x&&x!==root&&x!==document.body;x=apply(up,x,[])){var v=A(x,"id");if(ok(EL,v)&&v.indexOf("kos-")!==0)return{anchor:{el:v},els:[x]}}
return null}
var boxes={};function box(name){var b=boxes[name];if(!b){b=boxes[name]=document.createElement("div");b.id="kos-"+name;b.setAttribute("aria-hidden","true");if(name==="picked"){var t=document.createElement("span");t.textContent="Selected for KOS";b.appendChild(t)}}if(!b.isConnected&&document.body)document.body.appendChild(b);return b}
var shown={picked:[],shown:[],hover:[]};
function union(els){var l=1/0,t=1/0,r=-1/0,b=-1/0;for(var i=0;i<els.length;i++){var q=apply(rect,els[i],[]);if(q.width<=0||q.height<=0)continue;l=Math.min(l,q.left);t=Math.min(t,q.top);r=Math.max(r,q.right);b=Math.max(b,q.bottom)}return r>l?{left:l,top:t,width:r-l,height:b-t}:null}
function draw(){loop=0;var any=false;for(var k in shown){var els=shown[k];if(!els.length){if(boxes[k])boxes[k].style.display="none";continue}any=true;var u=union(els),b=box(k);b.style.display=u?"":"none";if(u){var g=k==="hover"||kind==="sheet"?0:6,l=Math.max(0,u.left-g),t=Math.max(0,u.top-g),r=Math.min(innerWidth,u.left+u.width+g),bt=u.top+u.height+g;b.style.left=l+"px";b.style.top=t+"px";b.style.width=r-l+"px";b.style.height=bt-t+"px";if(t<22)b.setAttribute("data-inside","");else b.removeAttribute("data-inside")}}
if(shown.picked.length)root.setAttribute("data-kos-marked","");else root.removeAttribute("data-kos-marked");if(any)loop=requestAnimationFrame(draw)}
function show(name,els){shown[name]=els||[];cancelAnimationFrame(loop);draw()}
function hover(got){show("hover",got?got.els:[])}
function find(a){if(!a||typeof a!=="object")return[];
if(typeof a.part==="string"&&PART.test(a.part)){var p=document.querySelector('[data-kos-part="'+a.part+'"]');return p?run(p):[]}
if(typeof a.tab==="string"&&PART.test(a.tab)){var sh=document.querySelector('.sheet[data-kos-tab="'+a.tab+'"]');if(!sh)return[];var m=typeof a.range==="string"&&/^([A-Z]{1,3})(\d+)(?::([A-Z]{1,3})(\d+))?$/.exec(a.range);if(!m)return[sh];
function col(s){var n=0;for(var i=0;i<s.length;i++)n=n*26+s.charCodeAt(i)-64;return n-1}var b={r:+m[2],c:col(m[1])};return cellsOf(sh,b,m[3]?{r:+m[4],c:col(m[3])}:b).els}
if(typeof a.el==="string"&&EL.test(a.el)){var x=document.getElementById(a.el);return x?[x]:[]}return[]}
var KEEP={pointerdown:1,pointerup:1,touchstart:1,touchend:1};
function swallow(e){if(!picking)return;if(!KEEP[e.type])e.preventDefault();e.stopImmediatePropagation()}
["pointerdown","mousedown","mouseup","click","dblclick","auxclick","contextmenu","touchstart","touchend","selectstart"].forEach(function(t){apply(listen,window,[t,swallow,true])});
apply(listen,window,["pointerup",function(e){if(!picking)return;swallow(e);if(!e.isTrusted||!e.isPrimary||e.button>0)return;var got=under(apply(atPoint,document,[e.clientX,e.clientY])||e.target,e.shiftKey);if(!got)return;if(got.cell!==undefined)from=got.cell;hover(null);show("picked",got.els);apply(tell,gport,[{picked:got.anchor}])},true]);
apply(listen,window,["pointerover",function(e){if(picking)hover(under(e.target,false))},true]);
apply(listen,window,["keydown",function(e){if(picking&&e.key==="Escape"){e.preventDefault();e.stopImmediatePropagation();top.postMessage({__kos:"pick-off"},"*")}},true]);
apply(listen,window,["message",function(e){if(e.source!==top)return;var m=e.data||{};
if(m.__kos==="marks"){if(m.on===false)root.setAttribute("data-kos-quiet","");else root.removeAttribute("data-kos-quiet")}
else if(m.__kos==="pick"){picking=m.on===true;if(picking)root.setAttribute("data-kos-picking","");else{root.removeAttribute("data-kos-picking");hover(null);from=null}}
else if(m.__kos==="mark"){var els=find(m.anchor),name=m.show===true?"shown":"picked";show(name,els);if(m.reveal&&els[0]){var u=union(els)||{top:0,height:0};top.postMessage({__kos:"marked",top:Math.max(0,u.top+scrollY),bottom:Math.max(0,u.top+u.height+scrollY)},"*")}}}]);`;

/** What the bridge draws while the owner picks a part, and over the part picked: KOS's accent, inside the part's edge so no box clips it. */
export const PICK_CSS = "html[data-kos-picking] body{cursor:pointer}html[data-kos-picking] body *{cursor:inherit;-webkit-user-select:none;user-select:none}#kos-picked,#kos-shown,#kos-hover{position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border-radius:6px}#kos-picked{border:2px solid var(--accent)}#kos-shown{border:2px dashed var(--accent)}#kos-hover{border:2px dashed color-mix(in srgb,var(--accent) 55%,transparent)}#kos-picked>span{position:absolute;right:-2px;bottom:100%;background:var(--accent);color:var(--on-accent);font:600 11px/18px system-ui,sans-serif;padding:0 7px;border-radius:5px 5px 0 0;white-space:nowrap;letter-spacing:.01em}#kos-picked[data-inside]>span{bottom:auto;top:0;right:0;border-radius:0 4px 0 5px}html[data-kind=sheet] #kos-picked>span{right:auto;left:-2px}html[data-kind=sheet] #kos-picked[data-inside]>span{left:0;border-radius:4px 0 5px 0}html[data-kos-marked] .sheet-grid td.focus{box-shadow:none}html[data-kos-quiet] :is(#kos-picked,#kos-shown,#kos-hover){display:none!important}";

export const BRIDGE_SCRIPT = `(function(){
var gestures=new MessageChannel(),gport=gestures.port1,tell=MessagePort.prototype.postMessage,apply=Reflect.apply,listen=EventTarget.prototype.addEventListener;
top.postMessage({__kos:"gestures"},"*",[gestures.port2]);
function stamp(e){if(e.isTrusted)apply(tell,gport,[0])}
apply(listen,window,["pointerdown",stamp,true]);apply(listen,window,["pointerup",stamp,true]);apply(listen,window,["keydown",stamp,true]);
var seq=0,waiting={},themeFns=[],refreshFns=[],mode=document.documentElement.dataset.mode||"dark";
var root=document.documentElement,fit=${JSON.stringify(FIT_KINDS)}.indexOf(root.dataset.kind||"page")>=0,last=-1,timer=0,retry=0,wait=500,into=Element.prototype.scrollIntoView;
function inner(){return root.scrollHeight>innerHeight+1}
function height(extra){var b=document.body,h=Math.ceil(Math.max(root.getBoundingClientRect().height,b?b.scrollHeight:0)),shown=Math.abs(h-innerHeight)<=1||(h>=${FRAME_HEIGHT_MAX}&&innerHeight>=${FRAME_HEIGHT_MAX}-1);root.style.overflowY=h<=innerHeight+1?"hidden":"";clearTimeout(retry);
if(shown)wait=500;else{retry=setTimeout(function(){height()},wait);wait=Math.min(wait*2,8000)}
if(!extra&&h===last&&shown)return;last=h;top.postMessage(Object.assign({__kos:"height",height:h},extra||{}),"*")}
function measure(){clearTimeout(timer);timer=setTimeout(function(){height()},60)}
function reveal(el,block){var r=el?el.getBoundingClientRect():{top:-scrollY,bottom:-scrollY};height({reveal:{top:Math.max(0,r.top+scrollY),bottom:Math.max(0,r.bottom+scrollY),block:block}})}
if(fit){
root.style.overflowX="hidden";
var watch=function(){var ro=new ResizeObserver(measure);ro.observe(root);if(document.body)ro.observe(document.body);height()};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",watch);else watch();
addEventListener("load",measure);
Element.prototype.scrollIntoView=function(o){if(inner())into.call(this,o);reveal(this,o===false?"end":o&&typeof o==="object"&&o.block||"start")};
}else{
Element.prototype.scrollIntoView=function(){var r=this.getBoundingClientRect();for(var p=this.parentElement;p;p=p.parentElement){var s=getComputedStyle(p);if(!/(auto|scroll)/.test(s.overflowY+s.overflowX))continue;var q=p.getBoundingClientRect();if(r.top<q.top)p.scrollTop-=q.top-r.top;else if(r.bottom>q.bottom)p.scrollTop+=Math.min(r.bottom-q.bottom,r.top-q.top);if(r.left<q.left)p.scrollLeft-=q.left-r.left;else if(r.right>q.right)p.scrollLeft+=Math.min(r.right-q.right,r.left-q.left);r=this.getBoundingClientRect()}};
}
var colourOf=${colourOf.toString()};
var sameGround=${sameGround.toString()};
var grounded=0;
function token(text,name){var m=new RegExp("--"+name+":([^;}]+)").exec(text);return m?colourOf(m[1].trim()):null}
function groundNow(){var bs=getComputedStyle(document.body),hs=getComputedStyle(root);if(bs.backgroundImage!=="none"||hs.backgroundImage!=="none")return "image";var c=colourOf(bs.backgroundColor);if(!c||c[3]===0)c=colourOf(hs.backgroundColor);return c}
function fades(s){var p=s.transitionProperty.split(","),d=s.transitionDuration.split(",");return p.some(function(x,i){x=x.trim();return(x==="all"||x==="background"||x==="background-color")&&parseFloat(d[i%d.length])>0})}
function differ(a,b){return a[0]!==b[0]||a[1]!==b[1]||a[2]!==b[2]}
function ground(){var b=document.body,text=(document.getElementById("kos-tokens")||{}).textContent||"",k=token(text,"bg");if(!b||!k)return;
var moving=[b,root].reduce(function(all,n){return all.concat(n.getAnimations?n.getAnimations().filter(function(x){return x.playState==="running"&&!!x.effect&&x.effect.getComputedTiming().endTime!==Infinity}):[])},[]);
if(moving.length){Promise.all(moving.map(function(x){return x.finished.catch(function(){})})).then(reground);return}
var lift=document.getElementById("kos-near");if(lift)lift.disabled=true;
var c=groundNow(),own=c==="image",near=false;
if(!own&&c&&c[3]>0){own=!sameGround(c,k,[token(text,"panel"),token(text,"panel-2")].filter(Boolean));
if(!own&&differ(c,k)){var bs=getComputedStyle(b),hs=getComputedStyle(root);
own=fades(bs)||fades(hs);near=!own}}
if(lift)lift.disabled=false;
var now=own?"own":near?"near":undefined;if(root.dataset.ground!==now){if(now)root.dataset.ground=now;else delete root.dataset.ground}}
function reground(){cancelAnimationFrame(grounded);grounded=requestAnimationFrame(ground)}
function watchGround(){ground();var o={attributes:true,attributeFilter:["style","class"]};var mo=new MutationObserver(reground);mo.observe(root,o);if(document.body)mo.observe(document.body,o);var st=new MutationObserver(reground);st.observe(document.head,{childList:true,subtree:true,characterData:true});
["transitionend","transitioncancel"].forEach(function(t){document.addEventListener(t,function(e){if(e.target===root||e.target===document.body)reground()},true)})}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",watchGround);else watchGround();
addEventListener("load",ground);
function call(method,args,sent){return new Promise(function(resolve,reject){var id=++seq;if(sent)sent.id=id;waiting[id]={resolve:resolve,reject:reject,method:method,args:args};top.postMessage({__kos:"call",id:id,method:method,args:args},"*");});}
function held(id,method,args){var key;try{key=JSON.stringify([method,args])}catch(_){key=""}return {id:id,key:key}}
var asking=0,asks=[];
var dropped=0;
function send(a){var sent={},over=false,timer=setTimeout(function(){if(end()){dropped++;a.reject(new Error("the query had no answer in ${FRAME_QUERY_WAIT_MS / 1000} s; KOS may be busy, so try again"))}},${FRAME_QUERY_WAIT_MS});
function end(){if(over)return false;over=true;clearTimeout(timer);delete waiting[sent.id];asking--;ask();return true}
asking++;call("query",a.args,sent).then(function(r){if(end())a.resolve(r)},function(e){if(end())a.reject(e)})}
function ask(){while(asking<${FRAME_QUERIES}&&asks.length)send(asks.shift())}
function report(message){try{top.postMessage({__kos:"error",message:String(message).slice(0,2000)},"*");}catch(_){}}
addEventListener("message",function(e){
if(e.source!==top)return;var m=e.data||{};
if(m.__kos==="reply"){var w=waiting[m.id];if(!w)return;delete waiting[m.id];if(m.error)w.reject(new Error(m.error));else w.resolve(m.result);}
else if(m.__kos==="theme"){mode=m.mode;document.documentElement.dataset.mode=m.mode;document.documentElement.dataset.theme=m.mode;var s=document.getElementById("kos-tokens");if(s)s.textContent=m.rule;themeFns.forEach(function(f){try{f(m.mode)}catch(err){report(err&&err.message||err)}});ground();}
else if(m.__kos==="present"){var on=m.on===true;if(on)document.documentElement.dataset.present="on";else delete document.documentElement.dataset.present;dispatchEvent(new CustomEvent("kos:present",{detail:{on:on}}));}
});
document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href^='#']"):null;if(!a||e.defaultPrevented)return;e.preventDefault();var id=decodeURIComponent(a.getAttribute("href").slice(1)),t=id?document.getElementById(id):null,b=matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth";if(t)t.scrollIntoView({behavior:b,block:"start"});else if(!id){if(!fit||inner())scrollTo({top:0,behavior:b});if(fit)reveal(null,"start")}});
${PICK_SCRIPT}
addEventListener("error",function(e){report(e.message||"The page hit an error")});
addEventListener("unhandledrejection",function(e){var r=e.reason;report(r&&r.message?r.message:String(r))});
var kos={
query:function(sql,params){return new Promise(function(resolve,reject){asks.push({args:{sql:sql,params:params},resolve:resolve,reject:reject});ask()})},
write:function(table,op,values,key){return call("write",{table:table,op:op,values:values,key:key}).then(function(r){refreshFns.forEach(function(f){try{f()}catch(err){report(err&&err.message||err)}});return r})},
writes:function(list){return call("write",{writes:list}).then(function(r){refreshFns.forEach(function(f){try{f()}catch(err){report(err&&err.message||err)}});return r})},
files:Object.freeze({read:function(path){return call("file",{path:path})}}),
ask:function(text){return call("ask",{text:String(text)})},
save:function(edit){return call("save",{edit:edit})},
mention:function(at){at=at||{};return call("mention",{x:Number(at.x),y:Number(at.y)})},
open:function(id){return call("open",{id:String(id)})},
present:function(on){top.postMessage({__kos:"present",on:on!==false},"*")},
onTheme:function(f){themeFns.push(f)},
refresh:function(f){refreshFns.push(f)}
};
Object.defineProperty(kos,"theme",{get:function(){return mode},enumerable:true});
Object.defineProperty(kos,"pending",{get:function(){return Object.keys(waiting).map(function(id){return held(Number(id),waiting[id].method,waiting[id].args)}).concat(asks.map(function(a){return held(0,"query",a.args)}))},enumerable:false});
Object.defineProperty(kos,"dropped",{get:function(){return dropped},enumerable:false});
Object.defineProperty(window,"kos",{value:Object.freeze(kos)});
})();`;

/** Keep a page's script from ending ours early or reading as markup. */
const scriptSafe = (code: string): string => code.replace(/<\/script/gi, "<\\/script");

export interface PageDocumentInput {
  html: string;
  tokens: Record<string, string>;
  mode: "light" | "dark";
  /** The kit's stylesheets, then the fonts' faces and stacks: plain CSS, no markup. */
  css: string;
  /** The text of each library the page named, and its kind's runtime, already fetched. */
  libraries: string[];
  /** The artifact's kind, which its runtime and its own CSS can key on. */
  kind?: string;
  /** An older version shown to look at: the runtimes offer no editing. */
  locked?: boolean;
  /**
   * Where the frame is shown when it is not the dashboard: on a phone the app's own bar names the artifact and its
   * ground runs to the frame's edges, so the runtimes drop their boxes and a heading that repeats the title.
   */
  surface?: { name: "phone"; title: string };
}

/**
 * A framed page's history kept to itself: an artifact's, and a widget's
 * markup. A frame's entries join the tab's, so a page that pushed a state of
 * its own (a tab bar, a router) took the next Back: the owner pressed Back to
 * leave it and the page changed tab instead, or nothing seemed to happen. A
 * push is a replace here, and the page cannot step the tab's history (back,
 * forward, go), which would move the dashboard under it. The Navigation API
 * is held the same way: navigation.navigate replaces, and its traversals do
 * nothing. A #id link already scrolls without an entry (the bridge's).
 * Setting location.hash still makes one entry each time: Location cannot be
 * redefined, and Chrome does not let a sandboxed frame cancel the push (tried
 * in navhistory.chrome.test.ts). Fixed in place before the page's code runs.
 */
export const HISTORY_GUARD = `(function(){var d=Object.defineProperty,H=History.prototype,r=H.replaceState,n=function(){};d(H,"pushState",{value:function(s,t,u){return arguments.length>2?r.call(this,s,t,u):r.call(this,s,t)},writable:false,configurable:false});["back","forward","go"].forEach(function(k){d(H,k,{value:n,writable:false,configurable:false})});var N=typeof navigation==="object"&&navigation;if(!N)return;var P=Object.getPrototypeOf(N),v=P.navigate,done=function(){var p=Promise.resolve();return{committed:p,finished:p}};if(typeof v==="function")d(P,"navigate",{value:function(u,o){var x={};for(var k in o)x[k]=o[k];x.history="replace";return v.call(this,u,x)},writable:false,configurable:false});["back","forward","traverseTo"].forEach(function(k){if(typeof P[k]==="function")d(P,k,{value:done,writable:false,configurable:false})})})();`;

export function pageDocument({ html, tokens, mode, css, libraries, kind = "page", locked = false, surface }: PageDocumentInput): string {
  const { head, body } = splitHtml(html);
  return [
    "<!doctype html>",
    `<html data-mode="${mode}" data-theme="${mode}" data-kind="${kind.replace(/[^a-z]/g, "")}"${locked ? " data-locked" : ""}${surface ? ` data-surface="${surface.name}" data-title="${attr(surface.title)}"` : ""}><head>`,
    `<meta http-equiv="Content-Security-Policy" content="${PAGE_GUARD_CSP}">`,
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    `<script>${RTC_GUARD}</script>`,
    `<script>${HISTORY_GUARD}</script>`,
    `<script>${GUARD_SCRIPT}</script>`,
    `<style id="kos-tokens">${tokenRule(tokens, mode)}</style>`,
    // A ground a few steps off KOS's (the bridge's "near") is painted KOS's, so no slab shows; the bridge lifts this to read the page's own.
    `<style id="kos-pick">${PICK_CSS}</style>`,
    `<style id="kos-near">html[data-ground="near"],html[data-ground="near"] body{background-color:var(--bg)!important}</style>`,
    `<style>${css.replace(/<\/style/gi, "")}</style>`,
    `<script>${BRIDGE_SCRIPT}</script>`,
    ...libraries.map((code) => `<script>${scriptSafe(code)}</script>`),
    head,
    "</head><body>",
    body,
    "</body></html>",
  ].join("");
}

const attr = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/**
 * The wrapper the dashboard frames: the page's frame and nothing else, under a
 * policy that lets that frame hold about: documents only. Its one script tells
 * the dashboard when the page's frame loads a second time, which is the page
 * having tried to leave.
 *
 * The wrapper takes the page's colour scheme (`mode`, then each theme the
 * shell tells it): Chrome lays an opaque backdrop, white, behind a frame
 * whose document's scheme differs from the document holding it, and the
 * page's own ground does not reach under its scrollbar, so a dark page's lane
 * would show that white.
 */
export function wrapperDocument(page: string, mode: "light" | "dark" = "light"): string {
  return [
    "<!doctype html><html><head>",
    `<meta http-equiv="Content-Security-Policy" content="${WRAPPER_CSP}">`,
    `<style>html{color-scheme:${mode === "dark" ? "dark" : "light"}}html,body{margin:0;height:100%;background:transparent}iframe{display:block;width:100%;height:100%;border:0}</style>`,
    "</head><body>",
    `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${attr(page)}"></iframe>`,
    '<script>(function(){var f=document.querySelector("iframe"),n=0;f.addEventListener("load",function(){if(++n>1)top.postMessage({__kos:"left"},"*")});addEventListener("message",function(e){var m=e.data;if(e.source===top&&m&&m.__kos==="theme"&&(m.mode==="light"||m.mode==="dark"))document.documentElement.style.colorScheme=m.mode})})()</script>',
    "</body></html>",
  ].join("");
}
