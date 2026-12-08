/** A tiny typed event emitter and state store. No DOM; safe to unit test in Node. */

export type Handler<T> = (payload: T) => void;

export interface Emitter<E> {
  on<K extends keyof E>(event: K, handler: Handler<E[K]>): () => void;
  emit<K extends keyof E>(event: K, payload: E[K]): void;
}

export function createEmitter<E>(onError: (error: unknown) => void = (e) => console.error(e)): Emitter<E> {
  const handlers = new Map<keyof E, Set<Handler<never>>>();
  return {
    on(event, handler) {
      let set = handlers.get(event);
      if (!set) handlers.set(event, (set = new Set()));
      set.add(handler as Handler<never>);
      return () => {
        set.delete(handler as Handler<never>);
      };
    },
    emit(event, payload) {
      const set = handlers.get(event);
      if (!set) return;
      // Copy so a handler that unsubscribes does not skip its neighbour; isolate failures.
      for (const h of [...set]) {
        try {
          (h as Handler<typeof payload>)(payload);
        } catch (e) {
          onError(e);
        }
      }
    },
  };
}

export interface Store<S extends object> {
  get(): Readonly<S>;
  /** Shallow-merges `patch`; listeners run once with the keys whose values actually changed. */
  set(patch: Partial<S>): void;
  subscribe(listener: (state: Readonly<S>, changed: ReadonlySet<keyof S>) => void): () => void;
}

export function createStore<S extends object>(initial: S): Store<S> {
  let state: S = { ...initial };
  const listeners = new Set<(state: Readonly<S>, changed: ReadonlySet<keyof S>) => void>();
  return {
    get: () => state,
    set(patch) {
      const changed = new Set<keyof S>();
      for (const key of Object.keys(patch) as (keyof S)[]) {
        if (!Object.is(state[key], patch[key])) changed.add(key);
      }
      if (!changed.size) return;
      state = { ...state, ...patch };
      for (const l of [...listeners]) l(state, changed);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
