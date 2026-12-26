/* Searchable parent-folder picker. The existing sidebar API remains authoritative. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.LuqtechFolderPicker=api;
})(typeof window!=='undefined'?window:globalThis,function(){
  'use strict';
  const ROOT='Workspace (Root Level — No Parent Folder)';
  const PAGE_SIZE=60;
  const compare=(a,b)=>a.localeCompare(b,undefined,{numeric:true,sensitivity:'base'});
  const byName=(a,b)=>compare(a.name,b.name)||compare(a.id,b.id);
  const byPath=(a,b)=>compare(a.path,b.path)||compare(a.id,b.id);

  // Build and validate ancestry once per settings refresh. Only visible,
  // same-scope folders enter the index; only authorised folders are selectable.
  function buildIndex(menus,{scope,excludeId=null,delegated=false}={}){
    const excluded=excludeId==null?null:String(excludeId);
    const nodes=new Map();
    for(const m of menus||[]){
      if(m.menu_scope!==scope||m.menu_type!=='folder')continue;
      const id=String(m.id);
      nodes.set(id,{id,name:String(m.menu_name||''),parent:m.parent_id==null?'':String(m.parent_id),
        selectable:delegated?m.can_manage_content===true:m.can_manage===true});
    }
    const paths=new Map([['',[]]]);
    function getPath(id){
      if(paths.has(id))return paths.get(id);
      const trail=[],seen=new Set();
      let key=id;
      while(!paths.has(key)){
        if(key===excluded||seen.has(key)||!nodes.has(key)){paths.set(key,null);break;}
        seen.add(key);trail.push(key);key=nodes.get(key).parent;
      }
      let path=paths.get(key);
      for(let i=trail.length-1;i>=0;i--){
        const next=trail[i];
        path=path===null?null:[...path,next];
        paths.set(next,path);
      }
      return paths.get(id)??null;
    }
    const eligible=new Map(),browseIds=new Set();
    for(const node of nodes.values()){
      const ids=getPath(node.id);
      if(!ids||!node.selectable)continue;
      const path=ids.map(id=>nodes.get(id).name).join(' / ');
      eligible.set(node.id,{...node,path,ids,search:path.toLocaleLowerCase()});
      for(const id of ids)browseIds.add(id);
    }
    const browse=new Map(),children=new Map();
    for(const id of browseIds){
      const node=nodes.get(id),ids=getPath(id);
      const record=eligible.get(id)||{...node,ids,path:ids.map(key=>nodes.get(key).name).join(' / ')};
      browse.set(id,record);
      if(!children.has(node.parent))children.set(node.parent,[]);
      children.get(node.parent).push(record);
    }
    for(const list of children.values())list.sort(byName);
    const all=[...eligible.values()].sort(byPath);
    function search(query){
      const terms=String(query||'').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
      return terms.length?all.filter(record=>terms.every(term=>record.search.includes(term))):all;
    }
    return {eligible,browse,children,search,rootAllowed:!delegated};
  }

  function open({index,selected='',onSelect,trigger}){
    let current=index.browse.has(String(selected))?String(selected):'';
    let page=0,closed=false;
    const doc=trigger.ownerDocument;
    const make=(tag,cls,value)=>{
      const e=doc.createElement(tag);
      if(cls)e.className=cls;
      if(value!==undefined)e.textContent=value;
      return e;
    };
    const btn=(cls,value,action)=>{
      const b=make('button',cls,value);b.type='button';b.addEventListener('click',action);return b;
    };
    const dialog=make('dialog','workspace-folder-dialog');
    dialog.setAttribute('aria-labelledby','workspaceFolderPickerTitle');
    const header=make('div','wfp-header');
    const heading=make('h2',null,'Pilih lokasi folder');heading.id='workspaceFolderPickerTitle';
    const closeBtn=btn('wfp-close','×',()=>close());closeBtn.setAttribute('aria-label','Tutup pilihan folder');
    header.append(heading,closeBtn);
    const search=make('input','wfp-search');
    search.type='search';search.placeholder='Cari nama folder atau full path...';
    search.setAttribute('aria-label','Cari nama folder atau full path');
    const breadcrumb=make('nav','wfp-breadcrumb');breadcrumb.setAttribute('aria-label','Lokasi folder');
    const summary=make('div','wfp-summary');summary.setAttribute('role','status');
    const list=make('div','wfp-list');
    const pagination=make('div','wfp-pagination');
    const selection=make('div','wfp-current');
    const selectedLabel=make('small',null,'Lokasi pilihan');
    const currentName=make('strong');
    selection.append(selectedLabel,currentName);
    const selectCurrent=btn('wfp-primary','Pilih lokasi ini',()=>choose(current));
    const footer=make('div','wfp-footer');footer.append(selection,selectCurrent);
    dialog.append(header,search,breadcrumb,summary,list,pagination,footer);

    function close(){
      if(closed)return;
      closed=true;
      if(dialog.open)dialog.close();
      dialog.remove();
      if(trigger.isConnected&&!trigger.disabled)trigger.focus({preventScroll:true});
    }
    function choose(id){
      if(closed||!(id===''?index.rootAllowed:index.eligible.has(id)))return;
      close();
      onSelect(id);
    }
    function go(id){
      if(id!==''&&!index.browse.has(id))return;
      current=id;page=0;search.value='';render();
      list.scrollTop=0;search.focus();
    }
    function render(){
      if(closed)return;
      const query=search.value.trim(),searching=Boolean(query);
      const here=index.browse.get(current);
      breadcrumb.replaceChildren();
      const pathIds=here?.ids||[];
      breadcrumb.append(btn('wfp-crumb','Workspace',()=>go('')));
      for(const id of pathIds){
        breadcrumb.append(make('span','wfp-separator','/'),btn('wfp-crumb',index.browse.get(id).name,()=>go(id)));
      }
      currentName.textContent=here?.path||ROOT;
      currentName.title=currentName.textContent;
      selectCurrent.disabled=!(current===''?index.rootAllowed:index.eligible.has(current));
      const rows=searching?index.search(query):(index.children.get(current)||[]);
      const pageCount=Math.max(1,Math.ceil(rows.length/PAGE_SIZE));
      page=Math.min(page,pageCount-1);
      const start=page*PAGE_SIZE,end=Math.min(start+PAGE_SIZE,rows.length);
      summary.textContent=rows.length?(searching?`${rows.length} folder dijumpai`:`${rows.length} subfolder`):searching?'Tiada folder sepadan.':'Tiada subfolder.';
      list.replaceChildren();
      if(searching&&index.rootAllowed){
        const rootRow=make('div','wfp-row wfp-root-row');
        const info=make('div','wfp-info');info.append(make('strong',null,'Workspace root'),make('small',null,'No Parent Folder'));
        const rootPick=btn('wfp-select','Pilih',()=>choose(''));rootPick.setAttribute('aria-label','Pilih Workspace root');
        rootRow.append(info,rootPick);list.append(rootRow);
      }
      for(let i=start;i<end;i++){
        const row=rows[i];
        const line=make('div','wfp-row');
        const browse=btn('wfp-open',undefined,()=>go(row.id));
        browse.setAttribute('aria-label','Buka folder '+row.path);
        const icon=make('span','wfp-folder-icon','📁');icon.setAttribute('aria-hidden','true');
        const info=make('span','wfp-info');
        info.append(make('strong',null,row.name));
        if(searching)info.append(make('small',null,row.path));
        else if(index.children.get(row.id)?.length)info.append(make('small',null,`${index.children.get(row.id).length} subfolder`));
        const arrow=make('span','wfp-chevron','›');arrow.setAttribute('aria-hidden','true');
        browse.append(icon,info,arrow);line.append(browse);
        if(index.eligible.has(row.id)){
          const pick=btn('wfp-select','Pilih',()=>choose(row.id));
          pick.setAttribute('aria-label','Pilih '+row.path);line.append(pick);
        }
        list.append(line);
      }
      if(!rows.length)list.append(make('div','wfp-empty',searching?'Cuba kata kunci lain.':'Pilih lokasi ini atau kembali ke folder induk.'));
      list.scrollTop=0;
      pagination.replaceChildren();
      pagination.hidden=pageCount===1;
      if(pageCount>1){
        const prev=btn('wfp-page','‹ Sebelum',()=>{page--;render();pagination.querySelector('button:not([disabled])')?.focus();});
        const next=btn('wfp-page','Seterusnya ›',()=>{page++;render();pagination.querySelector('button:not([disabled])')?.focus();});
        prev.disabled=page===0;next.disabled=page===pageCount-1;
        pagination.append(prev,make('span',null,`${start+1}–${end} / ${rows.length}`),next);
      }
    }
    search.addEventListener('input',()=>{page=0;render();});
    search.addEventListener('keydown',event=>{if(event.key==='Enter')event.preventDefault();});
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
    dialog.addEventListener('click',event=>{if(event.target===dialog){
      const r=dialog.getBoundingClientRect();
      if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)close();
    }});
    doc.body.append(dialog);
    render();
    dialog.showModal();
    search.focus();
    return {close};
  }
  return {ROOT,PAGE_SIZE,buildIndex,open};
});
