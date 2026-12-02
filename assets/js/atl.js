/* Menu content lives in media/atl-menu.json; the shared live engine owns the clock. */
(function () {
  'use strict';
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function menuHTML(menu, meal) {
    var groups = meal === 'prasadam' ? [{ category: 'Temple Offerings', items: menu[meal] }] : menu[meal];
    return '<div class="atl-menu"><p class="atl-menu-legend">VG · Vegan</p><div class="atl-menu-grid">' + groups.map(function (group) {
      return '<section class="atl-menu-category"><h4>' + esc(group.category) + '</h4><ul>' + group.items.map(function (item) {
        // Keep only vegan, dairy, nut and ingredient-check labels; omit gluten and vegetarian labels.
        var dietary = (item.dietary || []).filter(function (label) {
          return label === 'VG' || /dairy|nuts?|check ingredients/i.test(label) && !/gluten/i.test(label);
        });
        return '<li class="atl-menu-dish"><h5>' + esc(item.name) + '</h5><p class="atl-menu-description">' + esc(item.description) + '</p>' +
          '<div class="atl-menu-dietary">' + dietary.map(function (label) {
            return '<span' + (label === 'VG' ? ' class="atl-vegan" aria-label="Vegan"' : '') + '>' + esc(label) + '</span>';
          }).join('') + '</div></li>';
      }).join('') + '</ul></section>';
    }).join('') + '</div></div>';
  }
  var menu = null;
  var error = false;
  function renderMeal(meal) {
    if (menu) return menuHTML(menu, meal);
    return '<p class="atl-menu-status">' + (error ? 'The menu could not load. Please reload the page or ask the catering staff.' : 'Loading menu…') + '</p>';
  }
  // Mount immediately: a menu connection failure never prevents the live schedule.
  Live.mountSchedule({
    event: LIVE_SCHEDULE.atl,
    timeline: document.getElementById('live-timeline'),
    banner: document.getElementById('live-banners'),
    jump: document.getElementById('jump-now'),
    expandable: true,
    browseWhileLive: true,
    renderItemExtra: function (item) {
      return item.menu ? '<div data-menu="' + esc(item.menu) + '">' + renderMeal(item.menu) + '</div>' : '';
    }
  });
  function updateMenus() {
    document.querySelectorAll('[data-menu]').forEach(function (el) { el.innerHTML = renderMeal(el.dataset.menu); });
  }
  fetch('/media/atl-menu.json').then(function (res) {
    if (!res.ok) throw new Error('Menu unavailable');
    return res.json();
  }).then(function (data) { menu = data; updateMenus(); }).catch(function () { error = true; updateMenus(); });
})();
