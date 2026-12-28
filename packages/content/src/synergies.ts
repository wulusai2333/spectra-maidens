import type { ContentRegistry } from '@danmaku/engine';

export function registerSynergies(registry: ContentRegistry): void {
  registry
    .registerSynergy({
      id: 'syn.prism_tesla_storm',
      name: '棱镜雷暴网',
      description: '重装超级合体！棱镜折射炮的每个菱形耀斑同时炸出高压分形闪电，磁暴电弧亦同步折射棱镜射线！',
      colorHex: 0x38f2ff,
      requiredWeaponIds: ['weapon.prism_cannon', 'weapon.arc_cannon'],
      minLevel: 3,
      effectKind: 'prism_tesla_storm',
    })
    .registerSynergy({
      id: 'syn.sakura_star_river',
      name: '樱雪星河',
      description: '绯樱花瓣命中敌人时额外折射出七彩五角星弹，漫天樱星交错！',
      colorHex: 0xff70d9,
      requiredWeaponIds: ['weapon.sakura_dance', 'weapon.star_kaleidoscope'],
      minLevel: 3,
      effectKind: 'sakura_star_river',
    })
    .registerSynergy({
      id: 'syn.singularity_tesla',
      name: '奇点雷暴',
      description: '苍白奇点每次引力脉冲自动向周围敌人狂泻高压蓝白分形雷柱！',
      colorHex: 0x60a5fa,
      requiredWeaponIds: ['weapon.pale_singularity', 'weapon.arc_cannon'],
      minLevel: 3,
      effectKind: 'singularity_tesla',
    })
    .registerSynergy({
      id: 'syn.orb_counter_barrage',
      name: '灵玉反击阵',
      description: '太极灵玉环每切碎一颗敌弹，立刻反手射出一枚追踪赤白灵符反击敌人！',
      colorHex: 0xff4d6d,
      requiredWeaponIds: ['weapon.spirit_orbs', 'weapon.starlight_pulse'],
      minLevel: 3,
      effectKind: 'orb_counter_barrage',
    })
    .registerSynergy({
      id: 'syn.collapse_well',
      name: '坍缩引力井',
      description: '绯红追猎命中爆炸时在原地留下一座微型持久引力井，持续拉扯并粉碎周围敌群！',
      colorHex: 0xf43f5e,
      requiredWeaponIds: ['weapon.crimson_seeker', 'weapon.pale_singularity'],
      minLevel: 3,
      effectKind: 'collapse_well',
    })
    .registerSynergy({
      id: 'syn.moon_firework',
      name: '月华礼花',
      description: '月刃回旋悬停顶点时自动引爆一座双层紫金几何烟花阵，漫天银月礼花齐绽！',
      colorHex: 0xe879f9,
      requiredWeaponIds: ['weapon.moon_boomerang', 'weapon.prism_firework'],
      minLevel: 3,
      effectKind: 'moon_firework',
    })
    .registerSynergy({
      id: 'syn.prism_canopy',
      name: '棱镜天幕',
      description: '棱镜折射炮每次主束命中，自动附带横向交叉扫射激光网格横切整片敌阵！',
      colorHex: 0xfef08a,
      requiredWeaponIds: ['weapon.prism_cannon', 'weapon.aegis_pulse'],
      minLevel: 3,
      effectKind: 'prism_canopy',
    })
    .registerSynergy({
      id: 'syn.symphony_blackhole',
      name: '交响黑洞',
      description: '深渊音叉共振波穿过苍白奇点时被放大为 360° 巨型靛紫环形音爆波横扫全场！',
      colorHex: 0x818cf8,
      requiredWeaponIds: ['weapon.abyssal_tuning', 'weapon.pale_singularity'],
      minLevel: 3,
      effectKind: 'symphony_blackhole',
    });
}
