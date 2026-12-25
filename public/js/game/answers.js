// What the farm took of what this phone sent (version 2, QA round 2 D-5). A tally made from the phone's own forecast counted
// what the partner had got a moment before: one field of 34 read as 18 plots here and 22 there. The words wait for the
// server's answers (`ms` at most) and count its events.
//
//   answers(store) -> { after(acts, done, ms) }     made before the first act
//       acts: Map seq -> the events this phone forecast      done(events): the farm's, and the forecast where it did not answer
export function answers(store) {
  const got = new Map();
  const offs = [
    store.on('delta', (m) => { if (m.cid === store.cid) got.set(m.seq, m.ev ?? []); }),
    store.on('reject', (r) => { if (!r.local) got.set(r.seq, []); }),
    store.on('lost', ({ actions }) => { for (const a of actions) got.set(a.seq, []); }),
  ];
  return {
    after(acts, done, ms = 1500) {
      const t0 = performance.now();
      const look = () => {
        if (store.pending.some((p) => acts.has(p.seq)) && performance.now() - t0 < ms) { setTimeout(look, 40); return; }
        for (const off of offs) off?.();
        done([...acts].flatMap(([seq, ev]) => got.get(seq) ?? ev));
      };
      look();
    },
  };
}
