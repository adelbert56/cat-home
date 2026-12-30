// 連線層。只有這個檔案認得 Supabase；換服務時照同一個介面再寫一個即可：
//   open({ message, presence, status }) / send(msg) / lastOk() / close()
const RETRY = [1000, 2000, 4000, 5000];

export function supabaseNet({ createClient, url, key, topic, id }) {
  let on = null;
  let client = null;
  let channel = null;
  let gen = 0;
  let tries = 0;
  let timer = 0;
  let okAt = 0;
  let isUp = false;

  const setUp = (up) => { if (up !== isUp) { isUp = up; on.status(up); } };

  function drop() {
    gen += 1;
    clearTimeout(timer);
    const old = channel;
    channel = null;
    if (old) client.removeChannel(old).catch(() => {});
  }

  function retry() {
    drop();
    setUp(false);
    timer = setTimeout(build, RETRY[Math.min(tries, RETRY.length - 1)]);
    tries += 1;
  }

  function build() {
    drop();
    const g = gen;
    const ch = client.channel(topic, { config: { broadcast: { self: false, ack: true }, presence: { key: id } } });
    channel = ch;
    ch.on('broadcast', { event: 'm' }, ({ payload }) => { if (g === gen) on.message(payload); });
    ch.on('presence', { event: 'sync' }, () => { if (g === gen) on.presence(Object.keys(ch.presenceState())); });
    ch.subscribe((status) => {
      if (g !== gen) return;
      if (status === 'SUBSCRIBED') {
        tries = 0;
        okAt = Date.now();
        ch.track({}).catch(() => {});
        setUp(true);
      } else retry();
    });
  }

  const wake = () => { if (document.visibilityState === 'visible' && !isUp) { tries = 0; build(); } };
  const offline = () => retry();

  return {
    open(handlers) {
      on = handlers;
      client = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        realtime: { timeout: 6000 },
      });
      addEventListener('online', wake);
      addEventListener('offline', offline);
      document.addEventListener('visibilitychange', wake);
      build();
    },
    async send(msg) {
      const g = gen;
      if (!channel || !isUp) return;
      let result = 'error';
      try { result = await channel.send({ type: 'broadcast', event: 'm', payload: msg }); } catch { /* 視同失敗 */ }
      if (g !== gen) return;
      if (result === 'ok') okAt = Date.now();
      else if (result === 'timed out') retry(); // 服務沒有回應，代表這條連線已經死了
    },
    lastOk: () => okAt,
    close() {
      removeEventListener('online', wake);
      removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', wake);
      drop();
    },
  };
}

// 同一台電腦、同一個瀏覽器的分頁互連，用來離線試玩與測試（網址加 ?net=local）。
export function localNet({ topic, id }) {
  const bus = new BroadcastChannel(topic);
  const seen = new Map();
  let timer = 0;
  let on = null;
  let okAt = 0;
  let closed = false;
  const ping = () => {
    bus.postMessage({ ping: id });
    seen.set(id, Date.now());
    for (const [k, at] of seen) if (Date.now() - at > 5000) seen.delete(k);
    on.presence([...seen.keys()]);
  };
  const bye = () => bus.postMessage({ bye: id });
  return {
    open(handlers) {
      on = handlers;
      bus.onmessage = ({ data }) => {
        if (data?.ping) {
          const fresh = !seen.has(data.ping);
          seen.set(data.ping, Date.now());
          if (fresh) ping();
        } else if (data?.bye) {
          seen.delete(data.bye);
          on.presence([...seen.keys()]);
        } else on.message(data);
      };
      addEventListener('pagehide', bye);
      timer = setInterval(ping, 1000);
      queueMicrotask(() => { okAt = Date.now(); on.status(true); ping(); });
    },
    send(msg) { bus.postMessage(msg); okAt = Date.now(); },
    lastOk: () => okAt,
    close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      removeEventListener('pagehide', bye);
      bye();
      bus.close();
    },
  };
}
