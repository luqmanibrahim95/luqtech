'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const publicRoot = path.resolve(__dirname, '../public');
const html = fs.readFileSync(path.join(publicRoot, 'dashboard.html'), 'utf8');
const js = fs.readFileSync(path.join(publicRoot, 'js/dashboard.js'), 'utf8');
const css = fs.readFileSync(path.join(publicRoot, 'css/dashboard_v2.css'), 'utf8');

test('profile toggle is a single accessible control with both panel icons', () => {
  assert.equal((html.match(/id="sidebarToggle"/g) || []).length, 1);
  assert.match(html, /class="sidebar-user">[\s\S]*?id="sidebarToggle"[\s\S]*?aria-controls="appSidebar"/);
  assert.match(html, /class="sidebar-toggle-close"/);
  assert.match(html, /class="sidebar-toggle-open"/);
  assert.match(css, /\.sidebar-toggle\[aria-expanded="false"\] \.sidebar-toggle-open/);
  assert.doesNotMatch(js, /syncSidebarTogglePosition/);
});

function fixture({mobile=false, collapsed=false}={}) {
  const classes = new Set();
  const storage = new Map([['luqtech-sidebar-collapsed', String(collapsed)]]);
  const layout = {classList:{
    add: name=>classes.add(name),
    contains: name=>classes.has(name),
    toggle: name=>classes.has(name)?classes.delete(name):classes.add(name)
  }};
  const attr = new Map();
  const events = {};
  const toggle = {
    setAttribute:(name,value)=>attr.set(name,value),
    addEventListener:(name,fn)=>events[name]=fn,
    focus:()=>{if(toggle.parentElement===card&&sidebar.inert)throw Error('Cannot focus inert sidebar');document.activeElement=toggle;}
  };
  const move = parent=>{toggle.parentElement=parent;document.activeElement=null;};
  const card = {appendChild:()=>move(card)};
  const header = {prepend:()=>move(header)};
  const sidebar = {inert:false,querySelector:()=>card};
  const document = {
    activeElement:null,
    getElementById:id=>({appLayout:layout,appSidebar:sidebar,sidebarToggle:toggle}[id]),
    querySelector:()=>header
  };
  toggle.parentElement=card;
  const media = {matches:mobile,addEventListener:(name,fn)=>events[name]=fn};
  const window = {matchMedia:query=>{assert.equal(query,'(max-width:760px)');return media;}};
  const localStorage = {getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,String(value))};
  // Run the actual startup/toggle block in isolation (before unrelated modules).
  const boundary = js.indexOf('  // RESIZABLE SIDEBAR');
  assert.ok(boundary>0);
  vm.runInNewContext(js.slice(0,boundary)+'\n})();',{document,window,localStorage});
  return {toggle,card,header,sidebar,attr,storage,document,click:()=>events.click(),
    resize:mobile=>{media.matches=mobile;events.change();}};
}

test('desktop collapse/expand retains compact profile, label and preference',()=>{
  const f=fixture();
  assert.equal(f.toggle.parentElement,f.card);
  f.click();
  assert.equal(f.attr.get('aria-expanded'),'false');
  assert.equal(f.toggle.title,'Besarkan sidebar');
  assert.equal(f.storage.get('luqtech-sidebar-collapsed'),'true');
  assert.equal(f.toggle.parentElement,f.card);
  assert.equal(f.sidebar.inert,false);
  f.click();
  assert.equal(f.attr.get('aria-expanded'),'true');
  assert.equal(f.storage.get('luqtech-sidebar-collapsed'),'false');
});

test('off-canvas mobile moves the same button to header and restores keyboard focus',()=>{
  const f=fixture({mobile:true});
  f.toggle.focus();
  f.click();
  assert.equal(f.toggle.parentElement,f.header);
  assert.equal(f.sidebar.inert,true);
  assert.equal(f.document.activeElement,f.toggle);
  f.click();
  assert.equal(f.toggle.parentElement,f.card);
  assert.equal(f.sidebar.inert,false);
  assert.equal(f.document.activeElement,f.toggle);
});

test('saved collapsed preference restores correctly and follows viewport changes',()=>{
  const f=fixture({mobile:true,collapsed:true});
  assert.equal(f.attr.get('aria-expanded'),'false');
  assert.equal(f.toggle.parentElement,f.header);
  f.resize(false);
  assert.equal(f.toggle.parentElement,f.card);
  assert.equal(f.sidebar.inert,false);
  f.resize(true);
  assert.equal(f.toggle.parentElement,f.header);
  assert.equal(f.sidebar.inert,true);
  assert.equal(f.storage.get('luqtech-sidebar-collapsed'),'true');
});
