import type { CSSProperties, ReactNode } from "react";
import { usePublicAppNames } from "../publicApps";
import { SIGN_IN_TILES_MAX, tileSpots } from "../signInTiles";
import BrandLogo from "./BrandLogo";
import { ThemeToggle } from "./ThemeToggle";
import { SystemIcon } from "./ui";

/** The animated full-screen frame shared by the public pages: sign in, request access, choose password, access denied.
 *  The applications an admin chose (Applications > Sign-in page tiles) float around the card in their order,
 *  alternating left and right and spread evenly, however many there are (hidden on small screens). */
export default function AuthShell({
  title, subtitle, children, after, tone = "primary",
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  after?: ReactNode;
  tone?: "primary" | "danger";
}) {
  const apps = usePublicAppNames()?.slice(0, SIGN_IN_TILES_MAX) ?? [];
  const spots = tileSpots(apps.length);
  return (
    <div className={`auth-page${tone === "danger" ? " danger" : ""}`}>
      <div className="auth-bg"><span /><span /><span /></div>
      <div className="auth-grid" />
      <div className="auth-beam" />
      <ThemeToggle className="auth-theme" />

      <div className="floating-apps" aria-hidden="true">
        {apps.map((name, i) => {
          const s = spots[i];
          const style = {
            [s.side]: `${s.x}%`,
            top: `${s.y}%`,
            "--depth": s.depth,
            animationDelay: `${0.3 + i * 0.06}s, ${-i * 1.1}s`,
          } as CSSProperties;
          return (
            <div key={name} className="float-tile" style={style} title={name}>
              <SystemIcon name={name} size={20} />
              <span>{name}</span>
            </div>
          );
        })}
      </div>

      <div className="auth-top">
        <BrandLogo alert={tone === "danger"} />
        <div className="auth-title">
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
      </div>

      {children}
      {after}
    </div>
  );
}
