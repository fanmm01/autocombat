import { useEffect, useRef, useState } from 'react';
import { ClassicApp } from '../classic/ClassicApp';
import { AutoChessApp } from '../autochess/AutoChessApp';
import { AudioProvider, browserAudio } from '../shared/browserAudio';
import { ConfirmDialogProvider } from '../shared/ConfirmDialog';
import { isAutoChessPage, pageFromPath, pageUrl } from './navigation';

export function RootApp() {
  const [realm, setRealm] = useState<'classic' | 'autochess'>(() =>
    isAutoChessPage(pageFromPath(location.pathname)) ? 'autochess' : 'classic'
  );
  const canLeaveClassicRef = useRef<() => boolean | Promise<boolean>>(() => true);
  const realmRef = useRef(realm);
  realmRef.current = realm;

  useEffect(() => {
    const onPopState = () => {
      const nextUrl = location.pathname + location.search + location.hash;
      const nextRealm: 'classic' | 'autochess' = isAutoChessPage(pageFromPath(location.pathname))
        ? 'autochess'
        : 'classic';
      if (realmRef.current === 'classic' && nextRealm === 'autochess') {
        const decision = canLeaveClassicRef.current();
        if (decision === true) {
          setRealm(nextRealm);
          return;
        }
        window.history.pushState(window.history.state, '', pageUrl('settings'));
        void Promise.resolve(decision).then(ok => {
          if (!ok) return;
          window.history.pushState({ scroll: 0 }, '', nextUrl);
          setRealm('autochess');
          window.scrollTo(0, 0);
        });
        return;
      }
      setRealm(nextRealm);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const switchToAutoChess = () => {
    browserAudio.playMenuCue('menu_tab');
    window.history.pushState({ scroll: 0 }, '', pageUrl('autochess'));
    setRealm('autochess');
    window.scrollTo(0, 0);
  };

  const switchToClassic = () => {
    browserAudio.playMenuCue('menu_tab');
    window.history.pushState({ scroll: 0 }, '', pageUrl('home'));
    setRealm('classic');
    window.scrollTo(0, 0);
  };

  return (
    <AudioProvider>
      <ConfirmDialogProvider>
        <div className="realm-stage" key={realm}>
          {realm === 'autochess'
            ? <AutoChessApp onSwitchToClassic={switchToClassic} />
            : <ClassicApp onSwitchToAutoChess={switchToAutoChess} canLeaveRef={canLeaveClassicRef} />}
        </div>
      </ConfirmDialogProvider>
    </AudioProvider>
  );
}

