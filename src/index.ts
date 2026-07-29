import {
  RelintioAgent,
  type RelintioConfig,
  type RelintioState,
  type RelintioVerdict,
} from '@relintio/browser-core';

export type { RelintioConfig, RelintioState, RelintioVerdict };

/**
 * The minimum of Svelte's store contract.
 *
 * Declared rather than imported from `svelte/store` so this package has no
 * runtime dependency on Svelte at all — it is a peer, and a peer that is only
 * ever type-shaped cannot pin a consumer to a version. `writable` is four
 * lines; importing it would cost a dependency for no benefit.
 */
export interface Readable<T> {
  subscribe(run: (value: T) => void): () => void;
}

class SvelteAgent extends RelintioAgent {
  protected agentKind(): string {
    return 'svelte';
  }
}

export interface RelintioClient {
  /** A Svelte store. Use as `$relintio` in a component. */
  state: Readable<RelintioState>;

  challenge(url: string): Promise<void>;
  verify(): Promise<RelintioVerdict | null>;

  /**
   * A Svelte action for the challenge `<iframe>`.
   *
   * ```svelte
   * {#if $state.isChallenging}
   *   <iframe use:challengeFrame src={$state.challengeUrl} />
   * {/if}
   * ```
   */
  challengeFrame(node: HTMLIFrameElement): { destroy(): void };

  /** Attributes the challenge iframe must carry. Spread them onto it. */
  frameAttrs: Record<string, string>;

  /** Tear everything down. Call from `onDestroy` in your root layout. */
  destroy(): void;

  agent: RelintioAgent;
}

export interface RelintioOptions extends RelintioConfig {
  /** Wrap `fetch` so a challenge from your own API is handled. Default true. */
  interceptFetch?: boolean;
}

/**
 * Create the client. Call once, in your root layout.
 *
 * ```ts
 * // src/routes/+layout.svelte
 * import { createRelintio } from '@relintio/svelte-agent';
 * const relintio = createRelintio({ publishableKey: 'pk_live_...' });
 * ```
 *
 * Every security rule lives in `@relintio/browser-core` and is shared with the
 * React, Vue, Angular and Expo SDKs. There is no security decision in this
 * file, deliberately.
 */
export function createRelintio(options: RelintioOptions): RelintioClient {
  const agent = new SvelteAgent(options);

  // SvelteKit renders on the server first. There is no browser to protect
  // there, and `fetch` interception on the server would wrap the framework's
  // own request plumbing — so the client is inert until it reaches a browser.
  const inBrowser = typeof window !== 'undefined';
  const usable = inBrowser && agent.isUsable();

  const state: Readable<RelintioState> = {
    subscribe: (run) => (usable ? agent.subscribe(run) : (run(agent.getState()), () => {})),
  };

  const restoreFetch = usable && options.interceptFetch !== false ? agent.interceptFetch() : null;

  if (usable && options.verifyOnMount) {
    void agent.verify();
  }

  return {
    state,
    agent,
    challenge: (url) => (usable ? agent.challenge(url) : Promise.resolve()),
    verify: () => (usable ? agent.verify() : Promise.resolve(null)),

    challengeFrame(node: HTMLIFrameElement) {
      const onMessage = (event: MessageEvent) => {
        if (agent.isChallengeSuccess(event, node.contentWindow)) {
          agent.resolveChallenge();
        }
      };

      window.addEventListener('message', onMessage);

      return {
        destroy() {
          window.removeEventListener('message', onMessage);
        },
      };
    },

    frameAttrs: {
      // No `allow-top-navigation`: a challenge page must not be able to move
      // the visitor off the site it is protecting.
      sandbox: 'allow-forms allow-scripts allow-same-origin',
      referrerpolicy: 'no-referrer',
      title: 'Security check',
    },

    destroy() {
      restoreFetch?.();
      agent.dispose();
    },
  };
}
