import { Link, NavLink, Outlet } from "react-router-dom";
import { api } from "../api/client";
import { formatSignedPercent, formatUsd } from "../lib/format";
import { KARLSENX_DATA_TITLE, KARLSENX_TRADE_TITLE, KARLSENX_URL } from "../lib/karlsenx";
import { usePoll } from "../lib/usePoll";
import { ThemeToggle } from "./ThemeToggle";

const NAV = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/blocks", label: "Blocks" },
  { to: "/txs", label: "Transactions" },
  { to: "/distribution", label: "Distribution" },
  { to: "/bridge", label: "Bridge" },
];

function HeaderPrice() {
  const { data } = usePoll((s) => api.marketData(s), 60_000);
  if (!data) return <span className="header-price mono">KLS <span className="skeleton" /></span>;
  const ch = data.price_change_percentage_24h;
  return (
    <a className="header-price mono" href={KARLSENX_URL} target="_blank" rel="noopener" title={KARLSENX_DATA_TITLE}>
      KLS <span style={{ color: "var(--text)" }}>{formatUsd(data.current_price.usd, 8)}</span>{" "}
      <span style={{ color: ch >= 0 ? "var(--green-text)" : "var(--red-text)" }}>{formatSignedPercent(ch)}</span>
    </a>
  );
}

export function Layout() {
  return (
    <>
      <header className="site-header">
        <div className="container">
          <Link to="/" className="brand" aria-label="Karlsen Explorer home">
            <img src="/karlsen-logo.png" alt="" width="32" height="32" className="brand-logo" />
            Karlsen <span>Explorer</span>
          </Link>
          <nav className="nav" aria-label="Main">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end}>
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="header-tools">
            <a className="trade-btn" href={KARLSENX_URL} target="_blank" rel="noopener" title={KARLSENX_TRADE_TITLE}>
              Trade KLS on KarlsenX <span aria-hidden="true">↗</span>
            </a>
            <HeaderPrice />
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main className="container">
        <Outlet />
      </main>
      <footer className="site-footer">
        <div className="container">
          <span>Karlsen Explorer · open source</span>
          <nav aria-label="Footer">
            <a href="https://karlsencoin.org">karlsencoin.org</a>
            <a href="https://api.karlsencoin.org/">API</a>
            <a href={KARLSENX_URL} target="_blank" rel="noopener" title={KARLSENX_TRADE_TITLE}>KarlsenX Exchange</a>
            <a href="https://github.com/karlsencoin/karlsen-explorer-v2">GitHub</a>
            <a href="https://discord.gg/QyrvshRBJV">Discord</a>
          </nav>
        </div>
      </footer>
    </>
  );
}
