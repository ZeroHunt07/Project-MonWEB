import {useEffect, useMemo, useState} from 'react';
import {HostWorkspace} from './components/HostWorkspace';
import {ViewerWorkspace} from './components/ViewerWorkspace';
import {useHostStream} from './hooks/useHostStream';
import {useViewerStream} from './hooks/useViewerStream';

type ActiveTab = 'monitor' | 'share';

export default function App() {
  const initialWatchId = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const params = new URLSearchParams(window.location.search);
    return params.get('watch') ?? '';
  }, []);

  const [activeTab, setActiveTab] = useState<ActiveTab>(() => (initialWatchId ? 'monitor' : 'share'));
  const host = useHostStream();
  const viewer = useViewerStream(initialWatchId);

  useEffect(() => {
    if (initialWatchId) {
      setActiveTab('monitor');
    }
  }, [initialWatchId]);

  const isHostBusy = host.status === 'live' || host.status === 'reconnecting' || host.status === 'requesting';

  const handlePrimaryHeaderAction = () => {
    if (isHostBusy) {
      host.stopSharing();
      return;
    }
    setActiveTab('share');
    window.scrollTo({top: 0, behavior: 'smooth'});
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar: Strict 3-Zone Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({top: 0, behavior: 'smooth'});
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            DeskView
          </a>

          <nav aria-label="Primary navigation" className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('share')}
              className={`py-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'share'
                  ? 'border-blue-600 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Share Laptop
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('monitor')}
              className={`py-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'monitor'
                  ? 'border-blue-600 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Monitor Screen
            </button>
            <a
              href="#how-it-works"
              className="hidden sm:inline-block py-1 border-b-2 border-transparent text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handlePrimaryHeaderAction}
              className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isHostBusy
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              {isHostBusy ? 'Go Offline' : 'Share Screen'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-8 sm:py-10 space-y-12">
        {activeTab === 'share' ? (
          <HostWorkspace host={host} />
        ) : (
          <ViewerWorkspace viewer={viewer} />
        )}

        <section id="how-it-works" className="pt-8 border-t border-slate-200">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">One permanent Screen ID</h3>
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                Your laptop keeps the same Screen ID across sessions, and any device watching it sees Online or Offline
                status update in real time.
              </p>
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Direct WebRTC + global relay</h3>
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                Streams peer-to-peer at up to 60 fps and automatically switches to binary WebSocket frame relay when
                restrictive networks block UDP.
              </p>
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Instant reconnect & privacy</h3>
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                Frames stream live without being saved on the server, and you can remove connected viewers or go
                offline in one click.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>DeskView · Real-time remote screen monitoring</span>
          <span>Encrypted transport · Nothing recorded on server</span>
        </div>
      </footer>
    </div>
  );
}
