/* AevenSpace — shared subpage interactions (nav, reveal, FAQ accordion) */
document.addEventListener('DOMContentLoaded', () => {
    // Nav scrolled state
    const nav = document.getElementById('main-nav');
    if (nav) {
        const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 40);
        window.addEventListener('scroll', onScroll, { passive: true });
        onScroll();
    }

    // Scroll reveal
    const revealEls = document.querySelectorAll('.reveal');
    if (revealEls.length) {
        const io = new IntersectionObserver((entries) => {
            entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in-view'); io.unobserve(e.target); } });
        }, { threshold: 0.1, rootMargin: '0px 0px -60px 0px' });
        revealEls.forEach(el => io.observe(el));
    }

    // Page header fades out smoothly as you scroll past it
    const pageHero = document.querySelector('.page-hero');
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (pageHero && !prefersReduced) {
        const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
        const onHero = () => {
            const p = clamp(window.scrollY / (window.innerHeight * 0.6), 0, 1);
            pageHero.style.opacity = (1 - p).toFixed(3);
            pageHero.style.transform = `translateY(${p * -36}px)`;
        };
        window.addEventListener('scroll', onHero, { passive: true });
        onHero();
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
