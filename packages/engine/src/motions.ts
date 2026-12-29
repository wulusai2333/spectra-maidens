import type { ContentRegistry } from './registries';

/**
 * Registers all built-in orthogonal bullet & enemy motion operators.
 * Any new movement style can be added externally via registry.registerBulletMotion / registerEnemyMotion.
 */
export function registerBuiltinMotions(registry: ContentRegistry): void {
  // ---- Bullet Motions ----

  registry.registerBulletMotion('motion.linear', (row, t, ctx) => {
    const accel = t.p0[row]!;
    if (accel !== 0) {
      const a = t.angle[row]!;
      t.vx[row] = t.vx[row]! + Math.cos(a) * accel * ctx.dt;
      t.vy[row] = t.vy[row]! + Math.sin(a) * accel * ctx.dt;
    }
    t.x[row] = t.x[row]! + t.vx[row]! * ctx.dt;
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
  });

  // Smooth curving petals / spiral arcs (p0 = angularVel rad/s, p1 = accel px/s^2)
  registry.registerBulletMotion('motion.curve', (row, t, ctx) => {
    const turn = t.p0[row]! || 1.6;
    const accel = t.p1[row]!;
    let speed = Math.hypot(t.vx[row]!, t.vy[row]!);
    speed = Math.max(20, speed + accel * ctx.dt);
    const a = t.angle[row]! + turn * ctx.dt;
    t.angle[row] = a;
    t.vx[row] = Math.cos(a) * speed;
    t.vy[row] = Math.sin(a) * speed;
    t.x[row] = t.x[row]! + t.vx[row]! * ctx.dt;
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
  });

  // Wall-bouncing hostile danmaku (p0 = bouncesLeft, p1 = recolorHexOnBounce, p2 = speedMulOnBounce)
  registry.registerBulletMotion('motion.enemy_bounce', (row, t, ctx) => {
    let nx = t.x[row]! + t.vx[row]! * ctx.dt;
    let ny = t.y[row]! + t.vy[row]! * ctx.dt;
    const bounces = t.p0[row]!;
    if (bounces > 0) {
      let bounced = false;
      if (nx <= 18 && t.vx[row]! < 0) {
        nx = 18;
        t.vx[row] = -t.vx[row]!;
        bounced = true;
      } else if (nx >= ctx.arenaWidth - 18 && t.vx[row]! > 0) {
        nx = ctx.arenaWidth - 18;
        t.vx[row] = -t.vx[row]!;
        bounced = true;
      }
      if (ny <= 18 && t.vy[row]! < 0) {
        ny = 18;
        t.vy[row] = -t.vy[row]!;
        bounced = true;
      }
      if (bounced) {
        t.p0[row] = bounces - 1;
        const speedMul = t.p2[row]! > 0 ? t.p2[row]! : 1.04;
        t.vx[row] = t.vx[row]! * speedMul;
        t.vy[row] = t.vy[row]! * speedMul;
        t.angle[row] = Math.atan2(t.vy[row]!, t.vx[row]!);
        if (t.p1[row]! > 0) {
          t.colorHex[row] = t.p1[row]! >>> 0;
        }
      }
    }
    t.x[row] = nx;
    t.y[row] = ny;
  });

  // Accelerating spiral curve for Boss petals/rosettes (p0 = angVel rad/s, p1 = accel px/s^2, p2 = maxSpeed)
  registry.registerBulletMotion('motion.enemy_curve_accel', (row, t, ctx) => {
    const turn = t.p0[row]! || 0.72;
    const accel = t.p1[row]! || 55;
    const maxSpd = t.p2[row]! || 420;
    let spd = Math.hypot(t.vx[row]!, t.vy[row]!);
    spd = Math.min(maxSpd, Math.max(40, spd + accel * ctx.dt));
    const a = t.angle[row]! + turn * ctx.dt;
    t.angle[row] = a;
    t.vx[row] = Math.cos(a) * spd;
    t.vy[row] = Math.sin(a) * spd;
    t.x[row] = t.x[row]! + t.vx[row]! * ctx.dt;
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
  });

  // Dramatic pause & hover (decelerate to near-zero while spinning majestically before phase transition!)
  registry.registerBulletMotion('motion.pause_hover', (row, t, ctx) => {
    const drag = t.p0[row]! > 0 ? t.p0[row]! : 0.86;
    t.vx[row] = t.vx[row]! * drag;
    t.vy[row] = t.vy[row]! * drag;
    t.x[row] = t.x[row]! + t.vx[row]! * ctx.dt;
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
    t.angle[row] = t.angle[row]! + (t.p1[row]! || 4.0) * ctx.dt;
  });

  // Sinusoidal helix wave perpendicular to travel direction (p0 = freq, p1 = amp px/s)
  registry.registerBulletMotion('motion.sine_wave', (row, t, ctx) => {
    const freq = t.p0[row]! || 10;
    const amp = t.p1[row]! || 220;
    const phase = t.p2[row]!;
    const a = t.angle[row]!;
    const perpX = -Math.sin(a);
    const perpY = Math.cos(a);
    const wave = Math.cos((t.age[row]! * ctx.dt) * freq + phase) * amp;
    t.x[row] = t.x[row]! + (t.vx[row]! + perpX * wave) * ctx.dt;
    t.y[row] = t.y[row]! + (t.vy[row]! + perpY * wave) * ctx.dt;
  });

  // Graceful curving homing talisman/missile (p0 = turnRate rad/s, p1 = accel px/s^2, p2 = maxSpeed)
  registry.registerBulletMotion('motion.homing', (row, t, ctx) => {
    const turnRate = t.p0[row]! || 6.5;
    const accel = t.p1[row]! || 480;
    const maxSpeed = t.p2[row]! || 780;
    let speed = Math.hypot(t.vx[row]!, t.vy[row]!);
    speed = Math.min(maxSpeed, Math.max(120, speed + accel * ctx.dt));
    let a = t.angle[row]!;
    // Re-steer every 2nd tick (30Hz tracking is visually identical and halves hot-path target queries!)
    if ((t.age[row]! & 1) === 0) {
      const target = ctx.findNearestEnemy(t.x[row]!, t.y[row]!, 1100);
      if (target) {
        const desired = Math.atan2(target.y - t.y[row]!, target.x - t.x[row]!);
        let diff = desired - a;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const step = turnRate * ctx.dt * 2;
        if (Math.abs(diff) <= step) a = desired;
        else a += Math.sign(diff) * step;
      }
    }
    t.angle[row] = a;
    t.vx[row] = Math.cos(a) * speed;
    t.vy[row] = Math.sin(a) * speed;
    t.x[row] = t.x[row]! + t.vx[row]! * ctx.dt;
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
  });

  // Expanding orbit around player (p0 = angularVel, p1 = radialSpeed)
  registry.registerBulletMotion('motion.orbit_player', (row, t, ctx) => {
    const angSpeed = t.p0[row]! || 4.0;
    const radialSpeed = t.p1[row]! || 90;
    const dx = t.x[row]! - ctx.playerX;
    const dy = t.y[row]! - ctx.playerY;
    const r = Math.hypot(dx, dy) + radialSpeed * ctx.dt;
    const theta = Math.atan2(dy, dx) + angSpeed * ctx.dt;
    t.x[row] = ctx.playerX + Math.cos(theta) * r;
    t.y[row] = ctx.playerY + Math.sin(theta) * r;
    t.angle[row] = theta + Math.PI * 0.5;
  });

  // Boomerang out-decelerate (p0 = decel px/s^2, p1 = spin rad/s)
  registry.registerBulletMotion('motion.boomerang', (row, t, ctx) => {
    const decel = t.p0[row]! || 560;
    const speed = Math.hypot(t.vx[row]!, t.vy[row]!);
    const nextSpeed = Math.max(25, speed - decel * ctx.dt);
    const ratio = speed > 0.01 ? nextSpeed / speed : 0;
    t.vx[row] = t.vx[row]! * ratio;
    t.vy[row] = t.vy[row]! * ratio;
    t.x[row] = t.x[row]! + t.vx[row]! * ctx.dt;
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
    t.angle[row] = t.angle[row]! + (t.p1[row]! || 9.0) * ctx.dt;
  });

  // Curved return homing back toward player (p0 = turnRate rad/s, p1 = accel px/s^2, p2 = maxSpeed)
  registry.registerBulletMotion('motion.return_player', (row, t, ctx) => {
    const turnRate = t.p0[row]! || 7.5;
    const accel = t.p1[row]! || 640;
    const maxSpeed = t.p2[row]! || 820;
    let speed = Math.hypot(t.vx[row]!, t.vy[row]!);
    speed = Math.min(maxSpeed, Math.max(160, speed + accel * ctx.dt));
    let a = Math.atan2(t.vy[row]!, t.vx[row]!);
    const desired = Math.atan2(ctx.playerY - t.y[row]!, ctx.playerX - t.x[row]!);
    let diff = desired - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const step = turnRate * ctx.dt;
    if (Math.abs(diff) <= step) a = desired;
    else a += Math.sign(diff) * step;
    t.vx[row] = Math.cos(a) * speed;
    t.vy[row] = Math.sin(a) * speed;
    t.x[row] = t.x[row]! + t.vx[row]! * ctx.dt;
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
    t.angle[row] = t.angle[row]! + 11.0 * ctx.dt;
  });

  // Wall-bouncing crystal shard (p0 = bounces left)
  registry.registerBulletMotion('motion.bounce_wall', (row, t, ctx) => {
    let nx = t.x[row]! + t.vx[row]! * ctx.dt;
    let ny = t.y[row]! + t.vy[row]! * ctx.dt;
    if (t.p0[row]! > 0) {
      if (nx < 16 || nx > ctx.arenaWidth - 16) {
        t.vx[row] = -t.vx[row]!;
        nx = Math.max(16, Math.min(ctx.arenaWidth - 16, nx));
        t.p0[row] = t.p0[row]! - 1;
        t.angle[row] = Math.atan2(t.vy[row]!, t.vx[row]!);
      }
      if (ny < 16 || ny > ctx.arenaHeight - 16) {
        t.vy[row] = -t.vy[row]!;
        ny = Math.max(16, Math.min(ctx.arenaHeight - 16, ny));
        t.p0[row] = t.p0[row]! - 1;
        t.angle[row] = Math.atan2(t.vy[row]!, t.vx[row]!);
      }
    }
    t.x[row] = nx;
    t.y[row] = ny;
  });

  // ---- Enemy Motions (NO static top-glued turrets!) ----

  // Pressing V-formation rush toward lower battlefield
  registry.registerEnemyMotion('emove.v_rush', (row, t, ctx) => {
    const spd = t.speed[row]!;
    const dx = ctx.playerX - t.x[row]!;
    const dy = ctx.playerY - t.y[row]!;
    const dist = Math.hypot(dx, dy) || 1;
    const seekX = (dx / dist) * spd * 0.42;
    const seekY = Math.max(spd * 0.55, (dy / dist) * spd * 0.85);
    t.vx[row] = t.vx[row]! * 0.92 + seekX * 0.08;
    t.vy[row] = t.vy[row]! * 0.92 + seekY * 0.08;
    t.x[row] = Math.max(24, Math.min(ctx.arenaWidth - 24, t.x[row]! + t.vx[row]! * ctx.dt));
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
    t.angle[row] = Math.atan2(t.vy[row]!, t.vx[row]!);
  });

  // Sweeping zigzag descending across the entire vertical playfield
  registry.registerEnemyMotion('emove.zigzag_sweep', (row, t, ctx) => {
    const spd = t.speed[row]!;
    const phase = t.age[row]! * ctx.dt * 2.1 + t.p0[row]!;
    const dir = Math.sin(phase) >= 0 ? 1 : -1;
    t.vx[row] = t.vx[row]! * 0.88 + dir * spd * 1.15 * 0.12;
    t.vy[row] = spd * 0.48;
    t.x[row] = Math.max(36, Math.min(ctx.arenaWidth - 36, t.x[row]! + t.vx[row]! * ctx.dt));
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
    t.angle[row] = Math.atan2(t.vy[row]!, t.vx[row]!);
  });

  // Side flank patrol: enters left/right wings and patrols mid-arena vertically!
  registry.registerEnemyMotion('emove.flank_patrol', (row, t, ctx) => {
    const spd = t.speed[row]!;
    const side = t.p0[row]! >= 0 ? 1 : -1;
    const anchorX = side > 0 ? ctx.arenaWidth * 0.82 : ctx.arenaWidth * 0.18;
    const targetY = ctx.arenaHeight * 0.42 + Math.sin(t.age[row]! * ctx.dt * 1.1 + t.p1[row]!) * (ctx.arenaHeight * 0.24);
    const dx = anchorX - t.x[row]!;
    const dy = targetY - t.y[row]!;
    t.vx[row] = Math.max(-spd, Math.min(spd, dx * 2.4));
    t.vy[row] = Math.max(-spd, Math.min(spd, dy * 2.0));
    t.x[row] = t.x[row]! + t.vx[row]! * ctx.dt;
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
    t.angle[row] = Math.atan2(ctx.playerY - t.y[row]!, ctx.playerX - t.x[row]!);
  });

  // Swooping dive and arc-climb
  registry.registerEnemyMotion('emove.dive_retreat', (row, t, ctx) => {
    const spd = t.speed[row]!;
    const sec = t.age[row]! * ctx.dt;
    const cycle = sec % 4.5;
    let targetX = ctx.arenaWidth * 0.5 + Math.sin(sec * 1.2 + t.p0[row]!) * (ctx.arenaWidth * 0.36);
    let targetY = ctx.arenaHeight * 0.26;
    if (cycle > 1.6 && cycle < 3.0) {
      targetX = ctx.playerX;
      targetY = Math.min(ctx.arenaHeight * 0.72, ctx.playerY - 120);
    }
    const dx = targetX - t.x[row]!;
    const dy = targetY - t.y[row]!;
    const d = Math.hypot(dx, dy) || 1;
    const mul = cycle > 1.6 && cycle < 3.0 ? 1.55 : 0.9;
    t.vx[row] = t.vx[row]! * 0.85 + (dx / d) * spd * mul * 0.15;
    t.vy[row] = t.vy[row]! * 0.85 + (dy / d) * spd * mul * 0.15;
    t.x[row] = Math.max(32, Math.min(ctx.arenaWidth - 32, t.x[row]! + t.vx[row]! * ctx.dt));
    t.y[row] = Math.max(48, Math.min(ctx.arenaHeight * 0.82, t.y[row]! + t.vy[row]! * ctx.dt));
    t.angle[row] = Math.atan2(ctx.playerY - t.y[row]!, ctx.playerX - t.x[row]!);
  });

  // Boss choreographed grand figure-8 across upper-mid arena (never hides behind HUD!)
  registry.registerEnemyMotion('emove.boss_choreo', (row, t, ctx) => {
    const sec = t.age[row]! * ctx.dt;
    const targetX = ctx.arenaWidth * 0.5 + Math.sin(sec * 0.75) * (ctx.arenaWidth * 0.28);
    const targetY = ctx.arenaHeight * 0.24 + Math.sin(sec * 1.5) * 65;
    const dx = targetX - t.x[row]!;
    const dy = targetY - t.y[row]!;
    t.vx[row] = dx * 2.2;
    t.vy[row] = dy * 2.2;
    t.x[row] = t.x[row]! + t.vx[row]! * ctx.dt;
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
    t.angle[row] = sec * 0.8;
  });

  // Sandbox gentle swaying formation (ideal for admiring Prism refraction webs & Tesla chains!)
  registry.registerEnemyMotion('emove.dummy_sway', (row, t, ctx) => {
    const sec = t.age[row]! * ctx.dt;
    const homeX = t.p0[row]! || ctx.arenaWidth * 0.5;
    const homeY = t.p1[row]! || ctx.arenaHeight * 0.34;
    const tx = homeX + Math.sin(sec * 1.1 + t.p2[row]!) * 42;
    const ty = homeY + Math.cos(sec * 0.8 + t.p2[row]!) * 24;
    t.x[row] = t.x[row]! + (tx - t.x[row]!) * Math.min(1, ctx.dt * 4);
    t.y[row] = t.y[row]! + (ty - t.y[row]!) * Math.min(1, ctx.dt * 4);
    t.angle[row] = sec * 0.7;
  });

  // Serpent chain: smooth wide S-curve weaving down the vertical arena
  registry.registerEnemyMotion('emove.serpent_wave', (row, t, ctx) => {
    const spd = t.speed[row]!;
    const sec = t.age[row]! * ctx.dt;
    const freq = 2.6;
    const baseX = t.p0[row]! || ctx.arenaWidth * 0.5;
    const targetX = Math.max(40, Math.min(ctx.arenaWidth - 40, baseX + Math.sin(sec * freq + t.p1[row]!) * 240));
    const dx = targetX - t.x[row]!;
    t.vx[row] = dx * 5.0;
    t.vy[row] = spd * 0.62;
    t.x[row] = t.x[row]! + t.vx[row]! * ctx.dt;
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
    t.angle[row] = Math.atan2(t.vy[row]!, t.vx[row]!);
  });

  // Phalanx shield wall: steady disciplined march forward facing downward
  registry.registerEnemyMotion('emove.phalanx_march', (row, t, ctx) => {
    const spd = t.speed[row]!;
    const targetY = Math.min(ctx.arenaHeight * 0.68, 180 + t.age[row]! * ctx.dt * spd * 0.55);
    const sway = Math.sin(t.age[row]! * ctx.dt * 0.9 + t.p0[row]!) * 45;
    const anchorX = t.p1[row]! || t.x[row]!;
    t.vx[row] = (anchorX + sway - t.x[row]!) * 2.2;
    t.vy[row] = (targetY - t.y[row]!) * 2.0;
    t.x[row] = Math.max(44, Math.min(ctx.arenaWidth - 44, t.x[row]! + t.vx[row]! * ctx.dt));
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
    t.angle[row] = Math.PI * 0.5; // Front shield faces straight down toward player!
  });

  // Orbit player: closes to target ring radius and circles around player!
  registry.registerEnemyMotion('emove.orbit_player', (row, t, ctx) => {
    const spd = t.speed[row]!;
    const desiredR = Math.max(170, 320 - t.age[row]! * ctx.dt * 12);
    const dx = t.x[row]! - ctx.playerX;
    const dy = t.y[row]! - ctx.playerY;
    const dist = Math.hypot(dx, dy) || 1;
    const dir = t.p0[row]! >= 0 ? 1 : -1;
    const radPush = (desiredR - dist) * 1.4;
    const rx = dx / dist;
    const ry = dy / dist;
    const tx = -ry * dir;
    const ty = rx * dir;
    t.vx[row] = rx * radPush + tx * spd;
    t.vy[row] = ry * radPush + ty * spd;
    t.x[row] = Math.max(30, Math.min(ctx.arenaWidth - 30, t.x[row]! + t.vx[row]! * ctx.dt));
    t.y[row] = Math.max(40, Math.min(ctx.arenaHeight - 60, t.y[row]! + t.vy[row]! * ctx.dt));
    t.angle[row] = Math.atan2(ctx.playerY - t.y[row]!, ctx.playerX - t.x[row]!);
  });

  // Portal / Sniper anchor hover: drifts into mid-upper arena and holds steady firing/summoning posture
  registry.registerEnemyMotion('emove.anchor_hover', (row, t, ctx) => {
    const sec = t.age[row]! * ctx.dt;
    const targetX = (t.p0[row]! || ctx.arenaWidth * 0.5) + Math.sin(sec * 0.8 + t.p2[row]!) * 65;
    const targetY = (t.p1[row]! || 260) + Math.cos(sec * 1.1 + t.p2[row]!) * 28;
    t.vx[row] = (targetX - t.x[row]!) * 2.5;
    t.vy[row] = (targetY - t.y[row]!) * 2.5;
    t.x[row] = Math.max(54, Math.min(ctx.arenaWidth - 54, t.x[row]! + t.vx[row]! * ctx.dt));
    t.y[row] = Math.max(70, Math.min(ctx.arenaHeight * 0.62, t.y[row]! + t.vy[row]! * ctx.dt));
    t.angle[row] = Math.atan2(ctx.playerY - t.y[row]!, ctx.playerX - t.x[row]!);
  });

  // Kamikaze chaser: accelerates steadily toward player
  registry.registerEnemyMotion('emove.kamikaze_seek', (row, t, ctx) => {
    const spd = t.speed[row]! * (1.0 + Math.min(0.65, t.age[row]! * ctx.dt * 0.14));
    const dx = ctx.playerX - t.x[row]!;
    const dy = ctx.playerY - t.y[row]!;
    const d = Math.hypot(dx, dy) || 1;
    t.vx[row] = t.vx[row]! * 0.9 + (dx / d) * spd * 0.1;
    t.vy[row] = t.vy[row]! * 0.9 + (dy / d) * spd * 0.1;
    t.x[row] = Math.max(20, Math.min(ctx.arenaWidth - 20, t.x[row]! + t.vx[row]! * ctx.dt));
    t.y[row] = t.y[row]! + t.vy[row]! * ctx.dt;
    t.angle[row] = t.age[row]! * ctx.dt * 6.0;
  });
}
