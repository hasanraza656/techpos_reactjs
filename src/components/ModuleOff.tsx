import { Link } from "react-router-dom";

/** Shown in place of a page whose module is switched off for this business. */
export function ModuleOff({ name, note }: { name: string; note: string }) {
  return (
    <section className="panel">
      <div className="empty">
        <h3>{name} is turned off for this business.</h3>
        <p>
          {note} <Link to="/modules">Open Modules</Link> to turn it on, or ask
          the business owner.
        </p>
      </div>
    </section>
  );
}
