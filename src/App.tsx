import React, { useEffect, useMemo, useReducer, useRef, useState } from "react";

// cat café chaos — a tiny idle + minigame sandbox (react)
// single-file react app. tailwind recommended but not required.
// no external assets. everything is procedurally cute :)
// save/load via localStorage. plays nicely on desktop + mobile.

/**
 * gameplay overview
 * - earn fish biscuits (fb) from visiting cats (passive income)
 * - buy upgrades to raise cats/sec and unlock mini features
 * - play a short minigame (laser chase) for burst rewards
 * - random events drop every ~60s with choices & outcomes
 * - achievements pop with confetti
 * - session autosaves every 5s
 */

// ---------------------- types ----------------------

type Upgrade = {
  id: string;
  name: string;
  desc: string;
  baseCost: number;
  owned: number;
  cps: number; // cats per second contributed per unit
  unlockAt?: number; // total fb lifetime to unlock
};

type Achievement = {
  id: string;
  name: string;
  desc: string;
  condition: (s: GameState) => boolean;
  achieved?: boolean;
  emoji: string;
};

type EventCard = {
  id: string;
  title: string;
  text: string;
  options: { label: string; effect: (s: GameState) => GameState; note?: string }[];
};

type GameState = {
  fb: number; // current fish biscuits
  lifetimeFb: number;
  cats: number; // current cats hanging out (for fun)
  cps: number; // fish biscuits per second
  upgrades: Record<string, Upgrade>;
  log: string[]; // recent events
  achievements: Record<string, Achievement>;
  lastTick: number; // ms
  runId: number; // increment on reset to force effects to resubscribe
};

// ---------------------- data ----------------------

const BASE_UPGRADES: Upgrade[] = [
  { id: "bowl", name: "basic bowl", desc: "+0.1 fb/s", baseCost: 10, owned: 0, cps: 0.1 },
  { id: "toy", name: "jingle toy", desc: "+0.5 fb/s", baseCost: 50, owned: 0, cps: 0.5, unlockAt: 25 },
  { id: "tree", name: "cat tree", desc: "+2 fb/s", baseCost: 200, owned: 0, cps: 2, unlockAt: 150 },
  { id: "robot", name: "treat robot", desc: "+6 fb/s", baseCost: 900, owned: 0, cps: 6, unlockAt: 800 },
  { id: "spa", name: "sunbeam spa", desc: "+14 fb/s", baseCost: 2000, owned: 0, cps: 14, unlockAt: 2000 },
  { id: "concert", name: "meow concert permit", desc: "+33 fb/s", baseCost: 6000, owned: 0, cps: 33, unlockAt: 6000 },
];

const BASE_ACH: Achievement[] = [
  { id: "first", name: "first biscuit", desc: "earn your first fb", emoji: "🥇", condition: s => s.lifetimeFb >= 1 },
  { id: "hundred", name: "centurion", desc: "earn 100 fb total", emoji: "💯", condition: s => s.lifetimeFb >= 100 },
  { id: "builder", name: "tiny contractor", desc: "own 10 upgrades", emoji: "🧱", condition: s => totalOwned(s) >= 10 },
  { id: "speedrun", name: "speed feeder", desc: "reach 25 cps", emoji: "⚡", condition: s => s.cps >= 25 },
  { id: "whale", name: "big tuna", desc: "reach 20k lifetime fb", emoji: "🐳", condition: s => s.lifetimeFb >= 20000 },
];

// ---------------------- helpers ----------------------

function format(n: number) {
  if (n < 1000) return n.toFixed(1).replace(/\.0$/, "");
  const units = ["k", "m", "b", "t"]; let u = -1; let x = n;
  while (x >= 1000 && u < units.length - 1) { x /= 1000; u++; }
  return x.toFixed(1) + units[u];
}

function costFor(u: Upgrade): number {
  // exponential growth; price scales per unit owned
  return Math.round(u.baseCost * Math.pow(1.15, u.owned));
}

