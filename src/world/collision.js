/**
 * Static world colliders on the ground plane: circles (pillars, rocks, trees) and
 * oriented boxes (walls, altars, fallen columns). A uniform grid keeps queries cheap.
 * Every collider has a height `h` so the camera and projectiles can pass over low ones.
 */
export class Colliders {
  constructor(cell = 6) {
    this.cell = cell;
    this.list = [];
    this.grid = new Map();
    this._stamp = 0;
    this._out = [];
  }

  addCircle(x, z, r, h = 3) {
    return this._add({ type: 0, x, z, r, h, br: r, stamp: 0 });
  }

  /** Box centred at x,z with half extents hx,hz rotated by `rot` (radians around Y). */
  addBox(x, z, hx, hz, rot = 0, h = 3) {
    return this._add({ type: 1, x, z, hx, hz, h, c: Math.cos(rot), s: Math.sin(rot), br: Math.hypot(hx, hz), stamp: 0 });
  }

  _add(c) {
    this.list.push(c);
    const k = this.cell;
    const x0 = Math.floor((c.x - c.br) / k), x1 = Math.floor((c.x + c.br) / k);
    const z0 = Math.floor((c.z - c.br) / k), z1 = Math.floor((c.z + c.br) / k);
    for (let i = x0; i <= x1; i++) {
      for (let j = z0; j <= z1; j++) {
        const key = i * 4096 + j;
        let arr = this.grid.get(key);
        if (!arr) { arr = []; this.grid.set(key, arr); }
        arr.push(c);
      }
    }
    return c;
  }

  /** Colliders whose cells overlap the AABB. Reuses an internal array. */
  query(minX, minZ, maxX, maxZ) {
    const out = this._out;
    out.length = 0;
    const st = ++this._stamp;
    const k = this.cell;
    const x0 = Math.floor(minX / k), x1 = Math.floor(maxX / k);
    const z0 = Math.floor(minZ / k), z1 = Math.floor(maxZ / k);
    for (let i = x0; i <= x1; i++) {
      for (let j = z0; j <= z1; j++) {
        const arr = this.grid.get(i * 4096 + j);
        if (!arr) continue;
        for (const c of arr) if (c.stamp !== st) { c.stamp = st; out.push(c); }
      }
    }
    return out;
  }

  /** Push a ground position out of every collider it overlaps. Returns true if it moved. */
  resolve(pos, radius) {
    let moved = false;
    const list = this.query(pos.x - radius, pos.z - radius, pos.x + radius, pos.z + radius);
    for (let pass = 0; pass < 2; pass++) {
      for (const c of list) {
        if (c.type === 0) {
          const dx = pos.x - c.x, dz = pos.z - c.z;
          const min = c.r + radius;
          const d2 = dx * dx + dz * dz;
          if (d2 < min * min) {
            const d = Math.sqrt(d2) || 0.0001;
            const push = min - d;
            pos.x += (dx / d) * push; pos.z += (dz / d) * push;
            if (d2 === 0) pos.x += min;
            moved = true;
          }
        } else {
          // into box space
          const dx = pos.x - c.x, dz = pos.z - c.z;
          const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
          const cx = Math.max(-c.hx, Math.min(c.hx, lx)), cz = Math.max(-c.hz, Math.min(c.hz, lz));
          let ox = lx - cx, oz = lz - cz;
          const d2 = ox * ox + oz * oz;
          let nx, nz;
          if (d2 > 1e-8) {
            if (d2 >= radius * radius) continue;
            const d = Math.sqrt(d2);
            const push = radius - d;
            nx = (ox / d) * push; nz = (oz / d) * push;
          } else {
            // centre inside the box: leave along the shallowest axis
            const px = c.hx - Math.abs(lx), pz = c.hz - Math.abs(lz);
            if (px < pz) { nx = Math.sign(lx || 1) * (px + radius); nz = 0; }
            else { nz = Math.sign(lz || 1) * (pz + radius); nx = 0; }
          }
          // back to world space (inverse rotation)
          pos.x += nx * c.c + nz * c.s;
          pos.z += -nx * c.s + nz * c.c;
          moved = true;
        }
      }
    }
    return moved;
  }

  /** True when a circle at x,z with radius r touches nothing (plus margin). */
  isFree(x, z, r, margin = 0) {
    const rr = r + margin;
    for (const c of this.query(x - rr, z - rr, x + rr, z + rr)) {
      if (c.type === 0) {
        if (Math.hypot(x - c.x, z - c.z) < c.r + rr) return false;
      } else {
        const dx = x - c.x, dz = z - c.z;
        const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
        const ox = Math.max(Math.abs(lx) - c.hx, 0), oz = Math.max(Math.abs(lz) - c.hz, 0);
        if (ox * ox + oz * oz < rr * rr) return false;
      }
    }
    return true;
  }

  /** Is the 3D point inside a collider (used for projectiles)? */
  blocksPoint(x, z, y = 0) {
    for (const c of this.query(x, z, x, z)) {
      if (y > c.h) continue;
      if (c.type === 0) {
        if ((x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r) return true;
      } else {
        const dx = x - c.x, dz = z - c.z;
        const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
        if (Math.abs(lx) < c.hx && Math.abs(lz) < c.hz) return true;
      }
    }
    return false;
  }

  /**
   * First hit along the segment a->b (3D) against the colliders' vertical prisms,
   * each inflated by `pad`. Returns t in [0,1] (1 = clear).
   */
  raycast(ax, ay, az, bx, by, bz, pad = 0.3) {
    const dx = bx - ax, dz = bz - az, dy = by - ay;
    let best = 1;
    const list = this.query(Math.min(ax, bx) - pad, Math.min(az, bz) - pad, Math.max(ax, bx) + pad, Math.max(az, bz) + pad);
    for (const c of list) {
      let t;
      if (c.type === 0) {
        const r = c.r + pad;
        const fx = ax - c.x, fz = az - c.z;
        const A = dx * dx + dz * dz;
        const C = fx * fx + fz * fz - r * r;
        if (C < 0) continue; // the pivot itself is inside (ignore, entity is pushed out anyway)
        if (A < 1e-8) continue;
        const B = 2 * (fx * dx + fz * dz);
        const disc = B * B - 4 * A * C;
        if (disc < 0) continue;
        t = (-B - Math.sqrt(disc)) / (2 * A);
      } else {
        // slab test in box space
        const ox = ax - c.x, oz = az - c.z;
        const lx = ox * c.c - oz * c.s, lz = ox * c.s + oz * c.c;
        const ldx = dx * c.c - dz * c.s, ldz = dx * c.s + dz * c.c;
        const hx = c.hx + pad, hz = c.hz + pad;
        if (Math.abs(lx) < hx && Math.abs(lz) < hz) continue;
        let tmin = -Infinity, tmax = Infinity;
        for (const [o, d, h] of [[lx, ldx, hx], [lz, ldz, hz]]) {
          if (Math.abs(d) < 1e-8) { if (Math.abs(o) > h) { tmin = Infinity; break; } continue; }
          let t1 = (-h - o) / d, t2 = (h - o) / d;
          if (t1 > t2) [t1, t2] = [t2, t1];
          tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        }
        if (tmin > tmax) continue;
        t = tmin;
      }
      if (t >= 0 && t < best) {
        const y = ay + dy * t;
        if (y <= c.h + pad) best = t;
      }
    }
    return best;
  }
}
