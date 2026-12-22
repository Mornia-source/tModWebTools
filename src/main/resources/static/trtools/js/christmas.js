// 圣诞节飘雪。由 page-boot.js（及 /fx/ 教程页）在强制圣诞主题期间加载。
// 独立的置顶 canvas，不拦截鼠标，不参与工具的图片导出；系统开启“减少动态效果”时不飘雪。
// 文件名需排在 page-boot.js 之前，构建期指纹才能改写到 page-boot.js 里的引用。
(function () {
  "use strict";
  if (window.__twtSnow) return;
  window.__twtSnow = true;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  function start() {
    var canvas = document.createElement("canvas");
    var ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:9000";
    document.body.appendChild(canvas);

    var w = 0, h = 0, flakes = [], last = 0;

    function make(y) {
      var r = 1 + Math.random() * 2.4;
      return { x: Math.random() * w, y: y, r: r, v: 14 + r * 9, phase: Math.random() * 6.28, sway: 6 + Math.random() * 14 };
    }

    function resize() {
      var dpr = window.devicePixelRatio || 1;
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var want = Math.min(60, Math.round(w / 24));
      while (flakes.length < want) flakes.push(make(Math.random() * h));
      flakes.length = want;
    }

    function frame(now) {
      var dt = Math.min(0.05, (now - (last || now)) / 1000);
      last = now;
      ctx.clearRect(0, 0, w, h);
      // 白芯 + 淡蓝边：深色侧边栏和浅色页面上都看得见，又不抢眼
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.strokeStyle = "rgba(110,160,195,0.55)";
      ctx.lineWidth = 0.8;
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        f.y += f.v * dt;
        f.phase += dt;
        if (f.y > h + 4) f = flakes[i] = make(-4);
        ctx.beginPath();
        ctx.arc(f.x + Math.sin(f.phase) * f.sway, f.y, f.r, 0, 6.283);
        ctx.fill();
        ctx.stroke();
      }
      requestAnimationFrame(frame);
    }

    window.addEventListener("resize", resize);
    resize();
    requestAnimationFrame(frame);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