function totalOwned(s: GameState) {
  return Object.values(s.upgrades).reduce((a, b) => a + b.owned, 0);
}

function computeCps(upgrades: Record<string, Upgrade>): number {
  return Object.values(upgrades).reduce((sum, u) => sum + u.cps * u.owned, 0);
}

const STORAGE_KEY = "cat-cafe-chaos-save-v1";

// ---------------------- reducer ----------------------

type Action =
  | { type: "TICK"; now: number }
  | { type: "CLICK" }
  | { type: "BUY"; id: string }
  | { type: "LOG"; msg: string }
  | { type: "SET"; state: GameState }
  | { type: "RESET" }
  | { type: "ACHIEVEMENTS_REFRESH" }
  | { type: "GRANT"; amount: number; reason: string };

function baseState(): GameState {
  const ups: Record<string, Upgrade> = {};
  for (const u of BASE_UPGRADES) ups[u.id] = { ...u };
  const achs: Record<string, Achievement> = {};
  for (const a of BASE_ACH) achs[a.id] = { ...a };
  return {
    fb: 0,
    lifetimeFb: 0,
    cats: 1,
    cps: 0,
    upgrades: ups,
    achievements: achs,
    log: ["welcome to cat café chaos. click the big biscuit. buy cute things. chaos ensues."],
    lastTick: Date.now(),
    runId: Math.floor(Math.random() * 1e9),
  };
}

function reducer(state: GameState, action: Action): GameState {
  switch (action.type) {
    case "TICK": {
      const dt = Math.max(0, (action.now - state.lastTick) / 1000);
      const earned = state.cps * dt;
      if (!isFinite(earned) || dt > 5) {
        // guard weird tab sleeps; clamp
        return { ...state, lastTick: action.now };
      }
      const fb = state.fb + earned;
      const lifetimeFb = state.lifetimeFb + earned;
      const cats = Math.min(99, state.cats + (earned > 0 ? 0.01 * dt : 0));
      return { ...state, fb, lifetimeFb, cats, lastTick: action.now };
    }
    case "CLICK": {
      const bonus = 1 + Math.floor(totalOwned(state) / 5);
      const fb = state.fb + bonus;
      const lifetimeFb = state.lifetimeFb + bonus;
      return { ...state, fb, lifetimeFb };
    }
    case "BUY": {
      const u = state.upgrades[action.id];
      if (!u) return state;
      const cost = costFor(u);
      if (state.fb < cost) return state;
      const owned = u.owned + 1;
      const upgrades = { ...state.upgrades, [u.id]: { ...u, owned } };
      const cps = computeCps(upgrades);
      const fb = state.fb - cost;
      const log = [
        `bought ${u.name.toLowerCase()} for ${cost} fb`,
        ...state.log,
      ].slice(0, 50);
      return { ...state, fb, upgrades, cps, log };
    }
    case "GRANT": {
      const fb = state.fb + action.amount;
      const lifetimeFb = state.lifetimeFb + action.amount;
      const log = [`+${Math.round(action.amount)} fb — ${action.reason}`, ...state.log].slice(0, 50);
      return { ...state, fb, lifetimeFb, log };
    }
    case "LOG": {
      const log = [action.msg, ...state.log].slice(0, 50);
      return { ...state, log };
    }
    case "ACHIEVEMENTS_REFRESH": {
      const achievements = { ...state.achievements };
      let popped = false;
      for (const id in achievements) {
        const a = achievements[id];
        if (!a.achieved && a.condition(state)) {
          achievements[id] = { ...a, achieved: true };
          popped = true;
        }
      }
      if (popped) return { ...state, achievements };
      return state;
    }
    case "SET": return action.state;
    case "RESET": return baseState();
    default: return state;
  }
}

// ---------------------- confetti (tiny, canvas-less) ----------------------

