import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { api, errorMessage, type Application, type SignInTile } from "../../api";
import logo from "../../assets/pahtama-logo.png";
import { useFeedback } from "../../components/feedback";
import Icon from "../../components/Icon";
import { Alert, Modal, SystemIcon } from "../../components/ui";
import { SIGN_IN_TILES_MAX, spreadText, tileSpots } from "../../signInTiles";

/** The applications currently on the sign-in page, in their order. */
function chosenIds(apps: Application[]): number[] {
  return apps
    .filter((a) => a.sign_in_tile != null)
    .sort((a, b) => a.sign_in_tile! - b.sign_in_tile! || a.name.localeCompare(b.name))
    .map((a) => a.id);
}

/** Slides rows to their new places when the list changes (FLIP), instead of jumping. */
function useFlip(deps: unknown[]) {
  const rows = useRef(new Map<number, HTMLElement>());
  const last = useRef(new Map<number, number>());
  useLayoutEffect(() => {
    const next = new Map<number, number>();
    rows.current.forEach((el, id) => {
      const top = el.offsetTop;
      next.set(id, top);
      const before = last.current.get(id);
      if (before !== undefined && before !== top) {
        el.animate([{ transform: `translateY(${before - top}px)` }, { transform: "none" }],
          { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      }
    });
    last.current = next;
  }, deps);
  return (id: number) => (el: HTMLElement | null) => {
    if (el) rows.current.set(id, el);
    else rows.current.delete(id);
  };
}

function PreviewWord({ words }: { words: string[] }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (words.length < 2) return;
    const t = setInterval(() => setI((n) => n + 1), 1800);
    return () => clearInterval(t);
  }, [words.length]);
  const word = words[i % words.length];
  return <span className="rotator"><span key={word}>{word}</span></span>;
}

/** Admins choose how many tiles float around the sign-in card, then which applications fill them and in what order,
 *  with a live preview. The number of tiles is saved as how many applications have a place (no setting of its own). */
