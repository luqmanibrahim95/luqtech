'use strict';
const express=require('express');
const path=require('path');

// Asset allowlist is independent of payment/subscription policy.
function mountProtectedAssets(app,{root,access,docs}){
  const staticOptions={index:false,redirect:false};
  const privateOptions={...staticOptions,cacheControl:false,
    setHeaders(res){res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');}};
  for(const [url,gate,dir] of [
    ['/uploads/procedures',[access.readDocument,docs.pdf],'procedures'],
    ['/uploads/profiles',[docs.profile],'profiles']
  ]){
    app.use(url,...gate,
      express.static(path.join(root,'storage',dir),privateOptions),
      express.static(path.join(root,'public','uploads',dir),privateOptions),
      (_req,res)=>res.sendStatus(404));
  }
  for(const dir of ['css','js']){
    app.use('/'+dir,express.static(path.join(root,'public',dir),staticOptions));
  }
  for(const page of ['index.html','signup.html','verify-email.html','forgot-password.html','reset-password.html']){
    app.get('/'+page,(_req,res)=>res.sendFile(path.join(root,'public',page)));
  }
  app.get('/dashboard.html',(req,res)=>{
    res.set('Cache-Control','private, no-store');
    if(!req.user?.id)return res.redirect('/');
    return res.sendFile(path.join(root,'public','dashboard.html'));
  });
  app.get('/',(_req,res)=>res.sendFile(path.join(root,'public','index.html')));
}
function mountDocumentGuards(app,docs){
  app.use('/api/procedures',docs.procedure);
  app.use('/api/forms',docs.forms);
}
module.exports={mountProtectedAssets,mountDocumentGuards};
