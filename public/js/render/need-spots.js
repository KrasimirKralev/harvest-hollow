// Version 2 (`polish`): where a pen's one need bubble stands (zoomed out a pen shows one per need, animals-view.js). It
// used to sit on the first animal of the list, wherever that one was: half behind the coop, or under a button. Now it is
// over the animal that needs it nearest the middle of the yard and clear of the buttons, and it stays with that animal
// until its need is met or a button covers it (the only one: the bubble leans out to the left). Two bubbles that would
// touch stand side by side.
//
//   createNeedSpots({ toScreen(x, z, y) -> { x, y, visible }, covered(x, y) -> bool }) -> spots
//     .begin()                      once a frame, before the animals are drawn
//     .add(pen, kind, id, x, z)     an animal of pen { id, cx, cz } that needs `kind`
//     .settle(sizePx)               picks; then:
//     .holds(penId, kind, id)       is the bubble this one's?   .side(penId, kind) -> -1 | 0 | 1 (moved left / right)
export function createNeedSpots({ toScreen = null, covered = null } = {}) {
  const kept = new Map();                    // `pen|kind` -> { id, side }
  const best = new Map();                    // this frame: `pen|kind` -> { id, score, sx, sy, pen, kind }
  const HEAD = 1.3;                          // m, about where a bubble's foot is
  return {
    begin() { best.clear(); },
    add(pen, kind, id, x, z) {
      const key = `${pen.id}|${kind}`;
      const s = toScreen ? toScreen(x, z, HEAD) : { x: 0, y: 0, visible: true };
      const bad = !s.visible || Boolean(covered && covered(s.x, s.y));
      const mine = kept.get(key)?.id === id;
      const score = Math.hypot(x - pen.cx, z - pen.cz) + (bad ? 100 : 0) - (mine && !bad ? 1000 : 0);
      const b = best.get(key);
      if (!b || score < b.score) best.set(key, { id, score, sx: s.x, sy: s.y, pen: pen.id, kind, bad });
    },
    settle(px = 30) {
      for (const key of kept.keys()) if (!best.has(key)) kept.delete(key);
      for (const [key, b] of best) {
        let side = b.bad ? -1 : 0;                 // nobody else has it: out from under the button, to the left
        for (const o of best.values()) {
          if (o === b || o.pen !== b.pen) continue;
          if (Math.abs(o.sx - b.sx) < px && Math.abs(o.sy - b.sy) < px * 1.2) side = b.sx < o.sx || (b.sx === o.sx && b.kind < o.kind) ? -1 : 1;
        }
        kept.set(key, { id: b.id, side });
      }
    },
    holds: (penId, kind, id) => kept.get(`${penId}|${kind}`)?.id === id,
    side: (penId, kind) => kept.get(`${penId}|${kind}`)?.side || 0,
  };
}

/** Does the HUD cover the point (CSS px)? `insets` as view.setInsets has them; the right column holds its buttons in the upper part of the screen only. Pure. */
export function underHud(x, y, insets, rect, pad = 22) {
  if (!insets || !rect) return false;
  const top = rect.top || 0; const left = rect.left || 0;
  if (y < top + insets.top + pad || y > top + rect.height - insets.bottom) return true;
  if (insets.left && x < left + insets.left + pad) return true;
  return insets.right > 0 && x > left + rect.width - insets.right - pad * 0.6 && y < top + rect.height * 0.42;
}
