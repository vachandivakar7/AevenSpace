/* Workspace page: tab switching between product screens.
   Was inlined at the foot of workspace/index.html. */
/* Workspace tabs: show one screen at a time and slide the rail indicator. */
(function () {
  var BLURBS = ['Three things, chosen for you. Everything else filed and dated.', 'A one-tap daily pulse \u2014 and a day that reshapes itself around your answer.',
    'Every deadline in one list, with what slipped called out first.', 'One page per course: units, work, notes and where you stand.', 'Seventy-two Khan Academy courses, embedded and progress-tracked.', 'Your real week — classes, work and study blocks Aeven placed.', 'The day Aeven built from your check-in \u2014 with the reasoning shown.', "An AI in the margin that has already read the screen you're on."];
  var tabs = [].slice.call(document.querySelectorAll('.ws-tab'));
  var panels = [].slice.call(document.querySelectorAll('.ws-panel'));
  var ind = document.getElementById('ws-ind');
  var blurb = document.getElementById('ws-blurb');
  function select(i) {
    tabs.forEach(function (t, n) { t.classList.toggle('on', n === i); });
    panels.forEach(function (p, n) { p.classList.toggle('on', n === i); });
    if (ind) ind.style.transform = 'translateY(' + (i * 46) + 'px)';
    if (blurb) blurb.textContent = BLURBS[i];
  }
  tabs.forEach(function (t, i) { t.addEventListener('click', function () { select(i); }); });
  select(0);
})();
