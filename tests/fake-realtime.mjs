// Supabase Realtime 的替身：攔截瀏覽器的 WebSocket，照 Phoenix 2.0.0 協定回應。
// 網頁跑的仍是正式的連線程式與正式套件，只有伺服器那端是假的。不能取代真連線驗收。
export function fakeRealtime() {
  const topics = new Map(); // topic -> Map(ws, { key, meta, joinRef })
  const perSecond = new Map(); // topic -> { 秒: 收發總數 }
  let refs = 0;

  const tally = (topic, n) => {
    const sec = Math.floor(Date.now() / 1000);
    const t = perSecond.get(topic) ?? perSecond.set(topic, {}).get(topic);
    t[sec] = (t[sec] ?? 0) + n;
  };
  const out = (ws, frame) => { try { ws.send(JSON.stringify(frame)); } catch { /* 對方剛好斷線 */ } };
  const members = (topic) => topics.get(topic) ?? topics.set(topic, new Map()).get(topic);
  const diff = (topic, joins, leaves) => {
    for (const ws of members(topic).keys()) out(ws, [null, null, topic, 'presence_diff', { joins, leaves }]);
  };
  const part = (ws, topic) => {
    const m = members(topic).get(ws);
    if (!m) return;
    members(topic).delete(ws);
    if (m.meta) diff(topic, {}, { [m.key]: { metas: [m.meta] } });
  };
  const readBinary = (buf) => {
    const [, jl, rl, tl, el, ml] = buf;
    let o = 7;
    const take = (n) => { o += n; return buf.subarray(o - n, o).toString('utf8'); };
    const [joinRef, ref, topic, event] = [take(jl), take(rl), take(tl), take(el)];
    take(ml);
    return [joinRef, ref, topic, 'broadcast', { type: 'broadcast', event, payload: JSON.parse(buf.subarray(o).toString('utf8')) }];
  };

  async function attach(ctx) {
    const link = { up: true, sockets: new Set() };
    await ctx.routeWebSocket(/supabase\.co/, (ws) => {
      if (!link.up) { ws.close(); return; }
      link.sockets.add(ws);
      ws.onClose(() => { link.sockets.delete(ws); for (const t of topics.keys()) part(ws, t); });
      ws.onMessage((raw) => {
        const [joinRef, ref, topic, event, payload] = typeof raw === 'string' ? JSON.parse(raw) : readBinary(raw);
        const ok = () => out(ws, [joinRef, ref, topic, 'phx_reply', { status: 'ok', response: event === 'phx_join' ? { postgres_changes: [] } : {} }]);
        if (event === 'phx_join') {
          members(topic).set(ws, { key: payload.config.presence.key, meta: null });
          ok();
          const state = {};
          for (const m of members(topic).values()) if (m.meta) state[m.key] = { metas: [m.meta] };
          out(ws, [null, null, topic, 'presence_state', state]);
        } else if (event === 'phx_leave') { part(ws, topic); ok(); } else if (event === 'presence') {
          const m = members(topic).get(ws);
          if (m) { m.meta = { phx_ref: `r${refs += 1}`, ...payload.payload }; diff(topic, { [m.key]: { metas: [m.meta] } }, {}); }
          ok();
        } else if (event === 'broadcast') {
          const others = [...members(topic).keys()].filter((x) => x !== ws);
          tally(topic, 1 + others.length);
          others.forEach((x) => setTimeout(() => out(x, [null, null, topic, 'broadcast', payload]), 30));
          ok();
        } else ok();
      });
    });
    return {
      set(up) {
        link.up = up;
        if (!up) {
          for (const ws of [...link.sockets]) { for (const t of topics.keys()) part(ws, t); ws.close(); }
          link.sockets.clear();
        }
      },
    };
  }
  return { attach, 
    peak: (topic, from = 0) => Math.max(0, ...Object.entries(perSecond.get(topic) ?? {}).filter(([sec]) => sec >= from).map(([, n]) => n)),
   
    total: (topic) => Object.values(perSecond.get(topic) ?? {}).reduce((a, b) => a + b, 0) };
}
