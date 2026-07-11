/**
 * AevenSpace — Premium Motion System
 * A cohesive set of interactions built around one easing language
 * (see --ease-out-smooth / --ease-spring / --ease-out-expo in style.css).
 * No animation library — everything below is rAF-driven vanilla JS so
 * behaviour stays predictable and cheap on low-end devices.
 */

document.addEventListener('DOMContentLoaded', () => {

    const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const lerp = (a, b, t) => a + (b - a) * t;
    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

    // ─────────────────────────────────────────────────────────
    // 1. NAV — scrolled state, hide-on-scroll-down, active section
    // ─────────────────────────────────────────────────────────
    const nav = document.getElementById('main-nav');
    let lastScrollY = window.scrollY;
    let navHideAccum = 0;

    const updateNav = () => {
        const y = window.scrollY;
        nav.classList.toggle('scrolled', y > 40);

        const delta = y - lastScrollY;
        navHideAccum = y < 80 ? 0 : clamp(navHideAccum + delta, -80, 80);
        if (navHideAccum > 60) nav.classList.add('nav-hidden');
        if (navHideAccum < -20 || y < 80) nav.classList.remove('nav-hidden');
        lastScrollY = y;
    };
    window.addEventListener('scroll', updateNav, { passive: true });
    updateNav();

    // Active-section indicator on nav links
    const navLinks = Array.from(document.querySelectorAll('.nav-links a[data-section]'));
    const navSections = navLinks
        .map(a => ({ link: a, el: document.getElementById(a.dataset.section) }))
        .filter(s => s.el);

    if (navSections.length) {
        const sectionObserver = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                const match = navSections.find(s => s.el === entry.target);
                if (!match) return;
                if (entry.isIntersecting) {
                    navLinks.forEach(l => l.classList.remove('active'));
                    match.link.classList.add('active');
                }
            });
        }, { rootMargin: '-40% 0px -55% 0px', threshold: 0 });
        navSections.forEach(s => sectionObserver.observe(s.el));
    }

    // ─────────────────────────────────────────────────────────
    // 2. SCROLL PROGRESS BAR
    // ─────────────────────────────────────────────────────────
    const progressBar = document.getElementById('scroll-progress');
    const updateProgress = () => {
        const scrolled = window.scrollY;
        const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
        progressBar.style.width = `${maxScroll > 0 ? (scrolled / maxScroll) * 100 : 0}%`;
    };
    window.addEventListener('scroll', updateProgress, { passive: true });
    updateProgress();

    // ─────────────────────────────────────────────────────────
    // 3. SPOTLIGHT + CURSOR GLOW (soft, additive, desktop only)
    // ─────────────────────────────────────────────────────────
    const spotlight = document.getElementById('spotlight');
    let mouseX = -9999, mouseY = -9999;
    let glowX = -9999, glowY = -9999;

    if (!REDUCED_MOTION && window.matchMedia('(hover: hover)').matches) {
        document.addEventListener('mousemove', (e) => {
            mouseX = e.clientX; mouseY = e.clientY;
        }, { passive: true });

        const spotlightLoop = () => {
            glowX = lerp(glowX, mouseX, 0.12);
            glowY = lerp(glowY, mouseY, 0.12);
            if (mouseX > -9999) {
                spotlight.style.background =
                    `radial-gradient(circle 550px at ${glowX}px ${glowY}px, rgba(155,203,75, 0.045), transparent 40%)`;
            }
            requestAnimationFrame(spotlightLoop);
        };
        requestAnimationFrame(spotlightLoop);
    }

    // ─────────────────────────────────────────────────────────
    // 4. SCROLL-BASED REVEAL
    // ─────────────────────────────────────────────────────────
    const revealEls = document.querySelectorAll('.reveal-section');
    const revealObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('in-view');
                revealObserver.unobserve(entry.target);
            }
        });
    }, { threshold: 0.1, rootMargin: '0px 0px -60px 0px' });
    revealEls.forEach(el => revealObserver.observe(el));

    // Animated stat / progress bars — fill only once visible
    const barFills = document.querySelectorAll('.how-bar-fill[data-target-width]');
    if (barFills.length) {
        const barObserver = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    const el = entry.target;
                    requestAnimationFrame(() => { el.style.width = el.dataset.targetWidth + '%'; });
                    barObserver.unobserve(el);
                }
            });
        }, { threshold: 0.4 });
        barFills.forEach(el => barObserver.observe(el));
    }

    // ─────────────────────────────────────────────────────────
    // 5. SUN — glows brighter and drifts slightly as you scroll
    // ─────────────────────────────────────────────────────────
    const sunWrap = document.getElementById('sun-wrap');
    if (sunWrap) {
        const updateSun = () => {
            const p = clamp(window.scrollY / 900, 0, 1);
            sunWrap.style.opacity = (0.75 + p * 0.35).toFixed(3);
            sunWrap.style.transform = `translate(${p * 30}px, ${p * -18}px) scale(${1 + p * 0.22})`;
        };
        window.addEventListener('scroll', updateSun, { passive: true });
        updateSun();
    }

    // ─────────────────────────────────────────────────────────
    // 6. CARD DEPTH SYSTEM — tilt, shadow interpolation, lighting
    //    Physical feel via rAF-smoothed rotation instead of raw
    //    mousemove -> instant transform.
    // ─────────────────────────────────────────────────────────
    const initTiltCards = () => {
        const cards = document.querySelectorAll('.tilt-card, .how-card, .benefit-feature-card, .feature-card');
        if (REDUCED_MOTION) return;

        cards.forEach(card => {
            const cardState = { rx: 0, ry: 0, tx: 0, ty: 0 };
            const cardTarget = { rx: 0, ry: 0, tx: 0, ty: 0 };
            let hovering = false;
            let rafId = null;

            const tick = () => {
                cardState.rx = lerp(cardState.rx, cardTarget.rx, 0.18);
                cardState.ry = lerp(cardState.ry, cardTarget.ry, 0.18);
                cardState.ty = lerp(cardState.ty, cardTarget.ty, 0.18);

                card.style.transform =
                    `perspective(900px) rotateX(${cardState.rx}deg) rotateY(${cardState.ry}deg) translateY(${cardState.ty}px) scale3d(1,1,1)`;

                const settled = Math.abs(cardState.rx - cardTarget.rx) < 0.02 && Math.abs(cardState.ry - cardTarget.ry) < 0.02;
                if (!settled || hovering) {
                    rafId = requestAnimationFrame(tick);
                } else {
                    rafId = null;
                }
            };

            const ensureLoop = () => { if (!rafId) rafId = requestAnimationFrame(tick); };

            card.addEventListener('mousemove', (e) => {
                const rect = card.getBoundingClientRect();
                const cx = rect.width / 2, cy = rect.height / 2;
                const x = e.clientX - rect.left - cx;
                const y = e.clientY - rect.top - cy;
                cardTarget.rx = clamp((y / cy) * -5, -5, 5);
                cardTarget.ry = clamp((x / cx) * 5, -5, 5);
                cardTarget.ty = -3;
                hovering = true;
                ensureLoop();

                // Light position for ::before radial highlight (showcase cards)
                card.style.setProperty('--mx', `${((e.clientX - rect.left) / rect.width) * 100}%`);
                card.style.setProperty('--my', `${((e.clientY - rect.top) / rect.height) * 100}%`);
            });

            card.addEventListener('mouseleave', () => {
                cardTarget.rx = 0; cardTarget.ry = 0; cardTarget.ty = 0;
                hovering = false;
                ensureLoop();
            });
        });
    };
    initTiltCards();

    // ─────────────────────────────────────────────────────────
    // 7. MAGNETIC BUTTONS — spring-smoothed pull, gentle release
    // ─────────────────────────────────────────────────────────
    const initMagnetic = () => {
        const magneticBtns = document.querySelectorAll('[data-magnetic]');
        const STRENGTH = 0.32;
        const RADIUS_PAD = 1.6; // how far outside the button the pull still applies

        magneticBtns.forEach(btn => {
            const pos = { x: 0, y: 0 };
            const targetPos = { x: 0, y: 0 };
            let rafId = null;

            const tick = () => {
                pos.x = lerp(pos.x, targetPos.x, 0.2);
                pos.y = lerp(pos.y, targetPos.y, 0.2);
                btn.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
                const settled = Math.abs(pos.x - targetPos.x) < 0.05 && Math.abs(pos.y - targetPos.y) < 0.05;
                if (!settled) rafId = requestAnimationFrame(tick); else rafId = null;
            };
            const ensureLoop = () => { if (!rafId) rafId = requestAnimationFrame(tick); };

            if (!REDUCED_MOTION) {
                document.addEventListener('mousemove', (e) => {
                    const rect = btn.getBoundingClientRect();
                    const cx = rect.left + rect.width / 2;
                    const cy = rect.top + rect.height / 2;
                    const dx = e.clientX - cx, dy = e.clientY - cy;
                    const dist = Math.hypot(dx, dy);
                    const radius = Math.max(rect.width, rect.height) * RADIUS_PAD;
                    if (dist < radius) {
                        const falloff = 1 - dist / radius;
                        targetPos.x = dx * STRENGTH * falloff;
                        targetPos.y = dy * STRENGTH * falloff;
                    } else {
                        targetPos.x = 0; targetPos.y = 0;
                    }
                    ensureLoop();
                }, { passive: true });
            }

            // Physical press
            btn.addEventListener('pointerdown', (e) => spawnRipple(btn, e));
        });
    };

    function spawnRipple(btn, e) {
        if (!btn.classList.contains('btn-primary') || REDUCED_MOTION) return;
        const rect = btn.getBoundingClientRect();
        const size = Math.max(rect.width, rect.height) * 1.4;
        const ripple = document.createElement('span');
        ripple.className = 'btn-ripple';
        ripple.style.width = ripple.style.height = size + 'px';
        ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
        ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
        btn.appendChild(ripple);
        setTimeout(() => ripple.remove(), 620);
    }
    initMagnetic();

    // ─────────────────────────────────────────────────────────
    // 8. FAQ ACCORDION
    // ─────────────────────────────────────────────────────────
    const faqItems = document.querySelectorAll('[data-faq]');
    faqItems.forEach(item => {
        const btn = item.querySelector('.faq-q');
        btn.addEventListener('click', () => {
            const isOpen = item.classList.contains('open');
            faqItems.forEach(i => i.classList.remove('open'));
            if (!isOpen) item.classList.add('open');
        });
    });

    // ─────────────────────────────────────────────────────────
    // 9. AMBIENT PARTICLE BACKGROUND (hero canvas)
    // ─────────────────────────────────────────────────────────
    const canvas = document.getElementById('particles-canvas');
    const pctx = canvas.getContext('2d');
    let particles = [];
    let w, h;
    let particleRaf;

    const initParticles = () => {
        cancelAnimationFrame(particleRaf);
        w = canvas.width = window.innerWidth;
        h = canvas.height = window.innerHeight;
        particles = [];
        if (REDUCED_MOTION) return;

        const count = Math.floor((w * h) / 18000);
        for (let i = 0; i < count; i++) {
            particles.push({
                x: Math.random() * w,
                y: Math.random() * h,
                r: Math.random() * 1.2 + 0.4,
                dx: (Math.random() - 0.5) * 0.35,
                dy: (Math.random() - 0.5) * 0.35,
                a: Math.random() * 0.35 + 0.05
            });
        }
        animateParticles();
    };

    const animateParticles = () => {
        pctx.clearRect(0, 0, w, h);
        particles.forEach(p => {
            p.x += p.dx; p.y += p.dy;
            if (p.x < 0) p.x = w; if (p.x > w) p.x = 0;
            if (p.y < 0) p.y = h; if (p.y > h) p.y = 0;
            pctx.beginPath();
            pctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            pctx.fillStyle = `rgba(26, 34, 56, ${p.a})`;
            pctx.fill();
        });
        particleRaf = requestAnimationFrame(animateParticles);
    };

    initParticles();
    window.addEventListener('resize', () => {
        clearTimeout(window._resizeTimer);
        window._resizeTimer = setTimeout(initParticles, 200);
    });

    // ─────────────────────────────────────────────────────────
    // 10. CTA EMAIL FORM
    // ─────────────────────────────────────────────────────────
    const ctaForm = document.querySelector('.cta-form');
    const emailInput = ctaForm?.querySelector('.email-input');
    const ctaBtn = ctaForm?.querySelector('.cta-btn');

    if (ctaBtn) {
        ctaBtn.addEventListener('click', () => {
            const email = emailInput?.value.trim();
            if (!email || !email.includes('@')) {
                emailInput?.focus();
                emailInput?.classList.add('shake');
                setTimeout(() => emailInput?.classList.remove('shake'), 500);
                return;
            }
            ctaBtn.textContent = '✓ You\'re on the list!';
            ctaBtn.style.background = '#22a06b';
            ctaBtn.disabled = true;
        });
    }

    const shakeStyle = document.createElement('style');
    shakeStyle.textContent = `
        @keyframes shake {
            0%,100%{transform:translateX(0)}
            20%,60%{transform:translateX(-6px)}
            40%,80%{transform:translateX(6px)}
        }
        .shake { animation: shake 0.4s var(--ease-out-smooth); border-color: #e5534b !important; box-shadow: 0 0 0 3px rgba(229,83,75,0.12) !important; }
    `;
    document.head.appendChild(shakeStyle);

    // ─────────────────────────────────────────────────────────
    // 11. HOME NAV LINK
    // ─────────────────────────────────────────────────────────
    document.getElementById('nav-home')?.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('hero')?.scrollIntoView({ behavior: 'smooth' });
    });

    // ─────────────────────────────────────────────────────────
    // 12. DEMO BUTTON → scroll to the feature demos
    // ─────────────────────────────────────────────────────────
    document.getElementById('demo-btn')?.addEventListener('click', () => {
        (document.getElementById('further') || document.getElementById('preview'))?.scrollIntoView({ behavior: 'smooth' });
    });

    // ─────────────────────────────────────────────────────────
    // 12b. ANIMATED PRODUCT DEMOS — moving cursor + live UI (no video files)
    // ─────────────────────────────────────────────────────────
    const el = (t, c, html) => { const n = document.createElement(t); if (c) n.className = c; if (html != null) n.innerHTML = html; return n; };
    // Move a cursor to a hotspot inside `stage`, "click" it (ripple + press),
    // and run onClick. Registers all timers so a stopped demo cancels cleanly.
    function clickAt(stage, cursor, target, onClick, reg) {
        if (!target) return;
        const sr = stage.getBoundingClientRect(), tr = target.getBoundingClientRect();
        const x = tr.left - sr.left + tr.width / 2, y = tr.top - sr.top + tr.height / 2;
        cursor.classList.add('in');
        cursor.style.transform = `translate(${x}px, ${y}px)`;
        reg(setTimeout(() => {
            cursor.classList.add('click'); target.classList.add(stage.dataset.press || 'fd-pressed');
            const rip = el('span', stage.dataset.ripple || 'fd-ripple'); rip.style.left = x + 'px'; rip.style.top = y + 'px';
            stage.appendChild(rip);
            onClick && onClick();
            reg(setTimeout(() => { cursor.classList.remove('click'); target.classList.remove(stage.dataset.press || 'fd-pressed'); rip.remove(); }, 480));
        }, 720));
    }

    // ── HERO demo: cycle dashboard → assignments → calendar → aeven ──
    (function heroDemo() {
        const demo = document.getElementById('hero-demo'); if (!demo) return;
        const cursor = demo.querySelector('.hd-cursor');
        const navs = [...demo.querySelectorAll('.hd-nav')];
        const screens = [...demo.querySelectorAll('.hd-screen')];
        demo.dataset.press = 'hd-pressed'; demo.dataset.ripple = 'hd-ripple';
        let timers = [], running = false;
        const reg = (t) => timers.push(t);
        const clear = () => { timers.forEach(clearTimeout); timers = []; };

        // build the calendar grid once
        const cal = demo.querySelector('.hd-cal');
        if (cal && !cal.childElementCount) for (let i = 0; i < 21; i++) { const c = el('div', 'hd-cal-cell' + (i === 9 ? ' today' : '')); if (i === 11) c.appendChild(el('i')); cal.appendChild(c); }

        const show = (n) => {
            navs.forEach((v, i) => v.classList.toggle('on', i === n));
            screens.forEach((s) => s.classList.toggle('on', Number(s.dataset.s) === n));
        };
        const resets = {
            1: () => demo.querySelector('[data-hot="check"]')?.classList.remove('done'),
            2: () => demo.querySelector('.hd-cal-cell:nth-child(14) i.pop')?.remove(),
            3: () => { const t = demo.querySelector('.hd-thread'); if (t) t.innerHTML = ''; },
        };
        const acts = {
            0: (done) => { clickAt(demo, cursor, demo.querySelector('[data-hot="new"]'), null, reg); reg(setTimeout(done, 1600)); },
            1: (done) => { clickAt(demo, cursor, demo.querySelector('[data-hot="check"]'), () => demo.querySelector('[data-hot="check"]').classList.add('done'), reg); reg(setTimeout(done, 1900)); },
            2: (done) => { const cell = demo.querySelectorAll('.hd-cal-cell')[13]; clickAt(demo, cursor, cell, () => cell.appendChild(el('i', 'pop')), reg); reg(setTimeout(done, 1900)); },
            3: (done) => {
                const thread = demo.querySelector('.hd-thread');
                clickAt(demo, cursor, demo.querySelector('[data-hot="send"]'), () => {
                    thread.appendChild(el('div', 'hd-msg user', 'Plan my week around my deadlines'));
                    reg(setTimeout(() => thread.appendChild(el('div', 'hd-msg ai', "Done — 3 focus blocks today, lighter Friday.")), 500));
                }, reg);
                reg(setTimeout(done, 2400));
            },
        };
        let n = 0;
        const step = () => {
            if (!running) return;
            show(n);
            reg(setTimeout(() => {
                acts[n](() => {
                    cursor.classList.remove('in');
                    reg(setTimeout(() => { resets[n] && resets[n](); n = (n + 1) % 4; step(); }, 500));
                });
            }, 650));
        };
        const io = new IntersectionObserver((es) => es.forEach((e) => {
            if (e.isIntersecting && !running) { running = true; n = 0; step(); }
            else if (!e.isIntersecting && running) { running = false; clear(); cursor.classList.remove('in'); }
        }), { threshold: 0.3 });
        io.observe(demo);
    })();

    // ── FURTHER demos: each plays (and loops) while in view ──
    document.querySelectorAll('.further-demo').forEach((demo) => {
        const kind = demo.dataset.demo;
        const win = demo.querySelector('.fd-window');
        const cursor = demo.querySelector('.fd-cursor');
        const hot = demo.querySelector('[data-hot]');
        let timers = [], running = false;
        const reg = (t) => timers.push(t);
        const clear = () => { timers.forEach(clearTimeout); timers = []; };

        const BUILD = {
            breakdown: () => {
                const steps = win.querySelector('.fd-steps');
                const data = [['1', 'Outline the argument', '20m'], ['2', 'Gather 5 sources', '45m'], ['3', 'Draft body sections', '90m'], ['4', 'Revise & cite', '40m']];
                clickAt(win, cursor, hot, () => data.forEach(([n, t, m], i) =>
                    reg(setTimeout(() => { const s = el('div', 'fd-step', `<span class="n">${n}</span><span class="t">${t}</span><span class="m">${m}</span>`); steps.appendChild(s); }, i * 260))), reg);
            },
            wellness: () => {
                const fill = win.querySelector('.fd-fill'), thumb = win.querySelector('.fd-thumb');
                clickAt(win, cursor, hot, () => { fill.style.width = '40%'; thumb.style.left = '40%'; win.classList.add('lighten'); }, reg);
            },
            focus: () => { clickAt(win, cursor, hot, () => win.classList.add('running'), reg); },
            sync: () => {
                const list = win.querySelector('.fd-sync-list');
                const data = [['#E2373B', 'Lab writeup: titration', 'In 2d'], ['#1A73E8', 'Reading response Ch. 5', 'In 4d'], ['#5B8A2E', 'Midterm exam', 'In 9d']];
                clickAt(win, cursor, hot, () => data.forEach(([c, t, d], i) =>
                    reg(setTimeout(() => { const it = el('div', 'fd-sync-item', `<i style="background:${c}"></i>${t}<em>${d}</em>`); list.appendChild(it); }, i * 320))), reg);
            },
        };
        const RESET = {
            breakdown: () => { win.querySelector('.fd-steps').innerHTML = ''; },
            wellness: () => { win.querySelector('.fd-fill').style.width = '70%'; win.querySelector('.fd-thumb').style.left = '70%'; win.classList.remove('lighten'); },
            focus: () => win.classList.remove('running'),
            sync: () => { win.querySelector('.fd-sync-list').innerHTML = ''; },
        };
        const loop = () => {
            if (!running) return;
            BUILD[kind] && BUILD[kind]();
            reg(setTimeout(() => { cursor.classList.remove('in'); }, 3400));
            reg(setTimeout(() => { RESET[kind] && RESET[kind](); loop(); }, 4200));
        };
        const io = new IntersectionObserver((es) => es.forEach((e) => {
            if (e.isIntersecting && !running) { running = true; reg(setTimeout(loop, 500)); }
            else if (!e.isIntersecting && running) { running = false; clear(); cursor.classList.remove('in'); RESET[kind] && RESET[kind](); }
        }), { threshold: 0.35 });
        io.observe(demo);
    });

    // ─────────────────────────────────────────────────────────
    // 13. APP SHELL — sidebar tab switching
    // ─────────────────────────────────────────────────────────
    const appShell = document.getElementById('app-shell');
    if (appShell) {
        new IntersectionObserver((entries) => {
            entries.forEach(e => { if (e.isIntersecting) appShell.classList.add('in-view'); });
        }, { threshold: 0.12 }).observe(appShell);

        appShell.querySelectorAll('.app-nav-item[data-tab]').forEach(item => {
            item.addEventListener('click', () => {
                appShell.querySelectorAll('.app-nav-item').forEach(n => n.classList.remove('active'));
                appShell.querySelectorAll('.app-panel').forEach(p => p.classList.remove('active'));
                item.classList.add('active');
                document.getElementById(`panel-${item.dataset.tab}`)?.classList.add('active');
            });
        });
    }

    // ─────────────────────────────────────────────────────────
    // 14. ADD-TASK FORM — toggle open/close
    // ─────────────────────────────────────────────────────────
    const addTaskForm   = document.getElementById('add-task-form');
    const addTaskToggle = document.getElementById('add-task-toggle');
    const cancelBtn     = document.getElementById('cancel-task-btn');

    const closeForm = () => addTaskForm?.classList.remove('open');

    addTaskToggle?.addEventListener('click', () => addTaskForm?.classList.toggle('open'));
    cancelBtn?.addEventListener('click', closeForm);

    // Priority pill selector inside add-task form
    const atfGroup = document.getElementById('atf-priority-group');
    const priorityHidden = document.getElementById('task-priority-input');
    atfGroup?.querySelectorAll('.atf-prio-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            atfGroup.querySelectorAll('.atf-prio-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            if (priorityHidden) priorityHidden.value = btn.dataset.prio;
        });
    });

    // ─────────────────────────────────────────────────────────
    // 15. LIVE TASK SYSTEM
    // ─────────────────────────────────────────────────────────
    const taskList      = document.getElementById('live-task-list');
    const nameInput     = document.getElementById('task-name-input');
    const courseInput   = document.getElementById('task-course-input');
    const dueInput      = document.getElementById('task-due-input');
    const priorityInput = document.getElementById('task-priority-input');
    const addBtn        = document.getElementById('add-task-btn');
    const breakdownArea = document.getElementById('ai-breakdown-area');
    const breakdownName = document.getElementById('breakdown-task-name');
    const breakdownSteps= document.getElementById('ai-breakdown-steps');
    const closeBreakdown= document.getElementById('breakdown-close');
    const aiBannerText  = document.getElementById('ai-banner-text');
    const stressLabel   = document.getElementById('stress-label');
    const stressIndicator=document.getElementById('stress-indicator');
    const pomoActiveTask= document.getElementById('pomo-active-task');

    let tasks = [];
    let stressLevel = 2;

    function esc(s) {
        return s.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
    }

    function formatDue(dateStr) {
        if (!dateStr) return null;
        const d = new Date(dateStr + 'T00:00:00');
        const today = new Date(); today.setHours(0,0,0,0);
        const diff = Math.round((d - today) / 86400000);
        if (diff < 0)  return { label: 'Overdue', urgent: true };
        if (diff === 0) return { label: 'Today', urgent: true };
        if (diff === 1) return { label: 'Tomorrow', urgent: true };
        if (diff <= 7)  return { label: `${diff}d`, urgent: false };
        return { label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), urgent: false };
    }

    function renderTask(task, animate = true) {
        const due = formatDue(task.due);
        const priorityLabel = { high: 'High', med: 'Med', low: 'Low' }[task.priority] || 'Low';

        const row = document.createElement('div');
        row.className = `live-task-item${task.done ? ' completed' : ''}`;
        row.dataset.id = task.id;
        if (!animate) row.style.animation = 'none';

        row.innerHTML = `
            <div class="lti-priority-bar ${task.priority}"></div>
            <div class="lti-check${task.done ? ' checked' : ''}">
                ${task.done ? '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
            </div>
            <div class="lti-body">
                <div class="lti-name">${esc(task.text)}</div>
                <div class="lti-meta">
                    ${task.course ? `<span class="lti-tag">${esc(task.course)}</span>` : ''}
                    ${due ? `<span class="lti-tag${due.urgent ? ' due-soon' : ''}">${due.label}</span>` : ''}
                    <span class="lti-tag">${priorityLabel}</span>
                </div>
            </div>
            <div class="lti-actions">
                <button class="lti-ai-btn" title="AI breakdown">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83"/></svg>
                    AI
                </button>
                <button class="lti-delete-btn" aria-label="Delete">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
            </div>`;

        row.querySelector('.lti-check').addEventListener('click', () => {
            const t = tasks.find(t => t.id == row.dataset.id);
            if (!t) return;
            t.done = !t.done;
            row.classList.toggle('completed', t.done);
            const chk = row.querySelector('.lti-check');
            chk.classList.toggle('checked', t.done);
            chk.innerHTML = t.done ? '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5"><polyline points="20 6 9 17 4 12"/></svg>' : '';
            updateBanner();
        });

        row.addEventListener('click', (e) => {
            if (e.target.closest('button')) return;
            if (pomoActiveTask) pomoActiveTask.textContent = task.text;
        });

        row.querySelector('.lti-ai-btn').addEventListener('click', () => triggerBreakdown(task.text));

        row.querySelector('.lti-delete-btn').addEventListener('click', () => {
            tasks = tasks.filter(t => t.id != row.dataset.id);
            row.style.transition = 'opacity 0.24s var(--ease-out-smooth), transform 0.24s var(--ease-out-smooth)';
            row.style.opacity = '0'; row.style.transform = 'translateX(-8px)';
            setTimeout(() => row.remove(), 240);
            updateBanner();
        });

        taskList.appendChild(row);
    }

    function updateBanner() {
        if (!aiBannerText) return;
        const remaining = tasks.filter(t => !t.done);
        const high = remaining.filter(t => t.priority === 'high');
        if (stressLevel >= 4) {
            aiBannerText.textContent = 'High stress detected. AI suggests starting with your lightest task to build momentum.';
        } else if (high.length) {
            const name = high[0].text.length > 42 ? high[0].text.slice(0, 42) + '…' : high[0].text;
            aiBannerText.textContent = `AI suggests starting with "${name}" — your top priority.`;
        } else if (!remaining.length) {
            aiBannerText.textContent = 'All tasks complete. Take a well-earned break.';
        } else {
            aiBannerText.textContent = 'AI suggests starting with your highest-priority assignment today.';
        }
    }

    [
        { text: 'Write thesis chapter 3 introduction', course: 'ENG 401', priority: 'high', due: getRelDate(2) },
        { text: 'Complete problem set 4', course: 'MATH 302', priority: 'med', due: getRelDate(4) },
        { text: 'Read chapters 7–9', course: 'HIST 210', priority: 'low', due: getRelDate(6) },
    ].forEach(t => {
        const task = { id: Date.now() + Math.random(), ...t, done: false };
        tasks.push(task);
        renderTask(task, false);
    });

    function getRelDate(daysFromNow) {
        const d = new Date();
        d.setDate(d.getDate() + daysFromNow);
        return d.toISOString().split('T')[0];
    }

    addBtn?.addEventListener('click', () => {
        const text = nameInput?.value.trim();
        if (!text) { nameInput?.focus(); nameInput?.classList.add('shake'); setTimeout(() => nameInput?.classList.remove('shake'), 400); return; }
        const task = {
            id: Date.now() + Math.random(),
            text,
            course: courseInput?.value.trim() || '',
            due: dueInput?.value || '',
            priority: priorityInput?.value || 'med',
            done: false
        };
        tasks.push(task);
        renderTask(task);
        if (nameInput)   nameInput.value = '';
        if (courseInput) courseInput.value = '';
        if (dueInput)    dueInput.value = '';
        if (priorityInput) priorityInput.value = 'med';
        atfGroup?.querySelectorAll('.atf-prio-btn').forEach(b => b.classList.toggle('active', b.dataset.prio === 'med'));
        closeForm();
        updateBanner();
    });

    nameInput?.addEventListener('keydown', e => { if (e.key === 'Enter') addBtn?.click(); });

    const breakdownData = {
        essay: [
            { step: 'Identify core argument and thesis statement', time: '10 min' },
            { step: 'Gather 5–7 supporting sources', time: '20 min' },
            { step: 'Outline intro, body paragraphs, conclusion', time: '15 min' },
            { step: 'Write introduction and thesis', time: '20 min' },
            { step: 'Draft body paragraphs one by one', time: '40 min' },
            { step: 'Write conclusion tying back to thesis', time: '15 min' },
            { step: 'Edit for flow, grammar, and citations', time: '20 min' },
        ],
        math: [
            { step: 'Re-read each problem and annotate unknowns', time: '8 min' },
            { step: 'Identify relevant formulas and theorems', time: '10 min' },
            { step: 'Solve easier problems first to build confidence', time: '20 min' },
            { step: 'Work through harder problems with notes', time: '35 min' },
            { step: 'Check all solutions and show work clearly', time: '15 min' },
        ],
        read: [
            { step: 'Preview headings, subheadings, and figures', time: '5 min' },
            { step: 'Read actively — annotate key passages', time: '30 min' },
            { step: 'Write a 5-sentence summary from memory', time: '10 min' },
            { step: 'Add 3 key takeaways to your notes', time: '8 min' },
        ],
        default: [
            { step: 'Define the scope and desired outcome', time: '10 min' },
            { step: 'Break into 3–5 major sub-tasks', time: '10 min' },
            { step: 'Work through each sub-task in order', time: '30 min' },
            { step: 'Review and refine the output', time: '15 min' },
            { step: 'Final check before submission', time: '10 min' },
        ],
    };

    function getBreakdown(text) {
        const t = text.toLowerCase();
        if (t.match(/essay|thesis|write|draft|introduction|paragraph/)) return breakdownData.essay;
        if (t.match(/problem set|pset|math|calculus|equation|homework/)) return breakdownData.math;
        if (t.match(/read|chapter|lecture|textbook/)) return breakdownData.read;
        return breakdownData.default;
    }

    function triggerBreakdown(text) {
        if (!breakdownArea) return;
        breakdownArea.style.display = 'block';
        if (breakdownName) breakdownName.textContent = text.length > 38 ? text.slice(0, 38) + '…' : text;
        if (breakdownSteps) breakdownSteps.innerHTML = '';
        const steps = getBreakdown(text);
        let totalMinutes = 0;
        steps.forEach((s, i) => {
            totalMinutes += parseInt(s.time) || 0;
            setTimeout(() => {
                const el = document.createElement('div');
                el.className = 'breakdown-step';
                el.style.animationDelay = `${i * 0.05}s`;
                el.innerHTML = `<span class="breakdown-step-num">${String(i+1).padStart(2,'0')}</span><span class="breakdown-step-text">${esc(s.step)}</span><span class="breakdown-step-time">${s.time}</span>`;
                breakdownSteps.appendChild(el);
            }, i * 90 + 120);
        });
        const totalTimeEl = document.getElementById('breakdown-total-time');
        if (totalTimeEl) {
            const h = Math.floor(totalMinutes / 60), m = totalMinutes % 60;
            totalTimeEl.textContent = `Total: ${h > 0 ? h + 'h ' : ''}${m}min`;
        }
        setTimeout(() => breakdownArea.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), steps.length * 90 + 200);
    }

    closeBreakdown?.addEventListener('click', () => { if (breakdownArea) breakdownArea.style.display = 'none'; });

    document.getElementById('start-focus-from-breakdown')?.addEventListener('click', () => {
        document.querySelector('.app-nav-item[data-tab="focus"]')?.click();
    });

    // ─────────────────────────────────────────────────────────
    // 16. POMODORO
    // ─────────────────────────────────────────────────────────
    const MODES = { focus: 25*60, short: 5*60, long: 15*60 };
    const CIRC  = 2 * Math.PI * 84;
    let pomoMode = 'focus', pomoTotal = MODES.focus, pomoLeft = MODES.focus;
    let pomoRunning = false, pomoTimer = null, pomoSessions = 0;

    const timeEl    = document.getElementById('pomo-time');
    const labelEl   = document.getElementById('pomo-session-label');
    const ringEl    = document.getElementById('pomo-ring-fill');
    const toggleBtn = document.getElementById('pomo-toggle');
    const resetBtn  = document.getElementById('pomo-reset');
    const skipBtn   = document.getElementById('pomo-skip');
    const countEl   = document.getElementById('pomo-count');
    const pomoTabs  = document.querySelectorAll('.pomo-tab');
    const pomoDots  = document.querySelectorAll('.pomo-dot');

    if (ringEl) ringEl.style.strokeDasharray = CIRC;

    function pomoRender() {
        const m = Math.floor(pomoLeft/60).toString().padStart(2,'0');
        const s = (pomoLeft%60).toString().padStart(2,'0');
        if (timeEl) timeEl.textContent = `${m}:${s}`;
        if (ringEl) ringEl.style.strokeDashoffset = CIRC * (1 - pomoLeft/pomoTotal);
    }

    function pomoSetMode(mode) {
        clearInterval(pomoTimer); pomoRunning = false;
        pomoMode = mode; pomoTotal = MODES[mode]; pomoLeft = pomoTotal;
        const labels = { focus:'Focus', short:'Short Break', long:'Long Break' };
        if (labelEl) labelEl.textContent = labels[mode];
        setPlayIcon();
        timeEl?.classList.remove('running');
        if (ringEl) {
            ringEl.style.stroke = mode === 'focus' ? 'var(--sky)' : mode === 'short' ? 'var(--green)' : 'var(--amber)';
        }
        pomoRender();
    }

    function setPlayIcon() {
        const i = document.getElementById('pomo-icon');
        if (i) i.outerHTML = `<polygon points="5,3 19,12 5,21" id="pomo-icon"/>`;
    }
    function setPauseIcon() {
        const i = document.getElementById('pomo-icon');
        if (i) i.outerHTML = `<rect x="6" y="4" width="4" height="16" id="pomo-icon"/><rect x="14" y="4" width="4" height="16"/>`;
    }

    toggleBtn?.addEventListener('click', () => {
        pomoRunning = !pomoRunning;
        if (pomoRunning) {
            setPauseIcon();
            timeEl?.classList.add('running');
            pomoTimer = setInterval(() => {
                if (pomoLeft <= 0) {
                    clearInterval(pomoTimer); pomoRunning = false;
                    timeEl?.classList.remove('running');
                    if (pomoMode === 'focus') {
                        pomoSessions++;
                        if (countEl) countEl.textContent = pomoSessions;
                        pomoDots.forEach((d,i) => d.classList.toggle('done', i < pomoSessions % 4));
                    }
                    const next = pomoMode === 'focus' ? 'short' : 'focus';
                    pomoTabs.forEach(t => t.classList.toggle('active', t.dataset.pomo === next));
                    pomoSetMode(next);
                } else { pomoLeft--; pomoRender(); }
            }, 1000);
        } else {
            clearInterval(pomoTimer); setPlayIcon(); timeEl?.classList.remove('running');
        }
    });

    resetBtn?.addEventListener('click', () => {
        clearInterval(pomoTimer); pomoRunning = false;
        pomoLeft = pomoTotal; setPlayIcon(); timeEl?.classList.remove('running'); pomoRender();
    });

    skipBtn?.addEventListener('click', () => {
        clearInterval(pomoTimer); pomoRunning = false;
        const next = pomoMode === 'focus' ? 'short' : 'focus';
        pomoTabs.forEach(t => t.classList.toggle('active', t.dataset.pomo === next));
        pomoSetMode(next);
    });

    pomoTabs.forEach(tab => {
        tab.addEventListener('click', () => {
            pomoTabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            pomoSetMode(tab.dataset.pomo);
        });
    });

    pomoRender();

    // ─────────────────────────────────────────────────────────
    // 17. WELL-BEING CHECK-IN
    // ─────────────────────────────────────────────────────────
    const stressSlider = document.getElementById('stress-slider');
    const stressFill   = document.getElementById('stress-fill');
    const energyBtns   = document.querySelectorAll('.energy-btn');
    const applyBtn     = document.getElementById('apply-checkin');
    const recText      = document.getElementById('ai-rec-text');
    const moodBtns     = document.querySelectorAll('.mood-btn');
    let energy = 'high';

    const recs = {
        '1_high':   'Peak state. Tackle your hardest assignment first. 50-minute focus blocks recommended.',
        '1_medium': 'Good balance. Prioritize your most important task and use 40-minute Pomodoro blocks.',
        '1_low':    'Low energy despite low stress. Start with lighter tasks to build momentum gradually.',
        '2_high':   'Solid state for deep work. Start with your priority assignment and aim for 45-minute blocks.',
        '2_medium': 'Steady baseline. Work through your task list top to bottom with regular breaks.',
        '2_low':    'Energy is low — stick to 25-minute sessions and take your breaks seriously.',
        '3_high':   'Moderate stress but good energy. Focus on one task at a time; avoid multitasking.',
        '3_medium': 'Moderate stress and medium energy. Do your single most important task, then reassess.',
        '3_low':    'Moderate stress and low energy. Handle must-do items only. Rest early tonight.',
        '4_high':   'High stress detected. Break every task into tiny steps. Finish one small thing at a time.',
        '4_medium': 'High stress — move non-urgent tasks to tomorrow and focus only on what must be done today.',
        '4_low':    'High stress and low energy. Please protect your recovery time. Short tasks only.',
        '5_high':   'Burnout risk. Even with good energy, peak stress limits output. Take a genuine break.',
        '5_medium': 'Peak stress. Treat this as a recovery day and handle only the absolute minimum.',
        '5_low':    'Your body is asking for rest. Postpone everything possible and sleep well tonight.',
    };

    function updateRec() {
        if (recText) recText.textContent = recs[`${stressLevel}_${energy}`] || recs['2_high'];
    }

    if (stressSlider) {
        stressSlider.addEventListener('input', () => {
            stressLevel = parseInt(stressSlider.value);
            const pct = ((stressLevel - 1) / 4) * 100;
            if (stressFill) stressFill.style.width = pct + '%';
            updateRec();
        });
        if (stressFill) stressFill.style.width = '25%';
    }

    energyBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            energyBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            energy = btn.dataset.energy;
            updateRec();
        });
    });

    moodBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            moodBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        });
    });

    applyBtn?.addEventListener('click', () => {
        const stressMap = {
            1: 'Feeling calm', 2: 'Feeling good', 3: 'Moderate stress',
            4: 'Feeling stressed', 5: 'High stress'
        };
        if (stressLabel) stressLabel.textContent = stressMap[stressLevel];
        if (stressIndicator) {
            stressIndicator.className = 'stress-indicator' + (stressLevel >= 4 ? ' high' : stressLevel === 3 ? ' moderate' : '');
        }

        if (stressLevel >= 4 && taskList) {
            const order = { low: 0, med: 1, high: 2 };
            Array.from(taskList.querySelectorAll('.live-task-item:not(.completed)'))
                .sort((a, b) => {
                    const pa = tasks.find(t => t.id == a.dataset.id)?.priority || 'low';
                    const pb = tasks.find(t => t.id == b.dataset.id)?.priority || 'low';
                    return order[pa] - order[pb];
                })
                .forEach(r => taskList.appendChild(r));
        }

        updateBanner();

        applyBtn.textContent = 'Schedule updated ✓';
        applyBtn.style.background = 'var(--green)';
        setTimeout(() => {
            applyBtn.textContent = 'Apply to my schedule';
            applyBtn.style.background = '';
            document.querySelector('.app-nav-item[data-tab="tasks"]')?.click();
        }, 1800);
    });

    updateRec();

});