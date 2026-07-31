/* Shared navigation behaviour: product dropdown + mobile sheet.
   Was inlined identically at the foot of every landing-shell page. */
/* Product dropdown: hover opens it (CSS); this adds click + keyboard + outside-click for touch/a11y */
(function(){
  var dd=document.querySelector('.nav-dd');if(!dd)return;
  var btn=dd.querySelector('.nav-dd-btn');
  function open(o){dd.classList.toggle('open',o);btn.setAttribute('aria-expanded',o?'true':'false');}
  btn.addEventListener('click',function(e){e.preventDefault();open(!dd.classList.contains('open'));});
  document.addEventListener('click',function(e){if(!dd.contains(e.target))open(false);});
  document.addEventListener('keydown',function(e){if(e.key==='Escape')open(false);});
  dd.querySelectorAll('.nav-dd-menu a').forEach(function(a){a.addEventListener('click',function(){open(false);});});
})();
/* mobile burger menu */
(function(){
  var btn=document.getElementById('nav-burger'),sheet=document.getElementById('nav-mobile-sheet');
  if(!btn||!sheet)return;
  function open(o){sheet.classList.toggle('open',o);btn.setAttribute('aria-expanded',o?'true':'false');}
  btn.addEventListener('click',function(e){e.preventDefault();open(!sheet.classList.contains('open'));});
  document.addEventListener('click',function(e){if(!sheet.contains(e.target)&&e.target!==btn&&!btn.contains(e.target))open(false);});
  document.addEventListener('keydown',function(e){if(e.key==='Escape')open(false);});
  sheet.querySelectorAll('a').forEach(function(a){a.addEventListener('click',function(){open(false);});});
})();
