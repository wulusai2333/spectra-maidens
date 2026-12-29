import type { ContentRegistry } from '@danmaku/engine';

export function registerBulletRecipes(registry: ContentRegistry): void {
  // 1. Starlight Pulse Rice (classic vertical-shooter needle stream)
  registry.registerBullet({
    id: 'bullet.pulse_rice',
    visualId: 'vis.pulse_rice',
    radius: 6,
    ttlTicks: 105,
    pierce: 0,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [160] }],
  });

  // 2. Piercing Star Arrow (high pierce + split refraction on hit)
  registry.registerBullet({
    id: 'bullet.pulse_pierce',
    visualId: 'vis.pulse_needle',
    radius: 7,
    ttlTicks: 110,
    pierce: 3,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [320] }],
    payloads: [
      {
        kind: 'sub_emit',
        trigger: 'onHit',
        subEmitId: 'emit.aimed_fan',
        subBulletId: 'bullet.pulse_rice',
        subCount: 2,
        subSpeed: 760,
        damageMul: 0.45,
        maxDepth: 1,
      },
    ],
  });

  // 3. Crimson Homing Seeker (Phase 0 symmetric fan spread -> Phase 1 sharp homing + AoE blast + cluster seekers)
  registry.registerBullet({
    id: 'bullet.homing_cluster',
    visualId: 'vis.homing_talisman',
    radius: 7,
    ttlTicks: 185,
    phases: [
      { durationTicks: 12, motionId: 'motion.linear', params: [-140] },
      {
        durationTicks: 0,
        motionId: 'motion.homing',
        params: [8.5, 620, 860],
        onEnter: { speedMul: 1.15, reAim: 'nearest_enemy' },
      },
    ],
    payloads: [
      { kind: 'aoe_blast', trigger: 'onHit', radius: 74, damageMul: 0.6 },
      {
        kind: 'sub_emit',
        trigger: 'onHit',
        subEmitId: 'emit.ring_wave',
        subBulletId: 'bullet.homing_mini',
        subCount: 5,
        subSpeed: 440,
        damageMul: 0.42,
        maxDepth: 1,
      },
    ],
  });

  registry.registerBullet({
    id: 'bullet.homing_chainblast',
    visualId: 'vis.homing_talisman',
    radius: 8,
    ttlTicks: 185,
    phases: [
      { durationTicks: 12, motionId: 'motion.linear', params: [-100] },
      { durationTicks: 0, motionId: 'motion.homing', params: [9.0, 680, 920] },
    ],
    payloads: [
      { kind: 'aoe_blast', trigger: 'onHit', radius: 92, damageMul: 0.72 },
      { kind: 'chain_blast_on_kill', trigger: 'onKill', radius: 148, damageMul: 1.25 },
    ],
  });

  registry.registerBullet({
    id: 'bullet.homing_mini',
    visualId: 'vis.homing_sub_petal',
    radius: 5,
    ttlTicks: 110,
    phases: [
      { durationTicks: 10, motionId: 'motion.linear', params: [0] },
      { durationTicks: 0, motionId: 'motion.homing', params: [9.5, 580, 760] },
    ],
  });

  // 4. Astral Sakura Blooming Petal (3-Phase Signature Geometric Choreography!)
  // Phase 0: Expand into gorgeous 5-petal rose ring (22t)
  // Phase 1: Dramatic pause & spin hover with sparkle cue (11t)
  // Phase 2: Curve-dash toward nearest enemies + secondary blossom on expire!
  registry.registerBullet({
    id: 'bullet.sakura_bloom',
    visualId: 'vis.sakura_petal',
    radius: 8,
    ttlTicks: 155,
    pierce: 1,
    phases: [
      { durationTicks: 22, motionId: 'motion.linear', params: [-220] },
      {
        durationTicks: 11,
        motionId: 'motion.pause_hover',
        params: [0.82, 5.5],
        onEnter: { speedMul: 0.35, reAim: 'none', cue: 'vfx.petal_burst' },
      },
      {
        durationTicks: 0,
        motionId: 'motion.homing',
        params: [5.5, 640, 760],
        onEnter: { speedMul: 2.6, reAim: 'nearest_enemy' },
      },
    ],
    payloads: [
      {
        kind: 'sub_emit',
        trigger: 'onExpire',
        subEmitId: 'emit.ring_wave',
        subBulletId: 'bullet.sakura_mini',
        subCount: 4,
        subSpeed: 380,
        damageMul: 0.45,
        maxDepth: 1,
      },
    ],
  });

  registry.registerBullet({
    id: 'bullet.sakura_mini',
    visualId: 'vis.sakura_mini',
    radius: 5,
    ttlTicks: 80,
    phases: [{ durationTicks: 0, motionId: 'motion.curve', params: [2.2, 80] }],
  });

  // 5. Rainbow Star Kaleidoscope (5-point star formation -> pause sparkle -> piercing acceleration!)
  registry.registerBullet({
    id: 'bullet.rainbow_star',
    visualId: 'vis.rainbow_star',
    radius: 8.5,
    ttlTicks: 150,
    pierce: 2,
    phases: [
      { durationTicks: 26, motionId: 'motion.linear', params: [-140] },
      {
        durationTicks: 9,
        motionId: 'motion.pause_hover',
        params: [0.85, 7.0],
        onEnter: { speedMul: 0.4, reAim: 'none' },
      },
      {
        durationTicks: 0,
        motionId: 'motion.linear',
        params: [520],
        onEnter: { speedMul: 3.1, reAim: 'nearest_enemy' },
      },
    ],
  });

  // 6. Crimson-White Homing Talisman (fired by Spirit Orbs)
  registry.registerBullet({
    id: 'bullet.shrine_talisman',
    visualId: 'vis.shrine_talisman',
    radius: 6.5,
    ttlTicks: 140,
    phases: [{ durationTicks: 0, motionId: 'motion.homing', params: [8.2, 540, 780] }],
  });

  // 7. Silver Moon Boomerang (Weapon #9: out -> apex spin + 360° blade wave -> curved return to player!)
  registry.registerBullet({
    id: 'bullet.moon_crescent',
    visualId: 'vis.moon_crescent',
    radius: 16,
    ttlTicks: 210,
    pierce: 10,
    returnBuff: true,
    phases: [
      { durationTicks: 38, motionId: 'motion.boomerang', params: [560, 10] },
      {
        durationTicks: 22,
        motionId: 'motion.pause_hover',
        params: [0.85, 14.0],
        onEnter: {
          speedMul: 0.25,
          reAim: 'none',
          cue: 'vfx.ring_burst',
          subEmitId: 'emit.ring_wave',
          subBulletId: 'bullet.moon_shard',
          subCount: 10,
        },
      },
      {
        durationTicks: 0,
        motionId: 'motion.return_player',
        params: [8.5, 680, 860],
        onEnter: { speedMul: 1.5, reAim: 'player' },
      },
    ],
  });

  registry.registerBullet({
    id: 'bullet.blood_crescent',
    visualId: 'vis.blood_crescent',
    radius: 18,
    ttlTicks: 220,
    pierce: 14,
    returnBuff: true,
    phases: [
      { durationTicks: 34, motionId: 'motion.boomerang', params: [540, 12] },
      {
        durationTicks: 18,
        motionId: 'motion.pause_hover',
        params: [0.84, 16.0],
        onEnter: {
          speedMul: 0.25,
          reAim: 'none',
          cue: 'vfx.ring_burst',
          subEmitId: 'emit.ring_wave',
          subBulletId: 'bullet.moon_shard',
          subCount: 12,
        },
      },
      {
        durationTicks: 0,
        motionId: 'motion.return_player',
        params: [9.5, 760, 920],
        onEnter: { speedMul: 1.7, reAim: 'player' },
      },
    ],
  });

  registry.registerBullet({
    id: 'bullet.moon_shard',
    visualId: 'vis.moon_shard',
    radius: 6.5,
    ttlTicks: 85,
    pierce: 1,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [160] }],
  });

  // 8. Prism Firework Mortar (Weapon #10: slow shell -> double rose bloom -> 3rd-tier fractal sparks!)
  registry.registerBullet({
    id: 'bullet.firework_shell',
    visualId: 'vis.firework_shell',
    radius: 11,
    ttlTicks: 46,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [-160] }],
    payloads: [
      { kind: 'aoe_blast', trigger: 'onHit', radius: 95, damageMul: 0.8 },
      {
        kind: 'sub_emit',
        trigger: 'onHit',
        subEmitId: 'emit.rose_petal',
        subBulletId: 'bullet.firework_petal',
        subCount: 14,
        subSpeed: 390,
        damageMul: 0.55,
        maxDepth: 2,
      },
      {
        kind: 'sub_emit',
        trigger: 'onExpire',
        subEmitId: 'emit.rose_petal',
        subBulletId: 'bullet.firework_petal',
        subCount: 16,
        subSpeed: 410,
        damageMul: 0.55,
        maxDepth: 2,
      },
    ],
  });

  registry.registerBullet({
    id: 'bullet.firework_chrono',
    visualId: 'vis.firework_shell',
    radius: 12,
    ttlTicks: 44,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [-150] }],
    payloads: [
      { kind: 'slow_field', trigger: 'onHit', radius: 165 },
      { kind: 'slow_field', trigger: 'onExpire', radius: 165 },
      { kind: 'aoe_blast', trigger: 'onExpire', radius: 130, damageMul: 1.0 },
      {
        kind: 'sub_emit',
        trigger: 'onExpire',
        subEmitId: 'emit.star_polygon',
        subBulletId: 'bullet.firework_petal',
        subCount: 15,
        subSpeed: 360,
        damageMul: 0.52,
        maxDepth: 2,
      },
    ],
  });

  registry.registerBullet({
    id: 'bullet.firework_petal',
    visualId: 'vis.firework_petal',
    radius: 7,
    ttlTicks: 48,
    pierce: 1,
    phases: [{ durationTicks: 0, motionId: 'motion.curve', params: [1.9, -120] }],
    payloads: [
      {
        kind: 'sub_emit',
        trigger: 'onExpire',
        subEmitId: 'emit.ring_wave',
        subBulletId: 'bullet.firework_spark',
        subCount: 3,
        subSpeed: 320,
        damageMul: 0.45,
        maxDepth: 2,
      },
    ],
  });

  registry.registerBullet({
    id: 'bullet.firework_spark',
    visualId: 'vis.firework_spark',
    radius: 5,
    ttlTicks: 52,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [-120] }],
  });

  // 9. Aegis Counter Star (Weapon #11: homing counter-barrage spawned from cleared hostile bullets!)
  registry.registerBullet({
    id: 'bullet.aegis_counter_star',
    visualId: 'vis.aegis_counter_star',
    radius: 7,
    ttlTicks: 130,
    pierce: 1,
    phases: [{ durationTicks: 0, motionId: 'motion.homing', params: [9.2, 620, 860] }],
  });

  // 10. Abyssal Tuning Sonic Wave (Weapon #12: widening piercing arc + resonance mark detonation!)
  registry.registerBullet({
    id: 'bullet.tuning_wave',
    visualId: 'vis.tuning_wave',
    radius: 14,
    ttlTicks: 115,
    pierce: 12,
    growRate: 36,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [120] }],
    payloads: [
      { kind: 'resonance_mark', trigger: 'onHit', radius: 140, damageMul: 2.6, stackThreshold: 3 },
    ],
  });

  // ---- Phase 4C Sculpted Character Signature Bullets (Incremental Slot 0 — 18 distinct feels!) ----

  // DeepSeek: Piercing whale needle that splits into homing mini-needles on hit
  registry.registerBullet({
    id: 'bullet.sig_whale_needle',
    visualId: 'vis.pulse_needle',
    radius: 7,
    ttlTicks: 105,
    pierce: 3,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [340] }],
    payloads: [
      {
        kind: 'sub_emit',
        trigger: 'onHit',
        subEmitId: 'emit.aimed_fan',
        subBulletId: 'bullet.homing_mini',
        subCount: 2,
        subSpeed: 540,
        damageMul: 0.42,
        maxDepth: 1,
      },
    ],
  });

  // Doubao: Warm bouncing donut star that ricochets once off arena walls then homes in!
  registry.registerBullet({
    id: 'bullet.sig_donut_bounce',
    visualId: 'vis.aegis_counter_star',
    radius: 8,
    ttlTicks: 165,
    pierce: 1,
    phases: [
      { durationTicks: 52, motionId: 'motion.bounce_wall', params: [1] },
      {
        durationTicks: 0,
        motionId: 'motion.homing',
        params: [8.8, 560, 820],
        onEnter: { speedMul: 1.12, reAim: 'nearest_enemy' },
      },
    ],
  });

  // Qwen: Folding-fan graceful sakura petals (bloom outward -> gentle pause -> swirl chase)
  registry.registerBullet({
    id: 'bullet.sig_qwen_fan',
    visualId: 'vis.sakura_petal',
    radius: 7.5,
    ttlTicks: 135,
    pierce: 1,
    phases: [
      { durationTicks: 18, motionId: 'motion.curve', params: [1.35, -80] },
      { durationTicks: 8, motionId: 'motion.pause_hover', params: [0.85, 5.2] },
      {
        durationTicks: 0,
        motionId: 'motion.homing',
        params: [6.8, 580, 780],
        onEnter: { speedMul: 2.1, reAim: 'nearest_enemy' },
      },
    ],
  });

  // Kimi: Long-context sinusoidal lunar flute serpent wave with resonance detonation!
  registry.registerBullet({
    id: 'bullet.sig_kimi_serpent',
    visualId: 'vis.tuning_wave',
    radius: 10,
    ttlTicks: 135,
    pierce: 6,
    phases: [{ durationTicks: 0, motionId: 'motion.sine_wave', params: [11.5, 210] }],
    payloads: [
      { kind: 'resonance_mark', trigger: 'onHit', radius: 120, damageMul: 2.0, stackThreshold: 3 },
    ],
  });

  // GLM: Twin-ear foxfire petal that curves gently then darts with mini blossom
  registry.registerBullet({
    id: 'bullet.sig_glm_foxfire',
    visualId: 'vis.sakura_mini',
    radius: 7,
    ttlTicks: 118,
    pierce: 1,
    phases: [
      { durationTicks: 24, motionId: 'motion.curve', params: [2.1, 140] },
      { durationTicks: 0, motionId: 'motion.homing', params: [7.5, 560, 860] },
    ],
    payloads: [{ kind: 'aoe_blast', trigger: 'onHit', radius: 52, damageMul: 0.45 }],
  });

  // MiniMax: Camera-shutter acoustic wave with crisp splash flash on hit
  registry.registerBullet({
    id: 'bullet.sig_minimax_flash',
    visualId: 'vis.moon_shard',
    radius: 8,
    ttlTicks: 100,
    pierce: 2,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [240] }],
    payloads: [{ kind: 'aoe_blast', trigger: 'onHit', radius: 72, damageMul: 0.55 }],
  });

  // MiMo: Ultra-snappy flash-homing rabbit star bolt
  registry.registerBullet({
    id: 'bullet.sig_mimo_bolt',
    visualId: 'vis.homing_talisman',
    radius: 6.5,
    ttlTicks: 125,
    pierce: 0,
    phases: [
      { durationTicks: 8, motionId: 'motion.linear', params: [280] },
      { durationTicks: 0, motionId: 'motion.homing', params: [10.5, 760, 980] },
    ],
  });

  // Seedance: Frame-skipping temporal dart (brief frame-freeze hover -> hyper-velocity pierce lunge!)
  registry.registerBullet({
    id: 'bullet.sig_seed_frame',
    visualId: 'vis.pulse_needle',
    radius: 7.5,
    ttlTicks: 118,
    pierce: 4,
    phases: [
      { durationTicks: 12, motionId: 'motion.linear', params: [-240] },
      { durationTicks: 9, motionId: 'motion.pause_hover', params: [0.80, 9.0] },
      {
        durationTicks: 0,
        motionId: 'motion.linear',
        params: [680],
        onEnter: { speedMul: 3.4, reAim: 'nearest_enemy', cue: 'vfx.spark_burst' },
      },
    ],
  });

  // Mistral: True Boomerang Baguette Blade (arcs out -> spins at apex -> returns to player slicing twice!)
  registry.registerBullet({
    id: 'bullet.sig_baguette_boomerang',
    visualId: 'vis.moon_crescent',
    radius: 13,
    ttlTicks: 175,
    pierce: 8,
    returnBuff: true,
    phases: [
      { durationTicks: 30, motionId: 'motion.boomerang', params: [620, 12] },
      { durationTicks: 12, motionId: 'motion.pause_hover', params: [0.84, 15.0] },
      {
        durationTicks: 0,
        motionId: 'motion.return_player',
        params: [9.2, 720, 880],
        onEnter: { speedMul: 1.5, reAim: 'player' },
      },
    ],
  });

  // Llama: Open-source weight herd bolt with chain shockwave on kill
  registry.registerBullet({
    id: 'bullet.sig_llama_herd',
    visualId: 'vis.pulse_rice',
    radius: 7,
    ttlTicks: 105,
    pierce: 2,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [220] }],
    payloads: [{ kind: 'chain_blast_on_kill', trigger: 'onKill', radius: 115, damageMul: 0.9 }],
  });

  // Hunyuan: Expanding 3D Taiji ring wave with resonance mark
  registry.registerBullet({
    id: 'bullet.sig_hunyuan_ring',
    visualId: 'vis.tuning_wave',
    radius: 11,
    ttlTicks: 110,
    pierce: 5,
    growRate: 24,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [160] }],
    payloads: [{ kind: 'resonance_mark', trigger: 'onHit', radius: 125, damageMul: 2.1, stackThreshold: 3 }],
  });

  // LongCat: Express delivery turbo homing talisman
  registry.registerBullet({
    id: 'bullet.sig_longcat_express',
    visualId: 'vis.shrine_talisman',
    radius: 7,
    ttlTicks: 135,
    pierce: 1,
    phases: [
      { durationTicks: 10, motionId: 'motion.linear', params: [320] },
      { durationTicks: 0, motionId: 'motion.homing', params: [9.4, 720, 940] },
    ],
  });

  // StepFun: Hyper-dimensional star lance that splits into twin refracted shards on hit
  registry.registerBullet({
    id: 'bullet.sig_stepfun_prism',
    visualId: 'vis.rainbow_star',
    radius: 7.5,
    ttlTicks: 112,
    pierce: 3,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [380] }],
    payloads: [
      {
        kind: 'sub_emit',
        trigger: 'onHit',
        subEmitId: 'emit.wing_mirror',
        subBulletId: 'bullet.pulse_rice',
        subCount: 2,
        subSpeed: 760,
        damageMul: 0.44,
        maxDepth: 1,
      },
    ],
  });

  // Ernie: Ink-jade barrier pulse that clears hostile bullets in flight & emits a mini counter-pulse on hit!
  registry.registerBullet({
    id: 'bullet.sig_ernie_aegis',
    visualId: 'vis.aegis_counter_star',
    radius: 9,
    ttlTicks: 102,
    pierce: 2,
    cancelEnemyBullets: true,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [200] }],
    payloads: [{ kind: 'cancel_enemy_bullets', trigger: 'onHit', radius: 68 }],
  });

  registry.registerBullet({
    id: 'bullet.tuning_finale',
    visualId: 'vis.tuning_chord',
    radius: 16,
    ttlTicks: 120,
    pierce: 14,
    growRate: 42,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [140] }],
    payloads: [
      { kind: 'resonance_mark', trigger: 'onHit', radius: 155, damageMul: 2.8, stackThreshold: 3 },
      { kind: 'resonance_mark', trigger: 'onKill', radius: 165, damageMul: 2.2, stackThreshold: 3, chainOnKill: true },
    ],
  });

  // ---- Hostile Enemy Bullets ----
  registry.registerBullet({
    id: 'bullet.enemy_red_orb',
    visualId: 'vis.enemy_orb_red',
    radius: 8,
    ttlTicks: 360,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [0] }],
  });

  registry.registerBullet({
    id: 'bullet.enemy_orange_sq',
    visualId: 'vis.enemy_square_orange',
    radius: 7.5,
    ttlTicks: 380,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [0] }],
  });

  registry.registerBullet({
    id: 'bullet.enemy_violet_curve',
    visualId: 'vis.enemy_orb_violet',
    radius: 8.5,
    ttlTicks: 380,
    phases: [{ durationTicks: 0, motionId: 'motion.curve', params: [0.45, 0] }],
  });

  registry.registerBullet({
    id: 'bullet.enemy_sniper_lance',
    visualId: 'vis.enemy_sniper_lance',
    radius: 7.5,
    ttlTicks: 240,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [220] }],
  });

  // ---- Symmetrical Boss Spell Bullet Archetypes ----
  registry.registerBullet({
    id: 'bullet.enemy_boss_kunai',
    visualId: 'vis.enemy_boss_kunai',
    radius: 7.5,
    ttlTicks: 340,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [0] }],
  });

  registry.registerBullet({
    id: 'bullet.enemy_boss_star',
    visualId: 'vis.enemy_boss_star',
    radius: 8.5,
    ttlTicks: 380,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [0] }],
  });

  registry.registerBullet({
    id: 'bullet.enemy_boss_rosette',
    visualId: 'vis.enemy_boss_rosette',
    radius: 8.5,
    ttlTicks: 380,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [0] }],
  });

  registry.registerBullet({
    id: 'bullet.enemy_boss_petal',
    visualId: 'vis.enemy_boss_petal',
    radius: 8,
    ttlTicks: 380,
    phases: [{ durationTicks: 0, motionId: 'motion.linear', params: [0] }],
  });

  // ---- Phase 4B Boss Spectacle Bullet Primitives (Wall Bounce, Pause-Reaim, Geometric Twist, Swirling Petal) ----
  registry.registerBullet({
    id: 'bullet.enemy_boss_bounce_orb',
    visualId: 'vis.enemy_boss_star',
    radius: 8.5,
    ttlTicks: 460,
    phases: [{ durationTicks: 0, motionId: 'motion.enemy_bounce', params: [1, 0x38bdf8, 1.08] }],
  });

  registry.registerBullet({
    id: 'bullet.enemy_boss_bounce_kunai',
    visualId: 'vis.enemy_boss_kunai',
    radius: 7.5,
    ttlTicks: 460,
    phases: [{ durationTicks: 0, motionId: 'motion.enemy_bounce', params: [1, 0xfacc15, 1.12] }],
  });

  registry.registerBullet({
    id: 'bullet.enemy_boss_pause_reaim',
    visualId: 'vis.enemy_boss_kunai',
    radius: 7.5,
    ttlTicks: 440,
    phases: [
      { durationTicks: 30, motionId: 'motion.pause_hover', params: [0.91, 3.0] },
      { durationTicks: 22, motionId: 'motion.pause_hover', params: [0.80, 7.5] },
      {
        durationTicks: 0,
        motionId: 'motion.linear',
        params: [145],
        onEnter: { speedMul: 1.05, reAim: 'player', cue: 'vfx.spark_burst' },
      },
    ],
  });

  registry.registerBullet({
    id: 'bullet.enemy_boss_pause_turn',
    visualId: 'vis.enemy_boss_rosette',
    radius: 8,
    ttlTicks: 440,
    phases: [
      { durationTicks: 28, motionId: 'motion.pause_hover', params: [0.92, 2.5] },
      { durationTicks: 18, motionId: 'motion.pause_hover', params: [0.82, 6.0] },
      {
        durationTicks: 0,
        motionId: 'motion.linear',
        params: [85],
        onEnter: { speedMul: 0.96, reAim: 'turn_offset', turnOffsetRad: 0.68 },
      },
    ],
  });

  registry.registerBullet({
    id: 'bullet.enemy_boss_curve_petal',
    visualId: 'vis.enemy_boss_petal',
    radius: 8,
    ttlTicks: 420,
    phases: [{ durationTicks: 0, motionId: 'motion.enemy_curve_accel', params: [0.68, 50, 390] }],
  });
}
