import type { Engine } from '../engine/types';
import type { AppContext } from './context';
import type { Session } from './session';

export interface AppContextDeps {
  engine: Engine;
  session: Session;
  toast: AppContext['toast'];
  viewer: AppContext['viewer'];
  slots: AppContext['slots'];
}

/** The narrow surface handed to feature modules. Everything routes through the session. */
export function createAppContext({ engine, session, toast, viewer, slots }: AppContextDeps): AppContext {
  const { store, events } = session;
  return {
    engine,
    getImage: () => store.get().image,
    getParams: () => ({ ...store.get().params }),
    setParams: (patch, source) => session.setParams(patch, source),
    getRegion: () => {
      const r = store.get().region;
      return r && { ...r };
    },
    setRegion: (region) => session.setRegion(region),
    getHistory: () => store.get().history,
    openImage: (file, name) => session.openImage(file, name),
    on: (event, handler) => events.on(event, handler),
    toast,
    viewer,
    slots,
  };
}
