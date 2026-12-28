'use strict';
// Transitional guard only: old Forms entries may exist until migration 008
// runs. Never treat a folder/file named "Form" or "Procedure" as retired.
const isRetiredFormMenu=menu=>menu?.menu_type==='module'&&
  typeof menu.target_url==='string'&&/^\/dashboard\.html\?page=forms&form=[1-9][0-9]*$/.test(menu.target_url);
const isRetiredTarget=url=>typeof url==='string'&&/^\/dashboard\.html\?page=(?:forms|procedure)(?:&|$)/.test(url);
module.exports={isRetiredFormMenu,isRetiredTarget};
