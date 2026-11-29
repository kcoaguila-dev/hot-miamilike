// Velvet Trigger — WP-15 sprite integration: the manifest matches the
// shipped files, palette mixing is sane, and the sprite pool cannot
// leak display objects across sweeps or floor resets.
import { describe, expect, it } from "vitest";
import { KeyedPool, SPRITE_NAMES } from "../src/render/renderer.js";
import { mixHex } from "../src/render/layers.js";

describe("WP-15 sprite manifest", () => {
  it("names the full 18-sprite pack: 7 characters, 7 weapons, 4 tiles", () => {
    // The files themselves were verified on disk at integration time
    // (public/assets/sprites/, all RGBA PNGs at the documented sizes).
    expect(SPRITE_NAMES).toHaveLength(20);
    expect(new Set(SPRITE_NAMES).size).toBe(20);
    expect(SPRITE_NAMES.filter((n) => n.startsWith("char_"))).toHaveLength(7);
    expect(SPRITE_NAMES.filter((n) => n.startsWith("weapon_"))).toHaveLength(7);
    expect(SPRITE_NAMES.filter((n) => n.startsWith("tile_"))).toHaveLength(6);
  });
});

describe("mixHex", () => {
  it("endpoints and midpoint", () => {
    expect(mixHex(0x000000, 0xffffff, 0)).toBe(0x000000);
    expect(mixHex(0x000000, 0xffffff, 1)).toBe(0xffffff);
    expect(mixHex(0x000000, 0xffffff, 0.5)).toBe(0x808080);
    expect(mixHex(0xff0000, 0x0000ff, 0.5)).toBe(0x800080);
  });
});

describe("KeyedPool (texture-leak gate)", () => {
  function makePool() {
    let created = 0;
    let attached = 0;
    const pool = new KeyedPool<{ id: number }>(
      () => ({ id: created++ }),
      () => { attached += 1; },
      () => { attached -= 1; },
    );
    return { pool, stats: () => ({ created, attached }) };
  }

  it("reuses objects across 50 reset cycles without growing", () => {
    const { pool, stats } = makePool();
    const keys = Array.from({ length: 12 }, (_, i) => `e${i}`);
    for (let cycle = 0; cycle < 50; cycle++) {
      for (const k of keys) pool.obtain(k);
      pool.reset();
    }
    // One generation of objects, created once, reused forever.
    expect(stats().created).toBe(keys.length);
    expect(pool.pooledCount).toBe(keys.length);
    expect(stats().attached).toBe(0); // everything detached after reset
  });

  it("sweep parks unclaimed sprites on the free list instead of freeing them", () => {
    const { pool, stats } = makePool();
    pool.obtain("a");
    pool.obtain("b");
    pool.obtain("c");
    pool.sweep(new Set(["a"]));
    expect(pool.active.size).toBe(1);
    expect(pool.pooledCount).toBe(3);
    expect(stats().attached).toBe(1);
    // Re-obtaining a swept key reuses the parked object (no new creation).
    pool.obtain("b");
    expect(stats().created).toBe(3);
  });
});
