import { useEffect, useState } from "react";
import Icon from "./Icon";

function beep() {
  try {
    const ctx = new AudioContext();
    [0, 0.25, 0.5].forEach((at) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.value = 0.12;
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + at);
      osc.stop(ctx.currentTime + at + 0.15);
    });
    window.setTimeout(() => void ctx.close(), 1200);
  } catch { /* no audio: the visual cue is enough */ }
}

const now = () => Date.now();

/** Facilitation timer for retros and brainstorms. */
export default function Timer() {
  const [open, setOpen] = useState(false);
  const [end, setEnd] = useState<number | null>(null);
  const [left, setLeft] = useState(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (end === null) return;
    const id = window.setInterval(() => {
      const rest = Math.max(0, Math.round((end - now()) / 1000));
      setLeft(rest);
      if (!rest) {
        setEnd(null);
        setDone(true);
        beep();
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [end]);

  const start = (minutes: number) => {
    setLeft(minutes * 60);
    setEnd(now() + minutes * 60_000);
    setDone(false);
    setOpen(false);
  };
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  return (
    <div className="popover-host">
      <button className={`btn wide ${done ? "ringing" : ""}`} title="Timer" aria-label="Timer" onClick={() => { setOpen(!open); setDone(false); }}>
        <Icon name="clock" />
        {(end !== null || done) && <span className="mono">{clock}</span>}
      </button>
      {open && (
        <div className="island popover">
          {[1, 3, 5, 10, 25].map((m) => <button key={m} className="chip" onClick={() => start(m)}>{m}m</button>)}
          {end !== null && <button className="chip danger" onClick={() => { setEnd(null); setOpen(false); }}>Stop</button>}
        </div>
      )}
    </div>
  );
}
