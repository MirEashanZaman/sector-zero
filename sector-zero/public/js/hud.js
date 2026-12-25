export class HUDController {
  constructor() {
    this.el = {
      lobby: document.getElementById('screen-lobby'),
      pause: document.getElementById('screen-pause'),
      matchEnd: document.getElementById('screen-match-end'),
      leaderboardScreen: document.getElementById('screen-leaderboard'),
      respawnBanner: document.getElementById('respawn-banner'),
      respawnTitle: document.getElementById('respawn-title'),
      respawnDetail: document.getElementById('respawn-detail'),
      spectateControls: document.getElementById('spectate-controls'),
      btnSpecPrev: document.getElementById('btn-spec-prev'),
      btnSkipKillcam: document.getElementById('btn-skip-killcam'),
      btnSpecNext: document.getElementById('btn-spec-next'),
      mapVoteOptions: document.getElementById('map-vote-options'),
      matchEndCountdown: document.getElementById('match-end-countdown'),
      hud: document.getElementById('hud'),
      hpVal: document.getElementById('hp-val'),
      hpBar: document.getElementById('hp-bar'),
      shieldVal: document.getElementById('shield-val'),
      shieldBar: document.getElementById('shield-bar'),
      dashBar: document.getElementById('dash-bar'),
      dashLabel: document.getElementById('dash-label'),
      ammoCur: document.getElementById('ammo-cur'),
      ammoMax: document.getElementById('ammo-max'),
      ammoPickupPrompt: document.getElementById('ammo-pickup-prompt'),
      weaponName: document.getElementById('weapon-name'),
      weaponSlots: document.querySelectorAll('.weapon-slot'),
      reloadWrap: document.getElementById('reload-wrap'),
      reloadBar: document.getElementById('reload-bar'),
      crosshair: document.getElementById('crosshair'),
      hitmarker: document.getElementById('hitmarker'),
      damageFlash: document.getElementById('damage-flash'),
      lowHpVignette: document.getElementById('low-hp-vignette'),
      damageDirWrap: document.getElementById('damage-dir-wrap'),
      damageDirArc: document.getElementById('damage-dir-arc'),
      sniperScope: document.getElementById('sniper-scope'),
      killfeed: document.getElementById('killfeed'),
      timer: document.getElementById('match-timer'),
      operatorBadge: document.getElementById('operator-badge'),
      scoreSelf: document.getElementById('score-self'),
      teamScoreBadge: document.getElementById('team-score-badge'),
      stanceBadge: document.getElementById('stance-badge'),
      equipFrag: document.getElementById('equip-frag'),
      equipSmoke: document.getElementById('equip-smoke'),
      equipFlash: document.getElementById('equip-flash'),
      flashOverlay: document.getElementById('flashbang-overlay'),
      minimapCanvas: document.getElementById('minimap-canvas'),
      modeSelect: document.getElementById('game-mode'),
      loadoutPrimary: document.getElementById('loadout-primary'),
      loadoutSecondary: document.getElementById('loadout-secondary'),
      bombBanner: document.getElementById('bomb-banner'),
      bombBannerText: document.getElementById('bomb-banner-text'),
      bombProgressWrap: document.getElementById('bomb-progress-wrap'),
      bombProgressBar: document.getElementById('bomb-progress-bar'),
      attOptic: document.getElementById('att-optic'),
      attMuzzle: document.getElementById('att-muzzle'),
      attUnderbarrel: document.getElementById('att-underbarrel'),
      attMag: document.getElementById('att-mag'),
      ping: document.getElementById('ping-badge'),
      connStatus: document.getElementById('conn-status'),
      camMode: document.getElementById('cam-mode-badge'),
      scoreboard: document.getElementById('scoreboard-overlay'),
      scoreboardBody: document.getElementById('scoreboard-body'),
      matchWinner: document.getElementById('match-winner'),
      matchEndBody: document.getElementById('match-end-body'),

      nameInput: document.getElementById('player-name'),
      profileStatsBar: document.getElementById('profile-stats-bar'),
      roomCodeInput: document.getElementById('room-code-input'),
      btnNewRoom: document.getElementById('btn-new-room'),
      btnCopyInvite: document.getElementById('btn-copy-invite'),
      characterGrid: document.getElementById('character-grid'),
      botSlider: document.getElementById('bot-count'),
      botCountVal: document.getElementById('bot-count-val'),
      btnPlay: document.getElementById('btn-play'),
      btnResume: document.getElementById('btn-resume'),
      btnRestartPause: document.getElementById('btn-restart-pause'),
      btnLobbyPause: document.getElementById('btn-lobby-pause'),
      btnRestartEnd: document.getElementById('btn-restart-end'),
      btnLobbyEnd: document.getElementById('btn-lobby-end'),
      sensSlider: document.getElementById('opt-sens'),
      sensVal: document.getElementById('opt-sens-val'),
      fovSlider: document.getElementById('opt-fov'),
      fovVal: document.getElementById('opt-fov-val'),
      shakeSlider: document.getElementById('opt-shake'),
      shakeVal: document.getElementById('opt-shake-val'),
      volSlider: document.getElementById('opt-vol'),
      volVal: document.getElementById('opt-vol-val'),
      musicSlider: document.getElementById('opt-music'),
      musicVal: document.getElementById('opt-music-val'),
      btnTestSound: document.getElementById('btn-test-sound'),
      btnCustomizeHud: document.getElementById('btn-customize-hud'),
      btnHudPause: document.getElementById('btn-hud-pause'),
      reduceFlashCheck: document.getElementById('opt-reduce-flash'),
      bloomCheck: document.getElementById('opt-bloom'),
      shadowsCheck: document.getElementById('opt-shadows'),
      aoCheck: document.getElementById('opt-ao'),
      resScaleSlider: document.getElementById('opt-res-scale'),
      resScaleVal: document.getElementById('opt-res-scale-val'),
      qualitySelect: document.getElementById('opt-quality'),
      regionSelect: document.getElementById('region-select'),
      mapSelect: document.getElementById('map-select'),
      botDifficultySelect: document.getElementById('bot-difficulty'),
      pauseBotSlider: document.getElementById('pause-bot-count'),
      pauseBotVal: document.getElementById('pause-bot-val'),
      pauseBotDifficultySelect: document.getElementById('pause-bot-difficulty'),
      colorblindSelect: document.getElementById('opt-colorblind'),
      langSelect: document.getElementById('opt-lang'),
      subtitlesCheck: document.getElementById('opt-subtitles'),
      uavPill: document.getElementById('uav-pill'),
      supplyPill: document.getElementById('supply-pill'),
      skinSelect: document.getElementById('skin-select'),
      camoSelect: document.getElementById('camo-select'),
      tutorialBanner: document.getElementById('tutorial-banner'),
      tutorialText: document.getElementById('tutorial-text'),
      btnSkipTutorial: document.getElementById('btn-skip-tutorial'),
      btnReplayTutorial: document.getElementById('btn-replay-tutorial'),
      btnOpenLeaderboard: document.getElementById('btn-open-leaderboard'),
      btnCloseLeaderboard: document.getElementById('btn-close-leaderboard'),
      weeklyChallengesList: document.getElementById('weekly-challenges-list'),
      leaderboardBody: document.getElementById('leaderboard-body'),
      subtitleBar: document.getElementById('subtitle-bar'),
    };

    this.scoreboardVisible = false;
    this.latestScoreboardPlayers = null;
    this.latestScoreboardSelfId = null;
    this.lastScoreboardRenderAt = -Infinity;
    this.scoreboardRefreshMs = 500;

    this._last = {
      hp: -1,
      shield: -1,
      ammo: -1,
      maxAmmo: -1,
      reserve: -1,
      weapon: '',
      timeLeft: -1,
      kills: -1,
      deaths: -1,
      ping: -1,
      dashReady: null,
      dashPct: -1,
      spread: -1,
      ads: null,
    };

    this._hitTimer = null;
    this._flashTimer = null;
    this.screenStack = ['lobby'];
    this._applyScreenStack();
  }

  pushScreen(name) {
    if (this.screenStack[this.screenStack.length - 1] !== name) {
      this.screenStack.push(name);
      this._applyScreenStack();
    }
  }

  popScreen() {
    if (this.screenStack.length > 1) {
      this.screenStack.pop();
      this._applyScreenStack();
    }
  }

  setScreen(name) {
    this.screenStack = [name];
    this._applyScreenStack();
  }

  currentScreen() {
    return this.screenStack[this.screenStack.length - 1];
  }

  _applyScreenStack() {
    const top = this.currentScreen();
    this.el.lobby.classList.toggle('hidden', top !== 'lobby');
    this.el.pause.classList.toggle('hidden', top !== 'pause');
    this.el.matchEnd.classList.toggle('hidden', top !== 'match_end');
    this.el.leaderboardScreen?.classList.toggle('hidden', top !== 'leaderboard');
    this.el.hud.classList.toggle('hidden', top === 'lobby' || top === 'leaderboard');

    if (top === 'lobby') this.el.btnPlay?.focus();
    else if (top === 'pause') this.el.btnResume?.focus();
    else if (top === 'match_end') this.el.btnRestartEnd?.focus();
    else if (top === 'leaderboard') this.el.btnCloseLeaderboard?.focus();
  }

  renderCharacterCards(characters, selectedId, onSelect) {
    if (!this.el.characterGrid) return;
    this.el.characterGrid.innerHTML = characters
      .map(
        (c) => `
      <button type="button" class="char-card ${c.id === selectedId ? 'selected' : ''}" data-char="${c.id}" style="--char-color:${c.color}">
        <div class="char-card-head">
          <span>${c.name}</span>
          <span class="char-role">${c.role}</span>
        </div>
        <div class="char-stats">${c.maxHp} HP • ${c.maxShield} SHD • ${c.moveSpeed} m/s</div>
        <div class="char-perk">${c.perk}</div>
      </button>`
      )
      .join('');
    this.el.characterGrid.querySelectorAll('.char-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.char;
        this.el.characterGrid.querySelectorAll('.char-card').forEach((b) => {
          b.classList.toggle('selected', b.dataset.char === id);
        });
        onSelect(id);
      });
    });
  }

  setOperator(char, callsign = '') {
    if (!this.el.operatorBadge || !char) return;
    const cleanName = typeof callsign === 'string' ? callsign.trim() : '';
    this.el.operatorBadge.textContent = cleanName ? `${cleanName} • ${char.name}` : char.name;
    this.el.operatorBadge.style.borderColor = char.color;
    this.el.operatorBadge.style.color = char.color;
  }

  setHealth(hp, shield, maxHp = 100, maxShield = 50) {
    if (hp !== this._last.hp || maxHp !== this._last.maxHp) {
      this._last.hp = hp;
      this._last.maxHp = maxHp;
      this.el.hpVal.textContent = String(Math.max(0, Math.round(hp)));
      this.el.hpBar.style.width = `${Math.max(0, Math.min(100, (hp / Math.max(1, maxHp)) * 100))}%`;
      this.el.hpBar.classList.toggle('critical', hp > 0 && hp <= Math.round(maxHp * 0.3));
      if (this.el.lowHpVignette) {
        const low = hp > 0 && hp <= 35 ? ((35 - hp) / 35) * 0.85 : 0;
        this.el.lowHpVignette.style.opacity = low.toFixed(2);
      }
    }
    if (shield !== this._last.shield || maxShield !== this._last.maxShield) {
      this._last.shield = shield;
      this._last.maxShield = maxShield;
      this.el.shieldVal.textContent = String(Math.max(0, Math.round(shield)));
      this.el.shieldBar.style.width = `${Math.max(0, Math.min(100, (shield / Math.max(1, maxShield)) * 100))}%`;
    }
  }

  setWeapon(weapon, ammo, reserve = null) {
    if (weapon.id !== this._last.weapon) {
      this._last.weapon = weapon.id;
      this.el.weaponName.textContent = weapon.name;
      this.el.weaponSlots.forEach((slot) => {
        slot.classList.toggle('active', slot.dataset.weapon === weapon.id);
      });
    }
    const safeAmmo = Math.max(0, Math.floor(Number(ammo) || 0));
    const hasReserve = reserve !== null && reserve !== undefined && Number.isFinite(Number(reserve));
    const safeReserve = hasReserve ? Math.max(0, Math.floor(Number(reserve))) : weapon.magSize;
    if (safeAmmo !== this._last.ammo || weapon.magSize !== this._last.maxAmmo || safeReserve !== this._last.reserve) {
      this._last.ammo = safeAmmo;
      this._last.maxAmmo = weapon.magSize;
      this._last.reserve = safeReserve;
      this.el.ammoCur.textContent = String(safeAmmo);
      this.el.ammoMax.textContent = `/ ${safeReserve}`;
      this.el.ammoCur.classList.toggle('low', safeAmmo <= Math.ceil(weapon.magSize * 0.25));
    }
  }

  setReload(active, progress = 0) {
    const isActive = Boolean(active);
    const pct = isActive ? Math.round(Math.max(0, Math.min(1, progress)) * 100) : 0;
    if (isActive !== this._last.reloadActive) {
      this._last.reloadActive = isActive;
      this.el.reloadWrap.classList.toggle('hidden', !isActive);
    }
    if (isActive && pct !== this._last.reloadPct) {
      this._last.reloadPct = pct;
      this.el.reloadBar.style.width = `${pct}%`;
    }
  }

  setAmmoPickupPrompt(visible, text = '', isFull = false) {
    const el = this.el.ammoPickupPrompt;
    if (!el) return;
    const vis = Boolean(visible);
    if (vis !== this._last.ammoPromptVis) {
      this._last.ammoPromptVis = vis;
      el.classList.toggle('hidden', !vis);
    }
    if (vis) {
      const fullFlag = Boolean(isFull);
      if (fullFlag !== this._last.ammoPromptFull) {
        this._last.ammoPromptFull = fullFlag;
        el.classList.toggle('full', fullFlag);
      }
      if (text !== this._last.ammoPromptText) {
        this._last.ammoPromptText = text;
        el.textContent = text;
      }
    }
  }

  setDash(chargeRatio) {
    const pct = Math.round(Math.max(0, Math.min(1, chargeRatio)) * 100);
    if (pct === this._last.dashPct) return;
    this._last.dashPct = pct;
    this.el.dashBar.style.width = `${pct}%`;
    const ready = pct >= 100;
    if (ready !== this._last.dashReady) {
      this._last.dashReady = ready;
      this.el.dashLabel.textContent = ready ? 'DASH READY [SHIFT]' : 'RECHARGING...';
    }
  }

  setCrosshairSpread(px, isAds) {
    const spread = Math.round(px * 2) / 2;
    const ads = !!isAds;
    if (spread === this._last.spread && ads === this._last.ads) return;
    this._last.spread = spread;
    this._last.ads = ads;
    this.el.crosshair.style.setProperty('--spread', `${spread.toFixed(1)}px`);
    this.el.crosshair.classList.toggle('ads', ads);
  }

  flashHitmarker(headshot, killed) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!killed && !headshot && this._lastHitFlashAt && now - this._lastHitFlashAt < 35) return;
    this._lastHitFlashAt = now;
    const hm = this.el.hitmarker;
    hm.classList.remove('show', 'crit', 'kill');
    void hm.offsetWidth;
    hm.classList.add('show');
    if (headshot) hm.classList.add('crit');
    if (killed) hm.classList.add('kill');
    clearTimeout(this._hitTimer);
    this._hitTimer = setTimeout(() => hm.classList.remove('show'), killed ? 220 : 130);
  }

  setScopeActive(active) {
    this.el.sniperScope?.classList.toggle('hidden', !active);
    this.el.crosshair?.classList.toggle('hidden', !!active);
  }

  flashDamage(reduceFlashing = false, angleRad = null) {
    const df = this.el.damageFlash;
    df.style.opacity = reduceFlashing ? '0.2' : '0.45';
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => {
      df.style.opacity = '0';
    }, 180);

    if (angleRad !== null && this.el.damageDirWrap && this.el.damageDirArc) {
      this.el.damageDirWrap.style.transform = `translate(-50%, -50%) rotate(${angleRad.toFixed(3)}rad)`;
      this.el.damageDirArc.style.opacity = '1';
      clearTimeout(this._dirTimer);
      this._dirTimer = setTimeout(() => {
        this.el.damageDirArc.style.opacity = '0';
      }, 650);
    }
  }

  setRespawning(isDead, title = 'ELIMINATED', detail = 'Respawning in 3 seconds...', mode = 'default') {
    this.el.respawnBanner.classList.toggle('hidden', !isDead);
    if (!isDead) return;
    if (this.el.respawnTitle) this.el.respawnTitle.textContent = title;
    if (this.el.respawnDetail) this.el.respawnDetail.textContent = detail;
    if (this.el.spectateControls) {
      this.el.spectateControls.classList.toggle('hidden', mode === 'default');
    }
    if (this.el.btnSkipKillcam) {
      this.el.btnSkipKillcam.classList.toggle('hidden', mode !== 'killcam');
    }
    if (this.el.btnSpecPrev) this.el.btnSpecPrev.classList.toggle('hidden', mode !== 'spectate');
    if (this.el.btnSpecNext) this.el.btnSpecNext.classList.toggle('hidden', mode !== 'spectate');
  }

  setTimer(seconds) {
    if (seconds === this._last.timeLeft) return;
    this._last.timeLeft = seconds;
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    this.el.timer.textContent = `${m}:${String(s).padStart(2, '0')}`;
  }

  setSelfScore(kills, deaths, maxKills = 15) {
    if (kills === this._last.kills && deaths === this._last.deaths) return;
    this._last.kills = kills;
    this._last.deaths = deaths;
    this.el.scoreSelf.textContent = `KILLS ${kills}/${maxKills}  •  DEATHS ${deaths}`;
  }

  setPing(ms) {
    const rounded = Math.round(ms);
    if (rounded === this._last.ping) return;
    this._last.ping = rounded;
    this.el.ping.textContent = `${rounded} ms`;
  }

  setConnectionStatus(state, detail = '') {
    if (this.el.connStatus) {
      if (state === 'online') {
        this.el.connStatus.textContent = detail || 'SERVER ONLINE • READY TO DEPLOY';
        this.el.connStatus.style.color = '#a8d5a2';
      } else if (state === 'reconnecting') {
        this.el.connStatus.textContent = detail || 'CONNECTION LOST — RECONNECTING...';
        this.el.connStatus.style.color = '#e0b86c';
      } else {
        this.el.connStatus.textContent = detail || 'CONNECTING TO SERVER (cold starts may take ~20s)...';
        this.el.connStatus.style.color = '#c7ccd4';
      }
    }
    if (this.el.ping && state === 'reconnecting') {
      this._last.ping = -1;
      this.el.ping.textContent = 'RECONNECTING...';
    }
  }

  setCameraMode(isThirdPerson) {
    this.el.camMode.textContent = isThirdPerson ? 'CAM: 3RD PERSON [V]' : 'CAM: 1ST PERSON [V]';
  }

  updateTeamScore(mode, teamScores) {
    if (!this.el.teamScoreBadge) return;
    if (mode === 'tdm' || mode === 'domination' || mode === 'snd') {
      const target = mode === 'tdm' ? 30 : mode === 'snd' ? 4 : 100;
      this.el.teamScoreBadge.classList.remove('hidden');
      this.el.teamScoreBadge.textContent = `ALPHA ${teamScores?.alpha ?? 0} — ${teamScores?.bravo ?? 0} BRAVO (${target})`;
    } else {
      this.el.teamScoreBadge.classList.add('hidden');
    }
  }

  updateBombHud(text, progress = 0) {
    if (!this.el.bombBanner) return;
    if (!text) {
      this.el.bombBanner.classList.add('hidden');
      return;
    }
    this.el.bombBanner.classList.remove('hidden');
    if (this.el.bombBannerText) this.el.bombBannerText.textContent = text;
    if (this.el.bombProgressWrap && this.el.bombProgressBar) {
      this.el.bombProgressWrap.classList.toggle('hidden', progress <= 0);
      this.el.bombProgressBar.style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
    }
  }

  updateProfileStats(profile) {
    if (!this.el.profileStatsBar || !profile) return;
    this.el.profileStatsBar.textContent =
      `RANK ${profile.level} ${profile.rankTitle} • ${profile.xp} XP • K/D ${Number(profile.kd || 0).toFixed(2)}`;
  }

  updateWeaponUnlocks(level, unlockMap) {
    const lvl = Number(level || 1);
    const applySelect = (sel) => {
      if (!sel) return;
      for (const opt of sel.options) {
        const req = unlockMap[opt.value] || 1;
        if (!opt.dataset.baseLabel) opt.dataset.baseLabel = opt.textContent;
        const unlocked = lvl >= req;
        opt.textContent = unlocked ? opt.dataset.baseLabel : `${opt.dataset.baseLabel} (LVL ${req})`;
      }
    };
    applySelect(this.el.loadoutPrimary);
    applySelect(this.el.loadoutSecondary);
  }

  updateWeaponSlotLabels(primaryId, secondaryId, namesMap) {
    const slots = this.el.weaponSlots;
    if (!slots || slots.length < 2) return;
    slots[0].setAttribute('data-weapon', primaryId);
    slots[0].innerHTML = `<span>1</span> ${escapeHtml(namesMap[primaryId] || primaryId.toUpperCase())}`;
    slots[1].setAttribute('data-weapon', secondaryId);
    slots[1].innerHTML = `<span>2</span> ${escapeHtml(namesMap[secondaryId] || secondaryId.toUpperCase())}`;
  }

  updateTacticalStatus(stance, equip) {
    if (this.el.stanceBadge) {
      this.el.stanceBadge.textContent = stance.toUpperCase();
    }
    if (this.el.equipFrag) this.el.equipFrag.textContent = `[G] FRAG ${equip.frag}`;
    if (this.el.equipSmoke) this.el.equipSmoke.textContent = `[T] SMK ${equip.smoke}`;
    if (this.el.equipFlash) this.el.equipFlash.textContent = `[F] FLS ${equip.flash}`;
  }

  triggerFlashblind(intensity = 1.0, durationSec = 2.4, reduceFlashing = false) {
    if (!this.el.flashOverlay) return;
    this.el.flashOverlay.style.background = reduceFlashing ? '#1c2026' : '#ffffff';
    this.el.flashOverlay.style.transition = 'none';
    const peak = reduceFlashing ? Math.min(0.42, intensity * 0.45) : Math.min(0.96, intensity);
    this.el.flashOverlay.style.opacity = String(peak);
    requestAnimationFrame(() => {
      this.el.flashOverlay.style.transition = `opacity ${durationSec.toFixed(2)}s ease-out`;
      this.el.flashOverlay.style.opacity = '0';
    });
  }

  addKillFeed(killerName, victimName, weaponId, headshot) {
    const item = document.createElement('div');
    item.className = 'kf-item';
    const badge = headshot ? '<span class="kf-hs">HEADSHOT</span>' : '';
    item.innerHTML = `<span class="kf-killer">${escapeHtml(killerName)}</span> <span class="kf-wpn">[${escapeHtml(String(weaponId || '').toUpperCase())}]</span> ${badge} <span class="kf-victim">${escapeHtml(victimName)}</span>`;
    this.el.killfeed.prepend(item);
    while (this.el.killfeed.children.length > 5) {
      this.el.killfeed.lastChild.remove();
    }
    setTimeout(() => item.remove(), 5500);
  }

  setScoreboardVisible(vis, now = performance.now()) {
    const nextVis = Boolean(vis);
    const wasVis = this.scoreboardVisible;
    this.scoreboardVisible = nextVis;
    this.el.scoreboard.classList.toggle('hidden', !nextVis);
    if (nextVis && (!wasVis || now - this.lastScoreboardRenderAt >= this.scoreboardRefreshMs)) {
      this._renderScoreboardNow(now);
    }
  }

  _renderScoreboardNow(now = performance.now()) {
    if (!this.latestScoreboardPlayers || !this.el.scoreboardBody) return false;
    const selfId = this.latestScoreboardSelfId;
    const sorted = [...this.latestScoreboardPlayers].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    const html = sorted
      .map((p) => {
        const actionBtn =
          p.id !== selfId && !p.isBot
            ? `<button type="button" class="report-btn" data-report-name="${escapeHtml(p.name)}">RPT</button>`
            : '—';
        return `
        <tr class="${p.id === selfId ? 'self-row' : ''}">
          <td><span class="dot" style="background:${p.color}"></span>${escapeHtml(p.name)}${p.isBot ? ' <span class="bot-tag">BOT</span>' : ''}</td>
          <td>${p.kills}</td>
          <td>${p.deaths}</td>
          <td>${actionBtn}</td>
        </tr>`;
      })
      .join('');
    this.el.scoreboardBody.innerHTML = html;
    this.lastScoreboardRenderAt = now;
    return true;
  }

  updateScoreboard(playersList, selfId, now = performance.now()) {
    this.latestScoreboardPlayers = playersList;
    this.latestScoreboardSelfId = selfId;
    if (!this.scoreboardVisible) return false;
    if (now - this.lastScoreboardRenderAt < this.scoreboardRefreshMs) return false;
    return this._renderScoreboardNow(now);
  }

  setUavReady(ready, active = false) {
    if (!this.el.uavPill) return;
    const show = Boolean(ready || active);
    this.el.uavPill.classList.toggle('hidden', !show);
    this.el.uavPill.textContent = active ? 'UAV ONLINE (SWEEPING)' : '[U] UAV READY';
  }

  setSupplyReady(ready) {
    if (!this.el.supplyPill) return;
    this.el.supplyPill.classList.toggle('hidden', !ready);
  }

  updateCosmeticUnlocks(level, skins, skinOrder, camos, camoOrder) {
    const safeLevel = Math.max(1, Number(level) || 1);
    if (this.el.skinSelect && skins && skinOrder) {
      for (const opt of this.el.skinSelect.options) {
        const s = skins[opt.value];
        if (!s) continue;
        const unlocked = safeLevel >= s.unlockLevel;
        opt.disabled = !unlocked;
        opt.textContent = unlocked
          ? `Skin: ${s.name}`
          : `Skin: ${s.name} [LOCKED LVL ${s.unlockLevel}]`;
      }
      if (this.el.skinSelect.selectedOptions[0]?.disabled) {
        this.el.skinSelect.value = skinOrder[0];
      }
    }
    if (this.el.camoSelect && camos && camoOrder) {
      for (const opt of this.el.camoSelect.options) {
        const c = camos[opt.value];
        if (!c) continue;
        const unlocked = safeLevel >= c.unlockLevel;
        opt.disabled = !unlocked;
        opt.textContent = unlocked
          ? `Camo: ${c.name}`
          : `Camo: ${c.name} [LOCKED LVL ${c.unlockLevel}]`;
      }
      if (this.el.camoSelect.selectedOptions[0]?.disabled) {
        this.el.camoSelect.value = camoOrder[0];
      }
    }
  }

  showSubtitle(text, enabled = true, durationMs = 2200) {
    if (!this.el.subtitleBar) return;
    if (!enabled || !text) {
      this.el.subtitleBar.classList.add('hidden');
      return;
    }
    this.el.subtitleBar.textContent = `[AUDIO] ${text}`;
    this.el.subtitleBar.classList.remove('hidden');
    clearTimeout(this._subTimer);
    this._subTimer = setTimeout(() => {
      this.el.subtitleBar?.classList.add('hidden');
    }, durationMs);
  }

  setTutorialPrompt(text) {
    if (!this.el.tutorialBanner || !this.el.tutorialText) return;
    if (!text) {
      this.el.tutorialBanner.classList.add('hidden');
      return;
    }
    this.el.tutorialText.textContent = text;
    this.el.tutorialBanner.classList.remove('hidden');
  }

  renderLeaderboardAndChallenges(leaderboard = [], challenges = []) {
    if (this.el.weeklyChallengesList) {
      this.el.weeklyChallengesList.innerHTML = challenges
        .map((c) => {
          const pct = Math.min(100, Math.round((c.progress / Math.max(1, c.target)) * 100));
          return `
          <div class="challenge-row ${c.completed ? 'done' : ''}">
            <div class="challenge-head">
              <span>${escapeHtml(c.label)}</span>
              <span>${c.progress}/${c.target} (+${c.rewardXp} XP)</span>
            </div>
            <div class="challenge-track"><div class="challenge-fill" style="width:${pct}%"></div></div>
          </div>`;
        })
        .join('');
    }
    if (this.el.leaderboardBody) {
      this.el.leaderboardBody.innerHTML = leaderboard
        .map(
          (p, i) => `
          <tr>
            <td>#${i + 1}</td>
            <td>${escapeHtml(p.callsign)}</td>
            <td>${p.level}</td>
            <td>${p.xp}</td>
            <td>${Number(p.kd || 0).toFixed(2)}</td>
          </tr>`
        )
        .join('');
    }
  }

  applyColorblindMode(mode) {
    document.body.classList.remove('cb-deut', 'cb-prot', 'cb-trit');
    if (mode === 'deut' || mode === 'prot' || mode === 'trit') {
      document.body.classList.add(`cb-${mode}`);
    }
  }

  applyLanguage(lang) {
    const dict = {
      en: { play: 'DEPLOY TO ARENA', resume: 'RESUME MATCH' },
      es: { play: 'DESPLEGAR AL COMBATE', resume: 'REANUDAR PARTIDA' },
      fr: { play: 'DÉPLOYER EN ARÈNE', resume: 'REPRENDRE LA PARTIE' },
    }[lang] || { play: 'DEPLOY TO ARENA', resume: 'RESUME MATCH' };
    if (this.el.btnPlay) this.el.btnPlay.textContent = dict.play;
    if (this.el.btnResume) this.el.btnResume.textContent = dict.resume;
  }

  showMatchEnd(winnerName, scoreboard, selfId, voteOptions = [], votes = {}) {
    this.el.matchWinner.textContent = `${winnerName} WINS THE ARENA!`;
    this.renderMapVotes(voteOptions, votes, null);
    this.el.matchEndBody.innerHTML = scoreboard
      .map(
        (p, idx) => `
        <tr class="${p.id === selfId ? 'self-row' : ''}">
          <td>#${idx + 1}</td>
          <td><span class="dot" style="background:${p.color}"></span>${escapeHtml(p.name)}</td>
          <td>${p.kills}</td>
          <td>${p.deaths}</td>
        </tr>`
      )
      .join('');
    this.setScreen('match_end');
  }

  renderMapVotes(voteOptions = [], votes = {}, myVote = null) {
    if (!this.el.mapVoteOptions) return;
    if (voteOptions && voteOptions.length > 0) {
      this.el.mapVoteOptions.innerHTML = voteOptions
        .map((opt) => {
          const count = votes?.[opt.id] || 0;
          const votedClass = myVote === opt.id ? ' voted' : '';
          return `
            <button type="button" class="map-vote-card${votedClass}" data-map-vote="${escapeHtml(opt.id)}">
              <span class="map-vote-name">${escapeHtml(opt.name)}</span>
              <span class="map-vote-meta"><span>${escapeHtml(String(opt.timeOfDay || '').toUpperCase())}</span><strong data-vote-count="${escapeHtml(opt.id)}">${count} VOTES</strong></span>
            </button>`;
        })
        .join('');
    } else if (votes) {
      for (const [id, count] of Object.entries(votes)) {
        const card = this.el.mapVoteOptions.querySelector(`[data-map-vote="${id}"]`);
        const badge = this.el.mapVoteOptions.querySelector(`[data-vote-count="${id}"]`);
        if (badge) badge.textContent = `${count} VOTES`;
        if (card && myVote !== null) card.classList.toggle('voted', id === myVote);
      }
    }
  }

  setMatchEndCountdown(secondsLeft) {
    if (!this.el.matchEndCountdown) return;
    const s = Math.max(0, Math.ceil(secondsLeft));
    this.el.matchEndCountdown.textContent =
      s > 0
        ? `Next match starts in ${s}s — vote next arena below:`
        : 'Launching next match...';
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
