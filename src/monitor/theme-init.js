'use strict';
try { document.documentElement.dataset.theme = localStorage.getItem('bridges.theme') === 'porcelain' ? 'porcelain' : 'midnight'; }
catch { document.documentElement.dataset.theme = 'midnight'; }
document.documentElement.classList.add('theme-switching');
