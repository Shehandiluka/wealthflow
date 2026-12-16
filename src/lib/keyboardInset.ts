// Keeps bottom sheets sitting right on top of the iPhone keyboard.
// iOS doesn't shrink the page when the keyboard opens; it slides the visible
// area instead. We publish two CSS variables from the visual viewport:
//   --kb   how much of the bottom the keyboard covers
//   --vvh  the height that is actually visible
export function initKeyboardInset() {
  const vv = typeof window !== "undefined" ? window.visualViewport : null;
  if (!vv) return;
  const root = document.documentElement;
  let raf = 0;
  const update = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      root.style.setProperty("--kb", `${kb}px`);
      root.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
      // iOS may pan the page up to show a focused field; a sheet doesn't need that.
      if (kb > 0 && document.querySelector("[data-vaul-drawer]") && window.scrollY !== 0) window.scrollTo(0, 0);
    });
  };
  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
  update();
}
