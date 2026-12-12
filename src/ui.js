// DOM user interface: loading screen, main menu, settings/controls/credits,
// HUD (mode bar, energy, disasters, stats, toasts), spawn menu, pause menu and
// the sandbox panel.
import { MODES, settings, saveSettings, resetSettings } from './config.js';
import { CATALOG } from './spawner.js';

const $ = (id) => document.getElementById(id);
const hex = (c) => '#' + c.toString(16).padStart(6, '0');

export class UI {
  constructor(game) {
    this.game = game;
    this.screen = 'loading'; // loading | menu | game | pause
    this.panelStack = [];
    this.toastRoot = $('toasts');
    this.lastToast = new Map();
    this._statT = 0;
    this._fpsAcc = 0; this._fpsN = 0;
    this.hudVisible = true;
    this.buildModebar();
    this.bindMenus();
    this.bindSettings();
    this.bindSandbox();
    this.buildSpawnMenu();
    document.querySelectorAll('button').forEach((b) => {
      b.addEventListener('mouseenter', () => this.game.audio.play('uiHover'));
      b.addEventListener('click', () => this.game.audio.play('ui'));
    });
  }

  // ------------------------------------------------------------ loading
  setLoading(p, text) {
    $('loadbar').style.width = `${Math.round(p * 100)}%`;
    if (text) $('loadtext').textContent = text;
  }

  hideLoading() {
    const l = $('loading');
    l.classList.add('fade');
    setTimeout(() => l.classList.add('hidden'), 900);
  }

  showError(msg) {
    $('loadtext').innerHTML = `<span style="color:#ff8a80">${msg}</span>`;
    $('loading').classList.remove('fade', 'hidden');
  }

  // ------------------------------------------------------------ screens
  showMenu() {
    this.screen = 'menu';
    this.closeAllPanels();
    $('menu').classList.remove('hidden');
    $('hud').classList.add('hidden');
    $('pause').classList.add('hidden');
    $('resume').classList.add('hidden');
  }

  showGame() {
    this.screen = 'game';
    this.closeAllPanels();
    $('menu').classList.add('hidden');
    $('pause').classList.add('hidden');
    $('hud').classList.remove('hidden');
  }

  showPause() {
    this.screen = 'pause';
    this.closeAllPanels();
    $('pause').classList.remove('hidden');
    $('resume').classList.add('hidden');
  }

  get blocking() {
    return this.screen !== 'game' || this.panelStack.length > 0;
  }

  openPanel(id) {
    const el = $(id);
    if (this.panelStack.includes(id)) return;
    // panels opened from menu/pause hide those screens
    if (this.screen === 'menu') $('menu').classList.add('hidden');
    if (this.screen === 'pause') $('pause').classList.add('hidden');
    for (const p of this.panelStack) $(p).classList.add('hidden');
    this.panelStack.push(id);
    el.classList.remove('hidden');
    if (id === 'panel-settings') this.syncSettings();
    if (id === 'sandbox') this.syncSandbox();
    if (id === 'spawnmenu') this.syncSpawn();
    this.game.onPanelOpen?.();
  }

  closePanel() {
    const id = this.panelStack.pop();
    if (id) $(id).classList.add('hidden');
    const prev = this.panelStack[this.panelStack.length - 1];
    if (prev) $(prev).classList.remove('hidden');
    else if (this.screen === 'menu') $('menu').classList.remove('hidden');
    else if (this.screen === 'pause') $('pause').classList.remove('hidden');
    else this.game.onPanelsClosed?.();
  }

  closeAllPanels() {
    for (const p of this.panelStack) $(p).classList.add('hidden');
    this.panelStack.length = 0;
  }

