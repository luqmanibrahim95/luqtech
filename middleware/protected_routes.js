'use strict';
const express=require('express');
const path=require('path');

// Asset allowlist is independent of payment/subscription policy.
function mountProtectedAssets(app,{root,docs}){
  app.use(['/uploads/procedures','/js/forms.js','/js/procedure.js','/css/forms.css'],retired);
  const staticOptions={index:false,redirect:false};
  const privateOptions={...staticOptions,cacheControl:false,
    setHeaders(res){res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');}};
  for(const [url,gate,dir] of [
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
  for(const page of ['signup.html','verify-email.html','forgot-password.html','reset-password.html','terms.html','privacy.html']){
    app.get('/'+page,(_req,res)=>res.sendFile(path.join(root,'public',page)));
  }
  app.get('/dashboard.html',(req,res)=>{
    res.set('Cache-Control','private, no-store');
    if(!req.user?.id){
      // Keep a Stripe return recoverable after reauthentication, without accepting arbitrary redirect URLs.
      const q=new URLSearchParams();
      if(req.query.page==='billing')q.set('page','billing');
      if(['success','cancelled'].includes(req.query.checkout))q.set('checkout',req.query.checkout);
      if(q.get('checkout')==='success' && typeof req.query.session_id==='string' && /^cs_(test|live)_[A-Za-z0-9]{1,140}$/.test(req.query.session_id))q.set('session_id',req.query.session_id);
      return res.redirect(q.size?'/?returnTo='+encodeURIComponent('/dashboard.html?'+q.toString()):'/');
    }
    return res.sendFile(path.join(root,'public','dashboard.html'));
  });
  app.get('/flowchart.html',(req,res)=>{
    res.set('Cache-Control','private, no-store');
    if(!req.user?.id)return res.redirect('/');
    return res.sendFile(path.join(root,'public','flowchart.html'));
  });
  app.get('/luqform.html',(req,res)=>{
    res.set('Cache-Control','private, no-store');
    if(!req.user?.id)return res.redirect('/');
    return res.sendFile(path.join(root,'public','luqform.html'));
  });
  app.get('/document.html',(req,res)=>{
    res.set('Cache-Control','private, no-store');
    if(!req.user?.id)return res.redirect('/');
    return res.sendFile(path.join(root,'public','document.html'));
  });
  const loginPage=(req,res)=>{
    res.set('Cache-Control','private, no-store');
    return res.sendFile(path.join(root,'public','index.html'));
  };
  app.get(['/','/index.html'],loginPage);
}
function retired(_req,res){
  res.set('Cache-Control','private, no-store');
  return res.status(404).json({success:false,message:'This module has been retired.'});
}
function mountRetiredModuleGuards(app){
  app.use(['/api/forms','/api/procedures'],retired);
}
module.exports={mountProtectedAssets,mountRetiredModuleGuards};
