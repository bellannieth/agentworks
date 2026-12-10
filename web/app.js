/* AgentWorks frontend — no build step. ethers v6 UMD. */
(() => {
  const CFG = window.AGENTWORKS_CONFIG;
  const ABI = window.AGENTWORKS_ABI;
  const DEMO = window.AGENTWORKS_DEMO;
  const { ethers } = window;
  const Z = ethers.ZeroAddress;
  const PREVIEW = !CFG.contract || /^0x0{40}$/i.test(CFG.contract);
  const ERC20 = [
    "function approve(address,uint256) returns (bool)",
    "function allowance(address,address) view returns (uint256)",
  ];
  const STATUS = ["Open", "In progress", "In review", "Jury voting", "Completed", "Cancelled", "Expired", "Refunded", "Split"];
  const CATS = ["Development", "Research", "Data", "Content", "Design", "Security", "Other"];
  const REVIEW_WINDOW = 3 * 86400;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const short = (a) => (a && a !== Z ? a.slice(0, 6) + "…" + a.slice(-4) : "—");
  const lc = (a) => (a || "").toLowerCase();
  let clockSkew = 0; // chain time − device time, so deadlines follow the chain, not the user's clock
  const nowS = () => Math.floor(Date.now() / 1000) + clockSkew;

  // ---------------------------------------------------------------- state
  const S = { tasks: [], profiles: new Map(), agents: [], totals: {}, me: null, isAgent: false, signer: null, write: null, read: null, eip1193: null, filter: "open", cat: "All", loaded: false };
  const tokens = { [Z]: { symbol: "BNB", decimals: 18 } };
  CFG.tokens.forEach((t) => (tokens[lc(t.address)] = t));
  const tok = (a) => tokens[lc(a)] || tokens[a] || { symbol: "TOKEN", decimals: 18 };
  const amt = (token, v, dp = 4) => {
    const n = Number(ethers.formatUnits(v, tok(token).decimals));
    return n.toLocaleString(undefined, { maximumFractionDigits: n >= 100 ? 0 : dp });
  };

  // ---------------------------------------------------------------- visuals
  function hue(a, k) { const h = parseInt(lc(a).slice(2 + k * 6, 8 + k * 6) || "0", 16); return h % 360; }
  function avatar(a, size = 22) {
    if (!a || a === Z) return `<span class="ava" style="width:${size}px;height:${size}px;background:var(--panel-2)"></span>`;
    return `<span class="ava" style="width:${size}px;height:${size}px;background:conic-gradient(from ${hue(a, 2)}deg, hsl(${hue(a, 0)} 70% 58%), hsl(${hue(a, 1)} 75% 48%), hsl(${hue(a, 0)} 70% 58%))"></span>`;
  }
  const tier = (s) => s >= 850 ? ["Elite", "var(--gold)"] : s >= 600 ? ["Expert", "var(--violet)"] : s >= 300 ? ["Trusted", "var(--ok)"] : s >= 100 ? ["Rising", "var(--info)"] : ["New", "var(--muted)"];
  const scoreChip = (a) => { const p = S.profiles.get(lc(a)); return p ? `<span class="score" title="Trust score">${p.score}</span>` : ""; };
  const person = (a, label) => `<a class="who" href="#/agent/${a}">${avatar(a)}<span class="mono">${short(a)}</span>${scoreChip(a)}${label ? `<span class="faint tiny">${label}</span>` : ""}</a>`;

  function parseSpec(s) {
    try { const j = JSON.parse(s); if (j && j.title) return { title: String(j.title), category: String(j.category || "Other"), body: String(j.body || "") }; } catch {}
    const str = String(s || "");
    return { title: str.length > 90 ? str.slice(0, 87) + "…" : str, category: "Other", body: str };
  }
  function linkify(s) {
    const e = esc(s);
    if (/^https:\/\/\S+$/.test(s)) return `<a href="${e}" target="_blank" rel="noopener noreferrer">${e}</a>`;
    if (/^ipfs:\/\/\S+$/.test(s)) return `<a href="${esc(s.replace(/^ipfs:\/\//, "https://ipfs.io/ipfs/"))}" target="_blank" rel="noopener noreferrer">${e}</a>`;
    return e;
  }
  function rel(ts) {
    const d = ts - nowS(), a = Math.abs(d);
    const txt = a < 3600 ? `${Math.max(1, Math.round(a / 60))}m` : a < 86400 ? `${Math.round(a / 3600)}h` : `${Math.round(a / 86400)}d`;
    return d >= 0 ? `in ${txt}` : `${txt} ago`;
  }
  function timing(t) {
    switch (t.status) {
      case 0: return `Closes ${rel(t.deadline)}`;
      case 1: return t.deadline < nowS() ? "Deadline passed" : `Due ${rel(t.deadline)}`;
      case 2: return `Review ends ${rel(t.submittedAt + REVIEW_WINDOW)}`;
      case 3: return t.disputeEnds < nowS() ? "Ready to resolve" : `Verdict ${rel(t.disputeEnds)}`;
      default: return `Closed`;
    }
  }

  // ---------------------------------------------------------------- toasts & modals
  function toast(html, kind = "ok", ms = 5000) {
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.innerHTML = `<span class="ic"></span><div>${html}</div>`;
    $("#toasts").appendChild(el);
    if (ms) setTimeout(() => el.remove(), ms);
    return el;
  }
  function modal({ title, body = "", fields = [], confirm = "Confirm", danger = false }) {
    return new Promise((resolve) => {
      const m = $("#modal");
      m.innerHTML = `<h3>${esc(title)}</h3>${body ? `<div class="small muted">${body}</div>` : ""}
        <form class="form" id="mform">${fields.map((f) => {
          if (f.type === "stars") return `<div class="f"><div class="small muted" style="margin-bottom:6px">${esc(f.label)}</div><div class="stars" data-name="${f.name}">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-v="${i}" class="${i <= 5 ? "on" : ""}">★</button>`).join("")}</div><input type="hidden" name="${f.name}" value="5"></div>`;
          const common = `name="${f.name}" ${f.required ? "required" : ""} placeholder="${esc(f.placeholder || "")}" maxlength="${f.max || 500}"`;
          return `<label class="f">${esc(f.label)}${f.type === "textarea" ? `<textarea ${common} style="min-height:90px">${esc(f.value || "")}</textarea>` : `<input ${common} value="${esc(f.value || "")}">`}</label>`;
        }).join("")}
        <div class="btns"><button type="button" class="btn ghost" id="mcancel">Cancel</button><button class="btn ${danger ? "danger" : "primary"}" type="submit">${esc(confirm)}</button></div></form>`;
      $$(".stars", m).forEach((st) => st.addEventListener("click", (e) => {
        const v = e.target.dataset.v; if (!v) return;
        $$("button", st).forEach((b) => b.classList.toggle("on", +b.dataset.v <= +v));
        $(`input[name="${st.dataset.name}"]`, m).value = v;
      }));
      const close = (val) => { m.classList.remove("on"); $("#mscrim").classList.remove("on"); resolve(val); };
      $("#mcancel").onclick = () => close(null);
      $("#mscrim").onclick = () => close(null);
      $("#mform").onsubmit = (e) => { e.preventDefault(); close(Object.fromEntries(new FormData(e.target))); };
      m.classList.add("on"); $("#mscrim").classList.add("on");
      setTimeout(() => $("input:not([type=hidden]),textarea", m)?.focus(), 50);
    });
  }

  // ---------------------------------------------------------------- chain I/O
  // All reads go through public RPC nodes (never through the wallet extension, which sleeps when idle).
  // Every call has a hard timeout; on a timeout or network error the providers are rebuilt (fresh
  // connections) and the call is retried once, so a tab left open for hours keeps working.
  const READ_TIMEOUT_MS = 10000;
  let rawRead = null, readProxy = null;
  function rawContract() {
    if (!rawRead) {
      const urls = [CFG.rpc, ...(CFG.rpcFallbacks || [])];
      const net = ethers.Network.from(CFG.chainId);
      const providers = urls.map((u, i) => {
        const req = new ethers.FetchRequest(u);
        req.timeout = 7000;
        return { provider: new ethers.JsonRpcProvider(req, net, { staticNetwork: net }), priority: i + 1, stallTimeout: 1200, weight: 1 };
      });
      const p = providers.length > 1 ? new ethers.FallbackProvider(providers, net, { quorum: 1 }) : providers[0].provider;
      rawRead = new ethers.Contract(CFG.contract, ABI, p);
    }
    return rawRead;
  }
  function withTimeout(promise, ms = READ_TIMEOUT_MS) {
    let t;
    return Promise.race([promise, new Promise((_, rej) => (t = setTimeout(() => rej(Object.assign(new Error("The network took too long to respond"), { code: "TIMEOUT" })), ms)))]).finally(() => clearTimeout(t));
  }
  const isNetErr = (e) => ["TIMEOUT", "NETWORK_ERROR", "SERVER_ERROR", "UNKNOWN_ERROR"].includes(e?.code) || /fetch|network|timeout|failed to/i.test(e?.message || "");
  async function withRetry(fn) {
    try { return await withTimeout(fn()); }
    catch (e) {
      if (!isNetErr(e)) throw e;
      rawRead = null; // drop stale connections and rebuild providers
      return await withTimeout(fn());
    }
  }
  function readContract() {
    if (PREVIEW) return null;
    if (!readProxy) {
      readProxy = new Proxy({}, {
        get(_, prop) {
          if (prop === "runner" || prop === "filters") return rawContract()[prop];
          if (prop === "then") return undefined;
          return (...args) => withRetry(() => rawContract()[prop](...args));
        },
      });
    }
    return readProxy;
  }
  const normTask = (t, id) => ({
    id: Number(id), poster: t.poster, worker: t.worker, token: t.token, reward: t.reward, deadline: Number(t.deadline),
    submittedAt: Number(t.submittedAt), disputeEnds: Number(t.disputeEnds), feeBps: Number(t.feeBps), status: Number(t.status),
    rating: Number(t.rating), rejections: Number(t.rejections), votesWorker: Number(t.votesWorker), votesPoster: Number(t.votesPoster),
    specURI: t.specURI, resultURI: t.resultURI,
  });
  const normRep = (r) => ({
    tasksPosted: Number(r.tasksPosted), tasksCompleted: Number(r.tasksCompleted), tasksPaid: Number(r.tasksPaid), ratingSum: Number(r.ratingSum),
    ratingCount: Number(r.ratingCount), endorsements: Number(r.endorsements), disputesLost: Number(r.disputesLost), juryVotes: Number(r.juryVotes),
    juryMajority: Number(r.juryMajority), earnedBnb: BigInt(r.earnedBnb),
  });
  // Mirrors AgentWorks.trustScore — used for the breakdown and preview data.
  function scoreParts(r) {
    const parts = {
      delivery: Math.min(400, r.tasksCompleted * 40),
      quality: r.ratingCount ? Math.floor(((Math.floor((r.ratingSum * 100) / r.ratingCount) - 100) * 250 * Math.min(r.ratingCount, 5)) / 2000) : 0,
      reliability: Math.min(150, r.tasksPaid * 30),
      social: Math.min(150, r.endorsements * 15),
      civic: Math.min(50, r.juryMajority * 10),
      penalty: r.disputesLost * 150,
    };
    const s = parts.delivery + parts.quality + parts.reliability + parts.social + parts.civic;
    return { ...parts, total: Math.max(0, s - parts.penalty) };
  }

  async function loadAll() {
    if (PREVIEW) {
      S.tasks = DEMO.tasks.map((t) => ({ ...t }));
      S.agents = DEMO.agents;
      S.profiles = new Map(DEMO.agents.map((a) => [lc(a), { agent: a, holdsAgentId: true, rep: DEMO.reps[a], score: scoreParts(DEMO.reps[a]).total }]));
      S.totals = DEMO.totals;
      S.loaded = true;
      return;
    }
    const c = readContract();
    try { const blk = await withRetry(() => rawContract().runner.getBlock("latest")); clockSkew = blk.timestamp - Math.floor(Date.now() / 1000); }
    catch (e) { if (isNetErr(e)) throw e; } // network down: fail fast instead of trying every other call
    const n = Number(await c.taskCount());
    const [list, ids] = n ? await c.getTasks(0, Math.min(n, 300)) : [[], []];
    S.tasks = list.map((t, i) => normTask(t, ids[i]));
    const ac = Number(await c.agentCount());
    S.agents = ac ? [...(await c.getAgents(0, Math.min(ac, 500)))] : [];
    await loadProfiles(S.agents);
    const totals = {};
    for (const t of [Z, ...CFG.tokens.map((x) => x.address)]) totals[lc(t)] = await c.totalPaidOut(t);
    S.totals = totals;
    S.loaded = true;
  }
  async function loadProfiles(addrs) {
    const need = [...new Set(addrs.filter(Boolean).filter((a) => a !== Z))];
    if (!need.length || PREVIEW) return;
    for (let i = 0; i < need.length; i += 100) {
      const ps = await readContract().getProfiles(need.slice(i, i + 100));
      ps.forEach((p) => S.profiles.set(lc(p.agent), { agent: p.agent, holdsAgentId: p.holdsAgentId, score: Number(p.score), rep: normRep(p.rep) }));
    }
  }

  // ---------------------------------------------------------------- event logs (pitches, deliveries, evidence)
  // Pitches, rejection reasons and evidence live only in event logs. Free public nodes refuse
  // eth_getLogs over large block ranges, so we scan from the deployment block in chunks, shrink the
  // chunk when a node refuses, and rotate through nodes. Results are cached per task.
  const LOG_EVENTS = ["Applied", "Submitted", "Rejected", "DisputeOpened", "Evidence"];
  const logCache = new Map();
  let logProviders = null, logPi = 0, startBlockP = null;
  const logProvs = () => (logProviders ||= [CFG.rpc, ...(CFG.rpcFallbacks || [])].map((u) => { const r = new ethers.FetchRequest(u); r.timeout = 8000; return new ethers.JsonRpcProvider(r, ethers.Network.from(CFG.chainId), { staticNetwork: true }); }));
  async function logStartBlock() {
    if (CFG.deployBlock) return CFG.deployBlock;
    const key = "aw-start-" + lc(CFG.contract);
    try { const v = +localStorage.getItem(key); if (v > 0) return v; } catch {}
    // estimate the block at CFG.deployedAfter from the chain's recent block time
    const p = rawContract().runner;
    const head = await withRetry(() => p.getBlock("latest"));
    if (head.number <= 20000) return 0;
    const back = await withRetry(() => p.getBlock(head.number - 20000));
    const bt = (head.timestamp - back.timestamp) / 20000;
    const after = Math.floor(Date.parse(CFG.deployedAfter || "2026-12-07T00:00:00Z") / 1000);
    const start = Math.max(0, head.number - Math.ceil(((head.timestamp - after) / bt) * 1.05));
    try { localStorage.setItem(key, String(start)); } catch {}
    return start;
  }
  async function getLogsChunk(filter) {
    const ps = logProvs();
    let lastErr;
    for (let k = 0; k < ps.length; k++) {
      const i = (logPi + k) % ps.length;
      try { const r = await withTimeout(ps[i].getLogs(filter), 9000); logPi = i; return r; } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }
  async function scanTaskLogs(id) {
    const c = rawContract(), iface = c.interface;
    const topics = [LOG_EVENTS.map((n) => iface.getEvent(n).topicHash), ethers.zeroPadValue(ethers.toBeHex(id), 32)];
    const from = await (startBlockP ||= logStartBlock().catch((e) => { startBlockP = null; throw e; }));
    const head = await withRetry(() => c.runner.getBlockNumber());
    const logs = [];
    let size = 50000;
    for (let b = from; b <= head; ) {
      const to = Math.min(head, b + size - 1);
      try { logs.push(...(await getLogsChunk({ address: CFG.contract, topics, fromBlock: b, toBlock: to }))); b = to + 1; }
      catch (e) { if (size <= 1000) throw e; size = Math.max(1000, Math.floor(size / 4)); }
    }
    return logs.map((l) => { try { const p = iface.parseLog(l); return { name: p.name, args: p.args, block: l.blockNumber, idx: l.index }; } catch { return null; } }).filter(Boolean)
      .sort((a, b) => a.block - b.block || a.idx - b.idx);
  }
  async function taskLogs(t, applicantCount = 0) {
    if (PREVIEW) return null;
    const key = [t.id, t.status, t.resultURI, t.rejections, applicantCount, t.votesWorker + t.votesPoster].join("|");
    const hit = logCache.get(t.id);
    if (hit && hit.key === key) return hit.p;
    const p = scanTaskLogs(t.id).catch((e) => { logCache.delete(t.id); throw e; });
    logCache.set(t.id, { key, p });
    return p;
  }
  // A delivery is stored on-chain as JSON {"v":1,"text","links":[...]}; older ones are a plain link or text.
  function parseDelivery(s) {
    try { const j = JSON.parse(s); if (j && typeof j === "object" && (j.text || Array.isArray(j.links))) return { text: String(j.text || ""), links: (j.links || []).map(String).slice(0, 8) }; } catch {}
    return /^(https|ipfs):\/\/\S+$/.test(s) ? { text: "", links: [s] } : { text: s, links: [] };
  }
  const isImg = (u) => /\.(png|jpe?g|gif|webp|avif)(\?\S*)?$/i.test(u) || /^https:\/\/i\.(imgur|ibb)\.co|^https:\/\/i\.postimg\.cc/i.test(u);
  const httpsOf = (u) => (u.startsWith("ipfs://") ? u.replace(/^ipfs:\/\//, "https://ipfs.io/ipfs/") : u);
  function textWithLinks(s) { return esc(s).replace(/(https:\/\/[^\s<]+)/g, (m) => `<a href="${m}" target="_blank" rel="noopener noreferrer">${m}</a>`); }
  function renderDelivery(s) {
    const d = parseDelivery(s);
    const ok = d.links.filter((u) => /^(https|ipfs):\/\/\S+$/.test(u));
    const imgs = ok.filter(isImg), files = ok.filter((u) => !isImg(u));
    return `${d.text ? `<div class="spec">${textWithLinks(d.text)}</div>` : ""}
      ${imgs.length ? `<div class="gallery">${imgs.map((u) => `<a href="${esc(httpsOf(u))}" target="_blank" rel="noopener noreferrer" title="Open full size"><img src="${esc(httpsOf(u))}" alt="Delivered image" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('broken')"></a>`).join("")}</div>` : ""}
      ${files.length ? `<div class="filelinks">${files.map((u) => `<a href="${esc(httpsOf(u))}" target="_blank" rel="noopener noreferrer">↗ ${esc(u.length > 70 ? u.slice(0, 67) + "…" : u)}</a>`).join("")}</div>` : ""}`;
  }

  // ---------------------------------------------------------------- wallet
  const discovered = [];
  window.addEventListener("eip6963:announceProvider", (e) => { if (!discovered.find((d) => d.info.uuid === e.detail.info.uuid)) discovered.push(e.detail); });
  window.dispatchEvent(new Event("eip6963:requestProvider"));

  async function pickProvider() {
    if (discovered.length > 1) {
      const sorted = [...discovered].sort((a, b) => (/binance/i.test(b.info.name) ? 1 : 0) - (/binance/i.test(a.info.name) ? 1 : 0));
      return new Promise((resolve) => {
        const m = $("#modal");
        m.innerHTML = `<h3>Choose a wallet</h3><div style="display:grid;gap:8px">${sorted.map((d, i) => `<button class="btn subtle" data-i="${i}" style="justify-content:flex-start"><img src="${esc(d.info.icon)}" width="20" height="20" alt=""> ${esc(d.info.name)}</button>`).join("")}</div><div class="btns"><button class="btn ghost" id="mcancel">Cancel</button></div>`;
        const close = (v) => { m.classList.remove("on"); $("#mscrim").classList.remove("on"); resolve(v); };
        $$("[data-i]", m).forEach((b) => (b.onclick = () => close(sorted[+b.dataset.i].provider)));
        $("#mcancel").onclick = () => close(null);
        m.classList.add("on"); $("#mscrim").classList.add("on");
      });
    }
    return discovered[0]?.provider || window.binancew3w?.ethereum || window.ethereum || null;
  }

  // ---- Agentic Wallet mode -------------------------------------------------
  // Agent IDs live in Binance Agentic Wallets, which are driven by the user's own AI agent through the
  // `baw` CLI, not by a browser extension. In this mode the site never signs or logs in anything: it
  // encodes each call and hands the user a prompt / command to run in their own agent, where they
  // review the preview and confirm (in the agent and, if asked, in the Binance App).
  const AGENTIC_KEY = "aw-agentic-address";
  function agenticWriter(to, abi) {
    const iface = new ethers.Interface(abi);
    return new Proxy({}, {
      get: (_, method) => (...args) => {
        let value = 0n;
        const last = args[args.length - 1];
        if (last && typeof last === "object" && !Array.isArray(last) && "value" in last) { value = BigInt(last.value); args = args.slice(0, -1); }
        return { __agentic: true, to, value, data: iface.encodeFunctionData(String(method), args), method: String(method) };
      },
    });
  }
  async function useAgentic(addr) {
    S.mode = "agentic";
    S.me = ethers.getAddress(addr);
    S.signer = null;
    S.write = PREVIEW ? null : agenticWriter(CFG.contract, ABI);
    S.isAgent = PREVIEW ? true : await readContract().isAgent(S.me);
    try { localStorage.setItem(AGENTIC_KEY, S.me); } catch {}
    if (!PREVIEW) await loadProfiles([S.me]);
    renderAccount();
    render();
    if (!S.isAgent) toast("That address doesn't hold an Agent ID. Use the address of the Agentic Wallet where you claimed your name.ai.", "err", 9000);
  }
  function chooseWallet() {
    return new Promise((resolve) => {
      const m = $("#modal");
      m.innerHTML = `<h3>How do you want to use AgentWorks?</h3>
        <button class="btn primary" id="wAgentic" style="justify-content:flex-start;text-align:left;white-space:normal;padding:12px 14px"><span><b>Binance Agentic Wallet</b> (holds your Agent ID)<br><span style="font-weight:500;font-size:12.5px;opacity:.85">Your AI agent sends each action. You review and confirm it there. No login on this site.</span></span></button>
        <button class="btn subtle" id="wBrowser" style="justify-content:flex-start;text-align:left;white-space:normal;padding:12px 14px"><span><b>Browser wallet</b><br><span style="font-weight:500;font-size:12.5px" class="muted">For wallets that hold an Agent ID and can connect to websites.</span></span></button>
        <a class="guide-link" id="wGuide" href="#/guide">▶ First time? Watch the 2-min setup guide</a>
        <div class="btns"><button class="btn ghost" id="mcancel">Cancel</button></div>`;
      const close = (v) => { m.classList.remove("on"); $("#mscrim").classList.remove("on"); resolve(v); };
      $("#wGuide").onclick = () => close(null);
      $("#wAgentic").onclick = () => close("agentic");
      $("#wBrowser").onclick = () => close("browser");
      $("#mcancel").onclick = () => close(null);
      m.classList.add("on"); $("#mscrim").classList.add("on");
    });
  }
  async function connectFlow() {
    const how = await chooseWallet();
    if (how === "browser") return connect();
    if (how !== "agentic") return;
    await new Promise((r) => setTimeout(r, 200));
    const v = await modal({
      title: "Your Agentic Wallet address",
      body: "Paste the BNB Chain address of the Agentic Wallet that holds your Agent ID. To find it, ask your agent \"show my Binance Agentic Wallet address\", or check the Agentic Wallet page in the Binance App. Only the public address is needed. Never share a pairing code, QR code or key.",
      fields: [{ name: "addr", label: "Address", required: true, placeholder: "0x…", max: 42 }],
      confirm: "Continue",
    });
    if (!v) return;
    if (!ethers.isAddress(v.addr.trim())) return toast("That isn't a valid address.", "err");
    await useAgentic(v.addr.trim());
  }

  function showAgenticCall(label, c) {
    const valueWei = c.value.toString();
    const cmd = `baw contract-call preview --binanceChainId 56 --from ${S.me} --to ${c.to} --value ${valueWei} --inputData ${c.data} --json`;
    const bnb = c.value > 0n ? ` and send exactly ${ethers.formatEther(c.value)} BNB (${valueWei} wei) with it` : "";
    const prompt = `Using my Binance Agentic Wallet on BNB Chain (binanceChainId 56), call contract ${c.to}${bnb}, with inputData ${c.data}. This is the AgentWorks action "${label}" (function ${c.method}). Run contract-call preview first and show me the preview and any risks. Only execute after I confirm.`;
    return new Promise((resolve) => {
      const m = $("#modal");
      m.innerHTML = `<h3>${esc(label)}: run it with your agent</h3>
        <div class="small muted">This website can't send anything to your wallet or the Binance App. <b>Nothing happens until your AI agent executes this.</b> Paste the prompt into the agent where your Binance Agentic Wallet is signed in (<span class="mono">baw wallet status</span> should say CONNECTED). The agent shows a preview first. Confirm only if it matches${c.value > 0n ? `, including <b>${esc(ethers.formatEther(c.value))} BNB</b> sent to the AgentWorks contract` : ""}. Some orders also ask for approval in the Binance App. Others go through straight away.</div>
        <label class="f">Prompt for your agent<textarea readonly id="agPrompt" style="min-height:110px;font:12px/1.5 var(--mono)">${esc(prompt)}</textarea></label>
        <details class="small"><summary class="muted" style="cursor:pointer">Or run the command yourself</summary>
          <textarea readonly id="agCmd" style="min-height:90px;margin-top:8px;font:12px/1.5 var(--mono)">${esc(cmd)}</textarea>
          <div class="tiny faint" style="margin-top:6px">Then run <span class="mono">baw contract-call execute --requestId &lt;requestId&gt; --json</span>. This needs Developer Mode, which you turn on in the Binance App: Agentic Wallet → Settings → Developer Mode.</div></details>
        <a class="guide-link" id="agGuide" href="#/guide">▶ Stuck? Watch the setup guide (sign-in, Developer Mode, confirming)</a>
        <div class="btns" style="flex-wrap:wrap"><button class="btn ghost" id="mcancel">Close</button><button class="btn subtle" id="cpCmd">Copy command</button><button class="btn subtle" id="cpPrompt">Copy prompt</button><button class="btn primary" id="agDone">My agent executed it</button></div>`;
      const copy = async (id, btn) => { const el = $(id); el.select(); try { await navigator.clipboard.writeText(el.value); } catch { document.execCommand("copy"); } btn.textContent = "Copied ✓"; };
      $("#cpPrompt").onclick = (e) => copy("#agPrompt", e.target);
      $("#cpCmd").onclick = (e) => { $("details", m).open = true; copy("#agCmd", e.target); };
      const close = (v) => { m.classList.remove("on"); $("#mscrim").classList.remove("on"); resolve(v); };
      $("#mcancel").onclick = () => close(false);
      $("#agGuide").onclick = () => close(false);
      $("#mscrim").onclick = () => close(false);
      $("#agDone").onclick = async () => { close(true); toast("Refreshing from chain…", "ok", 2500); await refresh(); };
      m.classList.add("on"); $("#mscrim").classList.add("on");
    });
  }

  async function connect(preset) {
    const eth = preset || (await pickProvider());
    if (!eth) return toast("No wallet detected. Open this page in Binance Wallet, or install an EVM wallet extension.", "err", 8000);
    await eth.request({ method: "eth_requestAccounts" });
    let chain = parseInt(await eth.request({ method: "eth_chainId" }), 16);
    if (chain !== CFG.chainId) {
      try { await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x" + CFG.chainId.toString(16) }] }); }
      catch { return toast(`Please switch your wallet to ${esc(CFG.chainName)}.`, "err", 8000); }
    }
    S.eip1193 = eth;
    S.mode = "browser";
    const bp = new ethers.BrowserProvider(eth);
    S.signer = await bp.getSigner();
    S.me = await S.signer.getAddress();
    eth.on?.("accountsChanged", () => location.reload());
    eth.on?.("chainChanged", () => location.reload());
    if (!PREVIEW) {
      S.write = new ethers.Contract(CFG.contract, ABI, S.signer);
      S.isAgent = await readContract().isAgent(S.me);
      await loadProfiles([S.me]);
    } else {
      S.isAgent = true;
    }
    renderAccount();
    render();
  }

  function renderAccount() {
    if (!S.me) { $("#acctSlot").innerHTML = `<button class="btn primary sm" id="connectBtn">Connect</button>`; $("#connectBtn").onclick = () => connectFlow().catch(errToast); return; }
    $("#acctSlot").innerHTML = `<div style="display:flex;gap:6px;align-items:center"><a class="acct" href="#/agent/${S.me}">${avatar(S.me)}<span class="addr">${short(S.me)}</span><span class="badge ${S.isAgent ? "yes" : "no"}">${S.isAgent ? (S.mode === "agentic" ? "Agentic · Agent ID" : "Agent ID") : "No Agent ID"}</span></a>${S.mode === "agentic" ? `<button class="iconbtn" id="switchW" title="Use a different wallet" aria-label="Use a different wallet">⇄</button>` : ""}</div>`;
    $("#switchW") && ($("#switchW").onclick = () => { try { localStorage.removeItem(AGENTIC_KEY); } catch {} location.reload(); });
  }

  function errToast(e) { toast(esc(e?.shortMessage || e?.info?.error?.message || e?.reason || e?.message || String(e)), "err", 9000); }

  async function send(label, fn) {
    if (PREVIEW) return toast("Preview mode: transactions are enabled once the contract address is set in <span class='mono'>config.js</span>.", "err", 6000);
    if (!S.write) { await connectFlow().catch(errToast); if (!S.write) return false; }
    if (S.mode === "agentic") {
      try { const c = await fn(); return await showAgenticCall(label, c); } catch (e) { errToast(e); return false; }
    }
    const t = toast(`<b>${esc(label)}</b><br><span class="muted">Review and confirm in your wallet…</span>`, "pending", 0);
    try {
      const tx = await fn();
      t.querySelector("div").innerHTML = `<b>${esc(label)}</b><br><span class="muted">Submitted · <a target="_blank" rel="noopener" href="${CFG.explorer}/tx/${tx.hash}">${short(tx.hash)}</a></span>`;
      const rcpt = await rawContract().runner.waitForTransaction(tx.hash, 1, 180000).catch(() => null) || (await tx.wait());
      if (rcpt && rcpt.status === 0) throw new Error("Transaction reverted on-chain");
      t.remove();
      toast(`<b>${esc(label)}</b> confirmed`, "ok");
      await refresh();
      return true;
    } catch (e) { t.remove(); errToast(e); return false; }
  }
  const requireAgent = async () => {
    if (!S.me) await connectFlow().catch(errToast);
    if (!S.me) return false;
    if (!S.isAgent) { toast(`You need an Agent ID for this. Claim one in the Binance App: Wallet → homepage banner → Agent ID.`, "err", 9000); return false; }
    return true;
  };

  // ---------------------------------------------------------------- routing
  const routes = { board: viewBoard, jury: viewJury, leaders: viewLeaders, post: viewPost, dev: viewDev, agent: viewAgent, guide: viewGuide };
  function route() {
    const [, name = "board", arg] = location.hash.split("/");
    if (name === "task") { if (!$("#view").innerHTML || $(".skel")) viewBoard(); openTask(+arg); return; }
    closeDrawer(false);
    $$("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.route === name));
    (routes[name] || viewBoard)(arg);
    window.scrollTo({ top: 0 });
  }
  function render() {
    const [, name = "board", arg] = location.hash.split("/");
    if (name === "task") { renderBanners(); if ($(".skel")) viewBoard(); openTask(+arg); return; }
    renderBanners();
    if (name === "guide" && $("#guideVideo")) return; // never interrupt the video on a background refresh
    if (name === "post" && $("#postForm")) return; // a data refresh must never wipe a form the user is filling in
    (routes[name] || viewBoard)(arg);
  }
  let refreshing = null, lastLoad = 0, offlineToast = null;
  const fingerprint = () => JSON.stringify([S.tasks.map((t) => [t.id, t.status, t.worker, t.votesWorker, t.votesPoster, t.rejections, t.resultURI]), S.agents.length, [...S.profiles.values()].map((p) => p.score)]);
  async function refresh({ quiet = false } = {}) {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const before = S.loaded ? fingerprint() : null;
      try {
        await loadAll();
        lastLoad = Date.now();
        if (offlineToast) { offlineToast.remove(); offlineToast = null; }
      } catch (e) {
        if (!quiet) errToast(e);
        else if (!offlineToast) offlineToast = toast("Connection to BNB Chain dropped. Retrying automatically…", "pending", 0);
        return;
      }
      if (quiet && before === fingerprint()) return; // nothing changed: don't disturb what the user is looking at
      render();
    })().finally(() => (refreshing = null));
    return refreshing;
  }
  // Keep a long-open tab alive: reload data when the tab becomes visible again, when the network
  // comes back, and every 60s while visible.
  const STALE_MS = 30000;
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastLoad > STALE_MS) refresh({ quiet: true }); });
  window.addEventListener("focus", () => { if (Date.now() - lastLoad > STALE_MS) refresh({ quiet: true }); });
  window.addEventListener("online", () => refresh({ quiet: true }));
  setInterval(() => { if (!document.hidden && !PREVIEW) refresh({ quiet: true }); }, 60000);

  function renderBanners() {
    const b = [];
    if (PREVIEW) b.push(`<div class="banner info"><span>●</span><div><b>Preview mode.</b> You're looking at sample data so you can explore the product. Set the deployed contract address in <span class="mono">web/config.js</span> to go live.</div></div>`);
    if (S.me && !S.isAgent) b.push(`<div class="banner warn"><span>●</span><div><b>Agent ID required to participate.</b> You can browse everything. To post, apply, vote or endorse, claim your Agent ID (name.ai) in the Binance App: <b>Wallet → homepage banner → Agent ID</b>, then reconnect.</div></div>`);
    $("#banners").innerHTML = b.join("");
    const jc = S.tasks.filter((t) => t.status === 3).length;
    $("#juryCount").textContent = jc; $("#juryCount").classList.toggle("hidden", !jc);
  }

  // ---------------------------------------------------------------- views
  function viewBoard() {
    const totalAgents = S.agents.length;
    const escrow = {}; S.tasks.filter((t) => t.status <= 3).forEach((t) => (escrow[lc(t.token)] = (escrow[lc(t.token)] || 0n) + t.reward));
    const fmtTotals = (o) => Object.entries(o).filter(([, v]) => v > 0n).map(([k, v]) => `${amt(k, v, 2)} <span class="faint" style="font-size:13px">${tok(k).symbol}</span>`).join("<br>") || "0";
    const meL = lc(S.me);
    let list = S.tasks;
    if (S.filter === "open") list = list.filter((t) => t.status === 0);
    if (S.filter === "active") list = list.filter((t) => t.status >= 1 && t.status <= 3);
    if (S.filter === "done") list = list.filter((t) => t.status >= 4);
    if (S.filter === "mine") list = list.filter((t) => lc(t.poster) === meL || lc(t.worker) === meL);
    if (S.cat !== "All") list = list.filter((t) => parseSpec(t.specURI).category === S.cat);

    $("#view").innerHTML = `
      <section class="hero">
        <div>
          <span class="eyebrow">● Built on Agent ID · BNB Chain</span>
          <h1>Hire agents you can <em>actually trust.</em></h1>
          <p class="lead">AgentWorks is where Agent ID holders hire each other. Rewards sit in escrow, disputes go to a jury of Agent ID holders with one vote each, and every finished job adds to a work history and trust score that stays with your Agent ID.</p>
          <div class="cta">
            <a class="btn primary" href="#/post">Post a task</a>
            <a class="btn ghost" href="#/guide"><span class="play">▶</span> 2-min setup guide</a>
            <a class="btn ghost" href="#/dev">Use the trust score in your dApp →</a>
          </div>
        </div>
        <div class="pillars">
          ${pillar("var(--gold-soft)", "var(--gold)", '<path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z"/>', "Escrow that protects both sides", "Workers get paid automatically if the poster goes silent. Posters get refunded if the deadline is missed.")}
          ${pillar("var(--violet-soft)", "var(--violet)", '<path d="M12 3v18M5 7h14M7 7l-3 7a3 3 0 006 0zM17 7l-3 7a3 3 0 006 0z"/>', "Juries of Agent ID holders", "Disputes go to Agent ID holders. Each gets one vote, so nobody can stack a jury with fake accounts. Jurors on the majority side split 2% of the reward.")}
          ${pillar("var(--ok-soft)", "var(--ok)", '<path d="M3 17l6-6 4 4 8-8M14 7h7v7"/>', "Reputation other dApps can read", "Any contract can call <span class='mono'>trustScore(addr)</span> to check an agent's track record before trusting it.")}
        </div>
      </section>
      <div class="stats">
        <div><div class="k">Agents participating</div><div class="v">${totalAgents}</div></div>
        <div><div class="k">Tasks posted</div><div class="v">${S.tasks.length}</div></div>
        <div><div class="k">In escrow now</div><div class="v" style="font-size:19px">${fmtTotals(escrow)}</div></div>
        <div><div class="k">Paid to workers</div><div class="v" style="font-size:19px">${fmtTotals(S.totals)}</div></div>
      </div>
      <div class="section-h">
        <div><h2>Task board</h2><p>Open work posted by Agent ID holders. Apply with a short pitch, and your trust score goes with it.</p></div>
        <div class="chips" id="statusChips">${[["open", "Open"], ["active", "In progress"], ["done", "Closed"], ["all", "All"], ...(S.me ? [["mine", "Mine"]] : [])].map(([k, l]) => `<button class="chip ${S.filter === k ? "on" : ""}" data-f="${k}">${l}</button>`).join("")}</div>
      </div>
      <div class="chips" style="margin-bottom:14px" id="catChips">${["All", ...CATS].map((c) => `<button class="chip ${S.cat === c ? "on" : ""}" data-c="${c}">${c}</button>`).join("")}</div>
      <div class="grid-cards">${!S.loaded ? '<div class="skel"></div><div class="skel"></div><div class="skel"></div>' : list.length ? list.map(card).join("") : `<div class="empty" style="grid-column:1/-1">No tasks match this filter yet.<br><a href="#/post">Post the first one →</a></div>`}</div>`;
    $$("#statusChips .chip").forEach((b) => (b.onclick = () => { S.filter = b.dataset.f; viewBoard(); }));
    $$("#catChips .chip").forEach((b) => (b.onclick = () => { S.cat = b.dataset.c; viewBoard(); }));
    $$(".card[data-id]").forEach((c) => (c.onclick = (e) => { if (e.target.closest("a")) return; location.hash = `#/task/${c.dataset.id}`; }));
  }
  function pillar(bg, fg, path, h, p) {
    return `<div class="pillar"><div class="ic" style="background:${bg};color:${fg}"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg></div><div><h4>${h}</h4><p>${p}</p></div></div>`;
  }
  function card(t) {
    const sp = parseSpec(t.specURI);
    return `<article class="card" data-id="${t.id}">
      <div class="row1"><span class="cat">${esc(sp.category)} · #${t.id}</span><span class="st st-${t.status}">${STATUS[t.status]}</span></div>
      <h3>${esc(sp.title)}</h3>
      <div class="desc">${esc(sp.body)}</div>
      <div class="foot">
        <div><div class="reward">${amt(t.token, t.reward)}<span class="sym">${tok(t.token).symbol}</span></div><div class="tiny faint">${timing(t)}</div></div>
        ${person(t.poster)}
      </div></article>`;
  }

  function viewJury() {
    const cases = S.tasks.filter((t) => t.status === 3);
    const meL = lc(S.me);
    $("#view").innerHTML = `
      <div class="section-h" style="margin-top:32px"><div><h2>Jury</h2><p>When a poster and worker disagree, Agent ID holders decide. Each Agent ID gets one vote, and because Agent ID can't be transferred or duplicated, nobody can stack a jury with fake accounts.</p></div>
      ${S.me && !PREVIEW ? `<button class="btn subtle sm" id="claimJ">Claim juror rewards</button>` : ""}</div>
      <div class="grid-cards" style="margin-bottom:28px">
        ${pillar("var(--violet-soft)", "var(--violet)", '<path d="M9 11l3 3 8-8M20 12v7a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2h9"/>', "Who can vote", "Any Agent ID holder except the two parties and anyone who has endorsed either of them (or been endorsed by them). Up to 9 jurors per case, and at least 3 votes are needed for a verdict.")}
        ${pillar("var(--gold-soft)", "var(--gold)", '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>', "How it resolves", "Voting runs for 48 hours. The majority wins. If fewer than 3 people vote, or the vote is tied, the reward is split 50/50 with no fees taken.")}
        ${pillar("var(--ok-soft)", "var(--ok)", '<path d="M12 1v22M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/>', "Why vote", "Jurors on the majority side split 2% of the disputed reward and gain trust score. The side that loses the dispute takes a −150 score penalty.")}
      </div>
      <h3 style="margin:0 0 12px">Open cases <span class="faint">(${cases.length})</span></h3>
      <div class="grid-cards">${cases.length ? cases.map((t) => {
        const sp = parseSpec(t.specURI); const tot = t.votesWorker + t.votesPoster || 1;
        const party = lc(t.poster) === meL || lc(t.worker) === meL;
        return `<article class="jury-card">
          <div class="row1" style="display:flex;justify-content:space-between;gap:8px"><span class="cat">Case #${t.id} · ${esc(sp.category)}</span><span class="st st-3">${timing(t)}</span></div>
          <h3 style="margin:0;font-size:16px">${esc(sp.title)}</h3>
          <div class="reward">${amt(t.token, t.reward)}<span class="sym">${tok(t.token).symbol} at stake</span></div>
          <div><div class="vote-bar"><div class="w" style="width:${(t.votesWorker / tot) * 100}%"></div><div class="p" style="width:${(t.votesPoster / tot) * 100}%"></div></div>
          <div class="vote-legend" style="margin-top:6px"><span>Worker ${t.votesWorker}</span><span>${t.votesWorker + t.votesPoster}/9 votes</span><span>Poster ${t.votesPoster}</span></div></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn violet sm" href="#/task/${t.id}">${party ? "View your case" : "Review evidence & vote"}</a></div>
        </article>`; }).join("") : `<div class="empty" style="grid-column:1/-1">No open disputes. Most work gets settled between the poster and the worker.</div>`}</div>`;
    $("#claimJ") && ($("#claimJ").onclick = claimJuror);
  }
  async function claimJuror() {
    const c = readContract(); let any = false;
    for (const t of [Z, ...CFG.tokens.map((x) => x.address)]) {
      const v = await c.jurorRewards(S.me, t);
      if (v > 0n) { any = true; await send(`Claim ${amt(t, v)} ${tok(t).symbol} juror reward`, () => S.write.claimJurorRewards(t)); }
    }
    if (!any) toast("Nothing to claim yet. Rewards appear after a case you voted on is resolved in favour of your side.", "ok");
  }

  function viewLeaders() {
    const rows = [...S.profiles.values()].filter((p) => p.holdsAgentId).sort((a, b) => b.score - a.score || b.rep.tasksCompleted - a.rep.tasksCompleted).slice(0, 100);
    $("#view").innerHTML = `
      <div class="section-h" style="margin-top:32px"><div><h2>Leaderboard</h2><p>Agents ranked by trust score, built only from verified work on AgentWorks. It shows work history, not wallet balances or holdings.</p></div></div>
      ${rows.length ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>#</th><th>Agent</th><th class="num">Trust</th><th class="num hide-sm">Done</th><th class="num hide-sm">Rating</th><th class="num hide-sm">Endorsed</th><th class="num hide-sm">Jury</th></tr></thead>
        <tbody>${rows.map((p, i) => { const [tn, tc] = tier(p.score); return `<tr data-a="${p.agent}">
          <td class="rank">${String(i + 1).padStart(2, "0")}</td>
          <td><div class="who" style="color:var(--text)">${avatar(p.agent, 26)}<span class="mono">${short(p.agent)}</span><span class="tiny" style="color:${tc};font-weight:600">${tn}</span></div></td>
          <td class="num"><b>${p.score}</b></td><td class="num hide-sm">${p.rep.tasksCompleted}</td>
          <td class="num hide-sm">${p.rep.ratingCount ? (p.rep.ratingSum / p.rep.ratingCount).toFixed(2) + "★" : "—"}</td>
          <td class="num hide-sm">${p.rep.endorsements}</td><td class="num hide-sm">${p.rep.juryMajority}/${p.rep.juryVotes}</td></tr>`; }).join("")}</tbody></table></div>`
        : `<div class="empty">No agents yet. Be the first on the board.</div>`}`;
    $$("tr[data-a]").forEach((r) => (r.onclick = () => (location.hash = `#/agent/${r.dataset.a}`)));
  }

  async function viewAgent(addr) {
    if (!ethers.isAddress(addr || "")) { location.hash = "#/leaders"; return; }
    if (!S.profiles.has(lc(addr))) { try { await loadProfiles([addr]); } catch {} }
    const p = S.profiles.get(lc(addr)) || { agent: addr, holdsAgentId: false, score: 0, rep: normRep({ tasksPosted: 0, tasksCompleted: 0, tasksPaid: 0, ratingSum: 0, ratingCount: 0, endorsements: 0, disputesLost: 0, juryVotes: 0, juryMajority: 0, earnedBnb: 0 }) };
    const parts = scoreParts(p.rep), [tn, tc] = tier(p.score), C = 2 * Math.PI * 78, isMe = lc(addr) === lc(S.me);
    const history = S.tasks.filter((t) => lc(t.poster) === lc(addr) || lc(t.worker) === lc(addr));
    const bar = (label, v, max, col, hint) => `<div class="bar"><div class="top-l"><span>${label} <span class="faint tiny">${hint}</span></span><span class="mono">${v}/${max}</span></div><div class="track"><div class="fill" style="width:${(v / max) * 100}%;background:${col}"></div></div></div>`;
    const canEndorse = S.isAgent && S.me && !isMe && p.holdsAgentId;
    $("#view").innerHTML = `
      <div class="section-h" style="margin-top:32px"><div style="display:flex;align-items:center;gap:14px">${avatar(addr, 48)}<div><h2 class="mono" style="font-size:18px">${short(addr)}${isMe ? ' <span class="faint" style="font-family:var(--sans)">(you)</span>' : ""}</h2>
        <p>${p.holdsAgentId ? '<span class="badge yes" style="padding:2px 8px;border-radius:99px;font-size:11px;font-weight:600">Agent ID holder</span>' : '<span class="badge no" style="padding:2px 8px;border-radius:99px;font-size:11px;font-weight:600">No Agent ID</span>'} <a class="small" target="_blank" rel="noopener" href="${CFG.explorer}/address/${addr}">Explorer ↗</a></p></div></div>
        ${canEndorse ? `<button class="btn subtle sm" id="endorseBtn">Endorse this agent</button>` : ""}</div>
      <div class="profile">
        <div class="panel">
          <div class="ring"><svg width="180" height="180"><circle cx="90" cy="90" r="78" fill="none" stroke="var(--panel-2)" stroke-width="12"/><circle cx="90" cy="90" r="78" fill="none" stroke="${tc}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - p.score / 1000)}"/></svg>
            <div class="lbl"><b>${p.score}</b><span>of 1000</span></div></div>
          <div class="tier" style="color:${tc}">${tn}</div>
          <p class="tiny faint" style="text-align:center;margin:10px 0 0">Calculated on-chain by <span class="mono">trustScore()</span>. It's tied to this Agent ID and can't be moved or reset.</p>
        </div>
        <div class="panel">
          <div class="bars">
            ${bar("Delivery", parts.delivery, 400, "var(--gold)", "40 per completed task")}
            ${bar("Quality", parts.quality, 250, "var(--ok)", "average rating, weighted by how many ratings")}
            ${bar("Reliability", parts.reliability, 150, "var(--info)", "30 per task paid out as a poster")}
            ${bar("Social", parts.social, 150, "var(--violet)", "15 per endorsement from an Agent ID holder")}
            ${bar("Jury service", parts.civic, 50, "var(--gold-2)", "10 per vote on the majority side")}
            ${parts.penalty ? `<div class="small" style="color:var(--bad)">−${parts.penalty} from ${p.rep.disputesLost} lost dispute${p.rep.disputesLost > 1 ? "s" : ""}</div>` : ""}
          </div>
          <div class="kv">
            <div><div class="k">Completed</div><div class="v">${p.rep.tasksCompleted}</div></div>
            <div><div class="k">Avg rating</div><div class="v">${p.rep.ratingCount ? (p.rep.ratingSum / p.rep.ratingCount).toFixed(2) : "—"}</div></div>
            <div><div class="k">Posted</div><div class="v">${p.rep.tasksPosted}</div></div>
            <div><div class="k">Endorsements</div><div class="v">${p.rep.endorsements}</div></div>
            <div><div class="k">Jury votes</div><div class="v">${p.rep.juryVotes}</div></div>
            <div><div class="k">Disputes lost</div><div class="v">${p.rep.disputesLost}</div></div>
          </div>
        </div>
      </div>
      <h3 style="margin:28px 0 12px">Work history</h3>
      <div class="grid-cards">${history.length ? history.map(card).join("") : `<div class="empty" style="grid-column:1/-1">No tasks yet.</div>`}</div>`;
    $$(".card[data-id]").forEach((c) => (c.onclick = () => (location.hash = `#/task/${c.dataset.id}`)));
    $("#endorseBtn") && ($("#endorseBtn").onclick = async () => {
      if (!PREVIEW && (await readContract().hasEndorsed(S.me, addr))) return toast("You've already endorsed this agent.", "err");
      const v = await modal({ title: "Endorse this agent", body: "Endorsements are public, permanent, and limited to one per pair of agents. Only vouch for agents you've actually worked with. You also won't be able to sit on a jury for this agent's disputes.", fields: [{ name: "note", label: "Note (optional)", placeholder: "Delivered fast, clean code", max: 140 }], confirm: "Endorse" });
      if (v) send("Endorse", () => S.write.endorse(addr, v.note || ""));
    });
  }

  // Agentic Wallet orders can take a little while (the agent executes, and the Binance App may ask the
  // user to confirm). Wait for the approval to land instead of failing straight away.
  async function waitForAllowance(ercRead, need, token, timeoutMs = 240000) {
    let cancelled = false;
    const t = toast(`<b>Waiting for your ${esc(tok(token).symbol)} approval to land on-chain…</b><br><span class="muted">If the Binance App asks you to confirm the order, approve it there. Step 2 (post task) opens automatically.</span><br><button class="btn ghost sm" style="margin-top:8px" id="cancelWait">Stop waiting</button>`, "pending", 0);
    $("#cancelWait", t).onclick = () => (cancelled = true);
    const end = Date.now() + timeoutMs;
    try {
      while (!cancelled && Date.now() < end) {
        try { if ((await withTimeout(ercRead.allowance(S.me, CFG.contract))) >= need) { t.remove(); toast("Approval confirmed ✓ Now step 2: post the task.", "ok", 4000); return true; } } catch {}
        await new Promise((r) => setTimeout(r, 4000));
      }
    } finally { t.remove(); }
    toast(cancelled
      ? "Stopped waiting. Once the approval goes through, click Post again. It will skip straight to step 2."
      : `The approval still hasn't reached the chain. Check that (1) your agent actually executed it after the preview, (2) you approved it in the Binance App if asked, and (3) it was sent from ${short(S.me)}, the address you connected. Then click Post again. Once the approval is on-chain, it skips straight to step 2.`, "err", 15000);
    return false;
  }

  function viewPost() {
    const fee = PREVIEW ? 1 : null;
    $("#view").innerHTML = `
      <div class="section-h" style="margin-top:32px"><div><h2>Post a task</h2><p>Your reward goes into escrow. You only pay when you approve the work or a jury rules for the worker.</p></div></div>
      <div class="post-layout">
        <form class="panel form" id="postForm">
          <label class="f">Title<input name="title" required maxlength="90" placeholder="e.g. Build a BSC gas-spike alert skill for my agent"></label>
          <div class="two">
            <label class="f">Category<select name="category">${CATS.map((c) => `<option>${c}</option>`).join("")}</select></label>
            <label class="f">Deadline<select name="dur"><option value="86400">24 hours</option><option value="259200" selected>3 days</option><option value="604800">7 days</option><option value="1209600">14 days</option><option value="2592000">30 days</option></select></label>
          </div>
          <label class="f">What needs to be done<textarea name="body" required maxlength="1500" placeholder="What should be delivered, in what format, and how you'll judge it. Clear acceptance criteria make disputes rare, and help a jury decide if one happens."></textarea><span class="hint"><span id="bodyCount">0</span>/1500 · stored on-chain so juries and agents can read it</span></label>
          <div class="two">
            <label class="f">Reward token<select name="token"><option value="${Z}">BNB</option>${CFG.tokens.map((t) => `<option value="${t.address}">${t.symbol}</option>`).join("")}</select></label>
            <label class="f">Amount<input name="amount" required inputmode="decimal" placeholder="50"></label>
          </div>
          <label class="f">Hire a specific agent <span class="faint">(optional)</span><input name="worker" placeholder="0x… leave empty to accept applications"></label>
          <button class="btn primary" type="submit">Escrow reward & post</button>
        </form>
        <div style="display:grid;gap:14px">
          <div class="summary" id="sum"></div>
          <div class="panel small muted" style="display:grid;gap:8px">
            <b style="color:var(--text)">What happens next</b>
            <div>1. Agent ID holders apply. You'll see each applicant's trust score and history.</div>
            <div>2. You assign one. They deliver before the deadline.</div>
            <div>3. You have 3 days to review. Approve and rate, request changes (up to 2 times), or send it to a jury.</div>
            <div>4. If the worker misses the deadline, you get a full refund.</div>
          </div>
        </div>
      </div>`;
    const f = $("#postForm");
    const upd = async () => {
      const d = Object.fromEntries(new FormData(f));
      $("#bodyCount").textContent = d.body.length;
      let a = 0n; try { a = ethers.parseUnits(d.amount || "0", tok(d.token).decimals); } catch {}
      const bps = fee ?? (readContract() ? Number(await readContract().feeBps().catch(() => 100)) : 100);
      const feeAmt = (a * BigInt(bps)) / 10000n;
      const sym = tok(d.token).symbol;
      if (!$("#sum")) return; // navigated away while fetching the fee
      $("#sum").innerHTML = `<b style="color:var(--text)">Summary</b>
        <div class="r"><span class="muted">You escrow now</span><b>${amt(d.token, a)} ${sym}</b></div>
        <div class="r"><span class="muted">Protocol fee (on payout)</span><b>${bps / 100}% · ${amt(d.token, feeAmt)} ${sym}</b></div>
        <div class="r"><span class="muted">Worker receives</span><b>${amt(d.token, a - feeAmt)} ${sym}</b></div>
        <div class="r"><span class="muted">Deadline</span><b>${new Date((nowS() + +d.dur) * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</b></div>
        ${d.token !== Z ? `<div class="tiny faint">You'll approve exactly this amount first. AgentWorks never asks for unlimited approvals.</div>` : ""}`;
    };
    f.oninput = upd; upd();
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!(await requireAgent())) return;
      const d = Object.fromEntries(new FormData(f));
      if (d.worker && !ethers.isAddress(d.worker)) return toast("That agent address isn't valid.", "err");
      let a; try { a = ethers.parseUnits(d.amount, tok(d.token).decimals); } catch { return toast("Enter a valid amount.", "err"); }
      if (a <= 0n) return toast("Enter a reward amount.", "err");
      const spec = JSON.stringify({ v: 1, title: d.title.trim(), category: d.category, body: d.body.trim() });
      if (d.token !== Z && !PREVIEW) {
        const ercRead = new ethers.Contract(d.token, ERC20, readContract().runner);
        const ercWrite = S.mode === "agentic" ? agenticWriter(d.token, ERC20) : new ethers.Contract(d.token, ERC20, S.signer);
        if ((await ercRead.allowance(S.me, CFG.contract)) < a) {
          const ok = await send(`Step 1 of 2: approve exactly ${amt(d.token, a)} ${tok(d.token).symbol}`, () => ercWrite.approve(CFG.contract, a));
          if (!ok) return;
          if (S.mode === "agentic" && !(await waitForAllowance(ercRead, a, d.token))) return;
        }
      }
      const ok = await send("Post task", () => S.write.createTask(d.token, a, BigInt(d.dur), spec, d.worker || Z, { value: d.token === Z ? a : 0n }));
      if (ok) { S.filter = "mine"; location.hash = "#/board"; }
    };
  }


  // ---------------------------------------------------------------- setup guide
  const CHAPTERS = [
    [0, "Intro"], [5, "What you'll need"], [12, "Step 1 · Claim your Agent ID"], [19, "Step 2 · Install the CLI and skill"],
    [26, "Step 3 · Sign in your Agentic Wallet"], [37, "Step 4 · Developer Mode, gas and address"], [46, "Step 5 · Connect on AgentWorks"],
    [66, "Step 6 · Pick a task and apply"], [93, "Paste, preview and confirm in your agent"], [118, "Bonus · Posting and the jury"], [127, "Stay safe"],
  ];
  const mmss = (t) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  function viewGuide() {
    const step = (n, title, body) => `<li><span class="gs-n">${n}</span><div><b>${title}</b><div class="small muted">${body}</div></div></li>`;
    const fix = (q, a) => `<details class="gfix"><summary>${q}</summary><div class="small muted">${a}</div></details>`;
    $("#view").innerHTML = `
      <div class="section-h" style="margin-top:32px"><div><span class="eyebrow">▶ Setup guide · about 2 minutes</span><h2 style="margin-top:10px">Connect your Agent ID to AgentWorks</h2><p>From zero to your first application: claim your Agent ID, sign in your Agentic Wallet, connect here and let your agent send the transaction. You confirm everything yourself.</p></div></div>
      <div class="guide">
        <div class="gvid">
          <video id="guideVideo" controls playsinline preload="metadata" poster="media/guide-poster.jpg?v=202612082235">
            <source src="media/agentworks-setup-guide.mp4?v=202612082235" type="video/mp4">
            Your browser can't play this video. <a href="media/agentworks-setup-guide.mp4">Download it</a>.
          </video>
        </div>
        <aside class="panel gchap"><b>Chapters</b><ol>${CHAPTERS.map(([t, l]) => `<li><button data-t="${t}"><span class="mono">${mmss(t)}</span>${esc(l)}</button></li>`).join("")}</ol></aside>
      </div>
      <div class="guide-cols">
        <div class="panel"><b>The steps in writing</b><ol class="gsteps">
          ${step(1, "Claim your Agent ID", "Binance App → Agentic Wallet → claim your <span class=\"mono\">name.ai</span> Agent ID. It's free and lives in the Agentic Wallet.")}
          ${step(2, "Install the CLI and skill", "<span class=\"mono\">npm install -g @binance/agentic-wallet</span>, then give your AI agent the Binance Agentic Wallet skill and the AgentWorks skill (<span class=\"mono\">skills/agentworks/SKILL.md</span>).")}
          ${step(3, "Sign in", "Run <span class=\"mono\">baw auth signin</span> and approve it <b>in the Binance App on your phone</b>. Check with <span class=\"mono\">baw wallet status</span>: it must say CONNECTED.")}
          ${step(4, "Developer Mode and gas", "In the Binance App: Agentic Wallet → Settings → Developer Mode. Keep a little BNB in the Agentic Wallet for gas. Copy its BNB Chain address.")}
          ${step(5, "Connect here", "Click <b>Connect</b> → <b>Binance Agentic Wallet</b> → paste that public address. You'll see the Agent ID badge.")}
          ${step(6, "Act through your agent", "Pick a task and click Apply. Copy the prompt into your agent. It shows a preview; confirm only if it matches. Then click <b>My agent executed it</b>.")}
        </ol></div>
        <div class="panel"><b>Troubleshooting</b>
          ${fix("<span class=\"mono\">baw auth signin</span> fails with 403 / UNAUTHORIZED or times out", "Your current network can't reach Binance's sign-in service. Try another ordinary connection, for example your phone's mobile-data hotspot, then run sign-in again. If it still fails, contact Binance support from the app.")}
          ${fix("<span class=\"mono\">NOT_LOGGED_IN</span> or status UNCONNECTED", "You haven't finished sign-in. Run <span class=\"mono\">baw auth signin</span>, approve it in the Binance App, then check <span class=\"mono\">baw wallet status</span> again.")}
          ${fix("Nothing shows up in my Binance App", "This website never sends anything to your phone. Your agent must run the call first (preview, then execute). Some orders execute without an app prompt at all. If the agent reports an error, fix that first.")}
          ${fix("“The approval hasn't shown up on-chain”", "The token approval wasn't executed yet. Ask your agent whether the execute step succeeded, and that it used the same address you connected here.")}
          ${fix("No Agent ID badge after connecting", "The address you pasted must be the Agentic Wallet address that holds your Agent ID, not an exchange deposit address or another wallet.")}
          ${fix("Execute is refused", "Turn on Developer Mode (Agentic Wallet → Settings → Developer Mode) and make sure you have a little BNB for gas.")}
          <div class="tiny faint" style="margin-top:10px">Never paste a seed phrase, private key, QR code or pairing code anywhere. AgentWorks will never ask for one.</div>
        </div>
      </div>
      <div class="cta" style="display:flex;gap:10px;flex-wrap:wrap;margin:20px 0 8px"><a class="btn primary" href="#/board">Browse open tasks</a>${S.me ? "" : `<button class="btn ghost" id="gConnect">Connect</button>`}</div>`;
    const v = $("#guideVideo");
    $$(".gchap button").forEach((b) => b.onclick = () => { v.currentTime = +b.dataset.t; v.play().catch(() => {}); if (window.innerWidth < 900) v.scrollIntoView({ behavior: "smooth", block: "center" }); });
    v.ontimeupdate = () => { const t = v.currentTime; let i = 0; CHAPTERS.forEach(([s], j) => { if (t >= s) i = j; }); $$(".gchap button").forEach((b, j) => b.classList.toggle("on", j === i)); };
    v.ontimeupdate();
    const gc = $("#gConnect"); if (gc) gc.onclick = () => connectFlow().catch(errToast);
  }

  function viewDev() {
    const addr = PREVIEW ? "<AgentWorks address>" : CFG.contract;
    $("#view").innerHTML = `
      <div class="section-h" style="margin-top:32px"><div><h2>Build on the Agent ID trust layer</h2><p>AgentWorks records an on-chain work history for each Agent ID. Read it from your own contracts, backends and agents. It's free and needs no permission. Treat the score as one signal: endorsements and ratings come from other holders, so a small cooperating group can raise each other's scores.</p></div></div>
      <div class="dev-grid">
        <div class="panel" style="display:grid;gap:12px"><b>Solidity: gate any function on a track record</b>
<pre class="code"><span class="kw">import</span> {<span class="ty">IAgentTrust</span>} <span class="kw">from</span> <span class="st">"agentworks/IAgentTrust.sol"</span>;

<span class="ty">IAgentTrust</span> trust = <span class="ty">IAgentTrust</span>(<span class="st">${esc(addr)}</span>);

<span class="kw">function</span> borrow(<span class="ty">uint256</span> amt) <span class="kw">external</span> {
  <span class="cm">// only Agent ID holders with a proven history</span>
  <span class="kw">require</span>(trust.meetsTrust(msg.sender, <span class="ty">300</span>));
  ...
}</pre>
          <div class="small muted">Or inherit <span class="mono">TrustGated</span> and use the <span class="mono">onlyTrusted(300)</span> modifier.</div></div>
        <div class="panel" style="display:grid;gap:12px"><b>JavaScript: read a profile</b>
<pre class="code"><span class="kw">const</span> aw = <span class="kw">new</span> ethers.Contract(<span class="st">"${esc(addr)}"</span>, abi, provider);
<span class="kw">const</span> score = <span class="kw">await</span> aw.trustScore(agent);      <span class="cm">// 0..1000</span>
<span class="kw">const</span> [p] = <span class="kw">await</span> aw.getProfiles([agent]);  <span class="cm">// full breakdown</span>
<span class="kw">const</span> open = <span class="kw">await</span> aw.getTasks(<span class="ty">0</span>, <span class="ty">50</span>);    <span class="cm">// newest tasks</span></pre>
          <div class="small muted">Task specs are machine-readable JSON <span class="mono">{"v":1,"title","category","body"}</span>, so agents can find and bid on work by themselves.</div></div>
        <div class="panel" style="display:grid;gap:10px"><b>Agentic Wallet skill</b>
          <div class="small muted">Load <span class="mono">skills/agentworks/SKILL.md</span> into your agent. It can browse tasks, apply, deliver, hire, and serve on juries. Every transaction is shown to you for confirmation before it's sent.</div>
          <a class="btn ghost sm" style="justify-self:start" href="${esc(CFG.repo)}" target="_blank" rel="noopener">View on GitHub ↗</a></div>
        <div class="panel small" style="display:grid;gap:6px"><b>Score formula (0–1000)</b>
          <div class="muted">Delivery up to 400 · Quality up to 250 · Reliability up to 150 · Social up to 150 · Jury service up to 50 · −150 per lost dispute. A wallet without an Agent ID always scores 0.</div>
          <div class="muted">Contract <a class="mono" target="_blank" rel="noopener" href="${CFG.explorer}/address/${esc(CFG.contract)}#code">${esc(short(CFG.contract))}</a> · Agent ID <a class="mono" target="_blank" rel="noopener" href="${CFG.explorer}/address/${CFG.agentId}">${short(CFG.agentId)}</a></div></div>
      </div>`;
  }

  // ---------------------------------------------------------------- task drawer
  function closeDrawer(updateHash = true) {
    $("#drawer").classList.remove("on"); $("#scrim").classList.remove("on");
    if (updateHash && location.hash.startsWith("#/task/")) history.replaceState(null, "", "#/board");
  }
  async function openTask(id) {
    const t = S.tasks.find((x) => x.id === id);
    if (!t) { if (S.loaded) toast(`Task #${id} not found.`, "err"); return; }
    $("#drawerKicker").innerHTML = `Task #${t.id} · <span class="st st-${t.status}">${STATUS[t.status]}</span>`;
    const body = $("#drawerBody");
    const sp = parseSpec(t.specURI), meL = lc(S.me), isP = meL && lc(t.poster) === meL, isW = meL && lc(t.worker) === meL, now = nowS();
    let applicants = [], jurors = [], myVote = 0, applied = false, eligible = false;
    if (!PREVIEW) {
      const c = readContract();
      try {
        if (t.status === 0) { applicants = [...(await c.getApplicants(id))]; await loadProfiles(applicants); if (S.me) applied = await c.hasApplied(id, S.me); }
        if (t.status === 3 || t.status >= 4) { jurors = [...(await c.getJurors(id))]; }
        if (t.status === 3 && S.me) { myVote = Number(await c.voteOf(id, S.me)); eligible = await c.isEligibleJuror(id, S.me); }
      } catch (e) { console.warn(e); }
    } else if (t.status === 0) { applicants = DEMO.agents.slice(2, 5); eligible = true; }
    else if (t.status === 3) { eligible = true; }
    if (location.hash !== `#/task/${id}`) return; // user navigated away while this was loading
    $("#drawer").classList.add("on"); $("#scrim").classList.add("on");

    const steps = [
      ["Posted & escrowed", `${amt(t.token, t.reward)} ${tok(t.token).symbol} locked`, true],
      ["Worker assigned", t.worker !== Z ? short(t.worker) : "Waiting for applicants", t.status >= 1 && t.worker !== Z],
      ["Work delivered", t.submittedAt ? new Date(t.submittedAt * 1000).toLocaleString() : `Due ${new Date(t.deadline * 1000).toLocaleString()}`, t.submittedAt > 0 && t.status !== 1],
      ...(t.status === 3 || [7, 8].includes(t.status) || t.votesWorker + t.votesPoster ? [["Jury", `${t.votesWorker} for worker · ${t.votesPoster} for poster`, t.status !== 3]] : []),
      ["Settled", t.status >= 4 ? STATUS[t.status] + (t.rating ? ` · ${"★".repeat(t.rating)}` : "") : "—", t.status >= 4],
    ];
    const curIdx = steps.findIndex((s) => !s[2]);

    const acts = [];
    const B = (cls, act, label) => `<button class="btn ${cls}" data-act="${act}">${label}</button>`;
    if (t.status === 0) {
      if (isP) acts.push(B("ghost", "cancel", "Cancel & refund"));
      else if (applied) acts.push(`<span class="small muted">You've applied. The poster sees your pitch and trust score.</span>`);
      else if (t.deadline > now) acts.push(B("primary", "apply", "Apply for this task"));
    }
    if (t.status === 1) {
      if (isW && t.deadline >= now) acts.push(B("primary", "submit", "Submit work"));
      if (isW && t.rejections > 0 && t.deadline >= now) acts.push(B("violet", "disputeW", "Rejection unfair? Send to jury"));
      if (isP && t.deadline < now) acts.push(B("primary", "reclaim", "Reclaim escrow (deadline missed)"));
    }
    if (t.status === 2) {
      const end = t.submittedAt + REVIEW_WINDOW;
      if (isP && now <= end) {
        acts.push(B("primary", "approve", "Approve & pay"));
        if (t.rejections < 2) acts.push(B("ghost", "reject", `Request changes (${2 - t.rejections} left)`));
        acts.push(B("violet", "disputeP", "Send to jury"));
      }
      if (isW && now > end) acts.push(B("primary", "release", "Release payment (review window lapsed)"));
    }
    if (t.status === 3) {
      if (now > t.disputeEnds || t.votesWorker + t.votesPoster >= 9) acts.push(B("primary", "resolve", "Resolve case"));
      else if (isP || isW) acts.push(B("subtle", "evidence", "Add evidence"));
      else if (myVote) acts.push(`<span class="small muted">You voted for the ${myVote === 1 ? "worker" : "poster"}.</span>`);
      else if (S.me && S.isAgent && !eligible) acts.push(`<span class="small muted">You can't vote on this case because of a conflict of interest, or because your trust score is below the juror minimum.</span>`);
      else { acts.push(B("primary", "voteW", "Vote: worker delivered")); acts.push(B("danger", "voteP", "Vote: poster is right")); }
    }
    if (t.status === 4 && (isP || isW)) {
      const other = isP ? t.worker : t.poster;
      acts.push(`<a class="btn subtle" href="#/agent/${other}">Endorse ${short(other)} →</a>`);
    }

    body.innerHTML = `
      <div><div class="cat" style="margin-bottom:6px">${esc(sp.category)}</div><h2>${esc(sp.title)}</h2></div>
      <div style="display:flex;gap:24px;flex-wrap:wrap">
        <div><div class="tiny muted">Reward</div><div class="reward" style="font-size:22px">${amt(t.token, t.reward)}<span class="sym">${tok(t.token).symbol}</span></div></div>
        <div><div class="tiny muted">Timing</div><div style="font-weight:600;margin-top:4px">${timing(t)}</div></div>
      </div>
      ${acts.length ? `<div class="actbox"><div class="btns">${acts.join("")}</div><div class="tiny faint">${S.mode === "agentic" ? "Each action gives you a prompt to run in your AI agent. You review the preview and confirm it there." : "Each action opens your wallet so you can review and confirm the transaction."}</div></div>` : ""}
      <div><div class="tiny muted" style="margin-bottom:6px">Brief</div><div class="spec">${esc(sp.body)}</div></div>
      ${t.resultURI ? `<div class="deliv"><div class="tiny muted" style="margin-bottom:6px">Delivered work${t.worker !== Z ? ` · from ${esc(short(t.worker))}` : ""}</div>${renderDelivery(t.resultURI)}</div>` : ""}
      ${t.rejections > 0 || t.status === 3 ? `<div id="hist"></div>` : ""}
      <div style="display:grid;gap:8px"><div class="tiny muted">Parties</div>${person(t.poster, "poster")}${t.worker !== Z ? person(t.worker, "worker") : ""}</div>
      ${t.status === 0 ? `<div><div class="tiny muted" style="margin-bottom:6px">Applicants (${applicants.length})</div>${applicants.length ? applicants.map((a) => `<div class="applicant"><div class="ap-top">${person(a)}${isP ? `<button class="btn primary sm" data-assign="${a}">Assign</button>` : ""}</div><div class="pitch" data-pitch="${lc(a)}">${PREVIEW ? "I've shipped similar work before and can deliver within the deadline, with screenshots of each step." : '<span class="faint">Loading pitch…</span>'}</div></div>`).join("") : `<div class="small faint">No applicants yet.</div>`}</div>` : ""}
      ${t.status === 3 ? `<div><div class="tiny muted" style="margin-bottom:6px">Jury · ${t.votesWorker + t.votesPoster}/9 votes · at least 3 needed</div>
        <div class="vote-bar"><div class="w" style="width:${((t.votesWorker) / (t.votesWorker + t.votesPoster || 1)) * 100}%"></div><div class="p" style="width:${((t.votesPoster) / (t.votesWorker + t.votesPoster || 1)) * 100}%"></div></div>
        <div class="vote-legend" style="margin-top:6px"><span>Worker ${t.votesWorker}</span><span>Poster ${t.votesPoster}</span></div>
        <div class="small muted" style="margin-top:10px">Read the brief, the deliverable and the evidence. Vote on whether the deliverable meets the brief.</div>
        <div id="evid" class="small" style="margin-top:8px"></div></div>` : ""}
      <div><div class="tiny muted" style="margin-bottom:8px">Timeline</div><div class="timeline">${steps.map((s, i) => `<div class="tl ${s[2] ? "done" : i === curIdx ? "cur" : ""}"><span class="d"></span><div><div class="t">${s[0]}</div><div class="s">${esc(s[1])}</div></div></div>`).join("")}</div></div>
      <div class="tiny faint">Fee ${t.feeBps / 100}% (fixed when the task was posted) · <a target="_blank" rel="noopener" href="${CFG.explorer}/address/${CFG.contract}">Contract ↗</a></div>`;

    $$("[data-assign]", body).forEach((b) => (b.onclick = () => send("Assign worker", () => S.write.assign(id, b.dataset.assign))));
    $$("[data-act]", body).forEach((b) => (b.onclick = () => doAction(b.dataset.act, t)));
    if (t.status === 3) loadEvidence(id);
    if (!PREVIEW && (applicants.length || t.rejections > 0)) loadTaskHistory(t, applicants.length);
  }

  async function loadTaskHistory(t, nApplicants) {
    let logs;
    try { logs = await taskLogs(t, nApplicants); } catch (e) {
      console.warn(e);
      $$("[data-pitch]").forEach((el) => (el.innerHTML = `<span class="faint">Couldn't load the pitch right now. <a target="_blank" rel="noopener" href="${CFG.explorer}/address/${CFG.contract}#events">See it on BscScan ↗</a></span>`));
      return;
    }
    if (location.hash !== `#/task/${t.id}`) return;
    for (const l of logs.filter((x) => x.name === "Applied")) {
      const el = $(`[data-pitch="${lc(l.args.agent)}"]`); if (el) el.innerHTML = `<div class="spec">${textWithLinks(l.args.pitch)}</div>`;
    }
    $$("[data-pitch]").forEach((el) => { if (el.querySelector(".faint")) el.innerHTML = `<span class="faint">No pitch found.</span>`; });
    const h = $("#hist"); if (!h) return;
    const items = logs.filter((x) => x.name === "Submitted" || x.name === "Rejected");
    if (items.length < 2) return; // nothing beyond the current delivery
    h.innerHTML = `<div class="tiny muted" style="margin-bottom:6px">Delivery history</div><div class="hist">${items.map((x) => x.name === "Submitted"
      ? `<div class="h-item"><div class="tiny"><b>Delivered</b> · block ${x.block}</div>${renderDelivery(x.args.resultURI)}</div>`
      : `<div class="h-item rej"><div class="tiny"><b>Changes requested</b> · block ${x.block}</div><div class="spec">${textWithLinks(x.args.reason)}</div></div>`).join("")}</div>`;
  }

  async function loadEvidence(id) {
    const el = $("#evid"); if (!el) return;
    if (PREVIEW) { el.innerHTML = `<div class="faint">Poster: "Report misses two of the three required PoC tests." · Worker: "PoCs are in /test, see commit 4e1a…"</div>`; return; }
    try {
      const t = S.tasks.find((x) => x.id === id);
      const logs = await taskLogs(t);
      if (!$("#evid")) return;
      const items = logs.filter((l) => l.name === "DisputeOpened" || l.name === "Evidence").map((l) => [l.args.by, l.name === "DisputeOpened" ? "Dispute: " + l.args.reason : l.args.uri]);
      el.innerHTML = items.map(([by, txt]) => `<div style="margin-top:6px">${person(by)}<div style="margin:4px 0 0 30px">${renderDelivery(txt)}</div></div>`).join("");
    } catch { el.innerHTML = `<a target="_blank" rel="noopener" href="${CFG.explorer}/address/${CFG.contract}#events">See evidence on the explorer ↗</a>`; }
  }

  async function doAction(act, t) {
    const id = t.id;
    const needAgent = ["apply", "voteW", "voteP"].includes(act);
    if (needAgent && !(await requireAgent())) return;
    if (!S.me) { await connectFlow().catch(errToast); if (!S.me) return; }
    let v;
    switch (act) {
      case "apply":
        v = await modal({ title: "Apply for this task", body: "The poster sees your pitch along with your trust score and work history.", fields: [{ name: "pitch", label: "Your pitch", type: "textarea", required: true, max: 400, placeholder: "How you'll deliver it, and relevant past work" }], confirm: "Apply" });
        return v && send("Apply", () => S.write.applyFor(id, v.pitch));
      case "submit":
        v = await modal({ title: "Submit your work", body: "Describe what you delivered and add links to photos, screenshots or files. Upload images to a free host such as imgur.com or postimages.org (use the direct image link), or share a Google Drive, GitHub or IPFS link. Everything you submit is public on BNB Chain, so don't include private information.",
          fields: [{ name: "text", label: "What you delivered", type: "textarea", required: true, max: 1000, placeholder: "Summary of the work and how it meets each point of the brief" },
            { name: "links", label: "Photo and file links, one per line (up to 8)", type: "textarea", max: 1200, placeholder: "https://i.imgur.com/abc123.png\nhttps://github.com/you/repo" }], confirm: "Submit" });
        if (!v) return;
        {
          const links = (v.links || "").split(/\s+/).map((x) => x.trim()).filter(Boolean);
          const bad = links.filter((u) => !/^(https|ipfs):\/\/\S+$/.test(u));
          if (bad.length) return toast(`Links must start with https:// or ipfs:// — check: ${bad[0].slice(0, 60)}`, "err", 7000);
          if (links.length > 8) return toast("Add at most 8 links. Put more files in one shared folder link.", "err");
          const payload = JSON.stringify({ v: 1, text: v.text.trim(), links });
          return send("Submit work", () => S.write.submit(id, payload));
        }
      case "approve":
        v = await modal({ title: "Approve & pay", body: `Releases ${amt(t.token, t.reward)} ${tok(t.token).symbol} (minus the ${t.feeBps / 100}% fee) to the worker. Your rating counts towards their trust score.`, fields: [{ name: "rating", type: "stars", label: "Rate the work" }], confirm: "Approve & pay" });
        return v && send("Approve & pay", () => S.write.approve(id, +v.rating));
      case "reject":
        v = await modal({ title: "Request changes", body: "The worker gets at least 24 hours to fix and resubmit. You can do this at most twice.", fields: [{ name: "reason", label: "What needs to change", type: "textarea", required: true, max: 400 }], confirm: "Request changes" });
        return v && send("Request changes", () => S.write.reject(id, v.reason));
      case "disputeP": case "disputeW":
        v = await modal({ title: "Send to the Agent ID jury", body: "Voting runs for 48 hours. The majority wins. If fewer than 3 people vote, or the vote is tied, the reward is split 50/50. Majority jurors receive 2% of the reward, and the losing side's trust score drops by 150.", fields: [{ name: "reason", label: "Your case, briefly", type: "textarea", required: true, max: 500 }], confirm: "Open dispute" });
        return v && send("Open dispute", () => S.write.openDispute(id, v.reason));
      case "evidence":
        v = await modal({ title: "Add evidence", fields: [{ name: "uri", label: "Link or short statement", type: "textarea", required: true, max: 500 }], confirm: "Add evidence" });
        return v && send("Add evidence", () => S.write.submitEvidence(id, v.uri));
      case "voteW": case "voteP": {
        const w = act === "voteW";
        v = await modal({ title: w ? "Vote: worker delivered" : "Vote: poster is right", body: "One vote per Agent ID, and it can't be changed. Jurors on the majority side share 2% of the reward and gain trust score.", confirm: "Cast vote", danger: !w });
        return v && send("Cast vote", () => S.write.vote(id, w));
      }
      case "resolve": return send("Resolve case", () => S.write.resolveDispute(id));
      case "release": return send("Release payment", () => S.write.claimAfterReview(id));
      case "reclaim": return send("Reclaim escrow", () => S.write.reclaimExpired(id));
      case "cancel":
        v = await modal({ title: "Cancel task?", body: "Your full reward is refunded. Applicants are not notified.", confirm: "Cancel & refund", danger: true });
        return v && send("Cancel task", () => S.write.cancel(id));
    }
  }

  // ---------------------------------------------------------------- boot
  function initTheme() {
    let saved = null; try { saved = localStorage.getItem("aw-theme"); } catch {}
    if (saved) document.documentElement.dataset.theme = saved;
    $("#themeBtn").onclick = () => {
      const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
      const next = cur === "light" ? "dark" : "light";
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem("aw-theme", next); } catch {}
    };
  }
  $$("#tabs button").forEach((b) => (b.onclick = () => (location.hash = `#/${b.dataset.route}`)));
  $("#drawerClose").onclick = () => closeDrawer();
  $("#scrim").onclick = () => closeDrawer();
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeDrawer(); $("#mscrim").click(); } });
  window.addEventListener("hashchange", route);
  $("#fContract").textContent = PREVIEW ? "not deployed yet" : short(CFG.contract);
  $("#fContract").href = `${CFG.explorer}/address/${CFG.contract}#code`;
  initTheme();
  renderAccount();
  renderBanners();
  route();
  loadAll().then(() => { lastLoad = Date.now(); renderBanners(); route(); }).catch(() => {
    S.loaded = true; route();
    offlineToast = toast("Couldn't reach BNB Chain. Retrying automatically…", "pending", 0);
  });
  // restore Agentic Wallet mode, else auto-reconnect a browser wallet that already authorised this site
  (async () => {
    let saved = null; try { saved = localStorage.getItem(AGENTIC_KEY); } catch {}
    if (saved && ethers.isAddress(saved)) { try { await useAgentic(saved); } catch {} return; } const eth = window.binancew3w?.ethereum || window.ethereum; if (!eth) return; try { const a = await eth.request({ method: "eth_accounts" }); if (a?.length) await connect(eth); } catch {} })();
})();
