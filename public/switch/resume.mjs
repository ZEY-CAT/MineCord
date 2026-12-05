/**
 * Browser lifecycle adapter. A native console host is not assumed. Browsers
 * may pause a tab or restore it from the back/forward cache without reloading.
 */
export function wireSwitchResume({view, document, controller, resume, suspend, canResume}) {
  let inPage = true;
  const tryResume = () => {
    if (inPage && !document.hidden && view.navigator.onLine !== false && canResume()) {
      void resume();
    }
  };
  const onPageHide = () => {
    inPage = false;
    controller.stop();
    suspend();
  };
  const onPageShow = () => {
    inPage = true;
    controller.start();
    tryResume();
  };
  const onOffline = () => suspend();
  view.addEventListener('pagehide', onPageHide);
  view.addEventListener('pageshow', onPageShow);
  view.addEventListener('offline', onOffline);
  view.addEventListener('online', tryResume);
  document.addEventListener('visibilitychange', tryResume);
  return () => {
    view.removeEventListener('pagehide', onPageHide);
    view.removeEventListener('pageshow', onPageShow);
    view.removeEventListener('offline', onOffline);
    view.removeEventListener('online', tryResume);
    document.removeEventListener('visibilitychange', tryResume);
  };
}
