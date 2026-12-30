import { useApp, usePeople } from "../app/context";

const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? "").join("").toUpperCase();

/** Who else is here. Click someone to jump to their cursor. */
export default function People() {
  const { controller } = useApp();
  const people = usePeople();
  if (!people.length) return null;
  const shown = people.slice(0, 5);
  return (
    <div className="people" aria-label="People on this board">
      {shown.map((p) => (
        <button key={p.id} className="avatar" style={{ background: p.color }} title={`${p.name}: go to their cursor`} aria-label={`Go to ${p.name}`} onClick={() => controller.goTo(p)}>
          {initials(p.name)}
        </button>
      ))}
      {people.length > shown.length && <span className="avatar more" title={people.slice(5).map((p) => p.name).join(", ")}>+{people.length - shown.length}</span>}
    </div>
  );
}
