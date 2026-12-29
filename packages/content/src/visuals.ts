import {
  SHAPE_CRESCENT,
  SHAPE_DART,
  SHAPE_DIAMOND,
  SHAPE_HEXAGON,
  SHAPE_KUNAI,
  SHAPE_OCTAGON,
  SHAPE_ORB,
  SHAPE_PENTAGON,
  SHAPE_PETAL,
  SHAPE_RICE,
  SHAPE_ROSETTE,
  SHAPE_SQUARE,
  SHAPE_STAR5,
  SHAPE_TALISMAN,
  SHAPE_TRIANGLE,
} from '@danmaku/core';
import type { ContentRegistry } from '@danmaku/engine';

export function registerVisualCatalog(registry: ContentRegistry): void {
  // ---- Player Astral Danmaku Visuals (Crisp Symmetrical Geometry, Restrained Bloom!) ----
  registry
    .registerVisual({
      id: 'vis.pulse_rice',
      shape: SHAPE_RICE,
      coreColor: 0xffffff,
      rimColor: 0x22d3ee,
      glow: 0.55,
      scaleX: 2.35,
      scaleY: 1.05,
      hitCue: 'vfx.spark_burst',
    })
    .registerVisual({
      id: 'vis.pulse_needle',
      shape: SHAPE_DIAMOND,
      coreColor: 0xffffff,
      rimColor: 0x38bdf8,
      glow: 0.62,
      scaleX: 2.65,
      scaleY: 0.92,
      hitCue: 'vfx.spark_burst',
    })
    .registerVisual({
      id: 'vis.homing_talisman',
      // Ported danmaku-dod symmetrical dart seeker + true position-history curved ribbon (SeekerTrailBuffer)
      shape: SHAPE_DART,
      coreColor: 0xfff5fb,
      rimColor: 0xff5fd2,
      glow: 0.68,
      scaleX: 2.35,
      scaleY: 2.35,
      hitCue: 'vfx.ring_burst',
    })
    .registerVisual({
      id: 'vis.homing_sub_petal',
      shape: SHAPE_DART,
      coreColor: 0xfff1f5,
      rimColor: 0xfb7185,
      glow: 0.60,
      scaleX: 1.9,
      scaleY: 1.9,
    })
    .registerVisual({
      id: 'vis.sakura_petal',
      shape: SHAPE_PETAL,
      coreColor: 0xfff5f9,
      rimColor: 0xff66b2,
      glow: 0.58,
      scaleX: 2.05,
      scaleY: 1.5,
      spinSpeed: 2.6,
      trailLength: 0.075,
      trailWidth: 0.72,
      hitCue: 'vfx.petal_burst',
    })
    .registerVisual({
      id: 'vis.sakura_mini',
      shape: SHAPE_PETAL,
      coreColor: 0xffffff,
      rimColor: 0xf472b6,
      glow: 0.52,
      scaleX: 1.55,
      scaleY: 1.15,
      spinSpeed: 5.0,
    })
    .registerVisual({
      id: 'vis.rainbow_star',
      shape: SHAPE_STAR5,
      coreColor: 0xffffff,
      rimColor: 0xfacc15,
      glow: 0.64,
      scaleX: 1.78,
      scaleY: 1.78,
      rainbowSpeed: 0.45,
      spinSpeed: 5.5,
      trailLength: 0.075,
      trailWidth: 0.75,
      hitCue: 'vfx.spark_burst',
    })
    .registerVisual({
      id: 'vis.spirit_orb',
      shape: SHAPE_ORB,
      coreColor: 0xffffff,
      rimColor: 0xff3b5c,
      glow: 0.72,
      scaleX: 1.25,
      scaleY: 1.25,
      spinSpeed: 4.0,
    })
    .registerVisual({
      id: 'vis.shrine_talisman',
      // Symmetrical danmaku-dod dart seeker for Touhou high-speed homing & Spirit Orb homing
      shape: SHAPE_DART,
      coreColor: 0xfff1f2,
      rimColor: 0xff4d6d,
      glow: 0.62,
      scaleX: 2.1,
      scaleY: 2.1,
      hitCue: 'vfx.spark_burst',
    })
    .registerVisual({
      id: 'vis.moon_crescent',
      shape: SHAPE_CRESCENT,
      coreColor: 0xf0f9ff,
      rimColor: 0x93c5fd,
      glow: 0.66,
      scaleX: 2.15,
      scaleY: 2.0,
      spinSpeed: 8.0,
      trailLength: 0.095,
      trailWidth: 0.9,
    })
    .registerVisual({
      id: 'vis.blood_crescent',
      shape: SHAPE_CRESCENT,
      coreColor: 0xffe4e6,
      rimColor: 0xf43f5e,
      glow: 0.72,
      scaleX: 2.35,
      scaleY: 2.15,
      spinSpeed: 9.5,
      trailLength: 0.105,
      trailWidth: 0.95,
    })
    .registerVisual({
      id: 'vis.moon_shard',
      shape: SHAPE_CRESCENT,
      coreColor: 0xffffff,
      rimColor: 0x60a5fa,
      glow: 0.56,
      scaleX: 1.5,
      scaleY: 1.28,
      spinSpeed: 10.0,
    })
    .registerVisual({
      id: 'vis.firework_shell',
      shape: SHAPE_ROSETTE,
      coreColor: 0xfef9c3,
      rimColor: 0xc084fc,
      glow: 0.74,
      scaleX: 1.85,
      scaleY: 1.85,
      spinSpeed: 4.5,
      hitCue: 'vfx.ring_burst',
    })
    .registerVisual({
      id: 'vis.firework_petal',
      shape: SHAPE_PETAL,
      coreColor: 0xfef08a,
      rimColor: 0xd946ef,
      glow: 0.60,
      scaleX: 1.85,
      scaleY: 1.38,
      rainbowSpeed: 0.3,
      spinSpeed: 5.0,
      trailLength: 0.07,
      trailWidth: 0.72,
    })
    .registerVisual({
      id: 'vis.firework_spark',
      shape: SHAPE_STAR5,
      coreColor: 0xffffff,
      rimColor: 0xfbbf24,
      glow: 0.58,
      scaleX: 1.32,
      scaleY: 1.32,
      spinSpeed: 8.0,
    })
    .registerVisual({
      id: 'vis.aegis_counter_star',
      shape: SHAPE_STAR5,
      coreColor: 0xffffff,
      rimColor: 0x38bdf8,
      glow: 0.64,
      scaleX: 1.62,
      scaleY: 1.62,
      spinSpeed: 7.0,
      trailLength: 0.07,
      trailWidth: 0.72,
      hitCue: 'vfx.spark_burst',
    })
    .registerVisual({
      id: 'vis.tuning_wave',
      shape: SHAPE_CRESCENT,
      coreColor: 0xe0e7ff,
      rimColor: 0x818cf8,
      glow: 0.66,
      scaleX: 1.25,
      scaleY: 2.35,
      hitCue: 'vfx.spark_burst',
    })
    .registerVisual({
      id: 'vis.tuning_chord',
      shape: SHAPE_CRESCENT,
      coreColor: 0xf5f3ff,
      rimColor: 0xa855f7,
      glow: 0.70,
      scaleX: 1.32,
      scaleY: 2.55,
      hitCue: 'vfx.ring_burst',
    })

    // ---- Hostile & Boss Bullet Visuals (Symmetrical Touhou Jewels + Crisp Dark Readability Contour!) ----
    .registerVisual({
      id: 'vis.enemy_orb_red',
      shape: SHAPE_ORB,
      coreColor: 0xffffff,
      rimColor: 0xff173b,
      glow: 0.65,
      scaleX: 1.28,
      scaleY: 1.28,
    })
    .registerVisual({
      id: 'vis.enemy_square_orange',
      shape: SHAPE_SQUARE,
      coreColor: 0xfff8e1,
      rimColor: 0xff6b00,
      glow: 0.65,
      scaleX: 1.26,
      scaleY: 1.26,
      spinSpeed: 3.2,
    })
    .registerVisual({
      id: 'vis.enemy_orb_violet',
      // Symmetrical Scarlet-Rose Touhou Rice Bullet — unmistakably directional & clean!
      shape: SHAPE_RICE,
      coreColor: 0xfff4f6,
      rimColor: 0xe11d48,
      glow: 0.68,
      scaleX: 1.95,
      scaleY: 1.06,
    })
    .registerVisual({
      id: 'vis.enemy_sniper_lance',
      shape: SHAPE_KUNAI,
      coreColor: 0xffffff,
      rimColor: 0xff0033,
      glow: 0.75,
      scaleX: 2.55,
      scaleY: 1.15,
    })
    .registerVisual({
      id: 'vis.enemy_boss_kunai',
      shape: SHAPE_KUNAI,
      coreColor: 0xffffff,
      rimColor: 0xff2e63,
      glow: 0.70,
      scaleX: 2.15,
      scaleY: 1.08,
    })
    .registerVisual({
      id: 'vis.enemy_boss_star',
      shape: SHAPE_STAR5,
      coreColor: 0xffffff,
      rimColor: 0xfacc15,
      glow: 0.70,
      scaleX: 1.48,
      scaleY: 1.48,
      spinSpeed: 2.8,
    })
    .registerVisual({
      id: 'vis.enemy_boss_rosette',
      shape: SHAPE_ROSETTE,
      coreColor: 0xffffff,
      rimColor: 0xc084fc,
      glow: 0.70,
      scaleX: 1.56,
      scaleY: 1.56,
      spinSpeed: 2.4,
    })
    .registerVisual({
      id: 'vis.enemy_boss_petal',
      shape: SHAPE_PETAL,
      coreColor: 0xfff5f9,
      rimColor: 0xf472b6,
      glow: 0.68,
      scaleX: 1.88,
      scaleY: 1.35,
    })

    // ---- Enemy Geometric Chassis Visuals ----
    .registerVisual({
      id: 'vis.enemy_swarmer',
      shape: SHAPE_TRIANGLE,
      coreColor: 0x1e1b2e,
      rimColor: 0xf43f5e,
      glow: 0.85,
      scaleX: 1.25,
      scaleY: 1.15,
    })
    .registerVisual({
      id: 'vis.enemy_zigzag',
      shape: SHAPE_DIAMOND,
      coreColor: 0x1c1917,
      rimColor: 0xfb923c,
      glow: 0.9,
      scaleX: 1.3,
      scaleY: 1.05,
    })
    .registerVisual({
      id: 'vis.enemy_flank',
      shape: SHAPE_TRIANGLE,
      coreColor: 0x1e1b4b,
      rimColor: 0xc084fc,
      glow: 0.95,
      scaleX: 1.35,
      scaleY: 1.2,
    })
    .registerVisual({
      id: 'vis.enemy_splitter',
      shape: SHAPE_PENTAGON,
      coreColor: 0x052e16,
      rimColor: 0x4ade80,
      glow: 0.95,
      scaleX: 1.2,
      scaleY: 1.2,
    })
    .registerVisual({
      id: 'vis.enemy_elite',
      shape: SHAPE_HEXAGON,
      coreColor: 0x422006,
      rimColor: 0xfacc15,
      glow: 1.1,
      scaleX: 1.25,
      scaleY: 1.25,
    })
    .registerVisual({
      id: 'vis.enemy_boss',
      shape: SHAPE_OCTAGON,
      coreColor: 0x450a0a,
      rimColor: 0xff2e63,
      glow: 1.25,
      scaleX: 1.25,
      scaleY: 1.25,
    })
    .registerVisual({
      id: 'vis.enemy_boss_eclipse',
      shape: SHAPE_OCTAGON,
      coreColor: 0x2e1065,
      rimColor: 0xe879f9,
      glow: 1.35,
      scaleX: 1.35,
      scaleY: 1.35,
    })
    .registerVisual({
      id: 'vis.enemy_boss_chronarch',
      shape: SHAPE_HEXAGON,
      coreColor: 0x0f172a,
      rimColor: 0x38f2ff,
      glow: 1.45,
      scaleX: 1.4,
      scaleY: 1.4,
    })
    .registerVisual({
      id: 'vis.enemy_boss_abyssal',
      shape: SHAPE_OCTAGON,
      coreColor: 0x1e1038,
      rimColor: 0xf43f5e,
      glow: 1.5,
      scaleX: 1.45,
      scaleY: 1.45,
    })
    .registerVisual({
      id: 'vis.enemy_kamikaze',
      shape: SHAPE_STAR5,
      coreColor: 0x450a0a,
      rimColor: 0xff5722,
      glow: 1.0,
      scaleX: 1.25,
      scaleY: 1.25,
    })
    .registerVisual({
      id: 'vis.enemy_serpent',
      shape: SHAPE_DIAMOND,
      coreColor: 0x064e3b,
      rimColor: 0x34d399,
      glow: 0.9,
      scaleX: 1.35,
      scaleY: 1.0,
    })
    .registerVisual({
      id: 'vis.enemy_blink',
      shape: SHAPE_TRIANGLE,
      coreColor: 0x3b0764,
      rimColor: 0xd946ef,
      glow: 1.05,
      scaleX: 1.3,
      scaleY: 1.2,
    })
    .registerVisual({
      id: 'vis.enemy_phalanx',
      shape: SHAPE_HEXAGON,
      coreColor: 0x0c4a6e,
      rimColor: 0x38bdf8,
      glow: 0.95,
      scaleX: 1.3,
      scaleY: 1.15,
    })
    .registerVisual({
      id: 'vis.enemy_aura',
      shape: SHAPE_PENTAGON,
      coreColor: 0x365314,
      rimColor: 0xa3e635,
      glow: 1.05,
      scaleX: 1.2,
      scaleY: 1.2,
    })
    .registerVisual({
      id: 'vis.enemy_sniper',
      shape: SHAPE_DIAMOND,
      coreColor: 0x4c0519,
      rimColor: 0xfb7185,
      glow: 1.0,
      scaleX: 1.55,
      scaleY: 0.9,
    })
    .registerVisual({
      id: 'vis.enemy_mirror',
      shape: SHAPE_OCTAGON,
      coreColor: 0x1e293b,
      rimColor: 0xe2e8f0,
      glow: 1.05,
      scaleX: 1.15,
      scaleY: 1.15,
    })
    .registerVisual({
      id: 'vis.enemy_portal',
      shape: SHAPE_HEXAGON,
      coreColor: 0x2e1065,
      rimColor: 0xa855f7,
      glow: 1.15,
      scaleX: 1.3,
      scaleY: 1.3,
    })
    .registerVisual({
      id: 'vis.enemy_warden',
      shape: SHAPE_PENTAGON,
      coreColor: 0x1e3a8a,
      rimColor: 0x60a5fa,
      glow: 1.0,
      scaleX: 1.25,
      scaleY: 1.25,
    })
    .registerVisual({
      id: 'vis.sandbox_crystal',
      shape: SHAPE_HEXAGON,
      coreColor: 0x0f172a,
      rimColor: 0x38bdf8,
      glow: 0.9,
      scaleX: 1.15,
      scaleY: 1.15,
    });
}