function useConfetti(trigger: number) {
  const [bursts, setBursts] = useState<{ id: number; x: number; y: number }[]>([]);
  useEffect(() => {
    if (!trigger) return;
    const id = Date.now();
    const x = 50 + Math.random() * 50; // vw
    const y = 20 + Math.random() * 20; // vh
    setBursts(b => [...b, { id, x, y }]);
    const t = setTimeout(() => setBursts(b => b.filter(v => v.id !== id)), 1800);
    return () => clearTimeout(t);
  }, [trigger]);
  return bursts;
}

function Confetti({ bursts }: { bursts: { id: number; x: number; y: number }[] }) {
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden">
      {bursts.map(b => (
        <div key={b.id} className="absolute" style={{ left: b.x + "vw", top: b.y + "vh" }}>
          {new Array(14).fill(0).map((_, i) => (
            <span
              key={i}
              className="inline-block w-2 h-2 rotate-12 animate-[fall_1.6s_ease-in_forwards] ml-1"
              style={{
                background: `hsl(${(i * 57) % 360} 90% 60%)`,
                transform: `translate(${(Math.random() - 0.5) * 40}px, ${(Math.random() - 0.5) * 20}px) rotate(${Math.random() * 360}deg)`,
                display: "inline-block",
              }}
            />
          ))}
        </div>
      ))}
      <style>{`
        @keyframes fall { to { transform: translateY(80px) rotate(360deg); opacity: 0; } }
      `}</style>
    </div>
  );
}

// ---------------------- minigame: laser chase ----------------------

function LaserMinigame({ open, onClose, onWin }: { open: boolean; onClose: () => void; onWin: (bonus: number) => void }) {
  const [time, setTime] = useState(20);
  const [score, setScore] = useState(0);
  const [pos, setPos] = useState({ x: 50, y: 50 });
  const boxRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setTime(20); setScore(0); setPos({ x: 50, y: 50 });
    const id = window.setInterval(() => setTime(t => t - 1), 1000);
    timerRef.current = id;
    return () => { if (timerRef.current) window.clearInterval(timerRef.current); };
  }, [open]);

  useEffect(() => { if (time <= 0 && open) { onClose(); onWin(score * 3 + (score > 25 ? 50 : 0)); } }, [time, open]);

  function jitter() {
    const dx = (Math.random() - 0.5) * 28;
    const dy = (Math.random() - 0.5) * 28;
    setPos(p => ({ x: Math.min(95, Math.max(5, p.x + dx)), y: Math.min(85, Math.max(10, p.y + dy)) }));
  }
  function click() { setScore(s => s + 1); jitter(); }
  function move(e: React.MouseEvent) {
    if (!boxRef.current) return;
    const rect = boxRef.current.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * 100;
    const my = ((e.clientY - rect.top) / rect.height) * 100;
    // dot flees from cursor slightly
    const dx = Math.sign(pos.x - mx) * (5 + Math.random() * 8);
    const dy = Math.sign(pos.y - my) * (5 + Math.random() * 8);
    setPos(p => ({ x: Math.min(95, Math.max(5, p.x + dx)), y: Math.min(85, Math.max(10, p.y + dy)) }));
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 bg-black/60 z-30 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-neutral-900 border border-neutral-700 rounded-2xl p-4 w-full max-w-2xl shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-xl font-semibold">laser chase</h2>
          <button className="px-3 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700" onClick={onClose}>close</button>
        </div>
        <p className="text-sm text-neutral-300 mb-3">tap/click the red dot as many times as you can in <span className="font-semibold">{time}s</span>. it will try to flee. bonus = score × 3 (extra +50 if score &gt; 25).</p>
        <div ref={boxRef} onMouseMove={move} className="relative h-72 rounded-xl bg-neutral-800 overflow-hidden select-none">
          <div
            onClick={click}
            className="absolute w-4 h-4 rounded-full bg-red-500 shadow"
            style={{ left: `${pos.x}%`, top: `${pos.y}%`, transform: "translate(-50%, -50%)" }}
          />
          <div className="absolute bottom-2 left-2 text-xs opacity-80">score: <span className="font-semibold">{score}</span></div>
          <div className="absolute bottom-2 right-2 text-xs opacity-80">hint: corner it</div>
        </div>
      </div>
    </div>
  );
}

