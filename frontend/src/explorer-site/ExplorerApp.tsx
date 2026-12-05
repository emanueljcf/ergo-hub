import { useEffect } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { ExternalLink } from "lucide-react";
import { ErgoHubLogo } from "../components/ErgoHubLogo.tsx";
import { ErrorBoundary } from "../components/ErrorBoundary.tsx";
import { ExplorerSearch } from "../components/explorer/ExplorerSearch.tsx";
import { ModeToggle } from "../components/explorer/Visual.tsx";
import { StatusIndicator } from "../components/StatusIndicator.tsx";
import { RefreshablePage } from "../components/RefreshButton.tsx";
import { RefreshScope } from "../lib/refresh.tsx";
import { useExplorerSite } from "../hooks/useExplorerSite.tsx";
import { ExplorerAddress } from "../pages/explorer/ExplorerAddress.tsx";
import {
  ExplorerBlock,
  ExplorerBox,
} from "../pages/explorer/ExplorerBlock.tsx";
import {
  ExplorerBlocks,
  ExplorerHome,
  ExplorerMempool,
} from "../pages/explorer/ExplorerHome.tsx";
import { ExplorerToken } from "../pages/explorer/ExplorerToken.tsx";
import { ExplorerTx } from "../pages/explorer/ExplorerTx.tsx";

const NAV = [
  ["/", "Home"],
  ["/blocks", "Blocks"],
  ["/mempool", "Live"],
] as const;

export function ExplorerApp() {
  const site = useExplorerSite();
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <div className="min-h-screen flex flex-col bg-ergo-dark text-ergo-text">
      <header className="sticky top-0 z-40 border-b border-ergo-border bg-ergo-dark/90 backdrop-blur">
        <div className="max-w-6xl mx-auto px-3 md:px-6 h-14 flex items-center gap-3">
          <Link to="/" className="flex items-center gap-2 flex-none">
            <ErgoHubLogo size={26} />
            <span className="font-bold tracking-tight">
              Ergo Explorer{" "}
              <span className="hidden sm:inline text-xs font-normal text-ergo-muted">
                by Ergo Hub
              </span>
            </span>
          </Link>
          <nav className="hidden sm:flex items-center gap-1 text-sm">
            {NAV.map(([to, label]) => (
              <NavLink
                key={to}
                to={to}
                end
                className={({ isActive }) =>
                  `px-2.5 py-1 rounded-md ${isActive ? "text-ergo-orange" : "text-ergo-muted hover:text-ergo-text"}`
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="flex-1 min-w-0 hidden md:block">
            {pathname !== "/" && <ExplorerSearch size="sm" />}
          </div>
          <div className="flex-1 md:hidden" />
          <ModeToggle className="flex-none" />
          <a
            href={site.hub("/")}
            className="hidden lg:inline-flex items-center gap-1 text-xs text-ergo-muted hover:text-ergo-orange flex-none"
          >
            Ergo Hub <ExternalLink size={11} />
          </a>
        </div>
        <nav className="sm:hidden flex gap-1 px-3 pb-2 text-sm">
          {NAV.map(([to, label]) => (
            <NavLink
              key={to}
              to={to}
              end
              className={({ isActive }) =>
                `px-2.5 py-1 rounded-md ${isActive ? "text-ergo-orange" : "text-ergo-muted"}`
              }
            >
              {label}
            </NavLink>
          ))}
        </nav>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto">
        <ErrorBoundary
          key={pathname}
          fallback={
            <p className="px-6 py-10 text-sm text-ergo-down">
              Something went wrong on this page. Reload to try again.
            </p>
          }
        >
          <RefreshScope>
            <RefreshablePage>
              <Routes>
                <Route path="/" element={<ExplorerHome />} />
                <Route path="/blocks" element={<ExplorerBlocks />} />
                <Route path="/mempool" element={<ExplorerMempool />} />
                <Route path="/tx/:id" element={<ExplorerTx />} />
                <Route path="/transactions/:id" element={<ExplorerTx />} />
                <Route path="/block/:id" element={<ExplorerBlock />} />
                <Route path="/blocks/:id" element={<ExplorerBlock />} />
                <Route path="/address/:address" element={<ExplorerAddress />} />
                <Route
                  path="/addresses/:address"
                  element={<ExplorerAddress />}
                />
                <Route path="/token/:id" element={<ExplorerToken />} />
                <Route path="/box/:id" element={<ExplorerBox />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </RefreshablePage>
          </RefreshScope>
        </ErrorBoundary>
      </main>

      <footer className="border-t border-ergo-border mt-8">
        <div className="max-w-6xl mx-auto px-3 md:px-6 py-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-ergo-muted">
          <StatusIndicator compact />
          <span>
            Data from our own Ergo node, with the public Explorer API as a
            fallback.
          </span>
          <a href={site.hub("/")} className="hover:text-ergo-orange">
            Ergo Hub: markets, portfolio, NFTs
          </a>
          <a
            href="https://explorer.ergoplatform.com"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-ergo-orange"
          >
            Official explorer
          </a>
        </div>
      </footer>
    </div>
  );
}

function NotFound() {
  return (
    <div className="px-3 py-10 md:px-6 text-center space-y-3">
      <p className="text-lg font-semibold">This page doesn’t exist.</p>
      <div className="max-w-xl mx-auto">
        <ExplorerSearch />
      </div>
    </div>
  );
}