  bindMenus() {
    document.body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const g = this.game;
      switch (b.dataset.act) {
        case 'play': g.startGame(); break;
        case 'resume': g.resume(); break;
        case 'settings': this.openPanel('panel-settings'); break;
        case 'controls': this.openPanel('panel-controls'); break;
        case 'credits': this.openPanel('panel-credits'); break;
        case 'sandbox': this.screen = 'game'; $('pause').classList.add('hidden'); this.openPanel('sandbox'); break;
        case 'mainmenu': g.toMenu(); break;
        case 'back': this.closePanel(); break;
        case 'resetsettings': resetSettings(); this.syncSettings(); g.applySettings(); break;
        case 'repair': g.repairCity(); break;
        case 'resetcity': g.resetCity(); break;
        case 'lightning': g.weather.strike(g.weapon.aim().point); break;
        case 'closesandbox': this.closePanel(); break;
        case 'closespawn': this.closePanel(); break;
        default: break;
      }
    });
  }

  // ------------------------------------------------------------ settings
  bindSettings() {
    const bindRange = (id, out, key, fmt = (v) => v) => {
      const el = $(id);
      el.addEventListener('input', () => {
        settings[key] = parseFloat(el.value);
        $(out).textContent = fmt(settings[key]);
        saveSettings();
        this.game.applySettings(key);
      });
    };
    bindRange('set-debris', 'o-debris', 'debrisLimit');
    bindRange('set-int', 'o-int', 'intensity', (v) => v.toFixed(2) + 'x');
    bindRange('set-bh', 'o-bh', 'blackHoleDuration', (v) => v + 's');
    bindRange('set-tor', 'o-tor', 'tornadoDuration', (v) => v + 's');
    bindRange('set-fov', 'o-fov', 'fov', (v) => v + '°');
    bindRange('set-sens', 'o-sens', 'sensitivity', (v) => v.toFixed(2));
    bindRange('set-vol', 'o-vol', 'volume', (v) => Math.round(v * 100) + '%');
    bindRange('set-mus', 'o-mus', 'musicVolume', (v) => Math.round(v * 100) + '%');
    bindRange('set-traffic', 'o-traffic', 'trafficDensity', (v) => v.toFixed(1) + 'x');
    const bindSel = (id, key) => $(id).addEventListener('change', () => { settings[key] = $(id).value; saveSettings(); this.game.applySettings(key); });
    bindSel('set-quality', 'quality');
    bindSel('set-dq', 'destructionQuality');
    const bindChk = (id, key) => $(id).addEventListener('change', () => { settings[key] = $(id).checked; saveSettings(); this.game.applySettings(key); });
    bindChk('set-peds', 'pedestrians');
    bindChk('set-invert', 'invertY');
    bindChk('set-fps', 'showFps');
  }

  syncSettings() {
    const s = settings;
    const set = (id, out, v, txt) => { $(id).value = v; if (out) $(out).textContent = txt; };
    set('set-debris', 'o-debris', s.debrisLimit, s.debrisLimit);
    set('set-int', 'o-int', s.intensity, s.intensity.toFixed(2) + 'x');
    set('set-bh', 'o-bh', s.blackHoleDuration, s.blackHoleDuration + 's');
    set('set-tor', 'o-tor', s.tornadoDuration, s.tornadoDuration + 's');
    set('set-fov', 'o-fov', s.fov, s.fov + '°');
    set('set-sens', 'o-sens', s.sensitivity, s.sensitivity.toFixed(2));
    set('set-vol', 'o-vol', s.volume, Math.round(s.volume * 100) + '%');
    set('set-mus', 'o-mus', s.musicVolume, Math.round(s.musicVolume * 100) + '%');
    set('set-traffic', 'o-traffic', s.trafficDensity, s.trafficDensity.toFixed(1) + 'x');
    $('set-quality').value = s.quality;
    $('set-dq').value = s.destructionQuality;
    $('set-peds').checked = s.pedestrians;
    $('set-invert').checked = s.invertY;
    $('set-fps').checked = s.showFps;
  }

  // ------------------------------------------------------------ sandbox
  bindSandbox() {
    const g = this.game;
    $('sb-tod').addEventListener('input', (e) => { g.weather.setTime(parseFloat(e.target.value)); this.syncSandbox(); });
    $('sb-dsp').addEventListener('input', (e) => { g.weather.daySpeed = parseFloat(e.target.value) / 60; this.syncSandbox(); });
    $('sb-sim').addEventListener('input', (e) => { g.timeScale = parseFloat(e.target.value); this.syncSandbox(); });
    $('sb-int').addEventListener('input', (e) => { settings.intensity = parseFloat(e.target.value); saveSettings(); this.syncSandbox(); });
    $('sb-inf').addEventListener('change', (e) => { g.weapon.infinite = e.target.checked; if (e.target.checked) g.weapon.energy = 100; });
    $('sb-cycle').addEventListener('change', (e) => { g.weather.cycle = e.target.checked; });
    $('sb-weather').addEventListener('click', (e) => {
      const b = e.target.closest('[data-w]');
      if (!b) return;
      g.weather.setWeather(b.dataset.w);
      this.toast('WEATHER: ' + b.dataset.w.toUpperCase());
      this.syncSandbox();
    });
  }

  syncSandbox() {
    const g = this.game;
    const t = g.weather.time;
    $('sb-tod').value = t;
    $('o-tod').textContent = this.clock(t);
    $('sb-dsp').value = g.weather.daySpeed * 60;
    $('o-dsp').textContent = (g.weather.daySpeed * 60).toFixed(1) + ' h/min';
    $('sb-sim').value = g.timeScale;
    $('o-sim').textContent = g.timeScale.toFixed(2) + 'x';
    $('sb-int').value = settings.intensity;
    $('o-sbint').textContent = settings.intensity.toFixed(2) + 'x';
    $('sb-inf').checked = g.weapon.infinite;
    $('sb-cycle').checked = g.weather.cycle;
    for (const b of $('sb-weather').querySelectorAll('button')) b.classList.toggle('on', b.dataset.w === g.weather.type);
    this.renderStats($('sb-stats'), true);
  }

  clock(t) {
    const h = Math.floor(t), m = Math.floor((t - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  renderStats(el, full) {
    const s = this.game.stats;
    const rows = [
      ['City destroyed', this.game.buildings.cityDestroyedPct().toFixed(1) + '%'],
      ['Buildings destroyed', s.buildingsDestroyed],
      ['Vehicles destroyed', s.vehiclesDestroyed],
      ['Objects spawned', s.objectsSpawned],
      ['Disasters activated', s.disastersActivated],
    ];
    if (full) rows.push(['Blocks shattered', s.cellsDestroyed], ['Consumed by singularities', s.consumed], ['Active debris', this.game.debris.active]);
    el.innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  }

  // ------------------------------------------------------------ spawn menu
  buildSpawnMenu() {
    const root = $('spawn-cats');
    this.spawnButtons = [];
    for (const cat of CATALOG) {
      const h = document.createElement('h3');
      h.textContent = cat.cat.toUpperCase();
      root.appendChild(h);
      const box = document.createElement('div');
      box.className = 'items';
      for (const it of cat.items) {
        const b = document.createElement('button');
        b.textContent = it.label;
        b.addEventListener('click', () => {
          this.game.spawner.select(it);
          if (this.game.weapon.current.id !== 'spawner') this.game.weapon.setMode(3);
          this.syncSpawn();
          this.closePanel();
        });
        box.appendChild(b);
        this.spawnButtons.push([b, it]);
      }
      root.appendChild(box);
    }
  }

  syncSpawn() {
    for (const [b, it] of this.spawnButtons) b.classList.toggle('sel', it === this.game.spawner.selected);
  }

  // ------------------------------------------------------------ HUD
  buildModebar() {
    const bar = $('modebar');
    this.modeEls = MODES.map((m, i) => {
      const d = document.createElement('div');
      d.innerHTML = `<small>${i + 1}</small>${m.name}`;
      bar.appendChild(d);
      return d;
    });
  }

  onModeChange(mode) {
    const idx = MODES.indexOf(mode);
    const col = hex(mode.color);
    document.documentElement.style.setProperty('--accent', col);
    this.modeEls.forEach((el, i) => el.classList.toggle('on', i === idx));
    $('hud-mode').textContent = mode.name;
    $('hud-desc').textContent = mode.desc;
    this.updateParams();
  }

  updateParams() {
    const w = this.game.weapon;
    if (!w) return;
    const m = w.current;
    const parts = [`<span>POWER ${w.power.toFixed(1)}x <small>Z/X</small></span>`];
    if (m.id in w.duration) parts.push(`<span>DURATION ${w.duration[m.id]}s <small>[ / ]</small></span>`);
    if (m.cost) parts.push(`<span>COST ${m.cost}${m.id === 'disintegrator' ? '/s' : ''}</span>`);
    if (m.id === 'spawner') parts.push(`<span>${this.game.spawner.selected.label.toUpperCase()} <small>TAB</small></span>`);
    const html = parts.join('');
    if (html !== this._paramsHtml) { $('hud-params').innerHTML = html; this._paramsHtml = html; }
  }

  toast(text) {
    const now = performance.now();
    if (now - (this.lastToast.get(text) || 0) < 1500) return;
    this.lastToast.set(text, now);
    const d = document.createElement('div');
    d.textContent = text;
    this.toastRoot.appendChild(d);
    while (this.toastRoot.children.length > 4) this.toastRoot.firstChild.remove();
    setTimeout(() => d.remove(), 2600);
  }

  hint(text) {
    if (text !== this._hint) { $('hint').textContent = text; this._hint = text; }
  }

  toggleHud() {
    this.hudVisible = !this.hudVisible;
    $('hud').classList.toggle('nohud', !this.hudVisible);
  }

  setResumeVisible(v) { $('resume').classList.toggle('hidden', !v); }

  update(dt) {
    if (this.screen !== 'game') return;
    const g = this.game, w = g.weapon;
    $('energy-fill').style.width = `${w.energy}%`;
    $('energy-num').textContent = w.infinite ? '∞' : Math.round(w.energy);
    const ch = $('crosshair');
    const spread = 1 + w.recoil * 0.8 + (w.cooldown > 0 ? 0.15 : 0);
    if (spread !== this._spread) { for (const i of ch.children) if (i.tagName === 'I') i.style.transform = `scale(${spread})`; this._spread = spread; }
    this.updateParams();
    this._statT -= dt;
    if (this._statT <= 0) {
      this._statT = 0.4;
      const s = g.stats;
      $('st-pct').textContent = g.buildings.cityDestroyedPct().toFixed(1) + '%';
      $('st-bld').textContent = s.buildingsDestroyed;
      $('st-veh').textContent = s.vehiclesDestroyed;
      $('st-spw').textContent = s.objectsSpawned;
      $('st-dis').textContent = s.disastersActivated;
      const html = g.disasters.filter((d) => d.alive).slice(0, 6)
        .map((d) => `<div><span>${d.name}</span><b>${d.timeLeft > 60 ? '' : Math.ceil(d.timeLeft) + 's'}</b></div>`).join('');
      if (html !== this._disHtml) { $('disasters').innerHTML = html; this._disHtml = html; }
      const tb = `${this.clock(g.weather.time)} · ${g.weather.type.toUpperCase()}${g.timeScale < 0.99 ? ' · SLOW-MO ' + g.timeScale.toFixed(2) + 'x' : ''}${g.player.fly ? ' · FLIGHT' : ''}`;
      if (tb !== this._tb) { $('timebadge').textContent = tb; this._tb = tb; }
      if (this.panelStack.includes('sandbox')) this.renderStats($('sb-stats'), true);
    }
    this._fpsAcc += dt; this._fpsN++;
    if (this._fpsAcc > 0.5) {
      $('fps').textContent = settings.showFps ? `${Math.round(this._fpsN / this._fpsAcc)} FPS · ${g.renderer.renderer.info.render.calls} draws` : '';
      this._fpsAcc = 0; this._fpsN = 0;
    }
  }
}