// ---------------------- random events ----------------------

function randomEvent(): EventCard {
  const pool: EventCard[] = [
    {
      id: "inspector",
      title: "mysterious inspector",
      text: "a stern tuxedo cat arrives with a tiny clipboard. he says, 'routine check'.",
      options: [
        { label: "offer a treat", effect: s => ({ ...s, fb: s.fb - 20, log: ["brib— ahem, hospitality extended (−20 fb)", ...s.log].slice(0,50) }), note: "might please him" },
        { label: "stand proud", effect: s => ({ ...s, log: ["you stand proud. he nods once.", ...s.log].slice(0,50) }) },
      ],
    },
    {
      id: "celebricat",
      title: "celebricat sighting",
      text: "a famous instagram cat posts a story from your café.",
      options: [
        { label: "repost fast", effect: s => ({ ...s, fb: s.fb + 120, lifetimeFb: s.lifetimeFb + 120, log: ["viral moment: +120 fb", ...s.log].slice(0,50) }) },
        { label: "play it cool", effect: s => ({ ...s, cps: s.cps * 1.05, log: ["mysterious aura gained (+5% cps)", ...s.log].slice(0,50) }) },
      ],
    },
    {
      id: "stray",
      title: "shy stray at the door",
      text: "a little grey cat peeks in. do you...",
      options: [
        { label: "leave bowl outside", effect: s => ({ ...s, fb: s.fb - 30, cats: Math.min(99, s.cats + 2), log: ["you leave a bowl. two friends appear.", ...s.log].slice(0,50) }) },
        { label: "invite in", effect: s => ({ ...s, cps: s.cps + 0.5, log: ["new friend boosts the mood (+0.5 fb/s)", ...s.log].slice(0,50) }) },
      ],
    },
    {
      id: "coupon",
      title: "lost coupon",
      text: "you find a crumpled voucher under a cushion.",
      options: [
        { label: "redeem it", effect: s => ({ ...s, fb: s.fb + 60, lifetimeFb: s.lifetimeFb + 60, log: ["coupon magic: +60 fb", ...s.log].slice(0,50) }) },
        { label: "frame it ironically", effect: s => ({ ...s, cps: s.cps * 1.02, log: ["customers chuckle (+2% cps)", ...s.log].slice(0,50) }) },
      ],
    },
  ];
  return pool[Math.floor(Math.random() * pool.length)];
}

// ---------------------- ui bits ----------------------

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="p-3 rounded-2xl bg-neutral-900 border border-neutral-800 shadow-sm">
      <div className="text-xs uppercase tracking-wide opacity-60">{label}</div>
      <div className="text-2xl font-semibold">{value}</div>
      {hint && <div className="text-[11px] opacity-50">{hint}</div>}
    </div>
  );
}

function Pill({ children }: { children: React.ReactNode }) {
  return <span className="px-2 py-1 rounded-full bg-neutral-800 border border-neutral-700 text-xs">{children}</span>;
}

// ---------------------- main app ----------------------

