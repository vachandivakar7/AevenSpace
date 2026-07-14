/* AevenSpace — shared subpage interactions (nav, reveal, FAQ accordion) */
document.addEventListener('DOMContentLoaded', () => {
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const nav = document.getElementById('main-nav');
    const pageHero = document.querySelector('.page-hero');
    const wantHeroFade = pageHero && !prefersReduced && window.innerWidth >= 760;

    // Nav scrolled-state + page-header fade, batched into ONE rAF-throttled
    // scroll handler so style writes happen at most once per frame.
    let ticking = false;
    const onFrame = () => {
        const y = window.scrollY;
        if (nav) nav.classList.toggle('scrolled', y > 40);
        if (wantHeroFade) {
            const p = clamp(y / (window.innerHeight * 0.6), 0, 1);
            pageHero.style.opacity = (1 - p).toFixed(3);
            pageHero.style.transform = `translate3d(0, ${p * -36}px, 0)`;
        }
        ticking = false;
    };
    window.addEventListener('scroll', () => {
        if (!ticking) { ticking = true; requestAnimationFrame(onFrame); }
    }, { passive: true });
    onFrame();

    // Mobile menu toggle (burger + drop panel) — same behaviour as landing
    const burger = document.getElementById('nav-burger');
    const mobilePanel = document.getElementById('nav-mobile-panel');
    if (nav && burger && mobilePanel) {
        const closeMenu = () => { nav.classList.remove('menu-open'); burger.setAttribute('aria-expanded', 'false'); };
        burger.addEventListener('click', () => {
            const open = nav.classList.toggle('menu-open');
            burger.setAttribute('aria-expanded', String(open));
        });
        mobilePanel.querySelectorAll('a').forEach(a => a.addEventListener('click', closeMenu));
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
        window.addEventListener('scroll', closeMenu, { passive: true });
    }

    // Scroll reveal
    const revealEls = document.querySelectorAll('.reveal');
    if (revealEls.length) {
        const io = new IntersectionObserver((entries) => {
            entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in-view'); io.unobserve(e.target); } });
        }, { threshold: 0.1, rootMargin: '0px 0px -60px 0px' });
        revealEls.forEach(el => io.observe(el));
    }

    // FAQ accordion (one open at a time)
    const faqItems = document.querySelectorAll('[data-faq]');
    faqItems.forEach(item => {
        const btn = item.querySelector('.faq-q');
        btn.addEventListener('click', () => {
            const open = item.classList.contains('open');
            faqItems.forEach(i => i.classList.remove('open'));
            if (!open) item.classList.add('open');
        });
    });
});
