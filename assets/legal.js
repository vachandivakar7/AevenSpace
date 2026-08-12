/* Legal & contact popups.
   Each link in the footer's "Legal & contact" column opens its own modal
   containing the full document, set in Times New Roman on white — deliberately
   plain, so it reads as a legal instrument rather than as marketing.

   Wiring: give a link data-legal="privacy|terms|promise|accessibility".
   Links keep a real href where a standalone page exists, so the documents are
   still reachable with JavaScript disabled. */
(function () {
  'use strict';

  var UPDATED = 'Last updated: July 20, 2026';

  /* ── documents ───────────────────────────────────────────────────────── */
  var DOCS = {};

  DOCS.privacy = {
    title: 'Privacy Policy',
    body: [
      '<p class="lg-meta">' + UPDATED + '</p>',
      '<p>AevenSpace ("we," "us," "our") is a student workspace. This policy explains what information we handle when you use AevenSpace at aevenspace.org (the "Service") and the choices you have. If anything here is unclear, email us at <a href="mailto:aevenspace@gmail.com">aevenspace@gmail.com</a> and we\'ll answer plainly.</p>',
      '<h3>1. The short version</h3>',
      '<p>We collect the minimum needed to run your workspace: your account details and the study data you create. Your well-being check-ins are private to you and are used only to shape your own schedule. We don\'t sell your data, we don\'t show ads, and we don\'t share your personal information with third parties except the infrastructure providers that make the Service work.</p>',
      '<h3>2. Information we collect</h3>',
      '<p><em>Account information.</em> When you sign up, we collect your name, email address, and password (passwords are handled by our authentication provider, Google Firebase, and are never stored by us in readable form). If you sign in with Google, we receive your name and email from Google.</p>',
      '<p><em>Study data you create.</em> Courses, assignments, grades, calendar events, focus sessions, goals, projects, notes, and any content you add. Optionally, your school and grade level if you choose to provide them for state-specific course suggestions.</p>',
      '<p><em>Well-being check-ins.</em> If you use the wellness feature, we store the mood, energy, stress, and focus values you enter, plus any private journal notes. This is sensitive information, and we treat it that way — see section 3 below.</p>',
      '<p><em>Imported data.</em> If you connect an integration (Canvas, Google Classroom, Todoist, or a calendar feed), we import the assignments and due dates you choose to sync. Access tokens for these connections are stored on your own device, not on our servers.</p>',
      '<p><em>Usage and device information.</em> To keep the Service running and understand basic adoption, we record lightweight metadata such as when your account was created, when you were last active, your browser and operating system type, and your language. We do not use third-party advertising or cross-site tracking.</p>',
      '<p><em>Site visits.</em> We count visits to our public pages so we know which ones are useful. This is first-party and cookieless: each visit increments a daily total, and we record the page, the referring site, and whether the device is a phone, tablet or desktop. We do not set a cookie, store an identifier, keep your IP address, or link a visit to you or to any account. If your browser sends a Do Not Track signal, the visit is not counted at all.</p>',
      '<h3>3. How we use your information</h3>',
      '<p>We use your information only to provide and improve AevenSpace: to run your account, save and sync your data across your devices, generate your schedule and Aeven AI suggestions, and keep the Service reliable and secure.</p>',
      '<p>Your well-being check-ins are used <em>solely</em> to personalize your own experience — for example, to pace your day or adjust Aeven\'s suggestions when you report high stress. They are never sold, never used for advertising, and never shown to any other user. You can delete them at any time from within the app.</p>',
      '<h3>4. Aeven AI and how it processes your data</h3>',
      '<p>When you use Aeven AI (chat, breakdowns, quizzes, or voice), the text of your request — and relevant context from your own data, such as your course names and upcoming deadlines — is sent to our AI processing providers (currently Groq, which hosts the language model, and ElevenLabs for optional voice) to generate a response. These providers process the request to return an answer and, per their terms, do not use it to train their models by default. We send only what\'s needed to answer your request. If you\'d rather not use AI features, you can simply not use them; the rest of AevenSpace works without them.</p>',
      '<h3>5. Where your data lives</h3>',
      '<p>Your data is stored in Google Firebase (Firestore), and a copy is kept locally in your browser so the app works quickly and offline. Security rules restrict your stored data so that only you (and, for support and safety purposes, the AevenSpace administrator) can access it.</p>',
      '<h3>6. Who can see your data</h3>',
      '<p>We do not sell your personal information and we do not share it with third parties for their own marketing. We share data only with:</p>',
      '<ul><li><em>Infrastructure providers</em> that operate the Service — Google Firebase (authentication, database, hosting) and our AI providers (Groq, ElevenLabs) as described above.</li>' +
        '<li><em>The AevenSpace administrator</em>, who can access account data for support, safety, and to keep the Service running.</li>' +
        '<li><em>Authorities</em>, if required by law, or to protect someone\'s safety.</li></ul>',
      '<h3>7. Students and younger users</h3>',
      '<p>AevenSpace is built for students, and we know some are minors. We collect only what\'s described above and never knowingly use a child\'s information for advertising or sell it. If you are under 13 (or the age of digital consent where you live), please use AevenSpace only with the involvement of a parent, guardian, or school. If you are a parent or guardian and believe your child provided us information without appropriate consent, email <a href="mailto:aevenspace@gmail.com">aevenspace@gmail.com</a> and we will delete it promptly.</p>',
      '<h3>8. Your choices and rights</h3>',
      '<p>You can view and edit your data anytime inside the app. From Settings you can erase all of your data on the device, and you can reset or clear your well-being history. To delete your entire account and the data associated with it, email <a href="mailto:aevenspace@gmail.com">aevenspace@gmail.com</a> and we will process the request. Depending on where you live, you may have additional rights (access, correction, deletion, portability) under laws such as the GDPR or CCPA — contact us to exercise them.</p>',
      '<h3>9. Data retention</h3>',
      '<p>We keep your data for as long as your account is active. If you delete your account, we remove your stored data from our systems, though residual copies may persist briefly in backups before being overwritten.</p>',
      '<h3>10. Security</h3>',
      '<p>We use Google Firebase\'s authentication and database security, with access rules that scope each person\'s data to themselves. No system is perfectly secure, but we work to protect your information and to fix issues quickly if they arise.</p>',
      '<h3>11. Changes to this policy</h3>',
      '<p>We may update this policy as AevenSpace evolves. When we make material changes, we\'ll update the date above and, where appropriate, notify you in the app. Continuing to use the Service after a change means you accept the updated policy.</p>',
      '<h3>12. Contact</h3>',
      '<p>Questions, requests, or concerns about your privacy? Email <a href="mailto:aevenspace@gmail.com">aevenspace@gmail.com</a>.</p>',
      '<p class="lg-disclaimer">This document is provided in good faith to explain our practices in plain language. It is not legal advice.</p>'
    ].join('')
  };

  DOCS.terms = {
    title: 'Terms of Service',
    body: [
      '<p class="lg-meta">' + UPDATED + '</p>',
      '<p>These Terms of Service ("Terms") govern your use of AevenSpace at aevenspace.org (the "Service"), operated by AevenSpace ("we," "us," "our"). By creating an account or using the Service, you agree to these Terms and to our Privacy Policy. If you don\'t agree, please don\'t use the Service.</p>',
      '<h3>1. Who can use AevenSpace</h3>',
      '<p>AevenSpace is built for students. You may use it if you can form a binding agreement with us, or if a parent, guardian, or school is doing so on your behalf. If you are under 13 (or the age of digital consent where you live), you may use AevenSpace only with the involvement of a parent, guardian, or school. You\'re responsible for keeping your login credentials secure and for activity under your account.</p>',
      '<h3>2. Your account and your content</h3>',
      '<p>You keep ownership of the content you create in AevenSpace — your courses, assignments, notes, check-ins, and everything else. You grant us only the limited permission needed to store, display, and process that content to operate the Service for you (for example, syncing it across your devices and generating your schedule). We don\'t claim ownership of your work and we don\'t use it to advertise to you.</p>',
      '<h3>3. Acceptable use</h3>',
      '<p>Please use AevenSpace for its intended purpose — organizing your own studies. You agree not to:</p>',
      '<ul><li>break the law or infringe others\' rights while using the Service;</li>' +
        '<li>attempt to access other users\' accounts or data, or probe, scan, or breach our security;</li>' +
        '<li>disrupt or overload the Service, or abuse the AI or voice features to run workloads unrelated to your own studying;</li>' +
        '<li>copy, resell, or reverse-engineer the Service; or</li>' +
        '<li>upload content that is unlawful, harmful, or violates someone else\'s rights.</li></ul>',
      '<h3>4. Aeven AI</h3>',
      '<p>AevenSpace includes AI features (chat, task breakdowns, quizzes, and optional voice) that generate suggestions and content. AI can be wrong. Aeven AI is a study aid, not a substitute for your own judgment, your teachers, or professional advice — including medical, mental-health, or academic-integrity guidance. Quizzes and study materials generated by Aeven are for practice only. You\'re responsible for how you use what the AI produces, including following your school\'s academic-honesty rules.</p>',
      '<h3>5. Well-being features are not medical advice</h3>',
      '<p>The well-being check-in helps pace your schedule based on what you report. It is not a medical or mental-health service and does not diagnose, treat, or provide crisis support. If you are struggling or in crisis, please reach out to a trusted person or a professional resource. In an emergency, contact your local emergency services.</p>',
      '<h3>6. Third-party integrations</h3>',
      '<p>If you connect Canvas, Google Classroom, Todoist, or a calendar feed, your use of those services is governed by their own terms, and we\'re not responsible for them. You\'re responsible for having the right to connect and import that data.</p>',
      '<h3>7. Third-party course content</h3>',
      '<p>Course material provided by Khan Academy is made available under Khan Academy\'s own terms, with attribution intact. We don\'t claim ownership of it, and we can\'t guarantee its continued availability within the Service.</p>',
      '<h3>8. Availability and changes</h3>',
      '<p>AevenSpace is currently offered free of charge. We may add, change, or remove features, and we may limit, suspend, or discontinue the Service at any time. We aim to keep it running smoothly but can\'t guarantee it will always be available or error-free.</p>',
      '<h3>9. The Service is provided "as is"</h3>',
      '<p>To the fullest extent permitted by law, the Service is provided "as is" and "as available," without warranties of any kind. We don\'t guarantee that it will be uninterrupted, secure, or free of errors, or that AI output will be accurate.</p>',
      '<h3>10. Limitation of liability</h3>',
      '<p>To the fullest extent permitted by law, AevenSpace and its operator will not be liable for indirect, incidental, or consequential damages, or for loss of data, arising from your use of the Service. Because AevenSpace is provided free of charge, our total liability to you is limited to the maximum extent the law allows.</p>',
      '<h3>11. Suspension and termination</h3>',
      '<p>You can stop using AevenSpace anytime and request account deletion by emailing <a href="mailto:aevenspace@gmail.com">aevenspace@gmail.com</a>. We may suspend or terminate accounts that violate these Terms or that we reasonably believe threaten the safety or integrity of the Service or its users.</p>',
      '<h3>12. Changes to these Terms</h3>',
      '<p>We may update these Terms as AevenSpace evolves. When we make material changes, we\'ll update the date above and, where appropriate, notify you in the app. Continuing to use the Service after a change means you accept the updated Terms.</p>',
      '<h3>13. Contact</h3>',
      '<p>Questions about these Terms? Email <a href="mailto:aevenspace@gmail.com">aevenspace@gmail.com</a>.</p>',
      '<p class="lg-disclaimer">This document is provided in good faith to set out the basic terms of using AevenSpace in plain language. It is not legal advice.</p>'
    ].join('')
  };

  DOCS.promise = {
    title: 'Student Data Promise',
    body: [
      '<p class="lg-meta">' + UPDATED + '</p>',
      '<p>This promise sets out four commitments AevenSpace makes about the work you do inside it. It supplements, and does not replace, our Privacy Policy; where the two touch on the same subject, the Privacy Policy governs.</p>',
      '<h3>1. Your work is never sold</h3>',
      '<p>We do not sell, rent, or licence your personal information, your notes, your check-ins, or your schedule to any third party, and we do not disclose them to advertisers or data brokers. We do not show advertising in the Service, and we do not build advertising profiles from your study data.</p>',
      '<h3>2. Your work is never reported to your school</h3>',
      '<p>Nothing you write in AevenSpace is transmitted to your school, teachers, or institution. There is no teacher dashboard, administrator view, or reporting interface, and we do not offer one. If you choose to connect a school account or learning-management system, that synchronisation is read-only: assignments and grades are imported into your workspace, and no content, activity, or well-being data is sent back.</p>',
      '<h3>3. Your well-being data is yours alone</h3>',
      '<p>Well-being check-ins are used only to shape your own schedule and suggestions within your own account. They are never shown to another user, never shared with your school, and never used for any purpose beyond personalising your experience. You may clear your well-being history at any time from Settings.</p>',
      '<h3>4. You are never locked in</h3>',
      '<p>You may export your data at any time — notes as Markdown, and assignments and calendar entries as .ics — delivered together in a single archive. You may request deletion of your account and its associated data by emailing <a href="mailto:aevenspace@gmail.com">aevenspace@gmail.com</a>; we will provide your export before the data is removed. Residual copies may persist briefly in backups before being overwritten.</p>',
      '<h3>5. Changes to this promise</h3>',
      '<p>These commitments are binding on us for as long as they are published here. If we ever propose to weaken one, we will give notice in the app before the change takes effect, so that you can export your data and close your account first.</p>',
      '<p class="lg-disclaimer">This document is provided in good faith to set out our commitments in plain language. It is not legal advice.</p>'
    ].join('')
  };

  DOCS.accessibility = {
    title: 'Accessibility Statement',
    body: [
      '<p class="lg-meta">' + UPDATED + '</p>',
      '<p>AevenSpace is intended to be usable by every student, including students who use assistive technology. This statement describes the standard we work to, the measures we take, the limitations we currently know about, and how to reach us if something is inaccessible to you.</p>',
      '<h3>1. Standard we work to</h3>',
      '<p>We aim to conform to the Web Content Accessibility Guidelines (WCAG) 2.1 at Level AA. We have not yet completed a formal third-party audit, so this is a statement of the target we design and build against, not a claim of certified conformance.</p>',
      '<h3>2. Measures we take</h3>',
      '<ul><li>Semantic HTML structure, with headings, landmarks, and labelled form controls.</li>' +
        '<li>Keyboard operability for interactive components, including dialogs, menus, and the daily check-in.</li>' +
        '<li>Colour combinations chosen to meet AA contrast ratios for body text and interface text.</li>' +
        '<li>Support for the operating system\'s reduced-motion preference; decorative animation is suppressed when it is set.</li>' +
        '<li>Layouts that reflow to small viewports and tolerate browser text resizing up to 200%.</li></ul>',
      '<h3>3. Known limitations</h3>',
      '<ul><li>The interactive product demonstration on the home page is pointer-driven and is hidden on narrow viewports; the equivalent information is available in the surrounding text.</li>' +
        '<li>Course video content is supplied by Khan Academy, and its captions and transcripts are provided by Khan Academy rather than by us.</li>' +
        '<li>Some dense views — the week calendar in particular — scroll horizontally on small screens.</li></ul>',
      '<h3>4. Assistive technology</h3>',
      '<p>We test with current versions of major browsers together with the screen readers built into the platforms we support. We cannot guarantee behaviour in every combination of browser, operating system, and assistive technology.</p>',
      '<h3>5. Feedback and enforcement</h3>',
      '<p>If you encounter a barrier in AevenSpace, email <a href="mailto:aevenspace@gmail.com">aevenspace@gmail.com</a> with the page or screen, what you were trying to do, and the assistive technology you were using. We aim to respond within five working days and will tell you what we can fix and when. If our response does not resolve the matter, you may be entitled to escalate it to the accessibility regulator in your jurisdiction.</p>',
      '<p class="lg-disclaimer">This document is provided in good faith to describe our accessibility practices in plain language. It is not legal advice.</p>'
    ].join('')
  };

  /* ── styles ──────────────────────────────────────────────────────────── */
  var CSS =
    '.lg-backdrop{position:fixed;inset:0;z-index:200;display:none;align-items:center;justify-content:center;' +
      'background:rgba(0,0,0,.55);padding:24px}' +
    '.lg-backdrop.open{display:flex}' +
    '.lg-modal{background:#fff;color:#000;border:1px solid #000;max-width:620px;width:100%;max-height:82vh;' +
      'display:flex;flex-direction:column;font-family:"Times New Roman",Times,serif;font-size:12pt;line-height:1.5}' +
    '.lg-head{display:flex;align-items:flex-start;gap:16px;padding:20px 24px 14px;border-bottom:1px solid #000}' +
    '.lg-head h2{font-family:inherit;font-size:15pt;font-weight:700;line-height:1.25;margin:0;color:#000}' +
    '.lg-close{margin-left:auto;flex:none;background:#fff;color:#000;border:1px solid #000;font-family:inherit;' +
      'font-size:11pt;line-height:1;padding:5px 10px;cursor:pointer}' +
    '.lg-close:hover{background:#000;color:#fff}' +
    '.lg-body{overflow-y:auto;padding:18px 24px 24px}' +
    '.lg-body p{margin:0 0 11px;color:#000}' +
    '.lg-body h3{font-family:inherit;font-size:12pt;font-weight:700;margin:18px 0 7px;color:#000}' +
    '.lg-body ul{margin:0 0 11px;padding-left:24px}' +
    '.lg-body li{margin:0 0 5px}' +
    '.lg-body a{color:#000;text-decoration:underline}' +
    '.lg-body em{font-style:italic}' +
    '.lg-meta{font-size:10.5pt;font-style:italic;margin-bottom:14px!important}' +
    '.lg-disclaimer{margin-top:18px!important;padding-top:11px;border-top:1px solid #000;font-size:10.5pt;font-style:italic}' +
    '@media (max-width:560px){.lg-backdrop{padding:12px}.lg-modal{max-height:88vh}.lg-head{padding:16px 16px 12px}.lg-body{padding:14px 16px 18px}}';

  /* ── modal ───────────────────────────────────────────────────────────── */
  var backdrop, modal, titleEl, bodyEl, lastFocus;

  function build() {
    var style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    backdrop = document.createElement('div');
    backdrop.className = 'lg-backdrop';
    backdrop.innerHTML =
      '<div class="lg-modal" role="dialog" aria-modal="true" aria-labelledby="lg-title" tabindex="-1">' +
        '<div class="lg-head"><h2 id="lg-title"></h2>' +
        '<button type="button" class="lg-close" aria-label="Close">Close</button></div>' +
        '<div class="lg-body"></div>' +
      '</div>';
    document.body.appendChild(backdrop);

    modal = backdrop.querySelector('.lg-modal');
    titleEl = backdrop.querySelector('#lg-title');
    bodyEl = backdrop.querySelector('.lg-body');

    backdrop.querySelector('.lg-close').addEventListener('click', close);
    backdrop.addEventListener('mousedown', function (e) { if (e.target === backdrop) close(); });
    document.addEventListener('keydown', function (e) {
      if (!backdrop.classList.contains('open')) return;
      if (e.key === 'Escape') { close(); return; }
      if (e.key === 'Tab') trapFocus(e);
    });
  }

  function trapFocus(e) {
    var items = modal.querySelectorAll('button, a[href]');
    if (!items.length) return;
    var first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function open(key) {
    var doc = DOCS[key];
    if (!doc) return;
    if (!backdrop) build();
    lastFocus = document.activeElement;
    titleEl.textContent = doc.title;
    bodyEl.innerHTML = doc.body;
    bodyEl.scrollTop = 0;
    backdrop.classList.add('open');
    document.body.style.overflow = 'hidden';
    modal.focus();
  }

  function close() {
    backdrop.classList.remove('open');
    document.body.style.overflow = '';
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.addEventListener('click', function (e) {
    var link = e.target.closest ? e.target.closest('[data-legal]') : null;
    if (!link) return;
    e.preventDefault();
    open(link.getAttribute('data-legal'));
  });
})();