export default function App() {
  const [state, dispatch] = useReducer(reducer, undefined as any, baseState);
  const [achPing, setAchPing] = useState(0);
  const [showMini, setShowMini] = useState(false);
  const [evt, setEvt] = useState<EventCard | null>(null);
  const [tab, setTab] = useState<'shop' | 'ach' | 'log'>('shop');

  // load
  useEffect(() => {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        // basic shape check
        if (parsed && typeof parsed.fb === 'number' && parsed.upgrades) {
          dispatch({ type: "SET", state: { ...baseState(), ...parsed, lastTick: Date.now() } });
        }
      } catch { /* ignore */ }
    }
  }, []);

  // autosave
  useEffect(() => {
    const id = setInterval(() => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }, 5000);
    return () => clearInterval(id);
  }, [state.runId, state.fb, state.cps, state.upgrades, state.lifetimeFb]);

  // game loop
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      dispatch({ type: "TICK", now: Date.now() });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [state.runId]);

  // recompute cps when upgrades change on first mount, too
  useEffect(() => {
    const cps = computeCps(state.upgrades);
    if (cps !== state.cps) dispatch({ type: "SET", state: { ...state, cps } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // achievements check
  useEffect(() => {
    const before = Object.values(state.achievements).filter(a => a.achieved).length;
    dispatch({ type: "ACHIEVEMENTS_REFRESH" });
    const after = Object.values(state.achievements).filter(a => a.achieved).length;
    if (after > before) setAchPing(v => v + 1);
  }, [state.fb, state.cps, state.upgrades, state.lifetimeFb]);

  // random events
  useEffect(() => {
    const id = setInterval(() => setEvt(randomEvent()), 60000);
    const first = setTimeout(() => setEvt(randomEvent()), 12000);
    return () => { clearInterval(id); clearTimeout(first); };
  }, [state.runId]);

  const bursts = useConfetti(achPing);

  const unlockedUpgrades = Object.values(state.upgrades).filter(u => !u.unlockAt || state.lifetimeFb >= u.unlockAt);

  const clickPower = 1 + Math.floor(totalOwned(state) / 5);

  return (
    <div className="min-h-screen bg-gradient-to-b from-neutral-950 via-neutral-950 to-neutral-900 text-neutral-100 selection:bg-neutral-700/40">
      <Confetti bursts={bursts} />

      {/* header */}
      <header className="max-w-6xl mx-auto px-4 pt-6 pb-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-neutral-900 border border-neutral-800 grid place-items-center text-2xl">🐈‍⬛</div>
          <div>
            <div className="text-xl font-semibold">cat café chaos</div>
            <div className="text-xs opacity-60">idle + minigame sandbox</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Pill>save: auto</Pill>
          <button className="px-3 py-1 rounded-xl bg-neutral-900 border border-neutral-800 hover:bg-neutral-800" onClick={() => setShowMini(true)}>play minigame</button>
          <button className="px-3 py-1 rounded-xl bg-neutral-900 border border-neutral-800 hover:bg-neutral-800" onClick={() => { if (confirm('reset your café?')) { localStorage.removeItem(STORAGE_KEY); dispatch({ type: 'RESET' }); } }}>reset</button>
        </div>
      </header>

      {/* stats */}
      <section className="max-w-6xl mx-auto px-4 grid md:grid-cols-4 gap-3">
        <Stat label="fish biscuits" value={`${format(state.fb)} fb`} hint={`${state.cps.toFixed(1)} fb/s`} />
        <Stat label="cats hanging out" value={Math.floor(state.cats).toString()} hint={`click power: +${clickPower} fb`} />
        <Stat label="lifetime biscuits" value={`${format(state.lifetimeFb)} fb`} hint={`${totalOwned(state)} items owned`} />
        <div className="p-3 rounded-2xl bg-neutral-900 border border-neutral-800 shadow-sm flex items-center justify-between">
          <div>
            <div className="text-xs uppercase tracking-wide opacity-60">quick tips</div>
            <ul className="text-sm list-disc pl-4">
              <li>click biscuit for burst fb</li>
              <li>buy upgrades to raise fb/s</li>
              <li>play the minigame for bonuses</li>
            </ul>
          </div>
          <div className="text-4xl">🍪</div>
        </div>
      </section>

      {/* main grid */}
      <main className="max-w-6xl mx-auto px-4 grid lg:grid-cols-3 gap-4 mt-4 pb-16">
        {/* left: big biscuit + lounge */}
        <div className="lg:col-span-1 space-y-4">
          <div className="rounded-3xl bg-neutral-900 border border-neutral-800 p-4 shadow-xl">
            <div className="text-sm mb-2 opacity-70">tap the biscuit</div>
            <div className="grid place-items-center">
              <button
                onClick={() => dispatch({ type: 'CLICK' })}
                className="select-none active:scale-95 transition-transform w-52 h-52 rounded-full bg-gradient-to-br from-amber-300 via-amber-400 to-amber-500 border-4 border-amber-200 shadow-[inset_0_0_30px_rgba(255,255,255,0.5),0_30px_60px_rgba(0,0,0,0.35)] text-5xl"
                aria-label="big biscuit"
                title={`+${clickPower} fb`}
              >🍪</button>
              <div className="mt-3 text-sm opacity-80">+{clickPower} fb per click</div>
            </div>
          </div>

          <div className="rounded-3xl bg-neutral-900 border border-neutral-800 p-4">
            <div className="flex items-center justify-between mb-2">
              <div className="text-sm opacity-70">lounge</div>
              <Pill>{Math.floor(state.cats)} cats</Pill>
            </div>
            <CatLounge cats={Math.min(30, Math.floor(state.cats))} />
          </div>
        </div>

        {/* middle: shop / achievements / log */}
        <div className="lg:col-span-2 space-y-4">
          <div className="rounded-3xl bg-neutral-900 border border-neutral-800 p-2">
            <div className="flex gap-2 p-1">
              {(["shop", "ach", "log"] as const).map(t => (
                <button key={t} onClick={() => setTab(t)} className={`px-3 py-1 rounded-xl ${tab===t? 'bg-neutral-800' : 'hover:bg-neutral-800/60'}`}>{t}</button>
              ))}
            </div>
            {tab === 'shop' && (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 p-2">
                {unlockedUpgrades.map(u => {
                  const cost = costFor(u);
                  const afford = state.fb >= cost;
                  return (
                    <div key={u.id} className={`p-3 rounded-2xl border ${afford? 'border-neutral-700 bg-neutral-800/50' : 'border-neutral-800 bg-neutral-900'} `}>
                      <div className="flex items-baseline justify-between">
                        <div className="font-semibold">{u.name}</div>
                        <div className="text-sm opacity-80">{u.owned} owned</div>
                      </div>
                      <div className="text-xs opacity-70 mb-2">{u.desc}</div>
                      <div className="flex items-center justify-between">
                        <div className="text-sm"><span className="font-semibold">{cost}</span> fb</div>
                        <button
                          className={`px-3 py-1 rounded-lg ${afford? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-neutral-800 text-neutral-400 cursor-not-allowed'}`}
                          disabled={!afford}
                          onClick={() => dispatch({ type: 'BUY', id: u.id })}
                        >buy</button>
                      </div>
                    </div>
                  );
                })}
                {unlockedUpgrades.length === 0 && (
                  <div className="p-4 text-sm opacity-70">earn a bit more to unlock your first upgrades ✨</div>
                )}
              </div>
            )}
            {tab === 'ach' && (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 p-2">
                {Object.values(state.achievements).map(a => (
                  <div key={a.id} className={`p-3 rounded-2xl border ${a.achieved? 'border-emerald-700 bg-emerald-900/10' : 'border-neutral-800 bg-neutral-900'}`}>
                    <div className="flex items-center gap-2">
                      <div className="text-2xl">{a.emoji}</div>
                      <div>
                        <div className="font-semibold">{a.name}</div>
                        <div className="text-xs opacity-70">{a.desc}</div>
                      </div>
                    </div>
                    <div className={`mt-2 text-xs ${a.achieved? 'text-emerald-400' : 'text-neutral-500'}`}>{a.achieved? 'achieved' : 'locked'}</div>
                  </div>
                ))}
              </div>
            )}
            {tab === 'log' && (
              <div className="p-2 space-y-2 max-h-80 overflow-auto">
                {state.log.map((l, i) => (
                  <div key={i} className="text-sm opacity-80">• {l}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* floating random event */}
      {evt && (
        <div className="fixed inset-0 z-20 bg-black/60 flex items-center justify-center p-4" onClick={() => setEvt(null)}>
          <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-4 w-full max-w-lg" onClick={e => e.stopPropagation()}>
            <div className="text-lg font-semibold mb-1">{evt.title}</div>
            <p className="text-sm opacity-80 mb-3">{evt.text}</p>
            <div className="flex flex-wrap gap-2">
              {evt.options.map((o, idx) => (
                <button key={idx} className="px-3 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700" onClick={() => { dispatch({ type: 'SET', state: o.effect(state) }); setEvt(null); }}>{o.label}{o.note? <span className="opacity-60 text-xs"> — {o.note}</span> : ''}</button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* minigame modal */}
      <LaserMinigame open={showMini} onClose={() => setShowMini(false)} onWin={(bonus) => { setShowMini(false); dispatch({ type: 'GRANT', amount: bonus, reason: 'minigame bonus' }); }} />

      {/* footer */}
      <footer className="max-w-6xl mx-auto px-4 pb-10 text-xs opacity-60">
        protip: leave this tab open while you do something else and come back richer. remember to stretch.
      </footer>

      <AmbientSparkles />
    </div>
  );
}

// cute ascii sparkles drifting in background
function AmbientSparkles() {
  const [bits, setBits] = useState(() => Array.from({ length: 24 }, (_, i) => ({ id: i, x: Math.random() * 100, y: Math.random() * 100, s: 0.5 + Math.random(), ch: ["✦", "✧", "✺", "✽"][Math.floor(Math.random()*4)] })));
  useEffect(() => {
    const id = setInterval(() => {
      setBits(b => b.map(p => ({ ...p, y: (p.y + 0.4) % 100 }))); // drift down
    }, 120);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="pointer-events-none fixed inset-0 -z-10">
      {bits.map(b => (
        <div key={b.id} className="absolute text-neutral-800" style={{ left: b.x + 'vw', top: b.y + 'vh', fontSize: `${10*b.s}px` }}>{b.ch}</div>
      ))}
    </div>
  );
}

// lounge of lil cats wandering randomly in a box
function CatLounge({ cats }: { cats: number }) {
  const [ps, setPs] = useState(() => Array.from({ length: cats }, (_, i) => ({ id: i, x: Math.random()*90+5, y: Math.random()*60+10, d: Math.random()*360 })));
  useEffect(() => {
    // adjust count when cats prop changes
    setPs(old => {
      const arr = [...old];
      if (cats > old.length) {
        for (let i = old.length; i < cats; i++) arr.push({ id: i, x: Math.random()*90+5, y: Math.random()*60+10, d: Math.random()*360 });
      } else if (cats < old.length) {
        arr.length = cats;
      }
      return arr;
    });
  }, [cats]);
  useEffect(() => {
    const id = setInterval(() => {
      setPs(prev => prev.map(p => ({
        ...p,
        x: Math.min(95, Math.max(5, p.x + (Math.random()-0.5)*3)),
        y: Math.min(85, Math.max(10, p.y + (Math.random()-0.5)*2)),
        d: (p.d + (Math.random()-0.5)*40) % 360,
      })));
    }, 240);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="relative h-56 bg-neutral-800 rounded-2xl overflow-hidden">
      <div className="absolute inset-0 opacity-30" style={{ background: "radial-gradient(800px 200px at 50% 120%, rgba(255,255,255,0.1), transparent)" }} />
      {ps.map(p => (
        <div key={p.id} className="absolute transition-transform duration-200" style={{ left: p.x+"%", top: p.y+"%", transform: `translate(-50%,-50%) rotate(${p.d}deg)` }}>
          <div className="text-2xl drop-shadow">🐾</div>
        </div>
      ))}
    </div>
  );
}
