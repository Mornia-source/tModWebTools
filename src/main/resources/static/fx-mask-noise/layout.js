// 文档式版面的行为（对齐 WPS 文档）：可折叠的目录树（▾ / ▸）、« 收起 / 展开目录、滚动高亮并自动展开当前位置、
// 底部状态栏（字数 + 缩放）、回到顶部；手机上目录是抽屉。
(function () {
	'use strict';
	var paper = document.querySelector('.paper');
	var list = document.getElementById('outlineList');
	var shell = document.querySelector('.shell');
	if (!paper || !list) return;
	var isMobile = function () { return window.matchMedia('(max-width: 900px)').matches; };

	// ───────── 目录树 ─────────
	var items = [], n = 0, curPart = null, curH2 = null;
	paper.querySelectorAll('.part, h2, h3').forEach(function (h) {
		var cl = h.cloneNode(true);
		cl.querySelectorAll('small').forEach(function (x) { x.remove(); });
		var text = cl.textContent.replace(/\s+/g, ' ').trim();
		if (!text) return;
		if (!h.id) h.id = 'h' + (++n);
		var lv = h.classList.contains('part') ? 0 : h.tagName === 'H2' ? 1 : 2;
		var it = { h: h, lv: lv, kids: [], collapsed: false, parent: null };
		if (lv === 0) { curPart = it; curH2 = null; }
		else if (lv === 1) { it.parent = curPart; if (curPart) curPart.kids.push(it); curH2 = it; }
		else { it.parent = curH2 || curPart; if (it.parent) it.parent.kids.push(it); }
		var row = document.createElement('div');
		row.className = 'orow lv' + lv;
		var caret = document.createElement('span');
		caret.className = 'caret';
		var a = document.createElement('a');
		a.href = '#' + h.id; a.textContent = text;
		a.addEventListener('click', function (e) {
			e.preventDefault();
			h.scrollIntoView({ behavior: 'smooth', block: 'start' });
			history.replaceState(null, '', '#' + h.id);
			if (isMobile()) shell.classList.remove('open');
		});
		row.appendChild(caret); row.appendChild(a);
		list.appendChild(row);
		it.row = row; it.caret = caret; it.a = a;
		items.push(it);
	});
	items.forEach(function (it) {
		if (it.kids.length) {
			it.caret.textContent = '▾';
			it.caret.addEventListener('click', function () { it.collapsed = !it.collapsed; render(); });
			if (it.lv === 1) it.collapsed = true;   // 小节默认收起，章默认展开
		}
	});
	function visible(it) {
		for (var p = it.parent; p; p = p.parent) if (p.collapsed) return false;
		return true;
	}
	function render() {
		items.forEach(function (it) {
			it.row.classList.toggle('hide', !visible(it));
			if (it.kids.length) it.caret.textContent = it.collapsed ? '▸' : '▾';
		});
	}
	render();

	// 滚动高亮：当前所在的最近一个标题；并自动展开它的祖先
	var ticking = false, last = null;
	function spy() {
		ticking = false;
		var cur = null;
		for (var i = 0; i < items.length; i++) {
			if (items[i].h.getBoundingClientRect().top < 90) cur = items[i]; else break;
		}
		if (cur === last) return;
		last = cur;
		items.forEach(function (it) { it.row.classList.toggle('on', it === cur); });
		if (cur) {
			for (var p = cur.parent; p; p = p.parent) p.collapsed = false;
			render();
			var r = cur.row.getBoundingClientRect(), box = list.parentElement.getBoundingClientRect();
			if (r.top < box.top + 40 || r.bottom > box.bottom - 10) cur.row.scrollIntoView({ block: 'center' });
		}
	}
	window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(spy); } }, { passive: true });
	spy();

	// ───────── 收起 / 展开目录 ─────────
	function toggleOutline() {
		if (isMobile()) shell.classList.toggle('open'); else shell.classList.toggle('nooutline');
	}
	var mb = document.getElementById('menuBtn'); if (mb) mb.addEventListener('click', toggleOutline);
	var oc = document.getElementById('outClose'); if (oc) oc.addEventListener('click', function () { if (isMobile()) shell.classList.remove('open'); else shell.classList.add('nooutline'); });
	var oo = document.getElementById('outOpen'); if (oo) oo.addEventListener('click', function () { shell.classList.remove('nooutline'); });
	var sc = document.getElementById('scrim'); if (sc) sc.addEventListener('click', function () { shell.classList.remove('open'); });

	// ───────── 状态栏：字数 + 缩放 ─────────
	var cc = document.getElementById('charCount');
	if (cc) cc.textContent = paper.innerText.replace(/\s/g, '').length + ' 字';
	var z = 1, zv = document.getElementById('zv');
	function setZoom(v) {
		z = Math.max(0.8, Math.min(1.4, v));
		paper.style.setProperty('--z', z);
		if (zv) zv.textContent = Math.round(z * 100) + '%';
		try { localStorage.setItem('fxdoc-zoom', String(z)); } catch (e) { /* 没有存储也能用 */ }
	}
	try { var sv = parseFloat(localStorage.getItem('fxdoc-zoom')); if (sv) setZoom(sv); } catch (e) { /* 忽略 */ }
	var zm = document.getElementById('zm'), zp = document.getElementById('zp');
	if (zm) zm.addEventListener('click', function () { setZoom(z - 0.1); });
	if (zp) zp.addEventListener('click', function () { setZoom(z + 0.1); });
	if (zv) zv.addEventListener('click', function () { setZoom(1); });
	var fs = document.getElementById('fsBtn');
	if (fs) fs.addEventListener('click', function () {
		if (document.fullscreenElement) document.exitFullscreen(); else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
	});

	// ───────── 回到顶部 ─────────
	var top = document.getElementById('toTop');
	if (top) {
		top.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
		window.addEventListener('scroll', function () { top.classList.toggle('show', window.scrollY > 900); }, { passive: true });
	}
})();