export default function SignInTilesModal({ apps, onClose, onSaved, onRegister }: {
  apps: Application[];
  onClose: () => void;
  onSaved: () => void;
  onRegister: () => void; // open "Register system" (each tile needs its own system)
}) {
  const { toast } = useFeedback();
  const [initial] = useState(() => chosenIds(apps));
  const [tiles, setTiles] = useState(initial); // filled slots, in order
  const [count, setCount] = useState(initial.length); // number of slots (tiles on the page)
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const flip = useFlip([tiles, count]);

  // Every number up to the limit can be picked, even beyond the systems there are, so the admin can see that layout;
  // slots past the number of systems can't be filled until more are registered (each tile is a different system).
  const maxCount = SIGN_IN_TILES_MAX;
  const missing = Math.max(0, count - apps.length); // systems still to register for this many tiles
  const byId = new Map(apps.map((a) => [a.id, a]));
  const chosen = tiles.map((id) => byId.get(id)).filter((a): a is Application => !!a);
  const others = apps.filter((a) => !tiles.includes(a.id));
  const empty = count - chosen.length;
  const full = empty <= 0;
  const spots = tileSpots(count);
  const changed = tiles.join() !== initial.join();
  const valid = empty === 0;

  function changeCount(n: number) {
    setCount(n);
    if (n < tiles.length) setTiles(tiles.slice(0, n)); // the last ones go back to "Not shown"
  }
  const add = (id: number) => !full && setTiles([...tiles, id]);
  const remove = (id: number) => setTiles(tiles.filter((t) => t !== id)); // leaves an empty slot at the end
  function move(i: number, by: -1 | 1) {
    const next = [...tiles];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setTiles(next);
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      await api.put<SignInTile[]>("/api/admin/sign-in-tiles", { application_ids: tiles });
      toast(tiles.length ? `Sign-in page updated: ${tiles.length} tile${tiles.length === 1 ? "" : "s"}` : "Sign-in page now shows no application tiles");
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const shownNames = chosen.filter((a) => a.is_active).map((a) => a.name);

  return (
    <Modal
      open
      title="Sign-in page tiles"
      onClose={onClose}
      width={1000}
      footer={
        <>
          <span className="modal-footer-note muted small">
            <Icon name="eye" size={14} /> Seen by everyone before they sign in. Only names are shown.
          </span>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={busy || !valid || !changed}
                  title={!valid ? "Fill every slot, or lower the number of tiles" : undefined}>
            {busy ? <><span className="spinner light" /> Saving…</> : <><Icon name="check" /> Save</>}
          </button>
        </>
      }
    >
      <p className="muted small tiles-intro">
        First choose how many tiles float around the sign-in card, then pick the system for each one. They're also named
        in "Sign in once, then open …". Disabled systems keep their slot but stay hidden until they're re-enabled.
      </p>
      <Alert>{error}</Alert>

      <div className="tiles-editor">
        <div className="tiles-preview-wrap">
          <div className="label">Preview</div>
          <div className="tiles-preview" aria-hidden="true">
            <div className="tp-grid" />
            <div className="tp-head">
              <img className="tp-logo" src={logo} alt="" />
              <b>Company Access Portal</b>
              <small>Sign in once, then open <PreviewWord words={[...shownNames, "every authorized app"]} /></small>
            </div>
            <div className="tp-card"><i /><i /><i /><i className="tp-btn" /></div>
            {spots.map((s, i) => {
              const a = chosen[i];
              const style = {
                left: `${s.side === "left" ? s.x : 100 - s.x}%`,
                top: `${s.y}%`,
                translate: s.side === "left" ? "0 -50%" : "-100% -50%",
                animationDelay: `0s, ${-i * 1.1}s`,
              } as CSSProperties;
              return a ? (
                <div key={a.id} className={`tp-tile${a.is_active ? "" : " off"}`} style={style}>
                  <SystemIcon name={a.name} size={12} />
                  <span>{a.name}</span>
                </div>
              ) : (
                <div key={`slot-${i}`} className="tp-tile ghost" style={style}>
                  <span className="tp-plus"><Icon name="plus" size={9} /></span>
                  <span>Slot {i + 1}</span>
                </div>
              );
            })}
            {count === 0 && <div className="tp-empty">No tiles: the sign-in card stands on its own.</div>}
          </div>
          <p className="hint">Tiles appear on screens wider than 1150 px. The order sets each tile's place.</p>
        </div>

        <div className="tile-list">
          <div className="tile-section"><span>Number of tiles</span></div>
          <div className={`count-picker${missing > 0 ? " over" : ""}`} role="radiogroup" aria-label="Number of tiles"
               style={{ "--n": maxCount + 1, "--i": count } as CSSProperties}>
            <span className="count-thumb" />
            {Array.from({ length: maxCount + 1 }, (_, n) => (
              <button key={n} type="button" role="radio" aria-checked={count === n} aria-label={`${n} tile${n === 1 ? "" : "s"}`}
                      className={`${count === n ? "on" : ""}${n > apps.length ? " beyond" : ""}`}
                      title={n > apps.length ? `Needs ${n} systems (${apps.length} registered)` : `${n} tile${n === 1 ? "" : "s"}`}
                      onClick={() => changeCount(n)}>{n}</button>
            ))}
          </div>
          <div className="count-note muted small">
            {spreadText(count)} Each tile is a different system ({apps.length} registered).
          </div>

          <div className="tile-section second">
            <span>Slots</span>
            <span className={`tile-count${full && count > 0 ? " full" : ""}`}>{chosen.length} / {count} filled</span>
          </div>
          {count === 0 && <div className="tile-placeholder muted small">Pick a number above to add slots.</div>}
          {chosen.map((a, i) => (
            <div key={a.id} ref={flip(a.id)} className="tile-row on">
              <span className="tile-num">{i + 1}</span>
              <SystemIcon name={a.name} size={16} />
              <div className="grow">
                <strong className="truncate">{a.name}</strong>
                <span className={`small ${a.is_active ? "muted" : "tile-warn"}`}>
                  {a.is_active ? spots[i]?.label : "Disabled: hidden until re-enabled"}
                </span>
              </div>
              <button className="btn ghost icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${a.name} up`} title="Move up"><Icon name="arrowUp" size={15} /></button>
              <button className="btn ghost icon-btn" disabled={i === chosen.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${a.name} down`} title="Move down"><Icon name="arrowDown" size={15} /></button>
              <button className="btn ghost icon-btn tile-remove" onClick={() => remove(a.id)} aria-label={`Remove ${a.name}`} title="Empty this slot"><Icon name="x" size={15} /></button>
            </div>
          ))}
          {Array.from({ length: Math.max(0, empty) }, (_, k) => {
            const i = chosen.length + k;
            return (
              <div key={`slot-${i}`} className="tile-row slot-empty">
                <span className="tile-num empty">{i + 1}</span>
                <div className="grow">
                  <strong>Empty slot</strong>
                  <span className="small muted">{spots[i]?.label} · add a system below</span>
                </div>
              </div>
            );
          })}
          {empty > 0 && (
            <div className="tile-hint">
              <Icon name="alert" size={14} />
              {missing > 0 ? (
                <span>
                  {count} tiles need {count} systems, and {apps.length} {apps.length === 1 ? "is" : "are"} registered.{" "}
                  <button className="link-button" onClick={onRegister}>Register {missing} more</button>, or{" "}
                  <button className="link-button" onClick={() => changeCount(Math.max(chosen.length, apps.length))}>
                    use {Math.max(chosen.length, apps.length)} tiles
                  </button>.
                  {others.length > 0 && " Fill the open slots from the list below."}
                </span>
              ) : (
                <span>
                  {empty === 1 ? "1 slot is" : `${empty} slots are`} still empty. Add {empty === 1 ? "a system" : "systems"} below,
                  or <button className="link-button" onClick={() => changeCount(chosen.length)}>use {chosen.length} tile{chosen.length === 1 ? "" : "s"}</button>.
                </span>
              )}
            </div>
          )}

          <div className="tile-section second">
            <span>Not shown</span>
            {full && count < maxCount && others.length > 0 && <span className="muted small">All slots filled: raise the number to add more</span>}
          </div>
          {others.length === 0 && <div className="tile-placeholder muted small">Every system has a slot.</div>}
          {others.map((a) => (
            <div key={a.id} ref={flip(a.id)} className="tile-row">
              <span className="tile-num empty"><Icon name="monitor" size={12} /></span>
              <SystemIcon name={a.name} size={16} />
              <div className="grow">
                <strong className="truncate">{a.name}</strong>
                <span className="small muted">{a.is_active ? (a.allow_access_requests ? "Open for access requests" : "Active") : "Disabled"}</span>
              </div>
              <button className="btn small soft" disabled={full} onClick={() => add(a.id)} aria-label={`Add ${a.name}`}
                      title={full ? "Every slot is filled: raise the number of tiles first" : `Put ${a.name} in slot ${chosen.length + 1}`}>
                <Icon name="plus" size={14} /> Add
              </button>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
